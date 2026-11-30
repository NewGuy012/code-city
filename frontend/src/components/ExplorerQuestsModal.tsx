import { CheckCircle2, Compass, Crosshair, MapPin } from "lucide-react";

import type { ExplorerQuest } from "../game/explorerQuests";
import { ModalShell } from "./ModalShell";

interface ExplorerQuestsModalProps {
  open: boolean;
  quests: ExplorerQuest[];
  visitedCount: number;
  totalFiles: number;
  onFocusFile: (filePath: string) => void;
  onFocusPackage?: (packageName: string) => void;
  onEnableExploredLens?: () => void;
  onClose: () => void;
}

export function ExplorerQuestsModal({
  open,
  quests,
  visitedCount,
  totalFiles,
  onFocusFile,
  onFocusPackage,
  onEnableExploredLens,
  onClose,
}: ExplorerQuestsModalProps) {
  const completedCount = quests.filter((q) => q.completed).length;
  const exploredPct =
    totalFiles > 0 ? Math.min(100, Math.round((visitedCount / totalFiles) * 100)) : 0;

  return (
    <ModalShell
      open={open}
      testId="explorer-quests-modal"
      title="Explorer Log & Comprehension Quests"
      subtitle="Learn the architecture like an open-world city builder — uncover modules, trace requests, and inspect harbor docks"
      icon={<Compass className="h-5 w-5 text-teal-400" />}
      closeTitle="Close explorer quests"
      maxWidthClass="max-w-3xl"
      onClose={onClose}
    >
      <div className="border-b border-white/10 bg-slate-950/60 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-white">
              {completedCount} / {quests.length} Quests Complete
            </span>
            <span className="text-slate-600">·</span>
            <span className="font-mono text-teal-300">
              {visitedCount} / {totalFiles} Modules Mapped ({exploredPct}%)
            </span>
          </div>
          {onEnableExploredLens && (
            <button
              type="button"
              data-testid="open-explored-lens-btn"
              onClick={() => {
                onEnableExploredLens();
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-teal-400/40 bg-teal-500/15 px-2.5 py-1 text-[11px] font-semibold text-teal-200 transition hover:bg-teal-500/30"
            >
              <MapPin className="h-3 w-3" />
              <span>View Explored Map Lens</span>
            </button>
          )}
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div className="h-full bg-teal-400 transition-all" style={{ width: `${exploredPct}%` }} />
        </div>
      </div>

      <div className="sim-scrollbar grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 md:grid-cols-2">
        {quests.map((q) => (
          <div
            key={q.id}
            data-testid={`explorer-quest-${q.id}`}
            className={`flex flex-col justify-between rounded-2xl border p-4 ${
              q.completed
                ? "border-teal-500/45 bg-teal-950/20"
                : "border-slate-700/70 bg-slate-900/80"
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-white">{q.title}</h3>
                {q.completed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-500/20 px-2 py-0.5 text-[10px] font-semibold text-teal-200">
                    <CheckCircle2 className="h-3 w-3" />
                    {q.progressText}
                  </span>
                ) : (
                  <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    {q.progressText}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{q.description}</p>
            </div>

            {(q.targetFile || (q.targetDockName && onFocusPackage)) && (
              <div className="mt-3 flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (q.targetFile) {
                      onFocusFile(q.targetFile);
                    } else if (q.targetDockName && onFocusPackage) {
                      onFocusPackage(q.targetDockName);
                    }
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-white/20"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>
                    {q.targetFile
                      ? `Fly to ${q.targetFile.split("/").pop()}`
                      : `Sail to ${q.targetDockName}`}
                  </span>
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </ModalShell>
  );
}
