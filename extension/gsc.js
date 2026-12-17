// SerPosition – connexion Google Search Console (chargé par le moteur)
// Plusieurs comptes Google possibles : chaque projet choisit son compte et sa propriété.
// Les jetons d'accès (valables 1 h) restent en mémoire de session et se renouvellent sans fenêtre
// tant que la personne reste connectée à ce compte Google dans Chrome.

const GSC_API = 'https://www.googleapis.com/webmasters/v3';
const GSC_SCOPES = 'https://www.googleapis.com/auth/webmasters.readonly openid email';
const GSC_MAX_ROWS = 100000;
const GSC_PERIODS = [7, 28, 90, 180];

class GscAuthError extends Error {}

async function gscConfig() {
  const { gscConfig: cfg = { clientId: '', accounts: [] } } = await chrome.storage.local.get('gscConfig');
  return cfg;
}

async function saveGscConfig(cfg) {
  await chrome.storage.local.set({ gscConfig: cfg });
}

async function getTokens() {
  const { gscTokens = {} } = await chrome.storage.session.get('gscTokens');
  return gscTokens;
}

async function saveToken(email, token, exp) {
  const t = await getTokens();
  t[email] = { token, exp };
  await chrome.storage.session.set({ gscTokens: t });
}

// Fenêtre de connexion Google (interactive) ou renouvellement silencieux (prompt=none)
async function authFlow({ interactive, email }) {
  const cfg = await gscConfig();
  if (!cfg.clientId) throw new Error('Renseignez d’abord l’ID client OAuth dans les réglages Search Console.');
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: GSC_SCOPES,
    include_granted_scopes: 'true'
  });
  if (email) params.set('login_hint', email);
  params.set('prompt', interactive ? (email ? 'consent' : 'select_account consent') : 'none');

  let responseUrl;
  try {
    responseUrl = await chrome.identity.launchWebAuthFlow({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString(),
      interactive
    });
  } catch (e) {
    if (!interactive) throw new GscAuthError('Reconnexion au compte Google nécessaire.');
    throw new Error('Connexion Google annulée ou refusée. Si Google a affiché « Accès bloqué » (erreur 403 : access_denied), ajoutez cette adresse aux utilisateurs test : étape 4 du guide ci-dessus.');
  }
  const frag = new URLSearchParams(new URL(responseUrl).hash.slice(1));
  if (frag.get('error')) {
    if (!interactive) throw new GscAuthError('Reconnexion au compte Google nécessaire.');
    const err = frag.get('error');
    if (err === 'access_denied') throw new Error('Google a refusé l’accès (access_denied) : ajoutez cette adresse aux utilisateurs test (étape 4 du guide), ou acceptez l’autorisation demandée.');
    throw new Error(`Google a refusé la connexion (${err}).`);
  }
  const token = frag.get('access_token');
  if (!token) throw new Error('Google n’a pas renvoyé de jeton d’accès.');
  const exp = Date.now() + (Number(frag.get('expires_in')) || 3600) * 1000 - 60000;

  const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` }
  }).then((r) => (r.ok ? r.json() : {}));
  const realEmail = (info.email || email || '').toLowerCase();
  if (!realEmail) throw new Error('Impossible de lire l’adresse du compte Google.');
  if (email && realEmail !== email.toLowerCase()) {
    throw new Error(`Vous vous êtes connecté avec ${realEmail} au lieu de ${email}.`);
  }
  await saveToken(realEmail, token, exp);
  const c2 = await gscConfig();
  if (!c2.accounts.includes(realEmail)) {
    c2.accounts.push(realEmail);
    await saveGscConfig(c2);
  }
  return { email: realEmail, token };
}

const pendingAuth = new Map(); // un seul renouvellement à la fois par compte

async function getAccessToken(email, interactive = false) {
  const t = (await getTokens())[email];
  if (t && t.exp > Date.now()) return t.token;
  const key = email + (interactive ? '#i' : '');
  if (pendingAuth.has(key)) return pendingAuth.get(key);
  const p = (async () => {
    try {
      return (await authFlow({ interactive: false, email })).token;
    } catch (e) {
      if (!interactive) throw e;
      return (await authFlow({ interactive: true, email })).token;
    }
  })();
  pendingAuth.set(key, p);
  try { return await p; } finally { pendingAuth.delete(key); }
}

async function gscFetch(email, path, body, interactive) {
  const call = async (token) => fetch(GSC_API + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let res = await call(await getAccessToken(email, interactive));
  if (res.status === 401) {
    // Jeton expiré ou révoqué : un renouvellement, puis on abandonne
    const tokens = await getTokens();
    delete tokens[email];
    await chrome.storage.session.set({ gscTokens: tokens });
    res = await call(await getAccessToken(email, interactive));
  }
  if (!res.ok) {
    let msg = `Erreur Search Console (${res.status})`;
    try {
      const j = await res.json();
      if (j.error && j.error.message) msg = j.error.message;
    } catch (e) { /* réponse non JSON */ }
    if (res.status === 401) throw new GscAuthError('Reconnexion au compte Google nécessaire.');
    if (res.status === 403) msg = `Accès refusé par Search Console : ${msg}`;
    throw new Error(msg);
  }
  return res.json();
}

async function gscListSites(email, interactive) {
  const j = await gscFetch(email, '/sites', null, interactive);
  return (j.siteEntry || [])
    .filter((s) => s.permissionLevel !== 'siteUnverifiedUser')
    .map((s) => ({ siteUrl: s.siteUrl, permissionLevel: s.permissionLevel }))
    .sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

function isoDay(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function gscRange(period) {
  const end = Date.now() - 86400000; // jusqu'à hier (données récentes incluses)
  return { startDate: isoDay(end - (period - 1) * 86400000), endDate: isoDay(end) };
}

const siteQueryPath = (siteUrl) => `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;

