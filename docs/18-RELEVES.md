# 18 — Relevés : fréquence réglable, « Actualiser maintenant », envois immédiats (LOT 17)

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
  sur événement à moins de 10 s (l'événement attend, il n'est pas perdu).
- **« Actualiser maintenant »** : commande `refresh_report` (0059) relevée en ~15 s →
  relevé complet → compte rendu `report_sent` / `report_failed` / `supervision_*`.
- **Règles appliquées en < 15 s**, écran allumé ou non : à chaque relève des commandes, la
  RPC `device_sync_hint` (0058) renvoie la version des règles de l'enfant (incrémentée par
  des déclencheurs sur les tables de règles et de position) et la fréquence des relevés ;
  une version qui change déclenche une synchro des règles et des réglages de position.
  Serveur sans 0058 : comportement d'avant (synchro légère ~1 min, complète ~5 min).
- **Transparence** : « Mes données » montre la fréquence (« Tes parents reçoivent un relevé
  … toutes les 5 minutes ») et l'heure du dernier envoi (`ui/ReportCadenceInfo.kt`).

Garde-fous inchangés : aucune collecte sans notification de supervision visible (sinon,
pour un événement, seul l'état des protections part — ligne réduite) ; coupures et
période d'avant l'appairage exclues ; remontées idempotentes (upsert) — une fréquence
élevée augmente le nombre d'envois, pas le volume stocké.

## 3. Côté console

- Pastille : « Appareil de Léa · relevé il y a 2 min · prochain vers 14:35 », ou « en
  retard (prévu toutes les 15 min) » ; bouton **Actualiser** (suivi du compte rendu).
- Bannière des autorisations : « Installation en cours » (jamais accordée depuis
  l'appairage) distinguée de « Une protection est désactivée » (accordée puis retirée), et
  âge de l'état affiché (« État relevé il y a 47 min … — Actualiser »).

## 4. Migrations

| N° | Contenu |
|---|---|
| 0057 | `report_settings` (1..240 min), RPC `set_report_interval`, RLS ; plancher de `location_settings.periodic_interval_sec` abaissé à 60 s |
| 0058 | `app.child_sync_state` + déclencheurs, RPC `device_sync_hint` |
| 0059 | type de commande `refresh_report` |

Tests : banc SQL `supabase/tests/09_releves_test.sql` ; JVM `ReportCadenceTest`,
`ReportTriggerTest`, `SyncHintTest`, `RefreshCommandTest` ; console
`scripts/check-reports.mjs` ; téléphone virtuel S20.
