# LOT 19 — Message des parents en plein écran (#38) et arrêt de la sonnerie (#39)

Constat (essai réel) : un message du parent n'arrivait que comme une notification
ordinaire (l'enfant pouvait ne pas le voir) ; pendant « Faire sonner », l'arrêt n'était
possible que depuis la notification, que le parent n'a pas trouvée.

Maquettes validées : `docs/maquettes/app-enfant/Message.dc.html` et `Sonnerie.dc.html`
(branche du LOT 16).

## 1. Ce que voit et fait chacun

### Message des parents

| Niveau choisi à l'envoi | Sur le téléphone |
|---|---|
| **Important** (défaut de la console) | Carte **en grand au milieu de l'écran**, son court (≈ 4 s), bouton **« J'ai lu »**, bouton **« Appel d'urgence 112 »** |
| **Normal** | Notification, comme avant (son de notification, respecte le silencieux) |

Une commande sans niveau (console ancienne, essais existants) reste **Normale**.

Affichage d'un message Important (décision pure : `attention/AttentionPolicy.decide`) :

| Situation | Affichage |
|---|---|
| Appel en cours ou qui sonne (112 compris), composeur / écran d'urgence du système au premier plan, écran SOS de l'appli ouvert | **Différé** : rien n'est posé par-dessus ; affiché dès que la situation cesse |
| Écran allumé et déverrouillé, superposition accordée (déjà demandée pour l'écran de pause) | **Superposition** plein écran |
| Écran éteint ou verrouillé, notifications plein écran permises | **Notification plein écran** : l'écran s'allume, la carte s'affiche par-dessus l'écran verrouillé, « J'ai lu » sans déverrouiller |
| Sinon (accès plein écran refusé sous Android 14+, superposition refusée) | **Notification prioritaire** (heads-up) ; la toucher ouvre la carte |
| Notifications coupées et rien d'affichable | Le message attend ; le parent lit « notifications coupées » |

* **Son** : flux ALARME (s'entend en silencieux), jamais pendant un appel, respecte
  « Ne pas déranger » qui coupe les alarmes (réglage jamais modifié), volume du
  téléphone non modifié. **Au plus un son toutes les 5 minutes** (pas de harcèlement
  par sonneries : la carte s'affiche quand même, sans son).
* **Accusé de lecture** : « J'ai lu » → la console affiche « Lu à 18 h 45 » ; avant,
  « Pas encore lu ». L'heure est celle du geste (temps écoulé mesuré sur le téléphone,
  recalé par le serveur), même si le réseau revient plus tard.
* Les messages Importants non lus attendent sur le téléphone (24 h, 5 au plus), un à la
  fois, les plus anciens d'abord ; ils survivent à un redémarrage du processus.

### « Faire sonner »

* Pendant la sonnerie : **grand écran « Arrêter la sonnerie »** (superposition si
  l'écran est allumé et déverrouillé, sinon notification plein écran par-dessus l'écran
  verrouillé : utilisable **sans déverrouiller**), compte à rebours de l'arrêt
  automatique (60 s, inchangé), bouton 112.
* **Boutons physiques** : volume (+ ou −) ou marche/arrêt arrêtent la sonnerie.
* **Console** : bouton **« Arrêter la sonnerie »** tant que le téléphone sonne (nouvelle
  commande `ring_stop`, relevée par le canal existant ~15 s) et état de la sonnerie :
  « sonne », « arrêtée par l'enfant », « arrêtée par vous », « arrêtée seule après
  1 minute », « arrêtée : appel en cours ».
* Inchangé : 60 s au plus, volume d'alarme rétabli dans TOUS les cas d'arrêt, jamais
  pendant un appel, l'écran géant n'est jamais posé par-dessus le composeur d'urgence ou
  l'écran SOS (la notification « Arrêter la sonnerie » reste disponible).

## 2. Serveur (migrations 0065–0066)

* `0065` : valeur `ring_stop` ajoutée au type `app.command_type` (migration séparée : une
  valeur d'énumération ne peut pas servir dans la transaction qui l'ajoute).
* `0066` :
  * `commands.payload.level` ∈ {`normal`, `important`}, seulement pour `message` ;
    `ring_stop` expire en 2 minutes (inutile au-delà d'une sonnerie de 60 s) ;
  * table `public.command_receipts` (une ligne par commande) : `read_at` (message lu),
    `ring_ended_at` + `ring_end_reason` (`child_button`, `child_key`, `parent`, `timeout`,
    `call`, `other`). **Aucune écriture directe** pour les comptes clients ; lecture :
    parents de la famille et l'appareil concerné ;
  * RPC `public.command_receipt(p_command, p_event, p_age_ms, p_reason)` (SECURITY
    DEFINER) : seul **l'appareil destinataire** (non retiré) peut marquer lu SON message
    Important exécuté, ou dire comment SA sonnerie s'est arrêtée ; premier accusé
    conservé (idempotent) ; heure recalée et bornée par le serveur.

## 3. Application enfant (nouveau paquet `attention/`)

Ajouts isolés dans des fichiers nouveaux (LOT 16 possède l'interface principale) :

* `AttentionPolicy` (pur, testé) : niveau, décision d'affichage, report, limite de son,
  file des messages et accusés en attente (JSON), raisons d'arrêt, compte à rebours.
* `AttentionCoordinator` : file des messages Importants, affichage (superposition,
  notification plein écran, repli), passage chaque seconde depuis la boucle du service
  (report / reprise), envoi des accusés (réessayés au cycle réseau suivant).
* `AttentionOverlay`, `AttentionActivity` (`showWhenLocked`, `turnScreenOn`),
  `AttentionViews` (écrans fidèles aux maquettes, textes dans `strings.xml`),
  `MessageChime`.
* `RingController` : session (commande, début), raison d'arrêt, notification plein écran,
  écoute des touches volume / marche-arrêt pendant la sonnerie, accusé de fin.
* Autorisation **`USE_FULL_SCREEN_INTENT`** (approuvée par l'orchestrateur) ajoutée à
  `autorisations-attendues.txt`. Android 14+ : si l'accès spécial n'est pas accordé,
  repli sur la notification prioritaire et guide dans l'appli (carte « Messages en grand
  écran » → Réglages).

## 4. Tests

* JVM : `AttentionPolicyTest`, `RingStopTest`.
* Banc SQL : `supabase/tests/09_l19_messages_sonnerie_test.sql`.
* Téléphone virtuel : scénario `S20` (message Important écran allumé / verrouillé, « J'ai
  lu » → « Lu à » en console, report pendant un appel fictif, écran « Arrêter la
  sonnerie » sans déverrouiller, arrêt depuis la console, touche volume).
