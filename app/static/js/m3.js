/* M3 qualifying sectors */
let chart = null;
async function init() {
  try {
    const ss = await api('/api/sessions');
    const q = ss.sessions.filter(function (s) { return s.session_type === 'Q'; });
    $('#sessionSel').innerHTML = q.map(function (s) {
      return '<option value="' + s.session_id + '"' + (s.session_id === 6 ? ' selected' : '') + '>' + esc(s.label) + '</option>';
    }).join('');
    $('#runBtn').addEventListener('click', run);
    $('#sessionSel').addEventListener('change', run);
    run();
    runQ6();
  } catch (e) { console.error(e); }
}
async function run() {
  const sid = Number($('#sessionSel').value);
  try {
    const d = await api('/api/q2?session_id=' + sid);
    const rows = d.rows;
    if (!rows.length) return;
    const best = rows[0];
    $('#bestLap').textContent = secs(best.best_lap_s * 1000);
    $('#bestLapWho').textContent = best.code + ' · 全场最快';
    $('#bestS1').textContent = secs(best.s1);
    $('#bestS3').textContent = secs(best.s3);
    let worst = rows[0];
    rows.forEach(function (r) { if (Number(r.max_loss_pct) > Number(worst.max_loss_pct)) worst = r; });
    $('#maxLoss').textContent = pct(worst.max_loss_pct);
    $('#maxLossWho').textContent = worst.code + ' · ' + worst.worst_sector;
    $('#sessionChip').textContent = $('#sessionSel').selectedOptions[0].textContent;
    $('#lapChip').textContent = rows.length + ' 位车手 · 最快圈';
    draw(rows);
    renderTable('sectorTable', [
      { key: 'code', label: '车手', cls: 'code' },
      { key: 'best_lap_s', label: '最快圈 (s)', num: true, render: function (v) { return secs(v * 1000); } },
      { key: 's1', label: 'S1 ms', num: true },
      { key: 's2', label: 'S2 ms', num: true },
      { key: 's3', label: 'S3 ms', num: true },
      { key: 'loss1', label: 'S1 损失', num: true, render: function (v) { return pct(v); } },
      { key: 'loss2', label: 'S2 损失', num: true, render: function (v) { return pct(v); } },
      { key: 'loss3', label: 'S3 损失', num: true, render: function (v) { return pct(v); } },
      { key: 'worst_sector', label: '最差分段', render: function (v) { return '<span class="chip red">' + esc(v) + '</span>'; }, html: true }
    ], rows, { mini: false });
    renderSQL('q2Sql', d.sql, d.elapsed_ms, 'Q2 · 分段损失排名');
  } catch (e) { console.error(e); }
}
function draw(rows) {
  const codes = rows.map(function (r) { return r.code; });
  if (chart) chart.dispose();
  chart = makeChart('lossChart', baseGrid({
    grid: { left: 54, right: 24, top: 36, bottom: 52 },
    xAxis: axisX({ type: 'category', data: codes, axisLabel: { color: '#9aa8b9', fontSize: 10, rotate: 0 } }),
    yAxis: axisY('相对最快分段损失 (%)'),
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    series: [
      { name: 'S1', type: 'bar', data: rows.map(function (r) { return r.loss1; }), itemStyle: { color: '#ffd400', borderRadius: [2, 2, 0, 0] }, barMaxWidth: 13 },
      { name: 'S2', type: 'bar', data: rows.map(function (r) { return r.loss2; }), itemStyle: { color: '#00e5c7', borderRadius: [2, 2, 0, 0] }, barMaxWidth: 13 },
      { name: 'S3', type: 'bar', data: rows.map(function (r) { return r.loss3; }), itemStyle: { color: '#e10600', borderRadius: [2, 2, 0, 0] }, barMaxWidth: 13 }
    ]
  }));
}
document.addEventListener('DOMContentLoaded', init);
async function runQ6() {
  try {
    const d = await api('/api/q6');
    renderTable('q6Table', [
      { key: 'code', label: '车手', cls: 'code' },
      { key: 'races', label: '站数', num: true },
      { key: 'laps', label: '有效圈', num: true },
      { key: 'stddev_ms', label: '平均标准差 ms', num: true, render: function (v) { return fmt(v, 1); } },
      { key: 'avg_ms', label: '平均圈时 ms', num: true, render: function (v) { return fmt(v, 1); } },
      { key: 'cv_pct', label: '变异系数 %', num: true, render: function (v) { return '<b>' + Number(v).toFixed(2) + '</b>'; }, html: true }
    ], d.rows, { mini: true });
    renderSQL('q6Sql', d.sql, null, 'Q6 · 三站圈时稳定性');
  } catch (e) { console.error(e); }
}
