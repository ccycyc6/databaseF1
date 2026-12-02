/* Power unit: Q8 write + read-only SQL terminal as the data explorer */
(() => {
  const $ = (s) => document.querySelector(s);
  let termBusy = false;
  const termHistory = [];
  let termIndex = 0;
  const FAILURE_EN = {
    '传感器供电异常': 'Sensor power supply fault',
    '单体电压不一致': 'Cell voltage imbalance',
    '电机绝缘下降': 'Motor insulation degradation',
    '机油压力骤降': 'Oil pressure drop',
    '冷却回路堵塞': 'Cooling circuit blockage',
    '冷却液泄漏': 'Coolant leak',
    '逆变器降额': 'Inverter derating',
    '排气旁通阀卡滞': 'Exhaust bypass valve stuck',
    '配额超额更换': 'Quota-exceeded replacement',
    '绕组过热': 'Winding overheating',
    '通讯中断': 'Communication loss',
    '涡轮轴密封失效': 'Turbo shaft seal failure',
    '线束接插件过热': 'Harness connector overheating',
    '增压压力不足': 'Low boost pressure',
    '轴承磨损': 'Bearing wear',
    '轴承异响': 'Bearing noise',
    '轴封漏油': 'Shaft seal oil leak'
  };

  const params = new URLSearchParams(location.search);
  const wantDriver = Number(params.get('driver') || 0);

  const RANKING_SQL = "SELECT rank, constructor, pu_manufacturer, component_changes, failures, retirements, grid_penalties, reliability_score FROM f1.v_pu_ranking ORDER BY rank;";
  const ledgerSql = (id) => "SELECT component_type, unit_no, install_date, odometer_km FROM f1.pu_component_usage WHERE driver_id = " + Number(id) + " ORDER BY component_type, unit_no;";

  async function init() {
    const [dd, ss] = await Promise.all([PW.api('/api/drivers'), PW.api('/api/sessions')]);
    $('#fDriver').innerHTML = dd.drivers.map(d => '<option value="' + d.driver_id + '"' + (d.code === 'VER' ? ' selected' : '') + '>' + d.code + ' · ' + PW.esc(d.constructor) + '</option>').join('');
    $('#fRace').innerHTML = ss.sessions.filter(s => s.session_type === 'R').map(s => '<option value="' + s.session_id + '"' + (s.session_id === 3 ? ' selected' : '') + '>' + PW.esc(s.race_name) + '</option>').join('');
    if (wantDriver) $('#fDriver').value = String(wantDriver);
    $('#puForm').onsubmit = (e) => { e.preventDefault(); submit(formPayload()); };
    $('#resetBtn').onclick = resetDemo;
    $('#roBtn').onclick = testReadonly;
    $('#fDriver').onchange = () => showDriverLedger(Number($('#fDriver').value));
    bindTerminal();
    await refreshAll();
    await showRanking();
  }

  function formPayload() {
    return {
      driver_id: Number($('#fDriver').value), component_type: $('#fType').value,
      unit_no: Number($('#fUnit').value), race_id: Number($('#fRace').value),
      install_date: $('#fDate').value, odometer_km: Number($('#fKm').value), note: $('#fNote').value
    };
  }

  async function refreshAll() {
    const ov = await PW.api('/api/overview');
    $('#stTeams').textContent = PW.fmt(ov.counts.constructors);
    $('#stUsage').textContent = PW.fmt(ov.counts.pu_usage);
    $('#stFail').textContent = PW.fmt(ov.counts.pu_failures);
    $('#stPenalty').textContent = PW.fmt(ov.counts.pu_penalties);
  }

  function bindTerminal() {
    const form = $('#termForm'), input = $('#termInput');
    form.onsubmit = (e) => { e.preventDefault(); runTerminal(input.value); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault(); runTerminal(input.value); return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (termIndex > 0) { termIndex--; input.value = termHistory[termIndex] || ''; }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (termIndex < termHistory.length - 1) { termIndex++; input.value = termHistory[termIndex] || ''; }
        else { termIndex = termHistory.length; input.value = ''; }
      }
    });
    document.querySelectorAll('.term-quick button').forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.action === 'clear') { clearTerminal(); return; }
        if (btn.dataset.action === 'ledger') { runTerminal(ledgerSql(Number($('#fDriver').value))); return; }
        runTerminal(btn.dataset.sql || '');
      };
    });
  }

  function clearTerminal() {
    const out = $('#termOut');
    if (out) out.innerHTML = '<div class="term-line dim">Terminal cleared. Type SQL or use a quick query above.</div>';
    termHistory.length = 0;
    termIndex = 0;
  }

  function termState(text) {
    const el = $('#termState');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('busy', text === 'RUNNING');
  }

  function termScroll() {
    const out = $('#termOut');
    if (out) out.scrollTop = out.scrollHeight;
  }

  function termLine(text, cls) {
    const out = $('#termOut');
    if (!out) return;
    const line = document.createElement('div');
    line.className = 'term-line ' + (cls || '');
    line.textContent = text;
    out.appendChild(line);
    termScroll();
    return line;
  }

  function termCell(value) {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'object') {
      try { return JSON.stringify(value); } catch (e) { return String(value); }
    }
    return String(value);
  }

  function termTable(columns, rows) {
    const out = $('#termOut');
    if (!out) return;
    const wrap = document.createElement('div');
    wrap.className = 'term-table-wrap';
    const table = document.createElement('table');
    table.className = 'term-table';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    columns.forEach(c => {
      const th = document.createElement('th'); th.textContent = c; htr.appendChild(th);
    });
    thead.appendChild(htr); table.appendChild(thead);
    const tbody = document.createElement('tbody');
    (rows || []).forEach(row => {
      const tr = document.createElement('tr');
      row.forEach((cell, idx) => {
        const td = document.createElement('td');
        const key = String(columns[idx] || '').toLowerCase();
        td.textContent = termCell(key === 'failure_mode' ? (FAILURE_EN[cell] || cell) : cell);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody); wrap.appendChild(table);
    out.appendChild(wrap);
    termScroll();
  }

  async function runTerminal(sql) {
    sql = String(sql || '').trim();
    if (!sql || termBusy) return;
    if (termHistory[termHistory.length - 1] !== sql) termHistory.push(sql);
    termIndex = termHistory.length;
    $('#termInput').value = '';
    termLine('f1_tpur=# ' + sql, 'cmd');
    termBusy = true;
    termState('RUNNING');
    try {
      const r = await PW.api('/api/terminal', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: sql })
      });
      if (r.columns && r.columns.length) termTable(r.columns, r.rows || []);
      else termLine('(no result set)', 'dim');
      termLine('-- ' + PW.fmt(r.row_count) + ' row(s) · ' + PW.fmt(r.elapsed_ms, 3) + ' ms' +
        (r.truncated ? ' · result truncated to 200 rows' : ''), 'meta');
    } catch (e) {
      const data = e.data || {};
      termLine('ERROR: ' + (data.error || data.detail || data.message || e.message), 'err');
    } finally {
      termBusy = false;
      termState('READY');
    }
  }

  async function showRanking() {
    await runTerminal(RANKING_SQL);
  }

  async function showDriverLedger(driverId) {
    if (!driverId) return;
    await runTerminal(ledgerSql(driverId));
  }

  async function submit(payload) {
    const box = $('#result');
    box.className = 'result';
    box.textContent = 'Submitting…';
    try {
      const r = await PW.api('/api/pu/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const p = r.penalties && r.penalties.length ? r.penalties[0] : null;
      box.className = 'result ok';
      box.textContent = 'OK  usage_id=' + r.usage.usage_id + ' · ' + r.usage.component_type + ' #' + r.usage.unit_no +
        (p ? '\ntrigger -> +' + p.grid_penalty + ' grid places · ' + (FAILURE_EN[p.failure_mode] || p.failure_mode) : '') +
        '\nsame_type=' + r.counts.same_type + ' · over_quota=' + r.counts.over_quota +
        '\nThe terminal will now show the latest component ledger for this driver.';
      await refreshAll();
      await showDriverLedger(payload.driver_id);
    } catch (e) {
      box.className = 'result err';
      if (e.status === 409) {
        box.textContent = '409 · UNIQUE VIOLATION\n' + (e.data.error || e.message) + '\nTransaction rolled back; no component or penalty was written.';
      } else {
        box.textContent = 'ERR · ' + e.message;
      }
    }
  }

  async function resetDemo() {
    const box = $('#result');
    try {
      await PW.api('/api/pu/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ driver_id: Number($('#fDriver').value) }) });
      box.className = 'result ok'; box.textContent = 'Demo data cleared (unit_no >= 5 and auto penalties removed).';
      await refreshAll();
      await showRanking();
    } catch (e) { box.className = 'result err'; box.textContent = 'ERR · ' + e.message; }
  }

  async function testReadonly() {
    const box = $('#roResult'); box.style.display = 'block'; box.className = 'notice'; box.textContent = 'Running DELETE as f1_ro…';
    try {
      const r = await PW.api('/api/security/readonly');
      box.className = 'notice'; box.textContent = (r.ok ? 'OK · ' : 'ERR · ') + (r.error || r.message);
    } catch (e) { box.className = 'notice'; box.textContent = 'ERR · ' + e.message; }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
