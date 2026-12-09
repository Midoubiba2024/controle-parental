# Mise en route (SETUP)

## Projet Supabase

| Clé | Valeur |
|-----|--------|
| Région | `eu-west-3` (Paris — résidence des données en UE) |
| URL | `https://xjfuaszukuumqxgzitzq.supabase.co` |
| Clé publiable (client) | `sb_publishable_BJow0lDQQdmoiiDE1JUXYg_9Dw_DnBI` |
| Project ref | `xjfuaszukuumqxgzitzq` |

> La clé **publiable/anon** est publique par conception (destinée au client). La clé
> **service_role** et le mot de passe de la base ne doivent JAMAIS être commités ni exposés
> côté client — ils vivent dans l'environnement serveur / les secrets des Edge Functions.

## Étapes manuelles à faire dans le dashboard Supabase

Certaines opérations ne passent pas par les migrations SQL :

1. **Activer le hook de claims JWT** (indispensable pour enrichir le token avec
   `app_metadata.families` et `child_id`) :
   `Authentication` → `Hooks` → **Custom Access Token** → sélectionner la fonction
   `public.custom_access_token_hook` → activer.
   > La RLS ne dépend PAS de ce hook (les helpers lisent `memberships` en direct), mais
   > le client et la Realtime Authorization en ont besoin.

2. **MFA parent** : `Authentication` → `Multi-Factor` → activer TOTP (obligatoire pour les
   comptes parents, cf. conformité).

3. **Appairage des appareils enfant (LOT 12)** : voir la section
   [« Déploiement du LOT 12 »](#déploiement-du-lot-12--appairage-par-session-anonyme)
   ci-dessous (étapes à suivre dans l'ordre).

4. **Notifications aux parents (LOT 14, Web Push)** : suivre
   [`docs/17-ALERTES-PARENT.md`](docs/17-ALERTES-PARENT.md) §9, dans l'ordre (prérequis,
   vérifications et recette y sont détaillés). En bref :
   - paire de clés **VAPID**, générée une seule fois :
     `node supabase/functions/push-send/gen-vapid.mjs` ;
   - **secrets de la fonction** `push-send` (Dashboard → Edge Functions → Secrets, ou
     `supabase secrets set`) : `PUSH_HMAC_SECRET` (recopié depuis la base,
     `select hmac_secret from app.push_config;`), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
     `VAPID_SUBJECT` (`mailto:` d'une adresse de contact du responsable) ;
   - **déploiement** sans vérification de JWT (la requête est signée par la base) :
     `supabase functions deploy push-send --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq` ;
   - **configuration de la base** (SQL Editor) :
     `select app.push_configure('https://xjfuaszukuumqxgzitzq.supabase.co/functions/v1/push-send', '<clé publique VAPID>');`
     → `{"ready": true}`.

   **Ni Firebase ni Supabase Vault** : aucun projet Firebase, aucune clé de service
   Google. Les adresses `fcm.googleapis.com` des abonnements sont le service de push de
   Chrome, utilisé avec les clés VAPID. La clé **privée** VAPID ne va que dans le secret
   de la fonction, jamais dans le dépôt.

## Déploiement du LOT 12 — appairage par session anonyme

L'appareil enfant n'utilise plus d'Edge Function : il ouvre une **session anonyme**
Supabase, puis appelle la fonction de base de données `public.pairing_complete` avec le
code affiché dans la console. Le code d'appairage fait désormais **10 caractères**
(chiffres et lettres, par exemple `7KQ2M-X9D4F`), ce qui rend les essais au hasard
inutiles. **Aucun CAPTCHA n'est nécessaire** (il reste possible, mais nous ne le
recommandons pas : service tiers, données personnelles transmises, intégration lourde
dans l'appli enfant).

Faites les étapes **dans cet ordre** :

**a) Appliquer la migration `0031_l12_pairing_complete_rpc.sql`.**
   `supabase db push` (ou coller le fichier dans le SQL Editor). Elle peut être rejouée
   sans risque. Conséquences immédiates :
   - les nouveaux codes générés par la console font 10 caractères ; un ancien code à
     8 chiffres encore affiché ne marche plus → en générer un nouveau ;
   - le « sel » secret des codes est créé automatiquement **dans la base** (rien à
     saisir, rien à copier). Pour le changer plus tard : `select app.rotate_pairing_pepper();`
     dans le SQL Editor (les codes en cours restent valables 10 min ; ne pas le refaire
     deux fois en moins de 10 min).

**b) Activer les sessions anonymes et limiter leur nombre.**
   - `Authentication` → `Sign In / Providers` → activer **Allow anonymous sign-ins**.
     Sans cela, l'appli enfant ne peut pas ouvrir de session et l'appairage échoue.
   - `Authentication` → `Rate Limits` → **Rate limit for anonymous users** : régler une
     limite basse par adresse IP, par exemple **10 par heure** (30 par défaut). Une
     famille n'en consomme qu'une par appareil appairé.
   - Optionnel, non nécessaire : CAPTCHA (`Authentication` → `Attack Protection`).
     Ne pas l'activer sans adapter d'abord l'appli enfant, sinon l'appairage échoue.

