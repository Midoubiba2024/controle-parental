# 10 — Installation familiale (sideload) — notice pas à pas

Cette notice s'adresse au **parent**, sans connaissance technique. L'app enfant n'est
**pas** distribuée sur le Play Store : on installe directement le fichier **APK** sur le
téléphone de l'enfant (« sideload »). La console parent est un site web.

> **Rappel transparence** (docs/02-CONFORMITE.md) : l'app est **visible** sur le téléphone
> de l'enfant, affiche une **notification de supervision permanente** et un écran
> **« mes données »**. Expliquez-la à votre enfant avant de l'installer. Le **112** reste
> toujours joignable.

---

## 0. Une seule fois : créer la clé de signature (indispensable pour les mises à jour)

Android n'accepte d'installer une mise à jour **par-dessus** l'app existante que si le
nouvel APK est signé avec **la même clé** que le précédent. Sans clé stable, le CI produit
un APK « DEBUG » dont la clé **change à chaque construction** : chaque mise à jour
obligerait à **désinstaller** l'app (et à refaire l'appairage).

Faites donc ceci **une fois**, sur un ordinateur où Java est installé. La commande
`keytool` est fournie avec Java. **Windows** : installez le JDK **Temurin 17**
(<https://adoptium.net>, cochez « Add to PATH »), ou utilisez celui d'Android Studio :
`"C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe"`.

> ⚠️ Travaillez dans un dossier **HORS du projet** (ex. `Documents/cle-controle-parental`),
> jamais dans le dossier du dépôt Git : la clé ne doit jamais être commitée.

1. Générer la clé (choisissez un **mot de passe long** et notez-le dans un gestionnaire
   de mots de passe). Commande sur **une seule ligne** :
   ```bash
   keytool -genkeypair -v -keystore controle-parental.keystore -alias controle-parental -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12
   ```
   Répondez aux questions (nom, ville… — valeurs libres), puis répondez **oui** (ou `yes`)
   à la confirmation finale. Avec le format PKCS12, le mot de passe de la clé est **le
   même** que celui du fichier.
2. Copier le fichier sous forme de texte (base64) **directement dans le presse-papier**
   (évite de laisser un fichier texte traîner) :
   - macOS : `base64 -i controle-parental.keystore | pbcopy`
   - Linux : `base64 -w 0 controle-parental.keystore | xclip -selection clipboard`
   - Windows (PowerShell) :
     `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\controle-parental.keystore")) | Set-Clipboard`
3. Sur GitHub, créer un **environnement** dédié qui détient la clé (seuls les builds de
   `main` et des tags `v*` y ont accès, jamais les PR) : dépôt → **Settings** →
   **Environments** → **New environment** → nom `release` → **Configure environment**.
   Dans **Environment secrets** → **Add environment secret**, créer ces **4 secrets**
   (noms exacts) :

   | Nom du secret | Valeur |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | coller le presse-papier (étape 2) |
   | `ANDROID_KEYSTORE_PASSWORD` | le mot de passe choisi |
   | `ANDROID_KEY_ALIAS` | `controle-parental` |
   | `ANDROID_KEY_PASSWORD` | le même mot de passe (PKCS12) |

   (Des secrets de dépôt — *Settings → Secrets and variables → Actions* — fonctionnent
   aussi, mais l'environnement `release` est plus sûr.)
4. **Sauvegardez** `controle-parental.keystore` + le mot de passe **hors de l'ordinateur**
   (clé USB, gestionnaire de mots de passe). **Ne le mettez jamais dans le dépôt Git.**
   Si vous perdez la clé, plus aucune mise à jour ne pourra s'installer par-dessus :
   il faudra désinstaller puis réinstaller l'app sur chaque téléphone.
5. Vérifier : la signature n'est faite que dans un contexte de confiance, c'est-à-dire
   à chaque **fusion ou push sur `main`** et à chaque **tag `v*`** (un lancement manuel
   « Run workflow » ne produit **pas** l'APK signé). Après la prochaine fusion sur
   `main` : onglet **Actions** → workflow **Build APK & console** → dernier run de
   `main` → le job **« App enfant — release signé »** doit être vert, son étape
   **« Vérifier les secrets de signature »** doit afficher « Secrets de signature
   présents », et l'artefact **`apk-enfant-release-N`** doit contenir
   `controle-parental-enfant-release-vN.apk`.

Dès que les secrets existent, chaque build de `main` (et chaque tag `v*`) produit un APK
**release signé** (`controle-parental-enfant-release-vN.apk`). Tant qu'ils manquent, seul
l'APK `…-DEBUG-vN.apk` est produit et un avertissement jaune s'affiche ; un **tag `v*`
échoue** volontairement (une Release ne contient jamais d'APK DEBUG).

> Si vous avez déjà installé un APK DEBUG, la première installation de l'APK release
> exige de **désinstaller** l'APK DEBUG (clés différentes). Ensuite, toutes les mises à
> jour release s'installent par-dessus. **N'utilisez l'APK DEBUG que pour un essai.**

---

## 1. Télécharger l'APK

**Option A — Release (le plus simple, recommandé)** : pour publier une version, sur
GitHub : dépôt → **Releases** → **Draft a new release** → *Choose a tag* → taper
`v0.1.0` → **Create new tag** → **Publish release**. Le CI construit alors l'APK signé
et l'ajoute à la Release en quelques minutes. Ensuite : **Releases** → dernière version
→ fichier `controle-parental-enfant-release-vN.apk`. Pas d'expiration.

**Option B — Onglet Actions** : dépôt → **Actions** → workflow **Build APK & console** →
**dernier run vert (✓) sur la branche `main`** → section **Artifacts** en bas →
`apk-enfant-release-N` (ou `apk-enfant-DEBUG-N` pour un essai). GitHub le livre dans un
**.zip** : décompressez-le pour obtenir l'APK. (Connexion GitHub requise ; les artefacts
expirent après 90 jours.)

Pour transférer l'APK sur le téléphone de l'enfant : téléchargez-le directement depuis le
téléphone (navigateur), ou copiez-le par câble USB / Google Drive.

> Préférez toujours le fichier **release** quand il existe. N'installez que des APK venant
> de **votre** dépôt.

---

## 2. Installer l'APK sur le téléphone de l'enfant

1. Ouvrez le fichier APK (depuis *Téléchargements* ou le gestionnaire de fichiers).
2. Android demande d'**autoriser l'installation d'applis inconnues** pour l'application
   qui ouvre le fichier (Chrome, Fichiers, Drive…) : appuyez sur **Paramètres** → activez
   **Autoriser cette source** → revenez → **Installer**.
   Après l'installation, vous pouvez **désactiver** à nouveau cette autorisation pour
   l'application qui a ouvert le fichier (Paramètres → Applications → Accès spécial →
   Installer des applis inconnues). Supervision familiale garde la sienne (§7).
3. **Google Play Protect** ne connaît pas l'app, qui ne vient pas du Play Store. S'il affiche
   « **Cette appli est inconnue de Play Protect** », choisissez **Analyser l'appli** (ou
   **Envoyer cette fois**), puis installez. S'il affiche « **Appli bloquée pour protéger votre
   appareil** », ou si un **Samsung** refuse l'installation, suivez l'encadré ci-dessous.

### Si le téléphone bloque l'installation

| Message ou téléphone | Ce qui se passe |
|---|---|
| « **Appli bloquée pour protéger votre appareil** — Cette appli peut demander l'accès à des données sensibles… » (Play Protect) | Aucun bouton ne permet de continuer. Google bloque d'office une app ouverte depuis un navigateur, une messagerie ou un gestionnaire de fichiers quand elle déclare l'accès aux notifications. La nôtre le déclare pour l'analyse de bien-être de l'ado (§5), coupée par défaut : c'est la cause la plus probable. Ce n'est pas un virus détecté |
| **Samsung** : une fenêtre du **Bloqueur automatique** (le nom varie selon la version ; *Auto Blocker* en anglais) | Il refuse l'installation **et les mises à jour** de toute app qui ne vient ni du Galaxy Store ni du Play Store. Il est activé d'origine sur les modèles sortis avec One UI 6.1.1. Réglage : **Paramètres → Sécurité et confidentialité → Bloqueur automatique** |
| **Samsung**, One UI 7 et plus : un avertissement (en anglais : « *Installing this app isn't recommended* ») | Un simple avertissement : le bouton pour installer quand même (*Install Anyway*) continue, l'autre annule |

**Ce que vous pouvez faire** : couper la protection qui bloque **le temps d'installer l'app, pas
plus**, le téléphone en main.

1. Terminez tout appel en cours : Play Protect ne peut pas être coupé pendant un appel.
2. Téléchargez l'APK **d'abord** (§1) : il ne restera qu'à l'ouvrir.
3. Coupez la protection en cause :
   - Play Protect : **Play Store** → icône du profil → **Play Protect** → **Paramètres** ⚙ →
     désactivez **Analyser les applications avec Play Protect** ;
   - Samsung : désactivez le **Bloqueur automatique**.
4. Ouvrez l'APK → **Installer**.
5. **Réactivez aussitôt** ce que vous avez coupé. **Ne laissez jamais Play Protect coupé** : il
   protège le téléphone de votre enfant contre toutes les autres apps.

Si Play Protect signale l'app après coup, ne le coupez pas une seconde fois : notez le texte
exact et signalez-le dans un ticket du projet.

---

## 3. ⚠️ « Paramètres restreints » (Android 13 et plus)

Pour les apps installées **hors Play Store** depuis un navigateur ou un gestionnaire de
fichiers, Android bloque par défaut certaines autorisations sensibles. Sur **Android 15**,
la liste comprend notamment : **accès aux données d'usage**, **affichage par-dessus les
autres apps**, **administrateur de l'appareil** et l'**accès aux notifications**. Sur
Android 13/14, la restriction vise surtout l'**accessibilité** (que notre app n'utilise
pas) et l'**accès aux notifications**, mais certains constructeurs l'étendent.

Notre app a besoin de **l'accès à l'usage** (temps d'écran), de la **superposition**
(écran de blocage), en option de l'**administrateur d'appareil** (verrouillage), et — **pour
le profil ado uniquement** (LOT 6, `docs/11-LOT6-BIEN-ETRE.md`) — de l'**accès aux
notifications** (analyse de bien-être **sur l'appareil** ; voir §5). Cet accès aux
notifications est **précisément** l'un des paramètres restreints visés par Android 13+ :
l'interrupteur apparaît grisé tant que l'étape ci-dessous n'a pas été faite.
Symptôme : l'interrupteur est grisé, ou un message « Paramètre restreint — pour votre
sécurité, ce paramètre n'est pas disponible » apparaît.

**Marche à suivre** (à faire par le parent, une fois) :
1. Essayez d'abord d'activer l'autorisation (le message « Paramètre restreint » s'affiche :
   c'est ce qui débloque l'option suivante).
2. Ouvrez **Paramètres → Applications → Supervision familiale** (l'app enfant).
   Sur un téléphone Honor sous Android 16, vous pouvez aussi ouvrir la page des
   informations de l'application en touchant le **ⓘ** à droite de son nom sur
   l'écran de l'autorisation.
3. Appuyez sur le menu **⋮** (en haut à droite) → **Autoriser les paramètres restreints**
   → confirmez (code du téléphone).
4. Revenez dans l'app et accordez l'autorisation normalement.

> Astuce : une app installée par câble avec `adb install` (voir §6) n'est pas concernée
> par cette restriction.

---

## 4. Appairage

1. Sur la **console parent** (ordinateur) : onglet **Famille** → profil de l'enfant →
   laissez le mode sur **Standard** (par défaut ; **Renforcé** seulement si vous avez
   suivi le §6) → **Générer un code d'appairage** → un **code de 10 caractères** s'affiche,
   en deux groupes (par exemple `7KQ2M-X9D4F`), valable **10 minutes**, usage unique.
2. Sur le téléphone de l'enfant, ouvrez l'app **Supervision familiale**. Saisissez le code
   (majuscules ou minuscules, avec ou sans tiret) ou **collez-le** dans le champ
   **Code d'appairage**. Si vous le copiez depuis un message, copiez uniquement le code.
   Appuyez sur **Associer**. L'app enregistre l'appareil et affiche l'écran **« mes données »**.
3. Une **notification permanente** « Supervision parentale active » apparaît : elle doit
   rester visible (c'est volontaire, pour la transparence). Sur **Android 14 et plus**,
   Android permet de la balayer : l'app la **réaffiche** en quelques secondes.
   **Tant que cette notification n'est pas visible, rien n'est collecté** (ni temps
   d'écran, ni position, ni appels) : si les notifications de l'app sont coupées, l'app
   affiche un bandeau à l'enfant et la console vous le signale (« Une protection est
   désactivée »).
4. La notification revient **toute seule après un redémarrage** du téléphone et après
   une mise à jour de l'app. Si Android arrête la supervision et refuse de la relancer,
   l'enfant voit la notification « La supervision est arrêtée — ouvre l'application
   pour la reprendre » et la console affiche « Supervision arrêtée » (voir
   `docs/15-LOT13-FIABILITE.md`).

---

## 5. Accorder les autorisations (une par une, avec l'enfant)

La plupart se gèrent depuis l'écran **« mes données »** de l'app, qui explique chaque
usage ; chaque bouton ouvre la bonne fenêtre ou le bon écran des Réglages. Exceptions :
les **notifications** (demandées au premier lancement) et le **VPN permanent** (à régler
dans les Paramètres Android, voir le tableau).

| Autorisation | Pourquoi | Comment |
|---|---|---|
| **Notifications** | Afficher la notification de supervision (transparence), les messages du parent, les alertes | Demandée au premier lancement → **Autoriser** |
| **Accès aux données d'usage** | Calculer le **temps d'écran** par application (agrégats, jamais le contenu) et appliquer les limites | Bouton → Réglages → *Accès aux données d'usage* → Supervision familiale → activer (voir §3 si grisé) |
| **Afficher par-dessus les autres apps** | Afficher l'**écran de blocage** quand une app est bloquée ou le temps dépassé (avec bouton « demander plus de temps » et **appel 112**) | Bouton → Réglages → activer (voir §3 si grisé) |
| **Localisation — pendant l'utilisation** | Position ponctuelle, zones (« bien arrivé »), **SOS** | Bouton → **Lorsque l'app est en cours d'utilisation** (+ *Position exacte*). Si la fenêtre n'apparaît pas (refus précédent) : **Paramètres → Applications → Supervision familiale → Autorisations → Position → Autoriser seulement si l'appli est en cours d'utilisation** + *Utiliser la position exacte* |
| **Localisation — tout le temps (arrière-plan)** | Relevés périodiques et zones même app fermée | Après la précédente : bouton → Réglages → **Toujours autoriser**. Android impose cette 2ᵉ étape séparée |
| **Connexion VPN (filtrage)** | Filtrage des sites par **nom de domaine** (DNS), **en local** sur le téléphone : aucun trafic détourné vers un serveur, aucun déchiffrement, aucun contenu lu | Bouton → fenêtre Android « Demande de connexion » → **OK**. Une **icône clé** reste visible dans la barre d'état |
| **VPN permanent** (recommandé) | Pour que le filtrage **redémarre tout seul** après un redémarrage du téléphone ou une mise à jour de l'app (sinon il faut rouvrir l'app) | **Paramètres → Réseau et Internet → VPN** → ⚙ à côté de *Supervision familiale* → activer **VPN permanent** (*Always-on VPN*). Ne cochez **pas** « Bloquer les connexions sans VPN » |
| **Journaux d'appels** (facultatif, au choix de l'enfant) | Partager le type, la date, l'heure, la durée et le numéro entier de ses appels, chiffré côté serveur et effacé dès l'arrêt du partage. Jamais le contenu ni le carnet d'adresses ; les appels aux secours et aux numéros d'aide ne sont jamais montrés | Demandée **après** l'accord de l'enfant (**Appareil** → *Partager le détail de mes appels*, ou en réponse à votre demande depuis la page *Appels*) → **Autoriser** |
| **Accès aux notifications** (profil **ado** uniquement, optionnel) | Analyse de **bien-être / sécurité SUR L'APPAREIL** : repère des situations de danger (harcèlement, mal-être, contact suspect). Le parent ne reçoit qu'une **alerte de catégorie** — **jamais** le texte des notifications. Désactivé par défaut ; l'ado le voit et peut le couper/mettre en pause (K8). Rien pour le jeune enfant | Depuis « mes données » (section ado) → bouton → **Réglages → Accès aux notifications → Supervision familiale → activer** (voir §3 : **paramètre restreint** sur app sideloadée) |
| **Verrouillage de l'écran à distance** (« administrateur de l'appareil », recommandé) | Verrouiller réellement l'écran quand vous appuyez sur « Verrouiller ». Sans elle, « Verrouiller » affiche seulement l'écran de pause (la console vous le dit). Ne donne accès à rien d'autre | Bouton **Activer le verrouillage** → écran Android → **Activer** (voir §3 si grisé) |
| **Fonctionnement en arrière-plan** (batterie, recommandé) | Permet à la supervision de **redémarrer toute seule** si Android l'arrête (indispensable sur Android 12 et plus, hors mode Renforcé) | Bouton **Autoriser en arrière-plan** → **Autoriser** |
| **Mises à jour automatiques** (« Installer des applis inconnues », pour Supervision familiale seulement) | Permet à l'app d'installer **ses propres** nouvelles versions sans rien demander. Elle n'installe rien d'autre : nom, version et signature de chaque fichier sont vérifiés avant | Onglet **Réglages**, carte **Mises à jour automatiques** → **Activer dans les réglages** → **Autoriser cette source**. À laisser activée (§7) |

Conseils :
- **Batterie** : le bouton « Fonctionnement en arrière-plan » fait ce réglage. Sur
  certaines marques (Xiaomi, Huawei, Samsung…), ajoutez **Paramètres → Applications →
  Supervision familiale → Batterie → Sans restriction** et autorisez le
  **démarrage automatique**.
- Vous pouvez à tout moment vérifier l'état de chaque autorisation dans « mes données ».

---

## 6. Mode Renforcé (optionnel, utilisateurs avancés)

Le mode **Renforcé** rend l'app **propriétaire de l'appareil** (*device owner*) : blocage
d'apps par suspension et réglages protégés (date/heure, comptes, options de
développement). L'app reste visible.

