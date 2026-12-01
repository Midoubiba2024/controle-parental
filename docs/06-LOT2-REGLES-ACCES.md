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
  ignorés) ; **amorçage sur 24 h** au démarrage du service (jamais avant
  l'appairage) ;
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
  conservées pour survivre à un redémarrage du service.

Limites connues du modèle « une seule appli devant » : **écran partagé** (seule la
dernière appli reprise est évaluée) et **image dans l'image** (une vidéo réduite
en vignette n'est pas recouverte ; l'écran de pause demande toutefois le focus
audio, ce qui met la lecture en pause avant qu'elle ne passe en vignette). Avant
Android 10, un redémarrage du téléphone n'est pas signalé dans les événements :
la session ouverte au moment de l'extinction peut être surestimée ce jour-là.

### 2.2 Ce qui n'est jamais recouvert (`SystemExemptions`)

Deux niveaux, pour ne pas ouvrir de contournement :

1. **Urgence** — rien ne les bloque, pas même une règle explicite : notre appli ;
   le composeur par défaut, celui du système, la pile télécom et l'écran d'appel ;
   **l'écran d'accueil** (le lanceur *par défaut* et les lanceurs livrés avec le
   système — un lanceur tiers installé mais non choisi comme accueil n'est **pas**
   exempté) ; l'interface système, les boîtes de dialogue du système,
   l'installateur de paquets et le gestionnaire d'autorisations.
2. **Indispensables** — les **Réglages** : exemptés des limites, horaires, pauses
   et de la validation des nouvelles applis (il faut pouvoir redonner une
   autorisation à la supervision), **sauf** règle « Bloquer » explicite du parent.

Aucun navigateur, magasin d'applis ni messagerie n'est exempté. Résolution du
lanceur : `<queries>` « MAIN + HOME » dans le manifeste.

**Temps d'écran** : l'accueil, l'interface système et notre appli ne sont pas du
temps d'écran — ni dans ce qui est envoyé au parent (`UsageStatsCollector`), ni
dans les limites. Les composants exemptés ne consomment aucun quota.
**« Toujours autoriser »** : une appli toujours autorisée (par sa règle ou celle
de sa catégorie) **ne consomme pas** la limite du jour ni celle de sa catégorie —
choix cohérent avec « exempt de tout » ; la console affiche ce temps à part
(« hors limite »). Une appli simplement « Autoriser » échappe aux règles de sa
catégorie mais compte dans la limite du jour.

### 2.3 Appels (`CallGuard`) — règle n° 3

- L'ancienne garde lisait `TelephonyManager.callState`, qui exige
  `READ_PHONE_STATE` depuis Android 12 : elle répondait toujours « pas d'appel ».
  On lit maintenant le **mode audio** (`AudioManager.getMode`, aucune
  autorisation) : sonnerie, appel en cours, filtrage d'appel → **aucun écran de
  pause**, quelle que soit l'appli devant.
- Le mode « communication » (appels par Internet, discussion vocale des jeux) ne
  suspend **pas** l'écran de pause : sinon un jeu bloqué resterait jouable micro
  ouvert. Le 112 passe toujours par la téléphonie.
- Bouton **« Appel d'urgence »** : l'écran de pause se retire **immédiatement** à
  l'appui, puis le composeur s'ouvre ; il ne revient pas pendant 10 s sur l'appli
  qui était recouverte (le temps que le composeur passe devant), mais revient
  aussitôt si l'enfant retourne dans l'appli bloquée.
- En cas de doute, on ne recouvre pas.

### 2.4 Décision (`PolicyEngine`)

Ordre : exemptions d'urgence → « Toujours autoriser » (appli, ou **catégorie** si
l'appli n'a pas sa propre règle « Bloquer »/« Limiter ») → blocage de l'appli →
Réglages → pause → plannings (sauf vacances) → blocage de catégorie → validation
des nouvelles applis → limites (appli, catégorie, jour).

- **Bonus** (`time_grants`) : un bonus « pour tout » repousse **toutes** les
  limites du jour (jour, catégories, applis) ; un bonus sur une appli repousse
  toutes les limites qui s'appliquent **à cette appli**. Une demande acceptée
  débloque donc toujours le motif qui bloquait réellement. Les bonus « du jour »
  sont ceux accordés depuis minuit **à l'heure du téléphone** (la console écrit
  aussi le jour local dans `grant_date`).
