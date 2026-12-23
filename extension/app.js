'use strict';

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';

// Couleurs des tranches de positions (rampe bleue ordinale validée) + gris pour « au-delà »
const TIERS = [
  { key: 'top3', label: 'Top 3', color: '#0f4a96' },
  { key: 'top10', label: '4 à 10', color: '#257de0' },
  { key: 'top30', label: '11 à 30', color: '#84b9f3' },
  { key: 'beyond', label: 'Au-delà / non trouvé', color: '#d5d8dd' }
];
const LINE_COLOR = '#2370cd';

// Icônes des actions (traits en currentColor : la couleur vient du CSS)
const svgIcon = (body) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  machine: svgIcon('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/><path d="M9.5 2.5h5"/><path d="M12 2.5V5"/>'),
  check: svgIcon('<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"/><path d="M20.5 3.5v5h-5"/>'),
  edit: svgIcon('<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M14.5 7.5l3 3"/>'),
  delete: svgIcon('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/><path d="M10 11v5.5M14 11v5.5"/>')
};

const state = {
  projects: [],
  run: null,
  queue: [],
  selected: null,
  view: 'project',
  formMode: 'create',
  editingKw: null,
  drawerKw: null,
  serp: {},                // SERP enregistrées chargées, par mot-clé
  machine: null,           // état de la SERP Time Machine
  listFilter: {},          // liste affichée par projet : 'all', 'none' ou id de liste
  gsc: {},                 // données Search Console chargées, par projet
  gscIdx: {},              // index des requêtes, par projet
  gscAgg: {},              // agrégats par mot-clé, par projet
  gscAuto: new Set(),      // projets déjà actualisés automatiquement pendant cette session
  gscConfig: null,
  gscPages: {},            // état du rechargement des pages par mot-clé
  gscKwPages: {},          // URL par requête Search Console, par mot-clé (gscpg:<id>)
  picked: new Set(),       // mots-clés cochés
  sort: { key: null, dir: 1 }
};

const DAY = 86400000;

// ---------- Utilitaires ----------

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const pad = (n) => String(n).padStart(2, '0');
const WEEKDAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

function fmtDate(t, withTime = true) {
  const d = new Date(t);
  const day = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`;
  return withTime ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}

function fmtNext(t) {
  const d = new Date(t);
  return `${WEEKDAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shortUrl(url) {
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname + u.search);
    return path === '/' ? u.hostname.replace(/^www\./, '') + '/' : path;
  } catch (e) {
    return url;
  }
}

function plural(n, word) {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}

async function send(type, data = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...data });
  if (!res) throw new Error('Pas de réponse de l’extension. Rechargez la page.');
  if (!res.ok) throw new Error(res.error);
  return res.result;
}

const op = (name, args) => send('op', { name, args });
const gscCall = (name, args) => send('gsc', { name, args });
const nf = (n) => Number(n || 0).toLocaleString('fr-FR');
const pf = (n, d = 1) => (n === null || n === undefined ? '–' : Number(n).toFixed(d).replace('.', ','));
const pct = (n) => (n * 100).toFixed(1).replace('.', ',') + ' %';

async function loadKwPages(kwId) {
  const key = 'gscpg:' + kwId;
  const { [key]: data = null } = await chrome.storage.local.get(key);
  state.gscKwPages[kwId] = data || false;
  return data;
}

async function loadGsc(pid) {
  const key = 'gsc:' + pid;
  const { [key]: data = null } = await chrome.storage.local.get(key);
  setGsc(pid, data);
  return data;
}

function setGsc(pid, data) {
  state.gsc[pid] = data || false;
  state.gscIdx[pid] = data && data.rows ? PG.gscIndex(data.rows) : null;
  state.gscAgg[pid] = new Map();
}

// Données Search Console d'un mot-clé (requêtes associées), mises en cache
function gscOf(p, k) {
  const idx = state.gscIdx[p.id];
  if (!idx) return null;
  const cache = state.gscAgg[p.id];
  const key = k.id + '|' + k.text;
  if (!cache.has(key)) cache.set(key, PG.gscForKeyword(idx, k.text));
  return cache.get(key);
}

