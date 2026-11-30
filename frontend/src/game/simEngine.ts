import type { CitySnapshotBundle } from "../data/cityDataClient";
import type { FloatingStatPopup, SimVehicleRender } from "../city/isoRenderer2D";
import type { FileImport, FileMetric } from "../types/city";
import {
  type RoadGraph,
  type RoadNode,
  buildRoadGraph,
  detectImportCycles,
  findStreetPath,
} from "./roadGraph";

export function computeImpactedFiles(targetFile: string, imports: FileImport[]): string[] {
  const revAdj = new Map<string, string[]>();
  for (const imp of imports) {
    const arr = revAdj.get(imp.target_file);
    if (arr) arr.push(imp.source_file);
    else revAdj.set(imp.target_file, [imp.source_file]);
  }
  const visited = new Set<string>();
  const queue = [targetFile];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const src of revAdj.get(cur) ?? []) {
      if (src !== targetFile && !visited.has(src)) {
        visited.add(src);
        queue.push(src);
      }
    }
  }
  return [...visited];
}

export type SimSpeed = 0 | 1 | 2 | 3;

export type CityMilestone =
  "Frontier Outpost" | "Bustling Harbor Town" | "Civic Metropolis" | "A+ Sunlit Smart City";

export type ActiveDisasterKind =
  "power_outage" | "bus_factor_vacation" | "crunch_storm" | "supply_dock_storm";

export interface ActiveDisasterState {
  kind: ActiveDisasterKind;
  title: string;
  detail: string;
  targetLabel: string;
  startedTick: number;
  resolved: boolean;
}

export interface SimVehicle extends SimVehicleRender {
  waypoints: Array<{ x: number; z: number }>;
  wpIdx: number;
  speed: number;
  loop: boolean;
  targetFile?: string;
}

export interface SimRenderFrame {
  vehicles: readonly SimVehicleRender[];
  fireFiles: ReadonlySet<string>;
  blackoutFiles: ReadonlySet<string>;
  floatingPopups: readonly FloatingStatPopup[];
  lastAdvanceMs: number;
  stepIntervalMs: number;
}

export interface SimStateSnapshot {
  tick: number;
  speed: SimSpeed;
  sprintNumber: number;
  sprintProgress: number;
  velocityTreasury: number;
  incomePerSprint: number;
  upkeepPerSprint: number;
  happiness: number;
  cityLevel: CityMilestone;
  jammedCount: number;
  cycleCount: number;
  vehicles: SimVehicleRender[];
  fireFiles: Set<string>;
  blackoutFiles: Set<string>;
  activeDisaster: ActiveDisasterState | null;
  floatingPopups: FloatingStatPopup[];
  milestoneEvent: CityMilestone | null;
}

const TICKS_PER_SPRINT = 40; // 4 seconds per sprint at 1x (10Hz)
const MILESTONE_RANK: readonly CityMilestone[] = [
  "Frontier Outpost",
  "Bustling Harbor Town",
  "Civic Metropolis",
  "A+ Sunlit Smart City",
];

function computeCityMilestone(
  healthScore: number,
  totalFiles: number,
  happiness: number,
): CityMilestone {
  const composite = healthScore * 0.65 + happiness * 0.35;
  if (composite >= 88 && totalFiles >= 6) return "A+ Sunlit Smart City";
  if (composite >= 76 && totalFiles >= 4) return "Civic Metropolis";
  if (composite >= 60) return "Bustling Harbor Town";
  return "Frontier Outpost";
}

export class CitySimulationEngine {
  private tickCount = 0;
  private speed: SimSpeed = 1;
  private sprintNumber = 1;
  private sprintTicks = 0;
  private velocityTreasury = 180;
  private incomePerSprint = 45;
  private upkeepPerSprint = 12;
  private happiness = 82;
  private cityLevel: CityMilestone = "Bustling Harbor Town";
  private milestoneEvent: CityMilestone | null = null;

  private graph: RoadGraph | null = null;
  private bottleneckNodes: RoadNode[] = [];
  private lastBundle: CitySnapshotBundle | null = null;
  private bundleStats = {
    totalLint: 0,
    complexPenalty: 0,
    greenbeltBoost: 0,
    smogCount: 0,
    featureFiles: [] as string[],
  };
  private cycles: string[][] = [];
  private vehicles: SimVehicle[] = [];
  private fireFiles = new Set<string>();
  private blackoutFiles = new Set<string>();
  private brownoutFiles = new Set<string>();
  private combinedBlackoutFiles = new Set<string>();
  private activeDisaster: ActiveDisasterState | null = null;
  private floatingPopups: FloatingStatPopup[] = [];
  private nextId = 1;
  private lastAdvanceMs = 0;
  private outageWaveQueue: Array<{ hop: number; files: string[] }> = [];
  private outageWaveTicks = 0;
  private outageFilePos = new Map<string, { x: number; z: number }>();

