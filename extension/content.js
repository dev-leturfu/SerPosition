// SerPosition – page de résultats
// Numérote les résultats naturels, repère les domaines des projets
// et transmet les résultats au moteur de l'extension.
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const keyword = (params.get('q') || '').trim();
  if (!keyword) return;

  // Uniquement l'onglet « Tous » / « Web » (pas Images, Actualités, Vidéos…)
  const tbm = params.get('tbm');
  const udm = params.get('udm');
  if (tbm || (udm && udm !== '14')) return;

  const start = parseInt(params.get('start') || '0', 10) || 0;
  const engine = location.hostname.replace(/^www\./, '');
  const gl = (params.get('gl') || '').toLowerCase();

  // Blocs qui ne sont pas des résultats naturels
  const EXCLUDED = [
    '#tads', '#tadsb', '#bottomads', '[data-text-ad]', '.commercial-unit-desktop-top',
    '.related-question-pair', '[data-initq]', '[jsname="N760b"]', // « Autres questions posées »
    'g-section-with-header', 'g-scrolling-carousel', 'block-component'
  ].join(',');

  function isGoogleHost(h) {
    return /(^|\.)google\.[a-z.]+$/.test(h) || h.endsWith('googleusercontent.com') || h.endsWith('gstatic.com');
  }

  function resultUrl(a) {
    try {
      let u = new URL(a.href, location.href);
      if (isGoogleHost(u.hostname) && u.pathname === '/url') {
        const target = u.searchParams.get('q') || u.searchParams.get('url');
        if (target) u = new URL(target);
      }
      if (!/^https?:$/.test(u.protocol) || isGoogleHost(u.hostname)) return null;
      return u;
    } catch (e) {
      return null;
    }
  }

  function getOrganicResults() {
    const root = document.querySelector('#rso') || document.querySelector('#search');
    if (!root) return [];
    const seen = new Set();
    const results = [];
    for (const h3 of root.querySelectorAll('a h3')) {
      if (!h3.getClientRects().length) continue;
      const a = h3.closest('a');
      if (!a || a.closest(EXCLUDED)) continue;
      const u = resultUrl(a);
      if (!u) continue;
      const key = u.origin + u.pathname + u.search;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        h3,
        box: a.closest('[data-hveid]') || a.closest('.MjjYud') || a.parentElement,
        url: u.href,
        host: u.hostname.replace(/^www\./, '')
      });
    }
    return results;
  }

  // ---------- Éléments de la page Google (page 1) ----------
  // Google change souvent son code : plusieurs indices par élément, et un titre de bloc en secours.

  const FEATURE_SELECTORS = {
    fs: 'block-component, .xpdopen .ifM9O, .c2xzTb, .V3FYCf, [data-attrid="FeaturedSnippet"]',
    paa: '.related-question-pair, [data-initq], [jsname="N760b"], [jsname="yEVEwb"]',
    local: '#lu_map, .rllt__details, .VkpGBb, [data-local-attribute], a[href*="/maps/place/"]',
    video: 'video-voyager, [data-vid], .RzdJxc',
    images: '#imagebox_bigimages, #iur, [data-lpage]',
    news: 'g-section-with-header [data-news-doc-id], .JJZKK, .IJl0Z'
  };
  const FEATURE_TITLES = {
    paa: /^(autres questions posées|people also ask|ähnliche fragen|otras preguntas|altre domande)/i,
    local: /^(lieux|places|adresses|orte|lugares|luoghi)$/i,
    video: /^(vidéos|videos|vídeos|video)$/i,
    images: /^(images|bilder|imágenes|immagini)( pour|\s|$)/i,
    news: /^(à la une|top stories|schlagzeilen|noticias destacadas|notizie principali)$/i
  };

  function blockOf(el) {
    return el.closest('.MjjYud, [data-hveid], g-section-with-header, block-component') || el.parentElement || el;
  }

  function hostsIn(blocks) {
    const hosts = new Set();
    for (const b of blocks) {
      for (const a of b.querySelectorAll('a[href]')) {
        const u = resultUrl(a);
        if (u) hosts.add(u.hostname.replace(/^www\./, '').toLowerCase());
        if (hosts.size >= 12) break;
      }
    }
    return [...hosts];
  }

  function detectFeatures() {
    const root = document.querySelector('#rcnt') || document.querySelector('#search') || document.body;
    const headings = [...root.querySelectorAll('[role="heading"], h2, h3, .mgAbYb')]
      .filter((h) => !h.closest('#tads, #tadsb, #bottomads'));
    const out = {};
    for (const [key, sel] of Object.entries(FEATURE_SELECTORS)) {
      let blocks = [...root.querySelectorAll(sel)]
        .filter((el) => !el.closest('#tads, #tadsb, #bottomads') && el.getClientRects().length)
        .map(blockOf);
      const title = FEATURE_TITLES[key];
      if (!blocks.length && title) {
        blocks = headings.filter((h) => title.test((h.textContent || '').trim())).map(blockOf);
      }
      if (blocks.length) out[key] = hostsIn([...new Set(blocks)]);
    }
    return out;
  }

  // Une page Google inattendue ne doit jamais bloquer la lecture des positions
  function safeFeatures() {
    try { return detectFeatures(); } catch (e) { console.warn('[SerPosition] éléments Google', e); return null; }
  }

  // ---------- Affichage ----------

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function decorate(results, domains) {
    document.querySelectorAll('.spc-rank').forEach((el) => el.remove());
    document.querySelectorAll('.spc-hit').forEach((el) => el.classList.remove('spc-hit'));
    results.forEach((r, i) => {
      const badge = document.createElement('span');
      badge.className = 'spc-rank';
      badge.textContent = String(start + i + 1);
      r.h3.insertAdjacentElement('afterbegin', badge);
      if (domains.some((d) => PG.hostMatches(r.host, d))) {
        r.box.classList.add('spc-hit');
        badge.classList.add('spc-rank-hit');
      }
    });
  }

  let panelClosed = false;

  function renderPanel(results, domains) {
    if (panelClosed) return;
    let panel = document.getElementById('spc-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'spc-panel';
      document.body.appendChild(panel);
    }
    const from = start + 1;
    const to = start + results.length;
    const rows = domains.length
      ? domains.map((d) => {
          const i = results.findIndex((r) => PG.hostMatches(r.host, d));
          const value = i >= 0
            ? `<b class="spc-pos">#${start + i + 1}</b>`
            : `<span class="spc-miss">absent des positions ${from}–${to}</span>`;
          return `<div class="spc-row"><span class="spc-dom">${escapeHtml(d)}</span>${value}</div>`;
        }).join('')
      : '<div class="spc-empty">Créez un projet en cliquant sur l’icône de l’extension.</div>';

    const next = document.querySelector('#pnnext');
    panel.innerHTML = `
      <div class="spc-head"><span>SerPosition</span><button class="spc-close" title="Fermer">×</button></div>
      <div class="spc-kw">« ${escapeHtml(keyword)} » · ${escapeHtml(engine)}</div>
      <div class="spc-sub">${results.length} résultats naturels lus (positions ${from}–${to})</div>
      ${rows}
      ${next ? '<button class="spc-next">Page suivante →</button>' : ''}
    `;
    panel.querySelector('.spc-close').addEventListener('click', () => {
      panelClosed = true;
      panel.remove();
    });
    const nextBtn = panel.querySelector('.spc-next');
    if (nextBtn) nextBtn.addEventListener('click', () => next.click());
  }

  // ---------- Analyse ----------

  let lastSignature = null;

  async function analyze() {
    const { projects = [] } = await chrome.storage.local.get('projects');
    const domains = [...new Set(projects.map((p) => p.domain))];
    const results = getOrganicResults();

    const signature = results.map((r) => r.url).join('|') + '#' + domains.join(',');
    if (signature === lastSignature) return;
    lastSignature = signature;

    if (results.length) {
      decorate(results, domains);
      renderPanel(results, domains);
    }
    chrome.runtime.sendMessage({
      type: 'serp',
      q: keyword,
      start,
      gl,
      results: results.map((r) => ({ url: r.url, host: r.host })),
      features: start === 0 ? safeFeatures() : null,
      hasNext: !!document.querySelector('#pnnext')
    }).catch(() => {});
  }

  let timer = null;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => analyze().catch((e) => console.warn('[SerPosition]', e)), 400);
  }

  schedule();

  const target = document.querySelector('#search') || document.body;
  new MutationObserver((mutations) => {
    const ours = mutations.every((m) => [...m.addedNodes, ...m.removedNodes].every(
      (n) => n.nodeType === 1 && (n.classList.contains('spc-rank') || n.id === 'spc-panel')
    ));
    if (!ours) schedule();
  }).observe(target, { childList: true, subtree: true });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.projects) schedule();
  });
})();
