import { memo, useCallback, useEffect, useRef, useState } from "react";

import type { CitySimulationEngine } from "../game/simEngine";
import type {
  BlastRadiusResult,
  CochangePair,
  DataMapMode,
  District,
  ExternalDep,
  FileImport,
  FileMetric,
} from "../types/city";
import { BuildingTooltip } from "./BuildingTooltip";
import {
  type CanvasDragMode,
  MAX_ZOOM,
  MIN_ZOOM,
  type UnifiedCameraState,
  cameraStore,
  computeMousePitch,
  computeMouseYaw,
  isSpaceKeyHeld,
  resolveCanvasDragMode,
  resolveCursorIntent,
  useModifierKeysHeld,
} from "./cameraStore";
import { canvasCursorClass } from "./cityTheme";
import {
  type GhostLot,
  type HitBuilding,
  cameraFromTarget,
  renderDynamicCityOverlay,
  renderStaticCityLayer,
  screenToWorldGround,
} from "./isoRenderer2D";
import type { CityTree, StreetSegment } from "./streetGrid";

interface CityCanvas2DProps {
  districts: District[];
  files: FileMetric[];
  imports: FileImport[];
  cochanges: CochangePair[];
  deps: ExternalDep[];
  dataMap: DataMapMode;
  selectedFile: string | null;
  blastRadius: BlastRadiusResult | null;
  addedFiles: Set<string>;
  removedLots: GhostLot[];
  showTraffic: boolean;
  ambientSleeping?: boolean;
  sim: CitySimulationEngine;
  plazas?: Array<{ x: number; z: number; w: number; d: number; kind: string }>;
  streetLines?: { xLines: number[]; zLines: number[] };
  streetSegments?: StreetSegment[];
  trees?: CityTree[];
  activeTool?: string;
  onSelectFile: (filePath: string | null) => void;
  onToolAction?: (file: FileMetric) => void;
}

