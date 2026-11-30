export interface ExplorationProgress {
  visitedFiles: string[];
  visitedDocks: string[];
  tracedFlowCount: number;
  outageWaveCount: number;
  couplingInspectCount: number;
  timeScrubCount: number;
}

const STORAGE_PREFIX = "codecity.exploreProgress.v1.";

export function emptyExplorationProgress(): ExplorationProgress {
  return {
    visitedFiles: [],
    visitedDocks: [],
    tracedFlowCount: 0,
    outageWaveCount: 0,
    couplingInspectCount: 0,
    timeScrubCount: 0,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadExplorationProgress(repoKey: string): ExplorationProgress {
  const storage = getStorage();
  if (!storage || !repoKey) return emptyExplorationProgress();
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${repoKey}`);
    if (!raw) return emptyExplorationProgress();
    const parsed = JSON.parse(raw) as Partial<ExplorationProgress>;
    return {
      visitedFiles: Array.isArray(parsed.visitedFiles)
        ? parsed.visitedFiles.filter((x): x is string => typeof x === "string")
        : [],
      visitedDocks: Array.isArray(parsed.visitedDocks)
        ? parsed.visitedDocks.filter((x): x is string => typeof x === "string")
        : [],
      tracedFlowCount: Number.isFinite(parsed.tracedFlowCount) ? Number(parsed.tracedFlowCount) : 0,
      outageWaveCount: Number.isFinite(parsed.outageWaveCount) ? Number(parsed.outageWaveCount) : 0,
      couplingInspectCount: Number.isFinite(parsed.couplingInspectCount)
        ? Number(parsed.couplingInspectCount)
        : 0,
      timeScrubCount: Number.isFinite(parsed.timeScrubCount) ? Number(parsed.timeScrubCount) : 0,
    };
  } catch {
    return emptyExplorationProgress();
  }
}

export function saveExplorationProgress(repoKey: string, progress: ExplorationProgress): void {
  const storage = getStorage();
  if (!storage || !repoKey) return;
  try {
    storage.setItem(`${STORAGE_PREFIX}${repoKey}`, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors
  }
}

export function markVisitedFile(prev: ExplorationProgress, filePath: string): ExplorationProgress {
  if (!filePath || prev.visitedFiles.includes(filePath)) return prev;
  return {
    ...prev,
    visitedFiles: [...prev.visitedFiles, filePath],
  };
}

export function markVisitedDock(
  prev: ExplorationProgress,
  packageName: string,
): ExplorationProgress {
  if (!packageName || prev.visitedDocks.includes(packageName)) return prev;
  return {
    ...prev,
    visitedDocks: [...prev.visitedDocks, packageName],
  };
}

export function incrementTraceFlow(prev: ExplorationProgress): ExplorationProgress {
  return { ...prev, tracedFlowCount: prev.tracedFlowCount + 1 };
}

export function incrementOutageWave(prev: ExplorationProgress): ExplorationProgress {
  return { ...prev, outageWaveCount: prev.outageWaveCount + 1 };
}

export function incrementCouplingInspect(prev: ExplorationProgress): ExplorationProgress {
  return { ...prev, couplingInspectCount: prev.couplingInspectCount + 1 };
}

export function incrementTimeScrub(prev: ExplorationProgress): ExplorationProgress {
  return { ...prev, timeScrubCount: prev.timeScrubCount + 1 };
}
