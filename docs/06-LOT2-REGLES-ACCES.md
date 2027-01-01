# LOT 2 — Règles d'accès : notes d'implémentation

> Incrément vertical : migrations SQL additives (0007, 0008) + RLS, console parent
> (onglets **Règles** et **Demandes**), moteur d'application Android, écran enfant
> « mes données » enrichi. Respecte la ligne rouge (transparence, pas de furtif,
> urgence 112 jamais bloquée) — voir [`02-CONFORMITE.md`](02-CONFORMITE.md).

## 1. Backend (Supabase)

Migrations **additives** (aucun DROP ; `ALTER POLICY` jamais nécessaire ici car
tout est nouveau) :

- **`0007_l2_access_rules`** : `access_policies` (réglages/enfant : limite
  quotidienne, délai de grâce V6, mode vacances V4, verrou réglages système V5,
  validation d'installation B2, classification d'âge B4), `screen_time_limits`
  (A1, par jour de semaine), `app_rules` (B1/A2/A3/A7, par app ou catégorie),
  `schedules` + `schedule_windows` + `child_schedules` (plannings **réutilisables** :
  horaires A4, Downtime A5, mode École A6). Trigger `app.log_rule_change()` →
  audit de chaque modification (K3, visible par l'enfant).
- **`0008_l2_commands_requests`** : `commands` (A8/H1/V15/V16, ACK enfant encadré
  par `app.commands_guard_child_update()`), `requests` (A9/A10/H3, co-régulation),
  `time_grants` (A10, bonus appliqués aux quotas).
- **`0032_l13a_requests_guard`** (LOT 13a) : trigger `app.requests_guard_child_update()`
  — le compte enfant ne peut plus réécrire une demande (type, contenu, décision) ;
  il peut seulement annuler une demande encore en attente.

**RLS** (100 % des tables) : parent R/W sa famille ; enfant **lit toutes ses
règles** (transparence) ; l'enfant crée/annule ses demandes et **accuse seulement
réception** des commandes (jamais s'auto-approuver ni lever un verrou — garde-fou
trigger). Helpers réutilisés : `app.is_parent_of`, `app.current_child_id`.
`search_path` figé sur les deux nouvelles fonctions. `get_advisors(security)`
après application : **aucun nouveau finding** (seul reste `_l1_write_probe`,
nettoyage L1 côté utilisateur).

## 2. Application Android (moteur d'enforcement)

> Section réécrite au **LOT 13a — Blocage fiable** (décembre 2026). Toute la
> logique vit dans des objets Kotlin **purs**, testés en JVM
> (`app/src/test/.../enforce/`) ; la couche Android ne fait que lire le système et
> afficher.

| Objet | Rôle | Pur |
|---|---|---|
| `ForegroundTracker` | Quelle appli est devant + temps d'usage du jour, à partir des événements d'usage | oui |
| `QuotaUsage` | Ce qui compte dans les limites (exemptés et « toujours autorisés » exclus) | oui |
| `SystemExemptions` | Composants jamais recouverts (deux niveaux) | oui |
| `CallGuard`, `DismissHold` | Jamais d'écran de pause pendant un appel ; retrait immédiat à l'appui sur « Appel d'urgence » | oui |
| `PolicyEngine` | Décision + motif + détails (fin du créneau, plafond, temps restant) | oui |
| `GraceState` | Prolongations « encore X minutes » prises aujourd'hui | oui |
| `RequestLedger`, `RequestAction` | Demandes de l'enfant et leur statut | oui |
| `PauseScreenModel`, `UpcomingWarning` | Contenu de l'écran de pause ; avertissement avant l'échéance | oui |
| `ApprovedApps`, `BlockedIntervals` | Validation des nouvelles applis ; périodes passées devant l'écran de pause | oui |
| `EnforcementManager`, `SystemPackages` | Lecture du système (événements, écran, appel, lanceur) et orchestration | non |
| `BlockOverlay`, `PauseScreenController` | Écran de pause, boutons, notification d'avertissement | non |

### 2.1 Savoir quelle appli est devant (`ForegroundTracker`)

Avant le LOT 13a, chaque passage relisait les 10 dernières secondes d'événements :
sans nouvel événement, plus aucune appli n'était « devant » et l'écran de pause
disparaissait ~10 s après l'ouverture d'une appli bloquée — ou n'apparaissait
jamais si l'enfant y était déjà. Désormais :

- **état conservé** entre deux passages ; lecture **incrémentale** des événements
  depuis la lecture précédente (avec 2 s de recouvrement, les doublons sont
  ignorés) ; **reconstruction** (rejeu sur 24 h, jamais avant l'appairage) au
  démarrage du service et à **tout changement d'heure ou de fuseau** (détecté par
  l'écart heure murale / temps écoulé, sans récepteur) : le temps du jour est
  recalculé à partir des événements, jamais remis à zéro sans rejeu (un
  changement de FUSEAU déplace toutefois le début du jour, voir §2.7) ; à un vrai
  minuit, simple passage de jour (l'écran éteint observé en direct est conservé) ;
- **évaluation chaque seconde** écran allumé ; **aucune lecture écran éteint** ;
- rien n'est recouvert écran éteint ou **verrouillé** (l'appel d'urgence de
  l'écran de verrouillage reste libre) ;
- le temps de la **session en cours** compte tout de suite : une limite atteinte
  en cours d'usage fait apparaître l'écran de pause sans changement d'appli ;
- robustesse : événements triés, événements en retard ignorés s'ils sont plus
  anciens que l'état connu, « pause » perdue sans effet durable, « écran rallumé »
  perdu réparé par la reprise suivante. Un événement manquant fait toujours
  échouer **ouvert** (pas d'écran de pause), jamais l'inverse ;
- le temps passé **devant l'écran de pause** ne compte pas dans les limites
  (sinon un bonus accordé plus tard serait déjà entamé) ; ces périodes sont
  conservées pour survivre à un redémarrage du service, avec un « signe de vie »
  toutes les 30 s : si le processus meurt pendant l'affichage, la période est
  close au dernier signe de vie (le temps qui suit compte à nouveau) ;
- **bouton marche** : un appui long (menu d'extinction) émet `DEVICE_SHUTDOWN`
  sans éteindre le téléphone — ignoré seul ; seul `DEVICE_STARTUP` (vrai
  redémarrage) vide l'état, en close la session au dernier signe de vie. Avant
  Android 10 (pas de ces événements), un redémarrage synthétique est déduit de
  l'heure de démarrage du téléphone : la nuit d'un téléphone éteint depuis une
  appli n'est plus comptée ;
- **heure reculée avant l'appairage** : le temps compte depuis minuit (sinon le
  compteur restait à zéro).

**Écran partagé et fenêtres** (courants sur tablette, Android 10 et plus) : toutes les
applis affichées sont suivies, pas seulement la dernière ouverte.

- Une appli bloquée à côté d'une appli autorisée fait apparaître l'écran de pause, qui la
  nomme ; il couvre tout l'écran, l'enfant revient à l'accueil et rouvre l'appli autorisée seule.
- Le temps de chaque appli compte, mais une heure avec deux applis côte à côte n'est qu'UNE
  heure de la limite du jour (et une heure de chaque catégorie présente).
- **Règle n° 3** : tant que le composeur ou un écran d'urgence occupe une partie de l'écran,
  rien n'est recouvert, quel que soit l'ordre d'ouverture. Conséquence assumée : à côté du
  composeur, une appli bloquée reste visible (son temps compte). Un composeur qui disparaît
  compte encore 5 s : Android peut le relancer en passant à l'écran partagé, et l'écran d'appel met un
  instant à s'ouvrir. Le retour à l'accueil ou l'écran éteint y mettent fin tout de suite.
- « Supervision familiale » à côté d'une appli bloquée : jamais recouverte pendant un SOS, ni
  dans la minute qui suit son ouverture ; ensuite l'écran de pause (qui propose le 112) revient.

Limite connue : **image dans l'image** (une vidéo réduite
en vignette n'est pas recouverte ; l'écran de pause demande toutefois le focus
audio, ce qui met la lecture en pause avant qu'elle ne passe en vignette). Après
un réglage MANUEL de l'heure, le système peut décaler l'historique d'usage déjà
enregistré, pas nos périodes d'écran de pause : elles peuvent être rejouées
décalées de la valeur du saut, ce jour-là.

### 2.2 Ce qui n'est jamais recouvert (`SystemExemptions`)

Deux niveaux, pour ne pas ouvrir de contournement :

1. **Urgence** — rien ne les bloque, pas même une règle explicite :
   - notre appli ; le composeur par défaut, celui du système, la pile télécom et
     l'écran d'appel ;
   - **l'aide d'urgence du système** : écran **SOS** (5 appuis sur le bouton
     marche, appli « Sécurité personnelle »), composeur d'urgence, fiche
     d'urgence — liste fixe (`com.google.android.apps.safetyhub`,
     `com.android.emergency`) en filet de sécurité, plus les gestionnaires
     **système** résolus sur l'appareil (`LAUNCH_EMERGENCY`,
     `EMERGENCY_ASSISTANCE`, `EmergencyDialer.DIAL`, avec leurs `<queries>`) ;
   - **l'écran d'accueil SYSTÈME** (lanceurs livrés avec le téléphone ; l'écran
     d'accueil de secours des Réglages, *FallbackHome*, n'en fait pas partie) ;
   - l'interface système, les boîtes de dialogue du système, l'installateur de
     paquets et le gestionnaire d'autorisations.
   Un paquet ne devient « urgence » que par son nom fixe ou parce qu'une appli
   **système** le déclare (`MATCH_SYSTEM_ONLY`) : une appli installée par l'enfant
   ne peut pas s'y glisser.
2. **Essentiel** — un **lanceur tiers choisi comme écran d'accueil** : exempté des
   limites, horaires et pauses (sinon l'enfant n'aurait plus d'accueil), mais
   soumis à « Bloquer » et à la validation des nouvelles applis (candidat même
   sans icône de lancement), et son temps reste compté et visible du parent ; il
   figure dans l'inventaire envoyé, pour que la console puisse le bloquer. Sans
   cela, installer un navigateur « kiosque » et le choisir comme accueil suffisait
   à tout contourner. C'est l'**écran de pause** qui couvre le lanceur actif (y
   compris en mode Renforcé : Android ne suspend pas l'écran d'accueil par
   défaut). Le bouton « Retour à l'accueil » de l'écran de pause ouvre toujours un
   lanceur **système**.

Les **Réglages ne sont pas exemptés** par le moteur (décision de la revue LOT 13a).
**Mais en mode Standard, Android masque l'écran de pause au-dessus des Réglages**
(protection contre les superpositions, Android 10+). Pendant le coucher, un
horaire ou une limite, l'enfant peut donc encore ouvrir les Réglages, changer
l'heure ou retirer une autorisation. Seul le mode Renforcé l'empêche. Ce temps
n'est pas compté comme « écran de pause affiché » (il compte dans les limites).

Aucun navigateur, magasin d'applis ni messagerie n'est exempté.

**Temps d'écran** : l'accueil système, l'interface système et notre appli ne sont
pas du temps d'écran — ni dans ce qui est envoyé au parent
(`UsageStatsCollector`), ni dans les limites. Les composants exemptés ne
consomment aucun quota. La jauge de la console en est une **approximation** :
elle reprend les exclusions FIXES (`NOT_COUNTED_SYSTEM_PACKAGES`, comparées à
`SystemExemptions.kt` par `check:exemptions`), pas le composeur ni le lanceur
par défaut résolus sur l'appareil ; elle peut compter un peu plus que le
téléphone, jamais moins. **« Toujours autoriser »** : une
appli toujours autorisée (par sa règle ou celle de sa catégorie) **ne consomme
pas** la limite du jour ni celle de sa catégorie — choix cohérent avec « exempt
de tout » ; la console affiche ce temps à part (« hors limite »). Une appli
simplement « Autoriser » échappe aux règles de sa catégorie mais compte dans la
limite du jour.

### 2.3 Appels (`CallGuard`) — règle n° 3

- L'ancienne garde lisait `TelephonyManager.callState`, qui exige
  `READ_PHONE_STATE` depuis Android 12 : elle répondait toujours « pas d'appel ».
  On lit maintenant le **mode audio** (`AudioManager.getMode`, aucune
  autorisation) : sonnerie, appel en cours, filtrage d'appel → **aucun écran de
  pause**, quelle que soit l'appli devant.
- Le mode « communication » (appels par Internet, discussion vocale des jeux) ne
  suspend **pas** l'écran de pause : sinon un jeu bloqué resterait jouable micro
  ouvert. Le 112 passe toujours par la téléphonie.
- Bouton **« Appel d'urgence »** : le composeur s'ouvre et l'écran de pause se
  retire **dans le même geste**. Le bouton ne prend aucun verrou (il n'attend
  jamais la boucle) ; une décision « bloqué » calculée avant l'appui est jetée
  (compteur de génération) ; l'écran de pause ne revient pas pendant 10 s sur
  l'appli qui était recouverte (le temps que le composeur passe devant), mais
  revient aussitôt si l'enfant retourne dans l'appli bloquée.
- Le composeur est **toujours tenté**, quel que soit le libellé. S'il ne s'ouvre
  pas — exception (tablette sans téléphonie, constructeur) ou lancement bloqué
  **sans** exception (l'appli recouverte est toujours devant 3 s après l'appui) —
  l'écran de pause **reste ou revient** avec une consigne qui dépend de ce que
  l'appareil déclare (`DismissHold.failure`, testé) :
  - l'appareil sait appeler : « L'appel ne s'est pas ouvert. Appuie sur Accueil,
    ouvre l'appli Téléphone et compose le 112, ou va voir un adulte. » ;
  - l'appareil ne déclare pas savoir appeler : « Cet appareil ne peut pas
    appeler. Va voir un adulte, ou utilise un téléphone pour appeler le 112. »

  Le libellé « Urgence (112) : que faire ? » n'apparaît que si l'appareil ne déclare
  ni `TelephonyManager.isVoiceCapable` ni `FEATURE_TELEPHONY_CALLING` (les
  téléphones mis à jour d'avant 2024 peuvent manquer de la seconde). Même
  traitement pour « Retour à l'accueil ».
- En cas de doute, on ne recouvre pas.

### 2.4 Décision (`PolicyEngine`)

Ordre : exemptions d'urgence → « Toujours autoriser » (appli, ou **catégorie** si
l'appli n'a pas sa propre règle « Bloquer »/« Limiter ») → blocage de l'appli →
accueil tiers (essentiel : validation des nouvelles applis, sinon exempté) →
pause → plannings (sauf vacances) → blocage de catégorie → validation des
nouvelles applis → limites (appli, catégorie, jour).

- **Bonus** (`time_grants`) : un bonus « pour tout » repousse **toutes** les
  limites du jour (jour, catégories, applis) ; un bonus sur une appli repousse
  toutes les limites qui s'appliquent **à cette appli**. Une demande acceptée
  débloque donc toujours le motif qui bloquait réellement. Les bonus « du jour »
  sont ceux accordés depuis minuit **à l'heure du téléphone** (la console écrit
  aussi le jour local dans `grant_date`).
- **Avertissements** : notification environ 5 minutes puis 1 minute avant
  qu'une limite soit atteinte, avec le temps **réellement** restant (« il te
  reste 3 minutes », jamais le seuil) ; avant un horaire, l'**heure de début**
  (« À 20:30, c'est l'heure de se reposer »).
- **Délai de grâce** (V6) : à l'échéance d'une **limite**, bouton « Encore X
  minutes » — X et le nombre de fois par jour sont ceux réglés par le parent. La
  prolongation vaut pour **cette appli** : elle lève, le temps de la prolongation,
  toutes ses limites atteintes non nulles (appli, catégorie, jour) — jamais celles
  d'une autre appli. Le bouton n'est proposé que si TOUTES les limites atteintes
  sont non nulles ; jamais pour un horaire, un blocage ou une pause. Le téléphone
  ne garde qu'une prolongation à la fois : en prendre une sur une autre appli met
  fin à la précédente.
- **Nouvelles applis** (B2) : seules les applis à icône installées par
  l'utilisateur peuvent être « nouvelles » (jamais le lanceur ni un composant
  système). L'attente est levée par une règle « Autoriser », « Toujours
  autoriser » **ou « Limiter »**, ou par une **validation** du parent (demande
  acceptée, ou bouton « Valider » de la console) qui laisse l'appli soumise à
  toutes les limites. Techniquement, la validation est une ligne `requests`
  (`kind = unblock_app`, `payload.reason = "new_app"`, `status = approved`) ;
  l'appareil ne peut pas se l'accorder (RLS) ni réécrire une demande en attente
  (trigger `app.requests_guard_child_update`, migration **0032**) — testé au banc.
  La console ne propose « Valider » que pour une appli non système, sans règle,
  apparue au moins 15 min après le premier inventaire de CET appareil.
