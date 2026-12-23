'use strict';
// SerPosition – tableau de bord : concurrents, alertes, opportunités Search Console,
// cannibalisation, éléments de la page Google, annotations et rapport.

state.insTab = {};          // onglet « Analyses » affiché, par projet
state.alerts = {};          // alertes chargées, par projet
state.alertsSeen = {};      // dernière consultation des alertes, par projet
state.opp = { tab: 'untracked', filter: '', picked: new Set(), cache: null, msg: '' };
state.noteKw = null;        // mot-clé de l'annotation en cours (null = projet)
state.insLists = null;      // listes analysées, par projet : absent = liste affichée, sinon [id de liste | '-' (sans liste)]
state.insListsOpen = false;

// ---------- Listes analysées (carte « Analyses ») ----------

async function loadInsLists() {
  const { insLists = {} } = await chrome.storage.local.get('insLists');
  state.insLists = insLists;
}

function insListChoice(p) {
  const c = state.insLists && state.insLists[p.id];
  if (!Array.isArray(c)) return null;
  const ids = new Set(listsOf(p).map((l) => l.id));
  const ok = c.filter((x) => x === '-' || ids.has(x));
  return ok.length ? ok : null;
}

function insKeywords(p, view) {
  const c = insListChoice(p);
  if (!c) return view.keywords;
  const ids = new Set(listsOf(p).map((l) => l.id));
  return p.keywords.filter((k) => (k.listId && ids.has(k.listId) ? c.includes(k.listId) : c.includes('-')));
}

function insScopeText(p) {
  const c = insListChoice(p);
  if (!c) return filterName(p) ? `de la liste « ${escapeHtml(filterName(p))} »` : '';
  const names = c.map((x) => (x === '-' ? 'Sans liste' : (listsOf(p).find((l) => l.id === x) || {}).name)).filter(Boolean);
  return `${names.length > 1 ? 'des listes' : 'de la liste'} ${names.map((n) => `« ${escapeHtml(n)} »`).join(', ')}`;
}

function insListPicker(p) {
  const lists = listsOf(p);
  if (!lists.length) return '';
  const c = insListChoice(p);
  const hasLoose = p.keywords.some((k) => !k.listId || !lists.some((l) => l.id === k.listId));
  const label = c
    ? (c.length === 1 ? (c[0] === '-' ? 'Sans liste' : lists.find((l) => l.id === c[0]).name) : `${c.length} listes`)
    : `Liste affichée${filterName(p) ? ` (${filterName(p)})` : ' (toutes)'}`;
  const count = (id) => p.keywords.filter((k) => (id === '-' ? !k.listId || !lists.some((l) => l.id === k.listId) : k.listId === id)).length;
  const box = (id, name) => `<label class="check-line"><input type="checkbox" data-inslist="${id}" ${c && c.includes(id) ? 'checked' : ''}><span>${escapeHtml(name)} <span class="muted">· ${count(id)}</span></span></label>`;
  return `<details class="ins-lists" id="ins-lists" ${state.insListsOpen ? 'open' : ''}>
    <summary>Listes analysées : <b>${escapeHtml(label)}</b></summary>
    <div class="ins-lists-pop">
      <label class="check-line"><input type="radio" name="ins-mode" value="follow" ${c ? '' : 'checked'}><span>Suivre la liste affichée dans le tableau</span></label>
      <label class="check-line"><input type="radio" name="ins-mode" value="pick" ${c ? 'checked' : ''}><span>Choisir une ou plusieurs listes :</span></label>
      <div class="ins-lists-boxes">${lists.map((l) => box(l.id, l.name)).join('')}${hasLoose ? box('-', 'Sans liste') : ''}</div>
      <div class="ins-lists-foot"><button type="button" class="link-btn" data-insall="1">Tout cocher</button> · <button type="button" class="link-btn" data-insall="0">Tout décocher</button></div>
    </div>
  </details>`;
}

function saveInsLists(p, choice) {
  state.insLists = state.insLists || {};
  if (choice && choice.length) state.insLists[p.id] = choice; else delete state.insLists[p.id];
  chrome.storage.local.set({ insLists: state.insLists });
  renderInsights(p, { ...p, keywords: visibleKeywords(p) });
}

function bindInsListPicker(p) {
  const d = $('ins-lists');
  if (!d) return;
  d.addEventListener('toggle', () => { state.insListsOpen = d.open; });
  const boxes = () => [...d.querySelectorAll('[data-inslist]')];
  const picked = () => boxes().filter((b) => b.checked).map((b) => b.dataset.inslist);
  d.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'ins-mode') {
      if (t.value === 'follow') return saveInsLists(p, null);
      // Choisir : part de la liste affichée, sinon de toutes
      const f = currentFilter(p);
      const start = f === 'all' ? boxes().map((b) => b.dataset.inslist) : [f === 'none' ? '-' : f];
      return saveInsLists(p, start);
    }
    if (t.dataset.inslist) saveInsLists(p, picked());
  });
  d.querySelectorAll('[data-insall]').forEach((b) => b.addEventListener('click', () => {
    saveInsLists(p, b.dataset.insall === '1' ? boxes().map((x) => x.dataset.inslist) : null);
  }));
}

