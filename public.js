/* ================================================================
   TOURNAMENT LIVE BOARD — public.js
   読み取り専用クライアント（Firebase Realtime Database をリアルタイム購読）
   ================================================================ */

'use strict';

// ---- CONFIG ----
const LSKEY_DATA = 'tm_public_cache';
const LSKEY_TAB  = 'tm_public_tab';
const LSKEY_DAY  = 'tm_public_day';
const LSKEY_TEAM = 'tm_my_team';
const TABS = ['home', 'schedule', 'standings', 'venue', 'info'];

// ---- STATE ----
let D = emptyData();
let activeDay = 'all';    // 'all' | 'YYYY-MM-DD'
let schedCat  = 'all';
let standCat  = 'all';
let schedMine = false;    // 日程を「マイチームのみ」に絞る
let schedView = 'time';   // 'time' 時刻順 | 'court' コート別 | 'team' チーム別
let schedTeam = '';       // チーム別表示で選んだチーム
let myTeamId  = null;     // 端末に保存したマイチーム
let dbRef = null;
let currentTid  = null;   // 表示中の大会ID（config/current か ?t= で決まる）
let archiveMode = false;  // ?t= で過去大会を閲覧中
let archives    = {};     // archives/ の一覧（過去の大会）

function emptyData() {
  return {
    settings: { name:'', date:'', dates:[], venue:'', courts:4, categories:[], organizer:'', cosponsor:'', grades:'', format:'', rules:'', mapUrl:'', parkingInfo:'', photoAlbumUrl:'' },
    teams: [], matches: [], emergencies: [], photos: [], sponsors: [], venue: {}, notices: [], docs: [], awards: [], lostItems: []
  };
}

// Firebase は配列をオブジェクトで返すことがあるので正規化
const ARRAY_KEYS = ['teams','matches','emergencies','photos','sponsors','notices','docs','awards','lostItems'];
function normalize(raw) {
  const base = emptyData();
  const out = { ...base, ...(raw || {}) };
  ARRAY_KEYS.forEach(k => {
    const v = out[k];
    if (Array.isArray(v)) out[k] = v.filter(Boolean);
    else if (v && typeof v === 'object') out[k] = Object.values(v).filter(Boolean);
    else out[k] = [];
  });
  const s = { ...base.settings, ...(out.settings || {}) };
  if (!Array.isArray(s.categories)) s.categories = Object.values(s.categories || {});
  if (!Array.isArray(s.dates)) s.dates = Object.values(s.dates || {});
  if (s.dates.length === 0 && s.date) s.dates = [s.date];
  out.settings = s;
  if (!out.venue || typeof out.venue !== 'object') out.venue = {};
  return out;
}

// ================================================================
// BOOT
// ================================================================
document.addEventListener('DOMContentLoaded', () => {
  tryLoadLocal();
  try { myTeamId = localStorage.getItem(LSKEY_TEAM) || null; } catch (e) {}
  initTabs();
  initDayFilter();
  renderAll();
  bindUI();
  connectCloud();
});