async function loadSerp(kwId, force = false) {
  if (!force && state.serp[kwId]) return state.serp[kwId];
  const key = 'serp:' + kwId;
  const { [key]: list = [] } = await chrome.storage.local.get(key);
  state.serp[kwId] = list;
  return list;
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

function ago(t) {
  const ms = Date.now() - t;
  const d = Math.floor(ms / DAY);
  if (d < 1) {
    const h = Math.round(ms / 3600000);
    return h <= 1 ? 'il y a moins d’une heure' : `il y a ${h} heures`;
  }
  if (d < 31) return `il y a ${d} jour${d > 1 ? 's' : ''}`;
  const mo = Math.round(d / 30.4);
  if (mo < 12) return `il y a ${mo} mois`;
  const y = Math.round(d / 365);
  return `il y a ${y} an${y > 1 ? 's' : ''}`;
}

function currentProject() {
  return state.projects.find((p) => p.id === state.selected) || null;
}

function listsOf(p) {
  return p.lists || [];
}

function currentFilter(p) {
  const f = state.listFilter[p.id] || 'all';
  if (f !== 'all' && f !== 'none' && !listsOf(p).some((l) => l.id === f)) return 'all';
  return f;
}

function filterName(p, f = currentFilter(p)) {
  if (f === 'all') return null;
  if (f === 'none') return 'Sans liste';
  const l = listsOf(p).find((x) => x.id === f);
  return l ? l.name : null;
}

function visibleKeywords(p) {
  const f = currentFilter(p);
  if (f === 'all') return p.keywords;
  if (f === 'none') return p.keywords.filter((k) => !k.listId || !listsOf(p).some((l) => l.id === k.listId));
  return p.keywords.filter((k) => k.listId === f);
}

function runActive(run = state.run) {
  return !!run && (run.status === 'running' || run.status === 'blocked');
}

function lastChecks(k) {
  const n = k.checks.length;
  return { last: n ? k.checks[n - 1] : null, prev: n > 1 ? k.checks[n - 2] : null };
}

function tierOf(pos) {
  if (!pos) return 'beyond';
  if (pos <= 3) return 'top3';
  if (pos <= 10) return 'top10';
  if (pos <= 30) return 'top30';
  return 'beyond';
}

function svg(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}

// ---------- Infobulle ----------

const tip = $('tooltip');
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.classList.remove('hidden');
  const r = tip.getBoundingClientRect();
  let left = x + 14, top = y + 14;
  if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function hideTip() { tip.classList.add('hidden'); }

// ---------- Chargement ----------

// Historique des relevés : une clé h:<id du mot-clé> par mot-clé, rattachée ici à k.checks
state.hist = {};

async function ensureHist(projects) {
  const missing = projects.flatMap((p) => p.keywords).filter((k) => !(k.id in state.hist) && !Array.isArray(k.checks)).map((k) => 'h:' + k.id);
  if (!missing.length) return false;
  const got = await chrome.storage.local.get(missing);
  for (const key of missing) state.hist[key.slice(2)] = got[key] || [];
  return true;
}

function mergeHist(projects) {
  for (const p of projects) {
    for (const k of p.keywords) {
      if (k.id in state.hist) k.checks = state.hist[k.id];
      else if (!Array.isArray(k.checks)) k.checks = [];
    }
  }
  return projects;
}

async function load() {
  const [{ projects = [], ui = {}, queue = [] }, { run = null }] = await Promise.all([
    chrome.storage.local.get(['projects', 'ui', 'queue']),
    chrome.storage.session.get('run')
  ]);
  await ensureHist(projects);
  state.projects = mergeHist(projects);
  state.queue = queue;
  state.run = run;
  if (!state.selected) state.selected = ui.selected || null;
  if (!currentProject()) state.selected = projects[0] ? projects[0].id : null;
  render();
}

function select(id) {
  state.selected = id;
  state.view = 'project';
  state.editingKw = null;
  state.picked.clear();
  closeDrawer();
  chrome.storage.local.set({ ui: { selected: id } });
  render();
}

// ---------- Rendu principal ----------

function render() {
  renderSidebar();
  const p = currentProject();
  $('project-form-view').classList.toggle('hidden', state.view !== 'form');
  $('empty-view').classList.toggle('hidden', state.view === 'form' || !!p);
  $('project-view').classList.toggle('hidden', state.view === 'form' || !p);
  if (state.view !== 'form' && p) renderProject(p);
  renderDrawer();
}

function renderSidebar() {
  $('project-list').innerHTML = state.projects.map((p) => {
    const busy = runActive() && state.run.projectId === p.id;
    const auto = PG.scheduleActive(p.schedule);
    return `<button class="project-item ${p.id === state.selected ? 'active' : ''}" data-id="${p.id}">
      <span class="pi-name">${escapeHtml(p.name)}${busy ? ' <span class="dot" title="Vérification en cours"></span>' : ''}${auto ? ' <span class="auto-badge" title="Vérification automatique">auto</span>' : ''}</span>
      <span class="pi-sub">${escapeHtml(p.domain)} · ${plural(p.keywords.length, 'mot-clé').replace('mot-clés', 'mots-clés')}</span>
    </button>`;
  }).join('');
}

function renderProject(p) {
  $('p-name').textContent = p.name;
  $('p-domain').textContent = p.domain;
  $('p-country').textContent = (PG.ENGINES[p.country] || PG.ENGINES.fr).label;
  const sp = Math.min(p.pages, p.serpPages !== undefined ? p.serpPages : (p.fullSerp ? p.pages : 0));
  $('p-pages').textContent = `top ${p.depth || p.pages * 10} · ${p.pages} page${p.pages > 1 ? 's' : ''} Google`
    + (sp ? ` · ${sp === 1 ? 'page 1 toujours lue' : sp === 2 ? 'pages 1 et 2 toujours lues' : `pages 1 à ${sp} toujours lues`}` : '');
  $('p-delay').textContent = `pause ${p.delay} s`;
  $('kw-count').textContent = p.keywords.length ? `(${p.keywords.length})` : '';

  const next = PG.nextSlot(p.schedule);
  $('p-schedule').innerHTML = PG.scheduleActive(p.schedule)
    ? `<span class="sched-on">● Vérification automatique ${escapeHtml(PG.describeSchedule(p.schedule))}</span> · prochaine le <b>${fmtNext(next)}</b>`
    : `<span class="sched-off">Vérification automatique désactivée.</span> <button class="link-btn" id="enable-schedule">Programmer</button>`;
  const en = $('enable-schedule');
  if (en) en.addEventListener('click', () => openForm('edit', true));

  const view = { ...p, keywords: visibleKeywords(p) };
  const scope = filterName(p);
  $('trend-scope').textContent = scope ? `· ${scope}` : '';
  $('kw-input').placeholder = scope && currentFilter(p) !== 'none'
    ? `Ajoutez des mots-clés à la liste « ${scope} » (un par ligne)`
    : 'Ajoutez un ou plusieurs mots-clés (un par ligne)';
  renderLists(p);
  renderRun(p, view);
  renderStats(view);
  renderGscCard(p, view);
  renderTrend(view);
  renderTrendNotes(p);
  renderInsights(p, view);
  renderTable(view);
  renderBulk(p);
}

function renderLists(p) {
  const f = currentFilter(p);
  const lists = listsOf(p);
  const count = (id) => p.keywords.filter((k) => k.listId === id).length;
  const none = p.keywords.filter((k) => !k.listId || !lists.some((l) => l.id === k.listId)).length;
  const chip = (id, label, n) => `<button class="list-chip ${f === id ? 'active' : ''}" data-list="${id}">${escapeHtml(label)} <span>${n}</span></button>`;
  let html = chip('all', 'Tous', p.keywords.length);
  html += lists.map((l) => chip(l.id, l.name, count(l.id))).join('');
  if (lists.length) html += chip('none', 'Sans liste', none).replace('class="list-chip', `class="list-chip ${none ? '' : 'drop-only'}`);
  html += '<button class="list-chip list-new" data-list-action="new">+ Nouvelle liste</button>';
  if (f !== 'all' && f !== 'none') {
    html += `<span class="list-tools">
      <button class="link-btn" data-list-action="rename">Renommer</button>
      <button class="link-btn danger-link" data-list-action="delete">Supprimer la liste</button></span>`;
  }
  $('lists-bar').innerHTML = html;
}

function renderBulk(p) {
  const ids = new Set(p.keywords.map((k) => k.id));
  for (const id of [...state.picked]) if (!ids.has(id)) state.picked.delete(id);
  const n = state.picked.size;
  $('bulk-bar').classList.toggle('hidden', !n);
  $('bulk-count').textContent = `${n} sélectionné${n > 1 ? 's' : ''}`;
  $('bulk-list').innerHTML = '<option value="">Sans liste</option>' +
    listsOf(p).map((l) => `<option value="${l.id}">${escapeHtml(l.name)}</option>`).join('');
  $('bulk-check').disabled = runActive();
  const visible = visibleKeywords(p);
  const all = $('check-all');
  all.checked = visible.length > 0 && visible.every((k) => state.picked.has(k.id));
  all.indeterminate = !all.checked && visible.some((k) => state.picked.has(k.id));
}

function renderRun(p, view = p) {
  const run = state.run;
  const mine = run && run.projectId === p.id;
  const active = runActive();
  const queued = state.queue.some((x) => x.projectId === p.id);
  const btn = $('run-btn');
  const n = view.keywords.length;
  const scope = filterName(p);

  btn.textContent = active && !mine ? 'Ajouter à la file'
    : !n ? 'Rechercher'
    : scope ? `Rechercher « ${scope} » (${n})`
    : `Rechercher les ${plural(n, 'mot-clé').replace('mot-clés', 'mots-clés')}`;
  btn.disabled = !n || (active && mine) || queued;
  $('stop-btn').classList.toggle('hidden', !(active && mine));
  $('unqueue-btn').classList.toggle('hidden', !queued);
  $('run-progress').classList.toggle('hidden', !(active && mine));
  $('blocked-notice').classList.add('hidden');

  const lastT = Math.max(0, ...view.keywords.flatMap((k) => k.checks.map((c) => c.t)));
  let text = n
    ? (lastT ? `Dernière vérification le ${fmtDate(lastT)}.` : 'Cherche chaque mot-clé l’un après l’autre dans un onglet Google en arrière-plan.')
    : (scope ? 'Cette liste est vide.' : 'Ajoutez des mots-clés pour lancer une recherche.');

  if (queued) {
    text = '<b>En file d’attente</b> : démarrera dès la fin de la vérification en cours.';
  } else if (active && !mine) {
    text = `Une vérification est en cours sur « ${escapeHtml(run.projectName)} ». Celle de ce projet peut être ajoutée à la file.`;
  } else if (active && mine) {
    const total = run.items.length;
    const item = run.items[Math.min(run.index, total - 1)];
    const pageTxt = run.page > 0 ? ` – page ${run.page + 1}` : '';
    const auto = run.trigger === 'auto' ? ' <span class="tag">programmée</span>' : '';
    text = `<b>${run.index + 1} / ${total}</b> · recherche de « ${escapeHtml(item.text)} »${pageTxt}…${auto}`;
    if (run.pausedUntil) {
      const d = new Date(run.pausedUntil);
      const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      text = run.retryReason === 'captcha'
        ? `<b>${run.index + 1} / ${total}</b> · <span class="warn">captcha Google</span> : vérification mise de côté, nouvel essai vers ${hh} (essai ${run.captchaRetries}/${(run.pace && run.pace.retryTries) || 3})${auto}`
        : `<b>${run.index + 1} / ${total}</b> · grande pause anti-captcha, reprise vers ${hh}${auto}`;
    }
    $('run-bar').style.width = `${Math.round((run.index / total) * 100)}%`;
    if (run.status === 'blocked') {
      $('blocked-text').innerHTML = run.blockedKind === 'consent'
        ? '<b>Google demande votre choix pour les cookies.</b> Faites votre choix dans l’onglet Google : la recherche reprendra toute seule.'
        : '<b>Google demande de confirmer que vous n’êtes pas un robot.</b> Résolvez la vérification dans l’onglet Google : la recherche reprendra toute seule. Pour l’éviter, augmentez la pause entre deux recherches, ou choisissez « Réessayer automatiquement plus tard » dans le rythme anti-captcha du projet.';
      $('blocked-notice').classList.remove('hidden');
    }
  } else if (mine && run.endedAt) {
    const res = Object.values(run.results);
    const s = run.stats || {};
    const errors = res.filter((r) => r.status === 'error').length;
    const parts = [`${plural(res.length, 'mot-clé').replace('mot-clés', 'mots-clés')} vérifié${res.length > 1 ? 's' : ''}`];
    if (s.up) parts.push(`<span class="up">${s.up} en hausse</span>`);
    if (s.down) parts.push(`<span class="down">${s.down} en baisse</span>`);
    if (s.gained) parts.push(`<span class="up">${s.gained} nouveau${s.gained > 1 ? 'x' : ''}</span>`);
    if (s.lost) parts.push(`<span class="down">${s.lost} perdu${s.lost > 1 ? 's' : ''}</span>`);
    if (s.urlChanged) parts.push(`<span class="warn">${s.urlChanged} URL changée${s.urlChanged > 1 ? 's' : ''}</span>`);
    if (errors) parts.push(`<span class="down">${errors} en erreur</span>`);
    const head = run.status === 'done'
      ? `<b>Terminé le ${fmtDate(run.endedAt)}</b>${run.trigger === 'auto' ? ' <span class="tag">programmée</span>' : ''}`
      : `<b>${escapeHtml(run.message || 'Vérification interrompue.')}</b>`;
    text = `${head} · ${parts.join(' · ')}`;
  }
  $('run-text').innerHTML = text;
}

function renderStats(p) {
  const checked = p.keywords.map((k) => lastChecks(k).last).filter(Boolean);
  if (!checked.length) {
    $('stats').innerHTML = '';
    return;
  }
  const found = checked.filter((c) => c.pos);
  const avg = found.length ? (found.reduce((s, c) => s + c.pos, 0) / found.length).toFixed(1).replace('.', ',') : '–';
  const offTarget = p.keywords.filter((k) => {
    const l = lastChecks(k).last;
    return k.target && l && l.url && !PG.sameUrl(k.target, l.url);
  }).length;
  const cards = [
    ['Top 3', found.filter((c) => c.pos <= 3).length, 'good'],
    ['Top 10', found.filter((c) => c.pos <= 10).length, 'good'],
    ['Top 30', found.filter((c) => c.pos <= 30).length, ''],
    ['Non trouvés', checked.length - found.length, checked.length - found.length ? 'bad' : ''],
    ['Position moyenne', avg, ''],
    ['Autre page que la cible', offTarget, offTarget ? 'warn' : '']
  ];
  $('stats').innerHTML = cards.map(([label, value, cls]) =>
    `<div class="stat ${cls}"><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>`
  ).join('');
}

// ---------- Graphique du projet : répartition des positions par jour ----------

function projectDays(p) {
  const days = new Map();
  for (const k of p.keywords) {
    const lastOfDay = new Map();
    for (const c of k.checks) lastOfDay.set(dayKey(c.t), c);
    for (const [d, c] of lastOfDay) {
      if (!days.has(d)) days.set(d, { day: d, t: c.t, top3: 0, top10: 0, top30: 0, beyond: 0, total: 0, sum: 0, found: 0 });
      const e = days.get(d);
      e[tierOf(c.pos)]++;
      e.total++;
      if (c.pos) { e.sum += c.pos; e.found++; }
    }
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-30);
}

function renderTrend(p) {
  const box = $('trend-chart');
  const data = projectDays(p);
  $('trend-legend').innerHTML = data.length
    ? TIERS.map((t) => `<span class="lg"><i style="background:${t.color}"></i>${t.label}</span>`).join('')
    : '';
  if (!data.length) {
    box.innerHTML = '<p class="hint">Le graphique de suivi apparaîtra après la première vérification.</p>';
    return;
  }
  const W = Math.max(480, box.clientWidth || 900), H = 230;
  const m = { l: 36, r: 12, t: 12, b: 30 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const maxTotal = Math.max(...data.map((d) => d.total));
  const yMax = Math.max(4, Math.ceil(maxTotal / 4) * 4);
  const step = pw / data.length;
  const bw = Math.min(34, step * 0.62);

  box.innerHTML = '';
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': 'Répartition des positions par jour' }, box);
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i;
    const y = m.t + ph - (v / yMax) * ph;
    svg('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: i === 0 ? 'axis' : 'grid' }, s);
    svg('text', { x: m.l - 8, y: y + 4, class: 'tick', 'text-anchor': 'end' }, s).textContent = v;
  }
  const labelEvery = Math.ceil(data.length / 10);
  data.forEach((d, i) => {
    const cx = m.l + step * i + step / 2;
    let y = m.t + ph;
    for (const tier of TIERS) {
      const v = d[tier.key];
      if (!v) continue;
      const h = (v / yMax) * ph;
      const segH = Math.max(1, h - 2);
      svg('rect', { x: cx - bw / 2, y: y - h + (h > 2 ? 2 : 0), width: bw, height: segH, rx: 3, fill: tier.color }, s);
      y -= h;
    }
    if (i % labelEvery === 0 || i === data.length - 1) {
      svg('text', { x: cx, y: H - 10, class: 'tick', 'text-anchor': 'middle' }, s).textContent = fmtDate(d.t, false).slice(0, 5);
    }
    const hit = svg('rect', { x: cx - step / 2, y: m.t, width: step, height: ph, fill: 'transparent', class: 'hit' }, s);
    hit.addEventListener('mousemove', (e) => {
      const avg = d.found ? (d.sum / d.found).toFixed(1).replace('.', ',') : '–';
      showTip(`<b>${fmtDate(d.t, false)}</b><br>${TIERS.map((t) =>
        `<span class="tt-row"><i style="background:${t.color}"></i>${t.label} : <b>${d[t.key]}</b></span>`).join('')}
        <span class="tt-row">Position moyenne : <b>${avg}</b></span>`, e.clientX, e.clientY);
    });
    hit.addEventListener('mouseleave', hideTip);
  });
  // Annotations du projet : repère au jour concerné (ou entre deux jours relevés)
  const full = state.projects.find((x) => x.id === p.id) || p;
  for (const n of (full.notes || []).filter((x) => !x.kwId)) {
    const dk = dayKey(n.t);
    let i = data.findIndex((d) => d.day >= dk);
    if (i < 0) continue;
    const mx = data[i].day === dk ? m.l + step * i + step / 2 : m.l + step * i;
    if (i === 0 && data[0].day !== dk) continue;
    svg('line', { x1: mx, x2: mx, y1: m.t - 4, y2: m.t + ph, class: 'marker' }, s);
    const lbl = svg('text', { x: mx, y: m.t + 8, class: 'marker-label', 'text-anchor': 'middle' }, s);
    lbl.textContent = '✎';
    const t = svg('title', {}, lbl);
    t.textContent = `${fmtDate(n.t, false)} : ${n.text}`;
  }
}

// ---------- Mini-courbe par mot-clé ----------

function sparkline(k) {
  const checks = k.checks.slice(-15);
  const found = checks.filter((c) => c.pos);
  if (found.length < 2) return '<span class="muted">–</span>';
  const W = 90, H = 26, padY = 3;
  const lo = Math.min(...found.map((c) => c.pos)), hi = Math.max(...found.map((c) => c.pos), lo + 1);
  const x = (i) => (checks.length === 1 ? W / 2 : (i / (checks.length - 1)) * (W - 6) + 3);
  const y = (pos) => padY + ((pos - lo) / (hi - lo)) * (H - 2 * padY); // 1 en haut
  let d = '', pen = false, lastPt = null;
  checks.forEach((c, i) => {
    if (!c.pos) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(c.pos).toFixed(1)} `;
    pen = true;
    lastPt = [x(i), y(c.pos)];
  });
  return `<svg class="spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-label="Tendance des 15 derniers relevés">
    <path d="${d}" fill="none" stroke="${LINE_COLOR}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${lastPt ? `<circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="3" fill="${LINE_COLOR}" stroke="#fff" stroke-width="1.5"/>` : ''}
  </svg>`;
}

// ---------- Tableau des mots-clés ----------

function posBadge(pos, depth) {
  if (pos === null || pos === undefined) {
    return `<span class="pos pos-none" title="Absent des ${depth || '?'} premiers résultats lus">&gt; ${depth || '?'}</span>`;
  }
  const cls = pos <= 3 ? 'pos-top3' : pos <= 10 ? 'pos-top10' : pos <= 20 ? 'pos-top20' : 'pos-far';
  return `<span class="pos ${cls}">${pos}</span>`;
}

function evolution(last, prev) {
  if (!last || !prev) return '<span class="muted">–</span>';
  const a = prev.pos, b = last.pos;
  if (a && b) {
    if (a === b) return '<span class="muted">=</span>';
    return a > b ? `<span class="up">▲ ${a - b}</span>` : `<span class="down">▼ ${b - a}</span>`;
  }
  if (!a && b) return '<span class="up">Nouveau</span>';
  if (a && !b) return '<span class="down">Perdu</span>';
  return '<span class="muted">=</span>';
}

function sourceTag(source) {
  if (source === 'auto') return '<span class="tag">auto</span>';
  if (source === 'manuel') return '<span class="tag">manuel</span>';
  return '';
}

function sortedKeywords(p) {
  const list = [...p.keywords];
  const { key, dir } = state.sort;
  if (key === 'text') list.sort((a, b) => dir * a.text.localeCompare(b.text, 'fr'));
  if (key === 'pos') {
    const v = (k) => { const l = lastChecks(k).last; return l ? (l.pos || 9999) : 10000; };
    list.sort((a, b) => dir * (v(a) - v(b)));
  }
  if (key === 'gscClicks' || key === 'gscImpr') {
    const f = key === 'gscClicks' ? 'clicks' : 'impressions';
    const v = (k) => { const g = gscOf(p, k); return g ? g[f] : -1; };
    list.sort((a, b) => dir * (v(b) - v(a))); // du plus grand au plus petit d'abord
  }
  if (key === 'gscPos') {
    const v = (k) => { const g = gscOf(p, k); return g && g.position ? g.position : 9999; };
    list.sort((a, b) => dir * (v(a) - v(b)));
  }
  return list;
}

function renderTable(p) {
  const editInput = document.querySelector('.kw-edit-input');
  const editValue = editInput ? editInput.value : null;

  document.querySelectorAll('.sortable').forEach((th) => {
    th.classList.toggle('sorted', state.sort.key === th.dataset.sort);
    th.dataset.dir = state.sort.key === th.dataset.sort ? (state.sort.dir > 0 ? '▲' : '▼') : '';
  });

  const run = state.run;
  const runMine = runActive() && run.projectId === p.id;
  const runIndex = runMine ? new Map(run.items.map((it, i) => [it.id, i])) : null;
  const hasGsc = !!state.gscIdx[p.id];
  document.querySelectorAll('.kw-table th.gsc-col').forEach((th) => th.classList.toggle('hidden', !hasGsc));
  const full = state.projects.find((x) => x.id === p.id) || p;
  syncCompHeaders(full);

  $('kw-body').innerHTML = sortedKeywords(p).map((k) => {
    const { last, prev } = lastChecks(k);
    let posCell = last ? posBadge(last.pos, last.depth) : '<span class="muted">jamais vérifié</span>';
    let rowCls = '';

    if (runMine && runIndex.has(k.id)) {
      const i = runIndex.get(k.id);
      if (i === run.index) {
        posCell = run.status === 'blocked' ? '<span class="waiting">en pause</span>' : '<span class="spinner"></span>';
        rowCls = 'row-current';
      } else if (i > run.index) {
        posCell = `<span class="waiting">en attente</span>${last ? ' ' + posBadge(last.pos, last.depth) : ''}`;
        rowCls = 'row-waiting';
      }
    }
    const res = run && run.projectId === p.id && run.results ? run.results[k.id] : null;
    if (res && res.status === 'error' && !(runMine && runIndex.get(k.id) >= run.index)) {
      posCell = `<span class="pos pos-error" title="${escapeHtml(res.note || '')}">erreur</span>`;
    }

    let urlCell = '<span class="muted">–</span>';
    if (last && last.url) {
      const tags = [];
      if (k.target) {
        tags.push(PG.sameUrl(k.target, last.url)
          ? '<span class="tag tag-ok" title="C’est la page cible">✓ cible</span>'
          : `<span class="tag tag-warn" title="Page cible : ${escapeHtml(k.target)}">≠ cible</span>`);
      }
      if (prev && prev.url && !PG.sameUrl(prev.url, last.url)) {
        tags.push(`<span class="tag tag-warn" title="Avant : ${escapeHtml(prev.url)}">URL changée</span>`);
      }
      urlCell = `<a href="${escapeHtml(last.url)}" target="_blank" rel="noopener" title="${escapeHtml(last.url)}">${escapeHtml(shortUrl(last.url))}</a> ${tags.join(' ')}`;
    } else if (k.target) {
      urlCell = `<span class="muted" title="${escapeHtml(k.target)}">cible : ${escapeHtml(shortUrl(k.target))}</span>`;
    }

    const dateCell = last ? `<span title="${fmtDate(last.t)}">${fmtDate(last.t).slice(0, 5)} ${fmtDate(last.t).slice(-5)}</span> ${sourceTag(last.source)}` : '<span class="muted">–</span>';
    let gscCells = '';
    if (hasGsc) {
      const g = gscOf(p, k);
      const tip = g ? `${g.queries.length} requête${g.queries.length > 1 ? 's' : ''} associée${g.queries.length > 1 ? 's' : ''}` : '';
      gscCells = g && g.impressions
        ? `<td class="num gsc-col" title="${tip}">${nf(g.clicks)}</td><td class="num gsc-col" title="${tip}">${nf(g.impressions)}</td><td class="num gsc-col" title="${tip}"><span class="gsc-pos">${pf(g.position)}</span></td>`
        : '<td class="num gsc-col"><span class="muted">0</span></td><td class="num gsc-col"><span class="muted">0</span></td><td class="num gsc-col"><span class="muted">–</span></td>';
    }

    const kwCell = state.editingKw === k.id
      ? `<div class="kw-edit">
          <input class="kw-edit-input" data-id="${k.id}" value="${escapeHtml(editValue !== null ? editValue : k.text)}">
          <button class="btn btn-primary btn-small" data-action="save" data-id="${k.id}">OK</button>
          <button class="btn btn-ghost btn-small" data-action="cancel">Annuler</button>
        </div>`
      : `<button class="kw-text" data-action="open" data-id="${k.id}" title="Voir le suivi, les pages classées et la SERP">${escapeHtml(k.text)}</button>${listTag(p, k)}`;

    const canDrag = listsOf(p).length && state.editingKw !== k.id;
    return `<tr class="${rowCls} ${state.drawerKw === k.id ? 'row-open' : ''} ${state.picked.has(k.id) ? 'row-picked' : ''}" data-row="${k.id}" ${canDrag ? 'draggable="true"' : ''}>
      <td class="pick-col">${canDrag ? '<span class="grip" title="Glisser vers une liste">⠿</span>' : ''}<input type="checkbox" class="pick" data-id="${k.id}" ${state.picked.has(k.id) ? 'checked' : ''}></td>
      <td>${kwCell}</td>
      <td class="num">${posCell}</td>
      <td class="num">${evolution(last, prev)}</td>
      <td class="num">${sparkline(k)}</td>
      ${compCells(full, last, prev)}
      ${gscCells}
      <td class="url-cell">${urlCell}</td>
      <td class="date-cell">${dateCell}</td>
      <td class="actions-col">
        <button class="icon-btn ic ic-machine" data-action="machine" data-id="${k.id}" title="SERP Time Machine" aria-label="SERP Time Machine">${ICONS.machine}</button>
        <button class="icon-btn ic ic-check" data-action="check" data-id="${k.id}" title="Vérifier ce mot-clé" aria-label="Vérifier ce mot-clé" ${runActive() ? 'disabled' : ''}>${ICONS.check}</button>
        <button class="icon-btn ic ic-edit" data-action="edit" data-id="${k.id}" title="Modifier" aria-label="Modifier">${ICONS.edit}</button>
        <button class="icon-btn ic ic-delete" data-action="delete" data-id="${k.id}" title="Supprimer" aria-label="Supprimer">${ICONS.delete}</button>
      </td>
    </tr>`;
  }).join('');
  $('kw-empty').classList.toggle('hidden', p.keywords.length > 0);

  const input = document.querySelector('.kw-edit-input');
  if (input && document.activeElement !== input) {
    input.focus();
    if (editValue === null) input.select();
  }
}

function listTag(p, k) {
  if (currentFilter(state.projects.find((x) => x.id === p.id) || p) !== 'all' || !k.listId) return '';
  const l = listsOf(p).find((x) => x.id === k.listId);
  return l ? ` <span class="tag tag-list">${escapeHtml(l.name)}</span>` : '';
}

// ---------- Panneau détail d'un mot-clé ----------

async function openDrawer(id) {
  state.drawerKw = id;
  $('target-error').textContent = '';
  await Promise.all([loadSerp(id), loadKwPages(id)]);
  render();
  $('drawer').scrollTop = 0;
}

function closeDrawer() {
  state.drawerKw = null;
  $('drawer').classList.add('hidden');
  $('drawer-backdrop').classList.add('hidden');
  document.querySelectorAll('.row-open').forEach((r) => r.classList.remove('row-open'));
}

function renderDrawer() {
  const p = currentProject();
  const k = p && state.drawerKw ? p.keywords.find((x) => x.id === state.drawerKw) : null;
  if (!k) {
    if (state.drawerKw) closeDrawer();
    return;
  }
  $('drawer').classList.remove('hidden');
  $('drawer-backdrop').classList.remove('hidden');
  const kl = listsOf(p).find((l) => l.id === k.listId);
  $('d-project').textContent = `${p.name} · ${p.domain}${kl ? ' · ' + kl.name : ''}`;
  $('d-title').textContent = k.text;

  const input = $('target-input');
  if (document.activeElement !== input) input.value = k.target || '';
  const { last } = lastChecks(k);
  let status;
  if (!k.target) {
    status = '<p class="hint">Indiquez la page que vous voulez positionner : vous verrez quand Google en classe une autre.</p>';
  } else if (!last) {
    status = '<p class="hint">Pas encore de relevé.</p>';
  } else if (!last.url) {
    status = `<p class="status status-bad">Le site n’apparaît pas dans les ${last.depth} premiers résultats.</p>`;
  } else if (PG.sameUrl(k.target, last.url)) {
    status = `<p class="status status-ok">✓ Google classe bien la page cible (position ${last.pos}).</p>`;
  } else {
    status = `<p class="status status-warn">Google classe une autre page en position ${last.pos} : <a href="${escapeHtml(last.url)}" target="_blank" rel="noopener">${escapeHtml(shortUrl(last.url))}</a></p>`;
  }
  $('target-status').innerHTML = status;

  renderDrawerGsc(k, p);
  renderKeywordChart(k);
  renderDrawerExtras(k, p);
  renderUrls(k, p);
  renderSerp(k, p);
  renderHistory(k);
}

// Courbe de position (1 en haut). points : [{ t, pos, depth, url }]
function drawPositionChart(box, points, opts = {}) {
  if (!points.length) {
    box.innerHTML = `<p class="hint">${opts.empty || 'Pas encore de relevé.'}</p>`;
    return;
  }
  // Le graphique prend la largeur réelle de son cadre (textes à taille constante)
  const W = Math.max(320, box.clientWidth || opts.width || 520), H = opts.height || 220;
  const m = { l: 34, r: 14, t: 14, b: 28 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const positions = points.filter((c) => c.pos).map((c) => c.pos);
  const depths = points.filter((c) => !c.pos).map((c) => c.depth || 10);
  const worst = Math.max(10, ...positions, ...depths);
  const yMax = worst <= 10 ? 10 : Math.ceil(worst / 10) * 10;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const x = (t) => (t1 === t0 ? m.l + pw / 2 : m.l + ((t - t0) / (t1 - t0)) * pw);
  const y = (pos) => m.t + ((pos - 1) / (yMax - 1)) * ph;

  box.innerHTML = '';
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': opts.label || 'Évolution de la position (1 en haut)' }, box);
  const ticks = yMax <= 10 ? [1, 3, 5, 10] : [1, ...Array.from({ length: yMax / 10 }, (_, i) => (i + 1) * 10)];
  for (const v of ticks) {
    svg('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid' }, s);
    svg('text', { x: m.l - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, s).textContent = v;
  }
  svg('text', { x: m.l, y: H - 8, class: 'tick' }, s).textContent = fmtDate(t0, false);
  if (t1 !== t0) svg('text', { x: W - m.r, y: H - 8, class: 'tick', 'text-anchor': 'end' }, s).textContent = fmtDate(t1, false);

  for (const m0 of opts.markers || []) {
    // Repère aligné sur le relevé du même jour s'il existe
    const same = points.find((c) => dayKey(c.t) === dayKey(m0.t));
    const mk = { ...m0, t: same ? same.t : m0.t };
    if (mk.t < t0 || mk.t > t1) continue;
    svg('line', { x1: x(mk.t), x2: x(mk.t), y1: m.t - 6, y2: m.t + ph, class: 'marker' }, s);
    const lbl = svg('text', { x: x(mk.t), y: m.t - 8, class: 'marker-label', 'text-anchor': 'middle' }, s);
    lbl.textContent = mk.label;
    if (mk.text) svg('title', {}, lbl).textContent = `${fmtDate(mk.t, false)} : ${mk.text}`;
  }

  let d = '', pen = false;
  for (const c of points) {
    if (!c.pos) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(c.t).toFixed(1)},${y(c.pos).toFixed(1)} `;
    pen = true;
  }
  svg('path', { d, fill: 'none', stroke: LINE_COLOR, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, s);
  s.setAttribute('height', H);
  for (const c of points) {
    if (c.pos) svg('circle', { cx: x(c.t), cy: y(c.pos), r: 4, fill: LINE_COLOR, stroke: '#fff', 'stroke-width': 2 }, s);
    else svg('circle', { cx: x(c.t), cy: y(yMax), r: 4, fill: '#fff', stroke: '#c5221f', 'stroke-width': 2 }, s);
  }

  const cross = svg('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' }, s);
  const hit = svg('rect', { x: m.l - 10, y: 0, width: pw + 20, height: H, fill: 'transparent' }, s);
  hit.addEventListener('mousemove', (e) => {
    const r = s.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * W;
    let best = points[0];
    for (const c of points) if (Math.abs(x(c.t) - mx) < Math.abs(x(best.t) - mx)) best = c;
    cross.setAttribute('x1', x(best.t));
    cross.setAttribute('x2', x(best.t));
    cross.setAttribute('visibility', 'visible');
    showTip(`<b>${fmtDate(best.t)}</b><br>${best.pos ? `Position <b>${best.pos}</b>` : `Absent du top ${best.depth || '?'}`}
      ${best.url ? `<br><span class="tt-url">${escapeHtml(shortUrl(best.url))}</span>` : ''}`, e.clientX, e.clientY);
  });
  hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
}

function renderKeywordChart(k) {
  const p = currentProject();
  drawPositionChart($('d-chart'), k.checks.slice(-90), { markers: p ? noteMarkers(p, k.id) : [] });
}

function renderUrls(k, p) {
  const map = new Map();
  for (const c of k.checks) {
    if (!c.url) continue;
    const key = PG.normUrl(c.url);
    if (!map.has(key)) map.set(key, { url: c.url, first: c.t, last: c.t, count: 0, best: c.pos });
    const e = map.get(key);
    e.last = c.t; e.url = c.url; e.count++;
    if (c.pos && (!e.best || c.pos < e.best)) e.best = c.pos;
  }
  const { last } = lastChecks(k);
  const rows = [...map.values()].sort((a, b) => b.last - a.last);
  if (k.target && !rows.some((r) => PG.sameUrl(r.url, k.target))) {
    rows.push({ url: k.target, first: null, last: null, count: 0, best: null, neverRanked: true });
  }
  if (!rows.length) {
    $('d-urls').innerHTML = `<p class="hint">Aucune page de ${escapeHtml(p.domain)} relevée pour l’instant.</p>`;
    return;
  }
  $('d-urls').innerHTML = `<table class="mini-table">
    <thead><tr><th>Page</th><th class="num">Meilleure</th><th class="num">Relevés</th><th>Vue du … au …</th></tr></thead>
    <tbody>${rows.map((r) => {
      const tags = [];
      if (last && last.url && PG.sameUrl(r.url, last.url)) tags.push('<span class="tag tag-blue">actuelle</span>');
      if (k.target && PG.sameUrl(r.url, k.target)) tags.push('<span class="tag tag-ok">cible</span>');
      return `<tr>
        <td class="url-cell"><a href="${escapeHtml(r.url)}" target="_blank" rel="noopener" title="${escapeHtml(r.url)}">${escapeHtml(shortUrl(r.url))}</a> ${tags.join(' ')}</td>
        <td class="num">${r.best ? posBadge(r.best) : '<span class="muted">–</span>'}</td>
        <td class="num">${r.count || '<span class="muted">0</span>'}</td>
        <td class="date-cell">${r.neverRanked ? '<span class="muted">jamais classée</span>' : `${fmtDate(r.first, false)} → ${fmtDate(r.last, false)}`}</td>
      </tr>`;
    }).join('')}</tbody></table>`;
}

function renderSerp(k, p) {
  const list = state.serp[k.id] || [];
  if (!list.length) {
    $('d-serp').innerHTML = '<p class="hint">Les résultats lus sont enregistrés à chaque vérification. Il en faut au moins deux pour comparer dans la SERP Time Machine.</p>';
    return;
  }
  const cur = list[list.length - 1];
  const prev = list.length > 1 ? list[list.length - 2] : null;
  const prevIdx = prev ? indexSnap(prev) : null;
  const occ = occurrences(cur.r);
  const rows = cur.r.slice(0, 10).map((u, i) => {
    const pos = i + 1;
    let move = '<span class="muted">–</span>';
    if (prevIdx) {
      const before = (prevIdx.byUrl.get(PG.normUrl(u)) || [])[occ[i]];
      move = !before ? '<span class="tag tag-blue">entrée</span>' : deltaHtml(before - pos);
    }
    return `<li class="${PG.hostMatches(hostOf(u), p.domain) ? 'serp-mine' : ''}">
      <span class="serp-pos">${pos}</span>
      <span class="serp-site"><b>${escapeHtml(hostOf(u))}</b><a href="${escapeHtml(u)}" target="_blank" rel="noopener" title="${escapeHtml(u)}">${escapeHtml(shortUrl(u))}</a></span>
      <span class="serp-move">${move}</span>
    </li>`;
  }).join('');
  $('d-serp').innerHTML = `<p class="hint top">Relevé du ${fmtDate(cur.t)} · ${list.length} SERP enregistrée${list.length > 1 ? 's' : ''} · résultats lus jusqu’à la position ${cur.r.length}</p>
    <ol class="serp-list">${rows}</ol>
    ${prev ? `<p class="hint">Mouvements comparés au relevé du ${fmtDate(prev.t)}.</p>` : ''}`;
}

function renderHistory(k) {
  const rows = [...k.checks].reverse().slice(0, 150);
  if (!rows.length) {
    $('d-history').innerHTML = '<p class="hint">Pas encore de relevé.</p>';
    return;
  }
  $('d-history').innerHTML = `<table class="mini-table">
    <thead><tr><th>Date</th><th class="num">Position</th><th>Page classée</th><th></th></tr></thead>
    <tbody>${rows.map((c) => `<tr>
      <td class="date-cell">${fmtDate(c.t)}</td>
      <td class="num">${posBadge(c.pos, c.depth)}</td>
      <td class="url-cell">${c.url ? `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener" title="${escapeHtml(c.url)}">${escapeHtml(shortUrl(c.url))}</a>` : '<span class="muted">–</span>'}</td>
      <td>${sourceTag(c.source)}</td>
    </tr>`).join('')}</tbody></table>`;
}

$('d-close').addEventListener('click', () => { closeDrawer(); render(); });
$('drawer-backdrop').addEventListener('click', () => { closeDrawer(); render(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.target.classList.contains('kw-edit-input')) return;
  // Une fenêtre ouverte se ferme avant le panneau qui est dessous
  const modal = [...document.querySelectorAll('.modal-backdrop')].find((m) => !m.classList.contains('hidden'));
  if (modal) { closeModal(modal.id); return; }
  if (state.machine) closeMachine();
  else if (state.drawerKw) { closeDrawer(); render(); }
});
$('open-machine').addEventListener('click', () => openMachine(state.drawerKw));
$('target-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('target-error').textContent = '';
  try {
    await op('setKeywordTarget', { projectId: state.selected, keywordId: state.drawerKw, target: $('target-input').value });
    $('target-input').blur();
  } catch (err) {
    $('target-error').textContent = err.message;
  }
});

// ---------- SERP Time Machine ----------

function indexSnap(snap) {
  const byUrl = new Map(), byHost = new Map();
  snap.r.forEach((u, i) => {
    const key = PG.normUrl(u);
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(i + 1); // une même URL peut apparaître plusieurs fois dans une SERP
    const h = hostOf(u);
    if (!byHost.has(h)) byHost.set(h, { pos: i + 1, url: u });
  });
  return { byUrl, byHost, depth: snap.r.length };
}

// Position d'une URL dans une SERP : même page, sinon même site (autre page).
// occ = rang de l'apparition (0 = 1re) : la 2e apparition d'une URL se compare à sa 2e apparition.
function locate(idx, url, occ = 0) {
  const list = idx.byUrl.get(PG.normUrl(url));
  if (list) return list[occ] !== undefined ? { pos: list[occ], url, same: true } : null;
  const h = idx.byHost.get(hostOf(url));
  return h ? { pos: h.pos, url: h.url, same: false } : null;
}

// Numéro d'apparition de chaque résultat (0 pour la 1re fois qu'une URL apparaît)
function occurrences(urls) {
  const seen = new Map();
  return urls.map((u) => {
    const k = PG.normUrl(u);
    const n = seen.get(k) || 0;
    seen.set(k, n + 1);
    return n;
  });
}

function deltaHtml(d) {
  if (d === 0) return '<span class="muted">=</span>';
  return d > 0 ? `<span class="up">+${d}</span>` : `<span class="down">${d}</span>`;
}

async function openMachine(kwId) {
  if (!kwId) return;
  hideTip();
  state.machine = { kwId, aT: null, bT: null, preset: '30', sel: null, filterA: '', filterB: '' };
  $('m-filter-a').value = '';
  $('m-filter-b').value = '';
  await loadSerp(kwId);
  applyPreset('30');
  $('machine').classList.remove('hidden');
  document.body.classList.add('no-scroll');
  renderMachine();
  $('machine').scrollTop = 0;
}

function closeMachine() {
  state.machine = null;
  hideTip();
  $('machine').classList.add('hidden');
  document.body.classList.remove('no-scroll');
}

function applyPreset(preset) {
  const M = state.machine;
  const list = state.serp[M.kwId] || [];
  M.preset = preset;
  M.sel = null;
  if (!list.length) { M.aT = M.bT = null; return; }
  const b = list[list.length - 1];
  let a = list[0];
  if (preset !== 'all') {
    const target = b.t - Number(preset) * DAY;
    const before = list.filter((s) => s.t <= target);
    a = before.length ? before[before.length - 1] : list[0];
  }
  if (a === b && list.length > 1) a = list[list.length - 2];
  M.aT = a.t;
  M.bT = b.t;
}

function machineRows(snap, otherIdx, side, filter) {
  const occ = occurrences(snap.r);
  return snap.r.map((u, i) => {
    const pos = i + 1;
    const loc = locate(otherIdx, u, occ[i]);
    let delta = null;
    if (loc) delta = side === 'a' ? pos - loc.pos : loc.pos - pos;
    return { u, pos, loc, delta, occ: occ[i] };
  }).filter((r) => !filter || r.u.toLowerCase().includes(filter.toLowerCase()));
}

function renderMachine() {
  const M = state.machine;
  if (!M) return;
  const p = currentProject();
  const k = p && p.keywords.find((x) => x.id === M.kwId);
  if (!k) { closeMachine(); return; }
  const list = state.serp[k.id] || [];

  const opt = (x) => `<option value="${x.id}" ${x.id === k.id ? 'selected' : ''}>${escapeHtml(x.text)}</option>`;
  const lists = listsOf(p);
  if (!lists.length) {
    $('m-keyword').innerHTML = p.keywords.map(opt).join('');
  } else {
    const groups = lists.map((l) => [l.name, p.keywords.filter((x) => x.listId === l.id)]);
    groups.push(['Sans liste', p.keywords.filter((x) => !x.listId || !lists.some((l) => l.id === x.listId))]);
    $('m-keyword').innerHTML = groups.filter(([, kws]) => kws.length)
      .map(([name, kws]) => `<optgroup label="${escapeHtml(name)}">${kws.map(opt).join('')}</optgroup>`).join('');
  }
  $('m-kw').textContent = k.text;
  document.querySelectorAll('#m-presets button').forEach((b) => b.classList.toggle('active', b.dataset.preset === M.preset));

  const opts = (sel) => [...list].reverse().map((s) =>
    `<option value="${s.t}" ${s.t === sel ? 'selected' : ''}>${fmtDate(s.t)}</option>`).join('');
  $('m-date-a').innerHTML = opts(M.aT);
  $('m-date-b').innerHTML = opts(M.bT);

  const ready = list.length >= 1;
  $('m-grid').classList.toggle('hidden', !ready);
  $('m-chart-card').classList.toggle('hidden', !ready);
  $('m-movers-card').classList.toggle('hidden', !ready);
  $('m-empty').classList.toggle('hidden', list.length >= 2);
  $('m-empty').textContent = !list.length
    ? 'Aucune SERP enregistrée pour ce mot-clé. Lance une vérification : la comparaison sera possible à partir de la deuxième.'
    : 'Une seule SERP enregistrée pour l’instant : la comparaison deviendra utile après la prochaine vérification.';
  if (!ready) { $('m-sub').textContent = p.domain; return; }

  const A = list.find((s) => s.t === M.aT) || list[0];
  const B = list.find((s) => s.t === M.bT) || list[list.length - 1];
  const iA = indexSnap(A), iB = indexSnap(B);

  // Sélection : par défaut la page du site suivi dans la SERP la plus récente
  if (!M.sel) {
    const mine = B.r.find((u) => PG.hostMatches(hostOf(u), p.domain)) || A.r.find((u) => PG.hostMatches(hostOf(u), p.domain));
    M.sel = mine ? { url: mine, side: B.r.includes(mine) ? 'b' : 'a' } : { url: A.r[0], side: 'a' };
  }
  let selA = null, selB = null;
  const so = M.sel.occ || 0;
  if (M.sel.side === 'a') { selA = { pos: (iA.byUrl.get(PG.normUrl(M.sel.url)) || [])[so], url: M.sel.url, same: true }; selB = locate(iB, M.sel.url, so); }
  else { selB = { pos: (iB.byUrl.get(PG.normUrl(M.sel.url)) || [])[so], url: M.sel.url, same: true }; selA = locate(iA, M.sel.url, so); }
  if (selA && !selA.pos) selA = null;
  if (selB && !selB.pos) selB = null;

  // Bilan de la période (top 10 de la SERP la plus récente)
  const rowsA = machineRows(A, iB, 'a', '');
  const rowsB = machineRows(B, iA, 'b', '');
  const top10 = rowsB.slice(0, 10);
  const vol = top10.length ? top10.reduce((sum, r) => sum + (r.delta === null ? 10 : Math.min(10, Math.abs(r.delta))), 0) / top10.length : 0;
  const entries = rowsB.filter((r) => !r.loc);
  const exits = rowsA.filter((r) => !r.loc);
  const ups = rowsB.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta);
  const downs = rowsB.filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta);

  $('m-sub').innerHTML = `${escapeHtml(p.domain)} · ${list.length} SERP enregistrée${list.length > 1 ? 's' : ''} · volatilité du top 10 : <b>${vol.toFixed(1).replace('.', ',')}</b> place${vol >= 2 ? 's' : ''} en moyenne`;
  $('m-head-a').innerHTML = `« ${escapeHtml(k.text)} » le <b>${fmtDate(A.t)}</b> <span>(${ago(A.t)})</span>`;
  $('m-head-b').innerHTML = `« ${escapeHtml(k.text)} » le <b>${fmtDate(B.t)}</b> <span>(${ago(B.t)})</span>`;

  const rowHtml = (r, side, selPos) => {
    const mine = PG.hostMatches(hostOf(r.u), p.domain);
    const isSel = selPos === r.pos;
    let d;
    if (!r.loc) d = side === 'a' ? '<span class="tag tag-out">sortie</span>' : '<span class="tag tag-blue">entrée</span>';
    else d = deltaHtml(r.delta) + (r.loc.same ? '' : ` <span class="site-mark" title="Même site, autre page : ${escapeHtml(r.loc.url)}">site</span>`);
    return `<tr class="${mine ? 'mine' : ''} ${isSel ? 'sel' : ''} ${r.pos === 10 ? 'sep10' : ''}" data-url="${escapeHtml(r.u)}" data-side="${side}" data-occ="${r.occ}">
      <td class="m-pos">${r.pos}</td>
      <td class="m-url"><span class="fav">${escapeHtml(hostOf(r.u).charAt(0).toUpperCase())}</span><span class="m-link" title="${escapeHtml(r.u)}">${escapeHtml(r.u.replace(/^https?:\/\//, ''))}</span></td>
      <td class="num">${d}</td>
    </tr>`;
  };
  $('m-body-a').innerHTML = machineRows(A, iB, 'a', M.filterA).map((r) => rowHtml(r, 'a', selA && selA.same ? selA.pos : (selA && selA.pos))).join('');
  $('m-body-b').innerHTML = machineRows(B, iA, 'b', M.filterB).map((r) => rowHtml(r, 'b', selB && selB.pos)).join('');

  // Panneau central
  const days = Math.round((B.t - A.t) / DAY);
  $('m-days').textContent = days > 0 ? `${days} jour${days > 1 ? 's' : ''} plus tard` : 'Même jour';
  const selUrl = (selB || selA || {}).url || M.sel.url;
  let big, sub = '', note = '';
  if (selA && selB) {
    const d = selA.pos - selB.pos;
    big = `<div class="m-big ${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${d > 0 ? '+' + d : d === 0 ? '=' : d}</div>`;
    sub = `#${selA.pos} → #${selB.pos}`;
    if (!selA.same || !selB.same) note = 'Même site, page différente d’une date à l’autre';
  } else if (selA) {
    big = '<div class="m-big down">sortie</div>';
    sub = `#${selA.pos} → absent du top ${iB.depth}`;
  } else {
    big = '<div class="m-big up">entrée</div>';
    sub = `absent du top ${iA.depth} → #${selB.pos}`;
  }
  const between = list.filter((s) => s.t >= A.t && s.t <= B.t);
  const series = between.map((s) => { const l = locate(indexSnap(s), selUrl, so); return { t: s.t, pos: l ? l.pos : null, depth: s.r.length }; });
  $('m-mid').innerHTML = `${big}<div class="m-move">${sub}</div>
    ${miniSeries(series)}
    <div class="m-sel-url" title="${escapeHtml(selUrl)}"><b>${escapeHtml(hostOf(selUrl))}</b><br>${escapeHtml(shortUrl(selUrl))}</div>
    ${note ? `<div class="m-note">${note}</div>` : ''}`;

  $('m-summary').innerHTML = `
    <div><b class="up">${ups.length}</b> en hausse</div>
    <div><b class="down">${downs.length}</b> en baisse</div>
    <div><b class="blue">${entries.length}</b> entrée${entries.length > 1 ? 's' : ''}</div>
    <div><b class="down">${exits.length}</b> sortie${exits.length > 1 ? 's' : ''}</div>`;

  // Historique complet de l'URL sélectionnée
  $('m-chart-title').innerHTML = `Historique de position : <span class="muted">${escapeHtml(hostOf(selUrl) + shortUrl(selUrl).replace(/^[^/]*/, ''))}</span>`;
  const full = list.map((s) => { const l = locate(indexSnap(s), selUrl, so); return { t: s.t, pos: l ? l.pos : null, depth: s.r.length, url: l ? l.url : null }; });
  drawPositionChart($('m-chart'), full, {
    width: 1100, height: 240,
    markers: (A.t === B.t ? [{ t: B.t, label: 'B' }] : [{ t: A.t, label: 'A' }, { t: B.t, label: 'B' }])
      .concat(noteMarkers(currentProject() || { notes: [] }, state.machine.kwId)),
    label: 'Historique de position de l’URL sélectionnée'
  });

  // Mouvements des concurrents
  const item = (r, val) => `<li data-url="${escapeHtml(r.u)}" data-side="${val.side}" data-occ="${r.occ}">
    <span class="mv-site">${escapeHtml(hostOf(r.u))}</span><span class="mv-val">${val.html}</span></li>`;
  const col = (title, rows) => `<div class="mv-col"><h4>${title}</h4>${rows.length ? `<ul>${rows.join('')}</ul>` : '<p class="hint">Aucun</p>'}</div>`;
  $('m-movers').innerHTML = [
    col('Plus fortes hausses', ups.slice(0, 6).map((r) => item(r, { side: 'b', html: `<span class="up">+${r.delta}</span> → #${r.pos}` }))),
    col('Plus fortes baisses', downs.slice(0, 6).map((r) => item(r, { side: 'b', html: `<span class="down">${r.delta}</span> → #${r.pos}` }))),
    col('Entrées', entries.slice(0, 6).map((r) => item(r, { side: 'b', html: `<span class="blue">entrée</span> #${r.pos}` }))),
    col('Sorties', exits.slice(0, 6).map((r) => item(r, { side: 'a', html: `<span class="down">sortie</span> (était #${r.pos})` })))
  ].join('');
}

