import type {
  BlastRadiusResult,
  CallEdge,
  DiffImpactResult,
  RouteHop,
  RouteResult,
  StationMetricSummary,
  TransitBundle,
} from "./types";

function bfsDepths(
  start: string,
  adjacency: Map<string, Set<string>>,
  maxDepth: number,
): Record<string, number> {
  const depths: Record<string, number> = {};
  const queue: Array<[string, number]> = [[start, 0]];
  const visited = new Set<string>([start]);

  for (let head = 0; head < queue.length; head += 1) {
    const [cur, depth] = queue[head];
    if (depth >= maxDepth) continue;
    for (const nxt of adjacency.get(cur) ?? []) {
      if (visited.has(nxt)) continue;
      visited.add(nxt);
      depths[nxt] = depth + 1;
      queue.push([nxt, depth + 1]);
    }
  }
  return depths;
}

function buildFileAdjacency(bundle: TransitBundle): {
  forward: Map<string, Set<string>>;
  reverse: Map<string, Set<string>>;
  testLinksByTarget: Map<string, Set<string>>;
} {
  const forward = new Map<string, Set<string>>();
  const reverse = new Map<string, Set<string>>();
  const testLinksByTarget = new Map<string, Set<string>>();
  const testFiles = new Set(bundle.files.filter((f) => f.is_test).map((f) => f.file_path));

  const addDir = (src: string, dst: string) => {
    if (!src || !dst || src === dst) return;
    if (!forward.has(src)) forward.set(src, new Set());
    forward.get(src)?.add(dst);
    if (!reverse.has(dst)) reverse.set(dst, new Set());
    reverse.get(dst)?.add(src);
  };

  for (const edge of bundle.edges) {
    if (edge.kind === "test_link") {
      if (!testLinksByTarget.has(edge.target_file)) {
        testLinksByTarget.set(edge.target_file, new Set());
      }
      testLinksByTarget.get(edge.target_file)?.add(edge.source_file);
      continue;
    }
    if (testFiles.has(edge.source_file) || testFiles.has(edge.target_file)) continue;
    addDir(edge.source_file, edge.target_file);
  }

  for (const fe of bundle.files) {
    if (fe.is_test) continue;
    for (const imp of fe.imports) {
      if (!testFiles.has(imp)) addDir(fe.file_path, imp);
    }
  }

  return { forward, reverse, testLinksByTarget };
}

/**
 * Compute upstream callers, downstream dependencies, affected Transit Lines, and linked tests.
 */
export function computeBlastRadius(
  bundle: TransitBundle,
  targetFile: string,
  maxDepth = 3,
): BlastRadiusResult {
  const { forward, reverse, testLinksByTarget } = buildFileAdjacency(bundle);

  const upstreamDepths = bfsDepths(targetFile, reverse, maxDepth);
  const downstreamDepths = bfsDepths(targetFile, forward, maxDepth);

  const byDepthThenName = (depths: Record<string, number>) =>
    Object.keys(depths).sort((a, b) => depths[a] - depths[b] || a.localeCompare(b));

  const upstreamFiles = byDepthThenName(upstreamDepths);
  const downstreamFiles = byDepthThenName(downstreamDepths);

  const impactedSet = new Set<string>([targetFile, ...upstreamFiles, ...downstreamFiles]);
  const affectedLineIds = bundle.lines
    .filter((line) => line.stops.some((stop) => impactedSet.has(stop.file_path)))
    .map((line) => line.id);

  const tests = new Set<string>();
  for (const f of impactedSet) {
    for (const t of testLinksByTarget.get(f) ?? []) {
      tests.add(t);
    }
  }

  return {
    targetFile,
    upstreamDepths,
    downstreamDepths,
    upstreamFiles,
    downstreamFiles,
    affectedLineIds,
    linkedTests: Array.from(tests).sort(),
  };
}

/**
 * Compute normalized churn, bus-factor, and linked-test coverage metrics per file.
 */
export function computeStationMetrics(bundle: TransitBundle): Record<string, StationMetricSummary> {
  const { testLinksByTarget } = buildFileAdjacency(bundle);
  const signalsByFile = new Map(bundle.files.map((fe) => [fe.file_path, fe.git_signals]));

  for (const line of bundle.lines) {
    for (const stop of line.stops) {
      if (!signalsByFile.has(stop.file_path)) {
        signalsByFile.set(stop.file_path, stop.git_signals);
      }
    }
  }

  let maxHeat = 1;
  for (const sig of signalsByFile.values()) {
    const heat = sig.churn_90d + sig.bugfix_commits_90d * 2;
    if (heat > maxHeat) maxHeat = heat;
  }

  const out: Record<string, StationMetricSummary> = {};
  for (const [filePath, sig] of signalsByFile.entries()) {
    const rawHeat = sig.churn_90d + sig.bugfix_commits_90d * 2;
    out[filePath] = {
      filePath,
      churn90d: sig.churn_90d,
      bugfix90d: sig.bugfix_commits_90d,
      authors90d: sig.distinct_authors_90d,
      testCount: testLinksByTarget.get(filePath)?.size ?? 0,
      hotspotScore: rawHeat > 0 ? Math.min(1, rawHeat / maxHeat) : 0,
      isSingleAuthor: sig.distinct_authors_90d === 1,
    };
  }
  return out;
}

/**
 * Map changed git files to upstream callers, impacted Transit Lines, Transfer Hubs, and tests.
 */
