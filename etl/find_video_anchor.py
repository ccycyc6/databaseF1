"""Build the three-case video configuration from PostgreSQL telemetry.

Case 1 (ANT, Spain L53) and case 2 (RUS, Bahrain L38) use fixed telemetry
windows; case 3 (VER, Spain L40) is calibrated at video 19.4 s (50 m board /
turn-in) against the heavy braking point.  Output: data/processed/video_config.json.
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
    cases = [
        {
            "id": "hard", "index": 1, "title": "硬故障",
            "subtitle": "西班牙站 · L53 · 油压故障",
            "session_id": 3, "driver_id": 7, "driver_code": "ANT", "driver_number": 12,
            "video": "/static/video/spain_antonelli_oil.mp4", "duration_s": 15.0,
            "start_ts": "2025-06-01T14:16:36.500+00:00", "offset_s": 0.0, "anchor_sec": 9.0,
            "lap_from": 53, "lap_to": 53, "quali_session": 6,
            "tag": "OIL PRESSURE", "fault": "PU 油压丢失 · retired=true", "theme": "red", "pu_driver": 7,
        },
        {
            "id": "soft", "index": 2, "title": "软故障",
            "subtitle": "巴林站 · L38 · 电子系统",
            "session_id": 1, "driver_id": 19, "driver_code": "RUS", "driver_number": 63,
            "video": "/static/video/bahrain_russell_electronics.mp4", "duration_s": 12.266667,
            "start_ts": "2025-04-13T16:08:36.135+00:00", "offset_s": 0.0, "anchor_sec": 6.0,
            "lap_from": 38, "lap_to": 38, "quali_session": 4,
            "tag": "CE / SENSOR", "fault": "控制电子异常 · finished P2", "theme": "amber", "pu_driver": 19,
        },
        {
            "id": "chain", "index": 3, "title": "连锁反应",
            "subtitle": "西班牙站 · L61 · 安全车重启",
            "session_id": SESSION_ID, "driver_id": DRIVER_ID, "driver_code": code, "driver_number": 1,
            "video": "/static/video/spain_ver_sc_restart.mp4", "duration_s": VIDEO_DURATION,
            "start_ts": datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat(timespec="milliseconds"),
            "offset_s": -0.8, "anchor_sec": ANCHOR_SEC,
            "lap_from": LAP, "lap_to": LAP, "quali_session": 6,
            "tag": "SC RESTART", "fault": "安全车重启 · 冷胎救车", "theme": "green", "pu_driver": DRIVER_ID,
            "brake_ts": brake_ts.isoformat(timespec="milliseconds"),
            "straight_sec": round(best[0] * 0.2, 1),
        },
    ]
    cfg = {
        "cases": cases,
        "session_id": SESSION_ID, "driver_id": DRIVER_ID, "driver_code": code,
        "video": "/static/video/spain_ver_sc_restart.mp4",
        "start_ts": cases[-1]["start_ts"],
        "duration_s": VIDEO_DURATION, "anchor_sec": ANCHOR_SEC, "offset_s": -0.8,
        "expected_brake_sec": ANCHOR_SEC,
        "note": "3-case progressive demo; fixed anchors, no slider",
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(cfg, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())