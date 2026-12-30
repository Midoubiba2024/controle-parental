# 22 — Mises à jour automatiques (LOT 18 : tickets #41 et #42)

Décision du parent : **dès qu'une version est validée** (fusion sur `main`, tous les tests
verts, téléphone virtuel compris), elle est publiée et arrive d'elle-même :

- sur le **téléphone de l'enfant** : sous **Android 12 et plus**, **dans la demi-heure**
  (délai tiré au hasard entre 3 et 30 min avant chaque installation — invariant b, voir
  plus bas ; la décision initiale du parent disait « 1 à 2 minutes »),
  **sans appui**, une fois faite la mise en place unique (installation de l'APK release,
  autorisation « Installer des applis inconnues » accordée une fois). Sous **Android 8 à
  11**, Android exige toujours une confirmation : une notification « Touche pour installer
  la mise à jour » le demande. Jamais pendant un SOS, un appel ou un appel d'urgence
  (l'attente s'allonge jusqu'à leur fin, puis 3 à 30 min encore) ;
- dans la **console parent**, même déjà ouverte (onglet laissé ouvert, appli de l'écran
  d'accueil de l'iPhone), sans jamais perdre une saisie, ni recharger pendant un SOS que l'on
  suit encore, ni sans réseau (la mise à jour attend ; voir le § 3).

Procédure pour le parent (une seule fois) : [`10-INSTALLATION.md` §7](10-INSTALLATION.md).

---

## 1. Chaîne complète (app enfant)

```
fusion sur main
  ├─ « Build APK & console »   → APK release SIGNÉ (clé stable LOT 8a), artefact du run
  └─ « Téléphone virtuel (E2E) »
             │  les deux workflows verts pour le MÊME commit
             ▼
« Publier l'app enfant » (workflow_run, aucun secret)
  → GitHub Release à étiquette FIXE « app-enfant » :
      controle-parental-enfant-v<versionCode>.apk   (3 dernières versions gardées)
      latest.json  { versionCode, versionName, apkUrl, sha256, size, signingCertSha256, commit }
             │
             ▼  lu CHAQUE MINUTE par le service de supervision du téléphone
version plus récente ? → (pas de SOS, pas d'appel) → téléchargement → SHA-256 →
paquet / versionCode / certificat de signature vérifiés → PackageInstaller
(USER_ACTION_NOT_REQUIRED, Android 12+) → Android remplace l'app → MY_PACKAGE_REPLACED
→ supervision relancée (BootReceiver, déjà en place) → notification « mise à jour
installée » pour l'enfant → version remontée au serveur (app_update_report)
```

### Pourquoi une Release à étiquette fixe (et pas GitHub Pages ni « releases/latest »)

| Option | Problème |
|---|---|
| `releases/latest/download/…` | « latest » désigne la dernière Release **quelle qu'elle soit** : une Release de tag `v*` (LOT 8a) la remplacerait, sans `latest.json` → 404 sur tous les téléphones. |
| `latest.json` sur GitHub Pages (avec la console) | Pages ne se publie que si la console change, et sert les fichiers avec `max-age=600` (jusqu'à 10 min de retard) ; cela couplerait aussi la publication de l'app à celle de la console. |
| **Release `app-enfant-v2` (retenu)** | Adresse stable et publique `https://github.com/<dépôt>/releases/download/app-enfant-v2/latest.json` (identifiant `fr.coconfamilial.enfant` ; l'ancienne Release `app-enfant` reste figée à la v471 pour éviter tout refus `PACKAGE_MISMATCH`) ; aucun secret ; pas de limite de débit de l'API (téléchargement de fichier, pas l'API REST) ; le téléchargement redirige vers le CDN de GitHub. Une vérification par minute et par appareil = quelques centaines d'octets. |

Le téléphone ajoute un paramètre anti-cache et `Cache-Control: no-cache` à chaque lecture.
Le manifeste est refusé **sans être lu** s'il dépasse 16 Kio (taille annoncée, puis lecture
bornée). L'adresse de l'APK qu'il donne doit être un simple fichier `.apk` **dans le même
dossier que le manifeste** — la Release `app-enfant` du dépôt (serveur local pour la
variante d'essai) : ni autre dépôt, ni autre Release, ni sous-dossier, ni paramètres.

### Sécurité

- Android **refuse** toute mise à jour qui n'est pas signée par la même clé : la sécurité
  ne repose pas sur l'hébergement. En plus, l'app vérifie **avant** d'installer : SHA-256
  du fichier = manifeste, nom de paquet, `versionCode` annoncé, et certificat de signature
  identique au sien. Un téléphone qui porte encore l'APK **DEBUG** (clé jetable) le voit
  dès la lecture du manifeste (`signingCertSha256`) : il ne télécharge rien et dit au
  parent « réinstaller la version release » (état `incompatible`).
- Aucun secret côté téléphone ni côté publication (le `GITHUB_TOKEN` du workflow suffit).
- **Pas de retour arrière** : Android n'installe jamais une version plus ancienne par-dessus.
  Une version défaillante se corrige par une version suivante, installée de la même façon.

### Quand le téléphone n'installe PAS (report)

Décision pure et testée (`UpdatePolicy.decide`, `UpdatePolicyTest`) :

| Situation (dans cet ordre) | Décision |
|---|---|
| Notification de supervision **non visible** (service arrêté, notifications ou canal « supervision » coupés, notification balayée) | **rien** : ni lecture du manifeste, ni installation, ni compte rendu (invariant b) |
| « Installer des applis inconnues » non accordé | carte « Mises à jour automatiques » à corriger dans Réglages (LOT 37) et notification « Autoriser les mises à jour » (`needs_permission`) |
| Notifications de l'app ou canaux « Mises à jour » / « Mise à jour à confirmer » coupés | **pas d'installation** (l'enfant ne serait pas prévenu, invariant a) ; parent : `needs_permission` / `update_notifications_off` |
| Installation lancée il y a moins de 10 min, ou attente après un échec / un appui demandé | on attend ; état inchangé |
| Installation lancée il y a 10 min ou plus, sans réponse d'Android (LOT 37) | essai perdu, et **dit** : `failed` / `install_timeout`, nouvel essai après l'attente (avant : « installation en cours » sans fin) |
| Essai dû (nouvelle version, essai après échec, commande du parent) | instant « pas avant » tiré au hasard : **3 à 30 min** (gardé, survit à un redémarrage) ; état précédent remonté, à la même cadence |
| Avant cet instant, ou SOS en cours, appel en cours (sonnerie, appel téléphonique, filtrage, appel par Internet — 112 compris), ou l'un d'eux fini depuis moins de 3 à 30 min (tirage par épisode) | attente — **exactement la même chose remontée qu'au calme** (état précédent, même cadence) |
| **LOT 19b** — le téléphone **sonne** (« Faire sonner »), **retenue « urgence »** (bouton 112 touché, composeur ou écran d'appel vu au premier plan : tant qu'un appel dure et **2 min** ensuite), ou **carte « message Important » à l'écran** (superposition ou plein écran) — ou l'un d'eux fini depuis moins de 3 à 30 min | attente — même règle que ci-dessus : **report seulement**, même chose remontée qu'au calme |
| Échec réseau / place / installation | nouvel essai avec attente croissante (1, 2, 4… 30 min ; plus longue après un refus, voir « Une raison précise ») ; état remonté |
| Android demande une confirmation (`STATUS_PENDING_USER_ACTION`, et toujours sous Android 8–11) | notification « Touche pour installer la mise à jour » (`pending_user_action`) ; nouvel essai après 30 min, 1 h, 2 h, 4 h puis 8 h au plus, avec l'APK **déjà vérifié** (pas de nouveau téléchargement) ; les sessions d'installation précédentes sont abandonnées, et leurs réponses ignorées (LOT 37) |

**Invariant (b) — rien sur les appels.** Les appels ne sont pas supervisés
(docs/02) : rien qui en dérive ne sort du téléphone — ni dans ce qui part, ni dans
**quand** cela part.

- **Tout** démarrage d'installation attend un délai tiré au hasard (3 à 30 min) ; un SOS
  ou un appel ne fait qu'**allonger** cette attente, qui existe de toute façon.
- Pendant toute attente, le téléphone remonte **l'état précédent, à la même cadence**
  qu'au calme (`UpdatePolicy.outgoing`, testé pour chaque état × âge du dernier compte
  rendu × essai forcé ou non) : jamais un nouvel état, jamais un silence.
- Si un appel commence pendant le téléchargement, l'état « en cours (téléchargement) »
  continue d'être remonté à la cadence normale ; l'installation attend.
- Après la fin d'un SOS ou d'un appel, nouvelle attente tirée au hasard (3 à 30 min) ;
  l'instant « pas avant » est gardé dans les préférences (un redémarrage ne l'annule pas).
- Aucune raison de report n'existe (le serveur efface toute raison `deferred…`), et
  l'alerte « en retard » ne part qu'après **24 h**.

**Report, jamais abandon (LOT 19b).** Installer remplace l'app et **tue son processus** :
une sonnerie s'arrêterait net, une carte Important disparaîtrait sans « J'ai lu », et
l'écran d'urgence pourrait être recouvert au redémarrage. Ces situations ne font donc que
**repousser** le démarrage, comme un SOS ou un appel (`UpdatePolicy.BusyTracker`, pur et
testé) :

- Toutes les causes qui se suivent ou se chevauchent forment **un seul épisode** ; à sa
  fin, une seule attente tirée au hasard (3 à 30 min), puis la mise à jour **reprend
  d'elle-même** au prochain passage du service (~15 s) — l'essai reste dû, son instant
  « pas avant » est seulement repoussé.
- Chaque cause finit d'elle-même : sonnerie (1 min au plus), retenue « urgence » (2 min
  après le dernier appel vu), SOS (15 min), appel. **Seule exception bornée** : une carte
  Important laissée à l'écran sans « J'ai lu » ne retient la mise à jour que **2 h**
  d'affichage continu (`IMPORTANT_CARD_MAX_DEFER_MS`). Au-delà, l'installation part au
  prochain moment libre (aucune sonnerie, aucune retenue « urgence », aucun SOS ni appel,
  après l'attente habituelle) ; le message reste dans sa file (il survit au redémarrage)
  et la carte réapparaît aussitôt l'app relancée.
- Ni la sonnerie ni la carte ne sont des appels : elles n'ajoutent rien à ce qui part.
  La retenue « urgence », qui dérive du 112 et des appels, est traitée exactement comme
  un appel (même état remonté, même cadence — `whatLeavesThePhoneIsTheSameDuringACall`).

### Une session à la fois, une raison précise (LOT 37)

Avant chaque essai, l'app abandonne ses sessions d'installation précédentes. Android répond
alors « session abandonnée » — pour l'ANCIENNE session. Jusqu'à la v345, l'app comptait cette
réponse comme un échec de l'essai EN COURS. Désormais elle mémorise l'identifiant de la
session avant de la confier à Android, et **ignore** le compte rendu de toute autre session.

Quand la session en cours échoue, l'app envoie **un code pris dans une liste fermée**
(`UpdatePolicy`, bloc « Raisons »), jamais le texte d'Android : celui-ci reste dans le journal
du téléphone (`adb logcat -s MiseAJour`). La console a un libellé pour chaque code
(`check-updates` contrôle les deux sens).

| Code | Ce qu'Android a répondu | Nouvel essai (+ 3 à 30 min) |
|---|---|---|
| `install_verifier_rejected` | « Install not allowed » : la protection du téléphone (Play Protect, par exemple) a refusé | 30 min |
| `install_verifier_timeout` | « Verification timed out » : cette protection n'a pas répondu à temps | 1, 2, 4… 30 min |
| `install_user_declined` | « User rejected permissions » : « non » à la confirmation, sur le téléphone | 30 min, 1 h, 2 h… 8 h |
| `install_session_abandoned` | « Session was abandoned », pour la session en cours | 1, 2, 4… 30 min |
| `install_developer_verification` | la vérification du développeur n'a pas abouti (Android 17) | 30 min |
| `install_blocked` | statut « bloqué », sans plus de précision | 30 min |
| `install_timeout` | aucune réponse en 10 min | 1, 2, 4… 30 min |
| `install_aborted` | statut « abandonné » avec un autre texte : la raison reste **inconnue** | 1, 2, 4… 30 min |

Textes relevés dans le code d'Android 14, 16 et 17. Un constructeur peut écrire autre chose :
l'app regarde alors le code interne d'Android, puis se rabat sur `install_aborted`.

Le parent peut forcer un nouvel essai : bouton **« Mettre à jour maintenant »**
(commande `update_app`), proposé **seulement après un échec** (`failed`,
`check_failed`) ; le téléphone ne l'honore que dans ces états (sinon accusé sans effet),
et le démarrage garde son délai aléatoire : « la mise à jour démarrera dans la
demi-heure environ ».

### Transparence

- Notification après chaque mise à jour : « Supervision familiale a été mise à jour
  (version …) ». Version et date de la mise à jour affichées dans « Mes données » ;
  « Partagé » (et son jumeau dans la console) dit que le parent voit la version de
  l'appli, l'état de ses mises à jour et la raison d'un blocage, y compris si la confirmation
  a été refusée sur le téléphone (LOT 37).
- Quand la protection du téléphone refuse une version (`install_verifier_rejected`,
  `install_blocked`, `install_developer_verification`), l'enfant voit **une fois par version**
  « Mise à jour refusée par ton téléphone », dans le canal « Mises à jour » (LOT 37). Rien
  pour un délai dépassé, une raison inconnue ou un « non » donné sur le téléphone.
- Côté console : fiche de l'appareil « Version installée · mise à jour installée le … »,
  état (à jour / en cours / en attente d'un appui / échec), alerte « protection
  désactivée : mises à jour automatiques » si l'appareil reste en retard plus de 24 h.

## 2. Serveur (migrations 0062–0064)

- `public.app_update_status` : une ligne par appareil (version installée, version
  disponible vue par le téléphone et depuis quand, état, détail, date d'installation).
  Lecture : parents de la famille et l'enfant lui-même. Écriture : uniquement par la RPC
  `public.app_update_report` (appareil de l'enfant, `security definer`).
- Alerte `protection_off` / `app_update` (centre d'alertes du LOT 14) si une version plus
  récente est connue du téléphone depuis plus de **24 h** sans être installée — **une
  seule fois par franchissement du seuil** (`alerted_since`) et au plus une fois par 24 h
  et par appareil (`alerted_at`, notés seulement après une alerte réellement levée) : les
  comptes rendus suivants ne la relancent pas.
- Date d'installation : jamais antérieure à l'appairage de l'appareil (sinon inconnue,
  invariant c) ; aucune raison de report enregistrée (`deferred…` → vide, invariant b).
- Commande `update_app` (0062 pour la valeur d'énumération, exécutée par l'appareil).
- Export RGPD : la partie `app_update_status` est inscrite au registre
  `app.rgpd_export_parts` du LOT 17 (fonction `app.export_app_update_status`, 0063) ;
  `export_child_data` n'est pas redéfinie.
- **LOT 37 : aucune migration.** Le serveur contrôle le FORMAT d'une raison (code court en
  minuscules ; un texte libre est refusé), pas sa valeur : les nouveaux codes passent, et ceux
  d'une version future passeront. Un code refusé ferait perdre au parent l'état et l'alerte.
- 0064 durcit le contrôle du registre (`app.rgpd_export_parts_check`) : une partie qui
  renvoie un ensemble (`setof`) ou que le rôle `authenticated` ne peut pas exécuter est
  refusée.
- Ordre d'installation : 0062 → 0063 → 0064, après les migrations du LOT 17.

## 3. Console parent (#42, LOT 35)

La console se met à jour toute seule, sur ordinateur, iPhone et Android, dans un onglet comme
depuis l'écran d'accueil. Le parent n'a rien à faire : il voit au plus un petit message.

### Savoir qu'une version est publiée (`lib/appUpdate.ts`)

- La construction écrit `version.json` (identifiant du commit, numéro, date) et injecte le
  même identifiant dans le code (`__APP_VERSION__`).
- La console relit `version.json` chaque minute, au retour au premier plan, au retour du
  réseau, et quand le navigateur ressort la page de sa mémoire (iPhone). Une lecture qui
  n'aboutit pas est abandonnée après 10 secondes : elle ne bloque pas les suivantes.

### Passer à la nouvelle version

- **Jamais sans réseau** : la page d'erreur du navigateur ferait disparaître une alerte SOS.
  La console relit d'abord la nouvelle page, vérifie qu'elle a changé, et reçoit en entier
  les fichiers de son démarrage. Sinon, elle attend la vérification suivante.
- Elle demande ensuite au service worker de se mettre à jour (3 secondes au plus), puis se
  recharge vers `./?v=<version>`, ce qui contourne le cache de 10 minutes de GitHub Pages.
- Même règle pour une page dont le code a disparu du site après une publication : passage à
  la nouvelle version si elle répond, sinon « Réessayer ».
- Deux essais au plus en 10 minutes vers une même version. Ensuite, une ligne dit que la
  version n'a pas pu s'installer, avec le bouton « Mettre à jour maintenant ».

### Attendre le bon moment

Une ligne discrète, en bas de l'écran, dit ce que la mise à jour attend.

| Motif | Ce qui retient la mise à jour | « Mettre à jour maintenant » |
|---|---|---|
| SOS | **Sans réponse** : toujours, même ancien, car un rechargement couperait la sonnerie. **Pris en charge** : jusqu'à 2 heures après son déclenchement. | Jamais tant qu'une alerte SOS est affichée |
| Étape en cours (`lib/reloadHold.ts`) | Double authentification et codes de secours, code d'appairage jusqu'à son expiration, code d'invitation jusqu'à « C'est envoyé » (« Fermer » quand l'e-mail est parti tout seul, 0110), zone en édition, jours d'une plage horaire. | Jamais : le code serait perdu |
| Saisie (`lib/inputGuard.ts`) | Texte modifié et pas envoyé ; case, curseur ou liste modifiés **dans un formulaire**. Choisir un enfant dans l'en-tête, ou une liste hors formulaire, ne compte pas. | Oui, en prévenant que le texte peut se perdre |
| Navigateur sans `sessionStorage` | Pas de mise à jour toute seule : ni brouillon, ni limite des essais. | Oui |

### Ce qui survit au rechargement

Gardé dans la mémoire de l'onglet (`sessionStorage`), effacée à sa fermeture ; la famille,
l'enfant et les textes le sont aussi à la déconnexion.

- **La famille et l'enfant affichés** (`lib/selectionMemory.ts`), remis seulement s'ils
  figurent encore dans les listes relues sur le serveur. L'enfant désigné par une
  notification ou un lien de SOS passe avant.
- **Un texte pas encore envoyé** (`lib/inputDrafts.ts`, 2 heures au plus), remis sur la même
  page et pour le même enfant seulement. Jamais un mot de passe ni un code. Il est effacé dès
  que le champ est envoyé, enregistré ou vidé. Une vue qui garde la valeur à l'écran après
  l'avoir enregistrée le signale par l'événement `cp:saisie-enregistree`, émis sur le champ
  ou le formulaire.
- **Le message « Console mise à jour : v313 »**, jusqu'à être resté 8 secondes à l'écran,
  page visible.

### Publication (`.github/workflows/deploy-parent-web.yml`)

- La mise à jour automatique est essayée avant chaque publication : une console incapable de
  se mettre à jour ne pourrait plus être réparée à distance.
- Ensuite, le job « Version en ligne » relit le site (`scripts/verifier-publication.mjs`) :
  il échoue si, après 10 minutes, celui-ci ne sert pas le commit publié.
- Ordre de déploiement inchangé : les migrations sont appliquées en production AVANT la
  fusion.

### Essais automatiques

- `e2e/mise-a-jour.mjs` (Playwright) : deux consoles construites, v312 puis v313, un cas par
  motif d'attente et par panne, dont une mise à jour en temps réel sans aucun geste (moins
  de 70 secondes).
- `scripts/check-updates.mjs` (décision et ligne d'attente), `scripts/test-logic-saisie.mjs`
  (saisie en cours, brouillons sans aucun champ secret, enfant gardé),
  `scripts/test-logic-notifications.mjs` (notifications affichées dans leur ordre d'arrivée)
  et `scripts/test-logic-publication.mjs` (contrôle d'après publication).

### À vérifier sur de vrais appareils

La mise à jour **vers** le LOT 35 se fait encore avec l'ancien code : commencer à la
publication **suivante**. Le numéro de la console est dans **Réglages**.

| # | Appareil | À faire | Attendu |
|---|---|---|---|
| 1 | iPhone, écran d'accueil | Laisser la console en arrière-plan au moins une heure, pendant une publication, puis la rouvrir | En moins d'une minute : « Console mise à jour : v… », visible 8 secondes, et le nouveau numéro dans Réglages |
| 2 | Android, écran d'accueil | Idem | Idem |
| 3 | Ordinateur, onglet ouvert | Afficher le **second** enfant avant la publication, et ne plus toucher à rien | La console se recharge seule ; le second enfant est toujours affiché |
| 4 | iPhone | Commencer un message sans l'envoyer avant la publication | Une ligne dit que la mise à jour attend la saisie. Message envoyé : la console se met à jour, le champ est vide |
| 5 | iPhone ou Android | Mode avion juste après la publication, puis rouvrir la console restée ouverte | La console reste affichée (jamais de page d'erreur) ; réseau remis, elle se met à jour |
| 6 | Deux téléphones | SOS d'essai convenu avec l'enfant, laissé sans réponse pendant la publication | La sonnerie continue, aucun rechargement. SOS terminé : la console se met à jour |
| 7 | Tous | Créer une invitation avant la publication | Le code reste affiché jusqu'à « C'est envoyé » (ou « Fermer »), puis la console se met à jour |

## 4. Essais

- JVM : `UpdatePolicyTest` (décision ; « ce qui part » identique appel ou non pour les 10
  états × âge du dernier compte rendu × forcé ou non × « pas avant » ; délai aléatoire,
  retrait du « pas avant » après tout blocage, forçage après échec ; attente croissante,
  SHA-256, manifeste, `STATUS_PENDING_USER_ACTION` et autres codes de PackageInstaller) ;
  `UpdateBuildConfigTest` (3 à 30 min dans les APK livrés ; API cible d'au moins 35, LOT 37) ;
  `UpdateSessionTest` (LOT 37, avec le vrai `AppUpdater` : la réponse d'une ancienne session ne
  compte pas, réponse tardive, avis à l'enfant une fois par version) ; `UpdateReasonsTest`
  (LOT 37 : texte d'Android → code, liste fermée, attentes) ; `PermissionGroupsTest` (carte
  « Mises à jour automatiques ») ;
  `UpdateWaitsForAttentionTest` (LOT 19b : sonnerie, carte Important, retenue de 2 min
  après le 112 → attente puis reprise d'elle-même une fois libre ; un seul épisode pour
  des causes enchaînées ; plafond de 2 h pour une carte oubliée).
- Banc SQL : `09_app_update_test.sql` (RPC, cloisonnement, alerte après 24 h une seule fois, échec d'alerte non perdu, rien d'avant l'appairage, aucune raison de report, commande) ;
  `37_maj_raisons_test.sql` (LOT 37 : chaque raison acceptée, code inconnu jamais refusé, texte libre refusé).
- Console : `scripts/check-updates.mjs` (conditions de rechargement ; un libellé par raison, dans les deux sens) et
  `e2e/mise-a-jour.mjs` (Playwright : rechargement ≤ 70 s ; aucune perte de saisie).
- Téléphone virtuel : **S22** — version N installée, N+1 publiée sur un serveur local
  (même clé, même exécution de CI) → N+1 installée **sans aucun appui** en ≤ 2 min,
  supervision relancée, appairage conservé, version remontée. **Point d'essai** : la
  variante `e2e` (jamais livrée) réduit le délai aléatoire de démarrage à 0–10 s
  (`UPDATE_START_MIN_MS` / `UPDATE_START_JITTER_MS`) ; les APK livrés gardent 3 à 30 min.

## 5. Risque résiduel et garde proposé

- **Pas de retour arrière** : Android n'installe jamais une version plus ancienne. Une
  version qui planterait au démarrage ne se corrige que par une version suivante —
  qu'elle ne pourrait recevoir que si sa propre boucle de mise à jour tourne encore.
- Le téléphone virtuel ne teste que **Android 14, 15 et 16** : un plantage propre à Android
  8–13 passerait la CI et serait installé partout.
- **Ce qui reste, exactement** (règle du produit : aucune collecte PASSIVE liée aux
  appels — ni raison, ni horodatage, ni alerte, ni cadence ; une action du parent qui ne
  peut pas s'exécuter pendant un appel peut le laisser deviner) :
  - **(A)** un appel, même court, qui tombe dans la fenêtre avant le démarrage repousse
    l'installation (règle n° 3) ; sur de nombreuses mises à jour, l'écart entre
    `available_since` et `installed_at` peut donc se lire **statistiquement** ;
  - **(C)** un appel qui commence pendant le téléchargement prolonge l'état
    « en cours (téléchargement) » ;
  - **sondes actives** : comme « Faire sonner » (`ring_in_call`) ou « Verrouiller »
    (`lock_in_call`), une action du parent qui attend la fin d'un appel peut le laisser
    deviner ; l'enfant en est informé dans sa notice (confié au LOT 21).
  - Rien d'autre : aucune raison ni horodatage d'appel ne sort du téléphone, l'état
    remonté et sa cadence sont les mêmes appel ou non, et un démarrage qui tarde a bien
    d'autres causes possibles (délai aléatoire, réseau, téléphone éteint ou en veille,
    notification de supervision coupée).
- La décision initiale du parent (#41 : « installée en 1 à 2 minutes ») devient « dans
  la demi-heure » : c'est le prix de l'invariant (b). À valider par le parent.
- **Garde proposé (lot suivant)** : l'app enfant remonte un « démarrage réussi » (service
  de supervision au premier plan, premier compte rendu envoyé) après chaque mise à jour ;
  le workflow de publication lit, avant de publier N+2, la part des appareils passés à
  N+1 sans « démarrage réussi » après 30 min, et **suspend la publication** (job en échec
  explicite, alerte au parent) tant qu'elle n'est pas nulle. À compléter par un essai sur
  un émulateur Android 8 ou 9 dans le téléphone virtuel.

### Limites connues (mis à jour le 29 décembre 2026)

Une première mise à jour automatique a abouti sur un vrai téléphone (version 471), environ vingt
minutes après sa publication, sans action manuelle. Les essais complets avec l'ensemble des
protections système et constructeur actives restent à confirmer ; les raisons détaillées (§1)
permettent d'identifier chaque refus éventuel. Ce que l'on sait des obstacles possibles :

- **Google Play Protect** bloque sans recours une app qui déclare l'accès aux notifications
  quand elle vient d'un navigateur, d'une messagerie ou d'un gestionnaire de fichiers
  ([Google](https://developers.google.com/android/play-protect/warning-dev-guidance?hl=fr)). Le
  24 décembre, il a bloqué l'installation à la main. Google ne dit pas si cela vise aussi une
  mise à jour que l'app s'applique à elle-même.
- **Samsung, Bloqueur automatique** : activé, il refuse l'installation et la mise à jour de toute
  app venue d'ailleurs que du Galaxy Store ou du Play Store
  ([Samsung](https://www.samsung.com/fr/support/mobile-devices/proteger-votre-appareil-mobile-samsung-galaxy-avec-le-bloqueur-automatique-de-samsung/)).
  Depuis One UI 8.5, il peut se réactiver seul 30 min après avoir été coupé
  ([Galaxy Store](https://galaxystore.samsung.com/detail/com.samsung.android.rampart)). L'app ne
  peut pas savoir s'il est activé, et la réponse qu'il donne à une installation n'est pas connue.
- **Vérification des développeurs** : Google annonce, à partir de janvier 2027 et « sur
  plusieurs mois », que toute app devra être enregistrée par son développeur pour être
  installée ou mise à jour
  ([Google](https://developer.android.com/blog/posts/android-developer-verification-2027)).
  Aucune date pour la France. À faire par le propriétaire du projet avant cette échéance :
  décision n° 7 du ticket #59.
- **API cible** : Android relève à chaque version l'API minimale d'une mise à jour sans appui
  (34 sous Android 16, 35 sous Android 17). L'app cible 35 ; `UpdateBuildConfigTest` empêche de
  descendre, mais il faudra **monter** avant la version qui suivra Android 17.
- **Aucun essai automatique ne couvre Play Protect ni Samsung** : le téléphone virtuel n'a ni
  l'un ni l'autre. Seul un essai sur un vrai téléphone peut le faire.

## LOT 24 — Deux numéros de version, toujours nommés

Demande du parent : distinguer les versions d'un coup d'œil, partout. L'appli enfant et la console
ont **chacune leur compteur** (deux workflows, donc deux numéros d'exécution) : les deux numéros
avancent séparément et ne se comparent pas. Chaque numéro dit donc de quoi il parle.

| Où | Ce qui s'affiche |
|---|---|
| Appli enfant | « Version 295 » en bas de Réglages et sur l'écran d'appairage, et « Appli enfant v295 » en haut des quatre onglets (« v295 » si la place manque ; LOT 36) : le `versionCode` (numéro d'exécution de la CI), celui du fichier `controle-parental-enfant-v295.apk`. Le détail « 0.1.0 (build 295) » reste dans la carte « Ton téléphone ». |
| Console, fiche de l'appareil (Famille) | « Appli enfant : v295 · à jour », ou « mise à jour en attente (v301 disponible) », ou « dernière version publiée pas encore lue par le téléphone ». Source : `app_update_status` (version installée + dernière version lue dans `latest.json`, envoyées par le téléphone avec chaque compte rendu). **Aucune migration** : ces colonnes existent depuis 0062–0063. |
| Console elle-même | Sous « Console parent », en haut du menu : « Version 312 » puis « sortie le 10 décembre 2026 ». Sur téléphone et tablette, « Version 312 » aussi en haut de chaque page, avant la date ; de même sur l'écran de connexion. Avec l'heure en pied du menu et dans Réglages, qui donne aussi le commit court. C'est le numéro d'exécution du workflow de publication (`GITHUB_RUN_NUMBER`), un compteur **distinct** de celui de l'appli enfant : les deux ne se comparent pas. Aussi dans `version.json` (`build`). |

Vérifié par `check-updates` (console), `ErgonomieEnfantTest` (appli) et S22.6 (téléphone virtuel).
