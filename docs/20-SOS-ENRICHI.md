# LOT 20 — SOS enrichi : message de l'enfant, relais vers le téléphone du parent

Tickets **#34** (message joint au SOS) et **#35** (SMS, WhatsApp, appel, notification).
Décisions du parent du **9 décembre 2026** : tous les canaux en même temps, chacun réglable.

## 1. Principe : le SOS part TOUJOURS d'abord

Rien ne change à l'envoi du SOS (une seule écriture, au premier appui, comme au LOT 14).
Message et relais sont des **compléments**, jamais un préalable ni un retard :

- le bouton « Appeler le 112 » reste au-dessus, toujours visible ;
- la carte « Ajouter à ton SOS » n'apparaît qu'une fois l'envoi terminé (`!sosBusy`),
  dans un fichier séparé (`location/SosExtrasCard.kt`, le LOT 16 possède la mise en page) ;
- un message ne part que pour un SOS que le serveur **connaît** (envoi confirmé ou état
  relu) ; sinon il attend dans la file hors ligne (`SosExtrasStore`, WorkManager avec
  contrainte « réseau disponible »), avec son état visible : « envoyé » / « en attente ».

## 2. Côté enfant

| Élément | Comportement |
|---|---|
| Ajouter un message | 4 messages rapides (codes `lost`, `danger`, `call_me`, `battery_low`, traduits partout) ou texte libre de 200 caractères ; RPC `sos_add_note`, idempotente (identifiant choisi par l'appareil) |
| Appeler papa / maman | Numéros que les parents ont choisi de montrer (RPC `sos_call_contacts`), gardés sur le téléphone pour marcher hors ligne ; **composeur pré-rempli** (`ACTION_DIAL`), l'enfant appuie lui-même sur « Appeler » ; aucune autorisation `CALL_PHONE` |
| Retour d'un message rapide (LOT 24) | Le bouton touché affiche aussitôt « ✓ Pris en compte : … (envoi en cours) » puis « ✓ Envoyé : … » (état réel de la file, annoncé au lecteur d'écran) ; le clavier se referme et « Tes messages » (placé juste sous les messages rapides) est ramené à l'écran. **Anti-rebond** : le même message rapide n'est pas renvoyé pour le même SOS dans les 30 s (`SosExtras.recentQuick`) — le premier part toujours sans délai |
| Nouvel appui sur SOS (LOT 24) | Pendant un SOS en cours sur l'appareil (fenêtre de diffusion de 15 min, pas lu clos), l'appui **réutilise le même épisode** : renvoi immédiat sous le même identifiant (upsert idempotent — c'est aussi la reprise hors ligne), « Ton SOS est déjà lancé » sur la carte. S'il se révèle clos côté serveur, un nouveau SOS part aussitôt. Refus certain (4xx), SOS clos ou hors fenêtre : nouvel épisode (`SosRepeat`) |
| Relance (LOT 24, migration 0084) | Chaque appui répété est **compté** sur l'épisode (RPC `sos_repress` : `repress_count`, `last_repress_at`) et les parents sont **alertés de nouveau au plus une fois par 2 min et par SOS** (notification « sos » avec le nombre d'appuis ; SMS / WhatsApp « Relance : … », type d'envoi `repress`) — la première relance alerte toujours, y compris après « Aide en route » (« relance après Aide en route »). Règle pure `SosRealert` (JVM) = `app.sos_realert_due` (SQL). L'enfant lit « Tes parents sont prévenus à nouveau » / « viennent d'être prévenus : ton nouvel appui est compté », ou seulement « ton nouvel appui est compté » si aucun téléphone de parent ne peut recevoir l'alerte. Console : « Léa a appuyé de nouveau sur SOS (×3, dernier à 21:27) ». **À appliquer en PROD : 0084 + redéploiement de `sos-relay`.** |
| « Tes parents ont été prévenus » | Aussi quand un SMS / WhatsApp du SOS a été **accepté par le prestataire** (`notified_at`) ; un SMS en cours compte pour `can_notify` (l'enfant ne lit plus « le téléphone de tes parents ne peut pas recevoir l'alerte » alors qu'un SMS part) |

## 3. Relais SMS / WhatsApp

```
base ──(pg_net, requête signée HMAC-SHA256)──▶ Edge Function sos-relay ──▶ Twilio (SMS, WhatsApp)
     ◀──(réponse lue dans net._http_response)──
```

- **Même modèle que `push-send`** : la fonction n'a aucun accès à la base, aucune clé
  Supabase, jamais de `service_role` ; elle vérifie la signature (`v1`, `ts`, `id`, `channel`, `to`, `kind`, `payload`, séparés par un saut de ligne)
  et sa fraîcheur (± 5 min) avant tout.
- **Prestataire remplaçable** : interface `RelayProvider` (`core.ts`) ; Twilio aujourd'hui
  (SMS et WhatsApp Business Platform, un seul compte). Identifiants **uniquement** en secrets
  d'Edge Function (SETUP.md, « Déploiement du LOT 20 »).
- **Sans secrets** : la sonde d'état signée (`channel = "status"`) répond `false` pour le
  canal, rien ne part, la console affiche « pas encore configuré ».
- **Contenu** (catalogue `TEXT_CATALOG` de la fonction) : prénom, heure, lien vers la fiche du
  SOS dans la console (connexion requise), message de l'enfant. **Jamais** la position en clair,
  jamais de photo. WhatsApp : modèle approuvé à 3 variables (titre, détail, lien).
- **Numéros vérifiés** par un code à 6 chiffres reçu dessus (10 min, 5 essais, 3 codes / h) :
  une faute de frappe enverrait sinon le prénom et le message de l'enfant à un inconnu. Le
  code n'est gardé qu'en empreinte (et en clair le temps de l'envoi).
- **Plafonds** par famille et par canal : 10 messages par SOS, 30 par 24 h ; le premier message
  d'un nouveau SOS garde une réserve de 10. Un envoi plafonné est visible (« Plafond atteint »)
  et le SOS lui-même reste enregistré et notifié par les autres moyens.
- **Regroupement** : les messages ajoutés dans les 15 s partent en un seul SMS.
- **SOS terminé** : un message de fin vers les numéros qui ont reçu le SOS.

## 4. Côté parent (console)

- Réglages → **« Être prévenu d'un SOS »** : numéros (format international ; un numéro
  français à 10 chiffres est accepté), vérification, canaux par numéro, « montrer à l'enfant »,
  **« Envoyer un test »**, état de chaque canal (configuré / actif / dernière livraison / échec),
  plafonds et coût indicatif du mois.
- Sécurité → **fiche du SOS** (bannière du SOS ouvert, « Messages et SMS » dans l'historique) :
  messages de l'enfant, statut de livraison par canal et par numéro (sans afficher les numéros
  des autres parents), bouton **« Appeler <prénom> »** (`tel:`, numéro de l'enfant saisi par un
  parent, table `child_phones`). Le lien d'un SMS (`?alert=sos&…&sos=<id>`) ouvre cette fiche.
- Notification Web Push : inchangée (LOT 14), à mettre en service (SETUP.md, LOT 20 §b).

## 5. Données, droits, conservation

| Table | Contenu | Lecture | Écriture | Conservation |
|---|---|---|---|---|
| `public.sos_notes` | messages de l'enfant sur SON SOS | adultes de la famille, l'enfant | RPC `sos_add_note` | celle du SOS (365 j, cascade) |
| `public.parent_phones` | numéros des parents | le titulaire | RPC `parent_phone_*` | compte du parent ; non vérifiés et non montrés : 30 j |
| `public.child_phones` | numéro de l'enfant | adultes, l'enfant | adultes de la famille | celle de l'enfant |
| `app.sos_relay_outbox` | file d'envoi (aucun texte stocké) | aucun client | serveur | celle du SOS ; essais / codes 30 j |
| `app.phone_verifications` | empreinte du code | aucun client | serveur | 10 min (+1 j) |
| `app.relay_config` | secret HMAC, adresse, plafonds | aucun client | propriétaire | — |

Effacement RGPD : cascades (enfant → SOS → messages et envois ; compte parent → numéros).
Export : 0074 crée une fonction par clé (`app.export_sos_notes`, `app.export_sos_photos`,
`app.export_child_phones`, `app.export_sos_relay`, SECURITY INVOKER) et les inscrit au
registre `app.rgpd_export_parts` du LOT 17, que parcourt `public.export_child_data` ; sections
libellées en français dans l'export lisible de la console. Journal : `child_phone_set` /
`child_phone_removed` (jamais le numéro). RPC adultes : `app.assert_adult()` en tête.

### Textes en vigueur (attestation versionnée)

Les textes changent avec ce lot (photos, SMS / WhatsApp, Twilio / Meta, transfert hors UE) :
`0074` passe `app.legal_version()` au 2026-12-09 et `app.has_parental_attestation` exige les
deux accords du parent **sur cette version**. Tant que le parent n'a pas ré-attesté (encadré
réaffiché dans Famille) : pas de nouvel appairage, pas de SMS / WhatsApp pour un SOS de cet
enfant, activation des canaux refusée (`terms_required`, message dans Réglages), ni code de
vérification ni essai (aucun appel au prestataire), aucun canal activé à l'ajout d'un numéro,
et l'enfant ne lit pas « SMS / WhatsApp » (même prédicat que l'envoi :
`app.relay_child_channel_ok`, utilisé par la mise en file, l'envoi, `sos_call_contacts` et
`sos_delivery_state`). Les enfants dont la supervision est terminée ne bloquent rien. Les
appareils déjà appairés, la notification et la console continuent de fonctionner. Numéros acceptés :
France métropolitaine, régions d'outre-mer et autres pays de l'UE (pas +269, +687, +689).

