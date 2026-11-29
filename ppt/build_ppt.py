# -*- coding: utf-8 -*-
"""Build the 10-slide F1-TPUR defense deck."""
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[1]
A = ROOT / "ppt" / "assets"
OUT = ROOT / "ppt" / "F1-TPUR_答辩.pptx"

W, H = 13.333, 7.5
BG = A / "bg.png"
C = {
    "bg": "0B0E13", "panel": "121821", "panel2": "0E141C", "line": "2A3546",
    "text": "E9EFF8", "muted": "9AA8B9", "dim": "6F7F92", "red": "E10600",
    "red2": "FF2D20", "teal": "00E5C7", "gold": "FFD400", "blue": "3D8BFF",
    "green": "27D17F", "white": "FFFFFF",
}


def rgb(h):
    return RGBColor.from_string(h)


def rect(s, x, y, w, h, fill="121821", line="2A3546", radius=0.06, line_w=0.8):
    shp = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    try:
        shp.adjustments[0] = radius
    except Exception:
        pass
    shp.fill.solid()
    shp.fill.fore_color.rgb = rgb(fill)
    shp.line.color.rgb = rgb(line)
    shp.line.width = Pt(line_w)
    try:
        shp.shadow.inherit = False
    except Exception:
        pass
    shp.text_frame.word_wrap = True
    return shp