- **Classification d'âge (B4)** : aucune source de classification n'existe sur
  l'appareil ; le réglage a été **retiré de la console** (la colonne
  `max_content_rating` reste, inutilisée) plutôt que de laisser un réglage sans
  effet.

### 2.5 Écran de pause (`BlockOverlay`)

- Motif **en clair** (limite du jour, de catégorie ou d'appli ; appli ou catégorie
  bloquée ; horaire ; coucher ; mode École ; pause demandée par les parents ;
  nouvelle appli en attente), nom de l'appli, **fin du créneau** (« Ça reprend à
  07:00 ») seulement si l'appli sera VRAIMENT libre à ce moment-là (pas si sa
  catégorie est bloquée, si elle attend une validation, ou si une limite est déjà
  épuisée et que le créneau finit le même jour), ou plafond du jour.
- Boutons : « Encore X minutes » (si une prolongation est disponible), la
  **demande adaptée au motif**, « Retour à l'accueil », **« Appel d'urgence
  (112) »** — toujours présent.
- Une demande n'est proposée que si elle peut avoir un effet :

  | Motif | Demande | Effet de l'accord du parent |
  |---|---|---|
  | Limite d'appli ou de catégorie | 15 minutes de plus sur cette appli | bonus sur l'appli |
  | Limite du jour | 15 minutes de plus | bonus pour tout |
  | Nouvelle appli en attente | accord des parents | appli validée, toujours soumise aux limites |
  | Appli ou catégorie bloquée | déblocage | règle « Autoriser » sur l'appli |
  | Horaire, coucher, École, pause | — (aucun bouton) | — |

