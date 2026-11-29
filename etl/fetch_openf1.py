
"""Fetch OpenF1 snapshots for the F1-TPUR course project.

Usage:
    python etl/fetch_openf1.py [--force]

Data sources: https://api.openf1.org/v1 (public, free tier).
Layout:
    data/raw/sessions_2025.parquet
    data/raw/session_<key>/<endpoint>.parquet
    data/raw/manifest.json / manifest.csv
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

BASE = "https://api.openf1.org/v1"
ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"

COUNTRIES = [("Bahrain", 4), ("Japan", 3), ("Spain", 9)]
RACE_DRIVER_COUNT = 10
# Demo requires both Spain stories in the same 10-driver telemetry set:
#   #12 ANT (lap-53 oil-pressure retirement) and #1 VER (SC-restart video).
# VER is P10, so keep top 8 + ANT + VER = 10 to preserve the 10-driver budget.
SPAIN_CASE_DRIVERS = [12, 1]
ENDPOINTS = ["drivers", "laps", "stints", "pit", "position", "weather", "race_control", "session_result"]

session = requests.Session()
session.headers.update({"User-Agent": "f1-tpur-course-project/1.0"})
_last_call = 0.0


def api(path: str, **params):
    """GET with polite pacing and 429 backoff."""
    global _last_call
    url = BASE + path
    for attempt in range(6):
        wait = 0.9 - (time.time() - _last_call)
        if wait > 0:
            time.sleep(wait)
        try:
            r = session.get(url, params=params, timeout=(10, 90))
        except requests.RequestException as exc:
            print(f"  ! network {exc}; retry {attempt + 1}", flush=True)
            time.sleep(3 * (attempt + 1))
            continue
        _last_call = time.time()
        if r.status_code == 200:
            return r.json()
        if r.status_code == 429:
            delay = 5 * (attempt + 1)
            print(f"  ! 429 rate-limited, sleep {delay}s", flush=True)
            time.sleep(delay)
            continue
        raise RuntimeError(f"{url} {params} -> HTTP {r.status_code}: {r.text[:200]}")
    raise RuntimeError(f"{url} {params} exhausted retries")


def _sanitize(df: pd.DataFrame) -> pd.DataFrame:
    """OpenF1 occasionally mixes numbers and strings (e.g. gap_to_leader='+1 LAP')."""
    df = df.copy()
    for c in df.columns:
        if df[c].dtype != object:
            continue
        vals = [v for v in df[c] if v is not None and not (isinstance(v, float) and pd.isna(v))]
        if any(isinstance(v, str) for v in vals):
            df[c] = df[c].map(lambda v: None if v is None or (isinstance(v, float) and pd.isna(v)) else str(v))
    return df


def save(rows, path: Path, force=False) -> pd.DataFrame:
    if path.exists() and not force:
        return pd.read_parquet(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    df = _sanitize(pd.DataFrame(rows))
    try:
        df.to_parquet(path, index=False)
    except Exception as exc:
        print(f"  ! parquet fallback for {path.name}: {exc}", flush=True)
        df = df.map(lambda v: None if v is None else (v if isinstance(v, (int, float, bool)) else str(v)))
        df.to_parquet(path, index=False)
    print(f"  saved {path.relative_to(ROOT)} rows={len(df)}", flush=True)
    return df


def keep_columns(df: pd.DataFrame, cols: list[str]) -> pd.DataFrame:
    for c in cols:
        if c not in df.columns:
            df[c] = None
    return df[cols]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)

    # 1. sessions for the three meetings
    all_sessions = []
    for country, rnd in COUNTRIES:
        rows = api("/sessions", year=2025, country_name=country)
        for row in rows:
            if row.get("session_name") not in ("Race", "Qualifying"):
                continue
            all_sessions.append({
                "session_key": row["session_key"],
                "meeting_key": row["meeting_key"],
                "year": row["year"],
                "country": country,
                "round": rnd,
                "session_name": row["session_name"],
                "session_type": row["session_type"],
                "date_start": row["date_start"],
                "date_end": row["date_end"],
                "circuit_short_name": row["circuit_short_name"],
                "location": row.get("location"),
            })
        print(f"sessions {country}: {sum(1 for s in all_sessions if s['country'] == country)}", flush=True)
    sess_df = pd.DataFrame(all_sessions).sort_values(["round", "session_name"])
    sess_df.to_parquet(RAW / "sessions_2025.parquet", index=False)

    telemetry_drivers: dict[str, list[int]] = {}
    for _, s in sess_df.iterrows():
        key = int(s.session_key)
        tag = f"R{s['round']:02d}_{s['session_name'][:5]}"
        sdir = RAW / f"session_{key}"
        print(f"[{tag}] session_key={key}", flush=True)
        drivers = save(api("/drivers", session_key=key), sdir / "drivers.parquet", args.force)
        for ep in ENDPOINTS:
            if ep == "drivers":
                continue
            try:
                rows = api(f"/{ep}", session_key=key)
            except Exception as exc:  # endpoint may be empty for some sessions
                print(f"  ! {ep}: {exc}", flush=True)
                rows = []
            save(rows, sdir / f"{ep}.parquet", args.force)

        if s.session_name == "Race":
            result = pd.read_parquet(sdir / "session_result.parquet")
            result = result.dropna(subset=["position"]).sort_values("position")
            top = [int(x) for x in result.head(RACE_DRIVER_COUNT).driver_number]
            if s.country == "Spain":
                keep = top[:8] + [n for n in SPAIN_CASE_DRIVERS if n not in top[:8]]
                top = keep[:RACE_DRIVER_COUNT]
            telemetry_drivers[str(key)] = top
            cdir = sdir / "car_data"
            cdir.mkdir(parents=True, exist_ok=True)
            for n in top:
                p = cdir / f"driver_{n}.parquet"
                if p.exists() and not args.force:
                    print(f"  car_data {n}: cached", flush=True)
                    continue
                rows = api("/car_data", session_key=key, driver_number=n)
                df = pd.DataFrame(rows)
                df.to_parquet(p, index=False)
                print(f"  car_data {n}: rows={len(df)}", flush=True)

    (RAW / "telemetry_drivers.json").write_text(json.dumps(telemetry_drivers, indent=2), encoding="utf-8")

    # 2. manifest with SHA-256
    records = []
    for p in sorted(RAW.rglob("*")):
        if p.is_file() and p.suffix in (".parquet", ".json"):
            h = hashlib.sha256(p.read_bytes()).hexdigest()
            rows = None
            if p.suffix == ".parquet":
                try:
                    rows = len(pd.read_parquet(p, columns=[]))
                except Exception:
                    rows = None
            records.append({
                "path": str(p.relative_to(ROOT)).replace("\\", "/"),
                "sha256": h,
                "bytes": p.stat().st_size,
                "rows": rows,
                "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            })
            print(f"sha256 {p.name} {h[:16]}...", flush=True)
    manifest = {
        "dataset": "F1-TPUR OpenF1 snapshot",
        "season": 2025,
        "meetings": [c for c, _ in COUNTRIES],
        "source": BASE,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "files": records,
    }
    (RAW / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    pd.DataFrame(records).to_csv(RAW / "manifest.csv", index=False, encoding="utf-8-sig")
    print(f"manifest files={len(records)}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())