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

2. **MFA parent** : `Authentication` → `Multi-Factor` → TOTP activé (c'est le réglage par
   défaut). Depuis le LOT 15, la double authentification est **proposée** à chaque parent et
   **exigée par la base** dès qu'il l'a activée — voir [« Déploiement du LOT 15 »](#déploiement-du-lot-15--compte-parent-et-conformité).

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

5. **Inscriptions sur invitation (LOT 22)** : brancher le hook **Before User Created**
   (`Authentication` → `Hooks`, type Postgres, `public.hook_before_user_created`) **après** la
   migration `0075` — voir [« Déploiement du LOT 22 »](#déploiement-du-lot-22--inscriptions-sur-invitation).
   Les inscriptions (e-mail et anonymes) restent **activées**.

6. **E-mail d'invitation automatique (migration `0110`)** : livré **dormant**. Tant que la
   section [« E-mail d'invitation automatique »](#e-mail-dinvitation-automatique-0110) n'est pas
   suivie, rien ne change : le parent envoie lui-même l'invitation (E-mail, WhatsApp, Copier).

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

## Déploiement du LOT 15 — compte parent et conformité

Détails et justification : [`docs/18-COMPTE-CONFORMITE.md`](docs/18-COMPTE-CONFORMITE.md).
Prérequis : LOT 12 déployé, tâche `data-retention-daily` planifiée (docs/12 §3-D).
Faites les étapes **dans cet ordre** :

**a) Adresses de retour des e-mails.** `Authentication` → `URL Configuration` :
   - **Site URL** : `https://midoubiba2024.github.io/controle-parental/` (adresse de la
     console publiée ; à vérifier dans GitHub → Settings → Pages) ;
   - **Redirect URLs** : ajouter la même adresse, et `http://localhost:5173/` pour le
     développement. La console renvoie toujours vers **sa propre page** (chemins relatifs,
     aucune route serveur) : sans cette autorisation, le lien « mot de passe oublié » ramène
     sur la Site URL par défaut.

**b) Règles des comptes e-mail.** `Authentication` → `Sign In / Providers` → `Email` :
   - **Confirm email** : activé (une invitation de second parent exige un e-mail confirmé) ;
   - **Secure email change** : activé (confirmation sur l'ancienne et la nouvelle adresse) ;
   - **Secure password change** : activé (connexion de plus de 24 h : la console demande un code
     reçu par e-mail avant d'appliquer le nouveau mot de passe — il faut donc un SMTP, étape c) ;
   - **Minimum password length** : `10` (même règle que la console).
   `Authentication` → `Multi-Factor` : **TOTP** activé (défaut).

**c) Envoi des e-mails.** Le service d'e-mails intégré de Supabase n'écrit qu'aux membres de
   l'équipe du projet et à faible débit : pour que les parents reçoivent les liens (confirmation,
   mot de passe oublié, changement d'adresse), configurer un **SMTP** dans
   `Authentication` → `Emails` → `SMTP Settings` (identifiants dans le tableau de bord, jamais
   dans le dépôt). Modèles d'e-mails : garder `{{ .ConfirmationURL }}` (valeur par défaut).

**d0) Pré-vérifications (SQL Editor, AVANT `d`, lecture seule)** — aucune ne doit bloquer ;
   elles disent ce que les migrations et la première passe quotidienne vont changer :
   ```sql
   -- 1. Seule contrainte ajoutée sur des données existantes (0053) : doit ne lister
   --    que parent_removed / erased.
   select reason, count(*) from app.device_endings group by reason;
   -- 2. Lignes que 0052 réécrit : leur famille doit être celle de l'enfant (sinon la
   --    garde de cohérence 0046 ferait échouer 0052). Attendu : 0 partout.
   select 'filter_policy' t, count(*) from public.filter_policy x join public.children c on c.id = x.child_id where x.family_id <> c.family_id
   union all select 'safety_settings', count(*) from public.safety_settings x join public.children c on c.id = x.child_id where x.family_id <> c.family_id
   union all select 'location_settings', count(*) from public.location_settings x join public.children c on c.id = x.child_id where x.family_id <> c.family_id;
   -- 3. Enfants de 18 ans ou plus : supervision arrêtée et appareils retirés à la
   --    PREMIÈRE passe quotidienne (03:15 UTC). Attendu : vide (ou voulu).
   select id, display_name, birth_date from public.children
    where birth_date is not null and birth_date <= (now() at time zone 'Europe/Paris')::date - interval '18 years';
   -- 4. Enfants sans date de naissance : un NOUVEL appareil sera refusé tant qu'elle
   --    n'est pas renseignée (les appareils déjà appairés continuent).
   select id, display_name, age_profile from public.children where birth_date is null;
   -- 5. Tranche d'âge stockée ≠ tranche calculée : recalculée à la première passe.
   select id, display_name, age_profile, birth_date from public.children
    where birth_date is not null and age_profile::text <> case
      when extract(year from age((now() at time zone 'Europe/Paris')::date, birth_date)) < 11 then 'young_child'
      when extract(year from age((now() at time zone 'Europe/Paris')::date, birth_date)) < 15 then 'preteen'
      else 'teen' end;
   -- 6. Réglages sensibles que 0052 coupera (jeune enfant ou 18 ans) : bien-être, journal complet.
   select c.display_name, 'analyse de bien-être' as reglage from public.safety_settings s join public.children c on c.id = s.child_id
    where s.analysis_enabled and (c.age_profile = 'young_child' or c.birth_date <= (now() at time zone 'Europe/Paris')::date - interval '18 years')
   union all
   select c.display_name, 'journal complet des sites' from public.filter_policy f join public.children c on c.id = f.child_id
    where f.log_allowed and (c.age_profile = 'young_child' or c.birth_date <= (now() at time zone 'Europe/Paris')::date - interval '18 years');
   -- 7. Enfants sans réglage de position : 0052 leur écrit « à la demande, zones
   --    actives » (comportement actuel de l'appareil) et prévient le parent.
   select count(*) from public.children c where not exists (select 1 from public.location_settings l where l.child_id = c.id);
   -- 8. Prérequis : pg_cron présent (planification de 0050) ; suppression de compte (0046).
   select extname from pg_extension where extname = 'pg_cron';
   select has_table_privilege('postgres', 'auth.mfa_factors', 'DELETE'), has_table_privilege('postgres', 'auth.users', 'DELETE');
   ```

**d) Appliquer les migrations `0045` à `0054`, dans l'ordre** (APRÈS celles des LOTS 13d et 14 :
   `0053` complète la table `app.device_endings` et la fonction `public.device_supervision_state`
   du 13d ; `0051` ajoute les alertes du 14 à l'export ; `0054` soumet ses notifications Web Push
   à la double authentification) (`supabase db push`, ou chaque fichier dans le SQL Editor).
   Toutes sont rejouables sans risque. Effets immédiats :
   - un compte qui a activé la double authentification doit saisir son code pour lire quoi que
     ce soit, et pour abonner ou désabonner un navigateur aux alertes (aucun compte n'en a
     encore : sans effet le jour J) ; les **appareils** ne sont pas concernés ;
   - `memberships` et `consents` ne sont plus modifiables directement (RPC uniquement) ;
   - un **nouveau code d'appairage** exige l'attestation du parent pour l'enfant : chaque
     parent la donne une fois dans la page **Famille** (encadré « Avant d'appairer un
     appareil… »). Les appareils déjà appairés continuent de fonctionner ;
   - chaque enfant existant reçoit un réglage de position **explicite et identique** à ce que
     son appareil appliquait (à la demande, zones actives) ; les nouveaux enfants partent de
     « désactivé » ;
   - la tranche d'âge des enfants qui ont une date de naissance est recalculée par le serveur
     **lors de la première passe quotidienne** (pas au moment de la migration ; journalisé) ;
     un enfant déjà majeur voit alors sa supervision arrêtée ;
   - un **nouvel appareil** exige une date de naissance : pour un enfant créé avant ce lot qui
     n'en a pas, la renseigner dans la page **Famille** (les appareils déjà appairés
     continuent de fonctionner) ;
   - les suppressions d'enfant et de famille ne passent plus que par la page Confidentialité
     (mot de passe ou code redemandé juste avant) ;
   - la ligne de réglages de position d'un enfant ne peut plus être supprimée, seulement
     modifiée (sans elle, l'appareil et les alertes de zones reviendraient à des valeurs
     permissives) ;
   - les alertes du LOT 14 sont incluses dans l'export de l'enfant et purgées aussi par la
     tâche quotidienne `data-retention-daily` ; la fin de supervision à 18 ans ne produit plus
     d'alerte « appareil retiré ».