// Toutes les requêtes de la propriété sur la période (pagination par 25 000)
async function gscQueries(email, siteUrl, range, interactive) {
  const rows = [];
  for (let startRow = 0; startRow < GSC_MAX_ROWS; startRow += 25000) {
    const j = await gscFetch(email, siteQueryPath(siteUrl), {
      ...range, dimensions: ['query'], type: 'web', dataState: 'all', rowLimit: 25000, startRow
    }, interactive);
    const page = j.rows || [];
    for (const r of page) rows.push([r.keys[0], r.clicks, r.impressions, Math.round(r.position * 10) / 10]);
    if (page.length < 25000) break;
  }
  return rows;
}

async function gscTotals(email, siteUrl, range, interactive) {
  const j = await gscFetch(email, siteQueryPath(siteUrl), { ...range, type: 'web', dataState: 'all' }, interactive);
  const r = (j.rows || [])[0];
  return r ? { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position } : { clicks: 0, impressions: 0, ctr: 0, position: null };
}

// Met à jour les données Search Console d'un projet (clé gsc:<id du projet>)
async function gscRefreshProject(projectId, interactive = false) {
  const projects = await getProjects();
  const p = findProject(projects, projectId);
  if (!p.gsc || !p.gsc.account || !p.gsc.siteUrl) throw new Error('Search Console non connectée à ce projet.');
  const key = 'gsc:' + projectId;
  const { [key]: prev = {} } = await chrome.storage.local.get(key);
  try {
    const range = gscRange(p.gsc.period || 28);
    const [totals, rows] = await Promise.all([
      gscTotals(p.gsc.account, p.gsc.siteUrl, range, interactive),
      gscQueries(p.gsc.account, p.gsc.siteUrl, range, interactive)
    ]);
    const data = { fetchedAt: Date.now(), siteUrl: p.gsc.siteUrl, account: p.gsc.account, period: p.gsc.period || 28, ...range, totals, rows, error: null };
    await chrome.storage.local.set({ [key]: data });
    const pagesFailed = await gscRefreshAllPages(p, interactive);
    return { rows: rows.length, totals, pagesFailed };
  } catch (e) {
    await chrome.storage.local.set({
      [key]: { ...prev, error: e.message, needsAuth: e instanceof GscAuthError, errorAt: Date.now() }
    });
    throw e;
  }
}

// URL par requête : pour chaque mot-clé, les lignes (requête, page) de ses requêtes associées,
// enregistrées dans gscpg:<id du mot-clé>, avec les pages principales de l'actualisation précédente
const pagesKey = (kwId) => 'gscpg:' + kwId;

