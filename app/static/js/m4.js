/* M4 PU reliability */
let rankChart = null;
let lastPayload = null;
let drivers = [];
async function init() {
  try {
    const [q4, dd, ss] = await Promise.all([api('/api/q4'), api('/api/drivers'), api('/api/sessions')]);
    drivers = dd.drivers;
    $('#fDriver').innerHTML = drivers.map(function (d) {
      return '<option value="' + d.driver_id + '"' + (d.code === 'VER' ? ' selected' : '') + '>' + d.code + ' · ' + esc(d.constructor) + '</option>';
    }).join('');
    $('#fRace').innerHTML = ss.sessions.filter(function (s) { return s.session_type === 'R'; }).map(function (s) {
      return '<option value="' + s.session_id + '" selected>' + esc(s.race_name) + '</option>';
    }).join('');
    $('#fRace').innerHTML = ss.sessions.filter(function (s) { return s.session_type === 'R'; }).map(function (s) {
      return '<option value="' + s.session_id + '"' + (s.session_id === 3 ? ' selected' : '') + '>' + esc(s.race_name) + '</option>';
    }).join('');
    renderRanking(q4);
    $('#puForm').addEventListener('submit', submitForm);
    $('#repeatBtn').addEventListener('click', repeatSubmit);
    $('#resetBtn').addEventListener('click', resetDemo);
    $('#fDriver').addEventListener('change', function () { loadLedger(Number($('#fDriver').value)); });
    $('#readonlyBtn').addEventListener('click', testReadonly);
    loadLedger(1);
    refreshStats();
  } catch (e) { console.error(e); }
}
function renderRanking(q4) {
  const rows = q4.rows;
  $('#stTeams').textContent = rows.length;
  $('#q4Sql').innerHTML = '';
  renderSQL('q4Sql', q4.sql, q4.elapsed_ms, 'Q4 · 厂商排名');
  renderTable('rankTable', [
    { key: 'rank', label: '#', num: true },
    { key: 'constructor', label: '车队' },
    { key: 'pu_manufacturer', label: 'PU 厂商' },
    { key: 'component_changes', label: '更换', num: true },
    { key: 'ice_changes', label: 'ICE 台数', num: true },
    { key: 'failures', label: '故障', num: true },
    { key: 'retirements', label: '退赛', num: true },
    { key: 'grid_penalties', label: '罚退', num: true, render: function (v) { return v > 0 ? '<span class="chip red">' + v + '</span>' : '0'; }, html: true },
    { key: 'reliability_score', label: '可靠性分', num: true, render: function (v) { return Number(v).toFixed(1); } }
  ], rows, { mini: true });
  if (rankChart) rankChart.dispose();
  const sorted = rows.slice().sort(function (a, b) { return a.reliability_score - b.reliability_score; });
  rankChart = makeChart('rankChart', baseGrid({
    grid: { left: 130, right: 40, top: 20, bottom: 28 },
    xAxis: axisX({ max: 100, name: 'score' }),
    yAxis: axisY('', { type: 'category', data: sorted.map(function (r) { return r.constructor; }),
      axisLabel: { color: '#aab7c9', fontSize: 11 } }),
    series: [{
      type: 'bar', data: sorted.map(function (r) {
        return { value: Number(r.reliability_score), itemStyle: { color: r.reliability_score < 80 ? '#e10600' : (r.reliability_score < 90 ? '#ff8a00' : '#00e5c7'), borderRadius: [0, 4, 4, 0] } };
      }), barMaxWidth: 16,
      label: { show: true, position: 'right', color: '#cfd9e6', fontSize: 10, formatter: '{c}' }
    }]
  }));
}
async function refreshStats() {
  const ov = await api('/api/overview');
  $('#stUsage').textContent = fmt(ov.counts.pu_usage);
  $('#stFail').textContent = fmt(ov.counts.pu_failures);
  $('#stPenalty').textContent = fmt(ov.counts.pu_penalties);
}
async function loadLedger(driverId) {
  try {
    const d = await api('/api/pu/ledger?driver_id=' + driverId);
    const code = d.driver ? d.driver.code : '—';
    $('#ledgerWho').textContent = code;
    renderTable('ledgerTable', [
      { key: 'component_type', label: '部件', cls: 'code' },
      { key: 'unit_no', label: '第几台', num: true, render: function (v) { return '<b>' + v + '</b>'; }, html: true },
      { key: 'install_date', label: '安装日期' },
      { key: 'odometer_km', label: '里程 km', num: true, render: function (v) { return fmt(v, 0); } },
      { key: 'race_name', label: '分站' }
    ], d.usage, { mini: true });
    renderTable('failureTable', [
      { key: 'failure_mode', label: '事件' },
      { key: 'component_type', label: '部件' },
      { key: 'lap_number', label: '圈', num: true },
      { key: 'retired', label: '退赛', render: function (v) { return v ? '<span class="chip red">是</span>' : '<span class="chip">否</span>'; }, html: true },
      { key: 'grid_penalty', label: '罚退', num: true, render: function (v) { return v > 0 ? '<span class="chip gold">+' + v + '</span>' : '0'; }, html: true }
    ], d.failures.slice(-12), { mini: true });
  } catch (e) { console.error(e); }
}
function formPayload() {
  return {
    driver_id: Number($('#fDriver').value),
    component_type: $('#fType').value,
    unit_no: Number($('#fUnit').value),
    race_id: Number($('#fRace').value),
    install_date: $('#fDate').value,
    odometer_km: Number($('#fKm').value),
    note: $('#fNote').value
  };
}
async function submitForm(ev) {
  ev.preventDefault();
  const payload = formPayload();
  lastPayload = payload;
  await submit(payload);
}
async function repeatSubmit() {
  if (!lastPayload) { lastPayload = formPayload(); }
  await submit(lastPayload);
}
async function submit(payload) {
  const box = $('#formResult');
  box.className = 'result-box';
  box.textContent = '提交中…';
  try {
    const r = await api('/api/pu/usage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const pen = r.penalties && r.penalties.length ? r.penalties[0] : null;
    box.className = 'result-box ok';
    box.innerHTML = '<b>✓ 登记成功</b> usage_id=' + r.usage.usage_id + ' · ' + esc(r.usage.component_type) + ' #' + r.usage.unit_no +
      (pen ? '<br>触发器自动生成罚退：<b>+' + pen.grid_penalty + ' 位</b> · ' + esc(pen.failure_mode) + ' · ' + esc(pen.note || '') : '') +
      '<br>同类型部件数：' + r.counts.same_type + ' · 超配额：' + r.counts.over_quota;
    await loadLedger(payload.driver_id);
    const q4 = await api('/api/q4'); renderRanking(q4); await refreshStats();
  } catch (e) {
    box.className = 'result-box err';
    if (e.status === 409) {
      const d = e.data || {};
      box.innerHTML = '<b>✗ 409 · 唯一约束拦截</b><br>' + esc(d.error || e.message) +
        '<br><span class="muted">事务已回滚：不会产生重复部件，也不会重复写罚单。</span>';
    } else {
      box.textContent = '✗ 失败：' + e.message;
    }
  }
}
async function resetDemo() {
  try {
    const did = Number($('#fDriver').value);
    await api('/api/pu/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ driver_id: did }) });
    $('#formResult').className = 'result-box ok';
    $('#formResult').textContent = '演示数据已清理（unit_no ≥ 5 与对应自动罚退已删除）。';
    await loadLedger(did);
    const q4 = await api('/api/q4'); renderRanking(q4); await refreshStats();
  } catch (e) {
    $('#formResult').className = 'result-box err';
    $('#formResult').textContent = '清理失败：' + e.message;
  }
}
async function testReadonly() {
  const box = $('#readonlyResult');
  box.style.display = 'block';
  box.className = 'result-box';
  box.textContent = '以 f1_ro 尝试 DELETE…';
  try {
    const r = await api('/api/security/readonly');
    box.className = r.ok ? 'result-box ok' : 'result-box err';
    box.innerHTML = (r.ok ? '<b>✓ 只读账号被拒绝</b><br>' : '<b>✗ 异常</b><br>') + esc(r.error || r.message);
  } catch (e) {
    box.className = 'result-box err';
    box.textContent = e.message;
  }
}
document.addEventListener('DOMContentLoaded', init);