function miniSeries(series) {
  const pts = series.filter((s) => s.pos);
  if (pts.length < 2) return '<div class="m-spark-empty"></div>';
  const W = 200, H = 64, pad = 6;
  const lo = Math.min(...pts.map((s) => s.pos)), hi = Math.max(...pts.map((s) => s.pos), lo + 1);
  const x = (i) => pad + (i / (series.length - 1)) * (W - 2 * pad);
  const y = (pos) => pad + ((pos - lo) / (hi - lo)) * (H - 2 * pad);
  let d = '', pen = false, area = '', firstX = null, lastX = null;
  series.forEach((s, i) => {
    if (!s.pos) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.pos).toFixed(1)} `;
    if (firstX === null) firstX = x(i);
    lastX = x(i);
    pen = true;
  });
  area = `${d.replace(/^M/, 'M')} L${lastX},${H - 2} L${firstX},${H - 2} Z`;
  const first = pts[0].pos, last = pts[pts.length - 1].pos;
  return `<svg class="m-spark" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-label="Positions entre les deux dates">
      <path d="${area}" fill="#cce3fd" opacity=".7"/>
      <path d="${d}" fill="none" stroke="${LINE_COLOR}" stroke-width="2" stroke-linejoin="round"/>
    </svg>
    <div class="m-spark-labels"><span>#${first}</span><span>#${last}</span></div>`;
}

