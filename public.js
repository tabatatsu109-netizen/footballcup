/* ================================================================
   TOURNAMENT LIVE BOARD — public.js
   読み取り専用クライアント
   ================================================================ */

'use strict';

// ---- CONFIG ----
const LSKEY_DATA    = 'tm_data';
const LSKEY_PUB_CFG = 'tm_pub_config';
const REFRESH_INTERVAL = 60 * 1000;
const DEFAULT_BIN_ID = '6a22d927f5f4af5e29be2662';
const BIN_KEY        = 'footballcup';

// ---- STATE ----
let D = {
  settings:    { name:'', date:'', venue:'', courts:4, categories:[], apiKey:'', binId: DEFAULT_BIN_ID },
  teams:       [],
  matches:     [],
  emergencies: [],
  photos:      [],
  sponsors:    [],
};
let activeCategories = new Set(['all']); // filter state
let refreshTimer = null;

// ================================================================
// BOOT
// ================================================================
document.addEventListener('DOMContentLoaded', async () => {
  loadPubConfig();
  tryLoadLocal();

  const params = new URLSearchParams(location.search);
  const urlBinId  = params.get('bin');
  const urlApiKey = params.get('key');
  if (urlBinId && urlApiKey) {
    D.settings.binId  = urlBinId;
    D.settings.apiKey = urlApiKey;
    savePubConfig();
  }

  renderAll();

  if (D.settings.apiKey && D.settings.binId) {
    await fetchCloud();
  } else {
    setSync('idle');
  }

  startAutoRefresh();
  bindUI();
});

// ================================================================
// PERSISTENCE
// ================================================================
function tryLoadLocal() {
  try {
    const raw = localStorage.getItem(LSKEY_DATA);
    if (raw) { Object.assign(D, JSON.parse(raw)); }
  } catch (e) {}
}

function saveLocalCache(data) {
  try { localStorage.setItem(LSKEY_DATA, JSON.stringify(data)); } catch (e) {}
}

function loadPubConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(LSKEY_PUB_CFG) || '{}');
    if (c.apiKey) D.settings.apiKey = c.apiKey;
    if (c.binId)  D.settings.binId  = c.binId;
  } catch (e) {}
}

function savePubConfig() {
  try { localStorage.setItem(LSKEY_PUB_CFG, JSON.stringify({ apiKey: D.settings.apiKey, binId: D.settings.binId })); } catch (e) {}
}

// ================================================================
// CLOUD FETCH  (read-only — GET only)
// ================================================================
async function fetchCloud() {
  const { apiKey, binId } = D.settings;
  if (!apiKey || !binId) { setSync('idle'); return; }
  setSync('loading');
  try {
    const res = await fetch(`https://api.jsonbin.io/v3/b/${binId}/latest`, {
      headers: { 'X-Master-Key': apiKey }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.record) {
      Object.assign(D, json.record);
      saveLocalCache(json.record);
      setSync('ok');
      renderAll();
    }
  } catch (e) {
    setSync('error');
    console.warn('Cloud fetch failed:', e.message);
  }
}

function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(fetchCloud, REFRESH_INTERVAL);
}

function setSync(state) {
  const dot  = document.getElementById('sync-dot');
  const text = document.getElementById('last-updated');
  if (!dot) return;
  dot.className = 'sync-dot' + (state === 'loading' ? ' loading' : state === 'error' ? ' error' : '');
  if (text) {
    if (state === 'ok')   text.textContent = '更新: ' + fmtTime(new Date());
    if (state === 'error') text.textContent = '取得失敗';
    if (state === 'idle')  text.textContent = 'ローカルデータ表示中';
  }
}

// ================================================================
// BIND UI
// ================================================================
function bindUI() {
  // refresh button
  const rb = document.getElementById('refresh-btn');
  if (rb) rb.addEventListener('click', async () => {
    rb.classList.add('spinning');
    await fetchCloud();
    rb.classList.remove('spinning');
  });

  // config fab
  const fab = document.getElementById('cfg-fab');
  if (fab) fab.addEventListener('click', () => openCfg());

  const cfgClose  = document.getElementById('cfg-close');
  const cfgOverlay = document.getElementById('cfg-overlay');
  if (cfgClose)   cfgClose.addEventListener('click', closeCfg);
  if (cfgOverlay) cfgOverlay.addEventListener('click', e => { if (e.target === cfgOverlay) closeCfg(); });

  const cfgSave = document.getElementById('cfg-save');
  if (cfgSave) cfgSave.addEventListener('click', saveCfg);

  // lightbox
  const lb = document.getElementById('lightbox');
  if (lb) lb.addEventListener('click', e => { if (e.target === lb || e.target.id === 'lightbox-close') lb.classList.remove('open'); });
}

