import type { CallEdge, StationStop, TransitLine } from "../data/types";

export interface Point {
  x: number;
  y: number;
}

export interface LayoutStation {
  stop: StationStop;
  lineId: string;
  lineCode: string;
  lineColor: string;
  x: number;
  y: number;
  isHub: boolean;
  hubLineColors: string[];
  hubLineCodes: string[];
  labelSide: "top" | "bottom";
  trackProgress: number;
}

export interface SeamMarker {
  x: number;
  y: number;
  label: string;
  lineId: string;
}

export interface LayoutLine {
  line: TransitLine;
  rawPoints: Point[];
  polyline: Point[];
  svgPath: string;
  stations: LayoutStation[];
  seams: SeamMarker[];
}

export interface TransitMapLayout {
  width: number;
  height: number;
  lines: LayoutLine[];
  hubs: Map<string, { x: number; y: number; colors: string[]; codes: string[]; title: string }>;
}

const COL_STEP = 164;
const ROW_STEP = 94;
const PAD_X = 112;
const PAD_Y = 92;
const CORNER_RADIUS = 14;
const PARALLEL_GAP = 6;

interface SegmentRef {
  lineIdx: number;
  segIdx: number;
  p0: Point;
  p1: Point;
  corridorKey: string;
}

function segmentCorridorKey(a: Point, b: Point): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return "zero";
  // Quantize angle into 0, 45, 90, 135 deg buckets (undirected)
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  const bucket = Math.round(deg / 45) * 45;
  const normBucket = bucket === 180 ? 0 : bucket;
  const rad = (normBucket * Math.PI) / 180;
  // Perpendicular distance from origin identifies collinear corridor
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const distBucket = Math.round((a.x * nx + a.y * ny) / 4) * 4;
  return `${normBucket}:${distBucket}`;
}

function segmentsOverlapAlongCorridor(a0: Point, a1: Point, b0: Point, b1: Point): boolean {
  const dx = a1.x - a0.x;
  const dy = a1.y - a0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return false;
  const ux = dx / len;
  const uy = dy / len;
  const proj = (p: Point) => p.x * ux + p.y * uy;
  const aMin = Math.min(proj(a0), proj(a1));
  const aMax = Math.max(proj(a0), proj(a1));
  const bMin = Math.min(proj(b0), proj(b1));
  const bMax = Math.max(proj(b0), proj(b1));
  return Math.min(aMax, bMax) - Math.max(aMin, bMin) > 8;
}

/**
 * Expand arbitrary `(x, y)` anchor points into strictly octilinear (0, 45, or 90 deg) vertices.
 */
export function expandOctilinearPoints(points: Point[]): Point[] {
  if (points.length <= 1) return [...points];
  const expanded: Point[] = [{ ...points[0] }];
  for (let i = 1; i < points.length; i += 1) {
    const prev = expanded[expanded.length - 1];
    const next = points[i];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (adx > 1 && ady > 1 && Math.abs(adx - ady) > 1) {
      const diag = Math.min(adx, ady);
      expanded.push({
        x: prev.x + Math.sign(dx) * diag,
        y: prev.y + Math.sign(dy) * diag,
      });
    }
    if (
      Math.hypot(
        next.x - expanded[expanded.length - 1].x,
        next.y - expanded[expanded.length - 1].y,
      ) > 0.5
    ) {
      expanded.push({ ...next });
    }
  }
  return expanded;
}

export function buildRoundedSvgPath(points: Point[], radius = CORNER_RADIUS): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  const cmds: string[] = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i - 1];
    const c = points[i];
    const n = points[i + 1];
    const v1x = c.x - p.x;
    const v1y = c.y - p.y;
    const v2x = n.x - c.x;
    const v2y = n.y - c.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    const r = Math.min(radius, l1 * 0.35, l2 * 0.35);
    if (r < 1.5 || l1 < 1e-3 || l2 < 1e-3) {
      cmds.push(`L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`);
      continue;
    }
    const ax = c.x - (v1x / l1) * r;
    const ay = c.y - (v1y / l1) * r;
    const bx = c.x + (v2x / l2) * r;
    const by = c.y + (v2y / l2) * r;
    cmds.push(
      `L ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${c.x.toFixed(1)} ${c.y.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`,
    );
  }
  const last = points[points.length - 1];
  cmds.push(`L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`);
  return cmds.join(" ");
}

export function pointAtProgress(polyline: Point[], progress: number): Point {
  if (polyline.length === 0) return { x: 0, y: 0 };
  if (polyline.length === 1) return polyline[0];
  const clamped = Math.max(0, Math.min(1, progress));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < polyline.length; i += 1) {
    const len = Math.hypot(polyline[i].x - polyline[i - 1].x, polyline[i].y - polyline[i - 1].y);
    segLengths.push(len);
    total += len;
  }
  if (total < 1e-3) return polyline[0];
  let target = clamped * total;
  for (let i = 0; i < segLengths.length; i += 1) {
    const len = segLengths[i];
    if (target <= len || i === segLengths.length - 1) {
      const frac = len > 1e-3 ? Math.max(0, Math.min(1, target / len)) : 0;
      const a = polyline[i];
      const b = polyline[i + 1];
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
      };
    }
    target -= len;
  }
  return polyline[polyline.length - 1];
}

