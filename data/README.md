# data/ 目录说明

本目录存放运行时生成的数据与报告，**不提交到 Git**。

- raw/：OpenF1 抓取的 Parquet 快照与 manifest，由 etl/fetch_openf1.py 生成；
- processed/：5 Hz/0.2 Hz 数据、圈速/分段/进站、ETL 报告、alignment_report、verification 与 video_config，由 etl/build_db.py 和 scripts/verify.py 生成。

首次 clone 后执行：

~~~powershell
powershell -ExecutionPolicy Bypass -File scripts/init_db.ps1
powershell -ExecutionPolicy Bypass -File scripts/build_all.ps1
powershell -ExecutionPolicy Bypass -File scripts/verify.py
~~~

.gitignore 只允许本 README 进入仓库，其余 data/ 内容均忽略。