  private hudVersion = 0;
  private renderListeners = new Set<() => void>();

  subscribeRender(fn: () => void): () => void {
    this.renderListeners.add(fn);
    return () => {
      this.renderListeners.delete(fn);
    };
  }

  private emitRender(): void {
    for (const fn of this.renderListeners) {
      fn();
    }
  }

  private rebuildCombinedBlackouts(): void {
    this.combinedBlackoutFiles = new Set<string>([...this.blackoutFiles, ...this.brownoutFiles]);
  }

  getHudVersion(): number {
    return this.hudVersion;
  }

  getRenderFrame(): SimRenderFrame {
    return {
      vehicles: this.vehicles,
      fireFiles: this.fireFiles,
      blackoutFiles: this.combinedBlackoutFiles,
      floatingPopups: this.floatingPopups,
      lastAdvanceMs: this.lastAdvanceMs,
      stepIntervalMs: 100,
    };
  }

  getSpeed(): SimSpeed {
    return this.speed;
  }

  setSpeed(speed: SimSpeed): void {
    if (this.speed !== speed) {
      this.speed = speed;
      this.hudVersion += 1;
    }
  }

  clearMilestoneEvent(): void {
    if (this.milestoneEvent !== null) {
      this.milestoneEvent = null;
      this.hudVersion += 1;
    }
  }

  addVelocity(amount: number): void {
    const next = Math.max(0, Math.round(this.velocityTreasury + amount));
    if (next !== this.velocityTreasury) {
      this.velocityTreasury = next;
      this.hudVersion += 1;
    }
  }

  spawnFloatingPopup(x: number, z: number, text: string, color = "#4ade80", notify = true): void {
    this.floatingPopups.push({
      id: `pop-${this.nextId++}`,
      x,
      z,
      text,
      color,
      progress: 0,
    });
    if (notify) this.emitRender();
  }

  private ensureGraph(bundle: CitySnapshotBundle): void {
    if (this.graph && this.lastBundle === bundle) return;

    this.lastBundle = bundle;
    this.graph = buildRoadGraph(bundle.districts, bundle.files, bundle.imports);
    this.bottleneckNodes = this.graph.nodes.filter((n) => n.bottleneckWeight > 0);
    this.cycles = detectImportCycles(bundle.imports);
    let totalLint = 0;
    let complexCount = 0;
    let greenbeltFiles = 0;
    let smogCount = 0;
    const featureFiles: string[] = [];
    for (const f of bundle.files) {
      totalLint += f.lint_issue_count;
      if (f.max_complexity >= 12) complexCount++;
      if (f.building_archetype === "park_stadium") greenbeltFiles++;
      if (f.condition_flags?.smog || f.format_drift) smogCount++;
      if (
        (f.zone_type === "harbor_gates" ||
          f.zone_type === "downtown_core" ||
          f.zone_type === "gallery_storefront") &&
        f.lint_issue_count < 3
      ) {
        featureFiles.push(f.file_path);
      }
    }
    this.bundleStats = {
      totalLint,
      complexPenalty: complexCount * 2,
      greenbeltBoost: Math.min(18, greenbeltFiles * 4.5),
      smogCount,
      featureFiles,
    };
    this.seedTraffic(bundle);
  }

  reset(): void {
    this.clearDisaster();
    if (this.brownoutFiles.size > 0) {
      this.brownoutFiles = new Set();
      this.rebuildCombinedBlackouts();
    }
    this.floatingPopups = [];
    this.vehicles = [];
    this.graph = null;
    this.bottleneckNodes = [];
    this.lastBundle = null;
    this.hudVersion += 1;
    this.emitRender();
  }

