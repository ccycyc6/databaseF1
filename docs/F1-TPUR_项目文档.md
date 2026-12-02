# F1‑TPUR 项目文档 v2.1（工程聚焦版）

> 课程：数据库系统 · 单人项目 · 姓名：蔡成易 · 学号：SUAT24000148 · 专业：算力微电子
> 数据库：PostgreSQL 16（本机 D:\postgreSQL）· 后端：FastAPI · 前端：ECharts 5（无 Node 构建）
> 赛季口径：**2025**（巴林 Round 4、日本 Round 3、西班牙 Round 9）· 罚退口径：**第 5 台 ICE 触发 10 位罚退**

---

## 0. 版本说明：相对《选题梗概》的调整

| 项目 | 梗概 v1 | 本机适配 v2.1 | 原因 |
|---|---|---|---|
| 赛季 | 2024 | **2025** | 已录制 2025 西班牙站车载视频，OpenF1 2025 数据完整 |
| 分站 | 巴林 / 西班牙 / 日本 | 同左，按 2025 轮次重排 | Round 3/4/9，规则与 2024 一致 |
| 罚退 | 第 4 台 ICE | **第 5 台 ICE = 10 位** | FIA 2025 配额：ICE 4 台 |
| 前端 | React + Vite | **原生 HTML/CSS/JS + ECharts** | 本机无 Node 环境，且需断网 |
| 部署 | Docker Compose | **Windows 服务 + uvicorn** | 本机无 Docker |
| 数据源 | FastF1 + OpenF1 + Jolpica + FIA | **OpenF1 为主 + 本地规则台账** | 单源快照更稳定；圈速/分段/遥测均为真实数据 |
| 遥测规模 | 3 站 × 10 车手 | 同左，实际行数以 ETL 报告为准 | 按真实圈数校准；西班牙为前 8 + ANT + VER |
| 展示路线 | 6 模块 | **3 工作台 + 3 段式故障案例** | 去 AI 化、工程聚焦 |

> PU 台账说明：OpenF1 不提供 FIA 部件使用台账，本项目的 `pu_component_usage` / `pu_failure_event` 是按 2025 配额规则构建的**演示台账**；其中西班牙站 ANT 机油压力故障、巴林站 SAI 退赛取自真实比赛结果。遥测、圈速、分段、进站、位置均为 OpenF1 真实数据。

---

## 1. 选题背景与真实问题

F1 赛车每秒产生数十路遥测通道（车速、转速、档位、油门、刹车、DRS）。公开数据源采样率不一致：FastF1 约 4 Hz、OpenF1 约 3.7 Hz，时间戳无法直接对齐，跨源对比会产生系统性偏差。

与此同时，动力单元（PU）六大部件——ICE、TC、MGU‑K、MGU‑H、ES、CE——受严格年度配额约束，超额更换触发发车位罚退。可靠性直接决定比赛成绩，但公开资源只有零散 API 与静态表格，缺少统一时基、可查询、可复现的数据库实现。

本课题的切入点：**把多源、异构采样率的遥测统一到一个 5 Hz 栅格，用关系数据库同时承载“高频时序查询”和“强一致的配额罚单”。**

## 2. 目标用户与场景

| 用户 | 场景 | 对应模块 |
|---|---|---|
| 赛事策略工程师（核心） | 排位赛后对比最快圈 S1/S2/S3，定位损失分段；查某圈速度-转速曲线 | 赛事复盘 |
| 体育数据记者（核心） | 统计各 PU 厂商部件更换、故障与罚退排名，生成“谁的 PU 最可靠” | 动力单元 |
| 可靠性研究者（延伸） | 用 0.2 Hz 归档层做长周期趋势与故障率分析 | SQL 实验台 |

## 3. 数据源、抓取与规模

### 3.1 数据源清单

