"""Git repository resolution, 90-day commit/co-change signals, and safe diff inspection."""

from __future__ import annotations

import hashlib
import ipaddress
import os
import re
import shutil
import socket
import subprocess
import tempfile
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from codemetro.fs_utils import is_sensitive_file
from codemetro.models import GitSignals

BUGFIX_RE = re.compile(r"\b(fix|fixes|fixed|bug|hotfix|patch|crash|revert|error|issue)\b", re.I)
MAX_COCHANGE_FILES_PER_COMMIT = 35
ROLLING_WINDOW_DAYS = 90
MAX_LOG_COMMITS = 500
_REMOTE_PREFIXES = ("http://", "https://", "git@", "ssh://")
_SAFE_GIT_FLAGS = (
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.symlinks=false",
    "-c",
    "core.quotePath=false",
    "-c",
    "protocol.file.allow=never",
    "-c",
    "protocol.ext.allow=never",
    "-c",
    "http.followRedirects=false",
    "-c",
    "credential.helper=",
    "-c",
    "core.sshCommand=ssh -F /dev/null -o BatchMode=yes",
)
_HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")
_SAFE_USER_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_SAFE_GIT_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/~^@-]{0,119}$")
_DEFAULT_BASE_REFS = (
    ("main", "refs/heads/main"),
    ("master", "refs/heads/master"),
    ("origin/main", "refs/remotes/origin/main"),
    ("origin/master", "refs/remotes/origin/master"),
)


def _validate_remote_url(url: str) -> None:
    if url.startswith(("http://", "https://", "ssh://")):
        parsed = urlparse(url)
        if parsed.scheme in {"http", "https"} and (parsed.username or parsed.password):
            raise ValueError(f"Embedded credentials are not allowed in remote URL: {url}")
        if parsed.scheme == "ssh":
            if parsed.password:
                raise ValueError(f"Embedded password is not allowed in remote URL: {url}")
            if parsed.username and (
                parsed.username.startswith("-") or not _SAFE_USER_RE.fullmatch(parsed.username)
            ):
                raise ValueError(f"Invalid SSH username in remote URL: {url}")
        raw_host = parsed.hostname or ""
    elif url.startswith("git@"):
        user, after_at = url.split("@", 1)
        if not _SAFE_USER_RE.fullmatch(user) or user.startswith("-"):
            raise ValueError(f"Invalid SSH username in remote URL: {url}")
        raw_host = after_at.split(":", 1)[0].split("/", 1)[0].strip("[]")
    else:
        return

    host = raw_host.strip().lower().rstrip(".")
    if not host or host == "localhost" or host.endswith(".localhost"):
        raise ValueError(f"Refusing non-public remote host: {url}")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None:
        if not ip.is_global:
            raise ValueError(f"Refusing non-public remote IP: {url}")
        return

    if host.startswith("-") or not _HOST_RE.fullmatch(host):
        raise ValueError(f"Invalid remote host: {url}")

    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError(f"Cannot resolve remote host: {url}") from exc
    if not infos:
        raise ValueError(f"Cannot resolve remote host: {url}")
    for info in infos:
        addr = info[4][0].split("%", 1)[0]
        try:
            resolved_ip = ipaddress.ip_address(addr)
        except ValueError as exc:
            raise ValueError(f"Invalid resolved remote address: {url}") from exc
        if not resolved_ip.is_global:
            raise ValueError(f"Refusing non-public resolved remote IP: {url}")


def run_git(
    repo_path: Path | None,
    args: list[str],
    *,
    check: bool = True,
    extra_env: dict[str, str] | None = None,
    timeout: int = 60,
) -> subprocess.CompletedProcess[str]:
    """Run a git subcommand with hooks/symlinks/redirects disabled."""
    env = os.environ.copy()
    env.setdefault("GIT_TERMINAL_PROMPT", "0")
    if extra_env:
        env.update(extra_env)
    cmd = ["git", *_SAFE_GIT_FLAGS]
    if repo_path is not None:
        cmd.extend(["-C", str(repo_path)])
    cmd.extend(args)
    return subprocess.run(
        cmd,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=check,
        timeout=timeout,
    )


