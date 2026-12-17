// Fonctions partagées entre le moteur, le tableau de bord et les pages Google.
self.PG = (() => {
  'use strict';

  const ENGINES = {
    fr: { host: 'google.fr', hl: 'fr', label: 'France' },
    be: { host: 'google.be', hl: 'fr', label: 'Belgique' },
    ch: { host: 'google.ch', hl: 'fr', label: 'Suisse' },
    ca: { host: 'google.ca', hl: 'fr', label: 'Canada' },
    lu: { host: 'google.lu', hl: 'fr', label: 'Luxembourg' },
    us: { host: 'google.com', hl: 'en', label: 'États-Unis' },
    gb: { host: 'google.co.uk', hl: 'en', label: 'Royaume-Uni' },
    de: { host: 'google.de', hl: 'de', label: 'Allemagne' },
    es: { host: 'google.es', hl: 'es', label: 'Espagne' },
    it: { host: 'google.it', hl: 'it', label: 'Italie' }
  };

  function normalizeDomain(input) {
    return String(input || '').trim().toLowerCase()
      .replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
  }

  function normalizeKeyword(input) {
    return String(input || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function hostMatches(host, domain) {
    host = String(host || '').toLowerCase().replace(/^www\./, '');
    return host === domain || host.endsWith('.' + domain);
  }

  function searchUrl(country, keyword, start) {
    const e = ENGINES[country] || ENGINES.fr;
    let url = `https://www.${e.host}/search?q=${encodeURIComponent(keyword)}&hl=${e.hl}&gl=${country}&pws=0`;
    if (start) url += `&start=${start}`;
    return url;
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------- URLs ----------

  function normUrl(u) {
    try {
      const x = new URL(u);
      return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search).toLowerCase();
    } catch (e) {
      return String(u || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
    }
  }

  function sameUrl(a, b) {
    return !!a && !!b && normUrl(a) === normUrl(b);
  }

  // ---------- Programmation ----------

  // Jours au format JavaScript : 0 = dimanche … 6 = samedi
  const DAYS = [
    { d: 1, short: 'Lun', long: 'lundi' }, { d: 2, short: 'Mar', long: 'mardi' },
    { d: 3, short: 'Mer', long: 'mercredi' }, { d: 4, short: 'Jeu', long: 'jeudi' },
    { d: 5, short: 'Ven', long: 'vendredi' }, { d: 6, short: 'Sam', long: 'samedi' },
    { d: 0, short: 'Dim', long: 'dimanche' }
  ];

  function parseTime(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    return h > 23 || mi > 59 ? null : { h, mi };
  }

  function scheduleActive(s) {
    return !!(s && s.enabled && Array.isArray(s.days) && s.days.length && parseTime(s.time));
  }

  // Prochain créneau strictement après `from`
  function nextSlot(s, from = Date.now()) {
    if (!scheduleActive(s)) return null;
    const t = parseTime(s.time);
    const b = new Date(from);
    for (let i = 0; i <= 7; i++) {
      const x = new Date(b.getFullYear(), b.getMonth(), b.getDate() + i, t.h, t.mi, 0, 0);
      if (s.days.includes(x.getDay()) && x.getTime() > from) return x.getTime();
    }
    return null;
  }

  // Dernier créneau passé (ou égal à `now`)
  function lastSlot(s, now = Date.now()) {
    if (!scheduleActive(s)) return null;
    const t = parseTime(s.time);
    const b = new Date(now);
    for (let i = 0; i <= 7; i++) {
      const x = new Date(b.getFullYear(), b.getMonth(), b.getDate() - i, t.h, t.mi, 0, 0);
      if (s.days.includes(x.getDay()) && x.getTime() <= now) return x.getTime();
    }
    return null;
  }

  function describeSchedule(s) {
    if (!scheduleActive(s)) return 'désactivée';
    const set = new Set(s.days);
    const idx = DAYS.map((x, i) => (set.has(x.d) ? i : -1)).filter((i) => i >= 0); // ordre lundi → dimanche
    const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
    let days;
    if (set.size === 7) days = 'tous les jours';
    else if (idx.length === 1) days = `le ${DAYS[idx[0]].long}`;
    else if (contiguous && idx.length >= 3) days = `du ${DAYS[idx[0]].long} au ${DAYS[idx[idx.length - 1]].long}`;
    else days = idx.map((i) => DAYS[i].short.toLowerCase()).join(', ');
    return `${days} à ${s.time}`;
  }

  // ---------- Search Console : requêtes associées à un mot-clé ----------

  function tokens(str) {
    return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/).filter(Boolean);
  }

  // « chaussure » correspond aussi à « chaussures », « jeu » à « jeux »
  function sameToken(a, b) {
    return a === b || a + 's' === b || b + 's' === a || a + 'x' === b || b + 'x' === a;
  }

  // rows : [[requête, clics, impressions, position]] → index préparé une fois
  function gscIndex(rows) {
    return rows.map((r) => ({ r, t: tokens(r[0]) }));
  }

  // Requête associée = contient tous les mots du mot-clé (ordre libre, accents ignorés)
  function gscForKeyword(index, text) {
    const kt = tokens(text);
    if (!kt.length || !index) return null;
    const exactKey = kt.join(' ');
    let clicks = 0, impressions = 0, posW = 0, exact = null;
    const queries = [];
    for (const { r, t } of index) {
      if (!kt.every((w) => t.some((q) => sameToken(q, w)))) continue;
      queries.push(r);
      clicks += r[1];
      impressions += r[2];
      posW += r[3] * r[2];
      // Plusieurs variantes (accents, ponctuation) : on garde celle qui a le plus d'impressions
      if (t.join(' ') === exactKey && (!exact || r[2] > exact[2])) exact = r;
    }
    return {
      clicks, impressions,
      ctr: impressions ? clicks / impressions : 0,
      position: impressions ? posW / impressions : null,
      queries, exact
    };
  }

  // Expression RE2 qui trouve un mot quel que soit l'accent ou le pluriel
  function wordRegex(word) {
    const map = { a: '[aàâä]', e: '[eéèêë]', i: '[iîï]', o: '[oôö]', u: '[uùûü]', c: '[cç]', y: '[yÿ]' };
    return '(?i)' + [...word].map((ch) => map[ch] || ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '[sx]?';
  }

  // ---------- Concurrents, pages en double, visibilité ----------

  function hostOfUrl(u) {
    try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; }
  }

  // Liste de domaines saisie (un par ligne, virgules acceptées) → domaines propres, sans doublon
  function cleanDomains(input, exclude, max = 5) {
    const raw = Array.isArray(input) ? input : String(input || '').split(/[\n,;]+/);
    const out = [];
    for (const d of raw.map(normalizeDomain)) {
      if (!d || !d.includes('.') || !/^[\p{L}\p{N}.-]+$/u.test(d) || out.includes(d) || (exclude && hostMatches(d, exclude))) continue;
      out.push(d);
    }
    return out.slice(0, max);
  }

  // Position de chaque concurrent dans une SERP enregistrée, dans l'ordre des concurrents du projet
  // (format compact : 0 = absent des résultats lus)
  function competitorPositions(urls, competitors) {
    const hosts = (urls || []).map(hostOfUrl);
    return (competitors || []).map((d) => hosts.findIndex((h) => hostMatches(h, d)) + 1);
  }

  // Position d'un concurrent dans un relevé : nombre, null (absent) ou undefined (inconnue)
  function compPos(check, competitors, domain) {
    if (!check || !check.cp) return undefined;
    if (Array.isArray(check.cp)) {
      const i = (competitors || []).indexOf(domain);
      return i < 0 || i >= check.cp.length ? undefined : check.cp[i] || null;
    }
    return domain in check.cp ? check.cp[domain] : undefined; // premier format de la 2.2
  }

  // Autres pages du site présentes dans la même SERP (positionnement double)
  function ownExtra(urls, domain, mainUrl) {
    const out = [];
    let mainSkipped = false;
    (urls || []).forEach((u, i) => {
      if (!hostMatches(hostOfUrl(u), domain)) return;
      if (!mainSkipped && (!mainUrl || sameUrl(u, mainUrl))) { mainSkipped = true; return; }
      out.push([i + 1, u]);
    });
    return out.slice(0, 5);
  }

  // Taux de clic estimés par position (moyennes publiques, ordre de grandeur) : sert au score de visibilité
  const CTR = [0, 31.7, 24.7, 18.7, 13.6, 9.5, 6.2, 4.2, 3.1, 3.0, 2.5];
  function ctrWeight(pos) {
    if (!pos) return 0;
    if (pos <= 10) return CTR[pos];
    if (pos <= 20) return 1;
    if (pos <= 30) return 0.4;
    return 0.1;
  }

  // Éléments de la page Google repérés sur la page 1
  const FEATURES = [
    { key: 'fs', label: 'Position 0', long: 'Extrait optimisé (position 0)' },
    { key: 'paa', label: 'Autres questions', long: '« Autres questions posées »' },
    { key: 'local', label: 'Pack local', long: 'Pack local (carte et fiches)' },
    { key: 'video', label: 'Vidéos', long: 'Bloc vidéos' },
    { key: 'images', label: 'Images', long: 'Bloc images' },
    { key: 'news', label: 'À la une', long: 'Actualités « À la une »' }
  ];

  // { fs: [hôtes], … } reçu de la page → { fs: 1 ou 2 (2 = le site y figure), … }
  function featureFlags(features, domain) {
    if (!features) return null;
    const out = {};
    for (const f of FEATURES) {
      const hosts = features[f.key];
      if (!Array.isArray(hosts)) continue;
      out[f.key] = hosts.some((h) => hostMatches(h, domain)) ? 2 : 1;
    }
    return out;
  }

  return {
    hostOfUrl, cleanDomains, competitorPositions, compPos, ownExtra, ctrWeight, FEATURES, featureFlags,
    tokens, sameToken, gscIndex, gscForKeyword, wordRegex,
    ENGINES, DAYS, normalizeDomain, normalizeKeyword, hostMatches, searchUrl, uid,
    normUrl, sameUrl, parseTime, scheduleActive, nextSlot, lastSlot, describeSchedule
  };
})();