- Un appui désactive aussitôt le bouton : un double appui n'envoie qu'une demande
  et ne compte qu'une prolongation. Un échec (hors ligne, appel impossible,
  accueil introuvable) s'affiche DANS l'écran de pause (un Toast passerait
  dessous).
- L'enfant voit où en est sa demande : **en attente**, **acceptée**, **refusée**
  (après un refus, la même demande ne peut être refaite qu'un quart d'heure plus
  tard). Tant que l'écran de pause est affiché, les règles sont relues environ
  toutes les 30 s (et aussitôt une demande acceptée) : un bonus ou un déblocage
  agit sans attendre le cycle de 5 minutes.
- Accessibilité : titre annoncé, état de la demande en zone « live », boutons
  ≥ 48 dp, tailles en sp, contenu défilant (paysage, grande police). Fond opaque.
- N'emprisonne pas : la touche Accueil du système reste opérante.

### 2.6 Autres composants

- **`ReinforcedEnforcer`** : en **device owner**, `setPackagesSuspended()` pour les
  blocages statiques + `lockNow()` + restrictions système (date/heure, comptes,
  options dev). `AdminReceiver` (Device Admin) pour le verrouillage.
- **`CommandExecutor`** : applique pause/resume/lock/ring/message, puis acquitte.
- **`SupervisionService`** : une seule notification persistante. Boucle
  **locale** chaque seconde (évaluation + écran de pause, **aucun appel réseau**) ;
  le réseau tourne dans une coroutine **séparée**, jamais relancée tant qu'elle
  tourne (ordonnancement pur et testé : `NetworkCadence`) : commandes, messages
  et réponses aux demandes ~15 s ; synchro **légère** des règles (sans inventaire
  des applis) aussitôt une demande acceptée, ~30 s écran de pause affiché,
  ~1 min écran allumé ; synchro **complète** (inventaire) ~5 min. Chaque synchro,
  légère ou complète, réapplique les suspensions du mode Renforcé (dernier
  inventaire réussi) et le verrou des réglages. Les appels de cette boucle sont
  bornés à 15 s (`Http.syncClient`) ; les autres (SOS, appairage,
  authentification) à 60 s (`Http.client`). Un mauvais réseau ne fige plus
  l'écran de pause. `PolicyCache` chiffré pour une application fiable hors ligne.

