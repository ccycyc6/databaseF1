# F1‑TPUR · F1 遥测与动力单元可靠性分析数据库

> 数据库系统课程大作业 · 单人项目 · 蔡成易 SUAT24000148
> PostgreSQL 16 + FastAPI + ECharts · 2025 赛季巴林 / 日本 / 西班牙三站
>
> GitHub: https://github.com/ccycyc6/databaseF1

F1‑TPUR 把 F1 赛车约 3.7 Hz 的多通道遥测数据、圈速分段、进站记录与动力单元（PU）部件台账放进同一个关系数据库：
统一 **5 Hz** 时基、按 `session_id` 拆成 3 个 LIST 分区、时间列 **BRIN**、查询列 **覆盖索引**，并用 **触发器 + 唯一约束 + 角色权限** 守住“超额换引擎自动罚退”的业务底线。

## 0. 获取代码

```powershell
git clone https://github.com/ccycyc6/databaseF1.git
cd databaseF1
```

## 1. 快速开始（本机 Windows）

前置：PostgreSQL 16（`D:\postgreSQL`，端口 5432，trust 本地认证）、Python 3.12 venv（位于项目上一级 `E:\database_bw\.venv`，脚本会自动探测）。

```powershell
cd E:\database_bw\f1_tpur
# 1) 建库 + 建表 + 角色（只需一次；会 DROP SCHEMA f1 重建）
powershell -ExecutionPolicy Bypass -File scripts/init_db.ps1

# 2) 抓取 OpenF1 快照（已抓过会走缓存）+ 建库 + 计算视频锚点
powershell -ExecutionPolicy Bypass -File scripts/build_all.ps1

# 3) 启动 Web 演示（http://127.0.0.1:8000）
powershell -ExecutionPolicy Bypass -File scripts/start.ps1
```

断网演示不需要重新抓数据：`data/raw` 里的 Parquet + `manifest.json` 已经固化，`build_db.py` 只读本地快照。

## 2. 数据规模（以 `data/processed/etl_report.json` 为准）

| 层 | 表 | 说明 |
|---|---|---|
| 原始层 | `data/raw/**/*.parquet` | OpenF1 原始响应快照 + SHA‑256，不占数据库表空间 |
| 对齐层 | `f1.telemetry_aligned` | 5 Hz，3 站 × 10 车手，LIST 分区 p1/p2/p3 |
| 归档层 | `f1.telemetry_archive` | 0.2 Hz，25 个 5 Hz 点 → 1 条 5 秒记录 |
| 圈级 | `lap` / `sector_time` / `pit_stop` | 正赛 + 排位赛，20 位车手 |
| 台账 | `pu_component_usage` / `pu_failure_event` | 6 类部件、配额、故障与罚退 |

12 张核心表严格 3NF；归档层是刻意保留的“受控冗余”，用空间换长周期查询的 Index Only Scan。实测：5 Hz 736,643 行、归档 30,063 行、核心记录 78.3 万、原始点 99.8 万。

## 3. 目录

```text
f1_tpur/
├─ app/
│  ├─ main.py            FastAPI 路由（Q1–Q8 / M1–M6 / 视频窗口）
│  ├─ queries.py         Q1–Q8 原样 SQL
│  ├─ help_data.json     数据字典 + ER 布局
│  ├─ web/               8 个页面（总览、M1–M6、视频同步）
│  └─ static/            CSS / JS / ECharts / 车载 mp4
├─ db/
│  ├─ schema.sql         12 表 + 分区 + 索引 + 触发器 + 物化视图
│  ├─ roles.sql          f1_app / f1_ro 最小权限
│  └─ demo_reset.sql     清理彩排插入的第 5 台 ICE
├─ etl/
│  ├─ fetch_openf1.py    抓取 + Parquet 快照 + manifest
│  ├─ build_db.py        维度 / 圈速 / 5 Hz 对齐 / 归档 / COPY 入库
│  └─ find_video_anchor.py  车载视频与 19 秒入弯点锚点校准
├─ data/raw|processed/   快照与 ETL 报告（仅 manifest/报告入库，Parquet 不入库）
├─ docs/                项目文档 v2.0、答辩脚本、数据字典
│  └─ source/           选题梗概、答辩展示方案原件
├─ ppt/                 10 页答辩 PPT + 生成脚本/素材
└─ scripts/             init_db / build_all / start / backup
```

