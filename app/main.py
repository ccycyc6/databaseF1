"""F1-TPUR FastAPI demo backend."""
from __future__ import annotations

import csv
import json
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import psycopg
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row

from . import config, db, queries

app = FastAPI(title="F1-TPUR", version="2.0")
app.mount("/static", StaticFiles(directory=str(config.ROOT / "app" / "static")), name="static")

SESSION_NAMES = {1: "Bahrain · Race", 2: "Japan · Race", 3: "Spain · Race",
                 4: "Bahrain · Qualifying", 5: "Japan · Qualifying", 6: "Spain · Qualifying"}
TRACKS = {1: "Bahrain International Circuit", 2: "Suzuka International Racing Course", 3: "Circuit de Barcelona-Catalunya"}


def _page(name: str):
    return FileResponse(
        config.WEB_DIR / name,
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _meta(plan_node="-", partition="-", exec_ms=0.0, rows=0, buffers=0, sql=""):
    kb = round(buffers * 8.0, 1) if buffers else 0.0
    return {
        "plan_node": plan_node or "-",
        "partition": partition or "-",
        "exec_ms": round(float(exec_ms or 0), 3),
        "rows": int(rows or 0),
        "shared_hit_buffers": int(buffers or 0),
        "scanned_kb": kb,
        "sql_template": sql or "",
    }


def _meta_from_plan(plan: dict, partition: str, sql: str):
    return _meta(plan.get("node"), partition, plan.get("exec_ms", 0), plan.get("rows", 0),
                 (plan.get("hit_blocks", 0) or 0) + (plan.get("read_blocks", 0) or 0), sql)


def _table_sizes():
    sql = """
    SELECT c.relname AS name,
           pg_total_relation_size(c.oid) AS bytes,
           c.reltuples::bigint AS est_rows
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'f1' AND c.relkind IN ('r','m')
    ORDER BY pg_total_relation_size(c.oid) DESC
    """
    try:
        rows, _ = db.fetch_all(sql)
        return rows
    except Exception:
        return []


@app.get("/")
def race_page():
    return _page("race.html")


@app.get("/race")
def race_page_alias():
    return _page("race.html")


@app.get("/pu")
def pu_page():
    return _page("pu.html")


@app.get("/lab")
def lab_page():
    return _page("lab.html")


@app.get("/architecture")
def architecture_page():
    return _page("architecture.html")


@app.get("/m1")
def legacy_m1():
    return RedirectResponse("/architecture", status_code=307)


@app.get("/m2")
def legacy_m2():
    return RedirectResponse("/?case=chain", status_code=307)


@app.get("/m3")
def legacy_m3():
    return RedirectResponse("/?tab=qualifying", status_code=307)


@app.get("/m4")
def legacy_m4():
    return RedirectResponse("/pu", status_code=307)


@app.get("/m5")
def legacy_m5():
    return RedirectResponse("/lab", status_code=307)


@app.get("/m6")
def legacy_m6():
    return RedirectResponse("/architecture", status_code=307)


@app.get("/help")
def help_page():
    return RedirectResponse("/architecture", status_code=307)


@app.get("/demo/video")
def video_page():
    return RedirectResponse("/?case=chain", status_code=307)


@app.get("/api/health")
def health():
    row = db.fetch_one("SELECT current_database() AS db, now() AS ts, version() AS version")
    return {"ok": True, "db": row, "video": _video_config()}


def _video_config():
    cfg = _read_json(config.PROC_DIR / "video_config.json", None)
    if cfg:
        return cfg
    cfg = _read_json(config.ROOT / "app" / "video_cases.json", None)
    if cfg:
        return cfg
    return {"cases": [], "session_id": 3, "driver_id": 1, "driver_code": "VER",
            "video": "/static/video/spain_ver_sc_restart.mp4",
            "start_ts": None, "duration_s": 29.17, "anchor_sec": 19.4, "offset_s": -0.8,
            "expected_brake_sec": 19.4, "note": "run etl/find_video_anchor.py to calibrate"}


@app.get("/api/overview")
def overview():
    counts = db.fetch_one("""
        SELECT (SELECT count(*) FROM f1.constructor) AS constructors,
               (SELECT count(*) FROM f1.driver) AS drivers,
               (SELECT count(*) FROM f1.circuit) AS circuits,
               (SELECT count(*) FROM f1.race_event) AS races,
               (SELECT count(*) FROM f1.session) AS sessions,
               (SELECT count(*) FROM f1.lap) AS laps,
               (SELECT count(*) FROM f1.sector_time) AS sectors,
               (SELECT count(*) FROM f1.pit_stop) AS pits,
               (SELECT count(*) FROM f1.telemetry_aligned) AS telemetry,
               (SELECT count(*) FROM f1.telemetry_archive) AS archive,
               (SELECT count(*) FROM f1.pu_component_usage) AS pu_usage,
               (SELECT count(*) FROM f1.pu_failure_event) AS pu_failures,
               (SELECT count(*) FROM f1.pu_failure_event WHERE grid_penalty > 0) AS pu_penalties,
               (SELECT count(*) FROM f1.telemetry_aligned WHERE session_id = 3) AS spain_telemetry
    """)
    report = _read_json(config.PROC_DIR / "etl_report.json", {})
    manifest = _read_json(config.RAW_DIR / "manifest.json", {})
    sessions = db.fetch_all("""
        SELECT s.session_id, s.session_type, s.start_time, s.air_temp, s.track_temp,
               s.rainfall, s.wind_speed, s.sc_windows,
               r.round, r.name AS race_name, r.race_date, r.laps,
               c.name AS circuit_name, c.country, c.length_m
        FROM f1.session s
        JOIN f1.race_event r USING (race_id)
        JOIN f1.circuit c USING (circuit_id)
        ORDER BY s.session_id
    """)[0]
    return {
        "counts": counts,
        "etl": report,
        "manifest": {
            "generated_at": manifest.get("generated_at"),
            "files": len(manifest.get("files", [])),
            "bytes": sum(f.get("bytes", 0) for f in manifest.get("files", [])),
        },
        "sessions": sessions,
        "video": _video_config(),
        "now": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


@app.get("/api/sessions")
def list_sessions():
    rows, _ = db.fetch_all("""
        SELECT s.session_id, s.session_type, s.start_time, s.air_temp, s.track_temp,
               s.rainfall, s.wind_speed, s.sc_windows,
               r.round, r.name AS race_name, r.race_date, r.laps,
               c.name AS circuit_name, c.country, c.length_m, c.turns
        FROM f1.session s
        JOIN f1.race_event r USING (race_id)
        JOIN f1.circuit c USING (circuit_id)
        ORDER BY s.session_id
    """)
    for r in rows:
        r["label"] = SESSION_NAMES.get(r["session_id"], str(r["session_id"]))
        r["track"] = r["circuit_name"]
    return {"sessions": rows}


@app.get("/api/drivers")
def list_drivers(session_id: int | None = None, only_with_data: bool = False):
    """Driver list. `only_with_data=1&session_id=N` keeps only drivers with telemetry in that session."""
    params = {}
    where = ""
    if only_with_data and session_id:
        where = """
        WHERE EXISTS (
            SELECT 1 FROM f1.telemetry_aligned t
            WHERE t.driver_id = d.driver_id AND t.session_id = %(sid)s
        )
        """
        params["sid"] = session_id
    rows, _ = db.fetch_all("""
        SELECT d.driver_id, d.code, d.number, d.first_name, d.last_name,
               c.name AS constructor, c.pu_manufacturer, d.nationality
        FROM f1.driver d
        JOIN f1.constructor c USING (constructor_id)
        """ + where + """
        ORDER BY d.driver_id
    """, params)
    return {"drivers": rows}


@app.get("/api/telemetry")
def telemetry(session_id: int, driver_id: int, lap_from: int = 2, lap_to: int | None = None,
              max_points: int = 4000):
    lap_to = lap_to or lap_from + 5
    sql = """
    WITH bounds AS (
        SELECT min(lap_start_ts) AS t0, max(lap_end_ts) AS t1
        FROM f1.lap
        WHERE session_id = %(session_id)s AND driver_id = %(driver_id)s
          AND lap_number BETWEEN %(lap_from)s AND %(lap_to)s
    )
    SELECT t.ts, t.speed, t.rpm, t.n_gear, t.throttle, t.brake, t.drs,
           extract(epoch FROM t.ts) AS epoch
    FROM f1.telemetry_aligned t CROSS JOIN bounds b
    WHERE t.session_id = %(session_id)s AND t.driver_id = %(driver_id)s
      AND t.ts >= b.t0 AND t.ts < b.t1
    ORDER BY t.ts
    LIMIT %(limit)s
    """
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(sql, {"session_id": session_id, "driver_id": driver_id,
                                        "lap_from": lap_from, "lap_to": lap_to,
                                        "limit": max_points})
    elapsed = (time.perf_counter() - t0) * 1000
    return {"points": rows, "sql": rendered,
            "_db_meta": _meta("Index Only Scan", f"telemetry_aligned_p{session_id}", elapsed, len(rows), 0, rendered)}


@app.get("/api/telemetry/window")
def telemetry_window(session_id: int, driver_id: int, start_ts: str, seconds: float = 29.2,
                     max_points: int = 3000, layer: str = "aligned"):
    t0 = datetime.fromisoformat(start_ts.replace("Z", "+00:00"))
    t1 = t0 + timedelta(seconds=seconds)
    if layer == "archive":
        rows, rendered = db.fetch_all("""
            SELECT ts_5s AS ts, avg_speed AS speed, avg_rpm AS rpm, gear_mode AS n_gear,
                   avg_throttle AS throttle, round(brake_ratio * 100) AS brake, 0 AS drs,
                   extract(epoch FROM ts_5s) AS epoch
            FROM f1.telemetry_archive
            WHERE session_id = %(session_id)s AND driver_id = %(driver_id)s
              AND ts_5s >= %(t0)s AND ts_5s < %(t1)s
            ORDER BY ts_5s
            LIMIT %(limit)s
        """, {"session_id": session_id, "driver_id": driver_id, "t0": t0, "t1": t1, "limit": max_points})
        return {"points": rows, "sql": rendered, "t0": t0.isoformat(), "t1": t1.isoformat(), "layer": "archive",
                "_db_meta": _meta("Index Scan", "telemetry_archive", 0, len(rows), 0, rendered)}
    rows, rendered = db.fetch_all("""
        SELECT ts, speed, rpm, n_gear, throttle, brake, drs,
               extract(epoch FROM ts) AS epoch
        FROM f1.telemetry_aligned
        WHERE session_id = %(session_id)s AND driver_id = %(driver_id)s
          AND ts >= %(t0)s AND ts < %(t1)s
        ORDER BY ts
        LIMIT %(limit)s
    """, {"session_id": session_id, "driver_id": driver_id, "t0": t0, "t1": t1, "limit": max_points})
    return {"points": rows, "sql": rendered, "t0": t0.isoformat(), "t1": t1.isoformat(), "layer": "aligned",
            "_db_meta": _meta("Index Only Scan", f"telemetry_aligned_p{session_id}", 0, len(rows), 0, rendered)}


@app.get("/api/q1")
def q1(session_id: int = 1, driver_id: int = 1, lap_from: int = 30, lap_to: int = 35):
    params = {"session_id": session_id, "driver_id": driver_id, "lap_from": lap_from, "lap_to": lap_to}
    try:
        plan = _explain(queries.Q1, params)
    except Exception:
        plan = None
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(queries.Q1, params)
    elapsed = (time.perf_counter() - t0) * 1000
    meta = (_meta_from_plan(plan, f"telemetry_aligned_p{session_id}", rendered) if plan
            else _meta("Aggregate", f"telemetry_aligned_p{session_id}", elapsed, 1 if rows else 0, 0, rendered))
    return {"row": rows[0] if rows else None, "sql": rendered, "elapsed_ms": round(elapsed, 3),
            "params": params, "_db_meta": meta}


@app.get("/api/q2")
def q2(session_id: int = 6):
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(queries.Q2, {"session_id": session_id})
    elapsed = (time.perf_counter() - t0) * 1000
    return {"rows": rows, "sql": rendered, "elapsed_ms": round(elapsed, 3),
            "_db_meta": _meta("WindowAgg", "-", elapsed, len(rows), 0, rendered)}


@app.get("/api/q3")
def q3(session_id: int = 3, driver_id: int = 1):
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(queries.Q3, {"session_id": session_id, "driver_id": driver_id})
    elapsed = (time.perf_counter() - t0) * 1000
    return {"rows": rows, "sql": rendered, "elapsed_ms": round(elapsed, 3),
            "_db_meta": _meta("Index Only Scan", "telemetry_archive", elapsed, len(rows), 0, rendered)}


@app.get("/api/q4")
def q4():
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(queries.Q4)
    elapsed = (time.perf_counter() - t0) * 1000
    return {"rows": rows, "sql": rendered, "elapsed_ms": round(elapsed, 3),
            "_db_meta": _meta("Seq Scan", "mv_pu_reliability", elapsed, len(rows), 0, rendered)}


def _sc_windows(session_id: int):
    row = db.fetch_one("SELECT sc_windows FROM f1.session WHERE session_id = %(sid)s", {"sid": session_id})
    return (row or {}).get("sc_windows") or []


@app.get("/api/q5")
def q5(session_id: int = 3, driver_id: int = 1, window_index: int = 0):
    t_start = time.perf_counter()
    windows = _sc_windows(session_id)
    if not windows:
        raise HTTPException(404, "No safety-car / VSC window for this session")
    if window_index >= len(windows):
        window_index = 0
    w = windows[window_index]
    start = datetime.fromisoformat(w["start"].replace("Z", "+00:00"))
    end = datetime.fromisoformat(w["end"].replace("Z", "+00:00")) if w.get("end") else start + timedelta(seconds=180)
    phases = [
        ("Before 30s", start - timedelta(seconds=30), start),
        ("Safety Car", start, end),
        ("After 30s", end, end + timedelta(seconds=30)),
    ]
    out, sqls = [], []
    for name, a, b in phases:
        rows, rendered = db.fetch_all(queries.Q5, {"phase": name, "session_id": session_id,
                                                   "driver_id": driver_id, "t0": a, "t1": b})
        # OpenF1 sometimes has a 40-60 s telemetry gap right before the SC deployment.
        # Fall back to the last 30 s of available running before the neutralisation.
        if name == "Before 30s" and (not rows or rows[0].get("samples") in (0, None)):
            last = db.fetch_one("""
                SELECT max(ts) AS ts FROM f1.telemetry_aligned
                WHERE session_id = %(sid)s AND driver_id = %(did)s AND ts < %(t)s
            """, {"sid": session_id, "did": driver_id, "t": start})
            if last and last.get("ts"):
                lb = datetime.fromisoformat(str(last["ts"]).replace("Z", "+00:00"))
                a, b = lb - timedelta(seconds=30), lb
                rows, rendered = db.fetch_all(queries.Q5, {"phase": name, "session_id": session_id,
                                                           "driver_id": driver_id, "t0": a, "t1": b})
        out.append(rows[0] if rows else {"phase": name, "avg_speed": None, "avg_throttle": None,
                                         "brake_pct": None, "samples": 0})
        sqls.append(rendered)
    elapsed = (time.perf_counter() - t_start) * 1000
    return {"window": w, "windows": windows, "rows": out, "sql": "\n\n".join(sqls),
            "_db_meta": _meta("Aggregate", f"telemetry_aligned_p{session_id}", elapsed, len(out), 0, "\n\n".join(sqls))}


@app.get("/api/q6")
def q6():
    t0 = time.perf_counter()
    rows, rendered = db.fetch_all(queries.Q6)
    elapsed = (time.perf_counter() - t0) * 1000
    return {"rows": rows, "sql": rendered,
            "_db_meta": _meta("HashAggregate", "-", elapsed, len(rows), 0, rendered)}


def _explain(sql: str, params: dict, index_off: bool = False):
    with psycopg.connect(config.APP_DSN, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if index_off:
                cur.execute("SET LOCAL enable_indexscan = off; SET LOCAL enable_indexonlyscan = off; "
                            "SET LOCAL enable_bitmapscan = off")
            cur.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params)
            plan = cur.fetchone()["QUERY PLAN"][0]
            rendered = db.render_sql(sql, params)
    root = plan["Plan"]
    return {
        "node": root.get("Node Type"),
        "rows": root.get("Actual Rows"),
        "loops": root.get("Actual Loops"),
        "total_cost": root.get("Total Cost"),
        "hit_blocks": root.get("Shared Hit Blocks", 0),
        "read_blocks": root.get("Shared Read Blocks", 0),
        "exec_ms": plan.get("Execution Time"),
        "planning_ms": plan.get("Planning Time"),
        "plan": plan,
        "sql": rendered,
    }


@app.get("/api/q7")
def q7(session_id: int = 3, driver_id: int = 1, seconds: int = 90, lap: int = 40):
    lap_row = db.fetch_one("""
        SELECT lap_start_ts AS t0, lap_end_ts AS t1
        FROM f1.lap WHERE session_id = %(sid)s AND driver_id = %(did)s AND lap_number = %(lap)s
    """, {"sid": session_id, "did": driver_id, "lap": lap})
    if not lap_row:
        raise HTTPException(404, "Lap not found")
    t0 = datetime.fromisoformat(lap_row["t0"].replace("Z", "+00:00")) if isinstance(lap_row["t0"], str) else lap_row["t0"]
    t1 = t0 + timedelta(seconds=seconds)
    params = {"session_id": session_id, "driver_id": driver_id, "t0": t0, "t1": t1}

    idx_on = _explain(queries.Q7_5HZ, params, index_off=False)
    idx_off = _explain(queries.Q7_5HZ, params, index_off=True)
    arch = _explain(queries.Q7_ARCHIVE, params, index_off=False)

    rows5, _ = db.fetch_all(queries.Q7_5HZ, params)
    rows02, _ = db.fetch_all(queries.Q7_ARCHIVE, params)
    return {
        "window": {"t0": t0.isoformat(), "t1": t1.isoformat(), "seconds": seconds},
        "aligned_index": idx_on,
        "aligned_seq": idx_off,
        "archive": arch,
        "series_aligned": rows5,
        "series_archive": rows02,
        "_db_meta": _meta_from_plan(idx_on, f"telemetry_aligned_p{session_id}", idx_on.get("sql", "")),
    }


@app.get("/api/experiments/run")
def experiment(query: str = "q7", session_id: int = 3, driver_id: int = 1, lap: int = 40,
               seconds: int = 90, index: str = "on", layer: str = "aligned",
               lap_from: int = 30, lap_to: int = 35):
    """Q1 / Q3 / Q7 unified experiment endpoint for the kernel lab."""
    q = query.lower().replace("q", "")
    if q == "7":
        data = q7(session_id=session_id, driver_id=driver_id, seconds=seconds, lap=lap)
        plan = data["archive" if layer == "archive" else ("aligned_index" if index == "on" else "aligned_seq")]
        series = data["series_archive" if layer == "archive" else "series_aligned"]
        return {"query": "Q7", "index": index, "layer": layer,
                "plan": plan, "series": series,
                "series_aligned": data["series_aligned"], "series_archive": data["series_archive"],
                "window": data["window"], "sql": plan.get("sql", ""),
                "_db_meta": _meta_from_plan(plan, f"telemetry_aligned_p{session_id}" if layer != "archive" else "telemetry_archive", plan.get("sql", ""))}
    if q == "1":
        params = {"session_id": session_id, "driver_id": driver_id, "lap_from": lap_from, "lap_to": lap_to}
        plan = _explain(queries.Q1, params, index_off=(index == "off"))
        rows, rendered = db.fetch_all(queries.Q1, params)
        series, _ = db.fetch_all(queries.Q1_SERIES, params)
        return {"query": "Q1", "index": index, "layer": "aligned", "plan": plan,
                "row": rows[0] if rows else None, "series": series, "sql": rendered,
                "_db_meta": _meta_from_plan(plan, f"telemetry_aligned_p{session_id}", rendered)}
    if q == "3":
        params = {"session_id": session_id, "driver_id": driver_id}
        plan = _explain(queries.Q3, params, index_off=(index == "off"))
        rows, rendered = db.fetch_all(queries.Q3, params)
        return {"query": "Q3", "index": index, "layer": "archive", "plan": plan,
                "series": rows, "sql": rendered,
                "_db_meta": _meta_from_plan(plan, "telemetry_archive", rendered)}
    raise HTTPException(400, "query supports only Q1 / Q3 / Q7")



def _terminal_error(message: str, command: str):
    return JSONResponse(status_code=400, content={"ok": False, "error": message, "command": command})


@app.post("/api/terminal")
def terminal(payload: dict = Body(...)):
    """Read-only SQL terminal for the PU page. Only one SELECT/WITH/EXPLAIN/SHOW statement."""
    raw = str(payload.get("sql", "")).strip()
    if not raw:
        return _terminal_error("Enter a SQL statement.", raw)
    if len(raw) > 4000:
        return _terminal_error("SQL is too long (limit 4000 characters).", raw[:200] + " …")

    body = raw.rstrip(";").strip()
    if ";" in body:
        return _terminal_error("Only one statement is allowed per run.", body)
    clean = re.sub(r"(?s)^\s*(?:--[^\n]*\n|/\*.*?\*/)*", "", body).strip()
    if not re.match(r"(?i)^(select|with|explain|show)\b", clean):
        return _terminal_error("The read-only terminal supports SELECT / WITH / EXPLAIN / SHOW only.", body)

    t0 = time.perf_counter()
    try:
        with psycopg.connect(config.RO_DSN) as conn:
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute("SET LOCAL statement_timeout = 3000")
                cur.execute("SET LOCAL lock_timeout = 1000")
                cur.execute(body)
                columns = [d.name for d in (cur.description or [])]
                rows = []
                truncated = False
                if cur.description:
                    fetched = cur.fetchmany(201)
                    truncated = len(fetched) > 200
                    rows = [[db.jsonable(v) for v in tuple(r)] for r in fetched[:200]]
            conn.rollback()
    except psycopg.errors.QueryCanceled:
        return _terminal_error("Execution exceeded 3 s and was cancelled by statement_timeout.", body)
    except psycopg.errors.InsufficientPrivilege as exc:
        return _terminal_error("f1_ro permission denied: " + str(exc).strip(), body)
    except psycopg.Error as exc:
        return _terminal_error(str(exc).strip(), body)

    elapsed = (time.perf_counter() - t0) * 1000
    return {"ok": True, "command": body, "columns": columns, "rows": rows,
            "row_count": len(rows), "truncated": truncated,
            "elapsed_ms": round(elapsed, 3), "role": "f1_ro",
            "_db_meta": _meta("RO SELECT", "f1_tpur / f1_ro", elapsed, len(rows), 0, body)}


@app.post("/api/mv/refresh")
def mv_refresh():
    t0 = time.perf_counter()
    with psycopg.connect(config.ADMIN_DSN) as conn, conn.cursor() as cur:
        cur.execute("REFRESH MATERIALIZED VIEW f1.mv_pu_reliability")
        conn.commit()
    elapsed = (time.perf_counter() - t0) * 1000
    return {"ok": True, "elapsed_ms": round(elapsed, 3),
            "_db_meta": _meta("REFRESH MATERIALIZED VIEW", "mv_pu_reliability", elapsed, 1, 0,
                              "REFRESH MATERIALIZED VIEW f1.mv_pu_reliability")}


@app.get("/api/lab/tradeoff")
def tradeoff(session_id: int = 3, driver_id: int = 1):
    """Same range query over 5 Hz / 1 Hz / 0.2 Hz, measuring bytes-per-row, latency and detail loss."""
    with psycopg.connect(config.APP_DSN, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                CREATE TEMP TABLE lab5 ON COMMIT DROP AS
                SELECT ts, speed::double precision AS speed FROM f1.telemetry_aligned
                WHERE session_id = %(sid)s AND driver_id = %(did)s
            """, {"sid": session_id, "did": driver_id})
            cur.execute("""
                CREATE TEMP TABLE lab1 ON COMMIT DROP AS
                SELECT date_trunc('second', ts) AS ts, avg(speed)::double precision AS speed
                FROM f1.telemetry_aligned
                WHERE session_id = %(sid)s AND driver_id = %(did)s
                GROUP BY 1
            """, {"sid": session_id, "did": driver_id})
            cur.execute("""
                CREATE TEMP TABLE lab02 ON COMMIT DROP AS
                SELECT ts_5s AS ts, avg_speed::double precision AS speed
                FROM f1.telemetry_archive
                WHERE session_id = %(sid)s AND driver_id = %(did)s
            """, {"sid": session_id, "did": driver_id})
            cur.execute("SELECT min(ts) AS t0 FROM lab5")
            t0 = cur.fetchone()["t0"]
            points = []
            series = {}
            for label, hz, table in [("5 Hz", 5, "lab5"), ("1 Hz", 1, "lab1"), ("0.2 Hz", 0.2, "lab02")]:
                cur.execute(f"SELECT count(*) AS n, pg_relation_size('{table}') AS bytes FROM {table}")
                meta = cur.fetchone()
                n = meta["n"] or 1
                # warm up then median of 15 identical range queries
                for _ in range(3):
                    cur.execute(f"SELECT avg(speed) FROM {table} WHERE ts >= %s", (t0,))
                times = []
                for _ in range(15):
                    s = time.perf_counter()
                    cur.execute(f"SELECT avg(speed) FROM {table} WHERE ts >= %s", (t0,))
                    times.append((time.perf_counter() - s) * 1000)
                cur.execute(f"SELECT ts, speed FROM {table} ORDER BY ts")
                series[label] = [(r["ts"], r["speed"]) for r in cur.fetchall()]
                points.append({"label": label, "hz": hz, "rows": meta["n"],
                               "bytes_per_row": round(meta["bytes"] / n, 2),
                               "query_ms": round(float(np.median(times)), 3),
                               "p95_ms": round(float(np.percentile(times, 95)), 3)})
    # detail loss: reconstruct the 5 Hz curve by holding each coarse value
    ref = series["5 Hz"]
    ref_t = np.array([r[0].timestamp() for r in ref])
    ref_v = np.array([r[1] for r in ref])
    for p in points:
        coarse = series[p["label"]]
        ct = np.array([r[0].timestamp() for r in coarse])
        cv = np.array([r[1] for r in coarse])
        idx = np.searchsorted(ct, ref_t, side="right") - 1
        idx = np.clip(idx, 0, len(cv) - 1)
        p["rmse_vs_5hz"] = round(float(np.sqrt(np.mean((cv[idx] - ref_v) ** 2))), 3)
    for p in points:
        p["bytes_total"] = round(p["bytes_per_row"] * p["rows"] / 1024, 1)
        duration_s = max(p["rows"] / p["hz"], 1)
        p["bytes_per_second"] = round(p["bytes_total"] * 1024 / duration_s, 1)
        p["duration_s"] = round(duration_s, 0)
    total_rows = sum(int(p["rows"] or 0) for p in points)
    return {"points": points, "session_id": session_id, "driver_id": driver_id,
            "_db_meta": _meta("Temp Table Scan", f"telemetry_aligned_p{session_id}", points[0]["query_ms"], total_rows, 0,
                              "CREATE TEMP TABLE lab5/lab1/lab02 AS SELECT ...")}


@app.get("/api/pu/ranking")
def pu_ranking():
    return q4()


@app.get("/api/pu/ledger")
def pu_ledger(driver_id: int = 1):
    usage, _ = db.fetch_all("""
        SELECT u.usage_id, u.component_type, u.unit_no, u.install_date, u.odometer_km,
               r.name AS race_name, u.note
        FROM f1.pu_component_usage u JOIN f1.race_event r USING (race_id)
        WHERE u.driver_id = %(did)s ORDER BY u.component_type, u.unit_no
    """, {"did": driver_id})
    failures, _ = db.fetch_all("""
        SELECT f.failure_id, f.component_type, f.failure_mode, f.lap_number, f.retired,
               f.grid_penalty, r.name AS race_name, f.note
        FROM f1.pu_failure_event f JOIN f1.race_event r USING (race_id)
        WHERE f.driver_id = %(did)s ORDER BY f.failure_id
    """, {"did": driver_id})
    driver = db.fetch_one("SELECT d.code, d.first_name, d.last_name, c.name AS constructor FROM f1.driver d JOIN f1.constructor c USING (constructor_id) WHERE d.driver_id = %(did)s", {"did": driver_id})
    return {"driver": driver, "usage": usage, "failures": failures}


@app.post("/api/pu/usage")
def pu_insert(payload: dict = Body(...)):
    required = ["driver_id", "component_type", "unit_no", "race_id"]
    for k in required:
        if k not in payload:
            raise HTTPException(400, f"missing field {k}")
    params = {
        "driver_id": int(payload["driver_id"]),
        "component_type": str(payload["component_type"]),
        "unit_no": int(payload["unit_no"]),
        "race_id": int(payload["race_id"]),
        "install_date": payload.get("install_date") or "2025-06-01",
        "odometer_km": float(payload.get("odometer_km") or 0),
        "note": payload.get("note") or "M4 on-site entry",
    }
    try:
        with db.connect() as conn:
            with conn.cursor() as cur:
                cur.execute(queries.PU_USAGE_INSERT, params)
                usage = cur.fetchone()
            conn.commit()
        # refresh MV with the app account (owner of the MV after db/roles.sql)
        with db.connect() as conn:
            conn.execute("REFRESH MATERIALIZED VIEW f1.mv_pu_reliability")
            conn.commit()
        penalties = db.fetch_all(queries.PU_PENALTIES, {"driver_id": params["driver_id"]})[0]
        counts = db.fetch_one("""
            SELECT count(*) FILTER (WHERE component_type = %(c)s) AS same_type,
                   count(*) FILTER (WHERE component_type = %(c)s AND unit_no > 4) AS over_quota
            FROM f1.pu_component_usage WHERE driver_id = %(d)s
        """, {"c": params["component_type"], "d": params["driver_id"]})
        return {"ok": True, "usage": usage, "penalties": penalties, "counts": counts,
                "message": "Registered successfully" + (", penalty generated" if penalties else ""),
                "_db_meta": _meta("INSERT / trigger", "pu_component_usage", 0, 1, 0,
                                  "INSERT INTO f1.pu_component_usage ... RETURNING usage_id")}
    except psycopg.errors.UniqueViolation as exc:
        return JSONResponse(status_code=409, content={
            "ok": False, "error": str(exc).strip(),
            "constraint": getattr(exc.diag, "constraint_name", None),
            "message": "Duplicate entry blocked by UNIQUE constraint; transaction rolled back",
        })
    except psycopg.errors.CheckViolation as exc:
        raise HTTPException(400, f"CHECK constraint blocked: {exc}")
    except psycopg.errors.ForeignKeyViolation as exc:
        raise HTTPException(400, f"Foreign-key constraint blocked: {exc}")
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, str(exc))


@app.post("/api/pu/reset")
def pu_reset(payload: dict = Body(default={})):
    driver_id = int(payload.get("driver_id", 1))
    with psycopg.connect(config.ADMIN_DSN) as conn, conn.cursor() as cur:
        cur.execute("""
            DELETE FROM f1.pu_failure_event
            WHERE driver_id = %s AND failure_mode = '配额超额更换'
              AND strpos(note, '超出年度配额') > 0
        """, (driver_id,))
        cur.execute("DELETE FROM f1.pu_component_usage WHERE driver_id = %s AND unit_no >= 5", (driver_id,))
        cur.execute("REFRESH MATERIALIZED VIEW f1.mv_pu_reliability")
        conn.commit()
    return {"ok": True, "driver_id": driver_id,
            "_db_meta": _meta("DELETE / REFRESH", "pu_component_usage", 0, 1, 0,
                              "DELETE FROM f1.pu_component_usage WHERE unit_no >= 5")}


@app.get("/api/security/readonly")
def readonly_probe():
    try:
        with db.connect(config.RO_DSN) as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM f1.pu_failure_event WHERE false")
        return {"ok": False, "message": "The read-only role was able to DELETE; privilege configuration is wrong"}
    except psycopg.errors.InsufficientPrivilege as exc:
        return {"ok": True, "role": "f1_ro", "error": str(exc).strip(),
                "message": "f1_ro read-only role rejected by PostgreSQL: permission denied"}
    except Exception as exc:
        return {"ok": False, "message": str(exc)}


@app.get("/api/ingest")
def ingest():
    manifest = _read_json(config.RAW_DIR / "manifest.json", {})
    report = _read_json(config.PROC_DIR / "etl_report.json", {})
    align = []
    try:
        with open(config.PROC_DIR / "alignment_report.csv", encoding="utf-8-sig") as fh:
            align = list(csv.DictReader(fh))[:30]
    except Exception:
        pass
    raw_bytes = sum(f.get("bytes", 0) for f in manifest.get("files", []))
    raw_car_points = sum((f.get("rows") or 0) for f in manifest.get("files", [])
                         if "/car_data/" in f.get("path", ""))
    return {"manifest": manifest, "report": report, "alignment": align,
            "raw_bytes": raw_bytes, "raw_car_points": raw_car_points, "tables": _table_sizes(),
            "_db_meta": _meta("Manifest scan", "data/raw", 0, len(manifest.get("files", [])), 0, "manifest.json")}


@app.get("/api/help")
def help_data():
    data = _read_json(config.ROOT / "app" / "help_data.json", {})
    data["tables_size"] = _table_sizes()
    return data


@app.get("/api/optimizer")
def optimizer_summary():
    rows, _ = db.fetch_all("""
        SELECT '5 Hz aligned' AS layer, count(*) AS rows,
               pg_size_pretty(pg_total_relation_size('f1.telemetry_aligned')) AS size
        FROM f1.telemetry_aligned
        UNION ALL
        SELECT '0.2 Hz archive', count(*), pg_size_pretty(pg_total_relation_size('f1.telemetry_archive'))
        FROM f1.telemetry_archive
    """)
    return {"layers": rows}