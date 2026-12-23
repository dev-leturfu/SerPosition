import sys, json; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from harness import *
F = []
def note(ok, label, extra=''):
    print(('✔ ' if ok else '✘ ') + label + (f'  [{extra}]' if extra else ''))
    if not ok: F.append(label + (f' [{extra}]' if extra else ''))
SHIFT_DAY = """(async (days) => { const a = await chrome.storage.local.get(null);
  for (const key of Object.keys(a)) if (key.startsWith('h:')) a[key].forEach(c => c.t -= days * 86400000);
  for (const key of Object.keys(a)) if (key.startsWith('serp:')) a[key].forEach(s => s.t -= days * 86400000);
  await chrome.storage.local.set(a); })"""

import os
SECTION = os.environ.get('SECTION', 'A')
with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g); pg = s.page
    pg.fill('[name=name]', 'Mon site'); pg.fill('[name=domain]', 'monsite.fr'); pg.select_option('[name=delay]', '3'); pg.select_option('[name=serpPages]', '2')
    pg.click('#project-submit'); pg.wait_for_timeout(300)
    pg.fill('#kw-input', 'chaussures running\nsac a dos\ntente'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(300)
    if SECTION == 'A':
        # --- 3 jours de scans avec mouvements
        plan = [{'chaussures running': 6, 'sac a dos': 14, 'tente': None}, {'chaussures running': 4, 'sac a dos': 9, 'tente': 18}, {'chaussures running': 2, 'sac a dos': 11, 'tente': 15}]
        for day, ranks in enumerate(plan):
            g.ranks = ranks; g.shift = day * 3
            print('jour', day, flush=True); pg.click('#run-btn'); r = s.wait_run(120)
            if day < 2: pg.wait_for_timeout(2000); pg.evaluate(SHIFT_DAY, 1); pg.wait_for_timeout(300)
        note(r['status'] == 'done', '3 scans sur 3 « jours »')
        hits = [h for h in g.hits if h[0] == 'chaussures running']
        note(any(h[1] == 10 for h in hits), 'pages 1 et 2 toujours lues (même site trouvé en page 1)', str(hits[:4]))
        pg.reload(); pg.wait_for_timeout(600)
        evo = {t.split('\n')[0]: t for t in pg.locator('#kw-body tr').all_inner_texts()}
        row = pg.locator('#kw-body tr', has_text='chaussures running').inner_text()
        note('▲ 2' in row, 'évolution ▲ 2 (4 → 2)', row.replace('\n', ' ')[:80])
        note('▼ 2' in pg.locator('#kw-body tr', has_text='sac a dos').inner_text(), 'évolution ▼ 2 (9 → 11)')
        note(pg.locator('#kw-body tr', has_text='chaussures running').locator('svg.spark').count() == 1, 'mini-courbe affichée')
        note(pg.locator('#trend-chart rect[rx]').count() >= 3, 'graphique de suivi : barres sur 3 jours', str(pg.locator('#trend-chart rect[rx]').count()))
        s.shot('20-trois-jours', full=True)
        note(not s.overflow(), 'pas de débordement (3 jours)', str(s.overflow()))
        # Time Machine sur 3 jours
        pg.locator('[data-action=machine]').first.click(); pg.wait_for_timeout(500)
        note('2 jours plus tard' in pg.inner_text('#m-days'), 'Time Machine : écart entre la 1re et la dernière SERP', pg.inner_text('#m-days'))
        note('+4' in pg.inner_text('#m-mid'), 'Time Machine : notre page +4 (6 → 2)', pg.inner_text('#m-mid').replace('\n', ' ')[:40])
        pg.locator('#m-body-a tr').nth(0).click(); pg.wait_for_timeout(200)
        note(pg.locator('tr.sel').count() >= 1, 'Time Machine : sélection d’un concurrent')
        s.shot('21-time-machine-3-jours')
        note(not s.overflow(), 'pas de débordement (Time Machine)', str(s.overflow()))
        pg.keyboard.press('Escape')
        # détail : graphique
        pg.locator('.kw-text', has_text='chaussures running').click(); pg.wait_for_timeout(400)
        fs = pg.evaluate("parseFloat(getComputedStyle(document.querySelector('#d-chart .tick')).fontSize) * (document.querySelector('#d-chart svg').getBoundingClientRect().width / document.querySelector('#d-chart svg').viewBox.baseVal.width)")
        note(fs < 13, 'graphique du détail : chiffres à taille normale', f'{fs:.1f}px')
        s.shot('22-detail-3-jours')
        pg.keyboard.press('Escape')
    if SECTION == 'B':
        g.ranks = {'chaussures running': 2, 'sac a dos': 11, 'tente': 15}
        pg.click('#run-btn'); s.wait_run(120); pg.wait_for_timeout(1500)
        # --- Scan programmé (créneau manqué) + notification
        pg.click('#edit-project'); pg.wait_for_timeout(200); pg.check('#schedule-enabled')
        pg.evaluate("document.querySelectorAll('input[name=day]').forEach(cb => cb.checked = true)")
        pg.click('#project-submit'); pg.wait_for_timeout(300)
        pg.evaluate("chrome.storage.local.get('projects').then(o => { const d = new Date(Date.now() - 5 * 60000); o.projects[0].lastSlot = 0; o.projects[0].schedule.time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); return chrome.storage.local.set(o); })")
        g.ranks = {'chaussures running': 1, 'sac a dos': 11, 'tente': 15}
        s.sw.evaluate("chrome.alarms.create('scheduler', { when: Date.now() + 300 })")
        pg.wait_for_timeout(1500)
        st = s.run_state()
        note(st and st['trigger'] == 'auto', 'scan programmé déclenché par l’alarme', st and st.get('trigger'))
        r = s.wait_run(90)
        note(r['status'] == 'done' and r.get('trigger') == 'auto', 'scan programmé terminé', json.dumps(r['stats']))
        data = s.storage()
        note(all(len(k['checks']) == 1 for k in data['projects'][0]['keywords']), 'même jour : le scan programmé remplace celui du jour (1 relevé, pas 2)')
        alarm = s.sw.evaluate("chrome.alarms.get('scheduler').then(a => a && a.scheduledTime)")
        note(bool(alarm), 'alarme reprogrammée pour le prochain créneau')
        # --- 2 projets : file d'attente
        pg.click('#new-project'); pg.fill('[name=name]', 'Client B'); pg.fill('[name=domain]', 'client-b.fr'); pg.select_option('[name=delay]', '3'); pg.click('#project-submit'); pg.wait_for_timeout(300)
        pg.fill('#kw-input', 'alpha\nbeta'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(300)
        pg.click('.project-item >> nth=0'); pg.wait_for_timeout(200); pg.click('#run-btn'); pg.wait_for_timeout(800)
        pg.click('.project-item >> nth=1'); pg.wait_for_timeout(200)
        note(pg.inner_text('#run-btn') == 'Ajouter à la file', 'autre projet pendant un scan : « Ajouter à la file »', pg.inner_text('#run-btn'))
        pg.click('#run-btn'); pg.wait_for_timeout(300)
        note('file d’attente' in pg.inner_text('#run-text'), 'projet B en file d’attente', pg.inner_text('#run-text')[:60])
        s.shot('23-file-attente')
        for _ in range(240):
            st = s.run_state()
            if st and st['projectName'] == 'Client B' and st['status'] == 'done': break
            pg.wait_for_timeout(250)
        note(st['projectName'] == 'Client B' and st['status'] == 'done', 'projet B lancé puis terminé automatiquement')
    if SECTION == 'C':
        g.ranks = {'chaussures running': 2, 'sac a dos': 11, 'tente': 15}
        pg.click('#run-btn'); s.wait_run(120); pg.wait_for_timeout(1500)
        # --- Import / export CSV
        pg.click('#new-project'); pg.fill('[name=name]', 'Client B'); pg.fill('[name=domain]', 'client-b.fr'); pg.click('#project-submit'); pg.wait_for_timeout(300)
        pg.click('.project-item >> nth=0'); pg.wait_for_timeout(300)
        with pg.expect_download() as d: pg.click('#export-kw-btn')
        kwcsv = os.path.join(OUT, 'kw.csv'); d.value.save_as(kwcsv)
        txt = open(kwcsv, encoding='utf-8-sig').read()
        note(txt.startswith('liste;mot_cle;page_cible') and 'tente' in txt, 'export des mots-clés', txt.splitlines()[0])
        with pg.expect_download() as d: pg.click('#export-btn')
        hist = open(d.value.path(), encoding='utf-8-sig').read().splitlines()
        note(len(hist) == 4 and hist[0].startswith('projet;liste'), 'export de l’historique : 3 relevés + en-tête', str(len(hist)))
        pg.click('.project-item >> nth=1'); pg.wait_for_timeout(300)
        pg.set_input_files('#import-file', kwcsv); pg.wait_for_timeout(500)
        note('3 mots-clés ajoutés' in pg.inner_text('#kw-ok'), 'import des mots-clés dans le projet B', pg.inner_text('#kw-ok'))
        # --- Sauvegarde (un projet programmé, pour vérifier que l'alarme revient après restauration)
        pg.evaluate("chrome.storage.local.get('projects').then(o => { o.projects[0].schedule.enabled = true; return chrome.storage.local.set(o); })"); pg.wait_for_timeout(200)
        pg.reload(); pg.wait_for_timeout(600)
        pg.click('#backup-btn'); pg.wait_for_timeout(400)
        with pg.expect_download() as d: pg.click('#bk-download')
        bk = os.path.join(OUT, 'backup.json'); d.value.save_as(bk)
        s.shot('24-sauvegarde', el='#backup .modal')
        pg.click('[data-close=backup]')
        before = s.storage(); before_n = sum(len(k['checks']) for p_ in before['projects'] for k in p_['keywords'])
        s2 = Session(p, g); s2.page.click('#backup-btn'); s2.page.wait_for_timeout(200); s2.page.click('#backup-tabs [data-tab=import]')
        s2.page.set_input_files('#bk-file', bk); s2.page.wait_for_timeout(300); s2.page.click('#bk-restore'); s2.page.wait_for_timeout(800)
        after = s2.storage(); after_n = sum(len(k['checks']) for p_ in after['projects'] for k in p_['keywords'])
        note(len(after['projects']) == 2 and before_n == after_n and len([k for k in after if k.startswith('serp:')]) == len([k for k in before if k.startswith('serp:')]), 'sauvegarde restaurée à l’identique dans une nouvelle session', f'{before_n} = {after_n} relevés')
        note(bool(s2.sw.evaluate("chrome.alarms.get('scheduler').then(a => !!a)")), 'restauration : programmation réactivée (alarme)')
        s2.page.click('[data-close=backup]'); s2.page.wait_for_timeout(300)
        note(s2.page.inner_text('#p-name') in ('Mon site', 'Client B'), 'restauration : projet affiché', s2.page.inner_text('#p-name'))
        s2.close()
        # --- Petits écrans
        for w, h in [(1280, 720), (1024, 768), (800, 900)]:
            pg.set_viewport_size({'width': w, 'height': h}); pg.click('.project-item >> nth=0'); pg.wait_for_timeout(400)
            ov = s.overflow()
            note(not ov, f'écran {w}×{h} : pas de débordement', str(ov[:4]))
            s.shot(f'25-ecran-{w}')
    print('\nERREURS JS :', s.errors or 'aucune')
    print('CONSTATS :', F or 'aucun')
    s.close()
