"""Zero-dependency Python 3.12 dataclass domain models and JSON serialization for CodeMetro."""

from __future__ import annotations

import functools
import types
from dataclasses import MISSING, asdict, dataclass, field, fields, is_dataclass
from typing import Any, Self, Union, get_args, get_origin, get_type_hints

TRANSIT_SCHEMA_VERSION = 1

LINE_PALETTE = (
    "#06b6d4",  # cyan
    "#f59e0b",  # amber
    "#10b981",  # emerald
    "#f43f5e",  # rose
    "#8b5cf6",  # violet
    "#3b82f6",  # blue
)


@functools.lru_cache(maxsize=32)
def _cached_hints(cls: type[Any]) -> dict[str, Any]:
    return get_type_hints(cls)


def _coerce_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        low = value.strip().lower()
        if low in {"true", "1", "yes"}:
            return True
        if low in {"false", "0", "no", ""}:
            return False
    return bool(value)


def _coerce_value(tp: Any, value: Any) -> Any:
    origin = get_origin(tp)
    if origin in (types.UnionType, Union):
        args = [a for a in get_args(tp) if a is not type(None)]
        if len(args) == 1:
            tp = args[0]
            origin = get_origin(tp)
    if is_dataclass(tp) and isinstance(tp, type):
        if not isinstance(value, dict):
            return None
        return tp.from_dict(value) if hasattr(tp, "from_dict") else _dataclass_from_dict(tp, value)
    if origin is list:
        elem_tp = get_args(tp)[0]
        return [_coerce_value(elem_tp, x) for x in value] if isinstance(value, list) else []
    if origin is dict:
        k_tp, v_tp = get_args(tp)
        if not isinstance(value, dict):
            return {}
        return {_coerce_value(k_tp, k): _coerce_value(v_tp, v) for k, v in value.items()}
    if tp is bool:
        return _coerce_bool(value)
    if tp is int and value == "":
        return 0
    if tp in (str, int, float):
        return tp(value)
    return value


def _dataclass_from_dict[T](cls: type[T], data: dict[str, Any]) -> T:
    if not isinstance(data, dict):
        raise ValueError(f"Expected dict for {cls.__name__}")
    hints = _cached_hints(cls)
    kwargs: dict[str, Any] = {}
    for f in fields(cls):  # type: ignore[arg-type]
        raw = data.get(f.name)
        if raw is not None:
            coerced = _coerce_value(hints[f.name], raw)
            if coerced is not None or f.default is None:
                kwargs[f.name] = coerced
                continue
        if f.default is not MISSING:
            kwargs[f.name] = f.default
        elif f.default_factory is not MISSING:
            kwargs[f.name] = f.default_factory()
        else:
            raise KeyError(f.name)
    return cls(**kwargs)


class _DictModel:
    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Self:
        return _dataclass_from_dict(cls, data)


@dataclass(slots=True)
class GitSignals(_DictModel):
    """Rolling 90-day Git churn, bus-factor, and temporal co-change signals for a file."""

    churn_90d: int = 0
    bugfix_commits_90d: int = 0
    distinct_authors_90d: int = 0
    cochange_files: list[str] = field(default_factory=list)


@dataclass(slots=True)
class SymbolNode(_DictModel):
    """Tree-sitter extracted symbol definition inside a repository file."""

    id: str
    file_path: str
    name: str
    kind: str
    exported: bool = False
    start_line: int = 1
    end_line: int = 1
    signature: str = ""
    doc: str = ""


@dataclass(slots=True)
class CallEdge(_DictModel):
    """Directed dependency edge connecting symbols or files across the repository."""

    source_file: str
    target_file: str
    source_symbol: str = ""
    target_symbol: str = ""
    kind: str = "call"
    line: int = 0
    label: str = ""


@dataclass(slots=True)
class CodeWindow(_DictModel):
    """Focused, non-sensitive code excerpt with spotlighted symbol line range."""

    file_path: str
    language: str = "other"
    start_line: int = 1
    end_line: int = 1
    highlight_start: int = 1
    highlight_end: int = 1
    code: str = ""


@dataclass(slots=True)
class LocalStop(_DictModel):
    """Expandable helper, data model, callee, or linked test nested under an Express station."""

    file_path: str
    name: str
    symbol_id: str = ""
    kind: str = "fn"
    relation: str = "helper"
    start_line: int = 1
    end_line: int = 1
    summary: str = ""
    snippet: CodeWindow | None = None


@dataclass(slots=True)
class StationStop(_DictModel):
    """One Express station along a Transit Line, sharing `id` across intersecting lines."""

    id: str
    file_path: str
    step_index: int = 0
    title: str = ""
    symbol_id: str | None = None
    symbol_name: str = ""
    start_line: int = 1
    end_line: int = 1
    role: str = "service"
    input_summary: str = ""
    transform_summary: str = ""
    output_summary: str = ""
    narrative: str = ""
    edge_to_next: str | None = None
    local_stops: list[LocalStop] = field(default_factory=list)
    snippet: CodeWindow | None = None
    git_signals: GitSignals = field(default_factory=GitSignals)


@dataclass(slots=True)
class TransitLine(_DictModel):
    """One core user journey or data pipeline synthesized for codebase onboarding."""

    id: str
    name: str
    code: str = "L1"
    color: str = LINE_PALETTE[0]
    summary: str = ""
    trigger: str = ""
    stops: list[StationStop] = field(default_factory=list)


@dataclass(slots=True)
class FileEntry(_DictModel):
    """Indexed repository file entry for the File Index and graph BFS."""

    file_path: str
    language: str = "other"
    sloc: int = 0
    symbol_count: int = 0
    is_test: bool = False
    summary: str = ""
    line_ids: list[str] = field(default_factory=list)
    imports: list[str] = field(default_factory=list)
    imported_by: list[str] = field(default_factory=list)
    git_signals: GitSignals = field(default_factory=GitSignals)
    symbols: list[SymbolNode] = field(default_factory=list)


@dataclass(slots=True)
class RepoSummary(_DictModel):
    """Catalog metadata and high-level summary for an analyzed repository."""

    owner: str
    repo: str
    name: str = ""
    source: str = ""
    commit_sha: str = "HEAD"
    committed_at: str = ""
    analyzed_at: str = ""
    repo_kind: str = "library"
    overview: str = ""
    total_files: int = 0
    total_sloc: int = 0
    line_count: int = 0
    station_count: int = 0
    language_breakdown: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RepoSummary:
        summary = _dataclass_from_dict(cls, data)
        if "name" not in data:
            summary.name = summary.repo
        return summary


@dataclass(slots=True)
class TransitBundle(_DictModel):
    """Complete HEAD transit map, call graph, and file index bundle for a repository."""

    repo: RepoSummary
    schema_version: int = TRANSIT_SCHEMA_VERSION
    lines: list[TransitLine] = field(default_factory=list)
    files: list[FileEntry] = field(default_factory=list)
    edges: list[CallEdge] = field(default_factory=list)
    llm_source: str = "ast"
    llm_model: str | None = None
    bundled_sources: dict[str, str] | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