| 数据 | OpenF1 endpoint | 粒度 | 用途 |
|---|---|---|---|
| 场次 / 赛道 | `/sessions` | 每场 1 条 | session、race_event、circuit |
| 车手 / 车队 | `/drivers` | 每人 1 条 | driver、constructor |
| 圈速 / 分段 | `/laps` | 每圈 1 条 + S1/S2/S3 | lap、sector_time |
| 进站 | `/pit` | 每次 1 条 | pit_stop |
| 遥测 | `/car_data` | ≈3.7 Hz | telemetry_aligned / archive |
| 位置 | `/position` | 名次变化 | lap.position |
| 天气 | `/weather` | 约 1 分钟 | session 天气列 |
| 赛控 | `/race_control` | 事件 | session.sc_windows（SC/VSC） |
| 结果 | `/session_result` | 每人 1 条 | 发车/完赛/退赛 |

### 3.2 抓取与固化

`etl/fetch_openf1.py` 以 0.9 s 间隔 + 429 退避抓取，原始 JSON 转为 Parquet，写入 `data/raw/session_<key>/*.parquet`。全部完成后生成：

- `data/raw/manifest.json`：每个文件的 SHA‑256、字节数、行数、抓取时间；
- `data/raw/manifest.csv`：便于 Excel 查看；
- `data/raw/telemetry_drivers.json`：每站正赛 10 名遥测车手；西班牙站为前 8 名 + ANT #12 + VER #1（同时保留硬故障与连锁反应案例）。

运行时不再依赖在线接口；现场断网也能用本地快照重建。

### 3.3 实际入库规模

以 `data/processed/etl_report.json` 为准：

| 表 | 行数 |
|---|---|
| telemetry_aligned（5 Hz） | **731,957** |
| telemetry_archive（0.2 Hz） | **29,864** |
| lap（正赛 + 排位） | **4,100** |
| sector_time | **12,027** |
| pit_stop | **117** |
| pu_component_usage | **180** |
| pu_failure_event | **35** |
| 核心事实表合计（不含 42 条维度） | **778,281** |

插值留出验证：speed RMSE 均值 **3.01 km/h**，rpm RMSE 均值 **292.6**。

## 4. 需求分析

### 4.1 Q1–Q8

| 编号 | 用户问题 | 知识点 |
|---|---|---|
| Q1 | 某车手第 30–35 圈平均车速、最高转速、DRS 时长 | 时间范围、复合索引、时序聚合 |
| Q2 | 排位赛各车手最快圈分段损失 | 多表连接、GROUP BY、RANK() OVER |
| Q3 | 指定赛道 5 秒粒度速度曲线 | 预聚合、物化思想、归档层 |
| Q4 | 各 PU 厂商更换/故障/罚退排名 | 多表连接、聚合、物化视图 |
| Q5 | 安全车前/中/后油门与刹车 | 时间窗口、BETWEEN |
| Q6 | 三站圈时最稳定的 5 名车手 | STDDEV、HAVING、子查询 |
| Q7 | 归档层 5 秒曲线 + 索引前后计划 | 分区裁剪、覆盖索引、EXPLAIN |
| Q8 | 录入第 5 台 ICE 自动罚退 | 事务 ACID、触发器、唯一约束 |

### 4.2 功能模块

按 f1_tpur_ai 收敛为 3 个工作台 + 1 个次级入口：

- 赛事复盘（/race；/ 兼容）：M2 遥测 + M3 分段，Q1/Q2/Q5/Q6；
- 动力单元（/pu）：M4 + Q8，Q4/Q8；
- SQL 实验台（/lab）：M5，Q1/Q3/Q7 + 权衡曲线；
- 架构与图纸（/architecture）：M1 manifest、M6 数据字典/ER/权限。

全站底部固定 PostgreSQL 状态条；API 返回 _db_meta 驱动 plan_node / exec_ms / Buffers / Rows。

### 4.3 非功能需求

