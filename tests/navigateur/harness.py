"""Banc de test : vraie extension dans Chrome + faux Google (pages de résultats, captcha, OAuth, API)."""
import json, re, tempfile, urllib.parse, os
os.environ['PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS'] = '1'
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
EXT = os.environ.get('SERPOSITION_EXT', os.path.join(HERE, '..', '..', 'extension'))
OUT = os.environ.get('SERPOSITION_OUT', os.path.join(HERE, 'sortie'))
SHOTS = os.path.join(OUT, 'captures')
os.makedirs(SHOTS, exist_ok=True)
os.makedirs(SHOTS, exist_ok=True)

COMP = ['sportmax.fr', 'runshop.fr', 'outdoorplus.com', 'equipement-plus.fr', 'trailstore.fr', 'montagne-equipement.com',
        'campingshop.fr', 'fr.wikipedia.org', 'randonnee-mag.fr', 'basecamp.fr', 'altitude-store.com', 'sentiers.net', 'bivouac.fr',
        'grandair.com', 'ultrarun.fr', 'pisteshop.fr', 'sommet.fr', 'foulee.fr', 'chausse-pied.fr', 'equipe-moi.fr',
        'nature-et-co.fr', 'refuge-store.fr', 'cimes.fr', 'vallee.fr', 'glacier.fr', 'crete.fr', 'col-shop.fr', 'balade.fr', 'gr20.fr', 'boussole.fr']

class FakeGoogle:
    def __init__(self):
        self.ranks = {}          # mot-clé -> position du site testé (None = absent)
        self.captcha_once = set()
        self.shift = 0           # fait bouger les concurrents d'un « jour » à l'autre
        self.hits = []
        self.domain = 'monsite.fr'   # site suivi
        self.comp = COMP             # autres sites de la page
        self.paths = {}          # mot-clé -> chemin de la page classée (sinon tiré du mot-clé)
        self.extra = {}          # mot-clé -> position d'une 2e page du site (cannibalisation)
        self.features = {}       # mot-clé -> liste d'éléments Google à afficher en page 1

    def serp(self, q, start):
        q = q.lower()
        order = self.comp[self.shift % len(self.comp):] + self.comp[:self.shift % len(self.comp)]
        urls = [f'https://www.{h}/{urllib.parse.quote(q.replace(" ", "-"))}' for h in order]
        r = self.ranks.get(q)
        if r:
            path = self.paths.get(q) or urllib.parse.quote(q.replace(" ", "-"))
            urls.insert(r - 1, f'https://www.{self.domain}/{path.lstrip("/")}')
        if self.extra.get(q):
            urls.insert(self.extra[q] - 1, f'https://www.{self.domain}/doublon-' + urllib.parse.quote(q.replace(" ", "-")))
        page = urls[start:start + 10]
        items = ''.join(
            f'<div class="MjjYud"><div data-hveid="h{start+i}"><a href="{u}"><br><h3>Résultat {start+i+1} pour {q}</h3></a><span>{u}</span></div></div>'
            for i, u in enumerate(page))
        ads = '<div id="tads"><a href="https://pub.example.com/"><h3>Annonce</h3></a></div>'
        feats = ''
        if start == 0:
            f = self.features.get(q, [])
            if 'fs' in f:
                feats += '<div class="MjjYud"><block-component><p>Réponse courte…</p><a href="https://www.'+self.domain+'/guide"><h3>Guide complet</h3></a></block-component></div>'
            if 'paa' in f:
                feats += '<div class="MjjYud"><div role="heading">Autres questions posées</div><div class="related-question-pair">Comment choisir ?</div></div>'
            if 'local' in f:
                feats += '<div class="MjjYud"><div id="lu_map">carte</div><a href="https://www.sportmax.fr/magasin">Site Web</a></div>'
            if 'video' in f:
                feats += '<div class="MjjYud"><div role="heading">Vidéos</div><a href="https://www.youtube.com/watch?v=1">vidéo</a></div>'
        nxt = f'<a id="pnnext" href="/search?q={urllib.parse.quote(q)}&start={start+10}">Suivant</a>' if start + 10 < 50 else ''
        return f'<!doctype html><html lang="fr"><head><title>{q} - Recherche Google</title></head><body><div id="search">{ads}<div id="rso">{feats}{items}</div></div>{nxt}</body></html>'

    def handle(self, route):
        url = route.request.url
        u = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(u.query)
        if u.path.startswith('/sorry'):
            return route.fulfill(status=200, content_type='text/html', body='<html><body><form id="captcha-form">Nous avons détecté un trafic inhabituel</form></body></html>')
        q = qs.get('q', [''])[0]
        start = int(qs.get('start', ['0'])[0])
        self.hits.append((q, start))
        if q.lower() in self.captcha_once:
            self.captcha_once.discard(q.lower())
            target = 'https://www.google.fr/sorry/index?continue=' + urllib.parse.quote(url)
            return route.fulfill(status=200, content_type='text/html', body=f'<script>location.replace({json.dumps(target)})</script>')
        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=self.serp(q, start))

