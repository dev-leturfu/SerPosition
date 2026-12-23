// SerPosition – moteur
// Stocke les projets et mots-clés, lance les vérifications (à la demande ou
// programmées) : un onglet Google en arrière-plan cherche chaque mot-clé l'un après l'autre.
importScripts('common.js', 'gsc.js');

const PAGE_TIMEOUT_MS = 25000;        // délai max pour lire une page de résultats
const MAX_CHECKS = 400;               // relevés gardés par mot-clé
const MAX_SNAPSHOTS = 400;            // SERP enregistrées par mot-clé
const SERP_MAX_DEPTH = 50;            // résultats gardés par SERP
const DEPTHS = [10, 15, 20, 30, 50];  // profondeurs de suivi proposées
const MAX_ERRORS_IN_A_ROW = 3;        // au-delà, la vérification s'arrête
const MANUAL_DEDUP_MS = 30 * 60 * 1000;
const CATCH_UP_MS = 20 * 60 * 60 * 1000; // un créneau manqué est rattrapé pendant 20 h

// ---------- Stockage (toutes les écritures passent par une file) ----------

let writeQueue = Promise.resolve();
function serial(fn) {
  const p = writeQueue.then(fn);
  writeQueue = p.catch(() => {});
  return p;
}

// Les projets (réglages, listes, mots-clés) sont dans la clé « projects » ; l'historique des relevés
// de chaque mot-clé est rangé à part (clé h:<id du mot-clé>) : un relevé n'écrit que son mot-clé.
// En mémoire, chaque mot-clé garde son tableau k.checks comme avant.
const histKey = (kwId) => `h:${kwId}`;
let projCache = null;          // projets complets gardés en mémoire par le moteur
const written = new Map();     // dernière valeur écrite (ou lue) par clé, en JSON

async function loadProjects() {
  const { projects = [] } = await chrome.storage.local.get('projects');
  const keys = projects.flatMap((p) => p.keywords.map((k) => histKey(k.id)));
  const hist = keys.length ? await chrome.storage.local.get(keys) : {};
  written.clear();
  for (const p of projects) {
    for (const k of p.keywords) {
      const h = hist[histKey(k.id)];
      if (Array.isArray(h)) {
        k.checks = h;
        written.set(histKey(k.id), JSON.stringify(h));
      } else if (!Array.isArray(k.checks)) {
        k.checks = [];
      } // sinon : ancien format (historique dans « projects »), séparé à la prochaine écriture
    }
  }
  return projects;
}

async function getProjects() {
  if (!projCache) projCache = await loadProjects();
  return structuredClone(projCache);
}

async function setProjects(projects) {
  const meta = projects.map((p) => ({ ...p, keywords: p.keywords.map(({ checks, ...k }) => k) }));
  const writes = {};
  const metaJson = JSON.stringify(meta);
  if (written.get('projects') !== metaJson) { writes.projects = meta; written.set('projects', metaJson); }
  const live = new Set();
  for (const p of projects) {
    for (const k of p.keywords) {
      const key = histKey(k.id);
      live.add(key);
      const checks = k.checks || [];
      const json = JSON.stringify(checks);
      if (written.get(key) !== json) { writes[key] = checks; written.set(key, json); }
    }
  }
  const gone = [...written.keys()].filter((key) => key.startsWith('h:') && !live.has(key));
  projCache = structuredClone(projects);
  if (Object.keys(writes).length) await chrome.storage.local.set(writes);
  if (gone.length) {
    gone.forEach((key) => written.delete(key));
    await chrome.storage.local.remove(gone);
  }
}

// Une écriture venue d'ailleurs (restauration à la main, autre version) : on relit tout
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !projCache) return;
  for (const [key, ch] of Object.entries(changes)) {
    if (key !== 'projects' && !key.startsWith('h:')) continue;
    const json = ch.newValue === undefined ? undefined : JSON.stringify(ch.newValue);
    if (written.get(key) === json) continue; // notre propre écriture
    projCache = null;
    return;
  }
});

function findProject(projects, id) {
  const p = projects.find((x) => x.id === id);
  if (!p) throw new Error('Projet introuvable');
  return p;
}

function cleanSchedule(f) {
  const days = [...new Set((Array.isArray(f.days) ? f.days : []).map(Number).filter((d) => d >= 0 && d <= 6))];
  const time = PG.parseTime(f.time) ? f.time.padStart(5, '0') : '08:00';
  const enabled = !!f.scheduleEnabled;
  if (enabled && !days.length) throw new Error('Choisissez au moins un jour pour la vérification automatique');
  return { enabled, days, time };
}

function cleanProjectFields(f) {
  const domain = PG.normalizeDomain(f.domain);
  if (!domain || !domain.includes('.')) throw new Error('Domaine invalide (ex. monsite.fr)');
  const country = PG.ENGINES[f.country] ? f.country : 'fr';
  // Profondeur suivie (top 10, 15, 20, 30 ou 50) ; les pages Google à lire s'en déduisent
  let depth = parseInt(f.depth, 10);
  if (!DEPTHS.includes(depth)) depth = Math.min(50, Math.max(10, (parseInt(f.pages, 10) || 2) * 10));
  if (!DEPTHS.includes(depth)) depth = 50;
  const pages = Math.ceil(depth / 10);
  const delay = Math.min(30, Math.max(2, parseInt(f.delay, 10) || 5));
  const name = String(f.name || '').trim() || domain;
  // Pages toujours lues en entier, même quand le site est trouvé (suivi des concurrents)
  let serpPages = f.serpPages !== undefined ? parseInt(f.serpPages, 10) || 0 : (f.fullSerp ? pages : 0);
  serpPages = Math.min(pages, Math.max(0, serpPages));
  const competitors = PG.cleanDomains(f.competitors, domain);
  return { name, domain, country, depth, pages, delay, serpPages, schedule: cleanSchedule(f), competitors, alerts: alertsOf(f), pace: paceOf(f) };
}

// Réglages des alertes (valeurs par défaut pour les anciens projets)
function alertsOf(p) {
  const a = (p && p.alerts) || {};
  const drop = parseInt(a.drop, 10);
  return {
    drop: [0, 3, 5, 10].includes(drop) ? drop : 5,
    top10: a.top10 !== false,
    target: a.target !== false,
    notify: ['auto', 'all', 'none'].includes(a.notify) ? a.notify : 'auto',
    sound: a.sound !== false
  };
}

// Rythme anti-captcha : pauses aléatoires et grandes pauses régulières
function paceOf(p) {
  const c = (p && p.pace) || {};
  const every = parseInt(c.every, 10), pause = parseInt(c.pause, 10);
  const retryDelay = parseInt(c.retryDelay, 10), retryTries = parseInt(c.retryTries, 10);
  return {
    jitter: c.jitter !== false,
    every: every >= 1 && every <= 200 ? every : 0,
    pause: pause >= 1 && pause <= 60 ? pause : 2,
    // En cas de captcha : attendre l'utilisateur, ou réessayer seul plus tard
    onCaptcha: c.onCaptcha === 'retry' ? 'retry' : 'wait',
    retryDelay: retryDelay >= 5 && retryDelay <= 240 ? retryDelay : 45,
    retryTries: retryTries >= 1 && retryTries <= 10 ? retryTries : 3
  };
}