function openCfg() {
  document.getElementById('cfg-apikey').value = D.settings.apiKey || '';
  document.getElementById('cfg-binid').value  = D.settings.binId  || '';
  document.getElementById('cfg-overlay').classList.add('open');
}

function closeCfg() { document.getElementById('cfg-overlay').classList.remove('open'); }

async function saveCfg() {
  D.settings.apiKey = document.getElementById('cfg-apikey').value.trim();
  D.settings.binId  = document.getElementById('cfg-binid').value.trim();
  savePubConfig();
  closeCfg();
  await fetchCloud();
  startAutoRefresh();
}

// ================================================================
// RENDER ALL
// ================================================================
function renderAll() {
  renderTopbar();
  renderEmergencyBanner();
  renderHero();
  renderLive();
  renderSchedule();
  renderStandings();
  renderResults();
  renderPhotos();
  renderSponsors();
  renderCategoryFilters();
}

// ================================================================
// TOPBAR
// ================================================================
function renderTopbar() {
  const el = document.getElementById('topbar-name');
  if (el) el.textContent = D.settings.name || 'Tournament Live Board';
}

// ================================================================
// EMERGENCY BANNER
// ================================================================
function renderEmergencyBanner() {
  const banner = document.getElementById('emergency-banner');
  if (!banner) return;

  // Show latest 3 emergencies from last 24h
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recent = (D.emergencies || [])
    .filter(e => new Date(e.sentAt).getTime() > cutoff)
    .slice(0, 3);

  if (recent.length === 0) { banner.classList.remove('visible'); return; }

  const typeMap = {
    thunder:    { label: '⚡ 雷', cls: 'thunder' },
    heatstroke: { label: '🌡️ 熱中症', cls: 'heatstroke' },
    parking:    { label: '🅿️ 駐車場', cls: 'parking' },
    venue:      { label: '📍 会場変更', cls: 'venue' },
    other:      { label: '📢 お知らせ', cls: 'other' },
  };

  banner.innerHTML = recent.map(e => {
    const t = typeMap[e.type] || typeMap.other;
    const dt = new Date(e.sentAt);
    return `<div class="emg-item ${t.cls}">
      <span class="emg-label">${t.label}</span>
      <span class="emg-title-text">${esc(e.title)}</span>
      <span class="emg-time">${fmtDatetime(dt)}</span>
    </div>`;
  }).join('');

  banner.classList.add('visible');
}

// ================================================================
// HERO
// ================================================================
function renderHero() {
  const s = D.settings;
  const nameEl  = document.getElementById('hero-title');
  const dateEl  = document.getElementById('hero-date');
  const venueEl = document.getElementById('hero-venue');
  if (nameEl)  nameEl.textContent  = s.name  || 'TOURNAMENT';
  if (dateEl)  dateEl.textContent  = s.date  ? fmtDate(s.date) : '—';
  if (venueEl) venueEl.textContent = s.venue || '—';
}

// ================================================================
// LIVE MATCHES (top of page)
// ================================================================
function renderLive() {
  const liveMatches = (D.matches || []).filter(m => m.status === 'live');
  const nextMatches = (D.matches || [])
    .filter(m => m.status === 'scheduled')
    .sort((a, b) => (a.time||'99:99').localeCompare(b.time||'99:99'))
    .slice(0, 2);

  const liveEl = document.getElementById('live-matches');
  const nextEl = document.getElementById('next-matches');

  if (liveEl) {
    if (liveMatches.length === 0) {
      liveEl.innerHTML = '<div class="empty"><div class="empty-icon">⚽</div><p>現在進行中の試合はありません</p></div>';
    } else {
      liveEl.innerHTML = liveMatches.map(m => buildMatchCard(m, 'live')).join('');
    }
  }

  if (nextEl) {
    if (nextMatches.length === 0) {
      nextEl.innerHTML = '<div class="empty" style="padding:20px"><div class="empty-icon">📋</div><p>次の試合なし</p></div>';
    } else {
      nextEl.innerHTML = nextMatches.map(m => buildMatchCard(m, 'next')).join('');
    }
  }
}