> ⚠️ **À lire avant de commencer**
> - Le mode Renforcé se retire de deux façons : **retirer l'appareil dans la console**
>   (onglet Famille) — l'app lève alors toutes les restrictions et rend son statut de
>   propriétaire, elle redevient désinstallable — ou une **réinitialisation d'usine**.
>   Le téléphone doit être allumé et connecté à Internet dans les 30 jours qui suivent
>   le retrait ; au-delà, l'app reste propriétaire de l'appareil et seule une
>   réinitialisation d'usine permet de la retirer.
> - **N'activez JAMAIS le mode Renforcé avec un APK DEBUG** : passer ensuite à l'APK
>   release (autre clé) imposerait une réinitialisation d'usine. Utilisez uniquement
>   l'APK **release signé**.
> - Quand « verrouiller les réglages » est actif, le **débogage USB est bloqué** : `adb`
>   ne fonctionne plus (les mises à jour restent automatiques, §7).

**Conditions** : le téléphone doit être **réinitialisé** et **sans aucun compte**
(*Paramètres → Comptes* doit être vide, tous types confondus : Google, Samsung, Xiaomi…),
et il faut un ordinateur avec les **platform-tools** Android
(<https://developer.android.com/tools/releases/platform-tools>, dézipper puis ouvrir un
terminal dans le dossier).

