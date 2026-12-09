# 22 — Mises à jour automatiques (LOT 18 : tickets #41 et #42)

Décision du parent : **dès qu'une version est validée** (fusion sur `main`, tous les tests
verts, téléphone virtuel compris), elle est publiée et arrive d'elle-même :

- sur le **téléphone de l'enfant** : sous **Android 12 et plus**, en **1 à 2 minutes**,
  **sans appui**, une fois faite la mise en place unique (installation de l'APK release,
  autorisation « Installer des applis inconnues » accordée une fois). Sous **Android 8 à
  11**, Android exige toujours une confirmation : une notification « Touche pour installer
  la mise à jour » le demande. Jamais pendant un SOS, un appel ou un appel d'urgence
  (report de quelques minutes) ;
- dans la **console parent**, même déjà ouverte (onglet laissé ouvert, appli de l'écran
  d'accueil de l'iPhone), sans jamais perdre une saisie ni recharger pendant un SOS affiché
  (la mise à jour attend ; sans `sessionStorage`, elle est seulement signalée).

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
| **Release `app-enfant` (retenu)** | Adresse stable et publique `https://github.com/<dépôt>/releases/download/app-enfant/latest.json` ; aucun secret ; pas de limite de débit de l'API (téléchargement de fichier, pas l'API REST) ; le téléchargement redirige vers le CDN de GitHub. Une vérification par minute et par appareil = quelques centaines d'octets. |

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
| « Installer des applis inconnues » non accordé | notification « Autoriser les mises à jour » (`needs_permission`) |
| Notifications de l'app ou canaux « Mises à jour » / « Mise à jour à confirmer » coupés | **pas d'installation** (l'enfant ne serait pas prévenu, invariant a) ; parent : `needs_permission` / `update_notifications_off` |
| Installation lancée il y a moins de 10 min, ou attente après un échec / un appui demandé | on attend ; état inchangé |
| SOS en cours, appel en cours (sonnerie, appel téléphonique, filtrage, appel par Internet — 112 compris), ou l'un d'eux fini depuis moins de 3 min + un délai tiré au hasard (0 à 27 min, une fois par épisode) | report **purement local** : aucun état, aucune raison, aucun compte rendu |
| Échec réseau / place / installation | nouvel essai avec attente croissante (1, 2, 4… 30 min) ; état remonté |
| Android demande une confirmation (`STATUS_PENDING_USER_ACTION`, et toujours sous Android 8–11) | notification « Touche pour installer la mise à jour » (`pending_user_action`) ; nouvel essai après 30 min, 1 h, 2 h, 4 h puis 8 h au plus, avec l'APK **déjà vérifié** (pas de nouveau téléchargement) ; les sessions d'installation précédentes sont abandonnées |

**Invariant (b) — rien sur les appels.** Les appels ne sont pas supervisés
(docs/02) : rien qui en dérive ne sort du téléphone.

- Le report pendant un SOS ou un appel reste **local** : aucun compte rendu, quel que
  soit l'âge du dernier ou l'état précédent (`UpdatePolicy.mayReport`) ; le serveur
  efface toute raison `deferred…` qu'un téléphone enverrait.
- L'activité n'est regardée qu'en **dernier**, quand l'installation allait vraiment
  commencer : une mise à jour en attente (autorisation, appui, échec récent) ne dépend
  jamais d'un appel.
- Après la fin d'un SOS ou d'un appel, l'attente est de 3 min **plus un tirage aléatoire
  de 0 à 27 min** fixé une fois par épisode : l'heure de la mise à jour (visible du
  parent) ne date pas la fin d'un appel.
- Seuil de l'alerte « en retard » : **24 h** — aucun appel ne le franchit.

Le parent peut forcer un nouvel essai : bouton **« Mettre à jour maintenant »**
(commande `update_app`, ~15 s), proposé **seulement après un échec** (`failed`,
`check_failed`).

### Transparence