**e) Migrations d'autres lots appliquées APRÈS celles-ci** (numéros inférieurs fusionnés plus
   tard, ou supérieurs) : exécuter ensuite une fois, dans le SQL Editor,
   `select app.apply_mfa_policies(); select app.apply_family_guards();` — pose la règle de
   double authentification et la garde de cohérence famille ↔ enfant ↔ appareil sur les
   tables ajoutées depuis. Un lot qui ajoute une durée de conservation insère une ligne dans
   `app.retention_rules` au lieu de redéfinir `app.run_data_retention()` (docs/12).

**f) Tâches planifiées** : la migration `0050` planifie elle-même `data-retention-daily`
   (chaque jour à 3 h 15 UTC) **si l'extension `pg_cron` est activée** (Dashboard → Database →
   Extensions) ; sinon, l'activer puis rejouer `0050`. La passe d'âge (anniversaires, rappels,
   arrêt à 18 ans) et les purges (dont le journal à 2 ans) passent par cette tâche. La page
   **Confidentialité** de la console affiche son dernier passage et **alerte** au-delà de
   48 h. Si une tâche `audit-retention-daily` avait été créée (ancien §3-E de docs/12), la
   retirer : `select cron.unschedule('audit-retention-daily');`.

**g) Vérifier** (SQL Editor) :
   ```sql
   select app.run_data_retention();          -- contient "age_maintenance" et "audit_log"
   select count(*) from pg_policies where policyname = 'mfa_required';   -- = nombre de tables publiques
   select app.legal_version();               -- 2026-12-01
   select jobname, schedule from cron.job where jobname = 'data-retention-daily';  -- 1 ligne
   select count(*) from pg_trigger where tgname = 'zz_family_consistency';       -- > 20
   select count(*) from pg_trigger where tgname = 'trg_push_subscriptions_guard_mfa';  -- 1 (0054)
   -- Suppression du compte (0046) : le propriétaire des fonctions doit pouvoir effacer
   -- les facteurs de double authentification. Doit renvoyer true :
   select has_table_privilege('postgres', 'auth.mfa_factors', 'DELETE');
   ```
   puis `get_advisors(security)` : aucun nouvel avertissement attendu.

