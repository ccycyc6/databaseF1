-- Clean the live-demo artefacts inserted during rehearsal.
-- Keeps the curated ledger (including VER's 4 legal ICE units) intact.
DELETE FROM f1.pu_failure_event
WHERE failure_mode = '配额超额更换' AND note LIKE '%超出年度配额%';
DELETE FROM f1.pu_component_usage WHERE unit_no >= 5;
REFRESH MATERIALIZED VIEW f1.mv_pu_reliability;
SELECT 'reset done' AS status;
