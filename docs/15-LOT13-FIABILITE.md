# 15 — LOT 13d : tenue du service de supervision et commandes à distance

> Ce lot rend la supervision **fiable sur un téléphone récent** (Android 14 et 15) et
> les commandes à distance **honnêtes** : une commande ne s'exécute jamais après sa
> date limite, et le parent sait ce qui s'est réellement passé.
> Rien n'est caché à l'enfant, rien n'est collecté sans notification visible, et
> l'appel d'urgence (112) n'est jamais bloqué.

## 1. Le service de supervision

### 1.1 Ce qui n'allait pas

Le service était déclaré de type `dataSync|location` avec `targetSdk 35` :

- **Android 15 interdit de démarrer un service `dataSync` depuis `BOOT_COMPLETED`.**
  Après un redémarrage du téléphone, le service s'arrêtait tout de suite et la
  supervision ne repartait qu'à la prochaine ouverture de l'app. Entre-temps :
  aucune règle appliquée, rien de collecté, et personne n'était prévenu.
- **`dataSync` est limité à 6 heures par 24 heures sous Android 15**, et le code
  n'implémentait pas `onTimeout` : le système tuait l'app.

### 1.2 Le type retenu : `specialUse`

| Type | Démarrage au boot (Android 15) | Limite de durée | Condition | Verdict |
|---|---|---|---|---|
| `dataSync` | **interdit** | **6 h / 24 h** | aucune | abandonné |
| `specialUse` | autorisé | aucune | permission `FOREGROUND_SERVICE_SPECIAL_USE` + propriété `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` dans le manifeste | **retenu** |
| `systemExempted` | autorisé | aucune | propriétaire / administrateur de l'appareil, VPN, alarmes exactes… (sinon `SecurityException`) | non retenu |
| `location` | seulement si Android accorde l'accès « pendant l'utilisation » à cet instant | aucune | permission de position accordée au démarrage | **essayé en premier dès que la permission est accordée** |

Pourquoi pas `systemExempted` en mode Renforcé ? Il n'apporte rien de plus que
`specialUse` (ni l'un ni l'autre n'a de limite de durée, et une app propriétaire de
l'appareil a déjà le droit de démarrer un service en arrière-plan quel que soit le
type), mais il ajoute une façon d'échouer (exception si le statut a été retiré).
Un seul type pour les deux modes : moins de cas, mêmes garanties.

`specialUse` demande une justification à l'examen du Play Store ; l'app est
distribuée **hors Play Store** (docs/10), la justification est écrite dans le
manifeste (propriété `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`).

Les types sont **essayés dans l'ordre** : `specialUse | location` d'abord dès que la
permission de position est accordée (Android décide, exemptions comprises ; un refus
est une `SecurityException` rattrapée), puis `specialUse` seul, qui n'a aucune
condition préalable : le service ne tombe jamais à cause de la localisation. Le type
**réellement obtenu** est relu (`getForegroundServiceType()`) et l'app en déduit si la
position est accessible app fermée (`FgsPolicy.locationEffective`). Logique pure :
`service/FgsPolicy.kt` et `location/LocationAccess.kt`, testées en JVM.

### 1.3 Matrice version d'Android × situation

« Démarre » = `startForegroundService` accepté. « Relance auto » = la tâche de
surveillance (ou la relance système `START_STICKY`) peut redémarrer le service sans
que l'enfant ouvre l'app.

| Android (API) | App ouverte | Redémarrage | Mise à jour | Relance auto | Types essayés (permission de position accordée) | Position app fermée, « pendant l'utilisation » seulement ⁴ |
|---|---|---|---|---|---|---|
| 8 – 9 (26–28) | démarre | démarre | démarre | oui | aucun (pas de types) | oui (la permission suffit) |
| 10 (29) | démarre | démarre | démarre | oui | `location`, puis aucun | oui (le type `location` suffit) |
| 11 (30) | démarre | démarre | démarre | oui | `location`, puis aucun | **seulement si démarré app ouverte, ou mode Renforcé** ⁵ |
| 12 – 13 (31–33) | démarre | démarre | démarre | **seulement avec une exemption** ¹ | `location`, puis aucun | idem ⁵ |
| 14 (34) | démarre | démarre | démarre | **seulement avec une exemption** ¹ | `specialUse`+`location`, puis `specialUse` | **seulement si `location` est accepté** (app ouverte, mode Renforcé) ⁶ |
| 15 (35) | démarre | démarre ² | démarre | **seulement avec une exemption** ¹ ³ | idem | idem ⁶ |

Sans permission de position, un seul essai : `specialUse` (14+) ou aucun type. Avec
la position « toujours autorisée », la position est accessible dans tous les cas.

