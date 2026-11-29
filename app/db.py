"""Small DB helpers for the F1-TPUR demo app (psycopg 3)."""
from __future__ import annotations

from decimal import Decimal
from datetime import date, datetime

import psycopg
from psycopg.rows import dict_row

from . import config


def connect(dsn: str | None = None):
    return psycopg.connect(dsn or config.APP_DSN, row_factory=dict_row)


def jsonable(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    return value


def render_sql(sql: str, params: dict | None) -> str:
    """Render named placeholders for the UI (psycopg3 binds params server-side)."""
    if not params:
        return sql
    out = sql
    for key, value in params.items():
        if value is None:
            lit = "NULL"
        elif isinstance(value, bool):
            lit = "true" if value else "false"
        elif isinstance(value, (int, float)):
            lit = str(value)
        else:
            lit = "'" + str(value).replace("'", "''") + "'"
        out = out.replace("%(" + key + ")s", lit)
    return out


def fetch_all(sql: str, params: dict | None = None, dsn: str | None = None):
    with connect(dsn) as conn, conn.cursor() as cur:
        cur.execute(sql, params or {})
        rows = cur.fetchall()
    return [jsonable(r) for r in rows], render_sql(sql, params)


def fetch_one(sql: str, params: dict | None = None, dsn: str | None = None):
    with connect(dsn) as conn, conn.cursor() as cur:
        cur.execute(sql, params or {})
        row = cur.fetchone()
    return jsonable(row) if row else None