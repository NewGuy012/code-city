"""Polyglot import resolver, call-graph builder, HTTP seam matcher, and entrypoint ranker."""

from __future__ import annotations

import json
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from codemetro.analyzer.treesitter_core import (
    AstFileInfo,
    AstHttpCall,
    AstRouteHandler,
    normalize_http_path,
)
from codemetro.fs_utils import iter_repo_files, safe_read_text
from codemetro.models import CallEdge, SymbolNode

_TS_EXTS = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
_MOD_LINE_RE = re.compile(r"^module\s+(\S+)")

_IGNORE_CALLEES = frozenset(
    {
        "abs",
        "all",
        "any",
        "append",
        "assign",
        "bind",
        "bool",
        "bytes",
        "cap",
        "catch",
        "clear",
        "clone",
        "close",
        "concat",
        "copy",
        "count",
        "createContext",
        "decode",
        "delete",
        "dict",
        "dir",
        "encode",
        "endswith",
        "entries",
        "enumerate",
        "error",
        "every",
        "expect",
        "extend",
        "filter",
        "finally",
        "find",
        "findIndex",
        "flat",
        "flatMap",
        "float",
        "forEach",
        "format",
        "from",
        "fromEntries",
        "get",
        "getattr",
        "group",
        "hasattr",
        "hash",
        "id",
        "includes",
        "index",
        "indexOf",
        "info",
        "insert",
        "int",
        "into",
        "isArray",
        "isinstance",
        "issubclass",
        "items",
        "iter",
        "join",
        "keys",
        "len",
        "list",
        "loads",
        "log",
        "lower",
        "lstrip",
        "make",
        "map",
        "match",
        "max",
        "min",
        "new",
        "next",
        "none",
        "ok",
        "open",
        "panic",
        "pop",
        "pow",
        "print",
        "push",
        "range",
        "read",
        "read_text",
        "reduce",
        "reject",
        "remove",
        "replace",
        "repr",
        "resolve",
        "reverse",
        "reversed",
        "round",
        "rstrip",
        "search",
        "set",
        "setattr",
        "setdefault",
        "shift",
        "slice",
        "some",
        "sort",
        "sorted",
        "splice",
        "split",
        "startswith",
        "str",
        "stringify",
        "strip",
        "sub",
        "sum",
        "super",
        "then",
        "toLowerCase",
        "toUpperCase",
        "to_string",
        "trim",
        "tuple",
        "type",
        "unshift",
        "unwrap",
        "update",
        "upper",
        "useCallback",
        "useContext",
        "useEffect",
        "useMemo",
        "useRef",
        "useState",
        "values",
        "warn",
        "write",
        "write_text",
        "zip",
    }
)


@dataclass(frozen=True, slots=True)
class EntrypointCandidate:
    """Ranked onboarding starting point (UI root, HTTP route, CLI dispatcher, or SDK export)."""

    file_path: str
    symbol_id: str | None
    symbol_name: str
    role: str
    score: float
    trigger: str
    label: str


@dataclass
class CodeGraph:
    """Unified polyglot symbol, call, import, HTTP seam, and test graph for HEAD."""

    repo_kind: str
    symbols_by_id: dict[str, SymbolNode]
    symbols_by_file: dict[str, list[SymbolNode]]
    imports_by_file: dict[str, list[str]]
    imported_by_file: dict[str, list[str]]
    edges: list[CallEdge]
    entrypoints: list[EntrypointCandidate]
    route_handlers: dict[str, list[AstRouteHandler]] = field(default_factory=dict)
    http_calls: dict[str, list[AstHttpCall]] = field(default_factory=dict)


def _strip_jsonc(raw: str) -> str:
    no_block = re.sub(r"/\*[\s\S]*?\*/", "", raw)
    lines = [re.sub(r"(^|[\s,{[\]])//.*$", r"\1", line) for line in no_block.splitlines()]
    return re.sub(r",(\s*[}\]])", r"\1", "\n".join(lines))


