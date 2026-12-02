# F1-TPUR · UI v2.1 更新说明

> 更新日期：2026-12-02
> 适用代码：`E:\database_bw\f1_tpur` · 分支 `main`
> 运行入口：<http://127.0.0.1:8000/race>

## 1. 本次整理范围

本次更新在不改动数据库结构、12 张核心表、Q1–Q8 与三段案例数据的前提下，完成 Web 展示层的英文化、F1 化视觉升级、Race Review 紫色主题、Power Unit 终端优先改造，以及路由/缓存问题的修复。

## 2. 路由

| 路由 | 页面 | 说明 |
|---|---|---|
| `/race` | Race Review | 主入口；视频 + HUD + 遥测 / 排位 / 安全车 Tab |
| `/` | Race Review | 兼容旧链接，与 `/race` 同一页面 |
| `/pu` | Power Unit | Q8 写入 + 只读 SQL Terminal |
| `/lab` | SQL Lab | Q1 / Q3 / Q7 执行计划与权衡曲线 |
| `/architecture` | Architecture & Schema | E-R 图、数据字典、manifest、MV 刷新、角色 |

所有 HTML 页面返回：

```text
Cache-Control: no-store, no-cache, must-revalidate, max-age=0
```

顶部导航的 Race Review 固定指向 `/race`，避免旧 `/` 缓存导致误显示其他页面。

## 3. 全站英文化

- 四个页面的标题、导航、表单、按钮、Tab、表头、图表标签、空状态和错误提示全部为英文。
- 数据库终端的提示、快捷按钮、`READY / RUNNING` 状态、行数与耗时全部为英文。
- Q5 阶段标签统一为 `Before 30s` / `Safety Car` / `After 30s`。
- `/api/help` 的数据字典、Q1–Q8 问题与知识点、角色说明改为英文。
- 三段案例的标题、副标题、故障描述改为英文。
- `failure_mode` 在终端表格与 Q8 结果中做英文映射；数据库原始值保持不变，避免破坏触发器与 reset 逻辑。

## 4. Race Review 紫色主题

主题强调色：`#B45CFF`。

已切换为紫色的元素：

- 顶部 Race Review 激活下划线
- 页面 kicker、H1 下方格纹线
- 面板强调线与 HUD 四角
- 案例按钮选中态（`01 Hard Failure` 等）
- `Play` 等主按钮
- 遥测 / 排位 / 安全车 Tab
- `5 Hz aligned / 0.2 Hz archive` 激活按钮
- Q1 `Run` 按钮、输入框焦点、视频进度滑块、文字选中背景
- 页面环境光

保留红色语义：刹车 HUD、错误信息、罚退、Q2 最差分段等。

## 5. Power Unit 终端优先

- 移除静态的 Q4 可靠性排名图/表、部件台账表、故障事件表。
- 数据库终端成为主数据浏览器，页面加载后自动执行 Q4 可靠性排名。
- 快捷查询：Q4 Ranking / Current Driver Ledger / Failures & Penalties / Table Sizes / Clear。
- 终端为 `f1_ro` 只读角色，单条 `SELECT / WITH / EXPLAIN / SHOW`，3 秒超时，最多返回 200 行。
- Q8 只保留 **Submit Change**：
  - 正常写入 `pu_component_usage`；
  - 超出配额由触发器自动写罚退；
  - 成功后刷新统计并在终端显示当前车手台账；
  - 同一 `(driver, component_type, unit_no)` 重复提交仍由 UNIQUE 约束返回 409 并回滚。

## 6. 发车灯组件

- 统一为带 `START` 标签的深色灯组外壳。
- 五个灯共用同一套 F1 红/绿序列：红灯依次点亮 → 短暂绿灯 → 熄灭停留。
- 全站统一，不再按页面主题改变灯色；Race Review 的紫色只用于界面强调色。

## 7. 字体与动效

- 本地 woff2 字体：正文 `Titillium Web`，标题/数字 `Barlow Condensed`。
- ECharts 以 `devicePixelRatio = max(2, dpr)` 渲染，图表文字更清晰。
- 保留低透明度网格、面板入场、按钮扫光、图表入场、终点格纹；终端扫描线已移除。
- `prefers-reduced-motion` 下关闭动画。

## 8. 验证记录

- `/`、`/race`、`/pu`、`/lab`、`/architecture` 均返回 200。
- 四个页面实际渲染文本中中文字符数：`0`。
- Race Review 在 1600×900 下无页面滚动。
- `/api/q5` 返回 `Before 30s / Safety Car / After 30s`。
- `/api/experiments/run?query=q1` 返回窗口序列；SQL Lab 生成 2 个 ECharts canvas。
- `/api/drivers?session_id=3&only_with_data=1` 返回 10 位有遥测车手。
- Terminal `SELECT count(*) FROM f1.telemetry_aligned` 返回 `731957`；`DELETE` 被 400 拒绝。
- 全部前端 JS 通过 `node --check`，`git diff --check` 通过。
- 静态资源版本：`?v=20261202r`。

## 9. 已知说明

- UI 为英文；`README.md`、课程报告与答辩稿仍保留中文。
- `data/processed/video_config.json` 属于构建产物，不入 Git；其英文文案已同步到本地生成文件。
- 数据库中的 `failure_mode` 原文仍为中文，但所有 UI 展示均通过映射显示英文。