def text(s, x, y, w, h, lines, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
    tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = ln.get("align", align)
        p.space_before = Pt(ln.get("before", 0))
        p.space_after = Pt(ln.get("after", 0))
        p.line_spacing = ln.get("line", 1.0)
        for run in ln["runs"]:
            r = p.add_run()
            r.text = run["t"]
            f = r.font
            f.name = run.get("font", "Microsoft YaHei")
            f.size = Pt(run.get("s", 12))
            f.bold = run.get("b", False)
            f.color.rgb = rgb(run.get("c", C["text"]))
    return tb


def line(ln, s=12, c="E9EFF8", b=False, font="Microsoft YaHei", after=0, before=0, align=PP_ALIGN.LEFT, line=1.0):
    return {"runs": [{"t": ln, "s": s, "c": c, "b": b, "font": font}],
            "after": after, "before": before, "align": align, "line": line}


def brand(s, num):
    sq = rect(s, 0.55, 0.26, 0.34, 0.34, fill=C["red"], line=C["red"], radius=0.18)
    sq.text_frame.margin_left = sq.text_frame.margin_right = 0
    sq.text_frame.margin_top = sq.text_frame.margin_bottom = 0
    sq.text_frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = sq.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
    r = p.add_run(); r.text = "F1"; r.font.size = Pt(10); r.font.bold = True; r.font.color.rgb = rgb("FFFFFF")
    text(s, 1.0, 0.24, 3.0, 0.22, [line("F1‑TPUR", 11, C["text"], True)])
    text(s, 1.0, 0.47, 3.6, 0.18, [line("DATABASE SYSTEMS · 2025", 7, C["dim"], False)])
    text(s, 10.2, 0.30, 2.5, 0.2, [line("2025 SEASON · ROUND 3 / 4 / 9", 7.5, C["dim"], False, align=PP_ALIGN.RIGHT)])
    text(s, 11.9, 7.08, 0.9, 0.2, [line(f"{num:02d} / 10", 8, C["dim"], False, font="Consolas", align=PP_ALIGN.RIGHT)])
    text(s, 0.55, 7.08, 5.0, 0.2, [line("F1‑TPUR · PostgreSQL 16 · FastAPI · ECharts", 7.5, C["dim"], False)])


def header(s, num, kicker, title, sub=None):
    brand(s, num)
    text(s, 0.55, 0.95, 9.5, 0.22, [line(kicker, 8.5, C["red2"], True, font="Consolas")])
    text(s, 0.55, 1.19, 12.2, 0.55, [line(title, 27, C["text"], True, line=1.05)])
    if sub:
        text(s, 0.55, 1.78, 11.9, 0.4, [line(sub, 10.5, C["muted"], False, line=1.15)])


def card_text(shp, lines, pad=0.16, anchor=MSO_ANCHOR.TOP):
    tf = shp.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(pad)
    tf.margin_top = tf.margin_bottom = Inches(0.12)
    tf.vertical_anchor = anchor
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = ln.get("align", PP_ALIGN.LEFT)
        p.space_before = Pt(ln.get("before", 0))
        p.space_after = Pt(ln.get("after", 0))
        p.line_spacing = ln.get("line", 1.0)
        for run in ln["runs"]:
            r = p.add_run(); r.text = run["t"]
            f = r.font; f.name = run.get("font", "Microsoft YaHei"); f.size = Pt(run.get("s", 12))
            f.bold = run.get("b", False); f.color.rgb = rgb(run.get("c", C["text"]))


def stat(s, x, y, w, h, k, v, unit="", m="", color="E9EFF8"):
    shp = rect(s, x, y, w, h, fill=C["panel"], line=C["line"])
    card_text(shp, [
        line(k, 8, C["muted"], False),
        {"runs": [{"t": v, "s": 26, "b": True, "c": color, "font": "Bahnschrift"},
                  {"t": (" " + unit) if unit else "", "s": 10, "c": C["muted"]}], "before": 2},
        line(m, 8, C["dim"], False, before=1),
    ])


def pic(s, path, x, y, w, h=None):
    kw = {"width": Inches(w)}
    if h:
        kw["height"] = Inches(h)
    p = s.shapes.add_picture(str(path), Inches(x), Inches(y), **kw)
    return p


prs = Presentation()
prs.slide_width = Inches(W)
prs.slide_height = Inches(H)
blank = prs.slide_layouts[6]

def new_slide(num):
    s = prs.slides.add_slide(blank)
    s.shapes.add_picture(str(BG), 0, 0, width=Inches(W), height=Inches(H))
    return s

# ---------------------------------------------------------------- P1 cover
s = prs.slides.add_slide(blank)
s.shapes.add_picture(str(A / "cover_dark.jpg"), 0, 0, width=Inches(W), height=Inches(H))
# left dark gradient block for text legibility
ov = rect(s, 0, 0, 7.7, 7.5, fill="07090D", line="07090D", radius=0)
ov.fill.transparency = 0.0  # solid; image still visible on right
text(s, 0.6, 0.34, 4.0, 0.3, [line("F1‑TPUR / DATABASE SYSTEMS", 8.5, C["red2"], True, font="Consolas")])
text(s, 0.6, 1.18, 6.8, 1.0, [line("F1‑TPUR", 54, C["white"], True, font="Bahnschrift", line=0.95)])
text(s, 0.6, 2.2, 6.7, 0.9, [
    {"runs": [{"t": "F1 遥测与动力单元", "s": 24, "b": True, "c": C["text"]},
              {"t": "可靠性分析数据库", "s": 24, "b": True, "c": C["red2"]}]},
])
text(s, 0.6, 3.1, 6.4, 0.8, [line("把 3.7 Hz 的赛车传感器流，压缩、对齐、索引成 5 Hz 的关系数据库；\n再用触发器和唯一约束守住引擎配额罚单。", 11, C["muted"], False, line=1.35)])
for i, (k, v) in enumerate([("12", "张 3NF 表"), ("77.8 万", "核心记录"), ("Q1–Q8", "全覆盖"), ("3+1", "工作台+架构")]):
    x = 0.6 + i * 1.65
    shp = rect(s, x, 5.0, 1.5, 0.9, fill="121821", line="2A3546")
    card_text(shp, [line(v, 7.5, C["muted"], False), line(k, 15, C["text"], True, font="Bahnschrift")], pad=0.1)
text(s, 0.6, 6.55, 6.2, 0.35, [line("蔡成易 · SUAT24000148 · 算力微电子", 9.5, C["muted"], False)])
text(s, 0.6, 6.88, 6.2, 0.25, [line("2025 赛季 · 巴林 / 日本 / 西班牙 · PostgreSQL 16", 8, C["dim"], False)])

# ---------------------------------------------------------------- P2 F1 30s
s = new_slide(2)
header(s, 2, "01 · 30-SECOND INTRO", "30 秒看懂 F1，再谈数据库",
       "遥测、分段、动力单元配额——三个概念对应三个数据库考点。")
concepts = [
    ("01", "遥测 Telemetry", "每秒数次记录车速、转速、档位、油门、刹车", "时序建模 · 分区 · 索引"),
    ("02", "分段 S1/S2/S3", "一条赛道分三段计时，定位慢在哪个弯", "多表连接 · 窗口函数"),
    ("03", "PU 配额", "6 大部件年度限量，超额换新 → 罚退", "事务 · 触发器 · 唯一约束"),
]
for i, (n, t, d, k) in enumerate(concepts):
    y = 2.3 + i * 1.2
    shp = rect(s, 0.55, y, 4.1, 1.02, fill=C["panel"], line=C["line"])
    card_text(shp, [
        {"runs": [{"t": n + "  ", "s": 9, "c": C["red2"], "b": True, "font": "Consolas"},
                  {"t": t, "s": 13, "c": C["text"], "b": True}]},
        line(d, 8.5, C["muted"], False, before=2),
        line(k, 7.5, C["teal"], False, before=2, font="Consolas"),
    ], pad=0.14)
pic(s, A / "home_cards.png", 4.95, 2.3, 7.85, 1.62)
text(s, 4.95, 3.98, 7.85, 0.3, [line("巴林（高热）· 日本（高速）· 西班牙（均衡）", 8.5, C["muted"], False)])
for i, (k, v, m) in enumerate([("3", "站", "高热 / 高速 / 均衡"), ("10", "车手/站", "西班牙前8+ANT+VER"),
                               ("73.2", "万 5Hz 点", "核心记录 77.8 万"), ("103.2", "万原始点", "3.7 Hz car_data")]):
    x = 0.55 + i * 3.12
    shp = rect(s, x, 5.7, 2.9, 0.95, fill=C["panel"], line=C["line"])
    card_text(shp, [
        {"runs": [{"t": k, "s": 24, "b": True, "c": C["text"], "font": "Bahnschrift"},
                  {"t": " " + v, "s": 9, "c": C["muted"]}]},
        line(m, 8, C["dim"], False, before=1),
    ], pad=0.14)
text(s, 0.55, 6.78, 12.2, 0.3, [line("设计估算 55 万条；按真实圈数校准后 5 Hz 73.2 万、核心记录 77.8 万，仍落在课程 50–100 万区间。", 8, C["dim"], False)])

# ---------------------------------------------------------------- P3 alignment
s = new_slide(3)
header(s, 3, "02 · INNOVATION 1", "两个传感器对不上表，怎么办？",
       "FastF1 ≈ 4 Hz、OpenF1 ≈ 3.7 Hz：先找统一节拍，再谈插值。")
# diagram
b1 = rect(s, 0.55, 2.5, 2.45, 0.85, fill=C["panel"], line=C["line"])
card_text(b1, [line("FastF1 ≈ 4 Hz", 11, C["teal"], True, font="Consolas"), line("原生采样", 7.5, C["dim"], False)], pad=0.12)
b2 = rect(s, 0.55, 3.65, 2.45, 0.85, fill=C["panel"], line=C["line"])
card_text(b2, [line("OpenF1 ≈ 3.7 Hz", 11, C["gold"], True, font="Consolas"), line("原生采样", 7.5, C["dim"], False)], pad=0.12)
for yy in (2.92, 4.07):
    ar = s.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(3.15), Inches(yy), Inches(0.75), Inches(0.28))
    ar.fill.solid(); ar.fill.fore_color.rgb = rgb(C["red2"]); ar.line.fill.background()
