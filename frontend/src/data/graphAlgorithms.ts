import type { BlastRadiusResult, CallEdge, RouteHop, RouteResult, TransitBundle } from "./types";

function bfsDepths(
  start: string,
  adjacency: Map<string, Set<string>>,
  maxDepth: number,
): Record<string, number> {
  const depths: Record<string, number> = {};
  const queue: Array<[string, number]> = [[start, 0]];
  const visited = new Set<string>([start]);

  while (queue.length > 0) {
    const nextItem = queue.shift();
    if (!nextItem) break;
    const [cur, depth] = nextItem;
    if (depth >= maxDepth) continue;
    const neighbors = adjacency.get(cur);
    if (!neighbors) continue;
    for (const nxt of neighbors) {
      if (visited.has(nxt)) continue;
      visited.add(nxt);
      depths[nxt] = depth + 1;
      queue.push([nxt, depth + 1]);
    }
  }
  return depths;
}

function buildFileAdjacency(
  bundle: TransitBundle,
  { includeTests = false }: { includeTests?: boolean } = {},
): {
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
      if (includeTests) {
        addDir(edge.source_file, edge.target_file);
      }
      continue;
    }
    if (!includeTests && (testFiles.has(edge.source_file) || testFiles.has(edge.target_file))) {
      continue;
    }
    addDir(edge.source_file, edge.target_file);
  }

  for (const fe of bundle.files) {
    if (!includeTests && fe.is_test) continue;
    for (const imp of fe.imports) {
      if (!includeTests && testFiles.has(imp)) continue;
      addDir(fe.file_path, imp);
    }
  }

  return { forward, reverse, testLinksByTarget };
}

/**
 * Compute upstream callers (who depends on `targetFile`) and downstream dependencies
 * (what `targetFile` triggers/relies on), plus affected Transit Lines and linked tests.
 */
export function computeBlastRadius(
  bundle: TransitBundle,
  targetFile: string,
  targetSymbol?: string | null,
  maxDepth = 3,
): BlastRadiusResult {
  const { forward, reverse, testLinksByTarget } = buildFileAdjacency(bundle, {
    includeTests: false,
  });

  // Upstream callers = files that transitively call/import `targetFile` (reverse graph)
  const upstreamDepths = bfsDepths(targetFile, reverse, maxDepth);
  // Downstream impact = files that `targetFile` calls/imports/triggers (forward graph)
  const downstreamDepths = bfsDepths(targetFile, forward, maxDepth);

  const upstreamFiles = Object.keys(upstreamDepths).sort(
    (a, b) => upstreamDepths[a] - upstreamDepths[b] || a.localeCompare(b),
  );
  const downstreamFiles = Object.keys(downstreamDepths).sort(
    (a, b) => downstreamDepths[a] - downstreamDepths[b] || a.localeCompare(b),
  );

  const impactedSet = new Set<string>([targetFile, ...upstreamFiles, ...downstreamFiles]);
  const affectedLineIds: string[] = [];
  const affectedStationIds = new Set<string>();

  for (const line of bundle.lines) {
    let touchesLine = false;
    for (const stop of line.stops) {
      if (impactedSet.has(stop.file_path)) {
        touchesLine = true;
        affectedStationIds.add(stop.id);
      }
    }
    if (touchesLine) {
      affectedLineIds.push(line.id);
    }
  }

  const tests = new Set<string>();
  for (const f of impactedSet) {
    for (const t of testLinksByTarget.get(f) ?? []) {
      tests.add(t);
    }
  }

  return {
    targetFile,
    targetSymbol,
    upstreamDepths,
    downstreamDepths,
    upstreamFiles,
    downstreamFiles,
    affectedLineIds,
    affectedStationIds: Array.from(affectedStationIds),
    linkedTests: Array.from(tests).sort(),
  };
}

function edgeWeight(edge: CallEdge): number {
  if (edge.kind === "http_seam") return 0;
  if (edge.kind === "call") return 1;
  if (edge.kind === "import") return 2;
  return 3;
}