function buildMatchCard(m, type) {
  const home = teamById(m.homeId);
  const away = teamById(m.awayId);
  const homeName = home?.name || '—';
  const awayName = away?.name || '—';
  const hasScore = m.status !== 'scheduled';

  const badgeHtml = type === 'live'
    ? '<span class="live-badge live"><span style="width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block"></span> LIVE</span>'
    : '<span class="live-badge next">NEXT</span>';

  const scoreHtml = hasScore
    ? `<div class="score-display"><span class="score-num">${m.scoreHome}</span><span class="score-sep">-</span><span class="score-num">${m.scoreAway}</span></div>`
    : `<div class="score-pending">vs</div>`;

  return `<div class="live-card ${type === 'live' ? 'is-live' : 'is-next'}">
    <div class="live-card-header">
      ${badgeHtml}
      <span class="live-card-meta">${esc(m.num||'')} · ${esc(m.court||'')} · ${m.time||'—'}</span>
    </div>
    <div class="live-card-body">
      <div class="matchup">
        <div class="team-side">
          <div class="team-name big">${esc(homeName)}</div>
          <div class="team-cat">${esc(m.category||'')}</div>
        </div>
        <div class="score-box">${scoreHtml}</div>
        <div class="team-side right">
          <div class="team-name big">${esc(awayName)}</div>
          <div class="team-cat">${esc(m.group||'')}</div>
        </div>
      </div>
      <div class="match-info-row">
        <span class="match-info-chip">${esc(m.court||'')}</span>
        ${m.group ? `<span class="match-info-chip">${esc(m.group)}</span>` : ''}
        ${m.time  ? `<span class="match-info-chip">${m.time}</span>` : ''}
      </div>
    </div>
  </div>`;
}

// ================================================================
// CATEGORY FILTERS
// ================================================================
function renderCategoryFilters() {
  const cats = (D.settings.categories || []);
  ['sched-filters','stand-filters'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const current = el.querySelector('.filter-tab.active')?.dataset.cat || 'all';
    el.innerHTML = `<button class="filter-tab ${current==='all'?'active':''}" data-cat="all" onclick="setCatFilter('${id}','all')">すべて</button>`
      + cats.map(c => `<button class="filter-tab ${current===c?'active':''}" data-cat="${c}" onclick="setCatFilter('${id}','${c}')">${esc(c)}</button>`).join('');
  });
}

function setCatFilter(containerId, cat) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.querySelectorAll('.filter-tab').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
  if (containerId === 'sched-filters') renderSchedule(cat);
  if (containerId === 'stand-filters') renderStandings(cat);
}

// ================================================================
// SCHEDULE
// ================================================================
function renderSchedule(catFilter = 'all') {
  const el = document.getElementById('schedule-cards');
  if (!el) return;

  let matches = [...(D.matches || [])];
  if (catFilter !== 'all') matches = matches.filter(m => m.category === catFilter);
  matches.sort((a, b) => (a.time||'99:99').localeCompare(b.time||'99:99') || (a.num||'').localeCompare(b.num||''));

  if (matches.length === 0) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">📋</div><p>試合データがありません</p></div>';
    return;
  }

  const statusLabel = { live:'進行中', done:'終了', scheduled:'予定' };
  const statusClass = { live:'status-live', done:'status-done', scheduled:'' };
  const badgeCls   = { live:'badge-live', done:'badge-done', scheduled:'badge-scheduled' };

  el.innerHTML = matches.map(m => {
    const home = teamById(m.homeId)?.name || '—';
    const away = teamById(m.awayId)?.name || '—';
    const s = m.status || 'scheduled';
    const hasScore = s !== 'scheduled';
    const scoreHtml = hasScore
      ? `<span class="sc-score scored">${m.scoreHome} - ${m.scoreAway}</span>`
      : `<span class="sc-score pending">—</span>`;
    return `<div class="schedule-card ${statusClass[s]||''}">
      <span class="sc-num">${esc(m.num||'')}</span>
      <span class="sc-time">${m.time||'—'}</span>
      <span class="sc-court">${esc(m.court||'')}</span>
      <div class="sc-teams">
        <span class="sc-team">${esc(home)}</span>
        <span class="sc-vs">vs</span>
        <span class="sc-team">${esc(away)}</span>
      </div>
      ${scoreHtml}
      <div class="sc-status"><span class="badge ${badgeCls[s]||'badge-scheduled'}">${statusLabel[s]||s}</span></div>
    </div>`;
  }).join('');
}

