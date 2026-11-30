import type { District, FileMetric } from "../types/city";

export interface PocketPlaza {
  district_path: string;
  x: number;
  z: number;
  w: number;
  d: number;
  kind: "plaza" | "courtyard" | "loading_bay";
}

export interface StreetSegment {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  isAvenue: boolean;
}

export interface CityTree {
  x: number;
  z: number;
  scale: number;
  variant: number;
}

function clusterAxisLines(rawCoords: number[], minGap = 3.2): number[] {
  if (rawCoords.length === 0) return [];
  const sorted = [...rawCoords].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = clusters[clusters.length - 1];
    if (sorted[i] - cur[cur.length - 1] <= minGap) {
      cur.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map((c) => Number((c.reduce((a, b) => a + b, 0) / c.length).toFixed(2)));
}

function overlapsDistrictInterior(
  districts: District[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): boolean {
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  return districts.some(
    (d) =>
      mx > d.bounds_x + 0.6 &&
      mx < d.bounds_x + d.bounds_w - 0.6 &&
      mz > d.bounds_z + 0.6 &&
      mz < d.bounds_z + d.bounds_d - 0.6,
  );
}

function segmentBordersDistrict(
  districts: District[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): boolean {
  const isHoriz = Math.abs(z0 - z1) < 1e-3;
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minZ = Math.min(z0, z1);
  const maxZ = Math.max(z0, z1);
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  for (const d of districts) {
    if (isHoriz) {
      const nearEdgeZ =
        Math.abs(midZ - (d.bounds_z - 1.4)) <= 3.1 ||
        Math.abs(midZ - (d.bounds_z + d.bounds_d + 1.4)) <= 3.1;
      const overlapsX = maxX >= d.bounds_x - 2.4 && minX <= d.bounds_x + d.bounds_w + 2.4;
      if (nearEdgeZ && overlapsX) return true;
    } else {
      const nearEdgeX =
        Math.abs(midX - (d.bounds_x - 1.4)) <= 3.1 ||
        Math.abs(midX - (d.bounds_x + d.bounds_w + 1.4)) <= 3.1;
      const overlapsZ = maxZ >= d.bounds_z - 2.4 && minZ <= d.bounds_z + d.bounds_d + 2.4;
      if (nearEdgeX && overlapsZ) return true;
    }
  }
  return false;
}

function buildPrunedStreetSegments(
  districts: District[],
  xLines: number[],
  zLines: number[],
): StreetSegment[] {
  if (xLines.length < 2 || zLines.length < 2) return [];
  const nx = xLines.length;
  const nz = zLines.length;

  type CellEdge = {
    a: number;
    b: number;
    xi0: number;
    zi0: number;
    xi1: number;
    zi1: number;
    isHoriz: boolean;
    isAvenue: boolean;
    len: number;
    active: boolean;
    blocked: boolean;
  };

  const nodeId = (xi: number, zi: number) => zi * nx + xi;
  const edges: CellEdge[] = [];

  let minDX = Infinity;
  let maxDX = -Infinity;
  for (const d of districts) {
    if (d.bounds_x - 1.4 < minDX) minDX = d.bounds_x - 1.4;
    if (d.bounds_x + d.bounds_w + 1.4 > maxDX) maxDX = d.bounds_x + d.bounds_w + 1.4;
  }
  if (!Number.isFinite(minDX)) {
    minDX = xLines[0];
    maxDX = xLines[nx - 1];
  }

  for (let zi = 0; zi < nz; zi++) {
    for (let xi = 0; xi < nx - 1; xi++) {
      const x0 = xLines[xi];
      const x1 = xLines[xi + 1];
      const z = zLines[zi];
      const blocked = districts.length > 0 && overlapsDistrictInterior(districts, x0, z, x1, z);
      const isHarborBlvd =
        zi === nz - 1 && (x0 + x1) * 0.5 >= minDX - 4 && (x0 + x1) * 0.5 <= maxDX + 4;
      const isBorder =
        districts.length === 0 || isHarborBlvd || segmentBordersDistrict(districts, x0, z, x1, z);
      edges.push({
        a: nodeId(xi, zi),
        b: nodeId(xi + 1, zi),
        xi0: xi,
        zi0: zi,
        xi1: xi + 1,
        zi1: zi,
        isHoriz: true,
        isAvenue: zi === 0 || zi === nz - 1,
        len: Math.abs(x1 - x0),
        blocked,
        active: !blocked && isBorder,
      });
    }
  }

  for (let xi = 0; xi < nx; xi++) {
    for (let zi = 0; zi < nz - 1; zi++) {
      const x = xLines[xi];
      const z0 = zLines[zi];
      const z1 = zLines[zi + 1];
      const blocked = districts.length > 0 && overlapsDistrictInterior(districts, x, z0, x, z1);
      const isBorder = districts.length === 0 || segmentBordersDistrict(districts, x, z0, x, z1);
      edges.push({
        a: nodeId(xi, zi),
        b: nodeId(xi, zi + 1),
        xi0: xi,
        zi0: zi,
        xi1: xi,
        zi1: zi + 1,
        isHoriz: false,
        isAvenue: xi === 0 || xi === nx - 1,
        len: Math.abs(z1 - z0),
        blocked,
        active: !blocked && isBorder,
      });
    }
  }

  // Ensure the harbor boulevard connects upward to the nearest district avenue
  if (districts.length > 0 && nz >= 2) {
    const harborZi = nz - 1;
    const hasHarborVertical = edges.some(
      (e) => !e.isHoriz && e.active && (e.zi0 === harborZi || e.zi1 === harborZi),
    );
    if (!hasHarborVertical) {
      const anchorXi = Math.min(nx - 1, Math.max(0, Math.floor(nx / 2)));
      for (const e of edges) {
        if (!e.isHoriz && !e.blocked && e.xi0 === anchorXi && e.zi1 === harborZi) {
          e.active = true;
        }
      }
    }
  }

  // Ensure all active street nodes form a single connected network
  const allAdj = new Map<number, CellEdge[]>();
  for (let i = 0; i < nx * nz; i++) allAdj.set(i, []);
  for (const e of edges) {
    allAdj.get(e.a)!.push(e);
    allAdj.get(e.b)!.push(e);
  }

  const getComponents = (): number[][] => {
    const activeNodes = new Set<number>();
    const activeAdj = new Map<number, number[]>();
    for (const e of edges) {
      if (!e.active) continue;
      activeNodes.add(e.a);
      activeNodes.add(e.b);
      if (!activeAdj.has(e.a)) activeAdj.set(e.a, []);
      if (!activeAdj.has(e.b)) activeAdj.set(e.b, []);
      activeAdj.get(e.a)!.push(e.b);
      activeAdj.get(e.b)!.push(e.a);
    }
    const seen = new Set<number>();
    const comps: number[][] = [];
    for (const start of activeNodes) {
      if (seen.has(start)) continue;
      const q = [start];
      seen.add(start);
      for (let head = 0; head < q.length; head++) {
        for (const nxt of activeAdj.get(q[head]) ?? []) {
          if (!seen.has(nxt)) {
            seen.add(nxt);
            q.push(nxt);
          }
        }
      }
      comps.push(q);
    }
    return comps;
  };

  let comps = getComponents();
  let guard = 0;
  while (comps.length > 1 && guard++ < 16) {
    const mainSet = new Set(comps[0]);
    const targetSet = new Set<number>();
    for (let i = 1; i < comps.length; i++) {
      for (const id of comps[i]) targetSet.add(id);
    }
    // Dijkstra over non-blocked edges (preferring already-active edges at 0 cost)
    const dist = new Map<number, number>();
    const prevEdge = new Map<number, { from: number; edge: CellEdge }>();
    const open = new Set<number>();
    for (const id of mainSet) {
      dist.set(id, 0);
      open.add(id);
    }
    let reached = -1;
    while (open.size > 0) {
      let bestId = -1;
      let bestCost = Infinity;
      for (const id of open) {
        const d = dist.get(id) ?? Infinity;
        if (d < bestCost) {
          bestCost = d;
          bestId = id;
        }
      }
      if (bestId < 0) break;
      if (targetSet.has(bestId)) {
        reached = bestId;
        break;
      }
      open.delete(bestId);
      const curCost = dist.get(bestId) ?? Infinity;
      for (const e of allAdj.get(bestId) ?? []) {
        if (e.blocked) continue;
        const other = e.a === bestId ? e.b : e.a;
        const step = e.active ? 0 : e.len;
        const nextCost = curCost + step;
        if (nextCost < (dist.get(other) ?? Infinity)) {
          dist.set(other, nextCost);
          prevEdge.set(other, { from: bestId, edge: e });
          open.add(other);
        }
      }
    }
    if (reached < 0) break;
    let cur = reached;
    while (!mainSet.has(cur) && prevEdge.has(cur)) {
      const link = prevEdge.get(cur)!;
      link.edge.active = true;
      cur = link.from;
    }
    comps = getComponents();
  }

  // Merge collinear contiguous active segments so 2D/3D draw minimal quads
  const merged: StreetSegment[] = [];
  for (let zi = 0; zi < nz; zi++) {
    let runStart: number | null = null;
    let runAve = false;
    for (let xi = 0; xi < nx - 1; xi++) {
      const edge = edges.find((e) => e.isHoriz && e.zi0 === zi && e.xi0 === xi);
      if (edge?.active) {
        if (runStart === null) {
          runStart = xLines[xi];
          runAve = edge.isAvenue;
        }
      } else if (runStart !== null) {
        merged.push({
          x0: runStart,
          z0: zLines[zi],
          x1: xLines[xi],
          z1: zLines[zi],
          isAvenue: runAve,
        });
        runStart = null;
      }
    }
    if (runStart !== null) {
      merged.push({
        x0: runStart,
        z0: zLines[zi],
        x1: xLines[nx - 1],
        z1: zLines[zi],
        isAvenue: runAve,
      });
    }
  }

  for (let xi = 0; xi < nx; xi++) {
    let runStart: number | null = null;
    let runAve = false;
    for (let zi = 0; zi < nz - 1; zi++) {
      const edge = edges.find((e) => !e.isHoriz && e.xi0 === xi && e.zi0 === zi);
      if (edge?.active) {
        if (runStart === null) {
          runStart = zLines[zi];
          runAve = edge.isAvenue;
        }
      } else if (runStart !== null) {
        merged.push({
          x0: xLines[xi],
          z0: runStart,
          x1: xLines[xi],
          z1: zLines[zi],
          isAvenue: runAve,
        });
        runStart = null;
      }
    }
    if (runStart !== null) {
      merged.push({
        x0: xLines[xi],
        z0: runStart,
        x1: xLines[xi],
        z1: zLines[nz - 1],
        isAvenue: runAve,
      });
    }
  }

  return merged;
}

function buildCityTrees(
  districts: District[],
  files: FileMetric[],
  plazas: PocketPlaza[],
  segments: StreetSegment[],
): CityTree[] {
  const trees: CityTree[] = [];
  const maxTrees = 96;

  const hitsOccupied = (tx: number, tz: number): boolean => {
    for (const s of segments) {
      const minX = Math.min(s.x0, s.x1) - 1.5;
      const maxX = Math.max(s.x0, s.x1) + 1.5;
      const minZ = Math.min(s.z0, s.z1) - 1.5;
      const maxZ = Math.max(s.z0, s.z1) + 1.5;
      if (tx >= minX && tx <= maxX && tz >= minZ && tz <= maxZ) return true;
    }
    for (const f of files) {
      if (
        tx >= f.layout_x - 0.5 &&
        tx <= f.layout_x + f.layout_w + 0.5 &&
        tz >= f.layout_z - 0.5 &&
        tz <= f.layout_z + f.layout_d + 0.5
      ) {
        return true;
      }
    }
    for (const p of plazas) {
      if (tx >= p.x - 0.3 && tx <= p.x + p.w + 0.3 && tz >= p.z - 0.3 && tz <= p.z + p.d + 0.3) {
        return true;
      }
    }
    return false;
  };

  const tryAdd = (tx: number, tz: number, scale: number, variant: number) => {
    if (trees.length >= maxTrees) return;
    if (tx < 0.5 || tx > 139.5 || tz < 0.5 || tz > 100.2) return;
    if (hitsOccupied(tx, tz)) return;
    for (const t of trees) {
      if (Math.hypot(t.x - tx, t.z - tz) < 2.2) return;
    }
    trees.push({
      x: Number(tx.toFixed(2)),
      z: Number(tz.toFixed(2)),
      scale,
      variant,
    });
  };

  // Place greenbelt / boulevard trees inside district edges & plazas
  districts.forEach((d, dIdx) => {
    const step = d.zone_type === "greenbelt_parks" ? 5.5 : 8.5;
    for (let x = d.bounds_x + 1.2; x <= d.bounds_x + d.bounds_w - 1.2; x += step) {
      tryAdd(x, d.bounds_z + 0.65, 0.9 + ((dIdx + Math.round(x)) % 3) * 0.12, dIdx % 3);
      tryAdd(
        x + 1.8,
        d.bounds_z + d.bounds_d - 0.65,
        0.88 + ((dIdx + Math.round(x)) % 3) * 0.12,
        (dIdx + 1) % 3,
      );
    }
    if (d.zone_type === "greenbelt_parks") {
      for (let z = d.bounds_z + 2.5; z <= d.bounds_z + d.bounds_d - 2.5; z += 5.5) {
        tryAdd(d.bounds_x + d.bounds_w * 0.5, z, 1.05, Math.round(z) % 3);
      }
    }
  });

  // Scatter coastal promenade trees along unused lawn border
  for (let x = 8; x <= 132; x += 11) {
    tryAdd(x, 100.0, 0.95, x % 3);
    tryAdd(x + 4, 2.2, 0.95, (x + 1) % 3);
  }

  return trees;
}

export function deriveStreetLinesAndPlazas(
  districts: District[],
  files: FileMetric[],
): {
  xLines: number[];
  zLines: number[];
  segments: StreetSegment[];
  plazas: PocketPlaza[];
  trees: CityTree[];
} {
  const rawX: number[] = [];
  const rawZ: number[] = [];
  if (districts.length === 0) {
    rawX.push(1.2, 138.8);
    rawZ.push(1.2, 102.0);
  } else {
    for (const d of districts) {
      rawX.push(Math.max(1.2, d.bounds_x - 1.4));
      rawX.push(Math.min(138.8, d.bounds_x + d.bounds_w + 1.4));
      rawZ.push(Math.max(1.2, d.bounds_z - 1.4));
      rawZ.push(Math.min(102.0, d.bounds_z + d.bounds_d + 1.4));
    }
    rawZ.push(102.0);
  }
  const xLines = clusterAxisLines(rawX, 3.2);
  const zLines = clusterAxisLines(rawZ, 3.2);
  const segments = buildPrunedStreetSegments(districts, xLines, zLines);

  const filesByDist = new Map<string, FileMetric[]>();
  for (const f of files) {
    const arr = filesByDist.get(f.district_path) ?? [];
    arr.push(f);
    filesByDist.set(f.district_path, arr);
  }

  const plazas: PocketPlaza[] = [];
  for (const d of districts) {
    if (d.bounds_w < 6 || d.bounds_d < 6) continue;
    const members = filesByDist.get(d.district_path) ?? [];
    const innerX = d.bounds_x + 1.1;
    const innerZ = d.bounds_z + 1.1;
    const innerW = d.bounds_w - 2.2;
    const innerD = d.bounds_d - 2.2;
    if (innerW < 3 || innerD < 3) continue;

    const candidates: Array<[number, number, number, number]> = [
      [innerX + innerW - 2.6, innerZ + innerD - 2.6, 2.2, 2.2],
      [innerX + 0.3, innerZ + innerD - 2.6, 2.2, 2.2],
      [innerX + innerW - 2.6, innerZ + 0.3, 2.2, 2.2],
    ];
    for (let idx = 0; idx < candidates.length; idx++) {
      const [px, pz, pw, pd] = candidates[idx];
      if (px < innerX || pz < innerZ) continue;
      const collides = members.some(
        (f) =>
          !(
            px + pw + 0.25 <= f.layout_x ||
            f.layout_x + f.layout_w + 0.25 <= px ||
            pz + pd + 0.25 <= f.layout_z ||
            f.layout_z + f.layout_d + 0.25 <= pz
          ),
      );
      if (!collides) {
        const kind =
          d.zone_type === "industrial_quarter"
            ? "loading_bay"
            : idx % 2 === 1
              ? "courtyard"
              : "plaza";
        plazas.push({
          district_path: d.district_path,
          x: Number(px.toFixed(2)),
          z: Number(pz.toFixed(2)),
          w: pw,
          d: pd,
          kind,
        });
        break;
      }
    }
  }

  const trees = buildCityTrees(districts, files, plazas, segments);

  return { xLines, zLines, segments, plazas, trees };
}