def _resolve_python_imports(ast_files: dict[str, AstFileInfo]) -> set[tuple[str, str]]:
    py_files = {p for p, info in ast_files.items() if info.language == "python"}
    if not py_files:
        return set()

    module_to_file: dict[str, str] = {}
    # Prefer full/src-relative module paths before short suffixes to minimize collisions
    candidates: list[tuple[int, str, str]] = []
    for rel in sorted(py_files):
        parts = list(Path(rel).with_suffix("").parts)
        if parts and parts[-1] == "__init__":
            parts = parts[:-1]
        for start in range(len(parts)):
            mod = ".".join(parts[start:])
            if mod:
                candidates.append((start, mod, rel))
    candidates.sort(key=lambda item: (item[0], len(item[1])))
    for _, mod, rel in candidates:
        module_to_file.setdefault(mod, rel)

    edges: set[tuple[str, str]] = set()
    for rel in py_files:
        cur_parts = list(Path(rel).parent.parts)
        for imp in ast_files[rel].raw_imports:
            target: str | None = None
            if imp.startswith("."):
                dots = len(imp) - len(imp.lstrip("."))
                rem = imp.lstrip(".")
                base_parts = cur_parts[: max(0, len(cur_parts) - (dots - 1))]
                if rem:
                    base_parts.extend(rem.split("."))
                target = module_to_file.get(".".join(base_parts))
                if not target and "." in rem:
                    target = module_to_file.get(".".join(base_parts[:-1]))
            else:
                target = module_to_file.get(imp)
                if not target and "." in imp:
                    target = module_to_file.get(imp.rsplit(".", 1)[0])
            if target and target != rel:
                edges.add((rel, target))
    return edges


def _load_tsconfig_aliases(repo_root: Path) -> list[tuple[str, str, Path]]:
    root_res = repo_root.resolve()
    aliases: list[tuple[str, str, Path]] = []
    for cfg in iter_repo_files(repo_root, prefixes=("tsconfig",), suffixes=(".json",)):
        raw = safe_read_text(repo_root, cfg)
        if not raw:
            continue
        try:
            data = json.loads(_strip_jsonc(raw))
        except Exception:
            continue
        co = data.get("compilerOptions", {})
        if not isinstance(co, dict):
            continue
        base_dir = (cfg.parent / str(co.get("baseUrl", "."))).resolve()
        if not base_dir.is_relative_to(root_res):
            continue
        paths = co.get("paths", {})
        if isinstance(paths, dict):
            for pat, targets in paths.items():
                if isinstance(targets, list) and targets:
                    aliases.append((str(pat), str(targets[0]), base_dir))
    return aliases


def _resolve_ts_imports(repo_root: Path, ast_files: dict[str, AstFileInfo]) -> set[tuple[str, str]]:
    ts_files = {p for p, info in ast_files.items() if info.language in {"typescript", "javascript"}}
    if not ts_files:
        return set()

    aliases = _load_tsconfig_aliases(repo_root)
    root_res = repo_root.resolve()
    edges: set[tuple[str, str]] = set()

    def try_candidates(cand_base: Path) -> str | None:
        candidates = [cand_base]
        for ext in _TS_EXTS:
            candidates.append(Path(f"{cand_base}{ext}"))
            candidates.append(cand_base / f"index{ext}")
        if cand_base.suffix in {".js", ".jsx", ".mjs"}:
            stem = cand_base.with_suffix("")
            for ext in (".ts", ".tsx", ".mts", ".js", ".jsx"):
                candidates.append(Path(f"{stem}{ext}"))
        for c in candidates:
            try:
                rel = c.resolve().relative_to(root_res).as_posix()
            except ValueError:
                continue
            if rel in ts_files:
                return rel
        return None

    for rel in ts_files:
        src_dir = (repo_root / rel).parent
        for imp in ast_files[rel].raw_imports:
            target: str | None = None
            if imp.startswith("."):
                target = try_candidates(src_dir / imp)
            else:
                for pat, repl, base_dir in aliases:
                    prefix = pat.rstrip("*")
                    if imp.startswith(prefix):
                        mapped = repl.replace("*", imp[len(prefix) :])
                        target = try_candidates(base_dir / mapped)
                        if target:
                            break
            if target and target != rel:
                edges.add((rel, target))
    return edges


