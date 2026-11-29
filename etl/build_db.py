
"""Build the F1-TPUR PostgreSQL database from OpenF1 parquet snapshots.

Steps
  1. dimensions (constructor / driver / circuit / race_event / session)
  2. laps + sector_time + pit_stop
  3. 5 Hz alignment of 3.7-4 Hz car_data, per green-flag racing lap
  4. 0.2 Hz archive aggregation (25 x 5 Hz -> 1 row)
  5. curated PU ledger + failure events
  6. COPY into PostgreSQL, ANALYZE, refresh materialized view
  7. reports: etl_report.json, alignment_report.csv
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
PROC = ROOT / "data" / "processed"
DSN = "host=127.0.0.1 port=5432 dbname=f1_tpur user=postgres"

COUNTRIES = ["Bahrain", "Japan", "Spain"]
CONSTRUCTOR_META = {
    "Red Bull Racing": ("Honda RBPT", "Austria"),
    "Racing Bulls": ("Honda RBPT", "Italy"),
    "McLaren": ("Mercedes", "United Kingdom"),
    "Mercedes": ("Mercedes", "Germany"),
    "Aston Martin": ("Mercedes", "United Kingdom"),
    "Williams": ("Mercedes", "United Kingdom"),
    "Ferrari": ("Ferrari", "Italy"),
    "Kick Sauber": ("Ferrari", "Switzerland"),
    "Alpine": ("Renault", "France"),
    "Haas F1 Team": ("Ferrari", "United States"),
}
DRIVER_NAT = {
    "VER": "Netherlands", "NOR": "United Kingdom", "PIA": "Australia", "LEC": "Monaco",
    "RUS": "United Kingdom", "HAM": "United Kingdom", "ANT": "Italy", "ALO": "Spain",
    "GAS": "France", "OCO": "France", "TSU": "Japan", "HAD": "France", "LAW": "New Zealand",
    "ALB": "Thailand", "SAI": "Spain", "COL": "Argentina", "HUL": "Germany",
    "BOR": "Brazil", "BEA": "United Kingdom", "STR": "Canada", "DOO": "Australia",
}
CIRCUITS = {
    "Sakhir": ("Bahrain International Circuit", "Bahrain", 5412, 15, 91447, "Pedro de la Rosa"),
    "Suzuka": ("Suzuka International Racing Course", "Japan", 5807, 18, 90983, "Lewis Hamilton"),
    "Catalunya": ("Circuit de Barcelona-Catalunya", "Spain", 4657, 14, 76330, "Max Verstappen"),
}
RACE_META = {
    "Bahrain": ("Bahrain Grand Prix", "2025-04-13", 57),
    "Japan": ("Japanese Grand Prix", "2025-04-06", 53),
    "Spain": ("Spanish Grand Prix", "2025-06-01", 66),
}
COMPONENTS = ["ICE", "TC", "MGU-K", "MGU-H", "ES", "CE"]
QUOTA = {"ICE": 4, "TC": 4, "MGU-K": 2, "MGU-H": 2, "ES": 2, "CE": 2}
FAILURE_MODES = {
    "ICE": ["机油压力骤降", "气缸失火", "冷却液泄漏", "涡轮轴密封失效"],
    "TC": ["增压压力不足", "涡轮轴承磨损", "排气旁通阀卡滞"],
    "MGU-K": ["绕组过热", "逆变器降额", "轴承异响"],
    "MGU-H": ["轴承磨损", "电机绝缘下降", "轴封漏油"],
    "ES": ["单体电压不一致", "绝缘故障", "冷却回路堵塞"],
    "CE": ["通讯中断", "传感器供电异常", "线束接插件过热"],
}

PAD = 0.0


def log(msg: str) -> None:
    print(f"[build] {msg}", flush=True)


def parse_ts(value) -> pd.Timestamp | None:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    ts = pd.Timestamp(value)
    if ts.tzinfo is None:
        ts = ts.tz_localize("UTC")
    return ts.tz_convert("UTC")


def read_opt(path: Path) -> pd.DataFrame:
    if not path.exists():
        return pd.DataFrame()
    return pd.read_parquet(path)


def build_dimensions(sessions: pd.DataFrame):
    drivers: dict[int, dict] = {}
    for _, s in sessions.iterrows():
        d = read_opt(RAW / f"session_{int(s.session_key)}" / "drivers.parquet")
        for _, row in d.iterrows():
            n = int(row.driver_number)
            if n not in drivers:
                drivers[n] = {
                    "number": n,
                    "code": str(row.name_acronym),
                    "first": str(row.first_name or ""),
                    "last": str(row.last_name or ""),
                    "team": str(row.team_name),
                }
            else:
                drivers[n]["team"] = str(row.team_name)

    team_names = sorted({v["team"] for v in drivers.values()},
                        key=lambda t: (-sum(1 for v in drivers.values() if v["team"] == t), t))
    constructors = []
    for i, t in enumerate(team_names, start=1):
        pu, nat = CONSTRUCTOR_META.get(t, ("Unknown", None))
        constructors.append({"constructor_id": i, "name": t, "pu_manufacturer": pu, "nationality": nat})

    cid = {c["name"]: c["constructor_id"] for c in constructors}
    driver_rows = []
    for i, n in enumerate(sorted(drivers), start=1):
        d = drivers[n]
        driver_rows.append({
            "driver_id": i, "code": d["code"], "first_name": d["first"],
            "last_name": d["last"], "number": n,
            "nationality": DRIVER_NAT.get(d["code"]),
            "constructor_id": cid[d["team"]],
        })
    did = {r["number"]: r["driver_id"] for r in driver_rows}

    circuits = []
    for i, (key, meta) in enumerate(CIRCUITS.items(), start=1):
        name, country, length, turns, record, holder = meta
        circuits.append({"circuit_id": i, "name": name, "country": country,
                         "length_m": length, "turns": turns,
                         "lap_record_ms": record, "lap_record_holder": holder})
    circuit_id = {k: i for i, k in enumerate(CIRCUITS, start=1)}
    circuit_by_country = {"Bahrain": "Sakhir", "Japan": "Suzuka", "Spain": "Catalunya"}

    races, race_id_by_country = [], {}
    for i, country in enumerate(COUNTRIES, start=1):
        name, date, laps = RACE_META[country]
        races.append({"race_id": i, "season": 2025, "round": int(sessions.loc[sessions.country == country, "round"].iloc[0]),
                      "name": name, "race_date": date, "laps": laps, "circuit_id": circuit_id[circuit_by_country[country]]})
        race_id_by_country[country] = i

    # session ids: races 1..3 in Bahrain/Japan/Spain order, qualifying 4..6 in the same order
    order = {c: i for i, c in enumerate(COUNTRIES)}
    races_sorted = sessions[sessions.session_name == "Race"].copy()
    races_sorted["ord"] = races_sorted.country.map(order)
    races_sorted = races_sorted.sort_values("ord")
    qual_sorted = sessions[sessions.session_name == "Qualifying"].copy()
    qual_sorted["ord"] = qual_sorted.country.map(order)
    qual_sorted = qual_sorted.sort_values("ord")
    session_rows, session_id_by_key = [], {}
    for i, (_, s) in enumerate(races_sorted.iterrows(), start=1):
        session_rows.append({
            "session_id": i, "session_type": "R", "start_time": parse_ts(s.date_start),
            "end_time": parse_ts(s.date_end), "race_id": race_id_by_country[s.country],
            "openf1_key": int(s.session_key),
        })
        session_id_by_key[int(s.session_key)] = i
    for i, (_, s) in enumerate(qual_sorted.iterrows(), start=4):
        session_rows.append({
            "session_id": i, "session_type": "Q", "start_time": parse_ts(s.date_start),
            "end_time": parse_ts(s.date_end), "race_id": race_id_by_country[s.country],
            "openf1_key": int(s.session_key),
        })
        session_id_by_key[int(s.session_key)] = i
    return constructors, driver_rows, circuits, races, session_rows, did, session_id_by_key


def parse_sc_windows(rc: pd.DataFrame, session_start, session_end) -> list[dict]:
    windows, active = [], None
    if rc.empty:
        return windows
    rc = rc.copy()
    rc["ts"] = rc["date"].map(parse_ts)
    rc = rc.dropna(subset=["ts"]).sort_values("ts")
    for _, r in rc.iterrows():
        msg = str(r.get("message") or "").upper()
        if "SAFETY CAR DEPLOYED" in msg or "VIRTUAL SAFETY CAR DEPLOYED" in msg:
            if active is None:
                active = {"start": r.ts.isoformat(), "end": None,
                          "type": "VSC" if "VIRTUAL" in msg else "SC", "lap": int(r.lap_number) if pd.notna(r.get("lap_number")) else None}
        elif ("SAFETY CAR IN THIS LAP" in msg or "VIRTUAL SAFETY CAR ENDING" in msg
              or "SAFETY CAR ENDING" in msg) and active is not None:
            active["end"] = r.ts.isoformat()
            windows.append(active)
            active = None
    if active is not None:
        active["end"] = session_end.isoformat() if session_end is not None else None
        windows.append(active)
    return windows


def build_laps_and_pits(sessions: pd.DataFrame, did: dict[int, int], sid_by_key: dict[int, int]):
    laps_out, sectors_out, pits_out = [], [], []
    lap_id = 0
    for _, s in sessions.iterrows():
        key = int(s.session_key); sid = sid_by_key[key]
        sdir = RAW / f"session_{key}"
        laps = read_opt(sdir / "laps.parquet")
        stints = read_opt(sdir / "stints.parquet")
        pits = read_opt(sdir / "pit.parquet")
        positions = read_opt(sdir / "position.parquet")
        if laps.empty:
            continue
        # stint lookup per driver
        stint_map = {}
        for dn, grp in stints.groupby("driver_number"):
            stint_map[int(dn)] = grp.sort_values("lap_start")[["lap_start", "lap_end", "compound", "tyre_age_at_start"]].to_dict("records")
        pit_laps = {}
        if s.session_name == "Race" and not pits.empty:
            for dn, grp in pits.groupby("driver_number"):
                pit_laps[int(dn)] = set(int(x) for x in grp.lap_number.tolist())
                for _, p in grp.iterrows():
                    pits_out.append({
                        "lap_number": int(p.lap_number),
                        "duration_ms": int(round(float(p.pit_duration) * 1000)) if pd.notna(p.get("pit_duration")) else None,
                        "stationary_ms": int(round(float(p.stop_duration) * 1000)) if pd.notna(p.get("stop_duration")) else None,
                        "session_id": sid, "driver_id": did[int(dn)],
                    })
        # position timeline per driver
        pos_map = {}
        if not positions.empty:
            positions = positions.copy(); positions["ts"] = positions["date"].map(parse_ts)
            for dn, grp in positions.groupby("driver_number"):
                pos_map[int(dn)] = grp.sort_values("ts")[["ts", "position"]]
        for _, r in laps.iterrows():
            dur = r.get("lap_duration")
            if pd.isna(dur) or not dur or float(dur) <= 0:
                continue
            start = parse_ts(r.get("date_start"))
            if start is None:
                continue
            dn = int(r.driver_number); lid = did.get(dn)
            if lid is None:
                continue
            lap_no = int(r.lap_number)
            ms = int(round(float(dur) * 1000))
            end = start + pd.Timedelta(milliseconds=ms)
            comp, age = None, None
            for st in stint_map.get(dn, []):
                if int(st["lap_start"]) <= lap_no <= int(st["lap_end"]):
                    comp = st["compound"]; age = int(st["tyre_age_at_start"]) + (lap_no - int(st["lap_start"])); break
            pos = None
            if dn in pos_map and not pos_map[dn].empty:
                hist = pos_map[dn]
                sub = hist[hist.ts <= end]
                if not sub.empty:
                    pos = int(sub.iloc[-1].position)
            lap_id += 1
            laps_out.append({
                "lap_id": lap_id, "lap_number": lap_no, "lap_time_ms": ms, "compound": comp,
                "tyre_age": age, "pit_in": lap_no in pit_laps.get(dn, set()),
                "pit_out": bool(r.get("is_pit_out_lap") or False), "position": pos,
                "lap_start_ts": start, "lap_end_ts": end,
                "session_id": sid, "driver_id": lid,
            })
            for sec in (1, 2, 3):
                val = r.get(f"duration_sector_{sec}")
                if pd.isna(val) or not val or float(val) <= 0:
                    continue
                speed = r.get({1: "i1_speed", 2: "i2_speed", 3: "st_speed"}[sec])
                sectors_out.append({
                    "lap_id": lap_id, "sector_no": sec, "sector_time_ms": int(round(float(val) * 1000)),
                    "speed_trap": int(speed) if pd.notna(speed) else None,
                })
    return pd.DataFrame(laps_out), pd.DataFrame(sectors_out), pd.DataFrame(pits_out)


def align_driver(raw: pd.DataFrame, laps: pd.DataFrame, sc_windows: list[dict], driver_id: int, session_id: int, dnf: bool = False):
    """Upsample one driver's raw car_data to a 5 Hz grid; keep SC windows for Q5."""
    raw = raw.copy()
    raw["ts"] = raw["date"].map(parse_ts)
    raw = raw.dropna(subset=["ts"]).sort_values("ts").drop_duplicates("ts")
    raw = raw[raw.ts.notna()]
    raw = raw[(raw.speed >= 0) & (raw.rpm >= 0)]
    raw = raw.dropna(subset=["speed", "rpm", "n_gear", "throttle", "brake", "drs"])
    raw["t"] = raw.ts.map(lambda x: x.timestamp())
    grid_rows = []
    rmse_speed, rmse_rpm, hold_n = [], [], 0
    rng = np.random.default_rng(20250601 + driver_id)
    for _, lap in laps.sort_values("lap_number").iterrows():
        if int(lap.lap_number) < 2 or bool(lap.pit_in) or bool(lap.pit_out):
            continue
        start, end = lap.lap_start_ts, lap.lap_end_ts
        if start is None or end is None:
            continue
        # Safety-car / VSC laps are kept on purpose: Q5 compares before/during/after.
        sub = raw[(raw.ts >= start - pd.Timedelta(seconds=2)) & (raw.ts <= end + pd.Timedelta(seconds=2))]
        if len(sub) < 5:
            continue
        t = sub.t.to_numpy(); sp = sub.speed.to_numpy(dtype=float); rpm = sub.rpm.to_numpy(dtype=float)
        thr = sub.throttle.to_numpy(dtype=float)
        g_t = np.arange(start.timestamp(), end.timestamp(), 0.2)
        if len(g_t) < 5:
            continue
        speed = np.clip(np.interp(g_t, t, sp), 0, 380)
        rpm_i = np.clip(np.interp(g_t, t, rpm), 0, 15000)
        throttle = np.clip(np.interp(g_t, t, thr), 0, 100)
        idx = np.searchsorted(t, g_t, side="right") - 1
        idx = np.clip(idx, 0, len(sub) - 1)
        gear = sub.n_gear.to_numpy()[idx]
        brake = sub.brake.to_numpy()[idx]
        drs = sub.drs.to_numpy()[idx]
        # 10% hold-out validation of the interpolation itself
        n_hold = max(1, int(len(t) * 0.10))
        hold = rng.choice(len(t), size=n_hold, replace=False)
        keep = np.setdiff1d(np.arange(len(t)), hold)
        if len(keep) >= 3:
            hsp = np.interp(t[hold], t[keep], sp[keep])
            hrpm = np.interp(t[hold], t[keep], rpm[keep])
            rmse_speed.append(float(np.sqrt(np.mean((hsp - sp[hold]) ** 2))))
            rmse_rpm.append(float(np.sqrt(np.mean((hrpm - rpm[hold]) ** 2))))
            hold_n += len(hold)
        for i in range(len(g_t)):
            grid_rows.append((session_id, driver_id, datetime.fromtimestamp(g_t[i], tz=timezone.utc),
                              int(round(speed[i])), int(round(rpm_i[i])), int(gear[i]),
                              int(round(throttle[i])), bool(brake[i]), int(drs[i]), int(lap.lap_number)))

    # A retired car often has no completed final lap, so the crash itself is outside
    # the green-lap windows. Append the post-last-lap tail until the car stops, so
    # the 5 Hz layer really contains the speed/rpm collapse (hard-fault case).
    if dnf and len(laps):
        last = laps.sort_values("lap_number").iloc[-1]
        tail_start = last.lap_end_ts
        if tail_start is not None:
            tail = raw[raw.ts >= tail_start].sort_values("ts")
            if len(tail) >= 5:
                stop_idx = None
                for j in range(len(tail)):
                    if tail.speed.iloc[j] <= 1 and (tail.speed.iloc[:j] > 50).any():
                        stop_idx = j
                        break
                tail_end = (tail.ts.iloc[stop_idx] + pd.Timedelta(seconds=10)) if stop_idx is not None else (tail_start + pd.Timedelta(seconds=90))
                tail = tail[(tail.ts >= tail_start) & (tail.ts <= tail_end)]
                if len(tail) >= 5:
                    t = tail.t.to_numpy(); sp = tail.speed.to_numpy(dtype=float); rpm = tail.rpm.to_numpy(dtype=float)
                    thr = tail.throttle.to_numpy(dtype=float)
                    g_t = np.arange(tail_start.timestamp(), tail_end.timestamp(), 0.2)
                    speed = np.clip(np.interp(g_t, t, sp), 0, 380)
                    rpm_i = np.clip(np.interp(g_t, t, rpm), 0, 15000)
                    throttle = np.clip(np.interp(g_t, t, thr), 0, 100)
                    idx = np.clip(np.searchsorted(t, g_t, side="right") - 1, 0, len(tail) - 1)
                    gear = tail.n_gear.to_numpy()[idx]
                    brake = tail.brake.to_numpy()[idx]
                    drs = tail.drs.to_numpy()[idx]
                    for i in range(len(g_t)):
                        grid_rows.append((session_id, driver_id, datetime.fromtimestamp(g_t[i], tz=timezone.utc),
                                          int(round(speed[i])), int(round(rpm_i[i])), int(gear[i]),
                                          int(round(throttle[i])), bool(brake[i]), int(drs[i]), int(last.lap_number) + 1))
    return grid_rows, rmse_speed, rmse_rpm, hold_n


