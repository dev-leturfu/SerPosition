"""Captures d'écran du README (docs/screenshots) avec un projet de démonstration entièrement fictif.

Lancement :  python3 tests/navigateur/captures.py
Sortie    :  .app-screenshot/shots/ (toutes les captures) puis docs/screenshots/ (celles du README)
Conditions fixes : fenêtre 1440 × 900, thème clair, français, données de démo générées avec une graine fixe.
"""
import os, sys, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
RAW = os.path.join(ROOT, '.app-screenshot', 'shots')
DOCS = os.path.join(ROOT, 'docs', 'screenshots')
os.makedirs(RAW, exist_ok=True)
os.makedirs(DOCS, exist_ok=True)

DEMO = r"""async () => {
  const DAY = 86400000, now = Date.now(), DAYS = 60;
  let seed = 42; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const domain = 'rando-exemple.fr';
  const comps = ['trek-exemple.fr', 'sommet-exemple.com', 'outdoor-exemple.fr'];
  const pool = ['montagne-exemple.fr', 'blog-rando-exemple.fr', 'guide-exemple.com', 'forum-exemple.fr', 'magazine-exemple.fr',
    'boutique-exemple.com', 'sentiers-exemple.fr', 'comparatif-exemple.fr', 'avis-exemple.fr', 'nature-exemple.org',
    'alpes-exemple.fr', 'pyrenees-exemple.fr', 'camping-exemple.fr', 'video-exemple.com', 'encyclo-exemple.org',
    'marche-exemple.fr', 'equipement-exemple.fr', 'conseils-exemple.fr', 'trail-exemple.fr', 'bivouac-exemple.fr'];
  const lists = [{ id: 'Lc', name: 'Chaussures' }, { id: 'Ls', name: 'Sacs' }, { id: 'Lt', name: 'Tentes' }, { id: 'La', name: 'Accessoires' }];
  const defs = [
    ['chaussures randonnée', 'Lc', 9, -6], ['chaussures trail homme', 'Lc', 14, -5], ['chaussures randonnée femme', 'Lc', 7, -3],
    ['chaussures imperméables', 'Lc', 18, -9], ['chaussures montagne', 'Lc', 24, 4],
    ['sac à dos randonnée', 'Ls', 5, -3], ['sac à dos 30 litres', 'Ls', 12, -4], ['sac de couchage', 'Ls', 21, -8], ['sac à dos trek', 'Ls', 16, 2],
    ['tente 2 places', 'Lt', 11, -7], ['tente légère', 'Lt', 8, 3], ['tente bivouac', 'Lt', 15, -6], ['tente familiale', 'Lt', 33, -12],
    ['bâtons de randonnée', 'La', 6, -4], ['gourde inox', 'La', 19, -5], ['lampe frontale', 'La', 27, 6], ['veste coupe-vent', 'La', 13, -2],
    ['équipement randonnée', null, 10, -5], ['magasin randonnée', null, 4, -2]
  ];
  const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const keywords = [], writes = {};
  defs.forEach(([text, listId, start, trend], i) => {
    const id = 'demo' + i;
    const url = `https://www.${domain}/${slug(text)}`;
    const k = { id, text, listId, target: i % 4 === 0 ? url : '' };
    const checks = [], snaps = [];
    let pos = start, cp = comps.map(() => 2 + Math.floor(rnd() * 14));
    for (let d = DAYS - 1; d >= 0; d--) {
      const t = now - d * DAY - 2 * 3600000;
      pos = Math.max(1, Math.round(start + (trend * (DAYS - 1 - d)) / DAYS + (rnd() - 0.5) * 3));
      cp = cp.map((v) => Math.max(1, Math.min(28, v + Math.round((rnd() - 0.5) * 3))));
      const found = pos <= 30;
      let u = url;
      if (text === 'tente légère' && d < 20 && d % 4 < 2) u = `https://www.${domain}/blog/choisir-une-tente-legere`;
      const c = { t, pos: found ? pos : null, url: found ? u : null, depth: 30, country: 'fr', source: 'auto', snap: 30,
        cp: cp.map((v) => (v <= 30 ? v : 0)) };
      if ((text === 'sac à dos randonnée' || text === 'chaussures trail homme') && d < 12 && found) c.alt = [[pos + 4, `https://www.${domain}/blog/guide-${slug(text)}`]];
      if (d < 10) {
        c.f = { paa: 1 };
        if (i % 3 === 0) c.f.fs = i % 6 === 0 ? 2 : 1;
        if (text.startsWith('magasin')) c.f.local = 1;
        if (i % 4 === 1) c.f.video = 1;
        if (i % 5 === 2) c.f.images = 1;
      }
      checks.push(c);
      if (d % 7 === 0 || d === DAYS - 1) {
        const r = [];
        const others = pool.slice((i + d) % 5).concat(pool.slice(0, (i + d) % 5));
        // concurrents d'abord, puis votre site (prioritaire si deux sites tombent à la même place)
        const placed = new Map(comps.map((dm, j) => [c.cp[j], `https://www.${dm}/${slug(text)}`]));
        for (const [j, v] of c.cp.entries()) if (v === c.pos || (c.alt && v === c.alt[0][0])) { c.cp[j] = v + 1 <= 30 ? v + 1 : 0; if (c.cp[j]) placed.set(c.cp[j], `https://www.${comps[j]}/${slug(text)}`); }
        if (c.alt) placed.set(c.alt[0][0], c.alt[0][1]);
        if (c.pos) placed.set(c.pos, c.url);
        let o = 0;
        for (let p = 1; p <= 30; p++) r.push(placed.get(p) || `https://www.${others[o++ % others.length]}/${slug(text)}-${p}`);
        snaps.push({ t, d: 30, r });
      }
    }
    keywords.push(k);
    writes['h:' + id] = checks;
    writes['serp:' + id] = snaps;
  });
  const pid = 'DEMO';
  const project = { id: pid, name: 'Boutique de randonnée', domain, country: 'fr', depth: 30, pages: 3, delay: 5, serpPages: 2,
    schedule: { enabled: true, days: [1, 2, 3, 4, 5], time: '07:40' }, lastSlot: now, competitors: comps,
    alerts: { drop: 5, top10: true, target: true, notify: 'auto' }, pace: { jitter: true, every: 20, pause: 2 },
    lists, keywords, createdAt: now - 70 * DAY,
    notes: [{ id: 'n1', t: now - 33 * DAY, text: 'Refonte des fiches produits', kwId: null }, { id: 'n2', t: now - 12 * DAY, text: 'Mise à jour Google', kwId: null }],
    gsc: { account: 'demo@example.com', siteUrl: 'sc-domain:' + domain, period: 28 } };
  const other = { id: 'DEMO2', name: 'Blog voyage', domain: 'voyage-exemple.fr', country: 'fr', depth: 20, pages: 2, delay: 5, serpPages: 0,
    schedule: { enabled: false, days: [1], time: '08:20' }, lists: [], keywords: [{ id: 'v1', text: 'road trip islande', target: '' }], competitors: [] };
  writes['h:v1'] = [{ t: now - 2 * 3600000, pos: 6, url: 'https://www.voyage-exemple.fr/road-trip-islande', depth: 20, source: 'manuel' }];
  // Search Console (fictif)
  const q = [];
  for (const [text] of defs) {
    q.push([text, 20 + Math.floor(rnd() * 200), 900 + Math.floor(rnd() * 6000), 3 + rnd() * 12]);
    q.push([text + ' pas cher', 5 + Math.floor(rnd() * 40), 300 + Math.floor(rnd() * 1500), 7 + rnd() * 10]);
  }
  for (const [text, c, im, p] of [['meilleure chaussure de randonnée', 18, 2400, 9.6], ['comment choisir son sac à dos', 9, 1800, 12.3],
    ['tente 3 places légère', 6, 950, 14.1], ['randonnée débutant équipement', 4, 700, 11.8], ['chaussettes randonnée', 12, 1300, 8.7],
    ['poncho pluie randonnée', 3, 620, 17.4], ['pantalon randonnée homme', 7, 1100, 13.2], ['réchaud camping', 2, 480, 19.5]]) q.push([text, c, im, p]);
  const clicks = q.reduce((s, r) => s + r[1], 0), impressions = q.reduce((s, r) => s + r[2], 0);
  writes['gsc:' + pid] = { fetchedAt: now, period: 28, startDate: '2026-11-20', endDate: '2026-12-17',
    totals: { clicks, impressions, ctr: clicks / impressions, position: 9.8 }, rows: q };
  writes.gscConfig = { clientId: '', accounts: ['demo@example.com'] };
  // Alertes (fictives)
  const A = (h, kw, type, from, to) => ({ t: now - h * 3600000, kwId: 'demo' + defs.findIndex((x) => x[0] === kw), kw, type, from, to, url: null });
  writes['alerts:' + pid] = [A(200, 'tente familiale', 'top10in', 12, 9), A(120, 'lampe frontale', 'drop', 21, 27), A(70, 'chaussures montagne', 'top10out', 9, 13),
    { ...A(30, 'tente légère', 'target', 7, 8), url: `https://www.${domain}/blog/choisir-une-tente-legere` }, A(5, 'sac à dos trek', 'drop', 12, 18), A(3, 'chaussures imperméables', 'top10in', 11, 8)];
  writes.alertsSeen = { [pid]: now - 40 * 3600000 };
  writes.projects = [project, other];
  writes.ui = { selected: pid };
  writes.enriched221 = true;
  await chrome.storage.local.clear();
  await chrome.storage.local.set(writes);
}"""

