import sys; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from harness import *
F = []  # constats
def note(ok, label, extra=''):
    print(('✔ ' if ok else '✘ ') + label + (f'  [{extra}]' if extra else ''))
    if not ok: F.append(label + (f' [{extra}]' if extra else ''))

with sync_playwright() as p:
    g = FakeGoogle()
    s = Session(p, g)
    pg = s.page
    # --- 1. Premier lancement
    note(pg.is_visible('#project-form-view'), 'premier lancement : formulaire de projet affiché')
    note(pg.locator('#project-cancel').is_hidden(), 'premier lancement : pas de bouton Annuler sans projet')
    s.shot('01-premier-lancement')
    pg.click('#project-submit'); pg.wait_for_timeout(200)
    note(pg.is_visible('#project-form-view'), 'domaine vide refusé (champ requis)')
    pg.fill('[name=domain]', 'pas un domaine'); pg.click('#project-submit'); pg.wait_for_timeout(300)
    note('invalide' in pg.inner_text('#project-error').lower(), 'domaine invalide : message', pg.inner_text('#project-error'))
    pg.fill('[name=name]', '<b>Mon site</b> & Co'); pg.fill('[name=domain]', 'https://WWW.MonSite.fr/boutique/')
    pg.check('#schedule-enabled'); pg.locator('label.day', has_text='Sam').click()
    pg.click('#project-submit'); pg.wait_for_timeout(400)
    note(pg.inner_text('#p-name') == '<b>Mon site</b> & Co', 'nom avec HTML affiché tel quel (pas interprété)', pg.inner_text('#p-name'))
    note(pg.inner_text('#p-domain') == 'monsite.fr', 'domaine nettoyé', pg.inner_text('#p-domain'))
    note('du lundi au samedi' in pg.inner_text('#p-schedule'), 'programmation affichée', pg.inner_text('#p-schedule'))
    s.shot('02-projet-vide')
    note(pg.inner_text('#run-btn') == 'Rechercher' and pg.is_disabled('#run-btn'), 'bouton Rechercher désactivé sans mot-clé')
    note(pg.inner_text('#trend-chart').strip().startswith('Le graphique'), 'graphique vide : message')
    # --- 2. Mots-clés
    long_kw = 'chaussures running homme pas cher livraison rapide france ' * 2
    pg.fill('#kw-input', 'chaussures running\nsac a dos\n  tente  \nSAC A DOS\n<img src=x onerror=alert(1)>\n' + long_kw.strip() + '\ngourde; lampe')
    pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(400)
    kws = [t.strip() for t in pg.locator('#kw-body .kw-text').all_inner_texts()]
    note(len(kws) == 7, 'ajout en lot (doublon insensible à la casse ignoré, « ; » séparateur)', str(len(kws)))
    note('<img src=x onerror=alert(1)>' in kws, 'mot-clé avec HTML affiché en texte (pas injecté)')
    note(not any(d[0] == 'alert' for d in s.dialogs), 'aucun script injecté exécuté')
    note('en double' in pg.inner_text('#kw-error') or 'déjà' in pg.inner_text('#kw-error'), 'message doublon', pg.inner_text('#kw-error'))
    pg.fill('#kw-input', 'boussole'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    note(pg.locator('#kw-body tr').count() == 8, 'Entrée ajoute un mot-clé seul')
    s.shot('03-mots-cles', full=True)
    note(not s.overflow(), 'pas de débordement (mots-clés)', str(s.overflow()))
    # renommage : largeur du champ
    pg.locator('#kw-body tr').first.locator('[data-action=edit]').click(); pg.wait_for_timeout(200)
    w = pg.locator('.kw-edit-input').bounding_box()['width']
    note(w >= 200, 'renommage : champ assez large', f'{int(w)} px')
    s.shot('04-renommage', el='#kw-body')
    pg.fill('.kw-edit-input', 'sac a dos'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    note('existe déjà' in pg.inner_text('#kw-error'), 'renommage vers un doublon refusé', pg.inner_text('#kw-error'))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(pg.locator('.kw-edit-input').count() == 0, 'Échap annule le renommage')
    pg.locator('#kw-body tr').first.locator('[data-action=edit]').click(); pg.fill('.kw-edit-input', 'chaussures running')
    pg.locator('#kw-body [data-action=save]').click(); pg.wait_for_timeout(300)
    # suppression
    n = pg.locator('#kw-body tr').count()
    pg.locator('#kw-body tr', has_text='<img').locator('[data-action=delete]').click(); pg.wait_for_timeout(300)
    note(pg.locator('#kw-body tr').count() == n - 1, 'suppression d’un mot-clé')
    # --- 3. Listes
    s.answers.append('Marques'); pg.click('[data-list-action=new]'); pg.wait_for_timeout(300)
    s.answers.append(''); pg.click('[data-list-action=new]'); pg.wait_for_timeout(300)
    note('nom' in pg.inner_text('#kw-error').lower(), 'liste sans nom refusée', pg.inner_text('#kw-error'))
    pg.click('.list-chip[data-list=all]'); pg.wait_for_timeout(200)
    for name in ['tente', 'gourde', 'lampe', 'boussole']:
        pg.locator('#kw-body tr', has_text=name).first.locator('.pick').check()
    pg.select_option('#bulk-list', label='Marques'); pg.click('#bulk-move'); pg.wait_for_timeout(300)
    note('Marques 4' in pg.inner_text('#lists-bar').replace('\n', ' '), 'transfert en lot vers Marques', pg.inner_text('#lists-bar').replace('\n', ' '))
    s.shot('05-listes')
    # --- 4. Scan avec faux Google
    g.ranks = {'chaussures running': 3, 'sac a dos': 12, 'tente': 1, 'gourde': 7, 'lampe': None, 'boussole': 25}
    g.ranks[long_kw.strip().lower()] = 2
    pg.click('.list-chip[data-list=all]'); pg.wait_for_timeout(200)
    pg.click('#run-btn'); pg.wait_for_timeout(2500)
    s.shot('06-scan-en-cours')
    st = s.run_state()
    note(st and st['status'] == 'running', 'scan lancé', st and st['status'])
    r = s.wait_run(150)
    note(r and r['status'] == 'done', 'scan terminé', r and r['status'] + ' ' + str(r.get('message')))
    data = s.storage()
    proj = data['projects'][0]
    pos = {k['text']: (k['checks'][-1]['pos'] if k['checks'] else 'jamais') for k in proj['keywords']}
    print('   positions :', pos)
    note(pos.get('chaussures running') == 3 and pos.get('sac a dos') == 12 and pos.get('tente') == 1, 'positions exactes (annonces ignorées, page 2 comptée)')
    note(pos.get('lampe') is None and pos.get('boussole') is None, 'absents du top 20 → non trouvés')
    s.shot('07-apres-scan', full=True)
    note(not s.overflow(), 'pas de débordement après scan', str(s.overflow()))
    # --- 5. Captcha
    g.captcha_once.add('tente')
    pg.locator('#kw-body tr', has_text='tente').first.locator('[data-action=check]').click()
    for _ in range(60):
        st = s.run_state()
        if st and st['status'] == 'blocked': break
        pg.wait_for_timeout(250)
    pg.wait_for_timeout(300)
    note(st and st['status'] == 'blocked', 'captcha : scan en pause', st and st['status'])
    note(pg.is_visible('#blocked-notice'), 'captcha : message affiché dans le tableau de bord')
    s.shot('08-captcha')
    # l'utilisateur « résout » : l'onglet de recherche revient sur la page Google
    tabs = [t for t in s.ctx.pages if 'google.fr' in t.url]
    if tabs:
        tabs[0].goto('https://www.google.fr/search?q=tente&hl=fr&gl=fr&pws=0')
    r = s.wait_run(40)
    note(r and r['status'] == 'done', 'captcha résolu : scan repris et terminé', r and r['status'])
    # --- 6. Page Google ouverte à la main
    gp = s.ctx.new_page(); s.watch(gp)
    gp.goto('https://www.google.fr/search?q=sac+a+dos&hl=fr&gl=fr'); gp.wait_for_timeout(1500)
    note(gp.locator('.spc-rank').count() == 10, 'page Google : 10 résultats numérotés (annonce exclue)', str(gp.locator('.spc-rank').count()))
    note(gp.is_visible('#spc-panel'), 'page Google : panneau affiché')
    gp.screenshot(path=f'{SHOTS}/09-page-google.png')
    gp.close()
    # --- 7. Panneau détail + Time Machine
    pg.bring_to_front()
    pg.locator('.kw-text', has_text='chaussures running').first.click(); pg.wait_for_timeout(500)
    note(pg.is_visible('#drawer'), 'panneau détail ouvert')
    s.shot('10-detail')
    note(not s.overflow(), 'pas de débordement (détail)', str(s.overflow()))
    pg.fill('#target-input', '/chaussures-running'); pg.click('#target-form button'); pg.wait_for_timeout(300)
    note('Google classe' in pg.inner_text('#target-status') or 'autre page' in pg.inner_text('#target-status'), 'page cible enregistrée', pg.inner_text('#target-status')[:60])
    pg.click('#open-machine'); pg.wait_for_timeout(500)
    note(pg.is_visible('#machine'), 'Time Machine ouverte')
    s.shot('11-time-machine')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(pg.locator('#machine').is_hidden(), 'Échap ferme la Time Machine')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(pg.locator('#drawer').is_hidden(), 'Échap ferme le panneau')
    # --- 8. Modifier le projet / purge / suppression
    pg.click('#edit-project'); pg.wait_for_timeout(200)
    note(pg.input_value('[name=depth]') == '20' and pg.is_checked('#schedule-enabled'), 'formulaire de modification pré-rempli')
    pg.click('#project-cancel'); pg.wait_for_timeout(200)
    pg.click('#purge-project'); pg.wait_for_timeout(400)
    data = s.storage()
    note(all(not k['checks'] for k in data['projects'][0]['keywords']) and len(data['projects'][0]['keywords']) == 7, 'purge : historique vidé, mots-clés gardés')
    note(not [k for k in data if k.startswith('serp:')], 'purge : SERP supprimées')
    s.shot('12-apres-purge')
    print('\nERREURS JS :', s.errors or 'aucune')
    print('CONSTATS :', F or 'aucun')
    s.close()