- Notification après chaque mise à jour : « Supervision familiale a été mise à jour
  (version …) ». Version et date de la mise à jour affichées dans « Mes données » ;
  « Partagé » (et son jumeau dans la console) dit que le parent voit la version de
  l'appli et l'état de ses mises à jour.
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
- 0064 durcit le contrôle du registre (`app.rgpd_export_parts_check`) : une partie qui
  renvoie un ensemble (`setof`) ou que le rôle `authenticated` ne peut pas exécuter est
  refusée.
- Ordre d'installation : 0062 → 0063 → 0064, après les migrations du LOT 17.

## 3. Console parent (#42)

- La construction écrit `version.json` (identifiant du commit + date) et injecte le même
  identifiant dans le code (`__APP_VERSION__`).
- La console vérifie `version.json` (`cache: "no-store"` + paramètre anti-cache) chaque
  minute, au retour au premier plan et au retour du réseau.
- Nouvelle version → `registration.update()` du service worker (enregistré avec
  `updateViaCache: "none"`) puis rechargement vers `./?v=<version>` (contourne le cache de
  10 min de GitHub Pages).
- **Attente** tant qu'une saisie est en cours (champ modifié et non envoyé ; brouillon
  gardé dans `sessionStorage`, restauré au besoin), qu'un formulaire est modifié (cases,
  boutons radio et curseurs d'un `<form>` compris), qu'un écran est **retenu**
  (`lib/reloadHold.ts` : inscription à la double authentification, **codes de secours**
  affichés jusqu'à « J'ai noté mes codes », zone en édition — centre choisi sur la carte
  compris) ou qu'un SOS est affiché.
- Après rechargement : message discret « Console mise à jour (version …) » ; version
  visible dans Réglages.
- Ordre de déploiement inchangé : les migrations sont appliquées en production AVANT la
  fusion.

## 4. Essais

- JVM : `UpdatePolicyTest` (décision, report SOS / appel, attente croissante, SHA-256,
  manifeste, `STATUS_PENDING_USER_ACTION` et autres codes de PackageInstaller).
- Banc SQL : `09_app_update_test.sql` (RPC, cloisonnement, alerte après 24 h une seule fois, échec d'alerte non perdu, rien d'avant l'appairage, aucune raison de report, commande).
- Console : `scripts/check-updates.mjs` (conditions de rechargement) et
  `e2e/mise-a-jour.mjs` (Playwright : rechargement ≤ 70 s ; aucune perte de saisie).
- Téléphone virtuel : **S22** — version N installée, N+1 publiée sur un serveur local
  (même clé, même exécution de CI) → N+1 installée **sans aucun appui** en ≤ 2 min,
  supervision relancée, appairage conservé, version remontée.

## 5. Risque résiduel et garde proposé

- **Pas de retour arrière** : Android n'installe jamais une version plus ancienne. Une
  version qui planterait au démarrage ne se corrige que par une version suivante —
  qu'elle ne pourrait recevoir que si sa propre boucle de mise à jour tourne encore.
- Le téléphone virtuel ne teste que **Android 14 et 15** : un plantage propre à Android
  8–13 passerait la CI et serait installé partout.
- **Ce qui reste visible pour le parent** : l'état des mises à jour (à jour, en cours,
  autorisation ou appui attendu, échec et sa raison technique). Un essai forcé
  (« Mettre à jour maintenant ») qui ne démarre pas tout de suite peut avoir de
  nombreuses causes (réseau, téléphone éteint ou en veille, notification de supervision
  coupée, attente après un échec, SOS ou appel…) : la console n'en dit pas davantage, et
  **aucune raison ni horodatage d'appel ne sort du téléphone**.
- **Garde proposé (lot suivant)** : l'app enfant remonte un « démarrage réussi » (service
  de supervision au premier plan, premier compte rendu envoyé) après chaque mise à jour ;
  le workflow de publication lit, avant de publier N+2, la part des appareils passés à
  N+1 sans « démarrage réussi » après 30 min, et **suspend la publication** (job en échec
  explicite, alerte au parent) tant qu'elle n'est pas nulle. À compléter par un essai sur
  un émulateur Android 8 ou 9 dans le téléphone virtuel.
