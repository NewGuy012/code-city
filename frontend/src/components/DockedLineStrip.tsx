import { useEffect, useRef, useState } from "react";
import type { TransitLine } from "../data/types";
import { Icon } from "./Icons";

interface DockedLineStripProps {
  line: TransitLine;
  allLines: TransitLine[];
  activeStepIndex: number;
  onSelectStep: (stepIdx: number) => void;
  onBackOverview: () => void;
  onHopToLine: (lineId: string, stationId: string) => void;
  onCopyLink?: () => void;
}

export function DockedLineStrip({
  line,
  allLines,
  activeStepIndex,
  onSelectStep,
  onBackOverview,
  onHopToLine,
  onCopyLink,
}: DockedLineStripProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = () => {
    onCopyLink?.();
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };
  const stops = line.stops;
  const maxIdx = Math.max(1, stops.length - 1);
  const packetPct = stops.length > 1 ? (activeStepIndex / maxIdx) * 100 : 0;

  const intersectingByStation = new Map<string, TransitLine[]>();
  for (const st of stops) {
    const others = allLines.filter(
      (other) => other.id !== line.id && other.stops.some((o) => o.id === st.id),
    );
    if (others.length > 0) {
      intersectingByStation.set(st.id, others);
    }
  }

  return (
    <div className="shrink-0 border-b border-slate-800/90 bg-slate-950/95 px-3 py-2 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onBackOverview}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white transition"
          title="Return to Overview Map (Esc)"
        >
          <Icon name="ArrowLeft" className="w-3.5 h-3.5" />
          <span>All Lines</span>
          <kbd className="hidden sm:inline rounded bg-slate-800 px-1 py-0.5 text-[10px] font-mono text-slate-400">
            Esc
          </kbd>
        </button>

        <div className="hidden md:flex items-center gap-2 pl-1">
          <span
            className="rounded px-1.5 py-0.5 text-[11px] font-extrabold text-slate-950"
            style={{ backgroundColor: line.color }}
          >
            {line.code}
          </span>
          <span className="text-xs font-semibold text-white max-w-[180px] truncate">
            {line.name}
          </span>
        </div>
      </div>

      <div className="relative flex-1 max-w-3xl mx-2 px-4 py-1">
        <div className="relative h-7 mx-3">
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-slate-800" />
          <div
            className="absolute left-0 top-1/2 -translate-y-1/2 h-1 rounded-full transition-all duration-300 ease-out"
            style={{
              width: `${packetPct}%`,
              backgroundColor: line.color,
            }}
          />

          {stops.length > 0 && (
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none z-20 transition-all duration-300 ease-out"
              style={{
                left: stops.length > 1 ? `${packetPct}%` : "50%",
              }}
            >
              <span
                className="block h-3.5 w-3.5 rounded-full border-2 border-white shadow-[0_0_10px_rgba(255,255,255,0.75)]"
                style={{ backgroundColor: line.color }}
              />
            </div>
          )}

          {stops.map((st, idx) => {
            const isActive = idx === activeStepIndex;
            const isVisited = idx < activeStepIndex;
            const hubs = intersectingByStation.get(st.id) ?? [];
            const stationPct = stops.length > 1 ? (idx / maxIdx) * 100 : 50;

            return (
              <div
                key={`${st.id}-${idx}`}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10 flex flex-col items-center group"
                style={{ left: `${stationPct}%` }}
              >
                <button
                  type="button"
                  onClick={() => onSelectStep(idx)}
                  title={`${idx + 1}. ${st.title} (${st.file_path})`}
                  className={`relative p-0 flex items-center justify-center rounded-full transition-transform ${
                    isActive ? "scale-125" : "hover:scale-110"
                  }`}
                >
                  <span
                    className={`block rounded-full border-2 ${
                      hubs.length > 0 ? "h-4 w-4" : "h-3 w-3"
                    }`}
                    style={{
                      backgroundColor: isActive || isVisited ? line.color : "#070b14",
                      borderColor: isActive ? "#ffffff" : hubs.length > 0 ? "#e2e8f0" : line.color,
                    }}
                  />
                </button>

                {hubs.length > 0 && (
                  <div className="absolute -bottom-4 flex items-center gap-0.5">
                    {hubs.slice(0, 2).map((other) => (
                      <button
                        key={other.id}
                        type="button"
                        onClick={() => onHopToLine(other.id, st.id)}
                        title={`Transfer Hub: switch to ${other.code} (${other.name})`}
                        className="inline-flex items-center gap-0.5 rounded px-1 py-0 text-[9px] font-bold text-slate-950 shadow hover:brightness-110 transition"
                        style={{ backgroundColor: other.color }}
                      >
                        <Icon name="Repeat" className="w-2 h-2" />
                        {other.code}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {onCopyLink && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white transition"
            title="Copy deep link to this station"
          >
            <Icon
              name={copied ? "Check" : "Link2"}
              className={copied ? "w-3 h-3 text-emerald-400" : "w-3 h-3 text-cyan-400"}
            />
            <span className="hidden sm:inline">{copied ? "Copied" : "Link"}</span>
          </button>
        )}
        <span className="text-xs font-mono text-slate-400 tabular-nums mr-1">
          {stops.length > 0 ? `${activeStepIndex + 1}/${stops.length}` : "0/0"}
        </span>
        <button
          type="button"
          disabled={activeStepIndex <= 0}
          onClick={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
          className="rounded-md border border-slate-700/80 bg-slate-900 p-1 text-slate-200 hover:bg-slate-800 disabled:opacity-35 transition"
          title="Previous station (↑)"
        >
          <Icon name="ArrowUp" className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={activeStepIndex >= stops.length - 1}
          onClick={() => onSelectStep(Math.min(stops.length - 1, activeStepIndex + 1))}
          className="rounded-md border border-slate-700/80 bg-slate-900 p-1 text-slate-200 hover:bg-slate-800 disabled:opacity-35 transition"
          title="Next station (↓)"
        >
          <Icon name="ArrowDown" className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
