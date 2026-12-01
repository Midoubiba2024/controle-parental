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
| `systemExempted` | autorisé | aucune | app **propriétaire de l'appareil** (sinon `SecurityException`) | non retenu |
| `location` | autorisé seulement avec la position « toujours autorisée » | aucune | permission de position accordée au démarrage | **ajouté quand c'est possible** |

Pourquoi pas `systemExempted` en mode Renforcé ? Il n'apporte rien de plus que
`specialUse` (ni l'un ni l'autre n'a de limite de durée, et une app propriétaire de
l'appareil a déjà le droit de démarrer un service en arrière-plan quel que soit le
type), mais il ajoute une façon d'échouer (exception si le statut a été retiré).
Un seul type pour les deux modes : moins de cas, mêmes garanties.

`specialUse` demande une justification à l'examen du Play Store ; l'app est
distribuée **hors Play Store** (docs/10), la justification est écrite dans le
manifeste (propriété `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`).

Le type `location` est **ajouté** à `specialUse` seulement quand Android l'accepte :
permission de position accordée **et** (app à l'écran **ou** position « toujours
autorisée »). Les types sont **essayés dans l'ordre** ; le dernier essai
(`specialUse` seul) n'a aucune condition préalable : le service ne tombe jamais à
cause de la localisation. Logique pure : `service/FgsPolicy.kt`, testée par
`FgsPolicyTest`.

### 1.3 Matrice version d'Android × situation

« Démarre » = `startForegroundService` accepté. « Relance auto » = la tâche de
surveillance (ou la relance système `START_STICKY`) peut redémarrer le service sans
que l'enfant ouvre l'app.

| Android (API) | App ouverte | Redémarrage du téléphone | Mise à jour de l'app | Relance auto (service tué) | Type passé à `startForeground` |
|---|---|---|---|---|---|
| 8 – 9 (26–28) | démarre | démarre | démarre | oui | aucun (pas de types) |
| 10 (29) | démarre | démarre | démarre | oui | `location` si permission accordée |
| 11 (30) | démarre | démarre | démarre | oui | `location` si à l'écran ou « toujours » |
| 12 – 13 (31–33) | démarre | démarre | démarre | **seulement avec une exemption** ¹ | idem |
| 14 (34) | démarre | démarre | démarre | **seulement avec une exemption** ¹ | `specialUse` (+ `location` si à l'écran ou « toujours ») |
| 15 (35) | démarre | démarre ² | démarre | **seulement avec une exemption** ¹ ³ | `specialUse` (+ `location` si à l'écran ou « toujours ») |

¹ Exemptions qui comptent pour nous : app **propriétaire de l'appareil** (mode
Renforcé), **batterie « sans restriction »** (nouvelle étape de l'écran des
autorisations), autorisation « superposition ».
² C'est le cas qui échouait avec `dataSync`. Au redémarrage, le type `location` n'est
ajouté que si la position est « toujours autorisée » ; sinon il est ajouté dès que
l'enfant ouvre l'app.
³ Sous Android 15, l'autorisation « superposition » ne compte plus que si une fenêtre
superposée est affichée à cet instant : on ne compte pas dessus. D'où l'étape
« Fonctionnement en arrière-plan » (batterie) dans l'app.

Quand la relance automatique est refusée, **on le dit** (§1.5) au lieu de laisser
croire que la supervision tourne.

### 1.4 Qui relance le service

| Déclencheur | Composant | Fréquence |
|---|---|---|
| Ouverture de l'app | `MainActivity` | à chaque ouverture |
| Redémarrage, mise à jour | `BootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`) | à l'événement |
| Service tué par le système | `START_STICKY` + `SupervisionWatchdog.checkSoon` | ~20 s après |
| Filet | `SupervisionWatchdogWorker` (WorkManager, sans contrainte réseau) | toutes les 15 min |
| Filet | `MetricsWorker` | toutes les heures |

`onTimeout` est implémenté (les deux signatures, Android 14 et 15) : le service
s'arrête proprement dans le délai imposé, l'état « arrêtée par la limite de durée »
est mémorisé et signalé. Avec `specialUse`, Android ne l'appelle pas en pratique.

### 1.5 Quand la supervision ne tourne pas : tout le monde le sait

- **L'enfant** voit une notification : « La supervision est arrêtée — ouvre
  l'application pour la reprendre. En attendant, tes règles ne s'appliquent plus et
  rien n'est partagé. Tes parents sont prévenus. » Toucher la notification ouvre
  l'app, ce qui relance le service.
- **Le parent** voit dans la console la bannière « Supervision arrêtée » et, dans la
  carte « Pause & verrouillage », l'état du téléphone visé. L'état voyage dans
  `device_status.supervision_state` (`active`, `start_refused`, `timed_out`,
  `stopped`) par une **ligne réduite** : des booléens et un code d'état, sans
  batterie ni stockage. Tout changement part tout de suite ; un arrêt qui dure est
  rappelé au plus toutes les 6 heures.