def _resolve_go_imports(repo_root: Path, ast_files: dict[str, AstFileInfo]) -> set[tuple[str, str]]:
    go_paths = sorted(p for p, info in ast_files.items() if info.language == "go")
    if not go_paths:
        return set()

    module_prefix: str | None = None
    raw = safe_read_text(repo_root, repo_root / "go.mod")
    if raw:
        for raw_line in raw.splitlines():
            line = raw_line.split("//", 1)[0].strip()
            m_mod = _MOD_LINE_RE.match(line)
            if m_mod:
                module_prefix = m_mod.group(1)
                break
    if not module_prefix:
        return set()

    pkg_dir_files: dict[str, list[str]] = {}
    for rel in go_paths:
        if not rel.endswith("_test.go"):
            pkg_dir_files.setdefault(Path(rel).parent.as_posix(), []).append(rel)

    edges: set[tuple[str, str]] = set()
    for rel in go_paths:
        for imp in ast_files[rel].raw_imports:
            if imp != module_prefix and not imp.startswith(f"{module_prefix}/"):
                continue
            sub_pkg = imp[len(module_prefix) :].lstrip("/") or "."
            for target_file in pkg_dir_files.get(sub_pkg, []):
                if target_file != rel:
                    edges.add((rel, target_file))
    return edges


def _resolve_rust_imports(ast_files: dict[str, AstFileInfo]) -> set[tuple[str, str]]:
    rs_paths = sorted(p for p, info in ast_files.items() if info.language == "rust")
    if not rs_paths:
        return set()

    mod_map: dict[str, str] = {}
    for rel in rs_paths:
        parts = list(Path(rel).with_suffix("").parts)
        mod_parts = parts[parts.index("src") + 1 :] if "src" in parts else parts
        if mod_parts and mod_parts[-1] == "mod":
            mod_parts = mod_parts[:-1]
        if mod_parts:
            mod_map["::".join(mod_parts)] = rel
            mod_map.setdefault(mod_parts[-1], rel)

    edges: set[tuple[str, str]] = set()
    for rel in rs_paths:
        cur_dir = Path(rel).parent
        for imp in ast_files[rel].raw_imports:
            target: str | None = None
            if imp.startswith("mod::"):
                mod_name = imp.removeprefix("mod::")
                for cand in (
                    (cur_dir / f"{mod_name}.rs").as_posix(),
                    (cur_dir / mod_name / "mod.rs").as_posix(),
                ):
                    if cand in ast_files:
                        target = cand
                        break
            elif imp.startswith(("crate::", "self::", "super::")):
                cleaned = imp.removeprefix("crate::").removeprefix("self::").removeprefix("super::")
                seg = cleaned.split("{", 1)[0].strip(":")
                parts = [s for s in seg.split("::") if s and s != "*"]
                for end in range(len(parts), 0, -1):
                    key = "::".join(parts[:end])
                    if key in mod_map:
                        target = mod_map[key]
                        break
            if target and target != rel:
                edges.add((rel, target))
    return edges


def _http_paths_match(call_path: str, route_path: str) -> bool:
    if not call_path or not route_path:
        return False
    if call_path == route_path:
        return True
    c_parts = [p for p in call_path.split("/") if p]
    r_parts = [p for p in route_path.split("/") if p]
    if len(c_parts) != len(r_parts):
        return False
    return all(cp == rp or cp == "*" or rp == "*" for cp, rp in zip(c_parts, r_parts, strict=True))


def _http_methods_match(call_method: str, route_method: str) -> bool:
    cm = call_method.upper()
    rm = route_method.upper()
    if rm in {"ROUTE", "ANY", "USE", "ALL"} or cm in {"ROUTE", "ANY"}:
        return True
    return cm == rm


def _classify_repo_kind(
    ast_files: dict[str, AstFileInfo],
    route_handlers: list[tuple[str, AstRouteHandler]],
) -> str:
    non_test = [info for info in ast_files.values() if not info.signals.get("is_test")]
    has_ui = any(
        info.signals.get("ui_hints")
        or info.language in {"typescript", "javascript"}
        and info.file_path.endswith((".tsx", ".jsx"))
        for info in non_test
    )
    has_routes = bool(route_handlers) or any(info.signals.get("route_hints") for info in non_test)
    has_backend_lang = any(info.language in {"python", "go", "rust"} for info in non_test)
    has_cli = any(
        info.signals.get("cli_hints") or info.signals.get("has_main") for info in non_test
    )

    if has_ui and (has_routes or has_backend_lang):
        return "fullstack"
    if has_routes:
        return "web_api"
    if has_ui:
        return "frontend"
    if has_cli:
        return "cli"
    return "library"


def _stem_match_name(file_path: str) -> str:
    stem = Path(file_path).stem.lower()
    if stem.startswith("test_"):
        return stem.removeprefix("test_")
    for suf in ("_test", ".test", ".spec"):
        if stem.endswith(suf):
            return stem.removesuffix(suf)
    return stem