def keep(name, src=None):
    """Copie une capture retenue dans docs/screenshots."""
    shutil.copy(os.path.join(RAW, (src or name) + '.png'), os.path.join(DOCS, name + '.png'))

with sync_playwright() as p:
    g = FakeGoogle(); g.domain = 'rando-exemple.fr'
    g.comp = ['trek-exemple.fr', 'guide-exemple.com', 'sommet-exemple.com', 'forum-exemple.fr', 'outdoor-exemple.fr', 'avis-exemple.fr',
              'magazine-exemple.fr', 'nature-exemple.org', 'comparatif-exemple.fr', 'video-exemple.com', 'alpes-exemple.fr', 'sentiers-exemple.fr',
              'camping-exemple.fr', 'marche-exemple.fr', 'conseils-exemple.fr', 'trail-exemple.fr', 'bivouac-exemple.fr', 'pyrenees-exemple.fr',
              'encyclo-exemple.org', 'equipement-exemple.fr', 'boutique-exemple.com', 'blog-rando-exemple.fr', 'montagne-exemple.fr']
    s = Session(p, g, width=1440, height=900); pg = s.page
    pg.evaluate(DEMO); s.sw.evaluate("(() => { projCache = null; })()")
    pg.reload(); pg.wait_for_timeout(1500)
    shot = lambda name, **kw: (pg.screenshot(path=os.path.join(RAW, name + '.png'), **kw))
    # 00 – aperçu
    shot('00-apercu'); keep('00-apercu')
    # 01 – mots-clés (listes, concurrents, Search Console)
    pg.locator('#insights-card + .card').scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    pg.locator('#insights-card + .card').screenshot(path=os.path.join(RAW, '01-mots-cles.png')); keep('01-mots-cles')
    # 02 – détail d'un mot-clé
    pg.locator('.kw-text', has_text='chaussures randonnée').first.click(); pg.wait_for_timeout(900)
    shot('02-detail-mot-cle'); keep('02-detail-mot-cle')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    # 03 – SERP Time Machine
    pg.locator('[data-action=machine]').first.click(); pg.wait_for_timeout(900)
    shot('03-time-machine'); keep('03-time-machine')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    # 04 à 06 – Analyses
    card = pg.locator('#insights-card')
    for tab, name in [('visibility', '04-visibilite-concurrents'), ('opps', '05-opportunites-search-console'), ('canni', '06-cannibalisation'), ('alerts', 'alertes'), ('features', 'elements-google')]:
        pg.click(f'#ins-tabs [data-ins={tab}]'); pg.wait_for_timeout(400)
        card.scroll_into_view_if_needed(); card.screenshot(path=os.path.join(RAW, name + '.png'))
        if name[0].isdigit(): keep(name)
    # réglages du projet (non repris dans le README)
    pg.click('#edit-project'); pg.wait_for_timeout(400)
    shot('reglages', full_page=True)
    pg.click('#project-cancel') if pg.locator('#project-cancel').count() else None
    # (pas de capture de la page Google : le banc de test n'affiche qu'une fausse page de résultats)
    # 07 – rapport imprimable
    with s.ctx.expect_page() as rp: pg.click('#report-btn')
    rep = rp.value; rep.set_viewport_size({'width': 1440, 'height': 1250}); rep.wait_for_load_state(); rep.wait_for_timeout(1200)
    rep.screenshot(path=os.path.join(RAW, '07-rapport.png')); keep('07-rapport')
    rep.close()
    print('ERREURS JS :', s.errors or 'aucune')
    s.close()
print('Captures :', sorted(os.listdir(DOCS)))