### 2.7 Limites du mode Standard (à connaître avant l'essai)

Le mode Standard n'a ni service d'accessibilité (exclu par le projet) ni droits
d'administrateur de l'appareil ; ses limites sont assumées et visibles :

- **Les Réglages masquent l'écran de pause** (voir §2.2) : en mode Standard,
  l'enfant peut les ouvrir pendant une pause, un horaire ou une limite. Ils sont
  soumis par le moteur à la pause, aux horaires et à la limite DU JOUR, mais
  Android n'y affiche pas l'écran de pause.
- **Changer la date ou l'heure** : Android recale l'historique d'usage sur la
  nouvelle horloge, et le temps du jour est recalculé à partir de cet historique.
  - Changer **seulement la date** est **sans effet** sur le temps compté : l'usage
    déjà fait suit l'horloge et reste dans « aujourd'hui ».
  - **Reculer l'heure** fait **sortir du jour l'usage fait plus tôt** : à 10:00,
    régler l'heure sur 02:00 fait passer la veille tout l'usage d'avant 08:00 ; il
    ne compte plus dans les limites du jour tant que l'heure reste fausse.
  - Changer l'heure contourne aussi les **horaires** (coucher, créneaux) :
    l'appareil croit qu'il est une autre heure.
- **Changer de fuseau** déplace le début du jour : la limite du jour peut repartir
  de zéro tant que le fuseau reste faux, et l'usage revient au retour au bon
  fuseau (limite connue, figée par un test).