def _detect_nextjs_routes(ast_files: dict[str, AstFileInfo]) -> list[tuple[str, AstRouteHandler]]:
    """Detect Next.js App Router `app/**/route.{ts,js}` HTTP method exports."""
    found: list[tuple[str, AstRouteHandler]] = []
    for rel, info in ast_files.items():
        if info.signals.get("is_test"):
            continue
        p = Path(rel)
        if p.stem != "route" or "api" not in p.parts:
            continue
        idx = p.parts.index("api")
        raw_path = "/" + "/".join(p.parts[idx:-1])
        norm_path = normalize_http_path(re.sub(r"\[([^\]]+)\]", r"{\1}", raw_path))
        for sym in info.symbols:
            if sym.exported and sym.name.upper() in {"GET", "POST", "PUT", "DELETE", "PATCH"}:
                found.append(
                    (
                        rel,
                        AstRouteHandler(
                            method=sym.name.upper(),
                            path_pattern=norm_path,
                            symbol_name=sym.name,
                            line=sym.start_line,
                        ),
                    )
                )
    return found


def build_code_graph(repo_root: Path, ast_files: dict[str, AstFileInfo]) -> CodeGraph:
    """Resolve static imports, symbol call sites, HTTP seams, test links, and entrypoints."""
    # 1. Build symbol registry
    symbols_by_id: dict[str, SymbolNode] = {}
    symbols_by_file: dict[str, list[SymbolNode]] = {}
    by_file_and_name: dict[tuple[str, str], SymbolNode] = {}
    by_file_short_name: dict[tuple[str, str], list[SymbolNode]] = defaultdict(list)
    exported_by_name: dict[str, list[SymbolNode]] = defaultdict(list)

    for rel, info in sorted(ast_files.items()):
        file_syms: list[SymbolNode] = []
        for s in info.symbols:
            sym_id = f"{rel}::{s.name}"
            node = SymbolNode(
                id=sym_id,
                file_path=rel,
                name=s.name,
                kind=s.kind,
                exported=s.exported,
                start_line=s.start_line,
                end_line=s.end_line,
                complexity=s.complexity,
                signature=s.signature,
                doc=s.doc,
            )
            symbols_by_id[sym_id] = node
            file_syms.append(node)
            by_file_and_name[(rel, s.name)] = node
            short = s.name.rsplit(".", 1)[-1]
            by_file_short_name[(rel, short)].append(node)
            if s.exported and not info.signals.get("is_test"):
                exported_by_name[short].append(node)
        symbols_by_file[rel] = file_syms

    # 2. Resolve polyglot static file imports
    raw_import_edges = (
        _resolve_python_imports(ast_files)
        | _resolve_ts_imports(repo_root, ast_files)
        | _resolve_go_imports(repo_root, ast_files)
        | _resolve_rust_imports(ast_files)
    )
    imports_by_file: dict[str, list[str]] = defaultdict(list)
    imported_by_file: dict[str, list[str]] = defaultdict(list)
    for src, dst in sorted(raw_import_edges):
        imports_by_file[src].append(dst)
        imported_by_file[dst].append(src)

    # 3. Resolve symbol call sites
    edges: list[CallEdge] = []
    seen_edge_keys: set[tuple[str, str, str, str, str]] = set()
    connected_file_pairs: set[tuple[str, str]] = set()

    def _add_edge(edge: CallEdge) -> None:
        key = (
            edge.source_symbol,
            edge.target_symbol,
            edge.source_file,
            edge.target_file,
            edge.kind,
        )
        if key in seen_edge_keys:
            return
        seen_edge_keys.add(key)
        edges.append(edge)
        if edge.kind in {"call", "http_seam", "import"}:
            connected_file_pairs.add((edge.source_file, edge.target_file))

    def _resolve_target_symbol(
        src_file: str, callee_name: str, qualifier: str
    ) -> SymbolNode | None:
        # 1) Same-file match
        same = by_file_and_name.get((src_file, callee_name))
        if same is not None:
            return same
        qual_tail = qualifier.rsplit(".", 1)[-1].rsplit("::", 1)[-1]
        if qual_tail in {"self", "this"} or not qualifier:
            cands = by_file_short_name.get((src_file, callee_name))
            if cands:
                return cands[0]

        # 2) Directly imported file match
        imp_files = imports_by_file.get(src_file, ())
        if qual_tail and qual_tail not in {"self", "this"}:
            # Prefer imported file matching qualifier (e.g. worker.Run, parser::parse)
            for tgt in imp_files:
                p = Path(tgt)
                if (
                    p.stem.lower() == qual_tail.lower()
                    or p.parent.name.lower() == qual_tail.lower()
                ):
                    cands = by_file_short_name.get((tgt, callee_name))
                    if cands:
                        return cands[0]
        for tgt in imp_files:
            cands = by_file_short_name.get((tgt, callee_name))
            if cands:
                return cands[0]

        # 3) Unique repo-wide exported symbol match (skip generic names like get/map/find)
        if callee_name in _IGNORE_CALLEES:
            return None
        src_lang = ast_files[src_file].language
        exp_cands = [
            n
            for n in exported_by_name.get(callee_name, ())
            if n.file_path != src_file and ast_files[n.file_path].language == src_lang
        ]
        if len(exp_cands) == 1:
            return exp_cands[0]
        return None

    for rel, info in sorted(ast_files.items()):
        is_test_file = bool(info.signals.get("is_test"))
        for cs in info.call_sites:
            qual_low = cs.qualifier.rsplit(".", 1)[-1].rsplit("::", 1)[-1].lower()
            if cs.callee_name in _IGNORE_CALLEES and (
                not qual_low
                or qual_low
                in {"console", "math", "json", "object", "array", "promise", "fmt", "std"}
            ):
                continue
            tgt = _resolve_target_symbol(rel, cs.callee_name, cs.qualifier)
            if tgt is None:
                continue
            if not is_test_file and ast_files[tgt.file_path].signals.get("is_test"):
                continue
            src_sym = by_file_and_name.get((rel, cs.caller_symbol))
            src_sym_id = src_sym.id if src_sym is not None else f"{rel}::{cs.caller_symbol}"
            if src_sym_id == tgt.id:
                continue
            kind = "test_link" if is_test_file else "call"
            _add_edge(
                CallEdge(
                    source_symbol=src_sym_id,
                    target_symbol=tgt.id,
                    source_file=rel,
                    target_file=tgt.file_path,
                    kind=kind,
                    line=cs.line,
                    label=cs.callee_name,
                )
            )

    # 4. Cross-boundary HTTP seams
    all_handlers: list[tuple[str, AstRouteHandler]] = []
    handlers_by_file: dict[str, list[AstRouteHandler]] = {}
    calls_by_file: dict[str, list[AstHttpCall]] = {}

    for rel, info in sorted(ast_files.items()):
        if info.signals.get("is_test"):
            continue
        if info.route_handlers:
            handlers_by_file[rel] = list(info.route_handlers)
            for rh in info.route_handlers:
                all_handlers.append((rel, rh))
        if info.http_calls:
            calls_by_file[rel] = list(info.http_calls)

    for rel, rh in _detect_nextjs_routes(ast_files):
        handlers_by_file.setdefault(rel, []).append(rh)
        all_handlers.append((rel, rh))

    for src_file, calls in calls_by_file.items():
        for hc in calls:
            caller_sym = by_file_and_name.get((src_file, hc.caller_symbol))
            src_sym_id = (
                caller_sym.id if caller_sym is not None else f"{src_file}::{hc.caller_symbol}"
            )
            for h_file, rh in all_handlers:
                if h_file == src_file:
                    continue
                if _http_methods_match(hc.method, rh.method) and _http_paths_match(
                    hc.path_pattern, rh.path_pattern
                ):
                    target_sym = by_file_and_name.get((h_file, rh.symbol_name))
                    if target_sym is None:
                        cands = by_file_short_name.get((h_file, rh.symbol_name))
                        target_sym = cands[0] if cands else None
                    if target_sym is None and symbols_by_file.get(h_file):
                        target_sym = symbols_by_file[h_file][0]
                    tgt_id = (
                        target_sym.id if target_sym is not None else f"{h_file}::{rh.symbol_name}"
                    )
                    _add_edge(
                        CallEdge(
                            source_symbol=src_sym_id,
                            target_symbol=tgt_id,
                            source_file=src_file,
                            target_file=h_file,
                            kind="http_seam",
                            line=hc.line,
                            label=f"{hc.method} {hc.path_pattern}",
                        )
                    )

    # 5. Test links (import + filename-stem fallback)
    prod_by_stem: dict[str, list[str]] = defaultdict(list)
    for rel, info in sorted(ast_files.items()):
        if not info.signals.get("is_test"):
            prod_by_stem[Path(rel).stem.lower()].append(rel)

    for rel, info in sorted(ast_files.items()):
        if not info.signals.get("is_test"):
            continue
        linked_targets = [
            dst for dst in imports_by_file.get(rel, ()) if not ast_files[dst].signals.get("is_test")
        ]
        if not linked_targets:
            stem = _stem_match_name(rel)
            linked_targets = prod_by_stem.get(stem, [])[:2]
        src_sym_id = (
            symbols_by_file[rel][0].id if symbols_by_file.get(rel) else f"{rel}::__module__"
        )
        for dst in linked_targets:
            tgt_id = (
                symbols_by_file[dst][0].id if symbols_by_file.get(dst) else f"{dst}::__module__"
            )
            _add_edge(
                CallEdge(
                    source_symbol=src_sym_id,
                    target_symbol=tgt_id,
                    source_file=rel,
                    target_file=dst,
                    kind="test_link",
                    line=1,
                    label="tests",
                )
            )

    # 6. File-level import edges when not already connected by call / http_seam
    for src, dst in sorted(raw_import_edges):
        if ast_files[src].signals.get("is_test") or ast_files[dst].signals.get("is_test"):
            continue
        if (src, dst) in connected_file_pairs:
            continue
        src_sym = _primary_file_symbol(symbols_by_file.get(src, []))
        dst_sym = _primary_file_symbol(symbols_by_file.get(dst, []))
        src_id = src_sym.id if src_sym else f"{src}::__module__"
        dst_id = dst_sym.id if dst_sym else f"{dst}::__module__"
        _add_edge(
            CallEdge(
                source_symbol=src_id,
                target_symbol=dst_id,
                source_file=src,
                target_file=dst,
                kind="import",
                line=1,
                label="imports",
            )
        )

    # 7. Repo kind & Entrypoint ranking
    repo_kind = _classify_repo_kind(ast_files, all_handlers)
    entrypoints = _rank_entrypoints(
        ast_files,
        symbols_by_file,
        imports_by_file,
        imported_by_file,
        edges,
        handlers_by_file,
        repo_kind,
    )

    return CodeGraph(
        repo_kind=repo_kind,
        symbols_by_id=symbols_by_id,
        symbols_by_file=symbols_by_file,
        imports_by_file=dict(imports_by_file),
        imported_by_file=dict(imported_by_file),
        edges=edges,
        entrypoints=entrypoints,
        route_handlers=handlers_by_file,
        http_calls=calls_by_file,
    )


