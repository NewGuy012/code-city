import { describe, expect, test } from "bun:test";
import type { CallEdge, StationStop, TransitLine } from "../data/types";
import { computeOctilinearLayout, estimateStationLabelBox, type Point } from "./octilinearLayout";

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

function makeLine(
  id: string,
  color: string,
  stops: Array<[id: string, filePath?: string]>,
): TransitLine {
  return {
    id,
    name: id,
    code: id.toUpperCase(),
    color,
    summary: "",
    trigger: "",
    stops: stops.map(([sid, fp], idx) => makeStop(sid, idx, fp ?? sid.split("::")[0])),
  };
}

describe("octilinearLayout", () => {
  test("produces strictly 0/45/90 deg segments, aligns Transfer Hubs, and offsets parallel corridors", () => {
    const sharedHub = "core/hub.py::run";
    const lines = [
      makeLine("line_1", "#06b6d4", [["a.py::start"], [sharedHub], ["c.py::end"]]),
      makeLine("line_2", "#f59e0b", [["b.py::start"], [sharedHub], ["d.py::end"]]),
      makeLine("line_3", "#10b981", [["a.py::start"], [sharedHub]]),
    ];

    const layout = computeOctilinearLayout(lines);
    expect(layout.lines).toHaveLength(3);

    for (const ll of layout.lines) {
      assertStrictlyOctilinear(ll.polyline);
    }

    const hubCoords = layout.lines.map((ll) => {
      const hit = ll.stations.find((s) => s.stop.id === sharedHub);
      return hit ? `${hit.x}:${hit.y}` : "";
    });
    expect(new Set(hubCoords).size).toBe(1);

    const p1 = layout.lines[0].polyline;
    const p3 = layout.lines[2].polyline;
    expect(Math.hypot(p1[0].x - p3[0].x, p1[0].y - p3[0].y)).toBeGreaterThanOrEqual(6);

    expect(p1).toHaveLength(4);
    for (let i = 1; i < p1.length; i += 1) {
      expect(p1[i].x).toBeGreaterThan(p1[i - 1].x);
      expect(p1[i].y).toBeLessThanOrEqual(p1[i - 1].y);
    }
  });

  test("merges two converging lines onto a shared terminal hub corridor without jagged kinks", () => {
    const sharedHub = "fs_utils.py::is_sensitive_file";
    const lines = [
      makeLine("line_1", "#06b6d4", [
        ["a.py::s0"],
        ["a.py::s1"],
        ["a.py::s2"],
        ["a.py::s3"],
        ["a.py::s4"],
      ]),
      makeLine("line_2", "#f59e0b", [
        ["b.py::s0"],
        ["b.py::s1"],
        ["b.py::s2"],
        ["b.py::s3"],
        [sharedHub],
      ]),
      makeLine("line_3", "#10b981", [["c.py::s0"], ["c.py::s1"], ["c.py::s2"], [sharedHub]]),
    ];

    const layout = computeOctilinearLayout(lines);
    const l2 = layout.lines[1].polyline;
    const l3 = layout.lines[2].polyline;

    assertStrictlyOctilinear(l2);
    assertStrictlyOctilinear(l3);

    for (let i = 1; i < l2.length; i += 1) {
      expect(l2[i].x).toBeGreaterThan(l2[i - 1].x);
      expect(l2[i].y).toBeGreaterThanOrEqual(l2[i - 1].y);
    }
    for (let i = 1; i < l3.length; i += 1) {
      expect(l3[i].x).toBeGreaterThan(l3[i - 1].x);
      expect(l3[i].y).toBeLessThanOrEqual(l3[i - 1].y);
    }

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
    const lines = [
      makeLine("line_1", "#06b6d4", [["a.py::0"], ["a.py::1"], [hubA], [hubB]]),
      makeLine("line_2", "#f59e0b", [["b.py::0"], ["b.py::1"], [hubA], [hubB]]),
      makeLine("line_3", "#10b981", [["c.py::0"], ["c.py::1"], [hubB], ["c.py::3"]]),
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
    const lines = [
      makeLine("l1", "#06b6d4", [
        ["a0", "a"],
        ["a1", "a"],
        [hub, "s"],
        ["a3", "a"],
      ]),
      makeLine("l2", "#f59e0b", [
        ["b0", "b"],
        [hub, "s"],
        ["b2", "b"],
      ]),
      makeLine("l3", "#10b981", [
        ["c0", "c"],
        ["c1", "c"],
        [hub, "s"],
        ["c3", "c"],
      ]),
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

  test("extracts HTTP seam labels and resolves hub-adjacent station label collisions", () => {
    const hub = "storage/store.py::RepoStore";
    const lines = [
      makeLine("line_1", "#06b6d4", [
        ["ui/Form.tsx::Form"],
        ["ui/client.ts::start"],
        ["api/server.py::handle"],
        [hub],
        ["fs.py::write"],
      ]),
      makeLine("line_2", "#f59e0b", [["b0.py::a"], ["b1.py::b"], ["b2.py::c"], ["b3.py::d"]]),
      makeLine("line_3", "#10b981", [
        ["ui/Ping.tsx::Ping"],
        ["api/health.py::health"],
        ["llm/synth.py::Describe llm status"],
        [hub],
      ]),
      makeLine("line_4", "#f43f5e", [["d0.py::a"], ["d1.py::b"], ["d2.py::c"]]),
      makeLine("line_5", "#8b5cf6", [["e0.py::a"], ["e1.py::b"], ["e2.py::c"]]),
      makeLine("line_6", "#3b82f6", [["cli.py::main"], [hub], ["out.py::done"]]),
    ];
    lines[0].stops[1].edge_to_next = "POST /api/analyze";
    lines[0].stops[1].role = "seam";

    const edges: CallEdge[] = [
      {
        source_symbol: "ui/client.ts::start",
        target_symbol: "api/server.py::handle",
        source_file: "ui/client.ts",
        target_file: "api/server.py",
        kind: "http_seam",
        line: 12,
        label: "POST /api/analyze",
      },
    ];

    const layout = computeOctilinearLayout(lines, edges);
    expect(layout.lines[0].seams).toHaveLength(1);
    expect(layout.lines[0].seams[0].label).toBe("POST /api/analyze");
    expect(layout.lines[0].seams[0].fromFile).toBe("ui/client.ts");
    expect(layout.lines[0].seams[0].toFile).toBe("api/server.py");

    const seenHubs = new Set<string>();
    const boxes = [];
    for (const ll of layout.lines) {
      assertStrictlyOctilinear(ll.polyline);
      for (const st of ll.stations) {
        if (st.isHub) {
          if (seenHubs.has(st.stop.id)) continue;
          seenHubs.add(st.stop.id);
        }
        boxes.push({
          id: st.stop.id,
          box: estimateStationLabelBox(st, st.labelSide, st.labelOffsetY),
        });
      }
    }

    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i].box;
        const b = boxes[j].box;
        const overlaps =
          Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) &&
          Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);
        expect(overlaps).toBe(false);
      }
    }
  });
});
