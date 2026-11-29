/* M2 telemetry page */
let charts = {};
async function init() {
  try {
    const [ss, dd] = await Promise.all([api('/api/sessions'), api('/api/drivers')]);
    const races = ss.sessions.filter(function (s) { return s.session_type === 'R'; });
    const sp = new URLSearchParams(location.search);
    const want = Number(sp.get('session') || 3);
    $('#sessionSel').innerHTML = races.map(function (s) {
      return '<option value="' + s.session_id + '"' + (s.session_id === want ? ' selected' : '') + '>' + esc(s.label) + '</option>';
    }).join('');
    $('#driverSel').innerHTML = dd.drivers.map(function (d) {
      return '<option value="' + d.driver_id + '"' + (d.code === 'VER' ? ' selected' : '') + '>' +
        d.code + ' · ' + esc(d.first_name + ' ' + d.last_name) + '</option>';
    }).join('');
    $('#runBtn').addEventListener('click', run);
    $('#q5Btn').addEventListener('click', runQ5);
    ['sessionSel', 'driverSel', 'lapFrom', 'lapTo'].forEach(function (id) {
      $('#' + id).addEventListener('change', run);
    });
    run();
    runQ5();
  } catch (e) { console.error(e); }
}
async function run() {
  const sid = Number($('#sessionSel').value);
  const did = Number($('#driverSel').value);
  const a = Number($('#lapFrom').value);
  const b = Number($('#lapTo').value);
  try {
    const [tel, q1] = await Promise.all([
      api('/api/telemetry?session_id=' + sid + '&driver_id=' + did + '&lap_from=' + a + '&lap_to=' + b + '&max_points=4000'),
      api('/api/q1?session_id=' + sid + '&driver_id=' + did + '&lap_from=' + a + '&lap_to=' + b)
    ]);
    const pts = tel.points;
    const r = q1.row;
    if (r) {
      $('#q1Speed').textContent = fmt(r.avg_speed_kmh, 1);
      $('#q1Rpm').textContent = fmt(r.max_rpm);
      $('#q1Drs').textContent = fmt(r.drs_open_s, 1) + ' s';
      $('#q1Samples').textContent = fmt(r.samples);
    }
    const code = $('#driverSel').selectedOptions[0].textContent.split(' ')[0];
    $('#seriesTag').textContent = 'L' + a + '–L' + b + ' · ' + pts.length + ' points';
    $('#winChip').textContent = (r && r.window_start ? r.window_start.slice(11, 19) + ' → ' + r.window_end.slice(11, 19) + ' UTC' : '窗口 —');
    renderSQL('q1Sql', q1.sql, q1.elapsed_ms, 'Q1 · 窗口聚合');
    draw(pts);
  } catch (e) {
    console.error(e);
    $('#q1Sql').innerHTML = '<div class="bar">error</div><pre>' + esc(e.message) + '</pre>';
  }
}
function draw(pts) {
  if (!pts.length) return;
  const t = relTime(pts);
  const speed = pts.map(function (p, i) { return [t[i], p.speed]; });
  const rpm = pts.map(function (p, i) { return [t[i], p.rpm]; });
  const thr = pts.map(function (p, i) { return [t[i], p.throttle]; });
  const brk = pts.map(function (p, i) { return [t[i], p.brake ? 1 : 0]; });
  const gear = pts.map(function (p, i) { return [t[i], p.n_gear]; });

  if (charts.speed) charts.speed.dispose();
  charts.speed = makeChart('speedChart', baseGrid({
    grid: { left: 58, right: 54, top: 34, bottom: 34 },
    xAxis: axisX({ name: '秒' }),
    yAxis: [axisY('km/h'), axisY('档位', { min: 0, max: 8, splitLine: { show: false } })],
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 14, bottom: 4, borderColor: '#2b3746',
      fillerColor: 'rgba(225,6,0,.16)', handleStyle: { color: '#e10600' }, textStyle: { color: '#7c8a9c', fontSize: 9 } }],
    series: [
      { name: 'speed', type: 'line', data: speed, showSymbol: false, smooth: true,
        lineStyle: { width: 2.2, color: '#00e5c7' }, areaStyle: { color: 'rgba(0,229,199,.10)' } },
      { name: 'brake', type: 'line', data: brk, showSymbol: false, step: 'end', yAxisIndex: 1,
        lineStyle: { width: 1.2, color: '#ff2d20' }, areaStyle: { color: 'rgba(255,45,32,.20)' }, tooltip: { valueFormatter: function (v) { return v ? 'ON' : 'OFF'; } } },
      { name: 'gear', type: 'line', step: 'end', data: gear, showSymbol: false, yAxisIndex: 1,
        lineStyle: { width: 1.3, color: '#ffd400' } }
    ]
  }));

  if (charts.rpm) charts.rpm.dispose();
  charts.rpm = makeChart('rpmChart', baseGrid({
    grid: { left: 52, right: 22, top: 30, bottom: 30 },
    tooltip: { trigger: 'axis' },
    xAxis: axisX({ name: '秒' }),
    yAxis: axisY('rpm', { min: 0 }),
    series: [{ name: 'rpm', type: 'line', data: rpm, showSymbol: false, smooth: true,
      lineStyle: { width: 1.8, color: '#ff8a00' }, areaStyle: { color: 'rgba(255,138,0,.10)' } }]
  }));

  if (charts.input) charts.input.dispose();
  charts.input = makeChart('inputChart', baseGrid({
    grid: { left: 42, right: 22, top: 30, bottom: 30 },
    xAxis: axisX({ name: '秒' }),
    yAxis: axisY('% / state', { min: 0, max: 100 }),
    series: [
      { name: 'throttle', type: 'line', data: thr, showSymbol: false, smooth: true,
        lineStyle: { width: 1.8, color: '#27d17f' }, areaStyle: { color: 'rgba(39,209,127,.10)' } },
      { name: 'brake × 100', type: 'line', data: brk.map(function (x) { return [x[0], x[1] * 100]; }),
        showSymbol: false, step: 'end', lineStyle: { width: 1.6, color: '#ff2d20' } }
    ]
  }));
}
document.addEventListener('DOMContentLoaded', init);
async function runQ5() {
  const sid = Number($('#sessionSel').value);
  const did = Number($('#driverSel').value);
  try {
    const d = await api('/api/q5?session_id=' + sid + '&driver_id=' + did);
    const by = {};
    d.rows.forEach(function (r) { by[r.phase] = r; });
    function fill(id, phase) {
      const r = by[phase] || {};
      const el = $('#' + id);
      if (!r || r.samples === 0) { el.textContent = '无数据'; return; }
      el.innerHTML = '<span style="font-size:12px">油门</span> ' + fmt(r.avg_throttle, 0) + '%<br>' +
        '<span style="font-size:12px">刹车</span> ' + fmt(r.brake_pct, 0) + '%';
    }
    fill('q5b', '前 30 s'); fill('q5d', '安全车中'); fill('q5a', '后 30 s');
    const w = d.window;
    $('#q5Msg').textContent = w.type + ' 窗口 · 第 ' + (w.lap || '?') + ' 圈开始 · ' +
      w.start.slice(11, 19) + ' → ' + (w.end || '?').slice(11, 19) + ' UTC · 每段 30 s';
    renderSQL('q5Sql', d.sql, null, 'Q5 · 三窗口聚合');
  } catch (e) {
    $('#q5Msg').textContent = 'Q5 不可用：' + e.message + '（本场可能没有安全车）';
    $('#q5b').textContent = '—'; $('#q5d').textContent = '—'; $('#q5a').textContent = '—';
  }
}