**h) Inscriptions : sur invitation (LOT 22).** Voir la section
   [« Déploiement du LOT 22 »](#déploiement-du-lot-22--inscriptions-sur-invitation). Ne **jamais**
   couper « Allow new users to sign up » ni « Allow anonymous sign-ins » : l'appareil de l'enfant
   s'appaire en ouvrant une session anonyme, que Supabase refuse aussi quand les inscriptions
   sont coupées — plus aucun téléphone ne pourrait être appairé. La politique de
   confidentialité nomme le parent propriétaire comme responsable : la personne qui administre
   l'hébergement doit pouvoir être contactée.

**i) Console** : la fusion sur `main` la publie (GitHub Pages). À la connexion suivante,
   chaque parent se voit proposer la double authentification (reportable).
   Hébergement : toutes les pages GitHub Pages d'un même compte partagent la même origine
   (et donc l'accès à la session stockée dans le navigateur) : ne publier que la console sur
   ce compte Pages, ou lui donner un domaine personnalisé (docs/18 §1.7 bis).

**j) Rendre la double authentification OBLIGATOIRE** (recommandé, dès que chaque parent de
   la famille l'a activée — visible dans la page Famille, « Adultes de la famille ») :
   ```sql
   update app.security_settings set mfa_mode = 'required', updated_at = now();
   ```
   Effet immédiat : un adulte sans facteur ne voit plus rien et la console lui impose
   l'inscription ; les appareils des enfants ne sont pas concernés. Retour arrière :
   `update app.security_settings set mfa_mode = 'opt_in', updated_at = now();`
   **Parent bloqué** (téléphone perdu, plus de code de secours) : dans le SQL Editor,
   `delete from auth.mfa_factors where user_id = (select id from auth.users where email = '<son e-mail>');`
   après avoir vérifié son identité hors ligne. Il pourra se connecter et réinscrire un facteur.

## Déploiement du LOT 20 — SOS relayé vers le téléphone du parent

Toutes ces actions sont faites par l'**orchestrateur, avec le parent**, après revue de la PR.
Aucune valeur secrète n'est jamais écrite dans le dépôt, un journal ou une PR.

### a) Migrations

Appliquer, dans l'ordre : `0070_l20_sos_notes.sql`, `0071_l20_sos_relay.sql`,
`0072_l20_relay_schedules_sos_state.sql`, `0073_l20_sos_photos.sql`,
`0074_l20_rgpd_export_legal.sql` (APRÈS celles du LOT 15 et du LOT 17 : elles appellent
d'elles-mêmes `app.apply_mfa_policies()` et `app.apply_family_guards()`, inscrivent leurs
durées dans `app.retention_rules` — purge par la tâche quotidienne commune, aucune tâche
planifiée propre — et `0074` inscrit ses parties d'export (`sos_notes`, `sos_photos`,
`child_phones`, `sos_relay`) au registre `app.rgpd_export_parts` sans redéfinir
`public.export_child_data`). `0074` passe aussi `app.legal_version()` au **2026-12-09**
(même date que `LEGAL_VERSION` de la console) et redéfinit `app.has_parental_attestation` :
l'attestation du parent n'est plus valable que sur les textes EN VIGUEUR. Effets : la
console réaffiche l'encadré d'attestation pour chaque enfant (page Famille) ; tant que le
parent n'a pas ré-attesté, aucun NOUVEL appairage, aucun SMS / WhatsApp de SOS pour cet
enfant, aucun code de vérification ni message d'essai (aucun appel à Twilio), et un numéro
ajouté reste sans canal activé (`terms_required`) ; l'enfant ne voit pas « SMS » annoncé
(la notification, la console et les appareils déjà appairés continuent de fonctionner).
Les enfants dont la supervision est terminée (18 ans) ne bloquent rien. Les photos sont gardées **dans la
base** (table `app.sos_photo_blobs`) : aucun bucket Storage à créer. Vérifier :
- tâche d'envoi : `select jobname, schedule from cron.job where jobname = 'sos-relay-tick';`
  (sans `pg_cron` : planifier `select app.relay_tick();` toutes les 15 s ou chaque minute) ;
