import { useEffect, useRef, useState } from "react";
import { startAnalyze, subscribeJobEvents } from "../data/apiClient";
import type { AnalyzeProgressEvent } from "../data/types";
import { Icon } from "./Icons";

interface AnalyzeRepoPopoverProps {
  initialValues?: { source: string; owner?: string; repo?: string } | null;
  onCompleted: (owner: string, repo: string) => void;
  onClose: () => void;
}

export function AnalyzeRepoPopover({
  initialValues,
  onCompleted,
  onClose,
}: AnalyzeRepoPopoverProps) {
  const [source, setSource] = useState(initialValues?.source ?? ".");
  const [owner, setOwner] = useState(initialValues?.owner ?? "");
  const [repo, setRepo] = useState(initialValues?.repo ?? "");
  const [llmMode, setLlmMode] = useState<"auto" | "off">("auto");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<AnalyzeProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!running) onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [running, onClose]);

  useEffect(() => {
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = source.trim();
    if (!cleaned || running) return;
    setError(null);
    setRunning(true);
    setProgress({ stage: "queued", message: "Starting analysis job...", percent: 2 });

    try {
      const res = await startAnalyze({
        source: cleaned,
        owner: owner.trim() || undefined,
        repo: repo.trim() || undefined,
        semantic: true,
        llm_mode: llmMode,
      });

      unsubRef.current?.();
      unsubRef.current = subscribeJobEvents(
        res.job_id,
        (evt) => setProgress(evt),
        (doneEvt) => {
          setRunning(false);
          onCompleted(doneEvt.owner || res.owner, doneEvt.repo || res.repo);
          onClose();
        },
        (msg) => {
          setRunning(false);
          setError(msg);
        },
      );
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : "Failed to start analysis");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      onClick={() => !running && onClose()}
    >
      <div
        className="metro-popover w-full max-w-lg rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-slate-800 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Icon name="FolderGit2" className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-white">
              {initialValues ? "Re-analyze Repository (HEAD)" : "Analyze Repository (HEAD)"}
            </h2>
          </div>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
            >
              <Icon name="X" className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Local repository path or public Git URL
            </label>
            <input
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              disabled={running}
              placeholder=".  or  https://github.com/owner/repo"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white focus:border-cyan-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Owner slug (optional)
              </label>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                disabled={running}
                placeholder="auto"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Repo slug (optional)
              </label>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                disabled={running}
                placeholder="auto"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Icon name="Sparkles" className="w-3.5 h-3.5 text-violet-400" />
              <span>Optional LLM narrative enrichment</span>
            </div>
            <select
              value={llmMode}
              disabled={running}
              onChange={(e) => setLlmMode(e.target.value === "off" ? "off" : "auto")}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:outline-none"
            >
              <option value="auto">Auto (cached)</option>
              <option value="off">Off (pure AST)</option>
            </select>
          </div>

          {progress && (
            <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-cyan-300 font-medium flex items-center gap-1.5">
                  {running && <Icon name="Loader2" className="w-3.5 h-3.5 animate-spin" />}
                  {progress.message}
                </span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {Math.round(progress.percent)}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all duration-200"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={running || !source.trim()}
              className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition"
            >
              {running ? "Analyzing..." : "Build Transit Map"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
