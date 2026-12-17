"""Bêta-test 2.2, passe 2 : cas limites, gros volume, fenêtres, rapport, pause interrompue."""
import sys, json, time
sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from harness import *

F = []
def note(ok, label, extra=''):
    print(('✔ ' if ok else '✘ ') + label + (f'  [{extra}]' if extra else ''), flush=True)
    if not ok: F.append(label + (f' [{extra}]' if extra else ''))

# Gros projet : 300 mots-clés × 120 jours, 5 concurrents, 6 listes, annotations, 300 alertes, 25 000 requêtes Search Console
SEED = r"""async () => {
  const DAY = 86400000, now = Date.now();
  const comps = ['concurrent-numero-un-tres-long.fr', 'b-shop.fr', 'c-shop.fr', 'd-shop.fr', 'e-shop.fr'];
  const lists = Array.from({ length: 6 }, (_, i) => ({ id: 'L' + i, name: 'Liste ' + (i + 1) }));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const keywords = [];
  for (let i = 0; i < 300; i++) {
    const checks = []; let pos = 1 + Math.floor(rnd() * 40);
    for (let d = 119; d >= 0; d--) {
      pos = Math.max(1, Math.min(60, pos + Math.round((rnd() - 0.5) * 4)));
      const found = pos <= 30;
      const cp = comps.map(() => { const v = 1 + Math.floor(rnd() * 35); return v <= 20 ? v : 0; });
      const url = 'https://www.gros.fr/page-' + i + (d < 30 && i % 17 === 0 ? '-v2' : '');
      const c = { t: now - d * DAY - 3600000, pos: found ? pos : null, url: found ? url : null, depth: 30, snap: 20, source: 'auto', cp };
      if (i % 23 === 0 && found) c.alt = [[pos + 3, 'https://www.gros.fr/doublon-' + i]];
      if (d < 10) c.f = { paa: 1, ...(i % 5 === 0 ? { fs: i % 10 === 0 ? 2 : 1 } : {}), ...(i % 7 === 0 ? { video: 1 } : {}) };
      checks.push(c);
    }
    keywords.push({ id: 'K' + i, text: 'mot clé numéro ' + i + (i % 9 === 0 ? ' avec une expression vraiment très longue pour tester' : ''), target: i % 17 === 0 ? 'https://www.gros.fr/page-' + i : '', listId: i % 7 === 6 ? null : lists[i % 6].id, checks });
  }
  const project = { id: 'BIG', name: 'Gros projet', domain: 'gros.fr', country: 'fr', depth: 30, pages: 3, delay: 5, serpPages: 2,
    schedule: { enabled: true, days: [1, 2, 3, 4, 5], time: '07:40' }, lastSlot: now, competitors: comps,
    alerts: { drop: 5, top10: true, target: true, notify: 'auto' }, pace: { jitter: true, every: 20, pause: 2 },
    lists, keywords, notes: [{ id: 'N1', t: now - 40 * DAY, text: 'Mise à jour Google de mars', kwId: null }, { id: 'N2', t: now - 10 * DAY, text: 'Refonte', kwId: 'K0' }],
    gsc: { account: 'demo@example.com', siteUrl: 'sc-domain:gros.fr', period: 28 }, createdAt: now - 130 * DAY };
  const alerts = Array.from({ length: 300 }, (_, i) => ({ t: now - (300 - i) * 3600000, kwId: 'K' + (i % 300), kw: 'mot clé numéro ' + (i % 300), type: ['drop', 'top10out', 'top10in', 'target', 'lost'][i % 5], from: 4, to: 14, url: 'https://www.gros.fr/x' }));
  const rows = Array.from({ length: 25000 }, (_, i) => ['requête ' + i + (i % 3 ? ' mot clé numéro ' + (i % 300) : ' autre sujet'), i % 40, 25000 - i, 1 + (i % 40)]);
  const { projects = [] } = await chrome.storage.local.get('projects');
  await chrome.storage.local.set({ projects: [...projects, project], 'alerts:BIG': alerts,
    'gsc:BIG': { fetchedAt: now, period: 28, startDate: '2026-11-19', endDate: '2026-12-16', totals: { clicks: 900, impressions: 90000, ctr: 0.01, position: 18 }, rows } });
}"""

