# SerPosition – Suivi SERP (v2.3.2)

Extension Chrome de suivi de positions Google, dans votre navigateur.

## Ce qu'elle fait

- **Projets** : un projet par site (domaine, pays, nombre de pages Google lues, pause entre deux recherches).
- **Mots-clés** : ajout en lot (un par ligne), modification, suppression.
- **Listes de mots-clés** (répertoires) dans chaque projet : « + Nouvelle liste », puis cliquez sur une liste pour n'afficher qu'elle. Le tableau, les statistiques, le graphique, l'export CSV et le bouton **Rechercher** suivent la liste ouverte. Les mots-clés ajoutés pendant qu'une liste est ouverte y vont directement. Renommer ou supprimer une liste ne supprime jamais ses mots-clés (ils passent dans « Sans liste »).
- **Transférer d'une liste à l'autre** : glissez un mot-clé par sa poignée ⠿ et déposez-le sur l'onglet de la liste voulue (« Sans liste » apparaît pendant le glissement). Si plusieurs mots-clés sont cochés, ils sont transférés ensemble.
- **Actions en lot** : cochez des mots-clés puis « Transférer vers [liste] », « Vérifier » ou « Supprimer ».
- **Vérification automatique** : choisissez les jours (lundi → dimanche) et l'heure. Toutes les positions du projet sont relevées une fois par jour à ce créneau. Une notification Chrome résume le résultat (hausses, baisses, nouveaux, perdus, URL changées).
- **Suivi** : graphique de répartition des positions jour par jour (Top 3, 4 à 10, 11 à 30, au-delà), mini-courbe de tendance par mot-clé, évolution depuis le relevé précédent.
- **URLs** : à chaque relevé, la page classée est enregistrée. Pour chaque mot-clé, vous pouvez définir une **page cible** : le tableau signale « ≠ cible » quand Google classe une autre page, et « URL changée » quand la page classée change.
- **SERP enregistrée** : tous les résultats lus à chaque relevé sont conservés (jusqu'au top 50).
- **SERP Time Machine** (bouton ⏱ sur chaque mot-clé, ou dans son détail) : deux SERP côte à côte (date de départ à gauche, date de comparaison à droite) avec le mouvement de chaque URL (+3, −18, =, entrée, sortie). Boutons « Tout », « 7 derniers jours », « Mois dernier » ou choix libre des dates. Cliquez sur une URL : le panneau central retrouve la même page de l'autre côté — ou, à défaut, le même site (mention « site ») — et affiche le nombre de places gagnées ou perdues, avec sa courbe. En dessous : l'historique complet de cette URL et les plus forts mouvements des concurrents (hausses, baisses, entrées, sorties).
- **Un relevé par jour** : si un scan est relancé le même jour, le dernier remplace le précédent (positions et SERP). Les hausses et baisses se comparent au jour précédent.
- **Purger l'historique** (bouton dans chaque projet) : efface tous les relevés et SERP du projet, en gardant mots-clés, pages cibles et réglages.
- **Importer / exporter les mots-clés et les listes** :
  - **⬇ Exporter les mots-clés** : fichier CSV `liste;mot_cle;page_cible` (la liste ouverte seulement, ou tout le projet depuis « Tous »). Il se rouvre dans Excel et se réimporte tel quel, par exemple dans un autre projet.
  - **⬆ Importer** : fichier CSV ou TXT. Colonnes reconnues automatiquement (liste, mot-clé, page cible ; séparateur `;`, `,` ou tabulation). Un fichier d'une seule colonne = un mot-clé par ligne, ajouté dans la liste ouverte. Les listes manquantes sont créées, les doublons ignorés ; un mot-clé déjà présent est rangé dans la liste indiquée et reçoit sa page cible. Un récapitulatif est demandé avant l'import. Pour un fichier Excel, faites « Enregistrer sous → CSV » avant.
- **⬇ Exporter l'historique** : tout l'historique (date, position, page classée, page cible, source).

## Google Search Console

Chaque projet peut être relié à **sa propre propriété Search Console**, éventuellement sur un **compte Google différent**.

- **Dans le tableau** : colonnes **Clics**, **Impr.** et **Pos. GSC** pour chaque mot-clé. Ce sont les totaux de toutes les **requêtes associées** (celles qui contiennent tous les mots du mot-clé, dans n'importe quel ordre, accents et pluriels compris). La position est la moyenne pondérée par les impressions.
- **Dans le détail d'un mot-clé** : la liste des requêtes associées (clics, impressions, CTR, position) avec, pour chacune, **l'URL qui reçoit ses impressions** (« +N » si plusieurs pages se les partagent, « page changée » si Google a changé d'URL depuis l'actualisation précédente), la requête exacte mise en évidence, et le total par page. Ces URL sont enregistrées à chaque actualisation, incluses dans la sauvegarde et dans l'export de l'historique (colonne `gsc_page_principale`).
- **Pour le projet** : totaux de tout le site et des requêtes associées aux mots-clés suivis (ou à la liste ouverte).
- Les données sont actualisées après chaque vérification programmée, à l'ouverture du projet si elles ont plus de 12 h, ou avec le bouton **Actualiser**. Période au choix : 7, 28, 90 ou 180 jours.
- Les colonnes Search Console sont ajoutées à l'export CSV.

### Mise en place (une seule fois)

1. Cliquez sur **Search Console** dans la colonne de gauche.
2. Suivez le guide affiché pour créer gratuitement un **ID client OAuth** dans Google Cloud : activer « Google Search Console API », configurer l'écran de consentement, **ajouter chaque adresse Google à connecter dans Audience → Utilisateurs tests** (sinon : « Accès bloqué – Erreur 403 : access_denied »), puis créer un ID client de type « Application Web » avec l'URI de redirection indiquée par l'extension. Collez l'ID client et enregistrez.
3. Cliquez sur **+ Connecter un compte Google** (répétez pour chaque compte).
4. Dans un projet, cliquez sur **Connecter la Search Console**, choisissez le compte et la propriété, puis **Enregistrer et importer**.

L'extension ne demande que la **lecture** des données Search Console. La connexion se fait dans une fenêtre Google : l'extension ne voit jamais votre mot de passe. Les jetons d'accès restent en mémoire le temps de la session de Chrome et se renouvellent sans fenêtre tant que vous restez connecté au compte Google dans Chrome. Sinon, un bouton **Reconnecter le compte** apparaît.

**Important** : l'URI de redirection dépend de l'identifiant de l'extension. Gardez l'extension dans le même dossier ; si vous la chargez depuis un autre dossier, Chrome lui donne un nouvel identifiant et il faudra ajouter la nouvelle URI dans Google Cloud.

## Sauvegarde et restauration

Bouton **💾 Sauvegarde** dans la colonne de gauche.

- **Exporter → Tout exporter** : un fichier `.json` avec tous les projets (réglages, programmation, listes, mots-clés, pages cibles), l'historique des positions, les SERP de la Time Machine, les données Search Console et les réglages Search Console.
- **Exporter → Choisir** : cochez projet par projet ce que vous voulez inclure (projet, historique, SERP, Search Console) ; la taille estimée du fichier s'affiche.
- **Importer** : choisissez le fichier ; pour chaque projet, choisissez **Remplacer** le projet existant, **Ajouter en copie** ou **Ne pas importer**, et cochez les éléments à restaurer.
- Les **jetons de connexion Google ne sont jamais exportés** : après un import dans une autre session ou un autre ordinateur, reconnectez le compte Google dans « Search Console ». Si l'extension est installée sur un autre ordinateur, son identifiant change : ajoutez la nouvelle URI de redirection à votre ID client Google Cloud.

## Installation ou mise à jour

1. Décompressez le zip. Le bon dossier est celui qui contient directement `manifest.json`.
2. **Mise à jour** : remplacez les fichiers de l'ancien dossier par les nouveaux, puis dans `chrome://extensions` cliquez sur ↻ sur la carte de l'extension. Vos projets et votre historique sont conservés. Chrome demande d'accepter les nouvelles autorisations (notifications, alarmes, connexion Google, accès à l'API Google) : acceptez-les, sinon la programmation ne fonctionne pas.
3. **Nouvelle installation** : `chrome://extensions` → Mode développeur → Charger l'extension non empaquetée.
4. Cliquez sur l'icône de l'extension pour ouvrir le tableau de bord.

## Suivre les concurrents plus loin que votre position

Deux réglages dans **Modifier** :

- **Profondeur suivie** (top 10, 15, 20, 30 ou 50) : jusqu'où l'extension cherche votre site.
- **Pages toujours lues (concurrents)** : ces pages sont lues en entier à chaque scan, même si votre site est trouvé avant. Exemple : top 50 + « Pages 1 et 2 » → si votre site est 3e, la page 2 est lue quand même puis la recherche s'arrête ; s'il n'est pas dans le top 20, elle continue jusqu'à le trouver (au plus le top 50).

Plus de pages lues = plus de recherches, donc un peu plus de risque de captcha.

## Programmer la vérification quotidienne

Ouvrez un projet → **Modifier** (ou le lien **Programmer**) → cochez **Vérification automatique**, choisissez les jours et l'heure → **Enregistrer**. La prochaine vérification s'affiche sous le nom du projet.

## Bon à savoir

- **Chrome doit être ouvert** à l'heure prévue (l'ordinateur allumé, pas en veille). Si ce n'est pas le cas, la vérification est rattrapée à la prochaine ouverture de Chrome, dans les 20 heures qui suivent le créneau.
- Pour que Chrome continue de tourner fenêtres fermées, activez dans les paramètres de Chrome : Système → « Poursuivre l'exécution d'applications en arrière-plan après la fermeture de Google Chrome ». L'extension ouvrira alors une petite fenêtre réduite pour la vérification.
- Plusieurs projets programmés à la même heure sont vérifiés l'un après l'autre (file d'attente).
- **Captcha** : si Google demande de confirmer que vous n'êtes pas un robot, la vérification se met en pause, l'onglet Google passe au premier plan et une notification s'affiche. Résolvez-le vous-même : la vérification reprend toute seule. Pour limiter les captchas, gardez une pause de 5 secondes ou plus et étalez les gros projets sur des heures différentes.
- Les positions sont comptées en continu sur les résultats naturels, sans les annonces, le bloc « Adresses », « Autres questions » ni les carrousels.
- Les données restent dans votre navigateur. Pensez à exporter en CSV régulièrement.

## Nouveautés 2.3.2

- Ajout d'un mot-clé déjà suivi : le message indique dans quelle liste il se trouve et propose de le ranger dans la liste affichée.

## Nouveautés 2.3.1

- Le tableau de bord occupe toute la largeur de l'écran (graphiques et tableaux plus lisibles sur grand écran).

## Nouveautés 2.3.0

- L'extension s'appelle désormais **SerPosition**.
- Mention © LeTurfu (https://www.leturfu.com) dans le tableau de bord et les rapports.

## Nouveautés 2.2.1

- Beaucoup plus rapide sur les gros projets : l'historique de chaque mot-clé est rangé à part, un relevé n'écrit plus que son mot-clé (conversion automatique à la mise à jour).
- Positions des concurrents stockées de façon compacte (2 fois moins de place).
- Opportunités Search Console : le filtre cherche dans toutes les requêtes, pas seulement les 200 premières.
- Échap ferme d'abord la fenêtre ouverte (annotation, sauvegarde…) avant le panneau de détail.
- Supprimer un mot-clé supprime aussi ses annotations.
- Domaines concurrents invalides refusés ; message clair quand la connexion Search Console a expiré.
- Une page Google inattendue ne peut plus bloquer une vérification (détection des éléments Google protégée).

## Nouveautés 2.2

- **Concurrents** : jusqu'à 5 domaines par projet (« Modifier »). Leur position s'affiche dans le tableau, dans le détail de chaque mot-clé et dans l'onglet Analyses › Visibilité, historique compris (tiré des SERP déjà enregistrées). Pour les suivre au-delà de la page où se trouve votre site, réglez « Pages toujours lues ».
- **Visibilité** : part des clics estimés selon la position (100 % = tous les mots-clés en 1re position), vous face à vos concurrents, jour après jour.
- **Alertes** : perte de 3, 5 ou 10 places, entrée ou sortie du top 10, autre page que la page cible. Journal dans Analyses › Alertes, notification après les vérifications automatiques (ou après chaque vérification) avec un résumé.
- **Opportunités Search Console** : requêtes avec des impressions mais non suivies (bouton « Suivre »), et quick wins en positions 8 à 20.
- **Cannibalisation** : mots-clés où plusieurs pages du site se relaient ou apparaissent ensemble (30 derniers jours).
- **Éléments de la page Google** : position 0, « Autres questions », pack local, vidéos, images, « À la une », et si votre site y figure.
- **Annotations** : repères datés (« ✎ Annotation ») affichés sur les graphiques, pour tout le projet ou un seul mot-clé.
- **Rapport** : bouton « 📄 Rapport » → page imprimable ou à enregistrer en PDF (30 ou 90 jours, mois par mois, par liste).
- **Rythme anti-captcha** : pauses aléatoires et grande pause toutes les 10, 20 ou 30 recherches.

## Nouveautés 2.1

- Le champ de renommage d'un mot-clé est assez large pour voir tout le texte.
- La colonne « Page classée » n'est plus tronquée (étiquettes « ✓ cible » lisibles).
- Les chiffres des graphiques (détail d'un mot-clé, Time Machine) gardent une taille normale.
- Après une restauration de sauvegarde sur une installation neuve, les projets importés s'affichent directement.
- Purger l'historique efface aussi le résumé du dernier scan du projet.
- Le menu de choix du mot-clé de la Time Machine ne déborde plus sur petit écran.
- Les exemples des champs sont neutres (« Mon site », « monsite.fr »).

---
© 2026 [LeTurfu](https://www.leturfu.com)
