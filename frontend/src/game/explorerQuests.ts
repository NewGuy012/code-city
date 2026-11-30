import type { CitySnapshotBundle } from "../data/cityDataClient";
import type { ExplorationProgress } from "./explorationStore";

export interface ExplorerQuest {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  progressText: string;
  targetFile?: string;
  targetDockName?: string;
}

export function evaluateExplorerQuests(
  bundle: CitySnapshotBundle,
  progress: ExplorationProgress,
): ExplorerQuest[] {
  const visited = new Set(progress.visitedFiles);
  const visitedDocks = new Set(progress.visitedDocks);

  const degreeByFile = new Map<string, number>();
  for (const imp of bundle.imports) {
    degreeByFile.set(imp.source_file, (degreeByFile.get(imp.source_file) ?? 0) + 1);
    degreeByFile.set(imp.target_file, (degreeByFile.get(imp.target_file) ?? 0) + 1);
  }

  const entryCandidates = bundle.files.filter(
    (f) => f.zone_type === "harbor_gates" || f.building_archetype === "grand_terminal",
  );
  const entryTarget =
    entryCandidates.sort((a, b) => b.sloc - a.sloc)[0] ??
    bundle.files.find((f) => f.building_archetype !== "park_stadium");
  const visitedAnyEntry =
    entryCandidates.some((f) => visited.has(f.file_path)) ||
    (entryTarget ? visited.has(entryTarget.file_path) : false);

  const hubTarget = [...bundle.files].sort(
    (a, b) =>
      (degreeByFile.get(b.file_path) ?? 0) - (degreeByFile.get(a.file_path) ?? 0) ||
      b.sloc - a.sloc,
  )[0];
  const hubVisited = hubTarget ? visited.has(hubTarget.file_path) : false;

  const topCochanges = [...bundle.cochanges].sort((a, b) => b.shared_commits - a.shared_commits);
  const faultFile = topCochanges[0]?.file_a ?? hubTarget?.file_path;
  const faultCompleted =
    progress.couplingInspectCount >= 1 ||
    topCochanges.some((c) => visited.has(c.file_a) && visited.has(c.file_b));

  const directDeps = bundle.deps.filter((d) => d.is_direct);
  const firstDock = directDeps[0];
  const dockCompleted =
    directDeps.length > 0
      ? visitedDocks.size >= 1
      : visited.size >= Math.min(3, bundle.files.length);

  const timeTargetCount = bundle.files.length >= 3 ? 3 : bundle.files.length;
  const timeCompleted =
    progress.timeScrubCount >= 1 ||
    (bundle.snapshot.snapshot_idx === 0 && visited.size >= timeTargetCount);

  return [
    {
      id: "visit_entry",
      title: "Inspect an Entry Gate",
      description:
        "See where requests or commands first enter the codebase by clicking a Harbor Gate building.",
      completed: visitedAnyEntry,
      progressText: visitedAnyEntry ? "Visited" : "0 / 1",
      targetFile: entryTarget?.file_path,
    },
    {
      id: "visit_hub",
      title: "Survey the Busiest Hub",
      description: hubTarget
        ? `Visit ${hubTarget.file_path.split("/").pop()} — the module with the most import connections.`
        : "Inspect the central module connecting the city's districts.",
      completed: hubVisited,
      progressText: hubVisited ? "Surveyed" : "0 / 1",
      targetFile: hubTarget?.file_path,
    },
    {
      id: "trace_flow",
      title: "Trace a Live Request",
      description:
        "Open any building drawer and click Trace Flow to watch an express shuttle follow its street route.",
      completed: progress.tracedFlowCount >= 1,
      progressText: `${Math.min(1, progress.tracedFlowCount)} / 1`,
      targetFile: hubTarget?.file_path ?? entryTarget?.file_path,
    },
    {
      id: "inspect_fault",
      title: "Uncover Hidden Coupling",
      description:
        "Open a building's Coupling tab (or visit both ends of a magenta fault arc) to see files that change together.",
      completed: faultCompleted,
      progressText: faultCompleted ? "Uncovered" : "0 / 1",
      targetFile: faultFile,
    },
    {
      id: "visit_dock",
      title: directDeps.length > 0 ? "Inspect a Harbor Supply Dock" : "Explore 3 Modules",
      description:
        directDeps.length > 0
          ? "Click any waterfront cargo pier (or search a package) to see which modules import it."
          : "Explore 3 distinct buildings across neighborhoods.",
      completed: dockCompleted,
      progressText:
        directDeps.length > 0
          ? `${Math.min(1, visitedDocks.size)} / 1`
          : `${Math.min(3, visited.size)} / 3`,
      targetDockName: firstDock?.package_name,
    },
    {
      id: "time_scrub",
      title: "Travel Through Git History",
      description:
        "Open the bottom Time Scrubber to watch how districts and skyscrapers grew over commits.",
      completed: timeCompleted,
      progressText: timeCompleted ? "Explored" : "0 / 1",
    },
  ];
}
