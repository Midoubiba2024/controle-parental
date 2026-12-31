# LOT 8b — Rétention des données & droits RGPD (K9/K10)

> Politique **écrite et publiée** de conservation et d'exercice des droits
> (RGPD art. 5‑1‑e, 15, 17). Analyse d'ingénierie — **pas un avis juridique** :
> à faire valider par le DPO/juriste (voir [`02-CONFORMITE.md`](02-CONFORMITE.md)).

Rappel des lignes rouges (inchangées) : **métadonnées/agrégats uniquement**, jamais
de contenu de tiers ; transparence ; minimisation ; conservation **bornée**.

---

## 1. Politique de rétention (K9)

Les données anciennes sont **purgées automatiquement** par type, par une fonction
Postgres `app.run_data_retention()` déclenchée **quotidiennement** via `pg_cron`
(03:15 UTC). La fonction est `SECURITY DEFINER`, `search_path` figé, `EXECUTE`
révoqué à `public`/`anon`. Source : [`../supabase/migrations/0021_l8_retention_pg_cron.sql`](../supabase/migrations/0021_l8_retention_pg_cron.sql).

| Donnée (table) | Conservation | Base / justification |
|----------------|--------------|----------------------|
| `location_fixes` | **réglable par enfant** (`location_settings.retention_days`, défaut **90 j** depuis le Lot B4 ; l'application parent propose 7, 30 ou 90 j) | Données sensibles ; durée choisie par le parent, courte par défaut. Le réglage ne vaut que pour l'avenir (allonger ne fait rien revenir, raccourcir supprime à la passe suivante) : la page Localisation le dit, annonce « Vous gardez N jours : rien avant le … » quand la période demandée remonte plus loin, et donne l'ordre de grandeur des positions gardées dès 20 000 (fréquence serrée × longue durée). Lecture par période bornée à 92 j (0109, docs/08 §4 bis). |
| `domain_events` | **réglable par enfant** (`filter_policy.retention_days`, défaut **30 j**) | Journal de domaines (métadonnées de filtrage). |
| `filter_state_events` | **30 j** | Par appareil, début, durée, motif connu et reprise. Aucun nom de site ou d’application. Les alertes du filtre suivent la durée habituelle de 90 jours. Le dernier numéro reçu, sans date ni motif, évite de rejouer une ancienne coupure. |
| `device_status` | **30 j** | Relevés batterie/stockage, fort volume, faible valeur dans le temps. |
| `comm_events` | **90 j** | Métadonnées d'appels. Depuis le Lot B2, le numéro entier des nouveaux appels est chiffré dans `app.call_full_numbers` et effacé immédiatement à l'arrêt du partage ; l'historique antérieur garde ses 4 derniers chiffres. Les SMS ne sont jamais collectés ; jamais de contenu ni de carnet d'adresses. |
| `app.call_full_numbers` | avec l'appel, **90 j au plus** ; **immédiat** à l'arrêt/refus | Numéros entiers chiffrés côté serveur (Lot B2), aucune lecture directe par un client ; cascade avec `comm_events`. |
| `call_contacts` | tant que le profil ou le nom existe | Noms choisis par le parent pour les correspondants (Lot 39), jamais lus dans le carnet de l'enfant. |
| `call_consent_requests` (traitées / annulées) | **365 j** | LOT 38 (docs/26). Demandes d'accord du parent pour le détail des appels. Une demande **en attente** n'est jamais purgée. |
| `call_sharing` | **365 j** après le retrait du téléphone | LOT 38 (docs/26). Choix de l'enfant pour le détail de ses appels, par téléphone appairé. |
| `geofence_events` | **90 j** | Transitions de zones. |
| `safety_signals` | **90 j** | Alertes de métadonnées on‑device (ado). |
| `safety_alerts` | **90 j** | Batterie faible, etc. |
| `app.device_day_usage` | **2 j** | Limite commune : temps compté du jour par appareil (sommes, sans horaire), seulement si l'enfant a plusieurs appareils. |
| `usage_daily` | **180 j** | Agrégats journaliers de temps d'écran (tendances). |
| `time_grants` | **180 j** | Bonus de temps accordés. |
| `commands` | **30 j** | Commandes transitoires (souvent déjà expirées). |
| `messages` | **90 j** depuis le Lot B6 | Messagerie interne parent↔enfant. |
| `message_attachments` | **30 j** ; purge anticipée possible sous pression du stockage | Métadonnées et fichiers privés de la messagerie interne (Lot B3). Liens signés courts ; nettoyage sous RLS à l'ouverture de la messagerie et effacement des semaines anciennes par la maintenance. |
| `sos_events` | **365 j** | Épisodes de sécurité — conservés un an. |
| `privacy_pauses` | **90 j après clôture** | Métadonnées de durée (K8). |
| `app.device_endings` (LOT 13d) | **30 j** après la fin de l'appareil | Trace minimale « cet appareil a été retiré / effacé » : identifiant de l'appareil, identifiant de son compte anonyme, raison (`parent_removed`, `erased`, ou `majority` — LOT 15, fin de supervision à 18 ans), date. Aucune autre donnée de l'enfant (la raison `majority` indique seulement qu'il a atteint 18 ans). **Finalité** : permettre au téléphone, quand il se reconnecte, de savoir avec certitude qu'il doit rendre le mode Renforcé (statut de propriétaire de l'appareil) — sans elle, il resterait impossible à désinstaller sans réinitialisation. Inaccessible aux comptes (RLS sans policy). Purgée par `app.purge_orphan_device_users`. |
| Comptes anonymes des appareils retirés (`auth.users`) | **jusqu'à 30 j** après le retrait (au moins 7 j après création) | Sans appartenance ni appareil actif, ils ne donnent plus aucun accès ; conservés tant qu'une trace `device_endings` récente existe, pour que le téléphone puisse la lire en se reconnectant, puis purgés par `app.purge_orphan_device_users` (planification : `SETUP.md`). |
| `audit_log` | **730 j** | **Conservé le plus longtemps** : traçabilité (K3), responsabilité RGPD. Purgé par la passe quotidienne depuis le LOT 15 (0050). |
| `app_inventory` (désinstallées) | **90 j après `removed_at`** | LOT 15. Les applications encore installées restent tant que le profil existe. |
| `requests` (traitées / annulées) | **180 j** | LOT 15. Une demande **en attente** n'est jamais purgée. |
| `pairing_codes` | **30 j après usage ou expiration** | LOT 15. Empreintes seulement, jamais le code. |
| `family_invitations` | **30 j après usage, annulation ou expiration** | LOT 15. Contient l'adresse e-mail de l'invité (tiers). |
| `app.invitation_mails` (suivi des e-mails d'invitation) | **24 h** | Migration 0110. État de l'envoi (posté, envoyé, non envoyé), un mot court en cas d'échec, et une **empreinte** de l'adresse invitée pour le plafond (3 e-mails par adresse en 24 h). **Ni le code, ni l'adresse en clair.** Sans clé étrangère, comme `app.relay_attempts` : effacer une invitation ou une famille ne remet pas le plafond à zéro ; les lignes ne désignent plus rien et partent à la purge quotidienne. Inaccessible aux comptes. |
| `data_requests` (closes) | **365 j** | LOT 15. Preuve de la réponse donnée à l'enfant. |
| `child_notices` | **90 j après lecture**, 365 j sinon | LOT 15. Notes d'âge au parent. |
| `consents` | **tant que le profil existe** | LOT 15. Registre en ajout seul (preuve des accords). |
| essais de codes (`app.invitation_attempts`, `app.mfa_recovery_attempts`) | **24 h** | LOT 15. Anti force brute. |
| profil d'un enfant **devenu majeur** | **90 j après l'arrêt** | LOT 15 (K11) : arrêt automatique de la supervision le jour des 18 ans, puis effacement du profil et de toutes ses données. |
| `parent_alerts` (centre d'alertes) | **90 j** ; SOS et fin de SOS : **365 j** | LOT 14 (`app.run_alert_retention`, 0044). Type, heure, court détail (zone, applications, batterie, catégorie et gravité), état de la notification ; jamais le texte d'un message. Incluses dans l'export de l'enfant (0051). |
| `parent_alert_reads` | **avec l'alerte** | LOT 14. Qui a lu quelle alerte, et quand. |
| `app.parent_watch` (console ouverte sur un enfant) | **1 jour** | LOT 30. Deux échéances par enfant, réécrites tant que la console est ouverte ; ni auteur, ni historique. |
| `app.push_outbox` (file d'envoi) | **7 j** | LOT 14. Contient le prénom de l'enfant et le type d'alerte (charge utile de la notification). |
| `app.push_subscriptions` | **jusqu'au retrait** ; **30 j** après l'expiration | LOT 14. Adresse d'abonnement du navigateur du parent, clés de chiffrement, nom d'appareil. |
| `alert_preferences` | **tant que le compte existe** | LOT 14. Choix de notification par type d'alerte. |
| `app.alert_errors` | **30 j** | LOT 14. Erreurs techniques des déclencheurs d'alertes. |
| `cron.job_run_details` | **7 j** | LOT 14. Historique de toutes les tâches planifiées. |
| requêtes `pg_net` (`net.http_request_queue`, `net._http_response`) | le temps de l'envoi ; réponses : `pg_net.ttl` (6 h par défaut) | LOT 14. Le corps d'une requête d'envoi contient l'adresse d'abonnement, les clés et la charge utile (prénom, type d'alerte) ; la réponse, seulement le résultat. Hors de portée des clés étrangères : l'effacement d'un enfant ne les vise pas, leur durée de vie courte borne l'exposition. |

**Registre (LOT 15)** : les règles simples « table + date + durée » vivent dans
`app.retention_rules` (une ligne par règle, écrite par une migration). Un lot qui
crée une table n'a plus à redéfinir `app.run_data_retention()` : il insère sa
règle (exemple en tête de `0050_l15_conservation.sql`). Une règle invalide
n'interrompt pas la purge (`<nom>_error` dans le compte rendu). La même passe
appelle `app.run_age_maintenance()` (tranches d'âge, rappels, fin à 18 ans) et
`app.run_alert_retention()` (alertes du LOT 14, aussi planifiée seule à 03:40 UTC,
`alerts-retention`) : le dernier passage affiché par la console couvre donc aussi les alertes.

**Observabilité** : `app.run_data_retention()` renvoie un JSON
`{table: lignes_supprimées}` (dernier passage et compte rendu : `app.maintenance_state`,
affichés par la console) ; l'historique des exécutions planifiées est visible
dans `cron.job_run_details` (7 derniers jours : purgé par `app.run_alert_retention`).

> Les durées ci‑dessus sont des **choix d'ingénierie raisonnables** à faire
> confirmer par le DPO. Les deux durées « localisation » et « filtrage » sont déjà
> **réglables par le parent** depuis la console (onglets Localisation / Filtrage).

---

## 2. Droits d'accès et d'effacement (K10)

Exposés dans la console, onglet **Confidentialité** (par enfant). Trois RPC
`public` (SECURITY **INVOKER** — s'exécutent sous la RLS de l'appelant, doublées
d'un contrôle explicite d'autorité parentale). Source :
[`../supabase/migrations/0022_l8_rgpd_export_erase.sql`](../supabase/migrations/0022_l8_rgpd_export_erase.sql).

- **Export (droit d'accès / portabilité)** — `export_child_data(child)` : renvoie
  **tout** l'enregistrement de l'enfant en JSON (toutes les tables le concernant).
  La console télécharge le fichier côté navigateur. L'accès est **journalisé**
  (`audit_log`, action `rgpd.export`). L'enfant est informé dans « Mes données » que ses parents peuvent tout exporter.
  *Déjà appliqué en live.*
- **Effacement enfant (droit à l'effacement)** — `rgpd_delete_child(child)` :
  supprime l'enfant ; les FK `ON DELETE CASCADE` effacent toutes ses données. La
  famille demeure. **Double confirmation** dans la console (saisie du prénom).
- **Effacement famille** — `rgpd_delete_family(family)` : supprime toute la famille
  (réservé à l'`owner`). **Double confirmation** (saisie du nom du foyer).
- **LOT 15** — **export lisible** (page HTML imprimable générée dans le navigateur,
  mêmes données que le JSON) ; **rectification** du prénom et de la date de
  naissance (page Famille) ; **demandes de l'enfant** (copie ou effacement) via
  `child_request_data`, traitées par le parent (`data_request_handle`, motif
  obligatoire en cas de refus, délai affiché d'un mois) — l'écran Android arrive
  dans un lot ultérieur (contrat : [`18-COMPTE-CONFORMITE.md`](18-COMPTE-CONFORMITE.md) §2) ;
  **suppression du compte parent** (`delete_my_account`, décision exigée pour
  chaque famille dont il est le dernier propriétaire).

> L'effacement repose sur les cascades FK. **DEUX prérequis** (bloc **§3‑A**
> ci‑dessous) conditionnent son fonctionnement, à appliquer avant toute suppression :
> **(1)** retirer le trigger résiduel `trg_audit_no_delete` (il bloque la cascade
> `ON DELETE CASCADE` vers `audit_log`) ; **(2)** remplacer la fonction
> `app.audit_log_immutable` (migration 0025) car la FK `subject_child_id … ON DELETE
> SET NULL` déclenche un UPDATE interne d'`audit_log` refusé par `trg_audit_no_update`.
> Sans ces deux étapes, l'effacement RGPD avorte systématiquement.

---

## 3. Actions manuelles du propriétaire (SQL Editor / `supabase db push`)

Ces opérations sont **privilégiées ou destructives** : elles ne peuvent pas être
appliquées par l'outil d'édition automatisé (garde‑fous anti‑mass‑delete /
anti‑altération d'audit / IaC). Le propriétaire les exécute lui‑même dans
**Supabase → SQL Editor** (ou via `supabase db push` depuis le dépôt). Tout est
**idempotent** et ré‑exécutable sans risque.

Déjà en live (appliqué automatiquement, non destructif) : la fonction d'export
`export_child_data`, les **index couvrants de clés étrangères** (migration 0023,
partie index) et les **colonnes `perm_*`** de `device_status` (migration 0024).
Il reste à appliquer, dans l'ordre :

### A. Nettoyage des résidus L0/L1 + déblocage de l'audit — **à faire en premier**

Retire la table sonde sans RLS (seul finding de sécurité restant), la colonne de
nom de contact en clair (minimisation), le trigger qui bloque la cascade DELETE, et
remplace la fonction d'immuabilité pour tolérer la seule action `ON DELETE SET NULL`.

```sql
-- 1) Sonde d'écriture L1 (table sans RLS — finding get_advisors(security)).
drop table if exists public._l1_write_probe;
-- 2) Colonne de nom de contact (toujours NULL depuis le durcissement L1).
alter table public.comm_events drop column if exists counterparty_label;
-- 3) Trigger anti-DELETE résiduel sur audit_log (débloque la cascade K9/K10).
--    L'immutabilité du CONTENU reste assurée par trg_audit_no_update (BEFORE UPDATE)
--    et la RLS (aucune policy DELETE pour 'authenticated').
drop trigger if exists trg_audit_no_delete on public.audit_log;

-- 4) (migration 0025) Fonction d'immuabilité tolérant la SEULE action référentielle
--    ON DELETE SET NULL sur subject_child_id (sinon l'UPDATE interne déclenché par
--    l'effacement d'un enfant est refusé par trg_audit_no_update → l'effacement RGPD
--    avorte). Tout autre UPDATE reste interdit (append-only du CONTENU préservé).
create or replace function app.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $func$
begin
  if tg_op = 'UPDATE'
     and old.subject_child_id is not null
     and new.subject_child_id is null
     and (to_jsonb(new) - 'subject_child_id') = (to_jsonb(old) - 'subject_child_id')
  then
    return new;
  end if;
  raise exception 'audit_log est append-only : % interdit', tg_op;
end;
$func$;
```

Effet : `get_advisors(security)` ne remonte **plus aucun finding** ; l'effacement
RGPD (K10) et la purge d'`audit_log` (§3‑E) deviennent réellement possibles (les deux
triggers d'audit sont désormais compatibles avec les actions de suppression légitimes,
tout en gardant le journal append-only pour le contenu).

### B. Corrections RLS additives (migration 0023, partie policies)

Corrige deux `WITH CHECK` d'INSERT qui contenaient une **tautologie** (`x = x`),
laissant référencer une entité d'une **autre famille**. Purement un resserrement.

```sql
alter policy commands_insert on public.commands
  with check (
    app.is_parent_of(family_id)
    and family_id = (select c.family_id from public.children c where c.id = commands.child_id)
    and exists (
      select 1 from public.devices d
      where d.id = commands.device_id
        and d.child_id = commands.child_id
        and d.family_id = commands.family_id
    )
  );

alter policy child_schedules_insert on public.child_schedules
  with check (
    app.is_parent_of(family_id)
    and family_id = (select c.family_id from public.children c where c.id = child_schedules.child_id)
    and exists (
      select 1 from public.schedules s
      where s.id = child_schedules.schedule_id
        and s.family_id = child_schedules.family_id
    )
  );
```

### C. Fonctions K9/K10 (migrations 0021 et 0022)

Appliquer les deux fichiers de migration (ils ne contiennent que des
`create or replace function` + `revoke`/`grant`, idempotents) :

- [`supabase/migrations/0021_l8_retention_pg_cron.sql`](../supabase/migrations/0021_l8_retention_pg_cron.sql) → crée `app.run_data_retention()`.
- [`supabase/migrations/0022_l8_rgpd_export_erase.sql`](../supabase/migrations/0022_l8_rgpd_export_erase.sql) → crée les 3 RPC RGPD (l'export est déjà en live ; le `create or replace` est sans effet, les fonctions d'effacement sont ajoutées).

Le plus simple : copier‑coller chaque fichier entier dans le SQL Editor.

### D. Activer pg_cron et planifier la purge quotidienne

1. **Dashboard → Database → Extensions** : activer **`pg_cron`**.
2. Puis, dans le SQL Editor (idempotent — `cron.schedule` remplace le job de même nom) :

```sql
create extension if not exists pg_cron;
select cron.schedule(
  'data-retention-daily', '15 3 * * *',
  $cron$ select app.run_data_retention(); $cron$
);
```

Vérifier : `select jobname, schedule, active from cron.job;` puis, après le premier
déclenchement, `select * from cron.job_run_details order by start_time desc limit 5;`.
Test immédiat possible : `select app.run_data_retention();` (renvoie le JSON des
compteurs ; `0` partout sur une base sans données anciennes).

### E. ~~(Optionnel) Purge de `audit_log` au‑delà de 730 j~~ — remplacé par le LOT 15

Depuis la migration 0050, la purge du journal au-delà de 730 jours fait partie de
`app.run_data_retention()` (tâche `data-retention-daily` déjà planifiée). Si la
tâche ci-dessous avait été créée, la retirer : `select cron.unschedule('audit-retention-daily');`
(sans conséquence si elle n'existe pas : vérifier d'abord `select jobname from cron.job;`).
Ancien bloc, pour mémoire :

```sql
select cron.schedule(
  'audit-retention-daily', '30 3 * * *',
  $cron$ delete from public.audit_log where created_at < now() - interval '730 days'; $cron$
);
```

---

## 4. Vérifications post‑application (checklist propriétaire)

- `get_advisors(security)` → **0 finding** (la sonde `_l1_write_probe` a disparu).
- `select app.run_data_retention();` → renvoie un JSON de compteurs (pas d'erreur).
- `select jobname, active from cron.job;` → `data-retention-daily` actif.
- Console → onglet **Confidentialité** : l'export télécharge un JSON ; la
  suppression (après double confirmation) retire bien l'enfant **sans erreur**
  (valide que le déblocage §3‑A — trigger DELETE retiré + fonction 0025 — est en place ;
  avant, l'effacement avortait sur `audit_log est append-only`).
- `pg_policies` : `commands_insert` et `child_schedules_insert` ne contiennent plus
  de `x = x`.

---

## 5. Robustesse au redémarrage & signalement de révocation (tranche 2)

### Reprise au boot / après mise à jour (report L8a)

- `BootReceiver` écoute désormais **`BOOT_COMPLETED` ET `MY_PACKAGE_REPLACED`** :
  après un redémarrage **ou une mise à jour de l'app**, il relance la supervision
  (FGS `dataSync`, jamais `location` depuis le boot — contrainte Android 14/15,
  try/catch L3 conservé), ré-enregistre les geofences, et **relance le filtrage**.
- **Relance du VpnService de filtrage** : l'état « filtrage voulu » est persisté
  (`SupervisionStore.filterDesired`, mis à `true` quand le tunnel s'établit, `false`
  sur arrêt explicite / révocation). Au boot, `LocalDnsVpnService.restartIfDesired()`
  redémarre le tunnel **best-effort** si le consentement VPN persiste
  (`VpnService.prepare == null`) — tout est `runCatching`, aucun risque de plantage.
- **Chemin FIABLE (recommandé)** : le **VPN « always-on » système**, qu'Android
  relance lui-même au boot (hors contrainte FGS-depuis-boot).
  - **Mode Renforcé (device owner)** : automatique — à l'activation du filtrage,
    l'app s'enregistre via `DevicePolicyManager.setAlwaysOnVpnPackage(... lockdown=false)`.
    `lockdown=false` est impératif : on ne bloque JAMAIS le trafic quand le VPN est
    absent (fail-open, DNS-only ; 112 et connectivité jamais entravés).
  - **Mode Standard** : à activer **manuellement une fois** côté appareil —
    Réglages → Réseau/VPN → (roue) → **VPN permanent** sur « Contrôle parental »,
    **sans** « Bloquer les connexions sans VPN ». Le filtrage repart alors seul à
    chaque redémarrage. À défaut, la relance best-effort ci-dessus s'applique, et si
    elle échoue l'état « inactif » remonte au parent (transparence, ci-dessous).

### Signalement transparent du retrait d'une autorisation

Quand l'enfant révoque une protection, le parent le voit — jamais de contenu, juste
un état :

- **Accès à l'usage, superposition, notifications, localisation** : chaque relevé
  `device_status` porte l'état de ces permissions (colonnes `perm_*`, migration 0024,
  déjà en live). La console affiche une bannière **« ⚠️ Une protection est
  désactivée »** dès qu'une d'elles est `false`.
- **Administrateur de l'appareil, supervision arrêtée** (LOT 13d) : colonnes
  `perm_device_admin` et `supervision_state` (migration 0034) ; voir
  `docs/15-LOT13-FIABILITE.md` §1.5 et §3.
- **VPN de filtrage** : déjà couvert par `filter_status.vpn_active` /
  `last_revoked_at` (onglet Filtrage) — `onRevoke()` le signale immédiatement.
- **Accès aux notifications (analyse ado L6)** : déjà couvert par
  `safety_status.analysis_active` / `last_revoked_at` (onglet Sécurité ado).

Aucune de ces remontées ne contient de contenu : seulement des booléens d'état et des
horodatages (lignes rouges respectées).

---

## 6. Place sur le serveur : la jauge de la base (27/12/2026, migration 0111)

La base de l'offre gratuite de l'hébergeur est limitée en taille. Les positions (jusqu'à
90 jours), les photos jointes à un SOS, le journal des sites et les messages la remplissent
peu à peu ; pleine, elle peut refuser d'enregistrer, y compris un SOS. Rien ne le montrait.

**Serveur** — `public.database_usage(p_family)`
([`0111_jauge_de_la_base.sql`](../supabase/migrations/0111_jauge_de_la_base.sql)) : lecture
seule, `SECURITY DEFINER`, `search_path` fixé, réservée aux **adultes de la famille**
(`app.is_parent_of` ; l'appareil de l'enfant, une autre famille et un visiteur sans compte
sont refusés, SQLSTATE 42501). Elle rend :

| Champ | Ce que c'est |
|---|---|
| `database_bytes` | Taille de **toutes** les bases du serveur, comptée comme l'hébergeur la compte (somme de `pg_database_size`). Un total : il ne dit rien de personne. |
| `limit_bytes` | `app.database_limit_bytes()` : **500 Mo** (500 × 1024 × 1024 octets), la taille comprise dans l'offre gratuite, relevée le 27/12/2026. **Une constante documentée, pas une promesse** : si l'offre change, une migration remplace cette fonction (et l'essai `scripts/test-logic-jauge.mjs` de l'application parent, qui la relit). |
| `family` | Part **estimée** de la famille dans les quatre grosses tables : `locations` (`location_fixes`), `sos_photos` (`sos_photos` et `app.sos_photo_blobs`, au prorata du poids des images), `web` (`domain_events`), `messages`. Place de la table, index compris, × lignes de la famille / lignes de la table. **Rien d'une autre famille** : sans ligne à soi, 0. |
| `measured_at` | Heure de la mesure. |

Rien de nouveau n'est relevé ni conservé : la fonction mesure ce qui existe déjà. Aucune
table, donc aucune politique RLS à ajouter.

**Application parent** — Réglages → « À propos » → « Place sur le serveur »
(`src/components/settings/ServerSpace.tsx`, règles : `src/lib/databaseUsage.ts`) :

* une ligne simple, « Place utilisée sur le serveur : 82 Mo sur 500 Mo », une barre, et le
  détail de la famille (« Positions », « Photos des SOS », « Journal des sites »,
  « Messages ») ;
* **attention à 70 %** de la limite, **alerte à 85 %** (« limite dépassée » à 100 %) :
  l'état est écrit en toutes lettres, avec une icône, et remonte dans l'en-tête de la partie
  « À propos », ouverte ou fermée ; une phrase dit quoi faire — réduire la durée de
  conservation des positions (« Localisation » → « Partage de position »), ou effacer un
  historique (`docs/25-EFFACER-HISTORIQUES.md`) ;
* les Mo et le pourcentage sont arrondis vers le bas : l'écran n'annonce jamais un seuil
  qui n'est pas atteint ;
* **serveur pas encore à jour** (fonction absente : `PGRST202`, `42883`), compte qui n'y a
  pas droit (`42501`) ou réponse vide : rien ne s'affiche, sans erreur. Lecture en échec :
  « pas lue pour l'instant », jamais un chiffre inventé.

**À savoir — un effacement ne fait pas toujours baisser les chiffres.** PostgreSQL garde la
place libérée pour les lignes qui s'enregistreront ensuite ; il ne la rend au système que si
la fin de la table est vide (cas d'un « Tout effacer… », après le passage de l'autovacuum),
et les index ne rétrécissent pas. Après une conservation réduite ou un effacement partiel, le
chiffre du haut **cesse de monter** mais ne redescend pas. Le détail de la famille répartit
la place de chaque table au prorata des lignes : il tombe à 0 quand il ne reste aucune ligne
à la famille, mais une famille seule dans la base garde la même part après un effacement
partiel. L'écran le dit (« ces chiffres ne baissent pas toujours… L'important est qu'ils
cessent de monter ») : il ne promet aucune baisse. Rendre la place tout de suite demande un
`VACUUM FULL` de la table, lancé par la personne qui administre le serveur (éditeur SQL de
l'hébergeur) ; l'application ne le fait pas.

**Essais** : `supabase/tests/51_jauge_test.sql` (droits, total, parts au prorata, rien
d'une autre famille, effacement entier et partiel, lecture seule), `apps/parent-web/scripts/test-logic-jauge.mjs`
(seuils, arrondis, réponses incomplètes), `apps/parent-web/e2e/jauge.mjs` (les trois états,
fonction absente, lecture en échec, téléphone, texte à 200 %).
