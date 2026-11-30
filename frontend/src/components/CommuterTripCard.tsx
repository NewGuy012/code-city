import { Bus, Car, Eye, MapPin, Ship, Truck, X } from "lucide-react";

import type { SimVehicleRender } from "../city/isoRenderer2D";

interface CommuterTripCardProps {
  vehicle: SimVehicleRender;
  isFollowing: boolean;
  onFocusFile: (filePath: string) => void;
  onToggleFollow: () => void;
  onClose: () => void;
  className?: string;
}

const VEHICLE_LABELS: Record<string, string> = {
  commuter_car: "Module Commuter",
  supply_truck: "Supply Freight",
  cargo_ship: "Harbor Freighter",
  fire_truck: "Lint Response",
  sweeper: "Cleanup Crew",
  bus: "Express Transit",
};

function VehicleIcon({ type }: { type: string }) {
  if (type === "bus") return <Bus className="h-3.5 w-3.5 text-cyan-300" />;
  if (type === "cargo_ship") return <Ship className="h-3.5 w-3.5 text-amber-300" />;
  if (type === "supply_truck" || type === "fire_truck" || type === "sweeper") {
    return <Truck className="h-3.5 w-3.5 text-orange-300" />;
  }
  return <Car className="h-3.5 w-3.5 text-sky-300" />;
}

export function CommuterTripCard({
  vehicle,
  isFollowing,
  onFocusFile,
  onToggleFollow,
  onClose,
  className = "",
}: CommuterTripCardProps) {
  const stops =
    vehicle.routeFiles && vehicle.routeFiles.length > 0
      ? vehicle.routeFiles
      : [vehicle.sourceFile, vehicle.targetFile].filter(
          (s): s is string => typeof s === "string" && s.length > 0,
        );
  const uniqueStops = Array.from(new Set(stops)).slice(0, 6);
  const subtitle = vehicle.label || VEHICLE_LABELS[vehicle.type] || "City Vehicle";

  return (
    <div
      data-testid="commuter-trip-card"
      className={`sim-panel pointer-events-auto flex w-64 max-w-[calc(var(--hud-vw,100vw)-2rem)] flex-col gap-2 rounded-2xl p-2.5 text-xs ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
            <VehicleIcon type={vehicle.type} />
            <span>{VEHICLE_LABELS[vehicle.type] ?? "Trip"}</span>
            {vehicle.isExpress && (
              <span className="rounded bg-cyan-500/20 px-1 py-0.5 text-[9px] text-cyan-200">
                TRACE
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate font-medium text-white" title={subtitle}>
            {subtitle}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close vehicle trip card"
          className="rounded-lg p-1 text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {uniqueStops.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {uniqueStops.map((path, idx) => (
            <button
              key={`${path}-${idx}`}
              type="button"
              onClick={() => onFocusFile(path)}
              title={`Inspect ${path}`}
              className="flex max-w-full items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-200 transition hover:border-cyan-400/50 hover:bg-cyan-500/15 hover:text-white"
            >
              <MapPin className="h-2.5 w-2.5 shrink-0 text-amber-300" />
              <span className="truncate">{path.split("/").pop() || path}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="follow-vehicle-btn"
          onClick={onToggleFollow}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
            isFollowing
              ? "border-cyan-400/60 bg-cyan-500/25 text-cyan-100"
              : "border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]"
          }`}
        >
          <Eye className="h-3 w-3" />
          <span>{isFollowing ? "Unfollow" : "Follow Cam"}</span>
        </button>
      </div>
    </div>
  );
}
