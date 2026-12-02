-- F1-TPUR physical schema (PostgreSQL 16)
-- 12 core tables + 1 materialized view + 1 ranking view
DROP SCHEMA IF EXISTS f1 CASCADE;
CREATE SCHEMA f1;
SET search_path TO f1, public;

-- 1. constructor
CREATE TABLE f1.constructor (
    constructor_id  serial PRIMARY KEY,
    name            text NOT NULL UNIQUE,
    pu_manufacturer text NOT NULL,
    nationality     text
);
COMMENT ON TABLE f1.constructor IS '车队及其动力单元厂商';

-- 2. driver
CREATE TABLE f1.driver (
    driver_id      serial PRIMARY KEY,
    code           char(3) NOT NULL UNIQUE,
    first_name     text NOT NULL,
    last_name      text NOT NULL,
    number         smallint NOT NULL UNIQUE,
    nationality    text,
    constructor_id int NOT NULL REFERENCES f1.constructor(constructor_id)
);
COMMENT ON TABLE f1.driver IS '车手';

-- 3. circuit
CREATE TABLE f1.circuit (
    circuit_id        serial PRIMARY KEY,
    name              text NOT NULL UNIQUE,
    country           text NOT NULL,
    length_m          int NOT NULL CHECK (length_m > 0),
    turns             smallint NOT NULL,
    lap_record_ms     int,
    lap_record_holder text
);
COMMENT ON TABLE f1.circuit IS '赛道';

-- 4. race_event
CREATE TABLE f1.race_event (
    race_id    serial PRIMARY KEY,
    season     smallint NOT NULL,
    round      smallint NOT NULL,
    name       text NOT NULL,
    race_date  date NOT NULL,
    laps       smallint NOT NULL,
    circuit_id int NOT NULL REFERENCES f1.circuit(circuit_id),
    UNIQUE (season, round)
);
COMMENT ON TABLE f1.race_event IS '分站';

-- 5. session (weather folded in, safety-car windows as JSONB)
CREATE TABLE f1.session (
    session_id   int PRIMARY KEY,
    session_type char(1) NOT NULL CHECK (session_type IN ('FP','Q','R')),
    start_time   timestamptz NOT NULL,
    end_time     timestamptz,
    air_temp     numeric(4,1),
    track_temp   numeric(4,1),
    rainfall     boolean NOT NULL DEFAULT false,
    wind_speed   numeric(4,1),
    race_id      int NOT NULL REFERENCES f1.race_event(race_id),
    openf1_key   bigint UNIQUE,
    sc_windows   jsonb NOT NULL DEFAULT '[]'::jsonb
);
COMMENT ON TABLE f1.session IS '场次；天气并入本表，安全车/VSC 窗口以 JSONB 记录';

-- 6. lap
CREATE TABLE f1.lap (
    lap_id       bigserial PRIMARY KEY,
    lap_number   smallint NOT NULL CHECK (lap_number > 0),
    lap_time_ms  int CHECK (lap_time_ms > 0),
    compound     text,
    tyre_age     smallint,
    pit_in       boolean NOT NULL DEFAULT false,
    pit_out      boolean NOT NULL DEFAULT false,
    position     smallint,
    lap_start_ts timestamptz,
    lap_end_ts   timestamptz,
    session_id   int NOT NULL REFERENCES f1.session(session_id),
    driver_id    int NOT NULL REFERENCES f1.driver(driver_id),
    UNIQUE (session_id, driver_id, lap_number)
);
COMMENT ON TABLE f1.lap IS '单圈成绩（正赛 + 排位赛）';

-- 7. sector_time
CREATE TABLE f1.sector_time (
    lap_id         bigint NOT NULL REFERENCES f1.lap(lap_id) ON DELETE CASCADE,
    sector_no      smallint NOT NULL CHECK (sector_no IN (1,2,3)),
    sector_time_ms int NOT NULL CHECK (sector_time_ms > 0),
    speed_trap     smallint,
    PRIMARY KEY (lap_id, sector_no)
);
COMMENT ON TABLE f1.sector_time IS 'S1/S2/S3 分段计时';

-- 8. pit_stop
CREATE TABLE f1.pit_stop (
    pit_id        bigserial PRIMARY KEY,
    lap_number    smallint NOT NULL,
    duration_ms   int,
    stationary_ms int,
    session_id    int NOT NULL REFERENCES f1.session(session_id),
    driver_id     int NOT NULL REFERENCES f1.driver(driver_id)
);
COMMENT ON TABLE f1.pit_stop IS '进站记录';

