# LOT 4 — Filtrage réseau & contenu : notes d'implémentation (tranche 1)

> Incrément vertical : migrations SQL additives (0015, 0016) + RLS, console parent
> (onglet **Filtrage**), module Android de **filtrage DNS local** (`VpnService` +
> resolver userspace), écran enfant « mes données » enrichi (filtrage + journal de
> domaines). Respecte scrupuleusement la ligne rouge **anti-stalkerware** — voir
> [`02-CONFORMITE.md`](02-CONFORMITE.md) et [`01-CAHIER-DES-CHARGES.md`](01-CAHIER-DES-CHARGES.md)
> module C.

> **Mise à jour LOT 13b (décembre 2026) — « filtre web fiable ».** La section
> [§7](#7-lot-13b--filtre-web-fiable) décrit le fonctionnement ACTUEL et fait foi
> là où elle contredit les sections 1 à 6 (écrites pour la tranche 1).

## 1. Lignes rouges appliquées

- **VpnService LOCAL = sinkhole DNS, rien d'autre.** On n'intercepte que le trafic
  **DNS (port 53)** vers un résolveur virtuel ; on décide allow/block/réécriture par
  **nom de domaine** ; on transfère les requêtes autorisées à un résolveur public.
  **JAMAIS** de MITM, **jamais** de déchiffrement TLS, **jamais** d'inspection de
  contenu/payload, **jamais** de proxy distant propriétaire. Un VPN qui déchiffrerait
  HTTPS serait un spyware → **exclu par conception**.
- **Journal = métadonnées de domaines seulement** : `domain` (hostname) + `category`
  + `action` + `occurred_at`. **Jamais** d'URL complète, de requête DNS brute, ni de
  contenu. Rétention bornée (`filter_policy.retention_days`, défaut 30 j ; purge auto
  planifiée en **L8**). Par défaut on ne journalise **que** les blocages/réécritures
  (minimisation art. 5-1-c) ; `log_allowed` étend aux résolutions autorisées (option).
- **Transparence** : le VPN est **visible** (icône clé Android + notification de
  supervision dédiée) ; l'écran enfant « mes données » (`MyDataScreen.kt`) annonce le
  filtrage DNS, le journal de domaines et **ce qui n'est pas collecté** (pages, contenu).
- **112 / urgences & essentiels jamais entravés** : seule l'adresse du résolveur virtuel
  (`10.111.0.1/32`) est routée dans le tunnel — **tout le reste du trafic est inchangé**.
  `DnsFilterEngine` applique une **liste blanche système/essentielle** inviolable
  (connectivité, heure, store, backend, cibles SafeSearch). Le 112 passe par le réseau
  **téléphonique**, hors DNS : il n'est de toute façon jamais concerné.
- **Anti-contournement (C9) TRANSPARENT** : `onRevoke()` (VPN coupé par l'utilisateur ou
  remplacé) **signale** la coupure au parent (`filter_status.vpn_active=false`) **et** à
  l'enfant (notification visible). Jamais en cachette. Le verrouillage « dur »
  (always-on + lockdown en device owner) est **reporté tranche 2**.
- **Graduation par âge** : jeune enfant → **liste blanche stricte** (`whitelist_only`) ;
  (pré)ado → **catégories + Ask-to-Browse** (C6). Presets dans la console.

## 2. Backend (Supabase) — migrations additives

- **`0015_l4_network_filtering`** :
  - `filter_policy` (réglage/enfant : `enabled`, `age_preset`, `blocked_categories[]`,
    `safe_search`, `youtube_restriction`, `whitelist_only`, `ask_to_browse`,
    `log_allowed`, `retention_days`). Privacy by default : filtrage **ON**, SafeSearch
    **ON**, YouTube **modéré** par défaut. **C1/C3/C4/C5/C7.**
  - `filter_rules` (listes blanche/noire : `domain`, `action allow|block`, par enfant,
    unique `(child_id, domain)`). Suffix match (domaine + sous-domaines) côté app. **C2.**
  - `domain_events` (journal **métadonnées** : `domain`, `category`, `action`,
    `occurred_at`) pour les rapports parent (F4-F6). Alimenté par l'appareil enfant.
  - `filter_status` (état VPN reporté par l'appareil : `vpn_active`, `last_active_at`,
    `last_revoked_at`, unique `device_id`) → anti-contournement **transparent** (C9).
  - Types : `app.filter_category`, `app.filter_rule_action`, `app.youtube_mode`,
    `app.domain_event_action`.
  - Audit (K3) : `filter_policy` et `filter_rules` journalisent chaque changement via le
    trigger existant `app.log_rule_change()` (visible par l'enfant).
- **`0016_l4_browse_request`** : ajoute la valeur `browse` à l'enum `app.request_kind`
  (Ask-to-Browse C6) — **réutilise** la table `public.requests` de L2 (co-régulation).
  `payload = { "domain": "ex.com" }`. L'approbation parent crée une règle `filter_rules`
  `allow` ; le refus laisse bloqué.

**RLS** (100 % des nouvelles tables), helpers réutilisés (`app.is_parent_of`,
`app.current_child_id`, `app.device_belongs_to_current_child`). Modèle d'accès :

| Table | Enfant (compte child) | Parent |
|-------|-----------------------|--------|
| `filter_policy` | **lecture** (transparence + application) | lecture + écriture |
| `filter_rules`  | **lecture** (pour appliquer) | lecture + écriture |
| `domain_events` | **insert** (son appareil) + lecture | lecture + suppression (RGPD) |
| `filter_status` | **insert/update** (son appareil) + lecture | lecture + update |

- **Leçon LOT 3 appliquée** : tous les SELECT scindés par enfant utilisent
  `app.is_parent_of(family_id) or child_id = app.current_child_id()` (jamais
  `is_member_of` seul → fuite inter-enfants). `family_id ↔ child_id` validé en
  `WITH CHECK`. Dans les sous-requêtes corrélées, **colonnes qualifiées** par le nom de
  la table de la policy (ex. `domain_events.child_id`) — pas de tautologie no-op.
- `get_advisors(security)` après application : **aucun nouveau finding** — seul subsiste
  `public._l1_write_probe` (sonde L1 à droper, nettoyage côté utilisateur, hors périmètre).
  Policies vérifiées manuellement (`pg_policies`) : aucun SELECT en `is_member_of` seul.

## 3. Application Android

Package `fr.controleparental.child.filter` :

- **`DnsFilterEngine`** (PUR, testable, sans dépendance Android — à l'image de
  `PolicyEngine` en L2) : décide `Allow` / `Block(category)` / `Rewrite(target)` pour un
  nom d'hôte. Ordre : essentiels/système → filtrage désactivé → liste noire → réécriture
  SafeSearch/YouTube → liste blanche → liste blanche stricte → catégorie bloquée → défaut.
- **`DomainLists`** : listes de domaines **embarquées** par catégorie (graines de
  démonstration), liste blanche système/essentielle, réécritures SafeSearch (Google/Bing/
  DuckDuckGo) et YouTube (`restrict(moderate).youtube.com`). ⚠️ Graines à compléter par
  un flux de listes maintenu en production (reporté tranche 2) — la ligne rouge reste
  identique quelle que soit la taille des listes.
- **`DnsPacket` / `IpUdp`** : encodage/décodage **minimal** DNS (lecture du nom demandé,
  construction NXDOMAIN pour un blocage, CNAME pour une réécriture) et enveloppe
  **IPv4/UDP** (parsing + fabrication de réponse, checksum IP). Périmètre tranche 1 :
  IPv4 + UDP/53 + question unique (cas ultra-majoritaire) ; le reste **fail-open** (jamais
  de coupure de connectivité).
- **`LocalDnsVpnService`** (`extends VpnService`) : établit le tunnel
  (`addAddress 10.111.0.2/32`, `addDnsServer 10.111.0.1`, `addRoute 10.111.0.1/32` →
  **seul le DNS** entre dans le tunnel, `allowBypass`), lit les paquets, applique le
  moteur, **transfère les requêtes autorisées** via un **socket protégé** (`protect()`,
  donc hors tunnel — pas de boucle) vers le résolveur public, et réinjecte la réponse.
  Service de premier plan **`specialUse`** + notification de supervision (transparence),
  `startForeground` entouré d'un try/catch (leçon L3). Boucle de synchro (~2 min) +
  heartbeat `filter_status` + flush périodique (~30 s) du journal de domaines.
- **`FilterClient` / `FilterCache`** : sync `filter_policy`+`filter_rules` (cache chiffré
  pour l'hors-ligne), écriture du journal (batch), report de `filter_status`, création des
  demandes Ask-to-Browse (`requests` kind `browse`). Réutilise `SupabaseClient` (session
  enfant, RLS) et le schéma `EncryptedSharedPreferences` existant.
- **`MyDataScreen`** : carte de consentement « Filtrage du web » (`VpnService.prepare` géré
  proprement — pas de crash si refus), résumé de la politique active, et deux lignes de
  transparence (ce qui est journalisé = métadonnées de domaines ; ce qui n'est **jamais**
  collecté = pages/contenu). Le filtrage est gaté par `Config.featureNetworkFilter`.

### Permissions & compat
- `FOREGROUND_SERVICE_SPECIAL_USE` (type du service de filtrage — pas de type `vpn`
  dédié) ; `VpnService` protégé par `BIND_VPN_SERVICE` + **consentement runtime**
  `VpnService.prepare` (toujours visible).
- minSdk 26 / targetSdk 35. `onRevoke()` géré ; `startForeground` en try/catch.
- **Non auto-démarré au boot** en tranche 1 (le VPN requiert le consentement ; s'appuyer
  sur le réglage système **always-on VPN** ou la réouverture de l'app). Le verrouillage
  always-on + lockdown (device owner) est reporté tranche 2.

## 4. Console parent (React, identité prototype)

- Nouvel onglet **Filtrage** (`FilteringView`, branché dans `Dashboard.tsx`) :
  interrupteur général + **état de la protection par appareil** (C9 transparent),
  **presets par âge** (C5), **catégories** à bloquer (C1/C7, CVD-safe : identité par
  libellé + icône, jamais la couleur seule), **SafeSearch** + **YouTube** + **liste
  blanche stricte** + **Ask-to-Browse** + rétention/journalisation, **listes blanche/
  noire** éditables (C2), **file Ask-to-Browse** à approuver (C6), **journal de domaines**
  (métadonnées). Lecture via `lib/filter.ts` (`useFilter`), **polling** (socle ; Realtime
  non requis ici).
- L'approbation d'une demande `browse` (onglet Filtrage **ou** Demandes) crée une règle
  `filter_rules` `allow`. `lib/rules.ts` + `RequestsView` gèrent le libellé/effet `browse`.
- Vérifs : `npm run typecheck` + `npm run build` **OK**.

## 5. Déclaration Google Play (à préparer, finalisée en L8)

- **`VpnService`** = usage **« core »** (le VPN est la fonctionnalité principale : filtrage
  de contenu par contrôle parental). Déclarer dans la Play Console : **trafic LOCAL**,
  **aucun MITM**, aucun déchiffrement, aucun serveur distant. Politique VPN de Google :
  le service doit être au premier plan, **visible**, et ne pas collecter de données de
  navigation — conforme ici (métadonnées de domaines uniquement, journal borné).
- **`FOREGROUND_SERVICE_SPECIAL_USE`** : justification renseignée aussi dans le manifeste
  (`PROPERTY_SPECIAL_USE_FGS_SUBTYPE`).
- **Divulgation bien visible** (prominent disclosure) : écran « mes données » (filtrage +
  journal) + onboarding (L0).
- `isMonitoringTool = child_monitoring` dans la Play Console.
- **Plan B refus** : compiler avec `-PfeatureNetworkFilter=false` (le `VpnService` n'est
  plus exposé par l'UI). Variante/flavor dédié possible si besoin d'en **retirer** la
  déclaration du manifeste fusionné (même principe que `noBgLocation` en L3) — non créé en
  tranche 1 pour éviter une 2ᵉ dimension de flavors (4 variantes).
- Fiche **Data safety** : ajouter « activité d'applications / historique de navigation »
  au sens **métadonnées de domaines filtrés** — finalité sécurité/contrôle parental,
  partagée uniquement avec le parent du foyer, non vendue, rétention bornée.

## 6. Reporté en tranche 2 (design documenté)

- **C8 — Filtrage d'images / détection de nudité on-device** (ML Kit) : classification
  **locale**, **alerte** uniquement, jamais d'upload du contenu brut (voir module G/L6).
- **C9 « dur » — always-on + lockdown** (device owner) : VPN non contournable + détection
  d'apps VPN tierces. Fiable seulement en mode Renforcé ; nécessite le provisioning
  device owner (L2). En Standard, C9 reste **transparent** (alerte de coupure).
- **C10 — détection de sextos sortants (ado)** : on-device → alerte, pas d'exfiltration
  (module G).
- **Veille v2** : réglages **assistants IA** (Gemini/Siri) et **YouTube supervisé** fin
  (au-delà de la réécriture DNS « restricted ») — dépendent de réglages compte/appareil
  non pilotables au seul niveau DNS → à instruire tranche 2.
- **Listes de domaines maintenues** : remplacer les graines embarquées par un flux de
  listes catégorisées synchronisé périodiquement (toujours filtrage DNS, aucun MITM).
- **IPv6 / DNS chiffré / TCP:53** : traités au LOT 13b, voir §7.3 (ce qui est
  couvert et ce qui reste impossible).
- **`dispatch-push`** : accélération push best-effort (infra-flaggée, L5) — non présente ;
  **polling + cache** restent le socle.

## 7. LOT 13b — Filtre web fiable

Code : `apps/child-android/.../filter/**`, écran enfant `ui/FilterActivity.kt` +
`ui/FilterScreen.kt`, console `FilteringView.tsx` + `lib/filter.ts` +
`lib/filterJournal.ts`, migration `0037`. Toute la logique de décision est PURE et
testée en JVM (`DnsPacketTest`, `IpUdpTest`, `DnsFilterEngineTest`,
`DnsResolverCoreTest`, `FilterLogicTest` — 79 tests) ; la logique de la console
par `npm run check:filter` (16 tests) ; le serveur par
`supabase/tests/04_filter_status_test.sql`.

### 7.1 Ordre de décision (`DnsFilterEngine`)

1. filtrage désactivé par le parent → tout passe ;
2. **inviolables** (sondes de connectivité, heure, notre serveur) → toujours
   résolus, même contre la liste noire : sans eux le téléphone perd Internet ou ne
   reçoit plus jamais la règle qui corrige une erreur ;
3. hôte du « DNS privé » réglé sur le téléphone → résolu (voir §7.3 a) ;
4. domaine canari, `resolver.arpa`, résolveurs chiffrés connus → **bloqués** ;
5. cible de réécriture → résolue telle quelle, **jamais réécrite** ;
6. liste noire du parent → bloqué ;
7. essentiels (système Android, boutique, secours) ou liste blanche → autorisé ;
   sinon, en mode « seulement les sites autorisés » → bloqué ; sinon catégorie
   cochée → bloqué ;
8. hôte **autorisé** qui est un moteur de recherche ou YouTube → réécrit.

Conséquences voulues, dites dans la console : en mode « seulement les sites
autorisés », Google et YouTube sont bloqués tant qu'ils ne sont pas dans la liste
blanche (avant le LOT 13b ils restaient ouverts) ; les mettre dans la liste
blanche ne retire pas la recherche sécurisée ; une règle saisie avec « www. »
vaut pour tout le site ; une règle sur `youtube.com` vaut aussi pour ses adresses
annexes (`googlevideo.com`, `ytimg.com`, l'adresse de l'appli…,
`DomainLists.COMPANIONS`).

### 7.2 Recherche sécurisée et YouTube restreint

**Défaut corrigé.** Le filtre répondait un CNAME seul, sans adresse : un client
ne relance pas de requête sur la cible, donc Google, Bing, DuckDuckGo et YouTube
devenaient injoignables dès que le filtrage était actif (réglages par défaut).

**Maintenant** (`DnsResolverCore`) : pour un hôte réécrit, le filtre résout
lui-même la cible auprès du résolveur amont, pour le même type (A ou AAAA), et
répond les **adresses de la version sécurisée sous le nom demandé** (réponse
complète, rien à suivre).

| Cas | Réponse |
|-----|---------|
| A / AAAA d'un hôte réécrit | adresses de la cible, durée de vie bornée à 30–300 s |
| la cible n'a pas d'adresse de ce type | « pas de donnée » (jamais l'adresse non filtrée) |
| HTTPS / SVCB (types 65 / 64), ANY, CNAME | « pas de donnée » : ces enregistrements donneraient au navigateur les adresses du service non filtré |
| résolveur amont injoignable | réponse de moins d'une heure si on en a une, sinon SERVFAIL |

Hôtes réécrits — correspondance **exacte**, d'après la documentation de chaque
service (`DomainLists.SAFE_SEARCH_REWRITE`, `YOUTUBE_HOSTS`) :

| Service | Hôtes | Cible |
|---------|-------|-------|
| Google | `google.<tld>` et `www.google.<tld>` pour les 187 domaines de <https://www.google.com/supported_domains> (`GoogleDomains.kt`, relevé du 1er décembre 2026) | `forcesafesearch.google.com` |
| Bing | `bing.com`, `www.bing.com`, `edgeservices.bing.com` | `strict.bing.com` |
| DuckDuckGo | `duckduckgo.com`, `www.duckduckgo.com` | `safe.duckduckgo.com` |
| Brave Search | `search.brave.com` | `forcesafe.search.brave.com` |
| Ecosia | `ecosia.org`, `www.ecosia.org` | `strict-safe-search.ecosia.org` |
| Pixabay | `pixabay.com` | `safesearch.pixabay.com` |
| YouTube | `www.youtube.com`, `m.youtube.com`, `youtubei.googleapis.com` (appli), `youtube.googleapis.com`, `www.youtube-nocookie.com` | `restrictmoderate.youtube.com` ou `restrict.youtube.com` |

Google demande de **ne pas** réécrire `youtube.com` sans « www », `youtu.be`,
`ytimg.com` ni `googleapis.com` : ils ne le sont pas. Les moteurs sans réglage de
ce type (Qwant, Yahoo, Startpage…) ne sont pas forcés : la console le dit et
propose de les bloquer.

### 7.3 Contournements

**a) « DNS privé » d'Android (DNS sur TLS).** Réglé sur un fournisseur, il envoie
les requêtes chiffrées directement à ce fournisseur : le filtre ne voit plus
rien alors que le tunnel tourne. `PrivateDnsProbe` relève toutes les 30 s les
réglages réseau (`LinkProperties.privateDnsServerName`, `isPrivateDnsActive` du
réseau du tunnel, réglages globaux) ; `BypassDetector` décide. Résultat : état
**« contourné »** remonté dans `filter_status.bypass_reason = 'private_dns'`,
notification permanente et alerte chez l'enfant (avec la marche à suivre),
explication dans la console. Le mode « Automatique » n'est pas un contournement
(notre résolveur ne parle pas TLS, Android revient au DNS classique).
Choix assumé : le nom du fournisseur réglé reste résoluble — on **signale** le
contournement, on ne le transforme pas en panne d'Internet. Empêcher ce réglage
demande le mode Renforcé (device owner) : hors de ce lot.

**b) Navigateurs à DNS chiffré.** Le domaine canari `use-application-dns.net`
et `resolver.arpa` (découverte d'un résolveur chiffré) répondent « n'existe
pas » : Firefox et les clients qui les consultent restent sur le DNS du système.
Les **noms** des résolveurs chiffrés publics connus ne se résolvent pas quand le
filtrage est actif. Liste : `DomainLists.ENCRYPTED_RESOLVERS` (Google,
Cloudflare, Quad9, OpenDNS, AdGuard, NextDNS, CleanBrowsing, Control D, Mullvad,
dns0.eu et une vingtaine d'autres). **Pour la modifier : ajouter ou retirer un
domaine dans cette liste** (un domaine couvre ses sous-domaines) ; le test
`knownEncryptedResolversDoNotResolve` en vérifie des exemples. Ces blocages ne
sont ni journalisés ni notifiés (adresses techniques).

**c) IPv6 et TCP.** Le résolveur virtuel existe en IPv4 (`10.111.0.1`) **et** en
IPv6 (`fd66:696c:7472::1`) ; ce sont les SEULS serveurs DNS annoncés au système,
qui les utilise pour toutes les applis tant que le tunnel tourne : aucune adresse
de serveur DNS, v4 ou v6, du réseau d'origine n'est utilisée. Les deux familles
d'adresses sont explicitement autorisées (sinon Android bloque la famille
absente du tunnel) et le reste du trafic n'entre pas dans le tunnel.

**Ce qui reste impossible ou non couvert** (à dire, pas à cacher) :

- un résolveur chiffré **absent de la liste**, ou joint **par son adresse IP** ;
- une appli qui interroge elle-même un serveur DNS par son adresse IP
  (`8.8.8.8:53`) ou qui se lie explicitement au réseau d'origine ;
- le **DNS sur TCP** vers le résolveur virtuel n'est pas servi (il faudrait une
  pile TCP dans l'appli). Pour qu'un client n'en ait pas besoin, une réponse
  amont tronquée est rejouée en TCP par le filtre ; seule une réponse de plus de
  1 452 octets revient tronquée ;
- un autre VPN, un proxy, Tor, le navigateur d'une autre appli-VPN : un seul VPN
  à la fois sur Android, l'autre **coupe** le nôtre — ce qui est signalé (§7.4) ;
- les listes de catégories sont encore des exemples (lot suivant).

### 7.4 Coupure, réactivation, « VPN permanent »

- `onRevoke()` (VPN coupé par l'enfant ou remplacé par un autre VPN) : l'état
  « coupé » remonte au parent, l'enfant reçoit une notification **« Réactiver »**.
  Le filtrage reste *voulu* : au **redémarrage** du téléphone (ou à la mise à jour
  de l'appli) il repart seul si le consentement VPN d'Android existe toujours ;
  sinon la notification « Réactiver » est affichée.
- **Console → « Demander la réactivation »** : écrit
  `filter_status.reactivation_requested_at` ; `FilterWatchdog` (appelé par la
  boucle de supervision, toutes les 30 s quand le tunnel ne tourne pas) affiche la
  notification sur le téléphone et accuse réception
  (`reactivation_notified_at`). **Android ne permet pas de démarrer un VPN sans
  le geste de l'utilisateur** : la console le dit telle quelle, elle ne promet
  pas une réactivation à distance.
- **« VPN permanent » (réglage Android).** Réglages > Réseau et Internet > VPN >
  roue dentée de « Filtrage parental » > **VPN permanent**. Android relance alors
  lui-même le tunnel au démarrage et après une coupure, sans redemander l'accord.
  À activer une fois par le parent sur le téléphone ; c'est le moyen le plus sûr
  d'éviter les coupures en mode Standard. **Ne pas** cocher « Bloquer les
  connexions sans VPN » : notre tunnel ne transporte que le DNS, tout le reste
  d'Internet serait coupé. En mode Renforcé (device owner), l'appli active ce
  réglage elle-même (`ReinforcedEnforcer.setAlwaysOnVpn`).

Migration `0037` : colonnes `bypass_reason`, `reactivation_requested_at`,
`reactivation_notified_at` ; une garde par trigger fait que le parent ne peut
écrire **que** la demande (horodatée par le serveur, sans toucher `updated_at`)
et que l'appareil ne peut ni la forger ni l'effacer. L'appli tolère un serveur
pas encore migré (l'état actif/coupé remonte quand même).

### 7.5 Demande d'accès à un site (C6)

Si le parent a coché « permettre à l'enfant de demander l'accès » — et seulement
dans ce cas :

- quand un site est bloqué : **une** notification regroupée « Site bloqué —
  demander l'accès ? », au plus une alerte toutes les 10 minutes et une fois par
  site toutes les 6 heures (`BlockNotifyPolicy`) ; jamais pour les blocages
  techniques (publicité, sites malveillants, résolveurs chiffrés) ;
- écran « Filtrage du web » : derniers sites bloqués (regroupés par domaine
  principal, 30 au plus, gardés sur l'appareil), bouton « Demander l'accès » et
  état de chaque demande (en attente, acceptée, refusée).

La demande porte le **domaine principal** : l'accord du parent autorise tout le
site. Rien n'est noté sans notification de supervision visible.

### 7.6 Journal

- Côté appareil, un même site pour une même action n'est noté qu'**une fois par
  10 minutes** (`EventThrottle`) : le parent a besoin de « ce site, ce jour-là »,
  pas de chaque requête.
- Côté console : regroupement par site et par jour, recherche, filtre
  bloqués/autorisés, vues « moteurs de recherche » et « vidéo » (quel service,
  quand — jamais les mots recherchés ni les vidéos), pagination par 200 lignes.
  Le motif d'un blocage sans catégorie (liste noire ou hors liste blanche) est
  déduit des règles actuelles.

### 7.7 Format des listes de catégories (prêt pour le lot suivant)

`DomainListParser` : texte UTF-8, **un domaine par ligne**, `#` pour les
commentaires, format « hosts » accepté (`0.0.0.0 exemple.com`), `*.` de tête
ignoré, lignes illisibles ignorées. Un fichier par catégorie, nommé d'après la
valeur de `app.filter_category` (`adult.txt`…). `DomainSet` cherche en un accès
par étiquette du nom, quelle que soit la taille de la liste. Brancher de vraies
listes = construire `CategoryLists` à partir de ces fichiers et le passer à
`DnsFilterEngine`. Tant que « armes » et « haine » n'ont pas de liste, la console
ne les propose pas (constante `CATEGORIES_WITHOUT_LIST`, gardée en phase par le
test `categoriesWithoutAListBlockNothing`).

### 7.8 Scénarios à rejouer sur émulateur (LOT 13c)

1. Filtrage actif, réglages par défaut : `google.com`, `www.google.fr`,
   `bing.com`, `duckduckgo.com`, `www.youtube.com` s'ouvrent ; leur adresse est
   celle de la cible sécurisée (comparer à `forcesafesearch.google.com`,
   `strict.bing.com`, `restrictmoderate.youtube.com`) ; une recherche explicite
   affiche le bandeau « SafeSearch activé ».
2. Appli YouTube : la page d'accueil et une vidéo se lisent ; le mode restreint
   est verrouillé dans les réglages de l'appli.
3. Un site d'une catégorie bloquée ne se résout pas ; avec « demandes d'accès »
   cochée : notification, bouton « Demander l'accès », demande visible dans la
   console, accord → le site s'ouvre après la synchronisation (≤ 2 min).
4. Liste noire et liste blanche (dont une règle saisie avec « www. ») ; mode
   « seulement les sites autorisés » : Google bloqué, puis autorisé → s'ouvre en
   recherche sécurisée ; le Play Store et les notifications continuent de marcher.
5. Coupure du VPN dans les réglages → notification « Réactiver », console
   « coupé » ; « Demander la réactivation » → notification en moins d'une minute ;
   « Réactiver » → « actif ». Redémarrage du téléphone → le filtre repart seul.
6. DNS privé réglé sur `dns.google` → état « contourné » sur le téléphone (≤ 30 s)
   et dans la console (≤ 2 min) ; retour à « Automatique » → « actif ».
7. Firefox (DNS via HTTPS par défaut) et Chrome (« DNS sécurisé » réglé sur
   Cloudflare) : un site bloqué reste bloqué.
8. Réseau IPv6 seul (données mobiles) et Wi-Fi IPv4 : Internet fonctionne dans
   les deux cas, filtrage compris.
