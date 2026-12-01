import { describe, expect, test } from "bun:test";
import type { StationStop, TransitLine } from "../data/types";
import { computeOctilinearLayout } from "./octilinearLayout";

function makeStop(id: string, stepIndex: number, filePath: string): StationStop {
  return {
    id,
    step_index: stepIndex,
    title: id.split("::")[1] || id,
    file_path: filePath,
    symbol_id: id,
    symbol_name: id.split("::")[1] || id,
    start_line: 1,
    end_line: 5,
    role: "service",
    input_summary: "in",
    transform_summary: "does",
    output_summary: "out",
    narrative: "stop",
    edge_to_next: null,
    local_stops: [],
    snippet: null,
    git_signals: { churn_90d: 0, bugfix_commits_90d: 0, distinct_authors_90d: 0, cochange_files: [] },
  };
}

describe("octilinearLayout", () => {
  test("produces strictly 0/45/90 deg segments, aligns Transfer Hubs, and offsets parallel corridors", () => {
    const sharedHub = "core/hub.py::run";
    const lines: TransitLine[] = [
      {
        id: "line_1",
        name: "Line One",
        code: "L1",
        color: "#06b6d4",
        summary: "First",
        trigger: "A",
        stops: [
          makeStop("a.py::start", 0, "a.py"),
          makeStop(sharedHub, 1, "core/hub.py"),
          makeStop("c.py::end", 2, "c.py"),
        ],
      },
      {
        id: "line_2",
        name: "Line Two",
        code: "L2",
        color: "#f59e0b",
        summary: "Second",
        trigger: "B",
        stops: [
          makeStop("b.py::start", 0, "b.py"),
          makeStop(sharedHub, 1, "core/hub.py"),
          makeStop("d.py::end", 2, "d.py"),
        ],
      },
      {
        id: "line_3",
        name: "Line Three",
        code: "L3",
        color: "#10b981",
        summary: "Third (parallel start/hub)",
        trigger: "C",
        stops: [
          makeStop("a.py::start", 0, "a.py"),
          makeStop(sharedHub, 1, "core/hub.py"),
        ],
      },
    ];

    const layout = computeOctilinearLayout(lines);
    expect(layout.lines).toHaveLength(3);

    // 1. Every polyline segment must be strictly octilinear (multiple of 45 deg)
    for (const ll of layout.lines) {
      for (let i = 1; i < ll.polyline.length; i += 1) {
        const dx = ll.polyline[i].x - ll.polyline[i - 1].x;
        const dy = ll.polyline[i].y - ll.polyline[i - 1].y;
        const deg = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
        const mod45 = deg % 45;
        expect(Math.min(mod45, 45 - mod45)).toBeLessThan(0.5);
      }
    }

    // 2. Transfer Hub coordinates align across all lines visiting it
    const hubCoords = layout.lines.map((ll) => {
      const hit = ll.stations.find((s) => s.stop.id === sharedHub);
      return hit ? `${hit.x}:${hit.y}` : "";
    });
    expect(new Set(hubCoords).size).toBe(1);

    // 3. Parallel overlapping segments between Line 1 and Line 3 are offset >= 6px apart
    const p1 = layout.lines[0].polyline;
    const p3 = layout.lines[2].polyline;
    const sep = Math.hypot(p1[0].x - p3[0].x, p1[0].y - p3[0].y);
    expect(sep).toBeGreaterThanOrEqual(6);
  });
});
