import { deriveStreetLinesAndPlazas } from "../city/streetGrid";
import type { District, ExternalDep, FileImport, FileMetric } from "../types/city";

export interface StreetRouteRibbon {
  kind: "caller" | "dependency" | "dock";
  waypoints: Array<{ x: number; z: number }>;
}

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  bottleneckWeight: number;
}

export interface RoadEdge {
  toId: string;
  length: number;
  kind: "avenue" | "street";
}

export interface RoadGraph {
  nodes: RoadNode[];
  nodeById: Map<string, RoadNode>;
  adj: Map<string, RoadEdge[]>;
  fileToNode: Map<string, string>;
  harborNodeIds: string[];
  bottleneckFilePaths: Set<string>;
}

export interface StreetPathResult {
  waypoints: Array<{ x: number; z: number }>;
}

export function buildRoadGraph(
  districts: District[],
  files: FileMetric[],
  imports: FileImport[],
): RoadGraph {
  const { xLines, zLines, segments } = deriveStreetLinesAndPlazas(districts, files);
  const safeX = xLines.length >= 2 ? xLines : [1.2, 70, 138.8];
  const safeZ = zLines.length >= 2 ? zLines : [1.2, 52, 102.0];

  const nodes: RoadNode[] = [];
  const nodeById = new Map<string, RoadNode>();
  const coordToNodeId = new Map<string, string>();
  const harborNodeIds: string[] = [];
  const maxZ = safeZ[safeZ.length - 1];

  const getOrCreateNode = (x: number, z: number): RoadNode => {
    const key = `${x.toFixed(2)},${z.toFixed(2)}`;
    const existingId = coordToNodeId.get(key);
    if (existingId) return nodeById.get(existingId)!;
    const id = `n_${nodes.length}`;
    const node: RoadNode = { id, x, z, bottleneckWeight: 0 };
    nodes.push(node);
    nodeById.set(id, node);
    coordToNodeId.set(key, id);
    if (Math.abs(z - maxZ) < 1.5) {
      harborNodeIds.push(id);
    }
    return node;
  };

  const adj = new Map<string, RoadEdge[]>();
  const addUndirectedEdge = (a: RoadNode, b: RoadNode, kind: "avenue" | "street") => {
    if (a.id === b.id) return;
    if (!adj.has(a.id)) adj.set(a.id, []);
    if (!adj.has(b.id)) adj.set(b.id, []);
    const existing = adj.get(a.id)!.some((e) => e.toId === b.id);
    if (existing) return;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    adj.get(a.id)!.push({ toId: b.id, length: len, kind });
    adj.get(b.id)!.push({ toId: a.id, length: len, kind });
  };

  if (segments.length > 0) {
    // Split every merged segment along grid coordinates so every T-junction & 4-way crossing is a node
    for (const seg of segments) {
      const kind = seg.isAvenue ? "avenue" : "street";
      if (Math.abs(seg.z0 - seg.z1) < 1e-3) {
        const minX = Math.min(seg.x0, seg.x1);
        const maxX = Math.max(seg.x0, seg.x1);
        const xs = [minX, ...safeX.filter((x) => x > minX + 0.05 && x < maxX - 0.05), maxX];
        xs.sort((a, b) => a - b);
        for (let i = 0; i < xs.length - 1; i++) {
          const a = getOrCreateNode(xs[i], seg.z0);
          const b = getOrCreateNode(xs[i + 1], seg.z0);
          addUndirectedEdge(a, b, kind);
        }
      } else {
        const minZ = Math.min(seg.z0, seg.z1);
        const maxZSeg = Math.max(seg.z0, seg.z1);
        const zs = [minZ, ...safeZ.filter((z) => z > minZ + 0.05 && z < maxZSeg - 0.05), maxZSeg];
        zs.sort((a, b) => a - b);
        for (let i = 0; i < zs.length - 1; i++) {
          const a = getOrCreateNode(seg.x0, zs[i]);
          const b = getOrCreateNode(seg.x0, zs[i + 1]);
          addUndirectedEdge(a, b, kind);
        }
      }
    }
  } else {
    const grid: RoadNode[][] = [];
    for (let zi = 0; zi < safeZ.length; zi++) {
      const row: RoadNode[] = [];
      for (let xi = 0; xi < safeX.length; xi++) {
        row.push(getOrCreateNode(safeX[xi], safeZ[zi]));
      }
      grid.push(row);
    }
    for (let zi = 0; zi < safeZ.length; zi++) {
      for (let xi = 0; xi < safeX.length - 1; xi++) {
        addUndirectedEdge(
          grid[zi][xi],
          grid[zi][xi + 1],
          zi === 0 || zi === safeZ.length - 1 ? "avenue" : "street",
        );
      }
    }
    for (let xi = 0; xi < safeX.length; xi++) {
      for (let zi = 0; zi < safeZ.length - 1; zi++) {
        addUndirectedEdge(
          grid[zi][xi],
          grid[zi + 1][xi],
          xi === 0 || xi === safeX.length - 1 ? "avenue" : "street",
        );
      }
    }
  }

  for (const n of nodes) {
    if (!adj.has(n.id)) adj.set(n.id, []);
  }
  if (harborNodeIds.length === 0 && nodes.length > 0) {
    harborNodeIds.push(nodes[nodes.length - 1].id);
  }

  // Compute fan-in & hub bottlenecks
  const fanIn = new Map<string, number>();
  for (const imp of imports) {
    fanIn.set(imp.target_file, (fanIn.get(imp.target_file) ?? 0) + 1);
  }

  const fileToNode = new Map<string, string>();
  const bottleneckFilePaths = new Set<string>();
  const connectedNodes = nodes.filter((n) => (adj.get(n.id)?.length ?? 0) > 0);
  const pool = connectedNodes.length > 0 ? connectedNodes : nodes;

  for (const f of files) {
    const cx = f.layout_x + f.layout_w * 0.5;
    const cz = f.layout_z + f.layout_d * 0.5;
    let best = pool[0];
    let bestDist = Infinity;
    for (const n of pool) {
      const d = Math.hypot(n.x - cx, n.z - cz);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    if (best) {
      fileToNode.set(f.file_path, best.id);
      const fi = fanIn.get(f.file_path) ?? Number(f.condition_flags?.fan_in ?? 0);
      if (fi >= 3 || f.max_complexity >= 10 || f.hotspot_score >= 12) {
        const w = Math.min(3.0, 0.6 + fi * 0.25 + f.max_complexity * 0.08);
        best.bottleneckWeight = Math.max(best.bottleneckWeight, w);
        bottleneckFilePaths.add(f.file_path);
      }
    }
  }

  return {
    nodes,
    nodeById,
    adj,
    fileToNode,
    harborNodeIds,
    bottleneckFilePaths,
  };
}

export function findStreetPath(
  graph: RoadGraph,
  startId: string,
  goalId: string,
): StreetPathResult {
  const startNode = graph.nodeById.get(startId);
  const goalNode = graph.nodeById.get(goalId);
  if (!startNode || !goalNode) {
    return { waypoints: [] };
  }
  if (startId === goalId) {
    return { waypoints: [{ x: startNode.x, z: startNode.z }] };
  }

  const open = new Set<string>([startId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startId, 0]]);
  const fScore = new Map<string, number>([
    [startId, Math.hypot(goalNode.x - startNode.x, goalNode.z - startNode.z)],
  ]);

  while (open.size > 0) {
    let current = "";
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }
    if (!current) break;
    if (current === goalId) {
      const rev: string[] = [current];
      while (cameFrom.has(current)) {
        current = cameFrom.get(current)!;
        rev.push(current);
      }
      rev.reverse();
      return {
        waypoints: rev
          .map((id) => graph.nodeById.get(id))
          .filter((n): n is RoadNode => Boolean(n))
          .map((n) => ({ x: n.x, z: n.z })),
      };
    }

    open.delete(current);
    const curG = gScore.get(current) ?? Infinity;
    for (const edge of graph.adj.get(current) ?? []) {
      const nextNode = graph.nodeById.get(edge.toId);
      if (!nextNode) continue;
      const costFactor = (edge.kind === "avenue" ? 0.92 : 1.0) + nextNode.bottleneckWeight * 0.45;
      const tentativeG = curG + edge.length * costFactor;
      if (tentativeG < (gScore.get(edge.toId) ?? Infinity)) {
        cameFrom.set(edge.toId, current);
        gScore.set(edge.toId, tentativeG);
        const h = Math.hypot(goalNode.x - nextNode.x, goalNode.z - nextNode.z);
        fScore.set(edge.toId, tentativeG + h);
        open.add(edge.toId);
      }
    }
  }

  return {
    waypoints: [
      { x: startNode.x, z: startNode.z },
      { x: goalNode.x, z: goalNode.z },
    ],
  };
}

