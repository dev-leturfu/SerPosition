// Simule Chrome et Google pour tester le moteur (background.js) de bout en bout.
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

const listeners = { msg: [], removed: [], clicked: [], installed: [] };
const log = [];
let nextTab = 10;
const tabs = { 99: { id: 99 } };

// Faux Google : résultats par mot-clé et par page
const H = (n, prefix) => Array.from({ length: n }, (_, i) => ({ host: `${prefix}${i}.com`, url: `https://${prefix}${i}.com/` }));
const SERP = {
  'alpha': [[...H(2, 'a'), { host: 'www.monsite.fr', url: 'https://www.monsite.fr/alpha' }, ...H(5, 'b')]],
  'beta':  [H(8, 'c'), [...H(1, 'd'), { host: 'shop.monsite.fr', url: 'https://shop.monsite.fr/beta' }, ...H(8, 'e')]],
  'gamma': [H(8, 'f'), H(10, 'g')],
  'delta': [[{ host: 'monsite.fr', url: 'https://monsite.fr/' }]],
  'epsilon': 'timeout'
};
let captchaShown = false;

function fakeGoogle(tabId, url) {
  const u = new URL(url);
  const q = u.searchParams.get('q'); const start = +(u.searchParams.get('start') || 0);
  log.push(`GET ${q} start=${start}`);
  const sender = { tab: { id: tabId, windowId: 1 } };
  setTimeout(() => {
    if (q === 'delta' && !captchaShown) {
      captchaShown = true;
      emit({ type: 'blocked', kind: 'captcha' }, sender);
      // la personne résout le captcha 50 ms plus tard, Google renvoie la recherche
      setTimeout(() => emit({ type: 'serp', q, start, gl: 'fr', results: SERP.delta[0], hasNext: false }, sender), 50);
      return;
    }
    const pages = SERP[q];
    if (pages === 'timeout') return;
    const page = pages[start / 10] || [];
    emit({ type: 'serp', q, start, gl: 'fr', results: page, hasNext: start / 10 + 1 < pages.length }, sender);
    // Google relance parfois l'analyse : message en double, doit être ignoré
    emit({ type: 'serp', q, start, gl: 'fr', results: page, hasNext: start / 10 + 1 < pages.length }, sender);
  }, 5);
}

function emit(msg, sender) {
  return new Promise((resolve) => {
    for (const l of listeners.msg) l(msg, sender || {}, resolve);
  });
}

const chrome = {
  storage: { local, session, onChanged: { addListener: (f) => changeListeners.push(f) } },
  tabs: {
    async create(o) { const id = nextTab++; tabs[id] = { id, ...o }; log.push(`tab+ ${id} active=${o.active}`); return { id, windowId: 1 }; },
    async update(id, o) {
      if (!tabs[id]) throw new Error('no tab');
      Object.assign(tabs[id], o);
      if (o.active) log.push(`activate ${id}`);
      if (o.url) fakeGoogle(id, o.url);
      return { id, windowId: 1 };
    },
    async remove(id) { delete tabs[id]; log.push(`tab- ${id}`); },
    onRemoved: { addListener: (f) => listeners.removed.push(f) }
  },
  windows: { async update() {} },
  alarms: { async create() {}, async clear() {}, onAlarm: { addListener() {} } },
  notifications: { create() {}, clear() {}, onClicked: { addListener() {} } },
  runtime: {
    onMessage: { addListener: (f) => listeners.msg.push(f) },
    onInstalled: { addListener: (f) => listeners.installed.push(f) },
    onStartup: { addListener() {} },
    getURL: (p) => 'chrome-extension://x/' + p
  },
  action: { onClicked: { addListener: (f) => listeners.clicked.push(f) } }
};

const ctx = { structuredClone,
  chrome, console, URL, URLSearchParams,
  setTimeout: (f, ms) => setTimeout(f, Math.max(1, ms / 100)),  // temps accéléré x100
  clearTimeout,
  importScripts: (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx))
};
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(DIR, 'background.js'), 'utf8'), ctx);

const op = (name, args) => emit({ type: 'op', name, args });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (cond, label) => { console.log((cond ? '✔ ' : '✘ ') + label); if (!cond) fails++; };