function selectInMachine(url, side, occ = 0) {
  state.machine.sel = { url, side, occ };
  renderMachine();
}

$('m-close').addEventListener('click', closeMachine);
$('m-keyword').addEventListener('change', async (e) => {
  const id = e.target.value;
  await loadSerp(id);
  state.machine = { kwId: id, aT: null, bT: null, preset: state.machine.preset, sel: null, filterA: '', filterB: '' };
  $('m-filter-a').value = '';
  $('m-filter-b').value = '';
  applyPreset(state.machine.preset);
  renderMachine();
});
$('m-presets').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  applyPreset(b.dataset.preset);
  renderMachine();
});
$('m-date-a').addEventListener('change', (e) => {
  const M = state.machine;
  M.aT = Number(e.target.value);
  M.preset = null;
  if (M.aT > M.bT) [M.aT, M.bT] = [M.bT, M.aT];
  renderMachine();
});
$('m-date-b').addEventListener('change', (e) => {
  const M = state.machine;
  M.bT = Number(e.target.value);
  M.preset = null;
  if (M.aT > M.bT) [M.aT, M.bT] = [M.bT, M.aT];
  renderMachine();
});
$('m-filter-a').addEventListener('input', (e) => { state.machine.filterA = e.target.value; renderMachine(); });
$('m-filter-b').addEventListener('input', (e) => { state.machine.filterB = e.target.value; renderMachine(); });
for (const id of ['m-body-a', 'm-body-b', 'm-movers']) {
  $(id).addEventListener('click', (e) => {
    const row = e.target.closest('[data-url]');
    if (row) selectInMachine(row.dataset.url, row.dataset.side, Number(row.dataset.occ || 0));
  });
}

// ---------- Formulaire projet ----------

function setScheduleEnabled(on) {
  $('schedule-fields').classList.toggle('disabled', !on);
  $('schedule-fields').querySelectorAll('input').forEach((i) => { i.disabled = !on; });
}

function openForm(mode, focusSchedule = false) {
  state.view = 'form';
  state.formMode = mode;
  closeDrawer();
  const form = $('project-form');
  form.reset();
  $('project-error').textContent = '';
  const p = currentProject();
  const sched = mode === 'edit' && p && p.schedule ? p.schedule : { enabled: false, days: [1, 2, 3, 4, 5], time: '08:00' };
  if (mode === 'edit' && p) {
    $('project-form-title').textContent = 'Modifier le projet';
    $('project-submit').textContent = 'Enregistrer';
    form.name.value = p.name;
    form.domain.value = p.domain;
    form.country.value = p.country;
    form.depth.value = String(p.depth || p.pages * 10);
    form.delay.value = String(p.delay);
    const sp = p.serpPages !== undefined ? p.serpPages : (p.fullSerp ? p.pages : 0);
    form.serpPages.value = String(sp >= p.pages && sp > 0 ? 5 : sp);
    form.competitors.value = (p.competitors || []).join('\n');
  } else {
    $('project-form-title').textContent = 'Nouveau projet';
    $('project-submit').textContent = 'Créer le projet';
  }
  const al = (mode === 'edit' && p && p.alerts) || {};
  form.alertDrop.value = String(al.drop !== undefined ? al.drop : 5);
  form.alertNotify.value = al.notify || 'auto';
  form.alertTop10.checked = al.top10 !== false;
  form.alertTarget.checked = al.target !== false;
  form.alertSound.checked = al.sound !== false;
  const pc = (mode === 'edit' && p && p.pace) || {};
  form.paceJitter.checked = pc.jitter !== false;
  form.paceEvery.value = String(pc.every || 0);
  form.pacePause.value = String(pc.pause || 2);
  form.paceCaptcha.value = pc.onCaptcha === 'retry' ? 'retry' : 'wait';
  form.paceRetryDelay.value = String(pc.retryDelay || 45);
  form.paceRetryTries.value = String(pc.retryTries || 3);
  syncPaceFields();
  form.scheduleEnabled.checked = sched.enabled || focusSchedule;
  form.time.value = sched.time;
  form.querySelectorAll('input[name=day]').forEach((cb) => { cb.checked = sched.days.includes(Number(cb.value)); });
  setScheduleEnabled(form.scheduleEnabled.checked);
  $('project-cancel').classList.toggle('hidden', mode === 'create' && !state.projects.length);
  render();
  if (focusSchedule) form.time.focus(); else form.domain.focus();
}

