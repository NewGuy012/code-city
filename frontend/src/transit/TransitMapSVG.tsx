import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import type {
  BlastRadiusResult,
  CallEdge,
  DiffImpactResult,
  MapLens,
  RepoDiffPayload,
  RouteResult,
  StationMetricSummary,
  StationStop,
  TransitLine,
} from "../data/types";
import {
  computeOctilinearLayout,
  type LayoutStation,
  pointAtProgress,
  type SeamMarker,
} from "./octilinearLayout";

export interface DiffOverlayControl {
  active: boolean;
  loading: boolean;
  payload: RepoDiffPayload | null;
  impact: DiffImpactResult | null;
  onToggle: () => void;
  onChangeBase: (base: string) => void;
  onInspectFile: (filePath: string) => void;
}

interface TransitMapSVGProps {
  lines: TransitLine[];
  edges: CallEdge[];
  selectedLineId: string | null;
  blastRadius: BlastRadiusResult | null;
  activeRoute: RouteResult | null;
  lens: MapLens;
  stationMetrics: Record<string, StationMetricSummary>;
  visitedStations: Set<string>;
  diffOverlay: DiffOverlayControl | null;
  onChangeLens: (lens: MapLens) => void;
  onSelectStation: (lineId: string, stop: StationStop) => void;
  onSelectLine: (lineId: string) => void;
}

const LENS_OPTIONS: ReadonlyArray<{ id: MapLens; label: string; hint: string }> = [
  { id: "flow", label: "Flow", hint: "Architecture flow & visited progress" },
  { id: "hotspots", label: "Hotspots", hint: "Ring size/glow = 90d churn + 2x bugfixes" },
  { id: "bus_factor", label: "Bus Factor", hint: "Amber = 1 author in 90d · Emerald = 2+" },
  { id: "tests", label: "Tests", hint: "Emerald = linked tests · Dashed rose = none" },
];