/**
 * Find the shortest dependency route from `fromFile` to `toFile` using BFS across
 * `call`, `http_seam`, and `import` edges (falling back to undirected if no directed path exists).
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

  const outEdges = new Map<string, CallEdge[]>();
  const undirEdges = new Map<string, Array<{ next: string; edge: CallEdge }>>();

  const addOut = (src: string, edge: CallEdge) => {
    if (!outEdges.has(src)) outEdges.set(src, []);
    outEdges.get(src)?.push(edge);
  };
  const addUndir = (a: string, b: string, edge: CallEdge) => {
    if (!undirEdges.has(a)) undirEdges.set(a, []);
    undirEdges.get(a)?.push({ next: b, edge });
  };

  for (const edge of bundle.edges) {
    if (edge.source_file === edge.target_file) continue;
    addOut(edge.source_file, edge);
    addUndir(edge.source_file, edge.target_file, edge);
    addUndir(edge.target_file, edge.source_file, edge);
  }

  for (const fe of bundle.files) {
    for (const imp of fe.imports) {
      if (imp === fe.file_path) continue;
      const synth: CallEdge = {
        source_symbol: `${fe.file_path}::__module__`,
        target_symbol: `${imp}::__module__`,
        source_file: fe.file_path,
        target_file: imp,
        kind: "import",
        line: 1,
        label: "imports",
      };
      addOut(fe.file_path, synth);
      addUndir(fe.file_path, imp, synth);
      addUndir(imp, fe.file_path, synth);
    }
  }

  for (const list of outEdges.values()) {
    list.sort((a, b) => edgeWeight(a) - edgeWeight(b));
  }

  const runDirectedBfs = (): RouteHop[] | null => {
    const queue: string[] = [fromFile];
    const parent = new Map<string, { prev: string; edge: CallEdge }>();
    const visited = new Set<string>([fromFile]);

    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) break;
      if (cur === toFile) {
        const path: RouteHop[] = [];
        let node = toFile;
        while (node !== fromFile) {
          const step = parent.get(node);
          if (!step) break;
          path.push({
            fromFile: step.prev,
            toFile: node,
            fromSymbol: step.edge.source_symbol,
            toSymbol: step.edge.target_symbol,
            kind: step.edge.kind,
            label: step.edge.label,
            line: step.edge.line,
          });
          node = step.prev;
        }
        return path.reverse();
      }
      for (const edge of outEdges.get(cur) ?? []) {
        if (visited.has(edge.target_file)) continue;
        visited.add(edge.target_file);
        parent.set(edge.target_file, { prev: cur, edge });
        queue.push(edge.target_file);
      }
    }
    return null;
  };

  const directedHops = runDirectedBfs();
  if (directedHops) {
    return { fromFile, toFile, directed: true, hops: directedHops };
  }

  // Fallback undirected BFS so structural links still surface even in reverse order
  const queue: string[] = [fromFile];
  const parent = new Map<string, { prev: string; edge: CallEdge }>();
  const visited = new Set<string>([fromFile]);

  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) break;
    if (cur === toFile) {
      const path: RouteHop[] = [];
      let node = toFile;
      while (node !== fromFile) {
        const step = parent.get(node);
        if (!step) break;
        path.push({
          fromFile: step.prev,
          toFile: node,
          fromSymbol: step.edge.source_symbol,
          toSymbol: step.edge.target_symbol,
          kind: step.edge.kind,
          label: step.edge.label,
          line: step.edge.line,
        });
        node = step.prev;
      }
      return { fromFile, toFile, directed: false, hops: path.reverse() };
    }
    for (const item of undirEdges.get(cur) ?? []) {
      if (visited.has(item.next)) continue;
      visited.add(item.next);
      parent.set(item.next, { prev: cur, edge: item.edge });
      queue.push(item.next);
    }
  }

  return null;
}
