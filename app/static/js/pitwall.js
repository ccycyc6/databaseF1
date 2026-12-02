/* F1-TPUR pitwall shared shell: 3 workbenches + PG status bar */
const PW = (() => {
  let dbVersion = 'PG 16';
  let lastMeta = null;
  let lastPayload = null;
  let labUrl = null;

  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const fmt = (n, d) => {
    if (n === null || n === undefined || isNaN(n)) return '—';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d === undefined ? 2 : d });
  };

  function topbar() {
    const page = document.body.dataset.page || 'race';
    const tabs = [
      ['race', '/race', 'Race Review'],
      ['pu', '/pu', 'Power Unit'],
      ['lab', '/lab', 'SQL Lab']
    ];
    const root = document.getElementById('topbar');
    root.className = 'pw-top';
    root.innerHTML =
      '<div class="pw-brand"><div><div class="name">F1-TPUR</div>' +
      '<div class="sub">POSTGRESQL TELEMETRY WORKBENCH</div></div>' +
      '<div class="start-lights" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div></div>' +
      '<nav class="pw-tabs">' + tabs.map(t =>
        '<a class="pw-tab ' + (page === t[0] ? 'active' : '') + '" href="' + t[1] + '">' + t[2] + '</a>'
      ).join('') + '</nav>' +
      '<div class="pw-top-right"><a class="pw-arch" href="/architecture">Architecture & Schema</a>' +
      '<span class="mono tiny dim"><span class="pw-dot"></span>PG 16.15</span></div>';
  }

  function metastrip() {
    const el = document.getElementById('metastrip');
    if (!el) return;
    const left = document.body.dataset.meta || '';
    el.innerHTML = '<div>' + left + '</div>' +
      '<div><b>f1_tpur</b><span class="sep">|</span>read/write: f1_app<span class="sep">|</span>read-only: f1_ro</div>';
  }

  function bar() {
    document.body.insertAdjacentHTML('beforeend',
      '<div class="pgbar" id="pgbar">' +
      '<div class="state"><span class="dot"></span><span class="mono" id="pgDb">' + dbVersion + '</span></div>' +
      '<div class="msg" id="pgMsg">ready</div>' +
      '<button id="pgLab" style="display:none">Open SQL Lab</button>' +
      '<button id="pgBtn">SQL / Plan</button></div>' +
      '<div class="pgdrawer" id="pgDrawer"><div class="dh"><span id="pgDrawerTitle">Latest Query</span>' +
      '<button class="btn sm quiet" id="pgClose">Close</button></div><pre id="pgSql">—</pre></div>');
    document.getElementById('pgLab').onclick = () => { if (labUrl) location.href = labUrl; };
    document.getElementById('pgBtn').onclick = () => {
      const d = document.getElementById('pgDrawer');
      d.classList.toggle('open');
      if (d.classList.contains('open')) renderDrawer();
    };
    document.getElementById('pgClose').onclick = () => document.getElementById('pgDrawer').classList.remove('open');
  }

  function renderDrawer() {
    const pre = document.getElementById('pgSql');
    if (!lastMeta) { pre.textContent = 'No query recorded yet.'; return; }
    let txt = '-- ' + lastMeta.plan_node + ' on ' + lastMeta.partition + '\n';
    txt += '-- ' + lastMeta.exec_ms + ' ms · ' + lastMeta.shared_hit_buffers + ' buffers · ' + lastMeta.scanned_kb + ' KB · rows ' + lastMeta.rows + '\n\n';
    txt += lastMeta.sql_template || '—';
    if (lastPayload && lastPayload.plan) {
      try { txt += '\n\n-- EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)\n' + JSON.stringify(lastPayload.plan, null, 2).slice(0, 12000); } catch (e) {}
    }
    pre.textContent = txt;
  }

  function setLabLink(url) {
    labUrl = url;
    const b = document.getElementById('pgLab');
    if (b) b.style.display = url ? '' : 'none';
  }

  function setMeta(meta, payload) {
    if (!meta) return;
    lastMeta = meta;
    if (payload) lastPayload = payload;
    const msg = document.getElementById('pgMsg');
    if (!msg) return;
    const buffers = meta.shared_hit_buffers || 0;
    msg.innerHTML = '<b>' + esc(meta.plan_node) + '</b> on <b>' + esc(meta.partition) + '</b>' +
      ' <span class="sep">|</span> ' + fmt(meta.exec_ms, 3) + ' ms' +
      ' <span class="sep">|</span> ' + fmt(buffers) + ' Buffers (' + fmt(meta.scanned_kb, 1) + ' KB)' +
      ' <span class="sep">|</span> Rows: ' + fmt(meta.rows);
  }

  async function api(path, opts) {
    const res = await fetch(path, opts || {});
    let data = null;
    try { data = await res.json(); } catch (e) { data = { error: String(e) }; }
    if (data && data._db_meta) setMeta(data._db_meta, data);
    if (!res.ok) {
      const err = new Error((data && (data.message || data.error || data.detail)) || ('HTTP ' + res.status));
      err.status = res.status; err.data = data; throw err;
    }
    return data;
  }

  function baseChart(extra) {
    return Object.assign({
      backgroundColor: 'transparent',
      animation: true,
      animationDuration: 850,
      animationDurationUpdate: 0,
      animationEasing: 'quinticOut',
      textStyle: { color: '#A7B2C2', fontFamily: "'Titillium Web','Microsoft YaHei',sans-serif", fontSize: 11 },
      grid: { left: 48, right: 18, top: 18, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0D1015', borderColor: '#323947',
        textStyle: { color: '#E6E9EF', fontSize: 11, fontFamily: "'Titillium Web','Microsoft YaHei',sans-serif" },
        axisPointer: { type: 'cross', lineStyle: { color: '#5F6875' } }
      }
    }, extra || {});
  }
  function axisX(extra) {
    return Object.assign({
      type: 'value', axisLine: { lineStyle: { color: '#323947' } }, axisTick: { show: false },
      axisLabel: { color: '#9AA6B8', fontSize: 10.5, fontFamily: "'Titillium Web','Microsoft YaHei',sans-serif" },
      splitLine: { show: false }, axisPointer: { label: { backgroundColor: '#E10600' } }
    }, extra || {});
  }
  function axisY(name, extra) {
    return Object.assign({
      type: 'value', name: name || '',
      nameTextStyle: { color: '#7C8798', fontSize: 10, padding: [0, 0, 2, 0] },
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: '#9AA6B8', fontSize: 10.5, fontFamily: "'Titillium Web','Microsoft YaHei',sans-serif" },
      splitLine: { lineStyle: { color: '#1E232C' } }
    }, extra || {});
  }
  function chart(id, option) {
    const el = document.getElementById(id);
    if (!el || !window.echarts) return null;
    const c = echarts.init(el, null, { renderer: 'canvas', devicePixelRatio: Math.max(2, window.devicePixelRatio || 1) });
    c.setOption(option);
    window.addEventListener('resize', () => c.resize());
    return c;
  }

  function table(id, cols, rows, opts) {
    const el = document.getElementById(id);
    if (!el) return;
    opts = opts || {};
    let h = '<div class="table-wrap"><table><thead><tr>';
    cols.forEach(c => h += '<th class="' + (c.num ? 'num' : '') + '">' + esc(c.label) + '</th>');
    h += '</tr></thead><tbody>';
    if (!rows || !rows.length) h += '<tr><td colspan="' + cols.length + '" class="dim">No data</td></tr>';
    else rows.forEach(r => {
      h += '<tr>';
      cols.forEach(c => {
        let v = r[c.key];
        if (c.render) v = c.render(v, r);
        else if (v === null || v === undefined) v = '—';
        h += '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '">' + (c.html ? v : esc(v)) + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table></div>';
    el.innerHTML = h;
  }

  async function health() {
    try {
      const h = await fetch('/api/health').then(r => r.json());
      if (h && h.db && h.db.version) {
        const m = String(h.db.version).match(/PostgreSQL\s+([0-9.]+)/i);
        dbVersion = m ? ('PG ' + m[1]) : 'PG 16';
        const el = document.getElementById('pgDb'); if (el) el.textContent = dbVersion;
      }
    } catch (e) {}
  }

  function reveal() {
    const els = Array.from(document.querySelectorAll('.pw-head, .panel, .stats-strip'));
    els.forEach((el, i) => {
      if (el.dataset.revealed) return;
      el.dataset.revealed = '1';
      el.style.animationDelay = Math.min(i * 35, 420) + 'ms';
      el.classList.add('pw-in');
    });
  }

  function init() {
    topbar(); metastrip(); bar();
    health();
    requestAnimationFrame(reveal);
  }
  document.addEventListener('DOMContentLoaded', init);
  return { api, baseChart, axisX, axisY, chart, table, fmt, esc, setMeta, setLabLink, init, get dbVersion() { return dbVersion; } };
})();