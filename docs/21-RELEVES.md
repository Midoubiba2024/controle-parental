# 21 — Relevés : fréquence réglable, « Actualiser maintenant », envois immédiats (LOT 17)

Tickets #40 (spécification) et #37. Un **relevé** regroupe le temps d'écran agrégé, la
liste des applications, les appels (type, date, heure, durée et fin du numéro, si l'enfant a
accepté : [`26-APPELS-ACCORD.md`](26-APPELS-ACCORD.md)) et l'état de l'appareil (`device_status` :
batterie, stockage, autorisations, supervision).

## 1. Ce que choisit le parent

| Réglage | Choix | Défaut | Où |
|---|---|---|---|
| Fréquence des relevés | 1, 5, 15, 30, 45, 60 min ou personnalisé (1 à 240 min) | 15 min | Console → Famille → fiche de l'enfant |
| Position périodique | mêmes choix ; personnalisé 1 à 360 min (60 s à 6 h) | 15 min | Console → Localisation → Partage de position |

Chaque choix affiche sa consommation (faible ≥ 15 min, moyenne 5–14 min, élevée < 5 min) ;
sous 5 min, la position affiche un avertissement batterie. Les bornes sont contrôlées par
le serveur (CHECK + RPC `set_report_interval` + RLS), jamais seulement par la console.

**Jamais soumis à cette fréquence** (décision du parent) : le **SOS** (instantané, position
en direct toutes les ~12 s) et le **canal des commandes** (~15 s : « Faire sonner »,
messages, pause, verrouillage, réponses aux demandes ; ~3 s pour les commandes tant que le
parent est actif dans son application, [`27-DIRECT.md`](27-DIRECT.md) § 11).

## 2. Côté téléphone

- Le relevé est fait par le **service de supervision** (déjà actif avec sa notification
  visible), à la fréquence choisie, dans **sa propre coroutine** : il ne retarde ni l'écran
  de pause, ni les commandes, ni la localisation (`NetworkCadence`, `ReportRunner`).
- `MetricsWorker` (WorkManager, horaire) reste un **filet de secours** : il ne relève que si
  aucun relevé n'est parti depuis la fréquence choisie (service arrêté, tué…).
- **Envoi immédiat** sur événement (`ReportTrigger`) : autorisation accordée ou retirée
  (lecture locale toutes les ~3 s ; accès au temps d'écran accordé → relevé COMPLET, usage
  compris), démarrage de la supervision (redémarrage, appairage), fin de l'appairage, retour
  du réseau, ouverture de l'appli (si le dernier relevé a plus de 2 min). Jamais deux envois
  sur événement à moins de 10 s, et au plus 6 par 10 min — l'octroi de l'accès au temps
  d'écran a son propre plafond (2 par 10 min), démarrage et appairage aucun — (l'événement attend, regroupé
  avec les suivants ; il n'est jamais perdu).
- **« Actualiser maintenant »** : commande `refresh_report` (0059) relevée en ~15 s (~3 s tant
  que le parent est actif dans son application, [`27-DIRECT.md`](27-DIRECT.md) § 11) →
  relevé complet lancé HORS du verrou des commandes (`RefreshTracker` : « Faire sonner »,
  pause, messages passent pendant ce temps) → compte rendu `report_sent` /
  `report_failed` / `supervision_*` dès la fin du relevé.
- **Accusé** (0060, `device_report_ack`) : le téléphone confirme la fréquence qu'il
  applique et chaque relevé réussi ; la console ne dit « appliqué » qu'après cet accusé
  (une appli d'avant le LOT 17 n'accuse rien : « en attente d'application », retard jugé
  sur un relevé horaire).
- **Changement d'heure** pendant que la supervision est visible : Android re-date tout
  l'historique d'usage ; le plancher d'appairage et les coupures sont décalés du même
  écart (`VisibilityGaps.shiftedByClockChange`, défaut S19.1).
- **Fermeture par défaut** : si l'enregistrement de l'état de supervision
  (`observeSupervision`) échoue, `ReportRunner` ne collecte PAS l'usage (résultat
  `FAILED` / `observe_failed`) : sans constat fiable des coupures et des changements
  d'heure, rien ne part plutôt que des données mal bornées.
