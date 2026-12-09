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
Export : `app.sos_notes_export_child(child)` à brancher dans `public.export_child_data`
(fonction du lot conformité, non réécrite ici — même choix que le LOT 14).

## 6. Tests

- **Banc SQL** `supabase/tests/09_sos_enrichi_test.sql` : RLS des messages et des numéros,
  vérification par code, déclenchement immédiat du relais, signature HMAC, contenu sans
  position, regroupement, reprises, plafonds, essai, retrait d'un co-parent, rétention, RGPD.
- **Fonction** `supabase/functions/sos-relay/core.test.ts` (Node, prestataire simulé) +
  contrat de signature base ↔ fonction (requête réelle produite par PostgreSQL).
- **JVM** `SosExtrasTest` : aucun complément avant le SOS, file hors ligne, bouton « Appeler »
  = composeur pré-rempli sans appel, aucune autorisation caméra / appel / SMS.
- **Téléphone virtuel** S20 : relais vers un prestataire simulé local (la vraie fonction, servie
  par Node devant une fausse API Twilio), vérification du numéro dans la console, SOS relayé,
  message de l'enfant visible sur la fiche du SOS, « Appeler Papa ».

## 7. Photos jointes au SOS — en attente

La décision du parent prévoit 1 à 3 photos choisies ou prises par l'enfant (sans autorisation
`CAMERA`). Cela amende la règle n° 1 de `CLAUDE.md` ; cet amendement n'a pas été écrit par la
session de développement (une règle non négociable ne se modifie qu'avec l'accord explicite
du responsable du dépôt). Rien de ce qui touche aux photos n'est codé dans ce lot tant que cet
accord n'est pas donné ; la conception prévue (sélecteur du système, appareil photo du système,
EXIF supprimées, bucket privé, RLS famille, conservation du SOS) est décrite dans la PR.
