/* Kernel lab: Q1/Q3/Q7 experiments + tradeoff */
(() => {
  const $ = (s) => document.querySelector(s);
  let seriesChart = null, tradeChart = null;
  const params = new URLSearchParams(location.search);
  let sessionId = Number(params.get('session_id') || 3);

  async function init() {
    const dd = await PW.api('/api/drivers');
    const wantDriver = Number(params.get('driver_id') || 0);
    $('#driver').innerHTML = dd.drivers.map(d => '<option value="' + d.driver_id + '"' + ((wantDriver ? d.driver_id === wantDriver : d.code === 'VER') ? ' selected' : '') + '>' + d.code + ' · ' + PW.esc(d.constructor) + '</option>').join('');
    if (params.get('query')) $('#query').value = params.get('query');
    if (params.get('lap')) $('#lap').value = params.get('lap');
    $('#runBtn').onclick = run;
    $('#query').onchange = syncControls;
    $('#layer').onchange = syncControls;
    syncControls();
    await run();
    await tradeoff();
  }

  function syncControls() {
    const q = $('#query').value;
    const layer = $('#layer'), index = $('#index');
    if (q === 'q1') { layer.value = 'aligned'; layer.disabled = true; }
    else if (q === 'q3') { layer.value = 'archive'; layer.disabled = true; }
    else { layer.disabled = false; }
    index.disabled = (q === 'q3');
    $('#runNote').textContent = q.toUpperCase() + ' · ' + layer.value + ' · index ' + index.value + ' · 90 s';
  }

  async function run() {
    const query = $('#query').value;
    const layer = $('#layer').value;
    const index = $('#index').value;
    const driver = Number($('#driver').value);
    const lap = Number($('#lap').value);
    const seconds = Number($('#seconds').value);
    $('#runBtn').disabled = true;
    try {
      const d = await PW.api('/api/experiments/run?query=' + query + '&session_id=' + sessionId + '&driver_id=' + driver +
        '&lap=' + lap + '&seconds=' + seconds + '&index=' + index + '&layer=' + layer);
      const p = d.plan || {};
      $('#planTag').textContent = d.query + ' / ' + (d.layer || '-') + ' / ' + (d.index || '-');
      $('#mNode').textContent = p.node || '—';
      $('#mExec').textContent = PW.fmt(p.exec_ms, 3) + ' ms';
      $('#mBuf').textContent = PW.fmt((p.hit_blocks || 0) + (p.read_blocks || 0));
      $('#mKb').textContent = PW.fmt(((p.hit_blocks || 0) + (p.read_blocks || 0)) * 8, 1);
      $('#mRows').textContent = PW.fmt(p.rows);
      renderPlan(d);
      if (d.query === 'Q1') {
        $('#rowBox').style.display = 'block';
        const r = d.row || {};
        $('#rowBox').textContent = 'avg_speed=' + PW.fmt(r.avg_speed_kmh, 1) + ' km/h · max_rpm=' + PW.fmt(r.max_rpm) +
          ' · drs=' + PW.fmt(r.drs_open_s, 1) + ' s · samples=' + PW.fmt(r.samples);
        if (seriesChart) { seriesChart.dispose(); seriesChart = null; }
      } else {
        $('#rowBox').style.display = 'none';
        drawSeries(d);
      }
      $('#runNote').textContent = d.query + ' · ' + (d.layer || '') + ' · index ' + (d.index || '') + ' · ' + new Date().toLocaleTimeString();
    } catch (e) {
      $('#runNote').textContent = 'ERR · ' + e.message;
    } finally {
      $('#runBtn').disabled = false;
    }
  }

  function renderPlan(d) {
    const p = d.plan || {};
    let txt = (p.sql || d.sql || '') + '\n\n';
    txt += JSON.stringify(p.plan || p, null, 2).slice(0, 12000);
    $('#planBox').innerHTML = '<div class="bar"><span>' + PW.esc(d.query || '') + ' · EXPLAIN (ANALYZE, BUFFERS)</span><span>' + PW.fmt(p.exec_ms, 3) + ' ms</span></div><pre>' + PW.esc(txt) + '</pre>';
  }

  function drawSeries(d) {
    const raw = d.series || [];
    if (!raw.length) { if (seriesChart) seriesChart.dispose(); seriesChart = null; return; }
    let vals;
    if (raw[0].epoch !== undefined) vals = raw.map(p => [Number(p.epoch) - Number(raw[0].epoch), p.speed || p.avg_speed]);
    else if (raw[0].ts !== undefined) vals = raw.map(p => [new Date(p.ts).getTime() / 1000 - new Date(raw[0].ts).getTime() / 1000, p.speed]);
    else if (raw[0].ts_5s !== undefined) vals = raw.map(p => [new Date(p.ts_5s).getTime() / 1000 - new Date(raw[0].ts_5s).getTime() / 1000, p.avg_speed]);
    else vals = raw.map((p, i) => [i * 5, p.avg_speed]);
    if (seriesChart) seriesChart.dispose();
    seriesChart = PW.chart('seriesChart', PW.baseChart({
      grid: { left: 46, right: 16, top: 14, bottom: 24 },
      xAxis: PW.axisX({ name: 's' }),
      yAxis: PW.axisY('km/h', { min: 0, max: 360 }),
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
      series: [{ name: d.layer === 'archive' ? '0.2 Hz avg' : '5 Hz speed', type: 'line', data: vals, smooth: false, showSymbol: false, lineStyle: { width: 1.3, color: d.layer === 'archive' ? '#F5A623' : '#00D26A' }, areaStyle: { color: 'rgba(0,210,106,.06)' } }]
    }));
  }

  async function tradeoff() {
    try {
      const d = await PW.api('/api/lab/tradeoff?session_id=3&driver_id=1');
      const pts = d.points || [];
      if (tradeChart) tradeChart.dispose();
      tradeChart = PW.chart('tradeChart', PW.baseChart({
        grid: { left: 54, right: 20, top: 18, bottom: 28 },
        xAxis: PW.axisX({ name: 'B/s', scale: true }),
        yAxis: PW.axisY('ms', { scale: true }),
        tooltip: { trigger: 'item', backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
        series: [{
          type: 'scatter',
          data: pts.map(p => ({ name: p.label, value: [p.bytes_per_second, p.query_ms], symbolSize: 10 + p.rmse_vs_5hz * 0.25, itemStyle: { color: p.label.indexOf('5') === 0 ? '#E10600' : (p.label.indexOf('1') === 0 ? '#F5A623' : '#00D26A') } })),
          label: { show: true, position: 'right', color: '#C9D1DC', fontSize: 9, formatter: p => p.name + ' ' + Number(p.value[1]).toFixed(2) + 'ms' }
        }]
      }));
      PW.table('tradeTable', [
        { key: 'label', label: '分辨率' },
        { key: 'rows', label: '行数', num: true, render: v => PW.fmt(v) },
        { key: 'bytes_per_second', label: 'B/s', num: true, render: v => PW.fmt(v, 1) },
        { key: 'query_ms', label: '中位 ms', num: true, render: v => PW.fmt(v, 3) },
        { key: 'p95_ms', label: 'P95 ms', num: true, render: v => PW.fmt(v, 3) },
        { key: 'rmse_vs_5hz', label: 'RMSE km/h', num: true, render: v => PW.fmt(v, 2) }
      ], pts);
    } catch (e) { console.error(e); }
  }

  document.addEventListener('DOMContentLoaded', init);
})();