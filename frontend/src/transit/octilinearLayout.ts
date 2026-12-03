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
  hubLineCodes: string[];
  labelSide: "top" | "bottom";
  labelOffsetY: number;
}

export interface SeamMarker {
  x: number;
  y: number;
  label: string;
  fromFile: string;
  toFile: string;
}

export interface LayoutLine {
  line: TransitLine;
  polyline: Point[];
  svgPath: string;
  stations: LayoutStation[];
  seams: SeamMarker[];
}

export interface TransitMapLayout {
  width: number;
  height: number;
  lines: LayoutLine[];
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
  angleBucket: number;
  perpDist: number;
}

interface ShiftedSegment {
  p0: Point;
  p1: Point;
  ux: number;
  uy: number;
  len: number;
  off: number;
}

function segmentCorridorInfo(a: Point, b: Point): { angleBucket: number; perpDist: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return { angleBucket: -1, perpDist: 0 };
  // Quantize angle into 0, 45, 90, 135 deg buckets (undirected)
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  const bucket = Math.round(deg / 45) * 45;
  const angleBucket = bucket === 180 ? 0 : bucket;
  const rad = (angleBucket * Math.PI) / 180;
  // Perpendicular distance from origin identifies collinear corridor without rounding-boundary splits
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  return { angleBucket, perpDist: a.x * nx + a.y * ny };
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

function pushUniquePoint(result: Point[], pt: Point): void {
  const last = result[result.length - 1];
  if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.5) {
    result.push({ x: pt.x, y: pt.y });
  }
}

function stepPoint(pt: Point, ux: number, uy: number, dist: number): Point {
  return { x: pt.x + ux * dist, y: pt.y + uy * dist };
}

function appendNonCollinearCorner(
  result: Point[],
  cur: ShiftedSegment,
  nxt: ShiftedSegment,
  curStart: Point,
  cross: number,
): void {
  // Intersect consecutive non-collinear shifted lines so diagonal/straight merges have no kinks or overshoots
  const rx = nxt.p0.x - cur.p0.x;
  const ry = nxt.p0.y - cur.p0.y;
  const t1 = (rx * nxt.uy - ry * nxt.ux) / cross;
  const inter = stepPoint(cur.p0, cur.ux, cur.uy, t1);
  const alongCur = (inter.x - curStart.x) * cur.ux + (inter.y - curStart.y) * cur.uy;
  const remNxt = (nxt.p1.x - inter.x) * nxt.ux + (nxt.p1.y - inter.y) * nxt.uy;
  const shiftDist = Math.hypot(inter.x - cur.p1.x, inter.y - cur.p1.y);
  const maxShift = Math.max(24, (Math.abs(cur.off) + Math.abs(nxt.off)) * 3);

  if (alongCur >= -0.5 && remNxt > 0.5 && shiftDist <= maxShift) {
    pushUniquePoint(result, inter);
    return;
  }

  // If a very short stub segment would invert under intersection, bridge at 45 deg onto the valid segment
  if (alongCur < -0.5) {
    const para = (curStart.x - nxt.p0.x) * nxt.ux + (curStart.y - nxt.p0.y) * nxt.uy;
    const closest = stepPoint(nxt.p0, nxt.ux, nxt.uy, para);
    const perpDist = Math.hypot(closest.x - curStart.x, closest.y - curStart.y);
    const landingT = para + perpDist;
    if (perpDist > 0.5 && landingT < nxt.len - 0.5) {
      pushUniquePoint(result, stepPoint(nxt.p0, nxt.ux, nxt.uy, landingT));
      return;
    }
  } else if (remNxt <= 0.5) {
    const paraEnd = (nxt.p1.x - cur.p0.x) * cur.ux + (nxt.p1.y - cur.p0.y) * cur.uy;
    const closestEnd = stepPoint(cur.p0, cur.ux, cur.uy, paraEnd);
    const perpEnd = Math.hypot(nxt.p1.x - closestEnd.x, nxt.p1.y - closestEnd.y);
    const backPt = stepPoint(cur.p0, cur.ux, cur.uy, paraEnd - perpEnd);
    const backAlong = (backPt.x - curStart.x) * cur.ux + (backPt.y - curStart.y) * cur.uy;
    if (perpEnd > 0.5 && backAlong > 0.5) {
      pushUniquePoint(result, backPt);
      return;
    }
  }

  pushUniquePoint(result, cur.p1);
  pushUniquePoint(result, nxt.p0);
}

