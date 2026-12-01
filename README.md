<div align="center">

  <img src="assets/logo.png" alt="CodeMetro logo" width="112" height="112" />

  <h1>CodeMetro</h1>

  <p><strong>Interactive Transit Map &amp; Scrolly-Stepper codebase onboarding studio.</strong></p>

  <p>
    Explore any Git repository through <strong>4–6 core user journeys ("Transit Lines")</strong>,
    an octilinear SVG Transit Map, and a Code Hike–style Scrolly-Stepper synced with spotlighted source code
    across Python, TypeScript/JS, Go, and Rust.
  </p>

  <p>
    <a href="#quickstart">Quickstart</a> &nbsp;&bull;&nbsp;
    <a href="#features">Features</a> &nbsp;&bull;&nbsp;
    <a href="#cli">CLI</a> &nbsp;&bull;&nbsp;
    <a href="#architecture">Architecture</a> &nbsp;&bull;&nbsp;
    <a href="#development">Development</a>
  </p>

</div>

---

> [!IMPORTANT]
> **Local Mode Only:** CodeMetro is designed for **local codebase exploration**. The control plane (`codecity serve`) binds to `127.0.0.1` by default, restricts API/CORS/CSRF requests to `localhost` / `127.0.0.1` origins, stores HEAD bundles as local JSON under `.codecity/`, and strictly excludes sensitive files (`.env*`, `*.pem`, `*.key`, `*secret*`, `*credential*`) from code snippets, cloud LLM calls, and static exports. Do not expose `codecity serve` to public networks.

## Quickstart

