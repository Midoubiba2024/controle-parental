# LOT 14 — Prévenir le parent : centre d'alertes, notifications, état vrai du SOS

> Avant ce lot, le parent n'était prévenu de **rien** en temps réel, et l'application
> de l'enfant affichait « Tes parents sont prévenus » alors qu'aucune alerte ne partait.
> Ce lot livre : un **centre d'alertes** en base, de vraies **notifications Web Push**
> (sans application supplémentaire ni compte externe), une **file d'envoi** qui ne perd
> pas un SOS en silence, et un **état vrai** du SOS affiché à l'enfant.
> Lignes rouges inchangées ([`02-CONFORMITE.md`](02-CONFORMITE.md)) : aucune donnée de
> contenu ; une alerte de bien-être ne porte que **catégorie et gravité** ; une
> notification ne contient **ni position ni détail**.

Sources : migrations `0040`–`0044`, fonction `supabase/functions/push-send`, banc
`supabase/tests/04_alerts_test.sql`, console `apps/parent-web` (`lib/alerts.ts`,
`lib/push.ts`, `lib/sosWatch.ts`, `sw/sw.ts`), app enfant `location/SosDelivery.kt`.

## 1. Vue d'ensemble

```
 événement (SOS, zone, demande…)           app enfant / console
        │ INSERT / UPDATE
        ▼
 déclencheur ──▶ app.alert_raise ──▶ public.parent_alerts   ◀── console (RLS, Realtime)
                      │ (dédoublonnage, limitation)                cloche, page « Alertes »
                      ▼
               app.alert_fanout ──▶ app.push_outbox  (1 ligne par abonnement d'adulte)
                                         │ app.push_dispatch : pg_net, requête signée HMAC
                                         ▼
                              Edge Function push-send  (aucun accès à la base)
                                         │ VAPID + chiffrement aes128gcm
                                         ▼
                              service de push du navigateur ──▶ service worker ──▶ notification
                                         │ réponse {"outcome": …}
                                         ▼
               app.push_collect (lit net._http_response) ──▶ état de livraison,
               reprise, abonnement expiré, sos_events.notified_at
```

**La base est la source de vérité.** Une alerte existe même si aucune notification ne
part ; la console l'affiche en direct. La notification n'est qu'un signal.

## 2. Types d'alerte