// Alertes d'un nouveau relevé comparé au relevé précédent
function computeAlerts(p, k, prev, cur) {
  const cfg = alertsOf(p);
  const out = [];
  if (!prev) return out;
  const base = { t: cur.t, kwId: k.id, kw: k.text, from: prev.pos || null, to: cur.pos || null, url: cur.url || null };
  if (prev.pos) {
    if (cfg.top10 && prev.pos <= 10 && (!cur.pos || cur.pos > 10)) out.push({ ...base, type: 'top10out' });
    else if (cfg.drop && !cur.pos) out.push({ ...base, type: 'lost' });
    else if (cfg.drop && cur.pos - prev.pos >= cfg.drop) out.push({ ...base, type: 'drop' });
  }
  if (cfg.top10 && cur.pos && cur.pos <= 10 && (!prev.pos || prev.pos > 10)) out.push({ ...base, type: 'top10in' });
  if (cfg.target && k.target && cur.url && !PG.sameUrl(k.target, cur.url) && (!prev.url || PG.sameUrl(prev.url, k.target))) {
    out.push({ ...base, type: 'target', target: k.target });
  }
  return out;
}

const MAX_ALERTS = 300;
async function saveAlerts(projectId, list) {
  if (!list.length) return;
  const key = 'alerts:' + projectId;
  const { [key]: old = [] } = await chrome.storage.local.get(key);
  await chrome.storage.local.set({ [key]: [...old, ...list].slice(-MAX_ALERTS) });
}

// Positions des concurrents et pages en double recalculées depuis les SERP enregistrées
async function enrichFromSerp(p, keepMissing = false) {
  const keys = p.keywords.map((k) => serpKey(k.id));
  const store = keys.length ? await chrome.storage.local.get(keys) : {};
  const comps = p.competitors || [];
  for (const k of p.keywords) {
    const byDay = new Map((store[serpKey(k.id)] || []).map((x) => [localDay(x.t), x]));
    for (const c of k.checks) {
      const snap = byDay.get(localDay(c.t));
      if (!snap) { if (!keepMissing) delete c.cp; continue; }
      if (comps.length) c.cp = PG.competitorPositions(snap.r, comps); else delete c.cp;
      const alt = PG.ownExtra(snap.r, p.domain, c.url);
      if (alt.length) c.alt = alt; else delete c.alt;
    }
  }
}

function cleanTarget(target, domain) {
  let t = String(target || '').trim();
  if (!t) return '';
  if (t.startsWith('/')) t = `https://${domain}${t}`;
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t;
  try {
    const u = new URL(t);
    if (!PG.hostMatches(u.hostname, domain)) throw new Error();
    return u.href;
  } catch (e) {
    throw new Error(`L’URL cible doit être une page de ${domain}`);
  }
}

