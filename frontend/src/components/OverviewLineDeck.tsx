import { ArrowRight, CheckCircle2, Layers, Sparkles } from "lucide-react";
import type { RepoSummary, TransitLine } from "../data/types";

interface OverviewLineDeckProps {
  repo: RepoSummary;
  lines: TransitLine[];
  visitedStations: Set<string>;
  selectedLineId: string | null;
  onWalkLine: (lineId: string) => void;
  onHighlightLine: (lineId: string | null) => void;
}

export function OverviewLineDeck({
  repo,
  lines,
  visitedStations,
  selectedLineId,
  onWalkLine,
  onHighlightLine,
}: OverviewLineDeckProps) {
  const topLangs = Object.entries(repo.language_breakdown)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  return (
    <section className="h-full flex flex-col border-t md:border-t-0 md:border-l border-slate-800/90 bg-slate-950/95 backdrop-blur-md overflow-hidden">
      {/* Compact Repo Summary + Language Mix */}
      <div className="shrink-0 border-b border-slate-800/80 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-sm font-bold text-white truncate">{repo.name}</h1>
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
              {repo.repo_kind.replace("_", " ")}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {repo.total_files} files · {repo.total_sloc.toLocaleString()} SLOC · {lines.length}{" "}
            Transit Lines
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300 line-clamp-2">
            {repo.overview}
          </p>
        </div>

        {topLangs.length > 0 && (
          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
            {topLangs.map(([lang, cnt]) => (
              <span
                key={lang}
                className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300"
              >
                <span className="font-medium text-slate-100">{lang}</span>
                <span className="text-slate-500">{cnt}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable Vertical Column of Line Cards */}
      <div className="flex-1 min-h-0 overflow-y-auto metro-scrollbar p-3">
        {lines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
            No multi-file Transit Lines were synthesized for this repository. Open{" "}
            <span className="text-slate-200 font-medium">File Index</span> to browse all files.
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {lines.map((line) => {
              const visitedCount = line.stops.filter((s) => visitedStations.has(s.id)).length;
              const totalStops = line.stops.length;
              const isComplete = totalStops > 0 && visitedCount === totalStops;
              const isHighlighted = selectedLineId === line.id;

              return (
                <div
                  key={line.id}
                  onMouseEnter={() => onHighlightLine(line.id)}
                  onMouseLeave={() => onHighlightLine(null)}
                  onClick={() => onWalkLine(line.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onWalkLine(line.id);
                    }
                  }}
                  className={`group text-left rounded-xl border p-3 cursor-pointer transition flex flex-col justify-between gap-2 ${
                    isHighlighted
                      ? "border-slate-500 bg-slate-900/95 shadow-lg"
                      : "border-slate-800/90 bg-slate-900/60 hover:border-slate-600 hover:bg-slate-900"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-extrabold text-slate-950"
                        style={{ backgroundColor: line.color }}
                      >
                        {line.code}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                        {isComplete ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Layers className="w-3 h-3 text-slate-500" />
                        )}
                        {visitedCount}/{totalStops} stops
                      </span>
                    </div>

                    <div className="mt-2 text-xs font-semibold text-white line-clamp-2">
                      {line.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] font-mono text-cyan-300/80 min-w-0">
                      <Sparkles className="w-3 h-3 shrink-0 text-cyan-400/70" />
                      <span className="truncate">{line.trigger}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-snug text-slate-400 line-clamp-2">
                      {line.summary}
                    </p>
                  </div>

                  <div className="pt-1 flex items-center justify-between border-t border-slate-800/80">
                    <div className="h-1 flex-1 rounded-full bg-slate-800 overflow-hidden mr-2.5">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${totalStops > 0 ? Math.round((visitedCount / totalStops) * 100) : 0}%`,
                          backgroundColor: line.color,
                        }}
                      />
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-200 group-hover:text-cyan-300 transition shrink-0">
                      Walk Line
                      <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
