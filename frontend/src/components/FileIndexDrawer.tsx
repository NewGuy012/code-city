import { useEffect, useMemo, useState } from "react";
import { type AppMode } from "../data/apiClient";
import { buildRepoFileUri } from "../data/editorLinks";
import type { BlastRadiusResult, EditorKind, FileEntry, TransitBundle } from "../data/types";
import { Icon } from "./Icons";
import { SpotlightCodePane } from "./SpotlightCodePane";

interface FileIndexDrawerProps {
  bundle: TransitBundle;
  mode: AppMode;
  editor: EditorKind;
  blastRadius: BlastRadiusResult | null;
  initialFilePath?: string | null;
  onToggleBlastRadius: (filePath: string) => void;
  onJumpToLine: (lineId: string, filePath: string) => void;
  onClose: () => void;
}

type IndexFilter = "all" | "on_lines" | "off_line" | "tests";

export function FileIndexDrawer({
  bundle,
  mode,
  editor,
  blastRadius,
  initialFilePath,
  onToggleBlastRadius,
  onJumpToLine,
  onClose,
}: FileIndexDrawerProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<IndexFilter>("all");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [selectedFile, setSelectedFile] = useState<FileEntry | null>(
    () =>
      (initialFilePath ? bundle.files.find((f) => f.file_path === initialFilePath) : undefined) ??
      bundle.files.find((f) => f.line_ids.length === 0 && !f.is_test) ??
      bundle.files[0] ??
      null,
  );

  useEffect(() => {
    if (!initialFilePath) return;
    const hit = bundle.files.find((f) => f.file_path === initialFilePath);
    if (hit) setSelectedFile(hit);
  }, [bundle.files, initialFilePath]);

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of bundle.files) {
      counts.set(f.language, (counts.get(f.language) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [bundle.files]);

  const offLineCount = useMemo(
    () => bundle.files.filter((f) => f.line_ids.length === 0 && !f.is_test).length,
    [bundle.files],
  );
  const lineById = useMemo(() => new Map(bundle.lines.map((l) => [l.id, l])), [bundle.lines]);

  const filteredFiles = useMemo(() => {
    const low = query.trim().toLowerCase();
    return bundle.files.filter((f) => {
      if (filter === "on_lines" && f.line_ids.length === 0) return false;
      if (filter === "off_line" && (f.line_ids.length > 0 || f.is_test)) return false;
      if (filter === "tests" && !f.is_test) return false;
      if (langFilter !== "all" && f.language !== langFilter) return false;
      if (!low) return true;
      return (
        f.file_path.toLowerCase().includes(low) ||
        f.summary.toLowerCase().includes(low) ||
        f.symbols.some((s) => s.name.toLowerCase().includes(low))
      );
    });
  }, [bundle.files, filter, langFilter, query]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-5xl h-full bg-[#070b14] border-l border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-slate-800 px-4 py-3 flex items-center justify-between bg-slate-950">
          <div className="flex items-center gap-2">
            <Icon name="FolderTree" className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">Station Yard / File Index</h2>
            <span className="text-xs text-slate-400">
              {bundle.files.length} files indexed ({offLineCount} off-line)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            <Icon name="X" className="w-4 h-4" />
          </button>
        </div>

        <div className="shrink-0 border-b border-slate-800/80 px-4 py-2.5 flex flex-wrap items-center gap-2 bg-slate-950/60">
          <div className="relative flex-1 min-w-[200px]">
            <Icon name="Search" className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter files, symbols, summaries..."
              className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
            {(
              [
                ["all", "All"],
                ["on_lines", "On Lines"],
                ["off_line", "Off-Line"],
                ["tests", "Tests"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  filter === id ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setLangFilter("all")}
              className={`rounded-md px-2 py-1 text-[11px] border transition ${
                langFilter === "all"
                  ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-white"
              }`}
            >
              Any lang
            </button>
            {languages.map(([lang, cnt]) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLangFilter(lang)}
                className={`rounded-md px-2 py-1 text-[11px] border transition ${
                  langFilter === lang
                    ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                    : "border-slate-800 bg-slate-900 text-slate-400 hover:text-white"
                }`}
              >
                {lang} ({cnt})
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex">
          <div className="w-full md:w-[44%] md:shrink-0 min-w-0 border-r border-slate-800 overflow-y-auto overflow-x-hidden metro-scrollbar divide-y divide-slate-800/60">
            {filteredFiles.map((f) => {
              const isSelected = selectedFile?.file_path === f.file_path;
              const isBlast = blastRadius?.targetFile === f.file_path;
              const editUri = buildRepoFileUri(
                editor,
                null,
                mode === "live" ? bundle.repo.source : null,
                f.file_path,
                1,
              );
              return (
                <div
                  key={f.file_path}
                  onClick={() => setSelectedFile(f)}
                  className={`p-3 cursor-pointer transition ${
                    isSelected ? "bg-slate-900/95" : "hover:bg-slate-900/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon name="FileCode2" className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-mono text-xs font-semibold text-white truncate">
                        {f.file_path}
                      </span>
                    </div>
                    <span className="text-[10.5px] text-slate-500 shrink-0 tabular-nums">
                      {f.sloc} SLOC
                    </span>
                  </div>

                  <p className="mt-1 text-[11px] text-slate-400 line-clamp-1">{f.summary}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {f.language}
                    </span>
                    {f.line_ids.map((lid) => {
                      const ln = lineById.get(lid);
                      if (!ln) return null;
                      return (
                        <button
                          key={lid}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToLine(lid, f.file_path);
                            onClose();
                          }}
                          className="rounded px-1.5 py-0.5 text-[10px] font-bold text-slate-950 hover:brightness-110 transition"
                          style={{ backgroundColor: ln.color }}
                          title={`Jump to ${ln.name}`}
                        >
                          {ln.code}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBlastRadius(f.file_path);
                      }}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] border transition ${
                        isBlast
                          ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                          : "border-slate-800 bg-slate-950 text-slate-400 hover:text-white"
                      }`}
                    >
                      <Icon name="Flame" className="w-2.5 h-2.5 text-amber-400" />
                      Blast
                    </button>
                    {editUri && (
                      <a
                        href={editUri}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] border border-slate-800 bg-slate-950 text-cyan-300 hover:border-cyan-500/40"
                      >
                        <Icon name="ExternalLink" className="w-2.5 h-2.5" />
                        Edit
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredFiles.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-500">
                No files match the current filters.
              </div>
            )}
          </div>

          <div className="hidden md:flex flex-1 min-w-0 overflow-hidden">
            {selectedFile ? (
              <SpotlightCodePane
                bundle={bundle}
                mode={mode}
                editor={editor}
                lineColor="#06b6d4"
                targetFile={selectedFile.file_path}
                targetTitle={selectedFile.file_path.split("/").pop() || selectedFile.file_path}
                highlightStart={selectedFile.symbols[0]?.start_line ?? 1}
                highlightEnd={selectedFile.symbols[0]?.end_line ?? 25}
                snippet={null}
                blastRadius={blastRadius}
                onToggleBlastRadius={onToggleBlastRadius}
                onInspectFile={(fp) => {
                  const hit = bundle.files.find((x) => x.file_path === fp);
                  if (hit) setSelectedFile(hit);
                }}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                Select a file to preview its source.
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