// ================================================================
// STANDINGS
// ================================================================
function renderStandings(catFilter = 'all') {
  const el = document.getElementById('standings-body');
  if (!el) return;

  const cats = catFilter === 'all'
    ? (D.settings.categories || [])
    : [catFilter];

  if (cats.length === 0) {
    el.innerHTML = '<tr><td colspan="10" class="empty">データなし</td></tr>';
    return;
  }

  // Compute per-cat, flatten with separator
  const rows = [];
  cats.forEach(cat => {
    const teams = (D.teams || []).filter(t => t.category === cat);
    if (teams.length === 0) return;

    const done = (D.matches || []).filter(m => m.status === 'done' && m.category === cat);
    const stats = {};
    teams.forEach(t => { stats[t.id] = { id:t.id, name:t.name, cat, played:0, w:0, d:0, l:0, gf:0, ga:0, pts:0 }; });
    done.forEach(m => {
      if (!stats[m.homeId] || !stats[m.awayId]) return;
      stats[m.homeId].played++; stats[m.awayId].played++;
      stats[m.homeId].gf += m.scoreHome; stats[m.homeId].ga += m.scoreAway;
      stats[m.awayId].gf += m.scoreAway; stats[m.awayId].ga += m.scoreHome;
      if (m.scoreHome > m.scoreAway) {
        stats[m.homeId].w++; stats[m.awayId].l++; stats[m.homeId].pts += 3;
      } else if (m.scoreHome < m.scoreAway) {
        stats[m.awayId].w++; stats[m.homeId].l++; stats[m.awayId].pts += 3;
      } else {
        stats[m.homeId].d++; stats[m.awayId].d++;
        stats[m.homeId].pts++; stats[m.awayId].pts++;
      }
    });

    const sorted = Object.values(stats).sort((a,b) =>
      b.pts - a.pts || (b.gf-b.ga) - (a.gf-a.ga) || b.gf - a.gf
    );

    if (cats.length > 1) {
      rows.push(`<tr><td colspan="10" style="background:var(--bg4);padding:8px 14px;font-size:11px;font-weight:700;color:var(--accent);letter-spacing:0.1em;text-transform:uppercase">${esc(cat)}</td></tr>`);
    }

    sorted.forEach((s, i) => {
      const rank = i + 1;
      const gd = s.gf - s.ga;
      const rankBadge = rank <= 3
        ? `<span class="rank-badge r${rank}">${rank}</span>`
        : `<span class="rank-badge rn">${rank}</span>`;
      const gdClass = gd > 0 ? 'gd-pos' : gd < 0 ? 'gd-neg' : '';
      const rowClass = rank === 1 ? 'top1' : rank === 2 ? 'top2' : rank === 3 ? 'top3' : '';
      rows.push(`<tr class="${rowClass}">
        <td class="num">${rankBadge}</td>
        <td class="team-name-cell">${esc(s.name)}</td>
        <td class="num">${s.played}</td>
        <td class="num">${s.w}</td>
        <td class="num">${s.d}</td>
        <td class="num">${s.l}</td>
        <td class="num pts-cell">${s.pts}</td>
        <td class="num">${s.gf}</td>
        <td class="num">${s.ga}</td>
        <td class="num gd-cell ${gdClass}">${gd > 0 ? '+' : ''}${gd}</td>
      </tr>`);
    });
  });

  el.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="10" style="text-align:center;padding:30px;color:var(--text3)">まだ試合結果がありません</td></tr>';
}

