"""Q1-Q8 SQL, exactly as shown in the web UI / psql demo."""

Q1 = """
WITH bounds AS (
    SELECT min(lap_start_ts) AS t0, max(lap_end_ts) AS t1
    FROM f1.lap
    WHERE session_id = %(session_id)s
      AND driver_id = %(driver_id)s
      AND lap_number BETWEEN %(lap_from)s AND %(lap_to)s
)
SELECT round(avg(t.speed)::numeric, 1)                                    AS avg_speed_kmh,
       max(t.rpm)                                                         AS max_rpm,
       round((count(*) FILTER (WHERE t.drs >= 10) * 0.2)::numeric, 1)     AS drs_open_s,
       count(*)                                                           AS samples,
       b.t0 AS window_start, b.t1 AS window_end
FROM f1.telemetry_aligned t
CROSS JOIN bounds b
WHERE t.session_id = %(session_id)s
  AND t.driver_id = %(driver_id)s
  AND t.ts >= b.t0 AND t.ts < b.t1
GROUP BY b.t0, b.t1
"""

Q1_SERIES = """
WITH bounds AS (
    SELECT min(lap_start_ts) AS t0, max(lap_end_ts) AS t1
    FROM f1.lap
    WHERE session_id = %(session_id)s
      AND driver_id = %(driver_id)s
      AND lap_number BETWEEN %(lap_from)s AND %(lap_to)s
)
SELECT t.ts, t.speed, t.rpm, t.n_gear, t.throttle, t.brake, t.drs,
       extract(epoch FROM t.ts) AS epoch
FROM f1.telemetry_aligned t
CROSS JOIN bounds b
WHERE t.session_id = %(session_id)s
  AND t.driver_id = %(driver_id)s
  AND t.ts >= b.t0 AND t.ts < b.t1
ORDER BY t.ts
LIMIT 5000
"""

Q2 = """
WITH ranked AS (
    SELECT l.driver_id, l.lap_number, l.lap_time_ms,
           s1.sector_time_ms AS s1,
           s2.sector_time_ms AS s2,
           s3.sector_time_ms AS s3,
           rank() OVER (PARTITION BY l.driver_id ORDER BY l.lap_time_ms) AS rn
    FROM f1.lap l
    LEFT JOIN f1.sector_time s1 ON s1.lap_id = l.lap_id AND s1.sector_no = 1
    LEFT JOIN f1.sector_time s2 ON s2.lap_id = l.lap_id AND s2.sector_no = 2
    LEFT JOIN f1.sector_time s3 ON s3.lap_id = l.lap_id AND s3.sector_no = 3
    WHERE l.session_id = %(session_id)s
      AND l.lap_time_ms IS NOT NULL
      AND NOT l.pit_out AND NOT l.pit_in
),
best AS (
    SELECT DISTINCT ON (driver_id) *
    FROM ranked
    WHERE rn = 1
    ORDER BY driver_id, lap_number
),
base AS (
    SELECT min(s1) AS b1, min(s2) AS b2, min(s3) AS b3 FROM best
),
loss AS (
    SELECT b.driver_id, d.code, b.lap_time_ms, b.s1, b.s2, b.s3,
           round(100.0 * (b.s1 - base.b1) / base.b1, 2) AS loss1,
           round(100.0 * (b.s2 - base.b2) / base.b2, 2) AS loss2,
           round(100.0 * (b.s3 - base.b3) / base.b3, 2) AS loss3
    FROM best b CROSS JOIN base
    JOIN f1.driver d USING (driver_id)
)
SELECT code,
       round(lap_time_ms / 1000.0, 3) AS best_lap_s,
       s1, s2, s3, loss1, loss2, loss3,
       greatest(loss1, loss2, loss3) AS max_loss_pct,
       CASE greatest(loss1, loss2, loss3)
            WHEN loss1 THEN 'S1' WHEN loss2 THEN 'S2' ELSE 'S3' END AS worst_sector
FROM loss
ORDER BY lap_time_ms
"""

Q3 = """
SELECT to_char(ts_5s AT TIME ZONE 'UTC', 'HH24:MI:SS') AS t,
       avg_speed, max_speed, avg_rpm, gear_mode, avg_throttle,
       round(brake_ratio * 100, 1) AS brake_pct
FROM f1.telemetry_archive
WHERE session_id = %(session_id)s
  AND driver_id = %(driver_id)s
ORDER BY ts_5s
LIMIT 2000
"""