1. Réinitialiser le téléphone, passer l'assistant **sans ajouter de compte**.
2. Activer les **Options pour les développeurs** (Paramètres → À propos → appuyer 7 fois
   sur *Numéro de build*) → activer **Débogage USB**.
3. Brancher le téléphone, accepter « Autoriser le débogage USB » sur le téléphone, puis
   sur l'ordinateur vérifier qu'il est reconnu :
   ```bash
   adb devices
   ```
   Le téléphone doit apparaître avec l'état **`device`** (`unauthorized` = accepter la
   fenêtre sur le téléphone ; rien = changer de câble / port USB).
4. Installer et activer :
   ```bash
   adb install controle-parental-enfant-release-vN.apk
   adb shell dpm set-device-owner fr.coconfamilial.enfant/fr.controleparental.child.service.AdminReceiver
   ```
   Réponse attendue : `Success: Device owner set to package …`.
   Erreurs courantes : *« there are already some accounts on the device »* → un compte
   existe encore (Paramètres → Comptes, le supprimer) ; *« already several users »* →
   supprimer les autres utilisateurs / profils (Paramètres → Utilisateurs, espace
   sécurisé Samsung…) ; *« device is already provisioned »* → réinitialiser à nouveau.
5. Ajouter ensuite le compte Google de l'enfant, puis faire l'appairage (§4, mode
   **Renforcé**) et les autorisations (§5).