**c) Planifier la purge des comptes anonymes orphelins** (sessions d'appareils retirés
   ou jamais appairés, effacées au bout de 7 jours ; depuis le LOT 13d, le compte d'un
   appareil retiré ou effacé est conservé **jusqu'à 30 jours**, le temps que le
   téléphone lise la trace de fin d'appareil — `docs/12-RETENTION-RGPD.md` §1). Dans
   le SQL Editor, extension `pg_cron` activée :
   ```sql
   select cron.schedule('purge-orphan-device-users', '30 3 * * *',
     $cron$ select app.purge_orphan_device_users(); $cron$);
   ```
   Vérifier : `select jobname, schedule from cron.job;`

**d) Retirer les Edge Functions devenues inutiles** : `create-family`, `pairing-start`
   et `pairing-complete` (remplacées par les fonctions de base `public.create_family`,
   `public.pairing_start` et `public.pairing_complete`). L'ancienne `pairing-complete`
   répondait sans session et sans limite d'essais : elle ne doit pas rester en ligne.
   ```bash
   supabase functions delete pairing-complete --project-ref xjfuaszukuumqxgzitzq
   supabase functions delete pairing-start    --project-ref xjfuaszukuumqxgzitzq
   supabase functions delete create-family    --project-ref xjfuaszukuumqxgzitzq
   ```
   Variante si l'on préfère une réponse explicite aux anciennes versions de l'appli
   pendant la transition : déployer à la place les bouchons du dépôt (réponse 410,
   aucune clé, aucun accès à la base), puis les supprimer plus tard.
   Supprimer aussi le secret Edge `PAIRING_PEPPER` s'il existe :
   `supabase secrets unset PAIRING_PEPPER --project-ref xjfuaszukuumqxgzitzq`.
   `dispatch-push` est retirée au LOT 14 : la supprimer aussi, avec ses secrets `FCM_*`
   s'ils existent (docs/17-ALERTES-PARENT.md §9).

**Ensuite** : l'appairage fonctionnera dès que l'appli enfant Android utilisera la
session anonyme et la fonction `pairing_complete` (mise à jour de l'appli à part).

## Déploiement du LOT 13d — service de supervision et commandes à distance

À faire **avant d'installer l'APK** de ce lot sur un téléphone (détails :
`docs/15-LOT13-FIABILITE.md`).

**a) Appliquer les migrations `0034`, `0035` et `0036`** (dans cet ordre ;
`supabase db push`, ou coller chaque fichier dans le SQL Editor). Elles peuvent être
rejouées sans risque. Elles ajoutent : le résultat des commandes (`commands.result_code`,
statut `failed`), la date limite appliquée par le serveur, la relève des commandes
`public.commands_pull`, l'état de la supervision dans `device_status`, la trace de fin
d'appareil (`app.device_endings`) et la fonction `public.device_supervision_state`
qu'utilise le téléphone avant de rendre le mode Renforcé.