¹ Exemptions qui comptent pour nous : app **propriétaire de l'appareil** (mode
Renforcé), **batterie « sans restriction »** (étape de l'écran des autorisations),
autorisation « superposition » (jusqu'à Android 14). Une batterie « Restreinte »
(réglage de l'utilisateur) bloque tout : tâches, alarmes et service en arrière-plan ;
l'écran des autorisations le signale.
² C'est le cas qui échouait avec `dataSync`. Au redémarrage, `location` est essayé ;
avec « pendant l'utilisation » seulement, Android 15 le refuse : voir ⁴.
³ Sous Android 15, l'autorisation « superposition » ne compte plus que si une fenêtre
superposée est affichée à cet instant : on ne compte pas dessus.
⁴ Sans accès, « Localiser » répond `location_needs_app_open` (« l'enfant doit ouvrir
l'application ») sans tenter de relevé ; un SOS repris reste actif sans position :
l'enfant est prévenu une fois par épisode, et la console signale l'absence de
position. Dès que l'enfant ouvre l'app, `MainActivity.onResume` relance le service
avec l'origine « app » : `location` est accordé et le service le garde app fermée.
⁵ Android 11–13 accepte le type `location` depuis l'arrière-plan sans donner l'accès ;
l'app calcule donc l'accès elle-même. Elle peut être pessimiste (exemptions invisibles
pour l'app) : elle demande alors d'ouvrir l'app alors qu'un relevé aurait réussi.
⁶ Android 14+ lève une `SecurityException` si l'accès n'est pas possible ; elle est
rattrapée et l'essai suivant passe.

Quand la relance automatique est refusée, **on le dit** (§1.5) au lieu de laisser
croire que la supervision tourne.

### 1.4 Qui relance le service

| Déclencheur | Composant | Fréquence |
|---|---|---|
| Retour de l'app au premier plan | `MainActivity.onResume` (origine « app » : ajoute `location`) | à chaque retour |
| Fin de l'appairage | `PairingController` (origine « app » seulement si l'app est encore à l'écran) | une fois |
| Redémarrage, mise à jour | `BootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`) | à l'événement |
| Service tué par le système | `START_STICKY` + `SupervisionWatchdog.checkSoon` | ~20 s après (seulement si le service avait tourné) |
| Filet | `SupervisionWatchdogWorker` (WorkManager, sans contrainte réseau) | toutes les 15 min |
| Filet | `MetricsWorker` | toutes les heures |

Une relance n'entraîne pas de collecte immédiate : la collecte n'est planifiée qu'au
premier démarrage de l'instance du service.

`onTimeout` est implémenté (les deux signatures, Android 14 et 15) : le service
s'arrête proprement dans le délai imposé, l'état « arrêtée par la limite de durée »
est mémorisé et signalé. Avec `specialUse`, Android ne l'appelle pas en pratique.

### 1.5 Quand la supervision ne tourne pas : tout le monde le sait

- **L'enfant** voit une notification : « La supervision est arrêtée — ouvre
  l'application pour la reprendre. En attendant, tes limites de temps et
  d'applications ne s'appliquent plus et ton activité n'est plus partagée. Tes
  parents sont prévenus : ils peuvent encore t'envoyer un message. » La mention « ou
  verrouiller le téléphone » n'apparaît que si l'administrateur de l'appareil est
  réellement actif (`FgsPolicy.stoppedNotice`). Toucher la notification ouvre l'app,
  ce qui relance le service.
- **Le parent** voit dans la console la bannière « Supervision arrêtée » et, dans la
  carte « Pause & verrouillage », ce qui continue et ce qui s'arrête : les limites de
  temps et d'applications et le partage d'activité et de position s'arrêtent ; le
  filtrage web et les blocages du mode Renforcé continuent ; « Verrouiller » (avec
  administrateur) et les messages passent encore, mais avec du retard (relève par la
  tâche de fond, environ toutes les 15 minutes, parfois moins souvent quand le
  téléphone est en veille) ; « Verrouiller » n'étant valable que 15 minutes, il peut
  expirer avant d'être relevé (« non exécutée », raison `expired_before_delivery`) ;
  « Faire sonner » ne marche pas ; une pause ne s'affichera qu'à la reprise. L'état voyage dans `device_status.supervision_state`
  (`active`, `start_refused`, `timed_out`, `stopped`) par une **ligne réduite** :
  des booléens et un code d'état, sans batterie ni stockage. Tout changement part
  tout de suite ; un arrêt qui dure est rappelé au plus toutes les 6 heures.

**Invariant conservé** : tant que la notification de supervision n'est pas visible,
`SupervisionService.supervisionVisible()` est faux et **rien n'est collecté ni
analysé** (usage, appels, position, bien-être, journal DNS). La ligne réduite n'est
pas une collecte : elle dit seulement que la protection est arrêtée, et l'enfant en
est informé par la notification ci-dessus.

### 1.6 Installation depuis le navigateur : « paramètres restreints »

Sous Android 15, pour une app installée depuis un fichier (navigateur, gestionnaire
de fichiers), Android bloque l'accès à l'usage, la superposition, l'administrateur de
l'appareil et l'accès aux notifications jusqu'à « Autoriser les paramètres
restreints » (Infos de l'application → ⋮). Sous Android 13 et 14, surtout l'accès aux
notifications. L'écran des autorisations affiche une carte qui l'explique quand l'app
vient d'un fichier (`packageSource`, Android 13+), avec un bouton vers les infos de
l'app. Aucune API ne dit si l'autorisation a déjà été donnée : la carte reste
informative. Voir aussi docs/10 §3.

## 2. Les commandes à distance

### 2.1 Cycle de vie

```
envoyée (pending) ──► reçue (delivered) ──► exécutée (acked)  + résultat
        │                     │         └─► échec (failed)    + raison
        └─────────────────────┴───────────► expirée (expired)
expirée « avant exécution » ──► exécutée / échec (compte rendu tardif, §2.3)
envoyée ──► annulée (cancelled, par le parent)
```

### 2.2 Date limite

La durée de vie est fixée **par le serveur** à l'insertion (le client ne peut pas
l'allonger) :

| Commande | Durée de vie | Pourquoi |
|---|---|---|
| Verrouiller | 15 min | « maintenant », pas ce soir |
| Faire sonner, Localiser | 10 min | utile seulement tout de suite |
| Pause sans durée, Message | 2 h | |
| Pause avec durée | la durée de la pause | une pause de 15 min reçue 10 min plus tard dure 5 min ; reçue 20 min plus tard, elle est expirée |
| Reprendre | 7 jours | une reprise tardive est sans danger et nécessaire (sinon une pause ne finirait jamais) |

- **Le téléphone** relève ses commandes par la RPC `commands_pull` : le serveur
  marque d'abord « expirée » ce qui est échu, « reçue » ce qui est en attente, et
  renvoie le **temps restant** de chaque commande. Le téléphone retranche ensuite le
  temps écoulé (horloge monotone) : son heure murale ne compte pas. Une commande
  échue **n'est jamais exécutée** ; elle est marquée « expirée ». Le téléphone peut
  la juger échue un peu avant le serveur (temps mesuré depuis avant la requête) : un
  refus « pas encore expirée » est alors normal, le serveur la marquera lui-même.
- **Le serveur** marque aussi les commandes échues d'un téléphone qui ne se
  reconnecte pas : `app.expire_stale_commands()`, planifiée toutes les 5 minutes si
  `pg_cron` est activé (sinon, une fois dans le SQL Editor :
  `select cron.schedule('expire-stale-commands', '*/5 * * * *', $$select app.expire_stale_commands();$$);`).
- **La console** relit les commandes tant que l'une d'elles est ouverte (toutes les
  5 s pendant 2 min, puis toutes les 10 s, et juste après chaque date limite ; page
  visible seulement). Le statut est calculé à l'**heure de la dernière lecture** : une
  commande n'est affichée « expirée » que si sa date limite était déjà passée quand
  elle a été lue ; sinon « en attente de confirmation du téléphone ».

### 2.3 Résultat rapporté

Le téléphone écrit `status` et `result_code` (code court, jamais de contenu). Le
garde-fou `app.commands_guard_child_update` n'autorise à l'appareil **que ses propres
commandes** et **que** les transitions vers reçue / exécutée / échec / expirée
(« expirée » seulement si la date limite est réellement passée pour le serveur).
Refus : `55000` pour une commande close ou pas encore expirée (PostgREST le renvoie en
HTTP 500), `42501` pour le reste (autre appareil, champ immuable, statut interdit).

| Commande | Résultats possibles (affichés en clair dans la console) |
|---|---|
| Verrouiller | écran verrouillé (une notification « Tes parents ont verrouillé l'écran » est visible sur l'écran verrouillé) · **simple écran de pause** (administrateur de l'appareil non activé) · rien posé : supervision arrêtée sans administrateur · rien affiché (autorisation « superposition » retirée). Pendant un appel téléphonique (112 compris), le verrouillage attend la fin de l'appel — mais pas sans fin : s'il reste moins de 30 s avant la date limite, ou si la supervision est arrêtée (relève suivante trop tardive), échec rapporté « un appel était en cours » (`lock_in_call`) ; un appel par internet (jeu, messagerie) ne retarde rien |
| Pause | écran de pause affiché · pause enregistrée mais supervision arrêtée · rien affiché (superposition retirée) |
| Faire sonner | a sonné · pas pendant un appel · pas quand la supervision est arrêtée · pas quand « Ne pas déranger » coupe les alarmes (silence total, ou prioritaires sans les alarmes) · échec |
| Message | affiché en notification · non affiché (notifications coupées) |
| Localiser | position envoyée · partage désactivé · autorisation refusée · **l'enfant doit ouvrir l'application** · localisation impossible · envoi impossible · supervision non visible / arrêtée |

**Compte rendu tardif.** Si le réseau tombe juste après l'exécution, le téléphone
garde le compte rendu en mémoire (chiffrée) et le renvoie **sans réexécuter** la
commande — à chaque relève, par identifiant, même si la commande n'est plus relevée
(8 au plus par relève). Si la commande a entre-temps été marquée « expirée avant
exécution », le serveur accepte qu'elle passe à « exécutée » ou « échec » : la console
affiche alors ce qui s'est réellement passé. Avant ce compte rendu, elle affiche
« aucun compte rendu du téléphone avant la date limite : exécution non confirmée ».
Un refus définitif (55000, 42501, autre 4xx) n'est pas renvoyé ; tant que la commande
est encore relevée, elle n'est pas réexécutée non plus.

### 2.4 Pause avec durée

Durées proposées : 15, 30, 60 minutes, ou jusqu'à « Reprendre ». La fin est
appliquée **par le téléphone, même hors ligne** (`PauseTimer`) : mesurée en temps
écoulé depuis le démarrage (changer l'heure du téléphone ne change rien), puis en
heure murale après un redémarrage.

**Message du parent.** Écrit avant « Pause » ou « Verrouiller », il part dans une
commande `message` **séparée**, juste après : il s'affiche en notification et a son
propre compte rendu (« affiché » ou « notifications coupées »). La pause et le
verrouillage ne le transportent plus. Avec un vrai verrouillage de l'écran, aucune
pause n'est posée.

**Contrat avec l'écran de pause (LOT 13a)** — `enforce/PolicyCache.kt` :
- `pauseActive: Boolean` — vrai tant que la pause dure (une pause avec durée
  écoulée vaut « terminée »). **Lecture sans effet de bord** : le moteur du 13a la lit
  chaque seconde pendant que les commandes s'exécutent dans une autre coroutine ;
  seules les commandes écrivent (sous `processLock`), une pause expirée n'est jamais
  effacée par une lecture (elle aurait pu effacer une pause tout juste reçue) ;
- `pauseInfo(): PauseInfo(active, untilEpochMs, message)` — fin prévue (null =
  jusqu'à reprise) et dernier message reçu pendant la pause. **État après
  intégration du LOT 13a** : le moteur lit `pauseActive` (fin d'une pause avec durée
  comprise) ; l'écran de pause du 13a n'affiche pas encore `pauseInfo()` (ni l'heure
  de fin, ni le message). Rien de faux n'est promis : la console dit que le message
  part en notification, « pas sur l'écran de pause ». Afficher « Ça reprend à 15:30 »
  pour une pause avec durée reste une amélioration possible.

**Quotas et horloge : un seul plancher (T8, fait à l'intégration du LOT 13a).**
`CollectionWindows.quotaCountFrom(dayStart, enrolledAt, now)` donne le début du
comptage d'usage pour les limites : l'appairage, sauf si l'horloge est en retard sur
lui (heure reculée) — alors tout le jour compte, sinon reculer l'heure désactiverait
les limites. `EnforcementManager.pump()` (passage de minuit) et `rebuild()`
(reconstruction) l'appellent directement, et `rebuild()` borne sa relecture par
`CollectionWindows.quotaFloor`. Le double calcul du 13a (`UsageClock.floor` /
`countFrom`) et l'ancien `SupervisionStore.quotaFloor` sont supprimés.
`QuotaFloorSingleSourceTest` le prouve (aucun second calcul, `pump()` et `rebuild()`
branchés dessus, règle écrite une seule fois, fenêtre de comptage jamais dans le
futur quelle que soit l'heure) ; il échouait sur le code du 13a avant l'intégration.

**Identifiants de notification : un seul registre (`NotificationIds`).** Toutes les
valeurs (supervision, filtrage, sonnerie, verrouillage, SOS, fin de supervision,
avertissement avant une pause…) y sont déclarées ; les constantes locales n'en sont
que des alias. `NotificationIdsTest` vérifie l'unicité, la plage réservée aux
messages du parent (3000-3999) et qu'aucun `notify(` / `startForeground(` ne
contourne le registre (revue S17.5 du LOT 13c).

**Une alerte porte son propre groupe (`NotificationGroups`, LOT 37).** Android 16 regroupe
d'office les notifications d'une appli qui n'ont pas de groupe, dès la deuxième. Il le fait
avant de les afficher et les rend alors **silencieuses** : ni son, ni vibration, ni bandeau,
ni écran en grand. Avec une autre alerte déjà dans le volet, l'écran verrouillé restait
éteint pendant « Faire sonner » (S23.6, journal d'Android : « FSI suppressed: suppressive
setSilent notification »). Android 14 et 15 n'ont pas cette règle. Chaque notification d'un
canal sonore déclare donc `.setGroup(NotificationGroups.alert(…))` : elle arrive normalement,
puis Android la range avec les autres trois secondes plus tard. `NotificationGroupsTest`
refuse toute alerte sans groupe ; S23.4 et S23.6 le vérifient sur Android 16.

Ce groupe où Android 16 range les alertes est replié : leurs boutons n'y sont plus visibles.
La **sonnerie** ne peut pas s'en contenter, l'enfant doit pouvoir l'arrêter tout de suite.
Elle publie donc aussi le résumé de son groupe, muet et retiré avec elle : Android ne range
pas une alerte qui a un résumé, et l'enfant ne voit que la sonnerie avec « Arrêter la
sonnerie » (S06.9).

### 2.5 Faire sonner

Son sur le **flux alarme** (s'entend en silencieux et en vibreur), volume d'alarme
au maximum le temps de la sonnerie puis rétabli, **jusqu'à une minute**, notification
« Arrêter la sonnerie » pour l'enfant (retirée par Android au bout d'une minute).
Sources essayées dans l'ordre : son d'alarme par défaut, sonnerie, notification
(une alarme personnelle illisible ne fait plus échouer la sonnerie). Vibration finie.
Le volume précédent est mémorisé et rétabli même si le processus meurt pendant la
sonnerie (au démarrage suivant du service).

Le téléphone ne sonne **pas** :
- pendant un appel (112 compris) ; une sonnerie s'arrête si un appel commence ;
- quand la supervision est arrêtée (commande relevée par la tâche de fond) : pas
  d'audio depuis une tâche de fond, Android 15 refusant le focus audio en arrière-plan ;
- quand « Ne pas déranger » coupe les alarmes (règle effective lue sous Android 11+
  : politique consolidée, qui tient compte des modes et horaires actifs ; politique
  par défaut sous Android 9 et 10). Ce réglage n'est jamais modifié.
Chaque cas est rapporté au parent.

### 2.6 Repli quand le service ne tourne pas

La surveillance (§1.4) relève les commandes quand le service est arrêté, environ
toutes les 15 minutes — parfois moins souvent quand le téléphone est en veille (Android
regroupe alors les tâches de fond). Une commande peut donc expirer avant d'être
relevée : le parent la voit « non exécutée » (`expired_before_delivery`, texte « éteint,
sans réseau ou supervision arrêtée »).
- « Verrouiller » n'est valable que 15 minutes (§2.1) : il peut expirer avant la
  relève suivante. Relevé à temps, il fonctionne si l'administrateur de l'appareil est
  actif ; sans lui, rien n'est posé (`lock_supervision_stopped`, appel en cours ou non,
  écran intact).
  Avec administrateur, pendant un appel téléphonique, il n'est pas différé (le
  passage suivant serait dans 15 min) : échec `lock_in_call` ;
- une pause est enregistrée et s'affichera à la reprise (le parent le voit) ;
- un message s'affiche en notification (commande `message` et messages de l'onglet
  Messages, relevés eux aussi par la tâche de fond) ;
- « Faire sonner » ne sonne pas (`ring_supervision_stopped`) ;
- **une position n'est jamais envoyée sans notification de supervision visible**
  (échec « supervision arrêtée »).

## 3. Administrateur de l'appareil et mode Renforcé

- L'écran des autorisations de l'app propose l'étape **« Verrouillage de l'écran à
  distance »** (écran système de confirmation, explication claire : seul le
  verrouillage de l'écran est demandé).
- **Retrait de l'administrateur** : Android affiche d'abord notre avertissement
  (« tes parents seront prévenus »), puis l'enfant reçoit une notification et le
  parent un signal. Android appelle `onDisabled` AVANT la désactivation : l'app
  envoie donc explicitement `perm_device_admin = false` (sauf si elle est
  propriétaire de l'appareil). Sans réseau, le signal est mémorisé et renvoyé par la
  surveillance. La console affiche « administrateur retiré » seulement sur une
  transition oui → non (jamais pour un administrateur jamais activé).
- **Désinstallation** : Android ne prévient jamais une app qu'elle est désinstallée,
  elle ne peut donc rien envoyer à ce moment. Deux indices honnêtes : (1) Android
  exige de retirer l'administrateur avant de désinstaller — ce retrait est signalé ;
  (2) le **dernier signal** du téléphone (`devices.last_seen_at`, mis à jour par la
  relève des commandes) : au-delà de 30 minutes de silence, la console l'affiche
  (« éteint, sans réseau, ou application désinstallée »), mesuré à l'heure de lecture.
- **Appli en pause, réglage verrouillé : un texte que l'enfant comprend** (T10,
  scénario S18.3 du LOT 13c). En mode Renforcé, ouvrir une appli suspendue ou un
  réglage verrouillé affiche un dialogue **système** dont le texte par défaut parle
  d'entreprise (« Blocked by work policy — For more info, contact your IT admin »).
  À chaque synchro des règles, **avant** de poser les suspensions, l'app remplace ce
  texte par son message d'assistance (`DevicePolicyManager.setShortSupportMessage`,
  `R.string.admin_support_short`) : « C'est une règle de tes parents, posée avec
  Supervision familiale. Ouvre l'appli Supervision familiale pour voir tes règles. »
  (l'écran « Mes données » résume les applis en pause et le verrouillage des
  réglages). Le message long (`setLongSupportMessage`, `admin_support_long`) dit ce
  que permet le mode Renforcé, que le 112 reste possible, et comment il s'arrête.
  Ce message est **unique pour tous les dialogues « bloqué par l'administrateur »**
  du téléphone : il ne cite donc ni une appli ni un réglage précis, pour rester vrai
  partout. Choix testé en JVM (`SupportMessagePolicy` : seulement si l'appareil est
  appairé ET propriétaire ; texte court ≤ 200 caractères, au tutoiement, nommant
  l'app). Les deux messages sont **effacés au désenrôlement**, avant tout retrait du
  statut (ensuite l'app ne pourrait plus les effacer).
  - *Vérifié dans la documentation et le code d'Android 14 et 15 (AOSP)* : une appli
    suspendue par le propriétaire de l'appareil est attribuée au système
    (`PLATFORM_PACKAGE_NAME`) ; à son lancement, `ActivityStartInterceptor` ouvre le
    dialogue d'assistance de l'administrateur (`ActionDisabledByAdminDialog`), dont le
    **corps** est le message court s'il existe, sinon « For more info, contact your IT
    admin ». Le même dialogue sert aux réglages verrouillés et à la désinstallation
    bloquée. Message court : API 24, 200 caractères au plus (tronqué au-delà), `null`
    l'efface ; message long : écran système des applis d'administration seulement
    (20 000 caractères). Référence : `DevicePolicyManager#setShortSupportMessage`
    (developer.android.com).
  - **Limite** : le **titre** du dialogue (« Blocked by work policy », traduit selon la
    langue du téléphone) ne peut pas être changé par une app propriétaire de
    l'appareil ordinaire (`DevicePolicyResourcesManager.setStrings` exige une
    permission réservée au gestionnaire désigné par le constructeur). Le dialogue n'a
    pas de bouton « En savoir plus » vers l'app. C'est pourquoi le corps commence par
    « C'est une règle de tes parents » : il corrige le titre.
  - **Alternative possible, non faite** (à décider) : repérer l'ouverture de ce
    dialogue par la statistique d'usage déjà lue pour l'appli au premier plan (activité
    `ActionDisabledByAdminDialog` de Paramètres) et afficher notre propre explication
    (nom de l'appli en pause, « demander plus de temps »). Plus riche, mais dépend du
    nom d'une activité interne d'Android, susceptible de changer selon la version ou le
    constructeur.
  - Langue : la documentation demande de reposer le message au changement de langue ;
    l'app n'existe qu'en français, et il est de toute façon reposé à chaque synchro.
- **Retrait du mode Renforcé (statut de propriétaire de l'appareil)** — étape
  irréversible, déclenchée **seulement sur un signal autoritaire du serveur** :
  - à la révocation de l'appareil par le parent, ou à son effacement (RGPD), le
    serveur écrit une trace dans `app.device_endings` (raison `parent_removed` ou
    `erased`), inaccessible aux clients ;
  - le téléphone appelle `public.device_supervision_state(p_device)` (SECURITY DEFINER)
    qui renvoie `removed` seulement si une trace existe pour CET appareil et CE compte ;
  - seul `removed` déclenche le démontage **avec** retrait du statut de propriétaire et
    de l'administrateur (`UnenrollReason.DEVICE_REMOVED`) : l'app redevient
    désinstallable, et l'enfant le lit à l'écran. `unknown`, une RPC absente, puis
    l'ancienne lecture de `devices` (vide ou révoqué) donnent un désenrôlement **sans**
    retrait du statut (`DEVICE_REVOKED`). Réseau, 401, 403, 5xx ou réponse illisible :
    rien. Une simple perte de session conserve aussi le statut ;
  - `app.purge_orphan_device_users` épargne 30 jours les comptes qui ont une trace
    récente, pour que le téléphone puisse encore la lire en se reconnectant ; les
    traces de plus de 30 jours sont supprimées ;
  - la console avertit, à la confirmation du retrait d'un appareil Renforcé (et à
    l'effacement RGPD d'un enfant ou de la famille), qu'il quitte définitivement ce
    mode (un nouvel appairage ne le rétablit pas sans refaire l'installation du mode
    Renforcé), et que le téléphone doit être **allumé et connecté à Internet dans les
    30 jours** : au-delà, la trace est purgée, il reste dans ce mode et l'application
    ne peut être retirée qu'en réinitialisant le téléphone. Sa pastille dit « Renforcé
    demandé — non actif » quand `device_status.is_device_owner` vaut faux ;
  - conservation (RGPD) : la trace et le compte anonyme de l'appareil, 30 jours au
    plus (`docs/12-RETENTION-RGPD.md` §1).

## 4. Suivi de la PR #27 et de la revue

| Point | État |
|---|---|
| Heure modifiée pendant une coupure observée | **corrigé** : la coupure garde la plus petite et la plus grande heure observées (`VisibilityGaps`) |
| Heure modifiée pendant une coupure NON observée (app arrêtée de force) | **corrigé** sur un même démarrage : chaque constat garde son heure et son temps écoulé ; un écart de plus de 2 min entre les deux élargit la coupure et relève le plancher de toute collecte. Pour les **appels** (tour 3), à chaque nouveau processus : plancher relevé au début de la coupure (dernier battement visible) — deux changements d'heure qui s'annulent ne se mesurent pas —, et le journal est consulté : un appel daté dans le futur, ou tout appel après un recul prouvé, relève le plancher à sa date (`VisibilityGaps.callsFloorAt`). Prix connu : les appels survenus avant l'arrêt et pas encore envoyés (relevé horaire) ne remontent plus ; la fonction « journal d'appels » est désactivée par défaut. **LOT 38** : ces planchers d'appels sont remplacés par un point de départ gardé en mémoire (docs/26 §5), même prix connu |
| Coupure purgée par un saut d'horloge | **corrigé** : la fin d'une coupure purgée devient le plancher de toute collecte (usage compris) |
| Fusion et plafond de la liste des coupures | **corrigé** : fusion des chevauchements, 48 coupures au plus (les plus proches sont réunies : on exclut plus, jamais moins) |
| Quotas désactivés si l'horloge est en retard sur l'appairage | **corrigé** : `CollectionWindows.quotaFloor` / `quotaCountFrom` (comptage local seulement), seul calcul, utilisé par `pump()` et `rebuild()` du LOT 13a (§2.4, T8) |
| Reprise de la diffusion d'un SOS après redémarrage | **corrigé** : temps restant sur les 15 minutes (`SosWindow.resumeAfterReboot`) ; sans accès à la position, l'enfant est prévenu (§1.3 ⁴) |
| Ligne d'état réduite qui rafraîchit le « dernier relevé » | **corrigé** côté console (`latestStatusPerDevice`, `deviceReportBadge` : jamais vert sans relevé complet) |
| Policy `sos_events_update_parent` | **corrigé** : migration 0036 (un SOS clos ne se rouvre pas, son début ne change pas) |
| Propriétaire de l'appareil non retiré | **corrigé**, sur signal autoritaire seulement (§3) |
| Identifiants de notification en double | **corrigé** : la notification « supervision arrêtée » (1003) et la sonnerie (2005) ne remplacent plus celles du filtrage web (1002, 2003) |
| Course dans `preEnrollmentKeysFor` (profil ado) | **non traité** : service d'écoute des notifications, hors périmètre et non reproductible en test JVM |
| Erreur « appareil invalide » à l'appairage non remontée | **non traité** : avant l'appairage, l'appareil n'a aucun lien avec la famille ; l'enfant voit le message d'erreur. Ouvrir un canal d'écriture anonyme serait une nouvelle surface d'attaque |

## 5. Serveur

Migrations `0034` (structure), `0035` (commandes) et
`0036_l13d_sos_guard_device_endings.sql` (SOS, trace de fin d'appareil, RPC
`device_supervision_state`, purge des comptes orphelins) — idempotentes, à appliquer
**avant** d'installer l'APK de ce lot (procédure et vérifications : `SETUP.md`,
« Déploiement du LOT 13d »).

Sans elles, l'app se replie (relève directe des commandes en attente, date limite
vérifiée avec l'horloge du téléphone, accusé « acked » seul, relevé d'état sans les
nouvelles colonnes). Ce repli n'est **pas** un fonctionnement normal pour le parent :
pas de résultat réel des commandes, pas d'état « supervision arrêtée », et le mode
Renforcé n'est jamais rendu quand on retire l'appareil. Ce n'est qu'une transition.

Tests : `supabase/tests/08_commands_test.sql` et `03_rgpd_test.sql` (banc local
`supabase/tests/run.sh`).

## 6. Scénarios à rejouer sur émulateur (LOT 13c) et sur téléphone

1. **Redémarrage, Android 14 et Android 15**, position « pendant l'utilisation »
   seulement : après le boot, sans ouvrir l'app, la notification de supervision est
   là en moins d'une minute, une pause envoyée de la console s'affiche ;
   `adb shell dumpsys activity services fr.controleparental.child` montre
   `specialUse` sans `location`. « Localiser » répond « l'enfant doit ouvrir
   l'application » ; après ouverture de l'app, `location` apparaît et « Localiser »
   fonctionne app refermée. Idem avec la position « toujours autorisée » : `location`
   dès le boot.
2. **Mise à jour de l'app** (`adb install -r`) : le service repart sans ouvrir l'app.
3. **Limite de 6 heures simulée** (Android 15) :
   `adb shell device_config put activity_manager data_sync_fgs_timeout_duration 60000`
   puis attendre 2 minutes : le service **reste** au premier plan (il n'est plus
   `dataSync`). Remettre la valeur par défaut ensuite.
4. **Service tué** : app en arrière-plan, `adb shell am kill fr.controleparental.child`
   → relance par le système ou par la surveillance. Sans exemption de batterie sous
   Android 12+, la notification « La supervision est arrêtée » apparaît et la console
   affiche la bannière ; ouvrir l'app les fait disparaître des deux côtés.
   Remarque : après « Forcer l'arrêt » dans les Paramètres, Android bloque toute
   relance (tâches de fond comprises) jusqu'à l'ouverture manuelle de l'app — aucune
   app ne peut contourner cela ; seul le silence du téléphone le montre au parent.
5. **Commande expirée** : mode avion, envoyer « Faire sonner », attendre 11 minutes,
   couper le mode avion → pas de sonnerie, commande « Expirée » dans la console.
6. **Compte rendu tardif** : exécuter une commande, couper le réseau juste après,
   attendre la date limite, rétablir le réseau → la console passe de « exécution non
   confirmée » à « Exécutée ».
7. **Page restée ouverte** : envoyer une commande, la laisser exécuter, garder la
   console ouverte 20 minutes → jamais « Expirée ».
8. **Pause de 15 minutes hors ligne** : envoyer, vérifier l'écran de pause, passer en
   mode avion → la pause se lève seule au bout de 15 minutes. Variante : changer
   l'heure du téléphone pendant la pause (aucun effet).
9. **Sonnerie** en silencieux, en vibreur, avec une alarme personnelle : le téléphone
   sonne, « Arrêter la sonnerie » l'arrête, arrêt automatique à une minute, volume
   d'alarme rétabli. Pendant un appel : pas de sonnerie (console « appel en cours ») ;
   un appel qui commence arrête la sonnerie. En « Ne pas déranger » silence total, ou
   prioritaires sans les alarmes : pas de son, console « n'a pas sonné ». Processus
   tué pendant la sonnerie : volume rétabli au démarrage suivant.
10. **Verrouillage avec administrateur** : notification « Tes parents ont verrouillé
    l'écran » visible sur l'écran verrouillé, console « Écran verrouillé ». Pendant un
    appel : le verrouillage attend la fin de l'appel. **Sans administrateur** : écran de
    pause, console « simple écran de pause » ; sans administrateur et service arrêté :
    rien n'est posé, console l'explique. Le message écrit avant part séparément.
11. **Retrait de l'administrateur** (aussi en mode avion) : avertissement système,
    notification enfant, console « administrateur retiré » (à la reconnexion).
12. **Position à la demande** avec partage désactivé (bouton désactivé dans la
    console), puis autorisation refusée : la console explique chaque cas.
13. **SOS puis redémarrage** au bout de 5 minutes : la diffusion reprend pour les
    minutes restantes, pas plus ; sans accès à la position, l'enfant est prévenu et la
    console affiche « aucune position reçue depuis … ».
14. **Retrait d'un appareil Renforcé** depuis la console : le téléphone lève toutes
    les restrictions, rend le statut de propriétaire (app désinstallable) et l'enfant
    le lit à l'écran. Couper le réseau du téléphone pendant le retrait puis le rétablir :
    même résultat à la reconnexion ; une simple erreur réseau ne rend rien.
15. **Installation depuis le navigateur** (Android 15) : carte « Un réglage est
    grisé ? » ; débloquer via « Autoriser les paramètres restreints ».
16. **Appli en pause en mode Renforcé** (S18.2 suspension, S18.3 message), Android 14 et 15 : toucher une appli
    bloquée → le dialogue système affiche « C'est une règle de tes parents… » au lieu
    de « contact your IT admin » ; idem en touchant « Date et heure » quand les
    réglages sont verrouillés. Écran système des applis d'administration : le message
    long. Retirer l'appareil depuis la console → plus aucun de ces textes.