def _primary_file_symbol(syms: list[SymbolNode]) -> SymbolNode | None:
    if not syms:
        return None
    return next(
        (s for s in syms if s.kind in {"fn", "component", "method", "hook", "class"}),
        syms[0],
    )


def _rank_entrypoints(
    ast_files: dict[str, AstFileInfo],
    symbols_by_file: dict[str, list[SymbolNode]],
    imports_by_file: dict[str, list[str]],
    imported_by_file: dict[str, list[str]],
    edges: list[CallEdge],
    handlers_by_file: dict[str, list[AstRouteHandler]],
    repo_kind: str,
) -> list[EntrypointCandidate]:
    out_degree_sym: dict[str, int] = defaultdict(int)
    out_degree_file: dict[str, int] = defaultdict(int)
    http_seam_sources: set[str] = set()
    for e in edges:
        if e.kind in {"call", "http_seam", "import"}:
            out_degree_sym[e.source_symbol] += 1
            out_degree_file[e.source_file] += 1
        if e.kind == "http_seam":
            http_seam_sources.add(e.source_symbol)

    candidates: list[EntrypointCandidate] = []
    seen_ids: set[str] = set()

    def _add(cand: EntrypointCandidate) -> None:
        key = cand.symbol_id or cand.file_path
        if key in seen_ids:
            return
        seen_ids.add(key)
        candidates.append(cand)

    # A) HTTP route handlers
    for rel, handlers in handlers_by_file.items():
        for rh in handlers:
            sym = next(
                (
                    s
                    for s in symbols_by_file.get(rel, ())
                    if s.name == rh.symbol_name or s.name.endswith(f".{rh.symbol_name}")
                ),
                None,
            )
            sym_id = sym.id if sym else f"{rel}::{rh.symbol_name}"
            base_score = 92.0 + min(20.0, out_degree_sym.get(sym_id, 0) * 4.0)
            if rh.method in {"POST", "PUT", "DELETE"}:
                base_score += 4.0
            _add(
                EntrypointCandidate(
                    file_path=rel,
                    symbol_id=sym.id if sym else None,
                    symbol_name=sym.name if sym else rh.symbol_name,
                    role="handler",
                    score=base_score,
                    trigger=f"{rh.method} {rh.path_pattern}",
                    label=f"{rh.method} {rh.path_pattern}",
                )
            )

    # B) UI roots & components calling APIs/services
    for rel, info in sorted(ast_files.items()):
        if info.signals.get("is_test"):
            continue
        is_ui = bool(info.signals.get("ui_hints")) or rel.endswith((".tsx", ".jsx"))
        if not is_ui:
            continue
        stem = Path(rel).stem
        fan_out = out_degree_file.get(rel, 0) + len(imports_by_file.get(rel, ()))
        if stem.lower() in {"app", "main", "index", "layout", "page"} or fan_out >= 2:
            file_syms = symbols_by_file.get(rel) or []
            primary = next(
                (s for s in file_syms if s.kind in {"component", "fn"} and s.exported),
                next((s for s in file_syms if s.kind in {"component", "fn", "method"}), None),
            )
            if primary is None:
                continue
            score = 88.0 if stem.lower() in {"app", "page", "layout"} else 72.0
            score += min(18.0, fan_out * 3.0)
            if primary.id in http_seam_sources:
                score += 10.0
            _add(
                EntrypointCandidate(
                    file_path=rel,
                    symbol_id=primary.id,
                    symbol_name=primary.name,
                    role="ui",
                    score=score,
                    trigger=f"User opens {stem}",
                    label=f"{stem} UI Flow",
                )
            )

    # C) CLI dispatchers & main() entrypoints
    for rel, info in sorted(ast_files.items()):
        if info.signals.get("is_test"):
            continue
        if info.signals.get("cli_hints") or info.signals.get("has_main"):
            file_syms = symbols_by_file.get(rel) or []
            main_sym = next(
                (s for s in file_syms if s.name in {"main", "cli", "run", "boot"}),
                file_syms[0] if file_syms else None,
            )
            if main_sym is None:
                continue
            score = 90.0 + min(15.0, out_degree_file.get(rel, 0) * 3.0)
            _add(
                EntrypointCandidate(
                    file_path=rel,
                    symbol_id=main_sym.id,
                    symbol_name=main_sym.name,
                    role="entry",
                    score=score,
                    trigger=f"CLI `{Path(rel).stem}`",
                    label=f"CLI {Path(rel).stem.title()} Pipeline",
                )
            )

    # D) Public exported symbols / library roots / high-reach orchestrators
    for rel, info in sorted(ast_files.items()):
        if info.signals.get("is_test") or info.language in {"config", "markdown", "css"}:
            continue
        p = Path(rel)
        is_pkg_root = p.name in {"__init__.py", "index.ts", "index.tsx", "lib.rs", "mod.rs"}
        fan_in = len(imported_by_file.get(rel, ()))
        fan_out = out_degree_file.get(rel, 0) + len(imports_by_file.get(rel, ()))
        for sym in symbols_by_file.get(rel, ()):
            if not sym.exported or sym.kind in {"interface", "type", "enum", "const"}:
                continue
            sym_out = out_degree_sym.get(sym.id, 0)
            if sym_out == 0 and fan_out == 0:
                continue
            score = 46.0 + min(24.0, sym_out * 4.5) + min(16.0, fan_out * 2.0)
            if sym.kind == "method":
                score -= 14.0
            if is_pkg_root or repo_kind == "library":
                score += 18.0
            if fan_in == 0:
                score += 8.0  # Top-level root caller
            if sym.name in {
                "main",
                "boot",
                "run",
                "serve",
                "analyze_repository",
                "export_static_site",
            }:
                score += 14.0
            words = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", sym.name.rsplit(".", 1)[-1])
            clean_label = " ".join(w.capitalize() for w in words.replace("_", " ").split())
            _add(
                EntrypointCandidate(
                    file_path=rel,
                    symbol_id=sym.id,
                    symbol_name=sym.name,
                    role="entry" if fan_in == 0 else "service",
                    score=score,
                    trigger=f"`{sym.name}()`",
                    label=f"{clean_label} Flow",
                )
            )

    candidates.sort(key=lambda c: c.score, reverse=True)
    return candidates