6. Désactiver le **Débogage USB**.

---

## 7. Mises à jour : automatiques (LOT 18)

Une fois les étapes ci-dessous faites **une seule fois**, chaque nouvelle version
**validée** (fusion sur `main`, tous les tests verts, téléphone virtuel compris) arrive
**toute seule** sur le téléphone de l'enfant **dans la demi-heure** (délai aléatoire de
3 à 30 min avant chaque installation, pour ne rien laisser deviner des appels), sans action de
personne. Détails : [`22-MISES-A-JOUR-AUTO.md`](22-MISES-A-JOUR-AUTO.md).

### Bascule depuis l’ancienne application (`fr.controleparental.child` → `fr.coconfamilial.enfant`)

L’application enfant utilise désormais l’identifiant **`fr.coconfamilial.enfant`** (enregistré sur la console Android Developer Console en distribution limitée, avec la même clé de signature de production) et son propre canal de mise à jour (`app-enfant-v2`).

1. **Autoriser chaque téléphone de la famille chez Google** (une seule fois par téléphone, 50 au maximum) : sur Android Developer Console, ouvrez l’onglet **Appareils**, générez le QR code ou le lien d’autorisation, et validez-le sur le téléphone de l’enfant.
2. **Ne jamais laisser les deux applications installées ensemble** (deux services de supervision et deux filtres réseau entreraient en conflit — l’application affiche un bandeau d’alerte si l’ancienne est encore présente) :
   - dans l’application parent (**Famille**), retirez d’abord l’ancien téléphone ;
   - désinstallez l’ancienne application sur le téléphone de l’enfant ;
   - installez le nouvel APK signé (`fr.coconfamilial.enfant`) ;
   - refaites l’appairage (§4) et réactivez les autorisations demandées (§5).