- 常用检索 Q1/Q2/Q7 P95 < 2 s；归档层 < 500 ms；全量 ETL < 30 min；单次返回 ≤ 20 万行。
- 读写账号分离；参数化查询；最小权限；慢查询日志。
- 每日全量 + 每小时增量备份；RPO ≤ 24 h、RTO ≤ 4 h。
- DDL 版本化（schema.sql + 可迁移到 Alembic）；统一命名；README + 数据字典 + 帮助页。

## 5. 概念设计

### 5.1 12 个实体

基础信息：constructor、driver、circuit、race_event、session（5）
比赛成绩：lap、sector_time、pit_stop（3）
遥测：telemetry_aligned、telemetry_archive（2）
引擎：pu_component_usage、pu_failure_event（2）

### 5.2 主要联系

- constructor 1:N driver；circuit 1:N race_event；race_event 1:N session。
- session 1:N lap；driver 1:N lap；lap 1:N sector_time。
- (session, driver) 1:N pit_stop、telemetry_aligned。
- telemetry_aligned 25:1 聚合为 telemetry_archive（派生）。
- driver 1:N pu_component_usage、pu_failure_event；race_event 亦为 1:N。

完整 ER 图见网页 `/architecture` 与 `app/help_data.json`。

## 6. 逻辑设计

### 6.1 12 张表

1. **constructor**：constructor_id、name、pu_manufacturer、nationality。
2. **driver**：driver_id、code、first/last name、number、nationality、constructor_id。
3. **circuit**：circuit_id、name、country、length_m、turns、lap_record_ms。
4. **race_event**：race_id、season、round、name、race_date、laps、circuit_id。
5. **session**：session_id、session_type、start/end、air/track temp、rainfall、wind、race_id、sc_windows。
6. **lap**：lap_id、lap_number、lap_time_ms、compound、tyre_age、pit_in/out、position、lap_start_ts、lap_end_ts、session_id、driver_id。
7. **sector_time**：(lap_id, sector_no) PK、sector_time_ms、speed_trap。
8. **pit_stop**：pit_id、lap_number、duration_ms、stationary_ms、session_id、driver_id。
9. **telemetry_aligned**：(session_id, driver_id, ts) PK、speed、rpm、n_gear、throttle、brake、drs。
10. **telemetry_archive**：(session_id, driver_id, ts_5s) PK、avg_speed、max_speed、avg_rpm、gear_mode、avg_throttle、brake_ratio。
11. **pu_component_usage**：usage_id、component_type、unit_no、install_date、odometer_km、driver_id、race_id；UNIQUE(driver, type, unit)。
12. **pu_failure_event**：failure_id、component_type、failure_mode、lap_number、retired、grid_penalty、driver_id、race_id、session_id。

### 6.2 3NF 论证

- 每张表有单一主键（复合主键仅 sector_time / telemetry）。
- 非主属性完全依赖主键：例如 telemetry 的 speed 依赖完整 (session, driver, ts)，不存在部分依赖。
- 不存在传递依赖：车队 → PU 厂商只保留在 constructor；driver 只存 constructor_id；session 的天气是同场次事实，直接并入 session，不再拆出 weather 表造成 1:1 传递。

### 6.3 完整性约束

- 主键、外键、CHECK（圈速/分段 > 0、unit_no 1..8、component_type 6 类）。
- UNIQUE(driver_id, component_type, unit_no) 防止重复登记。
- 触发器保证超额更换必写罚退事件。
- 角色权限在数据库层隔离读写。

## 7. 物理设计

### 7.1 三级存储

| 层 | 载体 | 粒度 | 作用 |
|---|---|---|---|
| 原始层 | 本地 Parquet | ≈3.7 Hz | 冷归档、可追溯，不占表空间 |
| 对齐层 | telemetry_aligned | 5 Hz | 热数据，高频检索 |
| 归档层 | telemetry_archive | 0.2 Hz | 冷数据，长周期趋势 |

### 7.2 分区与索引