- Seul le mode **Renforcé** (`DISALLOW_CONFIG_DATE_TIME`) empêche de changer
  l'heure, la date ou le fuseau.
- **Applis qui masquent les fenêtres superposées** : depuis Android 12, une appli
  peut demander `HIDE_OVERLAY_WINDOWS` (prévu contre l'hameçonnage, utilisé par
  certaines applis bancaires ou de paiement). Tant qu'elle est devant, l'écran de
  pause est **masqué par le système** ; il réapparaît dès qu'elle passe en
  arrière-plan. En mode Renforcé, seule une appli bloquée (règle « Bloquer » ou
  catégorie bloquée) est suspendue ; ses limites, horaires et pauses passent par
  l'écran de pause et restent masquables (`HIDE_OVERLAY_WINDOWS`, permission
  accordée sans question) ; pendant le masquage, le temps n'est pas compté.
- **Touches physiques** : l'écran de pause n'est pas focalisable (choix assumé) :
  Retour, volume et clavier ou manette physiques atteignent l'appli sous l'écran
  de pause (sans la voir).
- **Clavier à l'écran** : le clavier à l'écran, s'il était ouvert dans l'appli
  bloquée, reste affiché au-dessus de l'écran de pause et écrit dans l'appli
  cachée. La correction (fenêtre focalisable) viendra dans un lot suivant,
  testée sur émulateur.