b3 = rect(s, 4.0, 2.95, 3.0, 1.15, fill="1A0D0D", line="E10600", line_w=1.2)
card_text(b3, [line("统一 5 Hz 栅格", 13, C["white"], True), line("每 0.2 s 一格", 9, C["teal"], False, font="Consolas")], pad=0.13, anchor=MSO_ANCHOR.MIDDLE)
text(s, 0.55, 4.75, 6.4, 0.9, [
    line("连续量：speed / rpm / throttle → 线性插值", 9, C["muted"], False),
    line("离散量：gear / brake / DRS → 保持前值", 9, C["muted"], False, before=2),
    line("否则会插出“5.5 档”“0.37 刹车”这种脏数据。", 9, C["dim"], False, before=2),
])
pic(s, A / "m1_rmse.png", 7.15, 2.3, 5.6, 3.2)
text(s, 7.15, 5.6, 5.6, 0.3, [line("每车每站 10% 留出验证 · alignment_report.csv", 8, C["dim"], False)])
for i, (k, v, m) in enumerate([("3.02", "km/h", "speed RMSE 均值"), ("291.8", "rpm", "rpm RMSE 均值"), ("10%", "", "留出采样点")]):
    x = 0.55 + i * 4.1
    shp = rect(s, x, 5.95, 3.85, 0.95, fill=C["panel"], line=C["line"])
    card_text(shp, [line(k, 21, C["teal"] if i == 0 else C["text"], True, font="Bahnschrift"),
                    line(m + ((" " + v) if v else ""), 7.5, C["dim"], False),
                    line("插值留出验证", 7, C["muted"], False)], pad=0.12)