class Session:
    def __init__(self, p, google, width=1440, height=950):
        self.dir = tempfile.mkdtemp()
        self.errors = []
        self.ctx = p.chromium.launch_persistent_context(self.dir, executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), headless=True,
            viewport={'width': width, 'height': height}, accept_downloads=True,
            args=['--headless=new', '--disable-features=DisableLoadExtensionCommandLineSwitch',
                  f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
        # tout autre appel à Google (favicon, préchargements…) reste local
        self.ctx.route(re.compile(r'https://[a-z]+\.google\.[a-z.]+/.*'), lambda route: route.fulfill(status=204, body=''))
        self.ctx.route(re.compile(r'https://www\.google\.(fr|com|be|ch|ca)/(search|sorry).*'), google.handle)
        self.sw = self.ctx.service_workers[0] if self.ctx.service_workers else self.ctx.wait_for_event('serviceworker')
        self.sw.on('console', lambda m: m.type in ('error',) and self.errors.append('SW: ' + m.text))
        self.id = self.sw.url.split('/')[2]
        self.ctx.on('page', lambda np: np.on('crash', lambda: print('CRASH onglet', np.url, flush=True)))
        self.page = self.ctx.new_page()
        self.watch(self.page)
        self.page.on('dialog', self.on_dialog)
        self.answers = []
        self.dialogs = []
        self.page.goto(f'chrome-extension://{self.id}/app.html')
        self.page.wait_for_timeout(600)

    def watch(self, pg):
        pg.on('pageerror', lambda e: self.errors.append(f'PAGE {pg.url[:60]}: {e}'))
        pg.on('console', lambda m: m.type == 'error' and 'favicon' not in m.text and self.errors.append(f'CONSOLE {pg.url[:50]}: {m.text}'))

    def on_dialog(self, d):
        self.dialogs.append((d.type, d.message))
        if d.type == 'prompt':
            d.accept(self.answers.pop(0) if self.answers else '')
        else:
            d.accept()

    def shot(self, name, full=False, el=None):
        path = f'{SHOTS}/{name}.png'
        (self.page.locator(el).screenshot(path=path) if el else self.page.screenshot(path=path, full_page=full))
        return path

    def storage(self):
        # Historique rangé par mot-clé (h:<id>) : remis dans chaque mot-clé pour les tests
        return self.page.evaluate('''chrome.storage.local.get(null).then((a) => {
          for (const p of a.projects || []) for (const k of p.keywords) if (Array.isArray(a['h:' + k.id])) k.checks = a['h:' + k.id]; else if (!k.checks) k.checks = [];
          return a; })''')

    def run_state(self):
        return self.page.evaluate("chrome.storage.session.get('run').then(o => o.run || null)")

    def wait_run(self, timeout=120):
        first = self.run_state()
        old = first['startedAt'] if first and first['status'] not in ('running', 'blocked') else None
        for _ in range(timeout * 4):
            r = self.run_state()
            if r and r['status'] not in ('running', 'blocked') and r.get('startedAt') != old:
                return r
            self.page.wait_for_timeout(250)
        return self.run_state()

    def overflow(self):
        """Éléments qui débordent horizontalement de leur carte ou de la fenêtre."""
        return self.page.evaluate("""() => {
          const out = [];
          if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push('page: ' + document.documentElement.scrollWidth + ' > ' + window.innerWidth);
          document.querySelectorAll('.card, .modal, #drawer, .stat, .gsc-block').forEach((c) => {
            if (c.offsetParent === null) return;
            const r = c.getBoundingClientRect();
            c.querySelectorAll('*').forEach((el) => {
              if (el.closest('.table-scroll') || el.offsetParent === null) return;
              const e = el.getBoundingClientRect();
              if (e.width && e.right > r.right + 2) out.push((c.id || c.className).toString().slice(0, 20) + ' > ' + el.tagName + '.' + el.className.toString().slice(0, 30) + ' (' + Math.round(e.right - r.right) + 'px)');
            });
          });
          return [...new Set(out)].slice(0, 15);
        }""")

    def close(self):
        self.ctx.close()