const INS_TABS = [
  ['visibility', 'Visibilité'],
  ['alerts', 'Alertes'],
  ['opps', 'Opportunités'],
  ['canni', 'Cannibalisation'],
  ['features', 'Éléments Google']
];

const ALERT_INFO = {
  top10out: { icon: '↓', cls: 'al-bad', label: (a) => `sort du top 10 (${posTxt(a.from)} → ${posTxt(a.to)})` },
  lost: { icon: '✕', cls: 'al-bad', label: (a) => `n’est plus trouvé (était ${posTxt(a.from)})` },
  drop: { icon: '▼', cls: 'al-bad', label: (a) => `perd ${a.to - a.from} places (${posTxt(a.from)} → ${posTxt(a.to)})` },
  target: { icon: '≠', cls: 'al-warn', label: (a) => `Google classe une autre page que la cible : ${escapeHtml(shortUrl(a.url || ''))}` },
  top10in: { icon: '★', cls: 'al-good', label: (a) => `entre dans le top 10 (${posTxt(a.from)} → ${posTxt(a.to)})` }
};

function posTxt(v) { return v ? `#${v}` : 'absent'; }
function competitorsOf(p) { return p.competitors || []; }
function compColor(i) { return PA.COLORS[(i + 1) % PA.COLORS.length]; }
function shortDomain(d) { return d.length > 16 ? d.slice(0, 15) + '…' : d; }

// ---------- Concurrents dans le tableau des mots-clés ----------

function syncCompHeaders(p) {
  document.querySelectorAll('.kw-table th.comp-col').forEach((th) => th.remove());
  const anchor = document.querySelector('.kw-table th.gsc-col');
  competitorsOf(p).forEach((d, i) => {
    const th = document.createElement('th');
    th.className = 'num comp-col';
    th.title = `Position de ${d}`;
    th.innerHTML = `<span class="comp-dot" style="background:${compColor(i)}"></span>${escapeHtml(shortDomain(d))}`;
    anchor.parentNode.insertBefore(th, anchor);
  });
}

function compCells(p, last, prev) {
  return competitorsOf(p).map((d) => {
    if (!last) return '<td class="num comp-col"><span class="muted">–</span></td>';
    const comps = competitorsOf(p);
    const pos = PG.compPos(last, comps, d);
    if (pos === undefined) return '<td class="num comp-col"><span class="muted" title="Pas de SERP enregistrée pour ce relevé">?</span></td>';
    const before = PG.compPos(prev, comps, d);
    let mv = '';
    if (before !== undefined && pos && before && pos !== before) mv = before > pos ? ` <span class="up mini">▲${before - pos}</span>` : ` <span class="down mini">▼${pos - before}</span>`;
    const ahead = pos && (!last.pos || pos < last.pos);
    const badge = pos
      ? `<span class="pos pos-comp ${ahead ? 'pos-ahead' : ''}" title="${escapeHtml(d)} : position ${pos}${ahead ? ' (devant vous)' : ''}">${pos}</span>`
      : `<span class="muted" title="Absent des ${last.snap || '?'} résultats lus">&gt;${last.snap || '?'}</span>`;
    return `<td class="num comp-col">${badge}${mv}</td>`;
  }).join('');
}

// ---------- Carte « Analyses » ----------

async function loadAlerts(pid) {
  const key = 'alerts:' + pid;
  const o = await chrome.storage.local.get([key, 'alertsSeen']);
  state.alerts[pid] = o[key] || [];
  state.alertsSeen = o.alertsSeen || {};
}

function unreadAlerts(p) {
  const seen = state.alertsSeen[p.id] || 0;
  return (state.alerts[p.id] || []).filter((a) => a.type !== 'top10in' && a.t > seen).length;
}