$('schedule-enabled').addEventListener('change', (e) => setScheduleEnabled(e.target.checked));

function syncPaceFields() {
  const f = $('project-form');
  const retry = f.paceCaptcha.value === 'retry';
  f.querySelectorAll('.retry-field').forEach((el) => el.classList.toggle('hidden', !retry));
  f.pacePause.disabled = Number(f.paceEvery.value) <= 0;
}
$('project-form').paceCaptcha.addEventListener('change', syncPaceFields);
$('project-form').paceEvery.addEventListener('input', syncPaceFields);
$('test-sound').addEventListener('click', () => op('test-sound').catch(() => {}));

$('project-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const data = {
    name: f.name.value, domain: f.domain.value, country: f.country.value, depth: f.depth.value, delay: f.delay.value,
    serpPages: f.serpPages.value,
    competitors: f.competitors.value,
    alerts: { drop: f.alertDrop.value, notify: f.alertNotify.value, top10: f.alertTop10.checked, target: f.alertTarget.checked, sound: f.alertSound.checked },
    pace: {
      jitter: f.paceJitter.checked, every: f.paceEvery.value, pause: f.pacePause.value,
      onCaptcha: f.paceCaptcha.value, retryDelay: f.paceRetryDelay.value, retryTries: f.paceRetryTries.value
    },
    scheduleEnabled: f.scheduleEnabled.checked,
    days: [...f.querySelectorAll('input[name=day]:checked')].map((cb) => Number(cb.value)),
    time: f.time.value
  };
  try {
    if (state.formMode === 'edit') {
      await op('updateProject', { id: state.selected, ...data });
      state.view = 'project';
    } else {
      const p = await op('createProject', data);
      state.view = 'project';
      state.selected = p.id;
      chrome.storage.local.set({ ui: { selected: p.id } });
    }
    await load();
    if (state.formMode === 'create') $('kw-input').focus();
  } catch (err) {
    $('project-error').textContent = err.message;
  }
});

$('project-cancel').addEventListener('click', () => { state.view = 'project'; render(); });
$('new-project').addEventListener('click', () => openForm('create'));
$('empty-create').addEventListener('click', () => openForm('create'));
$('edit-project').addEventListener('click', () => openForm('edit'));

$('delete-project').addEventListener('click', async () => {
  const p = currentProject();
  if (!p) return;
  if (runActive() && state.run.projectId === p.id) {
    alert('Arrêtez d’abord la vérification en cours sur ce projet.');
    return;
  }
  if (!confirm(`Supprimer le projet « ${p.name} » et ses ${p.keywords.length} mots-clés avec tout leur historique ? Cette action est définitive.`)) return;
  await send('cancelQueued', { projectId: p.id });
  await op('deleteProject', { id: p.id });
  state.selected = null;
  await load();
});

$('purge-project').addEventListener('click', async () => {
  const p = currentProject();
  if (!p) return;
  const total = p.keywords.reduce((n, k) => n + k.checks.length, 0);
  if (!total) { alert('Ce projet n’a pas encore d’historique.'); return; }
  if (!confirm(`Purger tout l’historique du projet « ${p.name} » ?\n\n${total} relevé${total > 1 ? 's' : ''} et toutes les SERP enregistrées seront effacés définitivement.\nLes mots-clés, pages cibles et réglages sont conservés.\n\nAstuce : cliquez d’abord sur Annuler puis « Exporter en CSV » pour garder une copie.`)) return;
  try {
    await op('purgeHistory', { projectId: p.id });
    state.serp = {};
    closeDrawer();
    if (state.run && state.run.projectId === p.id) state.run = null;
    render();
  } catch (err) {
    alert(err.message);
  }
});

$('project-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.project-item');
  if (btn) select(btn.dataset.id);
});

// ---------- Mots-clés ----------

$('kw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texts = $('kw-input').value.split(/\r?\n|;/).map((s) => s.trim()).filter(Boolean);
  if (!texts.length) return;
  $('kw-error').textContent = '';
  try {
    const p = currentProject();
    const f = currentFilter(p);
    const target = f === 'all' || f === 'none' ? null : f;
    // Mots-clés déjà suivis dans ce projet (comparaison exacte, sans tenir compte des majuscules ni des espaces)
    const byKey = new Map(p.keywords.map((k) => [PG.normalizeKeyword(k.text), k]));
    const seen = new Set();
    const dups = [];
    let repeated = 0;
    for (const t of texts) {
      const key = PG.normalizeKeyword(t);
      if (seen.has(key)) { repeated++; continue; }
      seen.add(key);
      if (byKey.has(key)) dups.push(byKey.get(key));
    }
    await op('addKeywords', { projectId: state.selected, texts, listId: target });
    $('kw-input').value = '';
    showDuplicates(p, dups, repeated, f);
  } catch (err) {
    $('kw-error').textContent = err.message;
  }
});

// Mots-clés refusés car déjà suivis : où ils sont, et bouton pour les ranger dans la liste affichée
function showDuplicates(p, dups, repeated, filter) {
  const box = $('kw-error');
  box.innerHTML = '';
  if (!dups.length && !repeated) return;
  const listName = (id) => (id && (p.lists || []).find((l) => l.id === id) || {}).name || 'Sans liste';
  const parts = [];
  if (dups.length) {
    const shown = dups.slice(0, 5).map((k) => `« ${escapeHtml(k.text)} » (liste ${escapeHtml(listName(k.listId))})`).join(', ');
    parts.push(`${dups.length > 1 ? 'Déjà suivis dans ce projet' : 'Déjà suivi dans ce projet'} : ${shown}${dups.length > 5 ? ` et ${dups.length - 5} autre${dups.length > 6 ? 's' : ''}` : ''}.`);
  }
  if (repeated) parts.push(`${repeated} en double dans votre saisie.`);
  // Dans une liste précise (ou « Sans liste ») : proposer d'y ranger ceux qui sont ailleurs
  const dest = filter === 'all' ? undefined : filter === 'none' ? null : filter;
  const movable = dest === undefined ? [] : dups.filter((k) => (k.listId || null) !== dest);
  box.innerHTML = parts.join(' ') + (movable.length
    ? ` <button type="button" class="link-btn" id="kw-move-dups">Ranger ${movable.length > 1 ? 'ces mots-clés' : 'ce mot-clé'} dans « ${escapeHtml(dest ? listName(dest) : 'Sans liste')} »</button>`
    : '');
  const btn = $('kw-move-dups');
  if (btn) btn.addEventListener('click', async () => {
    try {
      await op('moveKeywords', { projectId: p.id, keywordIds: movable.map((k) => k.id), listId: dest });
      box.innerHTML = '';
      $('kw-ok').textContent = `✓ ${movable.length > 1 ? `${movable.length} mots-clés rangés` : 'Mot-clé rangé'} dans « ${dest ? listName(dest) : 'Sans liste'} ».`;
      setTimeout(() => { $('kw-ok').textContent = ''; }, 5000);
    } catch (err) { box.textContent = err.message; }
  });
}

$('kw-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !$('kw-input').value.includes('\n')) {
    e.preventDefault();
    $('kw-form').requestSubmit();
  }
});

async function saveEdit(id) {
  const input = document.querySelector('.kw-edit-input');
  if (!input) return;
  $('kw-error').textContent = '';
  try {
    await op('editKeyword', { projectId: state.selected, keywordId: id, text: input.value });
    state.editingKw = null;
    render();
  } catch (err) {
    $('kw-error').textContent = err.message;
  }
}

$('kw-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const p = currentProject();
  switch (btn.dataset.action) {
    case 'open': await openDrawer(id); break;
    case 'machine': await openMachine(id); break;
    case 'edit': state.editingKw = id; render(); break;
    case 'cancel': state.editingKw = null; render(); break;
    case 'save': await saveEdit(id); break;
    case 'delete': {
      const k = p.keywords.find((x) => x.id === id);
      if (k && confirm(`Supprimer le mot-clé « ${k.text} » et son historique ?`)) {
        if (state.drawerKw === id) closeDrawer();
        await op('deleteKeyword', { projectId: p.id, keywordId: id });
      }
      break;
    }
    case 'check': await startRun([id]); break;
  }
});

$('kw-body').addEventListener('keydown', async (e) => {
  if (!e.target.classList.contains('kw-edit-input')) return;
  if (e.key === 'Enter') { e.preventDefault(); await saveEdit(e.target.dataset.id); }
  else if (e.key === 'Escape') { state.editingKw = null; render(); }
});

document.querySelector('.kw-table thead').addEventListener('click', (e) => {
  const th = e.target.closest('.sortable');
  if (!th) return;
  const key = th.dataset.sort;
  if (state.sort.key !== key) state.sort = { key, dir: 1 };
  else if (state.sort.dir === 1) state.sort.dir = -1;
  else state.sort = { key: null, dir: 1 };
  render();
});

// ---------- Listes de mots-clés ----------

$('lists-bar').addEventListener('click', async (e) => {
  const p = currentProject();
  if (!p) return;
  const chip = e.target.closest('[data-list]');
  if (chip) {
    state.listFilter[p.id] = chip.dataset.list;
    state.picked.clear();
    state.editingKw = null;
    render();
    return;
  }
  const act = e.target.closest('[data-list-action]');
  if (!act) return;
  $('kw-error').textContent = '';
  const f = currentFilter(p);
  try {
    if (act.dataset.listAction === 'new') {
      const name = prompt('Nom de la nouvelle liste (ex. Produits, Marques, Longue traîne) :');
      if (name === null) return;
      const list = await op('createList', { projectId: p.id, name });
      if (state.picked.size && confirm(`Déplacer les ${state.picked.size} mot(s)-clé(s) sélectionné(s) dans « ${list.name} » ?`)) {
        await op('moveKeywords', { projectId: p.id, keywordIds: [...state.picked], listId: list.id });
        state.picked.clear();
      }
      state.listFilter[p.id] = list.id;
    } else if (act.dataset.listAction === 'rename') {
      const cur = listsOf(p).find((l) => l.id === f);
      const name = prompt('Nouveau nom de la liste :', cur ? cur.name : '');
      if (name === null) return;
      await op('renameList', { projectId: p.id, listId: f, name });
    } else if (act.dataset.listAction === 'delete') {
      const cur = listsOf(p).find((l) => l.id === f);
      if (!cur || !confirm(`Supprimer la liste « ${cur.name} » ? Ses mots-clés ne sont pas supprimés : ils passent dans « Sans liste ».`)) return;
      await op('deleteList', { projectId: p.id, listId: f });
      state.listFilter[p.id] = 'all';
    }
  } catch (err) {
    $('kw-error').textContent = err.message;
  }
  render();
});

// Glisser-déposer des mots-clés vers une liste
let dragIds = null;
$('kw-body').addEventListener('dragstart', (e) => {
  const row = e.target.closest('tr[data-row]');
  if (!row) return;
  const id = row.dataset.row;
  dragIds = state.picked.has(id) ? [...state.picked] : [id];
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragIds.join(','));
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = dragIds.length > 1 ? `${dragIds.length} mots-clés` : row.querySelector('.kw-text').textContent;
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, 10, 10);
  setTimeout(() => ghost.remove(), 0);
  document.body.classList.add('dragging');
});
$('kw-body').addEventListener('dragend', () => {
  dragIds = null;
  document.body.classList.remove('dragging');
  document.querySelectorAll('.drop-over').forEach((c) => c.classList.remove('drop-over'));
});
$('lists-bar').addEventListener('dragover', (e) => {
  const chip = e.target.closest('[data-list]');
  if (!chip || chip.dataset.list === 'all' || !dragIds) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.drop-over').forEach((c) => c !== chip && c.classList.remove('drop-over'));
  chip.classList.add('drop-over');
});
$('lists-bar').addEventListener('dragleave', (e) => {
  const chip = e.target.closest('[data-list]');
  if (chip && !chip.contains(e.relatedTarget)) chip.classList.remove('drop-over');
});
$('lists-bar').addEventListener('drop', async (e) => {
  const chip = e.target.closest('[data-list]');
  if (!chip || chip.dataset.list === 'all') return;
  e.preventDefault();
  const ids = dragIds || e.dataTransfer.getData('text/plain').split(',').filter(Boolean);
  dragIds = null;
  document.body.classList.remove('dragging');
  const p = currentProject();
  if (!p || !ids.length) return;
  await op('moveKeywords', { projectId: p.id, keywordIds: ids, listId: chip.dataset.list === 'none' ? null : chip.dataset.list });
  ids.forEach((id) => state.picked.delete(id));
  render();
});

$('kw-body').addEventListener('change', (e) => {
  if (!e.target.classList.contains('pick')) return;
  if (e.target.checked) state.picked.add(e.target.dataset.id); else state.picked.delete(e.target.dataset.id);
  e.target.closest('tr').classList.toggle('row-picked', e.target.checked);
  renderBulk(currentProject());
});

$('check-all').addEventListener('change', (e) => {
  const p = currentProject();
  if (!p) return;
  for (const k of visibleKeywords(p)) { if (e.target.checked) state.picked.add(k.id); else state.picked.delete(k.id); }
  render();
});

$('bulk-move').addEventListener('click', async () => {
  const p = currentProject();
  await op('moveKeywords', { projectId: p.id, keywordIds: [...state.picked], listId: $('bulk-list').value || null });
  state.picked.clear();
  render();
});
$('bulk-check').addEventListener('click', async () => {
  await startRun([...state.picked]);
  state.picked.clear();
  render();
});
$('bulk-delete').addEventListener('click', async () => {
  const p = currentProject();
  const n = state.picked.size;
  if (!confirm(`Supprimer ${n} mot${n > 1 ? 's' : ''}-clé${n > 1 ? 's' : ''} et ${n > 1 ? 'leur' : 'son'} historique ? Cette action est définitive.`)) return;
  if (state.drawerKw && state.picked.has(state.drawerKw)) closeDrawer();
  await op('deleteKeywords', { projectId: p.id, keywordIds: [...state.picked] });
  state.picked.clear();
  render();
});
$('bulk-clear').addEventListener('click', () => { state.picked.clear(); render(); });

// ---------- Search Console : carte du projet ----------

