"""Bêta-test 2.2 avec la vraie extension : concurrents, alertes, analyses, annotations, rapport, rythme."""
import sys, json, os, time
sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from harness import *

F = []
def note(ok, label, extra=''):
    print(('✔ ' if ok else '✘ ') + label + (f'  [{extra}]' if extra else ''), flush=True)
    if not ok: F.append(label + (f' [{extra}]' if extra else ''))

SHIFT_DAY = """(async (days) => { const a = await chrome.storage.local.get(null);
  for (const key of Object.keys(a)) if (key.startsWith('h:')) a[key].forEach(c => c.t -= days * 86400000);
  for (const key of Object.keys(a)) if (key.startsWith('serp:')) a[key].forEach(s => s.t -= days * 86400000);
  for (const key of Object.keys(a)) if (key.startsWith('alerts:')) a[key].forEach(s => s.t -= days * 86400000);
  await chrome.storage.local.set(a); })"""

with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g); pg = s.page
    # --- Projet avec concurrents, alertes, rythme
    pg.fill('[name=name]', 'Mon site'); pg.fill('[name=domain]', 'monsite.fr')
    pg.select_option('[name=delay]', '3'); pg.select_option('[name=serpPages]', '2')
    pg.fill('[name=competitors]', 'www.SportMax.fr\nrunshop.fr\nmonsite.fr\nsportmax.fr')
    pg.select_option('[name=alertNotify]', 'all'); pg.select_option('[name=alertDrop]', '3')
    s.shot('30-formulaire', full=True)
    pg.click('#project-submit'); pg.wait_for_timeout(400)
    pr = s.storage()['projects'][0]
    note(pr['competitors'] == ['sportmax.fr', 'runshop.fr'], 'concurrents nettoyés (doublon, www et votre site retirés)', str(pr['competitors']))
    note(pr['alerts'] == {'drop': 3, 'top10': True, 'target': True, 'notify': 'all', 'sound': True} and pr['pace']['jitter'] is True and pr['pace']['onCaptcha'] == 'wait', 'réglages alertes et rythme enregistrés', json.dumps([pr['alerts'], pr['pace']]))
    pg.fill('#kw-input', 'chaussures running\nsac a dos\ntente'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(300)
    pid = pr['id']
    ids = {k['text']: k['id'] for k in s.storage()['projects'][0]['keywords']}
    pg.evaluate("([pid, kid]) => chrome.runtime.sendMessage({ type: 'op', name: 'setKeywordTarget', args: { projectId: pid, keywordId: kid, target: '/chaussures-running' } })", [pid, ids['chaussures running']])

    plan = [
        ({'chaussures running': 6, 'sac a dos': 14, 'tente': None}, {}, {}),
        ({'chaussures running': 2, 'sac a dos': 9, 'tente': 18}, {}, {'sac a dos': 13}),
        ({'chaussures running': 12, 'sac a dos': 11, 'tente': 18}, {'chaussures running': '/running-v2'}, {'sac a dos': 15}),
    ]
    g.features = {'chaussures running': ['fs', 'paa', 'local', 'video'], 'sac a dos': ['paa']}
    for day, (ranks, paths, extra) in enumerate(plan):
        g.ranks, g.paths, g.extra, g.shift = ranks, paths, extra, day
        pg.click('#run-btn'); r = s.wait_run(150)
        if day < 2: pg.wait_for_timeout(1500); pg.evaluate(SHIFT_DAY, 1); pg.wait_for_timeout(300)
    note(r['status'] == 'done', '3 vérifications sur 3 jours')
    data = s.storage(); pr = data['projects'][0]
    kw = {k['text']: k for k in pr['keywords']}
    last = kw['chaussures running']['checks'][-1]
    note(isinstance(last.get('cp'), list) and len(last['cp']) == 2, 'positions des concurrents enregistrées', json.dumps(last.get('cp')))
    note(kw['chaussures running']['checks'][0].get('f') == {'fs': 2, 'paa': 1, 'local': 1, 'video': 1}, 'éléments Google repérés sur la vraie page (position 0 à vous)', json.dumps(kw['chaussures running']['checks'][0].get('f')))
    note(kw['sac a dos']['checks'][-1].get('alt', [[0]])[0][0] == 15, 'page en double repérée sur « sac a dos »', json.dumps(kw['sac a dos']['checks'][-1].get('alt')))
    al = data.get('alerts:' + pid, [])
    types = sorted(f"{a['kw']}:{a['type']}" for a in al)
    note('chaussures running:top10out' in types and 'sac a dos:top10in' in types and 'sac a dos:top10out' in types and 'chaussures running:target' in types, 'alertes créées (top 10, page cible)', ', '.join(types))

    pg.reload(); pg.wait_for_timeout(800)
    # --- Tableau : colonnes concurrents
    ths = pg.locator('.kw-table th.comp-col').all_inner_texts()
    note(ths == ['sportmax.fr', 'runshop.fr'], 'colonnes concurrents dans le tableau', str(ths))
    cells = pg.locator('#kw-body tr').first.locator('td.comp-col').all_inner_texts()
    note(len(cells) == 2 and all(c.strip() for c in cells), 'positions des concurrents affichées', str(cells))
    # --- Analyses
    tabs = pg.locator('#ins-tabs button').all_inner_texts()
    note(len(tabs) == 5 and any('Alertes' in t and any(ch.isdigit() for ch in t) for t in tabs), 'onglets Analyses avec compteur d’alertes', ' | '.join(t.replace('\n', '') for t in tabs))
    paths = pg.locator('#vis-chart svg path').count()
    note(paths == 3, 'courbe de visibilité : vous + 2 concurrents', str(paths))
    note(pg.locator('.vis-table tbody tr').count() == 3, 'tableau de visibilité : 3 sites')
    s.shot('31-visibilite', el='#insights-card')
    pg.click('#ins-tabs [data-ins=alerts]'); pg.wait_for_timeout(300)
    items = pg.locator('.alert-list li').all_inner_texts()
    note(len(items) >= 4 and any('sort du top 10' in i for i in items), f'liste des alertes ({len(items)})', items[0].replace('\n', ' ') if items else '')
    s.shot('32-alertes', el='#insights-card')
    pg.wait_for_timeout(300)
    badge = pg.locator('#ins-tabs [data-ins=alerts] .ins-badge').count()
    note(badge == 0, 'alertes marquées comme lues après consultation')
    pg.click('#ins-tabs [data-ins=canni]'); pg.wait_for_timeout(300)
    cn = pg.locator('.canni-item').all_inner_texts()
    note(len(cn) == 2 and any('2 pages classées en même temps' in c for c in cn), 'cannibalisation : 2 mots-clés repérés', ' / '.join(c.split('\n')[0] for c in cn))
    s.shot('33-cannibalisation', el='#insights-card')
    pg.click('#ins-tabs [data-ins=features]'); pg.wait_for_timeout(300)
    fc = pg.locator('.feat-card').all_inner_texts()
    note(len(fc) == 6 and fc[0].startswith('1') and 'vous : 1' in fc[0] and fc[1].startswith('2'), 'éléments Google : position 0 (vous), autres questions ×2', ' | '.join(x.replace('\n', ' ') for x in fc[:3]))
    s.shot('34-elements', el='#insights-card')
    # --- Opportunités Search Console (données injectées)
    pg.click('#ins-tabs [data-ins=opps]'); pg.wait_for_timeout(200)
    note('Relier la Search Console' in pg.inner_text('#ins-body'), 'opportunités sans Search Console : invitation à relier')
    pg.evaluate("""(pid) => chrome.storage.local.get('projects').then(async (o) => {
      o.projects[0].gsc = { account: 'test@example.com', siteUrl: 'sc-domain:monsite.fr', period: 28 };
      await chrome.storage.local.set({ projects: o.projects, ['gsc:' + pid]: { fetchedAt: Date.now(), period: 28, startDate: '2026-11-19', endDate: '2026-12-16',
        totals: { clicks: 120, impressions: 9000, ctr: 0.013, position: 14.2 },
        rows: [['chaussures running', 40, 2000, 6.1], ['chaussures running femme', 12, 1500, 9.4], ['sac a dos randonnee', 3, 900, 14.8],
               ['tente 2 places', 0, 300, 22], ['meilleure tente', 1, 120, 11], ['sacs a dos', 4, 80, 8.5]] } }); })""", pid)
    pg.wait_for_timeout(800)
    txt = pg.inner_text('#ins-body')
    note('Requêtes non suivies (4)' in txt and 'Quick wins : positions 8 à 20 (4)' in txt, 'opportunités : 4 non suivies (« sacs a dos » = « sac a dos »), 4 quick wins', txt.split('\n')[0][:120])
    first = pg.locator('.opp-table tbody tr').first.inner_text().strip()
    note(first.startswith('chaussures running femme') and 'associée à « chaussures running »' in first, 'requête non suivie la plus vue, associée au mot-clé', first.replace('\t', ' ')[:90])
    s.shot('35-opportunites', el='#insights-card')
    pg.locator('[data-follow="chaussures running femme"]').click(); pg.wait_for_timeout(600)
    nk = len(s.storage()['projects'][0]['keywords'])
    note(nk == 4 and '1 mot-clé ajouté' in pg.inner_text('#ins-body'), '« Suivre » ajoute le mot-clé', str(nk))
    pg.fill('#opp-filter', 'tente'); pg.wait_for_timeout(500)
    rows = pg.locator('.opp-table tbody tr').count()
    note(rows == 2 and pg.evaluate("document.activeElement.id") == 'opp-filter', 'filtre des requêtes (le champ garde le focus)', str(rows))
    pg.locator('.opp-pick').nth(0).check(); pg.locator('.opp-pick').nth(1).check(); pg.wait_for_timeout(200)
    pg.click('#opp-follow-picked'); pg.wait_for_timeout(600)
    note(len(s.storage()['projects'][0]['keywords']) == 6, 'suivre la sélection (2 requêtes)')
    # --- Annotations
    pg.click('#add-note-btn'); pg.wait_for_timeout(200)
    note(pg.is_hidden('#note-scope-line'), 'annotation du projet : pas de choix de portée')
    pg.fill('#note-form [name=text]', 'Refonte du site'); pg.click('#note-form button[type=submit]'); pg.wait_for_timeout(500)
    note(pg.locator('#trend-notes .note-chip').count() == 1 and pg.locator('#trend-chart .marker').count() == 1, 'annotation visible sous le graphique et sur le graphique')
    pg.locator('.kw-text', has_text='chaussures running').first.click(); pg.wait_for_timeout(500)
    comp_rows = pg.locator('#d-comp tbody tr').count()
    note(comp_rows == 3, 'détail : tableau des concurrents', str(comp_rows))
    note('Position 0 (vous)' in pg.inner_text('#d-feat'), 'détail : éléments Google', pg.inner_text('#d-feat').replace('\n', ' ')[:80])
    pg.click('#d-add-note'); pg.wait_for_timeout(200)
    pg.fill('#note-form [name=text]', 'Nouvelle page running'); pg.click('#note-form button[type=submit]'); pg.wait_for_timeout(500)
    note(pg.locator('#d-notes li').count() == 2 and pg.locator('#d-chart .marker').count() >= 1, 'annotation du mot-clé : liste et repère sur la courbe')
    s.shot('36-detail', full=False)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    pg.locator('[data-action=machine]').first.click(); pg.wait_for_timeout(500)
    note(pg.locator('#m-chart .marker').count() >= 2, 'Time Machine : repères A/B et annotations')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(not s.overflow(), 'pas de débordement (1440 px)', str(s.overflow()[:3]))
    s.shot('37-projet', full=True)
    # --- Rapport
    with s.ctx.expect_page() as rp: pg.click('#report-btn')
    rep = rp.value; s.watch(rep); rep.wait_for_load_state(); rep.wait_for_timeout(800)
    h2 = rep.locator('h2').all_inner_texts()
    note(all(x in h2 for x in ['Visibilité comparée aux concurrents', 'Mouvements', 'Search Console', 'Événements', 'Tous les mots-clés']), 'rapport : toutes les sections', ' | '.join(h2))
    kp = rep.locator('.kpi').count()
    note(kp >= 8 and rep.locator('svg.chart path').count() == 3, 'rapport : indicateurs et courbe de visibilité', str(kp))
    rep.screenshot(path=f'{SHOTS}/38-rapport.png', full_page=True)
    rep.select_option('#period', index=2); rep.wait_for_timeout(300)
    note(rep.locator('h1').count() == 1, 'rapport : changement de période')
    rep.emulate_media(media='print'); rep.wait_for_timeout(200)
    note(rep.locator('.toolbar').is_hidden(), 'rapport imprimé : barre d’outils masquée')
    rep.pdf(path=os.path.join(OUT, 'rapport.pdf'), format='A4') if False else None
    rep.close()
    # --- Rythme : grande pause
    pg.evaluate("chrome.storage.local.get('projects').then(o => { o.projects[0].pace = { jitter: true, every: 2, pause: 1 }; return chrome.storage.local.set(o); })")
    pg.wait_for_timeout(300)
    pg.click('#run-btn')
    st = None
    for _ in range(200):
        st = s.run_state()
        if st and st.get('pausedUntil'): break
        pg.wait_for_timeout(200)
    note(bool(st and st.get('pausedUntil')), 'grande pause anti-captcha après 2 recherches')
    pg.wait_for_timeout(400)
    note('grande pause anti-captcha' in pg.inner_text('#run-text'), 'tableau de bord : « grande pause… reprise vers HH:MM »', pg.inner_text('#run-text')[:80])
    s.shot('39-pause', el='.run-card')
    s.sw.evaluate("resumeAfterPause()"); pg.wait_for_timeout(1500)
    st = s.run_state()
    note(not st.get('pausedUntil') and (st['index'] > 0 or st['page'] > 0 or st['sinceBreak'] >= 1), 'reprise après la pause', f"index {st['index']} page {st['page']}")
    pg.click('#stop-btn'); pg.wait_for_timeout(500)
    # --- Sauvegarde avec alertes et annotations
    pg.click('#backup-btn'); pg.wait_for_timeout(300)
    with pg.expect_download() as d: pg.click('#bk-download')
    bk = os.path.join(OUT, 'backup22.json'); d.value.save_as(bk)
    b = json.load(open(bk))
    note(len(b['projects'][0]['alerts']) >= 4 and len(b['projects'][0]['project']['notes']) == 2 and b['projects'][0]['project']['competitors'] == ['sportmax.fr', 'runshop.fr'], 'sauvegarde : alertes, annotations, concurrents')
    pg.click('[data-close=backup]')
    for w in (1280, 1024):
        pg.set_viewport_size({'width': w, 'height': 900}); pg.wait_for_timeout(400)
        for tab in ('visibility', 'opps', 'features'):
            pg.click(f'#ins-tabs [data-ins={tab}]'); pg.wait_for_timeout(250)
            ov = s.overflow()
            note(not ov, f'{w} px, onglet {tab} : pas de débordement', str(ov[:3]))
        s.shot(f'40-ecran-{w}', full=True)
    print('\nERREURS JS :', s.errors or 'aucune')
    print('CONSTATS :', F or 'aucun')
    s.close()