  private seedTraffic(bundle: CitySnapshotBundle): void {
    if (!this.graph || bundle.files.length === 0) {
      this.vehicles = [];
      return;
    }

    const preservedService = this.vehicles.filter(
      (v) => v.type === "sweeper" || v.type === "fire_truck" || v.type === "crew",
    );
    const nextVehicles: SimVehicle[] = [...preservedService];

    const byPath = new Map<string, FileMetric>();
    for (const f of bundle.files) byPath.set(f.file_path, f);

    const gates = bundle.files.filter((f) => f.building_archetype === "grand_terminal");
    const vaults = bundle.files.filter(
      (f) => f.building_archetype === "twin_silos" || f.building_archetype === "archive_vault",
    );
    const targets = vaults.length > 0 ? vaults : bundle.files;
    const sources = gates.length > 0 ? gates : bundle.files.slice(0, 4);

    // Spawn A* street-routed request cars along imports or gate -> vault corridors (capped <= 20 for low hardware)
    const maxCars = Math.min(20, Math.max(6, Math.floor(bundle.files.length * 0.55)));
    for (let i = 0; i < maxCars; i++) {
      const imp = bundle.imports.length > 0 ? bundle.imports[i % bundle.imports.length] : null;
      const srcFile = (imp && byPath.get(imp.source_file)) || sources[i % sources.length];
      const dstFile = (imp && byPath.get(imp.target_file)) || targets[(i * 3) % targets.length];
      if (!srcFile || !dstFile) continue;

      const startId = this.graph.fileToNode.get(srcFile.file_path) ?? this.graph.harborNodeIds[0];
      const goalId = this.graph.fileToNode.get(dstFile.file_path) ?? this.graph.nodes[0]?.id;
      if (!startId || !goalId) continue;

      const pathOut = findStreetPath(this.graph, startId, goalId);
      const pathBack = findStreetPath(this.graph, goalId, startId);
      const full = [...pathOut.waypoints, ...pathBack.waypoints.slice(1)];
      if (full.length < 2) continue;

      const startIdx = i % Math.max(1, full.length - 1);
      const srcBase = srcFile.file_path.split("/").pop() ?? srcFile.file_path;
      const dstBase = dstFile.file_path.split("/").pop() ?? dstFile.file_path;
      nextVehicles.push({
        id: `car-${i}`,
        type: "request_car",
        x: full[startIdx].x,
        z: full[startIdx].z,
        prevX: full[startIdx].x,
        prevZ: full[startIdx].z,
        heading: 0,
        waypoints: full,
        wpIdx: (startIdx + 1) % full.length,
        speed: 1.35 + (i % 3) * 0.25,
        loop: true,
        label: `${srcBase} → ${dstBase}`,
        sourceFile: srcFile.file_path,
        targetFile: dstFile.file_path,
        routeFiles: [srcFile.file_path, dstFile.file_path],
      });
    }

    // Spawn roundabout cycle cars on circular imports
    this.cycles.slice(0, 4).forEach((cyc, idx) => {
      const pts: Array<{ x: number; z: number }> = [];
      for (let j = 0; j < cyc.length; j++) {
        const fa = this.graph!.fileToNode.get(cyc[j]);
        const fb = this.graph!.fileToNode.get(cyc[(j + 1) % cyc.length]);
        if (fa && fb) {
          const seg = findStreetPath(this.graph!, fa, fb);
          pts.push(...seg.waypoints);
        }
      }
      if (pts.length >= 2) {
        const cycNames = cyc.map((f) => f.split("/").pop() ?? f).join(" ↔ ");
        nextVehicles.push({
          id: `cycle-${idx}`,
          type: "cycle_car",
          x: pts[0].x,
          z: pts[0].z,
          prevX: pts[0].x,
          prevZ: pts[0].z,
          heading: 0,
          waypoints: pts,
          wpIdx: 1,
          speed: 1.85,
          loop: true,
          label: `Cycle: ${cycNames}`,
          sourceFile: cyc[0],
          targetFile: cyc[1 % cyc.length],
          routeFiles: [...cyc],
        });
      }
    });

    // Spawn cargo ships along Waterfront Supply Docks
    const directDeps = bundle.deps.filter((d) => d.is_direct);
    const dockShips = Math.min(3, Math.max(1, directDeps.length));
    for (let s = 0; s < dockShips; s++) {
      const x0 = 6 + s * 28;
      const x1 = Math.min(134, x0 + 38);
      const zShip = 115 + (s % 2) * 3;
      const pkg = directDeps[s]?.package_name ?? "dependencies";
      nextVehicles.push({
        id: `ship-${s}`,
        type: "cargo_ship",
        x: x0,
        z: zShip,
        prevX: x0,
        prevZ: zShip,
        heading: Math.PI * 0.5,
        waypoints: [
          { x: x0, z: zShip },
          { x: x1, z: zShip },
          { x: x0, z: zShip },
        ],
        wpIdx: 1,
        speed: 0.45,
        loop: true,
        label: `Supply Freight: ${pkg}`,
      });
    }

    this.vehicles = nextVehicles;
  }