// ================================================================
// RESULTS (recent finished matches)
// ================================================================
function renderResults() {
  const el = document.getElementById('results-grid');
  if (!el) return;

  const done = (D.matches || [])
    .filter(m => m.status === 'done')
    .sort((a, b) => (b.time||'00:00').localeCompare(a.time||'00:00'))
    .slice(0, 12);

  if (done.length === 0) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">🏆</div><p>まだ試合結果がありません</p></div>';
    return;
  }

  el.innerHTML = done.map(m => {
    const home = teamById(m.homeId)?.name || '—';
    const away = teamById(m.awayId)?.name || '—';
    const hw = m.scoreHome > m.scoreAway;
    const aw = m.scoreAway > m.scoreHome;
    return `<div class="result-card">
      <div class="result-meta">${esc(m.num||'')} · ${esc(m.court||'')} · ${m.time||'—'} · ${esc(m.category||'')}</div>
      <div class="result-matchup">
        <span class="result-team" style="${hw?'color:var(--text)':'color:var(--text2)'}">${esc(home)}</span>
        <span class="result-score" style="${hw?'color:var(--green)':aw?'color:var(--red)':'color:var(--text2)'}">${m.scoreHome} - ${m.scoreAway}</span>
        <span class="result-team right" style="${aw?'color:var(--text)':'color:var(--text2)'}">${esc(away)}</span>
      </div>
      ${m.group ? `<div style="font-size:11px;color:var(--text3);margin-top:6px">${esc(m.group)}</div>` : ''}
    </div>`;
  }).join('');
}

// ================================================================
// PHOTOS
// ================================================================
function renderPhotos() {
  const el  = document.getElementById('photo-gallery');
  const sec = document.getElementById('photos-section');
  if (!el) return;

  const photos = D.photos || [];

  if (photos.length === 0) {
    if (sec) sec.style.display = 'none';
    return;
  }
  if (sec) sec.style.display = '';

  el.innerHTML = photos.map((p, i) => `
    <div class="photo-item" onclick="openLightbox('${esc(p.data)}')">
      <img src="${p.data}" alt="大会写真 ${i+1}" loading="lazy">
    </div>
  `).join('');
}

function openLightbox(src) {
  const lb  = document.getElementById('lightbox');
  const img = document.getElementById('lightbox-img');
  if (!lb || !img) return;
  img.src = src;
  lb.classList.add('open');
}

// ================================================================
// SPONSORS (sample/placeholder)
// ================================================================
function renderSponsors() {
  const el = document.getElementById('sponsors-section');
  if (!el) return;

  // 将来: D.sponsors から動的生成
  // 現在はサンプル表示
  const hasRealSponsors = (D.sponsors || []).length > 0;
  if (!hasRealSponsors) {
    // サンプル表示（本番では非表示にするか差し替え）
    document.getElementById('sponsor-gold-row').innerHTML = `
      <div class="sponsor-card" style="min-width:180px;min-height:80px;font-size:15px;font-weight:900;color:var(--yellow);letter-spacing:0.05em">
        SPONSOR A
      </div>
      <div class="sponsor-card" style="min-width:160px;min-height:80px;font-size:14px;font-weight:900;color:var(--yellow)">
        SPONSOR B
      </div>
    `;
    document.getElementById('sponsor-silver-row').innerHTML = `
      <div class="sponsor-card">協賛企業 C</div>
      <div class="sponsor-card">協賛企業 D</div>
      <div class="sponsor-card">協賛企業 E</div>
    `;
  }
}

// ================================================================
// HELPERS
// ================================================================
function teamById(id) {
  return (D.teams || []).find(t => t.id === id) || null;
}

function esc(str) {
  if (!str && str !== 0) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function fmtDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${y}年${parseInt(m)}月${parseInt(d)}日`;
}

function fmtDatetime(dt) {
  const m  = String(dt.getMonth()+1).padStart(2,'0');
  const d  = String(dt.getDate()).padStart(2,'0');
  const h  = String(dt.getHours()).padStart(2,'0');
  const mn = String(dt.getMinutes()).padStart(2,'0');
  return `${m}/${d} ${h}:${mn}`;
}

function fmtTime(dt) {
  return String(dt.getHours()).padStart(2,'0') + ':' + String(dt.getMinutes()).padStart(2,'0');
}