3. **Contrôles immédiats après installation** :
   - vérifiez que le bouton **SOS** et le raccourci **Appel d’urgence 112** s’ouvrent bien sans blocage ;
   - vérifiez dans l’onglet **Appareil** que **« Réveil instantané : Actif »** s’affiche, puis verrouillez le téléphone écran éteint et envoyez une pause ou un message depuis l’application parent pour confirmer la réception immédiate.

### Une seule fois

1. **Créer la clé de signature** et la ranger dans les secrets GitHub (§0). Sans elle,
   aucune version n'est publiée pour les téléphones (le workflow « Publier l'app enfant »
   le dit dans son résumé ; rien n'est cassé).
2. **Dernière installation à la main** : sur le téléphone, désinstallez l'app d'essai
   (DEBUG) si elle est installée, puis installez l'**APK release** (§1, §2 : fichier
   `controle-parental-enfant-release-vN.apk`, ou `controle-parental-enfant-vN.apk` dans la
   Release **« App enfant — dernière version validée »**) et refaites l'**appairage** (§4).
   Tant qu'une version DEBUG est installée, la console l'indique sur la fiche de
   l'appareil (« impossibles avec la version installée ») : elle ne peut pas recevoir les
   mises à jour (clé de signature différente).
3. **Autoriser les mises à jour, le jour de l'installation** : dans l'app, onglet
   **Réglages** → carte **Mises à jour automatiques** → **Activer dans les réglages** →
   **Autoriser cette source**. C'est le réglage d'Android « Installer des applis inconnues »,
   pour Supervision familiale seulement. **Laissez cette autorisation activée** : elle ne
   permet à l'app que de se mettre à jour elle-même (elle vérifie le nom, la version et la
   signature de chaque fichier avant de l'installer). Si vous l'oubliez, la carte reste à
   corriger et une notification « Autoriser les mises à jour » le rappelle à la première
   nouvelle version.
