# SerPosition

> Extension Chrome : [télécharger la dernière version](https://github.com/dev-leturfu/SerPosition/releases/latest) (zip à installer).
> Version actuelle : v2.5.1 · © 2026 [LeTurfu](https://www.leturfu.com)

![Aperçu de SerPosition](docs/screenshots/00-apercu.png)

## Présentation

SerPosition est une extension Chrome de suivi de positions Google. Elle lit les pages de résultats dans votre propre navigateur (sans API payante), retrouve la position de votre site pour chaque mot-clé, garde l'historique et le compare à vos concurrents, à vos données Search Console et aux ventes de Google Analytics 4. Elle s'adresse aux personnes qui suivent le référencement d'un ou plusieurs sites (éditeurs, boutiques en ligne, agences).

## Fonctionnalités

### Projets, listes et mots-clés

![Tableau des mots-clés avec listes, positions, tendance, concurrents et données Search Console](docs/screenshots/01-mots-cles.png)

Un projet = un site. Les mots-clés se rangent dans des listes (glisser-déposer, transfert en lot), s'importent et s'exportent en CSV. Le tableau montre la position, l'évolution, une mini-courbe, la position de chaque concurrent (en orange quand il est devant vous), les clics, impressions et position Search Console, et la page classée (comparée à la page cible).

Côté technique : `extension/app.html`, `app.js` (`renderTable`, `renderLists`, opérations envoyées au moteur), colonnes concurrents dans `insights.js` (`syncCompHeaders`, `compCells`). Un champ filtre les mots-clés affichés, un menu ne garde que ceux dont l'URL a changé récemment. Le bouton « Rechercher » lance `startRun` dans `background.js`, qui ouvre un onglet en arrière-plan et lit chaque page Google avec `content.js`.

### Détail d'un mot-clé

![Panneau de détail : page cible, requêtes Search Console, courbe de position](docs/screenshots/02-detail-mot-cle.png)

Clic sur un mot-clé : page cible et contrôle « Google classe-t-il la bonne page ? », requêtes Search Console associées (avec la page qui reçoit les impressions), courbe de position avec les annotations, concurrents, éléments de la page Google (position 0, « Autres questions », pack local, vidéos, images, « À la une »), pages classées dans le temps et historique.

Côté technique : `openDrawer` / `renderDrawer` dans `app.js`, `renderDrawerExtras` dans `insights.js`.

### SERP Time Machine

![SERP Time Machine : deux pages de résultats côte à côte avec les écarts](docs/screenshots/03-time-machine.png)

Deux SERP enregistrées côte à côte (période au choix), avec les écarts de chaque URL, les entrées et sorties, la volatilité du top 10, et au centre le gain de places d'un site choisi. Une seule SERP est gardée par jour (la dernière). Sous l'historique de position : clics et impressions de chaque jour (Search Console).

Côté technique : `openMachine` dans `app.js`, SERP stockées dans `serp:<id du mot-clé>` ; correspondance des URL en double gérée par occurrences (`occurrences`, `locate`).

### Visibilité et concurrents

![Onglet Visibilité : courbes de visibilité du site et de trois concurrents, tableau comparatif](docs/screenshots/04-visibilite-concurrents.png)

Jusqu'à 5 domaines concurrents par projet, avec leur historique recalculé à partir des SERP déjà enregistrées. La visibilité est la part des clics estimés selon la position (100 % = tous les mots-clés en 1re position). Le menu « Listes analysées » choisit une ou plusieurs listes à comparer (par défaut, la liste affichée dans le tableau). Onglet « Alertes » à côté : perte de places, entrée ou sortie du top 10, autre page que la cible, avec notification et résumé après les vérifications automatiques.

Côté technique : `PA.visibility` et `PA.competitorTable` dans `analytics.js`, positions des concurrents stockées dans chaque relevé (`cp`, tableau aligné sur `project.competitors`), alertes calculées par `computeAlerts` dans `background.js` et stockées dans `alerts:<id du projet>`.

### Opportunités Search Console

![Onglet Opportunités : requêtes non suivies avec bouton Suivre](docs/screenshots/05-opportunites-search-console.png)

Chaque projet peut être relié à une propriété Search Console (OAuth, plusieurs comptes possibles). L'onglet liste les requêtes qui apportent des impressions sans être suivies (bouton « + Suivre », filtre sur toutes les requêtes) et les « quick wins » en positions 8 à 20.

Côté technique : `gsc.js` (connexion `chrome.identity.launchWebAuthFlow`, API Search Analytics, pagination par 25 000), `PA.opportunities` dans `analytics.js`, `renderOpps` dans `insights.js`.

### Changements d'URL

![Onglet Changements d'URL : une ligne à chaque fois que Google remplace la page classée](docs/screenshots/08-changements-url.png)

Pour chaque mot-clé dont la page classée a changé : date, ancienne page, nouvelle page et positions, y compris quand le site a disparu entre-temps. Les mots-clés sans changement n'apparaissent pas. L'onglet couvre tout le projet, quelle que soit la liste affichée. La SERP Time Machine affiche le même tableau pour son mot-clé, sous « Historique de position ».

Les chiffres du bilan (« 1 nouveau », « 1 URL changée »…) et les cases Top 3, Top 10, Non trouvés… sont cliquables : la liste des mots-clés concernés s'ouvre juste dessous.

Côté technique : `PA.urlChanges` dans `analytics.js`, `renderUrlChanges` dans `insights.js` ; `renderRunDetail` et `STAT_CARDS` dans `app.js`, à partir de `run.results[<id>].events` et `.prev` écrits par `finishKeyword`.

### Cannibalisation

![Onglet Cannibalisation : mots-clés portés par plusieurs pages du site](docs/screenshots/06-cannibalisation.png)

Les mots-clés pour lesquels plusieurs pages du site se relaient ou apparaissent ensemble dans Google sur les 30 derniers jours, avec le nombre de jours de chaque page et sa meilleure position. L'onglet « Éléments Google » montre de son côté qui occupe les éléments spéciaux de la page 1 et quoi modifier pour y figurer.

Côté technique : `PA.cannibalization` (relevés `url` et `alt`), `PA.featuresOverview` (relevés `f`, détection dans `content.js` › `detectFeatures`).

### Pages en baisse et titres à améliorer

![Onglet Pages en baisse : pages qui perdent des clics et cause probable](docs/screenshots/09-pages-en-baisse.png)

Deux périodes de la Search Console comparées : les pages qui perdent le plus de clics, la cause la plus probable (position, demande, taux de clic, page disparue) et les requêtes concernées.

![Onglet Titres à améliorer : recherches bien placées mais peu cliquées](docs/screenshots/10-titres-a-ameliorer.png)

Les recherches en première page dont le taux de clic est nettement sous l'attendu, avec une estimation des clics manqués et le titre affiché par Google.

Côté technique : `gscCompare`, `gscCompareQueries` et `gscTitlePages` dans `gsc.js`, `PA.lossCause` et `PA.titleIdeas` dans `analytics.js`.

### Tutoriel de connexion Google

![Tutoriel pas à pas pour relier Google Analytics 4](docs/screenshots/14-tutoriel.png)

Les étapes pour Google Cloud, la Search Console et Google Analytics 4, avec les liens directs et la solution aux messages d'erreur (`guide.js`).

### Ventes (Google Analytics 4)

![Onglet Ventes : revenus, commandes et conversion des pages trouvées sur Google](docs/screenshots/12-ventes.png)

Ce que rapportent les pages où arrivent les visiteurs venus de Google : revenus, commandes, conversion, panier moyen, pages en perte, pages qui vendent peu, pages quittées vite, visites venant des assistants IA.

![Vue Priorités : gain possible en euros par mois pour chaque mot-clé](docs/screenshots/13-priorites.png)

Les priorités estiment ce que rapporterait un gain de places. Une page qui perd à la fois des places et des ventes crée une alerte.

Côté technique : `ga.js` (Data API `runReport` et Admin API `accountSummaries`, autorisation `analytics.readonly`), calculs `sales*` dans `analytics.js`, affichage dans `sales.js`. Google Analytics ne donne pas les recherches : le lien avec les mots-clés se fait par le chemin de la page (`PG.pagePath`).

### Aperçus IA

![Onglet Aperçus IA : mots-clés avec une réponse de l'IA de Google et sites cités](docs/screenshots/11-apercus-ia.png)

Pour chaque mot-clé : Google affiche-t-il une réponse rédigée par son IA, votre site y est-il cité, et quels concurrents y sont.

Côté technique : `aiBlock`, `aiSources` et `readAi` dans `content.js` (les sources arrivent quelques secondes après la page), `PA.aiOverview` dans `analytics.js`.

### Ordinateur et mobile

Chaque projet suit la version ordinateur de Google, la version mobile ou les deux, avec un historique séparé. Avec les deux, chaque mot-clé est cherché deux fois.

Côté technique : `PG.DEVICES` dans `common.js`, `setDeviceRule` dans `background.js` (en-têtes de téléphone posés par `declarativeNetRequest`, uniquement sur l'onglet de vérification), `mobileResults` dans `content.js`. Une page de la mauvaise version est refusée.

### Rapport imprimable

![Rapport : indicateurs, visibilité comparée, mouvements](docs/screenshots/07-rapport.png)

Bouton « 📄 Rapport » : page à imprimer ou à enregistrer en PDF, sur 30 ou 90 jours ou un mois donné, pour tout le projet ou une liste. Indicateurs, visibilité comparée, plus fortes hausses et baisses, Search Console, événements (alertes, annotations, cannibalisation) et tableau complet.

Côté technique : `extension/report.html`, `report.js`, `report.css` (styles d'impression A4).

### Autres fonctions

- **Vérification automatique** les jours et à l'heure choisis (`chrome.alarms`), créneau manqué rattrapé dans les 20 h, file d'attente de projets.
- **Rythme anti-captcha** : pauses aléatoires, grande pause réglable (nombre de recherches, durée en minutes) ; en cas de captcha, pause avec notification et alerte sonore, ou nouvel essai automatique plus tard (délai et nombre d'essais réglables). Aucun captcha n'est résolu automatiquement.
- **Annotations** datées sur les graphiques.
- **Panneau sur les pages Google** : numéros de position et position de vos sites pendant vos propres recherches.
- **Sauvegarde Google Drive** : un seul fichier dans le Drive du compte choisi, remis à jour chaque jour ou chaque semaine, sans jamais écraser une sauvegarde plus complète sans demander.
- **Exporter / Importer** : sauvegarde `.json` complète ou au choix (par projet, par liste, période, alertes, annotations), export `.csv` des relevés, import en remplacement, en copie ou par **fusion** dans un projet existant.

> La suite décrit les sources, gardées dans un dépôt privé. Pour utiliser SerPosition, [le zip de la dernière version](https://github.com/dev-leturfu/SerPosition/releases/latest) suffit.

## Stack technique

- Extension Chrome **Manifest V3**, JavaScript sans framework ni étape de build.
- APIs Chrome : `storage` (local + session), `alarms`, `notifications`, `identity`, `declarativeNetRequest`, `tabs`, scripts de contenu.
- Graphiques en SVG faits main ; palette catégorielle validée (accessible aux daltoniens).
- Google Search Console API v3 et Google Drive API v3, autorisation `drive.file`, Google Analytics Data API et Admin API v1beta (OAuth implicite, jetons gardés en mémoire de session uniquement).
- Tests : Node.js 18+ (moteur simulé dans `vm`) ; Python 3 + Playwright pour les tests dans un vrai Chrome.

## Structure du projet

```
extension/            l'extension, à charger dans Chrome
  manifest.json       nom, version, permissions
  background.js       moteur : projets, vérifications, file, programmation, alertes, sauvegarde
  gsc.js              connexion et requêtes Search Console (chargé par le moteur)
  ga.js               connexion et rapports Google Analytics (chargé par le moteur)
  sales.js            onglet « Ventes (GA4) » et fenêtre de liaison (tableau de bord)
  guide.js            tutoriel de connexion Google et solutions aux erreurs (tableau de bord)
  backup.js           contenu d'une sauvegarde (export et Google Drive)
  drive.js            sauvegarde automatique dans Google Drive (chargé par le moteur)
  i18n.js             langue (français ou anglais), dates et nombres
  lang-en.js          textes anglais : une ligne « français => anglais » par texte
  _locales/           nom et description de l'extension dans chaque langue
  common.js           fonctions partagées (domaines, URL, planning, concurrents, éléments Google)
  analytics.js        analyses partagées (visibilité, cannibalisation, opportunités, mouvements)
  content.js/.css     lecture des pages Google et panneau de positions
  blocked.js          détection captcha / choix des cookies
  offscreen.html/.js  alerte sonore (un service worker ne peut pas jouer de son)
  app.html/.js/.css   tableau de bord
  insights.js         carte « Analyses », concurrents, annotations, rapport (tableau de bord)
  report.html/.js/.css  rapport imprimable
  icons/              icônes
  LISEZMOI.md         guide utilisateur détaillé
tests/                tests du moteur (Node) : engine, engine3, engine22, engine24, engine25, engine26, engine27, engine28, i18n, gsc
tests/navigateur/     tests et captures dans un vrai Chrome (Playwright, Google simulé)
outils/construire-release.sh   construit le zip de la release
outils/publier-github.ps1      envoie les sources, la vitrine publique et la release sur GitHub
docs/screenshots/     captures du README (données de démonstration)
```

## Prérequis

- Google Chrome (ou Chromium) récent.
- Pour les tests : Node.js 18 ou plus ; Python 3, `pip install playwright`, et un Chrome dont le chemin est donné par la variable `CHROME` (par défaut `/usr/bin/google-chrome`).

## Installation et lancement en développement

1. `chrome://extensions` → activer le **mode développeur** → **Charger l'extension non empaquetée** → choisir le dossier `extension/`.
2. Cliquer sur l'icône SerPosition : le tableau de bord s'ouvre dans un onglet.
3. Après une modification du code : bouton **↻** de l'extension dans `chrome://extensions`, puis recharger le tableau de bord.

Pour un utilisateur : télécharger `SerPosition-<version>.zip` dans les [releases](https://github.com/dev-leturfu/SerPosition/releases/latest), le décompresser et charger le dossier `SerPosition` de la même façon. Le guide complet est dans le fichier `LISEZMOI.md` du zip.

## Configuration

Aucun fichier de configuration ni variable d'environnement : tout se règle dans le tableau de bord.

| Réglage | Rôle | Format attendu |
|---|---|---|
| ID client OAuth (fenêtre Search Console) | connexion à la Search Console, à Google Analytics et à Google Drive | `…apps.googleusercontent.com`, client « Application Web » dont l'URI de redirection est celle affichée par l'extension |
| Projets | site suivi, pays, profondeur, pages lues, programmation, concurrents, alertes, rythme | saisis dans le formulaire du projet |

L'ID client reste dans le stockage local de Chrome ; les jetons d'accès restent en mémoire de session et ne sont jamais exportés.

## Build, release et mise à jour

- `./outils/construire-release.sh` lit la version dans `extension/manifest.json` et crée `release-assets/v<version>/SerPosition-<version>.zip` (dossier `SerPosition` + fichiers de l'extension).
- `publier-sur-github.cmd` (Windows) envoie les sources dans le dépôt privé, met à jour le README et les captures du dépôt public, puis y crée la release `v<version>` avec ce zip.
- Pas de mise à jour automatique : une extension chargée en mode développeur ne se met pas à jour seule. Pour mettre à jour, **remplacer les fichiers du dossier déjà chargé dans Chrome** par ceux du zip, puis cliquer sur ↻. Depuis la 2.5.1, l'identifiant de l'extension est fixe (champ `key` du manifeste) : le dossier chargé peut changer. Le passage depuis la 2.5.0 ou avant demande un export puis un import (voir les [notes de la v2.5.1](https://github.com/dev-leturfu/SerPosition/releases/tag/v2.5.1)).
- Le numéro de version se change à un seul endroit : `extension/manifest.json`.

## Déploiement

Sans objet (extension installée localement). Voir la section précédente.

## Tests

```bash
node tests/engine.test.js      # migration, vérifications, positions, captcha, programmation
node tests/engine3.test.js     # un relevé par jour, SERP, file d'attente, listes, sauvegarde
node tests/engine22.test.js    # concurrents, alertes, éléments Google, rythme, annotations, analyses, rangement de l'historique
node tests/engine24.test.js    # grande pause réglable, captcha « réessayer plus tard », alerte sonore, import par fusion
node tests/engine25.test.js    # historique des changements de page classée
node tests/engine26.test.js    # reprise après fermeture de Chrome, alertes, fusion, recherches manuelles, correctifs 2.5
node tests/engine27.test.js    # ordinateur et mobile, sauvegarde Google Drive, périodes comparées, titres, Aperçus IA
node tests/engine28.test.js    # Google Analytics : propriétés, import, alertes, calculs en euros, pannes
node tests/masques.test.js     # liens masqués par Google, top 10 et top 20 lus en entier
node tests/i18n.test.js        # langue : règles de traduction, pluriels, dates et nombres
node tests/gsc.test.js         # Search Console : comptes, propriétés, requêtes, pages, renouvellement des jetons
python3 tests/navigateur/test1.py   # vraie extension dans Chrome : interface, listes, scan, Time Machine
python3 tests/navigateur/test2.py   # sauvegarde complète, fermeture de l'onglet, gros volume
python3 tests/navigateur/test3.py   # concurrents, alertes, analyses, annotations, rapport, rythme
python3 tests/navigateur/test5.py   # rythme et captcha dans le formulaire, Exporter / Importer, CSV, fusion
python3 tests/navigateur/test6.py   # Analyses : choix d'une ou plusieurs listes comparées aux concurrents
python3 tests/navigateur/test7.py   # changements d'URL, bilan et cases cliquables
python3 tests/navigateur/test8.py   # éléments Google, étiquettes, recherche, filtre d'URL, suppression de projet
python3 tests/navigateur/test9.py   # clics et impressions par jour dans la Time Machine
python3 tests/navigateur/test10.py  # application en anglais, écran par écran
python3 tests/navigateur/test11.py  # mise en page et contenus de l'utilisateur jamais traduits
python3 tests/navigateur/test12.py  # liens masqués par Google : positions lues quand même
python3 tests/navigateur/test13.py  # version mobile demandée à un serveur HTTPS local, Aperçus IA, identifiant fixe (openssl requis)
python3 tests/navigateur/test14.py  # onglet Ventes et liaison Google Analytics (largeur de fenêtre en argument)
python3 tests/navigateur/test15.py  # tutoriel de connexion Google (largeur de fenêtre en argument)
python3 tests/navigateur/test_captcha.py  # captcha dans un vrai Chrome
python3 tests/navigateur/test4.py   # cas limites et gros volume (300 mots-clés × 120 jours)
python3 tests/navigateur/captures.py  # régénère docs/screenshots
```

Chaque test Node accepte en argument un autre dossier d'extension (par défaut `extension/`). Les tests navigateur acceptent `SERPOSITION_EXT` (dossier de l'extension) et `SERPOSITION_OUT` (sortie). Le pilote Playwright plante parfois (« Target crashed ») : relancer ; `DEBUG=pw:protocol` le rend plus stable.

## Décisions techniques et pièges connus

- **Stockage** : `projects` (réglages, listes, mots-clés, sans historique) ; `h:<id du mot-clé>` (relevés) ; `serp:<id>` (SERP enregistrées) ; `gsc:<id du projet>`, `gscpg:<id du mot-clé>` (Search Console) ; `alerts:<id du projet>`. Le moteur garde les projets en mémoire et n'écrit que les clés modifiées (`setProjects`). Toutes les écritures passent par la file `serial()` du moteur.
- **Un relevé par jour et par mot-clé** : un nouveau relevé le même jour remplace le précédent (relevés et SERP).
- **Positions des concurrents** : tableau `cp` aligné sur l'ordre de `project.competitors`, 0 = absent ; recalculé depuis les SERP quand la liste change. L'ancien format objet reste lu (`PG.compPos`).
- **Sélecteurs Google** (`content.js`) : Google change souvent son code ; la détection des éléments spéciaux est protégée et ne peut pas bloquer une vérification.
- **Format de sauvegarde** : l'identifiant interne `position-google-backup` est conservé pour relire les anciennes sauvegardes. Champ facultatif `period` (début de la période exportée).
- **Import par fusion** (`mergeProject` dans `background.js`) : les mots-clés sont rapprochés par texte normalisé, les listes par nom, les relevés et SERP par jour local ; `choices.prefer` = `mine` ou `file` pour un jour présent des deux côtés. Les annotations et alertes déjà présentes ne sont pas dupliquées.
- **Captcha « réessayer plus tard »** : `pace.onCaptcha = 'retry'` réutilise l'alarme `run-resume` de la grande pause (`run.retryReason = 'captcha'`, `run.captchaRetries`). Rien n'est contourné : on attend simplement puis on recharge la recherche. Après `pace.retryTries` essais, comportement normal (pause, notification, son).
- **Listes analysées** : clé `insLists` (`{ [id du projet]: [id de liste | '-'] }`), préférence d'affichage non exportée ; absente = la carte Analyses suit le filtre du tableau (`insKeywords` dans `insights.js`).
- **Alerte sonore** : jouée par un document hors écran (`chrome.offscreen`, permission `offscreen`), fermé après 4 s.
- **Identifiant de l'extension** : fixé par `key` dans `manifest.json` (`mcgcdfkkbdolepbhfkmnkdohmkbjedfn`). Ne pas retirer ni changer cette clé, sinon l'identifiant change et avec lui les données et l'URI de redirection. La clé privée correspondante n'est pas dans le dépôt et ne doit pas y être.
- **Ventes** : `ga:<id du projet>`, une ligne par page `[chemin, visites, engagées, secondes, commandes, revenus, puis les mêmes avant]`. Non exporté dans les sauvegardes (réimportable en un clic).
- **Appareils** : `h:<id>` et `serp:<id>` pour l'ordinateur, `hm:<id>` et `serpm:<id>` pour le mobile.
- **Sauvegarde Drive** : état dans la clé `drive` ; le fichier porte l'identifiant de l'installation et son nombre de relevés (`appProperties`), qui servent à ne jamais écraser une meilleure sauvegarde.
- Vérifications seulement quand Chrome est ouvert ; un créneau manqué est rattrapé dans les 20 h.

- **Langue** : le code et les pages sont écrits en français. Quand Chrome n'est pas en français, `i18n.js` remplace les textes affichés d'après `lang-en.js` (observateur de la page) ; un texte absent du dictionnaire reste en français et s'ajoute à `I18N.missing`. Tout nouveau texte doit donc avoir sa ligne dans `lang-en.js` (test10 le vérifie). Les contenus de l'utilisateur portent `translate="no"`.
- **Chiffres par jour** : `gscpg:<id du mot-clé>` contient aussi `days` (`[date, clics, impressions]`).

## Historique des versions

- **2.5.1** : sauvegarde automatique dans Google Drive, identifiant fixe, Aperçus IA, pages en baisse, titres à améliorer, positions sur mobile, Google Analytics 4 (ventes par page, priorités en euros, visites venant des IA), tutoriel de connexion Google.
- **2.5.0** : application en français ou en anglais, clics et impressions par jour dans la Time Machine, éléments Google avec concurrents et conseils, recherche et filtre d'URL dans les mots-clés, pages 1 et 2 lues par défaut, un seul bouton Exporter / Importer, étiquettes revues, corrections ; onglet « Changements d'URL » et même tableau dans la SERP Time Machine, bilan de vérification et cases de chiffres cliquables, paramètre `srsltid` de Google ignoré dans la comparaison des pages.
- **2.4.0** : choix d'une ou plusieurs listes dans les Analyses, captcha « réessayer plus tard », alerte sonore, grande pause personnalisable, boutons Exporter / Importer, export par liste et par période, export CSV, import par fusion.
- **2.3.2** : un mot-clé déjà suivi dans une autre liste est signalé avec sa liste, et peut être rangé dans la liste affichée en un clic.
- **2.3.1** : le tableau de bord occupe toute la largeur de l'écran.
- **2.3.0** : l'extension devient SerPosition ; mention © LeTurfu ; graduations rondes sur les graphiques de visibilité.
- **2.2.1** : historique rangé par mot-clé (beaucoup plus rapide sur les gros projets), positions des concurrents compactes, filtre des opportunités sur toutes les requêtes, Échap ferme d'abord la fenêtre ouverte, nettoyage des annotations, message de reconnexion Search Console.
- **2.2** : concurrents et visibilité, alertes, opportunités Search Console, cannibalisation, éléments de la page Google, annotations, rapport PDF, rythme anti-captcha.
- **2.1** : corrections issues du bêta-test (renommage, colonnes, graphiques, restauration), exemples neutres.
- **4.8 et avant** (ancienne numérotation) : SERP Time Machine, listes, Search Console, import/export, sauvegarde complète.

Releases : https://github.com/dev-leturfu/SerPosition/releases

---

© 2026 [LeTurfu](https://www.leturfu.com) — tous droits réservés.