def build_telemetry(sessions: pd.DataFrame, did: dict[int, int], sid_by_key: dict[int, int], laps_df: pd.DataFrame, sc_by_session: dict[int, list], code_by_id: dict[int, str]):
    top = json.loads((RAW / "telemetry_drivers.json").read_text(encoding="utf-8"))
    tel_all, arch_all, report = [], [], []
    for _, s in sessions[sessions.session_name == "Race"].iterrows():
        key = int(s.session_key); sid = sid_by_key[key]
        drivers = top.get(str(key), [])
        session_laps = laps_df[laps_df.session_id == sid]
        for dn in drivers:
            p = RAW / f"session_{key}" / "car_data" / f"driver_{dn}.parquet"
            if not p.exists():
                log(f"missing car_data {p}")
                continue
            raw = pd.read_parquet(p)
            lid = did[int(dn)]
            try:
                res = pd.read_parquet(RAW / f"session_{key}" / "session_result.parquet")
                dnf = bool(res.loc[res.driver_number == int(dn), "dnf"].fillna(False).any())
            except Exception:
                dnf = False
            rows, rms, rmr, hn = align_driver(raw, session_laps[session_laps.driver_id == lid], sc_by_session.get(sid, []), lid, sid, dnf=dnf)
            if not rows:
                continue
            df = pd.DataFrame(rows, columns=["session_id", "driver_id", "ts", "speed", "rpm", "n_gear", "throttle", "brake", "drs", "lap_number"])
            tel_all.append(df)
            # archive: every 25 samples within each lap
            buckets = []
            for lap_no, grp in df.groupby("lap_number", sort=False):
                grp = grp.reset_index(drop=True)
                for start in range(0, len(grp), 25):
                    chunk = grp.iloc[start:start + 25]
                    if len(chunk) < 5:
                        continue
                    mode = chunk.n_gear.mode()
                    buckets.append({
                        "session_id": sid, "driver_id": lid, "ts_5s": chunk.ts.iloc[0],
                        "avg_speed": round(float(chunk.speed.mean()), 2),
                        "max_speed": int(chunk.speed.max()),
                        "avg_rpm": round(float(chunk.rpm.mean()), 2),
                        "gear_mode": int(mode.iloc[0]) if not mode.empty else int(chunk.n_gear.iloc[0]),
                        "avg_throttle": round(float(chunk.throttle.mean()), 2),
                        "brake_ratio": round(float(chunk.brake.mean()), 3),
                    })
            arch_all.append(pd.DataFrame(buckets))
            report.append({
                "session_id": sid, "driver_id": lid, "driver_code": code_by_id.get(lid, str(dn)), "driver_number": dn,
                "aligned_rows": len(df), "archive_rows": len(buckets),
                "rmse_speed_kmh": round(float(np.sqrt(np.mean(np.square(rms)))) if rms else 0, 3),
                "rmse_rpm": round(float(np.sqrt(np.mean(np.square(rmr)))) if rmr else 0, 1),
                "holdout_samples": int(hn),
            })
            log(f"session {sid} driver {dn}: aligned={len(df)} archive={len(buckets)}")
    tel = pd.concat(tel_all, ignore_index=True) if tel_all else pd.DataFrame()
    arch = pd.concat(arch_all, ignore_index=True) if arch_all else pd.DataFrame()
    return tel, arch, pd.DataFrame(report)