4. **Samsung : regarder le Bloqueur automatique** (§2). Tant qu'il est activé, Samsung refuse
   **toutes** les mises à jour de l'app. À vous de choisir : le garder activé, et installer
   chaque version à la main (« En cas de problème », ci-dessous) ; ou le laisser désactivé,
   pour que les mises à jour se fassent toutes seules, mais le téléphone perd alors cette
   barrière contre les autres apps hors boutique. Play Protect, lui, reste activé dans les deux
   cas.

### Ensuite, tout est automatique

- Le téléphone vérifie **chaque minute** s'il existe une nouvelle version, la télécharge,
  la vérifie, l'installe **sans demander d'appui** (Android 12 et plus), puis la
  supervision **repart seule** ; l'appairage, les réglages et les autorisations sont
  **conservés**. L'enfant voit une notification « Supervision familiale a été mise à jour
  (version …) » et la version dans « Mes données ».
- **Jamais pendant un SOS, un appel ou un appel d'urgence** : la mise à jour attend la fin,
  puis encore 3 à 30 min (tirage au hasard).
- **Notifications de l'appli à laisser actives** (canaux « Mises à jour » et « Mise à jour à confirmer » compris) : si
  elles sont coupées, rien ne s'installe — l'enfant ne serait pas prévenu — et la fiche
  de l'appareil l'indique. Sans la notification de supervision visible, le téléphone ne
  vérifie même pas les mises à jour.
