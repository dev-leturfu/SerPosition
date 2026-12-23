// Tests 2.4 : rythme réglable, « réessayer plus tard » en cas de captcha, alerte sonore, import par fusion.
const fs = require('fs'), vm = require('vm'), path = require('path');
const DIR = process.argv[2] || path.join(__dirname, '..', 'extension');
const changeListeners = [];
function makeArea(area) {
  const data = {};
  const emit = (changes) => { if (Object.keys(changes).length) changeListeners.forEach((f) => f(JSON.parse(JSON.stringify(changes)), area)); };
  return {
    data,
    async get(keys) {
      const ks = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(data);
      const out = {}; for (const k of ks) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k])); return out;
    },
    async set(obj) { const ch = {}; for (const [k, v] of Object.entries(obj)) { ch[k] = { oldValue: data[k], newValue: v }; data[k] = JSON.parse(JSON.stringify(v)); } emit(ch); },
    async remove(keys) { const ch = {}; for (const k of [].concat(keys)) if (k in data) { ch[k] = { oldValue: data[k] }; delete data[k]; } emit(ch); }
  };
}
const local = makeArea('local'), session = makeArea('session');
// Historique par mot-clé (clé h:<id>) : lecture et écriture « comme avant » pour les tests
async function getMerged() {
  const { projects } = await local.get('projects');
  if (!projects) return { projects };
  for (const p of projects) for (const k of p.keywords) {
    const h = local.data['h:' + k.id];
    if (Array.isArray(h)) k.checks = JSON.parse(JSON.stringify(h)); else if (!k.checks) k.checks = [];
  }
  return { projects };
}
async function setMerged(projects, extra = {}) {
  const out = { ...extra, projects: projects.map((p) => ({ ...p, keywords: p.keywords.map(({ checks, ...k }) => k) })) };
  for (const p of projects) for (const k of p.keywords) out['h:' + k.id] = k.checks || [];
  await local.set(out);
}

const L = { msg: [], removed: [], installed: [], startup: [], alarm: [], notifClick: [], clicked: [] };
const log = [], alarms = {}, notifs = [];
let nextTab = 10;
const tabs = { 99: { id: 99 } };
let SERP = {};
let FEAT = {};
const BLOCKS = {};
const sounds = [], offscreen = [];
const H = (n, p) => Array.from({ length: n }, (_, i) => ({ host: `${p}${i}.com`, url: `https://${p}${i}.com/` }));
function google(tabId, url) {
  const u = new URL(url); const q = u.searchParams.get('q'); const start = +(u.searchParams.get('start') || 0);
  log.push(`GET ${q} ${start}`);
  if (BLOCKS[q] > 0) { BLOCKS[q]--; setTimeout(() => emit({ type: 'blocked', kind: 'captcha' }, { tab: { id: tabId, windowId: 1 } }), 3); return; }
  setTimeout(() => {
    const pages = SERP[q] || [[]];
    const page = pages[start / 10] || [];
    emit({ type: 'serp', q, start, gl: 'fr', results: page, features: start === 0 ? FEAT[q] || {} : null, hasNext: start / 10 + 1 < pages.length }, { tab: { id: tabId, windowId: 1 } });
  }, 3);
}
function emit(msg, sender) { return new Promise((r) => L.msg.forEach((f) => f(msg, sender || {}, r))); }
const chrome = {
  storage: { local, session, onChanged: { addListener: (f) => changeListeners.push(f) } },
  tabs: {
    async create(o) { const id = nextTab++; tabs[id] = { id }; log.push(`tab+ ${id}`); return { id, windowId: 1 }; },
    async update(id, o) { if (!tabs[id]) throw new Error('no tab'); if (o.url) google(id, o.url); return { id, windowId: 1 }; },
    async remove(id) { delete tabs[id]; },
    onRemoved: { addListener: (f) => L.removed.push(f) }
  },
  windows: { async update() {}, async create() { const id = nextTab++; tabs[id] = { id }; return { tabs: [{ id }] }; } },
  alarms: {
    async create(name, o) { alarms[name] = o.when; },
    async clear(name) { delete alarms[name]; },
    onAlarm: { addListener: (f) => L.alarm.push(f) }
  },
  notifications: { create(id, o, cb) { notifs.push({ id, ...o }); cb && cb(); }, clear() {}, onClicked: { addListener: (f) => L.notifClick.push(f) } },
  runtime: {
    lastError: undefined,
    onMessage: { addListener: (f) => L.msg.push(f) },
    onInstalled: { addListener: (f) => L.installed.push(f) },
    onStartup: { addListener: (f) => L.startup.push(f) },
    getURL: (p) => 'ext://' + p,
    async getContexts() { return offscreen.length ? [{ documentUrl: 'ext://offscreen.html' }] : []; },
    async sendMessage(m) { if (m.type === 'play-sound') sounds.push(m); return true; }
  },
  offscreen: {
    async createDocument(o) { offscreen.push(o); },
    async closeDocument() { offscreen.length = 0; }
  },
  action: { onClicked: { addListener: (f) => L.clicked.push(f) } }
};
const ctx = { chrome, console, structuredClone, URL, URLSearchParams, Date, Math, JSON,
  setTimeout: (f, ms) => setTimeout(f, Math.max(1, ms / 100)), clearTimeout,
  importScripts: (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(path.join(DIR, x), 'utf8'), ctx)) };
ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(DIR, 'background.js'), 'utf8'), ctx);
const PG = ctx.PG;
const op = (name, args) => emit({ type: 'op', name, args });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (c, l) => { console.log((c ? '✔ ' : '✘ ') + l); if (!c) fails++; };
async function waitRunEnd() {
  for (let i = 0; i < 600; i++) { const { run } = await session.get('run'); if (run && !['running', 'blocked'].includes(run.status)) return run; await wait(10); }
  return (await session.get('run')).run;
}
async function project(id) { return (await getMerged()).projects.find((p) => p.id === id); }
// Recule d'un jour tous les relevés et SERP (pour simuler un scan la veille)
async function shiftBackOneDay() {
  const { projects } = await getMerged();
  for (const p of projects) for (const k of p.keywords) {
    k.checks.forEach((c) => { c.t -= 86400000; });
    const key = 'serp:' + k.id;
    if (local.data[key]) { const l = local.data[key]; l.forEach((s) => { s.t -= 86400000; }); await local.set({ [key]: l }); }
  }
  await setMerged(projects);
}

