import { describe, expect, test } from "bun:test";
import type { StationStop, TransitLine } from "../data/types";
import { computeOctilinearLayout, type Point } from "./octilinearLayout";

function assertStrictlyOctilinear(polyline: Point[]) {
  for (let i = 1; i < polyline.length; i += 1) {
    const dx = polyline[i].x - polyline[i - 1].x;
    const dy = polyline[i].y - polyline[i - 1].y;
    expect(Math.hypot(dx, dy)).toBeGreaterThan(0.5);
    const deg = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
    const mod45 = deg % 45;
    expect(Math.min(mod45, 45 - mod45)).toBeLessThan(0.5);
  }
}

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
    git_signals: {
      churn_90d: 0,
      bugfix_commits_90d: 0,
      distinct_authors_90d: 0,
      cochange_files: [],
    },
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
        stops: [makeStop("a.py::start", 0, "a.py"), makeStop(sharedHub, 1, "core/hub.py")],
      },
    ];

    const layout = computeOctilinearLayout(lines);
    expect(layout.lines).toHaveLength(3);

    // 1. Every polyline segment must be strictly octilinear (multiple of 45 deg)
    for (const ll of layout.lines) {
      assertStrictlyOctilinear(ll.polyline);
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

    // 4. Line 1 exits the offset corridor into its diagonal without a vertical jog
    expect(p1).toHaveLength(4);
    for (let i = 1; i < p1.length; i += 1) {
      expect(p1[i].x).toBeGreaterThan(p1[i - 1].x);
      expect(p1[i].y).toBeLessThanOrEqual(p1[i - 1].y);
    }
  });

  test("merges two converging lines onto a shared terminal hub corridor without jagged kinks", () => {
    const sharedHub = "fs_utils.py::is_sensitive_file";
    const lines: TransitLine[] = [
      {
        id: "line_1",
        name: "Line One",
        code: "L1",
        color: "#06b6d4",
        summary: "Separate",
        trigger: "A",
        stops: [
          makeStop("a.py::s0", 0, "a.py"),
          makeStop("a.py::s1", 1, "a.py"),
          makeStop("a.py::s2", 2, "a.py"),
          makeStop("a.py::s3", 3, "a.py"),
          makeStop("a.py::s4", 4, "a.py"),
        ],
      },
      {
        id: "line_2",
        name: "Line Two",
        code: "L2",
        color: "#f59e0b",
        summary: "Upper merging line",
        trigger: "B",
        stops: [
          makeStop("b.py::s0", 0, "b.py"),
          makeStop("b.py::s1", 1, "b.py"),
          makeStop("b.py::s2", 2, "b.py"),
          makeStop("b.py::s3", 3, "b.py"),
          makeStop(sharedHub, 4, "fs_utils.py"),
        ],
      },
      {
        id: "line_3",
        name: "Line Three",
        code: "L3",
        color: "#10b981",
        summary: "Lower merging line",
        trigger: "C",
        stops: [
          makeStop("c.py::s0", 0, "c.py"),
          makeStop("c.py::s1", 1, "c.py"),
          makeStop("c.py::s2", 2, "c.py"),
          makeStop(sharedHub, 3, "fs_utils.py"),
        ],
      },
    ];

    const layout = computeOctilinearLayout(lines);
    const l2 = layout.lines[1].polyline;
    const l3 = layout.lines[2].polyline;

    assertStrictlyOctilinear(l2);
    assertStrictlyOctilinear(l3);

    // Neither L2 nor L3 should overshoot past the offset track and hook back vertically
    for (let i = 1; i < l2.length; i += 1) {
      expect(l2[i].x).toBeGreaterThan(l2[i - 1].x);
      expect(l2[i].y).toBeGreaterThanOrEqual(l2[i - 1].y);
    }
    for (let i = 1; i < l3.length; i += 1) {
      expect(l3[i].x).toBeGreaterThan(l3[i - 1].x);
      expect(l3[i].y).toBeLessThanOrEqual(l3[i - 1].y);
    }

    // Diagonal bends directly onto the parallel track (no 6px vertical stub)
    const l2Last = l2[l2.length - 1];
    const l2Bend = l2[l2.length - 2];
    const l3Last = l3[l3.length - 1];
    const l3Bend = l3[l3.length - 2];
    expect(l2Last.y).toBe(l2Bend.y);
    expect(l3Last.y).toBe(l3Bend.y);
    expect(l3Last.y - l2Last.y).toBe(12);
    expect(l2Bend.x - l2[l2.length - 3].x).toBeCloseTo(l2Bend.y - l2[l2.length - 3].y, 5);
    expect(l3Bend.x - l3[l3.length - 3].x).toBeCloseTo(l3[l3.length - 3].y - l3Bend.y, 5);
  });

  test("handles collinear offset transitions and short diagonal approaches smoothly", () => {
    const hubA = "hub_a.py::fn";
    const hubB = "hub_b.py::fn";
    const lines: TransitLine[] = [
      {
        id: "line_1",
        name: "Through Line",
        code: "L1",
        color: "#06b6d4",
        summary: "Through",
        trigger: "A",
        stops: [
          makeStop("a.py::0", 0, "a.py"),
          makeStop("a.py::1", 1, "a.py"),
          makeStop(hubA, 2, "hub_a.py"),
          makeStop(hubB, 3, "hub_b.py"),
        ],
      },
      {
        id: "line_2",
        name: "Branching Line",
        code: "L2",
        color: "#f59e0b",
        summary: "Joins at hubA",
        trigger: "B",
        stops: [
          makeStop("b.py::0", 0, "b.py"),
          makeStop("b.py::1", 1, "b.py"),
          makeStop(hubA, 2, "hub_a.py"),
          makeStop(hubB, 3, "hub_b.py"),
        ],
      },
      {
        id: "line_3",
        name: "Late Merge",
        code: "L3",
        color: "#10b981",
        summary: "Joins at hubB",
        trigger: "C",
        stops: [
          makeStop("c.py::0", 0, "c.py"),
          makeStop("c.py::1", 1, "c.py"),
          makeStop(hubB, 2, "hub_b.py"),
          makeStop("c.py::3", 3, "c.py"),
        ],
      },
    ];

    const layout = computeOctilinearLayout(lines);
    for (const ll of layout.lines) {
      assertStrictlyOctilinear(ll.polyline);
      for (let i = 1; i < ll.polyline.length; i += 1) {
        expect(ll.polyline[i].x).toBeGreaterThanOrEqual(ll.polyline[i - 1].x);
      }
    }
  });

  test("symmetrically merges and diverges three lines through a middle Transfer Hub", () => {
    const hub = "shared.py::hub";
    const lines: TransitLine[] = [
      {
        id: "l1",
        name: "L1",
        code: "L1",
        color: "#06b6d4",
        summary: "",
        trigger: "",
        stops: [
          makeStop("a0", 0, "a"),
          makeStop("a1", 1, "a"),
          makeStop(hub, 2, "s"),
          makeStop("a3", 3, "a"),
        ],
      },
      {
        id: "l2",
        name: "L2",
        code: "L2",
        color: "#f59e0b",
        summary: "",
        trigger: "",
        stops: [makeStop("b0", 0, "b"), makeStop(hub, 1, "s"), makeStop("b2", 2, "b")],
      },
      {
        id: "l3",
        name: "L3",
        code: "L3",
        color: "#10b981",
        summary: "",
        trigger: "",
        stops: [
          makeStop("c0", 0, "c"),
          makeStop("c1", 1, "c"),
          makeStop(hub, 2, "s"),
          makeStop("c3", 3, "c"),
        ],
      },
    ];

    const layout = computeOctilinearLayout(lines);
    for (const ll of layout.lines) {
      assertStrictlyOctilinear(ll.polyline);
      for (let i = 1; i < ll.polyline.length; i += 1) {
        expect(ll.polyline[i].x).toBeGreaterThan(ll.polyline[i - 1].x);
      }
    }
    expect(layout.lines[0].polyline[2].y).toBeCloseTo(177.6, 5);
    expect(layout.lines[1].polyline[1].y).toBeCloseTo(186, 5);
    expect(layout.lines[2].polyline[2].y).toBeCloseTo(194.4, 5);
  });
});