// ================================================================
// PERSISTENCE (ローカルキャッシュ)
// ================================================================
function sanitizeTid(s) { return String(s || 'default').replace(/[.#$\[\]\/\s]/g, '-'); }
function urlTid() { return new URLSearchParams(location.search).get('t'); }
// 起動直後は「前回表示した大会」のキャッシュを出し、大会IDが決まったらそのキャッシュに切り替える
function cacheKey() {
  let tid = currentTid;
  if (!tid) { try { tid = localStorage.getItem('tm_public_tid'); } catch (e) {} }
  return LSKEY_DATA + ':' + sanitizeTid(urlTid() || tid || window.TOURNAMENT_ID);
}
function tryLoadLocal() {
  try {
    const raw = localStorage.getItem(cacheKey()) || (!currentTid ? localStorage.getItem(LSKEY_DATA) : null);
    D = raw ? normalize(JSON.parse(raw)) : emptyData();
  } catch (e) { D = emptyData(); }
}
function saveLocalCache(data) {
  try {
    localStorage.setItem(cacheKey(), JSON.stringify(data));
    if (!archiveMode && currentTid) localStorage.setItem('tm_public_tid', currentTid);
  } catch (e) {}
}

// ================================================================
// CLOUD (Firebase Realtime Database — 読み取りのみ)
// ================================================================
function firebaseConfigured() {
  const c = window.FIREBASE_CONFIG || {};
  return !!(c.apiKey && c.databaseURL && c.projectId);
}

async function connectCloud() {
  archiveMode = !!urlTid();
  if (!firebaseConfigured() || typeof firebase === 'undefined') { setSync('idle'); renderArchiveBanner(); return; }
  try {
    if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
    const db = firebase.database();
    setSync('loading');

    // 表示する大会ID: ?t= があればそれ、無ければ config/current、無ければ初期値
    let tid = urlTid();
    if (!tid) {
      try { tid = (await db.ref('config/current').once('value')).val(); } catch (e) {}
    }
    currentTid = sanitizeTid(tid || window.TOURNAMENT_ID);
    tryLoadLocal();
    renderAll();

    dbRef = db.ref(`tournaments/${currentTid}/public`);
    const onData = snap => {
      const v = snap.val();
      if (v) { D = normalize(v); saveLocalCache(D); }
      setSync('ok');
      initDayFilter();
      renderAll();
    };
    const onErr = err => { console.warn('Firebase read failed:', err); setSync('error'); };
    if (archiveMode) dbRef.once('value').then(onData).catch(onErr);   // 過去大会は1回だけ取得
    else dbRef.on('value', onData, onErr);                               // 開催中はリアルタイム

    // 過去の大会一覧
    db.ref('archives').on('value', s => { archives = s.val() || {}; renderArchives(); renderArchiveBanner(); });

    // 表示中の大会が切り替わったら追従（主催者が新しい大会を作成したとき）
    if (!archiveMode) {
      db.ref('config/current').on('value', s => {
        const v = s.val();
        if (v && sanitizeTid(v) !== currentTid) location.reload();
      });
    }
    db.ref('.info/connected').on('value', s => { if (s.val() === false) setSync('error'); });
  } catch (e) {
    console.warn(e);
    setSync('error');
  }
}

async function refreshOnce() {
  if (!dbRef) { renderAll(); return; }
  setSync('loading');
  try {
    const snap = await dbRef.once('value');
    const v = snap.val();
    if (v) { D = normalize(v); saveLocalCache(D); }
    setSync('ok');
    initDayFilter();
    renderAll();
  } catch (e) { setSync('error'); }
}

function setSync(state) {
  const dot  = document.getElementById('sync-dot');
  const text = document.getElementById('last-updated');
  if (!dot) return;
  dot.className = 'sync-dot' + (state === 'loading' ? ' loading' : state === 'error' ? ' error' : state === 'idle' ? ' idle' : '');
  if (text) {
    if (state === 'ok')    text.textContent = '更新 ' + fmtTime(new Date());
    if (state === 'error') text.textContent = 'オフライン';
    if (state === 'idle')  text.textContent = '未接続';
    if (state === 'loading') text.textContent = '接続中…';
  }
}

// ================================================================
// TABS
// ================================================================
function initTabs() {
  const fromHash = location.hash.replace('#', '');
  let saved = null;
  try { saved = localStorage.getItem(LSKEY_TAB); } catch (e) {}
  const initial = TABS.includes(fromHash) ? fromHash : (TABS.includes(saved) ? saved : 'home');
  showTab(initial, false);
  document.querySelectorAll('.tabbar button').forEach(b => {
    b.addEventListener('click', () => showTab(b.dataset.tab, true));
  });
  window.addEventListener('hashchange', () => {
    const t = location.hash.replace('#', '');
    if (TABS.includes(t)) showTab(t, false);
  });
}

function showTab(tab, push) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + tab));
  document.querySelectorAll('.tabbar button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  try { localStorage.setItem(LSKEY_TAB, tab); } catch (e) {}
  if (push && location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

// ================================================================
// DAY FILTER（複数日開催）
// ================================================================
function tournamentDays() {
  const set = new Set([...(D.settings.dates || []), ...(D.matches || []).map(m => m.date).filter(Boolean)]);
  return [...set].sort();
}

function initDayFilter() {
  const days = tournamentDays();
  const today = todayStr();
  let saved = null;
  try { saved = localStorage.getItem(LSKEY_DAY); } catch (e) {}
  if (days.length <= 1) { activeDay = 'all'; return; }
  if (activeDay !== 'all' && days.includes(activeDay)) return;
  if (days.includes(today)) activeDay = today;
  else if (saved && days.includes(saved)) activeDay = saved;
  else activeDay = days[0];
}

function setDay(day) {
  activeDay = day;
  try { localStorage.setItem(LSKEY_DAY, day); } catch (e) {}
  renderDayFilters();
  renderSchedule();
}

function renderDayFilters() {
  const el = document.getElementById('day-filters');
  if (!el) return;
  const days = tournamentDays();
  const hidden = days.length <= 1 || (schedMine && myTeamId) || schedView === 'team';
  if (hidden) { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = '';
  const today = todayStr();
  el.innerHTML = days.map(d =>
    `<button class="filter-tab day ${activeDay === d ? 'active' : ''}" onclick="setDay('${d}')">${fmtDayTab(d)}${d === today ? '<span class="today-dot"></span>' : ''}</button>`
  ).join('') + `<button class="filter-tab day ${activeDay === 'all' ? 'active' : ''}" onclick="setDay('all')">全日程</button>`;
}

// ================================================================
// BIND UI
// ================================================================
function bindUI() {
  const rb = document.getElementById('refresh-btn');
  if (rb) rb.addEventListener('click', async () => {
    rb.classList.add('spinning');
    await refreshOnce();
    setTimeout(() => rb.classList.remove('spinning'), 500);
  });
  const lb = document.getElementById('lightbox');
  if (lb) lb.addEventListener('click', e => { if (e.target === lb || e.target.id === 'lightbox-close') lb.classList.remove('open'); });
}

// ================================================================
// RENDER ALL
// ================================================================
function renderAll() {
  window.D = D;
  if (myTeamId && !teamById(myTeamId) && (D.teams || []).length) { /* チームが消えた場合は選び直し */ }
  renderTopbar();
  renderEmergencyBanner();
  renderArchiveBanner();
  renderHero();
  renderAwards();
  renderMyTeam();
  renderLive();
  renderToday();
  renderNotices();
  renderLost();
  renderArchives();
  // 過去大会の閲覧中はマイチーム・今日の試合を出さない
  if (archiveMode) {
    ['myteam-card', 'today-section'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
  }
  renderResults();
  renderSchedView();
  renderDayFilters();
  renderCategoryFilters();
  renderSchedule();
  renderStandings();
  renderBracket();
  renderVenue();
  renderOverview();
  renderDocs();
  renderTeamsPublic();
  renderPhotos();
  renderSponsors();
}

// ================================================================
// TOPBAR / HERO
// ================================================================
function renderTopbar() {
  const el = document.getElementById('topbar-name');
  if (el) el.textContent = D.settings.name || 'Tournament Live Board';
}

function renderHero() {
  const s = D.settings;
  const nameEl  = document.getElementById('hero-title');
  const dateEl  = document.getElementById('hero-date');
  const venueEl = document.getElementById('hero-venue');
  if (nameEl)  nameEl.textContent  = s.name  || 'TOURNAMENT';
  if (dateEl)  dateEl.textContent  = fmtDateRange(s.dates && s.dates.length ? s.dates : [s.date].filter(Boolean)) || '—';
  if (venueEl) venueEl.textContent = s.venue || '—';
}

// ================================================================
// EMERGENCY BANNER（直近24時間・最大3件）
// ================================================================
const EMG_TYPES = {
  thunder:    { label: '⚡ 雷',       cls: 'thunder' },
  heatstroke: { label: '🌡️ 熱中症',   cls: 'heatstroke' },
  parking:    { label: '🅿️ 駐車場',    cls: 'parking' },
  venue:      { label: '📍 会場変更',  cls: 'venue' },
  other:      { label: '📢 お知らせ',  cls: 'other' },
};

function renderEmergencyBanner() {
  const banner = document.getElementById('emergency-banner');
  if (!banner) return;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recent = (D.emergencies || [])
    .filter(e => new Date(e.sentAt).getTime() > cutoff)
    .sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt))
    .slice(0, 3);
  if (recent.length === 0) { banner.classList.remove('visible'); banner.innerHTML = ''; return; }
  banner.innerHTML = recent.map(e => {
    const t = EMG_TYPES[e.type] || EMG_TYPES.other;
    return `<div class="emg-item ${t.cls}">
      <span class="emg-label">${t.label}</span>
      <span class="emg-title-text">${esc(e.title)}</span>
      <span class="emg-time">${fmtDatetime(new Date(e.sentAt))}</span>
    </div>`;
  }).join('');
  banner.classList.add('visible');
}

// ================================================================
// お知らせ一覧（ホーム）
// ================================================================
function renderNotices() {
  const el = document.getElementById('notice-list');
  if (!el) return;
  const list = (D.emergencies || [])
    .slice()
    .sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt))
    .slice(0, 8);
  if (list.length === 0) {
    el.innerHTML = '<div class="empty compact"><p>現在お知らせはありません</p></div>';
    return;
  }
  el.innerHTML = list.map(e => {
    const t = EMG_TYPES[e.type] || EMG_TYPES.other;
    const target = e.target === 'all' || !e.target ? '全チーム' : (e.cat || '');
    return `<div class="notice-item ${t.cls}">
      <div class="notice-head">
        <span class="notice-label">${t.label}</span>
        <span class="notice-title">${esc(e.title)}</span>
      </div>
      ${e.body ? `<div class="notice-body">${esc(e.body)}</div>` : ''}
      <div class="notice-time">${fmtDatetime(new Date(e.sentAt))} · ${esc(target)}</div>
    </div>`;
  }).join('');
}

// ================================================================
// LIVE / NEXT（ホーム）
// ================================================================
function renderLive() {
  const all = D.matches || [];
  const today = todayStr();
  const liveMatches = all.filter(m => m.status === 'live').sort(byDateTime);
  // 「次の試合」は今日の予定を優先。今日の予定が無ければ最も早い予定。
  let upcoming = all.filter(m => m.status === 'scheduled' && (!m.date || m.date === today)).sort(byDateTime);
  if (upcoming.length === 0) upcoming = all.filter(m => m.status === 'scheduled').sort(byDateTime);
  const nextMatches = upcoming.slice(0, 3);

  const liveEl = document.getElementById('live-matches');
  const nextEl = document.getElementById('next-matches');
  if (liveEl) {
    liveEl.innerHTML = liveMatches.length
      ? liveMatches.map(m => buildMatchCard(m, 'live')).join('')
      : '<div class="empty compact"><div class="empty-icon">⚽</div><p>現在進行中の試合はありません</p></div>';
  }
  if (nextEl) {
    nextEl.innerHTML = nextMatches.length
      ? nextMatches.map(m => buildMatchCard(m, 'next')).join('')
      : '<div class="empty compact"><p>次の試合はありません</p></div>';
  }
}

function buildMatchCard(m, type) {
  const homeName = slotName(m, 'home');
  const awayName = slotName(m, 'away');
  const hasScore = m.status !== 'scheduled';
  const badgeHtml = type === 'live'
    ? '<span class="live-badge live"><span class="pulse-dot"></span> LIVE</span>'
    : '<span class="live-badge next">NEXT</span>';
  const scoreHtml = hasScore
    ? `<div class="score-display"><span class="score-num">${m.scoreHome}</span><span class="score-sep">-</span><span class="score-num">${m.scoreAway}</span></div>`
    : `<div class="score-pending">${m.time || 'vs'}</div>`;
  const multi = tournamentDays().length > 1;
  return `<div class="live-card ${type === 'live' ? 'is-live' : 'is-next'}">
    <div class="live-card-header">
      ${badgeHtml}
      <span class="live-card-meta">${multi && m.date ? fmtDayShort(m.date) + ' · ' : ''}${esc(m.num || '')} · ${esc(m.court || '')}${type === 'live' && m.time ? ' · ' + m.time : ''}</span>
    </div>
    <div class="live-card-body">
      <div class="matchup">
        <div class="team-side">
          <div class="team-name big">${esc(homeName)}</div>
          <div class="team-cat">${esc(m.category || '')}</div>
        </div>
        <div class="score-box">${scoreHtml}</div>
        <div class="team-side right">
          <div class="team-name big">${esc(awayName)}</div>
          <div class="team-cat">${esc(m.group || '')}</div>
        </div>
      </div>
    </div>
  </div>`;
}

// ================================================================
// CATEGORY FILTERS
// ================================================================
function renderCategoryFilters() {
  const cats = (D.settings.categories || []);
  [['sched-filters', schedCat], ['stand-filters', standCat]].forEach(([id, current]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const mineOn = id === 'sched-filters' && schedMine;
    let html = '';
    if (id === 'sched-filters' && myTeamId && teamById(myTeamId)) {
      html += `<button class="filter-tab mine ${schedMine ? 'active' : ''}" onclick="toggleSchedMine()">★ マイチーム</button>`;
    }
    if (cats.length > 1) {
      html += `<button class="filter-tab ${current === 'all' && !mineOn ? 'active' : ''}" onclick="setCatFilter('${id}','all')">すべて</button>`
        + cats.map(c => `<button class="filter-tab ${current === c && !mineOn ? 'active' : ''}" onclick="setCatFilter('${id}',${JSON.stringify(c)})">${esc(c)}</button>`).join('');
    }
    el.innerHTML = html;
  });
}

function setCatFilter(containerId, cat) {
  if (containerId === 'sched-filters') { schedCat = cat; schedMine = false; renderCategoryFilters(); renderSchedule(); }
  if (containerId === 'stand-filters') { standCat = cat; renderCategoryFilters(); renderStandings(); renderBracket(); }
}

function toggleSchedMine() {
  schedMine = !schedMine;
  renderSchedView();
  renderDayFilters();
  renderCategoryFilters();
  renderSchedule();
}

// ---- 表示切替: 時刻順 / コート別 / チーム別 ----
function renderSchedView() {
  const el = document.getElementById('sched-view');
  if (!el) return;
  const views = [['time', '時刻順'], ['court', 'コート別'], ['team', 'チーム別']];
  const mineOn = schedMine && myTeamId;
  el.innerHTML = views.map(([v, l]) =>
    `<button class="filter-tab view ${!mineOn && schedView === v ? 'active' : ''}" onclick="setSchedView('${v}')">${l}</button>`).join('');
}
function setSchedView(v) {
  schedView = v;
  schedMine = false;
  renderSchedView();
  renderDayFilters();
  renderCategoryFilters();
  renderSchedule();
}
function setSchedTeam(id) {
  schedTeam = id || '';
  renderSchedule();
}
function renderSchedTeamSelect(show) {
  const w = document.getElementById('sched-team-wrap');
  if (!w) return;
  w.style.display = show ? '' : 'none';
  if (show) w.innerHTML = teamSelectHtml(schedTeam, 'setSchedTeam', 'チームを選ぶ…');
}

// ================================================================
// SCHEDULE
// ================================================================
function renderSchedule() {
  const el = document.getElementById('schedule-cards');
  if (!el) return;
  let matches = [...(D.matches || [])];
  const mineMode  = !!(schedMine && myTeamId && teamById(myTeamId));
  const teamMode  = !mineMode && schedView === 'team';
  const courtMode = !mineMode && schedView === 'court';
  renderSchedTeamSelect(teamMode);

  if (mineMode) {
    matches = matches.filter(m => m.homeId === myTeamId || m.awayId === myTeamId);
  } else if (teamMode) {
    if (!schedTeam || !teamById(schedTeam)) {
      el.innerHTML = '<div class="empty compact"><div class="empty-icon">👆</div><p>上のリストからチームを選ぶと、そのチームの全試合を表示します</p></div>';
      return;
    }
    matches = matches.filter(m => m.homeId === schedTeam || m.awayId === schedTeam);
  } else {
    if (schedCat !== 'all') matches = matches.filter(m => m.category === schedCat);
    if (activeDay !== 'all') matches = matches.filter(m => (m.date || '') === activeDay || (!m.date && tournamentDays()[0] === activeDay));
  }
  const multi = tournamentDays().length > 1;
  if (courtMode) {
    matches.sort((a, b) => (a.date || '').localeCompare(b.date || '')
      || (a.court || '').localeCompare(b.court || '', 'ja', { numeric: true })
      || byDateTime(a, b));
  } else {
    matches.sort(byDateTime);
  }

  if (matches.length === 0) {
    el.innerHTML = `<div class="empty"><div class="empty-icon">📋</div><p>${mineMode ? 'マイチームの試合はまだ登録されていません' : teamMode ? 'このチームの試合はまだ登録されていません' : 'この条件の試合はありません'}</p></div>`;
    return;
  }
  const statusLabel = { live: '進行中', done: '終了', scheduled: '予定' };
  const statusClass = { live: 'status-live', done: 'status-done', scheduled: '' };
  const badgeCls    = { live: 'badge-live', done: 'badge-done', scheduled: 'badge-scheduled' };

  // 見出し: 全日程・マイチーム・チーム別は日付ごと、コート別はコートごと
  let lastKey = null;
  const showDateHeaders = (mineMode || teamMode || activeDay === 'all') && multi;
  el.innerHTML = matches.map(m => {
    let header = '';
    const dateLabel = m.date ? fmtDateJa(m.date) : '日付未設定';
    const key = courtMode
      ? `${showDateHeaders ? (m.date || '') + '|' : ''}${m.court || ''}`
      : (showDateHeaders ? (m.date || '') : null);
    if (key !== null && key !== lastKey) {
      lastKey = key;
      header = courtMode
        ? `<div class="day-heading court">${esc(m.court || 'コート未定')}${showDateHeaders ? `<span class="sub">${dateLabel}</span>` : ''}</div>`
        : `<div class="day-heading">${dateLabel}</div>`;
    }
    const home = slotName(m, 'home');
    const away = slotName(m, 'away');
    const s = m.status || 'scheduled';
    const scoreHtml = s !== 'scheduled'
      ? `<span class="sc-score scored">${m.scoreHome} - ${m.scoreAway}</span>`
      : `<span class="sc-score pending">—</span>`;
    return header + `<div class="schedule-card ${statusClass[s] || ''} ${isMine(m) ? 'mine' : ''}">
      <span class="sc-num">${esc(m.num || '')}</span>
      <span class="sc-time">${m.time || '—'}</span>
      <span class="sc-court">${esc(m.court || '')}</span>
      <div class="sc-teams">
        <span class="sc-team">${esc(home)}</span>
        <span class="sc-vs">vs</span>
        <span class="sc-team">${esc(away)}</span>
      </div>
      ${scoreHtml}
      <div class="sc-status"><span class="badge ${badgeCls[s] || 'badge-scheduled'}">${statusLabel[s] || s}</span>${m.group ? `<span class="sc-group">${esc(m.group)}</span>` : ''}</div>
    </div>`;
  }).join('');
}

// ================================================================
// STANDINGS（カテゴリ → グループ別）
// ================================================================
function renderStandings() {
  const el = document.getElementById('standings-body');
  if (!el) return;
  const cats = standCat === 'all' ? (D.settings.categories || []) : [standCat];
  if (cats.length === 0) {
    el.innerHTML = '<tr><td colspan="10" class="empty-cell">データなし</td></tr>';
    return;
  }
  const rows = [];
  cats.forEach(cat => {
    const teams = (D.teams || []).filter(t => t.category === cat);
    if (teams.length === 0) return;
    // 予選（決勝T以外）の終了試合だけ集計
    const done = (D.matches || []).filter(m => m.status === 'done' && m.category === cat && !isKnockout(m));
    // グループ分け: 試合の group 値からチームの所属を推定
    const groupOf = {};
    (D.matches || []).filter(m => m.category === cat && !isKnockout(m) && m.group).forEach(m => {
      if (m.homeId) groupOf[m.homeId] = m.group;
      if (m.awayId) groupOf[m.awayId] = m.group;
    });
    const groups = {};
    teams.forEach(t => { const g = groupOf[t.id] || ''; (groups[g] = groups[g] || []).push(t); });

    Object.keys(groups).sort().forEach(g => {
      const stats = {};
      groups[g].forEach(t => { stats[t.id] = { id: t.id, name: t.name, played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }; });
      done.forEach(m => {
        if (!stats[m.homeId] || !stats[m.awayId]) return;
        stats[m.homeId].played++; stats[m.awayId].played++;
        stats[m.homeId].gf += m.scoreHome; stats[m.homeId].ga += m.scoreAway;
        stats[m.awayId].gf += m.scoreAway; stats[m.awayId].ga += m.scoreHome;
        if (m.scoreHome > m.scoreAway)      { stats[m.homeId].w++; stats[m.awayId].l++; stats[m.homeId].pts += 3; }
        else if (m.scoreHome < m.scoreAway) { stats[m.awayId].w++; stats[m.homeId].l++; stats[m.awayId].pts += 3; }
        else { stats[m.homeId].d++; stats[m.awayId].d++; stats[m.homeId].pts++; stats[m.awayId].pts++; }
      });
      const sorted = sortStandings(Object.values(stats), done, D.settings.tiebreak || 'gd');
      const heading = [cats.length > 1 ? cat : null, g || null].filter(Boolean).join(' · ');
      if (heading) rows.push(`<tr class="group-row"><td colspan="10">${esc(heading)}</td></tr>`);
      sorted.forEach((s, i) => {
        const rank = i + 1, gd = s.gf - s.ga;
        const rankBadge = `<span class="rank-badge ${rank <= 3 ? 'r' + rank : 'rn'}">${rank}</span>`;
        rows.push(`<tr class="${rank === 1 ? 'top1' : rank === 2 ? 'top2' : rank === 3 ? 'top3' : ''}">
          <td class="num">${rankBadge}</td>
          <td class="team-name-cell">${esc(s.name)}</td>
          <td class="num">${s.played}</td><td class="num">${s.w}</td><td class="num">${s.d}</td><td class="num">${s.l}</td>
          <td class="num pts-cell">${s.pts}</td>
          <td class="num">${s.gf}</td><td class="num">${s.ga}</td>
          <td class="num gd-cell ${gd > 0 ? 'gd-pos' : gd < 0 ? 'gd-neg' : ''}">${gd > 0 ? '+' : ''}${gd}</td>
        </tr>`);
      });
    });
  });
  el.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="10" class="empty-cell">まだ試合結果がありません</td></tr>';
  const note = document.getElementById('standings-note');
  if (note) note.textContent = '勝点3 / 引分1。順位は ' + ((D.settings.tiebreak === 'h2h') ? '勝点 → 直接対決 → 得失点差 → 総得点' : '勝点 → 得失点差 → 総得点') + ' の順で決定。決勝トーナメントは含みません。';
}

function sortStandings(rows, doneMatches, tiebreak) {
  const h2h = (a, b) => {
    let pa = 0, pb = 0, ga = 0, gb = 0;
    doneMatches.forEach(m => {
      const aHome = m.homeId === a.id && m.awayId === b.id;
      const bHome = m.homeId === b.id && m.awayId === a.id;
      if (!aHome && !bHome) return;
      const sa = aHome ? m.scoreHome : m.scoreAway;
      const sb = aHome ? m.scoreAway : m.scoreHome;
      ga += sa; gb += sb;
      if (sa > sb) pa += 3; else if (sb > sa) pb += 3; else { pa++; pb++; }
    });
    return (pb - pa) || ((gb - ga) - (ga - gb));
  };
  return rows.sort((a, b) => {
    if (b.pts !== a.pts) return b.pts - a.pts;
    if (tiebreak === 'h2h') { const r = h2h(a, b); if (r) return r; }
    return ((b.gf - b.ga) - (a.gf - a.ga)) || (b.gf - a.gf) || a.name.localeCompare(b.name, 'ja');
  });
}

function isKnockout(m) {
  return (m.round !== undefined && m.round !== null)
    || /決勝|トーナメント|順位決定|準決勝|3位/.test(m.group || '') || /^K\d/.test(m.num || '');
}

// ================================================================
// RESULTS（終了した試合・新しい順）
// ================================================================
function renderResults() {
  const el = document.getElementById('results-grid');
  if (!el) return;
  const done = (D.matches || []).filter(m => m.status === 'done')
    .sort((a, b) => ((b.finishedAt || 0) - (a.finishedAt || 0)) || -byDateTime(a, b)).slice(0, 12);
  if (done.length === 0) {
    el.innerHTML = '<div class="empty compact"><div class="empty-icon">🏆</div><p>まだ試合結果がありません</p></div>';
    return;
  }
  const multi = tournamentDays().length > 1;
  el.innerHTML = done.map(m => {
    const home = teamById(m.homeId)?.name || '—';
    const away = teamById(m.awayId)?.name || '—';
    const hw = m.scoreHome > m.scoreAway, aw = m.scoreAway > m.scoreHome;
    return `<div class="result-card">
      <div class="result-meta">${multi && m.date ? fmtDayShort(m.date) + ' · ' : ''}${esc(m.num || '')} · ${esc(m.court || '')} · ${m.time || '—'} · ${esc(m.category || '')}${m.group ? ' · ' + esc(m.group) : ''}</div>
      <div class="result-matchup">
        <span class="result-team ${hw ? 'win' : ''}">${esc(home)}</span>
        <span class="result-score ${hw ? 'home-win' : aw ? 'away-win' : 'draw'}">${m.scoreHome} - ${m.scoreAway}</span>
        <span class="result-team right ${aw ? 'win' : ''}">${esc(away)}</span>
      </div>
    </div>`;
  }).join('');
}

// ================================================================
// VENUE（会場・駐車場・注意事項）
// ================================================================
function renderVenue() {
  const s = D.settings;
  const vEl = document.getElementById('venue-body');
  const pEl = document.getElementById('parking-body');
  const rEl = document.getElementById('rules-body');
  if (vEl) {
    const mapUrl = s.mapUrl || (s.venue ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.venue) : '');
    vEl.innerHTML = s.venue
      ? `<div class="venue-name">${esc(s.venue)}</div>
         ${mapUrl ? `<a class="action-link" href="${esc(mapUrl)}" target="_blank" rel="noopener">📍 Google マップで開く</a>` : ''}
         ${D.venue?.mapImage ? `<div class="venue-map"><img src="${esc(D.venue.mapImage)}" alt="会場配置図" loading="lazy" onclick="openLightbox(this.src)"></div>` : ''}`
      : '<div class="empty compact"><p>会場情報は準備中です</p></div>';
  }
  if (pEl) {
    pEl.innerHTML = s.parkingInfo
      ? `<div class="prose">${esc(s.parkingInfo)}</div>
         ${D.venue?.parkingImage ? `<div class="venue-map"><img src="${esc(D.venue.parkingImage)}" alt="駐車場案内図" loading="lazy" onclick="openLightbox(this.src)"></div>` : ''}`
      : '<div class="empty compact"><p>駐車場案内は準備中です</p></div>';
  }
  if (rEl) {
    rEl.innerHTML = s.rules
      ? `<div class="prose">${esc(s.rules)}</div>`
      : '<div class="empty compact"><p>注意事項は準備中です</p></div>';
  }
  const fEl = document.getElementById('facility-body');
  if (fEl) {
    fEl.innerHTML = s.venueNotes
      ? `<div class="prose facility">${esc(s.venueNotes)}</div>`
      : '<div class="empty compact"><p>施設案内は準備中です</p></div>';
  }
}