// Un seul relevé par mot-clé et par jour : un nouveau scan le même jour remplace le précédent
function localDay(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function keepLastPerDay(list) {
  const out = [];
  for (const item of list) {
    if (out.length && localDay(out[out.length - 1].t) === localDay(item.t)) out[out.length - 1] = item;
    else out.push(item);
  }
  return out;
}

// Les SERP enregistrées sont rangées à part (clé serp:<id du mot-clé>) pour garder les projets légers
const serpKey = (kwId) => `serp:${kwId}`;

async function appendSerp(kwId, t, depth, urls) {
  const key = serpKey(kwId);
  const { [key]: list = [] } = await chrome.storage.local.get(key);
  if (list.length && localDay(list[list.length - 1].t) === localDay(t)) list.pop(); // même jour : remplacée
  list.push({ t, d: depth, r: urls.slice(0, SERP_MAX_DEPTH) });
  if (list.length > MAX_SNAPSHOTS) list.splice(0, list.length - MAX_SNAPSHOTS);
  await chrome.storage.local.set({ [key]: list });
}

// Supprime les SERP enregistrées (et, sauf purge, les URL Search Console) de ces mots-clés
async function removeSerp(ids, withGscPages = true) {
  if (!ids.length) return;
  const keys = ids.map(serpKey);
  if (withGscPages) keys.push(...ids.map((id) => 'gscpg:' + id));
  await chrome.storage.local.remove(keys);
}

const ops = {
  async createProject(f) {
    const projects = await getProjects();
    const fields = cleanProjectFields(f);
    const project = {
      id: PG.uid(), ...fields, lists: [], keywords: [], createdAt: Date.now(),
      lastSlot: PG.lastSlot(fields.schedule) || 0
    };
    projects.push(project);
    await setProjects(projects);
    return project;
  },

  async updateProject({ id, ...f }) {
    const projects = await getProjects();
    const p = findProject(projects, id);
    const fields = cleanProjectFields(f);
    const scheduleChanged = JSON.stringify(p.schedule || {}) !== JSON.stringify(fields.schedule);
    const competitorsChanged = JSON.stringify(p.competitors || []) !== JSON.stringify(fields.competitors) || p.domain !== fields.domain;
    Object.assign(p, fields);
    if (competitorsChanged) await enrichFromSerp(p);
    // Un créneau déjà passé au moment du réglage ne déclenche pas de vérification immédiate
    if (scheduleChanged) p.lastSlot = PG.lastSlot(fields.schedule) || 0;
    await setProjects(projects);
    return p;
  },

  async deleteProject({ id }) {
    const all = await getProjects();
    const gone = all.find((p) => p.id === id);
    await setProjects(all.filter((p) => p.id !== id));
    if (gone) await removeSerp(gone.keywords.map((k) => k.id));
    await chrome.storage.local.remove(['gsc:' + id, 'alerts:' + id]);
    return true;
  },

  // Efface relevés et SERP du projet ; garde mots-clés, pages cibles et réglages
  async purgeHistory({ projectId }) {
    if (run && (run.status === 'running' || run.status === 'blocked') && run.projectId === projectId) {
      throw new Error('Arrêtez d’abord la vérification en cours sur ce projet');
    }
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    let removed = 0;
    for (const k of p.keywords) { removed += k.checks.length; k.checks = []; }
    // Le résumé du dernier scan de ce projet n'a plus lieu d'être
    const { run: last } = await chrome.storage.session.get('run');
    if (last && last.projectId === projectId) { await chrome.storage.session.remove('run'); run = null; }
    await setProjects(projects);
    await removeSerp(p.keywords.map((k) => k.id), false);
    await chrome.storage.local.remove('alerts:' + projectId);
    return removed;
  },

  // ----- Annotations (repères datés sur les graphiques) -----
  async addNote({ projectId, t, text, kwId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const label = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const time = Number(t);
    if (!label) throw new Error('Écrivez le texte de l’annotation');
    if (!time || Number.isNaN(time)) throw new Error('Date invalide');
    if (kwId && !p.keywords.some((k) => k.id === kwId)) throw new Error('Mot-clé introuvable');
    const note = { id: PG.uid(), t: time, text: label, kwId: kwId || null };
    p.notes = [...(p.notes || []), note].sort((a, b) => a.t - b.t);
    await setProjects(projects);
    return note;
  },

  async deleteNote({ projectId, noteId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    p.notes = (p.notes || []).filter((n) => n.id !== noteId);
    await setProjects(projects);
    return true;
  },

  async clearAlerts({ projectId }) {
    await chrome.storage.local.remove('alerts:' + projectId);
    return true;
  },

  // ----- Listes de mots-clés (répertoires) -----
  async createList({ projectId, name }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Donnez un nom à la liste');
    p.lists = p.lists || [];
    if (p.lists.some((l) => l.name.toLowerCase() === clean.toLowerCase())) throw new Error('Une liste porte déjà ce nom');
    const list = { id: PG.uid(), name: clean };
    p.lists.push(list);
    await setProjects(projects);
    return list;
  },

  async renameList({ projectId, listId, name }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Donnez un nom à la liste');
    const l = (p.lists || []).find((x) => x.id === listId);
    if (!l) throw new Error('Liste introuvable');
    if (p.lists.some((x) => x.id !== listId && x.name.toLowerCase() === clean.toLowerCase())) throw new Error('Une liste porte déjà ce nom');
    l.name = clean;
    await setProjects(projects);
    return l;
  },

  // Supprime la liste ; ses mots-clés passent dans « Sans liste »
  async deleteList({ projectId, listId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    p.lists = (p.lists || []).filter((l) => l.id !== listId);
    for (const k of p.keywords) if (k.listId === listId) k.listId = null;
    await setProjects(projects);
    return true;
  },

  async moveKeywords({ projectId, keywordIds, listId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    if (listId && !(p.lists || []).some((l) => l.id === listId)) throw new Error('Liste introuvable');
    const ids = new Set(keywordIds);
    let n = 0;
    for (const k of p.keywords) if (ids.has(k.id)) { k.listId = listId || null; n++; }
    await setProjects(projects);
    return n;
  },

  async deleteKeywords({ projectId, keywordIds }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const ids = new Set(keywordIds);
    p.keywords = p.keywords.filter((k) => !ids.has(k.id));
    if (p.notes) p.notes = p.notes.filter((n) => !n.kwId || !ids.has(n.kwId));
    await setProjects(projects);
    await removeSerp([...ids]);
    return ids.size;
  },

  // Import en lot : rows = [{ list, text, target }] ; listes créées au besoin
  async importKeywords({ projectId, rows, defaultListId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    p.lists = p.lists || [];
    const res = { added: 0, moved: 0, targets: 0, skipped: 0, badTargets: 0, listsCreated: 0 };
    const listByName = new Map(p.lists.map((l) => [l.name.toLowerCase(), l]));
    const fallback = defaultListId && p.lists.some((l) => l.id === defaultListId) ? defaultListId : null;
    const byKey = new Map(p.keywords.map((k) => [PG.normalizeKeyword(k.text), k]));
    for (const row of rows || []) {
      const text = String(row.text || '').trim().replace(/\s+/g, ' ');
      const key = PG.normalizeKeyword(text);
      if (!key) { res.skipped++; continue; }
      let listId = fallback;
      const listName = String(row.list || '').trim();
      if (listName) {
        let l = listByName.get(listName.toLowerCase());
        if (!l) {
          l = { id: PG.uid(), name: listName };
          p.lists.push(l);
          listByName.set(listName.toLowerCase(), l);
          res.listsCreated++;
        }
        listId = l.id;
      }
      let target = '';
      if (row.target) {
        try { target = cleanTarget(row.target, p.domain); } catch (e) { res.badTargets++; }
      }
      const existing = byKey.get(key);
      if (existing) {
        let touched = false;
        if (listName && existing.listId !== listId) { existing.listId = listId; res.moved++; touched = true; }
        if (target && existing.target !== target) { existing.target = target; res.targets++; touched = true; }
        if (!touched) res.skipped++;
        continue;
      }
      const k = { id: PG.uid(), text, target, listId: listId || null, checks: [] };
      p.keywords.push(k);
      byKey.set(key, k);
      res.added++;
      if (target) res.targets++;
    }
    await setProjects(projects);
    return res;
  },

  async addKeywords({ projectId, texts, listId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    if (listId && !(p.lists || []).some((l) => l.id === listId)) listId = null;
    const existing = new Set(p.keywords.map((k) => PG.normalizeKeyword(k.text)));
    let added = 0;
    for (const raw of texts) {
      const text = String(raw || '').trim().replace(/\s+/g, ' ');
      const key = PG.normalizeKeyword(text);
      if (!key || existing.has(key)) continue;
      existing.add(key);
      p.keywords.push({ id: PG.uid(), text, target: '', listId: listId || null, checks: [] });
      added++;
    }
    await setProjects(projects);
    return added;
  },

  async editKeyword({ projectId, keywordId, text }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const k = p.keywords.find((x) => x.id === keywordId);
    if (!k) throw new Error('Mot-clé introuvable');
    const clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Le mot-clé est vide');
    const key = PG.normalizeKeyword(clean);
    if (p.keywords.some((x) => x.id !== keywordId && PG.normalizeKeyword(x.text) === key)) {
      throw new Error('Ce mot-clé existe déjà dans le projet');
    }
    const changed = PG.normalizeKeyword(k.text) !== key;
    if (changed) k.checks = []; // autre requête : anciennes positions effacées
    k.text = clean;
    await setProjects(projects);
    if (changed) await removeSerp([k.id]);
    return k;
  },

  async setKeywordTarget({ projectId, keywordId, target }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const k = p.keywords.find((x) => x.id === keywordId);
    if (!k) throw new Error('Mot-clé introuvable');
    k.target = cleanTarget(target, p.domain);
    await setProjects(projects);
    return k.target;
  },

  async deleteKeyword({ projectId, keywordId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    p.keywords = p.keywords.filter((k) => k.id !== keywordId);
    if (p.notes) p.notes = p.notes.filter((n) => n.kwId !== keywordId);
    await setProjects(projects);
    await removeSerp([keywordId]);
    return true;
  },

  // Retourne le relevé précédent (pour calculer les hausses et baisses)
  async recordCheck({ projectId, keywordId, check }) {
    const projects = await getProjects();
    const p = projects.find((x) => x.id === projectId);
    const k = p && p.keywords.find((x) => x.id === keywordId);
    if (!k) return null;
    const { serp, features, ...rest } = check;
    const lastCheck = k.checks[k.checks.length - 1];
    if (lastCheck && localDay(lastCheck.t) === localDay(rest.t)) k.checks.pop(); // même jour : remplacé
    const prev = k.checks.length ? k.checks[k.checks.length - 1] : null;     // relevé du jour précédent
    if (serp && serp.length) {
      rest.snap = Math.min(serp.length, SERP_MAX_DEPTH);
      if (p.competitors && p.competitors.length) rest.cp = PG.competitorPositions(serp, p.competitors);
      const alt = PG.ownExtra(serp, p.domain, rest.url);
      if (alt.length) rest.alt = alt;
    }
    const flags = PG.featureFlags(features, p.domain);
    if (flags) rest.f = flags;
    k.checks.push(rest);
    if (k.checks.length > MAX_CHECKS) k.checks.splice(0, k.checks.length - MAX_CHECKS);
    await setProjects(projects);
    if (serp && serp.length) await appendSerp(keywordId, rest.t, rest.depth, serp);
    return { prev: prev ? { pos: prev.pos, url: prev.url } : null, alerts: computeAlerts(p, k, prev, rest) };
  },

  async markSlot({ projectId, slot }) {
    const projects = await getProjects();
    const p = projects.find((x) => x.id === projectId);
    if (!p || (p.lastSlot || 0) >= slot) return false;
    p.lastSlot = slot;
    await setProjects(projects);
    return true;
  }
};

// Fusionne un projet du fichier dans un projet existant : listes et mots-clés manquants ajoutés,
// historique complété jour par jour (prefer = 'mine' garde vos relevés, 'file' prend ceux du fichier).
async function mergeProject(tgt, src, item, choices, res, writes) {
  const preferFile = choices.prefer === 'file';
  const listMap = new Map();
  tgt.lists = tgt.lists || [];
  for (const l of src.lists || []) {
    let t = tgt.lists.find((x) => x.name.trim().toLowerCase() === l.name.trim().toLowerCase());
    if (!t) { t = { id: PG.uid(), name: l.name }; tgt.lists.push(t); res.lists++; }
    listMap.set(l.id, t.id);
  }
  const kwMap = new Map();
  for (const k of src.keywords) {
    const key = PG.normalizeKeyword(k.text);
    let t = tgt.keywords.find((x) => PG.normalizeKeyword(x.text) === key);
    if (!t) {
      t = { ...k, id: PG.uid(), listId: k.listId ? listMap.get(k.listId) || null : null, checks: [] };
      tgt.keywords.push(t);
      res.keywords++;
    } else if (!t.target && k.target) t.target = k.target;
    kwMap.set(k.id, t.id);
    if (choices.history && (k.checks || []).length) {
      const byDay = new Map((t.checks || []).map((c) => [localDay(c.t), c]));
      for (const c of k.checks) {
        const d = localDay(c.t);
        if (!byDay.has(d) || preferFile) { byDay.set(d, c); res.checks++; }
      }
      t.checks = [...byDay.values()].sort((a, b) => a.t - b.t).slice(-MAX_CHECKS);
    }
  }
  if (choices.serp) {
    for (const [oldId, list] of Object.entries(item.serp || {})) {
      const newId = kwMap.get(oldId);
      if (!newId || !Array.isArray(list)) continue;
      const key = serpKey(newId);
      const { [key]: mine = [] } = writes[key] ? { [key]: writes[key] } : await chrome.storage.local.get(key);
      const byDay = new Map(mine.map((x) => [localDay(x.t), x]));
      for (const x of list) { const d = localDay(x.t); if (!byDay.has(d) || preferFile) { byDay.set(d, x); res.serp++; } }
      writes[key] = [...byDay.values()].sort((a, b) => a.t - b.t).slice(-MAX_SNAPSHOTS);
    }
  }
  if (choices.alerts && Array.isArray(item.alerts) && item.alerts.length) {
    const key = 'alerts:' + tgt.id;
    const { [key]: mine = [] } = await chrome.storage.local.get(key);
    const seen = new Set(mine.map((a) => `${a.t}|${a.kw}|${a.type}`));
    const extra = item.alerts.filter((a) => !seen.has(`${a.t}|${a.kw}|${a.type}`)).map((a) => ({ ...a, kwId: kwMap.get(a.kwId) || a.kwId }));
    writes[key] = [...mine, ...extra].sort((a, b) => a.t - b.t).slice(-MAX_ALERTS);
  }
  if (choices.notes && (src.notes || []).length) {
    const seen = new Set((tgt.notes || []).map((n) => `${localDay(n.t)}|${n.text}`));
    const extra = src.notes.filter((n) => !seen.has(`${localDay(n.t)}|${n.text}`)).map((n) => ({ ...n, id: PG.uid(), kwId: n.kwId ? kwMap.get(n.kwId) || null : null }));
    tgt.notes = [...(tgt.notes || []), ...extra].sort((a, b) => a.t - b.t);
  }
  if (choices.gsc && item.gsc) {
    const key = 'gsc:' + tgt.id;
    const { [key]: mine } = await chrome.storage.local.get(key);
    if (!mine || preferFile) { writes[key] = item.gsc; res.gsc++; }
    if (src.gsc && (!tgt.gsc || preferFile)) tgt.gsc = src.gsc;
    for (const [oldId, data] of Object.entries(item.gscPages || {})) {
      const newId = kwMap.get(oldId);
      if (newId && data) writes['gscpg:' + newId] = data;
    }
  }
  if (choices.projectSettings) {
    for (const f of ['country', 'depth', 'pages', 'delay', 'serpPages', 'schedule', 'competitors', 'alerts', 'pace']) {
      if (src[f] !== undefined) tgt[f] = JSON.parse(JSON.stringify(src[f]));
    }
    tgt.alerts = alertsOf(tgt);
    tgt.pace = paceOf(tgt);
  }
}

// Restaure une sauvegarde. choices : { projects: { [idDansLeFichier]: 'merge[:idCible]' | 'replace' | 'copy' | 'skip' },
// history, serp, gsc, alerts, notes, settings, projectSettings : booléens ; prefer : 'mine' | 'file' }
ops.importBackup = async ({ backup, choices }) => {
  if (!backup || backup.format !== 'position-google-backup') throw new Error('Ce fichier n’est pas une sauvegarde SerPosition.');
  choices = { alerts: true, notes: true, ...choices };
  const projects = await getProjects();
  const res = { replaced: 0, copied: 0, merged: 0, lists: 0, keywords: 0, checks: 0, serp: 0, gsc: 0, settings: false };
  const writes = {};
  const removals = [];
  const merged = [];
  for (const item of backup.projects || []) {
    const mode = (choices.projects || {})[item.project.id] || 'skip';
    if (mode === 'skip') continue;
    const src = JSON.parse(JSON.stringify(item.project));
    if (!choices.history) for (const k of src.keywords) k.checks = [];
    if (mode === 'merge' || mode.startsWith('merge:')) {
      const tgt = projects.find((p) => p.id === (mode === 'merge' ? src.id : mode.slice(6)));
      if (!tgt) continue;
      await mergeProject(tgt, src, item, choices, res, writes);
      merged.push(tgt);
      res.merged++;
      continue;
    }
    if (!choices.notes) delete src.notes;
    let project = src;
    let kwMap = new Map(src.keywords.map((k) => [k.id, k.id]));
    const existingIdx = projects.findIndex((p) => p.id === src.id);
    if (mode === 'copy' || (mode === 'replace' && existingIdx < 0 && projects.some((p) => p.id === src.id))) {
      // Nouveaux identifiants pour ne rien écraser
      const listMap = new Map((src.lists || []).map((l) => [l.id, PG.uid()]));
      kwMap = new Map(src.keywords.map((k) => [k.id, PG.uid()]));
      project = {
        ...src,
        id: PG.uid(),
        name: projects.some((p) => p.name === src.name) ? `${src.name} (copie)` : src.name,
        lists: (src.lists || []).map((l) => ({ ...l, id: listMap.get(l.id) })),
        keywords: src.keywords.map((k) => ({ ...k, id: kwMap.get(k.id), listId: k.listId ? listMap.get(k.listId) || null : null }))
      };
      projects.push(project);
      res.copied++;
    } else if (existingIdx >= 0) {
      const old = projects[existingIdx];
      for (const k of old.keywords) removals.push(serpKey(k.id), 'gscpg:' + k.id);
      removals.push('gsc:' + old.id);
      if (choices.alerts) removals.push('alerts:' + old.id);
      if (!choices.notes && old.notes) project.notes = old.notes;
      projects[existingIdx] = project;
      res.replaced++;
    } else {
      projects.push(project);
      res.copied++;
    }
    // Ne pas relancer tout de suite un créneau déjà passé
    if (project.schedule) project.lastSlot = Math.max(project.lastSlot || 0, PG.lastSlot(project.schedule) || 0);
    res.keywords += project.keywords.length;
    res.checks += project.keywords.reduce((n, k) => n + k.checks.length, 0);
    if (choices.serp) {
      for (const [oldId, list] of Object.entries(item.serp || {})) {
        const newId = kwMap.get(oldId);
        if (newId && Array.isArray(list)) { writes[serpKey(newId)] = list; res.serp += list.length; }
      }
    }
    if (choices.gsc && item.gsc) { writes['gsc:' + project.id] = item.gsc; res.gsc++; }
    if (choices.alerts && Array.isArray(item.alerts) && item.alerts.length) {
      writes['alerts:' + project.id] = item.alerts.map((a) => ({ ...a, kwId: kwMap.get(a.kwId) || a.kwId }));
    }
    if (project.notes) {
      const ids = new Set(project.keywords.map((k) => k.id));
      project.notes = project.notes.map((n) => ({ ...n, kwId: n.kwId ? kwMap.get(n.kwId) || (ids.has(n.kwId) ? n.kwId : null) : null }));
    }
    if (choices.gsc) {
      for (const [oldId, data] of Object.entries(item.gscPages || {})) {
        const newId = kwMap.get(oldId);
        if (newId && data) writes['gscpg:' + newId] = data;
      }
    }
    if (!choices.gsc) delete project.gsc;
  }
  const keep = new Set(Object.keys(writes));
  const toRemove = removals.filter((k) => !keep.has(k));
  if (toRemove.length) await chrome.storage.local.remove(toRemove);
  for (const [k, v] of Object.entries(writes)) await chrome.storage.local.set({ [k]: v });
  // Projets fusionnés : positions des concurrents et pages en double recalculées depuis les SERP réunies
  if (choices.serp) for (const p of merged) await enrichFromSerp(p, true);
  await setProjects(projects);
  if (choices.settings && backup.settings && backup.settings.gscConfig) {
    const cfg = await gscConfig();
    const inc = backup.settings.gscConfig;
    cfg.clientId = cfg.clientId || inc.clientId || '';
    if (inc.clientId && choices.settingsOverwrite) cfg.clientId = inc.clientId;
    cfg.accounts = [...new Set([...(cfg.accounts || []), ...(inc.accounts || [])])];
    await saveGscConfig(cfg);
    res.settings = true;
  }
  return res;
};

const SCHEDULE_OPS = new Set(['createProject', 'updateProject', 'deleteProject', 'importBackup']);

// ---------- File d'attente des vérifications ----------

async function getQueue() {
  const { queue = [] } = await chrome.storage.local.get('queue');
  return queue;
}

async function setQueue(queue) {
  await chrome.storage.local.set({ queue });
}

async function requestRun(req, uiTabId) {
  await restoreRun();
  if (isActive()) {
    const q = await getQueue();
    if (run.projectId !== req.projectId && !q.some((x) => x.projectId === req.projectId)) {
      q.push({ projectId: req.projectId, keywordIds: req.keywordIds || null, trigger: req.trigger || 'manuel', uiTabId });
      await setQueue(q);
      return { queued: true };
    }
    throw new Error('Une vérification de ce projet est déjà en cours ou prévue');
  }
  await startRun(req, uiTabId);
  return { started: true };
}

async function startNextQueued() {
  await restoreRun();
  if (isActive()) return;
  const q = await getQueue();
  while (q.length) {
    const item = q.shift();
    await setQueue(q);
    try {
      await startRun(item, item.uiTabId);
      return;
    } catch (e) {
      console.warn('[SerPosition]', e.message);
    }
  }
}

// ---------- Vérification ----------

let run = null;
let pageTimer = null;
let delayTimer = null;

async function saveRun() {
  await chrome.storage.session.set({ run });
}

async function restoreRun() {
  if (run) return run;
  const { run: saved } = await chrome.storage.session.get('run');
  if (saved && (saved.status === 'running' || saved.status === 'blocked')) run = saved;
  return run;
}

function isActive() {
  return !!run && (run.status === 'running' || run.status === 'blocked');
}

async function openWorkTab() {
  try {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    return tab.id;
  } catch (e) {
    // Aucune fenêtre ouverte (Chrome tourne en arrière-plan) : petite fenêtre réduite
    const win = await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized' });
    return win.tabs[0].id;
  }
}

async function startRun(req, uiTabId) {
  const projects = await getProjects();
  const p = findProject(projects, req.projectId);
  let items = p.keywords;
  if (req.keywordIds && req.keywordIds.length) items = items.filter((k) => req.keywordIds.includes(k.id));
  if (!items.length) throw new Error('Aucun mot-clé à vérifier');

  run = {
    projectId: p.id,
    projectName: p.name,
    domain: p.domain,
    country: p.country,
    pages: p.pages,
    depth: p.depth || p.pages * 10,
    serpPages: p.serpPages !== undefined ? p.serpPages : (p.fullSerp ? p.pages : 0),
    delayMs: p.delay * 1000,
    trigger: req.trigger || 'manuel',
    items: items.map((k) => ({ id: k.id, text: k.text })),
    index: 0,
    page: 0,
    collected: 0,
    snapshot: [],
    found: null,
    expected: null,
    status: 'running',
    blockedKind: null,
    errorsInARow: 0,
    results: {},
    stats: { up: 0, down: 0, gained: 0, lost: 0, found: 0, urlChanged: 0 },
    alerts: [],
    features: null,
    pace: paceOf(p),
    sinceBreak: 0,
    pausedUntil: null,
    tabId: null,
    uiTabId: uiTabId || null,
    startedAt: Date.now(),
    endedAt: null,
    message: ''
  };
  run.tabId = await openWorkTab();
  await goToCurrent();
}

async function goToCurrent() {
  if (!isActive()) return;
  const item = run.items[run.index];
  const start = run.page * 10;
  run.expected = { q: PG.normalizeKeyword(item.text), start };
  run.status = 'running';
  run.blockedKind = null;
  run.pausedUntil = null;
  run.sinceBreak = (run.sinceBreak || 0) + 1;
  await saveRun();
  try {
    await chrome.tabs.update(run.tabId, { url: PG.searchUrl(run.country, item.text, start) });
  } catch (e) {
    await endRun('stopped', 'L’onglet de recherche a été fermé.');
    return;
  }
  clearTimeout(pageTimer);
  pageTimer = setTimeout(onPageTimeout, PAGE_TIMEOUT_MS);
}

function scheduleNext() {
  clearTimeout(delayTimer);
  const pace = run.pace || {};
  if (pace.every && run.sinceBreak >= pace.every) {
    // Grande pause : l'alarme survit à la mise en veille du moteur
    run.sinceBreak = 0;
    run.pausedUntil = Date.now() + Math.round(pace.pause * 60000 * (0.8 + Math.random() * 0.4));
    saveRun().then(() => chrome.alarms.create('run-resume', { when: run.pausedUntil })).catch(console.error);
    return;
  }
  const factor = pace.jitter === false ? 1 : 0.7 + Math.random() * 1.1; // pause aléatoire : 70 % à 180 %
  delayTimer = setTimeout(() => goToCurrent().catch(console.error), Math.round(run.delayMs * factor));
}

async function resumeAfterPause() {
  if (!(await restoreRun()) || !isActive() || !run.pausedUntil) return;
  run.pausedUntil = null;
  await goToCurrent();
}

async function onRunSerp(msg) {
  if (!run.expected) return;
  if (PG.normalizeKeyword(msg.q) !== run.expected.q || (msg.start || 0) !== run.expected.start) return;
  clearTimeout(pageTimer);
  run.expected = null;
  run.status = 'running';
  run.blockedKind = null;
  run.captchaRetries = 0;
  if (run.pausedUntil) { run.pausedUntil = null; run.retryReason = null; chrome.alarms.clear('run-resume').catch(() => {}); }

  const item = run.items[run.index];
  const results = Array.isArray(msg.results) ? msg.results : [];
  if (run.page === 0) run.features = msg.features || null;

  if (run.page === 0 && !results.length) {
    await finishKeyword(item, { status: 'error', position: null, url: null, depth: 0, note: 'Aucun résultat lu' });
    return;
  }

  // Tous les résultats lus sont gardés (SERP enregistrée), dans l'ordre des positions
  const limit = Math.min(SERP_MAX_DEPTH, run.depth);
  for (const r of results) if (run.snapshot.length < limit) run.snapshot.push(r.url);
  if (!run.found) {
    const idx = results.findIndex((r) => PG.hostMatches(r.host, run.domain));
    // Au-delà de la profondeur suivie (ex. 17e pour un top 15), le site compte comme absent
    if (idx >= 0 && run.collected + idx + 1 <= run.depth) run.found = { position: run.collected + idx + 1, url: results[idx].url };
  }
  run.collected += results.length;

  const morePages = run.page + 1 < run.pages && msg.hasNext && results.length && run.collected < run.depth;
  if (morePages && (!run.found || run.page + 1 < run.serpPages)) {
    run.page++;
    await saveRun();
    scheduleNext();
  } else {
    await finishKeyword(item, {
      status: 'ok', position: run.found ? run.found.position : null, url: run.found ? run.found.url : null,
      depth: Math.min(run.collected, run.depth)
    });
  }
}

async function finishKeyword(item, res) {
  run.results[item.id] = res;
  if (res.status === 'ok') {
    run.errorsInARow = 0;
    const rec = await serial(() => ops.recordCheck({
      projectId: run.projectId,
      keywordId: item.id,
      check: {
        t: Date.now(), pos: res.position, url: res.url, depth: res.depth,
        country: run.country, source: run.trigger === 'auto' ? 'auto' : 'manuel-lot', serp: run.snapshot, features: run.features
      }
    }));
    const prev = rec && rec.prev;
    if (rec && rec.alerts.length) (run.alerts = run.alerts || []).push(...rec.alerts);
    const s = run.stats;
    if (res.position) s.found++;
    if (prev) {
      if (prev.pos && res.position) {
        if (res.position < prev.pos) s.up++;
        else if (res.position > prev.pos) s.down++;
      } else if (!prev.pos && res.position) s.gained++;
      else if (prev.pos && !res.position) s.lost++;
      if (prev.url && res.url && !PG.sameUrl(prev.url, res.url)) s.urlChanged++;
    }
  } else {
    run.errorsInARow++;
  }
  run.index++;
  run.page = 0;
  run.collected = 0;
  run.snapshot = [];
  run.features = null;
  run.found = null;
  if (run.errorsInARow >= MAX_ERRORS_IN_A_ROW) {
    await endRun('error', 'Arrêt après plusieurs pages illisibles d’affilée. Ouvrez une recherche Google pour voir ce qui s’affiche.');
  } else if (run.index >= run.items.length) {
    await endRun('done');
  } else {
    await saveRun();
    scheduleNext();
  }
}

async function onPageTimeout() {
  if (!(await restoreRun()) || run.status !== 'running') return;
  const item = run.items[run.index];
  run.expected = null;
  await finishKeyword(item, { status: 'error', position: null, url: null, depth: 0, note: 'Page non lue (délai dépassé)' });
}

async function onBlocked(kind, sender) {
  clearTimeout(pageTimer);
  clearTimeout(delayTimer);
  const pace = run.pace || {};
  // Option « réessayer plus tard » : on met la vérification de côté, sans rien contourner
  if (kind === 'captcha' && pace.onCaptcha === 'retry' && (run.captchaRetries || 0) < (pace.retryTries || 3)) {
    run.captchaRetries = (run.captchaRetries || 0) + 1;
    run.retryReason = 'captcha';
    run.status = 'running';
    run.blockedKind = null;
    run.pausedUntil = Date.now() + Math.round((pace.retryDelay || 45) * 60000 * (0.8 + Math.random() * 0.4));
    await saveRun();
    await chrome.alarms.create('run-resume', { when: run.pausedUntil });
    const proj = (await getProjects()).find((x) => x.id === run.projectId);
    if (alertsOf(proj).notify !== 'none') {
      const d = new Date(run.pausedUntil);
      notify('retry-' + run.projectId, 'SerPosition : captcha, nouvel essai plus tard',
        `Google demande une vérification (projet ${run.projectName}). Nouvel essai automatique vers ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} (essai ${run.captchaRetries}/${pace.retryTries || 3}). Vous pouvez aussi le résoudre vous-même dans l’onglet Google.`);
    }
    return;
  }
  run.status = 'blocked';
  run.retryReason = null;
  run.pausedUntil = null;
  chrome.alarms.clear('run-resume').catch(() => {});
  run.blockedKind = kind;
  await saveRun();
  try {
    await chrome.tabs.update(run.tabId, { active: true });
    if (sender.tab && sender.tab.windowId !== undefined) {
      await chrome.windows.update(sender.tab.windowId, { focused: true, state: 'normal' });
    }
  } catch (e) { /* onglet fermé */ }
  notify('blocked', 'SerPosition : vérification en pause',
    kind === 'consent'
      ? `Google demande votre choix pour les cookies (projet ${run.projectName}). Faites votre choix dans l’onglet Google.`
      : `Google demande de confirmer que vous n’êtes pas un robot (projet ${run.projectName}). Résolvez la vérification dans l’onglet Google.`);
  const proj = (await getProjects()).find((x) => x.id === run.projectId);
  if (alertsOf(proj).sound) playSound().catch(() => {});
}

// ---------- Alerte sonore (document hors écran : un service worker ne peut pas jouer de son) ----------

async function playSound() {
  if (!chrome.offscreen) return;
  const url = chrome.runtime.getURL('offscreen.html');
  const open = chrome.runtime.getContexts
    ? (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })).length > 0
    : false;
  if (!open) {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Alerte sonore quand Google demande une vérification' });
  }
  await chrome.runtime.sendMessage({ type: 'play-sound', target: 'offscreen' });
  setTimeout(() => chrome.offscreen.closeDocument().catch(() => {}), 4000);
}

async function endRun(status, message) {
  clearTimeout(pageTimer);
  clearTimeout(delayTimer);
  chrome.alarms.clear('run-resume').catch(() => {});
  if (!run) return;
  run.pausedUntil = null;
  const tabId = run.tabId;
  run.status = status;
  run.message = message || '';
  run.expected = null;
  run.endedAt = Date.now();
  await saveRun();
  if (tabId !== null) {
    try { await chrome.tabs.remove(tabId); } catch (e) { /* déjà fermé */ }
  }
  const alerts = run.alerts || [];
  if (alerts.length) await serial(() => saveAlerts(run.projectId, alerts));
  const proj = (await getProjects()).find((x) => x.id === run.projectId);
  const cfg = alertsOf(proj);
  const warn = alerts.filter((a) => a.type !== 'top10in');
  const wantNotify = cfg.notify !== 'none' && (run.trigger === 'auto' || (cfg.notify === 'all' && warn.length));
  if (wantNotify) {
    const s = run.stats;
    const done = Object.keys(run.results).length;
    const parts = [`${done} mot${done > 1 ? 's' : ''}-clé${done > 1 ? 's' : ''} vérifié${done > 1 ? 's' : ''}`];
    if (s.up) parts.push(`${s.up} en hausse`);
    if (s.down) parts.push(`${s.down} en baisse`);
    if (s.gained) parts.push(`${s.gained} nouveau${s.gained > 1 ? 'x' : ''}`);
    if (s.lost) parts.push(`${s.lost} perdu${s.lost > 1 ? 's' : ''}`);
    const out10 = alerts.filter((a) => a.type === 'top10out').length;
    const offTarget = alerts.filter((a) => a.type === 'target').length;
    if (out10) parts.push(`${out10} sortie${out10 > 1 ? 's' : ''} du top 10`);
    if (offTarget) parts.push(`${offTarget} autre page que la cible`);
    if (s.urlChanged) parts.push(`${s.urlChanged} URL changée${s.urlChanged > 1 ? 's' : ''}`);
    const lines = warn.slice(0, 3).map(alertLine);
    if (warn.length > 3) lines.push(`… et ${warn.length - 3} autre${warn.length > 4 ? 's' : ''} alerte${warn.length > 4 ? 's' : ''}`);
    notify('done-' + run.projectId, `SerPosition : ${run.projectName}${warn.length ? ` · ⚠ ${warn.length} alerte${warn.length > 1 ? 's' : ''}` : ''}`,
      (status === 'done' ? '' : (run.message || 'Vérification interrompue.') + ' ') + parts.join(' · ') + (lines.length ? '\n' + lines.join('\n') : ''));
  }
  if (run.trigger === 'auto') {
    // Données Search Console rafraîchies sans fenêtre après une vérification programmée
    const pid = run.projectId;
    getProjects().then((ps) => {
      const p = ps.find((x) => x.id === pid);
      if (p && p.gsc) return gscRefreshProject(pid, false);
      return null;
    }).catch(() => {});
  } else if (run.uiTabId !== null) {
    try { await chrome.tabs.update(run.uiTabId, { active: true }); } catch (e) { /* tableau de bord fermé */ }
  }
  setTimeout(() => startNextQueued().catch(console.error), 1500);
}

// ---------- Notifications ----------

function alertLine(a) {
  const pos = (v) => (v ? `#${v}` : 'absent');
  const kw = `« ${a.kw} »`;
  if (a.type === 'top10out') return `${kw} sort du top 10 (${pos(a.from)} → ${pos(a.to)})`;
  if (a.type === 'lost') return `${kw} n’est plus trouvé (était ${pos(a.from)})`;
  if (a.type === 'drop') return `${kw} perd ${a.to - a.from} places (${pos(a.from)} → ${pos(a.to)})`;
  if (a.type === 'target') return `${kw} : Google classe une autre page que la cible`;
  if (a.type === 'top10in') return `${kw} entre dans le top 10 (${pos(a.from)} → ${pos(a.to)})`;
  return kw;
}

function notify(id, title, message) {
  try {
    chrome.notifications.create(id, {
      type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 1
    }, () => void chrome.runtime.lastError);
  } catch (e) { /* notifications indisponibles */ }
}

if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(async (id) => {
    chrome.notifications.clear(id);
    await restoreRun();
    if (id === 'blocked' && isActive()) {
      try { await chrome.tabs.update(run.tabId, { active: true }); } catch (e) { /* fermé */ }
    } else if (id.startsWith('done-')) {
      await chrome.storage.local.set({ ui: { selected: id.slice(5) } });
      await openDashboard();
    }
  });
}

// ---------- Programmation ----------

async function rescheduleAlarm() {
  const projects = await getProjects();
  const now = Date.now();
  const next = projects.map((p) => PG.nextSlot(p.schedule, now)).filter(Boolean);
  await chrome.alarms.clear('scheduler');
  if (next.length) await chrome.alarms.create('scheduler', { when: Math.min(...next) });
}

// Lance les projets dont un créneau est passé et pas encore traité
async function checkDue() {
  const projects = await getProjects();
  const now = Date.now();
  let queuedAny = false;
  for (const p of projects) {
    const slot = PG.lastSlot(p.schedule, now);
    if (!slot || (p.lastSlot || 0) >= slot || now - slot > CATCH_UP_MS) continue;
    const marked = await serial(() => ops.markSlot({ projectId: p.id, slot }));
    if (!marked || !p.keywords.length) continue;
    const q = await getQueue();
    await restoreRun();
    const already = (isActive() && run.projectId === p.id) || q.some((x) => x.projectId === p.id);
    if (!already) {
      q.push({ projectId: p.id, keywordIds: null, trigger: 'auto', uiTabId: null });
      await setQueue(q);
      queuedAny = true;
    }
  }
  if (queuedAny) await startNextQueued();
}

async function tick() {
  await checkDue();
  await rescheduleAlarm();
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'scheduler') tick().catch(console.error);
  if (alarm.name === 'run-resume') resumeAfterPause().catch(console.error);
});
chrome.runtime.onStartup.addListener(() => {
  // Au démarrage de Chrome, la session est vide : on repart d'une file propre
  setQueue([]).then(tick).catch(console.error);
});

// ---------- Recherches faites à la main ----------

async function onManualSerp(msg) {
  const results = Array.isArray(msg.results) ? msg.results : [];
  if (!results.length) return;
  const q = PG.normalizeKeyword(msg.q);
  await serial(async () => {
    const projects = await getProjects();
    let changed = false;
    const snaps = [];
    const now = Date.now();
    for (const p of projects) {
      if (msg.gl && p.country !== msg.gl) continue;
      const k = p.keywords.find((x) => PG.normalizeKeyword(x.text) === q);
      if (!k) continue;
      const idx = results.findIndex((r) => PG.hostMatches(r.host, p.domain));
      if (idx < 0) continue;
      const pos = (msg.start || 0) + idx + 1;
      const last = k.checks[k.checks.length - 1];
      if (last && last.source === 'manuel' && last.pos === pos && now - last.t < MANUAL_DEDUP_MS) continue;
      if (last && localDay(last.t) === localDay(now)) k.checks.pop(); // même jour : remplacé
      const check = { t: now, pos, url: results[idx].url, depth: (msg.start || 0) + results.length, country: p.country, source: 'manuel' };
      if (!msg.start) {
        const urls = results.map((r) => r.url);
        check.snap = Math.min(results.length, SERP_MAX_DEPTH);
        if (p.competitors && p.competitors.length) check.cp = PG.competitorPositions(urls, p.competitors);
        const alt = PG.ownExtra(urls, p.domain, check.url);
        if (alt.length) check.alt = alt;
        const flags = PG.featureFlags(msg.features, p.domain);
        if (flags) check.f = flags;
        snaps.push([k.id, now, check.depth, urls]);
      }
      k.checks.push(check);
      if (k.checks.length > MAX_CHECKS) k.checks.splice(0, k.checks.length - MAX_CHECKS);
      changed = true;
    }
    if (changed) await setProjects(projects);
    for (const [id, t, d, urls] of snaps) await appendSerp(id, t, d, urls);
  });
}

// ---------- Tableau de bord ----------

async function openDashboard() {
  const { uiTabId } = await chrome.storage.session.get('uiTabId');
  if (uiTabId) {
    try {
      const tab = await chrome.tabs.update(uiTabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    } catch (e) { /* onglet fermé */ }
  }
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
  await chrome.storage.session.set({ uiTabId: tab.id });
}

chrome.action.onClicked.addListener(() => openDashboard().catch(console.error));

// ---------- Messages ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'op': {
        if (!ops[msg.name]) throw new Error('Opération inconnue');
        const result = await serial(() => ops[msg.name](msg.args || {}));
        if (SCHEDULE_OPS.has(msg.name)) await rescheduleAlarm();
        return result;
      }
      case 'gsc': {
        if (!gscOps[msg.name]) throw new Error('Opération inconnue');
        return msg.name === 'gscSetProject'
          ? serial(() => gscOps[msg.name](msg.args || {}))
          : gscOps[msg.name](msg.args || {});
      }
      case 'startRun':
        return requestRun({ projectId: msg.projectId, keywordIds: msg.keywordIds, trigger: 'manuel' }, sender.tab ? sender.tab.id : null);
      case 'stopRun':
        await restoreRun();
        if (isActive()) await endRun('stopped', 'Vérification arrêtée.');
        return true;
      case 'cancelQueued': {
        const q = (await getQueue()).filter((x) => x.projectId !== msg.projectId);
        await setQueue(q);
        return true;
      }
      case 'showRunTab':
        await restoreRun();
        if (isActive()) await chrome.tabs.update(run.tabId, { active: true });
        return true;
      case 'serp': {
        await restoreRun();
        if (isActive() && sender.tab && sender.tab.id === run.tabId) await onRunSerp(msg);
        else await onManualSerp(msg);
        return true;
      }
      case 'test-sound': {
        await playSound();
        return true;
      }
      case 'blocked': {
        await restoreRun();
        if (isActive() && sender.tab && sender.tab.id === run.tabId) await onBlocked(msg.kind, sender);
        return true;
      }
      default:
        return null;
    }
  })().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: err.message || String(err) })
  );
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await restoreRun();
  if (isActive() && tabId === run.tabId) {
    run.tabId = null;
    await endRun('stopped', 'L’onglet de recherche a été fermé.');
  }
});

