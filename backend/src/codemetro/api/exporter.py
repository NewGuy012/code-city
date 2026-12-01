"""Zero-backend static bundle exporter, Shields SVG badge, and standalone vector Transit Map."""

from __future__ import annotations

import html
import json
import math
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from codemetro.fs_utils import find_bun, is_sensitive_file, safe_read_text
from codemetro.models import RepoSummary, TransitBundle
from codemetro.storage.store import RepoStore


@dataclass
class ExportResult:
    """Paths produced by exporting a static CodeMetro onboarding bundle."""

    output_dir: Path
    manifest_path: Path
    repo_json_path: Path
    badge_path: Path
    transit_map_path: Path


def default_frontend_dist() -> Path:
    return Path(__file__).resolve().parents[4] / "frontend" / "dist"


def _ensure_frontend_dist(frontend_dist: Path | None) -> Path:
    dist_dir = (frontend_dist or default_frontend_dist()).resolve()
    if (dist_dir / "index.html").exists():
        return dist_dir
    bun_bin = find_bun()
    if not bun_bin:
        raise FileNotFoundError("Bun executable not found to build frontend dist")
    subprocess.run([bun_bin, "run", "build"], cwd=dist_dir.parent, check=True)
    return dist_dir


def render_badge_svg(repo: RepoSummary) -> str:
    """Render a Shields-style SVG README badge summarizing Transit Lines and stations."""
    left_raw = f"CodeMetro · {repo.owner}/{repo.repo}"
    right_raw = f"{repo.line_count} lines · {repo.station_count} stops"
    left_txt = html.escape(left_raw)
    right_txt = html.escape(right_raw)
    left_w = max(124, len(left_raw) * 7 + 18)
    right_w = max(124, len(right_raw) * 7 + 18)
    total_w = left_w + right_w
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{total_w}" height="24" role="img">\n'
        f'  <linearGradient id="g" x2="0" y2="100%">'
        f'<stop offset="0" stop-color="#fff" stop-opacity=".12"/>'
        f'<stop offset="1" stop-opacity=".15"/></linearGradient>\n'
        f'  <clipPath id="r"><rect width="{total_w}" height="24" rx="5" fill="#fff"/></clipPath>\n'
        f'  <g clip-path="url(#r)">\n'
        f'    <rect width="{left_w}" height="24" fill="#0f172a"/>\n'
        f'    <rect x="{left_w}" width="{right_w}" height="24" fill="#06b6d4"/>\n'
        f'    <rect width="{total_w}" height="24" fill="url(#g)"/>\n'
        f"  </g>\n"
        f'  <g fill="#f8fafc" text-anchor="middle" '
        f'font-family="Verdana,Geneva,sans-serif" font-size="11" font-weight="bold">\n'
        f'    <text x="{left_w / 2:.1f}" y="16">{left_txt}</text>\n'
        f'    <text x="{left_w + right_w / 2:.1f}" y="16" fill="#04121d">{right_txt}</text>\n'
        f"  </g>\n"
        f"</svg>\n"
    )


def _octilinear_path(points: list[tuple[float, float]]) -> str:
    """Build a crisp 45/90-degree octilinear SVG path string through `(x, y)` coordinates."""
    if not points:
        return ""
    if len(points) == 1:
        x, y = points[0]
        return f"M {x:.1f} {y:.1f}"

    expanded: list[tuple[float, float]] = [points[0]]
    for x1, y1 in points[1:]:
        x0, y0 = expanded[-1]
        dx = x1 - x0
        dy = y1 - y0
        if abs(dx) > 1.0 and abs(dy) > 1.0 and abs(abs(dx) - abs(dy)) > 1.0:
            # Split into a 45-degree diagonal segment followed by a horizontal/vertical segment
            diag = min(abs(dx), abs(dy))
            mx = x0 + math.copysign(diag, dx)
            my = y0 + math.copysign(diag, dy)
            expanded.append((mx, my))
        expanded.append((x1, y1))

    cmds = [f"M {expanded[0][0]:.1f} {expanded[0][1]:.1f}"]
    for idx in range(1, len(expanded) - 1):
        px, py = expanded[idx - 1]
        cx, cy = expanded[idx]
        nx, ny = expanded[idx + 1]
        v1x, v1y = cx - px, cy - py
        v2x, v2y = nx - cx, ny - cy
        l1 = math.hypot(v1x, v1y)
        l2 = math.hypot(v2x, v2y)
        r = min(10.0, l1 * 0.35, l2 * 0.35)
        if r < 1.5:
            cmds.append(f"L {cx:.1f} {cy:.1f}")
            continue
        ax = cx - (v1x / l1) * r
        ay = cy - (v1y / l1) * r
        bx = cx + (v2x / l2) * r
        by = cy + (v2y / l2) * r
        cmds.append(f"L {ax:.1f} {ay:.1f} Q {cx:.1f} {cy:.1f} {bx:.1f} {by:.1f}")
    cmds.append(f"L {expanded[-1][0]:.1f} {expanded[-1][1]:.1f}")
    return " ".join(cmds)