- **Position** (revue N5) : après chaque synchro des réglages de position, le téléphone
  accuse la cadence qu'il applique réellement (`device_location_ack`, 0061, une fois par
  changement). La console n'affiche la fréquence comme appliquée qu'après cet accusé :
  une appli plus ancienne applique au moins 5 min sans accuser → « en attente ».
- **Règles appliquées en < 15 s**, écran allumé ou non : à chaque relève des commandes, la
  RPC `device_sync_hint` (0058) renvoie la version des règles de l'enfant (incrémentée par
  des déclencheurs sur les tables de règles et de position) et la fréquence des relevés ;
  une version qui change déclenche une synchro des règles et des réglages de position.
  Serveur sans 0058 : comportement d'avant (synchro légère ~1 min, complète ~5 min).
- **Transparence** : onglet « Mes données » (LOT 16), carte « Dernier envoi » : la
  fréquence (« Tes parents reçoivent un relevé environ toutes les 5 minutes »), son
  contenu EXACT (appels cités seulement s'ils sont vraiment partagés), ce qui
  part tout de suite et l'effet de la veille. Le dernier envoi a UNE seule source (`LastUpload`, LOT
  16), écrite par `ReportRunner` quel que soit le chemin (service, tâche de secours,
  « Actualiser maintenant »).
- **Direct** (LOT 30, [`27-DIRECT.md`](27-DIRECT.md)) : tant que la console d'un parent est
  ouverte sur l'enfant, le relevé part environ chaque minute, avec le même contenu et la même
  condition (supervision visible) ; console fermée, retour à la fréquence choisie en 90 s au
  plus. « Chaque minute » ne vaut que téléphone éveillé, supervisé et connecté. L'accusé porte
  toujours la fréquence CHOISIE. `commands.acked_at` est l'heure à laquelle le serveur reçoit le
  compte rendu, pas l'heure du geste.