- `PARTITION BY LIST (session_id)`，p1/p2/p3 对应巴林/日本/西班牙正赛；Q1/Q5/Q7 查询只扫单分区。
- `BRIN(ts)`：时间列单调追加，BRIN 体积小、写入友好。
- 覆盖索引 `(session_id, driver_id, ts) INCLUDE (speed, rpm, n_gear, throttle, brake, drs)` → Index Only Scan。
- 归档层覆盖索引 `(session_id, driver_id, ts_5s) INCLUDE (...)`；Q3/Q7 直接走索引。
- 圈速/分段/进站的小表索引用于 Q2/Q6。

### 7.3 触发器、物化视图、角色

- `fn_pu_quota_penalty()`：AFTER INSERT，unit_no > quota 时写 `pu_failure_event`；首次超额 +10 位，其后 +5 位。
- `mv_pu_reliability`：按厂商聚合更换/故障/退赛/罚退，计算 reliability_score = 100 − 4×failures − 2×penalties；`v_pu_ranking` 用 rank() 排名。
- `f1_app` 读写；`f1_ro` 只读；`postgres` 仅运维。

### 7.4 容量

数据库总大小约 140 MB；5 Hz 表约 122 MB，归档层约 6.8 MB。

## 8. 数据接入与时基对齐（M1）

### 8.1 管线

1. 抓取 → Parquet + SHA‑256。
2. 清洗：时间戳统一 UTC、单位归一、圈边界。
3. 对齐：逐圈构造 0.2 s 网格；连续量 `np.interp`，离散量 forward-fill。
4. 归档：每 25 个点聚合 avg/max/mode/ratio。
5. COPY 入库；ANALYZE；REFRESH MV。

### 8.2 对齐方法

| 通道 | 类型 | 方法 | 理由 |
|---|---|---|---|
| speed | 连续 | 线性插值 | 0–380 km/h 连续变化 |
| rpm | 连续 | 线性插值 | 0–15000 rpm 连续变化 |
| throttle | 连续（0–100） | 线性插值 | 踏板行程近似连续 |
| n_gear | 离散 | 保持前值 | 避免 5.5 档 |
| brake | 布尔 | 保持前值 | 避免 0.37 刹车 |
| drs | 离散状态 | 保持前值 | 状态机 |

### 8.3 误差评估

随机留出 10% 原始采样点，仅用其余 90% 插值到留出时刻，计算 speed / rpm 的 RMSE。逐车逐站结果写入 `data/processed/alignment_report.csv`，数据报告与架构页展示。该指标衡量的是“插值对原始点的还原能力”，不宣称上采样增加真实精度。

### 8.4 边界处理

- 从第 2 圈开始（剔除发车编队/第一圈混乱）。
- 剔除进站圈（pit_in / pit_out）。
- 保留安全车/VSC 窗口，供 Q5 分析；因此 5 Hz 行数高于梗概估算的 51 万（设计目标 55 万），实际约 73.2 万。

## 9. 系统实现

### 9.1 技术栈

PostgreSQL 16 + Python 3.12 + psycopg 3 + FastAPI + ECharts 5 + 原生 HTML/CSS/JS。无 Docker、无 Node 构建，单机离线可演示。

### 9.2 页面

| 路由 | 内容 |
|---|---|
| `/race`（`/` 同页） | 赛事复盘：左侧视频；右侧 HUD + 遥测 / 排位 / 安全车 tab，单页不滚动 |
| `/pu` | 动力单元：Q8 录入 + f1_ro 只读 SQL 终端（Q4 排名 / 部件台账 / 故障罚退） |
| `/lab` | SQL 实验台：Q1/Q3/Q7、索引开关、EXPLAIN、权衡曲线 |
| `/architecture` | ER 图、12 表字典、manifest、MV 刷新、角色 |

### 9.3 三段案例同步

演示路线：默认 ① 硬故障（自动播放 10 秒）→ 顶部 01/02/03 切换 → 右侧 Q1/Q2/Q5 tab → `故障 → 动力单元` → `SQL 实验台`（底部 PG 状态条下钻）→ Q7/权衡曲线。日本站作为无退赛对照组服务 Q2/Q6。