Q4 = """
SELECT rank, constructor, pu_manufacturer, component_changes, ice_changes,
       failures, retirements, grid_penalties, reliability_score
FROM f1.v_pu_ranking
ORDER BY rank
"""

Q5 = """
SELECT %(phase)s AS phase,
       round(avg(t.speed)::numeric, 1)                              AS avg_speed,
       round(avg(t.throttle)::numeric, 1)                           AS avg_throttle,
       round((avg(CASE WHEN t.brake THEN 1.0 ELSE 0.0 END) * 100)::numeric, 1) AS brake_pct,
       count(*)                                                     AS samples
FROM f1.telemetry_aligned t
WHERE t.session_id = %(session_id)s
  AND t.driver_id = %(driver_id)s
  AND t.ts >= %(t0)s AND t.ts < %(t1)s
"""

Q6 = """
WITH clean AS (
    SELECT l.driver_id, l.session_id, l.lap_time_ms
    FROM f1.lap l
    WHERE l.session_id IN (1, 2, 3)
      AND l.lap_number > 1
      AND l.lap_time_ms IS NOT NULL
      AND NOT l.pit_in AND NOT l.pit_out
      AND l.lap_time_ms <= (
          SELECT percentile_cont(0.90) WITHIN GROUP (ORDER BY l2.lap_time_ms)
          FROM f1.lap l2
          WHERE l2.session_id = l.session_id AND l2.driver_id = l.driver_id
            AND l2.lap_time_ms IS NOT NULL
      )
      AND NOT EXISTS (
          SELECT 1
          FROM f1.session s CROSS JOIN LATERAL jsonb_array_elements(s.sc_windows) w
          WHERE s.session_id = l.session_id
            AND l.lap_start_ts < COALESCE((w->>'end')::timestamptz, l.lap_end_ts)
            AND l.lap_end_ts > (w->>'start')::timestamptz
      )
), per_race AS (
    SELECT driver_id, session_id,
           stddev_samp(lap_time_ms) AS sd,
           avg(lap_time_ms)         AS mean_ms,
           count(*)                 AS n
    FROM clean
    GROUP BY driver_id, session_id
    HAVING count(*) >= 12
)
SELECT d.code,
       sum(p.n)                                      AS laps,
       count(*)                                      AS races,
       round(avg(p.sd)::numeric, 1)                  AS stddev_ms,
       round(avg(p.mean_ms)::numeric, 1)             AS avg_ms,
       round((avg(p.sd) / nullif(avg(p.mean_ms), 0) * 100)::numeric, 2) AS cv_pct
FROM per_race p
JOIN f1.driver d USING (driver_id)
GROUP BY d.driver_id, d.code
HAVING count(*) = 3 AND sum(p.n) >= 40
ORDER BY cv_pct ASC
LIMIT 5
"""

Q7_ARCHIVE = """
SELECT ts_5s, avg_speed, gear_mode, avg_throttle
FROM f1.telemetry_archive
WHERE session_id = %(session_id)s
  AND driver_id = %(driver_id)s
  AND ts_5s >= %(t0)s AND ts_5s < %(t1)s
ORDER BY ts_5s
"""

Q7_5HZ = """
SELECT ts, speed, n_gear, throttle
FROM f1.telemetry_aligned
WHERE session_id = %(session_id)s
  AND driver_id = %(driver_id)s
  AND ts >= %(t0)s AND ts < %(t1)s
ORDER BY ts
"""

Q7_INDEXED = """
SELECT ts, speed, n_gear, throttle
FROM f1.telemetry_aligned
WHERE session_id = %(session_id)s
  AND driver_id = %(driver_id)s
  AND ts >= %(t0)s AND ts < %(t1)s
ORDER BY ts
"""

PU_USAGE_INSERT = """
INSERT INTO f1.pu_component_usage
    (component_type, unit_no, install_date, odometer_km, driver_id, race_id, note)
VALUES
    (%(component_type)s, %(unit_no)s, %(install_date)s, %(odometer_km)s,
     %(driver_id)s, %(race_id)s, %(note)s)
RETURNING usage_id, component_type, unit_no, install_date, odometer_km, driver_id, race_id
"""

PU_PENALTIES = """
SELECT failure_id, component_type, failure_mode, grid_penalty, driver_id, race_id, occurred_at, note
FROM f1.pu_failure_event
WHERE driver_id = %(driver_id)s AND grid_penalty > 0
ORDER BY failure_id DESC
LIMIT 5
"""