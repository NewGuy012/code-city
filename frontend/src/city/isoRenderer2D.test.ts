import { describe, expect, test } from "bun:test";
import { computeHudMetrics, getHudShellStyle } from "../components/hudPopover";
import type { BuildingArchetype, FileMetric } from "../types/city";
import {
  DEFAULT_PITCH,
  DEFAULT_YAW,
  MAX_PITCH,
  MIN_PITCH,
  WORLD_CENTER_X,
  WORLD_CENTER_Z,
  cameraStore,
  computeMousePitch,
  computeMouseYaw,
  computeRelativePanTarget,
  resolveCanvasDragMode,
  resolveCursorIntent,
} from "./cameraStore";
import {
  ZONE_PALETTES,
  buildConnectionRoleMap,
  buildDockConsumerSet,
  buildingPalette,
  canvasCursorClass,
  computeFileTrafficLoadMap,
  interpolateVehiclePosition,
  isAnalyticalDataMap,
  selectFaultLines,
} from "./cityTheme";
import {
  computeBlockPartTransform,
  getBlockPartsForFile,
  getPrimitiveGeometry,
  isSharedPrimitive,
  lotOrientation,
} from "./geometries3D";
import {
  cameraFromTarget,
  renderStaticCityLayer,
  screenToWorldGround,
  worldToIso,
  worldToScreen,
} from "./isoRenderer2D";
import { deriveStreetLinesAndPlazas } from "./streetGrid";

