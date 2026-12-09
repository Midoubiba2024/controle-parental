# LOT 21 — Conformité côté enfant (application Android)

Le LOT 15 a livré côté serveur ce qu'il faut pour que l'**enfant** voie et exerce ses droits
(contrat : [`18-COMPTE-CONFORMITE.md`](18-COMPTE-CONFORMITE.md) §2). Ce lot branche
l'application enfant sur ce contrat, dans l'interface à onglets du LOT 16
([`19-INTERFACE-ENFANT.md`](19-INTERFACE-ENFANT.md)). Une migration : **0080** (`device_status.clock_shift_minutes`, §4).

## 1. Ce que voit l'enfant

| Où | Quoi |
|---|---|
| Juste après l'appairage | **Ton avis sur cette application** : la notice adaptée à l'âge (6-10 ans pour un jeune enfant, 11 ans et plus pour un préado ou un ado), puis « J'ai compris, d'accord » / « Je ne suis pas d'accord » / « Décider plus tard ». Un ado (15 ans et plus) lit que sa réponse compte comme son consentement. |
| « Mes données » → **Tes droits** | Ton avis (réponse actuelle, relire la notice, **changer d'avis**), **Mon journal**, **Mes demandes** ; pastille sur l'onglet tant qu'une réponse est attendue. |
| « Mes données » → **Pour toi** | Notes sur l'âge lues sur le serveur (`child_notices`) : 18 ans qui approchent (avec la date), 15 ans, tranche d'âge changée. |
| Notification « Tes parents ont demandé où tu es » | À chaque demande de position exécutée ; dit si la position est partie ou non (canal dédié « Demandes de position », petite icône `ic_notification`). |
| Écran d'appairage après les 18 ans | « Tu as 18 ans : la supervision est terminée. Tu peux désinstaller l'application. » |

Toutes ces pages s'affichent **sous la barre SOS + 112 épinglée** (ChildApp) : rien ne les
recouvre ; toucher un onglet ou « Retour » les referme. L'écran d'accord **ne bloque jamais**
l'application.

## 2. Décisions

### 2.1 Écran d'accord (§2.1)

- **Textes embarqués = docs/legal.** `res/values/notices_enfant.xml` est **généré** depuis le
  catalogue de la console (`npm run legal:export`, comme `docs/legal/`) : une seule source.
  `NoticeEnfantVersionTest` (JVM, app) compare version ET lignes aux notices
  `docs/legal/notice-enfant-*.md` et à `CHILD_NOTICE_VERSION` ; `test:logic` (console) vérifie que le
  fichier est à jour. Quand un lot change les textes légaux (le LOT 20 monte leur version),
  la CI de l'app échoue tant que l'app n'est pas régénérée — et la nouvelle version, arrivée par
  la mise à jour, fait **reproposer** l'écran.
- **Quand l'écran s'ouvre** : automatiquement une fois par appairage et par version des textes,
  tant que l'enfant ne l'a pas quitté ni répondu ; ensuite il reste accessible dans « Mes
  données » (pastille). Raison : reproposer à chaque ouverture gênerait l'enfant (et les essais
  de bout en bout), sans rien apporter de plus qu'une entrée visible et permanente.
- **Réponse attendue** si l'enfant n'a répondu (accord OU refus) à aucune version égale ou
  postérieure à celle embarquée, d'après le serveur (`GET consents`) ou ce téléphone.
- **Refus** : enregistré tel quel (`p_granted: false`), ne coupe rien ; l'enfant peut changer
  d'avis à tout moment.
