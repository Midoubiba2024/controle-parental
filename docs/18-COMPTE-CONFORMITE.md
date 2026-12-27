# LOT 15 — Compte parent et conformité

Source de vérité côté serveur : migrations `supabase/migrations/0045` à `0054`,
banc de test `supabase/tests/run.sh` (fichiers `15_compte_conformite_test.sql`,
`15b_compte_conformite_revue_test.sql`, `15c_alertes_conformite_test.sql`). Côté console :
`apps/parent-web/src/lib/{account,accountLogic,family,legal,exportHtml}.ts`, écrans
`components/auth/*`, `components/family/*`, `components/privacy/*`,
`components/settings/AccountSection.tsx`. Tests : `npm run test:logic`,
`npm run e2e:lot15`.

> Analyse d'ingénierie, **pas un avis juridique** (voir [`02-CONFORMITE.md`](02-CONFORMITE.md)).

---

## 1. Décisions

### 1.1 Double authentification : fortement proposée, puis exigée par le serveur

- **Proposée** à la première connexion de chaque compte (écran dédié, deux minutes,
  bouton « Plus tard »), puis rappelée en permanence dans la console tant qu'elle
  n'est pas active. Elle n'est **pas imposée** à la création du compte : un parent
  non technicien qui perd son téléphone ne doit pas perdre l'accès à la
  supervision de son enfant (ni à son bouton SOS).
- **Exigée par la base** dès qu'elle est activée : `app.mfa_ok()` (0045) refuse
  un jeton de niveau `aal1` pour un compte qui a un facteur TOTP vérifié. La règle
  est appliquée deux fois :
  1. dans les helpers `app.is_parent_of / is_owner_of / is_member_of`, donc dans
     **toutes** les règles d'accès existantes et futures ;
  2. par une règle **restrictive** `mfa_required` posée sur chaque table publique
     protégée par RLS (`app.apply_mfa_policies()`, rejouée par 0052 ; à rappeler
     si un lot ajoute des tables : `select app.apply_mfa_policies();`).
  Les RPC `SECURITY DEFINER`, qui contournent la RLS, appellent `app.assert_adult()`
  (anonyme, appareil, enfant refusés ; niveau insuffisant → `mfa_required`) ; la
  création d'un code d'appairage est en plus gardée par un déclencheur.
- **Comptes d'appareils (sessions anonymes, comptes liés à un appareil, comptes
  enfant historiques) : non concernés** — `app.mfa_ok()` est toujours vrai pour
  eux ; l'appairage et la collecte sont inchangés (banc : B0, B5, B9).
- **Interrupteur « obligatoire »** : `app.security_settings.mfa_mode` vaut
  `opt_in` (défaut, ci-dessus) ou `required`. En mode `required`, un adulte sans
  facteur vérifié ne lit plus rien ; la console lui impose l'inscription (sans
  « Plus tard ») et masque « Désactiver ». C'est la seule parade à un risque réel
  du mode `opt_in` : quelqu'un qui a volé le mot de passe d'un compte **sans**
  facteur peut y inscrire **son** facteur et enfermer le parent dehors. Docs/02 et
  docs/03 demandent l'obligation : **basculer en `required` dès que les parents de
  la famille ont activé la leur** (SETUP.md, LOT 15 étape j).
- **Codes de secours** (Supabase n'en fournit pas) : 8 codes de 10 caractères
  Crockford, affichés **une seule fois**, stockés hachés (bcrypt), dans le schéma
  `app` sans aucun accès client. Un code valide **retire** la double
  authentification du compte (le parent repasse au mot de passe seul, la console
  lui propose de la réactiver) ; 5 essais par 15 minutes ; utilisation inscrite au
  journal de chaque famille. Sans code : seule la personne qui administre le
  projet Supabase peut retirer le facteur (texte affiché dans la console).

### 1.2 Mot de passe oublié sur GitHub Pages

Flux « implicite » de Supabase Auth : `resetPasswordForEmail(email, { redirectTo })`
avec `redirectTo` = **l'adresse de la page elle-même** (`origin + pathname`, donc
`https://midoubiba2024.github.io/controle-parental/`) : aucune route serveur,
compatible avec les chemins relatifs. Au retour, `lib/authCallback.ts` lit le
fragment **avant** que le client ne l'efface (`type=recovery` → écran « Nouveau
mot de passe » ; `error_code=otp_expired` → message « lien expiré » sur l'écran de
connexion). Si le compte a une double authentification, le code à 6 chiffres est
demandé d'abord (Supabase Auth l'exige pour changer le mot de passe). Le message
après la demande est le même que le compte existe ou non.

### 1.3 Second parent : invitation par code lié à l'adresse e-mail