**b) Vérifier** dans le SQL Editor :
```sql
select proname from pg_proc
 where proname in ('commands_pull', 'device_supervision_state', 'expire_stale_commands');
-- 3 lignes attendues
select jobname, schedule from cron.job where jobname = 'expire-stale-commands';
-- 1 ligne attendue si pg_cron est activé
```
Si `pg_cron` est activé mais que la tâche manque :
```sql
select cron.schedule('expire-stale-commands', '*/5 * * * *',
  $cron$ select app.expire_stale_commands(); $cron$);
```

**Sans ces migrations**, l'appli se replie sur l'ancien fonctionnement, mais le parent
perd l'essentiel : pas de résultat réel des commandes (« écran verrouillé » ou « simple
pause », raison d'un échec de position), pas d'état « supervision arrêtée », et le mode
Renforcé n'est jamais rendu quand on retire l'appareil. Ce mode replié n'est qu'une
transition : appliquez les migrations d'abord.

## Déploiement du LOT 20 — SOS relayé vers le téléphone du parent

Toutes ces actions sont faites par l'**orchestrateur, avec le parent**, après revue de la PR.
Aucune valeur secrète n'est jamais écrite dans le dépôt, un journal ou une PR.

### a) Migrations

Appliquer, dans l'ordre : `0070_l20_sos_notes.sql`, `0071_l20_sos_relay.sql`,
`0072_l20_relay_schedules_sos_state.sql`, `0073_l20_sos_photos.sql`, `0074_l20_rgpd_export_sos.sql`
(APRÈS celles du LOT 15 : elles appellent d'elles-mêmes `app.apply_mfa_policies()` et
`app.apply_family_guards()` si elles existent, inscrivent leurs durées dans
`app.retention_rules` — sinon elles planifient leurs propres purges — et complètent
`public.export_child_data` sans la recopier). Vérifier :
- tâches planifiées : `select jobname, schedule from cron.job where jobname like 'sos-%';`
  (`sos-relay-tick`, `sos-relay-retention`, `sos-photos-retention`) ; sans `pg_cron` :
  planifier `select app.relay_tick();` (15 s ou 1 min), `select app.run_relay_retention();`
  et `select app.run_sos_photo_retention();` (chaque nuit) ;
- bucket des photos : `select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'sos-photos';`
  → privé (`public = false`), 2 Mo, `image/jpeg` ; règles d'accès :
  `select policyname from pg_policies where schemaname = 'storage' and policyname like 'sos_photos_%';` (3 lignes).

### b) Notification sur le téléphone du parent (Web Push, LOT 14 — `push_ready=false` aujourd'hui)

1. Clés VAPID (une seule fois, sur un poste de confiance) :
   `node supabase/functions/push-send/gen-vapid.mjs` → clé publique + clé privée.