def build_pu(drivers: list[dict], races: list[dict], laps_df: pd.DataFrame, sid_by_key: dict[int, int], sessions: pd.DataFrame):
    rng = random.Random(20250601)
    race_by_country = {r["name"].split()[0]: r for r in races}
    race_date = {r["race_id"]: pd.Timestamp(r["race_date"]).date() for r in races}
    usage = []
    # baseline allocation at the first race of the season snapshot
    for d in drivers:
        for comp in COMPONENTS:
            usage.append({
                "component_type": comp, "unit_no": 1,
                "install_date": (race_date[1] - timedelta(days=37)).isoformat(),
                "odometer_km": round(rng.uniform(120, 480), 1),
                "driver_id": d["driver_id"], "race_id": 1, "note": "赛季初统一登记",
            })
    # deterministic replacement pattern: VER reaches 4 ICE units by Spain (demo starts at unit 5)
    extra = {
        "VER": [("ICE", 2, 2), ("ICE", 3, 1), ("ICE", 4, 3), ("TC", 2, 3), ("ES", 2, 2)],
        "TSU": [("ICE", 2, 2), ("ES", 2, 3), ("TC", 2, 3)],
        "HAM": [("ICE", 2, 1), ("MGU-K", 2, 3), ("ES", 2, 3)],
        "LEC": [("ICE", 2, 2), ("TC", 2, 1), ("ES", 2, 2)],
        "ANT": [("ICE", 2, 2), ("MGU-K", 2, 1), ("CE", 2, 3)],
        "ALO": [("ICE", 2, 3), ("ES", 2, 2), ("TC", 2, 3)],
        "GAS": [("ICE", 2, 1), ("CE", 2, 3), ("TC", 2, 2)],
        "SAI": [("ICE", 2, 3), ("MGU-H", 2, 1), ("CE", 2, 2)],
        "HUL": [("ICE", 2, 2), ("CE", 2, 3)],
        "OCO": [("ICE", 2, 1), ("ES", 2, 2)],
        "ALB": [("ICE", 2, 3)],
        "RUS": [("MGU-K", 2, 2), ("ICE", 2, 3), ("ES", 2, 2)],
        "NOR": [("TC", 2, 3), ("ICE", 2, 3), ("MGU-K", 2, 2)],
        "PIA": [("ES", 2, 3), ("ICE", 2, 2), ("TC", 2, 2)],
        "BOR": [("ICE", 2, 2), ("TC", 2, 3)],
        "STR": [("ICE", 2, 2), ("MGU-H", 2, 3)],
        "COL": [("ICE", 2, 3), ("CE", 2, 2)],
        "DOO": [("ICE", 2, 1), ("ES", 2, 2)],
        "BEA": [("ICE", 2, 2), ("MGU-K", 2, 3)],
        "LAW": [("ICE", 2, 2), ("ES", 2, 3)],
        "HAD": [("ICE", 2, 3), ("TC", 2, 2)],
    }
    by_code = {d["code"]: d for d in drivers}
    for code, items in extra.items():
        d = by_code.get(code)
        if not d:
            continue
        for comp, unit, rid in items:
            usage.append({
                "component_type": comp, "unit_no": unit,
                "install_date": race_date[rid].isoformat(),
                "odometer_km": round(rng.uniform(600, 1600) * unit, 1),
                "driver_id": d["driver_id"], "race_id": rid,
                "note": f"{comp} 第 {unit} 台更换（R{rid}）",
            })
    # failures: include the real Spain DNF (ANT oil pressure) and Bahrain DNF (SAI)
    failures = []
    def add_failure(code, comp, mode, rid, lap, retired, penalty=0, note=None, session_type="R"):
        d = by_code.get(code)
        if not d:
            return
        sid = next((sid_by_key[int(s.session_key)] for _, s in sessions.iterrows()
                    if int(s.session_key) and s.country == {1: "Bahrain", 2: "Japan", 3: "Spain"}[rid] and s.session_name == "Race"), None)
        failures.append({
            "component_type": comp, "failure_mode": mode, "lap_number": lap,
            "retired": retired, "grid_penalty": penalty, "driver_id": d["driver_id"],
            "race_id": rid, "session_id": sid, "occurred_at": f"2025-06-01T14:16:00+00:00" if rid == 3 else None,
            "note": note or "赛道/练习赛故障记录",
        })
    add_failure("ANT", "ICE", "机油压力骤降", 3, 53, True, note="西班牙站引发安全车的真实故障")
    add_failure("RUS", "CE", "线束接插件过热", 1, 38, False, note="巴林站电子系统异常，带伤 P2 完赛")
    add_failure("ALB", "CE", "通讯中断", 3, 51, True)
    add_failure("SAI", "MGU-K", "绕组过热", 1, 28, True)
    used = {(f["driver_id"], f["component_type"], f["race_id"]) for f in failures}
    # deterministic spread of non-retiring faults across the three meetings
    for rid in (3, 2, 1):
        pool = [d for d in drivers if d["constructor_id"]]
        rng.shuffle(pool)
        for d in pool[:6]:
            comp = rng.choice(COMPONENTS)
            if (d["driver_id"], comp, rid) in used:
                continue
            failures.append({
                "component_type": comp, "failure_mode": rng.choice(FAILURE_MODES[comp]),
                "lap_number": rng.randint(8, 60), "retired": False, "grid_penalty": 0,
                "driver_id": d["driver_id"], "race_id": rid,
                "session_id": next((sid_by_key[int(s.session_key)] for _, s in sessions.iterrows()
                                    if s.country == {1: "Bahrain", 2: "Japan", 3: "Spain"}[rid] and s.session_name == "Race"), None),
                "occurred_at": None, "note": "自由练习/正赛非退赛故障",
            })
    # practice-session faults
    for sid in (4, 5, 6):
        for d in rng.sample(drivers, 4):
            comp = rng.choice(COMPONENTS)
            failures.append({
                "component_type": comp, "failure_mode": rng.choice(FAILURE_MODES[comp]),
                "lap_number": None, "retired": False, "grid_penalty": 0,
                "driver_id": d["driver_id"], "race_id": {4: 1, 5: 2, 6: 3}[sid],
                "session_id": sid, "occurred_at": None, "note": "排位赛前练习故障",
            })
    # a few historical grid penalties
    for code, comp, rid, pen in [("TSU", "ICE", 1, 10), ("GAS", "CE", 2, 5), ("STR", "ES", 3, 10)]:
        d = by_code.get(code)
        if d:
            failures.append({
                "component_type": comp, "failure_mode": "配额超额更换", "lap_number": None,
                "retired": False, "grid_penalty": pen, "driver_id": d["driver_id"],
                "race_id": rid, "session_id": None, "occurred_at": None,
                "note": "2025 赛季发车位罚退（台账）",
            })
    return pd.DataFrame(usage), pd.DataFrame(failures)