function renderGscCard(p, view) {
  const card = $('gsc-card');
  if (!p.gsc) {
    card.innerHTML = `<div class="gsc-empty">
      <div><b>Google Search Console</b><br><span class="muted">Connectez la Search Console de ${escapeHtml(p.domain)} pour voir, pour chaque mot-clé, les clics, les impressions et la position moyenne réelle de toutes les requêtes associées.</span></div>
      <button class="btn btn-primary" data-gsc="link">Connecter la Search Console</button></div>`;
    return;
  }
  if (state.gsc[p.id] === undefined) {
    card.innerHTML = '<p class="hint">Chargement des données Search Console…</p>';
    loadGsc(p.id).then(() => render());
    return;
  }
  const d = state.gsc[p.id] || null;
  // Actualisation automatique, sans fenêtre, si les données ont plus de 12 h
  if (!state.gscAuto.has(p.id) && (!d || !d.fetchedAt || Date.now() - d.fetchedAt > 12 * 3600000) && !(d && d.needsAuth)) {
    state.gscAuto.add(p.id);
    gscCall('gscRefresh', { projectId: p.id, interactive: false }).catch(() => {});
  }
  const head = `<div class="gsc-head">
      <div><b>Google Search Console</b> <span class="muted">· ${escapeHtml(p.gsc.siteUrl)} · ${escapeHtml(p.gsc.account)}</span><br>
        <span class="muted small">${d && d.startDate ? `Du ${fmtDate(new Date(d.startDate + 'T12:00').getTime(), false)} au ${fmtDate(new Date(d.endDate + 'T12:00').getTime(), false)} (${d.period} jours)` : `${p.gsc.period} derniers jours`}${d && d.fetchedAt ? ` · actualisé le ${fmtDate(d.fetchedAt)}` : ''}</span></div>
      <div class="gsc-actions">
        <button class="btn btn-ghost btn-small" data-gsc="refresh" id="gsc-refresh-btn">Actualiser</button>
        <button class="btn btn-ghost btn-small" data-gsc="link">Paramètres</button>
      </div></div>`;
  let alert = '';
  if (d && (d.error || d.needsAuth)) {
    alert = `<div class="gsc-alert">${escapeHtml(d.error || 'La connexion au compte Google a expiré.')} ${d.needsAuth ? '<button class="btn btn-small btn-primary" data-gsc="reconnect">Reconnecter le compte</button>' : ''}</div>`;
  }
  if (!d || !d.rows) {
    card.innerHTML = head + alert + (d && (d.error || d.needsAuth) ? '' : '<p class="hint">Import en cours…</p>');
    return;
  }
  // Requêtes associées à l'ensemble des mots-clés affichés (sans compter deux fois une requête)
  const seen = new Set();
  let clicks = 0, impressions = 0, posW = 0;
  for (const k of view.keywords) {
    const g = gscOf(p, k);
    if (!g) continue;
    for (const r of g.queries) {
      if (seen.has(r[0])) continue;
      seen.add(r[0]);
      clicks += r[1]; impressions += r[2]; posW += r[3] * r[2];
    }
  }
  const t = d.totals || {};
  const scope = filterName(p);
  card.innerHTML = head + alert + `<div class="gsc-grid">
    <div class="gsc-block"><div class="gsc-label">Tout le site</div>
      <div class="gsc-tiles">
        <div><b>${nf(t.clicks)}</b><span>clics</span></div>
        <div><b>${nf(t.impressions)}</b><span>impressions</span></div>
        <div><b>${t.impressions ? pct(t.ctr) : '–'}</b><span>CTR</span></div>
        <div><b>${pf(t.position)}</b><span>position moyenne</span></div>
      </div></div>
    <div class="gsc-block"><div class="gsc-label">Requêtes associées ${scope ? `à « ${escapeHtml(scope)} »` : 'aux mots-clés suivis'} <span class="muted">(${nf(seen.size)} requêtes)</span></div>
      <div class="gsc-tiles">
        <div><b>${nf(clicks)}</b><span>clics</span></div>
        <div><b>${nf(impressions)}</b><span>impressions</span></div>
        <div><b>${impressions ? pct(clicks / impressions) : '–'}</b><span>CTR</span></div>
        <div><b>${impressions ? pf(posW / impressions) : '–'}</b><span>position moyenne</span></div>
      </div></div>
  </div>`;
}

$('gsc-card').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-gsc]');
  if (!b) return;
  const p = currentProject();
  if (b.dataset.gsc === 'link') return openGscProject();
  b.disabled = true;
  b.textContent = 'Import…';
  try {
    await gscCall('gscRefresh', { projectId: p.id, interactive: true });
  } catch (err) { /* l'erreur est enregistrée et affichée dans la carte */ }
  render();
});

// ---------- Search Console : détail d'un mot-clé ----------

function renderDrawerGsc(k, p) {
  const box = $('d-gsc');
  $('d-gsc-period').textContent = '';
  if (!p.gsc) {
    box.innerHTML = '<p class="hint">Connectez la Search Console au projet pour voir les requêtes associées à ce mot-clé. <button class="link-btn" data-dgsc="link">Connecter</button></p>';
    return;
  }
  const d = state.gsc[p.id];
  const g = gscOf(p, k);
  if (!d || !g) {
    box.innerHTML = '<p class="hint">Données Search Console pas encore importées.</p>';
    return;
  }
  $('d-gsc-period').textContent = `${d.period} derniers jours`;
  const ex = g.exact;
  const rows = [...g.queries].sort((a, b) => b[2] - a[2]);
  const shown = rows.slice(0, 50);

  // URL par requête (enregistrées à chaque actualisation)
  const pd = state.gscKwPages[k.id];
  const loading = state.gscPages[k.id] === 'loading';
  const err = state.gscPages[k.id] && state.gscPages[k.id].error;
  const byQuery = new Map();
  const pagesAgg = new Map();
  if (pd && pd.rows) {
    for (const [q, page, c, i, pos] of pd.rows) {
      if (!byQuery.has(q)) byQuery.set(q, []);
      byQuery.get(q).push([page, c, i, pos]);
      const e = pagesAgg.get(page) || { page, clicks: 0, impressions: 0, posW: 0, queries: 0 };
      e.clicks += c; e.impressions += i; e.posW += pos * i; e.queries++;
      pagesAgg.set(page, e);
    }
  }
  const pageCell = (q) => {
    if (!pd || !pd.rows) return '<span class="muted">–</span>';
    const list = byQuery.get(q);
    if (!list || !list.length) return '<span class="muted" title="Google ne donne pas la page pour les requêtes trop rares">–</span>';
    const [top] = list;
    const others = list.slice(1);
    const before = pd.prevTop && pd.prevTop[q];
    const changed = before && !PG.sameUrl(before, top[0]);
    const tip = list.map(([pg, c, i, pos]) => `${shortUrl(pg)} : ${nf(i)} impr., ${nf(c)} clics, pos. ${pf(pos)}`).join('\n');
    return `<a href="${escapeHtml(top[0])}" target="_blank" rel="noopener" title="${escapeHtml(tip)}">${escapeHtml(shortUrl(top[0]))}</a>`
      + (others.length ? ` <span class="tag" title="${escapeHtml(tip)}">+${others.length}</span>` : '')
      + (k.target && PG.sameUrl(k.target, top[0]) ? ' <span class="tag tag-ok">cible</span>' : '')
      + (changed ? ` <span class="tag tag-warn" title="Avant (${pd.prevAt ? fmtDate(pd.prevAt) : 'actualisation précédente'}) : ${escapeHtml(before)}">page changée</span>` : '');
  };
  const pages = [...pagesAgg.values()].sort((a, b) => b.impressions - a.impressions);

  box.innerHTML = `
    <div class="gsc-tiles small-tiles">
      <div><b>${nf(g.clicks)}</b><span>clics</span></div>
      <div><b>${nf(g.impressions)}</b><span>impressions</span></div>
      <div><b>${g.impressions ? pct(g.ctr) : '–'}</b><span>CTR</span></div>
      <div><b>${pf(g.position)}</b><span>position moyenne</span></div>
    </div>
    <p class="hint top">${nf(g.queries.length)} requête${g.queries.length > 1 ? 's' : ''} associée${g.queries.length > 1 ? 's' : ''} (contenant tous les mots, accents et pluriels compris).
      ${ex ? `Requête exacte « ${escapeHtml(ex[0])} » : ${nf(ex[1])} clics, ${nf(ex[2])} impressions, position ${pf(ex[3])}.` : 'La requête exacte n’apparaît pas dans Search Console sur la période.'}</p>
    ${rows.length ? `<table class="mini-table q-table">
      <thead><tr><th>Requête</th><th class="num">Clics</th><th class="num">Impr.</th><th class="num">CTR</th><th class="num">Pos.</th><th>Page</th></tr></thead>
      <tbody>${shown.map((r) => `<tr class="${ex && r[0] === ex[0] ? 'row-exact' : ''}">
        <td>${escapeHtml(r[0])}</td><td class="num">${nf(r[1])}</td><td class="num">${nf(r[2])}</td>
        <td class="num">${r[2] ? pct(r[1] / r[2]) : '–'}</td><td class="num">${pf(r[3])}</td>
        <td class="url-cell">${pageCell(r[0])}</td></tr>`).join('')}</tbody></table>
      ${rows.length > shown.length ? `<p class="hint">… et ${nf(rows.length - shown.length)} autres requêtes (toutes dans l’export de l’historique).</p>` : ''}` : ''}
    <div class="section-head pages-head"><h3>Pages qui reçoivent ces impressions</h3>
      <button class="btn btn-ghost btn-small" data-dgsc="pages" ${loading ? 'disabled' : ''}>${loading ? 'Chargement…' : pd ? 'Actualiser les pages' : 'Charger les pages'}</button></div>
    ${pd && pd.fetchedAt ? `<p class="hint top">URL enregistrées le ${fmtDate(pd.fetchedAt)}${pd.prevAt ? ` · comparées à l’actualisation du ${fmtDate(pd.prevAt)}` : ''}.</p>` : ''}
    ${err ? `<p class="form-error">${escapeHtml(err)}</p>` : ''}
    <div id="d-gsc-pages">${pages.length ? `<table class="mini-table">
        <thead><tr><th>Page</th><th class="num">Requêtes</th><th class="num">Clics</th><th class="num">Impr.</th><th class="num">Pos.</th></tr></thead>
        <tbody>${pages.slice(0, 30).map((x) => `<tr>
          <td class="url-cell"><a href="${escapeHtml(x.page)}" target="_blank" rel="noopener" title="${escapeHtml(x.page)}">${escapeHtml(shortUrl(x.page))}</a>
            ${k.target && PG.sameUrl(k.target, x.page) ? '<span class="tag tag-ok">cible</span>' : ''}</td>
          <td class="num">${nf(x.queries)}</td><td class="num">${nf(x.clicks)}</td><td class="num">${nf(x.impressions)}</td><td class="num">${pf(x.impressions ? x.posW / x.impressions : null)}</td></tr>`).join('')}</tbody></table>`
      : pd ? '<p class="hint">Aucune page trouvée.</p>' : '<p class="hint">Les URL sont enregistrées à chaque actualisation Search Console du projet.</p>'}</div>`;
}

$('d-gsc').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-dgsc]');
  if (!b) return;
  if (b.dataset.dgsc === 'link') return openGscProject();
  const kid = state.drawerKw;
  state.gscPages[kid] = 'loading';
  renderDrawer();
  try {
    state.gscKwPages[kid] = await gscCall('gscPages', { projectId: state.selected, keywordId: kid });
    state.gscPages[kid] = null;
  } catch (err) {
    state.gscPages[kid] = { error: err.message };
  }
  renderDrawer();
});

// ---------- Search Console : réglages et connexion d'un projet ----------

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
document.querySelectorAll('.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModal(m.id); }));

async function loadGscConfig() {
  const { gscConfig: cfg = { clientId: '', accounts: [] } } = await chrome.storage.local.get('gscConfig');
  state.gscConfig = cfg;
  return cfg;
}

function renderGscSettings() {
  const cfg = state.gscConfig || { clientId: '', accounts: [] };
  if (document.activeElement !== $('gsc-client-id')) $('gsc-client-id').value = cfg.clientId || '';
  $('gsc-accounts').innerHTML = cfg.accounts.length
    ? cfg.accounts.map((a) => {
        const used = state.projects.filter((p) => p.gsc && p.gsc.account === a).map((p) => p.name);
        return `<li><span><b>${escapeHtml(a)}</b>${used.length ? `<br><span class="muted small">Projets : ${escapeHtml(used.join(', '))}</span>` : ''}</span>
          <button class="link-btn danger-link" data-remove-account="${escapeHtml(a)}">Retirer</button></li>`;
      }).join('')
    : '<li class="muted">Aucun compte connecté.</li>';
  $('gsc-add-account').disabled = !cfg.clientId;
  $('gsc-guide').open = !cfg.clientId;
  $('gsc-projects').innerHTML = state.projects.length
    ? state.projects.map((p) => `<li><span><b>${escapeHtml(p.name)}</b> <span class="muted small">${escapeHtml(p.domain)}</span><br>
        ${p.gsc ? `<span class="small ok-text">✓ Relié à ${escapeHtml(p.gsc.siteUrl)} (${escapeHtml(p.gsc.account)})</span>` : '<span class="small down">Pas encore relié</span>'}</span>
        <button class="btn ${p.gsc ? 'btn-ghost' : 'btn-primary'} btn-small" data-link-project="${p.id}" ${cfg.accounts.length ? '' : 'disabled title="Connectez d’abord un compte Google"'}>${p.gsc ? 'Modifier' : 'Relier'}</button></li>`).join('')
    : '<li class="muted">Aucun projet.</li>';
}

async function openGscSettings() {
  await loadGscConfig();
  $('gsc-redirect').textContent = await gscCall('redirectUrl');
  $('gsc-client-error').textContent = '';
  $('gsc-account-error').textContent = '';
  renderGscSettings();
  openModal('gsc-settings');
}

$('gsc-settings-btn').addEventListener('click', openGscSettings);
$('gsc-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('gsc-redirect').textContent);
  $('gsc-copy').textContent = 'Copié ✓';
  setTimeout(() => { $('gsc-copy').textContent = 'Copier'; }, 1500);
});
$('gsc-client-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('gsc-client-error').textContent = '';
  try {
    await gscCall('gscSaveClientId', { clientId: $('gsc-client-id').value });
    await loadGscConfig();
    renderGscSettings();
  } catch (err) { $('gsc-client-error').textContent = err.message; }
});
$('gsc-add-account').addEventListener('click', async () => {
  $('gsc-account-error').textContent = '';
  try {
    await gscCall('gscConnect');
    await loadGscConfig();
    renderGscSettings();
    // Enchaîne sur la liaison du projet ouvert s'il n'est pas encore relié
    const p = currentProject();
    if (p && !p.gsc) { closeModal('gsc-settings'); await openGscProject(); }
  } catch (err) {
    $('gsc-account-error').textContent = err.message;
    $('gsc-guide').open = true; // affiche le guide et son encadré « En cas d'erreur »
  }
});
$('gsc-projects').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-link-project]');
  if (!b) return;
  closeModal('gsc-settings');
  if (state.selected !== b.dataset.linkProject) select(b.dataset.linkProject);
  await openGscProject();
});

$('gsc-accounts').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-remove-account]');
  if (!b) return;
  if (!confirm(`Retirer le compte ${b.dataset.removeAccount} ? Les projets qui l’utilisent ne pourront plus actualiser leurs données Search Console.`)) return;
  await gscCall('gscDisconnect', { email: b.dataset.removeAccount });
  await loadGscConfig();
  renderGscSettings();
});

async function loadSitesFor(email, selected) {
  const sel = $('gsc-p-site');
  $('gsc-p-error').textContent = '';
  if (!email) { sel.innerHTML = '<option value="">Choisissez d’abord un compte</option>'; return; }
  sel.innerHTML = '<option value="">Chargement des propriétés…</option>';
  try {
    const sites = await gscCall('gscSites', { email });
    const p = currentProject();
    // Propriété proposée par défaut : celle qui correspond au domaine du projet
    const guess = selected || (sites.find((s) => s.siteUrl === 'sc-domain:' + p.domain) || sites.find((s) => PG.hostMatches(hostOf(s.siteUrl.replace('sc-domain:', 'https://')), p.domain)) || {}).siteUrl;
    sel.innerHTML = sites.length
      ? sites.map((s) => `<option value="${escapeHtml(s.siteUrl)}" ${s.siteUrl === guess ? 'selected' : ''}>${escapeHtml(s.siteUrl)}</option>`).join('')
      : '<option value="">Aucune propriété sur ce compte</option>';
    $('gsc-p-site-hint').textContent = sites.length ? `${sites.length} propriété${sites.length > 1 ? 's' : ''} sur ce compte.` : '';
  } catch (err) {
    sel.innerHTML = '<option value="">—</option>';
    $('gsc-p-error').textContent = err.message;
  }
}

