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

| Situation | Décision |
|---|---|
| SOS en cours (fenêtre SOS ouverte) | report (`deferred_sos`) |
| Appel en cours (sonnerie, appel téléphonique, filtrage d'appel, appel par Internet) — 112 compris | report (`deferred_call`) |
| SOS ou appel terminé depuis moins de 3 min | report (`deferred_recent`) |
| « Installer des applis inconnues » non accordé | notification « Autoriser les mises à jour » (`needs_permission`) |
| Échec réseau / place / installation | nouvel essai avec attente croissante (1, 2, 4… 30 min) ; état remonté |
| Android demande une confirmation (`STATUS_PENDING_USER_ACTION`, et toujours sous Android < 12) | notification « Touche pour installer la mise à jour » (`pending_user_action`) |

Le parent peut forcer un nouvel essai immédiat : bouton **« Mettre à jour maintenant »**
(commande `update_app`, ~15 s) ; il n'est utile qu'après un échec.

### Transparence

- Notification après chaque mise à jour : « Supervision familiale a été mise à jour
  (version …) ». Version affichée dans « Mes données ».
- Côté console : fiche de l'appareil « Version installée · mise à jour installée le … »,
  état (à jour / en cours / en attente d'un appui / échec), alerte « protection
  désactivée : mises à jour automatiques » si l'appareil reste en retard plus d'une heure.

## 2. Serveur (migrations 0062–0064)

- `public.app_update_status` : une ligne par appareil (version installée, version
  disponible vue par le téléphone et depuis quand, état, détail, date d'installation).
  Lecture : parents de la famille et l'enfant lui-même. Écriture : uniquement par la RPC
  `public.app_update_report` (appareil de l'enfant, `security definer`).
- Alerte `protection_off` / `app_update` (centre d'alertes du LOT 14) si une version plus
  récente est connue du téléphone depuis plus d'une heure sans être installée.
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
  gardé dans `sessionStorage`, restauré au besoin) ou qu'un SOS est affiché.
- Après rechargement : message discret « Console mise à jour (version …) » ; version
  visible dans Réglages.
- Ordre de déploiement inchangé : les migrations sont appliquées en production AVANT la
  fusion.

## 4. Essais

- JVM : `UpdatePolicyTest` (décision, report SOS / appel, attente croissante, SHA-256,
  manifeste, `STATUS_PENDING_USER_ACTION` et autres codes de PackageInstaller).
- Banc SQL : `09_app_update_test.sql` (RPC, cloisonnement, alerte après 1 h, commande).
- Console : `scripts/check-updates.mjs` (conditions de rechargement) et
  `e2e/mise-a-jour.mjs` (Playwright : rechargement ≤ 70 s ; aucune perte de saisie).
- Téléphone virtuel : **S22** — version N installée, N+1 publiée sur un serveur local
  (même clé, même exécution de CI) → N+1 installée **sans aucun appui** en ≤ 2 min,
  supervision relancée, appairage conservé, version remontée.