- **Console → Famille → fiche de l'appareil** : « Version installée · mise à jour installée
  le … », et l'état (à jour / en cours / en attente d'un appui / échec). Si le téléphone
  reste **en retard plus de 24 heures**, une alerte « protection désactivée : mises à jour
  automatiques » arrive dans le centre d'alertes. Le bouton **« Mettre à jour
  maintenant »** ne sert qu'à **forcer un nouvel essai** après un échec.
- **Android 8 à 11** (et quelques cas sur Android 12+) : Android exige une confirmation.
  Une notification « Touche pour installer la mise à jour » apparaît ; touchez-la puis
  **Mettre à jour**.
- **Pas de retour arrière possible** : Android n'installe jamais une version plus ancienne
  par-dessus. Une version défaillante se corrige par une **version suivante**, installée
  automatiquement de la même façon.

### En cas de problème

- **La console dit « La protection du téléphone … a refusé la mise à jour »** ou « Installation
  bloquée par Android » (l'enfant, lui, voit une fois par version « Mise à jour refusée par ton
  téléphone ») : l'app continue de marcher dans sa version actuelle et réessaie toute seule,
  une demi-heure à une heure plus tard. Si le refus dure, regardez d'abord le **Bloqueur
  automatique** d'un Samsung (§2). Puis installez la nouvelle version **à la main, par-dessus
  l'ancienne, sans désinstaller** (l'appairage et les réglages sont gardés) : fichier
  `controle-parental-enfant-vN.apk` de la Release **« App enfant — dernière version
  validée »**, en suivant « Si le téléphone bloque l'installation » (§2). C'est plus sûr que de
  couper une protection puis d'appuyer sur « Mettre à jour maintenant » : cet essai ne part que
  3 à 30 min plus tard, et la protection resterait coupée tout ce temps. De plus, depuis
  One UI 8.5, le Bloqueur automatique peut se réactiver seul au bout de 30 min.
- **La console dit « La confirmation a été refusée sur le téléphone »** : Android a demandé une
  confirmation et la réponse a été « non ». Parlez-en avec votre enfant ; la demande reviendra
  d'elle-même (au bout d'une demi-heure à une heure, puis de moins en moins souvent), ou plus
  tôt avec « Mettre à jour maintenant ».
- **La console dit « Android n'a pas pu vérifier l'éditeur de l'application »** : c'est la
  vérification des développeurs de Google. Elle doit s'étendre à tous les pays à partir de 2027,
  sans date annoncée pour la France. La solution est du côté du propriétaire du projet, pas du
  téléphone : voir « Limites connues » dans [`22-MISES-A-JOUR-AUTO.md`](22-MISES-A-JOUR-AUTO.md), §5.
- « **Application non installée** » / « conflit de package » lors d'une installation à la
  main : l'APK n'est pas signé avec la même clé (ex. passage DEBUG → release, ou clé
  perdue) : désinstaller l'ancienne version puis réinstaller (et refaire l'appairage). Si
  l'app est **propriétaire de l'appareil** (mode Renforcé), elle ne peut pas être
  désinstallée : passer de DEBUG à release impose une **réinitialisation d'usine**.
- Après une mise à jour, si l'**icône clé** du filtrage n'est pas revenue, rouvrez l'app
  (inutile si le **VPN permanent** est activé, §5).

---

## 8. Désinstaller / transparence

- L'enfant voit **toujours** que l'app est installée (icône, notification permanente,
  icône clé du VPN, écran « mes données »). Rien n'est caché.
- **Désinstaller** : Paramètres → Applications → Supervision familiale → **Désinstaller**.
  Si l'administrateur d'appareil est actif, désactivez-le d'abord (Paramètres → Sécurité →
  Applis d'administration) : ce retrait est **signalé au parent** et à l'enfant. En mode
  Renforcé, retirez d'abord l'appareil dans la console (§6), ou faites une
  **réinitialisation d'usine**.