function topPages(rows) {
  const best = {};
  for (const r of rows) if (!best[r[0]] || r[3] > best[r[0]][1]) best[r[0]] = [r[1], r[3]];
  return Object.fromEntries(Object.entries(best).map(([q, [page]]) => [q, page]));
}

async function gscFetchKeywordPages(p, k, interactive) {
  const words = PG.tokens(k.text).slice(0, 8);
  if (!words.length) return null;
  const body = {
    ...gscRange(p.gsc.period || 28), type: 'web', dataState: 'all', rowLimit: 25000,
    dimensions: ['query', 'page'],
    dimensionFilterGroups: [{ groupType: 'and', filters: words.map((w) => ({ dimension: 'query', operator: 'includingRegex', expression: PG.wordRegex(w) })) }]
  };
  const rows = [];
  for (let startRow = 0; startRow < 50000; startRow += 25000) {
    const j = await gscFetch(p.gsc.account, siteQueryPath(p.gsc.siteUrl), { ...body, startRow }, interactive);
    const page = j.rows || [];
    for (const r of page) rows.push([r.keys[0], r.keys[1], r.clicks, r.impressions, Math.round(r.position * 10) / 10]);
    if (page.length < 25000) break;
  }
  // Mêmes règles que les chiffres du mot-clé : tous les mots présents (accents, pluriels)
  const kt = PG.tokens(k.text);
  const kept = rows
    .filter((r) => { const t = PG.tokens(r[0]); return kt.every((w) => t.some((q) => PG.sameToken(q, w))); })
    .sort((a, b) => b[3] - a[3]);
  const key = pagesKey(k.id);
  const { [key]: prev } = await chrome.storage.local.get(key);
  const data = {
    fetchedAt: Date.now(), period: p.gsc.period || 28, rows: kept,
    prevTop: prev && prev.rows ? topPages(prev.rows) : {}, prevAt: prev ? prev.fetchedAt : null
  };
  await chrome.storage.local.set({ [key]: data });
  return data;
}

// Pages de tous les mots-clés du projet (3 à la fois)
async function gscRefreshAllPages(p, interactive) {
  const kws = p.keywords.slice(0, 500);
  let i = 0, failed = 0;
  const worker = async () => {
    while (i < kws.length) {
      const k = kws[i++];
      try { await gscFetchKeywordPages(p, k, interactive); } catch (e) {
        if (e instanceof GscAuthError) throw e;
        failed++;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return failed;
}

const gscOps = {
  async gscSaveClientId({ clientId }) {
    const cfg = await gscConfig();
    cfg.clientId = String(clientId || '').trim();
    if (cfg.clientId && !/\.apps\.googleusercontent\.com$/.test(cfg.clientId)) {
      throw new Error('L’ID client doit se terminer par .apps.googleusercontent.com');
    }
    await saveGscConfig(cfg);
    return cfg.clientId;
  },
  async gscConnect() {
    return (await authFlow({ interactive: true })).email;
  },
  async gscDisconnect({ email }) {
    const cfg = await gscConfig();
    cfg.accounts = cfg.accounts.filter((a) => a !== email);
    await saveGscConfig(cfg);
    const t = await getTokens();
    delete t[email];
    await chrome.storage.session.set({ gscTokens: t });
    return true;
  },
  async gscSites({ email }) {
    return gscListSites(email, true);
  },
  async gscSetProject({ projectId, account, siteUrl, period }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    if (!account || !siteUrl) {
      delete p.gsc;
      await setProjects(projects);
      await chrome.storage.local.remove(['gsc:' + projectId, ...p.keywords.map((k) => pagesKey(k.id))]);
      return null;
    }
    const per = GSC_PERIODS.includes(Number(period)) ? Number(period) : 28;
    p.gsc = { account, siteUrl, period: per };
    await setProjects(projects);
    return p.gsc;
  },
  async gscRefresh({ projectId, interactive }) {
    return gscRefreshProject(projectId, !!interactive);
  },
  async gscPages({ projectId, keywordId }) {
    const projects = await getProjects();
    const p = findProject(projects, projectId);
    const k = p.keywords.find((x) => x.id === keywordId);
    if (!k || !p.gsc) throw new Error('Search Console non connectée à ce projet.');
    return gscFetchKeywordPages(p, k, true);
  },
  redirectUrl() {
    return chrome.identity.getRedirectURL();
  }
};
