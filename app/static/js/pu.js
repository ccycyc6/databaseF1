/* PU ledger: Q4 ranking + Q8 insert */
(() => {
  const $ = (s) => document.querySelector(s);
  let lastPayload = null, chart = null;
  const params = new URLSearchParams(location.search);
  const wantDriver = Number(params.get('driver') || 0);

  async function init() {
    const [dd, ss] = await Promise.all([PW.api('/api/drivers'), PW.api('/api/sessions')]);
    $('#fDriver').innerHTML = dd.drivers.map(d => '<option value="' + d.driver_id + '"' + (d.code === 'VER' ? ' selected' : '') + '>' + d.code + ' · ' + PW.esc(d.constructor) + '</option>').join('');
    $('#fRace').innerHTML = ss.sessions.filter(s => s.session_type === 'R').map(s => '<option value="' + s.session_id + '"' + (s.session_id === 3 ? ' selected' : '') + '>' + PW.esc(s.race_name) + '</option>').join('');
    if (wantDriver) $('#fDriver').value = String(wantDriver);
    $('#puForm').onsubmit = (e) => { e.preventDefault(); submit(formPayload()); };
    $('#dupBtn').onclick = () => submit(lastPayload || formPayload());
    $('#resetBtn').onclick = resetDemo;
    $('#roBtn').onclick = testReadonly;
    $('#fDriver').onchange = () => loadLedger(Number($('#fDriver').value));
    await refreshAll();
    await loadLedger(Number($('#fDriver').value));
  }

  function formPayload() {
    return {
      driver_id: Number($('#fDriver').value), component_type: $('#fType').value,
      unit_no: Number($('#fUnit').value), race_id: Number($('#fRace').value),
      install_date: $('#fDate').value, odometer_km: Number($('#fKm').value), note: $('#fNote').value
    };
  }

  async function refreshAll() {
    const q4 = await PW.api('/api/q4');
    const rows = q4.rows || [];
    const ov = await PW.api('/api/overview');
    $('#stTeams').textContent = rows.length;
    $('#stUsage').textContent = PW.fmt(ov.counts.pu_usage);
    $('#stFail').textContent = PW.fmt(ov.counts.pu_failures);
    $('#stPenalty').textContent = PW.fmt(ov.counts.pu_penalties);
    PW.table('rankTable', [
      { key: 'rank', label: '#', num: true },
      { key: 'constructor', label: '车队' },
      { key: 'pu_manufacturer', label: 'PU' },
      { key: 'component_changes', label: '更换', num: true },
      { key: 'ice_changes', label: 'ICE', num: true },
      { key: 'failures', label: '故障', num: true },
      { key: 'retirements', label: '退赛', num: true },
      { key: 'grid_penalties', label: '罚退', num: true },
      { key: 'reliability_score', label: '分', num: true, render: v => Number(v).toFixed(1) }
    ], rows);
    if (chart) chart.dispose();
    const sorted = rows.slice().sort((a, b) => a.reliability_score - b.reliability_score);
    chart = PW.chart('puChart', PW.baseChart({
      grid: { left: 120, right: 38, top: 8, bottom: 18 },
      xAxis: PW.axisX({ max: 100 }),
      yAxis: PW.axisY('', { type: 'category', data: sorted.map(r => r.constructor), axisLabel: { color: '#8B94A3', fontSize: 9 } }),
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0D1015', borderColor: '#323947', textStyle: { color: '#E6E9EF', fontSize: 10 } },
      series: [{ type: 'bar', data: sorted.map(r => ({ value: Number(r.reliability_score), itemStyle: { color: r.reliability_score < 80 ? '#E10600' : (r.reliability_score < 90 ? '#F5A623' : '#00D26A') } })), barMaxWidth: 10, label: { show: true, position: 'right', color: '#E6E9EF', fontSize: 9 } }]
    }));
  }

  async function loadLedger(driverId) {
    try {
      const d = await PW.api('/api/pu/ledger?driver_id=' + driverId);
      $('#ledgerWho').textContent = d.driver ? d.driver.code : '—';
      PW.table('ledgerTable', [
        { key: 'component_type', label: '部件', cls: 'code' },
        { key: 'unit_no', label: '台次', num: true },
        { key: 'install_date', label: '安装' },
        { key: 'odometer_km', label: 'km', num: true, render: v => PW.fmt(v, 0) },
        { key: 'race_name', label: '分站' }
      ], d.usage || []);
      PW.table('failureTable', [
        { key: 'failure_mode', label: '事件' },
        { key: 'component_type', label: '部件' },
        { key: 'lap_number', label: '圈', num: true },
        { key: 'retired', label: '退赛', render: v => v ? '<span class="tag red">YES</span>' : '<span class="tag">NO</span>', html: true },
        { key: 'grid_penalty', label: '罚退', num: true },
        { key: 'race_name', label: '分站' }
      ], (d.failures || []).slice(-20));
    } catch (e) { console.error(e); }
  }

  async function submit(payload) {
    lastPayload = payload;
    const box = $('#result');
    box.className = 'result';
    box.textContent = '提交中…';
    try {
      const r = await PW.api('/api/pu/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const p = r.penalties && r.penalties.length ? r.penalties[0] : null;
      box.className = 'result ok';
      box.textContent = 'OK  usage_id=' + r.usage.usage_id + ' · ' + r.usage.component_type + ' #' + r.usage.unit_no +
        (p ? '\ntrigger -> +' + p.grid_penalty + ' 位罚退 · ' + p.failure_mode : '') +
        '\nsame_type=' + r.counts.same_type + ' · over_quota=' + r.counts.over_quota;
      await refreshAll();
      await loadLedger(payload.driver_id);
    } catch (e) {
      box.className = 'result err';
      if (e.status === 409) {
        box.textContent = '409 · UNIQUE VIOLATION\n' + (e.data.error || e.message) + '\n事务已回滚，未写部件、未写罚单。';
      } else {
        box.textContent = 'ERR · ' + e.message;
      }
    }
  }

  async function resetDemo() {
    const box = $('#result');
    try {
      await PW.api('/api/pu/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ driver_id: Number($('#fDriver').value) }) });
      box.className = 'result ok'; box.textContent = '演示数据已清理（unit_no >= 5 与自动罚退已删除）。';
      await refreshAll(); await loadLedger(Number($('#fDriver').value));
    } catch (e) { box.className = 'result err'; box.textContent = 'ERR · ' + e.message; }
  }

  async function testReadonly() {
    const box = $('#roResult'); box.style.display = 'block'; box.className = 'notice'; box.textContent = '以 f1_ro 执行 DELETE…';
    try {
      const r = await PW.api('/api/security/readonly');
      box.className = 'notice'; box.textContent = (r.ok ? 'OK · ' : 'ERR · ') + (r.error || r.message);
    } catch (e) { box.className = 'notice'; box.textContent = 'ERR · ' + e.message; }
  }

  document.addEventListener('DOMContentLoaded', init);
})();