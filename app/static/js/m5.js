/* M5 optimizer lab */
let charts = {};
async function init() {
  try {
    const [ss, dd] = await Promise.all([api('/api/sessions'), api('/api/drivers')]);
    $('#sessionSel').innerHTML = ss.sessions.filter(function (s) { return s.session_type === 'R'; }).map(function (s) {
      return '<option value="' + s.session_id + '"' + (s.session_id === 3 ? ' selected' : '') + '>' + esc(s.label) + '</option>';
    }).join('');
    $('#driverSel').innerHTML = dd.drivers.map(function (d) {
      return '<option value="' + d.driver_id + '"' + (d.code === 'VER' ? ' selected' : '') + '>' + d.code + ' · ' + esc(d.constructor) + '</option>';
    }).join('');
    $('#runBtn').addEventListener('click', run);
    run();
  } catch (e) { console.error(e); }
}
function planRow(name, p) {
  return {
    name: name, node: p.node, rows: p.rows,
    buffers: (p.hit_blocks || 0) + (p.read_blocks || 0),
    exec: p.exec_ms, cost: p.total_cost
  };
}
async function run() {
  const sid = Number($('#sessionSel').value);
  const did = Number($('#driverSel').value);
  const lap = Number($('#lapNo').value);
  const sec = Number($('#seconds').value);
  $('#runBtn').disabled = true;
  try {
    const d = await api('/api/q7?session_id=' + sid + '&driver_id=' + did + '&lap=' + lap + '&seconds=' + sec);
    const on = d.aligned_index, off = d.aligned_seq, arc = d.archive;
    $('#onMs').textContent = fmt(on.exec_ms, 3) + ' ms';
    $('#offMs').textContent = fmt(off.exec_ms, 3) + ' ms';
    $('#arcMs').textContent = fmt(arc.exec_ms, 3) + ' ms';
    $('#onBuf').textContent = 'Buffers ' + ((on.hit_blocks || 0) + (on.read_blocks || 0)) + ' · rows ' + fmt(on.rows) + ' · ' + on.node;
    $('#offBuf').textContent = 'Buffers ' + ((off.hit_blocks || 0) + (off.read_blocks || 0)) + ' · rows ' + fmt(off.rows) + ' · ' + off.node;
    $('#arcBuf').textContent = 'Buffers ' + ((arc.hit_blocks || 0) + (arc.read_blocks || 0)) + ' · rows ' + fmt(arc.rows) + ' · ' + arc.node;
    $('#winChip').textContent = d.window.t0.slice(11, 19) + ' → ' + d.window.t1.slice(11, 19) + ' UTC';
    renderSQL('sqlOn', on.sql, on.exec_ms, 'Q7 · 索引开启');
    renderSQL('sqlOff', 'SET LOCAL enable_indexscan = off;\nSET LOCAL enable_indexonlyscan = off;\nSET LOCAL enable_bitmapscan = off;\nEXPLAIN (ANALYZE, BUFFERS) ' + off.sql, off.exec_ms, 'Q7 · 强制顺序扫描');
    renderTable('planTable', [
      { key: 'name', label: '路径' },
      { key: 'node', label: 'Node' },
      { key: 'rows', label: 'Rows', num: true, render: function (v) { return fmt(v); } },
      { key: 'buffers', label: 'Buffers', num: true },
      { key: 'exec', label: 'Exec ms', num: true, render: function (v) { return fmt(v, 3); } }
    ], [planRow('索引', on), planRow('顺序', off), planRow('归档', arc)], { mini: true });
    drawLayers(d.series_aligned, d.series_archive);
    await drawTradeoff(sid, did);
  } catch (e) {
    console.error(e);
    $('#winChip').textContent = '查询失败：' + e.message;
  } finally { $('#runBtn').disabled = false; }
}
function drawLayers(a, b) {
  if (!a || !a.length) return;
  const t0 = new Date(a[0].ts).getTime() / 1000;
  const sa = a.map(function (p) { return [new Date(p.ts).getTime() / 1000 - t0, p.speed]; });
  const sb = b.map(function (p) { return [new Date(p.ts_5s).getTime() / 1000 - t0, Number(p.avg_speed)]; });
  if (charts.layer) charts.layer.dispose();
  charts.layer = makeChart('layerChart', baseGrid({
    grid: { left: 54, right: 24, top: 34, bottom: 32 },
    xAxis: axisX({ name: '秒' }),
    yAxis: axisY('km/h'),
    series: [
      { name: '5 Hz aligned', type: 'line', data: sa, showSymbol: false, smooth: true, lineStyle: { width: 1.6, color: '#00e5c7' } },
      { name: '0.2 Hz archive', type: 'line', data: sb, showSymbol: true, symbolSize: 5, lineStyle: { width: 2, color: '#ff8a00' }, itemStyle: { color: '#ff8a00' } }
    ]
  }));
}
async function drawTradeoff(sid, did) {
  try {
    const d = await api('/api/lab/tradeoff?session_id=' + sid + '&driver_id=' + did);
    const pts = d.points;
    if (charts.trade) charts.trade.dispose();
    charts.trade = makeChart('tradeChart', baseGrid({
      grid: { left: 64, right: 40, top: 44, bottom: 50 },
      xAxis: axisX({ name: 'B / 秒（同一场次）', scale: true }),
      yAxis: axisY('中位查询延迟 (ms)', { scale: true }),
      tooltip: { formatter: function (p) { return p.name + '<br>bytes/s ' + p.value[0] + '<br>query ' + p.value[1] + ' ms'; } },
      series: [{
        type: 'scatter', data: pts.map(function (p) {
          return { name: p.label, value: [p.bytes_per_second, p.query_ms], symbolSize: 18 + p.rmse_vs_5hz * 0.8,
            itemStyle: { color: p.label.indexOf('5') === 0 ? '#e10600' : (p.label.indexOf('1') === 0 ? '#ffd400' : '#00e5c7') } };
        }),
        label: { show: true, formatter: function (p) { return p.name + '\n' + Number(p.value[1]).toFixed(2) + ' ms'; }, color: '#dfe8f4', fontSize: 11, position: 'right' }
      }]
    }));
    renderTable('tradeTable', [
      { key: 'label', label: '分辨率' },
      { key: 'rows', label: '行数', num: true, render: function (v) { return fmt(v); } },
      { key: 'bytes_per_row', label: 'B/row', num: true, render: function (v) { return fmt(v, 1); } },
      { key: 'bytes_per_second', label: 'B/s', num: true, render: function (v) { return fmt(v, 1); } },
      { key: 'bytes_total', label: 'KB', num: true, render: function (v) { return fmt(v, 1); } },
      { key: 'query_ms', label: '中位 ms', num: true, render: function (v) { return fmt(v, 3); } },
      { key: 'p95_ms', label: 'P95 ms', num: true, render: function (v) { return fmt(v, 3); } },
      { key: 'rmse_vs_5hz', label: 'RMSE km/h', num: true, render: function (v) { return fmt(v, 2); } }
    ], pts, { mini: true });
  } catch (e) { console.error(e); }
}
document.addEventListener('DOMContentLoaded', init);