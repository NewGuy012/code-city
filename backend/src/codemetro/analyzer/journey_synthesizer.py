"""Deterministic Journey Synthesizer: mines 4-6 Express Transit Lines and Local stops."""

from __future__ import annotations

import re
from collections import defaultdict
from pathlib import Path

from codemetro.analyzer.graph_builder import CodeGraph, EntrypointCandidate
from codemetro.analyzer.semantic import RepoDocsContext, match_doc_for_file
from codemetro.analyzer.treesitter_core import AstFileInfo
from codemetro.fs_utils import is_sensitive_file
from codemetro.models import (
    LINE_PALETTE,
    CallEdge,
    CodeWindow,
    GitSignals,
    LocalStop,
    StationStop,
    SymbolNode,
    TransitLine,
)

_MAX_LINES = 6
_MAX_STOPS_PER_LINE = 8
_MIN_STOPS_RICH_REPO = 4
_MAX_LOCAL_STOPS = 6
_MAX_CODE_WINDOW_LINES = 110
_MAX_LOCAL_WINDOW_LINES = 50

_EXPORT_WORDS = ("export", "render", "emit", "badge", "svg", "write", "save", "store", "response")
_DATA_WORDS = (
    "store",
    "db",
    "cache",
    "sqlite",
    "repo",
    "model",
    "schema",
    "persist",
    "load",
    "save",
)


