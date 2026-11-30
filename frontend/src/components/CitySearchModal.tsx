import { Box, Building2, Compass, Cpu, Package, Search, Terminal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { extractBuildingDescription } from "../data/buildingDescription";
import type { CitySnapshotBundle } from "../data/cityDataClient";
import { ModalShell } from "./ModalShell";

export type CitySearchSelection =
  | { type: "file"; filePath: string }
  | { type: "symbol"; filePath: string; line: number }
  | { type: "district"; districtPath: string }
  | { type: "package"; packageName: string };

interface SearchEntry {
  id: string;
  kind: "file" | "symbol" | "route" | "district" | "package";
  title: string;
  subtitle: string;
  searchKey: string;
  selection: CitySearchSelection;
}

interface CitySearchModalProps {
  open: boolean;
  bundle: CitySnapshotBundle | null;
  onSelect: (sel: CitySearchSelection) => void;
  onClose: () => void;
}

export function CitySearchModal({ open, bundle, onSelect, onClose }: CitySearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const entries = useMemo<SearchEntry[]>(() => {
    if (!bundle) return [];
    const out: SearchEntry[] = [];

    for (const d of bundle.districts) {
      out.push({
        id: `dist:${d.district_path}`,
        kind: "district",
        title: `${d.district_path}/`,
        subtitle: `${d.file_count} modules · ${d.zone_type.replace(/_/g, " ")}`,
        searchKey:
          `${d.district_path} ${d.display_name} ${d.zone_type} ${d.summary_blurb}`.toLowerCase(),
        selection: { type: "district", districtPath: d.district_path },
      });
    }

    for (const f of bundle.files) {
      const desc = extractBuildingDescription(f);
      const base = f.file_path.split("/").pop() ?? f.file_path;
      out.push({
        id: `file:${f.file_path}`,
        kind: "file",
        title: base,
        subtitle: desc?.short_summary ? `${f.file_path} — ${desc.short_summary}` : f.file_path,
        searchKey:
          `${f.file_path} ${f.building_archetype} ${desc?.short_summary ?? ""}`.toLowerCase(),
        selection: { type: "file", filePath: f.file_path },
      });

      if (desc) {
        for (const ep of desc.endpoints) {
          out.push({
            id: `route:${f.file_path}:${ep}`,
            kind: "route",
            title: ep,
            subtitle: `Route in ${f.file_path}`,
            searchKey: `${ep} ${f.file_path}`.toLowerCase(),
            selection: { type: "file", filePath: f.file_path },
          });
        }
        for (const sym of desc.key_symbols) {
          out.push({
            id: `sym:${f.file_path}:${sym.name}:${sym.start_line}`,
            kind: "symbol",
            title: sym.name,
            subtitle: `${sym.kind} in ${f.file_path} · L${sym.start_line}`,
            searchKey: `${sym.name} ${sym.kind} ${f.file_path} ${sym.doc}`.toLowerCase(),
            selection: { type: "symbol", filePath: f.file_path, line: sym.start_line || 1 },
          });
        }
      }
    }

    const seenPkgs = new Set<string>();
    for (const dep of bundle.deps) {
      if (!dep.is_direct) continue;
      const key = dep.package_name.toLowerCase();
      if (seenPkgs.has(key)) continue;
      seenPkgs.add(key);
      out.push({
        id: `pkg:${dep.package_name}`,
        kind: "package",
        title: dep.package_name,
        subtitle: `Supply Dock (${dep.ecosystem}${dep.version ? ` ${dep.version}` : ""})`,
        searchKey: `${dep.package_name} ${dep.ecosystem}`.toLowerCase(),
        selection: { type: "package", packageName: dep.package_name },
      });
    }

    return out;
  }, [bundle]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Curated defaults: top landmarks + districts + routes
      return entries
        .filter((e) => e.kind === "route" || e.kind === "file" || e.kind === "district")
        .slice(0, 14);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored: Array<{ entry: SearchEntry; score: number }> = [];
    for (const entry of entries) {
      let ok = true;
      for (const tok of tokens) {
        if (!entry.searchKey.includes(tok)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const titleLow = entry.title.toLowerCase();
      let score = 0;
      if (titleLow === q) score += 100;
      else if (titleLow.startsWith(q)) score += 60;
      else if (titleLow.includes(q)) score += 35;
      if (entry.kind === "file") score += 12;
      else if (entry.kind === "route") score += 10;
      else if (entry.kind === "symbol") score += 8;
      else if (entry.kind === "district") score += 6;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
    return scored.slice(0, 20).map((s) => s.entry);
  }, [entries, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (activeIdx >= matches.length) {
      setActiveIdx(0);
    }
  }, [activeIdx, matches.length]);

  const pickEntry = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    onSelect(entry.selection);
    onClose();
  };

  const kindMeta = (kind: SearchEntry["kind"]) => {
    if (kind === "route") {
      return { icon: Terminal, badge: "Route", tone: "bg-emerald-500/20 text-emerald-300" };
    }
    if (kind === "symbol") {
      return { icon: Cpu, badge: "Symbol", tone: "bg-sky-500/20 text-sky-300" };
    }
    if (kind === "district") {
      return { icon: Compass, badge: "District", tone: "bg-amber-500/20 text-amber-300" };
    }
    if (kind === "package") {
      return { icon: Package, badge: "Dock", tone: "bg-purple-500/20 text-purple-300" };
    }
    return { icon: Building2, badge: "File", tone: "bg-white/10 text-slate-200" };
  };

  return (
    <ModalShell
      open={open}
      testId="city-search-modal"
      maxWidthClass="max-w-xl"
      title="Search City"
      subtitle="Jump to any file, symbol, API route, neighborhood, or supply dock"
      icon={<Search className="h-5 w-5 text-amber-400" />}
      closeTitle="Close search (Esc)"
      onClose={onClose}
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-slate-950/90 px-3 py-2 focus-within:border-amber-400/60">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            data-testid="city-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((cur) => (matches.length ? (cur + 1) % matches.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((cur) =>
                  matches.length ? (cur - 1 + matches.length) % matches.length : 0,
                );
              } else if (e.key === "Enter" && matches[activeIdx]) {
                e.preventDefault();
                pickEntry(matches[activeIdx]);
              }
            }}
            placeholder="Search files, symbols, routes, districts, packages..."
            className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
          />
          <kbd className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            ↑↓ Enter
          </kbd>
        </div>

        <div className="sim-scrollbar max-h-80 space-y-1 overflow-y-auto pr-0.5 text-xs">
          {matches.length > 0 ? (
            matches.map((entry, idx) => {
              const meta = kindMeta(entry.kind);
              const Icon = meta.icon;
              const selected = idx === activeIdx;
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-testid={`search-result-${idx}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => pickEntry(entry)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition ${
                    selected
                      ? "bg-amber-400/15 text-white ring-1 ring-amber-400/40"
                      : "text-slate-200 hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-slate-300" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs font-semibold text-white">
                      {entry.title}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">{entry.subtitle}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${meta.tone}`}
                  >
                    {meta.badge}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="flex flex-col items-center gap-1.5 py-8 text-center text-slate-400">
              <Box className="h-6 w-6 text-slate-600" />
              <p className="text-xs">No matching buildings, symbols, or routes found.</p>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