// ---------- Installation / mise à jour ----------

chrome.runtime.onInstalled.addListener(async () => {
  let { projects, domains, history } = await chrome.storage.local.get(['projects', 'domains', 'history']);
  if (!projects && domains && domains.length) {
    // Version 1 → projets
    const list = domains.map((d) => {
      const domain = PG.normalizeDomain(d);
      const entries = (history || []).filter((e) => e.domain === domain);
      const country = (entries[0] && PG.ENGINES[entries[0].gl]) ? entries[0].gl : 'fr';
      const byKw = new Map();
      for (const e of entries.sort((a, b) => a.updated - b.updated)) {
        if (!byKw.has(e.keyword)) byKw.set(e.keyword, { id: PG.uid(), text: e.keyword, target: '', checks: [] });
        byKw.get(e.keyword).checks.push({ t: e.updated, pos: e.position, url: e.url, depth: e.depth, country: e.gl, source: 'manuel' });
      }
      return {
        id: PG.uid(), name: domain, domain, country, pages: 2, delay: 5,
        schedule: { enabled: false, days: [1, 2, 3, 4, 5], time: '08:00' }, lastSlot: 0,
        keywords: [...byKw.values()], createdAt: Date.now()
      };
    });
    projCache = null;
    await setProjects(list);
  } else if (projects) {
    // Versions 2 et 3 → programmation, URL cible, SERP rangées à part
    // (2.2.1 : l'historique de chaque mot-clé passe dans sa propre clé, fait par setProjects)
    projCache = null;
    const raw = projects;
    projects = await getProjects();
    let changed = raw.some((p) => p.keywords.some((k) => Array.isArray(k.checks)));
    const moved = {};
    for (const p of projects) {
      if (!p.schedule) { p.schedule = { enabled: false, days: [1, 2, 3, 4, 5], time: '08:00' }; p.lastSlot = 0; changed = true; }
      if (p.serpPages === undefined) { p.serpPages = p.fullSerp ? p.pages : 0; delete p.fullSerp; changed = true; }
      for (const k of p.keywords) {
        if (k.target === undefined) { k.target = ''; changed = true; }
        for (const c of k.checks) {
          if (!Array.isArray(c.serp)) continue;
          (moved[k.id] = moved[k.id] || []).push({ t: c.t, d: c.depth, r: c.serp.map((x) => (typeof x === 'string' ? x : x.u)) });
          c.snap = c.serp.length;
          delete c.serp;
          changed = true;
        }
      }
    }
    for (const [id, list] of Object.entries(moved)) {
      const key = serpKey(id);
      const { [key]: existing = [] } = await chrome.storage.local.get(key);
      await chrome.storage.local.set({ [key]: [...list, ...existing].sort((a, b) => a.t - b.t).slice(-MAX_SNAPSHOTS) });
    }
    // Un seul relevé (et une seule SERP) par jour : on garde le dernier de chaque journée
    for (const p of projects) {
      for (const k of p.keywords) {
        const kept = keepLastPerDay([...k.checks].sort((a, b) => a.t - b.t));
        if (kept.length !== k.checks.length) { k.checks = kept; changed = true; }
        const key = serpKey(k.id);
        const { [key]: snaps } = await chrome.storage.local.get(key);
        if (snaps && snaps.length) {
          const keptSnaps = keepLastPerDay([...snaps].sort((a, b) => a.t - b.t));
          if (keptSnaps.length !== snaps.length) await chrome.storage.local.set({ [key]: keptSnaps });
        }
      }
    }
    // Version 2.2 : positions des concurrents et pages en double tirées des SERP déjà enregistrées
    // (2.2.1 : positions des concurrents au format compact, recalculées une fois)
    const { enriched221 } = await chrome.storage.local.get('enriched221');
    if (!enriched221) {
      for (const p of projects) await enrichFromSerp(p);
      changed = true;
      await chrome.storage.local.set({ enriched221: true });
      await chrome.storage.local.remove('enriched22');
    }
    if (changed) await setProjects(projects);
  }
  await rescheduleAlarm();
});