Requires [`uv`](https://docs.astral.sh/uv/) (`>= 0.5`, Python `3.12+`) and [`bun`](https://bun.sh/) (`>= 1.4.6`).

```bash
# 1. Install minimal dependencies & build the studio UI
uv sync --extra dev
(cd frontend && bun install && bun run build)

# 2. Analyze HEAD of a local repository or public Git URL
uv run codecity analyze . --llm off

# 3. Launch CodeMetro locally (backend + HMR frontend, auto-opens browser, auto-exits on tab close)
bun dev
# Or serve the built UI directly on http://127.0.0.1:8787 (single stdlib process):
# uv run codecity serve --open
```

### Previewing on Localhost

- **Single-Command Dev Mode (`http://127.0.0.1:5173`)**: Run `bun dev` (or `uv run codecity dev`) from the repo root. It automatically stops older local instances (`--no-replace` to keep running), starts the Python stdlib server (`:8787`) and Vite HMR (`:5173`), opens the Studio UI in your browser (`--no-open` to skip), and **auto-exits** 15 seconds after the last browser tab closes (`--no-auto-exit` to keep running). Stop anytime via `Ctrl+C`, **Stop** in the header, or `bun run stop` (`uv run codecity stop`).
- **Built Local App (`http://127.0.0.1:8787`)**: Run `uv run codecity serve` (or `bun run serve`) after building `frontend/dist`.
- **Zero-Backend Static Export Preview**: Export a self-contained static bundle (no server or WASM required) and serve over local HTTP:

```bash
uv run codecity list
uv run codecity export <owner>/<repo> --out ./export-dist
python3 -m http.server 8080 --bind 127.0.0.1 --directory ./export-dist
# Open http://127.0.0.1:8080 (also generates export-dist/transit-map.svg and export-dist/badge.svg)
```

---

## Features

- **Stage 1 — Full-Screen Octilinear Transit Map**: Renders 4–6 core user journeys and data pipelines (`0° / 45° / 90°` SVG tracks with parallel corridor offsets, Transfer Hub interchange markers, HTTP seam pills, animated request packet, pan/zoom, and 1-click SVG download) paired with a glanceable Line deck tracking exploration progress.
- **Stage 2 — Code Hike Scrolly-Stepper**: Selecting any Line docks the Transit Map into a compact live strip and opens a two-column walkthrough — scroll or use `↑`/`↓` keys on the left (`In → Does → Out`, git churn/bus-factor/co-change signals, expandable Local stops for helpers/models/tests) synced with **Spotlighted Source Code** on the right.
- **First-PR Toolkit**:
  - **Blast-Radius Highlight**: `< 2 ms` in-memory BFS highlights upstream callers (amber), downstream impact (rose), affected Lines, and linked tests.
  - **A → B Route Finder (`⌘K`)**: Shortest call / HTTP seam / import path across files, overlaid directly onto the Transit Map.
  - **Station Yard / File Index**: Searchable drawer covering every indexed file (`All`, `On Lines`, `Off-Line`, `Tests`, and language filters).
  - **Open in Editor**: 1-click `vscode://file/...` and `cursor://file/...` deep links anchored to the active symbol line.
- **Dependency Diet & Optional Cached LLM**: Backend uses only `tree-sitter` (+ 4 language grammars) and Python 3.12 stdlib (`sqlite3`, `ThreadingHTTPServer`, `urllib.request`). Frontend uses only `react`, `react-dom`, and `lucide-react` (zero WASM, zero WebGL). Optional LLM enrichment (`llama.cpp` → OpenAI-compatible → Gemini) falls back cleanly to deterministic AST narratives.

---

## CLI

Store data defaults to `.codecity/` (override with `codecity --data-dir <path> ...`).

| Command | Purpose |
| :--- | :--- |
| `codecity analyze <source>` | Analyze HEAD of a local repo or Git URL (`--owner`, `--repo`, `--semantic`, `--llm auto\|off`) |
| `codecity list` | List analyzed repositories, repo kind, Transit Line counts, station counts, and file counts |
| `codecity serve` | Start the stdlib HTTP control plane and built Studio UI (`--host`, `--port`, `--open`, `--auto-exit`, `--no-replace`) |
| `codecity dev` | Start stdlib server + Vite HMR together (`bun dev` alias; auto-replaces older instances, opens browser, auto-exits on tab close) |
| `codecity stop` | Cleanly stop a running local `codecity dev` or `codecity serve` instance (`bun run stop` alias; `--force`) |
| `codecity export <owner/repo>` | Export a static bundle + `transit-map.svg` + `badge.svg` (`--out <dir>`, `--include-source`) |

---

## Architecture

| Layer | Stack | Role |
| :--- | :--- | :--- |
| **Analyzer** | `Tree-sitter` (Python, TS/JS, Go, Rust), single-pass `git log` | Symbol signatures, call sites, cross-boundary HTTP seam matching, test links, 90-day churn/bus-factor/co-change, deterministic + optional LLM Journey Synthesis |
| **Storage** | Atomic JSON + `sqlite3` WAL | Per-repo HEAD `TransitBundle` JSON (`.codecity/repos/<owner>__<repo>.json`), catalog `.codecity/index.json`, and content-addressed LLM summary cache |
| **Control Plane** | Python stdlib `ThreadingHTTPServer` + SSE | Localhost-validated REST & SSE API (`/api/repos`, `/api/analyze`, `/api/jobs/<id>/events`, `/api/repos/.../source`, `/api/export`, `/api/heartbeat`, `/api/shutdown`) and static SPA server |
| **Studio UI** | `React 19`, `lucide-react`, Tailwind CSS, pure SVG | Two-stage Transit Map + Scrolly-Stepper workspace, zero-dep syntax tokenizer, in-memory graph BFS, and static/live dual mode |

---

## Development

Run the full verification suite across backend and frontend:

```bash
# Backend formatting, lint, and unit/server tests
uv run ruff format --check backend/src backend/tests
uv run ruff check backend/src backend/tests
uv run --extra dev pytest -v

# Frontend formatting, typecheck, lint, unit tests, and production bundle
cd frontend && bun fmt --no-script --check && bun check && bun run lint && bun test && bun run build
```