function appendCollinearRamp(
  result: Point[],
  cur: ShiftedSegment,
  nxt: ShiftedSegment,
  curStart: Point,
): void {
  const gap = Math.hypot(nxt.p0.x - cur.p1.x, nxt.p0.y - cur.p1.y);
  const curAvail = (cur.p1.x - curStart.x) * cur.ux + (cur.p1.y - curStart.y) * cur.uy;
  const canForward = nxt.len > gap + 0.5;
  const canBackward = curAvail > gap + 0.5;

  let backDist = 0;
  let fwdDist = 0;
  if (cur.off === 0 && canForward) {
    fwdDist = gap;
  } else if (nxt.off === 0 && canBackward) {
    backDist = gap;
  } else if (curAvail > gap * 0.5 + 0.5 && nxt.len > gap * 0.5 + 0.5) {
    backDist = gap * 0.5;
    fwdDist = gap * 0.5;
  } else if (canForward) {
    fwdDist = gap;
  } else if (canBackward) {
    backDist = gap;
  }

  pushUniquePoint(result, backDist > 0 ? stepPoint(cur.p1, cur.ux, cur.uy, -backDist) : cur.p1);
  pushUniquePoint(result, fwdDist > 0 ? stepPoint(nxt.p0, nxt.ux, nxt.uy, fwdDist) : nxt.p0);
}

function joinShiftedSegments(shiftedSegs: ShiftedSegment[]): Point[] {
  if (shiftedSegs.length === 0) return [];
  const result: Point[] = [{ ...shiftedSegs[0].p0 }];

  for (let i = 0; i < shiftedSegs.length - 1; i += 1) {
    const cur = shiftedSegs[i];
    const nxt = shiftedSegs[i + 1];
    const curStart = result[result.length - 1];

    if (Math.hypot(cur.p1.x - nxt.p0.x, cur.p1.y - nxt.p0.y) < 0.5) {
      pushUniquePoint(result, cur.p1);
      continue;
    }

    const cross = cur.ux * nxt.uy - cur.uy * nxt.ux;
    const dot = cur.ux * nxt.ux + cur.uy * nxt.uy;

    if (Math.abs(cross) > 1e-3) {
      appendNonCollinearCorner(result, cur, nxt, curStart, cross);
    } else if (dot > 0) {
      appendCollinearRamp(result, cur, nxt, curStart);
    } else {
      pushUniquePoint(result, cur.p1);
      pushUniquePoint(result, nxt.p0);
    }
  }

  pushUniquePoint(result, shiftedSegs[shiftedSegs.length - 1].p1);
  return expandOctilinearPoints(result);
}