  dispatchServiceUnit(
    type: "sweeper" | "fire_truck" | "crew",
    targetFile: FileMetric,
    bundle: CitySnapshotBundle,
  ): void {
    this.ensureGraph(bundle);
    if (!this.graph) return;

    const goalId = this.graph.fileToNode.get(targetFile.file_path) ?? this.graph.nodes[0]?.id;
    const startId =
      this.graph.harborNodeIds[this.nextId % Math.max(1, this.graph.harborNodeIds.length)] ??
      this.graph.nodes[0]?.id;
    if (!startId || !goalId) return;

    const path = findStreetPath(this.graph, startId, goalId);
    const waypoints = [
      ...path.waypoints,
      {
        x: targetFile.layout_x + targetFile.layout_w * 0.5,
        z: targetFile.layout_z + targetFile.layout_d * 0.5,
      },
    ];
    if (waypoints.length < 2) return;

    this.vehicles.push({
      id: `${type}-${this.nextId++}`,
      type,
      x: waypoints[0].x,
      z: waypoints[0].z,
      prevX: waypoints[0].x,
      prevZ: waypoints[0].z,
      heading: 0,
      waypoints,
      wpIdx: 1,
      speed: type === "fire_truck" ? 3.2 : 2.3,
      loop: false,
      targetFile: targetFile.file_path,
    });
    this.emitRender();
  }

  dispatchTraceFlow(
    startFile: string,
    bundle: CitySnapshotBundle,
  ): { vehicleId: string; label: string; routeFiles: string[] } | null {
    this.ensureGraph(bundle);
    if (!this.graph) return null;

    const byPath = new Map(bundle.files.map((f) => [f.file_path, f]));
    const outAdj = new Map<string, string[]>();
    const inAdj = new Map<string, string[]>();
    for (const imp of bundle.imports) {
      if (imp.source_file === imp.target_file) continue;
      if (!outAdj.has(imp.source_file)) outAdj.set(imp.source_file, []);
      if (!inAdj.has(imp.target_file)) inAdj.set(imp.target_file, []);
      outAdj.get(imp.source_file)!.push(imp.target_file);
      inAdj.get(imp.target_file)!.push(imp.source_file);
    }

    const scoreFile = (fp: string): number => {
      const f = byPath.get(fp);
      if (!f) return 0;
      const fanIn = Number(f.condition_flags?.fan_in ?? 0);
      return fanIn * 10 + Math.min(300, f.sloc);
    };

    const routeFiles: string[] = [startFile];
    const visited = new Set<string>([startFile]);
    let cur = startFile;
    for (let hop = 0; hop < 4; hop++) {
      const candidates = (outAdj.get(cur) ?? []).filter((t) => !visited.has(t) && byPath.has(t));
      if (candidates.length === 0) break;
      candidates.sort((a, b) => scoreFile(b) - scoreFile(a));
      const next = candidates[0];
      routeFiles.push(next);
      visited.add(next);
      cur = next;
    }

    // If leaf file has no outgoing edges, prepend up to 2 upstream callers so trace shows a full flow
    if (routeFiles.length < 2) {
      let back = startFile;
      for (let hop = 0; hop < 3; hop++) {
        const callers = (inAdj.get(back) ?? []).filter((s) => !visited.has(s) && byPath.has(s));
        if (callers.length === 0) break;
        callers.sort((a, b) => scoreFile(b) - scoreFile(a));
        const prev = callers[0];
        routeFiles.unshift(prev);
        visited.add(prev);
        back = prev;
      }
    }

    if (routeFiles.length < 2) {
      const fallback = bundle.files.find((f) => f.file_path !== startFile);
      if (!fallback) return null;
      routeFiles.push(fallback.file_path);
    }

    const waypoints: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < routeFiles.length - 1; i++) {
      const na = this.graph.fileToNode.get(routeFiles[i]);
      const nb = this.graph.fileToNode.get(routeFiles[i + 1]);
      if (!na || !nb) continue;
      const seg = findStreetPath(this.graph, na, nb);
      for (const wp of seg.waypoints) {
        const last = waypoints[waypoints.length - 1];
        if (!last || Math.hypot(last.x - wp.x, last.z - wp.z) > 0.05) {
          waypoints.push(wp);
        }
      }
    }
    if (waypoints.length < 2) return null;

    // Loop back cleanly along road graph
    const nEnd = this.graph.fileToNode.get(routeFiles[routeFiles.length - 1]);
    const nStart = this.graph.fileToNode.get(routeFiles[0]);
    if (nEnd && nStart) {
      const back = findStreetPath(this.graph, nEnd, nStart);
      for (const wp of back.waypoints.slice(1)) {
        waypoints.push(wp);
      }
    }