## 6. Tests

- **Banc SQL** `supabase/tests/09_sos_enrichi_test.sql` : RLS des messages et des numéros,
  vérification par code, déclenchement immédiat du relais, signature HMAC, contenu sans
  position, regroupement, reprises, plafonds, essai, retrait d'un co-parent, rétention, RGPD.
- **Fonction** `supabase/functions/sos-relay/core.test.ts` (Node, prestataire simulé) +
  contrat de signature base ↔ fonction (requête réelle produite par PostgreSQL).
- **JVM** `SosExtrasTest` : aucun complément avant le SOS, file hors ligne, bouton « Appeler »
  = composeur pré-rempli sans appel, aucune autorisation caméra / appel / SMS.
- **Téléphone virtuel** S24 : relais vers un prestataire simulé local (la vraie fonction, servie
  par Node devant une fausse API Twilio), vérification du numéro dans la console, SOS relayé,
  message de l'enfant visible sur la fiche du SOS, « Appeler Papa ».

## 7. Photos jointes au SOS (règle n° 1, exception encadrée — docs/02-CONFORMITE.md §2 bis)

| Garde-fou | Mise en œuvre | Vérifié par |
|---|---|---|
| Aucune autorisation caméra ni galerie | sélecteur du système (`PickMultipleVisualMedia` / `PickVisualMedia`, images seulement) ; appareil photo du système (`TakePicture`) vers un `FileProvider` qui ne prête que `cache/sos-capture/` | garde-fou APK (CAMERA interdite), `SosExtrasTest`, `SosPhotosTest` |
| Geste de l'enfant obligatoire | chaque lancement est dans un `onClick` de la carte du SOS ; aucune API caméra ni capture | `SosPhotosTest` (lecture des sources) |
| Le SOS part immédiatement | photos envoyées après, seulement pour un SOS connu du serveur ; file hors ligne (WorkManager) ; un échec ne bloque rien | `SosPhotosTest`, téléphone virtuel S24.3 / S24.6 |
| Minimisation | 1600 px au plus, JPEG 80 % (réduit jusqu'à tenir), **EXIF / XMP / IPTC / commentaires supprimés** (`JpegMetadata`), **600 Ko au plus**, 3 par SOS | `SosPhotosTest`, banc SQL G, S24.6 (photo fictive avec EXIF → reçue sans) |
| Stockage privé, en base | `public.sos_photos` (fiche, lisible des parents) + `app.sos_photo_blobs` (octets, aucun accès client) ; dépôt par le seul appareil appairé via `sos_photo_upload` (JPEG vérifié par ses premiers octets `FF D8 FF`, 10 par heure et par appareil) ; lecture par un adulte de la famille via `sos_photo_get`, **consultation journalisée** (`view.sos_photo`, une fois par 30 min) ; aucun bucket, aucun lien | banc SQL G |
| Effacement à 30 jours | règle `sos_photos` du registre `app.retention_rules` (purge quotidienne commune) ; octets effacés avec la fiche (cascade) | banc SQL G (vieillissement réel), S24.6 (photo illisible après purge) |
| RGPD | cascade (SOS, enfant, famille, `delete_my_account`) ; export `app.export_sos_photos` (métadonnées + image en base64) | banc SQL F5, G |
| Jamais dans un SMS / WhatsApp | le relais annonce seulement « N photo(s) jointe(s), à voir dans la console » | banc SQL G10, tests de la fonction |

Limite connue : sur le projet hébergé, si aucun parent n'ouvre la console après un
effacement, le fichier reste dans le stockage (illisible : sa fiche et sa ligne sont
supprimées) jusqu'à la prochaine ouverture de la console par un adulte de la famille.

## 8. LOT 26 — SMS par opérateur, Free Mobile gratuit et en libre-service

Constat (décembre 2026) : un prestataire payant vers la France est hors de portée d'un
particulier (compte d'essai Twilio limité aux modèles, numéro de portable FR interdit en
A2P, identifiant alphanumérique soumis à un enregistrement AF2M d'entreprise). Free Mobile
offre gratuitement à ses abonnés l'option « Notifications par SMS » : `POST
https://smsapi.free-mobile.fr/sendmsg`, corps JSON `{user, pass, msg}`, envoi **uniquement**
vers la ligne Free titulaire des identifiants. Aucun autre opérateur n'a d'équivalent.

### Routage par numéro

```
numéro Free + identifiants + route déclarée par la fonction ──▶ route « free » (gratuite, v2)
sinon, prestataire payant configuré                          ──▶ route « twilio » (v1)
sinon                                                          ──▶ rien : « pas encore configuré »
```

- `public.parent_phones.carrier` (`free`, `orange`, `sfr`, `bouygues`, `other`), réglé par le
  titulaire (`parent_phone_add(p_phone, p_label, p_carrier)`, `parent_phone_set_carrier`).
- `app.relay_phone_route(numéro, canal, type)` : **seule** vérité, utilisée par la mise en
  file, l'envoi, le code, l'essai, ce que lit l'enfant (`sos_call_contacts`,
  `sos_delivery_state`) et la console (`sos_relay_overview` : `free_ready`, `sms_ready`,
  `sms_route` par numéro, `free_available`, `month_sms_free`).
- Requête **v2** (route Free) : `v2 \n ts \n id \n channel \n to \n kind \n route \n cred \n
  payload`, signée HMAC — la route et les identifiants ne sont pas modifiables en chemin. La
  route par défaut reste en v1 : une fonction plus ancienne continue de servir Twilio et ne
  déclare pas la route Free (sonde : `free`, `routes`), que la base n'emprunte alors pas.
- Fonction : fournisseur `freemobile`, délai 4 s ; 200 → `sent`, 400 → `rejected`, 402 →
  `retry`, 403 → `rejected` (`free_auth`), 500 → `retry`, réseau → `retry`. Texte jusqu'à
  999 caractères (480 par le prestataire payant), tronqué à un espace avec « … ». Jamais la
  clé dans une réponse ni un journal ; jamais de position ni de photo.
- Clé refusée par Free (403) : signalée au parent (« Refusée par Free le … ») ; un message de
  SOS repart par le prestataire payant s'il est configuré ; le code et l'essai restent sur
  Free (ils prouvent une clé remplacée).
- Vérification d'un numéro Free : le code part par Free (preuve que le parent détient la
  ligne liée aux identifiants — l'aide prévient que la clé doit être celle de CE numéro). Par
  Free, l'essai est possible avant la vérification (il n'atteint que la ligne du titulaire).
