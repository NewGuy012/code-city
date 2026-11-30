import { Anchor, Building2, Package, Truck, X } from "lucide-react";

import type { ExternalDep, FileMetric } from "../types/city";

interface SupplyDockCardProps {
  dep: ExternalDep;
  consumers: FileMetric[];
  onSelectFile: (filePath: string) => void;
  onDispatchCargo: () => void;
  onClose: () => void;
  className?: string;
}

export function SupplyDockCard({
  dep,
  consumers,
  onSelectFile,
  onDispatchCargo,
  onClose,
  className = "",
}: SupplyDockCardProps) {
  return (
    <aside
      data-testid="supply-dock-card"
      className={`sim-panel pointer-events-auto flex w-80 max-w-[calc(var(--hud-vw,100vw)-4.5rem)] flex-col overflow-hidden rounded-2xl ${className}`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-orange-300">
            <Anchor className="h-3 w-3" />
            <span>Harbor Supply Dock</span>
            <span className="text-slate-600">·</span>
            <span className="text-sky-300">{dep.ecosystem}</span>
          </div>
          <h2
            className="mt-0.5 truncate font-mono text-sm font-bold text-white"
            title={dep.package_name}
          >
            {dep.package_name}
          </h2>
          <p className="truncate text-[11px] text-slate-400">
            {dep.version ? `Version ${dep.version} · ` : ""}
            <span className="text-slate-300">
              {dep.is_direct ? "Direct package import" : "Indirect dependency"}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
          title="Close supply dock"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="sim-scrollbar flex-1 space-y-3 overflow-y-auto px-3.5 py-3 text-xs">
        <div className="rounded-xl border border-orange-400/25 bg-orange-500/10 p-2.5 text-[11px] text-orange-100">
          <div className="flex items-center gap-1.5 font-semibold text-orange-200">
            <Package className="h-3.5 w-3.5" />
            <span>Supply Chain Overview</span>
          </div>
          <p className="mt-1 leading-relaxed text-slate-300">
            {consumers.length > 0
              ? `${consumers.length} ${consumers.length === 1 ? "module imports" : "modules import"} freight directly from this pier.`
              : "No tracked repository files currently declare a direct import of this package."}
          </p>
          {consumers.length > 0 && (
            <button
              type="button"
              data-testid="dispatch-dock-cargo-btn"
              onClick={onDispatchCargo}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-orange-400/45 bg-orange-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-orange-100 transition hover:bg-orange-500/35"
            >
              <Truck className="h-3.5 w-3.5" />
              <span>Dispatch Cargo Trucks</span>
            </button>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <span>Consuming Modules</span>
            <span className="font-mono text-orange-300">{consumers.length}</span>
          </div>
          {consumers.length === 0 ? (
            <p className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[11px] text-slate-500">
              Inspecting source files helps map dynamic imports that reference {dep.package_name}.
            </p>
          ) : (
            <div className="space-y-1">
              {consumers.map((f) => (
                <button
                  key={f.file_path}
                  type="button"
                  onClick={() => onSelectFile(f.file_path)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 py-1.5 text-left transition hover:border-orange-400/45 hover:bg-orange-500/10"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Building2 className="h-3 w-3 shrink-0 text-orange-300" />
                    <span className="truncate font-mono text-[11px] text-slate-100">
                      {f.file_path}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {f.sloc} SLOC
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
