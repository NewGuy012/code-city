"""Safe filesystem traversal, path validation, sensitive-file filtering, and toolchain lookup."""

from __future__ import annotations

import json
import os
import re
import shutil
import stat
import threading
from pathlib import Path
from typing import Any

SKIP_DIRS = frozenset(
    {
        ".git",
        "node_modules",
        ".venv",
        "venv",
        "target",
        "dist",
        "build",
        "__pycache__",
        ".next",
        ".turbo",
        ".codemetro",
        ".pytest_cache",
        ".ruff_cache",
        "coverage",
    }
)

SKIP_EXTENSIONS = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".ico",
        ".svg",
        ".woff",
        ".woff2",
        ".ttf",
        ".eot",
        ".wasm",
        ".pdf",
        ".zip",
        ".tar",
        ".gz",
        ".parquet",
        ".pyc",
        ".so",
        ".dylib",
        ".dll",
        ".exe",
        ".bin",
    }
)

SKIP_FILENAMES = frozenset(
    {
        "uv.lock",
        "bun.lock",
        "bun.lockb",
        "package-lock.json",
        "pnpm-lock.yaml",
        "yarn.lock",
        "Cargo.lock",
        "go.sum",
        "poetry.lock",
    }
)

MAX_ANALYZED_FILE_BYTES = 512 * 1024

_SENSITIVE_NAME_RE = re.compile(
    r"(?:^\.env(?:\.|$)|\.pem$|\.key$|\.p12$|\.pfx$|\.npmrc$|\.pypirc$|\.netrc$|"
    r"id_rsa|id_ed25519|secret|credential|password)",
    re.I,
)
_SENSITIVE_DIR_PARTS = frozenset({"secrets", ".secrets", "credentials", ".aws", ".ssh"})


def is_sensitive_file(file_path: str) -> bool:
    """Return True if `file_path` looks like an env file, private key, cert, or secret."""
    p = Path(file_path)
    if any(part.lower() in _SENSITIVE_DIR_PARTS for part in p.parts[:-1]):
        return True
    return bool(_SENSITIVE_NAME_RE.search(p.name))


def _walk_no_symlink(root_res: Path, rel: Path) -> Path:
    cur = root_res
    for part in rel.parts:
        if part in ("", "."):
            continue
        cur = cur.parent if part == ".." else cur / part
        if cur.is_symlink():
            raise ValueError(f"Refusing symlink target path: {rel}")
    return cur.resolve()


def safe_repo_target(repo_root: Path, rel_path: str) -> Path:
    """Validate that `rel_path` stays inside `repo_root`, has no symlinks, and avoids `.git`."""
    if not rel_path or any(ch in rel_path for ch in ("\x00", "\n", "\r")):
        raise ValueError("Invalid target path")
    rel = Path(rel_path)
    if rel.is_absolute():
        raise ValueError(f"Absolute target path is not allowed: {rel_path}")
    root = repo_root.resolve()
    cand = _walk_no_symlink(root, rel)
    if cand == root or not cand.is_relative_to(root):
        raise ValueError(f"Unsafe target path outside repo root: {rel_path}")
    if ".git" in cand.relative_to(root).parts:
        raise ValueError(f"Refusing path inside .git: {rel_path}")
    return cand


def read_bytes_nofollow(
    path: Path,
    *,
    max_bytes: int = MAX_ANALYZED_FILE_BYTES,
    allow_truncate: bool = False,
) -> bytes | None:
    """Read regular non-symlink bytes from `path` up to `max_bytes`."""
    if not hasattr(os, "O_NOFOLLOW") and path.is_symlink():
        return None
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        return None
    try:
        fh = os.fdopen(fd, "rb")
    except OSError:
        os.close(fd)
        return None
    with fh:
        try:
            st = os.fstat(fh.fileno())
            if not stat.S_ISREG(st.st_mode):
                return None
            if not allow_truncate and st.st_size > max_bytes:
                return None
            raw = fh.read(max_bytes if allow_truncate else max_bytes + 1)
        except OSError:
            return None
    if not allow_truncate and len(raw) > max_bytes:
        return None
    return raw


def read_text_limited(path: Path, *, max_bytes: int = MAX_ANALYZED_FILE_BYTES) -> str | None:
    """Read UTF-8 text if `path` is a regular non-symlink, non-binary file within `max_bytes`."""
    raw = read_bytes_nofollow(path, max_bytes=max_bytes, allow_truncate=False)
    if raw is None or b"\x00" in raw[:1024]:
        return None
    return raw.decode("utf-8", errors="ignore")


def safe_read_text(
    root: Path,
    path: Path,
    *,
    max_bytes: int = MAX_ANALYZED_FILE_BYTES,
) -> str | None:
    """Read UTF-8 text only if `path` is a non-symlink text file inside `root`."""
    try:
        root_res = root.resolve()
        if path.is_absolute():
            if path.is_relative_to(root):
                rel = path.relative_to(root)
            elif path.is_relative_to(root_res):
                rel = path.relative_to(root_res)
            else:
                return None
        else:
            rel = path
        resolved = _walk_no_symlink(root_res, rel)
        if not resolved.is_relative_to(root_res):
            return None
        return read_text_limited(resolved, max_bytes=max_bytes)
    except ValueError:
        return None


def iter_repo_files(
    root: Path,
    *,
    names: frozenset[str] = frozenset(),
    prefixes: tuple[str, ...] = (),
    suffixes: tuple[str, ...] = (),
    max_depth: int | None = None,
) -> list[Path]:
    """Walk `root` without following symlinks, pruning build/vendor/git dirs."""
    root_res = root.resolve()
    matches: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root_res, followlinks=False):
        rel_parts = Path(dirpath).relative_to(root_res).parts
        if max_depth is not None and len(rel_parts) >= max_depth:
            dirnames[:] = []
        else:
            dirnames[:] = sorted(
                d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")
            )
        base = Path(dirpath)
        for fname in sorted(filenames):
            if names and fname not in names:
                continue
            if prefixes and not fname.startswith(prefixes):
                continue
            if suffixes and not fname.endswith(suffixes):
                continue
            cand = base / fname
            if not cand.is_symlink():
                matches.append(cand)
    return matches


def atomic_write_json(dest: Path, payload: Any, *, indent: int | None = 2) -> Path:
    """Atomically write JSON `payload` to `dest` via a same-directory temp file."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        raw = json.dumps(payload, indent=indent, ensure_ascii=False)
        if indent is not None:
            raw += "\n"
        tmp.write_text(raw, encoding="utf-8")
        os.replace(tmp, dest)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return dest


def truncate_text(text: Any, limit: int = 200) -> str:
    """Collapse whitespace and truncate cleanly at a word boundary."""
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return f"{cut}..." if cut else cleaned[:limit]


def find_bun() -> str | None:
    """Locate the `bun` executable in PATH or `$HOME/.bun/bin`."""
    found = shutil.which("bun")
    if found:
        return found
    home_bun = Path.home() / ".bun" / "bin" / "bun"
    return str(home_bun) if home_bun.exists() else None
