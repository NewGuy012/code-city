import { FolderGit2, Loader2, TrainFront } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AnalyzeRepoPopover } from "./components/AnalyzeRepoPopover";
import { DockedLineStrip } from "./components/DockedLineStrip";
import { FileIndexDrawer } from "./components/FileIndexDrawer";
import { OverviewLineDeck } from "./components/OverviewLineDeck";
import { RouteFinderModal } from "./components/RouteFinderModal";
import { ScrollyStepper } from "./components/ScrollyStepper";
import { SpotlightCodePane } from "./components/SpotlightCodePane";
import { TopBar } from "./components/TopBar";
import {
  type AppMode,
  detectStaticBundle,
  exportRepoBundle,
  getHealth,
  getRepoBundle,
  listRepos,
  sendHeartbeat,
  shutdownServer,
} from "./data/apiClient";
import { loadPreferredEditor, savePreferredEditor } from "./data/editorLinks";
import { computeBlastRadius } from "./data/graphAlgorithms";
import type {
  BlastRadiusResult,
  EditorKind,
  HealthStatus,
  LocalStop,
  RepoSummary,
  RouteResult,
  StationStop,
  TransitBundle,
} from "./data/types";
import { TransitMapSVG } from "./transit/TransitMapSVG";

function loadVisitedStations(owner: string, repo: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`codemetro.visited.${owner}/${repo}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveVisitedStations(owner: string, repo: string, set: Set<string>): void {
  try {
    window.localStorage.setItem(
      `codemetro.visited.${owner}/${repo}`,
      JSON.stringify(Array.from(set)),
    );
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  const [mode, setMode] = useState<AppMode>("live");
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [bundle, setBundle] = useState<TransitBundle | null>(null);

  // Two-stage navigation state
  const [hoveredLineId, setHoveredLineId] = useState<string | null>(null);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);
  const [activeLocalStop, setActiveLocalStop] = useState<LocalStop | null>(null);
  const [visitedStations, setVisitedStations] = useState<Set<string>>(new Set());

  // First-PR toolkit state
  const [blastRadius, setBlastRadius] = useState<BlastRadiusResult | null>(null);
  const [activeRoute, setActiveRoute] = useState<RouteResult | null>(null);
  const [showRouteFinder, setShowRouteFinder] = useState(false);
  const [showFileIndex, setShowFileIndex] = useState(false);
  const [showAnalyze, setShowAnalyze] = useState(false);

  const [editor, setEditor] = useState<EditorKind>(() => loadPreferredEditor());
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const showToast = useCallback((text: string, tone: "info" | "error" = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  const loadRepo = useCallback(
    async (owner: string, repo: string) => {
      try {
        const b = await getRepoBundle(owner, repo);
        setBundle(b);
        setActiveLineId(null);
        setActiveStepIndex(0);
        setActiveLocalStop(null);
        setBlastRadius(null);
        setActiveRoute(null);
        setVisitedStations(loadVisitedStations(b.repo.owner, b.repo.repo));
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to load repository", "error");
      }
    },
    [showToast],
  );

  // Initial bootstrap: Static Export vs Live Mode
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      const staticRes = await detectStaticBundle();
      if (cancelled) return;

      if (staticRes.mode === "static" && staticRes.bundle) {
        setMode("static");
        setBundle(staticRes.bundle);
        setRepos([staticRes.bundle.repo]);
        setVisitedStations(
          loadVisitedStations(staticRes.bundle.repo.owner, staticRes.bundle.repo.repo),
        );
        setLoading(false);
        return;
      }

      setMode("live");
      try {
        const [h, repoList] = await Promise.all([
          getHealth().catch(() => null),
          listRepos().catch(() => []),
        ]);
        if (cancelled) return;
        setHealth(h);
        setRepos(repoList);
        if (repoList.length > 0) {
          const first = repoList[0];
          const b = await getRepoBundle(first.owner, first.repo);
          if (!cancelled) {
            setBundle(b);
            setVisitedStations(loadVisitedStations(b.repo.owner, b.repo.repo));
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  // Browser tab presence heartbeat for `codemetro serve --auto-exit` / `codemetro dev`
  useEffect(() => {
    if (mode !== "live") return;
    const clientId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    void sendHeartbeat(clientId, false);
    const intervalId = window.setInterval(() => {
      void sendHeartbeat(clientId, false);
    }, 5000);

    const onUnload = () => {
      void sendHeartbeat(clientId, true);
    };
    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      void sendHeartbeat(clientId, true);
    };
  }, [mode]);

  const activeLine = useMemo(
    () => bundle?.lines.find((l) => l.id === activeLineId) ?? null,
    [bundle, activeLineId],
  );

  const activeStop: StationStop | null = useMemo(() => {
    if (!activeLine) return null;
    return activeLine.stops[activeStepIndex] ?? activeLine.stops[0] ?? null;
  }, [activeLine, activeStepIndex]);

  const markVisited = useCallback(
    (stopId: string) => {
      if (!bundle) return;
      setVisitedStations((prev) => {
        if (prev.has(stopId)) return prev;
        const next = new Set(prev);
        next.add(stopId);
        saveVisitedStations(bundle.repo.owner, bundle.repo.repo, next);
        return next;
      });
    },
    [bundle],
  );

  const openLineAtStep = useCallback(
    (lineId: string, stepIdx = 0) => {
      if (!bundle) return;
      const line = bundle.lines.find((l) => l.id === lineId);
      if (!line) return;
      const clampedIdx = Math.max(0, Math.min(line.stops.length - 1, stepIdx));
      setActiveLineId(lineId);
      setActiveStepIndex(clampedIdx);
      setActiveLocalStop(null);
      const stop = line.stops[clampedIdx];
      if (stop) markVisited(stop.id);
    },
    [bundle, markVisited],
  );

  const handleStepSelect = useCallback(
    (stepIdx: number) => {
      if (!activeLine) return;
      const clamped = Math.max(0, Math.min(activeLine.stops.length - 1, stepIdx));
      setActiveStepIndex(clamped);
      setActiveLocalStop(null);
      const stop = activeLine.stops[clamped];
      if (stop) markVisited(stop.id);
    },
    [activeLine, markVisited],
  );

  const handleToggleBlastRadius = useCallback(
    (filePath: string, symbolId?: string | null) => {
      if (!bundle) return;
      setBlastRadius((cur) => {
        if (cur && cur.targetFile === filePath) return null;
        return computeBlastRadius(bundle, filePath, symbolId);
      });
    },
    [bundle],
  );

  const handleJumpToFileOnLine = useCallback(
    (lineId: string, filePath: string) => {
      if (!bundle) return;
      const ln = bundle.lines.find((l) => l.id === lineId);
      if (!ln) return;
      const idx = ln.stops.findIndex((s) => s.file_path === filePath);
      openLineAtStep(lineId, idx >= 0 ? idx : 0);
    },
    [bundle, openLineAtStep],
  );

  const handleInspectFile = useCallback(
    (filePath: string) => {
      if (!bundle) return;
      for (const ln of bundle.lines) {
        const idx = ln.stops.findIndex((s) => s.file_path === filePath);
        if (idx >= 0) {
          openLineAtStep(ln.id, idx);
          return;
        }
      }
      setShowFileIndex(true);
    },
    [bundle, openLineAtStep],
  );

  // Global keyboard shortcuts: Cmd/Ctrl+K Route Finder, Esc back to Overview, Up/Down step stations
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (bundle) setShowRouteFinder((v) => !v);
        return;
      }

      if (e.key === "Escape") {
        if (showAnalyze) setShowAnalyze(false);
        else if (showRouteFinder) setShowRouteFinder(false);
        else if (showFileIndex) setShowFileIndex(false);
        else if (activeLineId) {
          setActiveLineId(null);
          setActiveLocalStop(null);
        }
        return;
      }

      if (inInput || !activeLine) return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        handleStepSelect(activeStepIndex + 1);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        handleStepSelect(activeStepIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    bundle,
    activeLine,
    activeLineId,
    activeStepIndex,
    showAnalyze,
    showRouteFinder,
    showFileIndex,
    handleStepSelect,
  ]);

  const handleExport = async () => {
    if (!bundle || mode !== "live") return;
    setExporting(true);
    try {
      const res = await exportRepoBundle(bundle.repo.owner, bundle.repo.repo, false);
      showToast(`Exported static bundle to ${res.output_dir}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setExporting(false);
    }
  };

  const handleStopServer = async () => {
    try {
      await shutdownServer();
      showToast("Local CodeMetro server stopped.");
    } catch {
      showToast("Server already stopped.");
    }
  };

  const spotlightTarget = useMemo(() => {
    if (activeLocalStop && activeStop) {
      return {
        filePath: activeLocalStop.file_path,
        title: `${activeLocalStop.name} (${activeLocalStop.relation})`,
        start: activeLocalStop.start_line,
        end: activeLocalStop.end_line,
        snippet: activeLocalStop.snippet,
      };
    }
    if (activeStop) {
      return {
        filePath: activeStop.file_path,
        title: `${activeStop.title} — ${activeStop.symbol_name}`,
        start: activeStop.start_line,
        end: activeStop.end_line,
        snippet: activeStop.snippet,
      };
    }
    return null;
  }, [activeLocalStop, activeStop]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#070b14] text-slate-100 overflow-hidden">
      <TopBar
        mode={mode}
        health={health}
        repos={repos}
        activeRepo={bundle?.repo ?? null}
        editor={editor}
        exporting={exporting}
        onSelectRepo={(o, r) => void loadRepo(o, r)}
        onGoOverview={() => {
          setActiveLineId(null);
          setActiveLocalStop(null);
        }}
        onOpenAnalyze={() => setShowAnalyze(true)}
        onOpenRouteFinder={() => setShowRouteFinder(true)}
        onOpenFileIndex={() => setShowFileIndex(true)}
        onExport={() => void handleExport()}
        onToggleEditor={(next) => {
          setEditor(next);
          savePreferredEditor(next);
        }}
        onStopServer={() => void handleStopServer()}
      />

      {/* Main Adaptive Workspace */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            <span className="text-xs font-medium">Loading CodeMetro Transit Map...</span>
          </div>
        ) : !bundle ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto">
            <div className="h-14 w-14 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 flex items-center justify-center text-cyan-300 mb-4">
              <TrainFront className="w-7 h-7" />
            </div>
            <h1 className="text-lg font-bold text-white">Welcome to CodeMetro</h1>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              No analyzed repositories found yet. Point CodeMetro at a local Git repo or public
              repository URL to synthesize Express Transit Lines and interactive walkthroughs.
            </p>
            {mode === "live" && (
              <button
                type="button"
                onClick={() => setShowAnalyze(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition"
              >
                <FolderGit2 className="w-4 h-4" />
                Analyze Repository
              </button>
            )}
          </div>
        ) : activeLine && activeStop && spotlightTarget ? (
          /* STAGE 2: Docked Live Schematic Strip + Code Hike Scrolly-Stepper Split */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <DockedLineStrip
              line={activeLine}
              allLines={bundle.lines}
              activeStepIndex={activeStepIndex}
              onSelectStep={handleStepSelect}
              onBackOverview={() => {
                setActiveLineId(null);
                setActiveLocalStop(null);
              }}
              onHopToLine={(targetLineId, stationId) => {
                const targetLine = bundle.lines.find((l) => l.id === targetLineId);
                if (!targetLine) return;
                const idx = targetLine.stops.findIndex((s) => s.id === stationId);
                openLineAtStep(targetLineId, idx >= 0 ? idx : 0);
              }}
            />

            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              <div className="w-full lg:w-[46%] lg:shrink-0 h-1/2 lg:h-full min-w-0 min-h-0 overflow-hidden">
                <ScrollyStepper
                  line={activeLine}
                  activeStepIndex={activeStepIndex}
                  activeLocalStopId={activeLocalStop?.symbol_id ?? null}
                  blastRadius={blastRadius}
                  onStepVisibleOrClick={(idx) => handleStepSelect(idx)}
                  onSelectLocalStop={(stepIdx, ls) => {
                    setActiveStepIndex(stepIdx);
                    setActiveLocalStop(ls);
                  }}
                  onToggleBlastRadius={handleToggleBlastRadius}
                  onInspectFile={handleInspectFile}
                />
              </div>

              <div className="flex-1 h-1/2 lg:h-full min-w-0 min-h-0 overflow-hidden">
                <SpotlightCodePane
                  bundle={bundle}
                  mode={mode}
                  editor={editor}
                  lineColor={activeLine.color}
                  targetFile={spotlightTarget.filePath}
                  targetTitle={spotlightTarget.title}
                  highlightStart={spotlightTarget.start}
                  highlightEnd={spotlightTarget.end}
                  snippet={spotlightTarget.snippet}
                  blastRadius={blastRadius}
                  onToggleBlastRadius={(fp) => handleToggleBlastRadius(fp)}
                />
              </div>
            </div>
          </div>
        ) : (
          /* STAGE 1: Full-Height Octilinear Transit Map + Right Vertical Line Deck Column */
          <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
            <div className="h-[54%] md:h-full md:flex-1 min-w-0 min-h-0 p-3">
              <TransitMapSVG
                lines={bundle.lines}
                edges={bundle.edges}
                selectedLineId={hoveredLineId}
                selectedStationId={null}
                blastRadius={blastRadius}
                activeRoute={activeRoute}
                onSelectLine={(lineId) => openLineAtStep(lineId, 0)}
                onSelectStation={(lineId, stop) => {
                  const ln = bundle.lines.find((l) => l.id === lineId);
                  const idx = ln ? ln.stops.findIndex((s) => s.id === stop.id) : 0;
                  openLineAtStep(lineId, idx >= 0 ? idx : 0);
                }}
              />
            </div>

            <div className="w-full md:w-1/3 shrink-0 h-[46%] md:h-full min-w-0 min-h-0">
              <OverviewLineDeck
                repo={bundle.repo}
                lines={bundle.lines}
                visitedStations={visitedStations}
                selectedLineId={hoveredLineId}
                onHighlightLine={setHoveredLineId}
                onWalkLine={(lineId) => openLineAtStep(lineId, 0)}
              />
            </div>
          </div>
        )}
      </main>

      {/* Modals & Drawers */}
      {showAnalyze && mode === "live" && (
        <AnalyzeRepoPopover
          onClose={() => setShowAnalyze(false)}
          onCompleted={(o, r) => {
            void listRepos()
              .then(setRepos)
              .catch(() => {});
            void loadRepo(o, r);
          }}
        />
      )}

      {showRouteFinder && bundle && (
        <RouteFinderModal
          bundle={bundle}
          activeRoute={activeRoute}
          onApplyRoute={(route) => {
            setActiveRoute(route);
            if (route) {
              setActiveLineId(null);
              setActiveLocalStop(null);
            }
          }}
          onSelectFile={handleInspectFile}
          onClose={() => setShowRouteFinder(false)}
        />
      )}

      {showFileIndex && bundle && (
        <FileIndexDrawer
          bundle={bundle}
          mode={mode}
          editor={editor}
          blastRadius={blastRadius}
          onToggleBlastRadius={(fp) => handleToggleBlastRadius(fp)}
          onJumpToLine={handleJumpToFileOnLine}
          onClose={() => setShowFileIndex(false)}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-2xl backdrop-blur-md ${
            toast.tone === "error"
              ? "border-rose-500/50 bg-rose-950/90 text-rose-100"
              : "border-cyan-500/40 bg-slate-900/95 text-slate-100"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