Même mécanique que l'appairage (0031) : 10 caractères base32 Crockford, saisie
tolérante, empreinte SHA-256 avec le sel de la base, usage unique, 5 essais par
15 minutes et par compte, aucun oracle. En plus : le code est **lié à l'adresse
e-mail** invitée (un code intercepté ne sert à rien sans ce compte, e-mail
confirmé) et vaut **24 h** (le temps de créer un compte). Une invitation active
par adresse, 5 au plus par famille. Le journal enregistre le rôle proposé, jamais
l'adresse. **Un compte d'appareil ne peut jamais accepter** (claim du jeton,
`auth.users.is_anonymous`, lien à un appareil, appartenance `child`, plus le
déclencheur 4a de 0031).

**Message d'invitation.** Le parent envoie lui-même le message préparé (e-mail, WhatsApp ou
copie). Son lien porte le code et l'adresse dans le **fragment** (`#invitation=…&adresse=…`),
jamais reçu par un serveur ; à l'ouverture ils quittent la barre d'adresse et restent 24 h au
plus sur l'appareil (`cp.invitation`), le temps de confirmer l'e-mail, puis sont effacés dès la
famille rejointe (`lib/inviteLink.ts`).

**E-mail d'invitation automatique (migration 0110, observation n° 19 du 27/12/2026)** — livré
**dormant** ; mise en service : `SETUP.md`, « E-mail d'invitation automatique ». Une fois en
service, le même message part tout seul de la boîte de l'application :

```
family_invite_create ──(pg_net, requête signée HMAC-SHA256)──▶ Edge Function invite-mail ──▶ SMTP, port 465 (TLS)
                     ◀──(réponse lue dans net._http_response, family_invite_mail_status)──
```

- **Même modèle que `push-send` et `sos-relay`** : la fonction n'est appelée que par la base,
  n'a ni clé Supabase ni accès à la base (toujours **aucun `service_role`**), et vérifie
  signature et fraîcheur avant tout. Le mot de passe SMTP réglé dans Supabase Auth n'étant
  lisible par aucune fonction, la boîte d'envoi a un **second** mot de passe d'application,
  secret de la fonction (`INVITE_SMTP_USER`, `INVITE_SMTP_PASS`).
- **Pas de relais ouvert** : le destinataire est l'adresse de l'invitation que le propriétaire
  vient de créer ; le texte est dans le catalogue de la fonction (`TEXT_CATALOG`), rempli par
  quatre variables posées par la base : nom affiché de l'adulte qui invite (à défaut son
  adresse), code, adresse de l'application parent, échéance (heure de Paris). **Jamais le nom
  d'un enfant ni celui de la famille.** Aucun client ne choisit le texte, le lien ou l'adresse
  de la fonction (`app.invite_mail_config`, illisible par un client).
- **Plafonds** sur 24 h : 3 e-mails par adresse (toutes familles confondues), 10 par famille,
  50 pour tout le service. Au-delà, l'invitation est créée, l'e-mail ne part pas.
- **Aucune trace du code en clair** : il ne vit que dans la requête postée. Le suivi
  (`app.invitation_mails`) garde l'état de l'envoi et une empreinte de l'adresse (pour le
  plafond), ni le code ni l'adresse ; il s'efface après 24 h. La fonction ne journalise rien.