- Plafonds : inchangés et communs (`episode_cap`, `daily_cap`, codes, essais), comptés sur le
  canal `sms` quelle que soit la route.

### Identifiants (écriture seule)

| Élément | Mise en œuvre |
|---|---|
| Saisie | `parent_phone_set_free_credentials` / `parent_phone_clear_free_credentials`, `parent_phone_set_callmebot_key` / `parent_phone_clear_callmebot_key`, SECURITY DEFINER, titulaire du numéro seulement (ni co-parent, ni appareil) |
| Stockage | `app.parent_phone_credentials` (un jeu par numéro et par passerelle, aucun accès client) : Supabase Vault (`vault.create_secret`, lecture `vault.decrypted_secrets`) ; sans Vault, pgcrypto AES-256 avec une clé hors table (`app.secret_keyring`) |
| Relecture | jamais par un client ; `app.phone_credentials_plain` sert seulement à `app.relay_post` |
| Console | « clé enregistrée le … », « Remplacer la clé », « Retirer la clé » ; champ masqué, vidé après envoi |
| Journal | `parent_phone.free_credentials_set` / `…_cleared`, `parent_phone.callmebot_key_set` / `…_cleared` dans le journal de la famille, sans la clé ni l'identifiant, invisible pour l'enfant |
| Effacement | cascade avec le numéro et le compte ; le secret Vault est effacé par déclencheur (remplacement compris) |

