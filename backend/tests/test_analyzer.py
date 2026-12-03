"""Polyglot AST call graph, HTTP seam matching, library entrypoints, and Journey Synthesis tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from codemetro.analyzer.git_history import parse_head_git_signals, resolve_git_repo
from codemetro.analyzer.graph_builder import build_code_graph
from codemetro.analyzer.pipeline import analyze_repository
from codemetro.analyzer.treesitter_core import (
    analyze_file_ast,
    normalize_http_path,
    scan_worktree_ast,
)
from codemetro.storage.store import RepoStore
from tests.conftest import create_polyglot_fixture_repo, git_commit


def test_polyglot_pipeline_builds_transit_lines_call_graph_and_git_signals(
    tmp_path: Path,
) -> None:
    repo_dir = create_polyglot_fixture_repo(tmp_path / "poly-city")
    (repo_dir / ".env.production").write_text("API_SECRET=supersecret\n")
    (repo_dir / "certs").mkdir()
    (repo_dir / "certs" / "tls.key").write_text("-----BEGIN PRIVATE KEY-----\nABC\n")
    git_commit(repo_dir, ["add", "."], author="alice@example.com", date="2026-06-16T12:00:00Z")
    git_commit(
        repo_dir,
        ["commit", "-m", "chore: add env"],
        author="alice@example.com",
        date="2026-06-16T12:00:00Z",
    )

    store = RepoStore(data_dir=tmp_path / "store_data")
    bundle = analyze_repository(
        str(repo_dir),
        store=store,
        owner="acme",
        repo="poly-city",
        semantic=True,
        llm_mode="off",
    )

    assert bundle.repo.owner == "acme"
    assert bundle.repo.repo == "poly_city"
    assert bundle.repo.total_files >= 10
    assert bundle.llm_source == "ast"
    assert 1 <= len(bundle.lines) <= 6

    edge_pairs = {(e.source_file, e.target_file, e.kind) for e in bundle.edges}
    assert ("api/routes.py", "core/engine.py", "call") in edge_pairs
    assert ("core/engine.py", "db/store.py", "call") in edge_pairs
    assert ("web/src/components/Card.tsx", "web/src/utils.ts", "call") in edge_pairs
    assert ("cmd/server/main.go", "pkg/worker/run.go", "call") in edge_pairs
    assert ("crates/src/lib.rs", "crates/src/parser.rs", "call") in edge_pairs
    assert ("tests/test_engine.py", "core/engine.py", "test_link") in edge_pairs

    by_file = {f.file_path: f for f in bundle.files}
    assert ".env.production" not in by_file and "certs/tls.key" not in by_file
    assert {"python", "typescript", "go", "rust"}.issubset({f.language for f in bundle.files})
    assert by_file["tests/test_engine.py"].is_test is True
    assert by_file["api/routes.py"].git_signals.churn_90d >= 2
    assert "web/src/components/Card.tsx" in by_file["api/routes.py"].git_signals.cochange_files

    # Verify CodeWindows never expose sensitive files
    for ln in bundle.lines:
        assert 1 <= len(ln.stops) <= 8
        for stop in ln.stops:
            assert ".env" not in stop.file_path
            assert not stop.file_path.endswith(".key")
            assert stop.input_summary and stop.transform_summary and stop.output_summary
            if stop.snippet is not None:
                assert ".env" not in stop.snippet.file_path
                assert stop.snippet.start_line <= stop.start_line <= stop.snippet.end_line

    # Verify linked test appears as a local stop on core/engine.py
    engine_stops = [
        st for ln in bundle.lines for st in ln.stops if st.file_path == "core/engine.py"
    ]
    assert engine_stops
    assert any(
        ls.relation == "test" and ls.file_path == "tests/test_engine.py"
        for st in engine_stops
        for ls in st.local_stops
    )


def test_http_seam_matching_and_transfer_hubs(tmp_path: Path) -> None:
    repo = tmp_path / "fullstack"
    (repo / "web").mkdir(parents=True)
    (repo / "api").mkdir(parents=True)

    (repo / "web" / "App.tsx").write_text(
        "import { createJob, fetchStatus } from './client';\n"
        "export function App() {\n"
        "  const start = () => createJob('demo');\n"
        "  return <div>{fetchStatus('1')}</div>;\n"
        "}\n"
    )
    (repo / "web" / "client.ts").write_text(
        "export async function createJob(name: string) {\n"
        "  return fetch('/api/jobs', { method: 'POST', body: name });\n"
        "}\n"
        "export async function fetchStatus(jobId: string) {\n"
        "  return fetch(`/api/jobs/${jobId}/status`);\n"
        "}\n"
    )
    (repo / "api" / "server.py").write_text(
        "from api.service import persist_job\n"
        "@app.post('/api/jobs')\n"
        "def post_jobs(payload: dict) -> dict:\n"
        "    return persist_job(payload)\n"
        "@app.get('/api/jobs/{job_id}/status')\n"
        "def get_job_status(job_id: str) -> dict:\n"
        "    return persist_job({'id': job_id})\n"
    )
    (repo / "api" / "service.py").write_text(
        "def persist_job(data: dict) -> dict:\n    return {'saved': True, **data}\n"
    )

    ast_files = scan_worktree_ast(repo)
    graph = build_code_graph(repo, ast_files)

    assert graph.repo_kind == "fullstack"
    assert normalize_http_path("/api/jobs/${jobId}/status?x=1") == "/api/jobs/*/status"
    seams = [e for e in graph.edges if e.kind == "http_seam"]
    assert len(seams) == 2
    assert any(
        e.source_file == "web/client.ts"
        and e.target_file == "api/server.py"
        and "POST /api/jobs" in e.label
        for e in seams
    )
    assert any(
        e.source_file == "web/client.ts"
        and e.target_file == "api/server.py"
        and "GET /api/jobs/*/status" in e.label
        for e in seams
    )

    store = RepoStore(data_dir=tmp_path / "store")
    bundle = analyze_repository(str(repo), store=store, llm_mode="off")
    station_line_counts: dict[str, set[str]] = {}
    for ln in bundle.lines:
        for st in ln.stops:
            station_line_counts.setdefault(st.id, set()).add(ln.id)
    assert any(len(line_ids) >= 2 for line_ids in station_line_counts.values())


def test_library_entrypoints_and_security_guards(tmp_path: Path) -> None:
    lib_repo = tmp_path / "py-sdk"
    (lib_repo / "sdk").mkdir(parents=True)
    (lib_repo / "sdk" / "__init__.py").write_text(
        "from sdk.client import Client\n"
        "def connect(token: str) -> Client:\n"
        '    """Create an authenticated SDK client."""\n'
        "    return Client(token)\n"
    )
    (lib_repo / "sdk" / "client.py").write_text(
        "from sdk.transport import send_frame\n"
        "class Client:\n"
        "    def __init__(self, token: str) -> None:\n"
        "        self.token = token\n"
        "    def ping(self) -> bool:\n"
        "        return send_frame(self.token)\n"
    )
    (lib_repo / "sdk" / "transport.py").write_text(
        "def send_frame(token: str) -> bool:\n    return bool(token)\n"
    )

    ast_files = scan_worktree_ast(lib_repo)
    graph = build_code_graph(lib_repo, ast_files)
    assert graph.repo_kind == "library"
    assert any(
        c.file_path == "sdk/__init__.py" and c.symbol_name == "connect" for c in graph.entrypoints
    )

    # Symlink files inside worktree are never read
    outside = tmp_path / "outside.py"
    outside.write_text("SECRET = 'leak'\n")
    wt = tmp_path / "wt"
    wt.mkdir()
    (wt / "ok.py").write_text("def ok() -> int:\n    return 1\n")
    (wt / "leak.py").symlink_to(outside)
    scanned = scan_worktree_ast(wt)
    assert list(scanned.keys()) == ["ok.py"]

    # Remote SSRF / non-public URL / credential / SSH-flag checks
    for url in (
        "http://127.0.0.1:8787/repo.git",
        "https://localhost/a/b.git",
        "http://169.254.169.254/x",
        "https://token@github.com/a/b.git",
        "https://user:pass@github.com/a/b.git",
        "ssh://-oProxyCommand=id@github.com/a/b.git",
        "git@localhost:a/b.git",
        "git@127.0.0.1:a/b.git",
        "https://nonexistent.invalid/repo.git",
        "git@-oProxyCommand=id:a/b.git",
    ):
        with pytest.raises(ValueError):
            resolve_git_repo(url, tmp_path / "clones")

    # Go module import prefix respects `/` boundary
    go_wt = tmp_path / "go_wt"
    (go_wt / "pkg").mkdir(parents=True)
    (go_wt / "go.mod").write_text("module example.com/app\n\ngo 1.24\n")
    (go_wt / "main.go").write_text(
        'package main\nimport "example.com/app-extra/pkg"\nfunc main(){}\n'
    )
    (go_wt / "pkg" / "p.go").write_text("package pkg\n")
    go_graph = build_code_graph(go_wt, scan_worktree_ast(go_wt))
    assert go_graph.imports_by_file == {}

    # AST signature + docstring + JSX extraction
    py_info = analyze_file_ast(
        "api/items.py",
        '"""Manage item endpoints."""\n'
        "@router.get('/items')\n"
        "def list_items(limit: int = 10) -> list[str]:\n"
        '    """Fetch active items."""\n'
        "    return []\n",
    )
    assert py_info.module_doc == "Manage item endpoints."
    assert py_info.route_handlers[0].path_pattern == "/items"
    assert "(limit: int = 10) -> list[str]" in py_info.symbols[0].signature

    # Empty non-git dir gracefully returns default HEAD signals
    sha, sigs = parse_head_git_signals(wt)
    assert sha == "HEAD"
    assert sigs == {}
