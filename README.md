<div align="center">

  <img src="frontend/public/favicon.svg" alt="CodeMetro logo" width="84" height="84" />

  <h1>CodeMetro</h1>

  <p><strong>Explore any Git codebase as an interactive Transit Map.</strong></p>

  <p>
    CodeMetro turns Python, TypeScript/JS, Go, and Rust repositories into 4–6 core user journeys
    ("Transit Lines") paired with a step-by-step code walkthrough.
  </p>

  <p>
    <a href="#quickstart">Quickstart</a> &nbsp;&bull;&nbsp;
    <a href="#features">Features</a> &nbsp;&bull;&nbsp;
    <a href="#cli">CLI</a> &nbsp;&bull;&nbsp;
    <a href="#development">Development</a>
  </p>

  <p>
    <img src="assets/screenshot.png" alt="CodeMetro Transit Map UI showing octilinear user journeys, HTTP seam pills, transfer hubs, and line cards" width="100%" />
  </p>

</div>

---

> [!NOTE]
> **Local-first by design:** `codemetro serve` and `codemetro dev` bind strictly to loopback (`127.0.0.1` / `localhost`) with localhost-only `Host`/`Origin`/`Referer` checks (enforced in both the stdlib server and Bun dev proxy) and CSP/frame guards. File reads reject symlinks (`O_NOFOLLOW`), remote Git clones block non-public hosts, embedded URL credentials, and unsafe SSH usernames, sensitive files (`.env*`, `*.pem`, `*.key`, `*secret*`, `*credential*`) are excluded from AST scans, snippets, diffs, LLM calls, and static exports, and local paths are scrubbed from exported `repo.json`.

## Quickstart

Requires [`uv`](https://docs.astral.sh/uv/) (`>= 0.5`, Python `3.12+`) and [`bun`](https://bun.sh/) (`>= 1.4.6`).

```bash
# 1. Install dependencies and build the UI
uv sync --extra dev
(cd frontend && bun install && bun run build)

# 2. Analyze the current repo (HEAD) or a public Git URL
uv run codemetro analyze . --llm off

# 3. Launch locally (opens browser and auto-exits when the last tab closes)
bun dev
```

You can also serve the built UI directly from the Python stdlib server (`uv run codemetro serve --open`) or export a zero-backend static bundle (`uv run codemetro export <owner>/<repo> --out ./export-dist`).

## Features

- **Transit Map Overview**: Visualizes 4–6 core journeys on an octilinear SVG map with Transfer Hubs, HTTP seam pills, **Map Lenses** (`Flow`, `Hotspots`, `Bus Factor`, `Tests`), pan/zoom, and one-click SVG export.
- **Scrolly-Stepper Walkthrough**: Clicking any line docks the map into a compact strip and pairs step cards (`In → Does → Out`, git churn/bus-factor/co-change signals, expandable helper/test stops) with spotlighted source code and shareable URL hash deep links.
- **First-PR Toolkit**:
  - **Git Diff Overlay**: Highlights changed files, upstream callers, affected lines, and linked tests against `main`/`master` or `working`, with stale-HEAD detection in the top bar.
  - **Blast Radius**: Highlights upstream callers, downstream dependencies, affected lines, and linked tests.
  - **Route Finder (`⌘K`)**: Traces the shortest call, import, or HTTP seam path between two files on the map.
  - **File Index**: Searchable drawer across all indexed files, symbols, and tests.
  - **Open in Editor**: Deep links to `VS Code` or `Cursor` (`⋯` menu) at the exact line.
- **Lightweight Stack**: Uses `tree-sitter` + Python stdlib (`sqlite3`, `ThreadingHTTPServer`) on the backend and React + pure SVG on the frontend (bundled and served with Bun + `tailwindcss`). Optional LLM narrative enrichment (`llama.cpp` → OpenAI-compatible → Gemini) falls back to deterministic AST summaries.

## CLI

Data is stored under `.codemetro/` by default (override with `--data-dir <path>`).

| Command | Description |
| :--- | :--- |
| `codemetro analyze <source>` | Analyze `HEAD` of a local path or Git URL (`--llm auto\|off`) |
| `codemetro list` | List analyzed repositories and line/station counts |
| `codemetro dev` | Start backend + Bun HMR UI (`bun dev`; auto-opens & auto-exits) |
| `codemetro serve` | Serve the built UI from the Python stdlib server (`--open`, `--auto-exit`) |
| `codemetro stop` | Stop a running local server (`bun run stop`, or via the header `⋯` menu) |
| `codemetro export <owner/repo>` | Export a zero-backend static site, `transit-map.svg`, and `badge.svg` |

## Development

```bash
# Backend checks & tests
uv run ruff format --check backend/src backend/tests
uv run ruff check backend/src backend/tests
uv run --extra dev pytest -v

# Frontend checks, tests & build
cd frontend && bun fmt --no-script --check && bun check && bun run lint && bun test && bun run build
```