def timed(pg, js):
    return pg.evaluate(f"() => {{ const t = performance.now(); {js}; return Math.round(performance.now() - t); }}")

with sync_playwright() as p:
    g = FakeGoogle(); s = Session(p, g, width=1440, height=950); pg = s.page
    # --- A. Projet vide
    pg.fill('[name=name]', 'Vide'); pg.fill('[name=domain]', 'vide.fr')
    pg.fill('[name=competitors]', '<img src=x onerror=alert(1)>.fr\nconcurrent-au-nom-vraiment-tres-long-pour-voir.com\nb.fr\nc.fr\nd.fr\ne.fr\nf.fr')
    pg.click('#project-submit'); pg.wait_for_timeout(400)
    pr = s.storage()['projects'][0]
    note(pr['competitors'] == ['concurrent-au-nom-vraiment-tres-long-pour-voir.com', 'b.fr', 'c.fr', 'd.fr', 'e.fr'], 'domaine concurrent invalide refusé, 5 au maximum', str(pr['competitors']))
    for tab in ('visibility', 'alerts', 'opps', 'canni', 'features'):
        pg.click(f'#ins-tabs [data-ins={tab}]'); pg.wait_for_timeout(150)
        txt = pg.inner_text('#ins-body').strip()
        note(len(txt) > 20, f'projet vide, onglet {tab} : message explicatif', txt[:70].replace('\n', ' '))
    with s.ctx.expect_page() as rp: pg.click('#report-btn')
    rep = rp.value; s.watch(rep); rep.wait_for_load_state(); rep.wait_for_timeout(500)
    note('Aucun relevé sur cette période' in rep.inner_text('#report'), 'rapport d’un projet vide : « Aucun relevé »')
    rep.close()

    # --- B. Gros volume
    pg.evaluate(SEED); pg.wait_for_timeout(600)
    pg.reload(); pg.wait_for_timeout(1500)
    pg.click('.project-item >> nth=1'); pg.wait_for_timeout(1500)
    t_render = timed(pg, 'render()')
    note(t_render < 600, f'rendu complet du gros projet (300 mots-clés × 120 jours, 5 concurrents)', f'{t_render} ms')
    times = {}
    for tab in ('visibility', 'alerts', 'opps', 'canni', 'features'):
        times[tab] = timed(pg, f"document.querySelector('#ins-tabs [data-ins={tab}]').click()")
        pg.wait_for_timeout(100)
    note(max(times.values()) < 800, 'onglets Analyses rapides sur gros volume', json.dumps(times))
    pg.click('#ins-tabs [data-ins=opps]'); pg.wait_for_timeout(300)
    t0 = time.time(); pg.fill('#opp-filter', 'autre sujet'); pg.wait_for_timeout(700)
    note(pg.locator('.opp-table tbody tr').count() == 100 and pg.evaluate("document.activeElement.id") == 'opp-filter', 'filtre sur 25 000 requêtes', f'{pg.locator(".opp-table tbody tr").count()} lignes')
    s.shot('50-gros-opportunites', el='#insights-card')
    pg.click('#ins-tabs [data-ins=alerts]'); pg.wait_for_timeout(300)
    note(pg.locator('.alert-list li').count() == 150, 'alertes : 150 plus récentes affichées sur 300')
    pg.click('#ins-tabs [data-ins=canni]'); pg.wait_for_timeout(300)
    nc = pg.locator('.canni-item').count()
    note(nc >= 5, f'cannibalisation sur gros volume ({nc} mots-clés)')
    pg.click('#ins-tabs [data-ins=visibility]'); pg.wait_for_timeout(300)
    note(pg.locator('#vis-chart svg path').count() == 6 and pg.locator('#vis-chart .marker').count() == 1, 'visibilité : 6 courbes et l’annotation du projet')
    s.shot('51-gros-visibilite', el='#insights-card')
    # Filtre de liste : tout se recalcule sur la liste
    pg.click('[data-list="L2"]'); pg.wait_for_timeout(500)
    note('Liste 3' in pg.inner_text('#ins-body') and pg.locator('#kw-body tr').count() == 43, 'analyses limitées à la liste choisie', str(pg.locator('#kw-body tr').count()))
    ov = s.overflow()
    note(not ov, 'gros projet : pas de débordement à 1440 px', str(ov[:3]))
    t_open = timed(pg, "document.querySelector('#kw-body [data-action=open]').click()")
    pg.wait_for_timeout(600)
    note(pg.locator('#d-comp tbody tr').count() == 6, 'détail : 6 lignes (vous + 5 concurrents)', f'ouverture {t_open} ms')
    s.shot('52-gros-detail')
    # --- C. Fenêtre au-dessus du détail + Échap
    pg.click('#d-add-note'); pg.wait_for_timeout(200)
    vis_modal = pg.evaluate("(() => { const r = document.querySelector('#note-modal .modal').getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + 30); return !!el.closest('#note-modal'); })()")
    note(vis_modal, 'la fenêtre d’annotation passe au-dessus du détail')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(pg.is_hidden('#note-modal') and pg.is_visible('#drawer'), 'Échap ferme d’abord la fenêtre, le détail reste ouvert')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    note(pg.is_hidden('#drawer'), 'deuxième Échap : le détail se ferme')
    # Annotation sur un mot-clé puis suppression du mot-clé
    pg.click('[data-list="all"]'); pg.wait_for_timeout(400)
    pg.locator('.kw-text', has_text='mot clé numéro 0 ').first.click(); pg.wait_for_timeout(500)
    note(pg.locator('#d-notes li').count() == 2, 'détail : annotation du mot-clé + annotation du projet')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    pg.locator('[data-action=delete][data-id="K0"]').click()
    for _ in range(40):
        big = [x for x in s.storage()['projects'] if x['id'] == 'BIG'][0]
        if not any(k['id'] == 'K0' for k in big['keywords']): break
        pg.wait_for_timeout(250)
    big = [x for x in s.storage()['projects'] if x['id'] == 'BIG'][0]
    note(all(n['kwId'] != 'K0' for n in big['notes']) and len(big['notes']) == 1, 'mot-clé supprimé : son annotation part avec lui')
    # Suppression d'une annotation depuis la puce
    pg.locator('#trend-notes .note-del').first.click(); pg.wait_for_timeout(2500)
    big = [x for x in s.storage()['projects'] if x['id'] == 'BIG'][0]
    note(len(big['notes']) == 0 and pg.locator('#trend-notes .note-chip').count() == 0, 'annotation supprimée depuis la puce (après confirmation)')
    # Effacer les alertes
    pg.click('#ins-tabs [data-ins=alerts]'); pg.wait_for_timeout(200)
    pg.click('#ins-clear-alerts'); pg.wait_for_timeout(1500)
    note('Aucune alerte' in pg.inner_text('#ins-body'), 'alertes effacées')
    # Opportunités : ajout dans la liste filtrée
    pg.click('[data-list="L1"]'); pg.wait_for_timeout(300)
    pg.click('#ins-tabs [data-ins=opps]'); pg.wait_for_timeout(300)
    pg.fill('#opp-filter', 'autre sujet'); pg.wait_for_timeout(500)
    q = pg.locator('[data-follow]').first.get_attribute('data-follow')
    pg.locator('[data-follow]').first.click(); pg.wait_for_timeout(2500)
    big = [x for x in s.storage()['projects'] if x['id'] == 'BIG'][0]
    added = [k for k in big['keywords'] if k['text'] == q]
    note(added and added[0]['listId'] == 'L1', 'requête suivie ajoutée à la liste affichée', q)
    # Search Console à reconnecter
    pg.evaluate("chrome.storage.local.get('gsc:BIG').then(o => chrome.storage.local.set({ 'gsc:BIG': { ...o['gsc:BIG'], rows: undefined, needsAuth: true } }))"); pg.wait_for_timeout(500)
    note('reconnectez le compte Google' in pg.inner_text('#ins-body'), 'opportunités : message clair si la Search Console est déconnectée')
    # --- D. Petits écrans avec 5 concurrents + colonnes Search Console
    for w in (1280, 1024):
        pg.set_viewport_size({'width': w, 'height': 900}); pg.wait_for_timeout(400)
        for tab in ('visibility', 'canni', 'features', 'alerts'):
            pg.click(f'#ins-tabs [data-ins={tab}]'); pg.wait_for_timeout(250)
            ov = s.overflow()
            note(not ov, f'{w} px, onglet {tab}, 5 concurrents : pas de débordement', str(ov[:3]))
    s.shot('53-gros-1024', full=False)
    pg.set_viewport_size({'width': 1440, 'height': 950})
    # --- E. Rapport : périodes, listes, sans concurrents
    with s.ctx.expect_page() as rp: pg.click('#report-btn')
    rep = rp.value; s.watch(rep); rep.wait_for_load_state(); rep.wait_for_timeout(1200)
    opts = rep.locator('#period option').all_inner_texts()
    note(len(opts) >= 6 and any('(en cours)' in o for o in opts), 'rapport : 30 j, 90 j et un choix par mois', ' | '.join(opts[:5]))
    for i in range(len(opts)):
        rep.select_option('#period', index=i); rep.wait_for_timeout(250)
    rep.select_option('#scope', 'L3'); rep.wait_for_timeout(300)
    note('liste « Liste 4 »' in rep.inner_text('.sub'), 'rapport filtré sur une liste')
    rep.select_option('#scope', 'none'); rep.wait_for_timeout(300)
    rep.select_option('#period', '90'); rep.select_option('#scope', 'all'); rep.wait_for_timeout(600)
    rows = rep.locator('h2:has-text("Tous les mots-clés") + table tbody tr').count()
    note(rows >= 290, f'rapport 90 jours : tous les mots-clés ({rows})')
    rep.screenshot(path=f'{SHOTS}/54-rapport-gros.png', full_page=False)
    rep.close()
    pg.click('.project-item >> nth=0'); pg.wait_for_timeout(300)
    # --- F. Pause anti-captcha interrompue par « Arrêter »
    pg.fill('#kw-input', 'un\ndeux\ntrois'); pg.click('#kw-form button[type=submit]'); pg.wait_for_timeout(2500)
    g.ranks = {'un': 3, 'deux': 5, 'trois': 7}
    pg.wait_for_timeout(500); pg.evaluate("chrome.storage.local.get('projects').then(o => { o.projects[0].pace = { jitter: false, every: 1, pause: 1 }; o.projects[0].delay = 2; return chrome.storage.local.set(o); })")
    pg.wait_for_timeout(300); pg.click('#run-btn')
    st = None
    for _ in range(150):
        st = s.run_state()
        if st and st.get('pausedUntil'): break
        pg.wait_for_timeout(200)
    has_alarm = s.sw.evaluate("chrome.alarms.get('run-resume').then(a => !!a)")
    note(bool(st and st.get('pausedUntil')) and has_alarm, 'grande pause programmée (alarme)')
    pg.click('#stop-btn'); pg.wait_for_timeout(700)
    st = s.run_state(); has_alarm = s.sw.evaluate("chrome.alarms.get('run-resume').then(a => !!a)")
    note(st['status'] == 'stopped' and not has_alarm and not st.get('pausedUntil'), 'Arrêter pendant la pause : arrêt net, alarme annulée')
    s.sw.evaluate("resumeAfterPause()"); pg.wait_for_timeout(500)
    note(s.run_state()['status'] == 'stopped', 'une reprise tardive ne relance pas une vérification arrêtée')
    print('\nERREURS JS :', s.errors or 'aucune')
    print('DIALOGUES :', [d[1][:50] for d in s.dialogs])
    print('CONSTATS :', F or 'aucun')
    s.close()
