import type {
  BlastRadiusResult,
  BuildingArchetype,
  CochangePair,
  DataMapMode,
  ExternalDep,
  FileImport,
  FileMetric,
  ZoneType,
} from "../types/city";

export interface ShadePalette {
  roof: string;
  left: string;
  right: string;
  accent: string;
}

export interface ZoneStyle {
  border: string;
  ground: string;
}

export type VehicleKind =
  "request_car" | "cycle_car" | "sweeper" | "fire_truck" | "crew" | "cargo_ship";

export function hashFilePath(path: string): number {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildingVariantIndex(filePath: string, variants = 3): number {
  return hashFilePath(filePath) % Math.max(1, variants);
}

export function isAnalyticalDataMap(dataMap: DataMapMode): boolean {
  return dataMap !== "living";
}

export const ZONE_PALETTES: Record<ZoneType, ZoneStyle> = {
  harbor_gates: { border: "#3b82f6", ground: "#6d9a5b" },
  downtown_core: { border: "#d97706", ground: "#689557" },
  vaults_reservoir: { border: "#7c3aed", ground: "#6a9559" },
  industrial_quarter: { border: "#ea580c", ground: "#7c8860" },
  gallery_storefront: { border: "#db2777", ground: "#72a05e" },
  civic_utilities: { border: "#0d9488", ground: "#6c9b5c" },
  greenbelt_parks: { border: "#16a34a", ground: "#528f47" },
  supply_docks: { border: "#2563eb", ground: "#788d6e" },
};

const LIVING_ARCHETYPE_VARIANTS: Record<BuildingArchetype, ShadePalette[]> = {
  grand_terminal: [
    { roof: "#8bb4cf", left: "#95a3b3", right: "#637080", accent: "#fef08a" },
    { roof: "#96bfd4", left: "#b6afa2", right: "#847c70", accent: "#fde68a" },
    { roof: "#7fa8c4", left: "#8897a8", right: "#556474", accent: "#fef9c3" },
  ],
  city_hall: [
    { roof: "#67a68e", left: "#e2d8c5", right: "#b3a58f", accent: "#f6d465" },
    { roof: "#70ad94", left: "#dbd2c4", right: "#a99e8f", accent: "#fde047" },
    { roof: "#5b9780", left: "#e6dccb", right: "#baa991", accent: "#f5c451" },
  ],
  archive_vault: [
    { roof: "#76808d", left: "#d2cabd", right: "#9c9384", accent: "#e2e8f0" },
    { roof: "#8d6b57", left: "#cfc5b4", right: "#9a8e7c", accent: "#f1f5f9" },
    { roof: "#6a7582", left: "#c4c9cf", right: "#8b929b", accent: "#e2e8f0" },
  ],
  twin_silos: [
    { roof: "#dde3ea", left: "#bfc8d2", right: "#8c97a4", accent: "#93c5fd" },
    { roof: "#d4cec2", left: "#c8c0b3", right: "#958d80", accent: "#cbd5e1" },
    { roof: "#cbd5e1", left: "#aeb8c4", right: "#798594", accent: "#bfdbfe" },
  ],
  factory: [
    { roof: "#7b828b", left: "#a85c47", right: "#743b2b", accent: "#fb923c" },
    { roof: "#717982", left: "#b57d52", right: "#7f5333", accent: "#fdba74" },
    { roof: "#6d747d", left: "#8d6356", right: "#5f3f36", accent: "#f59e0b" },
  ],
  office_tower: [
    { roof: "#94a3b8", left: "#587d9c", right: "#36546e", accent: "#cbd5e1" },
    { roof: "#cbd5e1", left: "#a4aeb9", right: "#6f7b89", accent: "#e2e8f0" },
    { roof: "#8d9aa8", left: "#4e677d", right: "#2f4356", accent: "#bae6fd" },
  ],
  glass_pavilion: [
    { roof: "#5da05a", left: "#6da2ba", right: "#467085", accent: "#e2e8f0" },
    { roof: "#66a961", left: "#79adc2", right: "#4f7c91", accent: "#f1f5f9" },
    { roof: "#579855", left: "#6193aa", right: "#3d6578", accent: "#d1fae5" },
  ],
  watchtower: [
    { roof: "#758290", left: "#9ea7b1", right: "#6a7480", accent: "#5eead4" },
    { roof: "#6b7987", left: "#a9a399", right: "#756f66", accent: "#99f6e4" },
    { roof: "#7c8896", left: "#919ba7", right: "#5f6975", accent: "#7dd3fc" },
  ],
  civic_kiosk: [
    { roof: "#b36247", left: "#d2c1ab", right: "#9c8b75", accent: "#f8fafc" },
    { roof: "#6c7988", left: "#c8bca8", right: "#928673", accent: "#f1f5f9" },
    { roof: "#8c6954", left: "#c49678", right: "#8f654b", accent: "#fef3c7" },
  ],
  park_stadium: [
    { roof: "#5da44c", left: "#559845", right: "#3b6e30", accent: "#e5dec9" },
    { roof: "#64ac52", left: "#5b9e4b", right: "#407535", accent: "#dfd7c0" },
    { roof: "#569c47", left: "#4f9040", right: "#37682d", accent: "#ece5d3" },
  ],
};

const LANGUAGE_PALETTES: Record<string, ShadePalette> = {
  python: { roof: "#60a5fa", left: "#2563eb", right: "#1e3a8a", accent: "#fde047" },
  typescript: { roof: "#fde047", left: "#eab308", right: "#854d0e", accent: "#fef9c3" },
  javascript: { roof: "#fcd34d", left: "#d97706", right: "#78350f", accent: "#fef3c7" },
  rust: { roof: "#fdba74", left: "#ea580c", right: "#7c2d12", accent: "#ffedd5" },
  go: { roof: "#67e8f9", left: "#06b6d4", right: "#155e75", accent: "#cffafe" },
  other: { roof: "#cbd5e1", left: "#64748b", right: "#334155", accent: "#f1f5f9" },
};

function buildingPaletteForVariant(archetype: BuildingArchetype, variantIdx: number): ShadePalette {
  const variants = LIVING_ARCHETYPE_VARIANTS[archetype] ?? LIVING_ARCHETYPE_VARIANTS.office_tower;
  return variants[((variantIdx % variants.length) + variants.length) % variants.length];
}

export interface DataMapContext {
  exploredFiles?: ReadonlySet<string>;
  trafficLoadByFile?: ReadonlyMap<string, number>;
}

const ARCHITECTURE_ZONE_PALETTES: Record<ZoneType, ShadePalette> = {
  harbor_gates: { roof: "#7dd3fc", left: "#0284c7", right: "#075985", accent: "#e0f2fe" },
  downtown_core: { roof: "#fde047", left: "#d97706", right: "#92400e", accent: "#fef9c3" },
  vaults_reservoir: { roof: "#a5b4fc", left: "#4f46e5", right: "#312e81", accent: "#e0e7ff" },
  industrial_quarter: { roof: "#fdba74", left: "#ea580c", right: "#9a3412", accent: "#ffedd5" },
  gallery_storefront: { roof: "#67e8f9", left: "#0891b2", right: "#155e75", accent: "#cffafe" },
  civic_utilities: { roof: "#cbd5e1", left: "#64748b", right: "#334155", accent: "#f1f5f9" },
  greenbelt_parks: { roof: "#86efac", left: "#16a34a", right: "#14532d", accent: "#dcfce7" },
  supply_docks: { roof: "#fbbf24", left: "#b45309", right: "#78350f", accent: "#fef3c7" },
};

export function computeFileTrafficLoadMap(
  files: readonly FileMetric[],
  imports: readonly FileImport[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const imp of imports) {
    counts.set(imp.source_file, (counts.get(imp.source_file) ?? 0) + 1);
    counts.set(imp.target_file, (counts.get(imp.target_file) ?? 0) + 1);
  }
  let maxDegree = 1;
  for (const f of files) {
    const fallbackIn = Number(f.condition_flags?.fan_in ?? 0);
    const deg = Math.max(counts.get(f.file_path) ?? 0, fallbackIn);
    if (deg > maxDegree) maxDegree = deg;
  }
  const normalized = new Map<string, number>();
  for (const f of files) {
    const fallbackIn = Number(f.condition_flags?.fan_in ?? 0);
    const deg = Math.max(counts.get(f.file_path) ?? 0, fallbackIn);
    normalized.set(f.file_path, Math.min(1, deg / maxDegree));
  }
  return normalized;
}

export function buildingPalette(
  file: FileMetric,
  dataMap: DataMapMode,
  ctx?: DataMapContext,
): ShadePalette {
  if (dataMap === "living") {
    return buildingPaletteForVariant(
      file.building_archetype,
      buildingVariantIndex(file.file_path, 3),
    );
  }
  if (dataMap === "architecture") {
    return ARCHITECTURE_ZONE_PALETTES[file.zone_type] ?? ARCHITECTURE_ZONE_PALETTES.civic_utilities;
  }
  if (dataMap === "explored") {
    const visited = ctx?.exploredFiles?.has(file.file_path) ?? false;
    return visited
      ? { roof: "#5eead4", left: "#14b8a6", right: "#0f766e", accent: "#ccfbf1" }
      : { roof: "#64748b", left: "#334155", right: "#1e293b", accent: "#94a3b8" };
  }
  if (dataMap === "traffic") {
    const load = ctx?.trafficLoadByFile?.get(file.file_path) ?? 0;
    if (load >= 0.7) {
      return { roof: "#fca5a5", left: "#ef4444", right: "#991b1b", accent: "#fef2f2" };
    }
    if (load >= 0.4) {
      return { roof: "#fde047", left: "#f59e0b", right: "#b45309", accent: "#fef9c3" };
    }
    if (load >= 0.15) {
      return { roof: "#6ee7b7", left: "#10b981", right: "#065f46", accent: "#d1fae5" };
    }
    return { roof: "#94a3b8", left: "#64748b", right: "#334155", accent: "#cbd5e1" };
  }
  if (dataMap === "languages") {
    return LANGUAGE_PALETTES[file.language] ?? LANGUAGE_PALETTES.other;
  }
  if (dataMap === "hotspots") {
    if (file.hotspot_score >= 16) {
      return { roof: "#fca5a5", left: "#ef4444", right: "#991b1b", accent: "#fef2f2" };
    }
    if (file.hotspot_score >= 6) {
      return { roof: "#fdba74", left: "#f97316", right: "#9a3412", accent: "#fff7ed" };
    }
    if (file.hotspot_score >= 1.5) {
      return { roof: "#fde68a", left: "#eab308", right: "#854d0e", accent: "#fefce8" };
    }
    return { roof: "#cbd5e1", left: "#94a3b8", right: "#64748b", accent: "#e2e8f0" };
  }
  if (dataMap === "pollution") {
    const debt = file.lint_issue_count + (file.format_drift ? 2 : 0);
    if (debt >= 5) {
      return { roof: "#e879f9", left: "#a855f7", right: "#581c87", accent: "#fae8ff" };
    }
    if (debt >= 1) {
      return { roof: "#fcd34d", left: "#d97706", right: "#78350f", accent: "#fef3c7" };
    }
    return { roof: "#6ee7b7", left: "#10b981", right: "#065f46", accent: "#d1fae5" };
  }
  if (dataMap === "bus_factor") {
    if (file.distinct_authors_90d <= 1) {
      return file.condition_flags?.lone_keeper
        ? { roof: "#fda4af", left: "#e11d48", right: "#881337", accent: "#ffe4e6" }
        : { roof: "#fde047", left: "#ca8a04", right: "#713f12", accent: "#fef9c3" };
    }
    if (file.distinct_authors_90d === 2) {
      return { roof: "#93c5fd", left: "#3b82f6", right: "#1e3a8a", accent: "#dbeafe" };
    }
    return { roof: "#5eead4", left: "#0d9488", right: "#134e4a", accent: "#ccfbf1" };
  }
  return file.format_drift
    ? { roof: "#f0abfc", left: "#c026d3", right: "#701a75", accent: "#fdf4ff" }
    : { roof: "#7dd3fc", left: "#0284c7", right: "#0c4a6e", accent: "#e0f2fe" };
}

export function computeBuildingHeight(file: FileMetric): number {
  if (file.building_archetype === "park_stadium") return 6;
  const slocFactor = Math.log2(Math.max(8, file.sloc)) * 4.2;
  const compFactor = Math.min(26, file.max_complexity * 2.1);
  const symbolFactor = Math.min(12, file.symbol_count * 0.9);
  const roleBoost =
    file.building_archetype === "city_hall"
      ? 14
      : file.building_archetype === "grand_terminal"
        ? 8
        : 0;
  return Math.max(12, Math.min(86, slocFactor + compFactor + symbolFactor + roleBoost));
}

const COMMUTER_CAR_SWATCHES = ["#e2e8f0", "#cbd5e1", "#dc2626", "#2563eb", "#f59e0b", "#475569"];

function commuterCarColor(id: string): string {
  return COMMUTER_CAR_SWATCHES[hashFilePath(id) % COMMUTER_CAR_SWATCHES.length];
}

function vehicleColor(type: VehicleKind, jammed = false, flashPhase = false): string {
  if (jammed) return "#ef4444";
  if (type === "fire_truck") return flashPhase ? "#fef08a" : "#f43f5e";
  if (type === "sweeper") return "#22c55e";
  if (type === "crew") return "#fb923c";
  if (type === "cycle_car") return "#e879f9";
  if (type === "cargo_ship") return "#d97706";
  return "#e2e8f0";
}

export function isAmbientVehicle(type: VehicleKind): boolean {
  return type === "request_car" || type === "cycle_car" || type === "cargo_ship";
}

export function interpolateVehiclePosition(
  v: { x: number; z: number; prevX?: number; prevZ?: number; heading: number; type: VehicleKind },
  alpha = 1,
): { x: number; z: number } {
  const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  const px = v.prevX ?? v.x;
  const pz = v.prevZ ?? v.z;
  let x = px + (v.x - px) * t;
  let z = pz + (v.z - pz) * t;
  // Right-hand street lane offset perpendicular to heading (+fx=sin(h), +fz=cos(h))
  if (v.type !== "cargo_ship") {
    const laneOffset = 0.42;
    x += -Math.cos(v.heading) * laneOffset;
    z += Math.sin(v.heading) * laneOffset;
  }
  return { x, z };
}

export function resolveVehicleColor(
  v: { id: string; type: VehicleKind; jammed?: boolean },
  flashPhase = false,
): string {
  if (v.type === "request_car" && !v.jammed) return commuterCarColor(v.id);
  return vehicleColor(v.type, v.jammed, flashPhase);
}

export function buildImpactedHopMap(blastRadius: BlastRadiusResult | null): Map<string, number> {
  const map = new Map<string, number>();
  if (blastRadius) {
    for (const node of blastRadius.impacted_files) {
      map.set(node.file_path, node.hop_distance);
    }
  }
  return map;
}

export type ConnectionRole = "selected" | "caller" | "dependency" | "transitive";

export function buildConnectionRoleMap(
  selectedFile: string | null,
  imports: readonly FileImport[],
  blastRadius: BlastRadiusResult | null,
): Map<string, ConnectionRole> {
  const map = new Map<string, ConnectionRole>();
  if (!selectedFile) return map;
  map.set(selectedFile, "selected");
  for (const imp of imports) {
    if (imp.target_file === selectedFile && imp.source_file !== selectedFile) {
      map.set(imp.source_file, "caller");
    } else if (imp.source_file === selectedFile && imp.target_file !== selectedFile) {
      if (!map.has(imp.target_file)) {
        map.set(imp.target_file, "dependency");
      }
    }
  }
  if (blastRadius) {
    for (const node of blastRadius.impacted_files) {
      if (!map.has(node.file_path)) {
        map.set(node.file_path, node.hop_distance <= 1 ? "caller" : "transitive");
      }
    }
  }
  return map;
}

export function buildDockConsumerSet(
  selectedDock: ExternalDep | null,
  files: readonly FileMetric[],
): Set<string> {
  const out = new Set<string>();
  if (!selectedDock) return out;
  const target = selectedDock.package_name.toLowerCase().replace(/-/g, "_");
  for (const f of files) {
    const desc = f.role_signals?.description;
    const pkgs = desc?.external_packages;
    if (
      Array.isArray(pkgs) &&
      pkgs.some((p) => String(p).toLowerCase().replace(/-/g, "_") === target)
    ) {
      out.add(f.file_path);
    }
  }
  return out;
}

export function selectFaultLines(
  cochanges: CochangePair[],
  selectedFile: string | null,
  blastRadius: BlastRadiusResult | null,
): CochangePair[] {
  if (blastRadius?.fault_lines?.length) return blastRadius.fault_lines;
  if (selectedFile) {
    return cochanges.filter((c) => c.file_a === selectedFile || c.file_b === selectedFile);
  }
  return [];
}

export type CanvasCursorDragIntent = "pan" | "panning" | "orbit" | "orbiting" | null;

export function canvasCursorClass(
  activeTool: string,
  hasHover: boolean,
  yawRotateMode = false,
  cameraDragIntent: CanvasCursorDragIntent = null,
): string {
  if (yawRotateMode) return "cursor-ew-resize";
  if (cameraDragIntent === "panning" || cameraDragIntent === "orbiting") {
    return "cursor-grabbing";
  }
  if (cameraDragIntent === "pan" || cameraDragIntent === "orbit") {
    return "cursor-grab active:cursor-grabbing";
  }
  if (activeTool !== "inspect") return "cursor-crosshair";
  return hasHover ? "cursor-pointer" : "cursor-default";
}
