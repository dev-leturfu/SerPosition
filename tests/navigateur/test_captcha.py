import sys; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from harness import *
with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g); pg = s.page
    pg.fill('[name=domain]', 'monsite.fr'); pg.click('#project-submit'); pg.wait_for_timeout(300)
    pg.fill('#kw-input', 'alpha\nbeta\ngamma'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(300)
    g.ranks = {'alpha': 2, 'beta': 4, 'gamma': 6}
    g.captcha_once.add('beta')
    pg.click('#run-btn')
    blocked = None
    for _ in range(80):
        st = s.run_state()
        if st and st['status'] == 'blocked': blocked = st; break
        pg.wait_for_timeout(250)
    print('pause captcha :', bool(blocked), '| mot-clé :', blocked and blocked['items'][blocked['index']]['text'])
    pg.bring_to_front(); pg.wait_for_timeout(300)
    print('message tableau de bord :', pg.is_visible('#blocked-notice'), '|', pg.inner_text('#blocked-text')[:70] if pg.is_visible('#blocked-notice') else '')
    print('ligne en pause :', pg.locator('tr.row-current').inner_text().replace('\n', ' ')[:60])
    s.shot('08-captcha')
    tab = [t for t in s.ctx.pages if 'google.fr' in t.url][0]
    print('onglet captcha :', tab.url[:60])
    tab.goto('https://www.google.fr/search?q=beta&hl=fr&gl=fr&pws=0')   # la personne a résolu le captcha
    r = s.wait_run(60)
    pos = {k['text']: k['checks'][-1]['pos'] for k in s.storage()['projects'][0]['keywords'] if k['checks']}
    print('fin :', r['status'], '| positions :', pos)
    print('erreurs :', s.errors or 'aucune')
    s.close()
