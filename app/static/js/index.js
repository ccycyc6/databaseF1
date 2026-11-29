/* home page */
const TRACKS = {
  1: { cls: '巴林', path: 'M18 96 L30 48 L66 28 L112 34 L148 58 L160 88 L146 112 L112 124 L72 118 L38 126 L18 110 Z' },
  2: { cls: '铃鹿', path: 'M22 116 L30 70 L62 40 L104 34 L140 52 L150 80 L128 96 L96 86 L74 104 L96 126 L134 132 L160 112' },
  3: { cls: '加泰', path: 'M24 118 L26 74 L44 42 L78 28 L118 32 L148 52 L156 80 L138 100 L108 104 L96 120 L66 126 L40 116 Z' }
};
function trackSvg(id) {
  const t = TRACKS[id] || TRACKS[3];
  return '<svg class="track-svg" viewBox="0 0 180 160"><path class="glow" d="' + t.path + '"></path><path d="' + t.path + '"></path></svg>';
}
async function init() {
  try {
    const ov = await api('/api/overview');
    const c = ov.counts;
    $('#heroRows').textContent = wan(c.telemetry);
    $('#heroArchive').textContent = wan(c.archive);
    $('#heroFiles').textContent = ov.manifest.files + ' files';
    $('#heroBytes').textContent = (ov.manifest.bytes / 1048576).toFixed(1) + ' MB · 离线 Parquet 快照';
    $('#stTotal').textContent = wan(c.telemetry + c.archive + c.laps + c.sectors + c.pits + c.pu_usage + c.pu_failures);
    $('#stLaps').textContent = fmt(c.laps) + ' / ' + fmt(c.sectors);
    $('#mfFiles').textContent = fmt(ov.manifest.files);
    $('#mfBytes').textContent = (ov.manifest.bytes / 1048576).toFixed(1) + ' MB';
    $('#mfTime').textContent = (ov.manifest.generated_at || '—').slice(0, 19).replace('T', ' ');
    renderRaces(ov.sessions);
  } catch (e) {
    console.error(e);
  }
}
function renderRaces(sessions) {
  const races = sessions.filter(function (s) { return s.session_type === 'R'; });
  let h = '';
  races.forEach(function (s) {
    const sc = (s.sc_windows || []).length;
    h += '<article class="card race-card fade">' + trackSvg(s.session_id) +
      '<div class="rnd">ROUND ' + s.round + ' · 2025</div>' +
      '<h2>' + esc(s.race_name.replace(' Grand Prix', ' 大奖赛')) + '</h2>' +
      '<div class="circuit">' + esc(s.circuit_name) + ' · ' + esc(s.country) + '</div>' +
      '<div class="meta"><span>圈数 <b>' + s.laps + '</b></span><span>长度 <b>' + (s.length_m / 1000).toFixed(3) + ' km</b></span>' +
      '<span>气温 <b>' + s.air_temp + '°C</b></span><span>赛道 <b>' + s.track_temp + '°C</b></span></div>' +
      '<div style="margin-top:10px">' + (sc ? '<span class="chip red">SC × ' + sc + '</span>' : '<span class="chip green">无安全车</span>') +
      '<span class="chip" style="margin-left:6px">' + (s.rainfall ? '雨战' : '干地') + '</span></div>' +
      '<div class="go"><a class="btn sm primary" href="/m2?session=' + s.session_id + '">遥测</a>' +
      '<a class="btn sm" href="/m3">分段</a><a class="btn sm" href="/m4">动力单元</a></div>' +
      '</article>';
  });
  $('#raceGrid').innerHTML = h || '<div class="card">暂无数据</div>';
}
document.addEventListener('DOMContentLoaded', init);