describe("isoRenderer2D projection", () => {
  test("worldToScreen and screenToWorldGround invert cleanly across compass rotations and pitches", () => {
    for (let step = 0; step < 4; step++) {
      const yaw = DEFAULT_YAW + step * (Math.PI / 2) + (step === 0 ? 0 : 0.22);
      for (const pitch of [15, 35, 65, 82]) {
        const cam = cameraFromTarget(55, 61, 1.4, yaw, pitch);
        const screen = worldToScreen(93, 27, 0, 1440, 900, cam);
        const back = screenToWorldGround(screen.x, screen.y, 1440, 900, cam);
        expect(Math.abs(back.x - 93)).toBeLessThan(1e-5);
        expect(Math.abs(back.z - 27)).toBeLessThan(1e-5);
      }
    }
  });

  test("worldToIso centers city midpoint at origin", () => {
    const mid = worldToIso(70, 52, 0);
    expect(mid.x).toBe(0);
    expect(mid.y).toBe(0);
  });

  test("cameraStore compass rotation, resetOrientation, and presets update unified camera state", () => {
    cameraStore.setState({
      yaw: DEFAULT_YAW,
      pitch: DEFAULT_PITCH,
      zoom: 1.0,
      targetX: WORLD_CENTER_X,
      targetZ: WORLD_CENTER_Z,
    });
    expect(cameraStore.getCompassLabel()).toBe("N");
    cameraStore.rotateCompass(1);
    expect(cameraStore.getCompassLabel()).toBe("E");

    cameraStore.applyPreset(3);
    expect(cameraStore.getState().pitch).toBe(14);
    expect(cameraStore.getState().zoom).toBeGreaterThan(2);

    // resetOrientation restores default yaw/pitch without resetting target
    cameraStore.setState({ yaw: 0.1, pitch: 72, targetX: 90, targetZ: 40 });
    cameraStore.resetOrientation();
    expect(Math.abs(cameraStore.getState().yaw - DEFAULT_YAW)).toBeLessThan(1e-6);
    expect(cameraStore.getState().pitch).toBe(DEFAULT_PITCH);
    expect(cameraStore.getState().targetX).toBe(90);
    expect(cameraStore.getState().targetZ).toBe(40);
  });

  test("cameraStore.panRelative aligns pan direction with camera yaw", () => {
    cameraStore.setState({
      targetX: WORLD_CENTER_X,
      targetZ: WORLD_CENTER_Z,
      yaw: DEFAULT_YAW + Math.PI / 2,
    });
    cameraStore.panRelative(10, 0);
    const afterYaw90Right = cameraStore.getState();

    cameraStore.setState({
      targetX: WORLD_CENTER_X,
      targetZ: WORLD_CENTER_Z,
      yaw: DEFAULT_YAW,
    });
    cameraStore.panRelative(0, 10);
    const afterDefaultFwd = cameraStore.getState();

    expect(Math.abs(afterYaw90Right.targetX - afterDefaultFwd.targetX)).toBeLessThan(1e-6);
    expect(Math.abs(afterYaw90Right.targetZ - afterDefaultFwd.targetZ)).toBeLessThan(1e-6);
  });

  test("computeMouseYaw, computeMousePitch, and canvasCursorClass support mouse rotation", () => {
    const rightDragYaw = computeMouseYaw(DEFAULT_YAW, 160, 640);
    expect(Math.abs(rightDragYaw - (DEFAULT_YAW - Math.PI / 2))).toBeLessThan(1e-6);

    const leftDragYaw = computeMouseYaw(DEFAULT_YAW, -160, 640);
    expect(Math.abs(leftDragYaw - (DEFAULT_YAW + Math.PI / 2))).toBeLessThan(1e-6);

    // Respects minimum 320px viewport clamp
    expect(computeMouseYaw(1.0, 80, 100)).toBeCloseTo(1.0 - Math.PI / 2, 6);

    expect(computeMousePitch(DEFAULT_PITCH, 80, 640)).toBeCloseTo(DEFAULT_PITCH + 45, 6);
    expect(computeMousePitch(DEFAULT_PITCH, 400, 640)).toBe(MAX_PITCH);
    expect(computeMousePitch(DEFAULT_PITCH, -400, 640)).toBe(MIN_PITCH);

    expect(canvasCursorClass("inspect", false, true)).toBe("cursor-ew-resize");
    expect(canvasCursorClass("sweeper", true, true)).toBe("cursor-ew-resize");
    expect(canvasCursorClass("inspect", true, false)).toBe("cursor-pointer");
    expect(canvasCursorClass("inspect", false, false)).toBe("cursor-default");
    expect(canvasCursorClass("inspect", true, false, "pan")).toBe(
      "cursor-grab active:cursor-grabbing",
    );
    expect(canvasCursorClass("sweeper", false, false, "panning")).toBe("cursor-grabbing");
    expect(canvasCursorClass("inspect", true, false, "orbit")).toBe(
      "cursor-grab active:cursor-grabbing",
    );
    expect(canvasCursorClass("inspect", false, false, "orbiting")).toBe("cursor-grabbing");
  });

  test("resolveCanvasDragMode and resolveCursorIntent map Space=pan, Ctrl=rotate, plain drag=idle", () => {
    const base = {
      button: 0,
      spaceHeld: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      activeTool: "inspect",
      allowSweeperPaint: true,
    };

    // Plain left-drag does NOT rotate or pan
    expect(resolveCanvasDragMode(base)).toBe("idle");
    // Sweeper paints only on plain left-drag
    expect(resolveCanvasDragMode({ ...base, activeTool: "sweeper" })).toBe("paint");
    expect(
      resolveCanvasDragMode({ ...base, activeTool: "sweeper", allowSweeperPaint: false }),
    ).toBe("idle");

    // Space + drag pans (and overrides sweeper/ctrl)
    expect(resolveCanvasDragMode({ ...base, spaceHeld: true })).toBe("pan");
    expect(resolveCanvasDragMode({ ...base, spaceHeld: true, activeTool: "sweeper" })).toBe("pan");
    expect(resolveCanvasDragMode({ ...base, spaceHeld: true, ctrlKey: true })).toBe("pan");

    // Control + drag rotates (orbit yaw + pitch)
    expect(resolveCanvasDragMode({ ...base, ctrlKey: true })).toBe("orbit");
    expect(resolveCanvasDragMode({ ...base, ctrlKey: true, activeTool: "sweeper" })).toBe("orbit");

    // Alt + drag rotates yaw only
    expect(resolveCanvasDragMode({ ...base, altKey: true })).toBe("yaw");

    // Right-drag / Shift+drag pan
    expect(resolveCanvasDragMode({ ...base, button: 2 })).toBe("pan");
    expect(resolveCanvasDragMode({ ...base, shiftKey: true })).toBe("pan");

    // Cursor intents and relative pan math
    expect(resolveCursorIntent(null, { alt: false, ctrl: false, space: false })).toEqual({
      yawMode: false,
      dragIntent: null,
    });
    expect(resolveCursorIntent(null, { alt: false, ctrl: false, space: true })).toEqual({
      yawMode: false,
      dragIntent: "pan",
    });
    expect(resolveCursorIntent("pan", { alt: false, ctrl: false, space: false })).toEqual({
      yawMode: false,
      dragIntent: "panning",
    });
    expect(resolveCursorIntent(null, { alt: false, ctrl: true, space: false })).toEqual({
      yawMode: false,
      dragIntent: "orbit",
    });
    expect(resolveCursorIntent("orbit", { alt: false, ctrl: false, space: false })).toEqual({
      yawMode: false,
      dragIntent: "orbiting",
    });
    expect(resolveCursorIntent("idle", { alt: false, ctrl: false, space: false })).toEqual({
      yawMode: false,
      dragIntent: null,
    });

    const panned = computeRelativePanTarget(WORLD_CENTER_X, WORLD_CENTER_Z, 0, -10, 5);
    expect(panned.targetX).toBeCloseTo(WORLD_CENTER_X - 10, 6);
    expect(panned.targetZ).toBeCloseTo(WORLD_CENTER_Z - 5, 6);
  });

  test("computeHudMetrics and getHudShellStyle auto-scale compact and zoomed viewports", () => {
    const desktop = computeHudMetrics(1360, 840);
    expect(desktop.scale).toBe(1);
    expect(getHudShellStyle(desktop).transform).toBeUndefined();

    const zoomed = computeHudMetrics(640, 360);
    expect(zoomed.scale).toBeLessThan(1);
    expect(zoomed.vw).toBeGreaterThanOrEqual(1024);
    expect(zoomed.vh).toBeGreaterThanOrEqual(640);
    const style = getHudShellStyle(zoomed);
    expect(style.transform).toContain("scale(");
  });

  test("cityTheme palettes, analytical datamap detection, and fault lines", () => {
    expect(isAnalyticalDataMap("living")).toBe(false);
    expect(isAnalyticalDataMap("hotspots")).toBe(true);
    expect(isAnalyticalDataMap("pollution")).toBe(true);

    const dummyFile = {
      file_path: "src/core/engine.py",
      building_archetype: "office_tower",
      language: "python",
      hotspot_score: 20,
      lint_issue_count: 0,
      format_drift: false,
      distinct_authors_90d: 2,
    } as FileMetric;

    const livingPal = buildingPalette(dummyFile, "living");
    const hotspotPal = buildingPalette(dummyFile, "hotspots");
    expect(livingPal.left).not.toBe(hotspotPal.left);
    expect(ZONE_PALETTES.greenbelt_parks.ground).toContain("#");

    const cochanges = [
      { snapshot_idx: 0, file_a: "a.py", file_b: "b.py", shared_commits: 4, coupling_ratio: 0.6 },
    ];
    expect(selectFaultLines(cochanges, null, null)).toEqual([]);
    expect(selectFaultLines(cochanges, "a.py", null).length).toBe(1);
  });

  test("2D static block renderer and 3D primitive block kits keep all archetypes distinct", () => {
    const sample = { file_path: "src/app/tower.tsx", building_archetype: "office_tower" as const };
    const fullFile = {
      ...sample,
      snapshot_idx: 0,
      district_path: "src/app",
      language: "typescript",
      zone_type: "downtown_core",
      role_confidence: 0.9,
      role_signals: {},
      sloc: 180,
      symbol_count: 8,
      max_complexity: 9,
      type_or_doc_ratio: 0.5,
      lint_issue_count: 0,
      format_drift: false,
      lint_by_category: {},
      churn_90d: 3,
      bugfix_commits_90d: 0,
      distinct_authors_90d: 2,
      hotspot_score: 2,
      condition_flags: {},
      layout_x: 20,
      layout_z: 20,
      layout_w: 6,
      layout_d: 6,
    } as FileMetric;

    const noop = () => {};
    const mockCtx = {
      clearRect: noop,
      fillRect: noop,
      fillText: noop,
      measureText: () => ({ width: 32 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      save: noop,
      restore: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      fill: noop,
      stroke: noop,
      arc: noop,
      translate: noop,
      scale: noop,
      setLineDash: noop,
      quadraticCurveTo: noop,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      font: "",
      textAlign: "left",
    } as unknown as CanvasRenderingContext2D;

    const hits = renderStaticCityLayer({
      ctx: mockCtx,
      width: 1280,
      height: 720,
      camera: cameraFromTarget(WORLD_CENTER_X, WORLD_CENTER_Z, 1.0),
      districts: [],
      files: [
        fullFile,
        { ...fullFile, file_path: "db/silos.py", building_archetype: "twin_silos", layout_x: 32 },
        {
          ...fullFile,
          file_path: "tests/park.py",
          building_archetype: "park_stadium",
          layout_x: 44,
        },
      ],
      cochanges: [],
      deps: [],
      dataMap: "living",
      selectedFile: null,
      hoveredFile: null,
      blastRadius: null,
      addedFiles: new Set(),
      removedLots: [],
    });
    expect(hits.length).toBe(3);
    expect(hits[0].maxX).toBeGreaterThan(hits[0].minX);

    const wideOri = lotOrientation(fullFile, 6, 3);
    expect(wideOri.localW).toBeGreaterThanOrEqual(wideOri.localD);
    const tallOri = lotOrientation(fullFile, 3, 6);
    expect(tallOri.localW).toBeGreaterThanOrEqual(tallOri.localD);

    const archetypes: BuildingArchetype[] = [
      "grand_terminal",
      "city_hall",
      "archive_vault",
      "twin_silos",
      "factory",
      "office_tower",
      "glass_pavilion",
      "watchtower",
      "civic_kiosk",
      "park_stadium",
    ];
    for (const arch of archetypes) {
      const parts = getBlockPartsForFile({ ...fullFile, building_archetype: arch });
      expect(parts.length).toBeGreaterThanOrEqual(2);
      const t = computeBlockPartTransform(parts[0], 5, 5, 10, 0.12, 0, 0, 0);
      expect(t.sy).toBeGreaterThan(0);
    }

    const box = getPrimitiveGeometry("box");
    expect(box.getAttribute("position").count).toBeGreaterThan(0);
    expect(getPrimitiveGeometry("box")).toBe(box);
    expect(isSharedPrimitive(box)).toBe(true);
    expect(getPrimitiveGeometry("dome").getAttribute("position").count).toBeGreaterThan(0);

    // Pruned street segments, trees, and right-hand vehicle lane interpolation
    const grid = deriveStreetLinesAndPlazas(
      [
        {
          snapshot_idx: 0,
          district_path: "src/app",
          display_name: "src/app",
          zone_type: "downtown_core",
          bounds_x: 16,
          bounds_z: 16,
          bounds_w: 36,
          bounds_d: 36,
          file_count: 3,
          avg_health: 90,
          summary_blurb: "",
        },
      ],
      [fullFile],
    );
    expect(grid.segments.length).toBeGreaterThan(0);
    expect(grid.trees.length).toBeGreaterThan(0);

    const interp = interpolateVehiclePosition(
      { type: "request_car", prevX: 10, prevZ: 20, x: 20, z: 20, heading: 0 },
      0.5,
    );
    expect(interp.x).toBeLessThan(15);
    expect(interp.z).toBeCloseTo(20, 5);

    const roleMap = buildConnectionRoleMap(
      "b.py",
      [
        { snapshot_idx: 0, source_file: "a.py", target_file: "b.py" },
        { snapshot_idx: 0, source_file: "b.py", target_file: "c.py" },
      ],
      {
        source_file: "b.py",
        snapshot_idx: 0,
        impacted_files: [
          { file_path: "a.py", hop_distance: 1 },
          { file_path: "d.py", hop_distance: 2 },
        ],
        fault_lines: [],
      },
    );
    expect(roleMap.get("b.py")).toBe("selected");
    expect(roleMap.get("a.py")).toBe("caller");
    expect(roleMap.get("c.py")).toBe("dependency");
    expect(roleMap.get("d.py")).toBe("transitive");

    const consumers = buildDockConsumerSet(
      {
        snapshot_idx: 0,
        ecosystem: "pypi",
        package_name: "fastapi",
        version: "0.115",
        is_direct: true,
      },
      [
        {
          ...fullFile,
          file_path: "api.py",
          role_signals: {
            description: {
              short_summary: "API endpoints",
              detailed_overview: "",
              responsibilities: [],
              key_symbols: [],
              endpoints: [],
              endpoints_total: 0,
              external_packages: ["fastapi"],
              health_notes: [],
              source: "ast",
            },
          },
        },
        {
          ...fullFile,
          file_path: "util.py",
          role_signals: {},
        },
      ],
    );
    expect(consumers.has("api.py")).toBe(true);
    expect(consumers.has("util.py")).toBe(false);

    const dockHits: import("./isoRenderer2D").HitDock[] = [];
    renderStaticCityLayer({
      ctx: mockCtx,
      width: 1280,
      height: 720,
      camera: cameraFromTarget(WORLD_CENTER_X, WORLD_CENTER_Z, 1.0),
      districts: [],
      files: [fullFile],
      cochanges: [],
      deps: [
        {
          snapshot_idx: 0,
          ecosystem: "pypi",
          package_name: "fastapi",
          version: "0.115",
          is_direct: true,
        },
      ],
      dataMap: "living",
      selectedFile: null,
      selectedDock: null,
      dockConsumers: consumers,
      streetRoutes: [
        {
          kind: "dock",
          waypoints: [
            { x: 15, z: 100 },
            { x: 20, z: 20 },
          ],
        },
      ],
      dockHitsOut: dockHits,
      hoveredFile: null,
      blastRadius: null,
      addedFiles: new Set(),
      removedLots: [],
    });
    expect(dockHits.length).toBe(1);
    expect(dockHits[0].dep.package_name).toBe("fastapi");

    // Phase 3 lenses: architecture, traffic, and explored fog-of-war
    expect(isAnalyticalDataMap("architecture")).toBe(true);
    expect(isAnalyticalDataMap("traffic")).toBe(true);
    expect(isAnalyticalDataMap("explored")).toBe(true);

    const archPal = buildingPalette(fullFile, "architecture");
    expect(archPal.left).toBe("#d97706");

    const loadMap = computeFileTrafficLoadMap(
      [fullFile, { ...fullFile, file_path: "leaf.py", layout_x: 36 }],
      [
        { snapshot_idx: 0, source_file: fullFile.file_path, target_file: "leaf.py" },
        { snapshot_idx: 0, source_file: "caller.py", target_file: fullFile.file_path },
      ],
    );
    expect(loadMap.get(fullFile.file_path)).toBe(1);
    expect(loadMap.get("leaf.py")).toBe(0.5);
    expect(buildingPalette(fullFile, "traffic", { trafficLoadByFile: loadMap }).left).toBe(
      "#ef4444",
    );

    const exploredSet = new Set([fullFile.file_path]);
    expect(buildingPalette(fullFile, "explored", { exploredFiles: exploredSet }).left).toBe(
      "#14b8a6",
    );
    expect(
      buildingPalette({ ...fullFile, file_path: "unseen.py" }, "explored", {
        exploredFiles: exploredSet,
      }).left,
    ).toBe("#334155");

    // Close-zoom floor bands + heightOverrides time-lapse tween frame render cleanly
    const floorHits = renderStaticCityLayer({
      ctx: mockCtx,
      width: 1280,
      height: 720,
      camera: cameraFromTarget(WORLD_CENTER_X, WORLD_CENTER_Z, 1.75),
      districts: [],
      files: [{ ...fullFile, sloc: 320, symbol_count: 5 }],
      cochanges: [],
      deps: [],
      dataMap: "living",
      selectedFile: null,
      hoveredFile: null,
      blastRadius: null,
      addedFiles: new Set(),
      removedLots: [],
      heightOverrides: new Map([[fullFile.file_path, 22]]),
    });
    expect(floorHits.length).toBe(1);
  });
});