async function openGscProject() {
  const p = currentProject();
  if (!p) return;
  const cfg = await loadGscConfig();
  const noClient = !cfg.clientId;
  $('gsc-project-noclient').classList.toggle('hidden', !noClient);
  $('gsc-project-form').classList.toggle('hidden', noClient);
  $('gsc-p-error').textContent = '';
  $('gsc-p-unlink').classList.toggle('hidden', !p.gsc);
  $('gsc-p-name').textContent = `« ${p.name} »`;
  if (noClient) { openModal('gsc-project'); return; }
  const account = (p.gsc && p.gsc.account) || cfg.accounts[0] || '';
  $('gsc-p-account').innerHTML = cfg.accounts.length
    ? cfg.accounts.map((a) => `<option value="${escapeHtml(a)}" ${a === account ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')
    : '<option value="">Aucun compte : cliquez sur « + Autre compte »</option>';
  $('gsc-p-period').value = String((p.gsc && p.gsc.period) || 28);
  openModal('gsc-project');
  await loadSitesFor(account, p.gsc && p.gsc.siteUrl);
}

$('gsc-open-settings').addEventListener('click', () => { closeModal('gsc-project'); openGscSettings(); });
$('gsc-p-account').addEventListener('change', (e) => loadSitesFor(e.target.value));
$('gsc-p-add').addEventListener('click', async () => {
  $('gsc-p-error').textContent = '';
  try {
    const email = await gscCall('gscConnect');
    await loadGscConfig();
    $('gsc-p-account').innerHTML = state.gscConfig.accounts.map((a) => `<option value="${escapeHtml(a)}" ${a === email ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('');
    await loadSitesFor(email);
  } catch (err) { $('gsc-p-error').textContent = err.message; }
});
$('gsc-project-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = currentProject();
  const account = $('gsc-p-account').value, siteUrl = $('gsc-p-site').value;
  if (!account || !siteUrl) { $('gsc-p-error').textContent = 'Choisissez un compte et une propriété.'; return; }
  const btn = e.submitter;
  btn.disabled = true;
  btn.textContent = 'Import en cours…';
  try {
    await gscCall('gscSetProject', { projectId: p.id, account, siteUrl, period: $('gsc-p-period').value });
    state.gscAuto.add(p.id);
    closeModal('gsc-project');
    await gscCall('gscRefresh', { projectId: p.id, interactive: true });
  } catch (err) {
    $('gsc-p-error').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Enregistrer et importer';
  }
  render();
});
$('gsc-p-unlink').addEventListener('click', async () => {
  const p = currentProject();
  if (!confirm('Déconnecter la Search Console de ce projet ? Les données importées seront effacées (vos positions restent).')) return;
  await gscCall('gscSetProject', { projectId: p.id, account: null, siteUrl: null });
  closeModal('gsc-project');
  render();
});

// ---------- Recherche ----------

async function startRun(keywordIds) {
  $('kw-error').textContent = '';
  try {
    await send('startRun', { projectId: state.selected, keywordIds });
  } catch (err) {
    $('kw-error').textContent = err.message;
  }
}

$('run-btn').addEventListener('click', () => {
  const p = currentProject();
  if (!p) return;
  startRun(currentFilter(p) === 'all' ? null : visibleKeywords(p).map((k) => k.id));
});
$('stop-btn').addEventListener('click', () => send('stopRun').catch(() => {}));
$('unqueue-btn').addEventListener('click', () => send('cancelQueued', { projectId: state.selected }).catch(() => {}));
$('show-tab-btn').addEventListener('click', () => send('showRunTab').catch(() => {}));

