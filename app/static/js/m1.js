/* M1 ingest page */
async function init() {
  try {
    const d = await api('/api/ingest');
    const r = d.report || {};
    $('#rawPoints').textContent = wan(d.raw_car_points || 0);
    $('#alignedRows').textContent = wan(r.telemetry_aligned);
    $('#archiveRows').textContent = wan(r.telemetry_archive);
    $('#rmseSpeed').textContent = (r.rmse_speed_kmh_mean || 0).toFixed(2) + ' km/h';
    $('#mfFiles').textContent = fmt(d.manifest.files ? d.manifest.files.length : 0);
    $('#mfBytes').textContent = (d.raw_bytes / 1048576).toFixed(1) + ' MB';
    $('#mfTime').textContent = (d.manifest.generated_at || '—').slice(0, 19).replace('T', ' ');
    const files = (d.manifest.files || []).slice().sort(function (a, b) { return b.bytes - a.bytes; });
    $('#mfMax').textContent = files.length ? files[0].path.split('/').pop() : '—';
    renderManifest(files.slice(0, 12));
    renderTables(d.tables || []);
    renderAlignment(d.alignment || []);
    renderStamp(d.manifest.generated_at, r.generated_at);
  } catch (e) { console.error(e); }
}
function renderManifest(files) {
  renderTable('manifestTable', [
    { key: 'path', label: '文件' },
    { key: 'rows', label: '行数', num: true, render: function (v) { return v === null || v === undefined ? '—' : fmt(v); } },
    { key: 'bytes', label: '大小', num: true, render: function (v) { return (v / 1024).toFixed(0) + ' KB'; } },
    { key: 'sha256', label: 'SHA‑256', render: function (v) { return '<span class="mono">' + esc(String(v).slice(0, 12)) + '…</span>'; }, html: true }
  ], files, { mini: true });
}
function renderTables(tables) {
  const rows = (tables || []).filter(function (t) { return t.name.indexOf('_p') < 0; }).slice(0, 8);
  renderTable('tableSizes', [
    { key: 'name', label: '表' },
    { key: 'est_rows', label: '估算行数', num: true, render: function (v) { return wan(v); } },
    { key: 'bytes', label: '总大小', num: true, render: function (v) { return (v / 1048576).toFixed(2) + ' MB'; } }
  ], rows, { mini: true });
}
function renderAlignment(rows) {
  const clean = rows.map(function (r) {
    return {
      label: 'S' + r.session_id + ' · ' + r.driver_code,
      rmse: Number(r.rmse_speed_kmh),
      rows: Number(r.aligned_rows),
      rpm: Number(r.rmse_rpm)
    };
  });
  const chart = makeChart('rmseChart', baseGrid({
    grid: { left: 50, right: 20, top: 28, bottom: 56 },
    xAxis: axisX({ type: 'category', data: clean.map(function (x) { return x.label; }),
      axisLabel: { color: '#7c8a9c', fontSize: 9, rotate: 55 } }),
    yAxis: axisY('RMSE (km/h)'),
    series: [{ type: 'bar', name: 'speed RMSE', data: clean.map(function (x) { return x.rmse; }),
      itemStyle: { color: '#e10600', borderRadius: [3, 3, 0, 0] }, barMaxWidth: 14 }]
  }));
  renderTable('alignmentTableSlot', [
    { key: 'session_id', label: '场次', num: true },
    { key: 'driver_code', label: '车手' },
    { key: 'aligned_rows', label: '5 Hz 行数', num: true, render: function (v) { return fmt(v); } },
    { key: 'archive_rows', label: '归档行数', num: true, render: function (v) { return fmt(v); } },
    { key: 'rmse_speed_kmh', label: 'RMSE km/h', num: true },
    { key: 'rmse_rpm', label: 'RMSE rpm', num: true }
  ], rows.slice(0, 10), { mini: true });
  renderAlignSample();
}
async function renderAlignSample() {
  try {
    const t = await api('/api/telemetry?session_id=3&driver_id=1&lap_from=30&lap_to=31');
    const pts = t.points;
    if (!pts.length) return;
    const rel = relTime(pts);
    const chart = makeChart('alignChart', baseGrid({
      grid: { left: 56, right: 46, top: 34, bottom: 34 },
      xAxis: axisX({ name: '秒', nameTextStyle: { color: '#6f7f92', fontSize: 10 } }),
      yAxis: [axisY('km/h'), axisY('档位', { min: 0, max: 8, splitLine: { show: false } })],
      series: [
        { name: 'speed', type: 'line', data: pts.map(function (p, i) { return [rel[i], p.speed]; }), showSymbol: false, smooth: true,
          lineStyle: { width: 2, color: '#00e5c7' }, areaStyle: { color: 'rgba(0,229,199,.12)' } },
        { name: 'gear', type: 'step', yAxisIndex: 1, data: pts.map(function (p, i) { return [rel[i], p.n_gear]; }),
          showSymbol: false, lineStyle: { width: 1.4, color: '#ffd400' } }
      ]
    }));
  } catch (e) { console.error(e); }
}
function renderStamp(a, b) {
  $('#stamp').textContent = 'snapshot ' + (a || '—').slice(0, 19) + ' · etl ' + (b || '—').slice(0, 19);
}
document.addEventListener('DOMContentLoaded', init);