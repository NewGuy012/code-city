"""RepoStore, stdlib HTTP server, SSE streaming, LLM fallback, and static export tests."""

from __future__ import annotations

import json
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from codemetro.analyzer import llm_synthesizer
from codemetro.analyzer.git_history import compute_git_diff
from codemetro.analyzer.pipeline import analyze_repository
from codemetro.analyzer.semantic import RepoDocsContext
from codemetro.api.exporter import export_static_site
from codemetro.api.server import create_server, pick_free_port
from codemetro.fs_utils import safe_repo_target
from codemetro.models import CodeWindow, StationStop, TransitBundle, TransitLine
from codemetro.storage.llm_cache import LlmSummaryCache
from codemetro.storage.store import RepoStore
from tests.conftest import create_polyglot_fixture_repo, git_commit


def _http_req(
    url: str,
    *,
    method: str = "GET",
    body: dict[str, object] | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    req_headers = dict(headers or {})
    data: bytes | None = None
    if body is not None:
        req_headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, {k.lower(): v for k, v in exc.headers.items()}, exc.read()


def test_safe_repo_target_rejects_traversal_and_git_paths(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / ".git").mkdir()
    outside = tmp_path / "outside.py"
    outside.write_text("SECRET = 1\n")
    (repo / "link.py").symlink_to(outside)
    for bad in (
        "../secret.txt",
        "/etc/passwd",
        ".git/config",
        "sub/../../outside",
        "bad\npath.py",
        "link.py",
    ):
        with pytest.raises(ValueError):
            safe_repo_target(repo, bad)
    assert safe_repo_target(repo, "src/app.py") == (repo / "src" / "app.py").resolve()


def test_repo_store_atomic_persistence_and_index_recovery(tmp_path: Path) -> None:
    repo_dir = create_polyglot_fixture_repo(tmp_path / "poly-city")
    store = RepoStore(data_dir=tmp_path / "store")
    bundle = analyze_repository(
        str(repo_dir), store=store, owner="acme", repo="demo", llm_mode="off"
    )

    loaded = store.load_bundle("acme", "demo")
    assert loaded is not None
    assert loaded.repo.owner == "acme"
    assert loaded.repo.repo == "demo"
    assert len(loaded.lines) == len(bundle.lines)

    # Corrupt index.json -> list_repos() recovers cleanly from repos/*.json
    store.index_path.write_text("not json!", encoding="utf-8")
    recovered = store.list_repos()
    assert len(recovered) == 1
    assert recovered[0].repo == "demo"


def test_stdlib_http_server_routes_sse_security_and_static_export(tmp_path: Path) -> None:
    repo_dir = create_polyglot_fixture_repo(tmp_path / "poly-city")
    (repo_dir / ".env.production").write_text("SECRET_TOKEN=topsecret\n")
    git_commit(repo_dir, ["add", "."])
    git_commit(repo_dir, ["commit", "-m", "chore: add env file"])

    fake_dist = tmp_path / "dist"
    fake_dist.mkdir()
    (fake_dist / "index.html").write_text("<!doctype html><html><body>CodeMetro</body></html>")

    store = RepoStore(data_dir=tmp_path / "store")
    port = pick_free_port()
    srv = create_server(host="127.0.0.1", port=port, store=store, frontend_dist=fake_dist)
    thread = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"

    try:
        # Health & SPA fallback
        status, hdrs, raw = _http_req(f"{base}/api/health")
        assert status == 200
        assert hdrs["x-content-type-options"] == "nosniff"
        assert json.loads(raw)["product"] == "CodeMetro"

        spa_status, spa_hdrs, spa_raw = _http_req(f"{base}/lines/line_1")
        assert spa_status == 200 and b"CodeMetro" in spa_raw
        assert spa_hdrs["x-frame-options"] == "DENY"
        assert "frame-ancestors 'none'" in spa_hdrs["content-security-policy"]

        # Untrusted Host & cross-origin CSRF rejection
        for bad_host in ("evil.example:8787", "testserver:80"):
            assert _http_req(f"{base}/api/health", headers={"Host": bad_host})[0] == 403
        assert _http_req(f"{base}/api/repos", headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
        assert (
            _http_req(f"{base}/api/repos", headers={"Referer": "https://evil.example/"})[0] == 403
        )

        csrf_status, _, _ = _http_req(
            f"{base}/api/analyze",
            method="POST",
            body={"source": str(repo_dir)},
            headers={"Origin": "https://evil.example"},
        )
        assert csrf_status == 403
        assert (
            _http_req(
                f"{base}/api/analyze",
                method="POST",
                headers={"Content-Length": str(2 * 1024 * 1024)},
            )[0]
            == 400
        )

        # Background analyze + SSE stream
        st_an, an_hdrs, raw_an = _http_req(
            f"{base}/api/analyze",
            method="POST",
            body={"source": str(repo_dir), "owner": "acme", "repo": "poly", "llm_mode": "off"},
            headers={"Origin": "http://127.0.0.1:5173"},
        )
        assert st_an == 200
        assert an_hdrs.get("vary") == "Origin"
        job_id = json.loads(raw_an)["job_id"]

        for _ in range(80):
            _, _, jraw = _http_req(f"{base}/api/jobs/{job_id}")
            jdata = json.loads(jraw)
            if jdata["status"] in {"completed", "failed"}:
                break
            time.sleep(0.1)
        assert jdata["status"] == "completed", jdata.get("error")

        with urllib.request.urlopen(f"{base}/api/jobs/{job_id}/events", timeout=8) as sse_resp:
            assert sse_resp.status == 200
            sse_txt = sse_resp.read().decode("utf-8")
            assert "Completed acme/poly" in sse_txt

        # Repo list, bundle, source & security boundaries
        _, _, repos_raw = _http_req(f"{base}/api/repos")
        assert len(json.loads(repos_raw)) == 1

        b_status, _, b_raw = _http_req(f"{base}/api/repos/acme/poly")
        assert b_status == 200
        bundle = TransitBundle.from_dict(json.loads(b_raw))
        assert bundle.lines

        src_status, _, src_raw = _http_req(f"{base}/api/repos/acme/poly/source?path=api/routes.py")
        assert src_status == 200
        src_data = json.loads(src_raw)
        assert src_data["language"] == "python"
        assert "def handle_get" in src_data["content"]
        assert Path(src_data["abs_path"]).is_file()

        assert _http_req(f"{base}/api/repos/acme/poly/source?path=../../etc/passwd")[0] == 400
        assert _http_req(f"{base}/api/repos/acme/poly/source?path=.git/config")[0] == 400
        assert _http_req(f"{base}/api/repos/acme/poly/source?path=.env.production")[0] == 403

        # Git diff & stale-HEAD detection
        diff_status, _, diff_raw = _http_req(f"{base}/api/repos/acme/poly/diff")
        assert diff_status == 200
        diff_data = json.loads(diff_raw)
        assert diff_data["available"] is True
        assert diff_data["is_stale"] is False
        assert diff_data["changed_files"] == []
        assert _http_req(f"{base}/api/repos/acme/poly/diff?base=--exec=evil")[0] == 400

        (repo_dir / "db" / "store.py").write_text(
            "def save_row(val: int) -> dict[str, int]:\n    return {'id': val + 1}\n"
        )
        git_commit(repo_dir, ["add", "db/store.py"])
        git_commit(repo_dir, ["commit", "-m", "feat: increment saved id"])

        stale_status, _, stale_raw = _http_req(f"{base}/api/repos/acme/poly/diff?base=HEAD~1")
        assert stale_status == 200
        stale_data = json.loads(stale_raw)
        assert stale_data["is_stale"] is True
        assert stale_data["head_sha"] != stale_data["analyzed_sha"]
        assert stale_data["changed_files"] == ["db/store.py"]

        # HTTP export endpoint
        exp_status, _, exp_raw = _http_req(
            f"{base}/api/export",
            method="POST",
            body={"owner": "acme", "repo": "poly", "include_source": False},
        )
        assert exp_status == 200
        exp_data = json.loads(exp_raw)
        assert Path(exp_data["transit_map_path"]).is_file()
        assert Path(exp_data["badge_path"]).is_file()
        exported_bundle = json.loads(Path(exp_data["repo_json_path"]).read_text(encoding="utf-8"))
        assert exported_bundle["bundled_sources"] is None
        assert exported_bundle["repo"]["source"] == ""

        # CLI-style static export with --include-source keeps .env excluded
        out_inc = tmp_path / "export_inc"
        inc_res = export_static_site(
            store, "acme", "poly", out_inc, include_source=True, frontend_dist=fake_dist
        )
        inc_json = json.loads(inc_res.repo_json_path.read_text(encoding="utf-8"))
        assert "api/routes.py" in inc_json["bundled_sources"]
        assert ".env.production" not in inc_json["bundled_sources"]
        assert "<svg" in inc_res.transit_map_path.read_text(encoding="utf-8")
        assert "<svg" in inc_res.badge_path.read_text(encoding="utf-8")

        with pytest.raises(ValueError):
            export_static_site(store, "acme", "poly", store.data_dir, frontend_dist=fake_dist)
    finally:
        srv.request_shutdown()
        thread.join(timeout=5)
        srv.close_resources()


def test_heartbeat_auto_exit_triggers_on_last_tab_close(tmp_path: Path) -> None:
    store = RepoStore(data_dir=tmp_path / "store")
    port = pick_free_port()
    srv = create_server(
        host="127.0.0.1", port=port, store=store, auto_exit=True, auto_exit_grace=0.15
    )
    thread = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    try:
        assert _http_req(f"{base}/api/heartbeat", method="POST", body={"client_id": "t1"})[0] == 200
        assert (
            _http_req(
                f"{base}/api/heartbeat", method="POST", body={"client_id": "t1", "closing": True}
            )[0]
            == 200
        )
        thread.join(timeout=3.0)
        assert not thread.is_alive()
    finally:
        srv.close_resources()


def test_llm_synthesizer_priority_cache_and_anchor_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cache = LlmSummaryCache(tmp_path / "llm_cache.sqlite")
    docs_ctx = RepoDocsContext(title="Demo", overview="Demo helps engineers onboard.")
    stop = StationStop(
        id="api/items.py::list_items",
        step_index=0,
        title="List Items",
        file_path="api/items.py",
        symbol_id="api/items.py::list_items",
        symbol_name="list_items",
        start_line=1,
        end_line=3,
        role="handler",
        input_summary="limit",
        transform_summary="Fetches items",
        output_summary="JSON list",
        narrative="Baseline AST narrative.",
        snippet=CodeWindow(
            file_path="api/items.py",
            language="python",
            start_line=1,
            end_line=3,
            code="def list_items(): return []",
        ),
    )
    line = TransitLine(
        id="line_1",
        name="Items Flow",
        code="L1",
        color="#06b6d4",
        summary="Baseline summary.",
        trigger="GET /items",
        stops=[stop],
    )

    calls: list[str] = []

    def fake_openai_compat(url, *, method="GET", payload=None, headers=None, timeout=10.0):
        calls.append(url)
        if "127.0.0.1:8080" in url:
            return 0, None
        if url.startswith("https://open.example/v1/chat/completions"):
            return 200, {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "overview": "Demo API serves item lists cleanly.",
                                    "lines": {
                                        "line_1": {
                                            "name": "Items Endpoint Express",
                                            "trigger": "GET /items",
                                            "summary": "Handles item reads end-to-end.",
                                            "stops": {
                                                "api/items.py::list_items": {
                                                    "file_path": "api/items.py",
                                                    "title": "Items Handler",
                                                    "narrative": (
                                                        "Validates query params and returns "
                                                        "active items."
                                                    ),
                                                }
                                            },
                                        }
                                    },
                                }
                            )
                        }
                    }
                ]
            }
        return 0, None

    monkeypatch.setenv("CODEMETRO_LLM_PROVIDER", "auto")
    monkeypatch.setenv("CODEMETRO_OPENAI_BASE_URL", "https://open.example")
    monkeypatch.setenv("CODEMETRO_OPENAI_MODEL", "qwen-2.5")
    monkeypatch.setattr(llm_synthesizer, "_http_json", fake_openai_compat)
    llm_synthesizer.reset_probe_cache()

    ov, prov, model = llm_synthesizer.enrich_journeys_with_llm(
        repo_slug="acme/demo",
        overview="Baseline",
        lines=[line],
        docs_ctx=docs_ctx,
        cache=cache,
    )
    assert prov == "openai_compat"
    assert model == "qwen-2.5"
    assert line.name == "Items Endpoint Express"
    assert line.stops[0].title == "Items Handler"
    assert "Demo API serves" in ov

    # Cache hit skips chat completion calls
    calls.clear()
    line.name = "Reset"
    _, prov2, _ = llm_synthesizer.enrich_journeys_with_llm(
        repo_slug="acme/demo",
        overview="Baseline",
        lines=[line],
        docs_ctx=docs_ctx,
        cache=cache,
    )
    assert prov2 == "openai_compat"
    assert line.name == "Items Endpoint Express"
    assert not any("chat/completions" in c for c in calls)

    # Hallucinated file_path mismatch is rejected cleanly
    monkeypatch.delenv("CODEMETRO_OPENAI_BASE_URL", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "fake-gemini")
    line.stops[0].title = "Original AST Title"

    def fake_gemini_hallucinated(url, *, method="GET", payload=None, headers=None, timeout=10.0):
        if "generativelanguage.googleapis.com" in url:
            return 200, {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {
                                            "overview": "Gemini overview for demo.",
                                            "lines": {
                                                "line_1": {
                                                    "stops": {
                                                        "api/items.py::list_items": {
                                                            "file_path": "fake/hallucinated.py",
                                                            "title": "SHOULD NOT APPLY",
                                                        }
                                                    }
                                                }
                                            },
                                        }
                                    )
                                }
                            ]
                        }
                    }
                ]
            }
        return 0, None

    monkeypatch.setattr(llm_synthesizer, "_http_json", fake_gemini_hallucinated)
    llm_synthesizer.reset_probe_cache()
    _, prov3, _ = llm_synthesizer.enrich_journeys_with_llm(
        repo_slug="acme/demo",
        overview="Baseline",
        lines=[line],
        docs_ctx=docs_ctx,
        cache=None,
    )
    assert prov3 == "gemini"
    assert line.stops[0].title == "Original AST Title"


