import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import type {
  BlastRadiusResult,
  CallEdge,
  RouteResult,
  StationStop,
  TransitLine,
} from "../data/types";
import { computeOctilinearLayout, type LayoutStation, pointAtProgress } from "./octilinearLayout";

interface TransitMapSVGProps {
  lines: TransitLine[];
  edges: CallEdge[];
  selectedLineId: string | null;
  blastRadius: BlastRadiusResult | null;
  activeRoute: RouteResult | null;
  onSelectStation: (lineId: string, stop: StationStop) => void;
  onSelectLine: (lineId: string) => void;
}

function truncateLabel(text: string, max = 22): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function TransitMapSVG({
  lines,
  edges,
  selectedLineId,
  blastRadius,
  activeRoute,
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
        if ((e.target as HTMLElement).closest("[data-station-node='true']")) return;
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
      <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/85 px-2 py-1.5 backdrop-blur-md">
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
            const dimmedByFocus = selectedLineId !== null && !isSelected && !blastRadius;
            const opacity = dimmedByBlast ? 0.18 : dimmedByFocus ? 0.38 : 0.94;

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
              <g key={`${ll.line.id}-seam-${idx}`} transform={`translate(${seam.x}, ${seam.y})`}>
                <rect
                  x="-18"
                  y="-9"
                  width="36"
                  height="18"
                  rx="9"
                  fill="#0f172a"
                  stroke="#38bdf8"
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
              const dimmed = blastRadius !== null && !isBlastTarget && !isUpstream && !isDownstream;

              if (st.isHub) {
                if (drawnHubMarkers.has(st.stop.id)) return null;
                drawnHubMarkers.add(st.stop.id);
              }

              const labelY = st.labelSide === "top" ? -18 : 22;

              return (
                <g
                  key={`${ll.line.id}-${st.stop.id}`}
                  data-station-node="true"
                  transform={`translate(${st.x}, ${st.y})`}
                  className="cursor-pointer"
                  style={{ opacity: dimmed ? 0.24 : 1, transition: "opacity 180ms ease" }}
                  onMouseEnter={() => setHoveredStation(st)}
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

                  {st.isHub ? (
                    <>
                      <circle r="11.5" fill="#070b14" stroke="#f8fafc" strokeWidth="3" />
                      <circle r="5.5" fill={ll.line.color} />
                    </>
                  ) : (
                    <circle r="7" fill="#070b14" stroke={ll.line.color} strokeWidth="3" />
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
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: hoveredStation.lineColor }}
            />
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
              {hoveredStation.isHub
                ? `Transfer Hub · ${hoveredStation.hubLineCodes.join(" · ")}`
                : `${hoveredStation.lineCode} · ${hoveredStation.stop.role}`}
            </span>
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
        </div>
      )}

      {blastRadius && (
        <div className="absolute top-3 left-3 z-20 flex items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-xs backdrop-blur-md">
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
    </div>
  );
}
