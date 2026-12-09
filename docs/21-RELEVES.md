# 21 — Relevés : fréquence réglable, « Actualiser maintenant », envois immédiats (LOT 17)

Tickets #40 (spécification) et #37. Un **relevé** regroupe le temps d'écran agrégé, la
liste des applications, le journal d'appels (MÉTADONNÉES, si la fonction est activée) et
l'état de l'appareil (`device_status` : batterie, stockage, autorisations, supervision).

## 1. Ce que choisit le parent

| Réglage | Choix | Défaut | Où |
|---|---|---|---|
| Fréquence des relevés | 1, 5, 15, 30, 45, 60 min ou personnalisé (1 à 240 min) | 15 min | Console → Famille → fiche de l'enfant |
| Position périodique | mêmes choix ; personnalisé 1 à 360 min (60 s à 6 h) | 15 min | Console → Sécurité / SOS → Partage de position |

Chaque choix affiche sa consommation (faible ≥ 15 min, moyenne 5–14 min, élevée < 5 min) ;
sous 5 min, la position affiche un avertissement batterie. Les bornes sont contrôlées par
le serveur (CHECK + RPC `set_report_interval` + RLS), jamais seulement par la console.

**Jamais soumis à cette fréquence** (décision du parent) : le **SOS** (instantané, position
en direct toutes les ~12 s) et le **canal des commandes** (~15 s : « Faire sonner »,
messages, pause, verrouillage, réponses aux demandes).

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
- **« Actualiser maintenant »** : commande `refresh_report` (0059) relevée en ~15 s →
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
- **Règles appliquées en < 15 s**, écran allumé ou non : à chaque relève des commandes, la
  RPC `device_sync_hint` (0058) renvoie la version des règles de l'enfant (incrémentée par
  des déclencheurs sur les tables de règles et de position) et la fréquence des relevés ;
  une version qui change déclenche une synchro des règles et des réglages de position.
  Serveur sans 0058 : comportement d'avant (synchro légère ~1 min, complète ~5 min).
- **Transparence** : onglet « Mes données » (LOT 16), carte « Dernier envoi » : la
  fréquence (« Tes parents reçoivent un relevé … toutes les 5 minutes »), ce qui part tout
  de suite et l'effet de la veille. Le dernier envoi a UNE seule source (`LastUpload`, LOT
  16), écrite par `ReportRunner` quel que soit le chemin (service, tâche de secours,
  « Actualiser maintenant »).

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

- Pastille : « Appareil de Léa · relevé il y a 2 min · prochain vers 14:35 », ou « en
  retard (prévu toutes les 15 min) » ; bouton **Actualiser** (suivi du compte rendu).
- Bannière des autorisations : « Installation en cours » (jamais accordée depuis
  l'appairage) distinguée de « Une protection est désactivée » (accordée puis retirée) —
  décidé par le SERVEUR (`device_report_state.granted_*`, tenu depuis l'appairage), pas
  par les lignes lues — et âge de l'état affiché (« État relevé il y a 47 min … »).
- Fiche de l'enfant : « Appliqué sur le téléphone » seulement après l'accusé de l'appareil.

## 4. Migrations

| N° | Contenu |
|---|---|
| 0057 | `report_settings` (1..240 min), RPC `set_report_interval`, RLS ; plancher de `location_settings.periodic_interval_sec` abaissé à 60 s |
| 0058 | `app.child_sync_state` + déclencheurs, RPC `device_sync_hint` |
| 0059 | type de commande `refresh_report` |
| 0060 | `device_report_state` (fréquence appliquée, dernier relevé, autorisations déjà accordées), RPC `device_report_ack` |
| 0061 | **registre d'export RGPD** `app.rgpd_export_parts` : `export_child_data` redéfinie une dernière fois (corps de 0051 + parties du registre ; clé en double → échec) ; parties `report_settings` et `device_report_state` ; politiques du LOT 15 appliquées aux tables du lot |

**Ajouter une rubrique à l'export (lots suivants)** : ne plus redéfinir `export_child_data`.
Écrire `app.export_<clé>(p_child uuid) returns jsonb` (STABLE, SECURITY INVOKER,
`search_path` vide, exécutable par `authenticated`, `'[]'::jsonb` si rien), puis
`insert into app.rgpd_export_parts (key, fn, note) values ('<clé>', 'app.export_<clé>', '…') on conflict (key) do update set fn = excluded.fn, note = excluded.note;`
et ajouter le titre `views.privacy.exportReadable.sections.<clé>` (contrôlé par `npm run test:logic`).

LOT 15 : `set_report_interval` passe par `app.assert_adult()` ; les changements de
fréquence sont journalisés par `app.log_rule_change()` (`report_settings.*`) ; les
tables du lot reçoivent `mfa_required` et `zz_family_consistency`. Conservation : aucune
série datée nouvelle (une ligne par enfant / par appareil, supprimée avec lui).

Tests : banc SQL `supabase/tests/09_releves_test.sql` ; JVM `ReportCadenceTest`,
`ReportTriggerTest`, `SyncHintTest`, `RefreshCommandTest` ; console
`scripts/check-reports.mjs` ; téléphone virtuel S21.