export const CityCanvas2D = memo(function CityCanvas2D({
  districts,
  files,
  imports,
  cochanges,
  deps,
  dataMap,
  selectedFile,
  blastRadius,
  addedFiles,
  removedLots,
  showTraffic,
  ambientSleeping = false,
  sim,
  plazas = [],
  streetLines,
  streetSegments,
  trees = [],
  activeTool = "inspect",
  onSelectFile,
  onToolAction,
}: CityCanvas2DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticDepsRef = useRef<unknown[] | null>(null);
  const hitsRef = useRef<HitBuilding[]>([]);
  const hasAutoFitRef = useRef(false);
  const requestRenderRef = useRef<() => void>(() => {});
  const mods = useModifierKeysHeld();
  const [activeDragMode, setActiveDragMode] = useState<CanvasDragMode | null>(null);

  const dragRef = useRef<{
    active: boolean;
    mode: CanvasDragMode;
    moved: boolean;
    startX: number;
    startY: number;
    origTargetX: number;
    origTargetZ: number;
    origYaw: number;
    origPitch: number;
    paintedFiles: Set<string>;
  }>({
    active: false,
    mode: "idle",
    moved: false,
    startX: 0,
    startY: 0,
    origTargetX: 70,
    origTargetZ: 52,
    origYaw: Math.PI * 0.25,
    origPitch: 35,
    paintedFiles: new Set(),
  });

  const edgeMouseRef = useRef<{ x: number; y: number } | null>(null);
  const hoverPendingRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const hoverRafRef = useRef(0);
  const [hoveredHit, setHoveredHit] = useState<{
    file: FileMetric;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    if (hasAutoFitRef.current || !containerRef.current) return;
    const { clientWidth, clientHeight } = containerRef.current;
    if (clientWidth > 0 && clientHeight > 0) {
      hasAutoFitRef.current = true;
      const fitZoom = Math.max(
        0.48,
        Math.min(1.0, Math.min(clientWidth / 1900, clientHeight / 1120)),
      );
      cameraStore.setState({ zoom: Number(fitZoom.toFixed(2)) }, { cancelTween: false });
    }
  }, []);

  const propsRef = useRef({
    districts,
    files,
    imports,
    cochanges,
    deps,
    dataMap,
    selectedFile,
    blastRadius,
    addedFiles,
    removedLots,
    showTraffic,
    ambientSleeping,
    sim,
    plazas,
    streetLines,
    streetSegments,
    trees,
    hoveredFile: null as string | null,
  });
  propsRef.current = {
    districts,
    files,
    imports,
    cochanges,
    deps,
    dataMap,
    selectedFile,
    blastRadius,
    addedFiles,
    removedLots,
    showTraffic,
    ambientSleeping,
    sim,
    plazas,
    streetLines,
    streetSegments,
    trees,
    hoveredFile: hoveredHit?.file.file_path ?? null,
  };

  useEffect(() => {
    let raf = 0;
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    const startMs = performance.now();
    let lastTs = startMs;

    const scheduleFrame = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (raf === 0) {
        raf = requestAnimationFrame(frame);
      }
    };
    requestRenderRef.current = scheduleFrame;

    const frame = (now: number) => {
      raf = 0;
      if (typeof document !== "undefined" && document.hidden) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const canvas = canvasRef.current;
      const box = containerRef.current;
      let edgePanning = false;
      let needsOverlayTick = false;

      if (canvas && box) {
        const dpr = Math.min(1.5, window.devicePixelRatio || 1);
        const w = box.clientWidth;
        const h = box.clientHeight;
        if (w > 0 && h > 0) {
          const pw = Math.round(w * dpr);
          const ph = Math.round(h * dpr);
          if (canvas.width !== pw || canvas.height !== ph) {
            canvas.width = pw;
            canvas.height = ph;
          }

          const state = cameraStore.getState();
          if (state.edgeScrollEnabled && edgeMouseRef.current && !dragRef.current.active) {
            const { x: mx, y: my } = edgeMouseRef.current;
            const margin = 28;
            const right = mx < margin ? -1 : mx > w - margin ? 1 : 0;
            const fwd = my < margin ? 1 : my > h - margin ? -1 : 0;
            if (right !== 0 || fwd !== 0) {
              edgePanning = true;
              const spd = (32 / Math.max(0.4, state.zoom)) * dt;
              cameraStore.panRelative(right * spd, fwd * spd);
            }
          }

          const latestCam = cameraStore.getState();
          const cam2d = cameraFromTarget(
            latestCam.targetX,
            latestCam.targetZ,
            latestCam.zoom,
            latestCam.yaw,
            latestCam.pitch,
          );
          const cur = propsRef.current;
          const simFrame = cur.sim.getRenderFrame();

          let staticCanvas = staticCanvasRef.current;
          if (!staticCanvas) {
            staticCanvas = document.createElement("canvas");
            staticCanvasRef.current = staticCanvas;
          }
          if (staticCanvas.width !== pw || staticCanvas.height !== ph) {
            staticCanvas.width = pw;
            staticCanvas.height = ph;
          }

          const nextStaticDeps: unknown[] = [
            w,
            h,
            dpr,
            latestCam.targetX,
            latestCam.targetZ,
            latestCam.zoom,
            latestCam.yaw,
            latestCam.pitch,
            latestCam.timeOfDay,
            cur.districts,
            cur.files,
            cur.cochanges,
            cur.deps,
            cur.dataMap,
            cur.selectedFile,
            cur.hoveredFile,
            cur.blastRadius,
            cur.addedFiles,
            cur.removedLots,
            simFrame.blackoutFiles,
            cur.plazas,
            cur.streetLines,
            cur.streetSegments,
            cur.trees,
          ];
          const prevDeps = staticDepsRef.current;
          const staticDirty = !prevDeps || nextStaticDeps.some((val, idx) => val !== prevDeps[idx]);

          if (staticDirty) {
            const sCtx = staticCanvas.getContext("2d");
            if (sCtx) {
              sCtx.save();
              sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
              hitsRef.current = renderStaticCityLayer({
                ctx: sCtx,
                width: w,
                height: h,
                camera: cam2d,
                timeOfDay: latestCam.timeOfDay,
                districts: cur.districts,
                files: cur.files,
                cochanges: cur.cochanges,
                deps: cur.deps,
                dataMap: cur.dataMap,
                selectedFile: cur.selectedFile,
                hoveredFile: cur.hoveredFile,
                blastRadius: cur.blastRadius,
                addedFiles: cur.addedFiles,
                removedLots: cur.removedLots,
                blackoutFiles: simFrame.blackoutFiles,
                plazas: cur.plazas,
                streetLines: cur.streetLines,
                streetSegments: cur.streetSegments,
                trees: cur.trees,
              });
              sCtx.restore();
              staticDepsRef.current = nextStaticDeps;
            }
          }

          const interpAlpha =
            simFrame.lastAdvanceMs > 0
              ? Math.min(1, Math.max(0, (now - simFrame.lastAdvanceMs) / simFrame.stepIntervalMs))
              : 1;

          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, pw, ph);
            ctx.drawImage(staticCanvas, 0, 0);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            renderDynamicCityOverlay({
              ctx,
              width: w,
              height: h,
              camera: cam2d,
              timeSec: (now - startMs) / 1000,
              timeOfDay: latestCam.timeOfDay,
              interpAlpha,
              followedVehicleId: latestCam.followVehicleId,
              files: cur.files,
              imports: cur.imports,
              showTraffic: cur.showTraffic,
              vehicles: simFrame.vehicles,
              fireFiles: simFrame.fireFiles,
              floatingPopups: simFrame.floatingPopups,
            });
            ctx.restore();
          }

          const hasFires = simFrame.fireFiles.size > 0;
          const hasPopups = simFrame.floatingPopups.length > 0;
          const hasActiveTraffic =
            cur.showTraffic &&
            !cur.ambientSleeping &&
            (simFrame.vehicles.length > 0 || cur.imports.length > 0);
          needsOverlayTick = hasFires || hasPopups || hasActiveTraffic;
        }
      }

      if (edgePanning) {
        scheduleFrame();
      } else if (needsOverlayTick && throttleTimer === null) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          scheduleFrame();
        }, 40);
      }
    };

    const unsubCam = cameraStore.subscribe(scheduleFrame);
    const unsubSim = sim.subscribeRender(scheduleFrame);
    const ro = new ResizeObserver(scheduleFrame);
    if (containerRef.current) ro.observe(containerRef.current);
    const onVisibility = () => {
      if (!document.hidden) scheduleFrame();
    };
    document.addEventListener("visibilitychange", onVisibility);

    scheduleFrame();

    return () => {
      requestRenderRef.current = () => {};
      if (raf !== 0) cancelAnimationFrame(raf);
      if (throttleTimer !== null) clearTimeout(throttleTimer);
      unsubCam();
      unsubSim();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sim]);

  useEffect(() => {
    requestRenderRef.current();
  }, [
    addedFiles,
    ambientSleeping,
    blastRadius,
    cochanges,
    dataMap,
    deps,
    districts,
    files,
    hoveredHit?.file.file_path,
    imports,
    plazas,
    removedLots,
    selectedFile,
    showTraffic,
    streetLines,
    streetSegments,
    trees,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const state = cameraStore.getState();

      if (!e.ctrlKey && (Math.abs(e.deltaX) > 2 || e.shiftKey)) {
        const panSpeed = 0.08 / Math.max(0.35, state.zoom);
        cameraStore.panRelative(e.deltaX * panSpeed, -e.deltaY * panSpeed);
        return;
      }

      const step = e.ctrlKey ? Math.exp(-e.deltaY * 0.01) : e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * step));
      const rect = canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const beforePt = screenToWorldGround(
        lx,
        ly,
        rect.width,
        rect.height,
        cameraFromTarget(state.targetX, state.targetZ, state.zoom, state.yaw, state.pitch),
      );
      const afterPt = screenToWorldGround(
        lx,
        ly,
        rect.width,
        rect.height,
        cameraFromTarget(state.targetX, state.targetZ, nextZoom, state.yaw, state.pitch),
      );
      cameraStore.setState({
        zoom: nextZoom,
        targetX: state.targetX + (beforePt.x - afterPt.x),
        targetZ: state.targetZ + (beforePt.z - afterPt.z),
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (mods.alt || mods.ctrl || mods.space) {
      hoverPendingRef.current = null;
      setHoveredHit((prev) => (prev === null ? prev : null));
    }
  }, [mods.alt, mods.ctrl, mods.space]);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== 0) cancelAnimationFrame(hoverRafRef.current);
    };
  }, []);

  const findHitAt = useCallback((clientX: number, clientY: number): HitBuilding | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hits = hitsRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (x >= h.minX && x <= h.maxX && y >= h.minY && y <= h.maxY) {
        return h;
      }
    }
    return null;
  }, []);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    const state = cameraStore.getState();
    const mode = resolveCanvasDragMode({
      button: e.button,
      spaceHeld: isSpaceKeyHeld(),
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      activeTool,
      allowSweeperPaint: true,
    });
    if (mode === "yaw" || mode === "orbit" || mode === "pan") {
      e.preventDefault();
      setActiveDragMode(mode);
      setHoveredHit(null);
      cameraStore.setState({ followVehicleId: null, cinematicOrbit: false });
    } else {
      cameraStore.cancelTween();
    }
    dragRef.current = {
      active: true,
      mode,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origTargetX: state.targetX,
      origTargetZ: state.targetZ,
      origYaw: state.yaw,
      origPitch: state.pitch,
      paintedFiles: new Set(),
    };
    if (mode === "paint" && onToolAction) {
      const hit = findHitAt(e.clientX, e.clientY);
      if (hit) {
        dragRef.current.paintedFiles.add(hit.file.file_path);
        onToolAction(hit.file);
      }
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      edgeMouseRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (cameraStore.getState().edgeScrollEnabled) {
        requestRenderRef.current();
      }
    }

    if (dragRef.current.active) {
      if (dragRef.current.mode === "paint" && onToolAction) {
        dragRef.current.moved = true;
        const hit = findHitAt(e.clientX, e.clientY);
        if (hit && !dragRef.current.paintedFiles.has(hit.file.file_path)) {
          dragRef.current.paintedFiles.add(hit.file.file_path);
          onToolAction(hit.file);
        }
        return;
      }

      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (!dragRef.current.moved && Math.abs(dx) <= 4 && Math.abs(dy) <= 4) {
        return;
      }
      dragRef.current.moved = true;

      if (dragRef.current.mode === "idle") {
        return;
      }

      if (dragRef.current.mode === "yaw" || dragRef.current.mode === "orbit") {
        const h = canvas?.clientHeight || window.innerHeight || 720;
        const patch: Partial<UnifiedCameraState> = {
          yaw: computeMouseYaw(dragRef.current.origYaw, dx, h),
          cinematicOrbit: false,
        };
        if (dragRef.current.mode === "orbit") {
          patch.pitch = computeMousePitch(dragRef.current.origPitch, dy, h);
        }
        cameraStore.setState(patch);
        setHoveredHit(null);
        return;
      }

      if (canvas) {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const state = cameraStore.getState();
        const baseCam = cameraFromTarget(
          dragRef.current.origTargetX,
          dragRef.current.origTargetZ,
          state.zoom,
          state.yaw,
          state.pitch,
        );
        const pStart = screenToWorldGround(w * 0.5, h * 0.52, w, h, baseCam);
        const pDragged = screenToWorldGround(w * 0.5 - dx, h * 0.52 - dy, w, h, baseCam);
        cameraStore.setState({
          targetX: dragRef.current.origTargetX + (pDragged.x - pStart.x),
          targetZ: dragRef.current.origTargetZ + (pDragged.z - pStart.z),
          followVehicleId: null,
          cinematicOrbit: false,
        });
      }
      setHoveredHit(null);
      return;
    }

    if (e.altKey || e.ctrlKey || isSpaceKeyHeld()) {
      setHoveredHit(null);
      return;
    }

    hoverPendingRef.current = { clientX: e.clientX, clientY: e.clientY };
    if (hoverRafRef.current === 0) {
      hoverRafRef.current = requestAnimationFrame(() => {
        hoverRafRef.current = 0;
        const pt = hoverPendingRef.current;
        const c = canvasRef.current;
        if (!pt || !c || dragRef.current.active || isSpaceKeyHeld()) return;
        const hit = findHitAt(pt.clientX, pt.clientY);
        if (hit) {
          const rect = c.getBoundingClientRect();
          const nx = pt.clientX - rect.left;
          const ny = pt.clientY - rect.top;
          setHoveredHit((prev) =>
            prev && prev.file === hit.file && Math.abs(prev.x - nx) < 2 && Math.abs(prev.y - ny) < 2
              ? prev
              : { file: hit.file, x: nx, y: ny },
          );
        } else {
          setHoveredHit((prev) => (prev === null ? prev : null));
        }
      });
    }
  }

  function finishDrag(e: React.PointerEvent<HTMLCanvasElement>) {
    dragRef.current.active = false;
    dragRef.current.mode = "idle";
    setActiveDragMode(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const wasMoved = dragRef.current.moved;
    const wasMode = dragRef.current.mode;
    finishDrag(e);
    if (!wasMoved && e.button === 0 && wasMode === "idle") {
      const hit = findHitAt(e.clientX, e.clientY);
      if (hit && activeTool !== "inspect" && onToolAction) {
        onToolAction(hit.file);
      } else {
        onSelectFile(hit ? hit.file.file_path : null);
      }
    }
  }

  const cursorIntent = resolveCursorIntent(activeDragMode, mods);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        data-testid="city-canvas-2d"
        className={`block h-full w-full touch-none select-none ${canvasCursorClass(activeTool, Boolean(hoveredHit), cursorIntent.yawMode, cursorIntent.dragIntent)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={finishDrag}
        onContextMenu={(e) => e.preventDefault()}
        onPointerLeave={() => {
          hoverPendingRef.current = null;
          setHoveredHit(null);
          edgeMouseRef.current = null;
        }}
      />

      {hoveredHit && !mods.alt && !mods.ctrl && !mods.space && (
        <BuildingTooltip
          file={hoveredHit.file}
          x={hoveredHit.x}
          y={hoveredHit.y}
          containerWidth={containerRef.current?.clientWidth}
          containerHeight={containerRef.current?.clientHeight}
        />
      )}
    </div>
  );
});
