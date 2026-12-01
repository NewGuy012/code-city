"""Single-pass HEAD repository analysis pipeline outputting a `TransitBundle`."""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from codemetro.analyzer.git_history import parse_head_git_signals, resolve_git_repo
from codemetro.analyzer.graph_builder import CodeGraph, build_code_graph
from codemetro.analyzer.journey_synthesizer import synthesize_journeys
from codemetro.analyzer.llm_synthesizer import enrich_journeys_with_llm
from codemetro.analyzer.semantic import (
    RepoDocsContext,
    extract_repo_docs_context,
    match_doc_for_file,
)
from codemetro.analyzer.treesitter_core import AstFileInfo, scan_worktree_ast
from codemetro.fs_utils import is_sensitive_file, safe_read_text
from codemetro.models import (
    TRANSIT_SCHEMA_VERSION,
    FileEntry,
    GitSignals,
    RepoSummary,
    TransitBundle,
    TransitLine,
)
from codemetro.storage.llm_cache import LlmSummaryCache
from codemetro.storage.store import RepoStore, infer_owner_repo

ProgressCallback = Callable[[dict[str, Any]], None]


def _emit(
    cb: ProgressCallback | None,
    stage: str,
    message: str,
    percent: float,
) -> None:
    if cb is not None:
        cb({"stage": stage, "message": message, "percent": round(percent, 1)})


def _deterministic_file_summary(
    rel_path: str,
    info: AstFileInfo,
    docs_ctx: RepoDocsContext,
) -> str:
    if info.module_doc:
        return info.module_doc
    doc_match = match_doc_for_file(docs_ctx, rel_path)
    if doc_match:
        return doc_match
    if info.endpoints:
        return f"Defines endpoints: {', '.join(info.endpoints[:3])}."
    if info.symbols:
        names = ", ".join(s.name for s in info.symbols[:4])
        return f"{info.language.title()} module defining {names}."
    if info.signals.get("is_test"):
        return f"Test suite for {Path(rel_path).stem}."
    return f"{info.language.title()} source file ({info.sloc} SLOC)."


def _baseline_overview(
    repo_slug: str,
    repo_kind: str,
    docs_ctx: RepoDocsContext,
    lines: list[TransitLine],
    lang_counts: dict[str, int],
) -> tuple[str, str]:
    top_langs = ", ".join(
        f"{lang} ({cnt})" for lang, cnt in sorted(lang_counts.items(), key=lambda x: -x[1])[:4]
    )
    if docs_ctx.overview:
        overview = docs_ctx.overview
    else:
        overview = (
            f"{docs_ctx.title or repo_slug} is a {repo_kind.replace('_', ' ')} codebase "
            f"across {top_langs or 'multiple modules'}."
        )

    if lines:
        line_names = ", ".join(f"{ln.code} ({ln.name})" for ln in lines[:4])
        arch_summary = (
            f"Organized around {len(lines)} core Transit Lines: {line_names}. "
            f"Inspect any line to walk the code step-by-step."
        )
    else:
        arch_summary = (
            f"Indexed {sum(lang_counts.values())} source files across {top_langs or 'the repo'}."
        )
    return overview[:420], arch_summary[:380]


def _build_file_entries(
    ast_files: dict[str, AstFileInfo],
    graph: CodeGraph,
    lines: list[TransitLine],
    git_signals: dict[str, GitSignals],
    docs_ctx: RepoDocsContext,
) -> list[FileEntry]:
    file_line_ids: dict[str, list[str]] = {}
    for ln in lines:
        for st in ln.stops:
            bucket = file_line_ids.setdefault(st.file_path, [])
            if ln.id not in bucket:
                bucket.append(ln.id)

    entries: list[FileEntry] = []
    for rel, info in sorted(ast_files.items()):
        entries.append(
            FileEntry(
                file_path=rel,
                language=info.language,
                sloc=info.sloc,
                symbol_count=info.symbol_count,
                is_test=bool(info.signals.get("is_test")),
                summary=_deterministic_file_summary(rel, info, docs_ctx),
                line_ids=file_line_ids.get(rel, []),
                imports=graph.imports_by_file.get(rel, []),
                imported_by=graph.imported_by_file.get(rel, []),
                git_signals=git_signals.get(rel, GitSignals()),
                symbols=graph.symbols_by_file.get(rel, []),
            )
        )
    return entries


