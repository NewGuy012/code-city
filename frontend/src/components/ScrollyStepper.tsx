import {
  AlertTriangle,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Flame,
  GitCommitHorizontal,
  Layers,
  TestTube2,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BlastRadiusResult, LocalStop, StationStop, TransitLine } from "../data/types";

interface ScrollyStepperProps {
  line: TransitLine;
  activeStepIndex: number;
  activeLocalStopId: string | null;
  blastRadius: BlastRadiusResult | null;
  onStepVisibleOrClick: (stepIndex: number, fromObserver: boolean) => void;
  onSelectLocalStop: (stepIndex: number, localStop: LocalStop) => void;
  onToggleBlastRadius: (filePath: string, symbolId?: string | null) => void;
  onInspectFile: (filePath: string) => void;
}

const ROLE_STYLES: Record<string, string> = {
  entry: "border-cyan-500/40 bg-cyan-500/15 text-cyan-200",
  ui: "border-sky-500/40 bg-sky-500/15 text-sky-200",
  seam: "border-violet-500/40 bg-violet-500/15 text-violet-200",
  handler: "border-amber-500/40 bg-amber-500/15 text-amber-200",
  service: "border-indigo-500/40 bg-indigo-500/15 text-indigo-200",
  data: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  output: "border-rose-500/40 bg-rose-500/15 text-rose-200",
};

const RELATION_LABELS: Record<string, string> = {
  test: "Test",
  data_model: "Model",
  callee: "Callee",
  helper: "Helper",
};

