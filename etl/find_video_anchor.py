"""Calibrate the onboard video anchor against the PostgreSQL 5 Hz telemetry.

The clip is 29.17 s long.  We align video 19.4 s (50 m board / turn-in) with
the heavy braking point of VER's lap 40 at Barcelona.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[1]
DSN = "host=127.0.0.1 port=5432 dbname=f1_tpur user=postgres"
OUT = ROOT / "data" / "processed" / "video_config.json"
SESSION_ID, DRIVER_ID, LAP = 3, 1, 40
VIDEO_DURATION = 29.17
ANCHOR_SEC = 19.4


def main() -> int:
    with psycopg.connect(DSN, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute("SELECT code FROM f1.driver WHERE driver_id=%s", (DRIVER_ID,))
        code = cur.fetchone()["code"]
        cur.execute("""
            SELECT lap_start_ts, lap_end_ts FROM f1.lap
            WHERE session_id=%s AND driver_id=%s AND lap_number=%s
        """, (SESSION_ID, DRIVER_ID, LAP))
        lap = cur.fetchone()
        if not lap:
            raise SystemExit("lap 40 not found")
        cur.execute("""
            SELECT ts, speed, throttle, brake, n_gear
            FROM f1.telemetry_aligned
            WHERE session_id=%s AND driver_id=%s AND ts >= %s AND ts <= %s
            ORDER BY ts
        """, (SESSION_ID, DRIVER_ID, lap["lap_start_ts"], lap["lap_end_ts"]))
        rows = cur.fetchall()
    # longest full-throttle / high-speed run, then the first braking point after it
    best = (0, 0, 0)
    start = None
    for i, r in enumerate(rows):
        if r["throttle"] >= 95 and r["speed"] >= 250:
            if start is None:
                start = i
        else:
            if start is not None and i - start > best[0]:
                best = (i - start, start, i)
            start = None
    if start is not None and len(rows) - start > best[0]:
        best = (len(rows) - start, start, len(rows))
    if best[0] == 0:
        raise SystemExit("no full-throttle run found")
    brake_i = best[2]
    for j in range(best[2], min(best[2] + 40, len(rows))):
        if rows[j]["brake"]:
            brake_i = j
            break
    brake_ts = rows[brake_i]["ts"]
    start_ts = brake_ts.timestamp() - ANCHOR_SEC
    cfg = {
        "session_id": SESSION_ID,
        "driver_id": DRIVER_ID,
        "driver_code": code,
        "lap": LAP,
        "video": "/static/video/spain_2025_r_sc_restart.mp4",
        "start_ts": datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat(timespec="milliseconds"),
        "brake_ts": brake_ts.isoformat(timespec="milliseconds"),
        "duration_s": VIDEO_DURATION,
        "anchor_sec": ANCHOR_SEC,
        "offset_s": -0.8,
        "straight_sec": round(best[0] * 0.2, 1),
        "note": "video 19.4 s turn-in (50 m board) aligned to VER lap 40 heavy braking; default -0.8 s decoder/playback compensation, +/-2 s slider",
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(cfg, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())