    const firstFile = byPath.get(routeFiles[0]);
    const endpoints = firstFile?.role_signals?.description?.endpoints;
    const epLabel = Array.isArray(endpoints) && endpoints.length > 0 ? String(endpoints[0]) : null;
    const shortChain = routeFiles.map((f) => f.split("/").pop() ?? f).join(" → ");
    const label = epLabel ? `${epLabel} · ${shortChain}` : shortChain;

    this.vehicles = this.vehicles.filter((v) => !v.isExpress);
    const id = `trace-${this.nextId++}`;
    this.vehicles.push({
      id,
      type: "request_car",
      x: waypoints[0].x,
      z: waypoints[0].z,
      prevX: waypoints[0].x,
      prevZ: waypoints[0].z,
      heading: 0,
      waypoints,
      wpIdx: 1,
      speed: 1.75,
      loop: true,
      label,
      sourceFile: routeFiles[0],
      targetFile: routeFiles[routeFiles.length - 1],
      routeFiles,
      isExpress: true,
    });
    this.emitRender();
    return { vehicleId: id, label, routeFiles };
  }

  dispatchDockCargo(
    depName: string,
    dockX: number,
    consumers: readonly FileMetric[],
    bundle: CitySnapshotBundle,
  ): void {
    this.ensureGraph(bundle);
    if (!this.graph || consumers.length === 0) return;

    let startId = this.graph.harborNodeIds[0] ?? this.graph.nodes[0]?.id;
    let bestDist = Infinity;
    for (const hid of this.graph.harborNodeIds) {
      const node = this.graph.nodeById.get(hid);
      if (!node) continue;
      const d = Math.abs(node.x - (dockX + 5));
      if (d < bestDist) {
        bestDist = d;
        startId = hid;
      }
    }
    if (!startId) return;

    for (const targetFile of consumers.slice(0, 4)) {
      const goalId = this.graph.fileToNode.get(targetFile.file_path);
      if (!goalId) continue;
      const path = findStreetPath(this.graph, startId, goalId);
      const waypoints = [
        ...path.waypoints,
        {
          x: targetFile.layout_x + targetFile.layout_w * 0.5,
          z: targetFile.layout_z + targetFile.layout_d * 0.5,
        },
      ];
      if (waypoints.length < 2) continue;
      this.vehicles.push({
        id: `cargo-${this.nextId++}`,
        type: "crew",
        x: waypoints[0].x,
        z: waypoints[0].z,
        prevX: waypoints[0].x,
        prevZ: waypoints[0].z,
        heading: 0,
        waypoints,
        wpIdx: 1,
        speed: 2.2,
        loop: false,
        label: `Cargo from ${depName} → ${targetFile.file_path.split("/").pop()}`,
        targetFile: targetFile.file_path,
      });
    }
    this.spawnFloatingPopup(dockX + 5, 102, `⚓ ${depName} deliveries`, "#fbbf24");
  }

  hasActiveOutageWave(): boolean {
    return this.outageWaveQueue.length > 0;
  }

  triggerPowerOutageWave(
    sourceFile: string,
    impactedNodes: ReadonlyArray<{ file_path: string; hop_distance: number }>,
    greenbeltProtected: ReadonlySet<string>,
    bundle: CitySnapshotBundle,
  ): void {
    const posMap = new Map<string, { x: number; z: number }>();
    for (const f of bundle.files) {
      posMap.set(f.file_path, {
        x: f.layout_x + f.layout_w * 0.5,
        z: f.layout_z + f.layout_d * 0.5,
      });
    }
    this.outageFilePos = posMap;
    this.blackoutFiles = new Set<string>([sourceFile]);
    this.rebuildCombinedBlackouts();

    const byHop = new Map<number, string[]>();
    for (const node of impactedNodes) {
      if (greenbeltProtected.has(node.file_path)) continue;
      const list = byHop.get(node.hop_distance) ?? [];
      list.push(node.file_path);
      byHop.set(node.hop_distance, list);
    }
    this.outageWaveQueue = [...byHop.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([hop, files]) => ({ hop, files }));
    this.outageWaveTicks = 0;

    const totalExpected = 1 + this.outageWaveQueue.reduce((acc, w) => acc + w.files.length, 0);
    this.activeDisaster = {
      kind: "power_outage",
      title: "Cascading Power Outage",
      detail: `Tracing failure ripple from ${sourceFile} (${totalExpected} modules impacted).`,
      targetLabel: sourceFile,
      startedTick: this.tickCount,
      resolved: false,
    };
    const srcPos = posMap.get(sourceFile);
    if (srcPos) {
      this.spawnFloatingPopup(srcPos.x, srcPos.z, "⚡ Origin", "#f43f5e", false);
    }
    this.hudVersion += 1;
    this.emitRender();
  }

  private advanceOutageWave(): void {
    if (this.outageWaveQueue.length === 0) return;
    this.outageWaveTicks += 1;
    if (this.outageWaveTicks % 3 !== 0) return;
    const wave = this.outageWaveQueue.shift();
    if (!wave) return;
    const next = new Set(this.blackoutFiles);
    for (const fp of wave.files) {
      next.add(fp);
    }
    this.blackoutFiles = next;
    this.rebuildCombinedBlackouts();
    const firstPos = this.outageFilePos.get(wave.files[0]);
    if (firstPos) {
      this.spawnFloatingPopup(
        firstPos.x,
        firstPos.z,
        `⚡ Hop ${wave.hop} (${wave.files.length})`,
        "#fb7185",
        false,
      );
    }
    if (this.activeDisaster?.kind === "power_outage") {
      this.activeDisaster = {
        ...this.activeDisaster,
        detail: `${this.blackoutFiles.size} modules blacked out from ${this.activeDisaster.targetLabel}.`,
      };
    }
    this.hudVersion += 1;
  }

  getVehicleById(id: string): SimVehicleRender | null {
    return this.vehicles.find((v) => v.id === id) ?? null;
  }

  triggerPowerOutage(
    sourceFile: string,
    impactedFiles: string[],
    greenbeltProtected: Set<string>,
  ): void {
    const next = new Set<string>([sourceFile]);
    for (const fp of impactedFiles) {
      if (!greenbeltProtected.has(fp)) {
        next.add(fp);
      }
    }
    this.blackoutFiles = next;
    this.rebuildCombinedBlackouts();
    this.activeDisaster = {
      kind: "power_outage",
      title: "Cascading Power Outage",
      detail: `${this.blackoutFiles.size} modules blacked out from ${sourceFile} (Greenbelt-shielded blocks contained spread).`,
      targetLabel: sourceFile,
      startedTick: this.tickCount,
      resolved: false,
    };
    this.hudVersion += 1;
    this.emitRender();
  }

  triggerBusFactorVacation(authorLabel: string, affectedFiles: string[]): void {
    this.blackoutFiles = new Set(affectedFiles);
    this.rebuildCombinedBlackouts();
    this.activeDisaster = {
      kind: "bus_factor_vacation",
      title: `Bus Factor Vacation: ${authorLabel}`,
      detail: `${affectedFiles.length} sole-maintainer modules went dark with warning sirens.`,
      targetLabel: authorLabel,
      startedTick: this.tickCount,
      resolved: affectedFiles.length === 0,
    };
    this.hudVersion += 1;
    this.emitRender();
  }

  triggerCrunchStorm(bundle: CitySnapshotBundle): void {
    const nextFires = new Set<string>();
    const hot = [...bundle.files]
      .filter((f) => f.building_archetype !== "park_stadium")
      .sort((a, b) => b.hotspot_score - a.hotspot_score)
      .slice(0, 6);
    const greenbeltDistricts = new Set(
      bundle.files
        .filter((f) => f.building_archetype === "park_stadium")
        .map((f) => f.district_path),
    );
    for (const f of hot) {
      if (!greenbeltDistricts.has(f.district_path) || nextFires.size < 2) {
        nextFires.add(f.file_path);
        this.dispatchServiceUnit("fire_truck", f, bundle);
      }
    }
    this.fireFiles = nextFires;
    this.activeDisaster = {
      kind: "crunch_storm",
      title: "Release Crunch Storm",
      detail: `${this.fireFiles.size} untested hotspot towers ignited! Fire trucks dispatched.`,
      targetLabel: hot[0]?.file_path ?? "Hotspots",
      startedTick: this.tickCount,
      resolved: this.fireFiles.size === 0,
    };
    this.hudVersion += 1;
    this.emitRender();
  }

  triggerSupplyDockStorm(depName: string, bundle: CitySnapshotBundle): void {
    const harborAndVault = bundle.files
      .filter(
        (f) =>
          f.zone_type === "harbor_gates" ||
          f.zone_type === "vaults_reservoir" ||
          f.zone_type === "industrial_quarter",
      )
      .slice(0, 6);
    this.blackoutFiles = new Set(harborAndVault.map((f) => f.file_path));
    this.rebuildCombinedBlackouts();
    this.activeDisaster = {
      kind: "supply_dock_storm",
      title: `Supply Dock Storm: ${depName}`,
      detail: `Waterfront dependency disruption rippling into ${this.blackoutFiles.size} importing modules.`,
      targetLabel: depName,
      startedTick: this.tickCount,
      resolved: false,
    };
    this.hudVersion += 1;
    this.emitRender();
  }

  clearDisaster(): void {
    const hadFire = this.fireFiles.size > 0;
    const hadBlackout = this.blackoutFiles.size > 0;
    const hadDisaster = this.activeDisaster !== null;
    this.outageWaveQueue = [];
    this.outageWaveTicks = 0;
    if (hadFire) {
      this.fireFiles = new Set();
    }
    if (hadBlackout) {
      this.blackoutFiles = new Set();
      this.rebuildCombinedBlackouts();
    }
    this.activeDisaster = null;
    if (hadFire || hadBlackout || hadDisaster) {
      this.hudVersion += 1;
      this.emitRender();
    }
  }

  clearFloatingPopups(): void {
    if (this.floatingPopups.length > 0) {
      this.floatingPopups = [];
      this.emitRender();
    }
  }

  private advanceVehicles(): void {
    this.lastAdvanceMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const nodeLoad = new Map<string, number>();
    if (this.bottleneckNodes.length > 0) {
      for (const v of this.vehicles) {
        if (v.type === "cargo_ship") continue;
        for (const n of this.bottleneckNodes) {
          if (Math.hypot(v.x - n.x, v.z - n.z) < 4.5) {
            nodeLoad.set(n.id, (nodeLoad.get(n.id) ?? 0) + 1);
          }
        }
      }
    }

    const remainingVehicles: SimVehicle[] = [];
    for (const v of this.vehicles) {
      v.prevX = v.x;
      v.prevZ = v.z;
      const tgt = v.waypoints[v.wpIdx];
      if (!tgt) continue;

      let localSpeed = v.speed;
      let isJammed = false;
      if (this.bottleneckNodes.length > 0 && v.type !== "cargo_ship" && v.type !== "fire_truck") {
        for (const n of this.bottleneckNodes) {
          if (Math.hypot(v.x - n.x, v.z - n.z) < 5.5) {
            const load = nodeLoad.get(n.id) ?? 1;
            if (load >= 2 || n.bottleneckWeight >= 1.4) {
              localSpeed *= 0.35;
              isJammed = true;
              break;
            }
          }
        }
      }
      v.jammed = isJammed;

      const dx = tgt.x - v.x;
      const dz = tgt.z - v.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= localSpeed) {
        v.x = tgt.x;
        v.z = tgt.z;
        if (v.wpIdx + 1 < v.waypoints.length) {
          v.wpIdx += 1;
          remainingVehicles.push(v);
        } else if (v.loop) {
          v.wpIdx = 0;
          remainingVehicles.push(v);
        } else if (v.type === "fire_truck" && v.targetFile && this.fireFiles.has(v.targetFile)) {
          const next = new Set(this.fireFiles);
          next.delete(v.targetFile);
          this.fireFiles = next;
          this.hudVersion += 1;
          this.spawnFloatingPopup(v.x, v.z, "🔥 Fire Contained", "#4ade80", false);
          if (this.fireFiles.size === 0 && this.activeDisaster?.kind === "crunch_storm") {
            this.activeDisaster = { ...this.activeDisaster, resolved: true };
          }
        }
      } else {
        v.x += (dx / dist) * localSpeed;
        v.z += (dz / dist) * localSpeed;
        v.heading = Math.atan2(dx, dz);
        remainingVehicles.push(v);
      }
    }
    this.vehicles = remainingVehicles;
  }

  /** Advance ambient traffic without building a full snapshot or bumping HUD state. */
  stepAmbient(bundle: CitySnapshotBundle): void {
    this.ensureGraph(bundle);
    if (this.floatingPopups.length > 0) {
      this.floatingPopups = this.floatingPopups
        .map((p) => ({ ...p, progress: p.progress + 0.055 }))
        .filter((p) => p.progress < 1);
    }
    this.advanceOutageWave();
    this.advanceVehicles();
    this.emitRender();
  }

  step(bundle: CitySnapshotBundle): SimStateSnapshot {
    this.ensureGraph(bundle);

    if (this.speed > 0) {
      this.tickCount += 1;
      this.sprintTicks += 1;
      this.advanceOutageWave();

      // Advance floating popups
      this.floatingPopups = this.floatingPopups
        .map((p) => ({ ...p, progress: p.progress + 0.055 }))
        .filter((p) => p.progress < 1);

      const { totalLint, complexPenalty, greenbeltBoost, smogCount, featureFiles } =
        this.bundleStats;
      let healthyFeatures = 0;
      for (const fp of featureFiles) {
        if (!this.blackoutFiles.has(fp) && !this.fireFiles.has(fp)) healthyFeatures++;
      }
      const firePenalty = this.fireFiles.size * 5;
      const income = Math.max(15, 22 + healthyFeatures * 4);
      const upkeep = Math.round(
        totalLint * 0.65 + complexPenalty + firePenalty + this.cycles.length * 4,
      );
      this.incomePerSprint = income;
      this.upkeepPerSprint = upkeep;

      if (this.sprintTicks >= TICKS_PER_SPRINT) {
        this.sprintTicks = 0;
        this.sprintNumber += 1;
        this.velocityTreasury = Math.max(0, this.velocityTreasury + (income - upkeep));
      }

      this.advanceVehicles();

      const jammedCount = this.vehicles.filter((v) => v.jammed).length;
      const targetHappiness = Math.max(
        18,
        Math.min(
          99,
          76 +
            greenbeltBoost -
            smogCount * 2.5 -
            jammedCount * 1.4 -
            this.fireFiles.size * 6 -
            this.blackoutFiles.size * 3.5 -
            this.cycles.length * 3,
        ),
      );
      this.happiness = Math.round((this.happiness * 0.85 + targetHappiness * 0.15) * 10) / 10;

      // Brownouts when overloaded hubs push happiness below 52
      const nextBrownouts = this.happiness < 54 ? (this.graph?.bottleneckFilePaths ?? null) : null;
      const nextSize = nextBrownouts ? nextBrownouts.size : 0;
      let brownoutChanged = nextSize !== this.brownoutFiles.size;
      if (!brownoutChanged && nextBrownouts) {
        for (const fp of nextBrownouts) {
          if (!this.brownoutFiles.has(fp)) {
            brownoutChanged = true;
            break;
          }
        }
      }
      if (brownoutChanged) {
        this.brownoutFiles = nextBrownouts ? new Set(nextBrownouts) : new Set();
        this.rebuildCombinedBlackouts();
      }

      const nextLevel = computeCityMilestone(
        bundle.snapshot.health_score,
        bundle.files.length,
        this.happiness,
      );
      if (MILESTONE_RANK.indexOf(nextLevel) > MILESTONE_RANK.indexOf(this.cityLevel)) {
        this.milestoneEvent = nextLevel;
      }
      this.cityLevel = nextLevel;
      this.hudVersion += 1;
      this.emitRender();
    }

    return this.getSnapshot();
  }

  getFollowedVehicle(preferredId: string | null): SimVehicleRender | null {
    if (this.vehicles.length === 0) return null;
    if (preferredId && preferredId !== "auto") {
      const exact = this.vehicles.find((v) => v.id === preferredId);
      if (exact) return exact;
    }
    const car = this.vehicles.find((v) => v.type !== "cargo_ship");
    return car ?? this.vehicles[0] ?? null;
  }

  getSnapshot(): SimStateSnapshot {
    return {
      tick: this.tickCount,
      speed: this.speed,
      sprintNumber: this.sprintNumber,
      sprintProgress: this.sprintTicks / TICKS_PER_SPRINT,
      velocityTreasury: this.velocityTreasury,
      incomePerSprint: this.incomePerSprint,
      upkeepPerSprint: this.upkeepPerSprint,
      happiness: Math.round(this.happiness),
      cityLevel: this.cityLevel,
      jammedCount: this.vehicles.filter((v) => v.jammed).length,
      cycleCount: this.cycles.length,
      vehicles: this.vehicles.map((v) => ({
        id: v.id,
        type: v.type,
        x: v.x,
        z: v.z,
        prevX: v.prevX,
        prevZ: v.prevZ,
        heading: v.heading,
        jammed: v.jammed,
        label: v.label,
        sourceFile: v.sourceFile,
        targetFile: v.targetFile,
        routeFiles: v.routeFiles,
        isExpress: v.isExpress,
      })),
      fireFiles: this.fireFiles,
      blackoutFiles: this.combinedBlackoutFiles,
      activeDisaster: this.activeDisaster,
      floatingPopups: [...this.floatingPopups],
      milestoneEvent: this.milestoneEvent,
    };
  }
}