- **Délai de grâce** (V6) : notification « il te reste 5 minutes » puis
  « 1 minute » avant une limite (et avant un horaire) ; à l'échéance, bouton
  « Encore X minutes » — X et le nombre de fois par jour sont ceux réglés par le
  parent. Ne s'applique ni aux horaires, ni aux blocages, ni à une limite à zéro.
- **Nouvelles applis** (B2) : seules les applis à icône installées par
  l'utilisateur peuvent être « nouvelles » (jamais le lanceur ni un composant
  système). L'attente est levée par une règle « Autoriser », « Toujours
  autoriser » **ou « Limiter »**, ou par une **validation** du parent (demande
  acceptée, ou bouton « Valider » de la console) qui laisse l'appli soumise à
  toutes les limites. Techniquement, la validation est une ligne `requests`
  (`kind = unblock_app`, `payload.reason = "new_app"`, `status = approved`) :
  aucune migration, et l'appareil ne peut pas se l'accorder (RLS, testé au banc).
- **Classification d'âge (B4)** : aucune source de classification n'existe sur
  l'appareil ; le réglage a été **retiré de la console** (la colonne
  `max_content_rating` reste, inutilisée) plutôt que de laisser un réglage sans
  effet.

### 2.5 Écran de pause (`BlockOverlay`)

- Motif **en clair** (limite du jour, de catégorie ou d'appli ; appli ou catégorie
  bloquée ; horaire ; coucher ; mode École ; pause demandée par les parents ;
  nouvelle appli en attente), nom de l'appli, **fin du créneau** quand elle est
  connue (« Ça reprend à 07:00 ») ou plafond du jour.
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

- L'enfant voit où en est sa demande : **en attente**, **acceptée**, **refusée**
  (après un refus, la même demande ne peut être refaite qu'un quart d'heure plus
  tard). Tant que l'écran de pause est affiché, les règles sont relues toutes les
  15 s : un bonus ou un déblocage agit sans attendre le cycle de 5 minutes.
- Accessibilité : titre annoncé, état de la demande en zone « live », boutons
  ≥ 48 dp, tailles en sp, contenu défilant (paysage, grande police). Fond opaque.
- N'emprisonne pas : la touche Accueil du système reste opérante.

### 2.6 Autres composants

- **`ReinforcedEnforcer`** : en **device owner**, `setPackagesSuspended()` pour les
  blocages statiques + `lockNow()` + restrictions système (date/heure, comptes,
  options dev). `AdminReceiver` (Device Admin) pour le verrouillage.
- **`CommandExecutor`** : applique pause/resume/lock/ring/message, puis acquitte.
- **`SupervisionService`** : boucle unique (une seule notification persistante) —
  évaluation ~1 s, commandes et réponses aux demandes ~15 s, synchro des règles
  ~5 min (1 min écran allumé, 15 s écran de pause affiché). `PolicyCache` chiffré
  pour une application fiable hors ligne.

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

Le modèle repose sur le **polling** (boucle service ~15 s + repli WorkManager sous
Doze) — il **ne dépend pas de FCM**. L'accélération par **push FCM high-priority**
(Edge Function `dispatch-push`) est rattachée au **LOT 5** (gestion à distance) ;
elle viendra réduire la latence sans changer le contrat des tables `commands`.

## 3. Console parent (React, identité prototype)

- Onglet **Règles** : temps d'écran (limite globale + par jour + préréglages par
  âge V6 + délai de grâce), pause/verrouillage instantané (+ message, sonner),
  mode vacances / verrous système / validation d'install (la classification d'âge
  a été retirée au LOT 13a : aucune source sur l'appareil),
  règles par catégorie, règles par application (avec filtre « nouvelles apps »
  pour B2), plannings réutilisables (fenêtres par jour, Downtime/École/plages).
- Onglet **Demandes** : approuver/refuser (crée un `time_grant`, une règle
  `allow`, ou valide simplement une nouvelle appli — LOT 13a), octroi de bonus
  manuel (repousse toutes les limites du jour), historique.

Vérifs : `npm run typecheck` + `npm run build` OK.

## 4. Points en attente (non bloquants, côté utilisateur)

- Nettoyages L0/L1 déjà signalés : migration 0003 (drop trigger) non appliquée en
  live, table sonde `public._l1_write_probe` à droper, colonne
  `comm_events.counterparty_label` (désormais null, drop optionnel). À faire via
  `supabase db push` / SQL Editor (les DROP timeout par le MCP).
- Tests multi-OEM (Pixel/Samsung/Xiaomi — Doze) et déclarations Play : **L8**.