- Une désinstallation elle-même ne peut pas être signalée (Android ne prévient pas
  l'app). La console affiche alors depuis quand le téléphone est **silencieux**
  (carte « Pause & verrouillage »).
- **Couper le VPN** de filtrage est **signalé** : au parent dans la console et à l'enfant
  par une notification — jamais en cachette.
- Le **retrait des autres autorisations** (usage, superposition, notifications,
  localisation, administrateur de l'appareil) est visible dans l'écran « mes données »
  **et signalé au parent** : la console affiche la bannière « Une protection est
  désactivée » au relevé suivant (toutes les heures environ ; tout de suite pour les
  notifications, l'administrateur de l'appareil et l'arrêt de la supervision).
- Les données côté serveur se suppriment depuis la console parent (droit à l'effacement).

---

## 9. Console parent (site web)

Le CI publie le site prêt à l'emploi en artefact **`console-parent-dist-N`** (et
`console-parent-dist.zip` dans les Releases). L'URL Supabase et la **clé publiable** y sont
intégrées : elles sont **publiques par conception** (la sécurité repose sur la RLS côté
base). La clé `service_role` n'y figure **jamais**.

Trois options simples et gratuites (aucune n'est imposée) :

1. **Netlify Drop** — <https://app.netlify.com/drop> : décompresser l'artefact puis
   glisser-déposer **le dossier qui contient `index.html`** → une URL
   `https://….netlify.app` est créée.
2. **Cloudflare Pages** — tableau de bord → *Workers & Pages* → *Create* → *Pages* →
   *Upload assets* → déposer **le dossier qui contient `index.html`**.
3. **Vercel** — importer le dépôt (dossier racine `apps/parent-web`, commande
   `npm run build`, sortie `dist`) et définir les variables `VITE_SUPABASE_URL` et
   `VITE_SUPABASE_ANON_KEY` (valeurs dans `SETUP.md`).

Ou **en local**, sans hébergement :
```bash
cd apps/parent-web
cp .env.example .env.local   # URL + clé publiable (SETUP.md)
npm ci && npm run build && npm run preview   # → http://localhost:4173
```

Après mise en ligne, ajoutez l'URL du site dans Supabase → **Authentication → URL
Configuration** (*Site URL* / *Redirect URLs*) pour que la connexion par e-mail fonctionne.

### Mettre la console sur l'écran d'accueil (iPhone, Android)

La console s'ouvre alors comme une application, avec son icône « Supervision ». Sur iPhone,
c'est **nécessaire pour recevoir les alertes** (iOS 16.4 ou plus récent).

**iPhone et iPad**, dans **Safari** :

1. Ouvrez l'adresse de la console.
2. Touchez **Partager** (le carré avec une flèche vers le haut ; il peut être rangé dans le
   menu « … »), puis **« Sur l'écran d'accueil »**. Si Safari propose d'ouvrir la page comme
   une app web, laissez cette option activée.
3. Touchez **Ajouter**, puis ouvrez la console **depuis sa nouvelle icône**.
4. Connectez-vous (la connexion faite dans Safari n'est pas reprise), puis activez les
   alertes dans **Réglages**.

**Android**, dans **Chrome** :

1. Ouvrez l'adresse de la console.
2. Touchez le menu **⋮**, puis **« Ajouter à l'écran d'accueil »** (ou « Installer
   l'application »), et confirmez.
3. Ouvrez la console depuis sa nouvelle icône et activez les alertes dans **Réglages**.

**Rien à réinstaller ensuite.** La console se met à jour toute seule, sur ordinateur comme
sur téléphone, et le signale par un petit message : « Console mise à jour : v313 ». Elle
garde la famille et l'enfant affichés. S'il y a un SOS, un texte pas encore envoyé ou un code
affiché une seule fois, elle attend et une ligne en bas de l'écran le dit
([détail](22-MISES-A-JOUR-AUTO.md#3-console-parent-42-lot-35)). Si elle semble rester sur une
ancienne version, fermez-la complètement (dans la liste des applications ouvertes) puis
rouvrez-la.

**Création des comptes parents (LOT 22)** : les inscriptions se font **sur invitation**
(hook « Before User Created » de la base). Le tout premier compte, celui du propriétaire, se
crée pendant une courte **fenêtre d'ouverture** que vous ouvrez puis refermez depuis le SQL
Editor ; les autres adultes sont ensuite invités depuis la page **Famille**. Les appareils des
enfants ne sont jamais concernés (session anonyme toujours acceptée) : ne coupez **pas**
« Allow new users to sign up » ni « Allow anonymous sign-ins ». Étapes exactes :
`SETUP.md`, section « Déploiement du LOT 22 ».
