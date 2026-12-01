import { useMemo, useState } from "react";
import { findShortestRoute } from "../data/graphAlgorithms";
import type { FileEntry, RouteResult, TransitBundle } from "../data/types";
import { Icon } from "./Icons";

function filterFileEntries(fileIndex: FileEntry[], q: string): FileEntry[] {
  const low = q.trim().toLowerCase();
  if (!low) return fileIndex.slice(0, 8);
  return fileIndex
    .filter(
      (f) =>
        f.file_path.toLowerCase().includes(low) ||
        f.symbols.some((s) => s.name.toLowerCase().includes(low)),
    )
    .slice(0, 8);
}

interface FilePickerProps {
  label: string;
  query: string;
  selectedFile: string;
  fileIndex: FileEntry[];
  onQueryChange: (nextQuery: string) => void;
  onSelectFile: (filePath: string) => void;
}

function FilePicker({
  label,
  query,
  selectedFile,
  fileIndex,
  onQueryChange,
  onSelectFile,
}: FilePickerProps) {
  const matches = useMemo(() => filterFileEntries(fileIndex, query), [fileIndex, query]);

  return (
    <div className="space-y-1.5">
      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </label>
      <div className="relative">
        <Icon name="Search" className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            const val = e.target.value;
            onQueryChange(val);
            const exact = fileIndex.find((f) => f.file_path === val);
            if (exact) onSelectFile(exact.file_path);
          }}
          placeholder="Search file or symbol..."
          className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none font-mono"
        />
      </div>
      {query !== selectedFile && matches.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-slate-950 max-h-36 overflow-y-auto metro-scrollbar divide-y divide-slate-800/60">
          {matches.map((f) => (
            <button
              key={f.file_path}
              type="button"
              onClick={() => {
                onSelectFile(f.file_path);
                onQueryChange(f.file_path);
              }}
              className="w-full text-left px-2.5 py-1.5 text-[11px] font-mono text-slate-200 hover:bg-slate-800 truncate"
            >
              {f.file_path}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface RouteFinderModalProps {
  bundle: TransitBundle;
  activeRoute: RouteResult | null;
  onApplyRoute: (route: RouteResult | null) => void;
  onSelectFile: (filePath: string) => void;
  onClose: () => void;
}

export function RouteFinderModal({
  bundle,
  activeRoute,
  onApplyRoute,
  onSelectFile,
  onClose,
}: RouteFinderModalProps) {
  const defaultFrom =
    activeRoute?.fromFile ??
    bundle.lines[0]?.stops[0]?.file_path ??
    bundle.files[0]?.file_path ??
    "";
  const defaultTo =
    activeRoute?.toFile ??
    bundle.lines[0]?.stops[bundle.lines[0].stops.length - 1]?.file_path ??
    bundle.files[Math.min(1, bundle.files.length - 1)]?.file_path ??
    "";

  const [fromQuery, setFromQuery] = useState(defaultFrom);
  const [toQuery, setToQuery] = useState(defaultTo);
  const [fromFile, setFromFile] = useState(defaultFrom);
  const [toFile, setToFile] = useState(defaultTo);

  const computedRoute = useMemo(
    () => (fromFile && toFile ? findShortestRoute(bundle, fromFile, toFile) : null),
    [bundle, fromFile, toFile],
  );

  const swapEndpoints = () => {
    setFromFile(toFile);
    setToFile(fromFile);
    setFromQuery(toFile);
    setToQuery(fromFile);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="metro-popover w-full max-w-2xl rounded-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-slate-800 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Icon name="Route" className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-white">A → B Route Finder</h2>
            <span className="text-[11px] text-slate-400">
              Shortest call / HTTP seam / import path (&lt; 2ms BFS)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition"
          >
            <Icon name="X" className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto metro-scrollbar">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2 items-start">
            <FilePicker
              label="Origin (A)"
              query={fromQuery}
              selectedFile={fromFile}
              fileIndex={bundle.files}
              onQueryChange={setFromQuery}
              onSelectFile={setFromFile}
            />

            <button
              type="button"
              onClick={swapEndpoints}
              className="mt-6 self-start rounded-lg border border-slate-700 bg-slate-900 p-2 text-slate-300 hover:text-white hover:border-slate-500 transition"
              title="Swap A and B"
            >
              <Icon name="ArrowRightLeft" className="w-3.5 h-3.5" />
            </button>

            <FilePicker
              label="Destination (B)"
              query={toQuery}
              selectedFile={toFile}
              fileIndex={bundle.files}
              onQueryChange={setToQuery}
              onSelectFile={setToFile}
            />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            {!computedRoute ? (
              <div className="py-6 text-center text-xs text-slate-400">
                No call, HTTP seam, or import path connects{" "}
                <span className="font-mono text-slate-200">{fromFile || "?"}</span> and{" "}
                <span className="font-mono text-slate-200">{toFile || "?"}</span>.
              </div>
            ) : computedRoute.hops.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-300">
                Origin and destination are the same file.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    {computedRoute.hops.length} hop{computedRoute.hops.length === 1 ? "" : "s"}{" "}
                    {computedRoute.directed ? "(directed path)" : "(undirected structural link)"}
                  </span>
                  <div className="flex items-center gap-2">
                    {activeRoute && (
                      <button
                        type="button"
                        onClick={() => onApplyRoute(null)}
                        className="text-xs text-slate-400 hover:text-white"
                      >
                        Clear Overlay
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onApplyRoute(computedRoute);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition"
                    >
                      <Icon name="MapPin" className="w-3.5 h-3.5" />
                      Show on Transit Map
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 pt-1">
                  {computedRoute.hops.map((hop, idx) => (
                    <div
                      key={`${hop.fromFile}-${hop.toFile}-${idx}`}
                      className="rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="font-mono text-[10px] text-slate-500">{idx + 1}.</span>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectFile(hop.fromFile);
                            onClose();
                          }}
                          className="font-mono text-slate-200 hover:text-cyan-300 truncate"
                        >
                          {hop.fromFile}
                        </button>
                        <Icon name="ArrowRight" className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <button
                          type="button"
                          onClick={() => {
                            onSelectFile(hop.toFile);
                            onClose();
                          }}
                          className="font-mono text-white font-semibold hover:text-cyan-300 truncate"
                        >
                          {hop.toFile}
                        </button>
                      </div>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          hop.kind === "http_seam"
                            ? "bg-violet-500/20 text-violet-200 border border-violet-500/30"
                            : hop.kind === "call"
                              ? "bg-cyan-500/15 text-cyan-200 border border-cyan-500/30"
                              : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {hop.kind === "http_seam" ? hop.label : `${hop.kind}: ${hop.label}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