- **Empreinte** : SHA-256 du titre et des lignes affichées, envoyée en `p_text_hash`.
- **File hors ligne fiable** (`AssentQueue`, `ComplianceClient.flushAssents`, `AssentSyncWorker`) :
  la réponse est d'abord écrite sur le téléphone, puis envoyée ; sinon WorkManager la rejoue
  dès que le réseau revient (même après un redémarrage). **Sans doublon** : avant chaque envoi,
  la dernière réponse connue du serveur est relue — si elle porte déjà la même décision et la
  même version (réponse perdue après l'écriture), rien n'est renvoyé ; deux appuis identiques
  n'en font qu'un. `too_many_requests` : attente d'une heure, jamais de rafale ;
  `missing_params` : abandon. Mémoire rattachée à l'appairage (jamais héritée).

### 2.2 « Mon journal » (§2.2)

Liste paginée (30 par page, curseur `(created_at, id)`, le plus récent d'abord). Chaque entrée :
un libellé **reformulé pour l'enfant** (« Tes parents ont demandé où tu étais »), l'auteur
(« Par Papa (parent) » ; sans nom : son rôle ; action de l'enfant : « toi » ; sinon
« l'application, automatiquement »), l'heure, et le nom de la règle si le serveur en donne un.
Un libellé par action de la console (`audit.actions`) dans `strings_conformite.xml` ; une action
inconnue a un libellé générique, **jamais le code brut** (`JournalLabelsTest`).

### 2.3 « Mes demandes » (§2.3)

Voir ses données / les effacer, avec un mot facultatif (500 caractères) ; la liste montre l'état
(en attente, faite, refusée, retirée), les dates, le mot de l'enfant et la réponse du parent ;
« Retirer la demande » tant qu'elle est en attente. `already_pending`, `too_many_requests`,
`already_handled`, appareil retiré et réseau sont expliqués simplement.

### 2.4 Notes sur l'âge et 18 ans (§2.4)

`child_notices` : `majority_soon` (date), `age_15`, `profile_changed` (la plus récente de chaque
sorte). Fin à 18 ans : `device_supervision_state` → `{"state":"removed","reason":"parent_removed","cause":"majority"}`.
Le **verdict de retrait reste décidé par `reason` seul** (`DeviceCheck.classify`, inchangé) ;
`cause` est lue à part (`ComplianceModels.majorityCause`) et mémorisée avec le motif du
désenrôlement, **uniquement** pour choisir le message de l'écran d'appairage
(`ComplianceModelsTest.causeMajoriteSeulementPourLeMessage`).

### 2.5 « Mes données » (§2.5)

- `shared_history_retention` et la carte jumelle de la console (`see.retention`) disent la
  même chose : appli désinstallée effacée après 90 jours, demande de temps traitée 180 jours,
  demande sur ses données 1 an après la réponse (0051), journal 2 ans, et à 18 ans plus rien
  n'est recueilli, profil effacé 90 jours plus tard.
- `SharedListsTwinTest` : « Mes données » et `views.overview.transparency.see.*` ont **les mêmes
  lignes dans le même ordre** (lignes propres à l'enfant, déclarées : détail de la carte, journal
  de tous les sites, journal des actions, 18 ans) et **les mêmes durées** de conservation.
- `shared_alerts` : texte du §2.5 (déjà posé par le LOT 16, vérifié par le test).

### 2.6 Demande de position

Notification brève (effacée après 30 min) à chaque commande `locate` **exécutée** (jamais pour
un report transitoire), texte selon le compte rendu (envoyée / partage désactivé / pas pu être
envoyée). Textes mis à jour : console (case « Pouvoir demander sa position »), notices
(6-10 ans : « ton appareil te le dit » ; 11 ans et plus : « une notification te le dit »),
« Mes données » (position à la demande / régulière). **Version légale non montée** : le sens ne
change pas pour le pire (l'enfant est mieux informé, rien de nouveau n'est collecté) ; de même
pour « Bientôt, … » devenu « depuis ton appareil » (accord et demandes). Le LOT 20 monte la
version pour ses propres changements ; l'app suivra par `npm run legal:export`.

### 2.6 bis Version propre aux notices enfant ; appel en cours

- Les notices enfant ont leur **propre version**, `CHILD_NOTICE_VERSION`
  (`apps/parent-web/src/lib/legal.ts`), jamais antérieure à `LEGAL_VERSION` (textes du
  parent, que seul le LOT 20 fait monter). C'est elle qu'embarque l'application, qu'affichent
  `docs/legal/notice-enfant-*.md` et la page Confidentialité pour ces notices, et qu'enregistre
  `child_record_assent` (`p_version`). La monter **redemande l'avis de l'enfant** (§2.1).
- **2026-12-09** (relecture du LOT 18) : une action du parent peut lui laisser deviner qu'un
  appel est en cours — « Faire sonner » pendant un appel (`ring_in_call`), « Verrouiller »
  différé ou impossible (`lock_in_call`). Aucune collecte passive liée aux appels, mais ce que
  le parent peut en déduire est **dit à l'enfant** : notices 6-10 ans et 11 ans et plus,
  « Mes données » (`shared_messages`) et la carte jumelle de la console
  (`views.overview.transparency.see.messages`) — « il ne sonne pas ou il attend la fin de
  l'appel, et tes parents voient que ton téléphone était occupé ; ils ne voient jamais avec qui
  tu parles ni ce que tu dis ». Figé par `NoticeEnfantVersionTest.appelEnCoursDitALEnfant` et
  `test:logic`.
- **Mise à jour automatique (LOT 18, vérifié à sa fusion)** : elle attend aussi la fin d'un
  SOS ou d'un appel (`UpdatePolicy.isBusy`), mais cette attente est remontée au parent comme
  un simple « nouvelle version en attente » (`WAIT_START` ne change pas l'état rapporté),
  indiscernable du délai aléatoire de démarrage : le parent ne peut rien en déduire sur un
  appel. Rien à ajouter aux notices, donc pas de nouvelle version de la notice (qui
  redemanderait l'avis de l'enfant sans raison). L'action du parent « Mise à jour de
  l'application » (`command_update_app`) a son libellé dans « Mon journal ».

### 2.7 Valeurs par défaut et inventaire (invariant c)

- `LocationRepository.Settings.DEFAULT` : position **désactivée** tant qu'aucune lecture du
  serveur n'a réussi (le serveur fournit toujours une ligne explicite).
- Inventaire : `firstInstallTime` antérieur à l'appairage → ramené à l'appairage
  (`CollectionWindows.installedAtSince`, heure murale brute : Android ne re-date pas cette date).

### 2.8 Défaut connu S19.1

Corrigé : voir §4.

## 3. Invariants

- (a) aucune restriction nouvelle ; (b) rien n'est collecté : l'accord, la lecture du journal,
  les demandes sont des actions **déclenchées par l'enfant** (comme le SOS) ; (c) inventaire sans
  date d'avant l'appairage, mémoire de l'accord rattachée à l'appairage ; le 112 n'est jamais
  recouvert (pages sous la barre SOS épinglée).
- Aucun texte en dur : `strings_conformite.xml` (fichier propre au lot) et `notices_enfant.xml`
  (généré).
- Aucune nouvelle autorisation Android.

## 4. Défaut S19.1 (changement d'heure)

**Cause.** Quand l'heure du téléphone change, Android re-date TOUT l'historique d'usage du même
écart (UsageStatsService, seuil 2 s, mesuré en heure murale contre `elapsedRealtime`). L'heure
d'appairage et les coupures restaient en heure murale : après une avance d'heure, de l'usage
d'avant l'appairage ou d'une coupure passait pour de l'usage d'après.

**Correctif** (`data/ClockRebase.kt`, pur) : un ancrage (heure murale, `elapsedRealtime`,
numéro de démarrage, processus) est gardé ; sur le même démarrage, l'écart heure murale ↔ temps
écoulé depuis l'ancrage mesure chaque changement d'heure. Pour l'**usage seulement** (le journal
d'appels et la date d'installation, qu'Android ne re-date pas, gardent l'heure murale brute) :
- borne basse = appairage + décalage **net** depuis l'appairage (exact) ;
- coupures exclues à toutes leurs positions possibles (sans décalage et décalées de chaque
  somme des derniers changements) : on exclut plus, jamais moins ;
- mesures à chaque constat de supervision (boucle, tâche de fond), juste avant de lire l'usage,
  et dès qu'Android annonce un changement (`ClockChangeReceiver`, ACTION_TIME_CHANGED /
  TIMEZONE_CHANGED, diffusions système protégées, sans autorisation, même appli fermée).

Les six cas relevés en revue, chacun prouvé par un test déterministe de `ClockRebaseTest` :

| Cas | Traitement |
|---|---|
| 1. Heure changée **pendant une coupure en cours** | la mesure ne dépend pas des coupures ; la coupure en cours est exclue à toutes ses positions. Test : le défaut se reproduit sans le correctif (+12 min : jeu d'avant l'appairage ; −4 min : jeu de la coupure), plus rien avec. Émulateur : **S19.2** (heure reculée de 3 min pendant une coupure). |
| 2. Changement **non observé puis redémarrage** | à l'extinction propre (ACTION_SHUTDOWN, enregistré par le service de supervision), dernier constat et démarrage « clos ». Démarrage précédent **non clos** (arrêt brutal, appli arrêtée de force, extinction sans diffusion) : on suppose le pire, rien d'antérieur au premier constat du nouveau démarrage n'est plus compté (`worstFloor`). |
| 3. **Petits écarts cumulés** | l'ancrage ne bouge qu'au-delà du seuil d'Android (2 s) : 20 × 100 s comme 20 × 1,5 s sont cumulés (même comportement qu'Android). |
| 4. **Compteur de démarrages illisible** | la mesure reste possible dans le même processus ; autre processus sans compteur : on ne sait pas, on suppose le pire. |
| 5. **Constats simultanés** (boucle, tâche de fond, relevés) | constats de visibilité et mesures de l'heure sous un verrou statique commun (`OBSERVE_LOCK`). |
| 6. **Décalage qui ne redescend jamais** | décalage NET (somme signée) : une heure avancée d'un an puis remise revient à zéro. Décalage net ≥ 5 min : signalé au parent (`device_status.clock_shift_minutes`, migration **0080**), bandeau « L'heure du téléphone a été changée » dans la console (sans contenu ; il disparaît quand l'heure est remise). |

Prix assumé : après un changement d'heure (ou un redémarrage non clos), le temps d'écran de la
période concernée peut être **sous-estimé** ; le parent en est prévenu (cas 6) quand le
décalage est important.

**Preuve.** `ClockRebaseTest` (14 cas) rejoue le défaut de façon déterministe (faux historique
re-daté comme le fait Android, vrais `VisibilityGaps`, `CollectionWindows`, `UsageAggregation`).
Sur émulateur : S19.1 et S19.2 sur Android 14 et 15 ; la ligne S19.1 est retirée de
`e2e/telephone-virtuel/defauts-connus.json`.

**Coordination LOT 17.** Le LOT 17 (#46) décale aussi le plancher d'appairage
(`VisibilityGaps.clockShift`). À l'intégration de `main`, un seul mécanisme est gardé pour
l'usage (pas de double décalage).

## 5. Tests

| Test | Vérifie |
|---|---|
| `ComplianceModelsTest` | erreurs du contrat (`message`), réponse attendue ou non, pas de doublon, empreinte, journal paginé, demandes, notes, `cause` sans effet sur le verdict |
| `AssentQueueTest` | file hors ligne : ordre, double appui, rejeu, `too_many_requests`, persistance |
| `NoticeEnfantVersionTest` | notices embarquées = `docs/legal` (version et lignes) = `LEGAL_VERSION` |
| `JournalLabelsTest` | chaque action de la console a son libellé enfant ; auteur (nom + rôle) |
| `SharedListsTwinTest` | « Mes données » = carte de la console ; mêmes durées |
| `ClockRebaseTest` | défaut S19.1 rejoué de façon déterministe (re-datage d'Android simulé) |
| `InventoryDatesTest`, `LocationDefaultsTest`, `LocateNoticeTest` | inventaire, défaut hors ligne, notification de position |
| `test:logic` (console) | `notices_enfant.xml` à jour |
| Téléphone virtuel **S25** | accord après appairage (refus puis accord en base), notice préado, notification de position, journal, demande d'effacement créée puis retirée, inventaire, message des 18 ans (captures à chaque étape) |

## 6. Points ouverts

- Les alertes du parent lisibles par l'appareil (`parent_alerts_select_child`) ne sont pas
  affichées à l'enfant : rien ne lui est promis à ce sujet (§2.5).
- La notification de fin de supervision (Unenrollment, touché par les LOT 19 et 20) garde son
  texte générique ; seul l'écran d'appairage dit « Tu as 18 ans ».