- **Image dans l'image** : la vignette n'est pas évaluée (voir §2.1). **Écran partagé** :
  avant Android 10, seule la dernière appli reprise est évaluée.
- **Pendant un appel téléphonique**, aucune appli n'est recouverte (règle n° 3).
- **Retirer une autorisation** (affichage par-dessus, accès à l'usage) arrête
  l'écran de pause : c'est visible du parent (état des autorisations) et de
  l'enfant.

### Modes d'application

| Mode | Blocage apps | Verrou | Fiabilité | Pré-requis |
|------|--------------|--------|-----------|------------|
| **Standard** | Overlay au-dessus de l'app détectée au 1er plan | lockNow via Device Admin (si activé) | contournable (l'enfant peut tuer l'app / retirer l'autorisation) | SYSTEM_ALERT_WINDOW + accès usage |
| **Renforcé** | `setPackagesSuspended` / restrictions | `lockNow` + user restrictions | inviolable | **device owner** (provisioning dédié) |

### Voie Play & permissions (à préparer en L8)

- **SYSTEM_ALERT_WINDOW** : accordé par l'utilisateur (Réglages → « par-dessus les
  autres apps »). Usage « contrôle parental » documenté dans la fiche Play.
- **PACKAGE_USAGE_STATS** : permission spéciale (déjà L1), redirige vers les Réglages.
- **Device Admin / Device Owner** : activation explicite ; **jamais furtif** ;
  supervision visible (notification persistante). Device owner = provisioning QR
  (hors flux grand public standard) → positionné comme option « entreprise/famille
  dédiée ».
- **`AccessibilityService` = DERNIER RECOURS** : non utilisé ici. Google impose un
  formulaire de déclaration spécifique (justification d'usage, politique
  « IsAccessibilityTool ») et le refuse souvent pour le contrôle parental. On
  privilégie **UsageStats + overlay** (Standard) et **device owner** (Renforcé).
  À n'envisager qu'avec déclaration Play dédiée si la détection du 1er plan devient
  insuffisante sur certaines surcouches OEM.
- **`isMonitoringTool=child_monitoring`** : à régler à la publication (anti-stalkerware).

### Livraison des commandes

Le modèle repose sur le **polling** (boucle service ~15 s + repli WorkManager quand
le service ne tourne pas : `SupervisionWatchdog`, toutes les 15 min — repli
réellement livré au **LOT 13d**, voir `docs/15-LOT13-FIABILITE.md`) — il **ne dépend
pas de FCM**. Depuis le LOT 13d, chaque commande a une **date limite appliquée** et un
**résultat rapporté** (envoyée / reçue / exécutée / échec / expirée). L'accélération par **push FCM high-priority**
(Edge Function `dispatch-push`) est rattachée au **LOT 5** (gestion à distance) ;
elle viendra réduire la latence sans changer le contrat des tables `commands`.

## 3. Console parent (React, identité prototype)

- Onglet **Règles** : temps d'écran (limite globale + par jour + préréglages par
  âge V6 + délai de grâce), pause/verrouillage instantané (+ message, sonner),
  mode vacances / verrous système / validation d'install (la classification d'âge
  a été retirée au LOT 13a : aucune source sur l'appareil),
  règles par catégorie, règles par application (avec filtre « nouvelles apps »
  pour B2), plannings réutilisables (fenêtres par jour, Downtime/École/plages).
- Onglet **Demandes** : répondre à l'enfant (voir « Répondre à une demande » ci-dessous),
  historique par période et bonus manuel global ou ciblé. Le même formulaire
  est disponible dans la grille **Règles & pauses**.