Garde-fous inchangés : aucune collecte sans notification de supervision visible (sinon,
pour un événement, seul l'état des protections part — ligne réduite) ; coupures et
période d'avant l'appairage exclues. Volume : temps d'écran et inventaire mis à jour sur
place (upsert) ; à la fréquence choisie, une ligne d'état n'est ajoutée que si son
contenu change (batterie par paliers de 5 %, charge, place libre par Go, autorisations,
supervision) ou au plus tard toutes les heures (`StatusDedup`) ; sinon seul l'horodatage
du dernier relevé avance (`device_report_state.last_report_at`). Les relevés sur
événement ajoutent toujours leur ligne.

**Honnêteté** : « jusqu'à chaque minute quand le téléphone est actif ; en veille, Android
peut espacer les envois » — aucun verrou de veille permanent n'est pris.

## 3. Côté console

- Pastille, sur deux lignes : « Appareil de Léa · relevé il y a 2 min », puis « Prochain relevé
  vers 14:35 » ou « Relevé en retard (prévu toutes les 15 min) » ; bouton **Actualiser** dans
  le bandeau fixe du haut, sur toutes les pages (suivi du compte rendu). Console ouverte : voir docs/27-DIRECT.md, § 4.
- Bannière des autorisations : « Installation en cours » (jamais accordée depuis
  l'appairage) distinguée de « Une protection est désactivée » (accordée puis retirée) —
  décidé par le SERVEUR (`device_report_state.granted_*`, tenu depuis l'appairage), pas
  par les lignes lues — et âge de l'état affiché (« État relevé il y a 47 min … »).
- Fiche de l'enfant : « Appliqué sur le téléphone » seulement après l'accusé de l'appareil.
- Localisation, position périodique : « Appliquée sur le téléphone » seulement quand CHAQUE
  appareil actif a accusé la cadence (`applied_location_interval_sec`), sinon « En
  attente d'application sur le téléphone ».

## 4. Migrations

| N° | Contenu |
|---|---|
| 0057 | `report_settings` (1..240 min), RPC `set_report_interval`, RLS ; plancher de `location_settings.periodic_interval_sec` abaissé à 60 s |
| 0058 | `app.child_sync_state` + déclencheurs, RPC `device_sync_hint` |
| 0059 | type de commande `refresh_report` |
| 0060 | `device_report_state` (fréquence appliquée, dernier relevé, autorisations déjà accordées), RPC `device_report_ack` |
| 0061 | **registre d'export RGPD** `app.rgpd_export_parts` (`fn` en **texte**) : `export_child_data` redéfinie une dernière fois (corps de 0051 + parties du registre ; clé en double ou fonction introuvable → erreur explicite) ; parties `report_settings` et `device_report_state` ; index `report_settings.updated_by` et `device_report_state.family_id` ; accusé de cadence de position (`device_report_state.applied_location_interval_sec`, RPC `device_location_ack`) ; politiques du LOT 15 appliquées aux tables du lot |

0057 à 0060 sont installées en production : toute correction SQL du lot va dans 0061.

**Ajouter une rubrique à l'export (lots suivants)** : ne plus redéfinir `export_child_data`.
Écrire `app.export_<clé>(p_child uuid) returns jsonb` (STABLE, SECURITY INVOKER,
`search_path` vide, exécutable par `authenticated`, `'[]'::jsonb` si rien), puis
`insert into app.rgpd_export_parts (key, fn, note) values ('<clé>', 'app.export_<clé>', '…') on conflict (key) do update set fn = excluded.fn, note = excluded.note;`
et ajouter le titre `views.privacy.exportReadable.sections.<clé>` (contrôlé par `npm run test:logic`).

**Le nom de la fonction s'inscrit en TEXTE** (`'app.export_<clé>'`, pas `regproc`) : un
type `regproc` lierait la table à la fonction et bloquerait sa suppression ou son
remplacement par une migration ultérieure. Les lots 18 à 20 gardent donc la forme
d'`insert` ci-dessus telle quelle. Le contrat est vérifié **à l'inscription** par un
déclencheur (`app.rgpd_export_parts_check`) : la fonction `<nom>(uuid)` doit exister
(sinon 42883), être STABLE, SECURITY INVOKER, prendre un seul argument `uuid` et
renvoyer `jsonb` ; une clé déjà produite par le corps de base de l'export (les 38 clés
de 0051) est refusée (23514). À l'export, une fonction disparue depuis lève une erreur
explicite au lieu d'un trou silencieux.

LOT 15 : `set_report_interval` passe par `app.assert_adult()` ; les changements de
fréquence sont journalisés par `app.log_rule_change()` (`report_settings.*`) ; les
tables du lot reçoivent `mfa_required` et `zz_family_consistency`. Conservation : aucune
série datée nouvelle (une ligne par enfant / par appareil, supprimée avec lui).

## 5. Confié au LOT 21 (changement d'heure, S19)

Le LOT 17 corrige l'échec ouvert S19.1 (heure changée pendant que la supervision est
visible : plancher et coupures décalés) et ferme par défaut si le constat échoue. Restent,
non couverts et confiés au LOT 21 :

1. **Heure changée PENDANT une coupure** : `VisibilityGaps.observe` ne mesure l'écart
   d'horloge que lorsque `st.invisibleFrom == 0L` ; un changement survenu pendant que la
   supervision est masquée n'est pas détecté, donc la coupure en cours et le plancher ne
   sont pas décalés.
2. **Changement non observé suivi d'un redémarrage** : la référence
   `elapsedRealtime` ↔ heure murale repart à zéro au démarrage ; un écart survenu
   téléphone éteint, ou entre le dernier constat et l'extinction, est perdu.
3. **Écarts cumulés sous la tolérance** : chaque saut ≤ 2 min est ignoré (dérive
   normale) ; plusieurs petits sauts successifs peuvent s'additionner sans correction.
4. **Compteur de démarrages illisible** (`Settings.Global.BOOT_COUNT` = -1) : le
   redémarrage n'est pas distingué d'une simple reprise, la comparaison d'horloge peut
   alors être faussée.
5. **`observeSupervision` non synchronisé** : le service, la tâche de secours et
   « Actualiser maintenant » peuvent l'appeler en parallèle ; lecture-modification-
   écriture de l'état chiffré sans verrou (dernier écrivain gagnant).
6. **`clockShift` ne diminue jamais** : seule une heure AVANCÉE l'augmente, un recul
   ne le réduit pas ; une heure avancée puis remise à l'heure laisse le plancher trop
   haut (des données légitimes exclues, jamais l'inverse).

S19.1 n'est pas remis dans `defauts-connus.json` : le scénario passe ; ces cas n'ont pas
encore de scénario.

Tests : banc SQL `supabase/tests/09_releves_test.sql` ; JVM `ReportCadenceTest`,
`ReportTriggerTest`, `SyncHintTest`, `RefreshCommandTest` ; console
`scripts/check-reports.mjs` ; téléphone virtuel S21.
