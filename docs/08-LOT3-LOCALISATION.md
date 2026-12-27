# LOT 3 — Localisation & Sécurité : notes d'implémentation (tranche 1)

> Incrément vertical : migrations SQL additives (0012, 0013) + RLS, console parent
> (onglets **Localisation** et **Sécurité / SOS**), modules Android de localisation /
> geofencing / SOS, écran enfant « mes données » enrichi (position + SOS).
> Respecte scrupuleusement la ligne rouge **anti-stalkerware** — voir
> [`02-CONFORMITE.md`](02-CONFORMITE.md) : **aucune géolocalisation occulte**,
> positions de **notre app uniquement**, **112 jamais entravé**, **minimisation**
> (précision/rétention bornées, SOS borné à l'épisode), **graduation par âge**.

## 1. Lignes rouges appliquées

- **Jamais occulte** : la localisation ne fonctionne que pendant que la
  **notification de supervision persistante** (K1) est affichée ; l'écran enfant
  « mes données » explique **quand et comment** la position est partagée et
  propose d'accorder/refuser les permissions. Déclenchement du SOS **par l'enfant**.
- **Notre app uniquement** : positions issues de `FusedLocationProviderClient` ;
  aucun contenu de tiers, aucune caméra/micro.
- **112 jamais entravé** : aucun blocage d'appel ; le SOS est un **plus**, pas un
  substitut aux secours (un lien 112 reste disponible côté enfant/overlay).
- **Minimisation RGPD** : coordonnées arrondies à 5 décimales (~1 m) avant envoi,
  **pas de vitesse ni de cap** ; rétention bornée (`location_settings.retention_days`,
  défaut 30 j ; purge auto planifiée en **L8**) ; diffusion SOS **bornée à 15 min**
  côté appareil puis arrêtée (l'épisode reste clôturable).
- **Graduation par âge** : `location_settings.mode` (`off` | `on_demand` |
  `periodic`), **défaut `on_demand`** (privacy by default, art. 25). Jeune enfant →
  `periodic` adapté ; (pré)ado → check-in **à la demande** privilégié. Les **bulles
  de confidentialité ado** (D8) sont **reportées en tranche 2** (design ci-dessous).

## 2. Backend (Supabase) — migrations additives

- **`0012_l3_location_security`** :
  - `location_settings` (réglage/enfant : mode, cadence périodique bornée,
    rétention, haute précision) — pilote l'appareil + la transparence.
  - `location_fixes` (positions : `periodic` | `on_demand` | `sos` ; précision
    bornée ; unique `device_id, captured_at` → remontées idempotentes). **D1/D2/D3/E2**.
  - `geofences` (zones `home`/`school`/`custom`, rayon borné 80 m–10 km,
    `notify_enter`/`notify_exit`) — **lisibles par l'appareil enfant** (il doit les
    enregistrer). **D4/D5**.
  - `geofence_events` (transitions `enter`/`exit`/`dwell`, snapshot du nom). **D4/D6**.
  - `sos_events` (`active`/`acked`/`resolved`, `acked_by`) + garde-fou
    `app.sos_guard_child_update()` (l'enfant ne peut que **clôturer** son SOS,
    jamais s'auto-acquitter). **E1/E2/E6**.
  - `safety_alerts` (`low_battery` + niveau) — **D7**.
  - **Realtime** : `location_fixes`, `sos_events`, `geofence_events`, `safety_alerts`
    ajoutés à la publication `supabase_realtime` (diffusion live du SOS, E2). La RLS
    s'applique au flux (Realtime Authorization) — chaque parent ne reçoit que sa famille.
- **`0013_l3_locate_command`** : ajoute la valeur `locate` à l'enum
  `app.command_type` (check-in ponctuel à la demande, **D2**).

**RLS** (100 % des tables), helpers réutilisés (`app.is_parent_of`,
`app.current_child_id`, `app.device_belongs_to_current_child`) ; `family_id ↔ child_id`
validé en `WITH CHECK` ; `search_path` figé sur la nouvelle fonction. Modèle d'accès :

| Table | Enfant (compte child) | Parent |
|-------|-----------------------|--------|
| `location_settings` | **lecture** (transparence) | lecture + écriture |
| `location_fixes` | **insert** (ses positions, son appareil) + lecture | lecture |
| `geofences` | **lecture** (pour enregistrer) | lecture + écriture |
| `geofence_events` | **insert** + lecture | lecture |
| `sos_events` | **insert** (active) + **clôture** seule | lecture + ack/clôture |
| `safety_alerts` | **insert** + lecture | lecture + acquittement |

`get_advisors(security)` après application : **aucun nouveau finding** — seul
subsiste `public._l1_write_probe` (sonde L1 à droper, **nettoyage côté utilisateur**,
hors périmètre L3 ; les DROP passent par le SQL Editor car ils *timeout* via le MCP).

## 3. Application Android

Package `fr.controleparental.child.location` :

- **`LocationClient`** — `FusedLocationProviderClient`. Relevés **ponctuels**
  (`getCurrentLocation` one-shot, borné en durée) plutôt qu'un flux continu : plus
  économe, plus résistant à Doze, plus respectueux de la minimisation. Gère les
  permissions (fine/coarse/arrière-plan).
- **`LocationRepository`** — lectures/écritures PostgREST sous la session enfant
  (RLS). Arrondit les coordonnées (5 décimales) ; relevés idempotents (upsert
  ignore-duplicates sur `device_id, captured_at`).
- **`GeofenceManager`** — (ré)enregistre les zones dans `GeofencingClient` depuis la
  base (défini par le parent). **Ré-enregistré après reboot** (les geofences OS ne
  survivent pas au redémarrage) via le démarrage du service.
- **`GeofenceBroadcastReceiver`** — reçoit ENTER/EXIT/DWELL → insère un
  `geofence_event` (check-in « bien arrivé », D6).
- **`LocationCoordinator`** — orchestré par la boucle du service : relevé
  **périodique** (si `mode=periodic`, cadence adaptative pilotée par le parent),
  **diffusion SOS live bornée** (15 min), **check-in à la demande** (commande
  `locate`), **batterie faible** (dernière position + `safety_alert`).
- **`SupervisionService`** — type de service de premier plan calculé **à l'exécution** :
  `dataSync` toujours, `location` **uniquement si la permission est accordée**
  (Android 14 exige la permission au démarrage pour le type `location`, sinon crash).
  Après l'octroi, l'app relance le service pour activer le type `location`. Receiver
  dynamique `ACTION_BATTERY_LOW`.
- **`CommandExecutor`** — commande `locate` → check-in ponctuel.
- **Bouton SOS** (écran « mes données ») — **déclenché par l'enfant** : insère
  `sos_events(active)` + une première position `source=sos` ; le service diffuse
  ensuite en direct (borné). Depuis le LOT 14, la carte affiche l'état **vrai** du SOS
  (enregistré, alerte partie, vu, aide en route) et conseille d'appeler à défaut. V15 **« faire sonner »** : déjà implémenté en L2
  (commande `ring` : alarme + vibration même en silencieux) — vérifié, inchangé.

### Permissions & cadence

- `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE_LOCATION`.
- `ACCESS_BACKGROUND_LOCATION` : demandée **seulement** si
  `BuildConfig.FEATURE_BACKGROUND_LOCATION` (flag Gradle, défaut `true`) **et** après
  l'octroi de la position fine ; sur Android 11+ l'utilisateur choisit « Toujours »
  dans les réglages.
- Cadence périodique **adaptative/Doze** : le coordinateur borne ses cadences
  (relevé périodique au plus tôt toutes les `periodic_interval_sec`, poll SOS ~15 s,
  diffusion SOS ~12 s). Repli hors service via le socle existant.
- **Fraîcheur d'une réponse (LOT 17b)** : une réponse à « Où es-tu ? », un relevé
  périodique ou un point du suivi SOS est **capté au plus 30 s avant la demande**
  (tolérance documentée, `FixPolicy.REQUEST_TOLERANCE_NS`, identique au cache admis par
  la requête au fournisseur), mesuré en **temps monotone** (`elapsedRealtimeNanos`,
  insensible aux changements d'heure). Un relevé sans horodatage monotone ou horodaté
  dans le futur est refusé. Le repli sur la dernière position connue du système
  (`lastLocation`) obéit à la même borne : sans relevé frais, la demande échoue
  (« localisation impossible ») plutôt que d'envoyer une position périmée d'un autre lieu.
  Le fournisseur fusionné peut aussi rendre une ancienne position **ré-horodatée**
  (vue sur le téléphone virtuel, S09.2) : un relevé qui tombe sur le point d'un relevé
  périmé du GPS ou du réseau du système, sans relevé frais qui le confirme, est refusé ;
  un relevé GPS frais qui le dément le remplace. L'alerte « batterie faible » (D7) ne
  joint plus que ce relevé frais.
- **SOS (et seulement le SOS)** : sans relevé frais, repli **honnête** sur la dernière
  position d'un fournisseur du **système** (GPS, puis réseau — jamais le fusionné),
  envoyée avec son **vrai instant de relevé** (calculé depuis `elapsedRealtimeNanos`),
  seulement si elle a été captée après l'appairage. La console affiche l'heure de relevé
  (« Position SOS · date », « il y a … ») et ne parle de « diffusion en direct » que pour
  des relevés de moins de 2 min : un repli n'est jamais présenté comme actuel.

### Variantes de compilation (product flavors)

La localisation en arrière-plan est pilotée par un **product flavor** (dimension
`backgroundLocation`), pas seulement par `BuildConfig` — pour **retirer réellement**
la permission du manifeste fusionné :

| Flavor | `ACCESS_BACKGROUND_LOCATION` | `FEATURE_BACKGROUND_LOCATION` | Build |
|---|---|---|---|
| `withBgLocation` (défaut) | présente | `true` | `assembleWithBgLocationDebug` |
| `noBgLocation` | **retirée** (overlay `tools:node="remove"`) | `false` | `assembleNoBgLocationDebug` |

> `READ_CALL_LOG` (L1, fonction d'appels) relève du même piège Play ; son retrait
> par flavor est **reporté en L8** (éviter une 2ᵉ dimension = 4 variantes). Il reste
> soumis à l'accord de l'enfant dans l'application, et `-PfeatureCallLog=false` retire la
> fonction ([`26-APPELS-ACCORD.md`](26-APPELS-ACCORD.md) §7).

## 4. Console parent (React, identité prototype)

- **Localisation** : carte **Leaflet + tuiles OpenStreetMap** (MIT, sans clé API —
  meilleur choix archi vs Google Maps : respectueux de la vie privée, pas de
  dépendance propriétaire). Dernière position, précision, zones dessinées,
  **historique de trajets** par jour, arrivées/départs, bouton **« Demander un
  check-in »** (commande `locate`). Marqueurs **CVD-safe** (palette validée,
  identité portée aussi par l'icône/le libellé, jamais la couleur seule).
- **Sécurité / SOS** : bandeau **SOS actif** avec position **live** (Realtime) +
  **« Aide en route »** (ACK E6 — affichée chez l'enfant en quelques secondes, avec
  confirmation d'affichage dans la console, LOT 14) + clôture ; édition
  des **zones de sécurité** (adresse cherchée pendant la frappe puis « Valider », ou placement
  sur la carte ; rayon, alertes) ; alertes
  **batterie faible**. Live via Supabase Realtime (**polling = socle de repli**).
- Depuis le 27/12/2026 (demande du parent), le réglage du **partage de position** (mode, fréquence,
  conservation, précision) est dans **Localisation**, sous la carte (`map/PositionSharingCard.tsx`),
  et plus dans Sécurité / SOS. La recherche d'adresse (`lib/adresses.ts`, `map/AdresseField.tsx`)
  n'envoie que le texte tapé au service public des adresses ; rien ne bouge avant « Valider ».
- Navigation branchée dans `Dashboard.tsx` (`NAV`, `VIEW_TITLE`, type `View`).
- Leaflet isolé en chunk dédié (Vite `manualChunks`). Vérifs : `npm run typecheck`
  + `npm run build` OK.

## 5. Déclaration Google Play (à préparer, finalisée en L8)

- **`ACCESS_BACKGROUND_LOCATION`** = permission **sensible** → formulaire Play +
  **vidéo de démonstration** montrant : la notification de supervision permanente,
  l'écran « mes données », le consentement, l'usage **child_monitoring**. Justification :
  sécurité de l'enfant (localisation transparente, geofencing « bien arrivé », SOS).
- **Divulgation bien visible** (prominent disclosure) dans l'app **avant** toute
  collecte en arrière-plan (déjà couverte par « mes données » + onboarding L0).
- `isMonitoringTool = child_monitoring` dans la Play Console.
- **Plan B refus** : publier la variante **`noBgLocation`** (flavor) — la permission
  `ACCESS_BACKGROUND_LOCATION` est alors absente du manifeste fusionné ; check-in à
  la demande + SOS restent fonctionnels, suivi périodique app ouverte seulement.
- Fiche **Data safety** : ajouter « localisation précise », finalité sécurité,
  partagée uniquement avec le parent du foyer, non vendue, rétention bornée.

## 6. Reporté en tranche 2 (design documenté)

- **D8 — Bulles de confidentialité ado** : l'ado masque une zone (domicile d'un ami…).
  Design : table `location_privacy_zones(child_id, center, radius, label)` ; côté
  appareil, si une position tombe dans une bulle, on remonte **non pas la position**
  mais un marqueur **« zone privée »** (non silencieux — le parent voit qu'une zone
  est privée, exigence d'autonomie ado, K8). Jamais une suppression occulte.
- **E3 — Contacts ICE + fiche médicale** : données **santé = sensibles** →
  chiffrement applicatif (clé non détenue par le serveur) ; table dédiée + écran.
- **E4 — SOS discret** : UI discrète côté enfant (sans alerter l'entourage) pour
  l'ado en danger ; même backend `sos_events` (un flag `discreet`).
- **E5 — « Surveille mon trajet »** (minuteur de sécurité, escalade si non confirmé).
- **V14 — Automatisation de mode par géofence** (École/Downtime déclenchés par lieu)
  et **V18 — rapport de conduite** (profil ado conducteur).
- **Prévenir le parent** (SOS, zones, batterie faible) : livré au **LOT 14** —
  centre d'alertes, notifications Web Push et état vrai du SOS côté enfant, voir
  [`17-ALERTES-PARENT.md`](17-ALERTES-PARENT.md). `dispatch-push` est retirée.

## Appareils sans services Google

Certaines tablettes n'ont pas les services Google : la demande de position échoue alors aussitôt.
L'appli interroge les fournisseurs du système, l'un après l'autre (`FixPolicy.systemProviders`) :
GPS puis réseau pour une position précise, réseau puis GPS sinon, et jamais le GPS si l'enfant n'a
donné que la position approximative. Les mêmes règles de fraîcheur s'appliquent. Sans GPS ni
service de position par le réseau, aucune position n'est envoyée. Les zones
(arrivées et départs) dépendent des services Google et ne fonctionnent pas sur ces appareils.

Autre cas : une tablette **sans GPS**, mais avec les services Google, se situe par le Wi-Fi. C'est
moins précis, et il faut que le Wi-Fi soit allumé.