function truncateLabel(text: string, max = 22): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function TransitMapSVG({
  lines,
  edges,
  selectedLineId,
  blastRadius,
  activeRoute,
  lens,
  stationMetrics,
  visitedStations,
  diffOverlay,
  onChangeLens,
  onSelectStation,
  onSelectLine,
}: TransitMapSVGProps) {
  const layout = useMemo(() => computeOctilinearLayout(lines, edges), [lines, edges]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const packetGroupRef = useRef<SVGGElement | null>(null);
  const packetHaloRef = useRef<SVGCircleElement | null>(null);
  const packetCoreRef = useRef<SVGCircleElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [hoveredStation, setHoveredStation] = useState<LayoutStation | null>(null);
  const [hoveredSeam, setHoveredSeam] = useState<SeamMarker | null>(null);

  // Animate packet dot via DOM attributes to avoid re-rendering the full SVG tree at 60 FPS.
  useEffect(() => {
    const g = packetGroupRef.current;
    const halo = packetHaloRef.current;
    const core = packetCoreRef.current;
    if (!g || !halo || !core || layout.lines.length === 0) return;

    const applyAt = (elapsed: number) => {
      const selectedIdx = selectedLineId
        ? layout.lines.findIndex((l) => l.line.id === selectedLineId)
        : -1;
      const idx = selectedIdx >= 0 ? selectedIdx : Math.floor(elapsed / 4.5) % layout.lines.length;
      const ll = layout.lines[idx];
      if (!ll || ll.polyline.length === 0) return;
      const pt = pointAtProgress(ll.polyline, (elapsed % 4.5) / 4.5);
      g.setAttribute("transform", `translate(${pt.x}, ${pt.y})`);
      halo.setAttribute("fill", ll.line.color);
      core.setAttribute("stroke", ll.line.color);
    };

    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      applyAt(2.25);
      return;
    }

    let rafId = 0;
    let startTs = 0;
    const step = (ts: number) => {
      if (!startTs) startTs = ts;
      applyAt((ts - startTs) / 1000);
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [layout.lines, selectedLineId]);

  const affectedLineSet = useMemo(() => new Set(blastRadius?.affectedLineIds ?? []), [blastRadius]);
  const upstreamSet = useMemo(() => new Set(blastRadius?.upstreamFiles ?? []), [blastRadius]);
  const downstreamSet = useMemo(() => new Set(blastRadius?.downstreamFiles ?? []), [blastRadius]);

  const diffImpact = diffOverlay?.active ? diffOverlay.impact : null;
  const diffChangedSet = useMemo(() => new Set(diffImpact?.changedFiles ?? []), [diffImpact]);
  const diffUpstreamSet = useMemo(
    () => new Set(diffImpact?.impactedUpstreamFiles ?? []),
    [diffImpact],
  );
  const diffAffectedLineSet = useMemo(
    () => new Set(diffImpact?.affectedLineIds ?? []),
    [diffImpact],
  );
  const showDiffControls =
    diffOverlay !== null && (diffOverlay.payload === null || diffOverlay.payload.available);
  const diffChangedCount = diffOverlay?.payload?.changed_files.length ?? 0;
  const activeLensInfo = LENS_OPTIONS.find((opt) => opt.id === lens);

  const routePolylinePoints = useMemo(() => {
    if (!activeRoute || activeRoute.hops.length === 0) return [];
    const fileToCoord = new Map<string, { x: number; y: number }>();
    for (const ll of layout.lines) {
      for (const st of ll.stations) {
        if (!fileToCoord.has(st.stop.file_path)) {
          fileToCoord.set(st.stop.file_path, { x: st.x, y: st.y });
        }
      }
    }
    const hopFiles = [activeRoute.fromFile, ...activeRoute.hops.map((h) => h.toFile)];
    const fallbackStepX = layout.width / Math.max(2, hopFiles.length + 1);
    return hopFiles.map((fp, idx) => {
      const hit = fileToCoord.get(fp);
      return hit
        ? { x: hit.x, y: hit.y, file: fp, onMap: true }
        : { x: 90 + idx * fallbackStepX, y: layout.height - 46, file: fp, onMap: false };
    });
  }, [activeRoute, layout]);

  const handleExportSvg = () => {
    const el = svgRef.current;
    if (!el) return;
    const raw = new XMLSerializer().serializeToString(el);
    const blob = new Blob([raw], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "codemetro-transit-map.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const drawnHubMarkers = new Set<string>();

  return (
    <div
      className="relative w-full h-full overflow-hidden rounded-xl border border-slate-800/90 bg-[#070b14] select-none"
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        setZoom((z) => Math.max(0.55, Math.min(2.4, Number((z * factor).toFixed(2)))));
      }}
      onMouseDown={(e) => {
        if (
          (e.target as HTMLElement).closest(
            "button, select, input, a, [data-station-node='true'], [data-map-overlay='true']",
          )
        ) {
          return;
        }
        setDragging({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
      }}
      onMouseMove={(e) => {
        if (!dragging) return;
        setPan({
          x: dragging.origX + (e.clientX - dragging.startX),
          y: dragging.origY + (e.clientY - dragging.startY),
        });
      }}
      onMouseUp={() => setDragging(null)}
      onMouseLeave={() => setDragging(null)}
    >
      <div
        data-map-overlay="true"
        className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5"
      >
        <div className="flex items-center rounded-lg border border-slate-700/80 bg-slate-950/85 p-0.5 backdrop-blur-md">
          {LENS_OPTIONS.map((opt) => {
            const active = lens === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeLens(opt.id)}
                title={opt.hint}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  active ? "bg-slate-800 text-white shadow-xs" : "text-slate-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {showDiffControls && diffOverlay && (
          <button
            type="button"
            onClick={diffOverlay.onToggle}
            title="Highlight modified files and impacted Transit Lines"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition ${
              diffOverlay.active
                ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                : "border-slate-700/80 bg-slate-950/85 text-slate-300 hover:border-slate-600 hover:text-white"
            }`}
          >
            <Icon
              name={diffOverlay.loading ? "Loader2" : "GitBranch"}
              className={`w-3.5 h-3.5 ${diffOverlay.loading ? "animate-spin text-cyan-300" : "text-cyan-400"}`}
            />
            <span>Diff</span>
            {diffChangedCount > 0 && (
              <span
                className={`rounded px-1 py-0 text-[10px] font-bold tabular-nums ${
                  diffOverlay.active ? "bg-cyan-400 text-slate-950" : "bg-cyan-500/20 text-cyan-200"
                }`}
              >
                {diffChangedCount}
              </span>
            )}
          </button>
        )}
      </div>

      <div
        data-map-overlay="true"
        className="absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/85 px-2 py-1.5 backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.4, Number((z * 1.15).toFixed(2))))}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition"
          title="Zoom in"
        >
          <Icon name="ZoomIn" className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.55, Number((z * 0.87).toFixed(2))))}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition"
          title="Zoom out"
        >
          <Icon name="ZoomOut" className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition"
          title="Reset camera"
        >
          <Icon name="RotateCcw" className="w-3.5 h-3.5" />
        </button>
        <div className="h-4 w-px bg-slate-800 mx-0.5" />
        <button
          type="button"
          onClick={handleExportSvg}
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium text-slate-200 hover:bg-slate-800 transition"
          title="Download standalone SVG"
        >
          <Icon name="Download" className="w-3.5 h-3.5 text-cyan-400" />
          Export SVG
        </button>
      </div>

      <svg
        ref={svgRef}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className={`w-full h-full ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        data-testid="transit-map-svg"
      >
        <defs>
          <pattern id="metro-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path
              d="M 32 0 L 0 0 0 32"
              fill="none"
              stroke="#1e293b"
              strokeWidth="0.6"
              opacity="0.45"
            />
          </pattern>
          <filter id="metro-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <rect width={layout.width} height={layout.height} fill="#070b14" />
        <rect width={layout.width} height={layout.height} fill="url(#metro-grid)" />

        <g
          transform={`translate(${pan.x} ${pan.y}) translate(${layout.width / 2} ${layout.height / 2}) scale(${zoom}) translate(${-layout.width / 2} ${-layout.height / 2})`}
        >
          {layout.lines.map((ll) => {
            const isSelected = selectedLineId === ll.line.id;
            const dimmedByBlast = blastRadius !== null && !affectedLineSet.has(ll.line.id);
            const dimmedByDiff =
              blastRadius === null && diffImpact !== null && !diffAffectedLineSet.has(ll.line.id);
            const dimmedByFocus =
              selectedLineId !== null && !isSelected && !blastRadius && !diffImpact;
            const opacity = dimmedByBlast ? 0.18 : dimmedByDiff ? 0.2 : dimmedByFocus ? 0.38 : 0.94;

            return (
              <g
                key={ll.line.id}
                onClick={() => onSelectLine(ll.line.id)}
                className="cursor-pointer"
                style={{ opacity, transition: "opacity 180ms ease" }}
              >
                <path
                  d={ll.svgPath}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={ll.svgPath}
                  fill="none"
                  stroke={ll.line.color}
                  strokeWidth={isSelected ? 7.5 : 6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter={isSelected ? "url(#metro-glow)" : undefined}
                />
                {ll.stations[0] && (
                  <g
                    transform={`translate(${Math.max(24, ll.stations[0].x - 56)}, ${ll.stations[0].y - 12})`}
                  >
                    <rect width="34" height="24" rx="6" fill={ll.line.color} />
                    <text
                      x="17"
                      y="16"
                      textAnchor="middle"
                      fill="#04121d"
                      fontSize="11"
                      fontWeight="800"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {ll.line.code}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {layout.lines.map((ll) =>
            ll.seams.map((seam, idx) => (
              <g
                key={`${ll.line.id}-seam-${idx}`}
                transform={`translate(${seam.x}, ${seam.y})`}
                className="cursor-help"
                onMouseEnter={() => {
                  setHoveredStation(null);
                  setHoveredSeam(seam);
                }}
                onMouseLeave={() => setHoveredSeam((cur) => (cur === seam ? null : cur))}
              >
                <title>{seam.label}</title>
                <rect
                  x="-18"
                  y="-9"
                  width="36"
                  height="18"
                  rx="9"
                  fill={hoveredSeam === seam ? "#1e293b" : "#0f172a"}
                  stroke={hoveredSeam === seam ? "#7dd3fc" : "#38bdf8"}
                  strokeWidth="1.2"
                />
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  fill="#7dd3fc"
                  fontSize="8.5"
                  fontWeight="700"
                  fontFamily="ui-monospace, monospace"
                >
                  HTTP
                </text>
              </g>
            )),
          )}

          {routePolylinePoints.length >= 2 && (
            <g pointerEvents="none">
              <polyline
                points={routePolylinePoints.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="none"
                stroke="#f8fafc"
                strokeWidth="3.5"
                strokeDasharray="7 5"
                strokeLinecap="round"
                filter="url(#metro-glow)"
              />
              {routePolylinePoints.map((pt, idx) =>
                pt.onMap ? null : (
                  <g key={`route-off-${idx}`} transform={`translate(${pt.x}, ${pt.y})`}>
                    <circle r="6" fill="#0f172a" stroke="#38bdf8" strokeWidth="2.5" />
                    <text
                      y="16"
                      textAnchor="middle"
                      fill="#bae6fd"
                      fontSize="9.5"
                      fontFamily="ui-monospace, monospace"
                    >
                      {truncateLabel(pt.file.split("/").pop() || pt.file, 16)}
                    </text>
                  </g>
                ),
              )}
            </g>
          )}

          {layout.lines.length > 0 && (
            <g ref={packetGroupRef} pointerEvents="none">
              <circle
                ref={packetHaloRef}
                r="8.5"
                fill={layout.lines[0].line.color}
                opacity="0.28"
              />
              <circle
                ref={packetCoreRef}
                r="4.5"
                fill="#ffffff"
                stroke={layout.lines[0].line.color}
                strokeWidth="2"
              />
            </g>
          )}

          {layout.lines.map((ll) =>
            ll.stations.map((st) => {
              const isBlastTarget = blastRadius?.targetFile === st.stop.file_path;
              const isUpstream = upstreamSet.has(st.stop.file_path);
              const isDownstream = downstreamSet.has(st.stop.file_path);
              const isDiffChanged = diffChangedSet.has(st.stop.file_path);
              const isDiffUpstream = diffUpstreamSet.has(st.stop.file_path);
              const metric = stationMetrics[st.stop.file_path];
              const isVisited = visitedStations.has(st.stop.id);

              let opacity = 1;
              if (blastRadius !== null && !isBlastTarget && !isUpstream && !isDownstream) {
                opacity = 0.24;
              } else if (diffImpact !== null && !isDiffChanged && !isDiffUpstream) {
                opacity = 0.25;
              } else if (blastRadius === null && diffImpact === null) {
                if (lens === "hotspots" && (!metric || metric.hotspotScore === 0)) {
                  opacity = 0.45;
                } else if (lens === "bus_factor" && (!metric || metric.authors90d === 0)) {
                  opacity = 0.5;
                }
              }

              if (st.isHub) {
                if (drawnHubMarkers.has(st.stop.id)) return null;
                drawnHubMarkers.add(st.stop.id);
              }

              const labelY = (st.labelSide === "top" ? -18 : 22) + st.labelOffsetY;
              const showLensDecor = blastRadius === null && diffImpact === null;
              const hotspotR = metric && metric.hotspotScore > 0 ? 11 + metric.hotspotScore * 9 : 0;

              return (
                <g
                  key={`${ll.line.id}-${st.stop.id}`}
                  data-station-node="true"
                  transform={`translate(${st.x}, ${st.y})`}
                  className="cursor-pointer"
                  style={{ opacity, transition: "opacity 180ms ease" }}
                  onMouseEnter={() => {
                    setHoveredSeam(null);
                    setHoveredStation(st);
                  }}
                  onMouseLeave={() => setHoveredStation((cur) => (cur === st ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectStation(ll.line.id, st.stop);
                  }}
                >
                  {isBlastTarget && (
                    <circle
                      r="17"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="2.5"
                      strokeDasharray="4 3"
                    />
                  )}
                  {isUpstream && !isBlastTarget && (
                    <circle r="15" fill="rgba(245,158,11,0.16)" stroke="#f59e0b" strokeWidth="2" />
                  )}
                  {isDownstream && !isBlastTarget && (
                    <circle r="15" fill="rgba(244,63,94,0.16)" stroke="#f43f5e" strokeWidth="2" />
                  )}

                  {diffImpact !== null && isDiffChanged && (
                    <circle
                      r={st.isHub ? 17 : 13.5}
                      fill="rgba(34,211,238,0.18)"
                      stroke="#22d3ee"
                      strokeWidth="2.4"
                    />
                  )}
                  {diffImpact !== null && !isDiffChanged && isDiffUpstream && (
                    <circle
                      r={st.isHub ? 15.5 : 12}
                      fill="rgba(245,158,11,0.14)"
                      stroke="#f59e0b"
                      strokeWidth="1.8"
                    />
                  )}

                  {showLensDecor && lens === "hotspots" && hotspotR > 0 && (
                    <circle
                      r={hotspotR}
                      fill={metric.bugfix90d > 0 ? "rgba(244,63,94,0.22)" : "rgba(245,158,11,0.22)"}
                      stroke={metric.bugfix90d > 0 ? "#fb7185" : "#fbbf24"}
                      strokeWidth={1.4 + metric.hotspotScore * 1.4}
                    />
                  )}
                  {showLensDecor && lens === "bus_factor" && metric?.isSingleAuthor && (
                    <circle
                      r={st.isHub ? 16 : 12.5}
                      fill="rgba(245,158,11,0.18)"
                      stroke="#f59e0b"
                      strokeWidth="2"
                    />
                  )}
                  {showLensDecor && lens === "bus_factor" && metric && metric.authors90d >= 2 && (
                    <circle
                      r={st.isHub ? 14.5 : 10.5}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.4"
                      opacity="0.75"
                    />
                  )}
                  {showLensDecor && lens === "tests" && metric && metric.testCount > 0 && (
                    <circle
                      r={st.isHub ? 15.5 : 12}
                      fill="rgba(16,185,129,0.16)"
                      stroke="#10b981"
                      strokeWidth="2"
                    />
                  )}
                  {showLensDecor && lens === "tests" && (!metric || metric.testCount === 0) && (
                    <circle
                      r={st.isHub ? 15.5 : 12}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      strokeDasharray="3 2.5"
                      opacity="0.85"
                    />
                  )}

                  {st.isHub ? (
                    <>
                      <circle
                        r="11.5"
                        fill="#070b14"
                        stroke={isVisited && showLensDecor ? "#10b981" : "#f8fafc"}
                        strokeWidth="3"
                      />
                      <circle r="5.5" fill={ll.line.color} />
                    </>
                  ) : (
                    <circle
                      r="7"
                      fill={isVisited ? ll.line.color : "#070b14"}
                      stroke={isVisited ? "#f8fafc" : ll.line.color}
                      strokeWidth={isVisited ? 2 : 3}
                    />
                  )}

                  <text
                    x="0"
                    y={labelY}
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize={st.isHub ? "11.5" : "10.5"}
                    fontWeight={st.isHub ? "700" : "500"}
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {truncateLabel(st.stop.title, 20)}
                  </text>
                </g>
              );
            }),
          )}
        </g>
      </svg>

      {hoveredStation && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-20 max-w-sm rounded-xl border border-slate-700/80 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: hoveredStation.lineColor }}
              />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 truncate">
                {hoveredStation.isHub
                  ? `Transfer Hub · ${hoveredStation.hubLineCodes.join(" · ")}`
                  : `${hoveredStation.lineCode} · ${hoveredStation.stop.role}`}
              </span>
            </div>
            {visitedStations.has(hoveredStation.stop.id) && (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-500/30 shrink-0">
                Visited
              </span>
            )}
          </div>
          <div className="mt-1 text-sm font-semibold text-white">{hoveredStation.stop.title}</div>
          <div className="mt-0.5 font-mono text-[11px] text-cyan-300/90 truncate">
            {hoveredStation.stop.file_path}::{hoveredStation.stop.symbol_name}
          </div>
          <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px] text-slate-300">
            <span className="text-slate-500 font-semibold">IN</span>
            <span className="truncate">{hoveredStation.stop.input_summary}</span>
            <span className="text-slate-500 font-semibold">DOES</span>
            <span className="truncate">{hoveredStation.stop.transform_summary}</span>
            <span className="text-slate-500 font-semibold">OUT</span>
            <span className="truncate">{hoveredStation.stop.output_summary}</span>
          </div>
          {stationMetrics[hoveredStation.stop.file_path] && (
            <div className="mt-2 pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2 text-[10.5px] text-slate-400">
              <span>churn: {stationMetrics[hoveredStation.stop.file_path].churn90d}</span>
              {stationMetrics[hoveredStation.stop.file_path].bugfix90d > 0 && (
                <span className="text-rose-300">
                  {stationMetrics[hoveredStation.stop.file_path].bugfix90d} bugfixes
                </span>
              )}
              <span
                className={
                  stationMetrics[hoveredStation.stop.file_path].isSingleAuthor
                    ? "text-amber-300"
                    : undefined
                }
              >
                {stationMetrics[hoveredStation.stop.file_path].authors90d} author
                {stationMetrics[hoveredStation.stop.file_path].authors90d === 1 ? "" : "s"}
              </span>
              <span
                className={
                  stationMetrics[hoveredStation.stop.file_path].testCount > 0
                    ? "text-emerald-300"
                    : "text-slate-500"
                }
              >
                {stationMetrics[hoveredStation.stop.file_path].testCount} test
                {stationMetrics[hoveredStation.stop.file_path].testCount === 1 ? "" : "s"}
              </span>
            </div>
          )}
        </div>
      )}

      {!hoveredStation && hoveredSeam && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-20 max-w-sm rounded-xl border border-sky-500/40 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-md">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
            HTTP Seam
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-white">
            {hoveredSeam.label}
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 truncate">
            {hoveredSeam.fromFile.split("/").pop()} → {hoveredSeam.toFile.split("/").pop()}
          </div>
        </div>
      )}

      {lens !== "flow" && activeLensInfo && (
        <div
          data-map-overlay="true"
          className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-lg border border-slate-800 bg-slate-950/90 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur-md"
        >
          <span className="font-semibold text-white">{activeLensInfo.label}:</span>{" "}
          <span className="text-slate-400">{activeLensInfo.hint}</span>
        </div>
      )}

      {(blastRadius || (diffOverlay?.active && diffOverlay.payload)) && (
        <div
          data-map-overlay="true"
          className="absolute top-14 left-3 z-20 flex flex-col items-start gap-1.5 max-w-[calc(100%-24px)]"
        >
          {blastRadius && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-xs backdrop-blur-md">
              <span className="font-semibold text-white">Blast Radius</span>
              <span className="inline-flex items-center gap-1 text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                {blastRadius.upstreamFiles.length} callers
              </span>
              <span className="inline-flex items-center gap-1 text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                {blastRadius.downstreamFiles.length} downstream
              </span>
              {blastRadius.linkedTests.length > 0 && (
                <span className="text-emerald-300">{blastRadius.linkedTests.length} tests</span>
              )}
            </div>
          )}

          {diffOverlay?.active && diffOverlay.payload && diffImpact && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/35 bg-slate-950/92 px-3 py-1.5 text-xs backdrop-blur-md">
              <span className="font-semibold text-cyan-200">Diff vs.</span>
              <select
                aria-label="Diff base ref"
                value={diffOverlay.payload.base}
                onChange={(e) => diffOverlay.onChangeBase(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-white focus:border-cyan-500 focus:outline-none"
              >
                {(diffOverlay.payload.suggested_bases.length > 0
                  ? diffOverlay.payload.suggested_bases
                  : [diffOverlay.payload.base || "working"]
                ).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              {diffOverlay.payload.branch && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-300">
                  {diffOverlay.payload.branch}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-cyan-200">
                <span className="h-2 w-2 rounded-full bg-cyan-400" />
                {diffImpact.changedFiles.length} changed
              </span>
              {diffImpact.impactedUpstreamFiles.length > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  {diffImpact.impactedUpstreamFiles.length} upstream
                </span>
              )}
              <span className="text-slate-400">
                {diffImpact.affectedLineIds.length} line
                {diffImpact.affectedLineIds.length === 1 ? "" : "s"}
              </span>
              {diffImpact.unindexedChangedFiles.length > 0 && (
                <span
                  className="text-slate-400"
                  title={diffImpact.unindexedChangedFiles.join(", ")}
                >
                  +{diffImpact.unindexedChangedFiles.length} off-map
                </span>
              )}
              {diffImpact.linkedTests.slice(0, 3).map((tf) => (
                <button
                  key={`diff-tst-${tf}`}
                  type="button"
                  onClick={() => diffOverlay.onInspectFile(tf)}
                  className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-emerald-200 hover:border-emerald-400 transition"
                  title={`Inspect test ${tf}`}
                >
                  {tf.split("/").pop() || tf}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
