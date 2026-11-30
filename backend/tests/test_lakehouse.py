"""DuckDB 2.0 + DuckLake 1.1 + Quack concurrent multi-writer & Parquet export tests."""

from __future__ import annotations

import threading
from datetime import UTC, datetime
from pathlib import Path

import duckdb

from codecity.models import (
    AdvisorAlert,
    Annotation,
    BuildingArchetype,
    District,
    FileMetric,
    Snapshot,
    ZoneType,
)
from codecity.storage import LakehouseManager, QuackServerManager


def test_ducklake_nested_schema_quack_multiwriter_and_parquet_export(tmp_path: Path) -> None:
    lake = LakehouseManager(data_dir=tmp_path / "codecity_data")
    with lake.session() as con:
        schema_dot = lake.ensure_repo_schema(con, "acme-org", "demo-app", "/tmp/demo-app")
        assert schema_dot == "repos.acme_org.demo_app"

    errors: list[tuple[int, Exception]] = []

    with QuackServerManager(lake) as qsrv:
        assert qsrv.endpoint is not None

        def worker(idx: int) -> None:
            try:
                with qsrv.client_session(alias="remote") as client:
                    snap = Snapshot(
                        snapshot_idx=idx,
                        commit_sha=f"deadbeef{idx:04d}",
                        committed_at=datetime(2026, 1, 1 + idx, tzinfo=UTC),
                        git_tag=f"v0.{idx}.0" if idx == 0 else None,
                        total_files=1,
                        total_sloc=120 + idx * 10,
                        total_lint_issues=idx,
                        language_breakdown={"python": 1},
                        health_score=92.5 - idx,
                        advisor_alerts=[
                            AdvisorAlert(
                                severity="info",
                                icon="🏗️",
                                title="Steady Growth",
                                detail="Core module healthy",
                                target_path="src/app.py",
                            )
                        ],
                    )
                    dist = District(
                        snapshot_idx=idx,
                        district_path="src",
                        display_name="src",
                        zone_type=ZoneType.DOWNTOWN_CORE,
                        bounds_x=0.0,
                        bounds_z=0.0,
                        bounds_w=20.0,
                        bounds_d=20.0,
                        file_count=1,
                    )
                    fm = FileMetric(
                        snapshot_idx=idx,
                        file_path="src/app.py",
                        district_path="src",
                        language="python",
                        zone_type=ZoneType.DOWNTOWN_CORE,
                        building_archetype=BuildingArchetype.CITY_HALL,
                        sloc=120 + idx * 10,
                        lint_issue_count=idx,
                        lint_by_category={"style": idx},
                        condition_flags={"crane": idx >= 2},
                        layout_x=2.0,
                        layout_z=2.0,
                        layout_w=6.0,
                        layout_d=6.0,
                    )
                    lake.write_snapshot_bundle(
                        client,
                        "acme-org",
                        "demo-app",
                        snap,
                        [dist],
                        [fm],
                        [],
                        [],
                        [],
                        [],
                        catalog_prefix="remote.lake",
                    )
            except Exception as exc:  # pragma: no cover
                errors.append((idx, exc))

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert errors == []

        with qsrv.client_session(alias="remote") as ann_client:
            lake.add_annotation(
                ann_client,
                "acme-org",
                "demo-app",
                Annotation(
                    annotation_id="note-1",
                    file_path="src/app.py",
                    author="mayor",
                    tag="refactor",
                    body="Split router handlers next sprint",
                    created_at=datetime(2026, 2, 1, tzinfo=UTC),
                ),
                catalog_prefix="remote.lake",
            )

    with lake.session(read_only=True) as con:
        pfx = lake.schema_prefix("acme-org", "demo-app")
        assert con.execute(
            f"SELECT COUNT(*), MIN(snapshot_idx), MAX(snapshot_idx) FROM {pfx}.snapshots"
        ).fetchone() == (4, 0, 3)

        repo_ref = lake.get_repo(con, "acme-org", "demo-app")
        assert repo_ref is not None
        assert repo_ref.total_snapshots == 4

        changes = lake.get_annotation_changes(con, "acme-org", "demo-app")
        assert len(changes) == 1
        assert changes[0]["annotation_id"] == "note-1"

        exported = lake.export_repo_parquet(
            con, "acme-org", "demo-app", tmp_path / "static_parquet"
        )
        assert set(exported.keys()) == {
            "snapshots",
            "districts",
            "file_metrics",
            "file_imports",
            "cochange_pairs",
            "external_deps",
            "lint_diagnostics",
            "annotations",
        }

        with duckdb.connect() as plain:
            cnt = plain.execute(
                "SELECT COUNT(*), MIN(language_breakdown) "
                f"FROM read_parquet('{exported['snapshots']}')"
            ).fetchone()
            assert cnt is not None and cnt[0] == 4 and '"python":1' in cnt[1]


def test_lakehouse_migrates_legacy_snapshots_without_city_briefing(tmp_path: Path) -> None:
    lake = LakehouseManager(data_dir=tmp_path / "legacy_lake")
    with lake.session() as con:
        cat = lake.catalog_name
        con.execute(f"CREATE SCHEMA IF NOT EXISTS {cat}.repos;")
        con.execute(f"CREATE SCHEMA IF NOT EXISTS {cat}.repos.legacy;")
        con.execute(f"CREATE SCHEMA IF NOT EXISTS {cat}.repos.legacy.app;")
        pfx = lake.schema_prefix("legacy", "app")
        con.execute(
            f"""
            CREATE TABLE {pfx}.snapshots (
                snapshot_idx INTEGER,
                commit_sha VARCHAR,
                committed_at TIMESTAMP,
                git_tag VARCHAR,
                total_files INTEGER,
                total_sloc INTEGER,
                total_lint_issues INTEGER,
                language_breakdown VARIANT,
                health_score DOUBLE,
                health_grade VARCHAR,
                city_archetype_title VARCHAR,
                advisor_alerts VARIANT
            );
            """
        )
        con.execute(
            f"INSERT INTO {pfx}.snapshots VALUES "
            "(0, 'abc1234', TIMESTAMP '2026-01-01 00:00:00', NULL, 1, 20, 0, "
            "'{\"python\": 1}'::JSON::VARIANT, 95.0, 'A', 'Sunlit Civic Metropolis', "
            "'[]'::JSON::VARIANT);"
        )

        # Before migration, export_table_parquet safely emits NULL briefing & commit_subject
        pre_pq = lake.export_table_parquet(
            con, "legacy", "app", "snapshots", tmp_path / "pre_snapshots.parquet"
        )
        with duckdb.connect() as plain:
            row = plain.execute(
                f"SELECT snapshot_idx, city_briefing, commit_subject FROM read_parquet('{pre_pq}')"
            ).fetchone()
            assert row == (0, None, None)

        # ensure_repo_schema migrates missing column cleanly
        lake.ensure_repo_schema(con, "legacy", "app", "/tmp/legacy")
        cols = [str(r[0]) for r in con.execute(f"DESCRIBE {pfx}.snapshots;").fetchall()]
        assert "city_briefing" in cols
        assert "commit_subject" in cols