// ================================================================
// DOCS（大会資料ダウンロード）
// ================================================================
function renderDocs() {
  const sec = document.getElementById('docs-section');
  const el = document.getElementById('docs-body');
  if (!sec || !el) return;
  const docs = D.docs || [];
  if (!docs.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  const icon = u => /\.pdf(\?|$)/i.test(u) ? '📄' : /drive\.google|docs\.google/.test(u) ? '📁' : /\.(png|jpe?g|gif|webp)(\?|$)/i.test(u) ? '🖼️' : '🔗';
  el.innerHTML = `<div class="doc-list">${docs.map(d => `
    <a class="doc-item" href="${esc(d.url)}" target="_blank" rel="noopener">
      <span class="doc-icon">${icon(d.url || '')}</span>
      <span class="doc-text"><span class="doc-title">${esc(d.title)}</span>${d.note ? `<span class="doc-note">${esc(d.note)}</span>` : ''}</span>
      <span class="doc-arrow">↗</span>
    </a>`).join('')}</div>`;
}

// ================================================================
// TEAMS（参加チーム一覧）
// ================================================================
function renderTeamsPublic() {
  const sec = document.getElementById('teams-section');
  const el = document.getElementById('teams-body');
  if (!sec || !el) return;
  const teams = D.teams || [];
  if (!teams.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  const cats = D.settings.categories || [];
  const byCat = {};
  teams.forEach(t => { const c = t.category || ''; (byCat[c] = byCat[c] || []).push(t); });
  const keys = [...cats.filter(c => byCat[c]), ...Object.keys(byCat).filter(c => !cats.includes(c))];
  el.innerHTML = keys.map(c => `<div class="team-group">
    ${keys.length > 1 ? `<div class="team-group-title">${esc(c || 'その他')}<span>${byCat[c].length}チーム</span></div>` : ''}
    <div class="team-grid">${byCat[c].slice().sort((a, b) => a.name.localeCompare(b.name, 'ja')).map(teamCardHtml).join('')}</div>
  </div>`).join('');
}

function teamCardHtml(t) {
  const initial = (t.name || '?').trim().charAt(0);
  const logo = (t.logo
    ? `<img class="team-logo" src="${esc(t.logo)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display=''">`
    : '') + `<div class="team-logo ph" ${t.logo ? 'style="display:none"' : ''}>${esc(initial)}</div>`;
  return `<div class="team-card ${t.id === myTeamId ? 'mine' : ''}">
    ${logo}
    <div class="team-card-body">
      <div class="team-card-name">${t.id === myTeamId ? '<span class="myteam-star">★</span> ' : ''}${esc(t.name)}</div>
      ${t.region ? `<div class="team-card-region">📍 ${esc(t.region)}</div>` : ''}
      ${t.intro ? `<div class="team-card-intro">${esc(t.intro)}</div>` : ''}
      ${snsLinkHtml(t.sns)}
    </div>
  </div>`;
}

function snsLinkHtml(sns) {
  if (!sns) return '';
  const urls = String(sns).split(/[\s,、]+/).filter(u => /^https?:\/\//i.test(u));
  if (!urls.length) return '';
  const label = u =>
    /instagram\.com/i.test(u) ? 'Instagram' :
    /(twitter|x)\.com/i.test(u) ? 'X' :
    /facebook\.com/i.test(u) ? 'Facebook' :
    /youtube\.com|youtu\.be/i.test(u) ? 'YouTube' :
    /tiktok\.com/i.test(u) ? 'TikTok' :
    /line\.me|lin\.ee/i.test(u) ? 'LINE' : 'Web';
  return `<div class="team-card-links">${urls.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">${label(u)} ↗</a>`).join('')}</div>`;
}

// ================================================================
// OVERVIEW（大会概要）
// ================================================================
function renderOverview() {
  const el = document.getElementById('overview-body');
  if (!el) return;
  const s = D.settings;
  const dates = s.dates && s.dates.length ? s.dates : [s.date].filter(Boolean);
  const rows = [
    ['大会名', s.name],
    ['日程', dates.length > 1 ? dates.map(fmtDateJa).join('<br>') : fmtDateJa(dates[0] || '')],
    ['会場', s.venue],
    ['対象', s.grades],
    ['カテゴリー', (s.categories || []).join(' / ')],
    ['競技方法', s.format ? `<span class="prose">${esc(s.format)}</span>` : ''],
    ['主催', s.organizer],
    ['協賛・後援', s.cosponsor],
    ['参加費', s.fee ? `${Number(s.fee).toLocaleString('ja-JP')}円 / チーム` : ''],
  ].filter(([, v]) => v);
  if (rows.length === 0) { el.innerHTML = '<div class="empty compact"><p>大会情報は準備中です</p></div>'; return; }
  el.innerHTML = `<dl class="overview-dl">${rows.map(([k, v]) =>
    `<dt>${k}</dt><dd>${k === '日程' || k === '競技方法' ? v : esc(v)}</dd>`).join('')}</dl>`;
}

// ================================================================
// PHOTOS（Google フォト共有アルバム + ローカルキャッシュ写真）
// ================================================================
function renderPhotos() {
  const el  = document.getElementById('photo-gallery');
  const sec = document.getElementById('photos-section');
  const link = document.getElementById('photo-album-link');
  if (!el || !sec) return;
  const url = D.settings.photoAlbumUrl || '';
  const photos = D.photos || [];
  if (!url && photos.length === 0) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  if (link) link.innerHTML = url ? `<a class="action-link" href="${esc(url)}" target="_blank" rel="noopener">📷 大会フォトアルバムを開く</a>` : '';
  el.innerHTML = photos.map((p, i) => `
    <div class="photo-item" onclick="openLightbox('${esc(p.data)}')">
      <img src="${p.data}" alt="大会写真 ${i + 1}" loading="lazy">
    </div>`).join('');
}

function openLightbox(src) {
  const lb  = document.getElementById('lightbox');
  const img = document.getElementById('lightbox-img');
  if (!lb || !img) return;
  img.src = src;
  lb.classList.add('open');
}

// ================================================================
// SPONSORS（登録があるときだけ表示）
// ================================================================
function renderSponsors() {
  const sec = document.getElementById('sponsors-section');
  if (!sec) return;
  const list = D.sponsors || [];
  if (list.length === 0) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  const card = sp => {
    const inner = `${sp.logo ? `<img src="${esc(sp.logo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
      <span class="sponsor-name">${esc(sp.name)}</span>
      ${sp.intro ? `<span class="sponsor-intro">${esc(sp.intro)}</span>` : ''}
      ${sp.url ? '<span class="sponsor-link">Webサイト ↗</span>' : ''}`;
    return sp.url
      ? `<a class="sponsor-card ${sp.tier === 'gold' ? 'gold' : ''}" href="${esc(sp.url)}" target="_blank" rel="noopener">${inner}</a>`
      : `<div class="sponsor-card ${sp.tier === 'gold' ? 'gold' : ''}">${inner}</div>`;
  };
  const gold = list.filter(s => s.tier === 'gold');
  const silver = list.filter(s => s.tier !== 'gold');
  const gEl = document.getElementById('sponsor-gold-row'), sEl = document.getElementById('sponsor-silver-row');
  if (gEl) { gEl.innerHTML = gold.map(card).join(''); gEl.parentElement.style.display = gold.length ? '' : 'none'; }
  if (sEl) { sEl.innerHTML = silver.map(card).join(''); sEl.parentElement.style.display = silver.length ? '' : 'none'; }
}

// ================================================================
// MY TEAM（端末に保存。次の試合をホーム最上部に固定表示）
// ================================================================
function renderMyTeam() {
  const el = document.getElementById('myteam-card');
  if (!el) return;
  const teams = D.teams || [];
  const team = myTeamId ? teamById(myTeamId) : null;

  if (!team) {
    if (teams.length === 0) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="myteam-card pick">
      <div class="myteam-pick-title">★ あなたのチームを選ぶ</div>
      <div class="myteam-pick-sub">次の試合の時間・コート・対戦相手を、いつでもここに表示します（この端末にだけ保存されます）</div>
      ${teamSelectHtml('')}
    </div>`;
    return;
  }

  const mine = (D.matches || []).filter(m => m.homeId === team.id || m.awayId === team.id).sort(byDateTime);
  const live = mine.find(m => m.status === 'live');
  const next = live || mine.find(m => m.status === 'scheduled');
  const last = mine.filter(m => m.status === 'done').sort((a, b) => ((b.finishedAt || 0) - (a.finishedAt || 0)) || -byDateTime(a, b))[0];
  const multi = tournamentDays().length > 1;

  let main;
  if (next) {
    const isHome = next.homeId === team.id;
    const opp = slotName(next, isHome ? 'away' : 'home');
    const when = `${multi && next.date ? fmtDayTab(next.date) + ' ' : ''}${next.time || '時間未定'}`;
    const stage = stageLabel(next);
    const score = live ? (isHome ? `${next.scoreHome} - ${next.scoreAway}` : `${next.scoreAway} - ${next.scoreHome}`) : '';
    main = `<div class="myteam-next ${live ? 'live' : ''}">
      <div class="myteam-next-label">
        ${live ? '<span class="live-badge live"><span class="pulse-dot"></span> 試合中</span>' : '<span class="live-badge next">次の試合</span>'}
        ${stage ? `<span class="myteam-stage">${esc(stage)}</span>` : ''}
        ${next.num ? `<span class="myteam-num">${esc(next.num)}</span>` : ''}
      </div>
      <div class="myteam-next-main">
        <div class="myteam-when">${esc(when)}</div>
        <div class="myteam-court">${esc(next.court || 'コート未定')}</div>
      </div>
      <div class="myteam-opp">vs <b>${esc(opp)}</b>${score ? `<span class="myteam-score">${score}</span>` : ''}</div>
    </div>`;
  } else {
    main = `<div class="myteam-next done">
      <div class="myteam-next-label"><span class="live-badge done">予定なし</span></div>
      <div class="myteam-opp">${mine.length ? '全ての試合が終了しました。お疲れさまでした！' : 'まだ試合が登録されていません'}</div>
    </div>`;
  }

  let lastHtml = '';
  if (last) {
    const isHome = last.homeId === team.id;
    const gf = isHome ? last.scoreHome : last.scoreAway, ga = isHome ? last.scoreAway : last.scoreHome;
    const res = gf > ga ? '○ 勝ち' : gf < ga ? '● 負け' : '△ 引分';
    lastHtml = `<div class="myteam-last">前の試合: <b>${res} ${gf}-${ga}</b> vs ${esc(slotName(last, isHome ? 'away' : 'home'))}</div>`;
  }

  el.innerHTML = `<div class="myteam-card">
    <div class="myteam-head">
      <div class="myteam-title"><span class="myteam-star">★</span><span class="myteam-name">${esc(team.name)}</span><span class="myteam-cat">${esc(team.category || '')}</span></div>
      <button class="myteam-change" onclick="clearMyTeam()">変更</button>
    </div>
    ${main}
    <div class="myteam-foot">
      ${lastHtml}
      <a href="#schedule" class="myteam-link" onclick="openMySchedule();return false;">全試合を見る →</a>
    </div>
  </div>`;
}

function teamSelectHtml(current, handler = 'setMyTeam', placeholder = 'チームを選択…') {
  const cats = D.settings.categories || [];
  const byCat = {};
  (D.teams || []).forEach(t => { const c = t.category || ''; (byCat[c] = byCat[c] || []).push(t); });
  const keys = [...cats.filter(c => byCat[c]), ...Object.keys(byCat).filter(c => !cats.includes(c))];
  return `<select class="myteam-select" onchange="${handler}(this.value)" aria-label="チームを選択">
    <option value="">${placeholder}</option>
    ${keys.map(c => `<optgroup label="${esc(c || 'その他')}">${byCat[c].slice().sort((a, b) => a.name.localeCompare(b.name, 'ja'))
      .map(t => `<option value="${esc(t.id)}" ${t.id === current ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}
  </select>`;
}

function setMyTeam(id) {
  myTeamId = id || null;
  try { if (id) localStorage.setItem(LSKEY_TEAM, id); else localStorage.removeItem(LSKEY_TEAM); } catch (e) {}
  if (!id) schedMine = false;
  renderMyTeam();
  renderToday();
  renderCategoryFilters();
  renderSchedule();
  renderBracket();
}
function clearMyTeam() { setMyTeam(''); }

function openMySchedule() {
  schedMine = true;
  showTab('schedule', true);
  renderCategoryFilters();
  renderSchedule();
}

function isMine(m) { return !!myTeamId && (m.homeId === myTeamId || m.awayId === myTeamId); }

// ================================================================
// TODAY（今日の試合・残り試合を上から）
// ================================================================
function renderToday() {
  const el = document.getElementById('today-list');
  const sec = document.getElementById('today-section');
  const sum = document.getElementById('today-summary');
  if (!el || !sec) return;
  const days = tournamentDays();
  const today = todayStr();
  if (!days.includes(today)) { sec.style.display = 'none'; return; }
  const list = (D.matches || []).filter(m => (m.date || days[0]) === today).sort(byDateTime);
  sec.style.display = '';
  const remaining = list.filter(m => m.status !== 'done');
  if (sum) sum.textContent = `${fmtDateJa(today)} · 全${list.length}試合（終了 ${list.length - remaining.length} / 残り ${remaining.length}）`;
  if (list.length === 0) { el.innerHTML = '<div class="empty compact"><p>本日の試合はありません</p></div>'; return; }
  if (remaining.length === 0) { el.innerHTML = '<div class="empty compact"><div class="empty-icon">🏁</div><p>本日の試合はすべて終了しました</p></div>'; return; }
  const show = remaining.slice(0, 10);
  el.innerHTML = show.map(m => `<div class="today-row ${m.status === 'live' ? 'live' : ''} ${isMine(m) ? 'mine' : ''}">
      <span class="today-time">${m.time || '—'}</span>
      <span class="today-court">${esc(m.court || '')}</span>
      <span class="today-teams">${esc(slotName(m, 'home'))} <span class="sc-vs">vs</span> ${esc(slotName(m, 'away'))}</span>
      <span class="today-status">${m.status === 'live'
        ? `<span class="badge badge-live">${m.scoreHome}-${m.scoreAway}</span>`
        : `<span class="today-cat">${esc(m.category || '')}</span>`}</span>
    </div>`).join('')
    + (remaining.length > show.length
      ? `<a class="more-link" href="#schedule" onclick="showTab('schedule',true);return false;">残り ${remaining.length - show.length} 試合を日程で見る →</a>`
      : '');
}

// ================================================================
// BRACKET（決勝トーナメント: スマホは縦積み、PCは横並び）
// ================================================================
function bracketList(cat) {
  return (D.matches || [])
    .filter(m => m.category === cat && m.round !== undefined && m.round !== null)
    .sort((a, b) => a.round - b.round || (a.isThirdPlace ? 1 : 0) - (b.isThirdPlace ? 1 : 0) || (a.bracketIndex || 0) - (b.bracketIndex || 0));
}
function bracketTotalRounds(list) {
  return list.filter(m => !m.isThirdPlace).reduce((mx, m) => Math.max(mx, m.round), 0);
}
function roundName(round, total, isThird) {
  if (isThird) return '3位決定戦';
  const d = total - round;
  if (d === 0) return '決勝';
  if (d === 1) return '準決勝';
  if (d === 2) return '準々決勝';
  return `${round}回戦`;
}
function stageLabel(m) {
  if (m.round === undefined || m.round === null) return m.group || '';
  return roundName(m.round, bracketTotalRounds(bracketList(m.category)), m.isThirdPlace);
}
function seedLabel(seed) {
  if (!seed) return '';
  const g = seed.group ? seed.group.replace(/グループ$/, '') : '';
  return `${g}${g ? '組' : ''}${seed.rank}位`;
}
function matchWinner(m) {
  if (m.status !== 'done') return null;
  if (m.scoreHome > m.scoreAway) return m.homeId || null;
  if (m.scoreAway > m.scoreHome) return m.awayId || null;
  if (m.pkHome != null && m.pkAway != null && m.pkHome !== m.pkAway) return m.pkHome > m.pkAway ? m.homeId : m.awayId;
  return null;
}
// 枠の表示名: チーム名 → 予選順位（A組1位）→ 進出元（K01の勝者）→ 未定
function slotName(m, side) {
  const t = teamById(m[side + 'Id']);
  if (t) return t.name;
  const seed = m[side + 'Seed'];
  if (seed) return seedLabel(seed);
  const all = D.matches || [];
  const feeder = all.find(x => x.nextMatchId === m.id && x.nextSlot === side);
  if (feeder) return `${feeder.num || ''}の勝者`;
  const lf = all.find(x => x.loserNextMatchId === m.id && x.loserNextSlot === side);
  if (lf) return `${lf.num || ''}の敗者`;
  return '未定';
}

function renderBracket() {
  const sec = document.getElementById('bracket-section');
  const el = document.getElementById('bracket-body');
  if (!sec || !el) return;
  const cats = standCat === 'all' ? (D.settings.categories || []) : [standCat];
  const blocks = [];
  cats.forEach(cat => {
    const list = bracketList(cat);
    if (!list.length) return;
    const total = bracketTotalRounds(list);
    const rounds = {};
    list.forEach(m => { const k = m.isThirdPlace ? 'third' : String(m.round); (rounds[k] = rounds[k] || []).push(m); });
    const order = [...Array.from({ length: total }, (_, i) => String(i + 1)), 'third'].filter(k => rounds[k]);
    const champion = (() => { const f = (rounds[String(total)] || [])[0]; const w = f && matchWinner(f); return w ? teamById(w) : null; })();
    blocks.push(`<div class="bracket-block">
      ${cats.length > 1 ? `<div class="bracket-cat">${esc(cat)}</div>` : ''}
      ${champion ? `<div class="bracket-champion">🏆 優勝 <b>${esc(champion.name)}</b></div>` : ''}
      <div class="bracket">
        ${order.map(k => `<div class="br-round ${k === 'third' ? 'third' : ''}">
          <div class="br-round-title">${k === 'third' ? '3位決定戦' : roundName(Number(k), total, false)}</div>
          <div class="br-round-matches">${rounds[k].map(m => brMatchHtml(m)).join('')}</div>
        </div>`).join('')}
      </div>
    </div>`);
  });
  if (!blocks.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  el.innerHTML = blocks.join('');
}

function brMatchHtml(m) {
  const w = matchWinner(m);
  const hasPk = m.pkHome != null && m.pkAway != null;
  const row = side => {
    const id = m[side + 'Id'];
    const known = !!teamById(id);
    const score = m.status !== 'scheduled' ? m[side === 'home' ? 'scoreHome' : 'scoreAway'] : '';
    const pk = hasPk ? `<span class="br-pk">PK${side === 'home' ? m.pkHome : m.pkAway}</span>` : '';
    const cls = ['br-team', w && w === id ? 'win' : '', known ? '' : 'tbd', id && id === myTeamId ? 'mine' : ''].join(' ');
    return `<div class="${cls}"><span class="br-team-name">${esc(slotName(m, side))}</span><span class="br-score">${pk}${score}</span></div>`;
  };
  const multi = tournamentDays().length > 1;
  const meta = [multi && m.date ? fmtDayShort(m.date) : '', m.time || '', m.court || ''].filter(Boolean).join(' · ');
  return `<div class="br-match ${m.status || 'scheduled'}">
    <div class="br-meta"><span class="br-num">${esc(m.num || '')}</span><span>${esc(meta)}</span>${m.status === 'live' ? '<span class="live-badge live"><span class="pulse-dot"></span> LIVE</span>' : ''}</div>
    ${row('home')}${row('away')}
  </div>`;
}

// ================================================================
// AWARDS（大会結果: 優勝・準優勝・3位 + MVP等）
// ================================================================
function matchLoser(m) {
  const w = matchWinner(m);
  if (!w) return null;
  return w === m.homeId ? (m.awayId || null) : (m.homeId || null);
}

// トーナメントがあれば決勝・3決の結果、無ければ単一グループの最終順位から
function computeChampions() {
  const out = {};
  const name = id => teamById(id)?.name || '';
  (D.settings.categories || []).forEach(cat => {
    const list = bracketList(cat);
    if (list.length) {
      const total = bracketTotalRounds(list);
      const final = list.find(m => m.round === total && !m.isThirdPlace);
      const third = list.find(m => m.isThirdPlace);
      const w = final ? matchWinner(final) : null;
      if (!w) return;
      out[cat] = { first: name(w), second: name(matchLoser(final)), third: third ? name(matchWinner(third)) : '' };
      return;
    }
    const prelim = (D.matches || []).filter(m => m.category === cat && !isKnockout(m));
    if (!prelim.length || !prelim.every(m => m.status === 'done')) return;
    const groups = new Set(prelim.map(m => m.group || ''));
    if (groups.size !== 1) return;
    const teams = (D.teams || []).filter(t => t.category === cat);
    const stats = {};
    teams.forEach(t => { stats[t.id] = { id: t.id, name: t.name, played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }; });
    prelim.forEach(m => {
      if (!stats[m.homeId] || !stats[m.awayId]) return;
      stats[m.homeId].gf += m.scoreHome; stats[m.homeId].ga += m.scoreAway;
      stats[m.awayId].gf += m.scoreAway; stats[m.awayId].ga += m.scoreHome;
      if (m.scoreHome > m.scoreAway) stats[m.homeId].pts += 3;
      else if (m.scoreHome < m.scoreAway) stats[m.awayId].pts += 3;
      else { stats[m.homeId].pts++; stats[m.awayId].pts++; }
    });
    const rows = sortStandings(Object.values(stats), prelim, D.settings.tiebreak || 'gd');
    if (rows.length) out[cat] = { first: rows[0]?.name || '', second: rows[1]?.name || '', third: rows[2]?.name || '' };
  });
  return out;
}

function renderAwards() {
  const sec = document.getElementById('awards-section');
  const el = document.getElementById('awards-body');
  if (!sec || !el) return;
  const champions = computeChampions();
  const awards = D.awards || [];
  const cats = Object.keys(champions);
  if (!cats.length && !awards.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';

  const podium = cats.map(cat => {
    const c = champions[cat];
    return `<div class="podium">
      ${cats.length > 1 || true ? `<div class="podium-cat">${esc(cat)}</div>` : ''}
      <div class="podium-row first"><span class="podium-rank">🏆 優勝</span><span class="podium-team">${esc(c.first || '—')}</span></div>
      ${c.second ? `<div class="podium-row second"><span class="podium-rank">準優勝</span><span class="podium-team">${esc(c.second)}</span></div>` : ''}
      ${c.third ? `<div class="podium-row third"><span class="podium-rank">3位</span><span class="podium-team">${esc(c.third)}</span></div>` : ''}
    </div>`;
  }).join('');

  const byCat = {};
  awards.forEach(a => { const k = a.category || ''; (byCat[k] = byCat[k] || []).push(a); });
  const order = [...(D.settings.categories || []).filter(c => byCat[c]), ...Object.keys(byCat).filter(c => !(D.settings.categories || []).includes(c))];
  const awardHtml = order.map(cat => `<div class="award-group">
    ${order.length > 1 || cats.length ? `<div class="award-group-title">${esc(cat || '表彰')}</div>` : ''}
    <div class="award-grid">${byCat[cat].map(a => `<div class="award-card">
      ${a.photo ? `<img class="award-photo" src="${esc(a.photo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
      <div class="award-body">
        <div class="award-title">${esc(a.title)}</div>
        <div class="award-player">${esc(a.player)}</div>
        ${a.teamName || teamById(a.teamId) ? `<div class="award-team">${esc(a.teamName || teamById(a.teamId)?.name || '')}</div>` : ''}
        ${a.comment ? `<div class="award-comment">${esc(a.comment)}</div>` : ''}
      </div>
    </div>`).join('')}</div>
  </div>`).join('');

  el.innerHTML = `${podium ? `<div class="podium-wrap">${podium}</div>` : ''}${awardHtml}`;
}

// ================================================================
// LOST ITEMS（忘れ物・落とし物: 保管中のみ表示）
// ================================================================
function renderLost() {
  const sec = document.getElementById('lost-section');
  const el = document.getElementById('lost-body');
  if (!sec || !el) return;
  const all = D.lostItems || [];
  const keeping = all.filter(x => x.status !== 'returned').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!all.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  if (!keeping.length) {
    el.innerHTML = '<div class="empty compact"><div class="empty-icon">✅</div><p>現在お預かりしている忘れ物はありません</p></div>';
    return;
  }
  el.innerHTML = `<div class="lost-list">${keeping.map(x => `<div class="lost-item">
      ${x.photo ? `<img class="lost-photo" src="${esc(x.photo)}" alt="" loading="lazy" onclick="openLightbox(this.src)" onerror="this.style.display='none'">` : '<div class="lost-photo ph">🧢</div>'}
      <div class="lost-body">
        <div class="lost-name">${esc(x.item)}</div>
        ${x.desc ? `<div class="lost-desc">${esc(x.desc)}</div>` : ''}
        <div class="lost-meta">${[x.place ? `発見: ${x.place}` : '', x.date ? fmtDayShort(x.date) : ''].filter(Boolean).map(esc).join(' · ')}</div>
        ${x.keep ? `<div class="lost-keep">${esc(x.keep)}</div>` : ''}
      </div>
    </div>`).join('')}</div>
    ${all.length > keeping.length ? `<div class="note-line">ほか ${all.length - keeping.length} 点は持ち主に返却済みです</div>` : ''}`;
}

// ================================================================
// ARCHIVES（過去の大会）
// ================================================================
function archiveEntries() {
  return Object.values(archives || {}).filter(a => a && a.id)
    .map(a => ({ ...a, dates: Object.values(a.dates || {}) }))
    .sort((a, b) => (b.dates[0] || '').localeCompare(a.dates[0] || '') || (b.updatedAt || 0) - (a.updatedAt || 0));
}

function renderArchives() {
  const sec = document.getElementById('archives-section');
  const el = document.getElementById('archives-body');
  if (!sec || !el) return;
  const list = archiveEntries().filter(a => a.id !== currentTid);
  if (!list.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  el.innerHTML = `<div class="archive-list">${list.map(a => {
    const champs = Object.entries(a.champions || {}).map(([c, v]) => `${esc(c)} 優勝: <b>${esc(v.first || '')}</b>`).join('　');
    return `<a class="archive-item" href="?t=${encodeURIComponent(a.id)}#home">
      <div class="archive-main">
        <div class="archive-name">${esc(a.name || a.id)}</div>
        <div class="archive-meta">${esc(fmtDateRange(a.dates) || '日程未設定')}${a.venue ? ' · ' + esc(a.venue) : ''}${a.teams ? ` · ${a.teams}チーム` : ''}</div>
        ${champs ? `<div class="archive-champs">${champs}</div>` : ''}
      </div>
      <span class="doc-arrow">→</span>
    </a>`;
  }).join('')}</div>`;
}

function renderArchiveBanner() {
  const el = document.getElementById('archive-banner');
  if (!el) return;
  if (!archiveMode) { el.style.display = 'none'; el.innerHTML = ''; return; }
  const cur = archiveEntries().find(a => a.id === currentTid);
  const name = D.settings.name || cur?.name || currentTid || '';
  el.style.display = '';
  el.innerHTML = `<span class="archive-badge">📦 過去大会の記録</span><span class="archive-title">${esc(name)}</span>
    <a class="archive-back" href="${location.pathname}#home">現在の大会を見る →</a>`;
}

// ================================================================
// HELPERS
// ================================================================
function teamById(id) { return id ? ((D.teams || []).find(t => t.id === id) || null) : null; }

function byDateTime(a, b) {
  return ((a.date || '') + ' ' + (a.time || '99:99')).localeCompare((b.date || '') + ' ' + (b.time || '99:99')) || (a.num || '').localeCompare(b.num || '');
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function weekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return WEEK[new Date(y, m - 1, d).getDay()];
}
function fmtDateJa(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${y}年${parseInt(m)}月${parseInt(d)}日（${weekday(dateStr)}）`;
}
function fmtDayShort(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = dateStr.split('-');
  return `${parseInt(m)}/${parseInt(d)}`;
}
function fmtDayTab(dateStr) {
  return `${fmtDayShort(dateStr)}（${weekday(dateStr)}）`;
}
function fmtDateRange(dates) {
  if (!dates || dates.length === 0) return '';
  if (dates.length === 1) return fmtDateJa(dates[0]);
  const a = dates[0], b = dates[dates.length - 1];
  const [ay, am, ad] = a.split('-'), [by, bm, bd] = b.split('-');
  if (ay === by && am === bm) return `${ay}年${parseInt(am)}月${parseInt(ad)}日〜${parseInt(bd)}日`;
  if (ay === by) return `${ay}年${parseInt(am)}月${parseInt(ad)}日〜${parseInt(bm)}月${parseInt(bd)}日`;
  return `${fmtDateJa(a)}〜${fmtDateJa(b)}`;
}
function fmtDatetime(dt) {
  if (isNaN(dt)) return '';
  return `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}
function fmtTime(dt) {
  return String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
}

// 他スクリプトから参照できるように公開
window.D = D;
window.renderAll = renderAll;
