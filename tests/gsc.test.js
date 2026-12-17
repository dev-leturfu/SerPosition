// Search Console : faux OAuth Google + fausse API, dans le moteur réel
const fs = require('fs'), vm = require('vm'), path = require('path');
const DIR = process.argv[2] || path.join(__dirname, '..', 'extension');
function makeArea() { const data = {}; return { data,
  async get(keys) { const ks = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(data); const o = {}; for (const k of ks) if (k in data) o[k] = JSON.parse(JSON.stringify(data[k])); return o; },
  async set(obj) { for (const [k, v] of Object.entries(obj)) data[k] = JSON.parse(JSON.stringify(v)); },
  async remove(keys) { for (const k of [].concat(keys)) delete data[k]; } }; }
const local = makeArea(), session = makeArea();
const L = { msg: [], installed: [] };
const authCalls = [], apiCalls = [];
let googleUser = 'jean@example.com';       // compte choisi dans la fenêtre Google
let silentOk = true;                        // renouvellement sans fenêtre possible ?
let tokenN = 0;
const tokenOwner = {};
const SITES = { 'jean@example.com': ['sc-domain:monsite.fr', 'https://www.autre-site.fr/'], 'agence@example.com': ['sc-domain:client.fr'] };
// 30 000 requêtes pour tester la pagination
const BIG = [
  ['chaussure légère', 120, 4000, 3.1], ['chaussures legeres pas cher', 40, 2500, 6.2],
  ['meilleure chaussure legere', 15, 900, 8.4], ['sac a dos', 60, 3000, 4.4], ['chaussure', 2, 300, 25]
];
BIG.push(['chaussure légère.', 0, 3, 3]); // variante avec un point : ne doit pas devenir la « requête exacte »
for (let i = 0; i < 29999; i++) BIG.push([`requete longue traine ${i}`, 0, 1, 50]);
const chrome = {
  storage: { local, session, onChanged: { addListener() {} } },
  tabs: { async create() { return { id: 1 }; }, async update() { return {}; }, async remove() {}, onRemoved: { addListener() {} } },
  windows: { async update() {}, async create() { return { tabs: [{ id: 2 }] }; } },
  alarms: { async create() {}, async clear() {}, onAlarm: { addListener() {} } },
  notifications: { create() {}, clear() {}, onClicked: { addListener() {} } },
  identity: {
    getRedirectURL: () => 'https://abcdefgh.chromiumapp.org/',
    async launchWebAuthFlow({ url, interactive }) {
      const u = new URL(url); authCalls.push({ interactive, prompt: u.searchParams.get('prompt'), hint: u.searchParams.get('login_hint'), scope: u.searchParams.get('scope'), redirect: u.searchParams.get('redirect_uri') });
      if (!interactive && !silentOk) throw new Error('User interaction required.');
      const who = u.searchParams.get('login_hint') && !interactive ? u.searchParams.get('login_hint') : googleUser;
      const tok = 'tok' + (++tokenN); tokenOwner[tok] = who;
      return `https://abcdefgh.chromiumapp.org/#access_token=${tok}&token_type=Bearer&expires_in=3599`;
    }
  },
  runtime: { lastError: undefined, onMessage: { addListener: (f) => L.msg.push(f) }, onInstalled: { addListener: (f) => L.installed.push(f) }, onStartup: { addListener() {} }, getURL: (p) => p },
  action: { onClicked: { addListener() {} } }
};
const revoked = new Set();
let pageCalls = 0, pageSwap = false;
async function fakeFetch(url, opts = {}) {
  const auth = (opts.headers || {}).Authorization || '';
  const tok = auth.replace('Bearer ', '');
  const who = tokenOwner[tok];
  apiCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null, who });
  const json = (status, obj) => ({ ok: status < 300, status, json: async () => obj });
  if (!who || revoked.has(tok)) return json(401, { error: { message: 'Invalid Credentials' } });
  if (url.includes('userinfo')) return json(200, { email: who });
  if (url.endsWith('/webmasters/v3/sites')) return json(200, { siteEntry: (SITES[who] || []).map((s) => ({ siteUrl: s, permissionLevel: 'siteOwner' })).concat([{ siteUrl: 'https://pas-verifie.fr/', permissionLevel: 'siteUnverifiedUser' }]) });
  const m = url.match(/sites\/(.+)\/searchAnalytics\/query$/);
  if (m) {
    const site = decodeURIComponent(m[1]);
    if (!(SITES[who] || []).includes(site)) return json(403, { error: { message: `User does not have sufficient permission for site '${site}'.` } });
    const b = JSON.parse(opts.body);
    if (!b.dimensions) return json(200, { rows: [{ keys: [], clicks: 999, impressions: 88888, ctr: 0.0112, position: 14.2 }] });
    if (b.dimensions.join() === 'query,page') {
      pageCalls++;
      const rows = [
        { keys: ['chaussure légère', 'https://www.monsite.fr/10-chaussures-legeres'], clicks: 100, impressions: 3000, ctr: .03, position: 3 },
        { keys: ['chaussure légère', pageSwap ? 'https://www.monsite.fr/blog/guide' : 'https://www.monsite.fr/blog/guide'], clicks: 20, impressions: 1000, ctr: .02, position: 6 },
        { keys: ['chaussures legeres pas cher', pageSwap ? 'https://www.monsite.fr/promo' : 'https://www.monsite.fr/10-chaussures-legeres'], clicks: 40, impressions: 2500, ctr: .016, position: 6.2 }
      ];
      return json(200, { rows });
    }
    const slice = BIG.slice(b.startRow, b.startRow + b.rowLimit).map((r) => ({ keys: [r[0]], clicks: r[1], impressions: r[2], ctr: r[1] / r[2], position: r[3] }));
    return json(200, { rows: slice });
  }
  return json(404, {});
}
const ctx = { chrome, console, structuredClone, URL, URLSearchParams, Date, Math, JSON, fetch: fakeFetch, setTimeout, clearTimeout,
  importScripts: (...f) => f.forEach((x) => vm.runInContext(fs.readFileSync(path.join(DIR, x), 'utf8'), ctx)) };
ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(DIR, 'background.js'), 'utf8'), ctx);
const emit = (msg) => new Promise((r) => L.msg.forEach((f) => f(msg, { tab: { id: 9 } }, r)));
const op = (name, args) => emit({ type: 'op', name, args });
const gsc = (name, args) => emit({ type: 'gsc', name, args });
let fails = 0; const check = (c, l) => { console.log((c ? '✔ ' : '✘ ') + l); if (!c) fails++; };

