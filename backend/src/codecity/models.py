"""Zero-dependency Python 3.12 dataclass domain models and JSON serialization for CodeMetro."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

TRANSIT_SCHEMA_VERSION = 1

LINE_PALETTE = (
    "#06b6d4",  # cyan
    "#f59e0b",  # amber
    "#10b981",  # emerald
    "#f43f5e",  # rose
    "#8b5cf6",  # violet
    "#3b82f6",  # blue
)


@dataclass(slots=True)
class GitSignals:
    """Rolling 90-day Git churn, bus-factor, and temporal co-change signals for a file."""

    churn_90d: int = 0
    bugfix_commits_90d: int = 0
    distinct_authors_90d: int = 0
    cochange_files: list[str] = field(default_factory=list)

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> GitSignals:
        if not isinstance(data, dict):
            return cls()
        return cls(
            churn_90d=int(data.get("churn_90d") or 0),
            bugfix_commits_90d=int(data.get("bugfix_commits_90d") or 0),
            distinct_authors_90d=int(data.get("distinct_authors_90d") or 0),
            cochange_files=[str(x) for x in (data.get("cochange_files") or [])],
        )


@dataclass(slots=True)
class SymbolNode:
    """Tree-sitter extracted symbol definition inside a repository file."""

    id: str
    file_path: str
    name: str
    kind: str
    exported: bool
    start_line: int
    end_line: int
    complexity: int = 1
    signature: str = ""
    doc: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SymbolNode:
        return cls(
            id=str(data["id"]),
            file_path=str(data["file_path"]),
            name=str(data["name"]),
            kind=str(data["kind"]),
            exported=bool(data.get("exported", False)),
            start_line=int(data.get("start_line", 1)),
            end_line=int(data.get("end_line", 1)),
            complexity=int(data.get("complexity", 1)),
            signature=str(data.get("signature", "")),
            doc=str(data.get("doc", "")),
        )


@dataclass(slots=True)
class CallEdge:
    """Directed dependency edge connecting symbols or files across the repository."""

    source_symbol: str
    target_symbol: str
    source_file: str
    target_file: str
    kind: str
    line: int = 0
    label: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CallEdge:
        return cls(
            source_symbol=str(data.get("source_symbol", "")),
            target_symbol=str(data.get("target_symbol", "")),
            source_file=str(data["source_file"]),
            target_file=str(data["target_file"]),
            kind=str(data.get("kind", "call")),
            line=int(data.get("line", 0)),
            label=str(data.get("label", "")),
        )


@dataclass(slots=True)
class CodeWindow:
    """Focused, non-sensitive code excerpt with spotlighted symbol line range."""

    file_path: str
    language: str
    start_line: int
    end_line: int
    highlight_start: int
    highlight_end: int
    code: str

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> CodeWindow | None:
        if not isinstance(data, dict):
            return None
        return cls(
            file_path=str(data["file_path"]),
            language=str(data.get("language", "other")),
            start_line=int(data.get("start_line", 1)),
            end_line=int(data.get("end_line", 1)),
            highlight_start=int(data.get("highlight_start", 1)),
            highlight_end=int(data.get("highlight_end", 1)),
            code=str(data.get("code", "")),
        )


@dataclass(slots=True)
class LocalStop:
    """Expandable helper, data model, callee, or linked test nested under an Express station."""

    symbol_id: str
    file_path: str
    name: str
    kind: str
    relation: str
    start_line: int
    end_line: int
    summary: str
    snippet: CodeWindow | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LocalStop:
        return cls(
            symbol_id=str(data.get("symbol_id", "")),
            file_path=str(data["file_path"]),
            name=str(data["name"]),
            kind=str(data.get("kind", "fn")),
            relation=str(data.get("relation", "helper")),
            start_line=int(data.get("start_line", 1)),
            end_line=int(data.get("end_line", 1)),
            summary=str(data.get("summary", "")),
            snippet=CodeWindow.from_dict(data.get("snippet")),
        )


@dataclass(slots=True)
class StationStop:
    """One Express station along a Transit Line, sharing `id` across intersecting lines."""

    id: str
    step_index: int
    title: str
    file_path: str
    symbol_id: str | None
    symbol_name: str
    start_line: int
    end_line: int
    role: str
    input_summary: str
    transform_summary: str
    output_summary: str
    narrative: str
    edge_to_next: str | None = None
    local_stops: list[LocalStop] = field(default_factory=list)
    snippet: CodeWindow | None = None
    git_signals: GitSignals = field(default_factory=GitSignals)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> StationStop:
        return cls(
            id=str(data["id"]),
            step_index=int(data.get("step_index", 0)),
            title=str(data.get("title", "")),
            file_path=str(data["file_path"]),
            symbol_id=(str(data["symbol_id"]) if data.get("symbol_id") is not None else None),
            symbol_name=str(data.get("symbol_name", "")),
            start_line=int(data.get("start_line", 1)),
            end_line=int(data.get("end_line", 1)),
            role=str(data.get("role", "service")),
            input_summary=str(data.get("input_summary", "")),
            transform_summary=str(data.get("transform_summary", "")),
            output_summary=str(data.get("output_summary", "")),
            narrative=str(data.get("narrative", "")),
            edge_to_next=(
                str(data["edge_to_next"]) if data.get("edge_to_next") is not None else None
            ),
            local_stops=[LocalStop.from_dict(ls) for ls in (data.get("local_stops") or [])],
            snippet=CodeWindow.from_dict(data.get("snippet")),
            git_signals=GitSignals.from_dict(data.get("git_signals")),
        )


@dataclass(slots=True)
class TransitLine:
    """One core user journey or data pipeline synthesized for codebase onboarding."""

    id: str
    name: str
    code: str
    color: str
    summary: str
    trigger: str
    stops: list[StationStop] = field(default_factory=list)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TransitLine:
        return cls(
            id=str(data["id"]),
            name=str(data["name"]),
            code=str(data.get("code", "L1")),
            color=str(data.get("color", LINE_PALETTE[0])),
            summary=str(data.get("summary", "")),
            trigger=str(data.get("trigger", "")),
            stops=[StationStop.from_dict(st) for st in (data.get("stops") or [])],
        )


@dataclass(slots=True)
class FileEntry:
    """Indexed repository file entry for the Station Yard / File Index and graph BFS."""

    file_path: str
    language: str
    sloc: int
    symbol_count: int
    is_test: bool
    summary: str
    line_ids: list[str] = field(default_factory=list)
    imports: list[str] = field(default_factory=list)
    imported_by: list[str] = field(default_factory=list)
    git_signals: GitSignals = field(default_factory=GitSignals)
    symbols: list[SymbolNode] = field(default_factory=list)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> FileEntry:
        return cls(
            file_path=str(data["file_path"]),
            language=str(data.get("language", "other")),
            sloc=int(data.get("sloc", 0)),
            symbol_count=int(data.get("symbol_count", 0)),
            is_test=bool(data.get("is_test", False)),
            summary=str(data.get("summary", "")),
            line_ids=[str(x) for x in (data.get("line_ids") or [])],
            imports=[str(x) for x in (data.get("imports") or [])],
            imported_by=[str(x) for x in (data.get("imported_by") or [])],
            git_signals=GitSignals.from_dict(data.get("git_signals")),
            symbols=[SymbolNode.from_dict(sym) for sym in (data.get("symbols") or [])],
        )


@dataclass(slots=True)
class RepoSummary:
    """Catalog metadata and high-level architecture summary for an analyzed repository."""

    owner: str
    repo: str
    name: str
    source: str
    commit_sha: str
    committed_at: str
    analyzed_at: str
    repo_kind: str
    overview: str
    architecture_summary: str = ""
    total_files: int = 0
    total_sloc: int = 0
    line_count: int = 0
    station_count: int = 0
    language_breakdown: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RepoSummary:
        raw_langs = data.get("language_breakdown") or {}
        return cls(
            owner=str(data["owner"]),
            repo=str(data["repo"]),
            name=str(data.get("name", data["repo"])),
            source=str(data.get("source", "")),
            commit_sha=str(data.get("commit_sha", "HEAD")),
            committed_at=str(data.get("committed_at", "")),
            analyzed_at=str(data.get("analyzed_at", "")),
            repo_kind=str(data.get("repo_kind", "library")),
            overview=str(data.get("overview", "")),
            architecture_summary=str(data.get("architecture_summary", "")),
            total_files=int(data.get("total_files", 0)),
            total_sloc=int(data.get("total_sloc", 0)),
            line_count=int(data.get("line_count", 0)),
            station_count=int(data.get("station_count", 0)),
            language_breakdown={str(k): int(v) for k, v in raw_langs.items()},
        )


@dataclass(slots=True)
class TransitBundle:
    """Complete HEAD transit map, call graph, and file index bundle for a repository."""

    schema_version: int
    repo: RepoSummary
    lines: list[TransitLine]
    files: list[FileEntry]
    edges: list[CallEdge]
    llm_source: str = "ast"
    llm_model: str | None = None
    bundled_sources: dict[str, str] | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TransitBundle:
        raw_sources = data.get("bundled_sources")
        bundled_sources = (
            {str(k): str(v) for k, v in raw_sources.items()}
            if isinstance(raw_sources, dict)
            else None
        )
        return cls(
            schema_version=int(data.get("schema_version", TRANSIT_SCHEMA_VERSION)),
            repo=RepoSummary.from_dict(data["repo"]),
            lines=[TransitLine.from_dict(ln) for ln in (data.get("lines") or [])],
            files=[FileEntry.from_dict(fe) for fe in (data.get("files") or [])],
            edges=[CallEdge.from_dict(ed) for ed in (data.get("edges") or [])],
            llm_source=str(data.get("llm_source", "ast")),
            llm_model=(str(data["llm_model"]) if data.get("llm_model") is not None else None),
            bundled_sources=bundled_sources,
        )
