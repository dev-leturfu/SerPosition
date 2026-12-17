// SerPosition – analyses partagées par le tableau de bord et le rapport
// (visibilité, concurrents, cannibalisation, éléments Google, opportunités Search Console).
self.PA = (() => {
  'use strict';

  const DAY = 86400000;
  // Couleurs catégorielles validées, dans l'ordre : vous, puis chaque concurrent
  const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];

  function dayKey(t) {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function lastCheck(k, before) {
    for (let i = k.checks.length - 1; i >= 0; i--) {
      if (!before || k.checks[i].t <= before) return k.checks[i];
    }
    return null;
  }

  function firstCheck(k, after) {
    return k.checks.find((c) => c.t >= after) || null;
  }

  // ---------- Visibilité : part des clics estimés (100 % = tous les mots-clés en 1re position) ----------
  function visibility(p, opts = {}) {
    const comps = p.competitors || [];
    const days = new Map();
    for (const k of p.keywords) {
      const lastOfDay = new Map();
      for (const c of k.checks) {
        if ((opts.from && c.t < opts.from) || (opts.to && c.t > opts.to)) continue;
        lastOfDay.set(dayKey(c.t), c);
      }
      for (const [d, c] of lastOfDay) {
        let e = days.get(d);
        if (!e) days.set(d, (e = { day: d, t: c.t, n: 0, you: 0, comp: {}, known: {} }));
        e.n++;
        e.you += PG.ctrWeight(c.pos);
        if (!c.cp) continue;
        for (const dom of comps) {
          const v = PG.compPos(c, comps, dom);
          if (v === undefined) continue;
          e.known[dom] = true;
          e.comp[dom] = (e.comp[dom] || 0) + PG.ctrWeight(v);
        }
      }
    }
    const max = PG.ctrWeight(1);
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((e) => ({
      day: e.day, t: e.t, n: e.n,
      you: (e.you / (e.n * max)) * 100,
      comp: Object.fromEntries(comps.map((d) => [d, e.known[d] ? ((e.comp[d] || 0) / (e.n * max)) * 100 : null]))
    }));
  }

  // Tableau comparatif sur le dernier relevé de chaque mot-clé
  function competitorTable(p, at) {
    const comps = p.competitors || [];
    const make = (domain, you) => ({ domain, you, known: 0, found: 0, sum: 0, top3: 0, top10: 0, ahead: 0, score: 0 });
    const rows = [make(p.domain, true), ...comps.map((d) => make(d, false))];
    const max = PG.ctrWeight(1);
    let n = 0;
    for (const k of p.keywords) {
      const c = lastCheck(k, at);
      if (!c) continue;
      n++;
      const add = (row, pos) => {
        row.known++;
        row.score += PG.ctrWeight(pos);
        if (!pos) return;
        row.found++; row.sum += pos;
        if (pos <= 3) row.top3++;
        if (pos <= 10) row.top10++;
      };
      add(rows[0], c.pos);
      comps.forEach((d, i) => {
        const cp = PG.compPos(c, comps, d);
        if (cp === undefined) return;
        add(rows[i + 1], cp);
        if (cp && (!c.pos || cp < c.pos)) rows[i + 1].ahead++;
      });
    }
    for (const r of rows) {
      r.avg = r.found ? r.sum / r.found : null;
      r.vis = n ? (r.score / (n * max)) * 100 : 0;
    }
    return { rows, n };
  }

  // ---------- Cannibalisation : plusieurs pages du site sur le même mot-clé ----------
  function cannibalization(p, days = 30, now = Date.now()) {
    const since = now - days * DAY;
    const out = [];
    for (const k of p.keywords) {
      const recent = k.checks.filter((c) => c.t >= since);
      if (!recent.length) continue;
      const pages = new Map();
      const page = (u) => {
        const key = PG.normUrl(u);
        if (!pages.has(key)) pages.set(key, { url: u, main: 0, extra: 0, best: null, lastSeen: 0 });
        return pages.get(key);
      };
      let switches = 0, prevUrl = null;
      for (const c of recent) {
        if (c.url) {
          const e = page(c.url);
          e.main++;
          e.lastSeen = Math.max(e.lastSeen, c.t);
          if (c.pos && (!e.best || c.pos < e.best)) e.best = c.pos;
          if (prevUrl && !PG.sameUrl(prevUrl, c.url)) switches++;
          prevUrl = c.url;
        }
        for (const [pos, u] of c.alt || []) {
          const e = page(u);
          e.extra++;
          e.lastSeen = Math.max(e.lastSeen, c.t);
          if (!e.best || pos < e.best) e.best = pos;
        }
      }
      if (pages.size < 2) continue;
      const last = recent[recent.length - 1];
      const double = !!(last.alt && last.alt.length);
      out.push({
        k, switches, double, checks: recent.length, lastUrl: last.url || null,
        pages: [...pages.values()].sort((a, b) => (b.main + b.extra) - (a.main + a.extra) || b.lastSeen - a.lastSeen),
        severity: (double ? 100 : 0) + switches * 10 + pages.size
      });
    }
    return out.sort((a, b) => b.severity - a.severity);
  }

  // ---------- Éléments de la page Google ----------
  function featuresOverview(p) {
    const counts = Object.fromEntries(PG.FEATURES.map((f) => [f.key, { present: 0, yours: 0 }]));
    const rows = [];
    let measured = 0;
    for (const k of p.keywords) {
      const c = [...k.checks].reverse().find((x) => x.f);
      if (!c) { rows.push({ k, f: null }); continue; }
      measured++;
      for (const [key, v] of Object.entries(c.f)) {
        if (!counts[key]) continue;
        counts[key].present++;
        if (v === 2) counts[key].yours++;
      }
      rows.push({ k, f: c.f, t: c.t });
    }
    return { counts, rows, measured };
  }

  // ---------- Opportunités Search Console ----------
  function canonical(text) {
    return PG.tokens(text).map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w)).sort().join(' ');
  }

  function opportunities(p, gsc, opts = {}) {
    const rows = (gsc && gsc.rows) || [];
    const tracked = new Set(p.keywords.map((k) => canonical(k.text)));
    const kwTokens = p.keywords.map((k) => ({ k, t: PG.tokens(k.text) })).filter((x) => x.t.length);
    const assoc = (q) => {
      const qt = PG.tokens(q);
      const hit = kwTokens.find(({ t }) => t.every((w) => qt.some((x) => PG.sameToken(x, w))));
      return hit ? hit.k : null;
    };
    const minImpr = opts.minImpr || 10;
    const untracked = [];
    const quick = [];
    for (const r of rows) {
      const [q, clicks, impr, pos] = r;
      const isTracked = tracked.has(canonical(q));
      if (!isTracked && impr >= 1) untracked.push({ q, clicks, impr, pos });
      if (pos >= 8 && pos <= 20 && impr >= minImpr) quick.push({ q, clicks, impr, pos, tracked: isTracked });
    }
    untracked.sort((a, b) => b.impr - a.impr || b.clicks - a.clicks);
    quick.sort((a, b) => b.impr - a.impr || a.pos - b.pos);
    // Mot-clé suivi qui « contient » la requête : calculé à la demande, pour les lignes affichées
    const withAssoc = (u) => { if (u.assoc === undefined) { const k = assoc(u.q); u.assoc = k ? k.text : null; } return u; };
    if (opts.limit) untracked.slice(0, opts.limit).forEach(withAssoc);
    return { untracked, untrackedTotal: untracked.length, quick, quickTotal: quick.length, withAssoc };
  }

  // ---------- Mouvements sur une période (rapport) ----------
  function movements(p, from, to) {
    const out = [];
    for (const k of p.keywords) {
      const a = firstCheck(k, from);
      const b = lastCheck(k, to);
      if (!b || b.t < from) continue;
      const start = a && a.t <= to ? a : null;
      let delta = null;
      if (start && start.pos && b.pos) delta = start.pos - b.pos;
      out.push({ k, start, end: b, delta, gained: start && !start.pos && b.pos, lost: start && start.pos && !b.pos });
    }
    return out;
  }

  return { COLORS, DAY, dayKey, lastCheck, firstCheck, visibility, competitorTable, cannibalization, featuresOverview, opportunities, canonical, movements };
})();