- **Retour** dans le bandeau, geste du téléphone et bouton Précédent parcourent
  les mêmes étapes. Par exemple, ouvrir un jour puis une fiche dans Applications
  permet de revenir au jour, puis à sa période. Un changement de carte de règles
  remplace la carte ouverte au même niveau. Une alerte ouvre sa page et signale
  la demande ou l’application correspondante si elle figure dans la liste affichée.
  Les identifiants de famille et d’enfant restent hors de l’adresse et de `history.state`.
  Les détails de navigation restent en mémoire jusqu’au changement
  d’onglet par le menu, d’enfant, de famille ou au rechargement de la console.
- Jauge « limite du jour » : ni les applis toujours autorisées ni les fonctions
  du téléphone (`NOT_COUNTED_SYSTEM_PACKAGES`) ne sont comptées. C'est une
  **approximation** : la jauge reprend les exclusions FIXES de `SystemExemptions`
  (vérifiées par `check:exemptions`) ; elle peut compter un peu plus que le
  téléphone, jamais moins.

Vérifs : `npm run typecheck` + `npm run build` OK.

## 4. Points en attente (non bloquants, côté utilisateur)

- Nettoyages L0/L1 déjà signalés : migration 0003 (drop trigger) non appliquée en
  live, table sonde `public._l1_write_probe` à droper, colonne
  `comm_events.counterparty_label` (désormais null, drop optionnel). À faire via
  `supabase db push` / SQL Editor (les DROP timeout par le MCP).
- Tests multi-OEM (Pixel/Samsung/Xiaomi — Doze) et déclarations Play : **L8**.

## Répondre à une demande (migration 0099)

Le parent choisit sa réponse, dans « Demandes » comme dans « Filtrage » :

| Demande | Réponses possibles |
|---|---|
| Temps en plus, récompense | nombre de minutes (celles demandées sont choisies d'avance), ou refus |
| Application bloquée, site bloqué | « Autoriser aujourd'hui », « Autoriser toujours », ou refus |
| Nouvelle application | approuver (elle reste soumise aux limites), ou refus |

Une raison facultative (200 caractères) est montrée à l'enfant. La réponse lui arrive comme
un message (notification et onglet « Messages »), qu'il y ait une raison ou non.

- **Une seule transaction** : la RPC `request_answer` enregistre la décision, son effet et le
  message. Une demande ne peut plus être « acceptée » sans effet. Elle agit avec les droits du
  parent appelant (`security invoker`) ; un appareil enfant ne peut ni répondre, ni s'accorder
  quoi que ce soit.
- **Aujourd'hui seulement** : une ligne de `time_grants` sans minutes (`allow_package` ou
  `allow_domain`). Aucune règle durable n'est créée ni modifiée. Le téléphone l'applique
  jusqu'à minuit, à son heure, même hors ligne. L'application autorisée reste soumise aux
  horaires et à la limite du jour ; le site passe avant la liste noire et les catégories,
  jamais avant les protections du filtre (résolveurs chiffrés).
- **Retirer** : « Retirer cet accord » dans l'historique (`request_withdraw_today`), ou bloquer
  de nouveau l'application ou le site.
- Une version de l'application enfant antérieure à 0099 ne voit dans un accord du jour qu'un
  bonus de 0 minute : rien ne s'ouvre.

## Limite commune au téléphone et à la tablette (migration 0100)

`access_policies.shared_limit` (vrai par défaut) : le temps de tous les appareils d'un enfant
compte ensemble, pour la limite du jour, celle d'une catégorie et celle d'une application.

- Chaque appareil dépose le temps que SON moteur de règles a compté aujourd'hui et reçoit la
  somme des autres (`usage_share`), toutes les minutes quand il sert. Le calcul reste sur
  l'appareil (`SharedUsage`, `QuotaUsage`).
- **Hors ligne**, l'appareil garde la dernière somme reçue : il ne bloque jamais sur un temps
  supposé, et se remet à jour au retour du réseau. Deux appareils utilisés au même moment
  peuvent donc dépasser la limite d'une minute environ.