- durées : `select name, keep from app.retention_rules where name like 'sos_%' or name in ('phone_verifications', 'parent_phones_unverified', 'relay_attempts');` ;
- export : `select key from app.rgpd_export_parts where key in ('sos_notes', 'sos_photos', 'child_phones', 'sos_relay');` (4 lignes) ;
- textes : `select app.legal_version();` → `2026-12-09` ;
  `select app.has_parental_attestation('<id d''un enfant>');` → `false` jusqu'à la ré-attestation du parent.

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
5. Recette : Console → Réglages → « Alertes et notifications » → « Recevoir les alertes sur cet appareil »
   puis « Envoyer une notification d'essai ». **iPhone** : ajouter d'abord la console à l'écran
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
   Un canal sans ses secrets reste `false` : la console ne montre ni ce service payant ni son
   coût, et rien ne part sur ce canal.
5. Recette (parent) : Console → Réglages → « Être prévenu d'un SOS » → ajouter son numéro,
   saisir le code reçu par SMS, cocher WhatsApp si voulu, puis « Envoyer un SMS d'essai » et
   « Envoyer un WhatsApp d'essai ».
6. Plafonds et coût indicatif (modifiables par SQL, ligne unique `app.relay_config`) :
   `episode_cap` (10), `daily_cap` (30), `sos_reserve` (10), `sms_cost_cents`,
   `whatsapp_cost_cents` ; envois de codes : `codes_daily_cap` (30 / 24 h pour tout le
   service ; en plus 5 par compte, 10 par famille, 3 par numéro, non contournables en
   supprimant puis rajoutant le numéro) ; pays autorisés : `allowed_prefixes` (France métropolitaine et régions d'outre-mer, sans les pays tiers +269 / +687 / +689 ;
   DOM et UE par défaut), `denied_prefixes` (`+338`, numéros surtaxés).
7. Rotation du secret partagé : `select app.relay_rotate_secret();` puis reporter aussitôt
   la nouvelle valeur dans `RELAY_HMAC_SECRET` (les envois sont repris entre-temps).

### d) SMS gratuits Free (LOT 26 — libre-service, aucun secret serveur)

Free Mobile offre à ses abonnés l'option gratuite « Notifications par SMS » : un
identifiant et une clé qui envoient un SMS **uniquement vers la ligne Free titulaire**.
Les autres opérateurs (Orange, SFR, Bouygues Telecom…) n'ont pas d'équivalent pour un
particulier : leurs SMS passent par le prestataire payant du §c s'il est configuré.

