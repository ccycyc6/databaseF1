/* video sync page */
let cfg = null, points = [], charts = {}, vid = null, offset = 0, anchorEpoch = 0, t0Epoch = 0;
let playing = false, raf = null, lastUi = 0, frameTime = null;
async function init() {
  vid = document.getElementById('vid');
  try {
    const ov = await api('/api/overview');
    cfg = ov.video;
    const initialT = Number(new URLSearchParams(location.search).get('t') || 0);
    if (!cfg.start_ts) { $('#anchorLab').textContent = '未校准：请先运行 etl/find_video_anchor.py'; return; }
    anchorEpoch = new Date(cfg.start_ts).getTime() / 1000;
    offset = Number(cfg.offset_s || 0);
    t0Epoch = anchorEpoch - 2;
    const d = await api('/api/telemetry/window?session_id=' + cfg.session_id + '&driver_id=' + cfg.driver_id +
      '&start_ts=' + encodeURIComponent(new Date(t0Epoch * 1000).toISOString()) + '&seconds=' + (cfg.duration_s + 4.2));
    points = d.points;
    $('#anchorLab').textContent = '视频 0:00 ↔ ' + new Date(anchorEpoch * 1000).toISOString().slice(11, 19) + ' UTC';
    $('#winLab').textContent = d.t0.slice(11, 19) + ' → ' + d.t1.slice(11, 19) + ' UTC';
    $('#stamp').textContent = 'driver ' + cfg.driver_code + ' · anchor ' + cfg.anchor_sec + 's ↔ 入弯重刹';
    vid.addEventListener('timeupdate', syncUi);
    vid.addEventListener('seeked', syncAfterFrame);
    vid.addEventListener('loadeddata', syncAfterFrame);
    vid.addEventListener('canplay', syncAfterFrame);
    vid.addEventListener('play', function () { playing = true; $('#playBtn').textContent = '⏸ 暂停'; $('#play2').textContent = '⏸'; loop(); });
    vid.addEventListener('pause', function () { playing = false; $('#playBtn').textContent = '▶ 播放'; $('#play2').textContent = '▶'; });
    $('#playBtn').addEventListener('click', toggle);
    $('#play2').addEventListener('click', toggle);
    $('#scrub').addEventListener('input', function () { vid.currentTime = Number(this.value); syncUi(); });
    $('#muteBtn').addEventListener('click', function () { vid.muted = !vid.muted; this.textContent = vid.muted ? '🔇' : '🔊'; });
    draw();
    watchFrames();
    if (initialT) { try { vid.currentTime = initialT; } catch (e) {} }
    syncAfterFrame();
    vid.addEventListener('loadedmetadata', function () {
      if (initialT) { vid.currentTime = initialT; syncAfterFrame(); }
    });
  } catch (e) { console.error(e && e.stack ? e.stack : e); const st = $('#stamp'); if (st) st.textContent = '加载失败：' + e.message; }
}
function watchFrames() {
  if (!vid || !vid.requestVideoFrameCallback) return;
  vid.requestVideoFrameCallback(function (now, meta) {
    if (meta && isFinite(meta.mediaTime)) frameTime = meta.mediaTime;
    syncUi();
    watchFrames();
  });
}
function syncAfterFrame() {
  if (!vid) return;
  if (vid.requestVideoFrameCallback) {
    var fired = false;
    vid.requestVideoFrameCallback(function () { fired = true; syncUi(); });
    setTimeout(function () { if (!fired) syncUi(); }, 120);
  } else {
    setTimeout(syncUi, 80);
  }
}
function toggle() { if (vid.paused) { vid.play(); } else { vid.pause(); } }
function loop() {
  if (!playing) return;
  syncUi(true);
  raf = requestAnimationFrame(loop);
}
function nearest(epoch) {
  if (!points.length) return null;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (Number(points[mid].epoch) < epoch) lo = mid + 1; else hi = mid; }
  const a = points[Math.max(0, lo - 1)], b = points[lo];
  return Math.abs(Number(a.epoch) - epoch) <= Math.abs(Number(b.epoch) - epoch) ? a : b;
}
function syncUi(fromLoop) {
  if (!points.length) return;
  const now = performance.now();
  if (fromLoop && now - lastUi < 90) return;
  lastUi = now;
  const ct = (frameTime !== null ? frameTime : vid.currentTime);
  $('#scrub').value = vid.currentTime;
  $('#timeLab').textContent = vid.currentTime.toFixed(2) + ' / ' + (vid.duration || cfg.duration_s).toFixed(2);
  const cursorSec = ct;
  const p = nearest(anchorEpoch + ct + offset);
  if (p) {
    $('#hSpeed').textContent = p.speed;
    $('#hGear').textContent = p.n_gear;
    $('#hRpm').textContent = fmt(p.rpm);
    $('#hBrake').textContent = p.brake ? 'ON' : 'OFF';
    $('#hThr').textContent = p.throttle;
    $('#cursorLab').textContent = '视频 ' + ct.toFixed(2) + 's / 采样 ' + (ct + offset).toFixed(2) + 's';
  }
  if (charts.speed) charts.speed.setOption({ animation: false, series: [
    { id: 'speed', markLine: { animation: false, data: [{ xAxis: cursorSec }] } },
    { id: 'cursor', data: (p ? [[cursorSec, p.speed]] : []) }
  ] }, { lazyUpdate: false });
}
function draw() {
  const xs = points.map(function (p) { return Number(p.epoch) - anchorEpoch - offset; });
  const speed = points.map(function (p, i) { return [xs[i], p.speed]; });
  const brake = points.map(function (p, i) { return [xs[i], p.brake ? 100 : 0]; });
  const gear = points.map(function (p, i) { return [xs[i], p.n_gear]; });
  const thr = points.map(function (p, i) { return [xs[i], p.throttle]; });
  const maxX = cfg.duration_s + 1.0;
  const mark = {
    silent: true, symbol: 'none',
    lineStyle: { color: '#ff2d20', width: 1.4, type: 'solid' },
    label: { show: false },
    data: [{ xAxis: 0 }]
  };
  charts.speed = makeChart('vSpeed', baseGrid({
    animation: false, animationDuration: 0, animationDurationUpdate: 0,
    grid: { left: 48, right: 22, top: 20, bottom: 28 },
    xAxis: axisX({ min: -1.2, max: maxX, axisLabel: { formatter: function (v) { return v.toFixed(0) + 's'; } } }),
    yAxis: axisY('km/h', { min: 0, max: 360 }),
    tooltip: { trigger: 'axis', axisPointer: { type: 'line' } },
    series: [
      { id: 'speed', name: 'speed', type: 'line', data: speed, showSymbol: false, smooth: true,
        lineStyle: { width: 2, color: '#00e5c7' }, areaStyle: { color: 'rgba(0,229,199,.13)' }, markLine: mark },
      { id: 'brake', name: 'brake', type: 'line', data: brake, showSymbol: false, step: 'end',
        lineStyle: { width: 1.4, color: '#ff2d20' } },
      { id: 'cursor', name: 'cursor', type: 'scatter', data: [], symbolSize: 9, z: 20, silent: true,
        itemStyle: { color: '#ffffff', borderColor: '#ff2d20', borderWidth: 2 } }
    ]
  }));
  charts.gear = makeChart('vGear', baseGrid({
    animation: false, animationDuration: 0, animationDurationUpdate: 0,
    grid: { left: 42, right: 42, top: 20, bottom: 28 },
    xAxis: axisX({ min: 0, max: maxX, axisLabel: { formatter: function (v) { return v.toFixed(0) + 's'; } } }),
    yAxis: axisY('gear', { min: 0, max: 8, splitLine: { show: false } }),
    series: [
      { id: 'gear', name: 'gear', type: 'line', step: 'end', data: gear, showSymbol: false, lineStyle: { width: 2, color: '#ffd400' } }
    ]
  }));
  // click chart -> seek video
  [['vSpeed', charts.speed], ['vGear', charts.gear]].forEach(function (pair) {
    const el = document.getElementById(pair[0]);
    el.addEventListener('click', function (ev) {
      const rect = el.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const sec = charts.speed.convertFromPixel({ gridIndex: 0 }, [px, 0])[0];
      if (isFinite(sec)) { vid.currentTime = Math.max(0, Math.min(cfg.duration_s, sec)); syncUi(); }
    });
  });
}
document.addEventListener('DOMContentLoaded', init);