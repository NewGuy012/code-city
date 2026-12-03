"""Zero-dependency Python stdlib HTTP control plane, SSE streaming, and SPA static server."""

from __future__ import annotations

import json
import mimetypes
import re
import socket
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

from codemetro.analyzer.git_history import compute_git_diff
from codemetro.analyzer.llm_synthesizer import describe_llm_status
from codemetro.analyzer.pipeline import analyze_repository
from codemetro.analyzer.treesitter_core import detect_language
from codemetro.api.exporter import default_frontend_dist, export_static_site
from codemetro.fs_utils import (
    MAX_ANALYZED_FILE_BYTES,
    is_sensitive_file,
    read_bytes_nofollow,
    safe_repo_target,
)
from codemetro.models import RepoSummary
from codemetro.storage.store import RepoStore, infer_owner_repo, sanitize_identifier

_LOCAL_ORIGIN_RE = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", re.I)
_LOCAL_HOST_RE = re.compile(r"^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", re.I)
_MAX_BODY_BYTES = 1024 * 1024
_MAX_JOBS_RETAINED = 64
_MAX_ACTIVE_JOBS = 8
_STATIC_CSP = (
    "default-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)

_MIME_OVERRIDES = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


def pick_free_port(host: str = "127.0.0.1") -> int:
    """Bind an ephemeral TCP port on `host` and return the assigned port number."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


@dataclass
class AnalyzeJob:
    job_id: str
    owner: str
    repo: str
    status: str = "queued"
    events: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None
    cond: threading.Condition = field(default_factory=threading.Condition)


@dataclass(frozen=True)
class _RouteSpec:
    method: str
    pattern: re.Pattern[str]
    handler_name: str


_REGISTERED_ROUTES: list[_RouteSpec] = []


def _compile_route_pattern(path_tmpl: str) -> re.Pattern[str]:
    parts = [p for p in path_tmpl.strip("/").split("/") if p]
    regex_parts: list[str] = []
    for part in parts:
        if part.startswith("{") and part.endswith("}"):
            name = part[1:-1]
            regex_parts.append(f"(?P<{name}>[^/]+)")
        else:
            regex_parts.append(re.escape(part))
    return re.compile("^/" + "/".join(regex_parts) + "$")


def _route(method: str, path_tmpl: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    def _decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        _REGISTERED_ROUTES.append(
            _RouteSpec(
                method=method.upper(),
                pattern=_compile_route_pattern(path_tmpl),
                handler_name=fn.__name__,
            )
        )
        return fn

    return _decorator


class TransitHTTPServer(ThreadingHTTPServer):
    """Threaded stdlib HTTP server managing RepoStore, SSE jobs, and tab auto-exit."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        *,
        store: RepoStore | None = None,
        frontend_dist: Path | None = None,
        shutdown_event: threading.Event | None = None,
        auto_exit: bool = False,
        auto_exit_grace: float = 15.0,
    ) -> None:
        self.store = store or RepoStore()
        self.frontend_dist = (frontend_dist or default_frontend_dist()).resolve()
        self.shutdown_event = shutdown_event or threading.Event()
        self.auto_exit = auto_exit
        self.auto_exit_grace = auto_exit_grace

        self.jobs: dict[str, AnalyzeJob] = {}
        self.jobs_lock = threading.Lock()
        self.repo_locks: dict[tuple[str, str], threading.Lock] = {}
        self.job_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="codemetro-job")

        self.presence_lock = threading.Lock()
        self.clients: dict[str, float] = {}
        self.has_seen_client = False
        self.auto_exit_timer: threading.Timer | None = None
        self._closed = False

        super().__init__(server_address, TransitRequestHandler)

        if self.auto_exit:
            threading.Thread(
                target=self._presence_watchdog,
                daemon=True,
                name="codemetro-presence-watchdog",
            ).start()

    def get_repo_lock(self, owner: str, repo: str) -> threading.Lock:
        key = (sanitize_identifier(owner), sanitize_identifier(repo))
        with self.jobs_lock:
            return self.repo_locks.setdefault(key, threading.Lock())

    def _active_job_count(self) -> int:
        with self.jobs_lock:
            snapshot = list(self.jobs.values())
        count = 0
        for job in snapshot:
            with job.cond:
                if job.status in {"queued", "running"}:
                    count += 1
        return count

    def has_active_jobs(self) -> bool:
        return self._active_job_count() > 0

    def enqueue_analyze(
        self,
        *,
        source: str,
        owner: str | None = None,
        repo: str | None = None,
        semantic: bool = True,
        llm_mode: str = "auto",
    ) -> AnalyzeJob:
        if self._active_job_count() >= _MAX_ACTIVE_JOBS:
            raise ValueError("Too many active analysis jobs; please wait")
        o, r = infer_owner_repo(source, owner=owner, repo=repo)
        job_id = uuid.uuid4().hex[:12]
        job = AnalyzeJob(job_id=job_id, owner=o, repo=r)
        repo_lock = self.get_repo_lock(o, r)
        with self.jobs_lock:
            if len(self.jobs) >= _MAX_JOBS_RETAINED:
                for old_id in list(self.jobs):
                    if self.jobs[old_id].status in {"completed", "failed"}:
                        del self.jobs[old_id]
                        if len(self.jobs) < _MAX_JOBS_RETAINED:
                            break
            self.jobs[job_id] = job
        self.job_pool.submit(
            self._run_job,
            job,
            source,
            semantic,
            llm_mode,
            repo_lock,
        )
        return job

    def _run_job(
        self,
        job: AnalyzeJob,
        source: str,
        semantic: bool,
        llm_mode: str,
        repo_lock: threading.Lock,
    ) -> None:
        def on_prog(evt: dict[str, Any]) -> None:
            with job.cond:
                job.events.append(evt)
                job.cond.notify_all()

        try:
            with repo_lock:
                with job.cond:
                    job.status = "running"
                    job.cond.notify_all()
                bundle = analyze_repository(
                    source,
                    store=self.store,
                    owner=job.owner,
                    repo=job.repo,
                    semantic=semantic,
                    llm_mode=llm_mode,
                    on_progress=on_prog,
                )
            with job.cond:
                job.status = "completed"
                if not job.events or job.events[-1].get("stage") != "completed":
                    job.events.append(
                        {
                            "stage": "completed",
                            "message": f"Completed {bundle.repo.owner}/{bundle.repo.repo}",
                            "percent": 100.0,
                            "owner": bundle.repo.owner,
                            "repo": bundle.repo.repo,
                        }
                    )
                else:
                    job.events[-1]["owner"] = bundle.repo.owner
                    job.events[-1]["repo"] = bundle.repo.repo
                job.cond.notify_all()
        except Exception as exc:
            safe_err = (
                str(exc).replace(str(self.store.data_dir), "<store>")[:240]
                if isinstance(exc, (ValueError, FileNotFoundError))
                else f"Analysis failed ({type(exc).__name__})"
            )
            with job.cond:
                job.status = "failed"
                job.error = safe_err
                job.events.append({"stage": "error", "message": safe_err, "percent": 100.0})
                job.cond.notify_all()

    def record_heartbeat(self, client_id: str, *, closing: bool = False) -> int:
        now = time.monotonic()
        with self.presence_lock:
            if closing:
                self.clients.pop(client_id, None)
            else:
                self.clients[client_id] = now
                self.has_seen_client = True
                self._cancel_auto_exit_locked()
            active = len(self.clients)
            if (
                self.auto_exit
                and self.has_seen_client
                and active == 0
                and not self.shutdown_event.is_set()
            ):
                self._schedule_auto_exit_locked(self.auto_exit_grace)
            return active

    def _cancel_auto_exit_locked(self) -> None:
        if self.auto_exit_timer is not None:
            self.auto_exit_timer.cancel()
            self.auto_exit_timer = None

    def _schedule_auto_exit_locked(self, delay: float) -> None:
        if not self.auto_exit or self.shutdown_event.is_set():
            return
        self._cancel_auto_exit_locked()

        def _fire() -> None:
            active = self.has_active_jobs()
            should_stop = False
            with self.presence_lock:
                self.auto_exit_timer = None
                if not self.shutdown_event.is_set() and self.has_seen_client and not self.clients:
                    if active:
                        self._schedule_auto_exit_locked(min(1.0, max(0.05, self.auto_exit_grace)))
                    else:
                        should_stop = True
            if should_stop:
                self.request_shutdown()

        timer = threading.Timer(max(0.05, delay), _fire)
        timer.daemon = True
        self.auto_exit_timer = timer
        timer.start()

    def _presence_watchdog(self) -> None:
        ttl = max(18.0, self.auto_exit_grace + 10.0)
        while not self.shutdown_event.wait(2.0):
            now = time.monotonic()
            with self.presence_lock:
                expired = [cid for cid, ts in self.clients.items() if now - ts > ttl]
                for cid in expired:
                    del self.clients[cid]
                if (
                    expired
                    and self.has_seen_client
                    and not self.clients
                    and self.auto_exit_timer is None
                ):
                    self._schedule_auto_exit_locked(self.auto_exit_grace)

    def _notify_all_jobs(self) -> None:
        with self.jobs_lock:
            jobs = list(self.jobs.values())
        for job in jobs:
            with job.cond:
                job.cond.notify_all()

    def _stop_background_state(self) -> None:
        self.shutdown_event.set()
        with self.presence_lock:
            self._cancel_auto_exit_locked()
        self._notify_all_jobs()

    def request_shutdown(self) -> None:
        already_stopping = self.shutdown_event.is_set()
        self._stop_background_state()
        if not already_stopping:
            threading.Thread(target=self.shutdown, daemon=True).start()

    def close_resources(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._stop_background_state()
        self.job_pool.shutdown(wait=False, cancel_futures=True)
        self.server_close()


class TransitRequestHandler(BaseHTTPRequestHandler):
    """Stdlib request handler enforcing localhost CSRF checks and dispatching API/SPA routes."""

    server: TransitHTTPServer
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return

    def _origin_header(self) -> str:
        origin = (self.headers.get("Origin") or "").strip()
        return origin if _LOCAL_ORIGIN_RE.match(origin) else ""

    def _security_check(self, method: str, path: str) -> bool:
        host_hdr = (self.headers.get("Host") or "").strip()
        if not host_hdr or not _LOCAL_HOST_RE.fullmatch(host_hdr):
            self._send_json(403, {"detail": "Untrusted Host header"}, is_api=True)
            return False
        if path.startswith("/api/"):
            origin = (self.headers.get("Origin") or "").strip()
            sec_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            referer = (self.headers.get("Referer") or "").strip()
            ref_origin = ""
            if not origin and referer:
                ref_parts = urlsplit(referer)
                ref_origin = (
                    f"{ref_parts.scheme}://{ref_parts.netloc}"
                    if ref_parts.scheme and ref_parts.netloc
                    else "invalid"
                )
            if (
                sec_site == "cross-site"
                or (origin and not _LOCAL_ORIGIN_RE.match(origin))
                or (ref_origin and not _LOCAL_ORIGIN_RE.match(ref_origin))
            ):
                self._send_json(403, {"detail": "Cross-origin rejected"}, is_api=True)
                return False
        return True

    def _write_common_headers(self, *, is_api: bool) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        if not is_api:
            self.send_header("Content-Security-Policy", _STATIC_CSP)
        allowed_origin = self._origin_header()
        if allowed_origin:
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status: int, payload: Any, *, is_api: bool = True) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._write_common_headers(is_api=is_api)
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        if (self.headers.get("Transfer-Encoding") or "").strip():
            self.close_connection = True
            raise ValueError("Unsupported Transfer-Encoding")
        raw_len = (self.headers.get("Content-Length") or "0").strip()
        try:
            length = int(raw_len)
        except ValueError as exc:
            self.close_connection = True
            raise ValueError("Invalid Content-Length header") from exc
        if length < 0 or length > _MAX_BODY_BYTES:
            self.close_connection = True
            raise ValueError("Request body too large")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise ValueError("Invalid JSON request body") from exc
        if not isinstance(parsed, dict):
            raise ValueError("JSON body must be an object")
        return parsed

    def do_OPTIONS(self) -> None:  # noqa: N802
        parsed = urlsplit(self.path)
        if not self._security_check("OPTIONS", parsed.path):
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        self._write_common_headers(is_api=parsed.path.startswith("/api/"))
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def _dispatch(self, method: str) -> None:
        parsed = urlsplit(self.path)
        path = parsed.path or "/"
        if not self._security_check(method, path):
            return

        if path.startswith("/api/"):
            for spec in _REGISTERED_ROUTES:
                if spec.method != method:
                    continue
                m = spec.pattern.fullmatch(path)
                if m:
                    params = {k: unquote(v) for k, v in m.groupdict().items()}
                    query = parse_qs(parsed.query, keep_blank_values=False)
                    handler = getattr(self, spec.handler_name)
                    try:
                        handler(params=params, query=query)
                    except ValueError as exc:
                        self._send_json(400, {"detail": str(exc)})
                    except KeyError as exc:
                        self._send_json(404, {"detail": str(exc).strip("'")})
                    except FileNotFoundError as exc:
                        self._send_json(404, {"detail": str(exc)})
                    except Exception:
                        self._send_json(500, {"detail": "Internal server error"})
                    return
            self._send_json(404, {"detail": "API endpoint not found"})
            return

        if method == "GET":
            self._serve_static(path)
            return
        self._send_json(405, {"detail": "Method not allowed"})

    @_route("GET", "/api/health")
    def _handle_health(self, **_: Any) -> None:
        with self.server.presence_lock:
            active_clients = len(self.server.clients)
        self._send_json(
            200,
            {
                "status": "ok",
                "product": "CodeMetro",
                "auto_exit": self.server.auto_exit,
                "active_clients": active_clients,
                **describe_llm_status(),
            },
        )

    @_route("POST", "/api/heartbeat")
    def _handle_heartbeat(self, **_: Any) -> None:
        body = self._read_json_body()
        client_id = str(body.get("client_id") or "default")[:80]
        closing = bool(body.get("closing", False))
        active = self.server.record_heartbeat(client_id, closing=closing)
        self._send_json(200, {"status": "ok", "active_clients": active})

    @_route("GET", "/api/repos")
    def _handle_list_repos(self, **_: Any) -> None:
        repos = [r.to_dict() for r in self.server.store.list_repos()]
        self._send_json(200, repos)

    @_route("GET", "/api/repos/{owner}/{repo}")
    def _handle_get_repo(self, *, params: dict[str, str], **_: Any) -> None:
        bundle = self.server.store.load_bundle(params["owner"], params["repo"])
        if bundle is None:
            self._send_json(404, {"detail": "Repository not found"})
            return
        self._send_json(200, bundle.to_dict())

    def _require_repo_summary(self, owner: str, repo: str) -> RepoSummary | None:
        summary = self.server.store.get_repo(owner, repo)
        if summary is None:
            self._send_json(404, {"detail": "Repository not found"})
            return None
        return summary

    def _require_job(self, job_id: str) -> AnalyzeJob | None:
        with self.server.jobs_lock:
            job = self.server.jobs.get(job_id)
        if job is None:
            self._send_json(404, {"detail": "Job not found"})
            return None
        return job

    @_route("GET", "/api/repos/{owner}/{repo}/source")
    def _handle_get_source(
        self, *, params: dict[str, str], query: dict[str, list[str]], **_: Any
    ) -> None:
        rel_vals = query.get("path") or []
        if not rel_vals or not rel_vals[0].strip():
            raise ValueError("Missing `path` query parameter")
        rel_input = rel_vals[0].strip()

        summary = self._require_repo_summary(params["owner"], params["repo"])
        if summary is None:
            return

        repo_path = Path(summary.source).resolve() if summary.source else None
        if repo_path is None or not repo_path.is_dir():
            self._send_json(404, {"detail": "Local repository worktree unavailable"})
            return
        target = safe_repo_target(repo_path, rel_input)
        rel = target.relative_to(repo_path).as_posix()

        if is_sensitive_file(rel):
            self._send_json(403, {"detail": "Sensitive files are excluded"})
            return
        raw_bytes = read_bytes_nofollow(
            target, max_bytes=MAX_ANALYZED_FILE_BYTES, allow_truncate=True
        )
        if raw_bytes is None:
            self._send_json(404, {"detail": "File not found"})
            return
        if b"\x00" in raw_bytes[:1024]:
            raise ValueError("Binary file cannot be displayed")

        text = raw_bytes.decode("utf-8", errors="replace")
        lang, _ = detect_language(rel)
        self._send_json(
            200,
            {
                "file_path": rel,
                "abs_path": str(target),
                "language": lang,
                "content": text,
                "lines": text.count("\n") + 1,
            },
        )

    @_route("GET", "/api/repos/{owner}/{repo}/diff")
    def _handle_get_diff(
        self, *, params: dict[str, str], query: dict[str, list[str]], **_: Any
    ) -> None:
        summary = self._require_repo_summary(params["owner"], params["repo"])
        if summary is None:
            return

        base_vals = query.get("base") or []
        base_ref = base_vals[0].strip() if base_vals and base_vals[0].strip() else None

        repo_path = Path(summary.source).resolve() if summary.source else None
        if repo_path is None or not repo_path.is_dir():
            self._send_json(
                200,
                {
                    "available": False,
                    "reason": "Local repository worktree unavailable",
                    "base": "",
                    "resolved_base": "",
                    "branch": "",
                    "head_sha": "",
                    "analyzed_sha": summary.commit_sha,
                    "is_stale": False,
                    "suggested_bases": [],
                    "changed_files": [],
                },
            )
            return

        diff_info = compute_git_diff(repo_path, base_ref=base_ref)
        head_sha = str(diff_info.get("head_sha") or "")
        analyzed_sha = summary.commit_sha or ""
        is_stale = bool(
            head_sha and analyzed_sha and analyzed_sha != "HEAD" and head_sha != analyzed_sha
        )
        self._send_json(
            200,
            {
                **diff_info,
                "analyzed_sha": analyzed_sha,
                "is_stale": is_stale,
            },
        )

    @_route("POST", "/api/analyze")
    def _handle_analyze(self, **_: Any) -> None:
        body = self._read_json_body()
        source = str(body.get("source") or "").strip()
        if not source:
            raise ValueError("Missing `source` path or URL")
        owner = str(body["owner"]).strip() if body.get("owner") else None
        repo = str(body["repo"]).strip() if body.get("repo") else None
        semantic = bool(body.get("semantic", True))
        llm_mode = str(body.get("llm_mode") or "auto").strip().lower()
        if llm_mode not in {"auto", "off"}:
            llm_mode = "auto"

        job = self.server.enqueue_analyze(
            source=source,
            owner=owner,
            repo=repo,
            semantic=semantic,
            llm_mode=llm_mode,
        )
        self._send_json(200, {"job_id": job.job_id, "owner": job.owner, "repo": job.repo})

    @_route("GET", "/api/jobs/{job_id}")
    def _handle_get_job(self, *, params: dict[str, str], **_: Any) -> None:
        job = self._require_job(params["job_id"])
        if job is None:
            return
        with job.cond:
            self._send_json(
                200,
                {
                    "job_id": job.job_id,
                    "owner": job.owner,
                    "repo": job.repo,
                    "status": job.status,
                    "error": job.error,
                    "events": list(job.events),
                },
            )

    @_route("GET", "/api/jobs/{job_id}/events")
    def _handle_job_events(self, *, params: dict[str, str], **_: Any) -> None:
        job = self._require_job(params["job_id"])
        if job is None:
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self._write_common_headers(is_api=True)
        self.end_headers()

        cursor = 0
        try:
            while True:
                with job.cond:
                    while (
                        cursor >= len(job.events)
                        and job.status not in {"completed", "failed"}
                        and not self.server.shutdown_event.is_set()
                    ):
                        job.cond.wait(timeout=0.5)
                    batch = job.events[cursor:]
                    cursor = len(job.events)
                    done = job.status in {"completed", "failed"}
                for evt in batch:
                    chunk = f"event: progress\ndata: {json.dumps(evt)}\n\n".encode()
                    self.wfile.write(chunk)
                    self.wfile.flush()
                if done or self.server.shutdown_event.is_set():
                    break
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

    @_route("POST", "/api/export")
    def _handle_export(self, **_: Any) -> None:
        body = self._read_json_body()
        owner = str(body.get("owner") or "").strip()
        repo = str(body.get("repo") or "").strip()
        if not owner or not repo:
            raise ValueError("Missing `owner` and `repo`")
        include_source = bool(body.get("include_source", False))

        exports_root = (self.server.store.data_dir / "exports").resolve()
        slug = f"{sanitize_identifier(owner)}_{sanitize_identifier(repo)}"
        dest = (exports_root / slug).resolve()
        if not dest.is_relative_to(exports_root):
            raise ValueError("Invalid export destination")

        res = export_static_site(
            self.server.store,
            owner,
            repo,
            dest,
            include_source=include_source,
            frontend_dist=self.server.frontend_dist,
        )
        self._send_json(
            200,
            {
                "output_dir": str(res.output_dir),
                "manifest_path": str(res.manifest_path),
                "repo_json_path": str(res.repo_json_path),
                "badge_path": str(res.badge_path),
                "transit_map_path": str(res.transit_map_path),
            },
        )

    @_route("POST", "/api/shutdown")
    def _handle_shutdown(self, **_: Any) -> None:
        self._send_json(200, {"status": "shutting_down"})
        timer = threading.Timer(0.05, self.server.request_shutdown)
        timer.daemon = True
        timer.start()

    def _serve_static(self, req_path: str) -> None:
        dist_root = self.server.frontend_dist
        if not (dist_root / "index.html").is_file():
            self._send_json(
                404,
                {
                    "detail": (
                        "Frontend build not found. Run `(cd frontend && bun run build)` "
                        "or use `codemetro dev`."
                    )
                },
                is_api=False,
            )
            return

        rel_str = unquote(req_path).lstrip("/")
        if not rel_str:
            rel_str = "index.html"

        cand = (dist_root / rel_str).resolve()
        if not cand.is_relative_to(dist_root) or not cand.is_file():
            cand = (dist_root / "index.html").resolve()

        data = cand.read_bytes()
        ctype = _MIME_OVERRIDES.get(cand.suffix.lower())
        if not ctype:
            guessed, _ = mimetypes.guess_type(str(cand))
            ctype = guessed or "application/octet-stream"

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self._write_common_headers(is_api=False)
        self.end_headers()
        self.wfile.write(data)


def create_server(
    *,
    host: str = "127.0.0.1",
    port: int = 8787,
    store: RepoStore | None = None,
    frontend_dist: Path | None = None,
    shutdown_event: threading.Event | None = None,
    auto_exit: bool = False,
    auto_exit_grace: float = 15.0,
) -> TransitHTTPServer:
    """Instantiate a configured `TransitHTTPServer` bound to `(host, port)`."""
    if host.strip().lower() not in {"127.0.0.1", "localhost"}:
        raise ValueError(f"CodeMetro only binds to localhost/127.0.0.1, got: {host}")
    return TransitHTTPServer(
        (host, port),
        store=store,
        frontend_dist=frontend_dist,
        shutdown_event=shutdown_event,
        auto_exit=auto_exit,
        auto_exit_grace=auto_exit_grace,
    )
