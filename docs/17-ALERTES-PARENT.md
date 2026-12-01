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
| `zone_enter` / `zone_exit` | `geofence_events` (selon `geofence_alerts_enabled` et `notify_enter` / `notify_exit` de la zone) | info | même zone et même sens, 5 min | Localisation |
| `request` | `requests` créée par l'enfant (pas par un parent) | info | jamais | Demandes |
| `low_battery` | `safety_alerts` | à regarder | même appareil, 60 min | Sécurité |
| `protection_off` | autorisation retirée (`device_status.perm_*`, sur la **transition**), filtre coupé (`filter_status.vpn_active` vrai → faux), analyse de bien-être coupée (`safety_status`, hors pause de confidentialité) | à regarder | même appareil et mêmes protections, 6 h | Vue d'ensemble |
| `wellbeing` | `safety_signals` — **catégorie et gravité seulement**, préado / ado seulement | selon la gravité | même enfant et même catégorie, 30 min | Sécurité ado |
| `new_app` | `app_inventory`, **après la liste de départ**, hors applications système | info | même appareil, 10 min (noms regroupés) | Applications |
| `device_silent` | tâche planifiée : aucun relevé depuis 24 h (`app.push_config.silent_after_hours`) | à regarder | une alerte par épisode de silence | Famille |
| `device_removed` | appareil retiré **sans** action d'un parent | à regarder | par appareil | Famille |

Règles communes (`app.alert_raise`) :
- **fenêtres en heure serveur**, jamais l'heure déclarée par l'appareil ;
- **limitation** : plus de 5 alertes du même type pour un enfant en 10 min → créées
  **sans notification** ; plus de 30 → plus créées (l'événement d'origine reste en base) ;
- **retard** : un événement remonté plus de 30 min après (téléphone resté hors ligne) crée
  l'alerte à sa vraie heure, **sans notification** ; le SOS n'est jamais limité ;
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
| `public.parent_alerts` | centre d'alertes | lecture (sa famille) | aucun accès |
| `public.parent_alert_reads` | lu / non lu **par parent** | lecture des siennes ; écriture par RPC | aucun |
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

**Point ouvert de transparence** : le centre d'alertes n'est pas lisible par l'enfant
(il ne contient que des données qu'il voit déjà ailleurs, et son application n'a pas
d'écran pour l'afficher). À trancher avec le lot « conformité » : l'ajouter à « Mes
données » et à l'export RGPD (`0022`), ou le documenter comme donnée dérivée.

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
- **Liste fermée de services de push** (FCM, Mozilla, Windows, Apple), vérifiée en base
  à l'abonnement **et** dans la fonction : un client ne peut pas faire appeler une
  adresse arbitraire.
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

- Sans réponse au bout de 45 s, sur délai dépassé, sur 429 / 5xx, ou si la fonction
  répond autre chose que 200 (signature refusée, fonction absente) : **reprise** avec
  délai croissant — SOS : 10 s, 20 s, 40 s, 80 s puis 120 s, 12 essais, 2 h au plus ;
  autres : 30 s, 2 min, 8 min, 30 min, 5 essais, 12 h au plus.
- `app.push_tick()` (pg_cron, **chaque minute**) lit les réponses, périme, renvoie.
  Entre deux passages, `sos_delivery_state` (appelée toutes les ~4 s par l'application
  de l'enfant pendant un SOS) et `push_test_status` font avancer **leur** envoi.
- Serveur non configuré ou pg_net absente : les lignes **attendent** dans la file.
- L'état agrégé est **visible** sur chaque alerte (« Notification envoyée (1 appareil
  sur 2) », « La notification n'a pas pu être envoyée », « Aucun appareil abonné »).

Ce que « envoyée » veut dire : le **service de push a accepté** la notification. Aucun
standard ne permet de savoir qu'elle s'est affichée. C'est pourquoi l'enfant lit
« l'alerte est partie », et « tes parents ont vu » seulement après une action réelle.

## 5. Le SOS, de bout en bout

| Étape lue par l'enfant | Condition réelle |
|---|---|
| « SOS enregistré. » | la ligne `sos_events` existe |
| « L'alerte est partie sur le téléphone de tes parents. » | `notified_at` : au moins une notification acceptée par un service de push |
| « Tes parents ont vu ton SOS. » | `seen_at` : le bandeau SOS s'est affiché dans une console **visible**, ou un parent a répondu |
| « Aide en route. » | `acked_at` : un parent a appuyé sur « Aide en route » |

- **Conseil d'appeler** un proche ou le 112, avec les boutons d'appel : tout de suite si
  aucun appareil de parent n'est abonné ; après 45 s sans envoi confirmé ; après 2 min
  d'alerte envoyée mais ni vue ni suivie de réponse ; après 45 s d'état illisible.
  Le bouton « Appeler le 112 » est présent dès qu'un SOS est en cours (ouverture du
  téléphone, jamais d'appel automatique, jamais masqué ni retardé).
- **« Aide en route » atteint l'enfant** même écran fermé : la boucle du service lit
  l'état du SOS local (≤ 15 s) et affiche une notification visible. L'application
  confirme alors l'affichage (`ack_shown_at`) et la console l'indique au parent ;
  tant que ce n'est pas confirmé, la console conseille d'appeler l'enfant.
- **Aucune falsification** : un client ne peut ni poser ni modifier `notified_at`,
  `seen_at`, `seen_by`, `ack_shown_at` (garde `app.sos_guard_delivery`).