export function computeSelectedStreetRoutes(
  graph: RoadGraph,
  files: readonly FileMetric[],
  imports: readonly FileImport[],
  selectedFile: string | null,
  selectedDock: ExternalDep | null,
  dockConsumers: ReadonlySet<string>,
): StreetRouteRibbon[] {
  const routes: StreetRouteRibbon[] = [];
  const fileByPath = new Map(files.map((f) => [f.file_path, f]));

  if (selectedFile) {
    const selNodeId = graph.fileToNode.get(selectedFile);
    const selFile = fileByPath.get(selectedFile);
    if (!selNodeId || !selFile) return routes;

    const callers: string[] = [];
    const deps: string[] = [];
    for (const imp of imports) {
      if (imp.target_file === selectedFile && imp.source_file !== selectedFile) {
        if (!callers.includes(imp.source_file) && callers.length < 8) callers.push(imp.source_file);
      } else if (imp.source_file === selectedFile && imp.target_file !== selectedFile) {
        if (!deps.includes(imp.target_file) && deps.length < 8) deps.push(imp.target_file);
      }
    }

    for (const cPath of callers) {
      const cNodeId = graph.fileToNode.get(cPath);
      if (!cNodeId) continue;
      const res = findStreetPath(graph, cNodeId, selNodeId);
      if (res.waypoints.length >= 2) {
        routes.push({ kind: "caller", waypoints: res.waypoints });
      }
    }
    for (const dPath of deps) {
      const dNodeId = graph.fileToNode.get(dPath);
      if (!dNodeId) continue;
      const res = findStreetPath(graph, selNodeId, dNodeId);
      if (res.waypoints.length >= 2) {
        routes.push({ kind: "dependency", waypoints: res.waypoints });
      }
    }
    return routes;
  }

  if (selectedDock && dockConsumers.size > 0 && graph.nodes.length > 0) {
    const startId = graph.harborNodeIds[0] ?? graph.nodes[0].id;
    let count = 0;
    for (const fPath of dockConsumers) {
      if (count >= 10) break;
      const goalId = graph.fileToNode.get(fPath);
      if (!goalId) continue;
      const res = findStreetPath(graph, startId, goalId);
      if (res.waypoints.length >= 2) {
        routes.push({ kind: "dock", waypoints: res.waypoints });
        count++;
      }
    }
  }

  return routes;
}

