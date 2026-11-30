import { ChevronRight, MessageCircle, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { CitySnapshotBundle } from "../data/cityDataClient";

export interface CityChirpItem {
  id: string;
  tag: string;
  tone: string;
  text: string;
  filePath?: string;
}

export function buildCityChirpItems(
  bundle: CitySnapshotBundle,
  visitedCount: number,
): CityChirpItem[] {
  const items: CityChirpItem[] = [];
  const totalFiles = bundle.files.length;
  if (totalFiles === 0) return items;

  const degree = new Map<string, number>();
  for (const imp of bundle.imports) {
    degree.set(imp.source_file, (degree.get(imp.source_file) ?? 0) + 1);
    degree.set(imp.target_file, (degree.get(imp.target_file) ?? 0) + 1);
  }

  const entry = bundle.files.find(
    (f) => f.zone_type === "harbor_gates" || f.building_archetype === "grand_terminal",
  );
  if (entry) {
    items.push({
      id: "entry",
      tag: "Harbor Watch",
      tone: "text-sky-300",
      text: `${entry.file_path.split("/").pop()} greets incoming requests in ${entry.district_path}/ (${entry.sloc} SLOC).`,
      filePath: entry.file_path,
    });
  }

  const busiest = [...bundle.files].sort(
    (a, b) => (degree.get(b.file_path) ?? 0) - (degree.get(a.file_path) ?? 0) || b.sloc - a.sloc,
  )[0];
  const busiestDeg = busiest ? (degree.get(busiest.file_path) ?? 0) : 0;
  if (busiest && busiestDeg > 0) {
    items.push({
      id: "hub",
      tag: "Transit Desk",
      tone: "text-amber-300",
      text: `Downtown rush: ${busiest.file_path.split("/").pop()} handles ${busiestDeg} direct module links.`,
      filePath: busiest.file_path,
    });
  }

  const complexFile = [...bundle.files].sort(
    (a, b) => b.max_complexity - a.max_complexity || b.hotspot_score - a.hotspot_score,
  )[0];
  if (complexFile && complexFile.max_complexity >= 4) {
    const mostComplexSym = complexFile.role_signals?.description?.most_complex_symbol;
    items.push({
      id: "complex",
      tag: "Zoning Beat",
      tone: "text-orange-300",
      text: mostComplexSym
        ? `${complexFile.file_path.split("/").pop()} peaks at Cx ${complexFile.max_complexity} inside ${mostComplexSym.name}().`
        : `${complexFile.file_path.split("/").pop()} carries the city's highest branching (Cx ${complexFile.max_complexity}).`,
      filePath: complexFile.file_path,
    });
  }

  const topFault = [...bundle.cochanges].sort((a, b) => b.shared_commits - a.shared_commits)[0];
  if (topFault) {
    items.push({
      id: "fault",
      tag: "Seismic",
      tone: "text-fuchsia-300",
      text: `${topFault.file_a.split("/").pop()} & ${topFault.file_b.split("/").pop()} shifted together in ${topFault.shared_commits} commits.`,
      filePath: topFault.file_a,
    });
  }

  const soleKeeper = bundle.files.find((f) => f.distinct_authors_90d <= 1 && f.sloc >= 30);
  if (soleKeeper) {
    items.push({
      id: "busfactor",
      tag: "Civic Desk",
      tone: "text-rose-300",
      text: `${soleKeeper.file_path.split("/").pop()} relies on a single keeper over the last 90 days.`,
      filePath: soleKeeper.file_path,
    });
  }

  const directDeps = bundle.deps.filter((d) => d.is_direct);
  if (directDeps.length > 0) {
    const sampleNames = directDeps
      .slice(0, 2)
      .map((d) => d.package_name)
      .join(", ");
    items.push({
      id: "harbor",
      tag: "Harbor",
      tone: "text-emerald-300",
      text: `Supply freight arriving from ${sampleNames}${directDeps.length > 2 ? ` +${directDeps.length - 2} more` : ""}.`,
    });
  }

  const pct = Math.min(100, Math.round((visitedCount / totalFiles) * 100));
  items.push({
    id: "explored",
    tag: "Explorer",
    tone: "text-teal-300",
    text: `City survey: ${visitedCount} of ${totalFiles} buildings explored (${pct}%).`,
  });

  return items;
}

interface CityChirperProps {
  bundle: CitySnapshotBundle;
  visitedCount: number;
  onFocusFile: (filePath: string) => void;
  className?: string;
}

export function CityChirper({
  bundle,
  visitedCount,
  onFocusFile,
  className = "",
}: CityChirperProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [index, setIndex] = useState(0);

  const items = useMemo(() => buildCityChirpItems(bundle, visitedCount), [bundle, visitedCount]);

  useEffect(() => {
    if (collapsed || items.length <= 1) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setIndex((cur) => (cur + 1) % items.length);
    }, 12_000);
    return () => clearInterval(timer);
  }, [collapsed, items.length]);

  if (items.length === 0) return null;

  const active = items[index % items.length];

  if (collapsed) {
    return (
      <button
        type="button"
        data-testid="city-chirper-restore"
        onClick={() => setCollapsed(false)}
        title="Show City Wire ticker"
        className={`sim-panel pointer-events-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-sky-300 transition hover:bg-white/[0.08] hover:text-white ${className}`}
      >
        <MessageCircle className="h-2.5 w-2.5" />
        <span>City Wire</span>
      </button>
    );
  }

  return (
    <div
      data-testid="city-chirper"
      className={`sim-panel pointer-events-auto flex max-w-[min(32rem,calc(var(--hud-vw,100vw)-2rem))] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] ${className}`}
    >
      <MessageCircle className={`h-3 w-3 shrink-0 ${active.tone}`} />
      <span className={`shrink-0 font-semibold uppercase tracking-wider text-[9px] ${active.tone}`}>
        {active.tag}
      </span>
      <span className="text-slate-600">·</span>
      {active.filePath ? (
        <button
          type="button"
          onClick={() => onFocusFile(active.filePath!)}
          title={`Fly to ${active.filePath}`}
          className="min-w-0 truncate text-left text-slate-200 transition hover:text-white hover:underline"
        >
          {active.text}
        </button>
      ) : (
        <span className="min-w-0 truncate text-slate-200">{active.text}</span>
      )}
      {items.length > 1 && (
        <button
          type="button"
          data-testid="city-chirper-next"
          onClick={() => setIndex((cur) => (cur + 1) % items.length)}
          title="Next city bulletin"
          className="shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
        >
          <ChevronRight className="h-3 w-3" />
        </button>
      )}
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        title="Minimize City Wire"
        className="shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
      >
        <X className="h-2.5 w-2.5" />
      </button>
    </div>
  );
}