export function computeDiffImpact(bundle: TransitBundle, changedFiles: string[]): DiffImpactResult {
  const uniqueChanged = Array.from(new Set(changedFiles.filter(Boolean))).sort();
  const indexedSet = new Set(bundle.files.map((fe) => fe.file_path));
  const indexedChangedFiles = uniqueChanged.filter((f) => indexedSet.has(f));
  const unindexedChangedFiles = uniqueChanged.filter((f) => !indexedSet.has(f));

  const { reverse, testLinksByTarget } = buildFileAdjacency(bundle);
  const changedSet = new Set(uniqueChanged);
  const upstreamSet = new Set<string>();

  for (const cf of indexedChangedFiles) {
    const depths = bfsDepths(cf, reverse, 2);
    for (const up of Object.keys(depths)) {
      if (!changedSet.has(up)) {
        upstreamSet.add(up);
      }
    }
  }

  const impactedUpstreamFiles = Array.from(upstreamSet).sort();
  const impactedAll = new Set([...uniqueChanged, ...impactedUpstreamFiles]);

  const affectedLineIds = bundle.lines
    .filter((line) => line.stops.some((stop) => impactedAll.has(stop.file_path)))
    .map((line) => line.id);

  const stationLineCounts = new Map<string, Set<string>>();
  for (const line of bundle.lines) {
    for (const stop of line.stops) {
      const set = stationLineCounts.get(stop.id) ?? new Set<string>();
      set.add(line.id);
      stationLineCounts.set(stop.id, set);
    }
  }

  const affectedHubSet = new Set<string>();
  for (const line of bundle.lines) {
    for (const stop of line.stops) {
      if ((stationLineCounts.get(stop.id)?.size ?? 0) >= 2 && impactedAll.has(stop.file_path)) {
        affectedHubSet.add(stop.id);
      }
    }
  }

  const tests = new Set<string>();
  for (const fp of impactedAll) {
    for (const t of testLinksByTarget.get(fp) ?? []) {
      tests.add(t);
    }
  }

  return {
    changedFiles: uniqueChanged,
    indexedChangedFiles,
    unindexedChangedFiles,
    impactedUpstreamFiles,
    affectedLineIds,
    affectedHubIds: Array.from(affectedHubSet).sort(),
    linkedTests: Array.from(tests).sort(),
  };
}

function edgeWeight(edge: CallEdge): number {
  if (edge.kind === "http_seam") return 0;
  if (edge.kind === "call") return 1;
  return edge.kind === "import" ? 2 : 3;
}

function bfsPath(
  fromFile: string,
  toFile: string,
  neighborsOf: (file: string) => Array<{ next: string; edge: CallEdge }>,
): RouteHop[] | null {
  const queue: string[] = [fromFile];
  const parent = new Map<string, { prev: string; edge: CallEdge }>();
  const visited = new Set<string>([fromFile]);

  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    if (cur === toFile) {
      const path: RouteHop[] = [];
      let node = toFile;
      while (node !== fromFile) {
        const step = parent.get(node);
        if (!step) break;
        path.push({
          fromFile: step.prev,
          toFile: node,
          kind: step.edge.kind,
          label: step.edge.label,
          line: step.edge.line,
        });
        node = step.prev;
      }
      return path.reverse();
    }
    for (const item of neighborsOf(cur)) {
      if (visited.has(item.next)) continue;
      visited.add(item.next);
      parent.set(item.next, { prev: cur, edge: item.edge });
      queue.push(item.next);
    }
  }
  return null;
}

/**
 * Find the shortest dependency route from `fromFile` to `toFile` across `call`, `http_seam`,
 * and `import` edges, falling back to an undirected link if no directed path exists.
 */
export function findShortestRoute(
  bundle: TransitBundle,
  fromFile: string,
  toFile: string,
): RouteResult | null {
  if (!fromFile || !toFile) return null;
  if (fromFile === toFile) {
    return { fromFile, toFile, directed: true, hops: [] };
  }

  const outEdges = new Map<string, Array<{ next: string; edge: CallEdge }>>();
  const undirEdges = new Map<string, Array<{ next: string; edge: CallEdge }>>();

  const pushAdj = (
    map: Map<string, Array<{ next: string; edge: CallEdge }>>,
    key: string,
    next: string,
    edge: CallEdge,
  ) => {
    const list = map.get(key) ?? [];
    list.push({ next, edge });
    map.set(key, list);
  };

  const addEdge = (edge: CallEdge) => {
    pushAdj(outEdges, edge.source_file, edge.target_file, edge);
    pushAdj(undirEdges, edge.source_file, edge.target_file, edge);
    pushAdj(undirEdges, edge.target_file, edge.source_file, edge);
  };

  for (const edge of bundle.edges) {
    if (edge.source_file !== edge.target_file) addEdge(edge);
  }
  for (const fe of bundle.files) {
    for (const imp of fe.imports) {
      if (imp === fe.file_path) continue;
      addEdge({
        source_symbol: `${fe.file_path}::__module__`,
        target_symbol: `${imp}::__module__`,
        source_file: fe.file_path,
        target_file: imp,
        kind: "import",
        line: 1,
        label: "imports",
      });
    }
  }

  for (const list of outEdges.values()) {
    list.sort((a, b) => edgeWeight(a.edge) - edgeWeight(b.edge));
  }

  const directedHops = bfsPath(fromFile, toFile, (f) => outEdges.get(f) ?? []);
  if (directedHops) {
    return { fromFile, toFile, directed: true, hops: directedHops };
  }
  const undirHops = bfsPath(fromFile, toFile, (f) => undirEdges.get(f) ?? []);
  return undirHops ? { fromFile, toFile, directed: false, hops: undirHops } : null;
}
