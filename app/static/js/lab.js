/* Query lab: Q1/Q3/Q7 experiments + tradeoff */
(() => {
  const $ = (s) => document.querySelector(s);
  let seriesChart = null, tradeChart = null;
  const params = new URLSearchParams(location.search);
  let sessionId = Number(params.get('session_id') || 3);

  async function init() {
    const dd = await PW.api('/api/drivers?session_id=' + sessionId + '&only_with_data=1');
    const drivers = dd.drivers || [];
    const wantDriver = Number(params.get('driver_id') || 0);
    const fallback = drivers.find(d => d.code === 'VER') || drivers[0];
    if (!drivers.length) {
      $('#driver').innerHTML = '<option value="">No driver with telemetry in this session</option>';
    } else {
      $('#driver').innerHTML = drivers.map(d => '<option value="' + d.driver_id + '"' +
        ((wantDriver ? d.driver_id === wantDriver : (fallback && d.driver_id === fallback.driver_id)) ? ' selected' : '') +
        '>' + d.code + ' · ' + PW.esc(d.constructor) + '</option>').join('');
    }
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
    $('#runNote').textContent = q.toUpperCase() + ' · ' + layer.value + ' · index ' + index.value + ' · ' + $('#seconds').value + ' s';
  }

  async function run() {
    const query = $('#query').value;
    const layer = $('#layer').value;
    const index = $('#index').value;
    const driver = Number($('#driver').value);
    const lap = Number($('#lap').value);
    const seconds = Number($('#seconds').value);
    if (!driver) { $('#runNote').textContent = 'No available driver in this session'; return; }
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
      } else {
        $('#rowBox').style.display = 'none';
      }
      drawSeries(d);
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
    if (seriesChart) { seriesChart.dispose(); seriesChart = null; }
    if (!raw.length) {
      $('#seriesChart').innerHTML = '<div class="chart-empty">No telemetry in this window</div>';
      return;
    }
    $('#seriesChart').innerHTML = '';
    const first = raw[0];
    let xs;
    if (first.epoch !== undefined) {
      xs = raw.map(p => Number(p.epoch) - Number(first.epoch));
    } else if (first.ts !== undefined) {
      const t0 = new Date(first.ts).getTime() / 1000;
      xs = raw.map(p => new Date(p.ts).getTime() / 1000 - t0);
    } else if (first.ts_5s !== undefined) {
      const t0 = new Date(first.ts_5s).getTime() / 1000;
      xs = raw.map(p => new Date(p.ts_5s).getTime() / 1000 - t0);
    } else {
      xs = raw.map((p, i) => i * 5);
    }
    const speeds = raw.map(p => Number(p.speed !== undefined ? p.speed : (p.avg_speed !== undefined ? p.avg_speed : 0)));
    const rpmKey = first.rpm !== undefined ? 'rpm' : (first.avg_rpm !== undefined ? 'avg_rpm' : null);
    const hasRpm = rpmKey !== null;
    const color = d.layer === 'archive' ? '#F5A623' : '#00D26A';
    const series = [{
      name: d.layer === 'archive' ? '0.2 Hz speed' : '5 Hz speed',
      type: 'line', data: xs.map((x, i) => [x, speeds[i]]), smooth: false, showSymbol: false,
      lineStyle: { width: 1.6, color: color },
      areaStyle: { color: d.layer === 'archive' ? 'rgba(245,166,35,.07)' : 'rgba(0,210,106,.07)' }
    }];
    if (hasRpm) {
      series.push({
        name: 'rpm', type: 'line', yAxisIndex: 1, smooth: false, showSymbol: false,
        data: xs.map((x, i) => [x, Number(raw[i][rpmKey] || 0)]),
        lineStyle: { width: 1, color: '#F5A623', opacity: .75 }
      });
    }
    const yAxis = hasRpm
      ? [PW.axisY('km/h', { min: 0, max: 360 }), PW.axisY('rpm', { min: 0, max: 16000, splitLine: { show: false } })]
      : PW.axisY('km/h', { min: 0, max: 360 });
    seriesChart = PW.chart('seriesChart', PW.baseChart({
      grid: { left: 46, right: hasRpm ? 48 : 16, top: 24, bottom: 24 },
      legend: { show: true, top: 0, right: 8, itemWidth: 10, itemHeight: 2,
        textStyle: { color: '#9AA6B8', fontSize: 10.5 } },
      xAxis: PW.axisX({ name: 's' }),
      yAxis: yAxis,
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } },
        backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
      series: series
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
        tooltip: { trigger: 'item', backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 11 } },
        series: [{
          type: 'scatter',
          data: pts.map(p => ({ name: p.label, value: [p.bytes_per_second, p.query_ms], symbolSize: 10 + p.rmse_vs_5hz * 0.25,
            itemStyle: { color: p.label.indexOf('5') === 0 ? '#E10600' : (p.label.indexOf('1') === 0 ? '#F5A623' : '#00D26A') } })),
          label: { show: true, position: 'right', color: '#C9D1DC', fontSize: 10.5,
            formatter: p => p.name + ' ' + Number(p.value[1]).toFixed(2) + 'ms' }
        }]
      }));
      PW.table('tradeTable', [
        { key: 'label', label: 'Resolution' },
        { key: 'rows', label: 'Rows', num: true, render: v => PW.fmt(v) },
        { key: 'bytes_per_second', label: 'B/s', num: true, render: v => PW.fmt(v, 1) },
        { key: 'query_ms', label: 'Median ms', num: true, render: v => PW.fmt(v, 3) },
        { key: 'p95_ms', label: 'P95 ms', num: true, render: v => PW.fmt(v, 3) },
        { key: 'rmse_vs_5hz', label: 'RMSE km/h', num: true, render: v => PW.fmt(v, 2) }
      ], pts);
    } catch (e) { console.error(e); }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
