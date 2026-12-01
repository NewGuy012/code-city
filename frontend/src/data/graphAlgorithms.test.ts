import { describe, expect, test } from "bun:test";
import { computeBlastRadius, findShortestRoute } from "./graphAlgorithms";
import type { TransitBundle } from "./types";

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
      architecture_summary: "Two lines",
      total_files: 5,
      total_sloc: 120,
      line_count: 1,
      station_count: 4,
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
          {
            id: "web/App.tsx::App",
            step_index: 0,
            title: "App",
            file_path: "web/App.tsx",
            symbol_id: "web/App.tsx::App",
            symbol_name: "App",
            start_line: 1,
            end_line: 10,
            role: "ui",
            input_summary: "click",
            transform_summary: "triggers fetch",
            output_summary: "POST",
            narrative: "UI root",
            edge_to_next: "calls analyze()",
            local_stops: [],
            snippet: null,
            git_signals: {
              churn_90d: 1,
              bugfix_commits_90d: 0,
              distinct_authors_90d: 1,
              cochange_files: [],
            },
          },
          {
            id: "api/server.py::handle",
            step_index: 1,
            title: "Handle",
            file_path: "api/server.py",
            symbol_id: "api/server.py::handle",
            symbol_name: "handle",
            start_line: 1,
            end_line: 10,
            role: "handler",
            input_summary: "req",
            transform_summary: "runs core",
            output_summary: "json",
            narrative: "HTTP handler",
            edge_to_next: "calls run()",
            local_stops: [],
            snippet: null,
            git_signals: {
              churn_90d: 2,
              bugfix_commits_90d: 0,
              distinct_authors_90d: 1,
              cochange_files: [],
            },
          },
          {
            id: "core/store.py::save",
            step_index: 2,
            title: "Save",
            file_path: "core/store.py",
            symbol_id: "core/store.py::save",
            symbol_name: "save",
            start_line: 1,
            end_line: 10,
            role: "data",
            input_summary: "row",
            transform_summary: "writes json",
            output_summary: "path",
            narrative: "Persists",
            edge_to_next: null,
            local_stops: [],
            snippet: null,
            git_signals: {
              churn_90d: 3,
              bugfix_commits_90d: 1,
              distinct_authors_90d: 1,
              cochange_files: [],
            },
          },
        ],
      },
    ],
    files: [
      {
        file_path: "web/App.tsx",
        language: "typescript",
        sloc: 30,
        symbol_count: 1,
        is_test: false,
        summary: "UI",
        line_ids: ["line_1"],
        imports: ["web/client.ts"],
        imported_by: [],
        git_signals: {
          churn_90d: 1,
          bugfix_commits_90d: 0,
          distinct_authors_90d: 1,
          cochange_files: [],
        },
        symbols: [],
      },
      {
        file_path: "web/client.ts",
        language: "typescript",
        sloc: 20,
        symbol_count: 1,
        is_test: false,
        summary: "Client",
        line_ids: [],
        imports: [],
        imported_by: ["web/App.tsx"],
        git_signals: {
          churn_90d: 1,
          bugfix_commits_90d: 0,
          distinct_authors_90d: 1,
          cochange_files: [],
        },
        symbols: [],
      },
      {
        file_path: "api/server.py",
        language: "python",
        sloc: 30,
        symbol_count: 1,
        is_test: false,
        summary: "Server",
        line_ids: ["line_1"],
        imports: ["core/store.py"],
        imported_by: [],
        git_signals: {
          churn_90d: 2,
          bugfix_commits_90d: 0,
          distinct_authors_90d: 1,
          cochange_files: [],
        },
        symbols: [],
      },
      {
        file_path: "core/store.py",
        language: "python",
        sloc: 25,
        symbol_count: 1,
        is_test: false,
        summary: "Store",
        line_ids: ["line_1"],
        imports: [],
        imported_by: ["api/server.py"],
        git_signals: {
          churn_90d: 3,
          bugfix_commits_90d: 1,
          distinct_authors_90d: 1,
          cochange_files: [],
        },
        symbols: [],
      },
      {
        file_path: "tests/test_server.py",
        language: "python",
        sloc: 15,
        symbol_count: 1,
        is_test: true,
        summary: "Tests",
        line_ids: [],
        imports: ["api/server.py"],
        imported_by: [],
        git_signals: {
          churn_90d: 1,
          bugfix_commits_90d: 0,
          distinct_authors_90d: 1,
          cochange_files: [],
        },
        symbols: [],
      },
    ],
    edges: [
      {
        source_symbol: "web/App.tsx::App",
        target_symbol: "web/client.ts::postJob",
        source_file: "web/App.tsx",
        target_file: "web/client.ts",
        kind: "call",
        line: 4,
        label: "postJob",
      },
      {
        source_symbol: "web/client.ts::postJob",
        target_symbol: "api/server.py::handle",
        source_file: "web/client.ts",
        target_file: "api/server.py",
        kind: "http_seam",
        line: 7,
        label: "POST /api/jobs",
      },
      {
        source_symbol: "api/server.py::handle",
        target_symbol: "core/store.py::save",
        source_file: "api/server.py",
        target_file: "core/store.py",
        kind: "call",
        line: 8,
        label: "save",
      },
      {
        source_symbol: "tests/test_server.py::test_handle",
        target_symbol: "api/server.py::handle",
        source_file: "tests/test_server.py",
        target_file: "api/server.py",
        kind: "test_link",
        line: 1,
        label: "tests",
      },
    ],
    llm_source: "ast",
    llm_model: null,
    bundled_sources: null,
  };
}

describe("graphAlgorithms", () => {
  test("computeBlastRadius traverses upstream callers, downstream callees, and linked tests", () => {
    const bundle = makeTestBundle();
    const res = computeBlastRadius(bundle, "api/server.py");

    expect(res.upstreamDepths["web/client.ts"]).toBe(1);
    expect(res.upstreamDepths["web/App.tsx"]).toBe(2);
    expect(res.downstreamDepths["core/store.py"]).toBe(1);
    expect(res.affectedLineIds).toEqual(["line_1"]);
    expect(res.linkedTests).toEqual(["tests/test_server.py"]);
  });

  test("findShortestRoute finds directed multi-hop path across http_seam", () => {
    const bundle = makeTestBundle();
    const route = findShortestRoute(bundle, "web/App.tsx", "core/store.py");

    expect(route).not.toBeNull();
    expect(route?.directed).toBe(true);
    expect(route?.hops.map((h) => h.kind)).toEqual(["call", "http_seam", "call"]);
    expect(route?.hops.map((h) => h.toFile)).toEqual([
      "web/client.ts",
      "api/server.py",
      "core/store.py",
    ]);
  });
});