// ---------- Import / export des mots-clés et des listes ----------

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(name, lines) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function slugify(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

$('export-kw-btn').addEventListener('click', () => {
  const p = currentProject();
  if (!p) return;
  const listName = (k) => (listsOf(p).find((l) => l.id === k.listId) || {}).name || '';
  const lines = ['liste;mot_cle;page_cible', ...visibleKeywords(p).map((k) => [listName(k), k.text, k.target || ''].map(csvCell).join(';'))];
  const scope = filterName(p);
  downloadCsv(`mots-cles-${p.domain}${scope ? '-' + slugify(scope) : ''}.csv`, lines);
});

// Lecteur CSV tolérant : séparateur ; , ou tabulation, guillemets, BOM
function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = [';', ',', '\t'].map((d) => [d, first.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  const delim = counts[0][1] > 0 ? counts[0][0] : null;
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (delim && c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const HEADERS = {
  list: ['liste', 'list', 'listes', 'groupe', 'group', 'dossier', 'repertoire', 'categorie', 'category', 'tag'],
  text: ['mot_cle', 'mots_cles', 'motcle', 'mot_clef', 'mots_clefs', 'keyword', 'keywords', 'requete', 'query', 'expression', 'kw'],
  target: ['page_cible', 'cible', 'target', 'url_cible', 'target_url', 'url', 'page', 'landing_page']
};
const normHead = (h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s\-']+/g, '_').replace(/[^a-z0-9_]/g, '');

function rowsFromFile(text) {
  const table = parseCsv(text);
  if (!table.length) return [];
  const head = table[0].map(normHead);
  const idx = {
    list: head.findIndex((h) => HEADERS.list.includes(h)),
    text: head.findIndex((h) => HEADERS.text.includes(h)),
    target: head.findIndex((h) => HEADERS.target.includes(h))
  };
  const hasHeader = idx.list >= 0 || idx.text >= 0 || idx.target >= 0;
  const body = hasHeader ? table.slice(1) : table;
  if (!hasHeader) {
    // Sans en-tête : 1 colonne = mots-clés ; 2 colonnes = liste + mot-clé ; 3 = liste + mot-clé + page cible
    return body.map((r) => (r.length === 1 ? { text: r[0] } : { list: r[0], text: r[1], target: r[2] || '' }));
  }
  const t = idx.text >= 0 ? idx.text : 0;
  return body.map((r) => ({
    list: idx.list >= 0 ? r[idx.list] || '' : '',
    text: r[t] || '',
    target: idx.target >= 0 ? r[idx.target] || '' : ''
  }));
}

$('import-btn').addEventListener('click', () => {
  $('import-file').value = '';
  $('import-file').click();
});

$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const p = currentProject();
  if (!file || !p) return;
  $('kw-error').textContent = '';
  $('kw-ok').textContent = '';
  let rows;
  try {
    rows = rowsFromFile(await file.text()).filter((r) => r.text);
  } catch (err) {
    $('kw-error').textContent = 'Fichier illisible : ' + err.message;
    return;
  }
  if (!rows.length) { $('kw-error').textContent = 'Aucun mot-clé trouvé dans ce fichier.'; return; }
  const f = currentFilter(p);
  const defaultListId = f === 'all' || f === 'none' ? null : f;
  const lists = [...new Set(rows.map((r) => r.list).filter(Boolean))];
  const newLists = lists.filter((n) => !listsOf(p).some((l) => l.name.toLowerCase() === n.toLowerCase()));
  const into = !lists.length && defaultListId ? ` dans la liste « ${filterName(p)} »` : '';
  const msg = `Importer ${rows.length} ligne${rows.length > 1 ? 's' : ''} de « ${file.name} » dans le projet « ${p.name} »${into} ?`
    + (lists.length ? `\n\n${lists.length} liste${lists.length > 1 ? 's' : ''} dans le fichier${newLists.length ? `, dont ${newLists.length} à créer : ${newLists.slice(0, 8).join(', ')}${newLists.length > 8 ? '…' : ''}` : ''}.` : '')
    + '\n\nLes mots-clés déjà présents ne sont pas dupliqués.';
  if (!confirm(msg)) return;
  try {
    const r = await op('importKeywords', { projectId: p.id, rows, defaultListId });
    const parts = [`${r.added} mot${r.added > 1 ? 's' : ''}-clé${r.added > 1 ? 's' : ''} ajouté${r.added > 1 ? 's' : ''}`];
    if (r.listsCreated) parts.push(`${r.listsCreated} liste${r.listsCreated > 1 ? 's' : ''} créée${r.listsCreated > 1 ? 's' : ''}`);
    if (r.moved) parts.push(`${r.moved} rangé${r.moved > 1 ? 's' : ''} dans une autre liste`);
    if (r.targets) parts.push(`${r.targets} page${r.targets > 1 ? 's' : ''} cible${r.targets > 1 ? 's' : ''} renseignée${r.targets > 1 ? 's' : ''}`);
    if (r.skipped) parts.push(`${r.skipped} déjà présent${r.skipped > 1 ? 's' : ''} ou vide${r.skipped > 1 ? 's' : ''}`);
    $('kw-ok').textContent = '✓ Import terminé : ' + parts.join(' · ') + '.';
    if (r.badTargets) $('kw-error').textContent = `${r.badTargets} page${r.badTargets > 1 ? 's' : ''} cible${r.badTargets > 1 ? 's' : ''} ignorée${r.badTargets > 1 ? 's' : ''} : elle${r.badTargets > 1 ? 's' : ''} ne pointe${r.badTargets > 1 ? 'nt' : ''} pas vers ${p.domain}.`;
  } catch (err) {
    $('kw-error').textContent = err.message;
  }
});

// ---------- Sauvegarde et restauration ----------

const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko');
let backupFile = null;

const BK_PARTS = ['project', 'history', 'serp', 'gsc', 'alerts', 'notes'];

function bkTab(tab) {
  document.querySelectorAll('#backup-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('backup-export').classList.toggle('hidden', tab !== 'export');
  $('backup-import').classList.toggle('hidden', tab !== 'import');
  $('backup-title').textContent = tab === 'export' ? '📤 Exporter' : '📥 Importer';
}

function bkChoices() {
  const all = document.querySelector('input[name=bk-mode]:checked').value === 'all';
  const per = {};
  for (const p of state.projects) {
    const box = (what) => document.querySelector(`#bk-rows input[data-p="${p.id}"][data-w="${what}"]`);
    const sel = document.querySelector(`#bk-rows select[data-p="${p.id}"]`);
    per[p.id] = all ? { project: true, history: true, serp: true, gsc: true, alerts: true, notes: true, list: '' }
      : { ...Object.fromEntries(BK_PARTS.map((w) => [w, box(w).checked])), list: sel ? sel.value : '' };
  }
  return {
    per, settings: all || $('bk-settings').checked,
    since: Number($('bk-period').value) > 0 ? Date.now() - Number($('bk-period').value) * 86400000 : 0,
    format: $('bk-format').value
  };
}

// Mots-clés gardés selon la liste choisie ('' = toutes, '-' = sans liste)
const bkKeywords = (p, list) => p.keywords.filter((k) => !list || (list === '-' ? !k.listId : k.listId === list));

async function buildBackup() {
  const { per, settings, since } = bkChoices();
  const keys = ['gscConfig'];
  for (const p of state.projects) {
    const c = per[p.id];
    if (!c.project) continue;
    const kws = bkKeywords(p, c.list);
    if (c.serp) keys.push(...kws.map((k) => 'serp:' + k.id));
    if (c.alerts) keys.push('alerts:' + p.id);
    if (c.gsc) keys.push('gsc:' + p.id, ...kws.map((k) => 'gscpg:' + k.id));
  }
  const store = await chrome.storage.local.get(keys);
  const recent = (list) => (since ? list.filter((x) => x.t >= since) : list);
  const backup = {
    format: 'position-google-backup', version: 1,
    appVersion: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(),
    period: since ? new Date(since).toISOString() : null,
    settings: settings && store.gscConfig ? { gscConfig: { clientId: store.gscConfig.clientId || '', accounts: store.gscConfig.accounts || [] } } : null,
    projects: []
  };
  for (const p of state.projects) {
    const c = per[p.id];
    if (!c.project) continue;
    const project = JSON.parse(JSON.stringify(p));
    const kws = bkKeywords(p, c.list);
    const ids = new Set(kws.map((k) => k.id));
    project.keywords = project.keywords.filter((k) => ids.has(k.id));
    if (c.list) project.lists = (project.lists || []).filter((l) => l.id === c.list);
    project.keywords.forEach((k) => { k.checks = c.history ? recent(k.checks || []) : []; });
    if (!c.gsc) delete project.gsc;
    if (!c.notes) project.notes = [];
    else if (c.list) project.notes = (project.notes || []).filter((n) => !n.kwId || ids.has(n.kwId));
    const serp = {};
    if (c.serp) for (const k of kws) if (store['serp:' + k.id]) serp[k.id] = recent(store['serp:' + k.id]);
    const gscPages = {};
    if (c.gsc) for (const k of kws) if (store['gscpg:' + k.id]) gscPages[k.id] = store['gscpg:' + k.id];
    const alerts = c.alerts ? recent(store['alerts:' + p.id] || []).filter((a) => !c.list || ids.has(a.kwId)) : [];
    backup.projects.push({ project, serp, gsc: c.gsc ? store['gsc:' + p.id] || null : null, gscPages, alerts });
  }
  return backup;
}

// Export tableur : une ligne par relevé de position
function backupToCsv(b) {
  const q = (v) => { const t = String(v == null ? '' : v); return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [['Projet', 'Domaine', 'Liste', 'Mot-clé', 'Page cible', 'Date', 'Heure', 'Position', 'URL classée', 'Profondeur lue', 'Origine']];
  for (const it of b.projects) {
    const p = it.project;
    const lists = new Map((p.lists || []).map((l) => [l.id, l.name]));
    for (const k of p.keywords) {
      for (const c of k.checks || []) {
        const d = new Date(c.t);
        rows.push([p.name, p.domain, lists.get(k.listId) || '', k.text, k.target || '', d.toLocaleDateString('fr-FR'),
          d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
          c.pos || `absent (> ${c.depth || ''})`, c.url || '', c.depth || '', String(c.source || '').startsWith('auto') ? 'programmée' : 'manuelle']);
      }
    }
  }
  return '\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n');
}

function bkDefaultName() {
  return `serposition-${$('bk-format').value === 'csv' ? 'releves' : 'sauvegarde'}-${new Date().toISOString().slice(0, 10)}`;
}

async function bkUpdateSize() {
  const b = await buildBackup();
  const n = b.projects.length;
  const csv = $('bk-format').value === 'csv';
  $('bk-ext').textContent = csv ? '.csv' : '.json';
  const rowsN = b.projects.reduce((t, it) => t + it.project.keywords.reduce((m, k) => m + (k.checks || []).length, 0), 0);
  const size = csv ? backupToCsv(b).length : JSON.stringify(b).length;
  $('bk-size').textContent = n
    ? `${n} projet${n > 1 ? 's' : ''} · ${nf(rowsN)} relevé${rowsN > 1 ? 's' : ''} · environ ${fmtSize(size)}${csv ? ' · le format .csv ne se réimporte pas' : ''}`
    : 'Rien de sélectionné';
  $('bk-download').disabled = !n && !(b.settings && !csv);
}

function renderBackupRows() {
  $('bk-rows').innerHTML = state.projects.map((p) => {
    const checks = p.keywords.reduce((n, k) => n + k.checks.length, 0);
    const box = (w, label) => `<td class="num"><input type="checkbox" data-p="${p.id}" data-w="${w}" checked title="${label}"></td>`;
    const lists = p.lists || [];
    const sel = lists.length
      ? `<select data-p="${p.id}" class="bk-list"><option value="">Toutes</option>${lists.map((l) => `<option value="${l.id}">${escapeHtml(l.name)}</option>`).join('')}<option value="-">Sans liste</option></select>`
      : '<span class="muted small">—</span>';
    return `<tr><td><b>${escapeHtml(p.name)}</b><br><span class="muted small">${escapeHtml(p.domain)} · ${p.keywords.length} mots-clés · ${nf(checks)} relevés</span></td>
      ${box('project', 'Projet, listes et mots-clés')}<td>${sel}</td>${box('history', 'Historique')}${box('serp', 'SERP')}${box('gsc', 'Search Console')}${box('alerts', 'Alertes')}${box('notes', 'Annotations')}</tr>`;
  }).join('') || '<tr><td colspan="8" class="muted">Aucun projet.</td></tr>';
}

function openBackup(tab) {
  bkTab(tab);
  renderBackupRows();
  $('bk-custom').classList.toggle('hidden', document.querySelector('input[name=bk-mode]:checked').value !== 'custom');
  $('bk-filename').value = bkDefaultName();
  $('bk-error').textContent = '';
  $('bk-ok').textContent = '';
  openModal('backup');
  if (tab === 'export') bkUpdateSize();
}
$('backup-btn').addEventListener('click', () => openBackup('export'));
$('restore-btn').addEventListener('click', () => openBackup('import'));
$('backup-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  bkTab(b.dataset.tab);
  if (b.dataset.tab === 'export') bkUpdateSize();
});
document.querySelectorAll('input[name=bk-mode]').forEach((r) => r.addEventListener('change', () => {
  $('bk-custom').classList.toggle('hidden', r.value !== 'custom' || !r.checked);
  bkUpdateSize();
}));
$('bk-rows').addEventListener('change', (e) => {
  const cb = e.target;
  if (!cb.dataset.p) return;
  const row = (w) => document.querySelector(`#bk-rows input[data-p="${cb.dataset.p}"][data-w="${w}"]`);
  // Sans le projet, rien d'autre n'a de sens ; cocher un détail recoche le projet
  if (cb.dataset.w === 'project') BK_PARTS.slice(1).forEach((w) => { row(w).checked = cb.checked; });
  else if (cb.dataset.w && cb.checked) row('project').checked = true;
  bkUpdateSize();
});
document.querySelectorAll('[data-bk-all]').forEach((btn) => btn.addEventListener('click', () => {
  const on = btn.dataset.bkAll === '1';
  document.querySelectorAll('#bk-rows input[type=checkbox]').forEach((cb) => { cb.checked = on; });
  bkUpdateSize();
}));
$('bk-settings').addEventListener('change', bkUpdateSize);
$('bk-period').addEventListener('change', bkUpdateSize);
$('bk-format').addEventListener('change', () => {
  const v = $('bk-filename').value.trim();
  if (!v || /^serposition-(sauvegarde|releves)-\d{4}-\d{2}-\d{2}$/.test(v)) $('bk-filename').value = bkDefaultName();
  bkUpdateSize();
});
$('bk-download').addEventListener('click', async () => {
  const backup = await buildBackup();
  const csv = $('bk-format').value === 'csv';
  const name = ($('bk-filename').value.trim().replace(/\.(json|csv)$/i, '').replace(/[\\/:*?"<>|]+/g, '-') || bkDefaultName()) + (csv ? '.csv' : '.json');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(csv ? new Blob([backupToCsv(backup)], { type: 'text/csv;charset=utf-8' }) : new Blob([JSON.stringify(backup)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function bkSyncMerge() {
  const any = [...document.querySelectorAll('#bk-import-rows select')].some((s) => s.value.startsWith('merge'));
  $('bk-merge-opts').classList.toggle('hidden', !any);
}

$('bk-choose').addEventListener('click', () => { $('bk-file').value = ''; $('bk-file').click(); });
$('bk-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('bk-error').textContent = '';
  $('bk-ok').textContent = '';
  $('bk-preview').classList.add('hidden');
  $('bk-file-name').textContent = file.name;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'position-google-backup' || !Array.isArray(data.projects)) throw new Error('ce fichier n’est pas une sauvegarde SerPosition');
    backupFile = data;
  } catch (err) {
    backupFile = null;
    $('bk-error').textContent = /\.csv$/i.test(file.name)
      ? 'Un fichier .csv de relevés ne se réimporte pas ici : choisissez une sauvegarde .json. Pour des mots-clés en CSV, utilisez « Importer » dans la liste des mots-clés du projet.'
      : 'Fichier illisible : ' + err.message + '.';
    return;
  }
  const d = backupFile;
  $('bk-meta').textContent = `Sauvegarde du ${fmtDate(new Date(d.exportedAt).getTime())} (version ${d.appVersion}) · ${d.projects.length} projet${d.projects.length > 1 ? 's' : ''}${d.period ? ` · historique depuis le ${fmtDate(new Date(d.period).getTime())}` : ''}${d.settings ? ' · réglages Search Console inclus' : ''}.`;
  $('bk-import-rows').innerHTML = d.projects.map((it) => {
    const p = it.project;
    const checks = p.keywords.reduce((n, k) => n + (k.checks || []).length, 0);
    const serp = Object.values(it.serp || {}).reduce((n, l) => n + l.length, 0);
    const exists = state.projects.find((x) => x.id === p.id);
    const sameDomain = !exists && state.projects.find((x) => x.domain === p.domain);
    let opts;
    if (exists) {
      opts = `<option value="merge">Fusionner avec « ${escapeHtml(exists.name)} »</option><option value="replace">Remplacer « ${escapeHtml(exists.name)} »</option><option value="copy">Ajouter en copie</option>`;
    } else if (sameDomain) {
      opts = `<option value="merge:${sameDomain.id}">Fusionner avec « ${escapeHtml(sameDomain.name)} » (même domaine)</option><option value="copy">Ajouter comme nouveau projet</option>`;
    } else {
      opts = '<option value="copy">Ajouter</option>';
    }
    const others = state.projects.filter((x) => x !== exists && x !== sameDomain);
    if (others.length) opts += `<optgroup label="Fusionner avec un autre projet">${others.map((x) => `<option value="merge:${x.id}">${escapeHtml(x.name)}</option>`).join('')}</optgroup>`;
    return `<tr><td><b>${escapeHtml(p.name)}</b><br><span class="muted small">${escapeHtml(p.domain)}</span></td>
      <td class="small">${p.keywords.length} mots-clés · ${(p.lists || []).length} listes<br>${nf(checks)} relevés · ${nf(serp)} SERP${it.gsc ? ' · Search Console' : ''}${(it.alerts || []).length ? ` · ${nf(it.alerts.length)} alertes` : ''}${(p.notes || []).length ? ` · ${p.notes.length} annotations` : ''}</td>
      <td><select data-bk="${p.id}">${opts}<option value="skip">Ne pas importer</option></select></td></tr>`;
  }).join('');
  $('bk-i-settings').closest('label').classList.toggle('hidden', !d.settings);
  bkSyncMerge();
  $('bk-preview').classList.remove('hidden');
});
$('bk-import-rows').addEventListener('change', bkSyncMerge);

$('bk-restore').addEventListener('click', async () => {
  if (!backupFile) return;
  const projects = {};
  document.querySelectorAll('#bk-import-rows select').forEach((s) => { projects[s.dataset.bk] = s.value; });
  const n = Object.values(projects).filter((v) => v !== 'skip').length;
  const replacing = Object.values(projects).filter((v) => v === 'replace').length;
  if (!n && !(backupFile.settings && $('bk-i-settings').checked)) { $('bk-error').textContent = 'Rien à importer.'; return; }
  if (replacing && !confirm(`${replacing} projet${replacing > 1 ? 's' : ''} existant${replacing > 1 ? 's' : ''} ser${replacing > 1 ? 'ont' : 'a'} remplacé${replacing > 1 ? 's' : ''} par la version du fichier (son historique actuel sera remplacé). Continuer ?`)) return;
  $('bk-error').textContent = '';
  const btn = $('bk-restore');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Import en cours…';
  try {
    const r = await op('importBackup', {
      backup: backupFile,
      choices: {
        projects, history: $('bk-i-history').checked, serp: $('bk-i-serp').checked, gsc: $('bk-i-gsc').checked,
        alerts: $('bk-i-alerts').checked, notes: $('bk-i-notes').checked, settings: $('bk-i-settings').checked,
        prefer: document.querySelector('input[name=bk-prefer]:checked').value, projectSettings: $('bk-i-psettings').checked
      }
    });
    state.serp = {};
    state.gsc = {}; state.gscIdx = {}; state.gscAgg = {};
    const parts = [];
    if (r.merged) parts.push(`${r.merged} projet${r.merged > 1 ? 's' : ''} fusionné${r.merged > 1 ? 's' : ''}`);
    if (r.replaced) parts.push(`${r.replaced} projet${r.replaced > 1 ? 's' : ''} remplacé${r.replaced > 1 ? 's' : ''}`);
    if (r.copied) parts.push(`${r.copied} projet${r.copied > 1 ? 's' : ''} ajouté${r.copied > 1 ? 's' : ''}`);
    if (r.lists) parts.push(`${r.lists} liste${r.lists > 1 ? 's' : ''} ajoutée${r.lists > 1 ? 's' : ''}`);
    const pl = (n, one, many) => `${nf(n)} ${n > 1 ? many : one}`;
    parts.push(r.merged ? pl(r.keywords, 'mot-clé ajouté', 'mots-clés ajoutés') : pl(r.keywords, 'mot-clé', 'mots-clés'),
      pl(r.checks, 'relevé', 'relevés'), `${nf(r.serp)} SERP`);
    if (r.gsc) parts.push(`${r.gsc} liaison${r.gsc > 1 ? 's' : ''} Search Console`);
    if (r.settings) parts.push('réglages Search Console');
    $('bk-ok').textContent = '✓ Import terminé : ' + parts.join(' · ') + '.';
    // Si le formulaire « Nouveau projet » était ouvert (première installation), on affiche les projets importés
    if (state.view === 'form' && (r.replaced || r.copied || r.merged)) { state.view = 'project'; state.selected = null; }
    state.hist = {};
    await load();
  } catch (err) {
    $('bk-error').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

// ---------- Export CSV ----------

$('export-btn').addEventListener('click', async () => {
  const p = currentProject();
  if (!p) return;
  const pgStore = await chrome.storage.local.get(visibleKeywords(p).map((k) => 'gscpg:' + k.id));
  const mainPage = (k) => {
    const d = pgStore['gscpg:' + k.id];
    if (!d || !d.rows) return '';
    const agg = new Map();
    for (const r of d.rows) agg.set(r[1], (agg.get(r[1]) || 0) + r[3]);
    return [...agg.entries()].sort((a, b) => b[1] - a[1]).map(([page]) => page)[0] || '';
  };
  const scope = filterName(p);
  const listName = (k) => (listsOf(p).find((l) => l.id === k.listId) || {}).name || '';
  const head = ['projet', 'liste', 'domaine', 'mot_cle', 'page_cible', 'date', 'heure', 'position', 'resultats_lus', 'page_classee', 'page_cible_ok', 'pays', 'source',
    'gsc_clics', 'gsc_impressions', 'gsc_ctr', 'gsc_position', 'gsc_requetes', 'gsc_periode', 'gsc_page_principale'];
  const gd = state.gsc[p.id];
  const gscCols = (k) => {
    const g = gscOf(p, k);
    if (!g) return ['', '', '', '', '', '', ''];
    return [g.clicks, g.impressions, g.impressions ? (g.ctr * 100).toFixed(2).replace('.', ',') : '', g.position ? g.position.toFixed(1).replace('.', ',') : '', g.queries.length, gd ? `${gd.startDate} → ${gd.endDate}` : '', mainPage(k)];
  };
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [];
  for (const k of visibleKeywords(p)) {
    for (const c of k.checks) {
      const [day, time] = fmtDate(c.t).split(' ');
      const ok = k.target && c.url ? (PG.sameUrl(k.target, c.url) ? 'oui' : 'non') : '';
      lines.push([p.name, listName(k), p.domain, k.text, k.target || '', day, time, c.pos ?? '', c.depth ?? '', c.url ?? '', ok, c.country || p.country, c.source || '', ...gscCols(k)]
        .map(cell).join(';'));
    }
    if (!k.checks.length) lines.push([p.name, listName(k), p.domain, k.text, k.target || '', '', '', '', '', '', '', p.country, '', ...gscCols(k)].map(cell).join(';'));
  }
  const csv = '\ufeff' + [head.join(';'), ...lines].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const slug = scope ? '-' + scope.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '';
  a.download = `positions-${p.domain}${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Démarrage ----------

chrome.storage.onChanged.addListener((changes, area) => {
  let dirty = false;
  if (area === 'local') {
    let histChanged = false;
    for (const key of Object.keys(changes)) {
      if (!key.startsWith('h:')) continue;
      if (changes[key].newValue === undefined) delete state.hist[key.slice(2)];
      else state.hist[key.slice(2)] = changes[key].newValue;
      histChanged = true;
    }
    if (changes.projects) {
      const next = changes.projects.newValue || [];
      ensureHist(next).then((loaded) => { if (loaded) { mergeHist(state.projects); if (state.view !== 'form') render(); } });
      state.projects = mergeHist(next);
      if (!currentProject()) state.selected = state.projects[0] ? state.projects[0].id : null;
      dirty = true;
    } else if (histChanged) {
      mergeHist(state.projects);
      dirty = true;
    }
  }
  if (area === 'local' && changes.queue) { state.queue = changes.queue.newValue || []; dirty = true; }
  if (area === 'session' && changes.run) { state.run = changes.run.newValue || null; dirty = true; }
  if (area === 'local' && changes.gscConfig) { state.gscConfig = changes.gscConfig.newValue || null; renderGscSettings(); }
  if (area === 'local') {
    for (const key of Object.keys(changes)) {
      if (key.startsWith('gscpg:')) {
        const id = key.slice(6);
        state.gscKwPages[id] = changes[key].newValue || false;
        if (state.drawerKw === id) dirty = true;
        continue;
      }
      if (key.startsWith('gsc:')) {
        setGsc(key.slice(4), changes[key].newValue || null);
        if (currentProject() && currentProject().id === key.slice(4)) dirty = true;
        continue;
      }
      if (key.startsWith('alerts:')) {
        state.alerts[key.slice(7)] = changes[key].newValue || [];
        if (currentProject() && currentProject().id === key.slice(7)) dirty = true;
        continue;
      }
      if (!key.startsWith('serp:')) continue;
      const id = key.slice(5);
      if (state.serp[id]) state.serp[id] = changes[key].newValue || [];
      if (state.drawerKw === id) dirty = true;
      if (state.machine && state.machine.kwId === id) renderMachine();
    }
  }
  if (dirty) { if (state.view !== 'form') render(); else renderSidebar(); }
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const p = currentProject();
    if (!p || state.view === 'form') return;
    const view = { ...p, keywords: visibleKeywords(p) };
    renderTrend(view);
    renderInsights(p, view);
  }, 150);
});

// Rafraîchit « prochaine vérification » et le résumé à chaque minute
setInterval(() => { if (state.view !== 'form' && !document.querySelector('.kw-edit-input')) render(); }, 60000);

// Démarrage une fois tous les scripts de la page chargés (insights.js complète app.js)
document.addEventListener('DOMContentLoaded', async () => {
  $('version').textContent = 'version ' + chrome.runtime.getManifest().version;
  $('copy-year').textContent = new Date().getFullYear();
  $('country-select').innerHTML = Object.entries(PG.ENGINES)
    .map(([code, e]) => `<option value="${code}">${e.label} (${e.host})</option>`).join('');
  $('days').innerHTML = PG.DAYS.map((x) =>
    `<label class="day"><input type="checkbox" name="day" value="${x.d}"><span>${x.short}</span></label>`).join('');
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab) chrome.storage.session.set({ uiTabId: tab.id });
  } catch (e) { /* ignoré */ }
  await load();
  if (!state.projects.length) openForm('create');
});
