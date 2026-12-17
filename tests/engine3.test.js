// Tests v3 : programmation, rattrapage, file, URL cible, SERP enregistrée, hausses/baisses.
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
const H = (n, p) => Array.from({ length: n }, (_, i) => ({ host: `${p}${i}.com`, url: `https://${p}${i}.com/` }));
function google(tabId, url) {
  const u = new URL(url); const q = u.searchParams.get('q'); const start = +(u.searchParams.get('start') || 0);
  log.push(`GET ${q} ${start}`);
  setTimeout(() => {
    const pages = SERP[q] || [[]];
    const page = pages[start / 10] || [];
    emit({ type: 'serp', q, start, gl: 'fr', results: page, hasNext: start / 10 + 1 < pages.length }, { tab: { id: tabId, windowId: 1 } });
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

(async () => {
  // --- Fonctions de programmation ---
  const s = { enabled: true, days: [1, 3], time: '08:30' };            // lun + mer
  const wed10 = new Date(2026, 11, 16, 10, 0).getTime();               // mercredi 16/12/2026 10:00
  check(new Date(PG.lastSlot(s, wed10)).getDate() === 16, 'dernier créneau : mercredi 8h30 le jour même');
  const nx = new Date(PG.nextSlot(s, wed10));
  check(nx.getDay() === 1 && nx.getDate() === 21 && nx.getHours() === 8 && nx.getMinutes() === 30, 'prochain créneau : lundi 21/12 à 8h30');
  check(PG.describeSchedule({ enabled: true, days: [1, 2, 3, 4, 5], time: '07:15' }) === 'du lundi au vendredi à 07:15', 'description « du lundi au vendredi à 07:15 »');
  check(PG.nextSlot({ enabled: false, days: [1], time: '08:00' }) === null, 'programmation désactivée : aucun créneau');

  // --- Migration v2 → v3 ---
  await local.set({ projects: [{ id: 'old', name: 'Old', domain: 'old.fr', country: 'fr', pages: 1, delay: 2, keywords: [{ id: 'k', text: 'x', checks: [] }] }] });
  for (const f of L.installed) await f();
  let pr = await project('old');
  check(pr.schedule && pr.schedule.enabled === false && pr.keywords[0].target === '', 'migration v2 : programmation et URL cible ajoutées');
  await local.set({ projects: [] });

  // --- Programmation à la création ---
  const now = new Date();
  const today = now.getDay();
  const past = new Date(now.getTime() - 60 * 1000);
  const hhmm = `${String(past.getHours()).padStart(2, '0')}:${String(past.getMinutes()).padStart(2, '0')}`;
  let r = await op('createProject', { name: 'Mon site', domain: 'monsite.fr', country: 'fr', pages: 2, delay: 2, scheduleEnabled: true, days: [today], time: hhmm });
  check(r.ok, 'projet créé avec vérification automatique');
  const pid = r.result.id;
  check(r.result.lastSlot > 0, 'créneau déjà passé aujourd’hui marqué comme traité (pas de lancement surprise)');
  check(alarms.scheduler && alarms.scheduler > Date.now(), 'alarme programmée pour le prochain créneau');
  r = await op('createProject', { name: 'X', domain: 'x.fr', scheduleEnabled: true, days: [], time: '08:00' });
  check(!r.ok, 'programmation sans jour refusée : ' + r.error);

  await op('addKeywords', { projectId: pid, texts: ['alpha', 'beta'] });
  pr = await project(pid);
  const kid = Object.fromEntries(pr.keywords.map((k) => [k.text, k.id]));

  // --- URL cible ---
  r = await op('setKeywordTarget', { projectId: pid, keywordId: kid.alpha, target: '/chaussure-legere' });
  check(r.ok && r.result === 'https://monsite.fr/chaussure-legere', 'URL cible saisie en chemin → URL complète');
  r = await op('setKeywordTarget', { projectId: pid, keywordId: kid.alpha, target: 'https://concurrent.fr/page' });
  check(!r.ok, 'URL cible d’un autre site refusée');

  // --- Créneau manqué : rattrapage au démarrage de Chrome ---
  SERP = {
    alpha: [[...H(4, 'a'), { host: 'www.monsite.fr', url: 'https://www.monsite.fr/chaussure-legere' }, ...H(5, 'b')]],
    beta: [H(9, 'c'), [{ host: 'monsite.fr', url: 'https://monsite.fr/beta' }, ...H(8, 'd')]]
  };
  const projs = (await getMerged()).projects;
  projs.find((p) => p.id === pid).lastSlot = 0;          // simule : Chrome était fermé à l’heure prévue
  await setMerged(projs);
  for (const f of L.startup) f();
  await wait(50);
  let run = await waitRunEnd();
  check(run && run.trigger === 'auto' && run.status === 'done', 'créneau manqué rattrapé au démarrage (vérification « auto »)');
  pr = await project(pid);
  const a1 = pr.keywords.find((k) => k.text === 'alpha').checks.at(-1);
  const b1 = pr.keywords.find((k) => k.text === 'beta').checks.at(-1);
  const sA = (await local.get('serp:' + kid.alpha))['serp:' + kid.alpha];
  const sB = (await local.get('serp:' + kid.beta))['serp:' + kid.beta];
  check(a1.pos === 5 && a1.source === 'auto' && a1.snap === 10 && !a1.serp, 'alpha : position 5, source auto, SERP rangée à part');
  check(sA.length === 1 && sA[0].r.length === 10 && sA[0].r[4] === 'https://www.monsite.fr/chaussure-legere', 'alpha : SERP enregistrée dans serp:<id> (10 résultats, notre page en 5e)');
  check(b1.pos === 10 && sB[0].r.length === 18 && sB[0].r[0] === 'https://c0.com/' && sB[0].r[9] === 'https://monsite.fr/beta', 'beta : SERP cumulée des pages 1 et 2 (18 résultats, notre page en 10e)');
  check(notifs.some((n) => n.id === 'done-' + pid), 'notification de fin de vérification programmée');

  // Le même créneau ne relance rien
  log.length = 0;
  for (const f of L.alarm) f({ name: 'scheduler' });
  await wait(80);
  check(!log.some((l) => l.startsWith('GET')), 'créneau déjà fait : aucune nouvelle recherche');

  // --- Deuxième passage le lendemain : hausses, baisses, URL changée ---
  await shiftBackOneDay();
  SERP.alpha = [[...H(1, 'a'), { host: 'monsite.fr', url: 'https://monsite.fr/autre-page' }, ...H(8, 'b')]];   // 5 → 2, autre URL
  SERP.beta = [H(9, 'c'), H(9, 'e')];                                                                              // perdu
  notifs.length = 0;
  const projs2 = (await getMerged()).projects;
  projs2.find((p) => p.id === pid).lastSlot = 0;
  await setMerged(projs2);
  for (const f of L.alarm) f({ name: 'scheduler' });
  await wait(50);
  run = await waitRunEnd();
  check(run.stats.up === 1 && run.stats.lost === 1 && run.stats.urlChanged === 1, `bilan : 1 en hausse, 1 perdu, 1 URL changée (${JSON.stringify(run.stats)})`);
  const n = notifs.find((x) => x.id === 'done-' + pid);
  check(n && /1 en hausse/.test(n.message) && /1 perdu/.test(n.message) && /URL changée/.test(n.message), 'notification : « ' + (n && n.message) + ' »');
  pr = await project(pid);
  check(pr.keywords.every((k) => k.checks.length === 2), 'un relevé par jour : 2 jours → 2 relevés');

  // --- Nouveau scan le même jour : le dernier remplace celui de la journée ---
  SERP.alpha = [[...H(6, 'a'), { host: 'monsite.fr', url: 'https://monsite.fr/autre-page' }, ...H(3, 'b')]];   // 2 → 7
  await emit({ type: 'startRun', projectId: pid, keywordIds: [kid.alpha] }, { tab: { id: 99 } });
  run = await waitRunEnd();
  pr = await project(pid);
  const aChecks = pr.keywords.find((k) => k.text === 'alpha').checks;
  const aSerp = local.data['serp:' + kid.alpha];
  check(aChecks.length === 2 && aChecks.at(-1).pos === 7, 'même jour : le nouveau relevé (position 7) remplace celui du matin');
  check(aSerp.length === 2 && aSerp.at(-1).r[6] === 'https://monsite.fr/autre-page', 'même jour : la SERP du jour est remplacée aussi');
  check(run.stats.down === 1 && run.stats.up === 0, 'la baisse est calculée par rapport à la veille (5 → 7), pas au scan du matin');

  // --- File d'attente ---
  r = await op('createProject', { name: 'Autre', domain: 'autre.fr', delay: 2 });
  const pid2 = r.result.id;
  await op('addKeywords', { projectId: pid2, texts: ['gamma'] });
  SERP.gamma = [[{ host: 'autre.fr', url: 'https://autre.fr/' }]];
  r = await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  check(r.ok && r.result.started, 'vérification du projet 1 lancée');
  r = await emit({ type: 'startRun', projectId: pid2 }, { tab: { id: 99 } });
  check(r.ok && r.result.queued, 'projet 2 mis en file d’attente pendant la vérification');
  r = await emit({ type: 'startRun', projectId: pid2 }, { tab: { id: 99 } });
  check(!r.ok, 'pas de doublon dans la file');
  await waitRunEnd();
  await wait(40);
  run = await waitRunEnd();
  check(run.projectId === pid2 && run.status === 'done', 'projet 2 lancé automatiquement à la suite');
  const g = (await project(pid2)).keywords[0].checks.at(-1);
  check(g.pos === 1 && g.source === 'manuel-lot', 'gamma : position 1');
  check(((await local.get('queue')).queue || []).length === 0, 'file vide à la fin');

  // --- Option « SERP complète » : on lit toutes les pages même si le site est trouvé ---
  r = await op('createProject', { name: 'Full', domain: 'full.fr', delay: 2, pages: 3, fullSerp: true });
  const pid3 = r.result.id;
  await op('addKeywords', { projectId: pid3, texts: ['omega'] });
  const p3 = await project(pid3); const kOmega = p3.keywords[0].id;
  SERP.omega = [[{ host: 'full.fr', url: 'https://full.fr/' }, ...H(9, 'o')], H(10, 'q'), H(10, 'r')];
  log.length = 0;
  await emit({ type: 'startRun', projectId: pid3 }, { tab: { id: 99 } });
  await waitRunEnd();
  const so = (await local.get('serp:' + kOmega))['serp:' + kOmega];
  check(log.includes('GET omega 20') && so[0].r.length === 30, 'SERP complète : 3 pages lues malgré la 1re place (30 résultats enregistrés)');
  check((await project(pid3)).keywords[0].checks.at(-1).pos === 1, 'SERP complète : position 1 conservée');
  await op('updateProject', { id: pid3, name: 'Full', domain: 'full.fr', delay: 2, pages: 3, fullSerp: false });
  log.length = 0;
  await emit({ type: 'startRun', projectId: pid3 }, { tab: { id: 99 } });
  await waitRunEnd();
  check(!log.includes('GET omega 10'), 'option désactivée : on s’arrête dès que le site est trouvé');

  // --- Top 50 + pages 1 et 2 toujours lues : site 1er → 2 pages lues, pas 5 ---
  r = await op('createProject', { name: 'P2', domain: 'deux.fr', delay: 2, depth: 50, serpPages: 2 });
  check(r.ok && r.result.serpPages === 2 && r.result.pages === 5, 'réglage : top 50, pages 1 et 2 toujours lues');
  const pP2 = r.result.id;
  await op('addKeywords', { projectId: pP2, texts: ['sigma', 'tau'] });
  const kP2 = Object.fromEntries((await project(pP2)).keywords.map((k) => [k.text, k.id]));
  SERP.sigma = [[{ host: 'deux.fr', url: 'https://deux.fr/' }, ...H(9, 'm')], H(10, 'n'), H(10, 'o'), H(10, 'p'), H(10, 'q')];
  SERP.tau = [H(10, 'm'), H(10, 'n'), [...H(4, 'o'), { host: 'deux.fr', url: 'https://deux.fr/tau' }, ...H(5, 'p')], H(10, 'q'), H(10, 'r')];
  log.length = 0;
  await emit({ type: 'startRun', projectId: pP2 }, { tab: { id: 99 } });
  await waitRunEnd();
  const gets = log.filter((l) => l.startsWith('GET'));
  check(gets.includes('GET sigma 10') && !gets.includes('GET sigma 20'), 'site 1er : page 2 lue quand même, puis arrêt (' + gets.filter((g) => g.includes('sigma')).join(', ') + ')');
  check(local.data['serp:' + kP2.sigma][0].r.length === 20, 'site 1er : top 20 complet enregistré pour les concurrents');
  const tau = (await project(pP2)).keywords.find((k) => k.text === 'tau').checks.at(-1);
  check(tau.pos === 25 && gets.includes('GET tau 20') && !gets.includes('GET tau 30'), 'site absent du top 20 : recherche continuée jusqu’à le trouver en 25e');

  // --- Profondeur top 15 ---
  r = await op('createProject', { name: 'T15', domain: 'quinze.fr', delay: 2, depth: 15 });
  check(r.ok && r.result.depth === 15 && r.result.pages === 2, 'top 15 : 2 pages Google lues');
  const p15 = r.result.id;
  await op('addKeywords', { projectId: p15, texts: ['k12', 'k17'] });
  const ks15 = Object.fromEntries((await project(p15)).keywords.map((k) => [k.text, k.id]));
  SERP.k12 = [H(10, 's'), [...H(1, 't'), { host: 'quinze.fr', url: 'https://quinze.fr/a' }, ...H(8, 'u')]];
  SERP.k17 = [H(10, 'v'), [...H(6, 'w'), { host: 'quinze.fr', url: 'https://quinze.fr/b' }, ...H(3, 'x')]];
  await emit({ type: 'startRun', projectId: p15 }, { tab: { id: 99 } });
  await waitRunEnd();
  const k12 = (await project(p15)).keywords.find((k) => k.text === 'k12').checks.at(-1);
  const k17 = (await project(p15)).keywords.find((k) => k.text === 'k17').checks.at(-1);
  check(k12.pos === 12 && local.data['serp:' + ks15.k12][0].r.length === 15, 'top 15 : site en 12e trouvé, SERP gardée sur 15 résultats');
  check(k17.pos === null && k17.depth === 15, 'top 15 : site en 17e compté « > 15 »');

  // --- Listes de mots-clés ---
  r = await op('createList', { projectId: p15, name: 'Marques' });
  const lMarques = r.result.id;
  check(r.ok && (await project(p15)).lists.length === 1, 'liste « Marques » créée');
  r = await op('createList', { projectId: p15, name: 'marques' });
  check(!r.ok, 'nom de liste en double refusé');
  r = await op('addKeywords', { projectId: p15, texts: ['tente', 'gourde'], listId: lMarques });
  let pl = await project(p15);
  check(r.result === 2 && pl.keywords.filter((k) => k.listId === lMarques).length === 2, 'mots-clés ajoutés directement dans la liste');
  await op('moveKeywords', { projectId: p15, keywordIds: [ks15.k12], listId: lMarques });
  pl = await project(p15);
  check(pl.keywords.find((k) => k.id === ks15.k12).listId === lMarques, 'mot-clé déplacé dans la liste');
  await op('renameList', { projectId: p15, listId: lMarques, name: 'Marques outdoor' });
  check((await project(p15)).lists[0].name === 'Marques outdoor', 'liste renommée');
  log.length = 0;
  await emit({ type: 'startRun', projectId: p15, keywordIds: pl.keywords.filter((k) => k.listId === lMarques).map((k) => k.id) }, { tab: { id: 99 } });
  await waitRunEnd();
  const searched = [...new Set(log.filter((l) => l.startsWith('GET')).map((l) => l.split(' ')[1]))];
  check(searched.sort().join(',') === 'gourde,k12,tente', 'recherche limitée à la liste (' + searched.join(', ') + ')');
  await op('deleteList', { projectId: p15, listId: lMarques });
  pl = await project(p15);
  check(!pl.lists.length && pl.keywords.length === 4 && pl.keywords.every((k) => !k.listId), 'liste supprimée : ses mots-clés restent, sans liste');
  const gv = pl.keywords.find((k) => k.text === 'tente').id;
  r = await op('deleteKeywords', { projectId: p15, keywordIds: [gv, pl.keywords.find((k) => k.text === 'gourde').id] });
  check(r.result === 2 && (await project(p15)).keywords.length === 2 && !('serp:' + gv in local.data), 'suppression en lot (avec leurs SERP)');
  await op('updateProject', { id: p15, name: 'T15', domain: 'quinze.fr', delay: 2, depth: 15 });
  await op('createList', { projectId: p15, name: 'Reste' });
  await op('updateProject', { id: p15, name: 'T15b', domain: 'quinze.fr', delay: 2, depth: 15 });
  check((await project(p15)).lists.length === 1, 'modifier le projet conserve ses listes');

  // --- Purge de l'historique d'un projet ---
  const beforeKw = (await project(p15)).keywords.length;
  r = await op('purgeHistory', { projectId: p15 });
  const after = await project(p15);
  check(r.ok && r.result === 2 && after.keywords.length === beforeKw && after.keywords.every((k) => !k.checks.length), 'purge : 2 relevés effacés, mots-clés conservés');
  check(!('serp:' + ks15.k12 in local.data) && after.depth === 15, 'purge : SERP effacées, réglages conservés');

  // --- Nettoyage des SERP à la suppression ---
  await op('deleteKeyword', { projectId: pid3, keywordId: kOmega });
  check(!('serp:' + kOmega in local.data), 'SERP supprimée avec le mot-clé');

  // --- Migration v3 → v4 : SERP sorties des relevés ---
  const projs4 = (await getMerged()).projects;
  projs4[0].fullSerp = true; delete projs4[0].serpPages;
  projs4[0].keywords[0].checks.push({ t: 5, pos: 2, url: 'https://x', depth: 10, serp: [{ u: 'https://a.com/', h: 'a.com' }, { u: 'https://x', h: 'x' }] });
  await setMerged(projs4);
  for (const f of L.installed) await f();
  const mk = (await getMerged()).projects[0].keywords[0];
  const ms = (await local.get('serp:' + mk.id))['serp:' + mk.id];
  check(!mk.checks.some((c) => c.serp) && ms.some((s) => s.t === 5 && s.r[0] === 'https://a.com/'), 'migration v3 → v4 : anciennes SERP déplacées et converties');
  const mp = (await getMerged()).projects[0];
  check(mp.serpPages === mp.pages && mp.fullSerp === undefined, 'mise à jour : ancienne case « SERP complète » convertie en « toutes les pages »');

  // --- Mise à jour : doublons d'une même journée nettoyés (le dernier gardé) ---
  const projs5 = (await getMerged()).projects;
  const kk = projs5[0].keywords[0];
  const base = new Date(2026, 11, 10, 9, 0).getTime();
  kk.checks = [{ t: base, pos: 9, depth: 10 }, { t: base + 3600000, pos: 4, depth: 10 }, { t: base + 86400000, pos: 3, depth: 10 }];
  await setMerged(projs5, { ['serp:' + kk.id]: [{ t: base, d: 10, r: ['https://a'] }, { t: base + 60000, d: 10, r: ['https://b'] }] });
  for (const f of L.installed) await f();
  const kk2 = (await getMerged()).projects[0].keywords[0];
  check(kk2.checks.length === 2 && kk2.checks[0].pos === 4, 'mise à jour : 2 relevés le 10/12 → seul le dernier (position 4) est gardé');
  check(local.data['serp:' + kk.id].length === 1 && local.data['serp:' + kk.id][0].r[0] === 'https://b', 'mise à jour : SERP en double nettoyées');

  // --- Suppression : la programmation suit ---
  await op('deleteProject', { id: pid });
  check(!alarms.scheduler, 'plus aucun projet programmé : alarme supprimée');
  check(!('serp:' + kid.alpha in local.data), 'SERP supprimées avec le projet');

  console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
  process.exit(fails ? 1 : 0);
})();