### 9.4 视频同步

三段均为 1920×1080 F1 TV 车载，配置在 `app/video_cases.json`：

| 案例 | 文件 | 时长 | 数据窗口 | 对齐 |
|---|---|---|---|---|
| ① 硬故障 ANT | `spain_antonelli_oil.mp4` | 15.00 s | 2025-06-01 14:16:36.5Z 起 | 速度 300→0，尾部补到停车 |
| ② 软故障 RUS | `bahrain_russell_electronics.mp4` | 12.27 s | 2025-04-13 16:08:36.135Z 起 | 巴林 L38 遥测 |
| ③ 连锁 VER | `spain_ver_sc_restart.mp4` | 29.17 s | 2025-06-01 13:55:56.540Z 起 | 19.4 s 入弯锚点，-0.8 s 补偿 |

前端用 `requestVideoFrameCallback` 的 `mediaTime` 驱动 ECharts markLine 与 HUD；切案例时重新取数并重置游标。

## 10. 查询实现与优化

完整 SQL 见 `app/queries.py`，页面原样展示。以下为要点：

### Q1 时间范围聚合

`WITH bounds AS (SELECT min(lap_start_ts), max(lap_end_ts) ...)`，再对 telemetry_aligned 做 avg/max/FILTER。走覆盖索引 + 分区裁剪。

### Q2 分段损失

`rank() OVER (PARTITION BY driver_id ORDER BY lap_time_ms)` 取每车最快圈；再与全场最小 S1/S2/S3 比较，算百分比损失与最差分段。

### Q3 / Q7 归档层

查询 telemetry_archive 的 5 秒序列；覆盖索引支持 Index Only Scan。Q7 在事务内 `SET LOCAL enable_indexscan/onlyscan/bitmapscan = off` 强制顺序扫描，读 `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` 的 Buffers/rows/Execution Time。

### Q4 物化视图

`mv_pu_reliability` 预聚合厂商维度；写入后 REFRESH。避免每次看板都做多表连接。

### Q5 安全车窗口

session.sc_windows JSONB 存 [start, end]；对前 30 s / 中 / 后 30 s 三段做条件聚合。

### Q6 圈时稳定性

`stddev_samp(lap_time_ms)` + `HAVING count(*) >= 30`，取标准差最小的 5 人。

### Q8 事务与触发器

INSERT → AFTER INSERT 触发器写罚退 → 唯一约束拦截重复 → 事务回滚。网页用 409 展示数据库原始错误，证明不是前端假拦截。

## 11. 测试与验证

### 11.1 数据完整性

- 12 张表行数与 ETL 报告一致；外键无孤儿；分区覆盖 1/2/3。
- 圈速、分段、进站与 OpenF1 原始 JSON 抽样核对。
- 5 Hz 网格严格 0.2 s；归档 25:1。

### 11.2 SQL 测试

Q1–Q8 全部在网页复现；Q1/Q2/Q7 记录 P95；Q7 对比 index on/off 的 Buffers 与 rows。

### 11.3 ACID 与权限

- 正常插入第 5 台 ICE：usage +1、failure +1、MV 刷新。
- 重复插入：`duplicate key value violates unique constraint`，事务回滚。
- `f1_ro` DELETE：`permission denied`。
- 断网：停掉网络后刷新页面、跑 Q1/Q4/Q7，仍正常。

### 11.4 备份恢复

`scripts/backup.ps1` 生成 custom dump；演练 `createdb f1_tpur_restore` + `pg_restore`，记录 RTO。

## 12. 运维与可复现

- `manifest.json` 校验和；`scripts/build_all.ps1` 一键重建。
- 每日全量备份、每小时增量（课程环境用脚本模拟）。
- 慢查询日志：`log_min_duration_statement = 0`（演示临时开）。
- 演示前 `db/demo_reset.sql` 清理彩排插入的第 5 台 ICE。

## 13. 答辩演示方案

### 13.1 环境