function applyCorridorOffsets(polylines: Point[][]): Point[][] {
  const allSegs: SegmentRef[] = [];
  for (let lIdx = 0; lIdx < polylines.length; lIdx += 1) {
    const pts = polylines[lIdx];
    for (let sIdx = 0; sIdx < pts.length - 1; sIdx += 1) {
      const info = segmentCorridorInfo(pts[sIdx], pts[sIdx + 1]);
      allSegs.push({
        lineIdx: lIdx,
        segIdx: sIdx,
        p0: pts[sIdx],
        p1: pts[sIdx + 1],
        angleBucket: info.angleBucket,
        perpDist: info.perpDist,
      });
    }
  }

  // Group segments sharing the same quantized orientation bucket
  const byAngle = new Map<number, SegmentRef[]>();
  for (const seg of allSegs) {
    if (seg.angleBucket < 0) continue;
    const list = byAngle.get(seg.angleBucket) ?? [];
    list.push(seg);
    byAngle.set(seg.angleBucket, list);
  }

  const segOffsets = new Map<string, number>();
  for (const segs of byAngle.values()) {
    if (segs.length < 2) continue;
    // Cluster segments that are collinear and overlap spatially
    for (const seg of segs) {
      const overlappingLines = new Set<number>([seg.lineIdx]);
      for (const other of segs) {
        if (
          other.lineIdx !== seg.lineIdx &&
          Math.abs(other.perpDist - seg.perpDist) <= 2 &&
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
    const shiftedSegs: ShiftedSegment[] = [];
    for (let sIdx = 0; sIdx < pts.length - 1; sIdx += 1) {
      const a = pts[sIdx];
      const b = pts[sIdx + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) continue;
      const ux = dx / len;
      const uy = dy / len;
      const off = segOffsets.get(`${lIdx}:${sIdx}`) ?? 0;
      if (off === 0) {
        shiftedSegs.push({ p0: { ...a }, p1: { ...b }, ux, uy, len, off: 0 });
      } else {
        // Use canonical undirected normal so parallel lines offset consistently regardless of travel direction
        let nx = -uy;
        let ny = ux;
        if (nx < -1e-6 || (Math.abs(nx) <= 1e-6 && ny < 0)) {
          nx = -nx;
          ny = -ny;
        }
        shiftedSegs.push({
          p0: { x: a.x + nx * off, y: a.y + ny * off },
          p1: { x: b.x + nx * off, y: b.y + ny * off },
          ux,
          uy,
          len,
          off,
        });
      }
    }

    if (shiftedSegs.length === 0) return pts;
    return joinShiftedSegments(shiftedSegs);
  });
}

export function computeOctilinearLayout(
  lines: TransitLine[],
  edges: CallEdge[] = [],
): TransitMapLayout {
  if (lines.length === 0) {
    return { width: 920, height: 420, lines: [] };
  }

  const maxStops = Math.max(4, ...lines.map((l) => l.stops.length));
  const width = Math.max(920, PAD_X * 2 + (maxStops - 1) * COL_STEP);
  const height = Math.max(380, PAD_Y * 2 + Math.max(1, lines.length - 1) * ROW_STEP + 24);

  const stationLines = new Map<string, number[]>();
  for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
    for (const stop of lines[lIdx].stops) {
      const bucket = stationLines.get(stop.id) ?? [];
      if (!bucket.includes(lIdx)) bucket.push(lIdx);
      stationLines.set(stop.id, bucket);
    }
  }

  const hubs = new Map<string, { x: number; y: number; codes: string[] }>();
  const occupiedHubCoords = new Set<string>();

  for (const [stId, lineIdxs] of stationLines.entries()) {
    if (lineIdxs.length < 2) continue;
    let sumStep = 0;
    let count = 0;
    for (const lIdx of lineIdxs) {
      const ln = lines[lIdx];
      const stop = ln.stops.find((s) => s.id === stId);
      if (stop) {
        const denom = Math.max(1, ln.stops.length - 1);
        sumStep += (stop.step_index / denom) * (maxStops - 1);
        count += 1;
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
      codes: lineIdxs.map((i) => lines[i].code),
    });
  }

  const httpSeamMap = new Map<string, string>();
  for (const edge of edges) {
    if (edge.kind === "http_seam") {
      const key = `${edge.source_file}->${edge.target_file}`;
      if (!httpSeamMap.has(key)) {
        httpSeamMap.set(key, edge.label || "HTTP");
      }
    }
  }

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
      return {
        stop: m.stop,
        lineId: ln.id,
        lineCode: ln.code,
        lineColor: ln.color,
        x: m.x,
        y: m.y,
        isHub: m.isHub,
        hubLineCodes: hub ? hub.codes : [ln.code],
        labelSide: sIdx % 2 === 0 ? "bottom" : "top",
        labelOffsetY: 0,
      };
    });

    const seams: SeamMarker[] = [];
    for (let sIdx = 0; sIdx < metas.length - 1; sIdx += 1) {
      const cur = metas[sIdx];
      const nxt = metas[sIdx + 1];
      const edgeLbl = cur.stop.edge_to_next ?? "";
      const seamKey = `${cur.stop.file_path}->${nxt.stop.file_path}`;
      const mapLbl = httpSeamMap.get(seamKey);
      const isHttp =
        cur.stop.role === "seam" ||
        /^(GET|POST|PUT|DELETE|PATCH|ROUTE)\s+\//.test(edgeLbl) ||
        mapLbl !== undefined;
      if (isHttp) {
        const segMid = pointAtProgress(
          expandOctilinearPoints([
            { x: cur.x, y: cur.y },
            { x: nxt.x, y: nxt.y },
          ]),
          0.5,
        );
        const seamLabel = /^(GET|POST|PUT|DELETE|PATCH|ROUTE)\s+\//.test(edgeLbl)
          ? edgeLbl
          : mapLbl || edgeLbl || "HTTP";
        seams.push({
          x: segMid.x,
          y: segMid.y,
          label: seamLabel,
          fromFile: cur.stop.file_path,
          toFile: nxt.stop.file_path,
        });
      }
    }

    return {
      line: ln,
      polyline,
      svgPath,
      stations,
      seams,
    };
  });

  resolveLabelCollisions(layoutLines);

  return {
    width: Math.ceil(maxX),
    height,
    lines: layoutLines,
  };
}

