import { useEffect, useRef, useState } from "react";
import type { AppMode } from "../data/apiClient";
import type { EditorKind, HealthStatus, RepoSummary } from "../data/types";
import { Icon } from "./Icons";

interface TopBarProps {
  mode: AppMode;
  health: HealthStatus | null;
  repos: RepoSummary[];
  activeRepo: RepoSummary | null;
  isStale?: boolean;
  editor: EditorKind;
  exporting: boolean;
  onSelectRepo: (owner: string, repo: string) => void;
  onGoOverview: () => void;
  onOpenAnalyze: () => void;
  onReanalyze?: () => void;
  onOpenRouteFinder: () => void;
  onOpenFileIndex: () => void;
  onExport: () => void;
  onToggleEditor: (next: EditorKind) => void;
  onStopServer: () => void;
}

export function TopBar({
  mode,
  health,
  repos,
  activeRepo,
  isStale = false,
  editor,
  exporting,
  onSelectRepo,
  onGoOverview,
  onOpenAnalyze,
  onReanalyze,
  onOpenRouteFinder,
  onOpenFileIndex,
  onExport,
  onToggleEditor,
  onStopServer,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const repoKey = activeRepo ? `${activeRepo.owner}/${activeRepo.repo}` : "";

  useEffect(() => {
    if (!menuOpen) return;

    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  return (
    <header className="h-11 shrink-0 border-b border-slate-800/80 bg-slate-950/95 px-3 flex items-center justify-between gap-3 backdrop-blur-md z-30">
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onGoOverview}
          className="inline-flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-900/80 transition shrink-0"
          title="Return to Overview Transit Map"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
            <Icon name="TrainFront" className="w-3.5 h-3.5" />
          </span>
          <span className="font-bold tracking-tight text-sm text-white">CodeMetro</span>
        </button>

        {mode === "static" && (
          <span className="rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 shrink-0">
            Static
          </span>
        )}

        {(activeRepo || (repos.length > 0 && mode === "live")) && (
          <>
            <span className="text-slate-700 text-sm select-none shrink-0">/</span>
            {repos.length > 1 && mode === "live" ? (
              <select
                aria-label="Select repository"
                value={repoKey}
                onChange={(e) => {
                  const [o, r] = e.target.value.split("/");
                  if (o && r) onSelectRepo(o, r);
                }}
                className="rounded-md border border-slate-800 bg-slate-900/70 px-2 py-1 text-xs font-mono text-slate-200 hover:border-slate-700 focus:border-cyan-500 focus:outline-none max-w-[200px] truncate"
              >
                {repos.map((r) => {
                  const slug = `${r.owner}/${r.repo}`;
                  return (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  );
                })}
              </select>
            ) : activeRepo ? (
              <span
                className="font-mono text-xs text-slate-300 truncate max-w-[200px]"
                title={repoKey}
              >
                {repoKey}
              </span>
            ) : null}
          </>
        )}

        {activeRepo && activeRepo.commit_sha && activeRepo.commit_sha !== "HEAD" && (
          <span
            className="hidden md:inline-block rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 shrink-0"
            title={`Analyzed at commit ${activeRepo.commit_sha}`}
          >
            {activeRepo.commit_sha.slice(0, 7)}
          </span>
        )}

        {mode === "live" && activeRepo && onReanalyze && (
          <button
            type="button"
            onClick={onReanalyze}
            aria-label="Re-analyze repository"
            title={
              isStale
                ? "New commits detected on HEAD — click to re-analyze"
                : "Re-analyze current repository (HEAD)"
            }
            className={`inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition shrink-0 ${
              isStale
                ? "border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : "text-slate-400 hover:bg-slate-900 hover:text-cyan-300"
            }`}
          >
            <Icon name="RefreshCw" className="w-3.5 h-3.5" />
            {isStale && <span className="hidden sm:inline">Stale</span>}
          </button>
        )}

        {mode === "live" && (
          <button
            type="button"
            onClick={onOpenAnalyze}
            aria-label="Analyze repository"
            title="Analyze new repository"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-900 hover:text-cyan-300 transition shrink-0"
          >
            <Icon name="Plus" className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {activeRepo && (
          <>
            <button
              type="button"
              onClick={onOpenRouteFinder}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/60 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:bg-slate-900 hover:text-white transition"
              title="A -> B Route Finder (⌘K)"
            >
              <Icon name="Route" className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Route Finder</span>
              <kbd className="hidden lg:inline-block rounded bg-slate-800/90 px-1 py-0.5 text-[10px] font-mono text-slate-400">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={onOpenFileIndex}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/60 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:bg-slate-900 hover:text-white transition"
              title="Station Yard / File Index"
            >
              <Icon name="FolderTree" className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">File Index</span>
            </button>
          </>
        )}

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More options"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="Settings & actions"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
              menuOpen
                ? "border-slate-700 bg-slate-800 text-white"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:bg-slate-900 hover:text-white"
            }`}
          >
            <Icon name="MoreHorizontal" className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-800 bg-slate-950/95 p-1.5 shadow-2xl backdrop-blur-md z-50"
            >
              <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                <span className="text-[11px] font-medium text-slate-400">Open in</span>
                <div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
                  {(["vscode", "cursor"] as const).map((ed) => (
                    <button
                      key={ed}
                      type="button"
                      onClick={() => onToggleEditor(ed)}
                      className={`rounded px-2 py-0.5 font-medium transition ${
                        editor === ed
                          ? "bg-slate-700 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {ed === "vscode" ? "VS Code" : "Cursor"}
                    </button>
                  ))}
                </div>
              </div>

              {mode === "live" && (
                <>
                  <div className="my-1 h-px bg-slate-800/80" />
                  {activeRepo && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={exporting}
                      onClick={() => {
                        setMenuOpen(false);
                        onExport();
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-900 disabled:opacity-50 transition"
                    >
                      <Icon name="Download" className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{exporting ? "Exporting..." : "Export static bundle"}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onStopServer();
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-rose-300/90 hover:bg-rose-500/10 hover:text-rose-200 transition"
                  >
                    <Icon name="Power" className="w-3.5 h-3.5 shrink-0" />
                    <span>Stop local server</span>
                  </button>

                  {health?.llm_enabled && (
                    <>
                      <div className="my-1 h-px bg-slate-800/80" />
                      <div
                        className="px-2 py-1 text-[11px] text-slate-500 truncate"
                        title={`LLM: ${health.llm_provider} (${health.llm_model ?? "auto"})`}
                      >
                        LLM: {health.llm_provider}
                        {health.llm_model ? ` · ${health.llm_model}` : ""}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