export function detectImportCycles(imports: FileImport[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const imp of imports) {
    if (imp.source_file === imp.target_file) continue;
    const arr = adj.get(imp.source_file) ?? [];
    arr.push(imp.target_file);
    adj.set(imp.source_file, arr);
  }

  const cycles: string[][] = [];
  const visitedGlobal = new Set<string>();
  const seenSig = new Set<string>();

  for (const start of adj.keys()) {
    if (visitedGlobal.has(start)) continue;
    const stack: string[] = [start];
    const inStack = new Map<string, number>([[start, 0]]);

    const dfs = (u: string, depth: number) => {
      if (depth > 8 || cycles.length >= 12) return;
      for (const v of adj.get(u) ?? []) {
        if (inStack.has(v)) {
          const idx = inStack.get(v)!;
          const cyc = stack.slice(idx);
          if (cyc.length >= 2) {
            const sig = [...cyc].sort().join("|");
            if (!seenSig.has(sig)) {
              seenSig.add(sig);
              cycles.push(cyc);
            }
          }
        } else if (!visitedGlobal.has(v)) {
          inStack.set(v, stack.length);
          stack.push(v);
          dfs(v, depth + 1);
          stack.pop();
          inStack.delete(v);
        }
      }
      visitedGlobal.add(u);
    };

    dfs(start, 0);
  }

  return cycles;
}
