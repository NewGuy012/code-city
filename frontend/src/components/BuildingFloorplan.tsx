import { Layers } from "lucide-react";

import type { SymbolSummary } from "../types/city";

interface BuildingFloorplanProps {
  symbols: SymbolSummary[];
  onJumpToSymbol: (sym: SymbolSummary) => void;
}

function floorTone(complexity: number): string {
  if (complexity >= 10) return "border-rose-400/40 bg-rose-500/20 text-rose-100";
  if (complexity >= 5) return "border-amber-400/40 bg-amber-500/18 text-amber-100";
  if (complexity >= 3) return "border-sky-400/35 bg-sky-500/15 text-sky-100";
  return "border-emerald-400/30 bg-emerald-500/12 text-emerald-100";
}

export function BuildingFloorplan({ symbols, onJumpToSymbol }: BuildingFloorplanProps) {
  if (symbols.length === 0) return null;

  const stories = [...symbols].sort((a, b) => a.start_line - b.start_line).slice(0, 6);
  const maxSpan = Math.max(
    8,
    ...stories.map((s) => Math.max(1, (s.end_line || s.start_line) - s.start_line + 1)),
  );

  return (
    <div data-testid="building-floorplan" className="rounded-xl bg-white/[0.03] p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[10px]">
        <span className="flex items-center gap-1 font-semibold uppercase tracking-wider text-amber-300">
          <Layers className="h-3 w-3" />
          <span>Floor Cutaway</span>
        </span>
        <span className="font-mono text-slate-400">
          {symbols.length} {symbols.length === 1 ? "unit" : "stories"}
        </span>
      </div>

      <div className="space-y-1">
        {stories.map((sym, idx) => {
          const span = Math.max(1, (sym.end_line || sym.start_line) - sym.start_line + 1);
          const pct = Math.max(22, Math.min(100, Math.round((span / maxSpan) * 100)));
          return (
            <button
              key={`${sym.kind}-${sym.name}-${sym.start_line}`}
              type="button"
              data-testid={`floor-jump-${sym.name}`}
              onClick={() => onJumpToSymbol(sym)}
              title={`${sym.kind} ${sym.name} (L${sym.start_line}–L${sym.end_line || sym.start_line}, Cx ${sym.complexity}) — Click to read`}
              className={`group flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left transition hover:brightness-115 ${floorTone(sym.complexity)}`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="shrink-0 font-mono text-[9px] text-slate-300/80">F{idx + 1}</span>
                <span className="truncate font-mono text-[10.5px] font-semibold">
                  {sym.name}
                  {sym.kind === "function" || sym.kind === "fn" ? "()" : ""}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="hidden h-1.5 w-10 overflow-hidden rounded-full bg-slate-950/50 sm:inline-block">
                  <span
                    className="block h-full rounded-full bg-current opacity-65"
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span className="font-mono text-[9px] opacity-80">
                  {span}L{sym.complexity > 1 ? ` · Cx${sym.complexity}` : ""}
                </span>
              </div>
            </button>
          );
        })}
        {symbols.length > stories.length && (
          <div className="text-right text-[9.5px] text-slate-400">
            +{symbols.length - stories.length} more inside Detailed description
          </div>
        )}
      </div>
    </div>
  );
}
