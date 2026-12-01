"""Atomic JSON bundle storage and repository catalog under `.codemetro/`."""

from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path
from typing import Any

from codemetro.models import RepoSummary, TransitBundle


def default_data_dir() -> Path:
    """Resolve the local `.codemetro/` directory from `CODEMETRO_DATA_DIR` or cwd."""
    env_dir = os.environ.get("CODEMETRO_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (Path.cwd() / ".codemetro").resolve()


def sanitize_identifier(raw: str) -> str:
    """Convert an arbitrary owner or repo string into a safe filename/URL slug."""
    cleaned = re.sub(r"[^a-zA-Z0-9_]", "_", raw.strip().lower())
    cleaned = re.sub(r"_+", "_", cleaned).strip("_")
    if not cleaned:
        cleaned = "repo"
    if cleaned[0].isdigit():
        cleaned = f"r_{cleaned}"
    return cleaned


def infer_owner_repo(
    source: str,
    owner: str | None = None,
    repo: str | None = None,
) -> tuple[str, str]:
    """Derive clean `(owner, repo)` identifiers from a local path or Git URL."""
    if owner and repo:
        return sanitize_identifier(owner), sanitize_identifier(repo)

    cleaned = source.strip().rstrip("/")
    if cleaned.endswith(".git"):
        cleaned = cleaned[:-4]

    if "://" in cleaned or cleaned.startswith("git@"):
        parts = [p for p in re.split(r"[/:]", cleaned) if p]
        inferred_repo = parts[-1] if parts else "repo"
        inferred_owner = parts[-2] if len(parts) >= 2 else "git"
    else:
        path = Path(cleaned).expanduser().resolve()
        inferred_repo = path.name or "repo"
        inferred_owner = path.parent.name or "local"

    return (
        sanitize_identifier(owner or inferred_owner),
        sanitize_identifier(repo or inferred_repo),
    )


def _atomic_write_json(dest: Path, payload: Any) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, dest)
    return dest


class RepoStore:
    """Persists HEAD `TransitBundle` JSON files and a fast `RepoSummary` catalog index."""

    def __init__(self, data_dir: Path | None = None) -> None:
        self.data_dir = (data_dir or default_data_dir()).resolve()
        self.repos_dir = self.data_dir / "repos"
        self.index_path = self.data_dir / "index.json"
        self._lock = threading.RLock()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.repos_dir.mkdir(parents=True, exist_ok=True)

    def bundle_path(self, owner: str, repo: str) -> Path:
        """Return safe on-disk path `.codemetro/repos/<owner>__<repo>.json`."""
        o = sanitize_identifier(owner)
        r = sanitize_identifier(repo)
        cand = (self.repos_dir / f"{o}__{r}.json").resolve()
        if not cand.is_relative_to(self.repos_dir):
            raise ValueError(f"Unsafe repository slug: {owner}/{repo}")
        return cand

    def save_bundle(self, bundle: TransitBundle) -> Path:
        """Atomically persist `bundle` and update `.codemetro/index.json`."""
        with self._lock:
            dest = self.bundle_path(bundle.repo.owner, bundle.repo.repo)
            _atomic_write_json(dest, bundle.to_dict())

            existing = [
                item
                for item in self._read_index_unlocked()
                if not (item.owner == bundle.repo.owner and item.repo == bundle.repo.repo)
            ]
            existing.append(bundle.repo)
            existing.sort(key=lambda r: (r.analyzed_at, r.owner, r.repo), reverse=True)
            _atomic_write_json(self.index_path, [item.to_dict() for item in existing])
            return dest

    def load_bundle(self, owner: str, repo: str) -> TransitBundle | None:
        """Load the stored `TransitBundle` for `owner/repo`, or None if missing."""
        with self._lock:
            path = self.bundle_path(owner, repo)
            if not path.is_file():
                return None
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(raw, dict):
                    return None
                return TransitBundle.from_dict(raw)
            except Exception:
                return None

    def list_repos(self) -> list[RepoSummary]:
        """List all analyzed repositories sorted by most recent analysis."""
        with self._lock:
            items = self._read_index_unlocked()
            if items or not any(self.repos_dir.glob("*.json")):
                return items
            return self._rebuild_index_unlocked()

    def get_repo(self, owner: str, repo: str) -> RepoSummary | None:
        """Look up a single repository summary by `(owner, repo)` slug."""
        o = sanitize_identifier(owner)
        r = sanitize_identifier(repo)
        for item in self.list_repos():
            if item.owner == o and item.repo == r:
                return item
        bundle = self.load_bundle(o, r)
        return bundle.repo if bundle is not None else None

    def _read_index_unlocked(self) -> list[RepoSummary]:
        if not self.index_path.is_file():
            return []
        try:
            raw = json.loads(self.index_path.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                return []
            items: list[RepoSummary] = []
            for entry in raw:
                if isinstance(entry, dict):
                    summary = RepoSummary.from_dict(entry)
                    if self.bundle_path(summary.owner, summary.repo).is_file():
                        items.append(summary)
            return items
        except Exception:
            return []

    def _rebuild_index_unlocked(self) -> list[RepoSummary]:
        items: list[RepoSummary] = []
        for path in sorted(self.repos_dir.glob("*.json")):
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("repo"), dict):
                    items.append(RepoSummary.from_dict(raw["repo"]))
            except Exception:
                continue
        items.sort(key=lambda r: (r.analyzed_at, r.owner, r.repo), reverse=True)
        _atomic_write_json(self.index_path, [item.to_dict() for item in items])
        return items