2. Secrets de la fonction `push-send` (Dashboard → Edge Functions → Secrets) :
   `PUSH_HMAC_SECRET` = résultat de `select hmac_secret from app.push_config;`,
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` du responsable).
3. Déploiement : `supabase functions deploy push-send --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq`.
4. Base (SQL Editor) :
   `select app.push_configure('https://xjfuaszukuumqxgzitzq.supabase.co/functions/v1/push-send', '<clé publique VAPID>');`
   → `{"ready": true}` ; contrôle : `select app.push_ready();` → `true`.
5. Recette : Console → Réglages → « Recevoir les alertes sur cet appareil » puis
   « Envoyer une notification d'essai ». **iPhone** : ajouter d'abord la console à l'écran
   d'accueil (iOS 16.4 ou plus), puis l'ouvrir depuis cette icône.

### c) SMS et WhatsApp (Twilio — un seul prestataire pour les deux)

1. **Compte Twilio** (facturé à l'usage : quelques centimes par SMS en France) :
   - un expéditeur SMS : numéro Twilio, ou mieux un *Messaging Service* (`MG…`) avec
     identifiant alphanumérique si la destination le permet ;
   - **WhatsApp Business Platform** (expéditeur WhatsApp rattaché à Twilio) et deux
     **modèles** à faire approuver (Content Template Builder) :
     - *alerte* (catégorie « Utility »), 3 variables, par exemple :
       `Contrôle parental : {{1}}. {{2}} Ouvrir la console : {{3}}` ;
     - *code* (catégorie « Authentication », facultatif : sans lui, les codes de
       vérification partent par SMS).
2. **Secrets** de la fonction `sos-relay` :
   - `RELAY_HMAC_SECRET` = résultat de `select hmac_secret from app.relay_config;` ;
   - `RELAY_PROVIDER` = `twilio` ; `TWILIO_ACCOUNT_SID` (`AC…`), `TWILIO_AUTH_TOKEN` ;
   - `TWILIO_SMS_FROM` (`+33…` ou `MG…`) ;
   - WhatsApp : `TWILIO_WHATSAPP_FROM` (`+…`), `TWILIO_WA_TEMPLATE_ALERT` (`HX…`),
     `TWILIO_WA_TEMPLATE_CODE` (`HX…`, facultatif) ;
   - `EMERGENCY_NUMBER` (facultatif, 112 par défaut).
3. Déploiement : `supabase functions deploy sos-relay --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq`.
4. Base (SQL Editor) :
   `select app.relay_configure('https://xjfuaszukuumqxgzitzq.supabase.co/functions/v1/sos-relay', 'https://<compte>.github.io/controle-parental/');`
   puis, après ~15 s : `select sms_ready, whatsapp_ready, probe_error from app.relay_config;`.
   Un canal sans ses secrets reste `false` : la console affiche « pas encore configuré » et
   rien ne part sur ce canal.
5. Recette (parent) : Console → Réglages → « Être prévenu d'un SOS » → ajouter son numéro,
   saisir le code reçu par SMS, cocher WhatsApp si voulu, « Envoyer un test » sur chaque canal.
6. Plafonds et coût indicatif (modifiables par SQL, ligne unique `app.relay_config`) :
   `episode_cap` (10), `daily_cap` (30), `sos_reserve` (10), `sms_cost_cents`,
   `whatsapp_cost_cents`.
7. Rotation du secret partagé : `select app.relay_rotate_secret();` puis reporter aussitôt
   la nouvelle valeur dans `RELAY_HMAC_SECRET` (les envois sont repris entre-temps).

## Edge Functions déployées

| Fonction | `verify_jwt` | Rôle |
|----------|:---:|------|
| `create-family` | ✅ | **À supprimer** (étape d) → RPC `public.create_family` |
| `pairing-start` | ✅ | **À supprimer** (étape d) → RPC `public.pairing_start` |
| `pairing-complete` | ❌ (public) | **À supprimer** (étape d) → session anonyme + RPC `public.pairing_complete` |
| `dispatch-push` | ✅ | **À supprimer** (LOT 14) — ne pouvait rien envoyer |
| `push-send` | ❌ (requête signée HMAC) | Notifications Web Push aux parents — mise en service : `docs/17-ALERTES-PARENT.md` §9 |
| `sos-relay` | ❌ (requête signée HMAC) | LOT 20 — SOS relayé par SMS / WhatsApp (Twilio) — mise en service : « Déploiement du LOT 20 » ci-dessous |

Le dépôt ne garde de `create-family`, `pairing-start` et `pairing-complete` que des
bouchons inertes (réponse 410, aucune clé ni accès à la base), au cas où on les
redéploierait par erreur. `dispatch-push` n'y est plus du tout.

## État de la base (note technique)

Le correctif `supabase/migrations/0003_audit_allow_delete.sql` (retrait du trigger qui
bloquait les DELETE sur `audit_log`, nécessaire à l'effacement RGPD) est **versionné** ;
son application sur la base distante était en attente d'un incident transitoire du canal
d'écriture Supabase MCP au moment du commit. À rejouer si besoin :
```bash
supabase db push   # applique les migrations en attente
```