1. **Une seule fois, côté serveur** : appliquer la migration `0085_l26_sms_operateurs.sql`
   (`supabase db push`) et **redéployer** `sos-relay`
   (`supabase functions deploy sos-relay --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq`).
   Aucun nouveau secret. Après la sonde suivante (≤ 10 min, ou
   `select app.relay_probe();` deux fois à ~15 s d'intervalle) :
   `select free_ready from app.relay_config;` → `true`. Une fonction plus ancienne ne
   déclare pas la route Free : la base ne l'emprunte pas (la console le dit).
2. **Ensuite, plus rien à configurer sur le serveur** : chaque parent Free, dans
   Console → Réglages → « Être prévenu d'un SOS » → Mes numéros, choisit
   l'opérateur « Free », suit l'aide (Espace abonné Free → Mes options → Notifications par SMS →
   activer → recopier l'identifiant et la clé), enregistre, saisit le code reçu sur sa
   ligne Free, puis « Envoyer un SMS d'essai ».
3. La clé est en **écriture seule** : chiffrée au repos (Supabase Vault ; à défaut pgcrypto
   avec une clé gardée hors de la table, `app.secret_keyring`), jamais relue par la console
   ni rendue par une RPC. Pour la changer : « Remplacer la clé » ; « Retirer la clé »
   l'efface (Vault compris).
4. Plafonds : ceux du §c, communs aux deux routes (`episode_cap`, `daily_cap`, codes,
   essais). Coût : nul pour la route Free (non compté dans le coût indicatif).
5. Si Free refuse la clé (403 : option désactivée, clé changée), la console l'affiche
   (« Refusée par Free ») et un SOS repart par le prestataire payant s'il est configuré.

### e) WhatsApp gratuit par CallMeBot (LOT 26 — service NON officiel, sur choix du parent)

Rien à configurer côté serveur au-delà du §d (même migration, même redéploiement de
`sos-relay` ; `select callmebot_ready from app.relay_config;` → `true`). Le parent qui le
choisit, dans Réglages → « Être prévenu d'un SOS » → un numéro →
« WhatsApp gratuit (CallMeBot, service non officiel) », lit l'avertissement, suit l'aide
(page officielle callmebot.com → ajouter le bot → envoyer « I allow callmebot to send me messages » →
recopier la clé), enregistre, saisit le code reçu sur WhatsApp, puis « Envoyer un WhatsApp
d'essai ». L'activation exige d'avoir accepté les textes du 2026-12-11 (page Famille) pour
chaque enfant ; rien d'autre n'en dépend. Message minimal : prénom, heure, lien.

### f) Alertes SOS par Telegram (LOT 28 — Bot API officielle, gratuite)

**Une seule fois, côté serveur** : appliquer la migration `0087_l28_telegram.sql`
(`supabase db push`) et **redéployer** `sos-relay`
(`supabase functions deploy sos-relay --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq`).
Aucun nouveau secret, aucune nouvelle fonction, aucun webhook : le jeton du bot est celui de
la famille, envoyé par la base dans la requête signée. Après la sonde suivante (≤ 10 min, ou
`select app.relay_probe();` deux fois à ~15 s d'intervalle) :
`select telegram_ready from app.relay_config;` → `true`. Une fonction plus ancienne ne déclare
pas la route Telegram : la base ne l'emprunte pas (la console affiche « Pas encore configuré »).

**Ensuite, tout se fait dans la console** (Réglages →
« Telegram (gratuit) »), en deux temps. Il faut d'abord avoir accepté les textes du 2026-12-12
(page Famille, pour chaque enfant) ; rien d'autre n'en dépend.

1. **Créer le bot de la famille** (un parent qui gère la famille, une seule fois, ~5 min) :
   1. installer Telegram sur son téléphone et l'ouvrir ;
   2. dans la recherche, taper « BotFather » et ouvrir **@BotFather** (coche bleue : c'est le
      compte officiel de Telegram) ;
   3. appuyer sur « Démarrer », puis envoyer `/newbot` ;
   4. donner un nom, par exemple « Alertes DURAND » ;
   5. donner un identifiant qui se termine par `bot`, par exemple `alertes_durand_bot` ;
   6. BotFather répond avec un **jeton** (`123456789:AA…`) : le coller dans le champ « Jeton du
      bot » de la console, puis « Enregistrer le jeton ». Le nom du bot s'affiche quelques
      secondes plus tard (`getMe`).
   Le jeton est un mot de passe : il est chiffré au repos (Vault, sinon pgcrypto), jamais
   réaffiché. S'il a fui : `/revoke` dans BotFather, puis « Remplacer le jeton ».
   Ne **jamais** brancher ce bot sur un autre service (webhook) : la liaison lit les messages
   du bot par `getUpdates`, ce que Telegram refuse quand un webhook est actif.
2. **Relier son compte** (chaque adulte qui veut recevoir les alertes, sur SON compte) :
   « Obtenir mon lien » → « Ouvrir Telegram » (sur ordinateur, ouvrir le lien sur le
   téléphone) → « Démarrer » dans la conversation avec le bot → retour dans la console →
   « Vérifier ». Un message de confirmation arrive dans Telegram. Puis « Envoyer un message
   d'essai ». Le lien est personnel, à usage unique, valable 10 minutes.

Message envoyé : prénom, heure, lien vers la console — jamais le texte de l'enfant, sa
position ni ses photos. « Retirer » délie son propre compte ; « Retirer le bot » arrête
Telegram pour toute la famille. Si Telegram refuse le jeton (bot supprimé, jeton changé) ou ne
peut plus écrire à un parent (bot bloqué), la console l'affiche ; un message d'essai réussi
rétablit la liaison.

## Déploiement du LOT 22 — inscriptions sur invitation

La console est publique : sans garde, n'importe qui pourrait y créer un compte parent sur ce
projet. Depuis le LOT 22, une fonction de la base (hook « Before User Created ») décide de
**chaque** création de compte :

- **appareil de l'enfant** (session anonyme) : **toujours accepté** — l'appairage ne casse
  jamais ; la limite de 10 sessions anonymes par heure et par adresse IP (LOT 12, étape b)
  reste la protection contre les abus ;
- **adulte (adresse e-mail)** : accepté seulement si une **invitation en cours** existe pour
  **cette adresse** (créée par le propriétaire dans la page Famille, valable 24 h, ni utilisée
  ni annulée ; majuscules et espaces indifférents), **ou** pendant une **fenêtre d'ouverture**
  que le propriétaire ouvre lui-même (porte de secours, ci-dessous) ;
- **session anonyme qui se donne une adresse e-mail** (autre porte vers un compte adulte,
  `PUT /auth/v1/user`) : même règle — invitation en cours pour cette adresse ou fenêtre
  ouverte, sinon refus ; garde posée sur `auth.users` par la migration elle-même ;
- sinon : refus (`signup_closed`), et la console affiche « Les inscriptions sont réservées aux
  adultes invités par un parent de la famille… ». La réponse est la même dans tous les cas :
  elle ne révèle jamais si une autre adresse est invitée.

Les comptes **déjà créés** ne sont pas concernés (connexion, mot de passe oublié, double
authentification inchangés). Faites les étapes **dans cet ordre** :

**a) Appliquer la migration `0075_l22_inscriptions_sur_invitation.sql`** (`supabase db push`,
   ou le fichier dans le SQL Editor). Rejouable sans risque. Seule, elle ne change rien aux
   inscriptions (le hook n'est pas encore branché) ; seule la garde « session anonyme → compte
   e-mail » est active aussitôt (aucun appareil ne fait cette conversion).

**b) Brancher le hook** — **après** `a` (un hook qui pointe vers une fonction absente fait
   échouer TOUTES les créations de compte, appairages compris) :
   `Authentication` → `Hooks` → **Before User Created** → *Add hook* → type **Postgres** →
   schéma **public** → fonction **hook_before_user_created** → enregistrer et activer.

**c) Vérifier** :
   - SQL Editor :
     ```sql
     select signup_open_until from app.security_settings;              -- vide (NULL) : fenêtre fermée
     select count(*) from pg_trigger where tgname = 'zz_l22_anonymous_conversion';  -- 1
     select has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute');  -- true
     ```
   - `Authentication` → `Sign In / Providers` : **Allow new users to sign up** et **Allow
     anonymous sign-ins** restent **activés** ;
   - appairer un appareil (ou, à défaut, constater que l'écran d'appairage de l'appli enfant
     accepte un code) : rien ne change pour l'enfant ;
   - dans une fenêtre de navigation privée, tenter de créer un compte dans la console avec une
     adresse non invitée : le message « Les inscriptions sont réservées aux adultes invités… »
     s'affiche, et aucun compte n'apparaît dans `Authentication` → `Users`.

**d) Porte de secours du propriétaire** (recréer son propre compte, ou créer le tout premier
   compte d'une nouvelle installation — il n'existe alors aucune famille pour inviter) : dans le
   SQL Editor, ouvrir la fenêtre **30 minutes** au plus,
   ```sql
   update app.security_settings set signup_open_until = now() + interval '30 minutes', updated_at = now();
   ```
   créer le compte dans la console, puis **refermer aussitôt** (sans attendre l'échéance) :
   ```sql
   update app.security_settings set signup_open_until = null, updated_at = now();
   select signup_open_until from app.security_settings;   -- doit être vide (NULL)
   ```
   Pendant la fenêtre, **n'importe qui** connaissant l'adresse de la console peut créer un
   compte : la garder la plus courte possible.

**e) Parcours du second parent** (ou d'un tuteur) :
   1. le **propriétaire**, connecté, ouvre la page **Famille** → « Inviter un adulte », saisit
      l'adresse e-mail de la personne et crée l'invitation ; l'application parent affiche un
      **code** (une seule fois). Tant que l'e-mail automatique n'est pas mis en service
      ([section suivante](#e-mail-dinvitation-automatique-0110)), **rien ne part tout seul** : le
      parent envoie le message en un geste, « Par e-mail » ou « Par WhatsApp » (ou « Copier le
      message »), avec un lien qui ouvre l'écran de création de compte, l'adresse et le code déjà
      remplis. Une fois mis en service, le même message part tout seul de la boîte de
      l'application (« E-mail envoyé à … ») ; les trois boutons restent en secours ;
   2. la personne ouvre la console → « Créer un compte parent » avec **cette adresse-là**, dans
      les **24 h** (une autre adresse est refusée) ;
   3. elle **confirme son adresse** en cliquant le lien reçu par e-mail, puis se connecte.
      Cet e-mail-là vient de Supabase : il ne part vers elle que si un **SMTP** est réglé
      (LOT 15, étape c) ; sinon la création du compte échoue ;
   4. elle saisit le code dans « J'ai reçu un code d'invitation » : elle rejoint la famille.
   Si l'invitation a expiré ou a été annulée avant l'étape 2, le propriétaire en crée une
   nouvelle. Une personne qui a **déjà** un compte saute l'étape 2.

**Retour arrière** : désactiver le hook (`Authentication` → `Hooks` → Before User Created) ;
les inscriptions redeviennent libres, la migration peut rester en place.

## E-mail d'invitation automatique (0110)

Observation n° 19 du parent (27/12/2026) : à l'invitation d'un adulte, un e-mail part tout seul
de la boîte de l'application, avec le code et le nom de celui qui invite. Le code est livré
**dormant** : chaque étape ci-dessous peut être faite seule, et tant qu'il en manque une, rien
ne part et l'application parent garde ses boutons « Par e-mail », « Par WhatsApp » et « Copier ».
Aucune valeur secrète n'est jamais écrite dans le dépôt, un journal ou une PR.

Chemin d'un e-mail : `family_invite_create` (base) → requête **signée** par `pg_net` → fonction
`invite-mail` (ni clé Supabase, ni accès à la base) → boîte d'envoi, **port 465** (TLS).
Le destinataire et le texte sont fixés par le serveur : nom affiché de l'adulte qui invite (à
défaut son adresse), code, lien, échéance. Jamais le nom d'un enfant ni de la famille.

**a) Migration** `0110_invitation_par_email.sql` (`supabase db push`, ou le fichier dans le SQL
Editor ; rejouable). Elle ne touche à aucun texte légal. Vérifier :
```sql
select function_url, app_url, enabled, smtp_ready from app.invite_mail_config;  -- vide, vide, true, false
select name, keep from app.retention_rules where name = 'invitation_mails';     -- 1 day
```
À ce stade, l'application parent (ancienne ou nouvelle) fonctionne comme avant.

**b) Fonction** (sans vérification de JWT : la requête est signée par la base) :
`supabase functions deploy invite-mail --no-verify-jwt --project-ref xjfuaszukuumqxgzitzq`.

