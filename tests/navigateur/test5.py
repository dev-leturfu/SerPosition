"""Tests 2.4 dans la vraie extension : rythme réglable, captcha « réessayer plus tard », son, Exporter / Importer."""
import sys, os, json; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import *
ok = 0; ko = 0
def check(c, label):
    global ok, ko
    print(('✔ ' if c else '✘ ') + label, flush=True)
    if c: ok += 1
    else: ko += 1

with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g); pg = s.page
    pg.fill('[name=domain]', 'monsite.fr'); pg.fill('[name=name]', 'Démo'); pg.click('#project-submit'); pg.wait_for_timeout(300)
    pg.fill('#kw-input', 'alpha\nbeta\ngamma'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(300)
    g.ranks = {'alpha': 2, 'beta': 4, 'gamma': 6}

    # Barre latérale
    check(pg.inner_text('#backup-btn').strip() == '📤 Exporter' and pg.inner_text('#restore-btn').strip() == '📥 Importer', 'boutons « Exporter » puis « Importer » dans la barre latérale')
    b1 = pg.locator('#backup-btn').bounding_box(); b2 = pg.locator('#restore-btn').bounding_box()
    check(b2['y'] > b1['y'], '« Importer » est sous « Exporter »')

    # Formulaire : nouveaux réglages
    pg.click('#edit-project'); pg.wait_for_timeout(300)
    check(pg.get_attribute('[name=pacePause]', 'type') == 'number' and pg.get_attribute('[name=pacePause]', 'max') == '60', 'durée de la grande pause : champ libre de 1 à 60 min')
    check(not pg.is_visible('[name=paceRetryDelay]'), 'délai de nouvel essai caché en mode « me prévenir »')
    check(pg.is_disabled('[name=pacePause]'), 'durée grisée tant que la grande pause est à 0')
    pg.fill('[name=paceEvery]', '15'); pg.fill('[name=pacePause]', '12')
    pg.select_option('[name=paceCaptcha]', 'retry'); pg.wait_for_timeout(100)
    check(pg.is_visible('[name=paceRetryDelay]') and pg.is_visible('[name=paceRetryTries]'), 'mode « réessayer plus tard » : délai et nombre d’essais affichés')
    pg.fill('[name=paceRetryDelay]', '30'); pg.fill('[name=paceRetryTries]', '2')
    check(pg.is_checked('[name=alertSound]'), 'alerte sonore cochée par défaut')
    pg.click('#test-sound'); pg.wait_for_timeout(600)
    pg.locator('[name=paceCaptcha]').scroll_into_view_if_needed()
    s.shot('v24-formulaire', el='#project-form')
    pg.click('#project-submit'); pg.wait_for_timeout(400)
    pr = s.storage()['projects'][0]
    check(pr['pace'] == {'jitter': True, 'every': 15, 'pause': 12, 'onCaptcha': 'retry', 'retryDelay': 30, 'retryTries': 2} and pr['alerts']['sound'] is True,
          f"réglages enregistrés ({pr['pace']})")
    pg.click('#edit-project'); pg.wait_for_timeout(300)
    check(pg.input_value('[name=pacePause]') == '12' and pg.input_value('[name=paceCaptcha]') == 'retry' and pg.is_visible('[name=paceRetryDelay]'), 'réglages relus dans le formulaire')
    pg.click('#project-cancel'); pg.wait_for_timeout(200)

    # Captcha : mis de côté puis nouvel essai
    g.captcha_once.add('beta')
    pg.click('#run-btn')
    st = None
    for _ in range(80):
        st = s.run_state()
        if st and st.get('retryReason') == 'captcha' and st.get('pausedUntil'): break
        pg.wait_for_timeout(250)
    check(st and st['status'] == 'running' and st['captchaRetries'] == 1, 'captcha : vérification mise de côté (pas de pause « en attente »)')
    mins = (st['pausedUntil'] - pg.evaluate('Date.now()')) / 60000 if st else 0
    check(23 < mins < 37, f'nouvel essai prévu dans {mins:.0f} min')
    pg.wait_for_timeout(500)
    txt = pg.inner_text('#run-status') if pg.locator('#run-status').count() else pg.inner_text('main')
    check('nouvel essai vers' in txt, 'tableau de bord : « captcha Google … nouvel essai vers HH:MM »')
    check(not pg.is_visible('#blocked-notice'), 'pas d’encadré « résolvez le captcha »')
    s.shot('v24-captcha-plus-tard')
    s.sw.evaluate('resumeAfterPause()')     # l'heure du nouvel essai est arrivée
    r = s.wait_run(60)
    pos = {k['text']: k['checks'][-1]['pos'] for k in s.storage()['projects'][0]['keywords'] if k['checks']}
    check(r['status'] == 'done' and pos == {'alpha': 2, 'beta': 4, 'gamma': 6}, f'nouvel essai réussi, vérification terminée ({pos})')

    # Exporter
    pg.click('#backup-btn'); pg.wait_for_timeout(400)
    check(pg.inner_text('#backup-title') == '📤 Exporter' and pg.is_visible('#backup-export'), 'Exporter : fenêtre ouverte sur l’export')
    pg.check('input[name=bk-mode][value=custom]'); pg.wait_for_timeout(200)
    check(pg.locator('#bk-rows tr:first-child td').count() == 8, 'export personnalisé : listes, alertes et annotations au choix')
    pg.click('[data-bk-all="0"]'); pg.wait_for_timeout(200)
    check(pg.is_disabled('#bk-download') or 'Rien' in pg.inner_text('#bk-size'), '« Tout décocher » vide la sélection')
    pg.click('[data-bk-all="1"]'); pg.wait_for_timeout(200)
    pg.select_option('#bk-format', 'csv'); pg.wait_for_timeout(300)
    check(pg.inner_text('#bk-ext') == '.csv' and pg.input_value('#bk-filename').startswith('serposition-releves-'), 'format .csv : extension et nom adaptés')
    s.shot('v24-exporter', el='#backup .modal')
    with pg.expect_download() as d: pg.click('#bk-download')
    csvp = d.value.path(); csv = open(csvp, encoding='utf-8-sig').read().splitlines()
    check(d.value.suggested_filename.endswith('.csv') and csv[0].startswith('Projet;Domaine;Liste;Mot-clé') and len(csv) == 4 and ';2;' in csv[1], f'CSV des relevés ({len(csv) - 1} lignes)')
    pg.select_option('#bk-format', 'json'); pg.fill('#bk-filename', 'ma sauvegarde'); pg.select_option('#bk-period', '30'); pg.wait_for_timeout(300)
    with pg.expect_download() as d: pg.click('#bk-download')
    check(d.value.suggested_filename == 'ma sauvegarde.json', f'nom de fichier personnalisé ({d.value.suggested_filename})')
    bk = json.load(open(d.value.path()))
    check(bk['period'] and len(bk['projects'][0]['project']['keywords']) == 3, 'période d’historique notée dans la sauvegarde')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)

    # Importer : fusion
    bk['projects'][0]['project']['keywords'].append({'id': 'kx', 'text': 'delta', 'listId': None, 'target': '',
        'checks': [{'t': bk['projects'][0]['project']['keywords'][0]['checks'][0]['t'] - 86400000 * 2, 'pos': 8, 'url': 'https://www.monsite.fr/delta', 'depth': 10}]})
    path = os.path.join(OUT, 'fusion.json'); json.dump(bk, open(path, 'w'))
    pg.click('#restore-btn'); pg.wait_for_timeout(300)
    check(pg.inner_text('#backup-title') == '📥 Importer' and pg.is_visible('#backup-import'), 'Importer : fenêtre ouverte directement sur l’import')
    pg.set_input_files('#bk-file', path); pg.wait_for_timeout(400)
    sel = pg.locator('#bk-import-rows select').first
    check(sel.input_value() == 'merge' and 'Fusionner' in sel.inner_text(), 'projet déjà présent : « Fusionner » proposé par défaut')
    check(pg.is_visible('#bk-merge-opts'), 'options de fusion affichées')
    s.shot('v24-importer', el='#backup .modal')
    pg.click('#bk-restore'); pg.wait_for_timeout(900)
    okmsg = pg.inner_text('#bk-ok')
    kws = s.storage()['projects'][0]['keywords']
    check('fusionné' in okmsg and len(kws) == 4 and len(s.storage()['projects']) == 1, f'fusion : « {okmsg[:80]} »')
    check(all(len(k['checks']) == 1 for k in kws if k['text'] != 'delta'), 'fusion : aucun relevé en double')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    check('delta' in pg.inner_text('main'), 'mot-clé ajouté visible dans le tableau')

    for w in (1280, 2560):
        pg.set_viewport_size({'width': w, 'height': 950}); pg.wait_for_timeout(200)
        pg.click('#restore-btn'); pg.wait_for_timeout(200); ov1 = s.overflow(); pg.keyboard.press('Escape')
        pg.click('#backup-btn'); pg.wait_for_timeout(200); pg.check('input[name=bk-mode][value=custom]'); ov2 = s.overflow(); pg.keyboard.press('Escape')
        check(not ov1 and not ov2, f'{w} px : aucun débordement ({ov1 + ov2})')
    errs = [e for e in s.errors if 'offscreen' not in e.lower()]
    check(not errs, f'aucune erreur JS ({errs or "aucune"})')
    s.close()
print(f'\n{ok} ✔  {ko} ✘')
sys.exit(1 if ko else 0)