# ---------------------------------------------------------------- P4 schema
s = new_slide(4)
header(s, 4, "03 · SCHEMA & STORAGE", "12 张表，和一座存储金字塔",
       "核心业务表严格 3NF；只有归档层是刻意保留的受控冗余。")
blocks = [
    ("基础信息 5 表", "constructor · driver · circuit\nrace_event · session（天气并入）", C["teal"]),
    ("比赛成绩 3 表", "lap · sector_time · pit_stop", C["gold"]),
    ("遥测双层 2 表", "telemetry_aligned（5 Hz）\ntelemetry_archive（0.2 Hz）", C["red2"]),
    ("引擎台账 2 表", "pu_component_usage\npu_failure_event", C["blue"]),
]
for i, (t, d, col) in enumerate(blocks):
    x = 0.55 + (i % 2) * 3.2
    y = 2.3 + (i // 2) * 1.55
    shp = rect(s, x, y, 2.95, 1.35, fill=C["panel"], line=C["line"])
    card_text(shp, [line(t, 11.5, C["text"], True), line(d, 7.5, C["muted"], False, before=3, line=1.15)], pad=0.14)
# pyramid
pyr = [
    ("归档层 0.2 Hz", "29,864 行 · 6.8 MB", 8.35, 2.55, 3.0, 0.8, "0E2A2A", C["teal"]),
    ("对齐层 5 Hz", "731,957 行 · 122 MB", 7.85, 3.45, 3.7, 0.86, "101A26", C["red2"]),
    ("原始层 Parquet", "1,031,664 点 · 11.7 MB", 7.35, 4.4, 4.5, 0.86, "151515", C["muted"]),
]
for label, meta, x, y, w, h, fill, col in pyr:
    shp = rect(s, x, y, w, h, fill=fill, line=col, line_w=1.0)
    card_text(shp, [line(label, 11, col, True), line(meta, 7.5, C["muted"], False, before=2)], pad=0.12, anchor=MSO_ANCHOR.MIDDLE)
text(s, 7.0, 2.22, 5.0, 0.3, [line("存储金字塔", 9, C["dim"], False)])
for i, (t, d) in enumerate([("LIST 分区", "session_id → p1/p2/p3"), ("BRIN(ts)", "时间列，体积小"), ("覆盖索引", "Index Only Scan"), ("25:1", "5 Hz → 0.2 Hz")]):
    x = 0.55 + i * 3.12
    shp = rect(s, x, 5.55, 2.9, 0.72, fill=C["panel2"], line=C["line"])
    card_text(shp, [line(t, 10.5, C["teal"], True, font="Consolas"), line(d, 7, C["muted"], False, before=1)], pad=0.12, anchor=MSO_ANCHOR.MIDDLE)
text(s, 0.55, 6.5, 6.6, 0.3, [line("3NF：PU 厂商只存在 constructor；driver 只存 constructor_id；天气不拆 1:1 表。", 8, C["dim"], False)])

# ---------------------------------------------------------------- P5 Q2
s = new_slide(5)
header(s, 5, "04 · DEMO 1 · Q2", "排位赛：时间到底丢在哪一段？",
       "每位车手最快圈 → RANK() → S1/S2/S3 相对全场最快的百分比损失。")
pic(s, A / "m3_chart.png", 0.55, 2.2, 8.25, 3.1)
for i, (k, v, m, col) in enumerate([("1:11.546", "PIA 最快圈", "S1 21.259 · S2 28.580 · S3 21.707", "E9EFF8"),
                                   ("+2.84%", "HUL · S3", "S1 +2.14% · S2 +2.11%", "FF2D20"),
                                   ("20", "位车手", "西班牙排位赛 · 全部最快圈", "00E5C7")]):
    y = 2.2 + i * 1.28
    shp = rect(s, 9.05, y, 3.7, 1.1, fill=C["panel"], line=C["line"])
    card_text(shp, [line(k, 21, col, True, font="Bahnschrift"), line(v, 9, C["text"], True), line(m, 7, C["muted"], False, before=1)], pad=0.13)
sql = "rank() OVER (PARTITION BY l.driver_id ORDER BY l.lap_time_ms) AS rn\n-- 再与 min(s1), min(s2), min(s3) 比较，取 greatest() 为最差分段"
shp = rect(s, 0.55, 6.3, 8.25, 0.55, fill="06090D", line=C["line"])
card_text(shp, [line(sql, 7.2, "9FB1C4", False, font="Consolas", line=1.2)], pad=0.12, anchor=MSO_ANCHOR.MIDDLE)
text(s, 9.05, 6.15, 3.7, 0.8, [line("右侧 psql 按 ↑ 执行 Q2；网页同步显示真实 SQL 与耗时。", 8, C["dim"], False)])

# ---------------------------------------------------------------- P6 video
s = new_slide(6)
header(s, 6, "05 · DEMO 2 · 三案例", "硬故障 / 软故障 / 连锁反应",
       "① ANT 油压 15 s、② RUS 电子 12.27 s、③ VER 安全车 29.17 s；同一 HUD/曲线界面切换。")
pic(s, A / "frame_brake.jpg", 0.55, 2.2, 6.2, 3.49)
pic(s, A / "vchart.png", 7.0, 2.2, 4.4, 2.57)
text(s, 0.55, 5.78, 6.2, 0.3, [line("F1 TV 车载 · 西班牙站 VER · 视频 19.4 s 对齐入弯重刹", 8, C["dim"], False)])
text(s, 7.0, 5.92, 4.6, 0.3, [line("点击曲线可反控视频；固定 19.4 s 锚点 + -0.8 s 补偿", 8, C["muted"], False)])
q5 = [("前 30 s", "208", "65", "14"), ("安全车中", "136", "34", "26"), ("后 30 s", "124", "36", "26")]
for i, (name, sp_, thr, brk) in enumerate(q5):
    x = 7.0 + i * 1.55
    shp = rect(s, x, 6.3, 1.45, 0.75, fill=C["panel"], line=C["line"])
    card_text(shp, [line(name, 7, C["muted"], False), line(sp_ + " km/h", 10, C["teal"], True, font="Bahnschrift"),
                    line("油门 " + thr + "% · 刹车 " + brk + "%", 6.2, C["dim"], False)], pad=0.07)
text(s, 0.55, 6.35, 6.2, 0.9, [
    line("右侧 PostgreSQL 只扫西班牙站分区 p3；", 8, C["muted"], False),
    line("Q5 用 session.sc_windows 做前 / 中 / 后三段窗口聚合。", 8, C["muted"], False, before=1),
])

# ---------------------------------------------------------------- P7 Q8
s = new_slide(7)
header(s, 7, "06 · DEMO 3 · Q4 / Q8", "第 5 台 ICE → 自动开罚单",
       "罚退不是后端算的：AFTER INSERT 触发器 + UNIQUE + 事务回滚，三连击。")
pic(s, A / "m4_rank.png", 0.55, 2.2, 6.2, 2.55)
text(s, 0.55, 4.92, 6.2, 0.3, [line("Q4：Red Bull 因 4 台 ICE + 故障与罚退排末位；Haas / Ferrari 居前。", 7.5, C["dim"], False)])
stats = [("180", "部件使用"), ("36", "故障事件"), ("3", "现存罚退"), ("10", "车队")]
for i, (k, m) in enumerate(stats):
    x = 0.55 + i * 1.58
    text(s, x, 5.55, 1.45, 0.5, [line(k, 18, C["teal"] if i < 3 else C["text"], True, font="Bahnschrift")])
    text(s, x, 5.95, 1.45, 0.25, [line(m, 7, C["dim"], False)])
steps = [
    ("1", "INSERT 第 5 台 ICE", "触发器写 pu_failure_event，grid_penalty = 10", C["teal"]),
    ("2", "重复提交同一台", "409 · duplicate key value violates unique constraint", C["red2"]),
    ("3", "SET ROLE f1_ro; DELETE", "permission denied · 分析账号只读", C["gold"]),
]
for i, (n, t, d, col) in enumerate(steps):
    y = 2.2 + i * 1.42
    circ = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(7.15), Inches(y), Inches(0.42), Inches(0.42))
    circ.fill.solid(); circ.fill.fore_color.rgb = rgb(col); circ.line.fill.background()
    p = circ.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
    r = p.add_run(); r.text = n; r.font.size = Pt(11); r.font.bold = True; r.font.color.rgb = rgb("0B0E13")
    text(s, 7.75, y - 0.02, 5.0, 0.28, [line(t, 11.5, C["text"], True)])
    text(s, 7.75, y + 0.28, 5.0, 0.45, [line(d, 8, C["muted"], False, font="Consolas", line=1.1)])