**Invariant conservé** : tant que la notification de supervision n'est pas visible,
`SupervisionService.supervisionVisible()` est faux et **rien n'est collecté ni
analysé** (usage, appels, position, bien-être, journal DNS). La ligne réduite n'est
pas une collecte : elle dit seulement que la protection est arrêtée, et l'enfant en
est informé par la notification ci-dessus.

## 2. Les commandes à distance

### 2.1 Cycle de vie

```
envoyée (pending) ──► reçue (delivered) ──► exécutée (acked)  + résultat
        │                     │         └─► échec (failed)    + raison
        └─────────────────────┴───────────► expirée (expired)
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
  échue **n'est jamais exécutée** ; elle est marquée « expirée ».
- **Le serveur** marque aussi les commandes échues d'un téléphone qui ne se
  reconnecte pas : `app.expire_stale_commands()`, planifiée toutes les 5 minutes si
  `pg_cron` est activé (sinon, une fois dans le SQL Editor :
  `select cron.schedule('expire-stale-commands', '*/5 * * * *', $$select app.expire_stale_commands();$$);`).
- **La console** n'attend pas cette passe : une commande « envoyée » dont la date
  limite est passée est affichée « expirée ».

### 2.3 Résultat rapporté

Le téléphone écrit `status` et `result_code` (code court, jamais de contenu). Le
garde-fou `app.commands_guard_child_update` n'autorise à l'appareil **que ses propres
commandes** et **que** les transitions vers reçue / exécutée / échec / expirée
(« expirée » seulement si la date limite est réellement passée pour le serveur).

| Commande | Résultats possibles (affichés en clair dans la console) |
|---|---|
| Verrouiller | écran verrouillé · **simple écran de pause** (administrateur de l'appareil non activé) · rien affiché (autorisation « superposition » retirée) |
| Pause | écran de pause affiché · pause enregistrée mais supervision arrêtée · rien affiché (superposition retirée) |
| Faire sonner | a sonné · n'a pas sonné (« Ne pas déranger — silence total ») · échec |
| Message | affiché en notification · non affiché (notifications coupées) |
| Localiser | position envoyée · partage désactivé · autorisation refusée · localisation impossible · envoi impossible · supervision non visible / arrêtée |

Si le réseau tombe juste après l'exécution, le téléphone garde le compte rendu en
mémoire (chiffrée) et le renvoie à la relève suivante **sans réexécuter** la commande.

### 2.4 Pause avec durée

Durées proposées : 15, 30, 60 minutes, ou jusqu'à « Reprendre ». La fin est
appliquée **par le téléphone, même hors ligne** (`PauseTimer`) : mesurée en temps
écoulé depuis le démarrage (changer l'heure du téléphone ne change rien), puis en
heure murale après un redémarrage.

**Contrat avec l'écran de pause (LOT 13a)** — `enforce/PolicyCache.kt` :
- `pauseActive: Boolean` — vrai tant que la pause dure (une pause avec durée
  écoulée vaut « terminée ») ;
- `pauseInfo(): PauseInfo(active, untilEpochMs, message)` — fin prévue (null =
  jusqu'à reprise) et **message du parent** (joint à « Pause » / « Verrouiller », ou
  envoyé pendant une pause).

Tant que l'écran de pause n'affiche pas ce message (LOT 13a), il arrive en
**notification** ; le texte de la console dit donc « affiché dans une notification »
et non plus « affiché sur l'écran de l'enfant ».

### 2.5 Faire sonner

Son sur le **flux alarme** (s'entend en silencieux et en vibreur), volume d'alarme
au maximum le temps de la sonnerie puis rétabli, **60 secondes au plus**, notification
« Arrêter la sonnerie » pour l'enfant. Limite connue et affichée : le mode « Ne pas
déranger — silence total » coupe aussi les alarmes.

### 2.6 Repli quand le service ne tourne pas

La documentation du LOT 2 annonçait un repli par WorkManager qui n'existait pas. Il
existe maintenant : la surveillance (§1.4) relève les commandes quand le service est
arrêté. Verrouillage, sonnerie et message s'exécutent ; une pause est enregistrée et
s'affichera à la reprise (le parent le voit) ; **une position n'est jamais envoyée
sans notification de supervision visible** (échec « supervision arrêtée »).

## 3. Administrateur de l'appareil

- L'écran des autorisations de l'app propose l'étape **« Verrouillage de l'écran à
  distance »** (écran système de confirmation, explication claire : seul le
  verrouillage de l'écran est demandé).
- Retirer cette autorisation : Android affiche d'abord notre avertissement (« tes
  parents seront prévenus »), puis l'enfant reçoit une notification et le parent un
  signal (`device_status.perm_device_admin = false`).
- **Désinstallation** : Android ne prévient jamais une app qu'elle est désinstallée,
  elle ne peut donc rien envoyer à ce moment. Deux indices honnêtes : (1) Android
  exige de retirer l'administrateur avant de désinstaller — ce retrait est signalé ;
  (2) le **dernier signal** du téléphone (`devices.last_seen_at`, mis à jour par la
  relève des commandes) : au-delà de 30 minutes de silence, la console l'affiche
  (« éteint, sans réseau, ou application désinstallée »).
- **Propriétaire de l'appareil (mode Renforcé)** : quand le **parent retire
  l'appareil** dans la console, l'app lève toutes les restrictions puis **rend** le
  statut de propriétaire et d'administrateur — elle redevient désinstallable sans
  réinitialisation d'usine. Après une simple perte de session, le statut est conservé
  (un nouvel appairage est attendu ; les restrictions sont déjà levées).

## 4. Suivi de la PR #27

| Point | État |
|---|---|
| Heure modifiée pendant une coupure de la notification | **corrigé** : la coupure garde la plus petite et la plus grande heure observées (`VisibilityGaps`) |
| Coupure purgée par un saut d'horloge | **corrigé** : la fin d'une coupure purgée devient le plancher de toute collecte (usage compris) |
| Fusion et plafond de la liste des coupures | **corrigé** : fusion des chevauchements, 48 coupures au plus (les plus proches sont réunies : on exclut plus, jamais moins) |
| Quotas désactivés si l'horloge est en retard sur l'appairage | **corrigé** : `CollectionWindows.quotaFloor` (comptage local seulement, rien n'est envoyé) |
| Reprise de la diffusion d'un SOS après redémarrage | **corrigé** : temps restant sur les 15 minutes (`SosWindow.resumeAfterReboot`) ; le temps téléphone éteint compte |
| Ligne d'état réduite qui rafraîchit le « dernier relevé » | **corrigé** côté console (`latestStatusPerDevice`) |
| Policy `sos_events_update_parent` | **corrigé** : migration 0036 (un SOS clos ne se rouvre pas, son début ne change pas) |
| Propriétaire de l'appareil non retiré | **corrigé** pour le retrait par le parent (§3) |
| Course dans `preEnrollmentKeysFor` (profil ado) | **non traité** : service d'écoute des notifications, hors périmètre et non reproductible en test JVM |
| Erreur « appareil invalide » à l'appairage non remontée | **non traité** : avant l'appairage, l'appareil n'a aucun lien avec la famille ; l'enfant voit le message d'erreur. Ouvrir un canal d'écriture anonyme serait une nouvelle surface d'attaque |

## 5. Serveur

Migrations `0034` (structure), `0035` (commandes), `0036` (SOS) — idempotentes,
à appliquer **avant** d'installer l'APK de ce lot. Si elles ne le sont pas encore,
l'app se replie : relève directe des commandes en attente (date limite vérifiée avec
l'horloge du téléphone), accusé « acked » seul, relevé d'état sans les nouvelles
colonnes.

Tests : `supabase/tests/04_commands_test.sql` (banc local `supabase/tests/run.sh`).

## 6. Scénarios à rejouer sur émulateur (LOT 13c)

1. **Redémarrage, Android 14 et Android 15**, position « pendant l'utilisation »
   seulement : après le boot, sans ouvrir l'app, la notification de supervision est
   là en moins d'une minute, une pause envoyée de la console s'affiche. Idem avec la
   position « toujours autorisée » (type `location` ajouté :
   `adb shell dumpsys activity services fr.controleparental.child` montre les types).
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
6. **Pause de 15 minutes hors ligne** : envoyer, vérifier l'écran de pause, passer en
   mode avion → la pause se lève seule au bout de 15 minutes. Variante : changer
   l'heure du téléphone pendant la pause (aucun effet).
7. **Sonnerie en silencieux** puis en vibreur : le téléphone sonne, la notification
   « Arrêter la sonnerie » l'arrête, arrêt automatique à 60 s, volume d'alarme
   rétabli. En « Ne pas déranger — silence total » : pas de son, console « n'a pas
   sonné ».
8. **Verrouillage avec administrateur de l'appareil** : écran verrouillé, console
   « Écran verrouillé ». **Sans** : écran de pause, console « simple écran de pause ».
9. **Retrait de l'administrateur** : avertissement système, notification enfant,
   console informée.
10. **Position à la demande** avec partage désactivé, puis autorisation refusée : la
    console explique chaque cas.
11. **SOS puis redémarrage** au bout de 5 minutes : la diffusion reprend pour les
    minutes restantes, pas plus.
