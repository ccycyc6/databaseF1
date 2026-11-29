/* F1-TPUR shared UI helpers (no template literals: keeps file tooling simple) */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

async function api(path, opts) {
  const res = await fetch(path, opts || {});
  let data = null;
  try { data = await res.json(); } catch (e) { data = { error: String(e) }; }
  if (!res.ok) {
    const err = new Error((data && data.message) || (data && data.error) || ('HTTP ' + res.status));
    err.status = res.status; err.data = data; throw err;
  }
  return data;
}

function fmt(n, d) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  const x = Number(n);
  if (d !== undefined) return x.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  return x.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
function wan(n) {
  if (!n) return '0';
  if (n >= 10000) return (n / 10000).toFixed(1) + ' 万';
  return fmt(n);
}
function secs(ms) { return ms === null || ms === undefined ? '—' : (ms / 1000).toFixed(3); }
function pct(v, d) { return v === null || v === undefined ? '—' : Number(v).toFixed(d === undefined ? 2 : d) + '%'; }
function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function injectTopbar() {
  const host = $('#topbar');
  if (!host) return;
  const path = location.pathname.replace(/\/$/, '') || '/';
  const items = [
    ['/', '总览'], ['/m1', 'M1 接入'], ['/m2', 'M2 遥测'], ['/m3', 'M3 分段'],
    ['/m4', 'M4 动力单元'], ['/m5', 'M5 优化台'], ['/m6', 'M6 帮助']
  ];
  let nav = '';
  for (const it of items) {
    const active = (path === it[0]) ? ' active' : '';
    nav += '<a class="' + active + '" href="' + it[0] + '">' + it[1] + '</a>';
  }
  host.className = 'topbar';
  host.innerHTML =
    '<a class="brand" href="/"><div class="mark">F1</div><div><div class="t">F1‑TPUR</div>' +
    '<div class="s">Telemetry · Power Unit</div></div></a>' +
    '<nav class="nav">' + nav + '</nav>' +
    '<div class="top-right"><div class="live"><span class="dot"></span><span>DB ONLINE</span></div>' +
    '<a class="btn primary sm" href="/demo/video">▶ 车载同步</a></div>';
}

function sqlHighlight(sql) {
  let s = esc(sql);
  s = s.replace(/&#39;([^&]*?)&#39;/g, function (_, inner) {
    return '<span style="color:#a5d6ff">' + String.fromCharCode(39) + inner + String.fromCharCode(39) + '</span>';
  });
  const kws = ['WITH','RECURSIVE','SELECT','FROM','WHERE','GROUP BY','ORDER BY','HAVING','LIMIT','OFFSET',
    'JOIN','LEFT','RIGHT','FULL','INNER','OUTER','ON','USING','AS','AND','OR','NOT','IN','BETWEEN','IS','NULL',
    'CASE','WHEN','THEN','ELSE','END','OVER','PARTITION BY','DISTINCT','UNION','ALL','CROSS','EXISTS','INSERT',
    'INTO','VALUES','UPDATE','DELETE','SET','RETURNING','CREATE','TABLE','INDEX','TRIGGER','EXPLAIN','ANALYZE',
    'BUFFERS','MATERIALIZED','VIEW','RANK','DENSE_RANK','ROW_NUMBER','COUNT','AVG','SUM','MIN','MAX','ROUND',
    'STDDEV_SAMP','FILTER','COALESCE','GREATEST','EXTRACT','DATE_TRUNC','NOW'];
  kws.sort((a, b) => b.length - a.length).forEach(function (k) {
    const re = new RegExp('\\b' + k.replace(/ /g, '\\s+') + '\\b', 'g');
    s = s.replace(re, '<span class="kw">' + k + '</span>');
  });
  s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>');
  s = s.replace(/(%(?:\(\w+\)s)|%s)/g, '<span style="color:#ffab70">$1</span>');
  return s;
}