- **Minimisation** : que des sommes (pas de session, pas d'horaire), gardées deux jours dans un
  schéma non exposé, effacées avec l'appareil. Rien n'est écrit si l'enfant n'a qu'un appareil
  ou si les parents choisissent une limite par appareil.
- L'enfant le voit sur son accueil : « Tu as déjà utilisé 25 min sur ton autre appareil : ce
  temps compte aussi. » (invariant a).
- **Application réinstallée dans la journée** (migration 0119) : le temps déjà relevé ce jour-là
  par un appareil retiré depuis compte aussi. Le serveur en donne la somme, calculée depuis
  `usage_daily` avec la règle de la console : l'application des parents et celle de l'enfant
  affichent le même temps, et réinstaller ne redonne pas une journée neuve. Le téléphone ne lit
  toujours rien d'avant son appairage (invariant c) et rien de plus n'est gardé. L'enfant le
  lit : « Tu avais déjà utilisé 1 h 24 aujourd'hui, avant la nouvelle installation… ».

## « À table ! » et mode vacances (migration 0101)

- **« À table ! »** (Vue d'ensemble) : `family_pause` crée, en une transaction, une pause minutée
  et un message en grand pour chaque appareil actif de la famille ; un ordre pas encore reçu est
  remplacé. `family_resume` lève la pause partout. Droits du parent appelant, rien de plus que les
  commandes appareil par appareil. SOS et 112 restent accessibles, comme pour toute pause.
- **Mode vacances** : `access_policies.vacation_keep_bedtime` (vrai par défaut) garde les
  plannings « coucher » ; école et plages horaires sont suspendues (`RuleSet.forVacation`).
  L'enfant le lit dans « Mes règles ».
- **Dates scolaires** : la zone (A, B, C) propose les trois prochaines vacances, un appui remplit
  les deux dates. Dates de Service-Public (fiche F31952), à compléter chaque année dans
  `src/lib/schoolHolidays.ts`. La zone reste sur l'appareil du parent.

## Sauvegarde des réglages dans un fichier (migration 0103)

Règles d'accès › « Sauvegarde des réglages ».

- **Enregistrer** : `settings_export(enfant)` rend les réglages ; l'application parent en fait un
  fichier sur l'appareil du parent. Rien n'est gardé sur le serveur. Aucun identifiant dans le fichier.
- **Remettre** : `settings_restore(enfant, réglages)`, tout ou rien, avec les droits du parent et les
  gardes habituelles. Le fichier d'un enfant peut servir à un autre. Un planning partagé avec un autre
  enfant n'est jamais modifié ; un lieu absent du fichier est désactivé, pas effacé ; des vacances
  passées ne reviennent pas.
- **Revenir aux réglages d'avant** : l'état précédent est lu juste avant, et gardé tant que la page
  reste ouverte.
- **Jamais dans le fichier** : localisation, analyse de bien-être, historique complet des sites,
  partage des appels, numéros de téléphone. Un fichier ne peut donc activer aucune collecte.

## Page « Règles d'accès » rangée, une seule limite de temps (27/12/2026)

Demandes du parent du 27/12/2026 (migration 0108, `RulesView.tsx`, `e2e/regles.mjs`) :

- **Page rangée** (mise à jour du 29/12) — Une seule carte ouverte à la fois. Son panneau
  se place sous la rangée sur ordinateur et sous la carte sur téléphone. Le contenu reste
  monté pour garder les saisies en cours.
- **Bonus manuel** dans Demandes ou Règles & pauses — 1 à 1 440 minutes dans la console
  (un jour, le schéma accepte tout entier non négatif). Pour tout, une ligne sans paquet.
  Pour des applications, une ligne par paquet. Une catégorie désigne ses applications
  installées au moment du choix, hors appareils révoqués, sans doublon. Les minutes
  s’ajoutent à chaque limite applicable, sans lever un blocage. Pas de retrait de bonus.
  Le retrait d’un accord de déblocage pour la journée reste disponible dans Demandes.
- **Une seule limite de temps à la fois** : la limite quotidienne OU les limites par jour de la
  semaine, chacune avec son bouton « Enregistrer ». `public.time_limits_save` écrit celle que le
  parent enregistre et met l'autre **en réserve** (`access_policies.limit_set_aside`, jamais lue
  par le téléphone), d'où elle est réaffichée. Le bouton de la limite appliquée est grisé tant que
  ses champs montrent ce qui est enregistré ; l'autre reste actif. Un jour laissé vide n'a pas de
  limite ce jour-là. Un réglage d'avant (les deux limites) continue de s'appliquer comme avant
  tant que le parent n'enregistre rien, et la page le dit. Un repère par âge (semaine et week-end
  différents) s'écrit comme sept limites par jour. Le fichier de réglages emporte la réserve.
- **Pause** : en plus des durées proposées, « Autre durée… » accepte 1 à 1 440 minutes.
- **Nouvelles** est le filtre initial des règles par application. Le texte recherché se
  combine avec le filtre. Les compteurs tiennent compte de la recherche.
- **Plus rien ne se grise pendant un enregistrement** (les écritures se suivent déjà une à une) :
  cocher une case ne désactive plus les listes des autres cartes.
- **« Dernières commandes »** n'est plus dans « Pause & verrouillage » : l'état de la dernière
  commande reste sous chaque bouton, et l'historique (toujours effaçable, LOT 25) est la dernière
  partie repliée de la page.