function progressForStation(polyline: Point[], target: Point): number {
  if (polyline.length <= 1) return 0;
  let total = 0;
  const cum: number[] = [0];
  for (let i = 1; i < polyline.length; i += 1) {
    total += Math.hypot(polyline[i].x - polyline[i - 1].x, polyline[i].y - polyline[i - 1].y);
    cum.push(total);
  }
  if (total < 1e-3) return 0;
  let bestDist = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < polyline.length; i += 1) {
    const d = Math.hypot(polyline[i].x - target.x, polyline[i].y - target.y);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return cum[bestIdx] / total;
}

function applyCorridorOffsets(polylines: Point[][]): Point[][] {
  const allSegs: SegmentRef[] = [];
  for (let lIdx = 0; lIdx < polylines.length; lIdx += 1) {
    const pts = polylines[lIdx];
    for (let sIdx = 0; sIdx < pts.length - 1; sIdx += 1) {
      allSegs.push({
        lineIdx: lIdx,
        segIdx: sIdx,
        p0: pts[sIdx],
        p1: pts[sIdx + 1],
        corridorKey: segmentCorridorKey(pts[sIdx], pts[sIdx + 1]),
      });
    }
  }

  // Group overlapping segments sharing the same corridor key
  const byCorridor = new Map<string, SegmentRef[]>();
  for (const seg of allSegs) {
    if (seg.corridorKey === "zero") continue;
    const list = byCorridor.get(seg.corridorKey) ?? [];
    list.push(seg);
    byCorridor.set(seg.corridorKey, list);
  }

  const segOffsets = new Map<string, number>();
  for (const segs of byCorridor.values()) {
    if (segs.length < 2) continue;
    // Cluster segments that actually overlap spatially
    for (const seg of segs) {
      const overlappingLines = new Set<number>([seg.lineIdx]);
      for (const other of segs) {
        if (
          other.lineIdx !== seg.lineIdx &&
          segmentsOverlapAlongCorridor(seg.p0, seg.p1, other.p0, other.p1)
        ) {
          overlappingLines.add(other.lineIdx);
        }
      }
      if (overlappingLines.size < 2) continue;
      const ordered = Array.from(overlappingLines).sort((a, b) => a - b);
      const rank = ordered.indexOf(seg.lineIdx);
      const count = ordered.length;
      const offset =
        count === 2
          ? rank === 0
            ? -PARALLEL_GAP
            : PARALLEL_GAP
          : (rank - (count - 1) / 2) * (PARALLEL_GAP * 1.4);
      segOffsets.set(`${seg.lineIdx}:${seg.segIdx}`, offset);
    }
  }

  return polylines.map((pts, lIdx) => {
    if (pts.length <= 1) return pts;
    const shiftedSegs: Array<{ p0: Point; p1: Point }> = [];
    for (let sIdx = 0; sIdx < pts.length - 1; sIdx += 1) {
      const a = pts[sIdx];
      const b = pts[sIdx + 1];
      const off = segOffsets.get(`${lIdx}:${sIdx}`) ?? 0;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (off === 0 || len < 1e-3) {
        shiftedSegs.push({ p0: { ...a }, p1: { ...b } });
      } else {
        // Use canonical undirected normal so parallel lines offset consistently regardless of travel direction
        let nx = -dy / len;
        let ny = dx / len;
        if (nx < -1e-6 || (Math.abs(nx) <= 1e-6 && ny < 0)) {
          nx = -nx;
          ny = -ny;
        }
        shiftedSegs.push({
          p0: { x: a.x + nx * off, y: a.y + ny * off },
          p1: { x: b.x + nx * off, y: b.y + ny * off },
        });
      }
    }

    const result: Point[] = [shiftedSegs[0].p0];
    for (let i = 0; i < shiftedSegs.length - 1; i += 1) {
      const cur = shiftedSegs[i];
      const nxt = shiftedSegs[i + 1];
      if (Math.hypot(cur.p1.x - nxt.p0.x, cur.p1.y - nxt.p0.y) < 0.5) {
        result.push(cur.p1);
      } else {
        result.push(cur.p1, nxt.p0);
      }
    }
    result.push(shiftedSegs[shiftedSegs.length - 1].p1);
    return expandOctilinearPoints(result);
  });
}

