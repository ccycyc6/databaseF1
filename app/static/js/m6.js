/* M6 help page */
async function init() {
  try {
    const d = await api('/api/help');
    renderER(d.er);
    renderDict(d.tables);
    renderQueries(d.queries);
    renderRoles(d.roles);
    renderSizes(d.tables_size);
    $('#stSess').textContent = '6';
  } catch (e) { console.error(e); }
}
function renderER(er) {
  if (!er) return;
  const svg = document.getElementById('erSvg');
  const nodes = {};
  er.nodes.forEach(function (n) { nodes[n.id] = n; });
  let s = '<defs><marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#5d6d82"/></marker></defs>';
  er.edges.forEach(function (e) {
    const a = nodes[e[0]], b = nodes[e[1]];
    if (!a || !b) return;
    const x1 = a.x + a.w, y1 = a.y + a.h / 2;
    const x2 = b.x, y2 = b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    s += '<path d="M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ',' + mx + ' ' + y2 + ',' + x2 + ' ' + y2 + '" fill="none" stroke="#40506a" stroke-width="1.3" marker-end="url(#arw)"/>';
    s += '<text x="' + mx + '" y="' + ((y1 + y2) / 2 - 4) + '" fill="#6f7f92" font-size="9" font-family="Consolas,monospace" text-anchor="middle">' + esc(e[2]) + '</text>';
  });
  er.nodes.forEach(function (n) {
    const isTel = n.id.indexOf('telemetry') === 0;
    s += '<g><rect x="' + n.x + '" y="' + n.y + '" width="' + n.w + '" height="' + n.h + '" rx="9" fill="#111923" stroke="' + (isTel ? '#00e5c7' : '#2f3d4f') + '" stroke-width="1.2"/>';
    s += '<rect x="' + n.x + '" y="' + n.y + '" width="4" height="' + n.h + '" rx="2" fill="' + (isTel ? '#00e5c7' : '#e10600') + '"/>';
    s += '<text x="' + (n.x + 14) + '" y="' + (n.y + 24) + '" fill="#e9eff8" font-size="12.5" font-weight="700" font-family="Bahnschrift,Segoe UI">' + esc(n.id) + '</text>';
    s += '<text x="' + (n.x + 14) + '" y="' + (n.y + 42) + '" fill="#7f8da0" font-size="9.5" font-family="Consolas,monospace">' + (isTel ? 'partitioned' : 'table') + '</text>';
    s += '</g>';
  });
  svg.innerHTML = s;
}
function renderDict(tables) {
  let h = '';
  (tables || []).forEach(function (t) {
    h += '<div class="help-item"><div class="h">' + esc(t.cn) + '</div><div class="s">' + esc(t.name) + '</div>' +
      '<div class="mono small muted" style="margin-top:8px">' + t.cols.map(function (c) { return esc(c); }).join('<br>') + '</div>' +
      '<p>' + esc(t.note) + '</p></div>';
  });
  $('#dictGrid').innerHTML = h;
}
function renderQueries(qs) {
  renderTable('qTable', [
    { key: 'id', label: '#' },
    { key: 'question', label: '用户问题' },
    { key: 'tech', label: '知识点' },
    { key: 'page', label: '演示', render: function (v) { return '<a class="chip blue" href="' + v + '">打开</a>'; }, html: true }
  ], qs || [], { mini: true });
}
function renderRoles(rs) {
  let h = '';
  (rs || []).forEach(function (r) {
    h += '<div class="help-item" style="margin-bottom:8px"><div class="h">' + esc(r.name) + '</div><p>' + esc(r.desc) + '</p></div>';
  });
  $('#roleList').innerHTML = h;
}
function renderSizes(tables) {
  const rows = (tables || []).filter(function (t) { return t.name.indexOf('_p') < 0; });
  renderTable('sizeTable', [
    { key: 'name', label: '表 / 视图' },
    { key: 'est_rows', label: '估算行数', num: true, render: function (v) { return wan(v); } },
    { key: 'bytes', label: '总大小', num: true, render: function (v) { return (v / 1048576).toFixed(2) + ' MB'; } }
  ], rows, { mini: true });
}
document.addEventListener('DOMContentLoaded', init);