- **L'e-mail ne peut jamais empêcher l'invitation.** `family_invite_create` garde sa signature
  et ses champs ; sa réponse porte en plus `mail.status` : `queued` (posté), `not_configured`
  (dormant : rien n'est posté, le code ne quitte pas la base), `capped`, `unavailable`.
- **Application parent** (`lib/inviteMail.ts`, `components/family/Members.tsx`) : « Envoi de
  l'e-mail… » puis « E-mail envoyé à … » quand la boîte d'envoi l'a accepté ; sinon — serveur
  sans 0110, envoi pas en service, plafond, échec, confirmation jamais arrivée (16 s ; une
  vingtaine au plus quand le réseau ne répond plus : chaque question est abandonnée après 4 s) —
  les boutons « Par e-mail », « Par WhatsApp » et « Copier » restent, sans message d'erreur.
  « Renvoyer » (ticket et invitations en attente) recrée l'invitation : nouveau code, l'ancien
  est annulé.
- **Essais** : `supabase/tests/50_invitation_mail_test.sql` (banc SQL), `node --test
  supabase/functions/invite-mail/core.test.ts` (faux serveur SMTP ; contrat de signature rejoué
  par le banc), `scripts/test-logic-invitation.mjs`, parcours `e2e/invitation.mjs`. Le téléphone
  virtuel (S26) reste sur le chemin de secours : sa pile locale n'a pas de fonction `invite-mail`.
  Le **port 465 depuis une Edge Function** ne se prouve que par l'essai réel de la mise en service.

`memberships` n'est **plus inscriptible côté client** : avant ce lot, tout adulte
pouvait s'y nommer propriétaire ou y ajouter n'importe quel compte. Tout passe par
les RPC (§3.2) ; un déclencheur garantit qu'une famille garde toujours un
propriétaire (et, si le dernier adulte disparaît hors RPC, supprime la famille
plutôt que de garder des données d'enfants dont plus personne ne répond).

### 1.4 Suppression du compte parent sans `service_role`

Exige une **authentification de moins de 10 minutes** (claim `amr` du jeton, que le
rafraîchissement ne renouvelle pas) : une session volée ou oubliée ouverte ne
suffit pas. La console redemande juste avant le mot de passe, ou un code à
6 chiffres si la double authentification est active (le code est vérifié sur la
session courante, qui reste au niveau `aal2`).


RPC `public.delete_my_account` (`SECURITY DEFINER`, propriétaire `postgres`) :
supprime la ligne `auth.users` de l'appelant (sessions, facteurs, codes de secours
partent en cascade, comme pour la purge des comptes anonymes de 0031). Pour chaque
famille dont il est le **dernier propriétaire**, une décision explicite est
exigée : **transférer** à un autre adulte, ou **supprimer** la famille (seule issue
s'il est le seul adulte). Sans décision : rien n'est supprimé.

### 1.5 Âge, 15 ans, 18 ans

Tranche calculée **par le serveur** (< 11 ans jeune enfant, 11-14 préado, 15+ ado)
à chaque écriture et par la passe quotidienne (déjà planifiée :
`app.run_data_retention` appelle `app.run_age_maintenance`). Changement de tranche
et 15 ans : **note au parent** proposant d'alléger, **jamais** d'activation
automatique (l'analyse de bien-être est même éteinte si l'enfant redevient
« jeune enfant » après correction de la date). Rappels à 90, 30 et 7 jours des
18 ans ; **le jour des 18 ans** : appareils retirés (accès coupé à l'instant),
codes d'appairage expirés, position / zones / bien-être / journal complet coupés,
nouvel appairage refusé, parent informé ; profil et données effacés **90 jours**
plus tard (temps d'exporter). Le bien-être est refusé par le serveur pour un
« jeune enfant » (plus seulement par l'écran).

### 1.6 Consentements

Registre `consents` en **ajout seul**, écrit uniquement par le serveur. Chaque
ligne : finalité, base (`parental_authority`, `child_assent`, `child_consent`),
accord ou retrait, auteur, **version des textes** (`app.legal_version()` =
`LEGAL_VERSION` de la console, vérifié par `test:logic`) et, si fournie, empreinte
SHA-256 du texte affiché. Pas de code d'appairage sans attestation du parent ; les
appareils déjà appairés continuent de fonctionner. Activer l'analyse de
bien-être, le journal complet des sites ou le suivi régulier de la position
enregistre l'accord du parent ; les désactiver, le retrait.

### 1.7 Journal

Tracés par déclencheurs : commandes (`command.<type>`, sans le texte d'un
message), réglages de règles, filtrage, bien-être, position, zones (avec ce qui a
changé, jamais les coordonnées), profil, âge, adultes, accords, droits.
Consultations sensibles : signalées par la console (`public.audit_view`, une entrée
par adulte, enfant et page toutes les 30 min). Une position lue depuis la Vue d'ensemble
(« Demander la position », 27/12/2026) est notée comme l'ouverture de la carte
(`location_map`) ; lire les trajets d'une période (0109) n'ajoute aucune entrée. **Limite assumée** : une lecture
faite autrement qu'avec la console n'est pas tracée (la base ne sait pas
déclencher sur une lecture) ; les textes le disent (« depuis la console »).

### 1.7 bis Risque d'hébergement : origine partagée sur GitHub Pages

Toutes les pages GitHub Pages d'un même compte (`https://midoubiba2024.github.io/…`)
partagent la **même origine** : une autre page publiée par ce compte pourrait lire
la session de la console (stockée dans le navigateur). Recommandation : ne publier
que cette console sur ce compte Pages, ou lui donner un **domaine personnalisé**.
La double authentification limite la portée d'un vol de session sans la supprimer.

### 1.8 Réglages protecteurs par défaut

Nouvel enfant : ligne `location_settings` explicite **désactivée** (mode `off`,
pas d'alertes de zones). Familles existantes : chaque enfant sans ligne reçoit
une ligne qui reprend **exactement** ce que son appareil appliquait (à la demande,
zones actives) — rien n'est coupé ni élargi, le réglage devient visible.

---

### 1.9 Coordination avec le LOT 13d

La trace des fins d'appareil (`app.device_endings`) et la RPC d'état
`public.device_supervision_state` appartiennent au **LOT 13d** : ce lot ne les crée
pas. À 18 ans, `app.end_supervision` **révoque** les appareils (même chemin que le
retrait par un parent : appartenance supprimée, `device.revoked` journalisé). Le
déclencheur d'alertes du LOT 14 (`app.alert_on_device_revoked`) ignore une supervision
terminée (0054) : pas d'alerte « appareil retiré » la nuit des 18 ans, le parent reçoit la
note « majority_reached ».
Depuis la fusion de 13d (W12) : `app.end_supervision` écrit d'abord la fin
d'appareil avec la raison **`majority`** (0053 l'admet dans le CHECK de
`app.device_endings`), puis révoque ; le déclencheur de 13d (« parent_removed »,
`on conflict do nothing`) garde cette raison. **Compatibilité** : l'application
Android installée (LOT 13d) ne connaît que `parent_removed` et `erased`
(`DeviceCheck.REMOVAL_REASONS`) ; une raison inconnue la ferait passer par le repli
« révoqué », qui NE rend PAS le statut de propriétaire — le téléphone d'un jeune
majeur resterait en mode Renforcé, impossible à désinstaller. `device_supervision_state`
(redéfinie par 0053, corps 13d à une ligne près) répond donc
`{"state":"removed","reason":"parent_removed","cause":"majority"}` : retrait
confirmé, statut rendu ; la vraie raison est dans `cause` (§2.5). Pas de raison « famille fermée » : la
suppression d'une famille supprime ses appareils, ce que 13d trace déjà (`erased`).

### 1.10 Revue de sécurité : intégrité entre familles et redevabilité

Corrections issues de la revue de sécurité SQL du LOT 15 (failles reproduites,
puis testées dans la section S du banc) :

| Faille | Correction |
|---|---|
| F1 — Un adulte retiré pouvait, depuis sa propre famille, rattacher une commande ou un bonus de temps à l'enfant d'autrui (règles UPDATE héritées limitées à `is_parent_of(family_id)`) | Déclencheur générique `zz_family_consistency` (`app.family_consistency_guard`) sur **toutes** les tables publiques ayant `family_id` et `child_id` ou `device_id` : l'enfant et l'appareil doivent appartenir à la famille de la ligne, sinon `family_mismatch`. Posé par `app.apply_family_guards()` (0052), **à relancer** après les migrations d'un autre lot. |
| F2 — Une commande pouvait changer de type après l'écriture du journal | Type, contenu et destinataires d'une commande sont **immuables** pour tout le monde (`command_immutable`) ; seuls le statut et les dates évoluent. |
| F3 — Invitations et codes d'appairage d'un adulte survivaient à son retrait | Retrait, rétrogradation ou suppression du compte : ses codes d'appairage expirent, ses invitations sont révoquées (déclencheurs sur `memberships` et sur la mise à NULL de `created_by`) ; l'acceptation vérifie aussi que l'émetteur est toujours propriétaire. |
| F4 — Nom affiché libre, partagé, et appliqué après coup aux anciennes entrées | Nom **unique** par famille (casse ignorée, `name_taken`), changement de nom journalisé (`member.renamed`, ancien → nouveau, visible de l'enfant), nom **figé** dans chaque entrée (`audit_log.actor_label`). |
| F5 — Sans date de naissance, pas d'arrêt à 18 ans | La date ne peut plus être effacée (`birth_date_required`) et un **nouvel appareil** exige une date de naissance (enfants créés avant le LOT 15 ; les appareils déjà appairés continuent). |
| F6 — La nouvelle authentification ne protégeait que la suppression du compte | `rgpd_delete_family` et `rgpd_delete_child` l'exigent aussi (moins de 10 min) ; les règles `DELETE` directes sur `families` et `children` sont retirées (seules les RPC suppriment). Le retrait d'un adulte et le changement de rôle restent sans nouvelle authentification : réversibles (nouvelle invitation) et réservés au propriétaire, protégés par la double authentification. |
| F7 — Supprimer un enfant ou un appareil ne laissait aucune trace, et l'effacement d'un enfant supprimait ses entrées de journal (un adulte pouvait effacer la trace de ses consultations) | Suppression directe d'un appareil journalisée (`device.deleted`). À l'effacement d'un enfant, ses entrées sont **détachées et vidées** (`detail = {"erased": true}`, plus de lien ni de cible) : restent l'adulte, son rôle, l'action et la date, jusqu'à la fin de la conservation (2 ans). |

Le journal des adultes se pagine désormais par curseur `(created_at, id)`
(`p_before`, `p_before_id`) : aucune entrée sautée quand plusieurs partagent le même
instant.

### 1.11 Revue d'orchestration (tour 1)

| Point | Décision |
|---|---|
| W4 — changement de mot de passe refusé après 24 h (`secure_password_change`) | Gardé activé. La console traite `reauthentication_needed` : `auth.reauthenticate()` envoie un code par e-mail, puis `updateUser({ password, nonce })`. Un code TOTP ne suffit pas (il ne rajeunit pas la session côté Supabase Auth). |
| W5 — réglages sensibles actifs d'avant le lot | Passe UNIQUE (`app.lot15_reconcile_once`, marqueur `sensitive_reconcile`), sur la tranche d'âge EFFECTIVE (date de naissance ; 18 ans = terminé) : toute fonction sensible active sans accord reçoit un accord `legacy` (version `legacy` : aucun texte daté n'a été montré), y compris avant une coupure ; jeune enfant ou supervision terminée → journal complet et analyse coupés, tracés (`child.sensitive_reconciled`), note `settings_reconciled` au parent. |
| W8 — désactivation de la double authentification | La console exige un nouveau code avant `unenroll` (Supabase Auth, lui, n'exige qu'une session aal2). Activation et désactivation tracées par `public.account_mfa_changed()` : état réel lu, dernier état connu PAR COMPTE (`app.account_mfa_state`, même sans famille), pas de doublon ; appelée après chaque changement ET à chaque chargement de la console, pour retracer un changement fait ailleurs (pas de déclencheur possible sur `auth.mfa_factors`). |
| W11 — l'appareil lisait le profil de ses frères et sœurs | `children_select` / `devices_select` : adultes inchangés ; appareil → son enfant et ses appareils, tant qu'il est membre. L'application enfant ne lisait déjà que sa ligne. |
| W14 — `create_family` au niveau aal1 | Déclencheur `trg_families_guard_mfa` (`mfa_required`), comme l'appairage. |
| W3 — tests des autres lots | Aides de test du LOT 12 coupées par session (`t.auto_helpers = 'off'`) au lieu d'être supprimées ; `t.child_ready(enfant[, âge])` rend un enfant appairable ; `enable_confirmations = false` en local. |

Après l'intégration de `main` (ce lot fusionne en dernier) : W1 (préréglage de filtrage affiché seulement s'il correspond aux réglages réels, page Filtrage du LOT 13b), W2 (« Demander la position » : absence de réglage = partage coupé, texte `transparency.defaultMode` aligné), W12 (raison `majority` dans `app.device_endings` du LOT 13d, écrite par `app.end_supervision`, lue par le téléphone installé comme un retrait confirmé — `cause` à part, §1.9) et le banc complet de tous les lots (adaptation des tests qui insèrent dans `memberships` ou créent des enfants sans date ni attestation).

Intégration 13d × LOT 15 (relecture contradictoire après la fusion de `main`) :
- **Console** : le 13d remonte la vue affichée quand l'enfant sélectionné change (clé « vue + enfant », jamais de données de l'enfant précédent). Seule la page Famille (qui a sa propre clé, la famille) en est exceptée : y créer le premier enfant ou retirer l'enfant sélectionné la remontait (ticket d'invitation perdu, focus renvoyé en haut de page). Demandes et Réglages gardent la clé du 13d : sans elle, le bonus manuel de la page Demandes partait vers un enfant périmé (famille précédente, ou aucun au premier chargement). Parcours `H4` et `H5` de `e2e/lot15.mjs`, chacun vérifié en échec sans son correctif.
- **W12** : réponse compatible avec l'application installée (§1.9) ; tests du banc.
- **Journal et purge** : la purge quotidienne n'écrit plus un « bonus retiré » par bonus échu (marqueur `app.retention_purge`, local à sa transaction), ni « bonus modifié » quand une demande purgée détache son bonus (`request_id` passé à NULL = action référentielle, comme `*_by`). Un retrait par un parent reste journalisé (R32).

## 2. Contrat pour l'application enfant (lot Android ultérieur)

Appels PostgREST avec le jeton de la **session anonyme de l'appareil** (comme
`pairing_complete`, [`14-APPAIRAGE.md`](14-APPAIRAGE.md)). Toutes ces RPC
exigent un appareil appairé **non révoqué** : sinon `device_required` (HTTP 403,
`42501`) — traiter comme un appareil retiré (§5 de 14-APPAIRAGE).

Erreurs levées : corps PostgREST `{ "code": "<SQLSTATE>", "message": "<code>" }`
→ lire `message`.

### 2.1 Accord de l'enfant — `POST /rest/v1/rpc/child_record_assent`

```json
{ "p_granted": true, "p_version": "2026-12-01", "p_text_hash": "<sha256 hex, facultatif>" }
```
- À appeler juste après l'appairage réussi, depuis un écran qui montre la notice
  adaptée à l'âge (textes : `docs/legal/notice-enfant-*.md`, même version). Un
  refus (`p_granted: false`) est enregistré tel quel et montré au parent ; il ne
  coupe rien.
- Base calculée par le serveur : `child_consent` à partir de 15 ans, sinon
  `child_assent`. Version absente ou invalide → version du serveur.
- Réponse : `{ "recorded": true, "granted": true, "basis": "child_assent", "version": "2026-12-01" }`.
- Erreurs : `unauthenticated`, `device_required`, `missing_params`,
  `too_many_requests` (10 par appareil et par 24 h).
- Lecture de ses accords : `GET /rest/v1/consents?select=purpose,basis,granted,version,created_at&order=created_at.desc`
  (la règle d'accès limite à **son** enfant).

### 2.2 Journal de l'enfant — `POST /rest/v1/rpc/child_audit_log`

```json
{ "p_limit": 50, "p_before": null, "p_before_id": null }
```
- Renvoie un tableau (le plus récent d'abord) de
  `{ id, action, actor_role, actor_name, created_at, detail }` : ses entrées +
  arrivées, départs, changements de rôle et de nom des adultes de sa famille.
  Jamais les entrées d'un frère ou d'une sœur, jamais d'adresse e-mail ;
  `actor_name` = nom que portait l'adulte **au moment de l'action**, ou `null`.
  Afficher aussi le rôle (`actor_role`) à côté du nom.
- Pagination : `p_before` et `p_before_id` = `created_at` et `id` de la dernière
  entrée reçue ; `p_limit` entre 1 et 200.
- Libellés : reprendre ceux de la console (`audit.actions` dans
  `apps/parent-web/src/i18n/locales/fr.ts`, clé = action avec `.` remplacé par
  `_`), à reformuler pour l'enfant (« Papa a demandé où tu étais »).
- Erreurs : `unauthenticated`, `device_required`.

### 2.3 Demandes sur ses données

- Déposer : `POST /rest/v1/rpc/child_request_data`
  `{ "p_kind": "access" | "erasure", "p_note": "texte facultatif (500 car.)" }`
  → la ligne créée (`id`, `status: "pending"`, …). Erreurs : `invalid_kind`,
  `already_pending` (une demande en attente par type), `too_many_requests`
  (5 par 30 jours), `device_required`.
- Retirer : `POST /rest/v1/rpc/child_cancel_data_request` `{ "p_request_id": "<uuid>" }`
  → `{ "cancelled": true }`. Erreurs : `already_handled`, `device_required`.
- Suivre : `GET /rest/v1/data_requests?select=id,kind,status,child_note,response_note,handled_at,created_at&order=created_at.desc`
  — `response_note` = explication du parent (obligatoire en cas de refus).

### 2.4 Notes sur l'âge et fin de supervision

- `GET /rest/v1/child_notices?select=kind,payload,created_at` : l'enfant peut lire
  les notes le concernant (ex. `majority_soon` : « La supervision s'arrêtera le … »).
- Le jour des 18 ans, l'appareil est **révoqué** par le serveur : même traitement
  que le retrait par un parent (14-APPAIRAGE §5). Message conseillé : « Tu as
  18 ans : la supervision est terminée. Tu peux désinstaller l'application. »

### 2.5 À mettre à jour dans l'application enfant

> **Fait par le LOT 21** ([`24-CONFORMITE-ENFANT.md`](24-CONFORMITE-ENFANT.md)) : chaque point
> ci-dessous est marqué **[fait]** avec l'endroit du code qui le réalise.

- **[fait]** Écran d'accord après l'appairage (§2.1) et page « Mon journal » (§2.2), « Mes
  demandes » (§2.3) — `ui/mydata/`, `compliance/`.
- **[fait]** « Mes données » (`res/values/strings.xml`) : `shared_history_retention` dit que
  « tes demandes restent tant que ton profil existe » — désormais les demandes
  **traitées** sont effacées après 180 jours (0050) ; le journal est conservé
  2 ans ; à 18 ans tout s'arrête. Ne rien promettre de plus que ce que fait le
  serveur.
- **[fait]** Position : sans réglage, le serveur fournit maintenant toujours une ligne
  `location_settings` explicite ; les valeurs par défaut de l'appli
  (`Settings.DEFAULT`, position à la demande active) ne servent plus que hors ligne
  avant toute lecture réussie. Les aligner sur « désactivé » est recommandé.
- **[fait]** (`enforce/LocateNotice.kt`) **Demande de position** (`locate`) : aucune trace à l'écran aujourd'hui. Les textes
  disent donc seulement que l'enfant SAIT que c'est possible (« Mes données »). Une
  notification brève « Tes parents ont demandé où tu es » rendrait la promesse plus forte ;
  les textes de la console et des notices seraient alors à mettre à jour.
- **[fait]** (`SupabaseClient.verifyDeviceActive`, `PairingScreen`) **18 ans** : l'appareil révoqué par `app.end_supervision` affiche aujourd'hui le message
  générique de retrait (« demande un nouveau code »), faux puisque tout nouvel appairage
  est refusé. Le serveur transmet la vraie raison à part (§1.9) :
  `device_supervision_state` → `{"state":"removed","reason":"parent_removed","cause":"majority"}`
  (le statut propriétaire est DÉJÀ rendu par l'application actuelle, `reason` étant du
  contrat 13d). À faire : lire `cause` = `majority` pour afficher « Tu as 18 ans : la
  supervision est terminée. Tu peux désinstaller l'application. » (ne JAMAIS faire
  dépendre le retrait du statut de `cause` : `reason` reste la seule clé du verdict).
  Plus tard seulement, quand toutes les applications installées connaîtront `majority`,
  le serveur pourra renvoyer `reason: "majority"` directement.
- **[fait]** (`CollectionWindows.installedAtSince`) **Inventaire** : `firstInstallTime` d'applications installées avant l'appairage est
  envoyé ; le ramener à la date d'appairage (rien d'avant l'appairage).
- **[fait]** (`SharedListsTwinTest`) **« Mes données »** (`shared_retention`) dit encore que « la liste des applis et les
  demandes restent tant que son profil existe » : depuis 0050, une application
  désinstallée est effacée après 90 jours et une demande traitée après 180 jours. La
  carte jumelle de la console (`views.overview.transparency.see.retention`) est corrigée
  par ce lot ; le texte Android est à aligner par le lot Android (les deux listes doivent
  rester identiques).
- **[fait]** **Alertes envoyées aux parents (LOT 14)** : la carte de transparence de la console a une ligne
  `views.overview.transparency.see.alerts` (après `messages`) ; « Mes données » doit avoir la
  ligne jumelle (`shared_alerts`), même texte adapté à l'enfant : « Tes parents reçoivent une
  alerte quand tu déclenches un SOS, arrives dans une zone ou en pars, fais une demande ou leur
  écris, quand ta batterie est presque vide, quand une protection est coupée, quand une nouvelle
  application est installée, ou si ton téléphone ne donne plus de nouvelles depuis une journée. La
  notification montre seulement ton prénom et le type d'alerte. » Le serveur permet aussi à
  l'appareil de lire les alertes le concernant (`parent_alerts_select_child`) : ne rien promettre
  à l'enfant tant que l'application ne les affiche pas.
- **[fait]** (rien à changer) **Profils et appareils** : l'appareil ne lit plus que SON profil et SES appareils
  (`children_select` / `devices_select`, 0052) ; l'application ne lisait déjà que sa ligne.

---

## 3. Référence des RPC console (adulte)

Toutes `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` réservé à `authenticated`,
refusées aux sessions anonymes et au niveau `aal1` d'un compte à double
authentification.

### 3.1 Compte

| RPC | Rôle |
|---|---|
| `mfa_recovery_status()` | `{ mfa_mode, mfa_enabled, codes_remaining, generated_at }` (lisible au niveau `aal1`) |
| `mfa_recovery_generate()` | 8 nouveaux codes (exige `aal2`) ; anciens codes invalidés |
| `mfa_recovery_consume(p_code)` | erreurs **renvoyées** `{error}` (essai compté) ; succès `{recovered:true}` |
| `account_deletion_preview()` | sort de chaque famille (`sole_owner`, `sole_adult`, `other_adults`) |
| `delete_my_account(p_decisions)` | `[{family_id, action:"delete"}]` ou `[{family_id, action:"transfer", new_owner}]` ; authentification de moins de 10 min (`reauthentication_needed` sinon) |

### 3.2 Famille

| RPC | Rôle |
|---|---|
| `family_members(p_family_id)` | adultes : rôle, nom affiché, e-mail, double authentification |
| `family_invite_create(p_family_id, p_email, p_role)` | propriétaire ; code renvoyé **une fois** ; depuis 0110, champ `mail` en plus (§1.3) |
| `family_invite_revoke(p_invitation_id)` | propriétaire |
| `family_invite_mail_status(p_invitation_id)` | propriétaire ; l'e-mail automatique (0110) est-il parti : `none`, `queued`, `sent`, `failed` — jamais la raison, l'adresse ni le code |
| `family_invite_accept(p_code)` | adulte connecté, e-mail confirmé ; erreurs **renvoyées** |
| `family_member_set_role(p_family_id, p_user_id, p_role)` | propriétaire ; jamais le dernier propriétaire |
| `family_member_remove(p_family_id, p_user_id)` | propriétaire, ou départ volontaire |
| `family_member_set_name(p_family_id, p_name)` | son propre nom affiché ; `{error:"name_taken"}` si un autre adulte le porte ; journalisé (`member.renamed`) |
| `child_create(p_family_id, p_display_name, p_birth_date, p_attestation, p_setup)` | création + attestation + réglages de départ |
| `child_attest(p_child_id, p_attestation)` | attestation pour un enfant existant |
| `child_notice_dismiss(p_notice_id)` | note lue |
| `family_audit_log(p_family_id, p_limit, p_before, p_child_id, p_before_id)` | journal avec noms (nom figé au moment de l'action) ; pagination par curseur `(p_before, p_before_id)` |
| `rgpd_delete_child(p_child_id)` / `rgpd_delete_family(p_family_id)` (0022, redéfinies) | seule voie de suppression ; authentification de moins de 10 min (`reauthentication_needed` sinon) |
| `audit_view(p_child_id, p_what)` | `location_map`, `web_history`, `wellbeing_alerts`, `call_log` |
| `data_request_handle(p_request_id, p_status, p_note)` | `done` ou `declined` (motif obligatoire) |

### 3.3 Fonctions serveur (aucun accès client)

`app.run_age_maintenance()`, `app.end_supervision()`, `app.apply_mfa_policies()`,
`app.apply_family_guards()`, `app.run_data_retention()` (complétée, registre
`app.retention_rules`).

Codes d'erreur ajoutés par la revue de sécurité, utiles aux autres lots :
`family_mismatch` (écriture rattachant une ligne à l'enfant ou l'appareil d'une
autre famille), `command_immutable` (modification d'une commande autre que son
statut), `birth_date_required` (nouveau code d'appairage pour un enfant sans date
de naissance).

---

## 4. Scénarios à rejouer sur un Supabase local (LOT 13c)

Le banc SQL simule le service d'authentification ; ces scénarios dépendent du vrai
GoTrue et sont à rejouer de bout en bout :

1. **Double authentification** : créer un compte, activer le TOTP depuis la console
   (Réglages), vérifier qu'une requête REST avec un jeton `aal1` du même compte
   renvoie 0 ligne sur `children` et 403 sur `rpc/pairing_start` ; avec `aal2`,
   tout fonctionne. Vérifier qu'un **appareil** (session anonyme) appairé continue
   de lire ses réglages et d'écrire ses relevés.
2. **Code de secours** : se connecter (aal1), utiliser un code → le facteur
   disparaît de `auth.mfa_factors`, la console s'ouvre avec le rappel.
3. **Mot de passe oublié** : `site_url`/redirections du `config.toml` ; ouvrir le
   lien de l'e-mail (Inbucket/Mailpit local) → écran « Nouveau mot de passe » ;
   lien rejoué → « lien expiré ». Avec un compte à double authentification : code
   demandé avant le nouveau mot de passe.
4. **Invitation** : propriétaire invite `parent2@exemple.fr` ; le second compte
   (e-mail confirmé) accepte ; un **appareil** essaie le même code → refus
   `adult_account_required` ; code rejoué → `code_already_used`.
5. **Suppression du compte** : dernier propriétaire avec un second parent →
   transfert ; seul adulte → famille supprimée, appareil révoqué (lectures vides).
6. **18 ans** : enfant dont la date de naissance donne 18 ans aujourd'hui → après
   `select app.run_data_retention();`, l'appareil reçoit une liste vide / un 403
   (révoqué), `pairing_start` refuse `supervision_ended`.

## Coffre du mot de passe de la boîte d'envoi (0107, 26/12/2026)

Demande du parent : il oublie le mot de passe de la boîte Gmail qui envoie les e-mails de
l'application et veut pouvoir le relire. Réglages › Mon compte et sécurité.

- **Un secret par compte, visible de ce compte seulement** : ni l'autre parent, ni l'enfant.
- **Chiffré** sur le serveur (Supabase Vault, sinon pgcrypto) dans `app.account_secrets`, table
  illisible par un client. Effacé avec le compte. Le serveur ne s'en sert jamais.
- **Relu après une nouvelle preuve d'identité** : `account_secret_reveal` exige une authentification
  de moins de 2 minutes (`app.recent_auth`). Une session restée ouverte ne suffit pas.
- **Caché tout seul** après 30 secondes, ou dès que la page passe en arrière-plan. Le champ de saisie
  n'est jamais gardé en brouillon dans le navigateur (`test-logic-saisie.mjs`).
- L'adresse elle-même est un aide-mémoire (`user_metadata.app_sender_email`). L'envoi se règle dans
  Supabase, avec un « mot de passe d'application » Google qui n'est pas celui du coffre.