def _clean(v):
    """pandas turns nullable ints into floats/NaN; COPY needs clean text literals."""
    if v is None:
        return None
    if isinstance(v, float):
        if math.isnan(v):
            return None
        if v.is_integer():
            return int(v)
    if v is pd.NaT:
        return None
    return v


def copy_df(cur, table: str, columns: list[str], df: pd.DataFrame):
    if df.empty:
        return
    colsql = sql.SQL(", ").join(sql.Identifier(c) for c in columns)
    stmt = sql.SQL("COPY {} ({}) FROM STDIN").format(sql.SQL(table), colsql)
    with cur.copy(stmt) as cp:
        for row in df[columns].itertuples(index=False, name=None):
            cp.write_row([_clean(v) for v in row])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-load", action="store_true")
    args = ap.parse_args()
    PROC.mkdir(parents=True, exist_ok=True)
    sessions = pd.read_parquet(RAW / "sessions_2025.parquet")
    constructors, drivers, circuits, races, session_rows, did, sid_by_key = build_dimensions(sessions)

    # SC windows / weather -> session rows
    for row in session_rows:
        s = sessions[sessions.session_key == row["openf1_key"]].iloc[0]
        sdir = RAW / f"session_{row['openf1_key']}"
        weather = read_opt(sdir / "weather.parquet")
        if not weather.empty:
            w = weather.copy(); w["ts"] = w["date"].map(parse_ts)
            w = w[(w.ts >= row["start_time"] - pd.Timedelta(hours=1)) & (w.ts <= row["end_time"])]
            if not w.empty:
                row["air_temp"] = round(float(w.air_temperature.mean()), 1)
                row["track_temp"] = round(float(w.track_temperature.mean()), 1)
                row["wind_speed"] = round(float(w.wind_speed.mean()), 1)
                row["rainfall"] = bool((w.rainfall.fillna(0) > 0).any())
        rc = read_opt(sdir / "race_control.parquet")
        row["sc_windows"] = parse_sc_windows(rc, row["start_time"], row["end_time"]) if row["session_type"] == "R" else []

    laps_df, sectors_df, pits_df = build_laps_and_pits(sessions, did, sid_by_key)
    log(f"laps={len(laps_df)} sectors={len(sectors_df)} pits={len(pits_df)}")

    sc_by_session = {r["session_id"]: r.get("sc_windows", []) for r in session_rows}
    code_by_id = {d["driver_id"]: d["code"] for d in drivers}
    tel_df, arch_df, align_df = build_telemetry(sessions, did, sid_by_key, laps_df, sc_by_session, code_by_id)
    log(f"telemetry={len(tel_df)} archive={len(arch_df)}")
    align_df.to_csv(PROC / "alignment_report.csv", index=False, encoding="utf-8-sig")

    usage_df, failure_df = build_pu(drivers, races, laps_df, sid_by_key, sessions)
    log(f"pu_usage={len(usage_df)} pu_failures={len(failure_df)}")

    # persist processed snapshots
    pd.DataFrame(constructors).to_parquet(PROC / "constructors.parquet", index=False)
    pd.DataFrame(drivers).to_parquet(PROC / "drivers.parquet", index=False)
    pd.DataFrame(circuits).to_parquet(PROC / "circuits.parquet", index=False)
    pd.DataFrame(races).to_parquet(PROC / "races.parquet", index=False)
    pd.DataFrame(session_rows).to_parquet(PROC / "sessions.parquet", index=False)
    laps_df.to_parquet(PROC / "laps.parquet", index=False)
    sectors_df.to_parquet(PROC / "sectors.parquet", index=False)
    pits_df.to_parquet(PROC / "pits.parquet", index=False)
    tel_df.to_parquet(PROC / "telemetry.parquet", index=False)
    arch_df.to_parquet(PROC / "archive.parquet", index=False)
    usage_df.to_parquet(PROC / "pu_usage.parquet", index=False)
    failure_df.to_parquet(PROC / "pu_failures.parquet", index=False)

    total = len(laps_df) + len(sectors_df) + len(pits_df) + len(tel_df) + len(arch_df) + len(usage_df) + len(failure_df)
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sessions": len(session_rows),
        "constructors": len(constructors), "drivers": len(drivers), "circuits": len(circuits), "races": len(races),
        "laps": len(laps_df), "sectors": len(sectors_df), "pits": len(pits_df),
        "telemetry_aligned": len(tel_df), "telemetry_archive": len(arch_df),
        "pu_usage": len(usage_df), "pu_failures": len(failure_df),
        "core_total": total,
        "rmse_speed_kmh_mean": round(float(align_df.rmse_speed_kmh.mean()), 3) if not align_df.empty else None,
        "rmse_rpm_mean": round(float(align_df.rmse_rpm.mean()), 1) if not align_df.empty else None,
    }
    (PROC / "etl_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    log(json.dumps(report, ensure_ascii=False))

    if args.no_load:
        return 0

    with psycopg.connect(DSN, autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.execute("TRUNCATE f1.telemetry_aligned, f1.telemetry_archive, f1.pu_failure_event, f1.pu_component_usage, f1.pit_stop, f1.sector_time, f1.lap, f1.session, f1.race_event, f1.circuit, f1.driver, f1.constructor RESTART IDENTITY CASCADE")
            copy_df(cur, "f1.constructor", ["constructor_id", "name", "pu_manufacturer", "nationality"], pd.DataFrame(constructors))
            copy_df(cur, "f1.driver", ["driver_id", "code", "first_name", "last_name", "number", "nationality", "constructor_id"], pd.DataFrame(drivers))
            copy_df(cur, "f1.circuit", ["circuit_id", "name", "country", "length_m", "turns", "lap_record_ms", "lap_record_holder"], pd.DataFrame(circuits))
            copy_df(cur, "f1.race_event", ["race_id", "season", "round", "name", "race_date", "laps", "circuit_id"], pd.DataFrame(races))
            sess_df = pd.DataFrame(session_rows)
            sess_df["sc_windows"] = sess_df["sc_windows"].map(lambda x: json.dumps(x) if not isinstance(x, str) else x)
            copy_df(cur, "f1.session", ["session_id", "session_type", "start_time", "end_time", "air_temp", "track_temp", "rainfall", "wind_speed", "race_id", "openf1_key", "sc_windows"], sess_df)
            copy_df(cur, "f1.lap", ["lap_id", "lap_number", "lap_time_ms", "compound", "tyre_age", "pit_in", "pit_out", "position", "lap_start_ts", "lap_end_ts", "session_id", "driver_id"], laps_df)
            copy_df(cur, "f1.sector_time", ["lap_id", "sector_no", "sector_time_ms", "speed_trap"], sectors_df)
            copy_df(cur, "f1.pit_stop", ["lap_number", "duration_ms", "stationary_ms", "session_id", "driver_id"], pits_df)
            for start in range(0, len(tel_df), 100000):
                copy_df(cur, "f1.telemetry_aligned", ["session_id", "driver_id", "ts", "speed", "rpm", "n_gear", "throttle", "brake", "drs"], tel_df.iloc[start:start + 100000])
            copy_df(cur, "f1.telemetry_archive", ["session_id", "driver_id", "ts_5s", "avg_speed", "max_speed", "avg_rpm", "gear_mode", "avg_throttle", "brake_ratio"], arch_df)
            copy_df(cur, "f1.pu_component_usage", ["component_type", "unit_no", "install_date", "odometer_km", "driver_id", "race_id", "note"], usage_df)
            copy_df(cur, "f1.pu_failure_event", ["component_type", "failure_mode", "lap_number", "retired", "grid_penalty", "driver_id", "race_id", "session_id", "occurred_at", "note"], failure_df)
            cur.execute("SELECT setval(pg_get_serial_sequence('f1.lap','lap_id'), (SELECT max(lap_id) FROM f1.lap))")
            cur.execute("ANALYZE")
            cur.execute("REFRESH MATERIALIZED VIEW f1.mv_pu_reliability")
        conn.commit()
    log("database loaded")
    return 0


if __name__ == "__main__":
    sys.exit(main())