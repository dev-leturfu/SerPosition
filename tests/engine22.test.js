// Tests 2.2 : concurrents, alertes, éléments Google, cannibalisation, rythme, annotations, analyses.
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
const H = (n, p) => Array.from({ length: n }, (_, i) => ({ host: `${p}${i}.com`, url: `https://${p}${i}.com/` }));
function google(tabId, url) {
  const u = new URL(url); const q = u.searchParams.get('q'); const start = +(u.searchParams.get('start') || 0);
  log.push(`GET ${q} ${start}`);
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
    getURL: (p) => 'ext://' + p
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
async function runAll(pid) { await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } }); return waitRunEnd(); }

(async () => {
  for (const f of L.installed) await f();
  const p = await op('createProject', { name: 'Test', domain: 'monsite.fr', country: 'fr', depth: 20, delay: 2, serpPages: 2,
    competitors: 'comp1.com\nwww.Comp2.com\nmonsite.fr\ncomp1.com', alerts: { drop: 5, top10: true, target: true, notify: 'auto' }, pace: { jitter: true, every: 0, pause: 2 } });
  const pid = p.result.id;
  check(JSON.stringify(p.result.competitors) === '["comp1.com","comp2.com"]', `concurrents nettoyés (${JSON.stringify(p.result.competitors)})`);
  await op('addKeywords', { projectId: pid, texts: ['alpha', 'beta', 'gamma'] });
  let pr = await project(pid);
  const id = Object.fromEntries(pr.keywords.map((k) => [k.text, k.id]));
  await op('setKeywordTarget', { projectId: pid, keywordId: id.alpha, target: '/a' });

  // Jour 1
  SERP = {
    alpha: [fill([R('comp1.com'), R('monsite.fr', '/a'), R('comp3.com'), R('www.comp2.com')]), fill([])],
    beta: [fill([R('comp2.com'), R('x.fr'), R('y.fr'), R('z.fr'), R('monsite.fr', '/b'), R('w.fr'), R('v.fr'), R('monsite.fr', '/b2')]), fill([])],
    gamma: [fill([R('a.fr'), R('b.fr'), R('c.fr'), R('d.fr'), R('e.fr'), R('f.fr'), R('g.fr'), R('h.fr')]), fill([R('monsite.fr', '/g')])]
  };
  FEAT = { alpha: { fs: ['monsite.fr'], paa: [] }, beta: { local: ['comp2.com'], video: ['youtube.com'] }, gamma: {} };
  let run = await runAll(pid);
  pr = await project(pid);
  const last = (t) => { const k = pr.keywords.find((x) => x.text === t); return k.checks[k.checks.length - 1]; };
  check(run.status === 'done', 'jour 1 : vérification terminée');
  check(last('alpha').pos === 2 && JSON.stringify(last('alpha').cp) === '[1,4]', `positions concurrents alpha (${JSON.stringify(last('alpha').cp)})`);
  check(last('beta').pos === 5 && JSON.stringify(last('beta').alt) === '[[8,"https://monsite.fr/b2"]]', `page en double sur beta (${JSON.stringify(last('beta').alt)})`);
  check(last('gamma').pos === 11 && last('gamma').cp[0] === 0 && PG.compPos(last('gamma'), ['comp1.com', 'comp2.com'], 'comp1.com') === null, 'gamma page 2, concurrent absent = null');
  check(JSON.stringify(last('alpha').f) === '{"fs":2,"paa":1}', `éléments Google alpha : position 0 à vous (${JSON.stringify(last('alpha').f)})`);
  check(JSON.stringify(last('beta').f) === '{"local":1,"video":1}', `éléments Google beta (${JSON.stringify(last('beta').f)})`);
  check(!local.data['alerts:' + pid], 'premier relevé : aucune alerte');
  check(local.data.projects.every((x) => x.keywords.every((k) => !('checks' in k))) && local.data['h:' + id.alpha].length === 1, 'historique rangé par mot-clé (h:<id>), hors de « projects »');
  { // un relevé n'écrit que son mot-clé
    const writes = [];
    const orig = local.set;
    local.set = async (obj) => { writes.push(Object.keys(obj)); return orig(obj); };
    await op('recordCheck', { projectId: pid, keywordId: id.gamma, check: { t: Date.now(), pos: 11, url: 'https://monsite.fr/g', depth: 20 } });
    local.set = orig;
    check(writes.length === 1 && writes[0].join() === 'h:' + id.gamma, `un relevé n’écrit que l’historique du mot-clé (${JSON.stringify(writes)})`);
  }

  // Jour 2 : baisse, sortie du top 10, entrée dans le top 10, autre page que la cible
  await shiftBackOneDay();
  SERP.alpha = [fill([R('comp1.com'), R('a.fr'), R('b.fr'), R('c.fr'), R('d.fr'), R('e.fr'), R('f.fr'), R('g.fr'), R('monsite.fr', '/autre')]), fill([])];
  SERP.beta = [fill([R('comp2.com')]), fill([])];
  SERP.gamma = [fill([R('a.fr'), R('b.fr'), R('c.fr'), R('monsite.fr', '/g')]), fill([])];
  notifs.length = 0;
  run = await runAll(pid);
  const al = local.data['alerts:' + pid] || [];
  const types = al.map((a) => `${a.kw}:${a.type}`).sort().join(',');
  check(types === 'alpha:drop,alpha:target,beta:top10out,gamma:top10in', `alertes du jour 2 (${types})`);
  check(!notifs.some((n) => n.id === 'done-' + pid), 'vérification manuelle + réglage « automatiques » : pas de notification');
  check(run.alerts.length === 4, 'alertes gardées dans le bilan du scan');

  // Notification après chaque vérification
  const cur = await project(pid);
  await op('updateProject', { id: pid, name: cur.name, domain: cur.domain, country: 'fr', depth: 20, delay: 2, serpPages: 2,
    competitors: 'comp1.com\ncomp2.com\ncomp3.com', alerts: { drop: 3, top10: true, target: true, notify: 'all' }, pace: { jitter: false, every: 2, pause: 1 } });
  pr = await project(pid);
  const day1Alpha = pr.keywords.find((k) => k.text === 'alpha').checks[0];
  check(day1Alpha.cp && day1Alpha.cp[2] === 3, `nouveau concurrent : historique recalculé depuis les SERP (${JSON.stringify(day1Alpha.cp)})`);
  check(pr.pace.every === 2 && pr.pace.jitter === false && pr.alerts.notify === 'all', 'réglages rythme et alertes enregistrés');

  // Jour 3 : grande pause toutes les 2 recherches
  await shiftBackOneDay();
  SERP.gamma = [fill([R('a.fr'), R('b.fr'), R('c.fr'), R('d.fr'), R('e.fr'), R('f.fr'), R('g.fr'), R('h.fr')]), fill([R('monsite.fr', '/g')])];
  notifs.length = 0;
  await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  let paused = null;
  for (let i = 0; i < 300 && !paused; i++) { const r = (await session.get('run')).run; if (r && r.pausedUntil) paused = r; await wait(5); }
  check(!!paused && alarms['run-resume'] > Date.now() + 40000, `grande pause après 2 recherches (alarme dans ${paused ? Math.round((alarms['run-resume'] - Date.now()) / 1000) : '?'} s)`);
  const searchesBefore = log.filter((l) => l.startsWith('GET')).length;
  await wait(60);
  check(log.filter((l) => l.startsWith('GET')).length === searchesBefore, 'aucune recherche pendant la pause');
  let pauses = 1;
  for (let i = 0; i < 2000; i++) {
    const r = (await session.get('run')).run;
    if (!['running', 'blocked'].includes(r.status)) break;
    if (r.pausedUntil && alarms['run-resume']) { delete alarms['run-resume']; for (const f of L.alarm) f({ name: 'run-resume' }); if (i) pauses++; }
    await wait(5);
  }
  run = (await session.get('run')).run;
  check(run.status === 'done' && !run.pausedUntil && pauses === 2, `reprises après chaque grande pause puis fin (6 recherches → ${pauses} pauses)`);
  check(notifs.some((n) => n.id === 'done-' + pid && /alerte/.test(n.title)), `notification après vérification manuelle avec alertes (« ${(notifs[0] || {}).title} »)`);

  // Ancien format (objet) toujours lu
  check(PG.compPos({ cp: { 'a.fr': 4, 'b.fr': null } }, ['b.fr', 'a.fr'], 'a.fr') === 4 && PG.compPos({ cp: { 'a.fr': 4 } }, ['a.fr', 'c.fr'], 'c.fr') === undefined, 'positions concurrents : ancien format 2.2 encore lu');

  // Annotations
  const note = await op('addNote', { projectId: pid, t: Date.now(), text: '  Refonte   de la page ', kwId: null });
  check(note.ok && note.result.text === 'Refonte de la page', 'annotation ajoutée (texte nettoyé)');
  const bad = await op('addNote', { projectId: pid, t: Date.now(), text: '   ' });
  check(!bad.ok, 'annotation vide refusée');
  await op('addNote', { projectId: pid, t: Date.now() - 3 * 86400000, text: 'Mise à jour Google', kwId: id.alpha });
  pr = await project(pid);
  check(pr.notes.length === 2 && pr.notes[0].text === 'Mise à jour Google', 'annotations triées par date');
  await op('deleteNote', { projectId: pid, noteId: note.result.id });
  check((await project(pid)).notes.length === 1, 'annotation supprimée');

  // Analyses (tableau de bord et rapport)
  vm.runInContext(fs.readFileSync(path.join(DIR, 'analytics.js'), 'utf8'), ctx);
  const PA = ctx.PA;
  pr = await project(pid);
  const vis = PA.visibility(pr);
  check(vis.length === 3 && Math.abs(vis[0].you - 37.01) < 0.1 && Math.abs(vis[0].comp['comp1.com'] - 33.33) < 0.1, `visibilité : 3 jours, vous 37 % et comp1 33,3 % au jour 1 (${vis.map((v) => v.you.toFixed(1)).join(' / ')})`);
  const ct = PA.competitorTable(pr);
  check(ct.rows.length === 4 && ct.rows[1].domain === 'comp1.com' && ct.rows[1].ahead >= 1, 'tableau concurrents : comp1 devant vous');
  const canni = PA.cannibalization(pr);
  const ca = canni.map((c) => c.k.text).sort().join(',');
  check(ca === 'alpha,beta', `cannibalisation : alpha (2 pages) et beta (page en double) (${ca})`);
  const fo = PA.featuresOverview(pr);
  check(fo.measured === 3, `éléments Google mesurés sur 3 mots-clés (${fo.measured})`);
  const opp = PA.opportunities(pr, { rows: [['alpha', 5, 100, 3], ['Alphas', 1, 50, 4], ['beta pas cher', 2, 400, 12], ['delta', 0, 30, 9], ['epsilon', 0, 5, 15]] });
  check(opp.untracked.map((u) => u.q).join(',') === 'beta pas cher,delta,epsilon' && opp.withAssoc(opp.untracked[0]).assoc === 'beta', `requêtes non suivies (${opp.untracked.map((u) => u.q + (u.assoc ? '→' + u.assoc : '')).join(', ')})`);
  check(opp.quick.map((u) => u.q).join(',') === 'beta pas cher,delta', `quick wins 8–20 avec 10 impressions min (${opp.quick.map((u) => u.q).join(',')})`);
  const mv = PA.movements(pr, Date.now() - 10 * 86400000, Date.now());
  const a = mv.find((m) => m.k.text === 'alpha');
  check(a.start.pos === 2 && a.end.pos === 9 && a.delta === -7, 'mouvements sur la période : alpha 2 → 9');

  // Suppression d'un mot-clé : son historique part avec lui
  await op('deleteKeyword', { projectId: pid, keywordId: id.tente || id.gamma });
  check(!local.data['h:' + (id.tente || id.gamma)], 'mot-clé supprimé : clé d’historique effacée');
  pr = await project(pid);

  // Purge : alertes effacées, annotations gardées
  await op('purgeHistory', { projectId: pid });
  check(!local.data['alerts:' + pid] && (await project(pid)).notes.length === 1, 'purge : alertes effacées, annotations conservées');

  // Migration 2.2 : pages en double recalculées depuis les SERP existantes
  delete local.data.enriched221;
  await local.set({ projects: [{ id: 'old', name: 'Old', domain: 'old.fr', country: 'fr', pages: 1, delay: 2, serpPages: 0, schedule: { enabled: false, days: [1], time: '08:00' },
    keywords: [{ id: 'ko', text: 'x', target: '', checks: [{ t: Date.now(), pos: 1, url: 'https://old.fr/1', depth: 10, snap: 3 }] }] }] });
  await local.set({ 'serp:ko': [{ t: Date.now(), d: 10, r: ['https://old.fr/1', 'https://z.com/', 'https://old.fr/2'] }] });
  for (const f of L.installed) await f();
  const mig = (await getMerged()).projects[0].keywords[0].checks[0];
  check(!('checks' in local.data.projects[0].keywords[0]) && Array.isArray(local.data['h:ko']), 'migration : ancien historique déplacé dans sa clé h:<id>');
  check(JSON.stringify(mig.alt) === '[[3,"https://old.fr/2"]]' && local.data.enriched221 === true, 'migration : pages en double tirées des anciennes SERP');

  // Restauration : alertes et annotations suivent les nouveaux identifiants
  const backup = { format: 'position-google-backup', projects: [{ project: { id: 'old', name: 'Old', domain: 'old.fr', country: 'fr', pages: 1, delay: 2, schedule: { enabled: false, days: [1], time: '08:00' }, lists: [],
    notes: [{ id: 'n1', t: Date.now(), text: 'note', kwId: 'ko' }], keywords: [{ id: 'ko', text: 'x', target: '', checks: [] }] }, serp: {}, alerts: [{ t: Date.now(), kwId: 'ko', kw: 'x', type: 'drop', from: 1, to: 9 }] }] };
  const imp = await op('importBackup', { backup, choices: { projects: { old: 'copy' }, history: true, serp: true, gsc: false, settings: false } });
  const all = (await getMerged()).projects;
  const copy = all.find((x) => x.name === 'Old (copie)');
  check(imp.ok && copy && copy.notes[0].kwId === copy.keywords[0].id && local.data['alerts:' + copy.id][0].kwId === copy.keywords[0].id, 'restauration en copie : annotations et alertes rattachées aux nouveaux mots-clés');

  console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
  process.exit(fails ? 1 : 0);
})();