| Type | Événement d'origine | Gravité | Dédoublonnage | Page ouverte |
|---|---|---|---|---|
| `sos` | `sos_events` créé par l'enfant | critique | jamais | Sécurité |
| `sos_ended` | SOS clos (par l'enfant ou un parent) — la notification **remplace** celle du SOS (même Topic, même étiquette) | info | par épisode | Sécurité |
| `zone_enter` / `zone_exit` | `geofence_events` (selon `geofence_alerts_enabled` et `notify_enter` / `notify_exit` de la zone) | info | même zone et même sens, 5 min | Localisation |
| `not_arrived` | `app.alerts_scan_arrivals()`, toutes les 5 min : zone avec heure attendue, sans entrée ni position dans la zone depuis 3 h, 10 min après l'heure (0102) ; jamais en vacances ni un jour férié | à regarder | une par zone et par jour | Localisation |
| `request` | `requests` créée par l'enfant (pas par un parent) | info | jamais | Demandes |
| `message` | message de l'enfant à ses parents (`messages`, `sender = child`) — **jamais le texte** | info | même enfant, 5 min | Messages |
| `low_battery` | `safety_alerts` | à regarder | même appareil, 60 min | Sécurité |
| `protection_off` | autorisation retirée (`device_status.perm_*`, sur la **transition**, hors 30 premières minutes après l'appairage), filtre coupé (`filter_status.vpn_active` vrai → faux : coupure, autre VPN, filtrage suspendu par un « DNS privé » strict) ou **contourné** (tunnel actif mais `bypass_reason` renseigné, LOT 13b ; un battement qui répète cet état ne crée rien), filtrage demandé seulement (pas en pause), analyse de bien-être coupée (`safety_status`, hors pause de confidentialité) — **seul l'appareil fait foi** (une écriture d'un parent ne crée rien ; il ne peut d'ailleurs que demander la réactivation du filtre, `0037`) | à regarder | filtre après 90 s, une fois par épisode (0118). Autres protections identiques sur le même appareil, 6 h | Vue d'ensemble |
| `wellbeing` | `safety_signals` — **catégorie et gravité seulement**, préado / ado seulement, analyse activée, hors pause de confidentialité, appareil non retiré | selon la gravité | même enfant, même catégorie **et même gravité**, 30 min (une montée de gravité notifie) | Sécurité ado |
| `new_app` | `app_inventory`, **après la liste de départ**, hors applications système | info | même appareil, 10 min (noms regroupés) | Applications |
| `device_silent` | tâche planifiée : aucun relevé depuis 24 h (`app.push_config.silent_after_hours`) | à regarder | une alerte par épisode de silence | Famille |
| `device_removed` | appareil retiré **sans** action d'un parent | à regarder | par appareil | Famille |

Règles communes (`app.alert_raise`) :
- **fenêtres en heure serveur**, jamais l'heure déclarée par l'appareil, comptées depuis
  la **création** de l'alerte (pas depuis la dernière répétition) : un flux continu
  (messages, signaux de bien-être) crée une nouvelle alerte à chaque fenêtre écoulée,
  au lieu de se fondre pour toujours dans la première ;
- **répétition** (même événement dans la fenêtre) : l'alerte est regroupée (« 2 fois »…)
  et redevient **non lue** pour chaque parent — une alerte n'est lue que si elle l'a été
  **après sa dernière répétition** (cloche et page « Alertes » suivent la même règle ;
  la relire la marque lue de nouveau). Elle est aussi **notifiée de nouveau** : un
  message, à chaque répétition (la notification porte l'étiquette de l'alerte : elle
  **remplace** la précédente sur l'appareil, sans s'empiler) ; les autres types,
  seulement si un parent l'a lue depuis la répétition précédente (sinon sa notification
  est encore là). Jamais le SOS ni sa fin par ce chemin. Au plus 5 notifications d'un
  même type pour un enfant en 10 min par ce chemin. L'état d'envoi affiché (« n
  appareils sur m ») est celui de la **dernière** notification de l'alerte ;
- **notification coupée** : si des appareils de la famille sont abonnés mais que chaque
  parent abonné a coupé ce type d'alerte, la console l'indique (« Pas de notification :
  les parents abonnés ont coupé ce type d'alerte ») ; « Aucun appareil abonné »
  seulement si aucun adulte de la famille n'a d'appareil abonné ;
- **limitation** : plus de 5 alertes du même type pour un enfant en 10 min → créées
  **sans notification** ; plus de 30 → plus créées (l'événement d'origine reste en base) ;
  le **SOS et sa fin sont toujours créés**, et la notification d'un SOS n'est **jamais
  abandonnée** : après 10 SOS de l'enfant réellement notifiés en 10 min (un SOS jamais
  parti ne compte pas), elle est **différée** tant qu'une notification de SOS de cet
  enfant est partie il y a moins d'une minute — environ une par minute ensuite, si bien
  qu'une session d'appareil compromise ne fait pas sonner les parents en continu, et
  qu'un vrai SOS part au plus environ une minute plus tard (`app.sos_release_deferred`,
  appelée par `push_tick` et par la carte SOS de l'enfant ; elle libère dès 45 s pour
  qu'une tâche planifiée chaque minute n'attende pas un passage de plus). Quand
  l'espacement le permet, le SOS différé le plus récent encore ouvert part ; les plus
  anciens sont **couverts** par lui. Un SOS envoyé tout de suite couvre de même les SOS
  différés plus anciens de l'enfant. Un SOS différé déjà vu ou acquitté par un parent ne
  refait pas sonner (couvert). Si le SOS qui couvrait est clos alors qu'un SOS couvert
  est encore ouvert (et qu'aucun autre SOS ouvert de l'enfant n'est notifié), le plus
  récent SOS couvert redevient différé et part : aucun SOS ouvert ne reste sans
  notification. Côté enfant : SOS différé → « envoi en cours » (il partira) ; SOS
  couvert par un plus récent → état inconnu, conseil d'appeler après 45 s ;
- **robustesse du report** : la libération ne fait **jamais attendre** — si le verrou d'un
  enfant est déjà tenu (SOS en cours d'enregistrement, carte SOS de l'enfant), cet enfant
  est repris au passage suivant ; une panne de la libération est consignée et n'arrête
  pas le reste de `push_tick` (testé : verrou tenu par une autre session, panne provoquée) ;
- **fin du SOS** : « SOS terminé » ne part que si le SOS lui-même a été notifié (il
  remplace sa notification, **sans refaire sonner**) ; au-delà de 10 fins **notifiées**
  en 10 min, plus de notification (session compromise qui ouvre puis ferme en masse) ;
  les fins sans notification ne comptent pas, si bien que chaque SOS notifié a son
  « SOS terminé » tant que ce plafond n'est pas atteint ;
- **pause de confidentialité** : jugée sur l'heure du serveur, seule une pause encore
  ouverte compte (une pause « close dans le futur » n'étouffe rien) ;
- **retard** : un événement remonté en retard est créé à sa vraie heure et **notifié**
  comme les autres. Le retard ne se jugerait que sur l'heure du téléphone, qu'un enfant
  pourrait reculer pour étouffer une alerte ; la limitation de rafale évite le flot
  après une longue coupure ;
- un déclencheur **n'échoue jamais** vers l'appelant : l'erreur est consignée dans
  `app.alert_errors` (un SOS s'enregistre même si la file est en panne — testé).

« Liste de départ » d'un appareil : ce qu'il remonte dans les 30 min qui suivent
l'appairage, ou tant qu'il n'a aucune ligne d'inventaire de plus de 15 min.

Le texte complet (nom de la zone, nom de l'application, catégorie de bien-être) ne
s'affiche **que dans la console**, après connexion. La notification, elle, dit seulement
« SOS de Léa », « Léa : arrivée dans une zone », « Léa : alerte de bien-être »…

## 3. Données et accès

| Objet | Rôle | Parent | Appareil enfant |
|---|---|---|---|
| `public.parent_alerts` | centre d'alertes | lecture (sa famille) | **lecture de SES alertes** (transparence) |
| `public.parent_alert_reads` | lu / non lu **par parent** : lue si `read_at >= last_occurred_at` (lue après sa dernière répétition) ; la lecture porte sur ce que le parent a **vu** : la console transmet la dernière occurrence affichée (`alerts_mark_read(p_ids, p_seen_last)`, `alerts_mark_all_read(p_family, p_seen_until)`), si bien qu'une répétition enregistrée entre l'affichage et le clic reste non lue | lecture des siennes ; écriture par RPC | aucun |
| `public.alert_preferences` | notification par type (le SOS ne se coupe pas) ; e-mail pour le SOS seulement | lecture / écriture des siennes | aucun |
| `app.push_subscriptions` | abonnements Web Push | **aucune lecture directe** (RPC `push_*`) | aucun |
| `app.push_config` | secret HMAC, adresse de la fonction, clé **publique** VAPID | aucun | aucun |
| `app.push_outbox` | file d'envoi | aucun | aucun |
| `sos_events.notified_at / seen_at / seen_by / ack_shown_at` | état de prise en charge | lecture ; écriture par RPC | lecture ; **aucune écriture** |

Les tables du schéma `app` ne sont pas exposées par PostgREST, ont la RLS activée sans
policy et aucun privilège client (même modèle que `app.pairing_attempts`).

RPC de la console : `alerts_unread_count`, `alerts_mark_read`, `alerts_mark_all_read`,
`alerts_capabilities`, `push_subscribe`, `push_unsubscribe`, `push_subscriptions_list`,
`push_send_test`, `push_test_status`, `sos_mark_seen`. RPC de l'appareil :
`sos_delivery_state`, `sos_ack_shown`.

**Cycle de vie d'un abonnement** : une adresse que le service de push a déclarée morte
(404 / 410) est désactivée et ne revit **jamais** — `push_subscribe` renvoie
`{"error":"gone"}` (aussi au rafraîchissement du démarrage), sans la réactiver ni la
transférer à un autre compte. Le navigateur se désabonne, se réabonne pour obtenir une
**nouvelle** adresse et l'enregistre ; l'ancienne ligne se retire par
`push_unsubscribe(p_endpoint => …)` (vrai seulement pour un abonnement du compte
courant), sinon la rétention l'efface après 30 jours.

**Garde des SOS** (`app.sos_guard_child_update`) : le corps de `0036` (LOT 13d) **ligne à
ligne**, avec deux seuls changements — SECURITY INVOKER et, en tête, le contournement des
écritures du serveur (`current_user` autre que `authenticated` / `anon`) ; la lecture de
`auth.users` de la règle « compte qui a acquitté supprimé » passe par
`app.auth_user_exists` (un client ne peut pas lire `auth.users`). Pour tout client, parent
compris, l'identité d'un épisode (famille, enfant, appareil, début, création) ne change
pas, un épisode clos reste clos, un épisode acquitté ne redevient pas « actif » ;
l'enfant ne peut que clore. Les écritures du **serveur** (fonctions du lot, tâches
planifiées, suppression d'un compte qui avait acquitté) passent toujours ; une garde qui
refuserait la pose de `notified_at` est consignée sans bloquer la lecture des réponses.

**Mise à jour d'une base existante** : `0040` remet à leur valeur finale les listes
fermées (types d'alerte, raisons sans notification, préférences) même si les tables
existaient déjà (testé en rejouant `0040` sur les listes d'origine).

**Transparence** : l'appareil de l'enfant peut lire les alertes qui le concernent
(jamais celles d'un frère ou d'une sœur). Droits **explicites** (`grant` / `revoke`), sans
dépendre des privilèges par défaut du schéma `public`.

**Points ouverts (lot « conformité »)** :
- **Export RGPD** : `public.export_child_data` (0022) n'inclut pas les alertes. Ce lot
  ne réécrit pas cette fonction (risque d'écraser une version plus récente) et fournit
  `app.alerts_export_child(child_id)` à y brancher : `'parent_alerts', app.alerts_export_child(p_child_id)`.
- **Information de l'enfant** : « Mes données » ne mentionne pas encore les alertes
  envoyées aux parents (notamment « téléphone silencieux », déduit d'une absence de
  relevés). Phrase proposée : « Tes parents reçoivent une alerte quand tu déclenches un
  SOS, arrives dans une zone ou en pars, leur écris, quand ta batterie est presque vide,
  quand une protection est coupée, quand une nouvelle application est installée, ou si
  ton téléphone ne donne plus de nouvelles depuis une journée. » (hors périmètre Android
  de ce lot).
- **docs/12** (rétention) : ajouter les durées du §8 ci-dessous.

## 4. Envoi sans `service_role`

- **Signature.** Chaque requête de la base vers `push-send` porte une signature
  HMAC-SHA256. Le secret partagé est généré **en base** (`app.push_config.hmac_secret`,
  jamais commité) et recopié dans le secret d'environnement `PUSH_HMAC_SECRET` de la
  fonction. Chaîne signée, champs séparés par un saut de ligne — indépendante de la
  sérialisation JSON de pg_net :
  `v1 · ts · id · channel · endpoint · p256dh · auth · ttl · urgency · topic · payload`.
  La fonction vérifie la signature **avant tout**, puis la fraîcheur (`ts` à ± 5 min).
  Le banc SQL rejoue une vraie requête produite par PostgreSQL dans la fonction
  (contrat de signature base ↔ fonction).
- **La fonction n'a aucun accès à la base** et n'utilise aucune clé Supabase.
  `verify_jwt = false` : l'authentification **est** la signature (401 sinon).
- **Liste fermée de services de push** (FCM, `jmt17.google.com` pour Chromium hors
  canal stable, Mozilla, Windows, Apple), vérifiée en base à l'abonnement **et** dans la
  fonction : un client ne peut pas faire appeler une adresse arbitraire.
- **Abonnements** : réservés aux comptes adultes d'une famille. Une adresse déjà connue
  n'est jamais reprise par un autre compte sur sa seule foi : transfert seulement entre
  adultes d'une même famille avec les mêmes clés (navigateur partagé), historique remis à
  zéro. Le destinataire est revérifié à l'envoi (co-parent retiré entre-temps). Au
  démarrage, la console ne fait que **rafraîchir** l'abonnement de ce navigateur : un
  appareil retiré depuis un autre appareil ne se réabonne pas.
- **Fonction d'envoi** : bourrage à 512 octets (la taille ne trahit ni le type ni la
  gravité), délai de 5 s sur l'appel sortant (pg_net abandonne à 8 s), jeton VAPID
  réutilisé par origine moins d'une heure, contrôle de cohérence de la paire VAPID (une
  paire incohérente répond 500 : la base reprend au lieu d'abandonner), 406 (limitation
  Windows) repris, clé d'idempotence sur l'e-mail.
- **Web Push** : chiffrement `aes128gcm` (RFC 8291, vérifié sur le vecteur de l'annexe A)
  et jeton VAPID ES256 (RFC 8292), en API Web standard, sans dépendance.

### Limites de pg_net et parade

pg_net est **asynchrone** : la requête part à la validation de la transaction ; il ne
garantit ni la livraison ni la conservation des réponses (tables non journalisées,
réponses gardées 6 h, délai par défaut court). D'où la **file** `app.push_outbox` :

| État | Sens |
|---|---|
| `pending` | à envoyer, ou à reprendre à `next_attempt_at` |
| `sending` | requête pg_net partie, réponse attendue |
| `sent` | acceptée par le service de push |
| `gone` | abonnement expiré (404 / 410) → abonnement désactivé, visible dans Réglages |
| `failed` | abandon après `max_attempts`, ou refus définitif (400, 401, 403, 413) |
| `expired` | trop ancienne pour être utile |

- Sans réponse au bout de 45 s, sur délai dépassé, sur 406 / 408 / 429 / 5xx, ou si la
  fonction répond autre chose que 200 (signature refusée, fonction absente, paire VAPID
  incohérente) : **reprise** avec délai croissant — SOS : 10 s, 20 s, 40 s, 80 s puis
  toutes les 120 s **jusqu'à péremption (2 h)** ; autres : 30 s, 2 min, 8 min, 30 min,
  5 essais, 12 h au plus.
- `app.push_tick()` (pg_cron, **toutes les 15 s**, ou chaque minute si le serveur
  n'accepte pas les secondes) lit les réponses, périme, renvoie, réinscrit en file
  une alerte dont l'inscription avait échoué et envoie les SOS différés dont
  l'espacement est respecté. Entre deux passages, `sos_delivery_state`
  (appelée toutes les ~4 s par la carte SOS quand elle est à l'écran, toutes les 15 s
  par le service sinon) et `push_test_status` font avancer **leur** envoi.
- Une panne de l'envoi immédiat (pg_net) n'annule pas la file ; serveur non configuré
  ou pg_net absente : les lignes **attendent** dans la file.
- Un SOS clos avant l'envoi de sa notification ne la fait plus partir : seule « SOS
  terminé » part (même Topic : le dernier message remplace l'autre).
- L'état d'une alerte n'est jamais « en cours » pour toujours : désabonnement ou compte
  supprimé pendant l'envoi → « échec ».
- L'état agrégé est **visible** sur chaque alerte (« Notification envoyée (1 appareil
  sur 2) », « La notification n'a pas pu être envoyée », « Aucun appareil abonné »,
  « Pas de notification : les parents abonnés ont coupé ce type d'alerte », « SOS très
  rapprochés : notification différée » — sans délai promis : un SOS différé peut être
  couvert par un plus récent, vu ou pris en charge entre-temps —, « Pas de
  notification : le SOS n'en avait pas eu »). Pour
  une alerte notifiée plusieurs fois (répétition), seule la dernière notification compte.
- `can_notify` (lu par l'enfant) est calculé **après** lecture des réponses, sur les
  seuls envois en cours ou acceptés : si tous les appareils ont expiré ou refusé,
  l'enfant est invité à appeler tout de suite.

Ce que « envoyée » veut dire : le **service de push a accepté** la notification. Aucun
standard ne permet de savoir qu'elle s'est affichée. C'est pourquoi l'enfant lit
« l'alerte est partie », et « tes parents ont vu » seulement après une action réelle.

## 5. Le SOS, de bout en bout

| Étape lue par l'enfant | Condition réelle |
|---|---|
| « On vérifie que ton SOS est bien arrivé… » | aucune lecture réussie encore (envoi en cours, réseau coupé) |
| « SOS enregistré. » | la ligne `sos_events` existe (lue sur le serveur) |
| « L'alerte est partie vers tes parents. » | `notified_at` : au moins une notification **push** acceptée par un service de push (un e-mail ne compte pas) |
| « Tes parents ont vu ton SOS. » | `seen_at` : un parent a fait un **geste réel et abouti** dans la console (toucher ou clic relâché, touche nouvellement enfoncée — pas un simple appui, qui peut commencer un défilement, ni la répétition d'une touche maintenue, ni un clic déclenché par le code) **commencé** au moins **2 s** après l'apparition du bandeau SOS, page au premier plan et bandeau non masqué, ou a répondu — jamais au simple affichage, ni par un appui commencé avant l'apparition, même relâché bien après (le délai repart de zéro quand la page revient au premier plan) |
| « Aide en route. » | `acked_at` : un parent a appuyé sur « Aide en route » (`seen_at` / `seen_by` posés par le serveur : heure serveur, compte qui agit) |
| « Impossible d'envoyer le SOS… » | refus du serveur à l'envoi, ou SOS toujours inconnu du serveur 15 s après l'appui. Le message reste lié au SOS **tenté** : la lecture d'un SOS précédent (de nouveau suivi après un refus) ne l'efface pas, une rotation de l'écran non plus. Un refus **certain** (réponse 4xx reçue) est mémorisé sur le téléphone (identifiant du SOS tenté et heure) : il s'affiche encore après la fermeture de l'écran ou la mort de l'app ; une erreur réseau ou serveur ne l'est pas (le SOS est peut-être créé : il reste suivi, et l'absence après 15 s est constatée de nouveau). Seul un nouvel appui, ou le serveur qui finit par connaître CE SOS (lecture réussie), le retire ; un refus mémorisé expire au plus tard après 2 h et est effacé au désappairage |

- **Conseil d'appeler** un proche ou le 112, avec les boutons d'appel : tout de suite si
  aucun appareil de parent ne peut recevoir l'alerte (aucun abonné, abonnements expirés
  ou refusés) ; après 45 s sans envoi confirmé ; après 2 min
  d'alerte envoyée mais ni vue ni suivie de réponse ; après 45 s d'état illisible. Une
  fois affiché, le conseil **reste** jusqu'à ce qu'un parent ait vu ou répondu, y
  compris après une rotation de l'écran ou un changement de thème (retenu pour CE SOS).
- Le bouton « Appeler le 112 » est **toujours** présent dans la carte SOS, avant,
  pendant et après l'envoi (ouverture du téléphone, jamais d'appel automatique, jamais
  masqué ni retardé). **Appareil sans téléphone** (tablette Wi-Fi) : le bouton reste, et
  la carte le dit d'emblée (« Cet appareil ne peut sûrement pas téléphoner… va tout de
  suite voir un adulte, ou demande-lui son téléphone pour appeler le 112 ») ; si un
  bouton d'appel n'a rien pu ouvrir, la carte l'écrit aussitôt (« Cet appareil ne peut
  pas téléphoner… ») — jamais un bouton qui ne fait rien.
- **« Aide en route » est annoncée à l'enfant par une notification**, même si l'écran
  « Mes données » est fermé, et même au-delà de la fenêtre de diffusion de position
  (15 min) ou après un redémarrage : l'état de SES deux derniers SOS (le courant et le
  précédent, même quand le courant existe) est suivi par la boucle du service (lecture
  seule, aucune position) jusqu'à 2 h. Une notification par SOS, sauf si la carte SOS
  l'a déjà montrée **au premier plan**. Le suivi d'un SOS s'arrête quand il est clos,
  dès que « Aide en route » a été montrée (notification ou carte) ou confirmée, et à
  2 h — y compris quand les lectures échouent : âge du SOS mesuré depuis le démarrage
  en cours, sinon (après un redémarrage) d'après l'heure de déclenchement mémorisée sur
  le téléphone, sinon durée du suivi : jamais de relecture sans fin.
- **Écran éteint** : le service garde le processeur éveillé — wake lock **partiel**
  nommé `controleparental:sos-follow`, pris pour 20 min et renouvelé tant que c'est
  utile, relâché sinon et à l'arrêt de la boucle du service — seulement : pendant la
  diffusion d'un SOS ni clos ni inconnu du serveur (jamais créé) ; pendant le suivi
  d'un SOS déclenché depuis le démarrage en cours, ou dont une lecture réussie a
  confirmé le suivi (jamais pour un ancien SOS d'avant un redémarrage que le téléphone
  n'a pas pu relire), si les notifications de l'app sont autorisées ; et 5 min au plus
  pour une confirmation d'affichage restée à envoyer. L'état est alors relu environ
  toutes les 15 s. **Aucun délai n'est promis** : téléphone hors réseau, service
  arrêté, économie de batterie « Restreinte » ou réglages d'un fabricant peuvent
  retarder la notification.
- **Confirmation au parent (`ack_shown_at`)** seulement si l'enfant a pu **voir** « Aide
  en route » : notification affichée pendant que l'écran principal est **réellement
  allumé** (pas seulement « actif » : pendant un appel, le capteur de proximité éteint
  l'écran), **sans appel ni sonnerie** en cours, **écran déverrouillé**, sans
  économiseur d'écran ni « Ne pas déranger » — au moment où elle est postée, ou plus
  tard si elle est **encore affichée** (vérifié dès que l'écran s'allume ou se
  déverrouille, et à chaque passage de la boucle, ~3 s) ; notification **touchée** (elle
  ouvre l'app : écran allumé et déverrouillé) ; carte SOS lisible au premier plan (écran
  réellement allumé, aucun appel). Notification balayée avant : jamais confirmée par ce
  chemin — la console continue de conseiller d'appeler l'enfant. « Aide en route » est
  lisible aussi sur l'écran verrouillé (texte fixe, sans position ni donnée
  personnelle). L'attente et le signal à envoyer sont **mémorisés sur le téléphone**
  (identifiant du SOS et heure, 2 h au plus, effacés au désappairage) : ni la mort du
  processus ni des notifications coupées ne les perdent. Le signal est réessayé toutes
  les 15 s tant que le serveur ne l'a pas enregistré (2 h au plus) ; une erreur de
  session n'est jamais prise pour « serveur pas à jour ».
- Chaque requête de ce suivi vers la base est **bornée à 8 s** (elles tournent dans la
  boucle qui retire aussi l'écran de blocage) ; après un échec, les autres attendent le
  passage suivant. Un rafraîchissement du jeton de session, quand il est nécessaire
  avant la requête, n'est **pas** couvert par cette borne.
- **Aucune falsification** : un client ne peut ni poser ni modifier `notified_at`,
  `seen_at`, `seen_by`, `ack_shown_at` (garde `app.sos_guard_delivery`).
- **Console ouverte** : bandeau persistant sur toutes les pages tant que le SOS est
  ouvert (prénom de l'enfant, même d'une autre famille du parent), son tant qu'aucun
  parent n'a répondu (le navigateur peut bloquer le son avant le premier geste :
  l'interface le dit, et le premier geste le débloque), titre de l'onglet remplacé. Les
  lecteurs d'écran n'annoncent que l'arrivée d'un SOS ou un changement d'état.
- **Ce que la console dit de « Aide en route »** (bandeau et page Sécurité) : « apparu
  sur l'écran allumé à HH:MM » quand l'app de l'enfant l'a confirmé (`ack_shown_at`,
  posé seulement si son écran était allumé) ; sinon « pas encore confirmé sur l'écran
  allumé… si vous le pouvez, appelez aussi {prénom} », **sans délai promis** (téléphone
  en veille ou hors réseau, SOS plus ancien que les deux derniers de l'appareil, que
  l'app ne suit plus et que la console ne distingue pas). SOS de plus de 2 h
  (`SOS_FOLLOW_MAX_MS` de `lib/sosWatch.ts` = `SosDelivery.FOLLOW_MAX_MS`) : « ce SOS
  date de plus de 2 h : le téléphone ne le suit plus, appelez {prénom} » (âge mesuré
  avec l'horloge de la console, l'app avec celle du serveur : à quelques minutes près
  autour du seuil).

## 6. Console

- **Cloche** dans l'en-tête et entrée « Alertes » : compteur d'alertes non lues.
- **Page « Alertes »** : lu / non lu par parent, filtres (état, type, enfant), lien vers
  la page concernée, état d'envoi, mise à jour en direct (Realtime ; relecture chaque
  minute et au retour au premier plan en repli).
- **Page « Réglages »** (LOT 32) : six parties fermées à l'arrivée (« Alertes et
  notifications », « Être prévenu d'un SOS », « Telegram (gratuit) », « Apparence », « Mon
  compte et sécurité », « À propos ») ; en ouvrir une referme l'autre. Une partie montre ses
  **lignes d'état** (« SMS gratuit Free : actif sur 2 numéros », « Telegram : non relié »…)
  et toutes les alertes à traiter : clé refusée, numéro à vérifier, abonnement expiré,
  textes à accepter… Un état qui n'a pas pu être lu s'affiche « état non lu », jamais
  « actif » ni « non relié ». Règles : `src/lib/reglagesEtat.ts`. La partie ouverte le
  reste tant que l'onglet n'est pas fermé (`sessionStorage`, clé `cp.settings.open`).
  « À propos » porte aussi la **place utilisée sur le serveur** (jauge de la base, 0111) :
  une ligne dans son en-tête dès 70 % de la limite, une alerte dès 85 %
  (`docs/12-RETENTION-RGPD.md` §6).
- **Réglages → « Alertes et notifications »** : « Recevoir les alertes sur
  cet appareil », « Envoyer une notification d'essai », appareils abonnés et retrait,
  notification par type, e-mail du SOS seulement si le serveur sait l'envoyer.
- **Abonnement expiré** (le service de push a répondu 404 / 410 : `push_subscribe`
  répond `{"error":"gone"}`, rafraîchissement compris, ou — serveur antérieur — renvoie
  la ligne avec `disabled: true`) : l'adresse est morte, la réenregistrer ne servirait à
  rien. La console retire la ligne morte de ce compte (`push_unsubscribe`), désabonne le
  navigateur, lui demande une **nouvelle** adresse et l'enregistre : au démarrage
  (seulement pour un abonnement de ce compte), sur « Recevoir les alertes » (y compris
  quand la liste montre cet appareil « expiré ») et quand une notification d'essai est
  refusée (« il vient d'être renouvelé », puis nouvel essai possible). **Une seule
  tentative par action** : une nouvelle adresse refusée à son tour n'est pas relancée,
  la page le dit et propose « Recevoir les alertes ». Les opérations sur l'abonnement
  passent une par une, y compris entre onglets (verrou Web Locks `cp-push-subscription`,
  file propre à l'onglet si le navigateur ne l'a pas).
- **iPhone / iPad** : Web Push n'existe que pour une console **installée sur l'écran
  d'accueil** (iOS 16.4 ou plus récent). Dans Safari, la page explique comment
  l'installer, sans proposer de bouton qui échouerait.
- **Service worker** (`sw.js`) : notifications uniquement, aucun cache hors ligne.
  Textes tirés du catalogue i18n (section `push`), injectés à la construction.
- **Déconnexion volontaire** : si cet appareil reçoit les alertes de ce compte (ou si on
  ne peut pas le vérifier), confirmation « Cet appareil ne recevra plus les alertes, SOS
  compris » ; l'abonnement est alors retiré, côté serveur puis navigateur.
  `push_unsubscribe` renvoie `false` pour l'abonnement d'un **autre** parent sur un
  navigateur partagé : le navigateur le garde. Serveur injoignable (hors ligne) : le
  propriétaire noté sur ce navigateur à chaque enregistrement réussi (`cp.push.owner` :
  empreinte de l'adresse → compte) décide — un autre compte → le navigateur garde
  l'abonnement ; ce compte, ou propriétaire inconnu → désabonné quand même.
- **Rappel après la connexion** : notifications autorisées, mais aucun abonnement de ce
  compte sur cet appareil → une ligne discrète avec un lien vers Réglages. Aucun
  abonnement automatique. Pas de rappel quand l'abonnement du navigateur est celui d'un
  **autre** parent (« Recevoir les alertes » le lui retirerait sans le prévenir), ni pour
  un résultat arrivé pendant que Réglages est ouvert, ni après un abonnement ; il
  disparaît dès que Réglages est ouvert. « Plus tard » le masque **30 jours** pour ce
  compte sur ce navigateur.

## 7. E-mail du SOS (prévu, inactif)

Aucun fournisseur n'est configuré : `app.push_config.email_enabled = false`, la console
indique « pas disponible » et n'offre aucune case. Activation : secrets `EMAIL_PROVIDER=resend`,
`EMAIL_API_KEY`, `EMAIL_FROM` (expéditeur vérifié), `CONSOLE_URL`, `EMERGENCY_NUMBER`
(numéro d'urgence cité ; 112 s'il est absent ou invalide) sur la fonction, puis
`select app.push_configure('<adresse>', '<clé publique>', true);`. L'e-mail ne part que
pour un SOS, vers un parent qui l'a demandé ; texte minimal, sans position ; au plus
3 e-mails en 10 minutes par parent pour des SOS **encore ouverts** d'un même enfant
(seuls comptent ceux qui partent ou sont partis : un e-mail périmé n'a prévenu
personne, et un SOS clos par erreur ne retient pas l'e-mail d'un vrai SOS). Si
l'e-mail est le seul canal et qu'il est plafonné, l'alerte l'indique (« trop
rapprochées »), jamais « aucun appareil ».

**Avant activation (textes)** : les textes de l'e-mail ne sont **pas encore** dans le
catalogue i18n du projet ([`13-I18N.md`](13-I18N.md)). Ils sont dans un catalogue minimal
et provisoire, `EMAIL_CATALOG`, en tête de `supabase/functions/push-send/core.ts`
(français seulement, vérifiés mot pour mot par `core.test.ts`). Avant d'activer
l'e-mail, les faire passer au catalogue i18n et prévoir la langue du parent (elle n'est
pas transmise à la fonction aujourd'hui). D'ici là, ne les modifier que dans
`EMAIL_CATALOG`.

**Avant activation (RGPD)** : le prénom de l'enfant et l'adresse e-mail du parent
partent alors chez un **nouveau sous-traitant** (Resend). L'inscrire au registre des
traitements et à l'AIPD, et vérifier le contrat de sous-traitance (docs/02 §3, §4.9).

## 8. Rétention

| Donnée | Durée |
|---|---|
| `parent_alerts` | 90 jours (SOS et fin de SOS : 365 jours, comme `sos_events`) |
| `app.push_outbox` | 7 jours |
| abonnements expirés | 30 jours après désactivation |
| `app.alert_errors` | 30 jours |
| `cron.job_run_details` (historique de pg_cron, **toutes tâches**) | 7 jours |

Purge : `app.run_alert_retention()` (pg_cron, chaque nuit). L'effacement d'un enfant,
d'une famille ou d'un compte parent supprime alertes, envois et abonnements en cascade.
À reporter dans [`12-RETENTION-RGPD.md`](12-RETENTION-RGPD.md) par le lot « conformité ».

## 9. Mise en service (projet hébergé), dans l'ordre

État constaté le 1er décembre 2026 (lecture seule) : `pg_cron` 1.6.4 **installée**,
`pg_net` 0.20.4 **disponible mais non installée**, `pgcrypto` dans `extensions`.

1. **Extension pg_net** : Dashboard → Database → Extensions → `pg_net` (la migration
   `0042` tente de l'activer et continue si le rôle ne le permet pas).
2. **Migrations** `0040` → `0044`, dans l'ordre. `0044` planifie les trois tâches pg_cron
   (`alerts-push-tick` toutes les 15 s, `alerts-silent-devices`, `alerts-retention`).
   Vérifier : `select jobname, schedule from cron.job where jobname like 'alerts-%';`
   (`15 seconds` attendu sur Postgres 17).
   **Toutes les migrations s'appliquent dans l'ordre NUMÉRIQUE**, y compris celles du
   LOT 13d (`0034`–`0036`), qui passent **avant** `0040`. `0036` et `0043` redéfinissent
   la même garde des SOS (`app.sos_guard_child_update`) ; seule celle de `0043` (garde
   unifiée, SECURITY INVOKER) laisse passer les écritures du serveur. Si `0034`–`0036`
   ont été appliquées **après** `0043` (déploiement hors ordre), la garde de `0036`
   (SECURITY DEFINER) la remplace : la pose de `notified_at` et « Aide en route affichée »
   (`sos_ack_shown`) échouent alors sur un SOS acquitté. Dans ce cas, **rejouer `0043`**
   (idempotente). Contrôle (SQL Editor), `false` attendu :
   `select prosecdef from pg_proc where oid = 'app.sos_guard_child_update()'::regprocedure;`
   De même, si `0037` (LOT 13b, état « contourné » du filtre) a été appliquée **après**
   `0041`, **rejouer `0041`** (idempotente) : sans cela, l'alerte « filtre contourné »
   ne se déclenche pas (le déclencheur ne surveille alors que `vpn_active`).
   **Après tout rejeu de 0041, rejouer 0118 en dernier** si le lot E-a est installé.
   Vérifier que `pg_cron` est actif et que la tâche `alerts-filter` appelle
   `select app.alerts_scan_filter();` toutes les 30 secondes. Sans cette extension,
   programmer le même appel sur le serveur. Le délai de 90 secondes commence à
   la réception de la coupure. La tâche envoie donc l’alerte entre 90 et 120 secondes
   si la coupure se prolonge. L’historique utilise les heures du téléphone lorsqu’elles
   sont cohérentes, sinon les heures de réception. Un retour ultérieur met à jour la même alerte,
   sans nouvel envoi. Le SOS et les autres protections gardent leurs propres règles.
3. **Clés VAPID** (une seule fois) : `node supabase/functions/push-send/gen-vapid.mjs`.
   La clé **privée** ne va que dans le secret de la fonction — jamais dans le dépôt, un
   ticket ou une conversation. Ne **pas** relancer le script pour « retrouver » la clé
   publique : il crée une nouvelle paire (la fonction détecte une paire incohérente et
   répond 500, les envois sont repris jusqu'à correction).
4. **Secrets de la fonction** (Dashboard → Edge Functions → Secrets, ou `supabase secrets set`) :
   - `PUSH_HMAC_SECRET` = résultat de `select hmac_secret from app.push_config;` (SQL Editor) ;
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` ;
   - `VAPID_SUBJECT` = `mailto:` d'une adresse de contact du responsable.
5. **Déployer** `push-send` avec `verify_jwt = false` :
   `supabase functions deploy push-send --no-verify-jwt --project-ref <ref>`.
6. **Configurer la base** (SQL Editor) :
   `select app.push_configure('https://<ref>.supabase.co/functions/v1/push-send', '<clé publique VAPID>');`
   → `{"ready": true}`.
7. **Retirer `dispatch-push`** (dernier usage de `service_role`) :
   `supabase functions delete dispatch-push --project-ref <ref>`, et supprimer les
   secrets `FCM_*` s'ils existent.
8. **Realtime** : vérifier que `parent_alerts` est dans la publication `supabase_realtime`.
9. **Recette** (un téléphone parent, un téléphone enfant) :
   - console installée → Réglages → « Alertes et notifications » → activer → notification
     d'essai reçue ;
   - SOS sur le téléphone de l'enfant → notification « SOS de … » ; l'enfant lit « l'alerte
     est partie » ; console ouverte : ni l'ouverture seule, ni un défilement, ni un clic
     dans les 2 premières secondes du bandeau, ni un appui commencé avant son apparition
     ne font lire « tes parents ont vu » ; un clic (ou une touche) commencé après 2 s,
     oui ; puis « Aide en route » ;
   - écran de l'enfant allumé : la console indique « apparu sur l'écran allumé à … » ;
     écran éteint : « pas encore confirmé… si vous le pouvez, appelez aussi … » ;
   - déconnexion de la console abonnée → confirmation « Cet appareil ne recevra plus les
     alertes, SOS compris » ; à la reconnexion, rappel discret vers Réglages (« Plus tard »
     le masque 30 jours) ;
   - `select status, count(*) from app.push_outbox group by 1;` et
     `select * from app.alert_errors order by id desc limit 20;` (doit être vide).

Rotation du secret : `select app.push_rotate_secret();` puis mettre à jour
`PUSH_HMAC_SECRET` (entre-temps les envois échouent en 401 et sont repris).
Rotation des clés VAPID : nouveaux secrets + `app.push_configure` ; chaque console se
réabonne à sa prochaine activation (l'ancienne clé invalide les abonnements existants).

## 10. Tests

- `supabase/tests/run.sh` : 253 assertions du lot dans `04_alerts_test.sql`
  (déclencheurs par famille, cloisonnement, gardes du SOS — dont les règles du LOT 13d —,
  dédoublonnage, répétitions notifiées et de nouveau non lues, flux continu, limitation,
  rafales de SOS différées puis envoyées (vrai SOS après des SOS clos ou jamais partis,
  verrou tenu par une autre session, panne de la libération, SOS couvert qui repart),
  fin de SOS, plafond d'e-mails, notification coupée, pause de confidentialité, file et
  reprise, état vrai du SOS après réponses 410 / 403, abonnement expiré jamais réactivé
  ou repris par un autre compte, mise à jour d'une base existante, filtre coupé ou
  contourné (LOT 13b), rétention, effacement, puis **nettoyage vérifié** de tout ce
  que le fichier a créé — identifiants `14000000-…-00000000004N`, familles
  « DURAND 14-04 » / « MARTIN 14-04 », convention de `run.sh`), idempotence de
  `0040`–`0044`, contrat de signature, absence de `service_role` dans les fonctions.
- `node --test supabase/functions/push-send/core.test.ts` : 26 tests (vecteur RFC 8291,
  VAPID et cohérence de la paire, signature refusée, rejeu, abonnement expiré, liste
  fermée, codes repris ou définitifs, e-mail).
- `npm run e2e:alerts` (console) : 63 contrôles avec le **service worker réel** — un push
  réel lui est remis par le protocole DevTools ; abonnement expiré remplacé une seule
  fois, navigateur partagé, déconnexion (confirmation, hors ligne), rappel (« Plus tard »,
  après un abonnement), « vu » seulement après un geste réel commencé 2 s après
  l'affichage (ni clic du code, ni touche maintenue, ni appui commencé avant), « Aide en
  route » confirmé sur écran allumé, états « coupée » et « différée ».
  **Limite** : Chromium sans interface refuse `pushManager.subscribe` (aucun service de
  push n'y est branché) ; l'abonnement du navigateur est donc simulé dans cet essai, et
  le trajet navigateur ↔ service de push se vérifie par la recette ci-dessus.
- Android (tests JVM, CI) : `SosDeliveryTest` (étapes, conseils, lecture, fonction
  absente), `SosFollowTest` (confirmation écran allumé, SOS précédent, fin du suivi,
  erreurs bornées, wake lock), `SosCardTest` (échec lié au SOS tenté, conseil conservé,
  appareil sans téléphone).