**c) Secret de signature** de la fonction (Dashboard → Edge Functions → Secrets) :
`INVITE_HMAC_SECRET` = résultat de `select hmac_secret from app.invite_mail_config;`
(le lire et le coller sans le noter ailleurs).

**d) Secrets de la boîte d'envoi — à faire par le parent**, connecté à la boîte Gmail qui envoie
déjà les e-mails de l'application (celle de l'étape c du LOT 15) :
   1. ouvrir `https://myaccount.google.com/apppasswords` (la validation en deux étapes doit
      être activée sur ce compte Google) ;
   2. nom : « Invitations » → **Créer** → copier les 16 lettres affichées ;
   3. Supabase → Edge Functions → Secrets : `INVITE_SMTP_USER` = l'adresse de la boîte,
      `INVITE_SMTP_PASS` = les 16 lettres → **Enregistrer**.
   Ce mot de passe d'application est **distinct** de celui réglé dans `Authentication` →
   `SMTP Settings` (qu'aucune fonction ne peut lire) : le révoquer côté Google n'arrête que les
   invitations. Autre boîte que Gmail : ajouter `INVITE_SMTP_HOST` (le port reste 465).

**e) Brancher la base** (SQL Editor), avec l'adresse de la fonction et celle de l'application
parent (celle de la « Site URL », avec sa barre oblique finale) :
```sql
select app.invite_mail_configure(
  'https://xjfuaszukuumqxgzitzq.supabase.co/functions/v1/invite-mail',
  'https://<compte>.github.io/controle-parental/');
-- une quinzaine de secondes plus tard :
select app.invite_mail_probe();
select smtp_ready, probe_error from app.invite_mail_config;   -- true, vide
```
`smtp_ready = false` : les secrets de l'étape d manquent (ou sont mal nommés) ; les corriger,
puis refaire cette étape e en entier. `probe_error` rempli : la fonction n'a pas répondu (pas
déployée, ou `INVITE_HMAC_SECRET` différent du secret de la base → `http_401`). La sonde ne
contacte pas la boîte d'envoi : elle dit seulement si les secrets sont posés.

