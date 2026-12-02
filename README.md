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

12 张核心表严格 3NF；归档层是刻意保留的“受控冗余”，用空间换长周期查询的 Index Only Scan。实测：5 Hz 731,957 行、归档 29,864 行、核心记录 77.8 万、原始点 103.2 万。

## 3. 目录

```text
f1_tpur/
├─ app/
│  ├─ main.py            FastAPI 路由（Q1–Q8 / 3 工作台 / 视频窗口）
│  ├─ queries.py         Q1–Q8 原样 SQL
│  ├─ help_data.json     数据字典 + ER 布局
│  ├─ video_cases.json   三段案例视频/窗口配置
│  ├─ web/               4 pages (Race Review / Power Unit / SQL Lab / Architecture)
│  └─ static/            CSS / JS / ECharts / 车载 mp4
├─ db/
│  ├─ schema.sql         12 表 + 分区 + 索引 + 触发器 + 物化视图
│  ├─ roles.sql          f1_app / f1_ro 最小权限
│  └─ demo_reset.sql     清理彩排插入的第 5 台 ICE
├─ etl/
│  ├─ fetch_openf1.py    抓取 + Parquet 快照 + manifest
│  ├─ build_db.py        维度 / 圈速 / 5 Hz 对齐 / 归档 / COPY 入库
│  └─ find_video_anchor.py  三段案例视频锚点 / video_config 生成
├─ data/raw|processed/   构建期生成，不入库（仅 data/README.md 说明）
├─ docs/                项目文档 v2.1、答辩脚本、数据字典
│  ├─ UI_v2.1_Update.md 2026-12 UI 更新说明（英文界面 / 紫色主题 / 终端优先）
│  └─ source/           选题梗概、展示方案、AI 改造计划、三案例路线
├─ ppt/                 10 页答辩 PPT + 生成脚本/素材
└─ scripts/             init_db / build_all / start / backup
```

## 3.1 答辩材料

- `ppt/F1-TPUR Pitwall Analytics System.pptx`：10 页，P1–P10 与演示脚本一一对应。
- `docs/答辩脚本.md`：逐字稿 + 4 个高概率提问。
- `docs/F1-TPUR_项目文档.md`：v2.1 完整报告，13.3 节即 10 分钟脚本。
- `docs/数据字典.md`、`docs/交付清单.md`：现场查阅。
- `docs/UI_v2.1_Update.md`：本次英文界面、紫色主题、Power Unit 终端优先改造的说明与验证记录。
- 运行 `scripts/verify.py` 会生成 `data/processed/verification.json`（构建产物，不入库）。

## 3.2 Git 与数据边界

- Git 只跟踪代码、文档、PPT、车载视频等源文件。
- `data/` 下的 Parquet、manifest、ETL 报告、alignment_report、verification、video_config 全部是构建产物，**不提交**；仅保留 `data/README.md` 说明。
- 首次 clone 后按第 1 节运行 `init_db.ps1`、`build_all.ps1`、`start.ps1`，再运行 `verify.py` 生成验证报告。

## 4. 页面与 Q1–Q8

| 页面 | 工作台 | 查询 | 交互 |
|---|---|---|---|
| `/race`（`/` 同页） | Race Review | Q1 / Q2 / Q5 / Q6 | 3 段案例切换 + 车载视频 + HUD + 5 Hz/0.2 Hz 曲线；排位分段、安全车窗口 tab |
| `/pu` | Power Unit | Q4 / Q8 | Q8 `Submit Change` + 数据库终端（Q4 排名 / 部件台账 / 故障罚退 / 自由 SQL） |
| `/lab` | SQL Lab | Q1 / Q3 / Q7 | 索引开关、EXPLAIN、5 Hz / 0.2 Hz、权衡曲线 |
| `/architecture` | Architecture & Schema | — | E-R 图、数据字典、manifest、MV 刷新、角色 |