左 70% 浏览器 `http://127.0.0.1:8000`；右 30% 上 PostgreSQL 日志、下 psql。终端 16–18 pt；`chcp 65001`、`PGCLIENTENCODING=UTF8`。

### 13.2 视频

三段视频默认静音并随案例自动播放；③ 固定 19.4 s 入弯锚点 + -0.8 s 内容补偿，无滑杆。

### 13.3 10 分钟演示脚本

1. **0:00–1:10** 封面与 30 秒 F1 速通：用大白话交代遥测、分段、引擎配额三个概念，说明 3 站（高热/高速/均衡）约 77.8 万条核心记录（5 Hz 73.2 万）的规模取舍。
2. **1:10–3:10** 核心设计：讲清“5 Hz 统一对齐（线性插值 vs 状态保持）”、12 张表分层结构（3NF）与“原始层—对齐层—归档层”三级存储 + LIST 分区/BRIN/覆盖索引。
3. **3:10–3:55** 演示 1（/?tab=qualifying / Q2）：分屏展示排位赛分段损失，右侧终端实时滚动窗口函数 SQL。
4. **3:55–5:10** 演示 2（/race / Q1 & Q5）：播放 30 秒西班牙站车载视频，与 5 Hz 曲线实时同步（19 秒入弯点锚点 + 点击曲线跳转），切至 Q5 安全车前后窗口对比，右侧日志验证单分区裁剪。
5. **5:10–6:25** 演示 3（/pu / Q4 & Q8）：由引擎故障引发安全车自然过渡至动力单元，现场完成“录入第 5 台 ICE 自动罚退 → 重复提交触发唯一约束回滚 → psql 演示 f1_ro 只读拦截”三连击。
6. **6:25–8:10** 演示 4（/lab / Q3 & Q7）：主动拆解暖缓存毫秒数，在 SQL 实验台现场对比索引开关与对齐/归档层的 EXPLAIN (ANALYZE, BUFFERS)，展示“存储开销—响应时间—误差”权衡曲线。
7. **8:10–10:00** 工程兜底与总结：展示 Parquet + SHA‑256 离线可复现与备份恢复，复盘物化视图 5 倍放大 Bug，坦诚采样率与范围局限后收尾。

完整逐字稿见 `docs/答辩脚本.md`。

### 13.4 高概率提问

1. 77.8 万行也要分区/BRIN？——为全赛季扩量做验证，EXPLAIN 证明分区裁剪与 BRIN 体积优势。
2. 归档层破坏 3NF？——主表严格 3NF，归档层是受控冗余，空间换时间。
3. 2026 改规则？——触发器守强一致，配额集中 CASE，可抽成按赛季配置表。
4. 为什么去掉 Docker/React？——单人/本机环境，FastAPI + ECharts 同样实现 6 模块且断网可跑。

## 14. 局限与展望

- 公开数据 3.7–4 Hz，真实 ECU 240 Hz；本项目验证方法而非高保真。
- 3 站 × 10 车手；扩到 24 站需按 session 自动建分区。
- PU 台账为规则真实的演示数据；后续可接 FIA 官方文件 PDF 抽取。
- 触发器配额可迁移到按赛季配置表；可加逻辑复制/读写分离。

---

## 附录 A：复现命令

~~~powershell
powershell -ExecutionPolicy Bypass -File scripts/init_db.ps1
powershell -ExecutionPolicy Bypass -File scripts/build_all.ps1
powershell -ExecutionPolicy Bypass -File scripts/start.ps1
~~~

## 附录 B：目录

~~~text
f1_tpur/
  app/        main.py queries.py help_data.json web/ static/
  db/         schema.sql roles.sql demo_reset.sql
  etl/        fetch_openf1.py build_db.py find_video_anchor.py
  data/       raw/ processed/
  docs/       项目文档.md 答辩脚本.md
  ppt/        10 页答辩 PPT
  scripts/    init_db.ps1 build_all.ps1 start.ps1 backup.ps1
~~~