const R = (host, path = '/') => ({ host, url: `https://${host}${path}` });
const fill = (arr, n = 10) => { const out = [...arr]; let i = 0; while (out.length < n) out.push(R(`autre${i++}.org`)); return out; };

const DAY = 86400000;
async function runUntilEnd(maxAlarms = 10) {
  const seen = { retries: [], blocked: false };
  for (let i = 0; i < 3000; i++) {
    const r = (await session.get('run')).run;
    if (r && !['running', 'blocked'].includes(r.status)) return { run: r, ...seen };
    if (r && r.status === 'blocked') { seen.blocked = true; return { run: r, ...seen }; }
    if (r && r.pausedUntil && alarms['run-resume']) {
      seen.retries.push({ reason: r.retryReason, n: r.captchaRetries, inMin: (alarms['run-resume'] - Date.now()) / 60000 });
      if (seen.retries.length > maxAlarms) return { run: r, ...seen };
      delete alarms['run-resume'];
      for (const f of L.alarm) f({ name: 'run-resume' });
    }
    await wait(5);
  }
  return { run: (await session.get('run')).run, ...seen };
}

(async () => {
  for (const f of L.installed) await f({ reason: 'install' });
  await wait(30);

  // 1. Réglages : grande pause et captcha personnalisables, valeurs hors bornes ramenées aux valeurs par défaut
  let r = await op('createProject', { name: 'Démo', domain: 'monsite.fr', country: 'fr', depth: 10, delay: 2,
    pace: { jitter: false, every: 150, pause: 45, onCaptcha: 'retry', retryDelay: 30, retryTries: 2 }, alerts: { sound: false } });
  const pid = r.result.id;
  let p = await project(pid);
  check(p.pace.every === 150 && p.pace.pause === 45, `grande pause réglable : toutes les ${p.pace.every} recherches, ${p.pace.pause} min`);
  check(p.pace.onCaptcha === 'retry' && p.pace.retryDelay === 30 && p.pace.retryTries === 2, 'mode « réessayer plus tard » enregistré (30 min, 2 essais)');
  check(p.alerts.sound === false, 'alerte sonore désactivable');
  r = await op('createProject', { name: 'Bornes', domain: 'bornes-exemple.fr', country: 'fr', depth: 10, delay: 2,
    pace: { every: 500, pause: 99, onCaptcha: 'n importe', retryDelay: 1, retryTries: 50 } });
  const p2 = await project(r.result.id);
  check(p2.pace.every === 0 && p2.pace.pause === 2 && p2.pace.onCaptcha === 'wait' && p2.pace.retryDelay === 45 && p2.pace.retryTries === 3 && p2.alerts.sound === true,
    'valeurs invalides ramenées aux valeurs par défaut (son activé par défaut)');
  await op('deleteProject', { id: r.result.id });

  // 2. Captcha deux fois, puis la recherche passe : deux nouveaux essais automatiques, aucune intervention
  await op('addKeywords', { projectId: pid, texts: ['alpha', 'bloque', 'gamma'] });
  SERP.alpha = [fill([R('monsite.fr', '/a')])];
  SERP.bloque = [fill([R('x.fr'), R('monsite.fr', '/b')])];
  SERP.gamma = [fill([R('x.fr'), R('y.fr'), R('monsite.fr', '/g')])];
  BLOCKS.bloque = 2;
  notifs.length = 0;
  await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  let res = await runUntilEnd();
  check(res.retries.length === 2 && res.retries.every((x) => x.reason === 'captcha') && res.retries[1].n === 2,
    `captcha : vérification mise de côté puis relancée seule (${res.retries.length} essais)`);
  check(res.retries.every((x) => x.inMin > 23 && x.inMin < 37), `délai de nouvel essai ≈ 30 min ± 20 % (${res.retries.map((x) => x.inMin.toFixed(0)).join(', ')} min)`);
  check(!res.blocked && res.run.status === 'done', 'aucune mise en pause « en attente de vous »');
  check(res.run.results && Object.values(res.run.results).every((x) => x.status === 'ok'), 'les 3 mots-clés vérifiés');
  p = await project(pid);
  check(p.keywords.find((k) => k.text === 'bloque').checks.slice(-1)[0].pos === 2, 'mot-clé bloqué : position relevée après le nouvel essai');
  check(notifs.filter((n) => n.id.startsWith('retry-')).length === 2 && /nouvel essai/i.test(notifs.find((n) => n.id.startsWith('retry-')).title), 'notification « nouvel essai plus tard » à chaque blocage');
  check(!sounds.length, 'pas de son tant que l’extension se débrouille seule');

  // 3. Essais épuisés : retour au comportement normal (pause, notification, son si activé)
  await op('updateProject', { id: pid, name: p.name, domain: p.domain, country: 'fr', depth: 10, delay: 2,
    pace: { jitter: false, every: 0, pause: 2, onCaptcha: 'retry', retryDelay: 20, retryTries: 1 }, alerts: { sound: true } });
  BLOCKS.bloque = 5;
  notifs.length = 0;
  await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  res = await runUntilEnd();
  check(res.retries.length === 1 && res.blocked && res.run.status === 'blocked', 'après le dernier essai : pause et attente de l’utilisateur');
  check(notifs.some((n) => n.id === 'blocked'), 'notification « vérification en pause »');
  await wait(20);
  check(sounds.length === 1 && offscreen.length <= 1, 'alerte sonore jouée (document hors écran)');
  // La personne résout le captcha : Google renvoie la page attendue
  BLOCKS.bloque = 0;
  const run3 = (await session.get('run')).run;
  await emit({ type: 'serp', q: 'bloque', start: 0, gl: 'fr', results: SERP.bloque[0], features: {}, hasNext: false }, { tab: { id: run3.tabId, windowId: 1 } });
  res = await runUntilEnd();
  check(res.run.status === 'done', 'captcha résolu à la main : la vérification reprend et se termine');

  // 4. Mode « attendre » avec son coupé
  await op('updateProject', { id: pid, name: p.name, domain: p.domain, country: 'fr', depth: 10, delay: 2,
    pace: { jitter: false, every: 0, pause: 2, onCaptcha: 'wait' }, alerts: { sound: false } });
  BLOCKS.alpha = 1;
  sounds.length = 0;
  await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  res = await runUntilEnd();
  check(res.blocked && !res.retries.length, 'mode « me prévenir » : pause immédiate, sans nouvel essai');
  await wait(20);
  check(!sounds.length, 'son désactivé : aucune alerte sonore');
  await emit({ type: 'stopRun' }, { tab: { id: 99 } });
  await wait(30);

  // 5. Import par fusion
  const now = Date.now();
  const base = await project(pid);
  const kw = (t) => base.keywords.find((k) => k.text === t);
  const alphaDays = kw('alpha').checks.length;
  const backup = {
    format: 'position-google-backup', version: 1, appVersion: '2.4.0', exportedAt: new Date().toISOString(),
    projects: [{
      project: {
        ...JSON.parse(JSON.stringify(base)), id: 'autre-pc', name: 'Démo (autre PC)',
        lists: [{ id: 'L1', name: 'Pages produits' }],
        notes: [{ id: 'n1', t: now - 3 * DAY, text: 'Refonte', kwId: 'kA' }],
        keywords: [
          { id: 'kA', text: 'Alpha', listId: null, target: '', checks: [
            { t: now - 3 * DAY, pos: 9, url: 'https://monsite.fr/a', depth: 10 },
            { t: now, pos: 7, url: 'https://monsite.fr/a', depth: 10 }] },
          { id: 'kN', text: 'nouveau mot', listId: 'L1', target: '', checks: [
            { t: now - DAY, pos: 4, url: 'https://monsite.fr/n', depth: 10 }] }
        ]
      },
      serp: { kN: [{ t: now - DAY, d: 10, r: ['https://x.fr/', 'https://monsite.fr/n'] }] },
      gsc: null, gscPages: {},
      alerts: [{ t: now - DAY, kwId: 'kN', type: 'gain', text: 'nouveau mot : entre dans le top 10' }]
    }]
  };
  r = await op('importBackup', { backup, choices: { projects: { 'autre-pc': 'merge:' + pid }, history: true, serp: true, gsc: false, alerts: true, notes: true, prefer: 'mine' } });
  p = await project(pid);
  const pa = p.keywords.find((k) => k.text === 'alpha');
  const pn = p.keywords.find((k) => k.text === 'nouveau mot');
  check(r.ok && r.result.merged === 1 && (await getMerged()).projects.length === 1, 'fusion dans le projet choisi, sans créer de projet');
  check(pa.checks.length === alphaDays + 1, `mot-clé existant (casse différente) : jour manquant ajouté (${alphaDays} → ${pa.checks.length} relevés)`);
  check(pa.checks.slice(-1)[0].pos !== 7, 'même jour des deux côtés : mon relevé gardé');
  const list = p.lists.find((l) => l.name === 'Pages produits');
  check(pn && list && pn.listId === list.id && pn.checks.length === 1, 'nouveau mot-clé ajouté dans sa liste (liste créée)');
  check(local.data['serp:' + pn.id] && local.data['serp:' + pn.id].length === 1, 'SERP du nouveau mot-clé importée');
  check(p.notes.some((n) => n.text === 'Refonte' && n.kwId === pa.id), 'annotation fusionnée et rattachée au mot-clé existant');
  check((local.data['alerts:' + pid] || []).some((a) => a.kwId === pn.id), 'alerte fusionnée et rattachée');
  // Deuxième import identique : rien en double
  r = await op('importBackup', { backup, choices: { projects: { 'autre-pc': 'merge:' + pid }, history: true, serp: true, alerts: true, notes: true, prefer: 'mine' } });
  p = await project(pid);
  check(p.keywords.length === 4 && p.lists.filter((l) => l.name === 'Pages produits').length === 1 && p.notes.filter((n) => n.text === 'Refonte').length === 1
    && local.data['alerts:' + pid].filter((a) => a.kwId === pn.id).length === 1, 'réimporter le même fichier ne crée aucun doublon');
  // Priorité au fichier
  r = await op('importBackup', { backup, choices: { projects: { 'autre-pc': 'merge:' + pid }, history: true, serp: false, prefer: 'file' } });
  p = await project(pid);
  check(p.keywords.find((k) => k.text === 'alpha').checks.slice(-1)[0].pos === 7, 'option « prendre ceux du fichier » : relevé du jour remplacé');
  check(p.pace.onCaptcha === 'wait', 'réglages du projet gardés par défaut');
  backup.projects[0].project.pace = { jitter: true, every: 25, pause: 10, onCaptcha: 'retry', retryDelay: 60, retryTries: 4 };
  r = await op('importBackup', { backup, choices: { projects: { 'autre-pc': 'merge:' + pid }, history: false, projectSettings: true } });
  p = await project(pid);
  check(p.pace.onCaptcha === 'retry' && p.pace.every === 25 && p.pace.retryDelay === 60, 'réglages du projet repris sur demande');
  // Même identifiant : « merge » simple
  backup.projects[0].project.id = pid;
  r = await op('importBackup', { backup, choices: { projects: { [pid]: 'merge' }, history: true } });
  check(r.ok && r.result.merged === 1 && (await getMerged()).projects.length === 1, 'fusion avec le projet de même identifiant');
  // Remplacement sans les annotations : les miennes restent
  const before = (await project(pid)).notes.length;
  r = await op('importBackup', { backup: { ...backup, projects: [{ ...backup.projects[0], project: { ...backup.projects[0].project, notes: [] } }] }, choices: { projects: { [pid]: 'replace' }, history: true, notes: false, alerts: false } });
  p = await project(pid);
  check(r.ok && p.notes.length === before && (local.data['alerts:' + pid] || []).length > 0, 'remplacement sans annotations ni alertes : les miennes sont gardées');

  console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
  process.exit(fails ? 1 : 0);
})();