def render_transit_map_svg(bundle: TransitBundle) -> str:
    """Render a standalone octilinear vector SVG schematic of the repo's Transit Lines."""
    width = 1120
    lines = bundle.lines
    row_h = 74
    top_pad = 92
    legend_h = 56
    height = max(360, top_pad + max(1, len(lines)) * row_h + legend_h)

    # Identify Transfer Hubs (stations shared across >= 2 lines)
    station_lines: dict[str, list[int]] = {}
    for l_idx, ln in enumerate(lines):
        for st in ln.stops:
            station_lines.setdefault(st.id, []).append(l_idx)

    # Assign deterministic column index per station, aligning Transfer Hubs vertically
    hub_cols: dict[str, float] = {}
    for st_id, line_indices in station_lines.items():
        if len(line_indices) >= 2:
            steps = [st.step_index for ln in lines for st in ln.stops if st.id == st_id]
            hub_cols[st_id] = sum(steps) / max(1, len(steps))

    left_x = 96.0
    right_x = width - 96.0
    max_stops = max((len(ln.stops) for ln in lines), default=1)
    col_span = right_x - left_x

    station_coords: dict[tuple[int, str], tuple[float, float]] = {}
    hub_positions: dict[str, tuple[float, float]] = {}

    for st_id, avg_step in hub_cols.items():
        denom = max(1, max_stops - 1)
        hx = left_x + (avg_step / denom) * col_span
        line_idxs = station_lines[st_id]
        avg_row = sum(line_idxs) / len(line_idxs)
        hy = top_pad + avg_row * row_h
        hub_positions[st_id] = (hx, hy)

    for l_idx, ln in enumerate(lines):
        base_y = top_pad + l_idx * row_h
        denom = max(1, len(ln.stops) - 1)
        for s_idx, st in enumerate(ln.stops):
            if st.id in hub_positions:
                station_coords[(l_idx, st.id)] = hub_positions[st.id]
            else:
                sx = (
                    left_x + (s_idx / denom) * col_span
                    if len(ln.stops) > 1
                    else left_x + col_span * 0.2
                )
                station_coords[(l_idx, st.id)] = (sx, base_y)

    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}" role="img">',
        "  <defs>",
        '    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">',
        '      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#1e293b" '
        'stroke-width="0.6" opacity="0.5"/>',
        "    </pattern>",
        "  </defs>",
        f'  <rect width="{width}" height="{height}" fill="#070b14" rx="12"/>',
        f'  <rect width="{width}" height="{height}" fill="url(#grid)" rx="12"/>',
        '  <text x="36" y="38" fill="#f8fafc" font-family="Inter,system-ui,sans-serif" '
        f'font-size="18" font-weight="700">'
        f"{html.escape(bundle.repo.owner)}/{html.escape(bundle.repo.repo)}</text>",
        f'  <text x="36" y="58" fill="#94a3b8" font-family="Inter,system-ui,sans-serif" '
        f'font-size="12">CodeMetro Transit Map · {len(lines)} Lines · '
        f"{bundle.repo.station_count} Stations · {html.escape(bundle.repo.repo_kind)}</text>",
    ]

    # Draw track lines
    for l_idx, ln in enumerate(lines):
        pts = [station_coords[(l_idx, st.id)] for st in ln.stops]
        d = _octilinear_path(pts)
        if d:
            parts.append(
                f'  <path d="{d}" fill="none" stroke="{html.escape(ln.color)}" '
                f'stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>'
            )
        # Line badge on left
        ly = top_pad + l_idx * row_h
        parts.append(
            f'  <rect x="28" y="{ly - 12:.1f}" width="36" height="24" rx="6" '
            f'fill="{html.escape(ln.color)}"/>'
        )
        parts.append(
            f'  <text x="46" y="{ly + 4:.1f}" text-anchor="middle" fill="#04121d" '
            f'font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="800">'
            f"{html.escape(ln.code)}</text>"
        )

    # Draw stations & labels
    drawn_hubs: set[str] = set()
    for l_idx, ln in enumerate(lines):
        for st in ln.stops:
            cx, cy = station_coords[(l_idx, st.id)]
            is_hub = len(station_lines.get(st.id, ())) >= 2
            if is_hub:
                if st.id in drawn_hubs:
                    continue
                drawn_hubs.add(st.id)
                parts.append(
                    f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="9" fill="#070b14" '
                    f'stroke="#f8fafc" stroke-width="3"/>'
                )
            else:
                parts.append(
                    f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="6" fill="#070b14" '
                    f'stroke="{html.escape(ln.color)}" stroke-width="2.5"/>'
                )
            label = st.title if len(st.title) <= 20 else st.title[:18] + "…"
            parts.append(
                f'  <text x="{cx:.1f}" y="{cy + 20:.1f}" text-anchor="middle" fill="#cbd5e1" '
                'font-family="Inter,system-ui,sans-serif" font-size="10.5">'
                f"{html.escape(label)}</text>"
            )

    # Legend bar
    ly_leg = height - 22
    lx = 36.0
    for ln in lines:
        parts.append(
            f'  <circle cx="{lx:.1f}" cy="{ly_leg - 4}" r="4.5" fill="{html.escape(ln.color)}"/>'
        )
        lname = ln.name if len(ln.name) <= 22 else ln.name[:20] + "…"
        txt = f"{ln.code}: {lname}"
        parts.append(
            f'  <text x="{lx + 10:.1f}" y="{ly_leg}" fill="#94a3b8" '
            f'font-family="Inter,system-ui,sans-serif" font-size="11">{html.escape(txt)}</text>'
        )
        lx += max(135.0, len(txt) * 6.5 + 24.0)
        if lx > width - 140:
            break

    parts.append("</svg>\n")
    return "\n".join(parts)