interface RectBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function rectOverlapArea(a: RectBox, b: RectBox): number {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

export function estimateStationLabelBox(
  st: Pick<LayoutStation, "x" | "y" | "stop">,
  side: "top" | "bottom",
  offsetY: number,
): RectBox {
  const titleLen = Math.min(20, st.stop.title.length);
  const halfW = Math.max(24, titleLen * 3.4 + 6);
  const baselineY = st.y + (side === "top" ? -18 : 22) + offsetY;
  return {
    x0: st.x - halfW,
    x1: st.x + halfW,
    y0: baselineY - 12,
    y1: baselineY + 4,
  };
}

function resolveLabelCollisions(layoutLines: LayoutLine[]): void {
  const seenHubs = new Set<string>();
  const rendered: LayoutStation[] = [];
  const hubCopies = new Map<string, LayoutStation[]>();

  for (const ll of layoutLines) {
    for (const st of ll.stations) {
      if (st.isHub) {
        const list = hubCopies.get(st.stop.id) ?? [];
        list.push(st);
        hubCopies.set(st.stop.id, list);
        if (seenHubs.has(st.stop.id)) continue;
        seenHubs.add(st.stop.id);
      }
      rendered.push(st);
    }
  }

  // Place Transfer Hubs first so shared landmarks hold prime positions, then regular stations.
  const ordered = [...rendered.filter((s) => s.isHub), ...rendered.filter((s) => !s.isHub)];

  const placedLabels: RectBox[] = [];
  const markerObstacles = rendered.map((st) => {
    const r = st.isHub ? 13 : 9;
    return {
      station: st,
      box: { x0: st.x - r, x1: st.x + r, y0: st.y - r, y1: st.y + r },
    };
  });

  for (const st of ordered) {
    const pref = st.labelSide;
    const opp: "top" | "bottom" = pref === "top" ? "bottom" : "top";
    const candidates: Array<{ side: "top" | "bottom"; offsetY: number }> = [
      { side: pref, offsetY: 0 },
      { side: opp, offsetY: 0 },
      { side: pref, offsetY: pref === "top" ? -15 : 15 },
      { side: opp, offsetY: opp === "top" ? -15 : 15 },
      { side: pref, offsetY: pref === "top" ? -30 : 30 },
      { side: opp, offsetY: opp === "top" ? -30 : 30 },
    ];

    let chosen = candidates[0];
    let chosenBox = estimateStationLabelBox(st, chosen.side, chosen.offsetY);
    let minArea = Number.POSITIVE_INFINITY;

    for (const cand of candidates) {
      const box = estimateStationLabelBox(st, cand.side, cand.offsetY);
      let overlap = 0;
      for (const prev of placedLabels) {
        overlap += rectOverlapArea(box, prev);
      }
      for (const mk of markerObstacles) {
        if (mk.station !== st) {
          overlap += rectOverlapArea(box, mk.box);
        }
      }
      if (overlap === 0) {
        chosen = cand;
        chosenBox = box;
        break;
      }
      if (overlap < minArea) {
        minArea = overlap;
        chosen = cand;
        chosenBox = box;
      }
    }

    st.labelSide = chosen.side;
    st.labelOffsetY = chosen.offsetY;
    placedLabels.push(chosenBox);

    if (st.isHub) {
      for (const copy of hubCopies.get(st.stop.id) ?? []) {
        copy.labelSide = chosen.side;
        copy.labelOffsetY = chosen.offsetY;
      }
    }
  }
}