(async () => {
  // Migration v1 -> projets
  await local.set({ domains: ['monsite.fr'], history: [{ day: '2026-12-17', gl: 'fr', keyword: 'chaussure legere', domain: 'monsite.fr', position: 3, depth: 8, url: 'https://www.monsite.fr/', updated: 1 }] });
  for (const f of listeners.installed) await f();
  let { projects } = await getMerged();
  check(projects.length === 1 && projects[0].keywords[0].checks[0].pos === 3, 'migration v1 : domaine + historique repris dans un projet');
  await local.set({ projects: [] });

  // Validation
  let r = await op('createProject', { name: '', domain: 'pas un domaine' });
  check(!r.ok, 'domaine invalide refusé : ' + r.error);

  r = await op('createProject', { name: 'Mon site', domain: 'https://www.MonSite.fr/boutique', country: 'fr', pages: 2, delay: 2 });
  check(r.ok && r.result.domain === 'monsite.fr', 'projet créé, domaine nettoyé → ' + r.result.domain);
  const pid = r.result.id;

  r = await op('addKeywords', { projectId: pid, texts: ['alpha', 'beta', ' Alpha ', 'gamma', 'delta', 'epsilon', 'zeta'] });
  check(r.result === 6, 'ajout en lot, doublon ignoré (6 ajoutés)');
  ({ projects } = await getMerged());
  const kw = Object.fromEntries(projects[0].keywords.map((k) => [k.text, k.id]));

  r = await op('editKeyword', { projectId: pid, keywordId: kw.zeta, text: 'beta' });
  check(!r.ok, 'modification vers un doublon refusée');
  r = await op('editKeyword', { projectId: pid, keywordId: kw.zeta, text: 'zeta modifié' });
  check(r.ok && r.result.text === 'zeta modifié', 'mot-clé modifié');
  r = await op('deleteKeyword', { projectId: pid, keywordId: kw.zeta });
  check(r.ok, 'mot-clé supprimé');

  // Lancement de la recherche
  r = await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  check(r.ok, 'recherche lancée');
  r = await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  check(!r.ok, 'deuxième lancement du même projet refusé pendant la recherche');

  let sawBlocked = false;
  for (let i = 0; i < 400; i++) {
    const { run } = await session.get('run');
    if (run && run.status === 'blocked') sawBlocked = true;
    if (run && !['running', 'blocked'].includes(run.status)) break;
    await wait(10);
  }
  const { run } = await session.get('run');
  check(run.status === 'done', 'recherche terminée (statut ' + run.status + ')');
  check(sawBlocked, 'captcha détecté : recherche mise en pause puis reprise');
  check(log.includes('activate ' + run.tabId), 'onglet Google mis au premier plan pendant le captcha');

  ({ projects } = await getMerged());
  const by = Object.fromEntries(projects[0].keywords.map((k) => [k.text, k.checks.at(-1)]));
  check(by.alpha && by.alpha.pos === 3, 'alpha : position 3 (page 1)');
  check(by.beta && by.beta.pos === 10, 'beta : position 10 (page 2, sous-domaine reconnu, comptage continu 8 + 2)');
  check(by.gamma && by.gamma.pos === null && by.gamma.depth === 18, 'gamma : non trouvé dans les 18 résultats de 2 pages');
  check(by.delta && by.delta.pos === 1, 'delta : position 1 après le captcha');
  check(!by.epsilon && run.results[kw.epsilon].status === 'error', 'epsilon : page jamais lue → erreur, pas de faux relevé');
  check(log.filter((l) => l === 'GET alpha start=0').length === 1, 'messages en double ignorés (alpha cherché une seule fois)');
  check(log.includes('GET gamma start=10') && !log.includes('GET gamma start=20'), 'limite de 2 pages respectée');
  check(log.includes('tab- ' + run.tabId), 'onglet de recherche fermé à la fin');
  check(log.includes('activate 99'), 'retour sur le tableau de bord à la fin');

  // Vérifier un seul mot-clé, puis arrêt manuel
  log.length = 0;
  r = await emit({ type: 'startRun', projectId: pid, keywordIds: [kw.alpha] }, { tab: { id: 99 } });
  for (let i = 0; i < 200; i++) { const { run } = await session.get('run'); if (run.status === 'done') break; await wait(10); }
  await wait(30);
  ({ projects } = await getMerged());
  const alpha = projects[0].keywords.find((k) => k.text === 'alpha');
  check(log.filter((l) => l.startsWith('GET')).length === 1, 'vérification d’un seul mot-clé');
  check(alpha.checks.length === 1, 'deuxième scan le même jour : un seul relevé gardé pour la journée');

  r = await emit({ type: 'startRun', projectId: pid }, { tab: { id: 99 } });
  await wait(3);
  await emit({ type: 'stopRun' }, {});
  const s = (await session.get('run')).run;
  check(s.status === 'stopped', 'arrêt manuel');

  // Recherche faite à la main dans un autre onglet
  await emit({ type: 'serp', q: 'Gamma', start: 10, gl: 'fr', results: [{ host: 'x.com', url: 'https://x.com' }, { host: 'monsite.fr', url: 'https://monsite.fr/g' }] }, { tab: { id: 500 } });
  ({ projects } = await getMerged());
  const g = projects[0].keywords.find((k) => k.text === 'gamma').checks.at(-1);
  check(g.pos === 12 && g.source === 'manuel', 'recherche manuelle enregistrée (gamma page 2 → position 12)');

  console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
  process.exit(fails ? 1 : 0);
})();