export function computeOctilinearLayout(
  lines: TransitLine[],
  edges: CallEdge[] = [],
): TransitMapLayout {
  if (lines.length === 0) {
    return { width: 920, height: 420, lines: [], hubs: new Map() };
  }

  const maxStops = Math.max(4, ...lines.map((l) => l.stops.length));
  const width = Math.max(920, PAD_X * 2 + (maxStops - 1) * COL_STEP);
  const height = Math.max(380, PAD_Y * 2 + Math.max(1, lines.length - 1) * ROW_STEP + 24);

  // Identify Transfer Hubs
  const stationLines = new Map<string, number[]>();
  for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
    for (const stop of lines[lIdx].stops) {
      const bucket = stationLines.get(stop.id) ?? [];
      if (!bucket.includes(lIdx)) bucket.push(lIdx);
      stationLines.set(stop.id, bucket);
    }
  }

  const hubs = new Map<
    string,
    { x: number; y: number; colors: string[]; codes: string[]; title: string }
  >();
  const occupiedHubCoords = new Set<string>();

  for (const [stId, lineIdxs] of stationLines.entries()) {
    if (lineIdxs.length < 2) continue;
    let sumStep = 0;
    let count = 0;
    let title = stId;
    for (const lIdx of lineIdxs) {
      const ln = lines[lIdx];
      const stop = ln.stops.find((s) => s.id === stId);
      if (stop) {
        const denom = Math.max(1, ln.stops.length - 1);
        sumStep += (stop.step_index / denom) * (maxStops - 1);
        count += 1;
        title = stop.title;
      }
    }
    let col = Math.round(sumStep / Math.max(1, count));
    const avgRow = lineIdxs.reduce((acc, v) => acc + v, 0) / lineIdxs.length;
    let hx = PAD_X + col * COL_STEP;
    const hy = PAD_Y + Math.round(avgRow * 2) * (ROW_STEP / 2);

    while (occupiedHubCoords.has(`${hx}:${hy}`)) {
      col += 1;
      hx = PAD_X + col * COL_STEP;
    }
    occupiedHubCoords.add(`${hx}:${hy}`);

    hubs.set(stId, {
      x: hx,
      y: hy,
      colors: lineIdxs.map((i) => lines[i].color),
      codes: lineIdxs.map((i) => lines[i].code),
      title,
    });
  }

  const httpSeamPairs = new Set(
    edges.filter((e) => e.kind === "http_seam").map((e) => `${e.source_file}->${e.target_file}`),
  );

  // Place stations per line
  const rawAnchorsPerLine: Point[][] = [];
  const stationMetaPerLine: Array<
    Array<{ stop: StationStop; x: number; y: number; isHub: boolean }>
  > = [];

  for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
    const ln = lines[lIdx];
    const baseY = PAD_Y + lIdx * ROW_STEP;
    const denom = Math.max(1, ln.stops.length - 1);

    const anchors: Point[] = [];
    const metas: Array<{ stop: StationStop; x: number; y: number; isHub: boolean }> = [];

    for (let sIdx = 0; sIdx < ln.stops.length; sIdx += 1) {
      const stop = ln.stops[sIdx];
      const hub = hubs.get(stop.id);
      const sx = hub ? hub.x : PAD_X + (sIdx / denom) * (maxStops - 1) * COL_STEP;
      const sy = hub ? hub.y : baseY;
      anchors.push({ x: sx, y: sy });
      metas.push({ stop, x: sx, y: sy, isHub: Boolean(hub) });
    }
    rawAnchorsPerLine.push(anchors);
    stationMetaPerLine.push(metas);
  }

  const expandedPerLine = rawAnchorsPerLine.map(expandOctilinearPoints);
  const offsetPolylines = applyCorridorOffsets(expandedPerLine);

  const maxX = Math.max(width, ...offsetPolylines.flat().map((p) => p.x + PAD_X));

  const layoutLines: LayoutLine[] = lines.map((ln, lIdx) => {
    const polyline = offsetPolylines[lIdx] ?? [];
    const svgPath = buildRoundedSvgPath(polyline);
    const metas = stationMetaPerLine[lIdx];

    const stations: LayoutStation[] = metas.map((m, sIdx) => {
      const hub = hubs.get(m.stop.id);
      const labelSide: "top" | "bottom" = sIdx % 2 === 0 ? "bottom" : "top";
      return {
        stop: m.stop,
        lineId: ln.id,
        lineCode: ln.code,
        lineColor: ln.color,
        x: m.x,
        y: m.y,
        isHub: m.isHub,
        hubLineColors: hub ? hub.colors : [ln.color],
        hubLineCodes: hub ? hub.codes : [ln.code],
        labelSide,
        trackProgress: progressForStation(polyline, { x: m.x, y: m.y }),
      };
    });

    const seams: SeamMarker[] = [];
    for (let sIdx = 0; sIdx < metas.length - 1; sIdx += 1) {
      const cur = metas[sIdx];
      const nxt = metas[sIdx + 1];
      const edgeLbl = cur.stop.edge_to_next ?? "";
      const isHttp =
        cur.stop.role === "seam" ||
        /^(GET|POST|PUT|DELETE|PATCH|ROUTE)\s+\//.test(edgeLbl) ||
        httpSeamPairs.has(`${cur.stop.file_path}->${nxt.stop.file_path}`);
      if (isHttp) {
        seams.push({
          x: (cur.x + nxt.x) / 2,
          y: (cur.y + nxt.y) / 2,
          label: edgeLbl || "HTTP",
          lineId: ln.id,
        });
      }
    }

    return {
      line: ln,
      rawPoints: rawAnchorsPerLine[lIdx],
      polyline,
      svgPath,
      stations,
      seams,
    };
  });

  return {
    width: Math.ceil(maxX),
    height,
    lines: layoutLines,
    hubs,
  };
}