def test_compute_git_diff_defaults_to_main_or_master_and_filters_sensitive(tmp_path: Path) -> None:
    repo_dir = tmp_path / "mini-diff"
    repo_dir.mkdir()
    subprocess.run(["git", "init", "-q", str(repo_dir)], check=True)
    (repo_dir / "app.py").write_text("x = 1\n")
    (repo_dir / "util.py").write_text("y = 1\n")
    git_commit(repo_dir, ["add", "."])
    git_commit(repo_dir, ["commit", "-m", "init"])

    initial = compute_git_diff(repo_dir)
    assert initial["available"] is True
    assert initial["base"] in {"main", "master"}
    default_branch = initial["base"]
    assert "working" in initial["suggested_bases"]
    assert initial["changed_files"] == []

    # Feature branch commit + uncommitted + untracked + sensitive files
    git_commit(repo_dir, ["checkout", "-b", "feat/diff-overlay"])
    (repo_dir / "util.py").write_text("y = 2\n")
    git_commit(repo_dir, ["add", "util.py"])
    git_commit(repo_dir, ["commit", "-m", "feat: update util"])

    (repo_dir / "app.py").write_text("x = 2\n")
    (repo_dir / "new_helper.py").write_text("VALUE = 1\n")
    (repo_dir / ".env.local").write_text("API_KEY=secret\n")

    branch_diff = compute_git_diff(repo_dir)
    assert branch_diff["base"] == default_branch
    assert branch_diff["branch"] == "feat/diff-overlay"
    assert branch_diff["changed_files"] == ["app.py", "new_helper.py", "util.py"]
    assert ".env.local" not in branch_diff["changed_files"]

    working_diff = compute_git_diff(repo_dir, base_ref="working")
    assert working_diff["changed_files"] == ["app.py", "new_helper.py"]
    assert "HEAD~1" in working_diff["suggested_bases"]

    for bad_ref in ("--exec=touch", "main..HEAD", "HEAD@{0}", "nonexistent-branch"):
        with pytest.raises(ValueError):
            compute_git_diff(repo_dir, base_ref=bad_ref)