def _clean_text(text: str, limit: int = 200) -> str:
    collapsed = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(collapsed) <= limit:
        return collapsed
    cut = collapsed[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return f"{cut}..." if cut else collapsed[:limit]


def _human_symbol_title(file_path: str, sym_name: str, role: str) -> str:
    p = Path(file_path)
    stem = p.parent.name if p.stem in {"__init__", "index", "mod"} and p.parent.name else p.stem
    short = sym_name.rsplit(".", 1)[-1]
    if short == "__module__" or not short:
        return stem.replace("_", " ").title()
    clean = re.sub(r"^_+", "", short)
    # Split snake_case / camelCase into readable phrase
    words = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", clean).replace("_", " ").strip()
    if not words:
        return stem
    title = words[0].upper() + words[1:]
    if role == "ui" and not title.endswith(("View", "Pane", "Map", "Bar", "Modal", "Drawer")):
        return f"{title} UI"
    return title


def _canonical_station_id(file_path: str, sym_name: str) -> str:
    clean_sym = sym_name or "__module__"
    return f"{file_path}::{clean_sym}"


def _build_code_window(
    file_path: str,
    language: str,
    source_text: str | None,
    start_line: int,
    end_line: int,
    *,
    context_lines: int = 12,
    max_lines: int = _MAX_CODE_WINDOW_LINES,
) -> CodeWindow | None:
    if not source_text or is_sensitive_file(file_path):
        return None
    lines = source_text.splitlines()
    if not lines:
        return None
    total = len(lines)
    s_line = max(1, min(start_line, total))
    e_line = max(s_line, min(end_line, total))

    win_start = max(1, s_line - context_lines)
    win_end = min(total, e_line + context_lines)
    if win_end - win_start + 1 > max_lines:
        win_start = max(1, s_line - min(8, context_lines))
        win_end = min(total, win_start + max_lines - 1)
    hl_end = min(e_line, win_end)
    excerpt = "\n".join(lines[win_start - 1 : win_end])
    return CodeWindow(
        file_path=file_path,
        language=language,
        start_line=win_start,
        end_line=win_end,
        highlight_start=s_line,
        highlight_end=hl_end,
        code=excerpt,
    )


def _infer_station_role(
    file_path: str,
    sym: SymbolNode | None,
    info: AstFileInfo,
    step_idx: int,
    total_steps: int,
    outgoing_edge: CallEdge | None,
) -> str:
    if outgoing_edge is not None and outgoing_edge.kind == "http_seam":
        return "seam"
    low_path = file_path.lower()
    low_sym = (sym.name if sym else "").lower()

    if info.signals.get("ui_hints") or low_path.endswith((".tsx", ".jsx")):
        return "ui"
    if info.route_handlers or any(
        k in low_sym for k in ("handle_", "route", "endpoint", "do_get", "do_post")
    ):
        return "handler"
    if info.signals.get("db_hints") or any(w in low_path or w in low_sym for w in _DATA_WORDS):
        return "output" if step_idx == total_steps - 1 else "data"
    if step_idx == 0:
        return "entry"
    if step_idx == total_steps - 1 and any(w in low_path or w in low_sym for w in _EXPORT_WORDS):
        return "output"
    return "service"


def _summarize_in_does_out(
    file_path: str,
    sym: SymbolNode | None,
    info: AstFileInfo,
    role: str,
    outgoing_edge: CallEdge | None,
    incoming_edge: CallEdge | None,
    docs_ctx: RepoDocsContext,
) -> tuple[str, str, str, str]:
    sig = sym.signature if sym else ""
    doc = sym.doc if sym and sym.doc else info.module_doc
    readme_note = match_doc_for_file(docs_ctx, file_path)

    # IN
    if incoming_edge is not None and incoming_edge.kind == "http_seam":
        in_summary = f"HTTP {incoming_edge.label}"
    elif sig:
        params_part = sig.split("->", 1)[0].split("=>", 1)[0].strip()
        params_inner = params_part.strip("() ")
        if params_inner:
            param_names = [
                p.strip().split(":")[0].split("=")[0].strip()
                for p in params_inner.split(",")
                if p.strip() and p.strip() not in {"self", "cls"}
            ]
            in_summary = ", ".join(param_names[:4]) or "module state"
        else:
            in_summary = "no parameters"
    elif info.endpoints:
        in_summary = info.endpoints[0]
    else:
        in_summary = Path(file_path).name

    # DOES
    if doc:
        does_summary = _clean_text(doc, 110)
    elif role == "seam" and outgoing_edge is not None:
        does_summary = f"Sends {outgoing_edge.label} across API boundary"
    elif role == "ui":
        does_summary = f"Renders {sym.name if sym else Path(file_path).stem} interface"
    elif role == "handler":
        does_summary = f"Validates request and dispatches {sym.name if sym else 'handler'}"
    elif role in {"data", "output"}:
        does_summary = f"Persists or formats state in {Path(file_path).name}"
    else:
        does_summary = f"Processes data via {sym.name if sym else Path(file_path).stem}"

    # OUT
    if outgoing_edge is not None:
        if outgoing_edge.kind == "http_seam":
            out_summary = f"Calls {outgoing_edge.label}"
        else:
            tgt_short = outgoing_edge.target_symbol.split("::")[-1]
            out_summary = f"Passes control to {tgt_short} ({Path(outgoing_edge.target_file).name})"
    elif sig and ("->" in sig or "=>" in sig):
        sep = "->" if "->" in sig else "=>"
        ret = sig.split(sep, 1)[1].strip()
        out_summary = f"Returns {ret}" if ret else "Returns result"
    elif role == "ui":
        out_summary = "Updates rendered DOM / UI state"
    elif role in {"data", "output"}:
        out_summary = "Persisted artifact or JSON payload"
    else:
        out_summary = "Returns processed output"

    # NARRATIVE
    parts: list[str] = []
    if doc:
        parts.append(_clean_text(doc, 180))
    else:
        parts.append(
            f"`{sym.name if sym else Path(file_path).stem}` in `{file_path}` acts as a {role} step."
        )
    if readme_note and readme_note not in parts[0]:
        parts.append(_clean_text(readme_note, 130))
    if outgoing_edge is not None:
        tgt_file = Path(outgoing_edge.target_file).name
        if outgoing_edge.kind == "http_seam":
            parts.append(
                f"Crosses the HTTP boundary via `{outgoing_edge.label}` into `{tgt_file}`."
            )
        else:
            tgt_sym = outgoing_edge.target_symbol.split("::")[-1]
            parts.append(f"Next, it hands off to `{tgt_sym}` in `{tgt_file}`.")

    narrative = _clean_text(" ".join(parts), 320)
    return (
        _clean_text(in_summary, 90),
        _clean_text(does_summary, 110),
        _clean_text(out_summary, 100),
        narrative,
    )


def _edge_label(edge: CallEdge | None) -> str | None:
    if edge is None:
        return None
    if edge.kind == "http_seam":
        return edge.label
    tgt_short = edge.target_symbol.split("::")[-1]
    if edge.kind == "call":
        return f"calls {tgt_short}()"
    return f"imports {Path(edge.target_file).name}"


def _build_local_stops(
    file_path: str,
    sym: SymbolNode | None,
    graph: CodeGraph,
    ast_files: dict[str, AstFileInfo],
    sources_by_file: dict[str, str],
    express_file_set: set[str],
) -> list[LocalStop]:
    locals_out: list[LocalStop] = []
    seen_ids: set[str] = set()
    sym_id = sym.id if sym else f"{file_path}::__module__"

    def _add(
        target_sym: SymbolNode | None,
        target_file: str,
        relation: str,
        summary_hint: str = "",
    ) -> None:
        if len(locals_out) >= _MAX_LOCAL_STOPS:
            return
        lid = target_sym.id if target_sym else f"{target_file}::__module__"
        if lid == sym_id or lid in seen_ids:
            return
        seen_ids.add(lid)
        info = ast_files.get(target_file)
        lang = info.language if info else "other"
        sline = target_sym.start_line if target_sym else 1
        eline = (
            target_sym.end_line
            if target_sym
            else min(40, len((sources_by_file.get(target_file) or "").splitlines()) or 1)
        )
        name = target_sym.name if target_sym else Path(target_file).name
        kind = target_sym.kind if target_sym else "module"
        summary = (
            target_sym.doc
            if target_sym and target_sym.doc
            else summary_hint
            or (
                info.module_doc
                if info and info.module_doc
                else f"{relation} in {Path(target_file).name}"
            )
        )
        snippet = _build_code_window(
            target_file,
            lang,
            sources_by_file.get(target_file),
            sline,
            eline,
            context_lines=5,
            max_lines=_MAX_LOCAL_WINDOW_LINES,
        )
        locals_out.append(
            LocalStop(
                symbol_id=lid,
                file_path=target_file,
                name=name,
                kind=kind,
                relation=relation,
                start_line=sline,
                end_line=eline,
                summary=_clean_text(summary, 140),
                snippet=snippet,
            )
        )

    # 1. Linked tests pointing to `file_path`
    for edge in graph.edges:
        if edge.kind == "test_link" and edge.target_file == file_path:
            test_syms = graph.symbols_by_file.get(edge.source_file, ())
            t_sym = test_syms[0] if test_syms else None
            _add(t_sym, edge.source_file, "test", f"Tests {Path(file_path).name}")

    # 2. Direct callees not already Express stops on this line
    for edge in graph.edges:
        if edge.kind == "call" and (edge.source_symbol == sym_id or edge.source_file == file_path):
            if edge.target_file in express_file_set and edge.target_file != file_path:
                continue
            tgt_sym = graph.symbols_by_id.get(edge.target_symbol)
            _add(tgt_sym, edge.target_file, "callee" if edge.target_file != file_path else "helper")

    # 3. Data models / types in same file or imported files
    for cand_file in [file_path, *graph.imports_by_file.get(file_path, ())[:4]]:
        for cand_sym in graph.symbols_by_file.get(cand_file, ()):
            if cand_sym.kind in {"class", "struct", "interface", "type", "enum"}:
                _add(cand_sym, cand_file, "data_model")

    return locals_out


def _trace_chain(
    start: EntrypointCandidate,
    graph: CodeGraph,
    ast_files: dict[str, AstFileInfo],
    used_files: set[str],
    used_edges: set[tuple[str, str]],
) -> list[tuple[str, SymbolNode | None, CallEdge | None]]:
    """Trace an Express path (up to 8 stops) starting at `start`."""
    out_by_sym: dict[str, list[CallEdge]] = defaultdict(list)
    out_by_file: dict[str, list[CallEdge]] = defaultdict(list)
    for edge in graph.edges:
        if edge.kind in {"call", "http_seam", "import"}:
            out_by_sym[edge.source_symbol].append(edge)
            out_by_file[edge.source_file].append(edge)

    start_sym = graph.symbols_by_id.get(start.symbol_id) if start.symbol_id else None
    if start_sym is None or start_sym.kind in {"interface", "type", "enum", "const"}:
        syms = graph.symbols_by_file.get(start.file_path, ())
        start_sym = next(
            (s for s in syms if s.kind in {"fn", "component", "method", "hook", "class"}),
            start_sym or (syms[0] if syms else None),
        )

    chain: list[tuple[str, SymbolNode | None, CallEdge | None]] = [
        (start.file_path, start_sym, None)
    ]
    visited_files: set[str] = {start.file_path}

    cur_file = start.file_path
    cur_sym = start_sym

    for _ in range(_MAX_STOPS_PER_LINE - 1):
        cur_sym_id = cur_sym.id if cur_sym else f"{cur_file}::__module__"
        cand_edges = list(out_by_sym.get(cur_sym_id, ())) + list(out_by_file.get(cur_file, ()))

        best_edge: CallEdge | None = None
        best_score = -1e9

        for edge in cand_edges:
            if edge.target_file in visited_files:
                continue
            tgt_info = ast_files.get(edge.target_file)
            if tgt_info is None or tgt_info.signals.get("is_test"):
                continue

            score = 0.0
            if edge.kind == "http_seam":
                score += 45.0
            elif edge.kind == "call":
                score += 22.0
            else:
                score += 8.0

            if edge.source_symbol == cur_sym_id:
                score += 12.0

            # Prefer crossing directory/subsystem boundaries and exploring unseen files
            if Path(edge.target_file).parent != Path(cur_file).parent:
                score += 7.0
            if edge.target_file not in used_files:
                score += 10.0
            if (cur_file, edge.target_file) not in used_edges:
                score += 6.0

            # Slight boost if target still has outgoing reach to avoid dead-ends
            tgt_sym_id = edge.target_symbol
            if out_by_sym.get(tgt_sym_id) or out_by_file.get(edge.target_file):
                score += 5.0

            # Penalize jumping into pure type/config/style leaves; keep types as Local stops
            tgt_sym = graph.symbols_by_id.get(tgt_sym_id)
            tgt_syms = graph.symbols_by_file.get(edge.target_file, ())
            has_executable = any(
                s.kind in {"fn", "method", "component", "hook", "class"} for s in tgt_syms
            )
            if tgt_info.language in {"config", "markdown", "css"} or not has_executable:
                score -= 28.0
            elif tgt_sym is not None and tgt_sym.kind in {"interface", "type", "enum", "const"}:
                score -= 18.0

            if score > best_score:
                best_score = score
                best_edge = edge

        if best_edge is None or (len(chain) >= 3 and best_score < 0):
            break

        next_sym = graph.symbols_by_id.get(best_edge.target_symbol)
        if next_sym is None or next_sym.kind in {"interface", "type", "enum", "const"}:
            syms = graph.symbols_by_file.get(best_edge.target_file, ())
            next_sym = next(
                (s for s in syms if s.kind in {"fn", "component", "method", "hook", "class"}),
                next_sym or (syms[0] if syms else None),
            )

        chain.append((best_edge.target_file, next_sym, best_edge))
        visited_files.add(best_edge.target_file)
        cur_file = best_edge.target_file
        cur_sym = next_sym

    return chain


def _synthesize_line_name(
    idx: int,
    start: EntrypointCandidate,
    chain: list[tuple[str, SymbolNode | None, CallEdge | None]],
) -> tuple[str, str, str]:
    """Produce `(name, trigger, summary)` for one Transit Line."""
    has_seam = any(edge is not None and edge.kind == "http_seam" for _, _, edge in chain)
    seam_edge = next(
        (edge for _, _, edge in chain if edge is not None and edge.kind == "http_seam"),
        None,
    )

    if start.role == "handler":
        name = f"API {start.trigger}"
        trigger = start.trigger
    elif start.role == "ui":
        base = Path(start.file_path).stem
        if seam_edge is not None:
            name = f"{base} → {seam_edge.label}"
            trigger = f"UI action in {base} ({seam_edge.label})"
        else:
            name = f"{base} Workspace Flow"
            trigger = start.trigger
    elif start.role == "entry":
        stem = Path(start.file_path).stem
        last_stem = Path(chain[-1][0]).stem
        name = f"{stem.title()} → {last_stem.title()} Pipeline"
        trigger = start.trigger
    else:
        p = Path(start.file_path)
        short = start.symbol_name.rsplit(".", 1)[-1]
        if short in {"__init__", "index", "mod", "__module__"} and p.parent.name:
            short = p.parent.name
        spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", short).replace("_", " ").strip()
        pretty = " ".join(w[0].upper() + w[1:] for w in spaced.split() if w)
        name = f"{pretty} Journey"
        trigger = start.trigger

    stop_names = [Path(fp).name for fp, _, _ in chain]
    if len(stop_names) <= 3:
        chain_txt = " → ".join(stop_names)
    else:
        chain_txt = f"{stop_names[0]} → {' → '.join(stop_names[1:-1][:2])} → {stop_names[-1]}"
    seam_note = f" across `{seam_edge.label}`" if has_seam and seam_edge else ""
    summary = _clean_text(
        f"Follows {trigger}{seam_note}: {chain_txt} ({len(chain)} express stops).",
        200,
    )
    return _clean_text(name, 56), _clean_text(trigger, 72), summary


def synthesize_journeys(
    ast_files: dict[str, AstFileInfo],
    graph: CodeGraph,
    sources_by_file: dict[str, str],
    git_signals: dict[str, GitSignals],
    docs_ctx: RepoDocsContext,
) -> list[TransitLine]:
    """Synthesize 4-6 distinct Express Transit Lines (4-8 stops each when available)."""
    non_test_count = sum(1 for info in ast_files.values() if not info.signals.get("is_test"))
    min_stops = _MIN_STOPS_RICH_REPO if non_test_count >= 12 else 2

    candidates = list(graph.entrypoints)
    # Append fallback production files as candidate starts if entrypoints are sparse
    seen_cand_files = {c.file_path for c in candidates}
    for rel, info in sorted(ast_files.items()):
        if info.signals.get("is_test") or rel in seen_cand_files:
            continue
        if info.language in {"config", "markdown", "css"}:
            continue
        syms = graph.symbols_by_file.get(rel, ())
        sym = syms[0] if syms else None
        candidates.append(
            EntrypointCandidate(
                file_path=rel,
                symbol_id=sym.id if sym else None,
                symbol_name=sym.name if sym else Path(rel).stem,
                role="service",
                score=10.0,
                trigger=f"`{Path(rel).name}`",
                label=Path(rel).stem,
            )
        )

    selected: list[
        tuple[EntrypointCandidate, list[tuple[str, SymbolNode | None, CallEdge | None]]]
    ] = []
    used_files: set[str] = set()
    used_edges: set[tuple[str, str]] = set()
    used_start_files: set[str] = set()

    def _pick_pass(min_len: int, allow_shared_start_file: bool) -> None:
        for cand in candidates:
            if len(selected) >= _MAX_LINES:
                break
            if not allow_shared_start_file and cand.file_path in used_start_files:
                continue
            if any(
                c.file_path == cand.file_path and c.symbol_name == cand.symbol_name
                for c, _ in selected
            ):
                continue

            chain = _trace_chain(cand, graph, ast_files, used_files, used_edges)
            if len(chain) < min_len:
                continue

            chain_files = {fp for fp, _, _ in chain}
            # Reject near-duplicate lines (>70% file overlap with an existing line)
            too_similar = any(
                len(chain_files & {fp for fp, _, _ in ex_chain}) / max(1, len(chain_files)) > 0.7
                for _, ex_chain in selected
            )
            if too_similar:
                continue

            selected.append((cand, chain))
            used_start_files.add(cand.file_path)
            used_files.update(chain_files)
            for _, _, edge in chain:
                if edge is not None:
                    used_edges.add((edge.source_file, edge.target_file))

    _pick_pass(min_stops, allow_shared_start_file=False)
    if len(selected) < 4:
        _pick_pass(max(2, min_stops - 1), allow_shared_start_file=False)
    if len(selected) < 4:
        _pick_pass(2, allow_shared_start_file=True)

    # Last resort on ultra-tiny repos (1-2 files total): include single-file entrypoint
    if not selected and candidates:
        cand = candidates[0]
        chain = _trace_chain(cand, graph, ast_files, used_files, used_edges)
        if chain:
            selected.append((cand, chain))

    lines: list[TransitLine] = []
    for idx, (cand, chain) in enumerate(selected[:_MAX_LINES]):
        code = f"L{idx + 1}"
        color = LINE_PALETTE[idx % len(LINE_PALETTE)]
        line_id = f"line_{idx + 1}"
        name, trigger, summary = _synthesize_line_name(idx, cand, chain)
        express_files = {fp for fp, _, _ in chain}

        stops: list[StationStop] = []
        total_steps = len(chain)
        for step_idx, (fp, sym, incoming_edge) in enumerate(chain):
            outgoing_edge = chain[step_idx + 1][2] if step_idx + 1 < total_steps else None
            info = ast_files[fp]
            sym_name = sym.name if sym else Path(fp).stem
            station_id = _canonical_station_id(fp, sym_name)
            role = _infer_station_role(fp, sym, info, step_idx, total_steps, outgoing_edge)
            title = _human_symbol_title(fp, sym_name, role)
            sline = sym.start_line if sym else 1
            src_txt = sources_by_file.get(fp)
            eline = sym.end_line if sym else min(40, len((src_txt or "").splitlines()) or 1)

            in_sum, does_sum, out_sum, narrative = _summarize_in_does_out(
                fp, sym, info, role, outgoing_edge, incoming_edge, docs_ctx
            )
            local_stops = _build_local_stops(
                fp, sym, graph, ast_files, sources_by_file, express_files
            )
            snippet = _build_code_window(fp, info.language, src_txt, sline, eline)

            stops.append(
                StationStop(
                    id=station_id,
                    step_index=step_idx,
                    title=title,
                    file_path=fp,
                    symbol_id=sym.id if sym else None,
                    symbol_name=sym_name,
                    start_line=sline,
                    end_line=eline,
                    role=role,
                    input_summary=in_sum,
                    transform_summary=does_sum,
                    output_summary=out_sum,
                    narrative=narrative,
                    edge_to_next=_edge_label(outgoing_edge),
                    local_stops=local_stops,
                    snippet=snippet,
                    git_signals=git_signals.get(fp, GitSignals()),
                )
            )

        lines.append(
            TransitLine(
                id=line_id,
                name=name,
                code=code,
                color=color,
                summary=summary,
                trigger=trigger,
                stops=stops,
            )
        )

    return lines