-- 9. telemetry_aligned: 5 Hz hot layer, LIST partitioned by session_id
CREATE TABLE f1.telemetry_aligned (
    session_id int NOT NULL,
    driver_id  int NOT NULL REFERENCES f1.driver(driver_id),
    ts         timestamptz NOT NULL,
    speed      smallint NOT NULL,
    rpm        smallint NOT NULL,
    n_gear     smallint NOT NULL,
    throttle   smallint NOT NULL,
    brake      boolean NOT NULL,
    drs        smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, driver_id, ts)
) PARTITION BY LIST (session_id);

CREATE TABLE f1.telemetry_aligned_p1 PARTITION OF f1.telemetry_aligned FOR VALUES IN (1);
CREATE TABLE f1.telemetry_aligned_p2 PARTITION OF f1.telemetry_aligned FOR VALUES IN (2);
CREATE TABLE f1.telemetry_aligned_p3 PARTITION OF f1.telemetry_aligned FOR VALUES IN (3);
COMMENT ON TABLE f1.telemetry_aligned IS '5 Hz 对齐热表（按分站 LIST 分区）';

-- 10. telemetry_archive: 0.2 Hz (5 s) aggregate
CREATE TABLE f1.telemetry_archive (
    session_id   int NOT NULL REFERENCES f1.session(session_id),
    driver_id    int NOT NULL REFERENCES f1.driver(driver_id),
    ts_5s        timestamptz NOT NULL,
    avg_speed    numeric(6,2) NOT NULL,
    max_speed    smallint NOT NULL,
    avg_rpm      numeric(7,2) NOT NULL,
    gear_mode    smallint NOT NULL,
    avg_throttle numeric(5,2) NOT NULL,
    brake_ratio  numeric(4,3) NOT NULL,
    PRIMARY KEY (session_id, driver_id, ts_5s)
);
COMMENT ON TABLE f1.telemetry_archive IS '0.2 Hz 归档层（每 25 个 5 Hz 采样聚合）';

-- 11. pu_component_usage
CREATE TABLE f1.pu_component_usage (
    usage_id       bigserial PRIMARY KEY,
    component_type text NOT NULL CHECK (component_type IN ('ICE','TC','MGU-K','MGU-H','ES','CE')),
    unit_no        smallint NOT NULL CHECK (unit_no BETWEEN 1 AND 8),
    install_date   date NOT NULL,
    odometer_km    numeric(8,1) NOT NULL DEFAULT 0,
    driver_id      int NOT NULL REFERENCES f1.driver(driver_id),
    race_id        int NOT NULL REFERENCES f1.race_event(race_id),
    note           text,
    UNIQUE (driver_id, component_type, unit_no)
);
COMMENT ON TABLE f1.pu_component_usage IS '动力单元部件使用台账（唯一约束防重复登记）';

-- 12. pu_failure_event
CREATE TABLE f1.pu_failure_event (
    failure_id    bigserial PRIMARY KEY,
    component_type text NOT NULL CHECK (component_type IN ('ICE','TC','MGU-K','MGU-H','ES','CE')),
    failure_mode  text NOT NULL,
    lap_number    smallint,
    retired       boolean NOT NULL DEFAULT false,
    grid_penalty  smallint NOT NULL DEFAULT 0 CHECK (grid_penalty >= 0),
    driver_id     int NOT NULL REFERENCES f1.driver(driver_id),
    race_id       int NOT NULL REFERENCES f1.race_event(race_id),
    session_id    int REFERENCES f1.session(session_id),
    occurred_at   timestamptz,
    note          text
);
COMMENT ON TABLE f1.pu_failure_event IS '部件故障、退赛与罚退事件（触发器自动写入超额罚退）';

-- ---------- indexes ----------
CREATE INDEX idx_lap_session_driver ON f1.lap(session_id, driver_id, lap_number);
CREATE INDEX idx_lap_session_time   ON f1.lap(session_id, lap_time_ms);
CREATE INDEX idx_sector_lap        ON f1.sector_time(lap_id) INCLUDE (sector_time_ms, speed_trap);
CREATE INDEX idx_pit_session_driver ON f1.pit_stop(session_id, driver_id);

-- 5 Hz: BRIN for append-only time range + covering B-tree for driver windows
CREATE INDEX idx_tel_ts_brin ON f1.telemetry_aligned USING brin (ts) WITH (pages_per_range = 32);
CREATE INDEX idx_tel_cover   ON f1.telemetry_aligned (session_id, driver_id, ts)
    INCLUDE (speed, rpm, n_gear, throttle, brake, drs);

-- archive: covering index enables Index Only Scan for Q3/Q7
CREATE INDEX idx_archive_cover ON f1.telemetry_archive (session_id, driver_id, ts_5s)
    INCLUDE (avg_speed, max_speed, avg_rpm, gear_mode, avg_throttle, brake_ratio);
CREATE INDEX idx_archive_ts_brin ON f1.telemetry_archive USING brin (ts_5s) WITH (pages_per_range = 32);