## 3.1 答辩材料

- `ppt/F1-TPUR_答辩.pptx`：10 页，P1–P10 与演示脚本一一对应。
- `docs/答辩脚本.md`：逐字稿 + 4 个高概率提问。
- `docs/F1-TPUR_项目文档.md`：v2.0 完整报告，13.3 节即 10 分钟脚本。
- `docs/数据字典.md`、`docs/交付清单.md`：现场查阅。
- 运行 `scripts/verify.py` 会生成 `data/processed/verification.json`（构建产物，不入库）。

## 3.2 Git 与数据边界

- Git 只跟踪代码、文档、PPT、车载视频等源文件。
- `data/` 下的 Parquet、manifest、ETL 报告、alignment_report、verification、video_config 全部是构建产物，**不提交**；仅保留 `data/README.md` 说明。
- 首次 clone 后按第 1 节运行 `init_db.ps1`、`build_all.ps1`、`start.ps1`，再运行 `verify.py` 生成验证报告。

## 4. 页面与 Q1–Q8

| 页面 | 模块 | 查询 | 演示重点 |
|---|---|---|---|
| `/` | 总览 | — | 三站卡片、规模、快照 |
| `/m1` | M1 数据接入 | — | manifest、RMSE、连续量 vs 离散量 |
| `/m2` | M2 遥测检索 | Q1 / Q5 | 5 Hz 曲线、DRS 时长、SC 前/中/后 |
| `/m3` | M3 分段分析 | Q2 / Q6 | RANK() 分段损失、圈时稳定性 |
| `/m4` | M4 动力单元 | Q4 / Q8 | 排名、第 5 台 ICE 自动罚退、409、只读 |
| `/m5` | M5 优化实验台 | Q3 / Q7 | 索引开关、BUFFERS、存储-延迟-误差曲线 |
| `/m6` | M6 帮助 | — | ER 图、数据字典、角色、备份 |
| `/demo/video` | 视频同步 | Q1 | 车载画面 ↔ 5 Hz 曲线、点击反控 |

## 5. 数据库要点

- **分区裁剪**：`telemetry_aligned PARTITION BY LIST (session_id)`，p1/p2/p3 对应三站正赛。
- **BRIN(ts)**：时间列只追加，BRIN 体积远小于 B‑tree；配合 `(session_id, driver_id, ts)` 覆盖索引服务 Q1/Q5。
- **覆盖索引**：`INCLUDE (speed, rpm, n_gear, throttle, brake, drs)` → Index Only Scan；归档层同样覆盖。
- **触发器**：`fn_pu_quota_penalty()` 在 `unit_no > quota` 时写 `pu_failure_event`（第 5 台 ICE = 10 位罚退）。
- **唯一约束**：`UNIQUE(driver_id, component_type, unit_no)` 让重复提交在数据库层 409。
- **权限**：`f1_app` 读写；`f1_ro` 只读。`psql` 里 `SET ROLE f1_ro; DELETE ...` 会得到 `permission denied`。
- **物化视图**：`mv_pu_reliability` + `v_pu_ranking`，Q4 秒开；写入后 `REFRESH`。

## 6. 运维

- `scripts/backup.ps1`：`pg_dump -Fc` 每日全量；RPO ≤ 24 h，RTO ≤ 4 h（`pg_restore`）。
- `manifest.json` 记录每个快照的 SHA‑256、字节数、行数与抓取时间。
- 慢查询日志：`log_min_duration_statement = 0`（演示时临时打开，答辩后恢复）。

## 7. 已知局限

公开数据只有约 3.7 Hz，真实 F1 车载 ECU 可达 240 Hz；本课题定位是“对齐 + 降采样 + 层次化存储”的方法验证，不宣称高保真遥测复现。范围收敛为 3 站 × 10 车手遥测，圈级数据保留 20 位车手，以保证 Q6 这类排名分析的完整性。

PU 台账按 FIA 2025 配额规则构建（含真实退赛事件：西班牙站 ANT 机油压力故障、巴林站 SAI 退赛），属于“规则真实的演示台账”；遥测、圈速、分段、进站均为 OpenF1 真实数据。