全站底部固定 32 px PostgreSQL 状态条：任何查询后显示 `plan_node / partition / exec_ms / Buffers / Rows`，点击展开 SQL 与执行计划。

### 4.1 展示层重构（f1_tpur_ai）

- 6 个孤立模块收敛为 **3 个工作台 + 1 个次级入口**，旧的 `/m1`–`/m6` 仅保留 307 重定向。
- 字体：正文 **Titillium Web**、数字/标题 **Barlow Condensed**（本地 woff2，OFL 授权）；比原 Bahnschrift 小字号更清晰，数字采用计时塔风格。
- `pitwall.css`：哑光 `#0B0D10`、1 px 细线、2–4 px 圆角；2026-12 动效层加入低透明度网格、发车灯序列、终点格纹、面板角标、页面渐入、按钮扫光、图表入场动画（`prefers-reduced-motion` 下自动关闭）。
- 全站底部 32 px PostgreSQL 状态条：`plan_node / partition / exec_ms / Buffers / Rows`，点击展开 SQL 与 EXPLAIN JSON。
- ECharts：连续量 `smooth: false`，离散量 `step: 'end'`；游标按 `requestVideoFrameCallback` 的 `mediaTime` 逐帧移动。
- 视频：固定 19.4 s 锚点 + -0.8 s 内容补偿，不提供现场滑杆。
- 赛事复盘单页：视频在左，实时 HUD + 遥测窗口 / 排位分段 / 安全车窗口 tab 在右；1600×900 下无页面滚动。
- UI v2.1：全站英文、Race Review 紫色主题、Power Unit 终端优先、统一 F1 发车灯；详见 `docs/UI_v2.1_Update.md`。

### 4.2 三案例演示路线

| 段 | 场景 | 视频 / 数据 | 证明的数据库能力 |
|---|---|---|---|
| ① 硬故障 | 西班牙站 L53 · ANT #12 油压丢失退赛 | `spain_antonelli_oil.mp4` 15 s；5 Hz 尾部补到停车，速度 300→0 | `pu_failure_event(retired=true)`；异常断点、DNF 数据 |
| ② 软故障 | 巴林站 L38 · RUS #63 电子系统异常，P2 完赛 | `bahrain_russell_electronics.mp4` 12.27 s；DRS/brake/gear 离散通道 | CE 通道异常、完赛带伤、前 10 名遥测 |
| ③ 连锁反应 | 西班牙站 L61 · VER 安全车重启 | `spain_ver_sc_restart.mp4` 29.17 s；固定 19.4 s 入弯锚点 | Q5 安全车窗口；5 Hz ↔ 0.2 Hz 两层存储 |

演示顺序：默认 `/race` 打开 ① 并自动播放 → 顶部 01/02/03 切换 → 右侧 tab 看 Q1/Q2/Q5 → `故障 → 动力单元` → `SQL 实验台`（由底部 PG 状态条下钻）→ Q7/权衡曲线。日本站无退赛，作为 Q2/Q6 的高速对照组。

> 西班牙站遥测名单为 **前 8 名 + ANT #12 + VER #1**，仍为 10 名车手：为了同时保留 ① 的 ANT 和 ③ 的 VER；VER 实际是第 10 名，若严格取前 9 + ANT 会丢失 VER 片段。

## 5. 数据库要点

- **内核可见**：API 统一返回 `_db_meta`，前端 `fetchWithDbMeta()` 驱动底部状态条。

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

## 8. 交付物

- 最终报告：[F1-TPUR_数据库系统课程大作业报告_已完成.docx](<deliverables/F1-TPUR_数据库系统课程大作业报告_已完成.docx>)（36 页，单人项目，AI 辅助前端）
- 完整提交包：本地 G:\下载\F1-TPUR_课程大作业_提交.zip（不纳入 Git，避免 74 MB 大二进制污染仓库）
- 交付物索引与 SHA-256：[deliverables/README.md](<deliverables/README.md>)
- 源代码主分支：main，源代码提交 27adb83；报告已随主分支交付，提交包保留在本地。
