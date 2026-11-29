/* Race workbench: video sync + Q1/Q2/Q5/Q6 */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  let cfg = null, points = [], charts = {}, vid = null, offset = -0.8, anchorEpoch = 0, frameTime = null, playing = false;

  function initTabs() {
    $$('.tab').forEach(t => t.onclick = () => {
      $$('.tab').forEach(x => x.classList.toggle('active', x === t));
      $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
      if (t.dataset.tab === 'qualifying') { setSubtab('q2'); loadQualifying(); }
      if (t.dataset.tab === 'safety') loadSafety();
      Object.values(charts).forEach(c => { try { c.resize(); } catch (e) {} });
    });
    const params = new URLSearchParams(location.search);
    const tab = params.get('tab');
    if (tab) { const b = $$('.tab').find(x => x.dataset.tab === tab); if (b) b.click(); }
  }

  function setSubtab(name) {
    $$('.qtab').forEach(b => b.classList.toggle('active', b.dataset.q === name));
    const q2 = $('#q2Pane'), q6 = $('#q6Pane');
    if (q2) q2.style.display = name === 'q2' ? '' : 'none';
    if (q6) q6.style.display = name === 'q6' ? '' : 'none';
    if (name === 'q2' && charts.loss) setTimeout(() => { try { charts.loss.resize(); } catch (e) {} }, 0);
  }

  function initQSubtabs() {
    $$('.qtab').forEach(b => b.onclick = () => {
      setSubtab(b.dataset.q);
      if (b.dataset.q === 'q2' && !charts.loss) loadQualifying();
    });
    $('#qualiSession').onchange = loadQualifying;
  }

  async function initVideo() {
    vid = $('#vid');
    const ov = await PW.api('/api/overview');
    cfg = ov.video;
    if (!cfg.start_ts) { $('#syncTag').textContent = '视频未校准'; return; }
    anchorEpoch = new Date(cfg.start_ts).getTime() / 1000;
    offset = Number(cfg.offset_s || -0.8);
    const t0 = anchorEpoch - 2;
    $('#syncTag').textContent = 't = t_start + tvideo ' + (offset >= 0 ? '+' : '') + offset + 's';
    const d = await PW.api('/api/telemetry/window?session_id=' + cfg.session_id + '&driver_id=' + cfg.driver_id +
      '&start_ts=' + encodeURIComponent(new Date(t0 * 1000).toISOString()) + '&seconds=' + (cfg.duration_s + 4.2));
    points = d.points || [];
    vid.addEventListener('play', () => { playing = true; $('#playBtn').textContent = '暂停'; watchFrames(); });
    vid.addEventListener('pause', () => { playing = false; $('#playBtn').textContent = '播放'; syncUi(); });
    $('#playBtn').onclick = () => vid.paused ? vid.play() : vid.pause();
    $('#scrub').oninput = (e) => { vid.currentTime = Number(e.target.value); syncUi(); };
    $('#muteBtn').onclick = () => { vid.muted = !vid.muted; $('#muteBtn').textContent = vid.muted ? '静音' : '取消静音'; };
    vid.addEventListener('seeked', syncAfterFrame);
    vid.addEventListener('loadeddata', syncAfterFrame);
    $('#vid').addEventListener('timeupdate', syncUi);
    drawVideoCharts();
    watchFrames();
    syncUi();
  }

  function watchFrames() {
    if (!vid || !vid.requestVideoFrameCallback) return;
    vid.requestVideoFrameCallback((now, meta) => {
      if (meta && isFinite(meta.mediaTime)) frameTime = meta.mediaTime;
      syncUi();
      if (playing) watchFrames();
    });
  }
  function syncAfterFrame() {
    if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback((now, meta) => { if (meta && isFinite(meta.mediaTime)) frameTime = meta.mediaTime; syncUi(); });
    else setTimeout(syncUi, 100);
  }
  function nearest(epoch) {
    if (!points.length) return null;
    let lo = 0, hi = points.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (Number(points[m].epoch) < epoch) lo = m + 1; else hi = m; }
    const a = points[Math.max(0, lo - 1)], b = points[lo];
    return Math.abs(Number(a.epoch) - epoch) <= Math.abs(Number(b.epoch) - epoch) ? a : b;
  }
  function syncUi() {
    if (!points.length) return;
    const ct = (frameTime !== null ? frameTime : vid.currentTime);
    const p = nearest(anchorEpoch + ct + offset);
    $('#scrub').value = vid.currentTime;
    $('#timeLab').textContent = vid.currentTime.toFixed(2) + ' / ' + (vid.duration || cfg.duration_s).toFixed(2);
    $('#vtime').textContent = ct.toFixed(2) + 's';
    const cl = $('#cursorLab'); if (cl) cl.textContent = 'TV ' + ct.toFixed(2) + ' / DB ' + (ct + offset).toFixed(2);
    if (!p) return;
    $('#hSpeed').textContent = p.speed;
    $('#hGear').textContent = p.n_gear;
    $('#hRpm').textContent = PW.fmt(p.rpm);
    $('#hBrake').textContent = p.brake ? 'ON' : 'OFF';
    $('#hThr').textContent = p.throttle;
    $('#thrBar').style.width = p.throttle + '%';
    $('#brkBar').style.width = (p.brake ? 100 : 0) + '%';
    $('#drsLamp').classList.toggle('on', Number(p.drs) >= 10);
    $('#hDrs').textContent = Number(p.drs) >= 10 ? 'OPEN' : 'CLOSED';
    const cs = ct;
    if (charts.speed) charts.speed.setOption({ series: [
      { id: 'speed', markLine: { animation: false, data: [{ xAxis: cs }] } },
      { id: 'cursor', data: [[cs, p.speed]] }
    ] }, { lazyUpdate: false });
    if (charts.gear) charts.gear.setOption({ series: [
      { id: 'gear', markLine: { animation: false, data: [{ xAxis: cs }] } }
    ] }, { lazyUpdate: false });
  }

  function drawVideoCharts() {
    const xs = points.map(p => Number(p.epoch) - anchorEpoch - offset);
    const speed = points.map((p, i) => [xs[i], p.speed]);
    const rpm = points.map((p, i) => [xs[i], p.rpm]);
    const gear = points.map((p, i) => [xs[i], p.n_gear]);
    const thr = points.map((p, i) => [xs[i], p.throttle]);
    const brake = points.map((p, i) => [xs[i], p.brake ? 100 : 0]);
    const maxX = cfg.duration_s + 1;
    const common = {
      grid: { left: 44, right: 44, top: 16, bottom: 22 },
      xAxis: PW.axisX({ min: -1.2, max: maxX, axisLabel: { color: '#7E8794', fontSize: 9, formatter: v => v.toFixed(0) + 's' } })
    };
    charts.speed = PW.chart('speedChart', PW.baseChart(Object.assign({}, common, {
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
      yAxis: [PW.axisY('km/h', { min: 0, max: 360 }), PW.axisY('rpm', { min: 0, max: 15000, splitLine: { show: false } })],
      series: [
        { id: 'speed', name: 'SPEED', type: 'line', data: speed, smooth: false, showSymbol: false, lineStyle: { width: 1.4, color: '#00D26A' }, markLine: { animation: false, symbol: 'none', lineStyle: { color: '#E10600', width: 1.2 }, label: { show: false }, data: [{ xAxis: 0 }] } },
        { id: 'rpm', name: 'RPM', type: 'line', data: rpm, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#F5A623' } },
        { id: 'cursor', type: 'scatter', data: [], symbolSize: 7, z: 20, silent: true, itemStyle: { color: '#fff', borderColor: '#E10600', borderWidth: 2 } }
      ]
    })));
    charts.gear = PW.chart('gearChart', PW.baseChart(Object.assign({}, common, {
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
      yAxis: [PW.axisY('gear', { min: 0, max: 8, splitLine: { show: false } }), PW.axisY('%', { min: 0, max: 100, splitLine: { show: false } })],
      series: [
        { id: 'gear', name: 'GEAR', type: 'line', step: 'end', data: gear, smooth: false, showSymbol: false, lineStyle: { width: 1.4, color: '#E6E9EF' }, markLine: { animation: false, symbol: 'none', lineStyle: { color: '#E10600', width: 1.2 }, label: { show: false }, data: [{ xAxis: 0 }] } },
        { id: 'thr', name: 'THROTTLE', type: 'line', data: thr, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#00D26A' } },
        { id: 'brk', name: 'BRAKE', type: 'line', step: 'end', data: brake, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#E10600' } }
      ]
    })));
    const seekByPixel = (el, ev) => {
      const rect = el.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const sec = charts.speed.convertFromPixel({ gridIndex: 0 }, [px, 0])[0];
      if (isFinite(sec)) { vid.currentTime = Math.max(0, Math.min(cfg.duration_s, sec)); syncUi(); }
    };
    ['speedChart', 'gearChart'].forEach(id => document.getElementById(id).addEventListener('click', e => seekByPixel(document.getElementById(id), e)));
  }

  async function loadQ1() {
    const a = Number($('#lapFrom').value), b = Number($('#lapTo').value);
    try {
      const d = await PW.api('/api/q1?session_id=3&driver_id=1&lap_from=' + a + '&lap_to=' + b);
      if (d.row) {
        $('#q1Speed').innerHTML = PW.fmt(d.row.avg_speed_kmh, 1) + '<small>km/h</small>';
        $('#q1Rpm').textContent = PW.fmt(d.row.max_rpm);
        $('#q1Drs').innerHTML = PW.fmt(d.row.drs_open_s, 1) + '<small>s</small>';
        $('#q1Samples').textContent = PW.fmt(d.row.samples);
      }
    } catch (e) { console.error(e); }
  }

  async function loadQualifying() {
    setSubtab('q2');
    const sid = Number($('#qualiSession').value);
    try {
      const d = await PW.api('/api/q2?session_id=' + sid);
      const rows = d.rows || [];
      $('#q2Tag').textContent = rows.length + ' drivers';
      if (charts.loss) charts.loss.dispose();
      charts.loss = PW.chart('lossChart', PW.baseChart({
        grid: { left: 44, right: 14, top: 18, bottom: 30 },
        xAxis: PW.axisX({ type: 'category', data: rows.map(r => r.code), axisLabel: { color: '#7E8794', fontSize: 9 } }),
        yAxis: PW.axisY('%'),
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
        series: [
          { name: 'S1', type: 'bar', data: rows.map(r => r.loss1), itemStyle: { color: '#F5A623' }, barMaxWidth: 8 },
          { name: 'S2', type: 'bar', data: rows.map(r => r.loss2), itemStyle: { color: '#6F8FB8' }, barMaxWidth: 8 },
          { name: 'S3', type: 'bar', data: rows.map(r => r.loss3), itemStyle: { color: '#E10600' }, barMaxWidth: 8 }
        ]
      }));
      PW.table('sectorTable', [
        { key: 'code', label: '车手', cls: 'code' },
        { key: 'best_lap_s', label: '最快圈', num: true, render: v => Number(v).toFixed(3) },
        { key: 's1', label: 'S1 ms', num: true },
        { key: 's2', label: 'S2 ms', num: true },
        { key: 's3', label: 'S3 ms', num: true },
        { key: 'worst_sector', label: '最差', render: v => '<span class="tag red">' + PW.esc(v) + '</span>', html: true }
      ], rows);
      const q6 = await PW.api('/api/q6');
      PW.table('q6Table', [
        { key: 'code', label: '车手', cls: 'code' },
        { key: 'races', label: '站数', num: true },
        { key: 'laps', label: '有效圈', num: true },
        { key: 'stddev_ms', label: '平均标准差 ms', num: true, render: v => PW.fmt(v, 1) },
        { key: 'avg_ms', label: '平均圈时 ms', num: true, render: v => PW.fmt(v, 1) },
        { key: 'cv_pct', label: '变异系数 %', num: true, render: v => '<b>' + Number(v).toFixed(2) + '</b>', html: true }
      ], q6.rows || []);
    } catch (e) { console.error(e); }
  }

  async function loadSafety() {
    try {
      const d = await PW.api('/api/q5?session_id=3&driver_id=1');
      const rows = d.rows || [];
      const vals = {}; rows.forEach(r => vals[r.phase] = r);
      const fmt = (r) => r && r.samples ? '<span class="mono">' + PW.fmt(r.avg_throttle, 0) + '%</span><div class="tiny dim">刹车 ' + PW.fmt(r.brake_pct, 0) + '%</div>' : '—';
      $('#q5b').innerHTML = fmt(vals['前 30 s']);
      $('#q5d').innerHTML = fmt(vals['安全车中']);
      $('#q5a').innerHTML = fmt(vals['后 30 s']);
      $('#q5Note').textContent = '窗口 ' + d.window.start.slice(11, 19) + ' → ' + (d.window.end || '').slice(11, 19) + ' UTC · 第 ' + (d.window.lap || '?') + ' 圈';
      if (charts.q5) charts.q5.dispose();
      charts.q5 = PW.chart('q5Chart', PW.baseChart({
        grid: { left: 40, right: 12, top: 14, bottom: 24 },
        xAxis: PW.axisX({ type: 'category', data: rows.map(r => r.phase), axisLabel: { color: '#7E8794', fontSize: 9 } }),
        yAxis: PW.axisY('%'),
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
        series: [
          { name: 'THROTTLE', type: 'bar', data: rows.map(r => r.avg_throttle), itemStyle: { color: '#00D26A' }, barMaxWidth: 22 },
          { name: 'BRAKE', type: 'bar', data: rows.map(r => r.brake_pct), itemStyle: { color: '#E10600' }, barMaxWidth: 22 }
        ]
      }));
      PW.table('q5Table', [
        { key: 'phase', label: '阶段' },
        { key: 'avg_speed', label: 'km/h', num: true, render: v => PW.fmt(v, 1) },
        { key: 'avg_throttle', label: '油门 %', num: true, render: v => PW.fmt(v, 1) },
        { key: 'brake_pct', label: '刹车 %', num: true, render: v => PW.fmt(v, 1) },
        { key: 'samples', label: '采样', num: true }
      ], rows);
    } catch (e) { $('#q5Note').textContent = '本场无安全车窗口 / ' + e.message; }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    initTabs();
    $('#q1Btn').onclick = loadQ1;
    initQSubtabs();
    try { await initVideo(); } catch (e) { console.error(e); $('#syncTag').textContent = '视频初始化失败'; }
    loadQ1();
  });
})();