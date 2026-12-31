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
- **`DomainLists`** : listes de domaines **embarquées** par catégorie (§7.7), liste blanche système/essentielle, réécritures SafeSearch (Google/Bing/
  DuckDuckGo) et YouTube (`restrict(moderate).youtube.com`). La ligne rouge reste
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
- **Listes de domaines maintenues** : **fait**, voir §7.7 (embarquées, renouvelées avec
  l'application).
- **IPv6 / DNS chiffré / TCP:53** : traités au LOT 13b, voir §7.3 (ce qui est
  couvert et ce qui reste impossible).
- **`dispatch-push`** : **retirée au LOT 14** (elle n'a jamais pu rien envoyer). Côté
  enfant, **polling + cache** restent le seul chemin ; les notifications aux **parents**
  passent désormais par la fonction `push-send` (Web Push), voir
  [`17-ALERTES-PARENT.md`](17-ALERTES-PARENT.md).

## 7. LOT 13b — Filtre web fiable

Code : `apps/child-android/.../filter/**`, écran enfant `ui/FilterActivity.kt` +
`ui/FilterScreen.kt`, console `FilteringView.tsx` + `lib/filter.ts` +
`lib/filterJournal.ts`, migrations `0037` et `0038`. Toute la logique de décision
est PURE et testée en JVM (`DnsPacketTest`, `IpUdpTest`, `IpTcpTest`,
`DnsFilterEngineTest`, `DnsResolverCoreTest`, `FilterLogicTest`,
`FilterDisclosureTest`, `DnsGoldenTest`, `DnsFuzzTest` — 133 tests) ; la logique
de la console par `npm run check:filter` ; le serveur par
`supabase/tests/04_filter_status_test.sql` et `05_browse_guard_test.sql`.

### 7.1 Ordre de décision (`DnsFilterEngine`)

1. filtrage mis en pause par le parent → tout passe, **sans** réécriture ;
2. **inviolables** (sondes de connectivité, heure, notre serveur) → toujours
   résolus, même contre la liste noire : sans eux le téléphone perd Internet ou ne
   reçoit plus jamais la règle qui corrige une erreur ;
3. hôte du « DNS privé » réglé sur le téléphone → résolu (voir §7.3 a) ;
4. domaine canari, `resolver.arpa`, résolveurs chiffrés connus → **bloqués**
   (adresses techniques : jamais montrées à l'enfant) ;
5. liste noire du parent → bloqué (la décision retient la **règle** qui bloque :
   une demande d'accès porte sur elle, voir §7.5) ;
6. essentiels (système Android, notifications push, boutique, secours) ou liste
   blanche → autorisé — sauf l'hébergement de contenu public
   (`storage.googleapis.com`, `firebasestorage.googleapis.com`,
   `script.googleusercontent.com`…), qui n'est jamais « essentiel » ;
   sinon, en mode « seulement les sites autorisés » → bloqué ; sinon catégorie
   cochée → bloqué ;
7. hôte **autorisé** qui est un moteur de recherche ou YouTube → réécrit.

Une requête DIRECTE vers une cible de réécriture (`safe.duckduckgo.com`,
`forcesafesearch.google.com`…) suit les règles normales : bloquer
`duckduckgo.com` bloque aussi `safe.duckduckgo.com`, et le mode « seulement les
sites autorisés » les bloque tant que le moteur n'est pas dans la liste blanche.
La réécriture n'en souffre pas : le filtre résout lui-même la cible en amont,
sans passer par cette décision.

Conséquences voulues, dites dans la console : en mode « seulement les sites
autorisés », Google et YouTube sont bloqués tant qu'ils ne sont pas dans la liste
blanche ; les mettre dans la liste blanche ne retire pas la recherche sécurisée ;
une règle saisie avec « www. » vaut pour tout le site ; une règle sur
`youtube.com` vaut aussi pour ses adresses annexes (`googlevideo.com`,
`ytimg.com`, l'adresse de l'appli…, `DomainLists.COMPANIONS`). « Bloquer » passe
avant tout, sauf les quelques adresses inviolables du point 2. La console refuse
de bloquer ou d'autoriser en un clic un domaine qui couvre des adresses
indispensables au téléphone (`googleapis.com`, `google.com`, `gstatic.com`…) et
demande une confirmation explicite si le parent le saisit à la main.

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
| tout autre type (HTTPS/SVCB 65/64, ANY, CNAME, TXT, MX, SRV…) | « pas de donnée », **sans appel amont** : le nom d'origine n'est jamais transmis au résolveur public (un enregistrement HTTPS donnerait au navigateur les adresses du service non filtré) |
| résolveur amont injoignable | réponse de moins d'une heure si on en a une, sinon SERVFAIL |
| réponse amont dont l'identifiant ou la question diffère | ignorée (réponse usurpée) |

Les réponses fabriquées (NXDOMAIN, « pas de donnée », SERVFAIL, NOTIMP pour un
opcode autre que « requête », FORMERR, tronquée, adresses) sont relues par une
implémentation DNS indépendante (dnsjava, `DnsGoldenTest`) ; les lecteurs de
paquets sont soumis à 300 000 messages aléatoires (`DnsFuzzTest`).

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

**a) « DNS privé » d'Android (DNS sur TLS).** En mode « nom d'hôte du
fournisseur » (strict), Android exige du DNS chiffré vers ce fournisseur, que
notre résolveur ne sert pas : garder le tunnel rendrait **toute** résolution
impossible (plus d'Internet). `PrivateDnsProbe` relève toutes les 30 s les
réglages réseau (`LinkProperties.privateDnsServerName`, `isPrivateDnsActive`,
réglages globaux) ; `BypassDetector` et `PrivateDnsPolicy` décident :

- DNS privé strict → le filtrage est **SUSPENDU** : le tunnel s'arrête (le
  filtrage reste voulu), l'enfant reçoit une alerte qui dit pourquoi et comment
  le rétablir, le parent voit « suspendu (DNS privé) »
  (`filter_status.vpn_active = false`, `bypass_reason = 'private_dns'`). Dès que
  le réglage revient sur « Automatique » ou « Désactivé », `FilterWatchdog`
  relance le tunnel (sans geste si le consentement VPN existe encore ; sinon
  notification « Réactiver ») ;
- cas rare : DNS privé strict **et** « Bloquer les connexions sans VPN » →
  arrêter le tunnel couperait tout ; il est gardé, l'état est « contourné »
  (`vpn_active = true`, `bypass_reason = 'private_dns'`) et l'alerte dit
  qu'Internet risque de ne plus marcher ;
- le mode « Automatique » n'est pas un contournement : Android tente le DNS
  chiffré vers notre résolveur (port 853), reçoit un refus immédiat (RST, voir c)
  et revient au DNS classique, donc au filtre.

Le nom du fournisseur réglé reste résoluble et n'est jamais remonté au serveur
(seul le code `private_dns` l'est). Empêcher ce réglage demande le mode
Renforcé (device owner) : reporté.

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
de serveur DNS, v4 ou v6, du réseau d'origine n'est utilisée. Si l'appareil
refuse la configuration IPv6, le tunnel est rétabli en IPv4 seul. Les deux
familles d'adresses sont explicitement autorisées (`allowFamily` : sinon Android
bloque la famille absente du tunnel) et le reste du trafic n'entre pas dans le
tunnel. Une connexion TCP vers le résolveur virtuel (DNS sur TCP, port 53, ou
DNS chiffré opportuniste, port 853) reçoit un **RST** immédiat : le système
revient à l'UDP sans attendre de délai. Le tunnel accepte des réponses DNS
jusqu'à 4 096 octets (MTU relevée : seul le DNS local y passe) ; au-delà, la
réponse est tronquée.

**Résolveurs amont (LOT 23).** Course **échelonnée** (`UpstreamRace`) : le
dernier serveur qui a répondu (au plus 10 min, puis retour à Quad9), Quad9
(`9.9.9.9`), son second serveur (`149.112.112.112`), puis, en dernier recours, les
serveurs DNS du réseau d'origine (portail captif, réseau qui bloque les DNS publics).
Le premier est interrogé tout de suite ; toutes les 300 ms sans réponse (ou dès qu'un
serveur échoue), le suivant l'est aussi ; la première réponse valable l'emporte, au plus
2,5 s en tout (1,5 s par serveur) — bien en deçà de l'abandon du résolveur d'Android
(~5 s). Avant le LOT 23, les serveurs étaient essayés **en série** (2 s chacun) : quand
Quad9 était filtré ou lent (box, réseau scolaire), il fallait plus de 4 s pour atteindre
le DNS du réseau. Quand Quad9 répond vite, la requête ne part nulle part ailleurs. Les
DNS du réseau sont suivis en direct (`NetworkCallback`, `UnderlyingNetworks`) : au
passage Wi-Fi ↔ données mobiles, le « dernier bon serveur » et les réponses gardées sont
oubliés. La décision de filtrage est prise AVANT : le repli ne laisse rien passer de plus,
mais il perd le blocage des sites malveillants propre à Quad9 (non signalé à la console :
limite connue). Une réponse dont l'identifiant ou la question ne correspond pas à la
requête est ignorée ; une réponse SERVFAIL ou REFUSED n'est gardée que faute de mieux. Au
plus 48 requêtes sont traitées en même temps ; au-delà, SERVFAIL immédiat (le client
réessaie).

**Réponses gardées (LOT 23, `DnsAnswerCache`).** Les réponses AUTORISÉES (NOERROR,
complètes) sont gardées en mémoire, au plus 5 min (moins si leur durée de vie est plus
courte), et resservies avec la durée qui reste. La décision de filtrage est toujours prise
AVANT, à chaque requête : un site que le parent vient de bloquer ne sort jamais du cache.
Toute réponse relayée annonce au plus 5 min de durée de vie (Android la garde aussi
longtemps qu'elle le dit : une durée d'une journée laissait un site tout juste bloqué
s'ouvrir encore des heures). Amont muet : une réponse expirée depuis moins d'une heure
est resservie avec 30 s de durée de vie (RFC 8767) plutôt que rien. Rien n'est écrit ni
envoyé ; tout est oublié au changement de réseau et à la suspension.

**Fiabilité du tunnel (LOT 23).** Incident du 10/12/2026 (téléphone réel, Android 16) :
le tunnel restait établi (icône clé), mais plus AUCUNE résolution DNS n'aboutissait pour
tout le téléphone — y compris pour notre appli (plus de synchro ni de rapport au parent ;
un SOS aurait pu ne pas partir) — jusqu'au redémarrage. Causes : une seule erreur de
lecture du tunnel terminait la boucle à jamais (tunnel toujours établi), rien ne
surveillait que le tunnel SERVAIT encore, amont en série, et toutes les requêtes passaient
par le réservoir de fils partagé du reste de l'appli. Désormais :

- **notre appli est hors du tunnel** (`addDisallowedApplication`) : la synchro, les
  rapports au parent et le SOS ne dépendent plus jamais du filtre. Ce n'est **pas** un
  contournement : ce trafic va à notre serveur de supervision, et l'appli enfant n'ouvre
  aucun site (les liens s'ouvrent dans le navigateur, qui reste filtré). Si Android
  refusait l'exclusion, le tunnel serait établi sans (journalisé) ;
- **boucle de lecture indestructible** : lecture non bloquante attendue par `poll()`
  (1 s), une erreur est journalisée et la lecture reprend après une courte pause
  croissante (`ReadLoopPolicy`) ; seule une série de 20 erreurs d'affilée fait sortir la
  boucle, ce que la veille voit aussitôt. `isRunning` dit la réalité : tunnel en service
  ET boucle vivante qui « bat » (et non plus « `establish()` a réussi ») ;
- **veille de vivacité** dans le service, toutes les 15 s (`TunnelHealthPolicy`) :
  boucle **figée** → un nouveau fil de lecture sur le **même** tunnel (LOT 23b :
  l'interface et le réseau VPN d'Android ne bougent pas, aucune coupure DNS pour les
  applis ; rétablir tout le VPN faisait basculer l'interface, et une résolution
  échouait pendant la bascule — S28.5 sur Android 15) ; boucle **morte** (sortie après
  une série d'erreurs de lecture, descripteur suspect) → tunnel **reconstruit** (fermer
  + rétablir, le consentement existe) ; au plus 3 réparations en 10 min ; amont muet (≥ 3 échecs complets, aucune réponse
  depuis 30 s) **alors que le réseau d'origine a un Internet validé par Android** →
  reconstruction, puis, si rien ne revient 20 s après, **SUSPENSION VISIBLE** du filtrage
  (ci-dessous) plutôt qu'un trou noir. Des échecs isolés déclenchent une sonde technique
  (« NS de la racine », aucun nom de site). Un réseau secondaire qui va et vient (données
  mobiles alors que le Wi-Fi reste validé) ne remet pas la mesure de panne à zéro, sauf si
  un DNS disparaît avec lui. Hors ligne (Internet non validé), rien n'est
  suspendu : le filtre n'y est pour rien. Avec « Bloquer les connexions sans VPN »,
  suspendre couperait tout : le tunnel est seulement reconstruit (au plus toutes les
  2 min). `FilterWatchdog` vérifie de son côté que cette veille passe encore et la relance
  sinon (au plus une fois par minute) ;
- **suspension faute d'amont** : le tunnel est fermé (Internet refonctionne avec le DNS
  du réseau), l'enfant reçoit une alerte (« Filtrage suspendu pour un moment » : aucun
  site n'est filtré, ses parents le voient, il repartira seul), la notification
  permanente le dit, et le parent voit « suspendu (service DNS injoignable) »
  (`vpn_active = false`, `bypass_reason = 'upstream_unreachable'` ; le passage à
  `vpn_active = false` déclenche l'alerte « Filtre Internet » de la console). Le service
  reste en vie et réessaie toutes les 30 s pendant 10 min, puis toutes les 2 min, et tout
  de suite à un changement de réseau ; dès que l'amont répond, le tunnel est rétabli sans
  geste et l'état « actif » remonte. Aucune migration : `bypass_reason` est un texte libre
  validé par 0037. Jamais de suspension silencieuse (invariants a/b) ;
- **fils dédiés** : lecture du tunnel (1 fil), requêtes (au plus 48), échanges amont (au
  plus 64), veille (1 fil). Plus rien ne dépend de `Dispatchers.IO`, partagé avec le reste
  de l'appli (dont les coroutines attendaient elles-mêmes une résolution DNS servie par ce
  tunnel : risque d'auto-famine).

Le défaut S08.5 (google.com non résolu, sur Android 15 seulement) avait d'abord été rattaché
à cette famille : google.com est une réécriture « recherche sécurisée » dont la cible
(`forcesafesearch.google.com`) était résolue par la chaîne en série ; une perte de paquet
vers Quad9 suffisait à dépasser le délai et à renvoyer SERVFAIL. Course échelonnée et
réponses gardées couvrent ce cas. Mais S08.5 a encore échoué ensuite : le LOT 37 a trouvé
une cause plus probable, **du côté de l'essai et non du filtre** (réseau coupé par Android 15
aux applis en arrière-plan, docs/16 § 4). S08.5 reste au socle et garde son diagnostic
(`journaux/s08-5-dns.txt`). Constat du LOT 23, toujours utile : le résolveur d'Android
interroge A et AAAA en parallèle et peut abandonner tout le nom si l'une échoue. Une cible de
réécriture sans adresse IPv6 joignable reçoit donc « pas d'adresse IPv6 » (jamais l'adresse
non filtrée ; l'IPv4 sécurisée suffit), et chaque échec d'amont est journalisé serveur par
serveur, sans aucun nom demandé (tag `FiltreDns`, recopié dans le journal du job à l'échec de
S08.5).

**Ce qui reste impossible ou non couvert** (à dire, pas à cacher) :

- un résolveur chiffré **absent de la liste**, ou joint **par son adresse IP** ;
- une appli qui interroge elle-même un serveur DNS par son adresse IP
  (`8.8.8.8:53`) ou qui se lie explicitement au réseau d'origine ;
- le **DNS sur TCP** vers le résolveur virtuel n'est pas servi (il faudrait une
  pile TCP dans l'appli) : refusé tout de suite (RST). Pour qu'un client n'en ait
  pas besoin, une réponse amont tronquée est rejouée en TCP par le filtre ; seule
  une réponse de plus de 4 096 octets revient tronquée ;
- un autre VPN, un proxy, Tor, le navigateur d'une autre appli-VPN : un seul VPN
  à la fois sur Android, l'autre **coupe** le nôtre — ce qui est signalé (§7.4,
  état « autre VPN ») ;
- le DNS privé strict ne peut pas être empêché en mode Standard : il suspend le
  filtrage, visiblement (a) ;
- un réseau qui bloque À LA FOIS Quad9 et ses propres serveurs DNS pour notre appli,
  tout en laissant Internet « validé » : le filtrage se suspend (visiblement, parent
  prévenu) au lieu de couper Internet ; c'est un choix assumé (LOT 23) ;
- aucune liste de catégories n'est complète, et plusieurs sont courtes (§7.7).

### 7.4 États, coupure, réactivation, « VPN permanent »

États (`FilterState`, remontés dans `filter_status`, dits à l'enfant dans la
notification permanente et l'écran « Filtrage du web », et au parent) :

| État | Tunnel | `vpn_active` / `bypass_reason` | Ce que voit l'enfant |
|------|--------|-------------------------------|----------------------|
| actif | oui | `true` / `null` | « Filtrage du web actif » |
| en pause (choix du parent, `enabled = false`) | oui | `true` / `null` (la console le déduit de la politique) | « Filtrage du web en pause » |
| contourné | oui | `true` / `private_dns` | alerte DNS privé + Internet en danger |
| suspendu (DNS privé) | non | `false` / `private_dns` | alerte : pourquoi, comment rétablir |
| suspendu (service DNS injoignable, LOT 23) | non | `false` / `upstream_unreachable` | alerte : aucun site filtré, reprise automatique |
| autre VPN | non | `false` / `other_vpn` | écran : un seul VPN à la fois, « Réactiver » |
| coupé | non | `false` / `null` | notification « Réactiver » |

- `onRevoke()` (VPN coupé par l'enfant ou remplacé par un autre VPN) : l'état
  « coupé » remonte au parent, l'enfant reçoit une notification **« Réactiver »**
  (sauf si le parent a mis le filtrage en pause). Le filtrage reste *voulu* : au
  **redémarrage** du téléphone (ou à la mise à jour de l'appli) il repart seul si
  le consentement VPN d'Android existe toujours ; sinon la notification
  « Réactiver » est affichée.
- **Jamais remplacer un autre VPN sans geste de l'enfant.** `VpnService.prepare()`
  n'est pas une simple lecture : si notre appli a déjà le consentement et qu'un
  autre VPN tourne, Android remplace cet autre VPN. La veille et la relance au
  redémarrage ne l'appellent donc **jamais** quand un autre VPN est actif
  (`WatchdogPolicy`, testé) : l'état « autre VPN » est signalé et, si le filtrage
  était suspendu, l'enfant reçoit « Réactiver » avec un texte qui dit que cela
  arrêtera l'autre VPN (après son accord). Un autre VPN n'est cherché, et
  signalé, que si le filtrage a été activé sur ce téléphone.
- **Reprise après une suspension « DNS privé »** : au plus deux relances sans
  geste par épisode (le compteur repart à zéro dès que le tunnel tourne), puis
  « Réactiver ».
- **Console → « Demander la réactivation »** : écrit
  `filter_status.reactivation_requested_at` (horloge du serveur ; refusé pour un
  appareil retiré). `FilterWatchdog` (lancé par la boucle de supervision dans sa
  propre coroutine, jamais sur le chemin de l'écran de pause, au plus une fois
  toutes les 30 s quand le tunnel ne tourne pas) affiche la notification sur le
  téléphone et n'accuse réception (`reactivation_notified_at`, horodaté par le
  SERVEUR) **que si Android a réellement pu l'afficher**. Si l'enfant a coupé les
  notifications de l'appli ou le canal, rien n'est accusé et le parent le voit
  (`notifications_blocked = true`). La demande est consommée par le serveur dès
  que l'appareil signale le filtre actif ; une nouvelle demande efface l'ancien
  accusé. Les alertes sont réputées impossibles à afficher si les notifications de
  l'appli, ou seulement le canal « Filtrage désactivé », sont coupées, ou si les
  notifications de l'appli sont suspendues (Android 10+).
  **Android ne permet pas de démarrer un VPN sans le geste de l'utilisateur** :
  la console le dit telle quelle, elle ne promet pas une réactivation à distance.
- **« VPN permanent » (réglage Android).** Réglages > Réseau et Internet > VPN >
  roue dentée à côté de **« Supervision familiale »** (Android liste les VPN
  d'appli sous le nom de l'appli ; une fois connecté, le VPN s'affiche aussi sous
  le nom de session « Filtrage parental ») > **VPN permanent**. Android relance
  alors lui-même le tunnel au démarrage et après une coupure, sans redemander
  l'accord. À activer une fois par le parent sur le téléphone ; c'est le moyen le
  plus sûr d'éviter les coupures en mode Standard. **Ne pas** cocher « Bloquer
  les connexions sans VPN » : notre tunnel ne transporte que le DNS, tout le
  reste d'Internet serait coupé, et le filtrage ne pourrait plus se suspendre
  sans couper Internet. Après un désenrôlement, retirer ce réglage au même
  endroit. En mode Renforcé (device owner), l'appli active ce réglage elle-même
  (`ReinforcedEnforcer.setAlwaysOnVpn`).

Migration `0037` : colonnes `bypass_reason`, `reactivation_requested_at`,
`reactivation_notified_at`, `notifications_blocked` ; une garde par trigger fait
que le parent ne peut écrire **que** la demande (horodatée par le serveur, sans
toucher `updated_at`, refusée pour un appareil retiré) et que l'appareil ne peut
ni la forger ni l'effacer (seul un signalement « actif » la consomme). L'appli
tolère un serveur pas encore migré (l'état actif/coupé remonte quand même).

### 7.5 Demande d'accès à un site (C6)

Si le parent a coché « permettre à l'enfant de demander l'accès » — et seulement
dans ce cas (garanti aussi par le serveur, migration `0038`) :

- quand un site est bloqué : **une** notification regroupée « N nouveaux sites
  bloqués », **sans nom de site** (elle peut s'afficher sur l'écran verrouillé),
  qui dit qu'une appli ou une page a essayé d'ouvrir un site bloqué ; au plus une
  alerte toutes les 10 minutes et une fois par site toutes les 6 heures
  (`BlockNotifyPolicy`) ; jamais pour les adresses techniques (publicité,
  traceurs, sites malveillants, résolveurs chiffrés), quel que soit le motif du
  blocage, y compris en mode « seulement les sites autorisés » ;
- un refus du serveur n'est jamais présenté comme une panne réseau : demandes
  désactivées entre-temps (HTTP 403) → l'écran relit les réglages et le dit ;
  plafond atteint (HTTP 429, `BrowseRequestPolicy.MAX_PENDING` = 20, même valeur
  que 0038) → texte honnête, bouton désactivé avant même d'essayer ;
- écran « Filtrage du web » : derniers sites bloqués (30 au plus, gardés sur
  l'appareil), bouton « Demander l'accès » et état de chaque demande (en
  attente, acceptée, refusée ; « acceptée » n'est annoncé comme ouvert que si le
  site n'est plus bloqué par une autre règle).

La demande porte sur ce qui bloque vraiment : la **règle** du parent (ex.
`youtube.com` quand une adresse annexe de YouTube est bloquée), sinon le
hébergement de contenu public précis (`firebasestorage.googleapis.com`… — jamais
`googleapis.com`, qui ouvrirait les services essentiels), sinon le **domaine
principal** du site (les adresses techniques de YouTube sont rangées sous
`youtube.com`). L'accord du parent remplace alors la règle « Bloquer » par
une règle « Autoriser » sur le même domaine. Rien n'est noté sans notification
de supervision visible.

Garde serveur (`0038`, trigger sur `public.requests`, type `browse`, compte non
parent) : refus si `filter_policy.ask_to_browse` n'est pas activé pour cet
enfant ; `payload` réduit à `{ "domain": <nom de site normalisé> }` (jamais une
adresse complète ni un texte libre) ; au plus 20 demandes en attente par enfant ;
une demande envoyée ne peut plus être réécrite (elle reste annulable).

### 7.6 Journal

- Côté appareil, un même site pour une même action n'est noté qu'**une fois par
  10 minutes** (`EventThrottle`) : le parent a besoin de « ce site, ce jour-là »,
  pas de chaque requête. Les nombres affichés sont donc des « contacté N fois »,
  pas des visites (un navigateur contacte aussi Google tout seul).
- Côté console : regroupement par site et par jour (les adresses techniques de
  YouTube sont rangées sous `youtube.com`), filtre par période partagé (« Aujourd’hui » par
  défaut, avec choix « Tout », Lot D / P1), recherche et filtre bloqués/autorisés
  **côté serveur**, pagination par curseur (date, identifiant) par pages de 500
  sans plafond, période réellement couverte affichée ; vues « moteurs de
  recherche » et « réseaux sociaux et vidéo » (adresses contactées par le
  téléphone, y compris en arrière-plan — jamais les mots recherchés, les pages ni
  les vidéos ; détail au § 7.9). Le motif d'un blocage sans catégorie (liste
  noire ou hors liste blanche) est déduit des règles actuelles, appliquées comme
  sur le téléphone ; une légende courte sous le journal (reprise dans l'aide) en
  précise le sens (Lot D / P14).
- « Autoriser » / « Bloquer » depuis le journal (Lot D / P14) : face à un site
  ordinaire autorisé, « Bloquer » propose « Bloquer toujours (liste noire) » et,
  s'il est couvert par une règle `allow`, « Retirer de la liste blanche » ; un
  site à la fois bloqué et contacté propose les deux boutons ; jamais en un clic
  sur un domaine qui couvre des adresses protégées (« Bloquer… » ouvre la même
  confirmation détaillée que « Listes de sites », miroir `PROTECTED_DOMAINS` de
  `DomainLists`, gardé en phase par `check:filter`, qui relit le fichier Kotlin) ;
  les adresses inviolables (connectivité, heure, notre serveur) n'ont pas de
  bouton et disent pourquoi ; un conflit avec une règle « Bloquer » plus précise
  (sous-domaine, ancien « www. », adresse annexe) est montré et peut être levé
  après confirmation.
- **Listes de sites** (Lot D / P15 et P2) : deux cartes côte à côte (liste blanche
  verte, liste noire rouge), chacune avec son champ d'ajout, son compteur et son
  effet résumé ; pastilles multi-colonnes triées alphabétiquement, recherche au-delà
  de 12 sites, zone défilable ou « Tout afficher » branché sur le retour d'étape
  (`useStepValue`), avec conservation de tous les garde-fous (adresses protégées,
  conflit liste noire / liste blanche, retrait annoncé de `www.`).

### 7.7 Listes de sites par catégorie

Tout est dans `apps/child-android/listes-sites/` (voir `SOURCES.md` : origines, licences,
renouvellement) :

- `sources.json` : listes publiques importées, à une révision **figée** (résultat
  reproductible) ;
- `base/<catégorie>.txt` : complément tenu à la main (un domaine par ligne, `#` pour les
  commentaires, format « hosts » accepté). `base/social.txt` a un miroir dans l'application
  parent (`apps/parent-web/src/lib/knownServices.ts`, § 7.9) : une ligne ajoutée ou retirée
  ici l'est aussi là-bas, sinon `npm run test:logic` échoue ;
- `jamais-bloques.txt` : garde-fou contre les blocages abusifs. Une entrée importée couverte
  par un de ces domaines est retirée (aide aux jeunes, école, santé, hébergeurs partagés,
  messageries, système) ; une entrée qui couvrirait une adresse protégée du code
  (`INVIOLABLE`, `ESSENTIAL`, YouTube, moteurs de recherche) l'est aussi ;
- `generer.mjs` : fabrique `app/src/main/resources/listes-sites/<catégorie>.bin` et
  `apps/parent-web/src/lib/filterLists.ts` (nombre de sites affiché au parent).

Sur le téléphone, une grande liste est un tableau trié d'empreintes de 8 octets
(`DomainPrints`) : environ 500 Ko pour toutes les catégories, une recherche dichotomique
par étiquette du nom demandé, aucun réseau, aucun serveur tiers. Une liste absente ou
illisible ne bloque rien et n'est pas annoncée « bloquée » (`effectiveBlockedCategories`) ;
la CI vérifie que les 12 listes sont dans l'APK livré.

La console affiche l'étendue de chaque liste, arrondie vers le bas : « Plus de 47 000 sites
connus », ou « Liste courte : 28 sites très connus ».

### 7.8 Scénarios à rejouer sur émulateur (LOT 13c)

1. Filtrage actif, réglages par défaut : `google.com`, `www.google.fr`,
   `bing.com`, `duckduckgo.com`, `www.youtube.com` s'ouvrent ; leur adresse est
   celle de la cible sécurisée (comparer à `forcesafesearch.google.com`,
   `strict.bing.com`, `restrictmoderate.youtube.com`) ; une recherche explicite
   affiche le bandeau « SafeSearch activé ». `nslookup -type=TXT www.google.com`
   répond « pas de donnée ».
2. Appli YouTube : la page d'accueil et une vidéo se lisent ; le mode restreint
   est verrouillé dans les réglages de l'appli.
3. Un site d'une catégorie bloquée ne se résout pas ; avec « demandes d'accès »
   cochée : notification « N nouveaux sites bloqués » sans nom de site, bouton
   « Demander l'accès », demande visible dans la console, accord → le site
   s'ouvre après la synchronisation (≤ 2 min). Case décochée : ni notification ni
   bouton, et une demande forgée est refusée par le serveur.
4. Liste noire et liste blanche (dont une règle saisie avec « www. ») ; bloquer
   `duckduckgo.com` bloque aussi `safe.duckduckgo.com` ; mode « seulement les
   sites autorisés » : Google et `safe.duckduckgo.com` bloqués, Google autorisé →
   s'ouvre en recherche sécurisée ; le Play Store et les notifications push
   continuent de marcher ; `doubleclick.net` bloqué n'est ni notifié ni listé.
5. Coupure du VPN dans les réglages → notification « Réactiver », console
   « coupé » ; « Demander la réactivation » → notification en moins d'une minute,
   console « affichée » ; même chose notifications de l'appli coupées → rien ne
   s'affiche et la console le dit ; « Réactiver » → « actif ». Redémarrage du
   téléphone → le filtre repart seul.
6. DNS privé réglé sur `dns.google` → Internet fonctionne, filtrage « suspendu »
   sur le téléphone (≤ 30 s) et dans la console (≤ 2 min) ; retour à
   « Automatique » → le filtre repart (ou « Réactiver ») puis « actif ». DNS privé
   « Automatique » : aucun délai de résolution perceptible (RST sur le port 853).
7. Firefox (DNS via HTTPS par défaut) et Chrome (« DNS sécurisé » réglé sur
   Cloudflare) : un site bloqué reste bloqué.
8. Réseau IPv6 seul (données mobiles) et Wi-Fi IPv4 : Internet fonctionne dans
   les deux cas, filtrage compris. Wi-Fi avec portail captif : la page de
   connexion s'ouvre (repli sur le DNS du réseau).
9. Pause parentale (`enabled = false`) : notification « en pause », console « en
   pause », aucun site bloqué ; coupure du VPN pendant la pause → pas de
   « Réactiver ».
10. Autre appli VPN activée → console « autre VPN », écran enfant explicite.

### 7.9 Réseaux sociaux et vidéo : ce qui se voit, ce qui ne se voit pas (observation n° 14)

Demande du parent (27/12/2026) : « historique des pages de réseaux sociaux et des vidéos de
type YouTube vues, si possible ». **Ce détail n'est pas accessible à une application
transparente** : il faudrait lire l'écran ou le contenu (règle n° 1), les connexions sont
chiffrées (le filtre ne voit que le nom du site) et ni YouTube, ni TikTok, ni Instagram ne
donnent leur historique à une autre application. Ce lot ne recueille donc **rien de plus** :
il range autrement ce qui est déjà relevé, et renvoie vers les outils officiels. Aucun texte
légal, aucune autorisation Android, aucune migration ; application parent seule.

**Ce que l'application parent montre** (données déjà remontées, rien d'autre) :

- **Filtrage › Journal des sites › « Réseaux sociaux et vidéo »** (remplace la vue « Vidéo ») :
  les noms de sites du journal, regroupés par service connu, puis par jour — adresses
  relevées, « bloqué / contacté N fois », date et heure écrites en entier ; type du service
  (« Réseau social », « Vidéo ») et ce qui lui est arrivé (« mode restreint », « autorisé »,
  « bloqué »). Phrases de prudence gardées : un service contacté ne prouve pas une page
  ouverte ni une vidéo regardée, « N fois » ne compte pas des visites. Sans « Consigner aussi
  les sites autorisés », seuls les blocages et le mode restreint apparaissent ; pour un
  **jeune enfant**, la vue dit que les sites simplement ouverts ne sont jamais notés (le
  serveur refuse ce réglage, migration `0047`) au lieu de conseiller de cocher la case.
- **Applications › « Réseaux sociaux et vidéo, jour par jour »** : pour chaque jour de la
  période choisie (7 ou 30 jours), les applications de réseaux sociaux et de vidéo avec leur
  durée, leur nombre d'ouvertures et leur dernière utilisation (`usage_daily`, plusieurs
  appareils additionnés). Une application y figure si elle est dans la liste des services
  connus, sinon si elle se déclare elle-même « réseaux sociaux » ou « vidéo » sur le
  téléphone (type Android, souvent absent ou inexact : la liste passe avant). Dans une
  fenêtre étroite (tablette, petit portable), le type, la durée et le nombre ne sont jamais
  coupés : le tableau défile dans son cadre s'il manque de place ; sur téléphone, chaque
  valeur porte son libellé.
- **Encadré « Ce qui ne se voit pas, et pourquoi »** sous les deux, même quand il n'y a rien à
  montrer (journal vide, aucune application de réseaux sociaux ni de vidéo) — sauf sur la page
  Applications tant que le téléphone n'a encore remonté aucune application : elle ne montre
  alors que son message d'attente. Il dit ce qui se voit (noms de services, jour et heure ;
  temps, ouvertures, dernière utilisation), ce qui ne se voit pas (pages, comptes suivis,
  vidéos, recherches, messages) et pourquoi ;
  le temps passé sur un site ouvert dans le navigateur est compté avec le navigateur.

**Liste des services connus** : un seul fichier de données, `apps/parent-web/src/lib/knownServices.ts`
(noms de sites et noms d'applications Android ; date de relecture `KNOWN_SERVICES_REVISED`,
affichée au parent). `filterJournal.ts` (`videoServiceOf`, `socialVideoUsed`) et
`socialVideoApps.ts` (tableau par jour) n'utilisent que lui. Les sites de réseaux sociaux
sont **exactement** ceux de `apps/child-android/listes-sites/base/social.txt` (ce que la
catégorie « Réseaux sociaux » bloque) : `npm run test:logic` échoue si les deux listes
divergent — une ligne ajoutée d'un côté s'ajoute de l'autre. Les messageries (WhatsApp…) n'y
sont pas, comme sur le téléphone ; `ytimg.com` (vignettes) et `fbcdn.net` (images communes à
plusieurs services) non plus. À relire quand un service change d'adresse ou d'application.

**Outils officiels** (guide repris dans l'application parent, sous l'encadré ; liens dans
`apps/parent-web/src/lib/officialTools.ts`, ouverts dans un nouvel onglet, sans référent et
sans paramètre). Ils se lisent **sur le téléphone ou avec le compte de l'enfant, avec lui** :
l'application parent ne s'y connecte jamais et ne demande jamais son mot de passe.

1. *Voir les vidéos regardées sur YouTube* (historique du compte Google de l'enfant) :
   1. prendre le téléphone de l'enfant, en sa présence, et vérifier qu'il est connecté à son
      compte Google ;
   2. sur ce téléphone, ouvrir le navigateur et taper l'adresse `myactivity.google.com`
      (« Mon activité » de Google) ;
   3. toucher « Historique YouTube », puis « Gérer l'historique » : la liste des vidéos
      s'affiche ;
   4. faire défiler : vidéos regardées et recherches, rangées par jour.

   L'adresse se tape **sur le téléphone de l'enfant**. Le bouton de l'application parent
   (« Ouvrir l'historique YouTube sur cet appareil », vers
   <https://myactivity.google.com/product/youtube>) ouvre la page là où l'application parent
   est ouverte : il montre l'historique du compte Google connecté sur CET appareil, donc celui
   du parent si ce n'est pas le téléphone de l'enfant. C'est écrit juste au-dessus du bouton,
   pour qu'un parent ne prenne pas son propre historique pour celui de son enfant.

   L'historique peut être incomplet (YouTube regardé sans compte, avec un autre compte ou en
   navigation privée ; historique mis en pause ou effacé). Aide de YouTube pour les parents
   d'un compte supervisé : <https://support.google.com/youtube/answer/13877231>.
2. *Voir le temps passé par application, compté par le téléphone* (« Bien-être numérique »,
   outil d'Android et du fabricant) :
   1. sur le téléphone de l'enfant, en sa présence, ouvrir « Paramètres » ;
   2. toucher « Bien-être numérique et contrôle parental » (le nom varie un peu selon la marque) ;
   3. le graphique montre le temps du jour ; le toucher pour voir chaque application et les
      autres jours.

   Ces chiffres sont comptés par le téléphone lui-même et peuvent différer un peu de ceux de
   l'application parent. Aide d'Android : <https://support.google.com/android/answer/9346420> ;
   compte géré avec Family Link : <https://support.google.com/families/answer/15701527>.

Les écrans de Google changent : relire ce guide et ces liens (vérifiés le 27/12/2026) à
chaque relecture de la liste des services.

**Hors de ce lot** (touche les textes légaux, attend une décision du parent) : une alerte de
durée sans blocage (« réseaux sociaux ou vidéo plus de 60 minutes dans la journée ») — nouveau
type d'alerte, donc notices, politique de confidentialité et version des textes. **Écarté**
(contraire à la règle n° 1) : service d'accessibilité, capture d'écran, lecture du titre du
média dans les notifications, déchiffrement, navigateur qui noterait les adresses complètes,
mot de passe du compte de l'enfant.

Essais : `scripts/check-filter.mjs` (vue du journal), `scripts/test-logic-reseaux-video.mjs`
(liste, tableau par jour, liens, textes), `e2e/reseaux-video.mjs` (les deux pages dans un
navigateur, réseau simulé : rien n'est lu en plus, rien n'est envoyé).