- **Console ouverte** : bandeau persistant sur toutes les pages tant que le SOS est
  ouvert, son tant qu'aucun parent n'a répondu (le navigateur peut bloquer le son avant
  le premier geste : l'interface le dit et propose un bouton), titre de l'onglet remplacé.

## 6. Console

- **Cloche** dans l'en-tête et entrée « Alertes » : compteur d'alertes non lues.
- **Page « Alertes »** : lu / non lu par parent, filtres (état, type, enfant), lien vers
  la page concernée, état d'envoi, mise à jour en direct (Realtime ; relecture chaque
  minute et au retour au premier plan en repli).
- **Réglages → Alertes et notifications** : « Recevoir les alertes sur cet appareil »,
  « Envoyer une notification d'essai », appareils abonnés et retrait, notification par
  type, e-mail du SOS seulement si le serveur sait l'envoyer.
- **iPhone / iPad** : Web Push n'existe que pour une console **installée sur l'écran
  d'accueil** (iOS 16.4 ou plus récent). Dans Safari, la page explique comment
  l'installer, sans proposer de bouton qui échouerait.
- **Service worker** (`sw.js`) : notifications uniquement, aucun cache hors ligne.
  Textes tirés du catalogue i18n (section `push`), injectés à la construction.
- **Déconnexion volontaire** : l'abonnement de l'appareil est retiré.

## 7. E-mail du SOS (prévu, inactif)

Aucun fournisseur n'est configuré : `app.push_config.email_enabled = false`, la console
indique « pas disponible » et n'offre aucune case. Activation : secrets `EMAIL_PROVIDER=resend`,
`EMAIL_API_KEY`, `EMAIL_FROM` (expéditeur vérifié), `CONSOLE_URL` sur la fonction, puis
`select app.push_configure('<adresse>', '<clé publique>', true);`. L'e-mail ne part que
pour un SOS, vers un parent qui l'a demandé ; texte minimal, sans position.

## 8. Rétention

| Donnée | Durée |
|---|---|
| `parent_alerts` | 90 jours (SOS : 365 jours, comme `sos_events`) |
| `app.push_outbox` | 7 jours |
| abonnements expirés | 30 jours après désactivation |
| `app.alert_errors` | 30 jours |

Purge : `app.run_alert_retention()` (pg_cron, chaque nuit). L'effacement d'un enfant,
d'une famille ou d'un compte parent supprime alertes, envois et abonnements en cascade.
À reporter dans [`12-RETENTION-RGPD.md`](12-RETENTION-RGPD.md) par le lot « conformité ».

## 9. Mise en service (projet hébergé), dans l'ordre

État constaté le 1er décembre 2026 (lecture seule) : `pg_cron` 1.6.4 **installée**,
`pg_net` 0.20.4 **disponible mais non installée**, `pgcrypto` dans `extensions`.

1. **Extension pg_net** : Dashboard → Database → Extensions → `pg_net` (la migration
   `0042` tente de l'activer et continue si le rôle ne le permet pas).
2. **Migrations** `0040` → `0044`, dans l'ordre. `0044` planifie les trois tâches pg_cron
   (`alerts-push-tick`, `alerts-silent-devices`, `alerts-retention`). Vérifier :
   `select jobname, schedule from cron.job where jobname like 'alerts-%';`
3. **Clés VAPID** (une seule fois) : `node supabase/functions/push-send/gen-vapid.mjs`.
   La clé **privée** ne va que dans le secret de la fonction — jamais dans le dépôt, un
   ticket ou une conversation.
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
   - console installée → Réglages → activer les alertes → notification d'essai reçue ;
   - SOS sur le téléphone de l'enfant → notification « SOS de … » ; l'enfant lit « l'alerte
     est partie », puis « tes parents ont vu » à l'ouverture de la console, puis « Aide en
     route » ; la console confirme l'affichage chez l'enfant ;
   - `select status, count(*) from app.push_outbox group by 1;` et
     `select * from app.alert_errors order by id desc limit 20;` (doit être vide).

Rotation du secret : `select app.push_rotate_secret();` puis mettre à jour
`PUSH_HMAC_SECRET` (entre-temps les envois échouent en 401 et sont repris).
Rotation des clés VAPID : nouveaux secrets + `app.push_configure` ; chaque console se
réabonne à sa prochaine activation (l'ancienne clé invalide les abonnements existants).

## 10. Tests

- `supabase/tests/run.sh` : 128 assertions du lot (déclencheurs par famille,
  cloisonnement, gardes du SOS, dédoublonnage, limitation, file et reprise, abonnement
  expiré, rétention, effacement), idempotence de `0040`–`0044`, contrat de signature.
- `node --test supabase/functions/push-send/core.test.ts` : 19 tests (vecteur RFC 8291,
  VAPID, signature refusée, rejeu, abonnement expiré, liste fermée, e-mail).
- `npm run e2e:alerts` (console) : 31 contrôles avec le **service worker réel** — un push
  réel lui est remis par le protocole DevTools.
  **Limite** : Chromium sans interface refuse `pushManager.subscribe` (aucun service de
  push n'y est branché) ; l'abonnement du navigateur est donc simulé dans cet essai, et
  le trajet navigateur ↔ service de push se vérifie par la recette ci-dessus.
- Android : `SosDeliveryTest` (tests JVM, CI).
