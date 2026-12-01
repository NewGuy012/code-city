import {
  ChevronRight,
  Download,
  FolderTree,
  GitFork,
  Plus,
  Power,
  Route,
  TrainFront,
} from "lucide-react";
import type { AppMode } from "../data/apiClient";
import type { EditorKind, HealthStatus, RepoSummary, TransitLine } from "../data/types";

interface TopBarProps {
  mode: AppMode;
  health: HealthStatus | null;
  repos: RepoSummary[];
  activeRepo: RepoSummary | null;
  activeLine: TransitLine | null;
  editor: EditorKind;
  exporting: boolean;
  onSelectRepo: (owner: string, repo: string) => void;
  onGoOverview: () => void;
  onOpenAnalyze: () => void;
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
  activeLine,
  editor,
  exporting,
  onSelectRepo,
  onGoOverview,
  onOpenAnalyze,
  onOpenRouteFinder,
  onOpenFileIndex,
  onExport,
  onToggleEditor,
  onStopServer,
}: TopBarProps) {
  const repoKey = activeRepo ? `${activeRepo.owner}/${activeRepo.repo}` : "";

  return (
    <header className="h-12 shrink-0 border-b border-slate-800/90 bg-slate-950/95 px-3 flex items-center justify-between gap-3 backdrop-blur-md z-30">
      {/* Left: Brand, Repo Selector, Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onGoOverview}
          className="inline-flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-900 transition shrink-0"
          title="Return to Overview Transit Map"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
            <TrainFront className="w-4 h-4" />
          </span>
          <span className="font-bold tracking-tight text-sm text-white">CodeMetro</span>
        </button>

        {mode === "static" ? (
          <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
            Static Export
          </span>
        ) : health?.llm_enabled ? (
          <span
            className="hidden xl:inline-flex items-center rounded-md bg-violet-500/15 border border-violet-500/30 px-2 py-0.5 text-[10px] font-medium text-violet-200"
            title={`LLM: ${health.llm_provider} (${health.llm_model ?? "auto"})`}
          >
            LLM: {health.llm_provider}
          </span>
        ) : null}

        <div className="h-4 w-px bg-slate-800" />

        {/* Repo Dropdown */}
        {repos.length > 0 && mode === "live" ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <GitFork className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              aria-label="Select repository"
              value={repoKey}
              onChange={(e) => {
                const [o, r] = e.target.value.split("/");
                if (o && r) onSelectRepo(o, r);
              }}
              className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-100 focus:border-cyan-500 focus:outline-none max-w-[200px] truncate"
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
          </div>
        ) : activeRepo ? (
          <span className="font-mono text-xs text-slate-200 truncate">{repoKey}</span>
        ) : null}

        {mode === "live" && (
          <button
            type="button"
            onClick={onOpenAnalyze}
            className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 transition shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Analyze Repo</span>
          </button>
        )}

        {/* Stage Breadcrumb */}
        {activeRepo && (
          <nav className="hidden md:flex items-center gap-1.5 text-xs text-slate-400 ml-1 min-w-0">
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <button
              type="button"
              onClick={onGoOverview}
              className={`hover:text-white transition truncate ${
                activeLine ? "text-slate-400" : "text-slate-100 font-semibold"
              }`}
            >
              Overview Map
            </button>
            {activeLine && (
              <>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-100 font-medium truncate max-w-[240px]">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeLine.color }}
                  />
                  <span className="font-bold">{activeLine.code}</span>
                  <span className="truncate">{activeLine.name}</span>
                </span>
              </>
            )}
          </nav>
        )}
      </div>

      {/* Right: Toolkit Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {activeRepo && (
          <>
            <button
              type="button"
              onClick={onOpenRouteFinder}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white transition"
              title="A -> B Route Finder (⌘K)"
            >
              <Route className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Route Finder</span>
              <kbd className="hidden lg:inline-block rounded bg-slate-800 px-1 py-0.5 text-[10px] font-mono text-slate-400">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={onOpenFileIndex}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white transition"
              title="Station Yard / File Index"
            >
              <FolderTree className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">File Index</span>
            </button>

            {mode === "live" && (
              <button
                type="button"
                onClick={onExport}
                disabled={exporting}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white disabled:opacity-50 transition"
                title="Export zero-backend static bundle"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden md:inline">{exporting ? "Exporting..." : "Export"}</span>
              </button>
            )}
          </>
        )}

        {/* Editor Deep Link Toggle */}
        <div
          className="hidden sm:inline-flex items-center rounded-md border border-slate-700/80 bg-slate-900 p-0.5 text-[11px]"
          title="Preferred editor for Open in Editor deep links"
        >
          {(["vscode", "cursor"] as const).map((ed) => (
            <button
              key={ed}
              type="button"
              onClick={() => onToggleEditor(ed)}
              className={`rounded px-2 py-0.5 font-medium transition ${
                editor === ed ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {ed === "vscode" ? "VS Code" : "Cursor"}
            </button>
          ))}
        </div>

        {mode === "live" && (
          <button
            type="button"
            onClick={onStopServer}
            className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/20 transition"
            title="Stop local CodeMetro server"
          >
            <Power className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Stop</span>
          </button>
        )}
      </div>
    </header>
  );
}