**f) Essai réel — c'est lui qui prouve que le port 465 passe depuis une Edge Function** (la
documentation de Supabase ne ferme que les ports 25 et 587 ; rien d'autre ne le garantit) :
   1. le parent, page **Famille** → « Inviter un adulte » → **sa propre seconde adresse** ;
   2. attendu en quelques secondes : « E-mail envoyé à … », et l'e-mail dans la boîte de
      réception (sinon dans le courrier indésirable) ; il vient de la boîte de l'application et
      se retrouve dans ses « Messages envoyés » ;
   3. ouvrir le lien de l'e-mail : l'écran de création de compte s'ouvre, adresse et code remplis ;
   4. si l'application parent montre à la place les boutons de secours (« L'e-mail n'est pas
      parti tout seul cette fois ») :
      ```sql
      select status, last_error, provider_status, created_at
        from app.invitation_mails order by created_at desc limit 5;
      ```
      | `last_error` | Cause | Que faire |
      |---|---|---|
      | `connect` ou `timeout` | la fonction ne joint pas la boîte d'envoi : **port 465 fermé** ou serveur injoignable | l'e-mail automatique n'est pas possible par ce chemin : couper (h) et garder les boutons de secours ; le signaler |
      | `auth_535` (ou `auth_534`) | adresse ou mot de passe d'application refusés | refaire l'étape d |
      | `rcpt_550`… | adresse invitée refusée par la boîte d'envoi | vérifier l'adresse saisie |
      | `greeting_421`, ou un mot fini par un code 4xx (`end_452`…) | boîte d'envoi saturée ou indisponible | « Renvoyer » plus tard |
      | `http_401` | `INVITE_HMAC_SECRET` ≠ secret de la base | refaire l'étape c |
      | `not_configured` | secrets de la boîte d'envoi retirés depuis la sonde | refaire les étapes d et e |
      | `no_response`, `http_404`, `http_500`… | fonction en panne ou non déployée | refaire l'étape b, lire les journaux de la fonction |
      Les journaux de la fonction ne contiennent jamais le code, l'adresse ni le mot de passe.
   5. annuler l'invitation d'essai (« Annuler » dans « Invitations en attente »).

