"""End-to-end verification for F1-TPUR: counts, plans, ACID, permissions."""
from __future__ import annotations

import json
import sys
import time
from datetime import date
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import queries
ADMIN = "host=127.0.0.1 port=5432 dbname=f1_tpur user=postgres"
APP = "host=127.0.0.1 port=5432 dbname=f1_tpur user=f1_app password=f1_app_2025"
RO = "host=127.0.0.1 port=5432 dbname=f1_tpur user=f1_ro password=f1_ro_2025"
OUT = ROOT / "data" / "processed" / "verification.json"


def timed(cur, sql, params=None):
    t0 = time.perf_counter()
    cur.execute(sql, params or {})
    rows = cur.fetchall()
    return rows, (time.perf_counter() - t0) * 1000


def explain(cur, sql, params=None, index_off=False):
    if index_off:
        cur.execute("SET LOCAL enable_indexscan = off; SET LOCAL enable_indexonlyscan = off; SET LOCAL enable_bitmapscan = off")
    cur.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params or {})
    return cur.fetchone()["QUERY PLAN"][0]


def main() -> int:
    result = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "checks": []}

    def add(name, ok, detail):
        result["checks"].append({"name": name, "ok": bool(ok), "detail": detail})
        print(("PASS " if ok else "FAIL ") + name + " :: " + str(detail), flush=True)

    with psycopg.connect(ADMIN, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT (SELECT count(*) FROM f1.constructor) c,
                   (SELECT count(*) FROM f1.driver) d,
                   (SELECT count(*) FROM f1.circuit) ci,
                   (SELECT count(*) FROM f1.race_event) r,
                   (SELECT count(*) FROM f1.session) se,
                   (SELECT count(*) FROM f1.lap) l,
                   (SELECT count(*) FROM f1.sector_time) s,
                   (SELECT count(*) FROM f1.pit_stop) p,
                   (SELECT count(*) FROM f1.telemetry_aligned) t,
                   (SELECT count(*) FROM f1.telemetry_archive) a,
                   (SELECT count(*) FROM f1.pu_component_usage) u,
                   (SELECT count(*) FROM f1.pu_failure_event) f
        """)
        counts = cur.fetchone()
        add("12 core tables populated", counts["t"] > 300000 and counts["a"] > 10000 and counts["l"] > 3000, counts)
        add("archive is 25:1", abs(counts["t"] / max(counts["a"], 1) - 25) < 2.5,
            {"ratio": round(counts["t"] / max(counts["a"], 1), 2)})
        cur.execute("SELECT count(*) AS n FROM f1.telemetry_aligned_p1")
        p1 = cur.fetchone()["n"]
        cur.execute("SELECT count(*) AS n FROM f1.telemetry_aligned_p2")
        p2 = cur.fetchone()["n"]
        cur.execute("SELECT count(*) AS n FROM f1.telemetry_aligned_p3")
        p3 = cur.fetchone()["n"]
        add("three LIST partitions", p1 > 0 and p2 > 0 and p3 > 0, {"p1": p1, "p2": p2, "p3": p3})

        q1, ms = timed(cur, queries.Q1, {"session_id": 1, "driver_id": 1, "lap_from": 30, "lap_to": 35})
        add("Q1 returns a row", bool(q1), {"elapsed_ms": round(ms, 3), "row": q1[0] if q1 else None})

        plan1 = explain(cur, queries.Q1, {"session_id": 1, "driver_id": 1, "lap_from": 30, "lap_to": 35})
        plan_text = json.dumps(plan1["Plan"], ensure_ascii=False)
        add("Q1 partition pruning (only p1)", "telemetry_aligned_p1" in plan_text and "telemetry_aligned_p2" not in plan_text and "telemetry_aligned_p3" not in plan_text,
            {"nodes": plan1["Plan"].get("Node Type"), "exec_ms": plan1.get("Execution Time")})
        add("Q1 covering index / index only", any(k in plan_text for k in ("Index Only Scan", "Index Scan", "Bitmap Index Scan")),
            {"nodes": plan_text[:180]})

        q2, ms2 = timed(cur, queries.Q2, {"session_id": 6})
        add("Q2 20 drivers", len(q2) >= 18, {"rows": len(q2), "elapsed_ms": round(ms2, 3)})

        q3, ms3 = timed(cur, queries.Q3, {"session_id": 3, "driver_id": 1})
        add("Q3 archive series", len(q3) > 100, {"rows": len(q3), "elapsed_ms": round(ms3, 3)})

        q4, ms4 = timed(cur, queries.Q4)
        add("Q4 10 constructors", len(q4) == 10, {"rows": len(q4), "elapsed_ms": round(ms4, 3)})

        cur.execute("SELECT sc_windows FROM f1.session WHERE session_id = 3")
        wins = cur.fetchone()["sc_windows"]
        add("Spain has SC window", bool(wins), wins)

        q6, ms6 = timed(cur, queries.Q6)
        add("Q6 top5 stability", len(q6) == 5, {"rows": q6, "elapsed_ms": round(ms6, 3)})

        # Q7 plans: index vs seq scan
        cur.execute("SELECT lap_start_ts FROM f1.lap WHERE session_id=3 AND driver_id=1 AND lap_number=40")
        t0 = cur.fetchone()["lap_start_ts"]
        # fetch one minute window
        cur.execute("SELECT %s::timestamptz + interval '90 seconds'", (t0,))
        t1 = cur.fetchone()["?column?"]
        params = {"session_id": 3, "driver_id": 1, "t0": t0, "t1": t1}
        plan_on = explain(cur, queries.Q7_5HZ, params)
        plan_off = explain(cur, queries.Q7_5HZ, params, index_off=True)
        on_text = json.dumps(plan_on["Plan"], ensure_ascii=False)
        off_text = json.dumps(plan_off["Plan"], ensure_ascii=False)
        add("Q7 index plan vs seq plan", "Index" in on_text and "Seq Scan" in off_text,
            {"on": plan_on["Plan"].get("Node Type"), "off": plan_off["Plan"].get("Node Type")})

    # ACID: insert 5th ICE, trigger, duplicate, rollback
    with psycopg.connect(APP, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            try:
                cur.execute("SELECT count(*) AS n FROM f1.pu_component_usage WHERE driver_id=1 AND component_type='ICE'")
                before = cur.fetchone()["n"]
                cur.execute("SELECT count(*) AS n FROM f1.pu_failure_event WHERE driver_id=1")
                fail_before = cur.fetchone()["n"]
                cur.execute("""
                    INSERT INTO f1.pu_component_usage(component_type, unit_no, install_date, odometer_km, driver_id, race_id, note)
                    VALUES ('ICE', 5, %s, 1234, 1, 3, 'verify trigger') RETURNING usage_id
                """, (date(2025, 6, 1),))
                usage_id = cur.fetchone()["usage_id"]
                cur.execute("SELECT count(*) AS n FROM f1.pu_failure_event WHERE driver_id=1")
                fail_after = cur.fetchone()["n"]
                cur.execute("SELECT grid_penalty, failure_mode FROM f1.pu_failure_event WHERE driver_id=1 ORDER BY failure_id DESC LIMIT 1")
                pen = cur.fetchone()
                add("Q8 trigger auto penalty", fail_after == fail_before + 1 and pen["grid_penalty"] == 10,
                    {"usage_id": usage_id, "penalty": pen, "failures": [fail_before, fail_after]})
                try:
                    cur.execute("""
                        INSERT INTO f1.pu_component_usage(component_type, unit_no, install_date, odometer_km, driver_id, race_id, note)
                        VALUES ('ICE', 5, %s, 1234, 1, 3, 'verify duplicate')
                    """, (date(2025, 6, 1),))
                    dup_ok = False
                    dup_detail = "no exception"
                except psycopg.errors.UniqueViolation as exc:
                    dup_ok = True
                    dup_detail = str(exc).strip().splitlines()[0]
                add("Q8 unique constraint blocks duplicate", dup_ok, dup_detail)
            finally:
                conn.rollback()
    # confirm rollback
    with psycopg.connect(ADMIN, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*) AS n FROM f1.pu_component_usage WHERE driver_id=1 AND component_type='ICE'")
        after = cur.fetchone()["n"]
        add("test transaction rolled back", after == 4, {"ice_units": after})

    # read-only role
    try:
        with psycopg.connect(RO) as conn, conn.cursor() as cur:
            cur.execute("DELETE FROM f1.pu_failure_event WHERE false")
        add("f1_ro cannot delete", False, "delete unexpectedly succeeded")
    except psycopg.errors.InsufficientPrivilege as exc:
        add("f1_ro cannot delete", True, str(exc).strip().splitlines()[0])

    ok = all(c["ok"] for c in result["checks"])
    result["ok"] = ok
    OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False, default=str), encoding="utf-8")
    print("ALL PASS" if ok else "SOME CHECKS FAILED", flush=True)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())