(async () => {
  let r = await gsc('gscConnect');
  check(!r.ok && /ID client/.test(r.error), 'sans ID client : message clair');
  r = await gsc('gscSaveClientId', { clientId: 'nimporte quoi' });
  check(!r.ok, 'ID client invalide refusé');
  r = await gsc('gscSaveClientId', { clientId: '1234-abc.apps.googleusercontent.com' });
  check(r.ok, 'ID client enregistré');
  r = await gsc('redirectUrl');
  check(r.result === 'https://abcdefgh.chromiumapp.org/', 'URI de redirection affichable : ' + r.result);

  r = await gsc('gscConnect');
  check(r.ok && r.result === 'jean@example.com', 'compte 1 connecté : ' + r.result);
  check(authCalls[0].interactive && authCalls[0].prompt === 'select_account consent' && /webmasters\.readonly/.test(authCalls[0].scope), 'fenêtre Google : choix du compte, lecture seule Search Console');
  googleUser = 'agence@example.com';
  r = await gsc('gscConnect');
  check(r.result === 'agence@example.com' && local.data.gscConfig.accounts.length === 2, 'compte 2 connecté (2 comptes)');
  check(!JSON.stringify(local.data).includes('tok'), 'jetons non stockés durablement (mémoire de session uniquement)');

  r = await gsc('gscSites', { email: 'jean@example.com' });
  check(r.ok && r.result.length === 2 && r.result[0].siteUrl === 'https://www.autre-site.fr/', 'propriétés du compte 1 (non vérifiées exclues)');

  const p1 = (await op('createProject', { name: 'Mon site', domain: 'monsite.fr' })).result.id;
  const p2 = (await op('createProject', { name: 'Client', domain: 'client.fr' })).result.id;
  await op('addKeywords', { projectId: p1, texts: ['chaussure legere', 'sac a dos'] });
  r = await gsc('gscSetProject', { projectId: p1, account: 'jean@example.com', siteUrl: 'sc-domain:monsite.fr', period: 28 });
  check(r.ok && r.result.period === 28, 'projet 1 → compte 1, sc-domain:monsite.fr, 28 jours');
  await gsc('gscSetProject', { projectId: p2, account: 'agence@example.com', siteUrl: 'sc-domain:client.fr', period: 90 });

  apiCalls.length = 0;
  r = await gsc('gscRefresh', { projectId: p1 });
  const d = local.data['gsc:' + p1];
  check(r.ok && d.rows.length === 30005, 'toutes les requêtes récupérées avec pagination (30 005 lignes)');
  check(apiCalls.filter((c) => c.body && c.body.dimensions && c.body.dimensions.join() === 'query').length === 2 && apiCalls.some((c) => c.body && c.body.startRow === 25000), 'deux pages de 25 000 demandées');
  check(d.totals.clicks === 999 && d.totals.impressions === 88888, 'totaux de la propriété');
  const today = new Date(); const y = new Date(today - 86400000);
  check(d.endDate === `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`, 'période jusqu’à hier : ' + d.startDate + ' → ' + d.endDate);
  const agg = ctx.PG.gscForKeyword(ctx.PG.gscIndex(d.rows), 'chaussure legere');
  check(agg.queries.length === 4 && agg.clicks === 175 && agg.impressions === 7403, 'mot-clé « chaussure legere » : 4 requêtes associées, 175 clics, 7 403 impressions');
  check(Math.abs(agg.position - (3.1 * 4000 + 6.2 * 2500 + 8.4 * 900 + 3 * 3) / 7403) < 0.01 && agg.exact[0] === 'chaussure légère', 'position moyenne pondérée par les impressions ; requête exacte trouvée');

  r = await gsc('gscRefresh', { projectId: p2 });
  check(r.ok && apiCalls.at(-1).who === 'agence@example.com', 'projet 2 interrogé avec le compte 2');

  const kw0 = (await local.get('projects')).projects[0].keywords[0].id;
  const pg0 = local.data['gscpg:' + kw0];
  check(pageCalls === 2 && pg0 && pg0.rows.length === 3 && pg0.rows[0][1].endsWith('/10-chaussures-legeres'), 'actualisation : URL par requête enregistrées pour chaque mot-clé (3 lignes requête → page)');
  check(agg.exact[2] === 4000, 'requête exacte = la variante qui a le plus d’impressions (pas « chaussure légère. »)');
  pageSwap = true;
  r = await gsc('gscPages', { projectId: p1, keywordId: kw0 });
  const pageCall = apiCalls.at(-1).body;
  check(r.ok && r.result.prevTop['chaussures legeres pas cher'].endsWith('/10-chaussures-legeres') && r.result.rows.some((x) => x[1].endsWith('/promo')), 'changement de page détecté par rapport à l’actualisation précédente');
  check(pageCall.dimensionFilterGroups[0].filters.length === 2 && pageCall.dimensionFilterGroups[0].filters[1].operator === 'includingRegex', 'filtre Search Console : un regex par mot, accents tolérés');

  // Mauvais compte pour une propriété
  await gsc('gscSetProject', { projectId: p2, account: 'jean@example.com', siteUrl: 'sc-domain:client.fr', period: 28 });
  r = await gsc('gscRefresh', { projectId: p2 });
  check(!r.ok && /Accès refusé/.test(r.error) && local.data['gsc:' + p2].error, 'propriété non accessible : erreur claire, anciennes données gardées');

  // Jeton expiré → renouvellement silencieux
  const t = session.data.gscTokens; t['jean@example.com'].exp = 0; await session.set({ gscTokens: t });
  authCalls.length = 0;
  r = await gsc('gscRefresh', { projectId: p1 });
  check(r.ok && authCalls.length === 1 && authCalls[0].interactive === false && authCalls[0].prompt === 'none' && authCalls[0].hint === 'jean@example.com', 'jeton expiré : renouvelé sans fenêtre');
  // Renouvellement impossible → demande de reconnexion (sans fenêtre en tâche de fond)
  const t2 = session.data.gscTokens; t2['jean@example.com'].exp = 0; await session.set({ gscTokens: t2 });
  silentOk = false;
  r = await gsc('gscRefresh', { projectId: p1, interactive: false });
  check(!r.ok && local.data['gsc:' + p1].needsAuth === true && local.data['gsc:' + p1].rows.length === 30005, 'compte déconnecté : « reconnexion nécessaire », données précédentes conservées');
  googleUser = 'jean@example.com';
  r = await gsc('gscRefresh', { projectId: p1, interactive: true });
  check(r.ok && !local.data['gsc:' + p1].needsAuth, 'reconnexion avec fenêtre puis actualisation');

  await gsc('gscDisconnect', { email: 'agence@example.com' });
  check(local.data.gscConfig.accounts.join() === 'jean@example.com', 'compte retiré');
  await op('deleteProject', { id: p1 });
  check(!('gsc:' + p1 in local.data) && !('gscpg:' + kw0 in local.data), 'données et URL Search Console supprimées avec le projet');

  console.log(fails ? `\n${fails} échec(s)` : '\nTous les tests passent');
  process.exit(fails ? 1 : 0);
})();
