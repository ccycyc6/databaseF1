/* Race workbench: 3-case story + video/telemetry sync */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const state = { cases: [], active: null, points: [], charts: {}, vid: null, frameTime: null, playing: false, token: 0, offset: 0, startEpoch: 0, layer: 'aligned' };

  function activateTab(name) {
    const btn = $$('.tab').find(x => x.dataset.tab === name);
    if (!btn) return;
    $$('.tab').forEach(x => x.classList.toggle('active', x === btn));
    $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
    if (name === 'qualifying') { setSubtab('q2'); loadQualifying(state.active); }
    if (name === 'safety') loadSafety(state.active);
    Object.values(state.charts).forEach(c => { try { c.resize(); } catch (e) {} });
  }

  function setSubtab(name) {
    $$('.qtab').forEach(b => b.classList.toggle('active', b.dataset.q === name));
    const q2 = $('#q2Pane'), q6 = $('#q6Pane');
    if (q2) q2.style.display = name === 'q2' ? '' : 'none';
    if (q6) q6.style.display = name === 'q6' ? '' : 'none';
    if (name === 'q2' && state.charts.loss) setTimeout(() => { try { state.charts.loss.resize(); } catch (e) {} }, 0);
  }

  function initQSubtabs() {
    $$('.qtab').forEach(b => b.onclick = () => {
      setSubtab(b.dataset.q);
      if (b.dataset.q === 'q2' && !state.charts.loss) loadQualifying(state.active);
    });
    $('#qualiSession').onchange = () => loadQualifying(state.active);
  }

  async function init() {
    const ov = await PW.api('/api/overview');
    const v = ov.video || {};
    state.cases = (v.cases && v.cases.length) ? v.cases : [legacyCase(v)];
    state.vid = $('#vid');
    bindVideo();
    $$('.tab').forEach(t => t.onclick = () => activateTab(t.dataset.tab));
    $$('.case-btn').forEach(b => b.onclick = () => switchCase(b.dataset.case));
    $$('.layer-btn').forEach(b => b.onclick = () => switchLayer(b.dataset.layer));
    const params = new URLSearchParams(location.search);
    const wanted = params.get('case') || state.cases[0].id;
    await switchCase(wanted);
    const tab = params.get('tab');
    if (tab && tab !== 'telemetry') activateTab(tab);
  }

  function legacyCase(v) {
    return Object.assign({ id: 'chain', index: 3, title: 'Chain Reaction', subtitle: 'Spanish GP · Safety Car Restart',
      session_id: v.session_id || 3, driver_id: v.driver_id || 1, driver_code: v.driver_code || 'VER',
      video: v.video || '/static/video/spain_ver_sc_restart.mp4', duration_s: v.duration_s || 29.17,
      start_ts: v.start_ts, offset_s: v.offset_s || 0, anchor_sec: v.anchor_sec || 19.4,
      lap_from: 40, lap_to: 40, quali_session: 6, tag: 'SC RESTART', fault: 'Safety Car Restart',
      theme: 'green', pu_driver: v.driver_id || 1 }, v);
  }

  function bindVideo() {
    const vid = state.vid;
    vid.addEventListener('play', () => {
      state.playing = true; $('#playBtn').textContent = 'Pause'; watchFrames(state.token);
    });
    vid.addEventListener('pause', () => { state.playing = false; $('#playBtn').textContent = 'Play'; syncUi(); });
    vid.addEventListener('seeked', syncAfterFrame);
    vid.addEventListener('loadeddata', syncAfterFrame);
    vid.addEventListener('timeupdate', syncUi);
    $('#playBtn').onclick = () => vid.paused ? vid.play() : vid.pause();
    $('#scrub').oninput = (e) => { vid.currentTime = Number(e.target.value); syncUi(); };
    $('#muteBtn').onclick = () => { vid.muted = !vid.muted; $('#muteBtn').textContent = vid.muted ? 'Mute' : 'Unmute'; };
    ['speedChart', 'gearChart'].forEach(id => document.getElementById(id).addEventListener('click', (ev) => {
      if (!state.charts.speed) return;
      const rect = ev.currentTarget.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const sec = state.charts.speed.convertFromPixel({ gridIndex: 0 }, [px, 0])[0];
      if (isFinite(sec)) { vid.currentTime = Math.max(0, Math.min(state.active.duration_s, sec)); syncUi(); }
    }));
  }

  async function switchCase(id) {
    const c = state.cases.find(x => x.id === id) || state.cases[0];
    if (!c) return;
    const token = ++state.token;
    state.active = c;
    state.frameTime = null;
    state.playing = false;
    state.points = [];
    const vid = state.vid;
    vid.pause();
    $$('.case-btn').forEach(b => b.classList.toggle('active', b.dataset.case === c.id));
    $('#caseTag').textContent = ('0' + c.index).slice(-2) + ' · ' + c.tag;
    $('#caseDesc').textContent = c.subtitle + ' · ' + c.fault;
    $('#videoTitle').textContent = c.subtitle;
    $('#vDriver').textContent = 'ONBOARD · ' + c.driver_code;
    $('#puLink').href = '/pu?driver=' + (c.pu_driver || c.driver_id) + '&from=race';
    const lab = '/lab?query=q7&session_id=' + c.session_id + '&driver_id=' + c.driver_id + '&lap=' + c.lap_from;
    $('#labLink').href = lab;
    PW.setLabLink(lab);
    $('#lapFrom').value = c.lap_from;
    $('#lapTo').value = c.lap_to;
    if (c.quali_session) $('#qualiSession').value = c.quali_session;
    const hud = document.querySelector('.hud');
    if (hud) { hud.classList.remove('hud-flash'); void hud.offsetWidth; hud.classList.add('hud-flash'); }
    state.startEpoch = Date.parse(c.start_ts) / 1000;
    state.offset = Number(c.offset_s || 0);
    state.layer = 'aligned';
    $$('.layer-btn').forEach(b => b.classList.toggle('active', b.dataset.layer === 'aligned'));
    $('#layerHint').textContent = '25:1 downsample · sparser curve';
    $('#syncTag').textContent = 't = start + tvideo ' + (state.offset >= 0 ? '+' : '') + state.offset + 's';
    $('#scrub').max = c.duration_s;
    $('#scrub').value = 0;
    $('#timeLab').textContent = '0.00 / ' + Number(c.duration_s).toFixed(2);
    $('#vtime').textContent = '0.00s';
    const meta = document.getElementById('metastrip');
    if (meta && meta.firstElementChild) meta.firstElementChild.textContent =
      c.subtitle + '  |  SESSION ' + c.session_id + '  |  DRIVER ' + c.driver_code + '  |  PARTITION: telemetry_aligned_p' + c.session_id;
    vid.src = c.video;
    vid.load();
    await loadWindow(c, token);
    if (token !== state.token) return;
    syncUi();
    loadQ1(c);
    const activeTab = document.querySelector('.tab.active');
    if (activeTab && activeTab.dataset.tab !== 'telemetry') activateTab(activeTab.dataset.tab);
    syncAfterFrame();
  }

  async function loadWindow(c, token) {
    const t0 = state.startEpoch - 2;
    const d = await PW.api('/api/telemetry/window?session_id=' + c.session_id + '&driver_id=' + c.driver_id +
      '&start_ts=' + encodeURIComponent(new Date(t0 * 1000).toISOString()) + '&seconds=' + (Number(c.duration_s) + 4.2) +
      '&layer=' + state.layer);
    if (token !== state.token) return;
    state.points = d.points || [];
    drawCharts(c);
    syncUi();
  }

  async function switchLayer(layer) {
    if (!state.active || layer === state.layer) return;
    state.layer = layer;
    $$('.layer-btn').forEach(b => b.classList.toggle('active', b.dataset.layer === layer));
    $('#layerHint').textContent = layer === 'archive' ? '0.2 Hz · 25:1 downsample · sparser curve' : '5 Hz · 0.2 s aligned';
    await loadWindow(state.active, state.token);
  }

  function watchFrames(token) {
    const vid = state.vid;
    if (!vid || !vid.requestVideoFrameCallback) return;
    vid.requestVideoFrameCallback((now, meta) => {
      if (token !== state.token) return;
      if (meta && isFinite(meta.mediaTime)) state.frameTime = meta.mediaTime;
      syncUi();
      if (state.playing) watchFrames(token);
    });
  }
  function syncAfterFrame() {
    const vid = state.vid, token = state.token;
    if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback((now, meta) => {
      if (token !== state.token) return;
      if (meta && isFinite(meta.mediaTime)) state.frameTime = meta.mediaTime;
      syncUi();
    });
    else setTimeout(syncUi, 100);
  }
  function nearest(epoch) {
    const pts = state.points;
    if (!pts.length) return null;
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (Number(pts[m].epoch) < epoch) lo = m + 1; else hi = m; }
    const a = pts[Math.max(0, lo - 1)], b = pts[lo];
    return Math.abs(Number(a.epoch) - epoch) <= Math.abs(Number(b.epoch) - epoch) ? a : b;
  }
  function syncUi() {
    if (!state.vid) return;
    const vid = state.vid;
    const ct = (state.frameTime !== null ? state.frameTime : vid.currentTime);
    $('#scrub').value = vid.currentTime;
    $('#timeLab').textContent = vid.currentTime.toFixed(2) + ' / ' + (state.active ? Number(state.active.duration_s).toFixed(2) : '—');
    $('#vtime').textContent = ct.toFixed(2) + 's';
    const cl = $('#cursorLab'); if (cl) cl.textContent = 'TV ' + ct.toFixed(2) + ' / DB ' + (ct + state.offset).toFixed(2);
    const p = nearest(state.startEpoch + ct + state.offset);
    if (!p) return;
    $('#hSpeed').textContent = PW.fmt(p.speed, 0);
    $('#hGear').textContent = p.n_gear;
    $('#hRpm').textContent = PW.fmt(p.rpm);
    $('#hBrake').textContent = Number(p.brake) > 0 ? 'ON' : 'OFF';
    $('#hThr').textContent = PW.fmt(p.throttle, 0);
    $('#thrBar').style.width = Math.max(0, Math.min(100, Number(p.throttle) || 0)) + '%';
    $('#brkBar').style.width = Math.max(0, Math.min(100, Number(p.brake) || 0)) + '%';
    $('#drsLamp').classList.toggle('on', Number(p.drs) >= 10);
    $('#hDrs').textContent = Number(p.drs) >= 10 ? 'OPEN' : 'CLOSED';
    if (state.charts.speed) state.charts.speed.setOption({ series: [
      { id: 'speed', markLine: { animation: false, data: [{ xAxis: ct }] } },
      { id: 'cursor', data: [[ct, p.speed]] }
    ] }, { lazyUpdate: false });
    if (state.charts.gear) state.charts.gear.setOption({ series: [
      { id: 'gear', markLine: { animation: false, data: [{ xAxis: ct }] } }
    ] }, { lazyUpdate: false });
  }

  function drawCharts(c) {
    const xs = state.points.map(p => Number(p.epoch) - state.startEpoch - state.offset);
    const speed = state.points.map((p, i) => [xs[i], p.speed]);
    const rpm = state.points.map((p, i) => [xs[i], p.rpm]);
    const gear = state.points.map((p, i) => [xs[i], p.n_gear]);
    const thr = state.points.map((p, i) => [xs[i], p.throttle]);
    const brake = state.points.map((p, i) => [xs[i], p.brake ? 100 : 0]);
    const xMin = -2 - state.offset;
    const xMax = Number(c.duration_s) + 1;
    const common = {
      grid: { left: 40, right: 40, top: 12, bottom: 20 },
      xAxis: PW.axisX({ min: xMin, max: xMax, axisLabel: { color: '#9AA6B8', fontSize: 10.5, formatter: v => v.toFixed(0) + 's' } })
    };
    if (state.charts.speed) state.charts.speed.dispose();
    if (state.charts.gear) state.charts.gear.dispose();
    state.charts.speed = PW.chart('speedChart', PW.baseChart(Object.assign({}, common, {
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
      yAxis: [PW.axisY('km/h', { min: 0, max: 360 }), PW.axisY('rpm', { min: 0, max: 15000, splitLine: { show: false } })],
      series: [
        { id: 'speed', name: 'SPEED', type: 'line', data: speed, smooth: false, showSymbol: false, lineStyle: { width: 1.4, color: '#00D26A' }, markLine: { animation: false, symbol: 'none', lineStyle: { color: '#E10600', width: 1.2 }, label: { show: false }, data: [{ xAxis: 0 }] } },
        { id: 'rpm', name: 'RPM', type: 'line', data: rpm, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#F5A623' } },
        { id: 'cursor', type: 'scatter', data: [], symbolSize: 7, z: 20, silent: true, itemStyle: { color: '#fff', borderColor: '#E10600', borderWidth: 2 } }
      ]
    })));
    state.charts.gear = PW.chart('gearChart', PW.baseChart(Object.assign({}, common, {
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
      yAxis: [PW.axisY('gear', { min: 0, max: 8, splitLine: { show: false } }), PW.axisY('%', { min: 0, max: 100, splitLine: { show: false } })],
      series: [
        { id: 'gear', name: 'GEAR', type: 'line', step: 'end', data: gear, smooth: false, showSymbol: false, lineStyle: { width: 1.4, color: '#E6E9EF' }, markLine: { animation: false, symbol: 'none', lineStyle: { color: '#E10600', width: 1.2 }, label: { show: false }, data: [{ xAxis: 0 }] } },
        { id: 'thr', name: 'THROTTLE', type: 'line', data: thr, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#00D26A' } },
        { id: 'brk', name: 'BRAKE', type: 'line', step: 'end', data: brake, yAxisIndex: 1, smooth: false, showSymbol: false, lineStyle: { width: 1, color: '#E10600' } }
      ]
    })));
  }

  async function loadQ1(c) {
    if (!c) c = state.active;
    if (!c) return;
    const a = Number($('#lapFrom').value), b = Number($('#lapTo').value);
    try {
      const d = await PW.api('/api/q1?session_id=' + c.session_id + '&driver_id=' + c.driver_id + '&lap_from=' + a + '&lap_to=' + b);
      if (d.row) {
        $('#q1Speed').innerHTML = PW.fmt(d.row.avg_speed_kmh, 1) + '<small>km/h</small>';
        $('#q1Rpm').textContent = PW.fmt(d.row.max_rpm);
        $('#q1Drs').innerHTML = PW.fmt(d.row.drs_open_s, 1) + '<small>s</small>';
        $('#q1Samples').textContent = PW.fmt(d.row.samples);
      }
    } catch (e) { console.error(e); }
  }

  async function loadQualifying(c) {
    if (!state.active) return;
    setSubtab('q2');
    const sid = Number($('#qualiSession').value);
    try {
      const d = await PW.api('/api/q2?session_id=' + sid);
      const rows = d.rows || [];
      $('#q2Tag').textContent = rows.length + ' drivers';
      if (state.charts.loss) state.charts.loss.dispose();
      state.charts.loss = PW.chart('lossChart', PW.baseChart({
        grid: { left: 44, right: 12, top: 10, bottom: 24 },
        xAxis: PW.axisX({ type: 'category', data: rows.map(r => r.code), axisLabel: { color: '#9AA6B8', fontSize: 10 } }),
        yAxis: PW.axisY('%'),
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
        series: [
          { name: 'S1', type: 'bar', data: rows.map(r => r.loss1), itemStyle: { color: '#F5A623' }, barMaxWidth: 7 },
          { name: 'S2', type: 'bar', data: rows.map(r => r.loss2), itemStyle: { color: '#6F8FB8' }, barMaxWidth: 7 },
          { name: 'S3', type: 'bar', data: rows.map(r => r.loss3), itemStyle: { color: '#E10600' }, barMaxWidth: 7 }
        ]
      }));
      PW.table('sectorTable', [
        { key: 'code', label: 'Driver', cls: 'code' },
        { key: 'best_lap_s', label: 'Best Lap', num: true, render: v => Number(v).toFixed(3) },
        { key: 's1', label: 'S1 ms', num: true },
        { key: 's2', label: 'S2 ms', num: true },
        { key: 's3', label: 'S3 ms', num: true },
        { key: 'worst_sector', label: 'Worst', render: v => '<span class="tag red">' + PW.esc(v) + '</span>', html: true }
      ], rows);
      const q6 = await PW.api('/api/q6');
      PW.table('q6Table', [
        { key: 'code', label: 'Driver', cls: 'code' },
        { key: 'races', label: 'Rounds', num: true },
        { key: 'laps', label: 'Clean Laps', num: true },
        { key: 'stddev_ms', label: 'Avg StdDev ms', num: true, render: v => PW.fmt(v, 1) },
        { key: 'avg_ms', label: 'Avg Lap ms', num: true, render: v => PW.fmt(v, 1) },
        { key: 'cv_pct', label: 'CV %', num: true, render: v => '<b>' + Number(v).toFixed(2) + '</b>', html: true }
      ], q6.rows || []);
    } catch (e) { console.error(e); }
  }

  async function loadSafety(c) {
    if (!c) c = state.active;
    if (!c) return;
    try {
      const d = await PW.api('/api/q5?session_id=' + c.session_id + '&driver_id=' + c.driver_id);
      const rows = d.rows || [];
      const vals = {}; rows.forEach(r => vals[r.phase] = r);
      const fmt = (r) => r && r.samples ? '<span class="mono">' + PW.fmt(r.avg_throttle, 0) + '%</span><div class="tiny dim">Brake ' + PW.fmt(r.brake_pct, 0) + '%</div>' : '—';
      $('#q5b').innerHTML = fmt(vals['Before 30s']);
      $('#q5d').innerHTML = fmt(vals['Safety Car']);
      $('#q5a').innerHTML = fmt(vals['After 30s']);
      $('#q5Note').textContent = 'Window ' + d.window.start.slice(11, 19) + ' → ' + (d.window.end || '').slice(11, 19) + ' UTC · Lap ' + (d.window.lap || '?');
      if (state.charts.q5) state.charts.q5.dispose();
      state.charts.q5 = PW.chart('q5Chart', PW.baseChart({
        grid: { left: 40, right: 12, top: 10, bottom: 20 },
        xAxis: PW.axisX({ type: 'category', data: rows.map(r => r.phase), axisLabel: { color: '#9AA6B8', fontSize: 10.5 } }),
        yAxis: PW.axisY('%'),
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
        series: [
          { name: 'THROTTLE', type: 'bar', data: rows.map(r => r.avg_throttle), itemStyle: { color: '#00D26A' }, barMaxWidth: 20 },
          { name: 'BRAKE', type: 'bar', data: rows.map(r => r.brake_pct), itemStyle: { color: '#E10600' }, barMaxWidth: 20 }
        ]
      }));
      PW.table('q5Table', [
        { key: 'phase', label: 'Phase' },
        { key: 'avg_speed', label: 'km/h', num: true, render: v => PW.fmt(v, 1) },
        { key: 'avg_throttle', label: 'Throttle %', num: true, render: v => PW.fmt(v, 1) },
        { key: 'brake_pct', label: 'Brake %', num: true, render: v => PW.fmt(v, 1) },
        { key: 'samples', label: 'Samples', num: true }
      ], rows);
    } catch (e) { $('#q5Note').textContent = 'No safety-car window in this session / ' + e.message; }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    initQSubtabs();
    $('#q1Btn').onclick = () => loadQ1(state.active);
    try { await init(); } catch (e) { console.error(e); }
  });
})();