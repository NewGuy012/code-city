import { ArrowLeft, ArrowRight, ChevronRight, Compass } from "lucide-react";

interface JourneyBreadcrumbsProps {
  history: string[];
  currentIndex: number;
  onNavigateIndex: (index: number) => void;
  className?: string;
}

export function JourneyBreadcrumbs({
  history,
  currentIndex,
  onNavigateIndex,
  className = "",
}: JourneyBreadcrumbsProps) {
  if (history.length < 2) return null;

  const maxVisible = 4;
  let start = Math.max(0, currentIndex - (maxVisible - 1));
  if (history.length - start < maxVisible) {
    start = Math.max(0, history.length - maxVisible);
  }
  const end = Math.min(history.length, start + maxVisible);
  const visibleStops = history.slice(start, end);

  return (
    <nav
      aria-label="Exploration journey"
      data-testid="journey-breadcrumbs"
      className={`sim-panel pointer-events-auto flex max-w-[calc(var(--hud-vw,100vw)-2rem)] items-center gap-1 rounded-xl px-2 py-1 text-[11px] ${className}`}
    >
      <Compass className="mr-0.5 hidden h-3 w-3 shrink-0 text-sky-400 sm:block" />
      <button
        type="button"
        data-testid="journey-back-btn"
        disabled={currentIndex <= 0}
        onClick={() => onNavigateIndex(currentIndex - 1)}
        title="Previous inspected file"
        className="rounded p-0.5 text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ArrowLeft className="h-3 w-3" />
      </button>
      <button
        type="button"
        data-testid="journey-forward-btn"
        disabled={currentIndex >= history.length - 1}
        onClick={() => onNavigateIndex(currentIndex + 1)}
        title="Next inspected file"
        className="rounded p-0.5 text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ArrowRight className="h-3 w-3" />
      </button>

      <div className="ml-0.5 flex min-w-0 items-center gap-0.5 overflow-hidden">
        {start > 0 && <span className="px-0.5 text-slate-500">…</span>}
        {visibleStops.map((path, offset) => {
          const idx = start + offset;
          const active = idx === currentIndex;
          const base = path.split("/").pop() || path;
          return (
            <div key={`${path}-${idx}`} className="flex min-w-0 items-center gap-0.5">
              {offset > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-slate-600" />}
              <button
                type="button"
                onClick={() => onNavigateIndex(idx)}
                title={path}
                className={`max-w-[7.5rem] truncate rounded px-1.5 py-0.5 font-mono text-[10px] transition ${
                  active
                    ? "bg-amber-400/20 font-semibold text-amber-200"
                    : "text-slate-300 hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                {base}
              </button>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