def resolve_git_repo(source: str, clones_dir: Path) -> Path:
    """Resolve a local repo path or shallow-clone a remote public Git URL into `clones_dir`."""
    cleaned = source.strip()
    if not cleaned or any(ch in cleaned for ch in ("\x00", "\n", "\r")):
        raise ValueError("Invalid repository source path or URL")

    local_candidate = Path(cleaned).expanduser()
    if local_candidate.exists():
        resolved = local_candidate.resolve()
        proc = run_git(resolved, ["rev-parse", "--show-toplevel"], check=False)
        if proc.returncode == 0 and proc.stdout.strip():
            return Path(proc.stdout.strip())
        if resolved.is_dir():
            return resolved
        raise FileNotFoundError(f"Git repository source not found: {source}")

    if (
        cleaned.startswith(_REMOTE_PREFIXES)
        and not cleaned.startswith("-")
        and not any(ch.isspace() for ch in cleaned)
    ):
        _validate_remote_url(cleaned)
        clones_root = clones_dir.resolve()
        clones_root.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:12]
        prefix = (
            re.sub(r"[^a-zA-Z0-9._-]+", "_", cleaned.rstrip("/").removesuffix(".git")).strip(".")
            or "repo"
        )[:80]
        dest = (clones_root / f"{prefix}_{digest}").resolve()
        if not dest.is_relative_to(clones_root) or dest == clones_root:
            raise ValueError(f"Unsafe clone destination for {source}")
        if (dest / ".git").exists():
            fetch = run_git(dest, ["fetch", "--depth", "120", "--quiet"], check=False, timeout=120)
            if fetch.returncode == 0:
                run_git(dest, ["reset", "--hard", "FETCH_HEAD"], check=False)
            return dest
        if dest.exists():
            shutil.rmtree(dest, ignore_errors=True)
        with tempfile.TemporaryDirectory(prefix=".clone_", dir=clones_root) as td:
            stage = Path(td) / "repo"
            run_git(
                None,
                [
                    "clone",
                    "--quiet",
                    "--depth",
                    "120",
                    "--no-recurse-submodules",
                    "--",
                    cleaned,
                    str(stage),
                ],
                timeout=120,
            )
            shutil.move(str(stage), str(dest))
        return dest

    raise FileNotFoundError(f"Git repository source not found: {source}")