def analyze_repository(
    source: str,
    *,
    store: RepoStore | None = None,
    owner: str | None = None,
    repo: str | None = None,
    semantic: bool = True,
    llm_mode: str = "auto",
    on_progress: ProgressCallback | None = None,
) -> TransitBundle:
    """Analyze HEAD of a local or remote Git repo and persist its `TransitBundle` JSON."""
    repo_store = store or RepoStore()
    owner_slug, repo_slug = infer_owner_repo(source, owner=owner, repo=repo)
    full_slug = f"{owner_slug}/{repo_slug}"

    _emit(on_progress, "resolve", f"Resolving repository {source}...", 5.0)
    repo_path = resolve_git_repo(source, repo_store.data_dir / "clones")

    _emit(on_progress, "ast_scan", "Scanning HEAD AST & symbol signatures...", 22.0)
    ast_files = scan_worktree_ast(repo_path)
    docs_ctx = (
        extract_repo_docs_context(repo_path) if semantic else RepoDocsContext(title=repo_slug)
    )

    sources_by_file: dict[str, str] = {}
    for rel in ast_files:
        if is_sensitive_file(rel):
            continue
        txt = safe_read_text(repo_path, repo_path / rel)
        if txt is not None:
            sources_by_file[rel] = txt

    _emit(on_progress, "git_signals", "Computing 90-day Git churn & co-change signals...", 40.0)
    commit_sha, committed_at, git_signals = parse_head_git_signals(repo_path, set(ast_files.keys()))

    _emit(on_progress, "call_graph", "Building call graph & cross-boundary HTTP seams...", 58.0)
    graph = build_code_graph(repo_path, ast_files)

    _emit(on_progress, "journeys", "Synthesizing Express Transit Lines & Local stops...", 74.0)
    lines = synthesize_journeys(ast_files, graph, sources_by_file, git_signals, docs_ctx)

    lang_counts = dict(Counter(info.language for info in ast_files.values()))
    overview, arch_summary = _baseline_overview(
        full_slug, graph.repo_kind, docs_ctx, lines, lang_counts
    )

    llm_source = "ast"
    llm_model: str | None = None
    if llm_mode != "off" and lines:
        _emit(on_progress, "llm", "Enriching walkthrough narratives (cached/optional LLM)...", 88.0)
        cache = LlmSummaryCache(repo_store.data_dir / "llm_cache.sqlite")
        overview, arch_summary, llm_source, llm_model = enrich_journeys_with_llm(
            repo_slug=full_slug,
            overview=overview,
            arch_summary=arch_summary,
            lines=lines,
            docs_ctx=docs_ctx,
            cache=cache,
        )

    _emit(on_progress, "save", f"Saving TransitBundle for {full_slug}...", 96.0)
    unique_stations = {st.id for ln in lines for st in ln.stops}
    file_entries = _build_file_entries(ast_files, graph, lines, git_signals, docs_ctx)
    summary = RepoSummary(
        owner=owner_slug,
        repo=repo_slug,
        name=docs_ctx.title or repo_slug,
        source=str(repo_path),
        commit_sha=commit_sha,
        committed_at=committed_at,
        analyzed_at=datetime.now(UTC).isoformat(),
        repo_kind=graph.repo_kind,
        overview=overview,
        architecture_summary=arch_summary,
        total_files=len(file_entries),
        total_sloc=sum(info.sloc for info in ast_files.values()),
        line_count=len(lines),
        station_count=len(unique_stations),
        language_breakdown=lang_counts,
    )
    bundle = TransitBundle(
        schema_version=TRANSIT_SCHEMA_VERSION,
        repo=summary,
        lines=lines,
        files=file_entries,
        edges=graph.edges,
        llm_source=llm_source,
        llm_model=llm_model,
    )
    repo_store.save_bundle(bundle)
    _emit(on_progress, "completed", f"Completed {full_slug}", 100.0)
    return bundle