export function ScrollyStepper({
  line,
  activeStepIndex,
  activeLocalStopId,
  blastRadius,
  onStepVisibleOrClick,
  onSelectLocalStop,
  onToggleBlastRadius,
  onInspectFile,
}: ScrollyStepperProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const ignoreObserverUntilRef = useRef<number>(0);
  const lastProgrammaticStepRef = useRef<number>(-1);

  const [expandedLocals, setExpandedLocals] = useState<Record<string, boolean>>({});

  // Scroll card into view when activeStepIndex changes via strip click or keyboard
  useEffect(() => {
    if (lastProgrammaticStepRef.current === activeStepIndex) return;
    const el = cardRefs.current[activeStepIndex];
    if (el) {
      ignoreObserverUntilRef.current = performance.now() + 500;
      el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
  }, [activeStepIndex, line.id]);

  // IntersectionObserver sync as the reader scrolls through cards
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (performance.now() < ignoreObserverUntilRef.current) return;
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idxAttr = entry.target.getAttribute("data-step-index");
          const idx = idxAttr ? Number(idxAttr) : -1;
          if (idx >= 0 && entry.intersectionRatio >= bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0 && bestIdx !== activeStepIndex) {
          lastProgrammaticStepRef.current = bestIdx;
          onStepVisibleOrClick(bestIdx, true);
        }
      },
      {
        root,
        rootMargin: "-15% 0px -35% 0px",
        threshold: [0.35, 0.65],
      },
    );

    cardRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [line.id, line.stops.length, activeStepIndex, onStepVisibleOrClick]);

  const toggleLocals = (stopId: string) => {
    setExpandedLocals((prev) => ({ ...prev, [stopId]: !prev[stopId] }));
  };

  return (
    <div
      ref={scrollContainerRef}
      className="h-full min-w-0 overflow-y-auto overflow-x-hidden metro-scrollbar px-4 py-4 space-y-3 bg-[#070b14]"
    >
      {/* Line Header Card */}
      <div className="min-w-0 rounded-xl border border-slate-800/90 bg-slate-900/60 p-3.5">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span
            className="rounded-md px-2 py-0.5 text-xs font-extrabold text-slate-950 shrink-0"
            style={{ backgroundColor: line.color }}
          >
            {line.code}
          </span>
          <h2 className="text-sm font-bold text-white min-w-0 break-words">{line.name}</h2>
        </div>
        <p className="mt-1.5 text-xs text-slate-300 leading-relaxed break-words">{line.summary}</p>
        <div className="mt-2 text-[11px] font-mono text-cyan-300/90 break-words">
          Trigger: {line.trigger}
        </div>
      </div>

      {/* Express Stop Cards */}
      {line.stops.map((stop: StationStop, idx: number) => {
        const isActive = idx === activeStepIndex;
        const localsExpanded = Boolean(expandedLocals[stop.id]);
        const isBlastTarget = blastRadius?.targetFile === stop.file_path;
        const roleCls = ROLE_STYLES[stop.role] ?? ROLE_STYLES.service;

        return (
          <div key={`${stop.id}-${idx}`} className="space-y-2 min-w-0">
            <div
              ref={(el) => {
                cardRefs.current[idx] = el;
              }}
              data-step-index={idx}
              onClick={() => {
                lastProgrammaticStepRef.current = -1;
                onStepVisibleOrClick(idx, false);
              }}
              className={`min-w-0 rounded-xl border p-4 cursor-pointer transition-all ${
                isActive
                  ? "bg-slate-900/95 shadow-xl"
                  : "border-slate-800/80 bg-slate-900/45 opacity-80 hover:opacity-100 hover:border-slate-700"
              }`}
              style={
                isActive
                  ? {
                      borderColor: line.color,
                      boxShadow: `0 0 0 1px ${line.color}35, 0 12px 26px rgba(2,6,23,0.55)`,
                    }
                  : undefined
              }
            >
              {/* Station Title & Role */}
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-slate-950 shrink-0"
                      style={{ backgroundColor: line.color }}
                    >
                      {idx + 1}
                    </span>
                    <h3 className="text-sm font-semibold text-white min-w-0 truncate">
                      {stop.title}
                    </h3>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shrink-0 ${roleCls}`}
                    >
                      {stop.role}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-cyan-300/90 truncate">
                    {stop.file_path}
                    <span className="text-slate-500"> :: </span>
                    <span className="text-slate-200">{stop.symbol_name}</span>
                    <span className="text-slate-500">
                      {" "}
                      (L{stop.start_line}–{stop.end_line})
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBlastRadius(stop.file_path, stop.symbol_id);
                  }}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
                    isBlastTarget
                      ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                      : "border-slate-700/80 bg-slate-950/80 text-slate-400 hover:text-white"
                  }`}
                  title="Highlight Blast Radius for this file"
                >
                  <Flame className="w-3 h-3 text-amber-400" />
                  Blast
                </button>
              </div>

              {/* In -> Does -> Out Telemetry Grid */}
              <div className="mt-3 rounded-lg border border-slate-800/90 bg-slate-950/70 p-2.5 grid grid-cols-[52px_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
                <span className="font-mono text-[10.5px] font-bold uppercase text-cyan-400">
                  In
                </span>
                <span className="min-w-0 break-words text-slate-200">{stop.input_summary}</span>

                <span className="font-mono text-[10.5px] font-bold uppercase text-emerald-400">
                  Does
                </span>
                <span className="min-w-0 break-words text-slate-200">{stop.transform_summary}</span>

                <span className="font-mono text-[10.5px] font-bold uppercase text-amber-400">
                  Out
                </span>
                <span className="min-w-0 break-words text-slate-200">{stop.output_summary}</span>
              </div>

              {/* Walkthrough Narrative */}
              <p className="mt-2.5 text-xs leading-relaxed text-slate-300 break-words">
                {stop.narrative}
              </p>

              {/* Git Signals Strip */}
              {(stop.git_signals.churn_90d > 0 ||
                stop.git_signals.distinct_authors_90d > 0 ||
                stop.git_signals.cochange_files.length > 0) && (
                <div className="mt-3 pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-1.5 text-[11px]">
                  {stop.git_signals.churn_90d > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-950 px-2 py-0.5 text-slate-300 border border-slate-800">
                      <GitCommitHorizontal className="w-3 h-3 text-cyan-400" />
                      90d churn: {stop.git_signals.churn_90d}
                    </span>
                  )}
                  {stop.git_signals.bugfix_commits_90d > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-rose-200 border border-rose-500/25">
                      {stop.git_signals.bugfix_commits_90d} bugfixes
                    </span>
                  )}
                  {stop.git_signals.distinct_authors_90d === 1 && (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-amber-200 border border-amber-500/30"
                      title="Bus Factor Warning: only 1 author touched this file in the last 90 days"
                    >
                      <AlertTriangle className="w-3 h-3 text-amber-400" />1 author
                    </span>
                  )}
                  {stop.git_signals.distinct_authors_90d > 1 && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-950 px-2 py-0.5 text-slate-300 border border-slate-800">
                      <Users className="w-3 h-3 text-slate-400" />
                      {stop.git_signals.distinct_authors_90d} authors
                    </span>
                  )}
                  {stop.git_signals.cochange_files.slice(0, 2).map((cf) => (
                    <button
                      key={cf}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectFile(cf);
                      }}
                      className="inline-flex max-w-full truncate items-center gap-1 rounded bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300 border border-slate-800 hover:border-cyan-500/40 hover:text-cyan-200 transition"
                      title={`Co-changed frequently with ${stop.file_path}`}
                    >
                      co-change: {cf.split("/").pop()}
                    </button>
                  ))}
                </div>
              )}

              {/* Expandable Local Stops (Helpers, Data Models, Tests) */}
              {stop.local_stops.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-slate-800/70">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLocals(stop.id);
                    }}
                    className="inline-flex max-w-full items-center gap-1.5 text-left text-[11px] font-medium text-slate-300 hover:text-white transition"
                  >
                    {localsExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <Layers className="w-3 h-3 text-cyan-400 shrink-0" />
                    <span className="min-w-0 break-words">
                      Local Stops ({stop.local_stops.length} helpers / models / tests)
                    </span>
                  </button>

                  {localsExpanded && (
                    <div className="mt-2 space-y-1.5">
                      {stop.local_stops.map((ls) => {
                        const isLocalActive = activeLocalStopId === ls.symbol_id && isActive;
                        return (
                          <button
                            key={ls.symbol_id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectLocalStop(idx, ls);
                            }}
                            className={`w-full min-w-0 text-left rounded-lg border px-2.5 py-2 transition flex items-start justify-between gap-2 ${
                              isLocalActive
                                ? "border-cyan-400/60 bg-cyan-500/15"
                                : "border-slate-800 bg-slate-950/80 hover:border-slate-700"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                {ls.relation === "test" && (
                                  <TestTube2 className="w-3 h-3 text-emerald-400 shrink-0" />
                                )}
                                <span className="font-mono text-[11px] font-semibold text-white min-w-0 truncate">
                                  {ls.name}
                                </span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.2 text-[9.5px] font-medium uppercase text-slate-300 shrink-0">
                                  {RELATION_LABELS[ls.relation] ?? ls.relation}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                                {ls.file_path} — {ls.summary}
                              </div>
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                              L{ls.start_line}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Transition Connector to Next Station */}
            {stop.edge_to_next && idx < line.stops.length - 1 && (
              <div className="flex items-center gap-2 pl-5 py-0.5 text-[11px] font-mono text-slate-400 min-w-0">
                <ArrowDown className="w-3.5 h-3.5 shrink-0" style={{ color: line.color }} />
                <span className="min-w-0 break-words rounded-md border border-slate-800 bg-slate-950/90 px-2 py-0.5 text-cyan-300/90">
                  {stop.edge_to_next}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