function renderInsights(p, view) {
  if (!(p.id in state.alerts)) {
    state.alerts[p.id] = [];
    loadAlerts(p.id).then(() => { if (currentProject() && currentProject().id === p.id && state.view !== 'form') renderInsights(p, { ...p, keywords: visibleKeywords(p) }); });
  }
  if (!state.insLists) {
    state.insLists = {};
    loadInsLists().then(() => { if (currentProject() && currentProject().id === p.id && state.view !== 'form') renderInsights(p, { ...p, keywords: visibleKeywords(p) }); });
  }
  // Les analyses par mot-clé portent sur les listes choisies (par défaut : la liste affichée)
  view = { ...view, keywords: insKeywords(p, view) };
  const tab = state.insTab[p.id] || 'visibility';
  const unread = unreadAlerts(p);
  const canni = PA.cannibalization(view);
  const badge = { alerts: unread ? `<span class="ins-badge bad">${unread}</span>` : '', canni: canni.length ? `<span class="ins-badge">${canni.length}</span>` : '' };
  $('ins-tabs').innerHTML = INS_TABS.map(([key, label]) =>
    `<button data-ins="${key}" class="${tab === key ? 'active' : ''}">${label}${badge[key] || ''}</button>`).join('');

  const focused = document.activeElement && document.activeElement.id === 'opp-filter';
  const caret = focused ? document.activeElement.selectionStart : null;
  const body = $('ins-body');
  if (tab === 'visibility') renderVisibility(p, view, body);
  else if (tab === 'alerts') renderAlerts(p, body);
  else if (tab === 'opps') renderOpps(p, body);
  else if (tab === 'canni') renderCanni(p, canni, body);
  else renderFeatures(view, body);
  if (['visibility', 'canni', 'features'].includes(tab)) {
    body.insertAdjacentHTML('afterbegin', insListPicker(p));
    bindInsListPicker(p);
  }
  if (focused && $('opp-filter')) { $('opp-filter').focus(); $('opp-filter').setSelectionRange(caret, caret); }

  if (tab === 'alerts' && unread) markAlertsSeen(p);
}

function markAlertsSeen(p) {
  state.alertsSeen[p.id] = Date.now();
  chrome.storage.local.set({ alertsSeen: state.alertsSeen });
  const b = document.querySelector('#ins-tabs [data-ins=alerts] .ins-badge');
  if (b) b.remove();
}

// ----- Visibilité -----

function renderVisibility(p, view, body) {
  const comps = competitorsOf(p);
  const series = PA.visibility(view).slice(-60);
  if (!series.length) {
    body.innerHTML = '<p class="hint">La visibilité apparaîtra après la première vérification.</p>';
    return;
  }
  const hasComp = series.some((d) => comps.some((c) => d.comp[c] !== null));
  const table = PA.competitorTable(view);
  let intro = '';
  if (!comps.length) {
    intro = '<p class="hint">Ajoutez jusqu’à 5 concurrents dans les réglages du projet pour comparer votre visibilité à la leur, historique compris. <button class="link-btn" id="ins-add-comp">Ajouter des concurrents</button></p>';
  } else if (!hasComp) {
    intro = '<p class="hint">Aucune SERP enregistrée ne contient encore ces concurrents : leurs positions apparaîtront après la prochaine vérification.</p>';
  }
  const names = [p.domain, ...comps];
  body.innerHTML = `${intro}
    <div class="legend vis-legend">${names.map((d, i) => `<span class="lg"><i style="background:${PA.COLORS[i % PA.COLORS.length]}"></i>${escapeHtml(d)}${i === 0 ? ' (vous)' : ''}</span>`).join('')}</div>
    <div class="chart-wrap" id="vis-chart"></div>
    <p class="hint small">Visibilité = part des clics estimés selon la position (100 % = tous les mots-clés en 1re position). Calculée sur ${plural(view.keywords.length, 'mot-clé').replace('mot-clés', 'mots-clés')}${insScopeText(p) ? ' ' + insScopeText(p) : ''}.</p>
    <div class="table-scroll"><table class="mini-table vis-table">
      <thead><tr><th>Site</th><th class="num">Visibilité</th><th class="num">Top 3</th><th class="num">Top 10</th><th class="num">Position moyenne</th><th class="num">Devant vous sur</th></tr></thead>
      <tbody>${table.rows.map((r, i) => `<tr class="${r.you ? 'row-you' : ''}">
        <td><span class="comp-dot" style="background:${PA.COLORS[i % PA.COLORS.length]}"></span>${escapeHtml(r.domain)}${r.you ? ' <span class="tag tag-blue">vous</span>' : ''}</td>
        <td class="num"><b>${pf(r.vis)} %</b></td>
        <td class="num">${r.known ? r.top3 : '–'}</td>
        <td class="num">${r.known ? r.top10 : '–'}</td>
        <td class="num">${r.avg ? pf(r.avg) : '–'}</td>
        <td class="num">${r.you ? '' : r.known ? plural(r.ahead, 'mot-clé').replace('mot-clés', 'mots-clés') : '–'}</td>
      </tr>`).join('')}</tbody></table></div>`;
  const add = $('ins-add-comp');
  if (add) add.addEventListener('click', () => { openForm('edit'); $('project-form').competitors.focus(); });
  drawVisibilityChart($('vis-chart'), series, names, noteMarkers(p, null));
}