**g) Plafonds** (ligne unique `app.invite_mail_config`, modifiables par SQL) : `address_daily_cap`
(3 e-mails par adresse et par 24 h, toutes familles confondues), `family_daily_cap` (10 par
famille), `project_daily_cap` (50 pour tout le service). Au-delà, l'invitation est créée mais
l'e-mail ne part pas : le parent utilise les boutons de secours. Le suivi
(`app.invitation_mails`) ne garde ni le code ni l'adresse et s'efface après 24 h.

**h) Couper, tourner le secret.** Couper sans rien défaire :
`update app.invite_mail_config set enabled = false;` (rétablir : étape e). Rotation du secret de
signature : `select app.invite_mail_rotate_secret();` puis reporter aussitôt la nouvelle valeur
dans `INVITE_HMAC_SECRET` (entre-temps, les boutons de secours servent).

**Retour arrière** : étape h (couper) ; la migration peut rester en place. Supprimer la fonction
ou ses secrets a le même effet.

## Edge Functions déployées

| Fonction | `verify_jwt` | Rôle |
|----------|:---:|------|
| `create-family` | ✅ | **À supprimer** (étape d) → RPC `public.create_family` |
| `pairing-start` | ✅ | **À supprimer** (étape d) → RPC `public.pairing_start` |
| `pairing-complete` | ❌ (public) | **À supprimer** (étape d) → session anonyme + RPC `public.pairing_complete` |
| `dispatch-push` | ✅ | **À supprimer** (LOT 14) — ne pouvait rien envoyer |
| `push-send` | ❌ (requête signée HMAC) | Notifications Web Push aux parents — mise en service : `docs/17-ALERTES-PARENT.md` §9 |
| `sos-relay` | ❌ (requête signée HMAC) | LOT 20 — SOS relayé par SMS / WhatsApp (Twilio) — mise en service : « Déploiement du LOT 20 » ci-dessous |
| `invite-mail` | ❌ (requête signée HMAC) | 0110 — e-mail d'invitation d'un adulte, par la boîte de l'application (SMTP, port 465) — mise en service : « E-mail d'invitation automatique » ci-dessus |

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