def _prepare_export_bundle(bundle: TransitBundle, *, include_source: bool) -> dict[str, object]:
    """Serialize `bundle` for static export, scrubbing sensitive paths and optional source."""
    payload = bundle.to_dict()

    # Defensively scrub any sensitive snippet in lines/local_stops
    for ln in payload.get("lines", []):
        for st in ln.get("stops", []):
            if is_sensitive_file(st.get("file_path", "")):
                st["snippet"] = None
            for ls in st.get("local_stops", []):
                if is_sensitive_file(ls.get("file_path", "")):
                    ls["snippet"] = None

    if not include_source:
        payload["bundled_sources"] = None
        return payload

    bundled: dict[str, str] = {}
    repo_root = Path(bundle.repo.source)
    if repo_root.is_dir():
        for fe in bundle.files:
            if is_sensitive_file(fe.file_path):
                continue
            txt = safe_read_text(repo_root, repo_root / fe.file_path)
            if txt is not None:
                bundled[fe.file_path] = txt
    payload["bundled_sources"] = bundled
    return payload


def export_static_site(
    store: RepoStore,
    owner: str,
    repo: str,
    output_dir: Path,
    *,
    include_source: bool = False,
    frontend_dist: Path | None = None,
) -> ExportResult:
    """Package React studio + static `data/repo.json` + `transit-map.svg` + `badge.svg`."""
    out = output_dir.resolve()
    protected = {Path("/"), Path.home().resolve(), Path.cwd().resolve(), store.data_dir.resolve()}
    if any(p == out or p.is_relative_to(out) for p in protected):
        raise ValueError(f"Refusing to overwrite protected directory: {out}")

    bundle = store.load_bundle(owner, repo)
    if bundle is None:
        raise KeyError(f"Repository not found: {owner}/{repo}")

    dist_dir = _ensure_frontend_dist(frontend_dist)
    out.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix=".codemetro_stage_", dir=out.parent) as td:
        bundle_dir = Path(td) / "bundle"
        shutil.copytree(dist_dir, bundle_dir)
        data_dir = bundle_dir / "data"
        shutil.rmtree(data_dir, ignore_errors=True)
        data_dir.mkdir(parents=True, exist_ok=True)

        export_payload = _prepare_export_bundle(bundle, include_source=include_source)
        repo_json_path = data_dir / "repo.json"
        repo_json_path.write_text(
            json.dumps(export_payload, ensure_ascii=False),
            encoding="utf-8",
        )

        manifest = {
            "mode": "static",
            "schema_version": bundle.schema_version,
            "owner": bundle.repo.owner,
            "repo": bundle.repo.repo,
            "name": bundle.repo.name,
            "include_source": include_source,
            "data_file": "data/repo.json",
            "generated_at": datetime.now(UTC).isoformat(),
        }
        (data_dir / "manifest.json").write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        (bundle_dir / "badge.svg").write_text(
            render_badge_svg(bundle.repo),
            encoding="utf-8",
        )
        (bundle_dir / "transit-map.svg").write_text(
            render_transit_map_svg(bundle),
            encoding="utf-8",
        )

        if out.exists():
            shutil.rmtree(out)
        shutil.move(str(bundle_dir), str(out))

    return ExportResult(
        output_dir=out,
        manifest_path=out / "data" / "manifest.json",
        repo_json_path=out / "data" / "repo.json",
        badge_path=out / "badge.svg",
        transit_map_path=out / "transit-map.svg",
    )
