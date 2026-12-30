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
- **`0109_trajets_par_periode`** (27/12/2026, observation n° 15 du parent) : deux fonctions de
  **lecture** — `location_days` et `location_track` — décrites au §4 bis. Aucune table, aucun
  index, aucune donnée de plus : elles lisent `location_fixes` avec les droits de l'appelant.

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
  **historique de trajets** par période (§4 bis), arrivées/départs, bouton **« Demander la
  position »** (commande `locate`). Marqueurs **CVD-safe** (palette validée,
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

## 4 bis. Trajets par période et position à la demande (27/12/2026)

Observation n° 15 du parent : « trajets par intervalle personnalisé, jour, semaine, mois, 3 mois
au plus, et lieu exact à la demande ». Ce qui est livré ne recueille ni ne transmet rien de plus
sur l'enfant : c'est un autre affichage de positions déjà partagées. L'application enfant, les
textes légaux et les autorisations Android sont inchangés.

**Serveur — migration `0109`** (banc `supabase/tests/49_trajets_test.sql`). Deux fonctions
`STABLE`, `SECURITY INVOKER`, `search_path` vide, réservées aux comptes connectés : la RLS de
`location_fixes` décide (un parent lit sa famille, un enfant ses propres positions, personne
d'autre). Elles n'écrivent rien.

| Fonction | Rend | Bornes |
|---|---|---|
| `location_days(p_child_id, p_tz)` | les jours qui ont des positions, dans le fuseau demandé : `day`, `count`, `first_at`, `last_at` | 92 jours ; `count` exact tant que 3 000 positions n'ont pas été lues, `null` au-delà (les heures restent données) |
| `location_track(p_child_id, p_from, p_to)` | `{ step_sec, truncated, devices, points:[{t, lat, lng, acc, src, dev}] }` | période de 92 jours au plus (`period_too_long`), 4 000 points au plus (`truncated`) |

`location_track` allège selon la longueur : **toutes** les positions jusqu'à 26 heures, **une par
5 minutes** jusqu'à 8 jours, **une par 15 minutes** jusqu'à 32 jours, **une par 45 minutes**
au-delà, par appareil. Les positions demandées par le parent (`on_demand`) et celles d'un SOS sont
toujours gardées. Une lecture ne ramène jamais plus de quelques milliers de lignes : la fonction
saute de position en position (« la première position de cet appareil à partir de tel instant »,
puis le début de la tranche suivante), par l'index `(device_id, captured_at)` : une ligne lue par
point gardé, aucune pour une tranche vide. La borne de fin de période se vérifie dans la fonction,
pas dans la requête : écrite comme un calcul, elle cesse d'être une condition d'index sous la règle
d'accès (constaté sur PostgreSQL 18 : 22 millions de lignes lues pour trois mois). Les positions
demandées et SOS par l'index `(child_id, source, captured_at desc)`, sans lire les régulières.

> **Pourquoi ces lectures sont comptées.** La règle d'accès de `location_fixes` coûte environ
> 0,2 ms **par ligne lue** (appel de `app.is_parent_of`). Compter 130 000 positions prend 25 s ;
> les deux fonctions lisent donc par sondes bornées (mesuré sur le banc : 90 jours de positions
> à la minute → moins d'une seconde, 2 000 points rendus). `location_track` fixe pour elle seule
> `enable_sort = off` et `jit = off` : sans cela le planificateur trie parfois toute la période.

**Application parent — page Localisation** (`views/LocationView.tsx`, `map/PeriodPicker.tsx`,
`map/TrackSteps.tsx`, `map/TripsHistoryCard.tsx`, `lib/locationPeriod.ts`, logique pure `lib/trajets.ts`) :

- **Aujourd’hui · Hier · Semaine · Ce mois-ci · De… à… · Récent** (Lot D, P1 : « Aujourd’hui »
  par défaut, aligné sur le modèle partagé `lib/periods.ts`), avec les flèches précédent / suivant.
  La semaine va du lundi au dimanche, le mois est celui du calendrier. Jamais une date à venir,
  jamais plus de **90 jours** en arrière ; une saisie refusée est expliquée et ne part pas au
  serveur. Une flèche arrivée au bout (aujourd'hui, 90 jours) est annoncée sans effet
  (`aria-disabled`) mais n'est jamais « disabled » : au clavier, elle garde le focus.
- **Cadrage de la carte** (Lot D, P16) : sur la vue du jour (« Aujourd’hui », « Hier », un jour)
  et sur « Récent », la carte est centrée sur la dernière position au niveau de la rue (zoom 16),
  même lorsqu'une zone de sécurité est éloignée ; elle suit les nouvelles positions tant que le
  parent n'a pas déplacé la carte. Un déplacement manuel fait apparaître « Recentrer » ; un bouton
  « Tout voir » cadre la position, le trajet et les zones. Sur plusieurs jours, la carte cadre le
  trajet avec un bouton « Recentrer sur la position actuelle ». Les zones restent dessinées.
- **Une période qui contient aujourd'hui n'est pas figée** : quand une position arrive (canal en
  direct, ou relecture des dernières positions), la période est relue — au plus une fois par
  30 secondes, et pas plus souvent que le pas d'allègement (5, 15 ou 45 minutes). Une période
  passée n'est jamais relue. « Récent » reste l'affichage en direct d'avant : ses 60 dernières
  positions sont reliées par un seul trait, sans tenir compte des trous ni de l'appareil.
- **Arrêts et trajets** écrits dans l'ordre du temps : heure de début et de fin, durée, et le nom
  de la zone du parent où tombe l'arrêt. Un arrêt = au moins **5 minutes** au même endroit (Lot D,
  P17 — ramené de 10 à 5 min ; 150 m, ou l'imprécision annoncée des positions). Comme un arrêt
  demande deux positions au même endroit, lorsque l'écart habituel entre deux positions dépasse
  5 minutes, l'aide l'indique franchement (« avec une position toutes les N min, un arrêt plus
  court ne peut pas être vu ») et renvoie vers le réglage de fréquence sans le modifier. Toucher
  une ligne place la carte dessus et s'appuie sur le retour d'étape (`useStepValue`). Ce calcul
  est fait dans le navigateur du parent : rien n'est enregistré ni envoyé.
- **Historique des trajets** (Lot D, P18, `map/TripsHistoryCard.tsx`) : carte en fin de page
  (après « Historique des positions » et « Arrivées & départs »), calculée localement à partir des
  positions déjà gardées (`stepsOf`), sans nouvelle collecte ni appel extérieur : une ligne par
  trajet (jour, heures de départ et d'arrivée, zone(s) de sécurité éventuelles, durée, distance),
  filtre par période partagé (« Aujourd’hui » par défaut), clic affichant le trajet sur la carte
  avec retour d'étape (`useStepValue`), et rappel qu'effacer un jour de positions efface aussi ses
  trajets.
- Un **trou** est écrit (« Aucune position de 12:00 à 13:30 ») et la carte **ne relie jamais**
  les deux positions qui l'entourent. Seuil : trois fois la fréquence réglée, deux fois le pas
  d'allègement, 20 minutes au moins. Deux téléphones du même enfant font deux listes et deux traits.
- Période plus longue que la conservation réglée : « Vous gardez N jours de positions : rien avant
  le … », avec un bouton qui mène au réglage « Conservation » (7, 30 ou 90 jours). La page ne
  change jamais ce réglage toute seule, et dit qu'il ne vaut que pour l'avenir.
- La liste des jours à effacer vient de `location_days` (elle ne voyait que les 1 000 dernières
  positions). Un jour effacé (`history_erase`) quitte la liste et la carte.
- **Repli** : si l'une des deux fonctions manque (application publiée avant la migration), la page
  garde son fonctionnement d'avant — « Récent » et un bouton par jour — sans message d'erreur.
- La consultation reste notée au journal comme avant (`audit_view('location_map')`, une entrée
  par demi-heure) ; lire une période n'écrit rien.

**« Demander la position »** (`lib/locateRequest.ts`, `map/LocateStatus.tsx`) : le résultat est
écrit en clair — « Léa était à 210 m de « Maison » à 14:32 (précision ±8 m) » ou « dans la zone
« École des Tilleuls » » — à partir des zones du parent ; aucune adresse n'est cherchée, rien ne
part vers un tiers. Une position peu précise (plus de ±50 m, réglage « Équilibrée ») est signalée.
Le bouton existe aussi sur la **Vue d'ensemble** (`LocateCard.tsx`) : aucune position n'y est lue
avant la demande, et la position affichée est notée au journal comme l'ouverture de la carte.

Essais : `npm run test:logic` (`scripts/test-logic-trajets.mjs`), parcours `e2e/trajets.mjs`.

**Hors de ce lot** (décision du parent, montée de version des textes ou application enfant) :
forcer un relevé GPS précis à la demande quel que soit le réglage de précision (application
enfant) ; écrire le nom de la rue (la position partirait vers un service d'adresses, donc un
tiers) ; dire à l'enfant, dans « Mes données », que ses trajets se lisent par période.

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