function drawVisibilityChart(box, data, names, markers = []) {
  const W = Math.max(480, box.clientWidth || 900), H = 230;
  const m = { l: 42, r: 14, t: 16, b: 28 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const val = (d, i) => (i === 0 ? d.you : d.comp[names[i]]);
  const all = data.flatMap((d) => names.map((_, i) => val(d, i))).filter((v) => v !== null && v !== undefined);
  // Graduations rondes : 4 pas de 2,5, 5, 10, 15, 20 ou 25 %
  const top = Math.max(...all, 0);
  const yMax = 4 * ([2.5, 5, 10, 15, 20, 25].find((st) => st * 4 >= top) || 25);
  const t0 = data[0].t, t1 = data[data.length - 1].t;
  const x = (t) => (t1 === t0 ? m.l + pw / 2 : m.l + ((t - t0) / (t1 - t0)) * pw);
  const y = (v) => m.t + ph - (v / yMax) * ph;
  box.innerHTML = '';
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': 'Visibilité comparée dans le temps' }, box);
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i;
    svg('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: i === 0 ? 'axis' : 'grid' }, s);
    svg('text', { x: m.l - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, s).textContent = `${pf(v, v % 1 ? 1 : 0)} %`;
  }
  svg('text', { x: m.l, y: H - 8, class: 'tick' }, s).textContent = fmtDate(t0, false);
  if (t1 !== t0) svg('text', { x: W - m.r, y: H - 8, class: 'tick', 'text-anchor': 'end' }, s).textContent = fmtDate(t1, false);
  for (const mk of markers) {
    const same = data.find((e) => dayKey(e.t) === dayKey(mk.t));
    const mt = same ? same.t : mk.t;
    if (mt < t0 || mt > t1) continue;
    const mx = x(mt);
    svg('line', { x1: mx, x2: mx, y1: m.t - 6, y2: m.t + ph, class: 'marker' }, s);
    svg('text', { x: mx, y: m.t - 6, class: 'marker-label', 'text-anchor': 'middle' }, s).textContent = '✎';
  }
  // Vous en dernier pour rester au premier plan
  const order = names.map((_, i) => i).slice(1).concat(0);
  for (const i of order) {
    const color = PA.COLORS[i % PA.COLORS.length];
    let d = '', pen = false;
    for (const e of data) {
      const v = val(e, i);
      if (v === null || v === undefined) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(e.t).toFixed(1)},${y(v).toFixed(1)} `;
      pen = true;
    }
    if (!d) continue;
    svg('path', { d, fill: 'none', stroke: color, 'stroke-width': i === 0 ? 2.5 : 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, s);
    if (data.length <= 31) {
      for (const e of data) {
        const v = val(e, i);
        if (v !== null && v !== undefined) svg('circle', { cx: x(e.t), cy: y(v), r: 3.5, fill: color, stroke: '#fff', 'stroke-width': 2 }, s);
      }
    }
  }
  const cross = svg('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' }, s);
  const hit = svg('rect', { x: m.l - 10, y: 0, width: pw + 20, height: H, fill: 'transparent' }, s);
  hit.addEventListener('mousemove', (ev) => {
    const r = s.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    let best = data[0];
    for (const e of data) if (Math.abs(x(e.t) - mx) < Math.abs(x(best.t) - mx)) best = e;
    cross.setAttribute('x1', x(best.t)); cross.setAttribute('x2', x(best.t)); cross.setAttribute('visibility', 'visible');
    const lines = names.map((n, i) => ({ n, i, v: val(best, i) })).filter((o) => o.v !== null && o.v !== undefined).sort((a, b) => b.v - a.v);
    showTip(`<b>${fmtDate(best.t, false)}</b>${lines.map((o) =>
      `<span class="tt-row"><i style="background:${PA.COLORS[o.i % PA.COLORS.length]}"></i>${escapeHtml(o.n)} : <b>${pf(o.v)} %</b></span>`).join('')}`, ev.clientX, ev.clientY);
  });
  hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
}

// ----- Alertes -----

function renderAlerts(p, body) {
  const list = [...(state.alerts[p.id] || [])].reverse();
  const cfg = p.alerts || {};
  const settings = `Réglages : perte de ${cfg.drop === 0 ? '– (désactivée)' : `${cfg.drop || 5} places`} · top 10 ${cfg.top10 === false ? 'non' : 'oui'} · page cible ${cfg.target === false ? 'non' : 'oui'}.`;
  if (!list.length) {
    body.innerHTML = `<p class="hint">Aucune alerte pour l’instant. Elles sont créées à chaque vérification, en comparant au relevé précédent. ${settings} <button class="link-btn" id="ins-alert-settings">Modifier</button></p>`;
  } else {
    const seen = state.alertsSeen[p.id] || 0;
    body.innerHTML = `<div class="ins-toolbar"><span class="hint small">${settings} <button class="link-btn" id="ins-alert-settings">Modifier</button></span>
      <button class="btn btn-ghost btn-small" id="ins-clear-alerts">Tout effacer</button></div>
      <ul class="alert-list">${list.slice(0, 150).map((a) => {
        const info = ALERT_INFO[a.type] || { icon: '•', cls: '', label: () => '' };
        const exists = p.keywords.some((k) => k.id === a.kwId);
        return `<li class="${info.cls} ${a.t > seen && a.type !== 'top10in' ? 'al-new' : ''}">
          <span class="al-icon">${info.icon}</span>
          <span class="al-date">${fmtDate(a.t)}</span>
          <span class="al-text">${exists ? `<button class="link-btn kw-link" data-open-kw="${a.kwId}">« ${escapeHtml(a.kw)} »</button>` : `« ${escapeHtml(a.kw)} »`} ${info.label(a)}</span>
        </li>`;
      }).join('')}</ul>`;
  }
  const s = $('ins-alert-settings');
  if (s) s.addEventListener('click', () => { openForm('edit'); $('project-form').alertDrop.focus(); });
  const c = $('ins-clear-alerts');
  if (c) c.addEventListener('click', async () => {
    if (!confirm('Effacer toutes les alertes de ce projet ?')) return;
    await op('clearAlerts', { projectId: p.id });
  });
}

// ----- Opportunités Search Console -----

function oppData(p) {
  const g = state.gsc[p.id];
  if (!g || !g.rows) return null;
  const key = `${p.id}|${g.fetchedAt}|${p.keywords.map((k) => k.text).join('\u0001')}`;
  if (!state.opp.cache || state.opp.cache.key !== key) state.opp.cache = { key, data: PA.opportunities(p, g) };
  return state.opp.cache.data;
}

function renderOpps(p, body) {
  if (!p.gsc) {
    body.innerHTML = '<p class="hint">Reliez la Search Console à ce projet pour voir les requêtes qui vous apportent des impressions sans être suivies, et les « quick wins » (positions 8 à 20). <button class="link-btn" id="ins-gsc">Relier la Search Console</button></p>';
    $('ins-gsc').addEventListener('click', () => openGscProject());
    return;
  }
  const gd = state.gsc[p.id];
  if (gd && (gd.needsAuth || (gd.error && !gd.rows))) {
    body.innerHTML = `<p class="status status-warn">Données Search Console indisponibles : ${escapeHtml(gd.needsAuth ? 'reconnectez le compte Google (carte Search Console ci-dessus).' : gd.error)}</p>`;
    return;
  }
  const data = oppData(p);
  if (!data) {
    body.innerHTML = '<p class="hint">Données Search Console en cours de chargement… (ou cliquez sur « Actualiser » dans la carte Search Console).</p>';
    return;
  }
  const o = state.opp;
  const words = PG.tokens(o.filter);
  const match = (q) => { if (!words.length) return true; const qt = PG.tokens(q); return words.every((w) => qt.some((x) => x.startsWith(w))); };
  const rows = (o.tab === 'untracked' ? data.untracked : data.quick).filter((r) => match(r.q));
  const scope = filterName(p);
  const listId = currentFilter(p);
  for (const q of [...o.picked]) if (!rows.some((r) => r.q === q)) o.picked.delete(q);
  const g = state.gsc[p.id];
  body.innerHTML = `
    <div class="ins-toolbar">
      <div class="seg seg-small" id="opp-tabs">
        <button data-opp="untracked" class="${o.tab === 'untracked' ? 'active' : ''}">Requêtes non suivies (${nf(data.untrackedTotal)})</button>
        <button data-opp="quick" class="${o.tab === 'quick' ? 'active' : ''}">Quick wins : positions 8 à 20 (${nf(data.quickTotal)})</button>
      </div>
      <input type="search" id="opp-filter" placeholder="Filtrer les requêtes" value="${escapeHtml(o.filter)}">
    </div>
    <p class="hint small">${o.tab === 'untracked'
      ? 'Requêtes qui vous apportent des impressions mais que vous ne suivez pas encore (triées par impressions).'
      : 'Requêtes en position moyenne 8 à 20 avec au moins 10 impressions : un petit gain de places peut rapporter beaucoup de clics.'}
      Période Search Console : ${g.startDate ? `${escapeHtml(g.startDate)} → ${escapeHtml(g.endDate)}` : '–'}.</p>
    ${o.msg ? `<p class="form-ok">${escapeHtml(o.msg)}</p>` : ''}
    <div class="bulk-bar ${o.picked.size ? '' : 'hidden'}"><b>${o.picked.size} sélectionnée${o.picked.size > 1 ? 's' : ''}</b>
      <button class="btn btn-primary btn-small" id="opp-follow-picked">Suivre${scope && listId !== 'none' ? ` dans « ${escapeHtml(scope)} »` : ''}</button>
      <button class="link-btn" id="opp-clear">Désélectionner</button></div>
    ${rows.length ? `<div class="table-scroll opp-scroll"><table class="mini-table opp-table">
      <thead><tr><th class="pick-col"><input type="checkbox" id="opp-all" ${rows.slice(0, 100).every((r) => o.picked.has(r.q)) ? 'checked' : ''}></th><th>Requête</th><th class="num">Clics</th><th class="num">Impr.</th><th class="num">Pos. moy.</th><th></th><th></th></tr></thead>
      <tbody>${rows.slice(0, 100).map((r) => `<tr>
        <td class="pick-col">${r.tracked ? '' : `<input type="checkbox" class="opp-pick" data-q="${escapeHtml(r.q)}" ${o.picked.has(r.q) ? 'checked' : ''}>`}</td>
        <td class="opp-q">${escapeHtml(r.q)}</td>
        <td class="num">${nf(r.clicks)}</td>
        <td class="num">${nf(r.impr)}</td>
        <td class="num"><span class="gsc-pos">${pf(r.pos)}</span></td>
        <td class="muted small">${r.tracked ? '<span class="tag tag-ok">suivie</span>' : data.withAssoc(r).assoc ? `associée à « ${escapeHtml(r.assoc)} »` : ''}</td>
        <td class="num">${r.tracked ? '' : `<button class="btn btn-ghost btn-small" data-follow="${escapeHtml(r.q)}">+ Suivre</button>`}</td>
      </tr>`).join('')}</tbody></table></div>
      ${rows.length > 100 ? `<p class="hint small">100 premières sur ${nf(rows.length)} : utilisez le filtre pour affiner.</p>` : ''}`
      : '<p class="hint">Aucune requête ne correspond.</p>'}`;
}

async function followQueries(p, texts) {
  const f = currentFilter(p);
  const added = await op('addKeywords', { projectId: p.id, texts, listId: f === 'all' || f === 'none' ? null : f });
  state.opp.picked.clear();
  state.opp.msg = `✓ ${plural(added, 'mot-clé').replace('mot-clés', 'mots-clés')} ajouté${added > 1 ? 's' : ''} au suivi.`;
  const cur = currentProject();
  if (cur) renderInsights(cur, { ...cur, keywords: visibleKeywords(cur) });
  setTimeout(() => { state.opp.msg = ''; }, 6000);
}

// ----- Cannibalisation -----

function renderCanni(p, list, body) {
  if (!list.length) {
    body.innerHTML = '<p class="hint">Aucune cannibalisation détectée sur les 30 derniers jours : chaque mot-clé est porté par une seule page de votre site.</p>';
    return;
  }
  body.innerHTML = `<p class="hint small">Mots-clés pour lesquels plusieurs pages de ${escapeHtml(p.domain)} se relaient ou apparaissent ensemble dans Google (30 derniers jours). Choisissez une page cible et renforcez-la (liens internes, contenu, redirection de l’autre page).</p>
    <div class="canni-list">${list.map((c) => `<div class="canni-item">
      <div class="canni-head">
        <button class="link-btn kw-link" data-open-kw="${c.k.id}">${escapeHtml(c.k.text)}</button>
        ${c.double ? '<span class="tag tag-warn">2 pages classées en même temps</span>' : ''}
        ${c.switches ? `<span class="tag tag-warn">${c.switches} changement${c.switches > 1 ? 's' : ''} de page</span>` : ''}
        <span class="muted small">${c.checks} relevé${c.checks > 1 ? 's' : ''}</span>
      </div>
      <table class="mini-table"><thead><tr><th>Page</th><th class="num">Page principale</th><th class="num">En double</th><th class="num">Meilleure</th><th>Vue le</th></tr></thead>
      <tbody>${c.pages.map((pg) => `<tr>
        <td class="url-cell"><a href="${escapeHtml(pg.url)}" target="_blank" rel="noopener" title="${escapeHtml(pg.url)}">${escapeHtml(shortUrl(pg.url))}</a>
          ${c.k.target && PG.sameUrl(pg.url, c.k.target) ? '<span class="tag tag-ok">cible</span>' : ''}
          ${c.lastUrl && PG.sameUrl(pg.url, c.lastUrl) ? '<span class="tag tag-blue">actuelle</span>' : ''}</td>
        <td class="num">${pg.main ? `${pg.main} j` : '<span class="muted">–</span>'}</td>
        <td class="num">${pg.extra ? `${pg.extra} j` : '<span class="muted">–</span>'}</td>
        <td class="num">${pg.best ? posBadge(pg.best) : '–'}</td>
        <td class="date-cell">${fmtDate(pg.lastSeen, false)}</td>
      </tr>`).join('')}</tbody></table>
    </div>`).join('')}</div>`;
}

// ----- Éléments de la page Google -----

function featureCell(v) {
  if (v === 2) return '<span class="feat feat-you" title="Votre site y figure">★ vous</span>';
  if (v === 1) return '<span class="feat" title="Présent sur la page">●</span>';
  return '<span class="muted">–</span>';
}

function renderFeatures(view, body) {
  const o = PA.featuresOverview(view);
  if (!o.measured) {
    body.innerHTML = '<p class="hint">Les éléments de la page Google (position 0, « Autres questions », pack local, vidéos, images, « À la une ») sont relevés à chaque vérification à partir de cette version : ils apparaîtront après la prochaine.</p>';
    return;
  }
  body.innerHTML = `<div class="feat-summary">${PG.FEATURES.map((f) => {
    const c = o.counts[f.key];
    return `<div class="feat-card"><div class="feat-n">${c.present}</div><div class="feat-l">${f.label}</div><div class="feat-y ${c.yours ? 'up' : 'muted'}">vous : ${c.yours}</div></div>`;
  }).join('')}</div>
  <p class="hint small">Nombre de mots-clés dont la page 1 affiche chaque élément, et combien vous y figurez (dernier relevé de chaque mot-clé).</p>
  <div class="table-scroll"><table class="mini-table feat-table">
    <thead><tr><th>Mot-clé</th>${PG.FEATURES.map((f) => `<th class="num" title="${escapeHtml(f.long)}">${f.label}</th>`).join('')}<th>Relevé</th></tr></thead>
    <tbody>${o.rows.filter((r) => r.f).map((r) => `<tr>
      <td><button class="link-btn kw-link" data-open-kw="${r.k.id}">${escapeHtml(r.k.text)}</button></td>
      ${PG.FEATURES.map((f) => `<td class="num">${featureCell(r.f[f.key])}</td>`).join('')}
      <td class="date-cell">${fmtDate(r.t, false)}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

$('ins-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ins]');
  const p = currentProject();
  if (!b || !p) return;
  state.insTab[p.id] = b.dataset.ins;
  renderInsights(p, { ...p, keywords: visibleKeywords(p) });
});

$('ins-body').addEventListener('click', async (e) => {
  const p = currentProject();
  if (!p) return;
  const kw = e.target.closest('[data-open-kw]');
  if (kw) { openDrawer(kw.dataset.openKw); return; }
  const t = e.target.closest('[data-opp]');
  if (t) { state.opp.tab = t.dataset.opp; state.opp.picked.clear(); renderInsights(p, { ...p, keywords: visibleKeywords(p) }); return; }
  const fol = e.target.closest('[data-follow]');
  try {
    if (fol) { fol.disabled = true; await followQueries(p, [fol.dataset.follow]); return; }
    if (e.target.id === 'opp-follow-picked') { await followQueries(p, [...state.opp.picked]); return; }
  } catch (err) { alert(err.message); return; }
  if (e.target.id === 'opp-clear') { state.opp.picked.clear(); renderInsights(p, { ...p, keywords: visibleKeywords(p) }); }
});

$('ins-body').addEventListener('change', (e) => {
  const p = currentProject();
  if (!p) return;
  if (e.target.classList.contains('opp-pick')) {
    if (e.target.checked) state.opp.picked.add(e.target.dataset.q); else state.opp.picked.delete(e.target.dataset.q);
    renderInsights(p, { ...p, keywords: visibleKeywords(p) });
  } else if (e.target.id === 'opp-all') {
    document.querySelectorAll('.opp-pick').forEach((cb) => { if (e.target.checked) state.opp.picked.add(cb.dataset.q); else state.opp.picked.delete(cb.dataset.q); });
    renderInsights(p, { ...p, keywords: visibleKeywords(p) });
  }
});

let oppTimer = null;
$('ins-body').addEventListener('input', (e) => {
  if (e.target.id !== 'opp-filter') return;
  state.opp.filter = e.target.value;
  clearTimeout(oppTimer);
  oppTimer = setTimeout(() => { const p = currentProject(); if (p) renderInsights(p, { ...p, keywords: visibleKeywords(p) }); }, 200);
});

// ---------- Détail d'un mot-clé : concurrents, éléments Google, annotations ----------

function renderDrawerExtras(k, p) {
  const comps = competitorsOf(p);
  const since = Date.now() - 30 * DAY;
  const { last, prev } = lastChecks(k);
  if (!comps.length) {
    $('d-comp').innerHTML = '<p class="hint">Aucun concurrent suivi. <button class="link-btn" id="d-add-comp">Ajouter des concurrents</button></p>';
    $('d-add-comp').addEventListener('click', () => { openForm('edit'); $('project-form').competitors.focus(); });
  } else {
    const rows = [{ d: p.domain, you: true, i: 0 }, ...comps.map((d, i) => ({ d, i: i + 1 }))].map((r) => {
      const get = (c) => (!c ? undefined : r.you ? c.pos : PG.compPos(c, comps, r.d));
      const cur = get(last), before = get(prev);
      const best = k.checks.filter((c) => c.t >= since).map(get).filter((v) => v).reduce((a, b) => Math.min(a, b), Infinity);
      let mv = '<span class="muted">–</span>';
      if (cur !== undefined && before !== undefined) mv = evolution({ pos: cur }, { pos: before });
      return `<tr class="${r.you ? 'row-you' : ''}">
        <td><span class="comp-dot" style="background:${PA.COLORS[r.i % PA.COLORS.length]}"></span>${escapeHtml(r.d)}${r.you ? ' <span class="tag tag-blue">vous</span>' : ''}</td>
        <td class="num">${cur === undefined ? '<span class="muted">?</span>' : posBadge(cur, r.you ? last.depth : last.snap)}</td>
        <td class="num">${mv}</td>
        <td class="num">${best === Infinity ? '<span class="muted">–</span>' : posBadge(best)}</td>
      </tr>`;
    });
    $('d-comp').innerHTML = `<table class="mini-table"><thead><tr><th>Site</th><th class="num">Position</th><th class="num">Évolution</th><th class="num">Meilleure (30 j)</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      ${last && !last.cp ? '<p class="hint small">Le dernier relevé n’a pas de SERP enregistrée : positions des concurrents inconnues.</p>' : ''}`;
  }

  const fc = [...k.checks].reverse().find((c) => c.f);
  $('d-feat').innerHTML = fc
    ? `<div class="feat-chips">${PG.FEATURES.filter((f) => fc.f[f.key]).map((f) =>
        `<span class="tag ${fc.f[f.key] === 2 ? 'tag-ok' : ''}" title="${escapeHtml(f.long)}">${fc.f[f.key] === 2 ? '★ ' : ''}${f.label}${fc.f[f.key] === 2 ? ' (vous)' : ''}</span>`).join(' ') || '<span class="muted">Aucun élément particulier : 10 liens bleus.</span>'}</div>
       <p class="hint small">Relevé du ${fmtDate(fc.t)}.</p>`
    : '<p class="hint">Relevés à chaque vérification à partir de cette version.</p>';

  const notes = (p.notes || []).filter((n) => !n.kwId || n.kwId === k.id).slice().reverse();
  $('d-notes').innerHTML = notes.length
    ? `<ul class="note-list">${notes.map((n) => `<li><span class="note-date">${fmtDate(n.t, false)}</span> ${escapeHtml(n.text)}
        ${n.kwId ? '' : '<span class="tag">projet</span>'}<button class="icon-btn note-del" data-note="${n.id}" title="Supprimer">✕</button></li>`).join('')}</ul>`
    : '<p class="hint">Placez un repère daté (refonte, mise à jour Google…) : il s’affiche sur les graphiques.</p>';
}

// ---------- Annotations ----------

function noteMarkers(p, kwId) {
  return (p.notes || []).filter((n) => !n.kwId || n.kwId === kwId).map((n) => ({ t: n.t, label: '✎', text: n.text }));
}

function renderTrendNotes(p) {
  const notes = (p.notes || []).filter((n) => !n.kwId).slice(-12).reverse();
  $('trend-notes').innerHTML = notes.map((n) =>
    `<span class="note-chip">✎ ${fmtDate(n.t, false).slice(0, 5)} · ${escapeHtml(n.text)}<button class="note-del" data-note="${n.id}" title="Supprimer l’annotation">✕</button></span>`).join('');
}

function openNoteModal(kwId) {
  state.noteKw = kwId || null;
  const f = $('note-form');
  f.reset();
  const d = new Date();
  f.date.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  f.scope.value = kwId ? 'kw' : 'project';
  $('note-scope-line').classList.toggle('hidden', !kwId);
  $('note-error').textContent = '';
  openModal('note-modal');
  f.text.focus();
}

$('add-note-btn').addEventListener('click', () => openNoteModal(null));
$('d-add-note').addEventListener('click', () => openNoteModal(state.drawerKw));
$('note-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const [y, mo, d] = f.date.value.split('-').map(Number);
  try {
    await op('addNote', {
      projectId: state.selected, t: new Date(y, mo - 1, d, 12).getTime(), text: f.text.value,
      kwId: state.noteKw && f.scope.value === 'kw' ? state.noteKw : null
    });
    closeModal('note-modal');
  } catch (err) {
    $('note-error').textContent = err.message;
  }
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('.note-del');
  if (!b) return;
  if (!confirm('Supprimer cette annotation ?')) return;
  await op('deleteNote', { projectId: state.selected, noteId: b.dataset.note });
});

// ---------- Rapport ----------

$('report-btn').addEventListener('click', () => {
  const p = currentProject();
  if (p) chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?p=${encodeURIComponent(p.id)}`) });
});

// Fermer le choix des listes en cliquant ailleurs
document.addEventListener('click', (e) => {
  const d = document.getElementById('ins-lists');
  if (d && d.open && !d.contains(e.target)) { d.open = false; state.insListsOpen = false; }
});
