import { describe, expect, test } from "bun:test";
import { buildRepoFileUri } from "./editorLinks";
import { computeBlastRadius, findShortestRoute } from "./graphAlgorithms";
import type { CallEdge, FileEntry, StationStop, TransitBundle } from "./types";

const EMPTY_GIT = {
  churn_90d: 0,
  bugfix_commits_90d: 0,
  distinct_authors_90d: 0,
  cochange_files: [],
};

function makeStop(id: string, stepIndex: number, filePath: string): StationStop {
  return {
    id,
    step_index: stepIndex,
    title: id.split("::")[1] || id,
    file_path: filePath,
    symbol_id: id,
    symbol_name: id.split("::")[1] || id,
    start_line: 1,
    end_line: 10,
    role: "service",
    input_summary: "in",
    transform_summary: "does",
    output_summary: "out",
    narrative: "stop",
    edge_to_next: null,
    local_stops: [],
    snippet: null,
    git_signals: EMPTY_GIT,
  };
}

function makeFile(filePath: string, imports: string[] = [], isTest = false): FileEntry {
  return {
    file_path: filePath,
    language: filePath.endsWith(".py") ? "python" : "typescript",
    sloc: 20,
    symbol_count: 1,
    is_test: isTest,
    summary: filePath,
    line_ids: isTest ? [] : ["line_1"],
    imports,
    imported_by: [],
    git_signals: EMPTY_GIT,
    symbols: [],
  };
}

function makeEdge(
  sourceFile: string,
  targetFile: string,
  kind: CallEdge["kind"],
  label: string,
): CallEdge {
  return {
    source_symbol: `${sourceFile}::fn`,
    target_symbol: `${targetFile}::fn`,
    source_file: sourceFile,
    target_file: targetFile,
    kind,
    line: 1,
    label,
  };
}

function makeTestBundle(): TransitBundle {
  return {
    schema_version: 1,
    repo: {
      owner: "acme",
      repo: "demo",
      name: "Demo",
      source: "/tmp/demo",
      commit_sha: "abc1234",
      committed_at: "2026-06-01T00:00:00Z",
      analyzed_at: "2026-06-01T00:00:00Z",
      repo_kind: "fullstack",
      overview: "Demo app",
      total_files: 5,
      total_sloc: 100,
      line_count: 1,
      station_count: 3,
      language_breakdown: { typescript: 2, python: 3 },
    },
    lines: [
      {
        id: "line_1",
        name: "API Analyze Flow",
        code: "L1",
        color: "#06b6d4",
        summary: "UI to DB",
        trigger: "POST /api/analyze",
        stops: [
          makeStop("web/App.tsx::App", 0, "web/App.tsx"),
          makeStop("api/server.py::handle", 1, "api/server.py"),
          makeStop("core/store.py::save", 2, "core/store.py"),
        ],
      },
    ],
    files: [
      makeFile("web/App.tsx", ["web/client.ts"]),
      makeFile("web/client.ts"),
      makeFile("api/server.py", ["core/store.py"]),
      makeFile("core/store.py"),
      makeFile("tests/test_server.py", ["api/server.py"], true),
    ],
    edges: [
      makeEdge("web/App.tsx", "web/client.ts", "call", "postJob"),
      makeEdge("web/client.ts", "api/server.py", "http_seam", "POST /api/jobs"),
      makeEdge("api/server.py", "core/store.py", "call", "save"),
      makeEdge("tests/test_server.py", "api/server.py", "test_link", "tests"),
    ],
    llm_source: "ast",
    llm_model: null,
    bundled_sources: null,
  };
}

describe("graphAlgorithms & editorLinks", () => {
  test("computeBlastRadius traverses upstream callers, downstream callees, and linked tests", () => {
    const res = computeBlastRadius(makeTestBundle(), "api/server.py");

    expect(res.upstreamDepths["web/client.ts"]).toBe(1);
    expect(res.upstreamDepths["web/App.tsx"]).toBe(2);
    expect(res.downstreamDepths["core/store.py"]).toBe(1);
    expect(res.affectedLineIds).toEqual(["line_1"]);
    expect(res.linkedTests).toEqual(["tests/test_server.py"]);
  });

  test("findShortestRoute finds directed multi-hop path and undirected fallback", () => {
    const bundle = makeTestBundle();
    const route = findShortestRoute(bundle, "web/App.tsx", "core/store.py");
    expect(route?.directed).toBe(true);
    expect(route?.hops.map((h) => h.kind)).toEqual(["call", "http_seam", "call"]);
    expect(route?.hops.map((h) => h.toFile)).toEqual([
      "web/client.ts",
      "api/server.py",
      "core/store.py",
    ]);

    const rev = findShortestRoute(bundle, "core/store.py", "web/App.tsx");
    expect(rev?.directed).toBe(false);
    expect(rev?.hops).toHaveLength(3);
  });

  test("buildRepoFileUri encodes segments and omits links without repo root", () => {
    expect(buildRepoFileUri("vscode", null, "/work/my repo", "src/a#1.ts", 12)).toBe(
      "vscode://file/work/my%20repo/src/a%231.ts:12",
    );
    expect(buildRepoFileUri("cursor", null, "", "src/a.ts", 1)).toBeNull();
  });
});
