import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP_DSN = os.getenv(
    "F1_DSN",
    "host=127.0.0.1 port=5432 dbname=f1_tpur user=f1_app password=f1_app_2025",
)
ADMIN_DSN = os.getenv(
    "F1_ADMIN_DSN",
    "host=127.0.0.1 port=5432 dbname=f1_tpur user=postgres",
)
RO_DSN = os.getenv(
    "F1_RO_DSN",
    "host=127.0.0.1 port=5432 dbname=f1_tpur user=f1_ro password=f1_ro_2025",
)
WEB_DIR = ROOT / "app" / "web"
RAW_DIR = ROOT / "data" / "raw"
PROC_DIR = ROOT / "data" / "processed"
VIDEO_MP4 = ROOT / "app" / "static" / "video" / "spain_2025_r_sc_restart.mp4"
