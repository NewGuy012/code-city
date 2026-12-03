import type { MapLens } from "./types";

export interface HashViewState {
  repoSlug: string | null;
  lineId: string | null;
  stopNumber: number | null;
  blastFile: string | null;
  lens: MapLens;
}

const VALID_LENSES = new Set<MapLens>(["flow", "hotspots", "bus_factor", "tests"]);

export function parseHashState(rawHash: string): HashViewState {
  const cleaned = rawHash.replace(/^#+\??/, "");
  if (!cleaned) {
    return {
      repoSlug: null,
      lineId: null,
      stopNumber: null,
      blastFile: null,
      lens: "flow",
    };
  }

  const params = new URLSearchParams(cleaned);
  const rawRepo = params.get("repo")?.trim() ?? "";
  const repoSlug = /^[^/\s]+\/[^/\s]+$/.test(rawRepo) ? rawRepo : null;

  const rawLine = params.get("line")?.trim() ?? "";
  const lineId = rawLine || null;

  const rawStop = params.get("stop");
  let stopNumber: number | null = null;
  if (rawStop !== null && /^\d+$/.test(rawStop.trim())) {
    const n = Number(rawStop.trim());
    if (Number.isInteger(n) && n >= 1) stopNumber = n;
  }

  const rawBlast = params.get("blast")?.trim() ?? "";
  const blastFile = rawBlast || null;

  const rawLens = params.get("lens")?.trim() ?? "flow";
  const lens: MapLens = VALID_LENSES.has(rawLens as MapLens) ? (rawLens as MapLens) : "flow";

  return {
    repoSlug,
    lineId,
    stopNumber,
    blastFile,
    lens,
  };
}

export function serializeHashState(state: HashViewState): string {
  const params = new URLSearchParams();
  if (state.repoSlug) {
    params.set("repo", state.repoSlug);
  }
  if (state.lineId) {
    params.set("line", state.lineId);
    if (state.stopNumber && state.stopNumber >= 1) {
      params.set("stop", String(state.stopNumber));
    }
  }
  if (state.blastFile) {
    params.set("blast", state.blastFile);
  }
  if (state.lens !== "flow") {
    params.set("lens", state.lens);
  }
  const encoded = params.toString();
  return encoded ? `#${encoded}` : "";
}