# code snippets are already embedded in the three steps above

# ---------------------------------------------------------------- P8 optimizer
s = new_slide(8)
header(s, 8, "07 · DEMO 4 · Q3 / Q7", "掀开引擎盖：Buffers 比毫秒数更诚实",
       "同一 90 s 窗口：覆盖索引 9 个 buffers，强制全表扫描 1685 个。")
pic(s, A / "m5_stats.png", 0.55, 2.15, 7.9, 2.19)
shp = rect(s, 8.7, 2.15, 4.05, 2.19, fill=C["panel"], line=C["line"])
card_text(shp, [
    line("执行计划对照", 9, C["muted"], False),
    line("Index Only Scan", 10, C["teal"], True, font="Consolas"),
    line("0.15 ms · 9 buffers · 451 rows", 8, C["text"], False, before=1),
    line("Gather Merge（强制顺序）", 10, C["red2"], True, font="Consolas", before=5),
    line("≈ 51 ms · 1685 buffers · 451 rows", 8, C["text"], False, before=1),
    line("0.2 Hz 归档层", 10, C["gold"], True, font="Consolas", before=5),
    line("0.11 ms · 7 buffers · 19 rows", 8, C["text"], False, before=1),
], pad=0.15)
pic(s, A / "tradeoff.png", 0.55, 4.5, 4.27, 2.4)
text(s, 5.35, 4.45, 7.3, 0.3, [line("【创新 3】存储 — 延迟 — 误差 权衡曲线", 11, C["text"], True)])
bullets = [
    ("5 Hz", "248 B/s · 1.6 ms", "细节完整，RMSE 0", C["red2"]),
    ("1 Hz", "62 B/s · 0.4 ms", "RMSE 8.8 km/h", C["gold"]),
    ("0.2 Hz", "15 B/s · 0.2 ms", "RMSE 34.9 km/h", C["teal"]),
]
for i, (lab, v, d, col) in enumerate(bullets):
    y = 4.92 + i * 0.62
    text(s, 5.35, y, 0.75, 0.25, [line(lab, 8, col, True, font="Consolas")])
    text(s, 6.05, y, 2.2, 0.25, [line(v, 8, C["text"], False, font="Consolas")])
    text(s, 8.35, y, 4.3, 0.25, [line(d, 8, C["muted"], False)])