function renderSQL(id, sql, ms, title) {
  const el = document.getElementById(id);
  if (!el) return;
  const bar = '<div class="bar"><span>' + esc(title || 'PostgreSQL · EXPLAIN / SQL') + '</span>' +
    '<span class="ms">' + (ms === undefined || ms === null ? '' : fmt(ms, 2) + ' ms') + '</span></div>';
  el.innerHTML = bar + '<pre>' + sqlHighlight(sql || '') + '</pre>';
}

function renderTable(id, cols, rows, opts) {
  const el = document.getElementById(id);
  if (!el) return;
  opts = opts || {};
  let h = '<div class="table-wrap ' + (opts.mini ? 'table-mini' : '') + '"><table><thead><tr>';
  for (const c of cols) h += '<th class="' + (c.num ? 'num' : '') + '">' + esc(c.label) + '</th>';
  h += '</tr></thead><tbody>';
  if (!rows || !rows.length) {
    h += '<tr><td colspan="' + cols.length + '" class="muted">暂无数据</td></tr>';
  } else {
    for (const row of rows) {
      h += '<tr>';
      for (const c of cols) {
        let v = row[c.key];
        if (c.render) v = c.render(v, row);
        else if (v === null || v === undefined) v = '—';
        h += '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '">' + (c.html ? v : esc(v)) + '</td>';
      }
      h += '</tr>';
    }
  }
  h += '</tbody></table></div>';
  el.innerHTML = h;
}

function baseGrid(extra) {
  return Object.assign({
    backgroundColor: 'transparent',
    animationDuration: 500,
    textStyle: { color: '#aab7c9', fontFamily: 'Bahnschrift, Segoe UI, Microsoft YaHei' },
    grid: { left: 54, right: 26, top: 34, bottom: 32 },
    tooltip: {
      trigger: 'axis', backgroundColor: 'rgba(9,13,19,.95)', borderColor: '#2f3d4f',
      textStyle: { color: '#e9eff8', fontSize: 12 }, axisPointer: { type: 'cross', lineStyle: { color: '#5b6c80' } }
    },
    legend: { top: 4, right: 8, textStyle: { color: '#8e9bad', fontSize: 11 }, itemWidth: 12, itemHeight: 6 }
  }, extra || {});
}

function axisX(extra) {
  return Object.assign({
    type: 'value',
    axisLine: { lineStyle: { color: '#2b3746' } },
    axisTick: { show: false },
    axisLabel: { color: '#7c8a9c', fontSize: 10 },
    splitLine: { show: false },
    axisPointer: { label: { backgroundColor: '#e10600' } }
  }, extra || {});
}
function axisY(name, extra) {
  return Object.assign({
    type: 'value', name: name || '',
    nameTextStyle: { color: '#6f7f92', fontSize: 10, padding: [0, 0, 4, 0] },
    axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { color: '#7c8a9c', fontSize: 10 },
    splitLine: { lineStyle: { color: 'rgba(47,61,79,.45)' } }
  }, extra || {});
}

function makeChart(id, option) {
  const el = document.getElementById(id);
  if (!el || !window.echarts) return null;
  const c = echarts.init(el, null, { renderer: 'canvas' });
  c.setOption(option);
  window.addEventListener('resize', function () { c.resize(); });
  return c;
}

function timeData(points, field) {
  if (!points || !points.length) return [];
  const t0 = Number(points[0].epoch);
  return points.map(function (p) { return [Number(p.epoch) - t0, p[field]]; });
}
function relTime(points) {
  if (!points || !points.length) return [];
  const t0 = Number(points[0].epoch);
  return points.map(function (p) { return Number(p.epoch) - t0; });
}

function statusPill(text, kind) {
  return '<span class="chip ' + (kind || '') + '">' + esc(text) + '</span>';
}

function go(url) { location.href = url; }

document.addEventListener('DOMContentLoaded', function () {
  injectTopbar();
  const y = document.getElementById('year'); if (y) y.textContent = new Date().getFullYear();
});