### WhatsApp gratuit par CallMeBot (service NON officiel, choix explicite du parent)

- Route `callmebot` du canal `whatsapp` pour un numéro qui a une clé
  (`parent_phone_set_callmebot_key`, écriture seule, même coffre que Free), sinon WhatsApp
  officiel (Twilio) s'il est configuré. Activation refusée (`terms_required`) tant que les
  textes **en vigueur** (2026-12-11) ne sont pas attestés pour tous les enfants du titulaire ;
  envoi d'un SOS par cette route seulement si l'enfant est attesté en version en vigueur.
- Appel : `GET https://api.callmebot.com/whatsapp.php?phone=<E.164>&text=…&apikey=…`, délai
  5 s ; le corps est lu (« Message queued / Sent » → `sent` ; clé invalide, même en 200 →
  `rejected` `callmebot_auth` ; 5xx / 429 / délai / « wait » → `retry` ; corps inconnu →
  `retry`, borné). Jamais le corps ni la clé dans la réponse.
- **Contenu minimal** : prénom, heure, « ouvrez la console », lien — les messages de l'enfant
  et le nombre de photos sont retirés dès la base (`relay_post`) et ignorés par la fonction.
- Débit : 20 s au moins entre deux envois CallMeBot vers un même numéro (`relay_dispatch`).
- Aide : renvoi vers la page officielle callmebot.com (le numéro du bot change, il n'est
  jamais écrit en dur).

Conformité : docs/02-CONFORMITE.md §2 ter (nouvelle version des textes, ré-attestation
limitée à CallMeBot). Mise en service :
SETUP.md, LOT 20 §d. Tests : banc SQL `26_sms_operateurs_test.sql` (+ contrat de signature
v2 base ↔ fonction), `core.free.test.ts` (fausse API Free), Playwright
`e2e/sms-operateurs.mjs`, `core.callmebot.test.ts`, téléphone virtuel S24.7 (fausse API Free devant la vraie fonction).