text(s, 5.35, 6.78, 7.4, 0.3, [line("压缩越狠，存得越省、扫得越快，但细节丢得越多——拐点就是课程要讲的“划算”。", 7.5, C["dim"], False)])

# ---------------------------------------------------------------- P9 ops
s = new_slide(9)
header(s, 9, "08 · ENGINEERING FALLBACK", "断网也能跑，以及一个真实的坑",
       "离线快照 + 校验和 + 备份恢复；不回避公开数据的采样率上限。")
ops = [
    ("离线快照", "81 个文件 · 11.7 MB\nSHA‑256 逐文件校验", C["teal"]),
    ("一键重建", "fetch → build → anchor\n全量 ETL < 30 min", C["gold"]),
    ("备份 / 恢复", "每日 pg_dump -Fc\nRPO ≤ 24 h · RTO ≤ 4 h", C["red2"]),
    ("断网演示", "视频、图表、ECharts 全本地\nOpenF1 429 不影响现场", C["blue"]),
]
for i, (t, d, col) in enumerate(ops):
    x = 0.55 + (i % 2) * 3.2
    y = 2.25 + (i // 2) * 1.55
    shp = rect(s, x, y, 2.95, 1.35, fill=C["panel"], line=C["line"])
    card_text(shp, [line(t, 11, col, True), line(d, 8, C["muted"], False, before=3, line=1.2)], pad=0.14)
shp = rect(s, 7.1, 2.25, 5.65, 2.55, fill="1A0D0D", line="E10600")
card_text(shp, [
    line("真实踩坑：物化视图被放大 5 倍", 11, C["red2"], True),
    line("使用表 × 故障表直接连接 → “一车多零件 × 多条故障”的笛卡尔积。", 8, C["muted"], False, before=4, line=1.3),
    line("改成两个 CTE 分别预聚合，再按 constructor 连接；Q4 的排名从 5 倍虚高恢复为真实值。", 8, C["muted"], False, before=3, line=1.3),
    line("-- WITH usage AS (...), fail AS (...) SELECT ...", 7, C["dim"], False, before=4, font="Consolas"),
], pad=0.16)
shp2 = rect(s, 7.1, 5.0, 5.65, 1.55, fill=C["panel"], line=C["line"])
card_text(shp2, [
    line("坦诚局限", 10, C["gold"], True),
    line("公开数据 3.7–4 Hz，真实 ECU 240 Hz；本课题验证的是“对齐 + 降采样 + 层次化存储”的方法，不是高保真复现。", 8, C["muted"], False, before=3, line=1.3),
    line("范围 3 站 × 10 车手；扩到 24 站需自动建分区。", 8, C["dim"], False, before=3),
], pad=0.16)

# ---------------------------------------------------------------- P10 summary
s = new_slide(10)
header(s, 10, "09 · SUMMARY", "四个数字，一条闭环",
       "从 3.7 Hz 原始流，到 5 Hz 对齐、0.2 Hz 归档，再到索引、触发器、权限。")
vals = [("12", "张核心表", "3NF · 分区 · 索引", C["red2"]), ("77.8", "万核心记录", "73.2 万 5 Hz + 3.0 万归档", C["teal"]),
        ("8/8", "Q1–Q8", "全部网页可复现", C["gold"]), ("3+1", "工作台 + 架构", "断网可演示", C["blue"])]
for i, (k, t, m, col) in enumerate(vals):
    x = 0.55 + i * 3.12
    shp = rect(s, x, 2.45, 2.9, 1.75, fill=C["panel"], line=C["line"])
    card_text(shp, [line(k, 36, col, True, font="Bahnschrift"), line(t, 11, C["text"], True), line(m, 8, C["muted"], False, before=2)], pad=0.16)
text(s, 0.55, 4.75, 12.2, 0.7, [line("F1 的数据难题 × 数据库的核心考点，接在了一起。", 18, C["text"], True)])
text(s, 0.55, 5.45, 12.2, 0.4, [line("谢谢各位老师，欢迎提问。", 13, C["muted"], False)])


prs.core_properties.title = "F1-TPUR 数据库课程大作业答辩"
prs.core_properties.author = "蔡成易"
prs.save(OUT)
print("saved", OUT, "slides", len(prs.slides))