def parse_head_git_signals(
    repo_path: Path,
    active_files: set[str] | None = None,
) -> tuple[str, dict[str, GitSignals]]:
    """Compute `(commit_sha, file -> GitSignals)` in one `git log` pass."""
    log_proc = run_git(
        repo_path,
        [
            "log",
            f"-n{MAX_LOG_COMMITS}",
            "--no-renames",
            "--numstat",
            "--format=__CODEMETRO_COMMIT__%H%x00%aI%x00%ae%x00%s",
        ],
        check=False,
    )
    if log_proc.returncode != 0 or not log_proc.stdout.strip():
        return "HEAD", {}

    file_commits: dict[str, set[str]] = defaultdict(set)
    file_lines: dict[str, int] = defaultdict(int)
    file_bugfixes: dict[str, int] = defaultdict(int)
    file_authors: dict[str, set[str]] = defaultdict(set)
    commit_files: dict[str, set[str]] = defaultdict(set)

    head_sha = "HEAD"
    head_dt: datetime | None = None
    cutoff_dt: datetime | None = None
    cur_sha = ""
    cur_in_window = False
    cur_author = ""
    cur_bugfix = False

    for line in log_proc.stdout.splitlines():
        if line.startswith("__CODEMETRO_COMMIT__"):
            parts = line.removeprefix("__CODEMETRO_COMMIT__").split("\x00", 3)
            if len(parts) < 4:
                cur_sha = ""
                cur_in_window = False
                continue
            cur_sha, ts_str, cur_author, subject = parts
            try:
                cur_dt = datetime.fromisoformat(ts_str).astimezone(UTC).replace(tzinfo=None)
            except ValueError:
                cur_dt = head_dt or datetime.now(UTC).replace(tzinfo=None)
            if head_dt is None:
                head_sha = cur_sha.strip() or "HEAD"
                head_dt = cur_dt
                cutoff_dt = head_dt - timedelta(days=ROLLING_WINDOW_DAYS)
            cur_in_window = cutoff_dt is not None and cur_dt >= cutoff_dt
            cur_bugfix = bool(BUGFIX_RE.search(subject))
            continue

        if not cur_sha or not line.strip():
            continue
        fields = line.split("\t", 2)
        if len(fields) != 3:
            continue
        ins_s, del_s, raw_fpath = fields
        fpath = raw_fpath.strip()
        if active_files is not None and fpath not in active_files:
            continue

        if fpath not in commit_files[cur_sha]:
            commit_files[cur_sha].add(fpath)

        if cur_in_window:
            ins = int(ins_s) if ins_s.isdigit() else 0
            dels = int(del_s) if del_s.isdigit() else 0
            if cur_sha not in file_commits[fpath]:
                file_commits[fpath].add(cur_sha)
                if cur_bugfix:
                    file_bugfixes[fpath] += 1
            file_lines[fpath] += ins + dels
            if cur_author:
                file_authors[fpath].add(cur_author)

    all_commit_counts: dict[str, int] = defaultdict(int)
    pair_counts: dict[tuple[str, str], int] = defaultdict(int)
    for files in commit_files.values():
        for f in files:
            all_commit_counts[f] += 1
        if 2 <= len(files) <= MAX_COCHANGE_FILES_PER_COMMIT:
            uniq = sorted(files)
            for idx, a in enumerate(uniq):
                for b in uniq[idx + 1 :]:
                    pair_counts[(a, b)] += 1

    cochanges: dict[str, list[tuple[float, int, str]]] = defaultdict(list)
    for (a, b), shared in pair_counts.items():
        if shared < 2:
            continue
        denom = min(all_commit_counts[a], all_commit_counts[b])
        if denom <= 0:
            continue
        ratio = shared / denom
        if ratio < 0.25:
            continue
        cochanges[a].append((ratio, shared, b))
        cochanges[b].append((ratio, shared, a))

    candidate_files = active_files if active_files is not None else set(file_commits.keys())
    signals: dict[str, GitSignals] = {}
    for fpath in candidate_files:
        n_commits = len(file_commits.get(fpath, ()))
        partners = sorted(cochanges.get(fpath, ()), reverse=True)[:5]
        cochange_list = [partner for _, _, partner in partners]
        if n_commits == 0 and not cochange_list:
            continue
        signals[fpath] = GitSignals(
            churn_90d=n_commits + min(50, file_lines.get(fpath, 0) // 40),
            bugfix_commits_90d=file_bugfixes.get(fpath, 0),
            distinct_authors_90d=len(file_authors.get(fpath, ())),
            cochange_files=cochange_list,
        )

    return head_sha, signals


def _validate_git_ref(ref: str) -> str:
    cleaned = ref.strip()
    if (
        not cleaned
        or ".." in cleaned
        or "@{" in cleaned
        or cleaned.endswith((".lock", "/"))
        or not _SAFE_GIT_REF_RE.fullmatch(cleaned)
    ):
        raise ValueError(f"Invalid git base ref: {ref}")
    return cleaned


def _resolve_commit_ref(repo_path: Path, ref: str) -> str | None:
    proc = run_git(
        repo_path,
        ["rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"],
        check=False,
    )
    if proc.returncode != 0:
        return None
    sha = proc.stdout.strip()
    return sha or None


def _git_nul_paths(repo_path: Path, args: list[str]) -> list[str]:
    proc = run_git(repo_path, args, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return []
    return [p for p in proc.stdout.split("\x00") if p]


def compute_git_diff(
    repo_path: Path,
    *,
    base_ref: str | None = None,
) -> dict[str, Any]:
    """Return non-sensitive changed files vs. default base (`main`/`master`), `working`, or ref."""
    inside_proc = run_git(repo_path, ["rev-parse", "--is-inside-work-tree"], check=False)
    if inside_proc.returncode != 0 or inside_proc.stdout.strip().lower() != "true":
        return {
            "available": False,
            "reason": "Not a git working tree",
            "base": "",
            "resolved_base": "",
            "branch": "",
            "head_sha": "",
            "suggested_bases": [],
            "changed_files": [],
        }

    head_sha = _resolve_commit_ref(repo_path, "HEAD") or ""
    branch_proc = run_git(repo_path, ["rev-parse", "--abbrev-ref", "HEAD"], check=False)
    branch_name = branch_proc.stdout.strip() if branch_proc.returncode == 0 else ""

    ref_shas: dict[str, str] = {}
    ref_proc = run_git(
        repo_path,
        [
            "for-each-ref",
            "--format=%(refname)\t%(objectname)",
            *(full for _, full in _DEFAULT_BASE_REFS),
        ],
        check=False,
    )
    if ref_proc.returncode == 0:
        for line in ref_proc.stdout.splitlines():
            full_ref, _, sha = line.partition("\t")
            if full_ref and sha:
                ref_shas[full_ref.strip()] = sha.strip()

    suggested: list[str] = []
    seen_base_shas: set[str] = set()
    primary_default: str | None = None
    for cand, full_ref in _DEFAULT_BASE_REFS:
        cand_sha = ref_shas.get(full_ref)
        if cand_sha is None:
            continue
        if primary_default is None:
            primary_default = cand
        if cand_sha not in seen_base_shas:
            suggested.append(cand)
            seen_base_shas.add(cand_sha)

    if head_sha:
        suggested.append("working")
        if _resolve_commit_ref(repo_path, "HEAD~1") is not None:
            suggested.append("HEAD~1")

    requested = base_ref.strip() if base_ref else ""
    if not requested:
        requested = primary_default or "working"

    resolved_base = "HEAD"
    if requested == "working":
        diff_target = "HEAD" if head_sha else None
    else:
        safe_ref = _validate_git_ref(requested)
        target_sha = _resolve_commit_ref(repo_path, safe_ref)
        if target_sha is None:
            raise ValueError(f"Unknown git base ref: {safe_ref}")
        resolved_base = target_sha
        if head_sha:
            mb_proc = run_git(repo_path, ["merge-base", target_sha, "HEAD"], check=False)
            if mb_proc.returncode == 0 and mb_proc.stdout.strip():
                resolved_base = mb_proc.stdout.strip()
        diff_target = resolved_base
        if safe_ref not in suggested:
            suggested.insert(0, safe_ref)

    diff_paths = set(
        _git_nul_paths(repo_path, ["ls-files", "--others", "--exclude-standard", "-z"])
    )
    if diff_target:
        diff_paths.update(
            _git_nul_paths(repo_path, ["diff", "--name-only", "-z", diff_target, "--"])
        )

    safe_files = sorted(
        fp
        for fp in diff_paths
        if fp
        and not fp.startswith((".git/", "/"))
        and ".." not in Path(fp).parts
        and not is_sensitive_file(fp)
    )

    return {
        "available": True,
        "base": requested,
        "resolved_base": resolved_base if head_sha else "",
        "branch": branch_name,
        "head_sha": head_sha,
        "suggested_bases": suggested,
        "changed_files": safe_files,
    }