CREATE INDEX idx_usage_driver ON f1.pu_component_usage(driver_id, component_type);
CREATE INDEX idx_failure_driver ON f1.pu_failure_event(driver_id, race_id);
CREATE INDEX idx_failure_penalty ON f1.pu_failure_event(grid_penalty) WHERE grid_penalty > 0;

-- ---------- trigger: quota -> automatic grid penalty ----------
CREATE OR REPLACE FUNCTION f1.fn_pu_quota_penalty() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_quota   int;
    v_penalty int;
BEGIN
    v_quota := CASE NEW.component_type
        WHEN 'ICE'   THEN 4
        WHEN 'TC'    THEN 4
        WHEN 'MGU-K' THEN 4
        WHEN 'MGU-H' THEN 4
        WHEN 'ES'    THEN 2
        WHEN 'CE'    THEN 2
    END;
    IF NEW.unit_no > v_quota THEN
        v_penalty := CASE WHEN NEW.unit_no = v_quota + 1 THEN 10 ELSE 5 END;
        INSERT INTO f1.pu_failure_event
            (component_type, failure_mode, lap_number, retired, grid_penalty,
             driver_id, race_id, session_id, occurred_at, note)
        VALUES
            (NEW.component_type, '配额超额更换', NULL, false, v_penalty,
             NEW.driver_id, NEW.race_id, NULL, now()::timestamptz,
             format('第 %s 台 %s 超出年度配额 %s 台，自动生成 %s 位罚退',
                    NEW.unit_no, NEW.component_type, v_quota, v_penalty));
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_pu_quota
AFTER INSERT ON f1.pu_component_usage
FOR EACH ROW EXECUTE FUNCTION f1.fn_pu_quota_penalty();

-- ---------- materialized view + ranking view ----------
CREATE MATERIALIZED VIEW f1.mv_pu_reliability AS
WITH usage AS (
    SELECT c.constructor_id, c.name AS constructor, c.pu_manufacturer,
           count(*)                                        AS component_changes,
           count(*) FILTER (WHERE u.component_type = 'ICE') AS ice_changes,
           count(DISTINCT u.driver_id)                     AS drivers
    FROM f1.pu_component_usage u
    JOIN f1.driver d      ON d.driver_id = u.driver_id
    JOIN f1.constructor c ON c.constructor_id = d.constructor_id
    GROUP BY c.constructor_id, c.name, c.pu_manufacturer
), fail AS (
    SELECT c.constructor_id,
           count(*) FILTER (WHERE f.failure_mode <> '配额超额更换')      AS failures,
           count(*) FILTER (WHERE f.retired)                            AS retirements,
           coalesce(sum(f.grid_penalty) FILTER (WHERE f.grid_penalty > 0), 0) AS grid_penalties
    FROM f1.pu_failure_event f
    JOIN f1.driver d      ON d.driver_id = f.driver_id
    JOIN f1.constructor c ON c.constructor_id = d.constructor_id
    GROUP BY c.constructor_id
)
SELECT u.constructor_id, u.constructor, u.pu_manufacturer, u.component_changes, u.ice_changes, u.drivers,
       coalesce(f.failures, 0)      AS failures,
       coalesce(f.retirements, 0)   AS retirements,
       coalesce(f.grid_penalties, 0) AS grid_penalties,
       round((100 - 4 * coalesce(f.failures, 0) - 2 * coalesce(f.grid_penalties, 0))::numeric, 1) AS reliability_score
FROM usage u
LEFT JOIN fail f USING (constructor_id)
WITH NO DATA;

CREATE UNIQUE INDEX idx_mv_pu_constructor ON f1.mv_pu_reliability(constructor_id);

CREATE VIEW f1.v_pu_ranking AS
SELECT rank() OVER (ORDER BY reliability_score DESC, failures ASC, component_changes ASC) AS rank,
       constructor, pu_manufacturer, component_changes, ice_changes, drivers,
       failures, retirements, grid_penalties, reliability_score
FROM f1.mv_pu_reliability;

-- convenience view for the help page / M3
CREATE VIEW f1.v_lap_sector AS
SELECT l.session_id, l.driver_id, d.code, l.lap_number, l.lap_time_ms,
       s1.sector_time_ms AS s1_ms, s2.sector_time_ms AS s2_ms, s3.sector_time_ms AS s3_ms
FROM f1.lap l
JOIN f1.driver d ON d.driver_id = l.driver_id
LEFT JOIN f1.sector_time s1 ON s1.lap_id = l.lap_id AND s1.sector_no = 1
LEFT JOIN f1.sector_time s2 ON s2.lap_id = l.lap_id AND s2.sector_no = 2
LEFT JOIN f1.sector_time s3 ON s3.lap_id = l.lap_id AND s3.sector_no = 3;
