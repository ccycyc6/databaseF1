/* Architecture: ER, dictionary, manifest, MV refresh */
(() => {
  const $ = (s) => document.querySelector(s);

  function drawER(er) {
    if (!er || !er.nodes) return;
    const nodes = {};
    er.nodes.forEach(n => nodes[n.id] = n);
    let s = '<defs><marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#5F6875"/></marker></defs>';
    er.edges.forEach(e => {
      const a = nodes[e[0]], b = nodes[e[1]];
      if (!a || !b) return;
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      s += '<path d="M' + x1 + ' ' + y1 + ' C' + ((x1 + x2) / 2) + ' ' + y1 + ',' + ((x1 + x2) / 2) + ' ' + y2 + ',' + x2 + ' ' + y2 + '" fill="none" stroke="#3A4352" stroke-width="1" marker-end="url(#arw)"/>';
    });
    er.nodes.forEach(n => {
      const tel = n.id.indexOf('telemetry') === 0;
      s += '<rect x="' + n.x + '" y="' + n.y + '" width="' + n.w + '" height="' + n.h + '" fill="#14171D" stroke="' + (tel ? '#00D26A' : '#323947') + '" stroke-width="1"/>';
      s += '<text x="' + (n.x + 10) + '" y="' + (n.y + 20) + '" fill="#E6E9EF" font-size="11" font-family="JetBrains Mono, Consolas">' + PW.esc(n.id) + '</text>';
      s += '<text x="' + (n.x + 10) + '" y="' + (n.y + 35) + '" fill="#5F6875" font-size="8" font-family="JetBrains Mono, Consolas">' + (tel ? 'partitioned' : 'table') + '</text>';
    });
    $('#erSvg').innerHTML = s;
  }

  function drawDict(tables) {
    $('#dict').innerHTML = tables.map(t =>
      '<div class="t"><b>' + PW.esc(t.cn) + '</b><span class="n">' + PW.esc(t.name) + '</span>' +
      '<div class="c">' + t.cols.map(c => PW.esc(c)).join('<br>') + '</div></div>'
    ).join('');
  }

  async function init() {
    try {
      const [h, ing] = await Promise.all([PW.api('/api/help'), PW.api('/api/ingest')]);
      drawER(h.er);
      drawDict(h.tables || []);
      PW.table('sizeTable', [
        { key: 'name', label: 'Table', cls: 'code' },
        { key: 'est_rows', label: 'Rows', num: true, render: v => PW.fmt(v) },
        { key: 'bytes', label: 'Size', num: true, render: v => (v / 1048576).toFixed(2) + ' MB' }
      ], (h.tables_size || []).filter(t => t.name.indexOf('_p') < 0));
      PW.table('qTable', [
        { key: 'id', label: '#' },
        { key: 'question', label: 'Question' },
        { key: 'tech', label: 'Database Topic' }
      ], h.queries || []);
      const mf = ing.manifest || {};
      const files = mf.files || [];
      $('#mfFiles').textContent = files.length;
      $('#mfBytes').textContent = (files.reduce((a, f) => a + (f.bytes || 0), 0) / 1048576).toFixed(1) + ' MB';
      $('#mfTime').textContent = (mf.generated_at || '—').slice(0, 19).replace('T', ' ');
      $('#mfRows').textContent = PW.fmt((ing.report || {}).telemetry_aligned);
      PW.table('manifestTable', [
        { key: 'path', label: 'File' },
        { key: 'rows', label: 'Rows', num: true, render: v => v === null || v === undefined ? '—' : PW.fmt(v) },
        { key: 'bytes', label: 'KB', num: true, render: v => (v / 1024).toFixed(0) },
        { key: 'sha256', label: 'SHA-256', render: v => '<span class="mono tiny">' + PW.esc(String(v).slice(0, 12)) + '…</span>', html: true }
      ], files.slice(0, 10));
    } catch (e) { console.error(e); }
    $('#mvBtn').onclick = async () => {
      $('#mvBtn').disabled = true;
      try {
        const d = await PW.api('/api/mv/refresh', { method: 'POST' });
        $('#mvBtn').textContent = 'Refreshed ' + PW.fmt(d.elapsed_ms, 1) + ' ms';
      } catch (e) { $('#mvBtn').textContent = 'Refresh failed'; }
      finally { $('#mvBtn').disabled = false; }
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
