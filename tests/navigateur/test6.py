"""Analyses : choix d'une ou plusieurs listes comparées aux concurrents."""
import sys, os, json; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *
ok = 0; ko = 0
def check(c, label):
    global ok, ko
    print(('✔ ' if c else '✘ ') + label, flush=True)
    if c: ok += 1
    else: ko += 1
OP = "(a) => new Promise((r) => chrome.runtime.sendMessage({ type: 'op', name: a[0], args: a[1] }, r))"
with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g); pg = s.page
    pg.fill('[name=domain]', 'monsite.fr'); pg.fill('[name=name]', 'Démo'); pg.fill('[name=competitors]', 'sportmax.fr\nrunshop.fr')
    pg.click('#project-submit'); pg.wait_for_timeout(300)
    pid = s.storage()['projects'][0]['id']
    lids = {}
    for name in ('Chaussures', 'Sacs', 'Tentes'):
        r = pg.evaluate(OP, ['createList', {'projectId': pid, 'name': name}]); lids[name] = r['result']['id']
    for name, kws in (('Chaussures', ['chaussures running', 'chaussures trail']), ('Sacs', ['sac a dos', 'sac 30l', 'sac 50l']), ('Tentes', ['tente 2 places'])):
        pg.evaluate(OP, ['addKeywords', {'projectId': pid, 'texts': kws, 'listId': lids[name]}])
    pg.evaluate(OP, ['addKeywords', {'projectId': pid, 'texts': ['gourde']}])
    g.ranks = {'chaussures running': 1, 'chaussures trail': 2, 'sac a dos': 9, 'sac 30l': 12, 'sac 50l': 15, 'tente 2 places': 4, 'gourde': 3}
    pg.reload(); pg.wait_for_timeout(600)
    pg.click('#run-btn'); s.wait_run(120); pg.wait_for_timeout(500)
    hint = lambda: pg.locator('#ins-body .hint.small').inner_text()
    vis = lambda: pg.locator('#ins-body .vis-table tbody tr.row-you td').nth(1).inner_text()
    check('7 mots-clés' in hint() and 'Liste affichée (toutes)' in pg.inner_text('#ins-lists summary'), f'par défaut : toutes les listes affichées ({hint()[-40:]})')
    all_vis = vis()
    pg.click('#ins-lists summary'); pg.wait_for_timeout(150)
    check(pg.is_visible('.ins-lists-pop') and pg.locator('[data-inslist]').count() == 4, 'menu : 3 listes + « Sans liste »')
    pg.check('[data-inslist="%s"]' % lids['Chaussures']); pg.wait_for_timeout(300)
    check('2 mots-clés de la liste « Chaussures »' in hint(), f'une liste choisie ({hint()[-45:]})')
    check(pg.is_visible('.ins-lists-pop'), 'le menu reste ouvert pendant le choix')
    pg.check('[data-inslist="%s"]' % lids['Tentes']); pg.wait_for_timeout(300)
    check('3 mots-clés des listes « Chaussures », « Tentes »' in hint() and '2 listes' in pg.inner_text('#ins-lists summary'), f'plusieurs listes choisies ({hint()[-55:]})')
    check(vis() != all_vis, f'visibilité recalculée ({all_vis} → {vis()})')
    s.shot('v24-analyses-listes', el='#insights-card')
    pg.click('#p-name'); pg.wait_for_timeout(200)
    check(not pg.is_visible('.ins-lists-pop'), 'clic ailleurs : menu refermé')
    # Le tableau garde son propre filtre
    pg.click('.list-chip[data-list="%s"]' % lids['Sacs']); pg.wait_for_timeout(300)
    check('« Chaussures », « Tentes »' in hint() and pg.locator('#kw-body tr').count() == 3, 'choix indépendant de la liste affichée dans le tableau')
    pg.reload(); pg.wait_for_timeout(800)
    check('« Chaussures », « Tentes »' in hint(), 'choix gardé après rechargement')
    pg.click('#ins-tabs [data-ins=canni]'); pg.wait_for_timeout(200)
    check(pg.locator('#ins-lists').count() == 1, 'choix aussi proposé dans Cannibalisation')
    pg.click('#ins-tabs [data-ins=visibility]'); pg.wait_for_timeout(200)
    pg.click('.list-chip[data-list="%s"]' % lids['Sacs']); pg.wait_for_timeout(300)
    pg.click('#ins-lists summary'); pg.check('input[name=ins-mode][value=follow]'); pg.wait_for_timeout(300)
    check('3 mots-clés de la liste « Sacs »' in hint(), f'« Suivre la liste affichée » : revient au filtre du tableau ({hint()[-40:]})')
    check(not s.overflow(), f'aucun débordement ({s.overflow()})')
    check(not s.errors, f'aucune erreur JS ({s.errors or "aucune"})')
    s.close()
print(f'\n{ok} ✔  {ko} ✘'); sys.exit(1 if ko else 0)
