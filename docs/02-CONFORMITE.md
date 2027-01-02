# Conformité légale & garde-fous

> ⚠️ **Avertissement** : analyse d'ingénierie, **pas un avis juridique**. Faire valider l'AIPD/DPIA
> et les politiques par un juriste / DPO avant mise en service (contexte CNIL pour la France).

## 1. La ligne rouge : contrôle parental ≠ stalkerware

Ce qui sépare une app **légale et publiable** d'un logiciel espion illégal :

| Contrôle parental **légal** | Stalkerware **illégal** |
|-----------------------------|-------------------------|
| App **visible**, notification de supervision persistante | App **cachée** / mode furtif |
| **Consentement** (autorité parentale + assentiment de l'enfant) | Surveillance **à l'insu** |
| **Métadonnées / agrégats** (temps, domaines, zones) | Capture du **contenu** (messages, appels, écran) |
| **Alertes on-device** | Exfiltration du contenu brut vers le cloud |
| **Minimisation** + rétention bornée | Collecte exhaustive, conservation indéfinie |
| **Proportionné à l'âge**, dégressif | Surveillance totale constante |

## 2. Fonctions interdites (exclues par conception)

Chacune est illégale **même envers son propre enfant**, principalement parce qu'elle capte un **tiers
non consentant** (le correspondant) ou viole la vie privée de l'enfant lui-même :

1. **Enregistrement des appels** — FR art. 226‑1 (1 an, 45 000 €) ; US ECPA + États « à deux
   parties ». Le *vicarious consent* ne couvre jamais le tiers.
2. **Micro d'ambiance caché** — capte des paroles privées de tiers (226‑1 / wiretapping).
3. **Caméra cachée / image en lieu privé** — 226‑1 ; risque aggravé (images d'un mineur).
4. **Interception du contenu** des messages de tiers (SMS, messageries, e-mails) — secret des
   correspondances (226‑15) ; interception illégale (ECPA).
5. **Mode furtif / icône masquée / anti-désinstallation occulte** — non conforme RGPD (transparence),
   contraire aux politiques des stores, critères Coalition Against Stalkerware.
6. **Keylogging** (mots de passe, credentials de tiers).
7. **Lecture/exfiltration de comptes de tiers** (DM d'amis, groupes).
8. **Géolocalisation occulte** sans information (226‑1 + transparence CNIL).
9. **Revente / publicité ciblée / partage tiers** des données d'enfant (COPPA 2025, RGPD).
10. **Conservation indéfinie** sans politique de rétention écrite (RGPD art. 5, COPPA 2025).
11. **Surveillance après 18 ans** sans consentement propre (autorité parentale cessée).
12. **Collecte biométrique** sans régime renforcé (RGPD art. 9, COPPA 2025).

## 2 bis. Exception encadrée : photos jointes par l'enfant à son propre SOS

Approuvée par le parent. **Règle** : dans un SOS qu'il déclenche lui-même, l'enfant peut joindre
1 à 3 photos qu'il choisit (sélecteur de photos du système) ou qu'il prend lui-même avec
l'appareil photo du système. L'application ne demande jamais l'autorisation CAMERA, ne prend
jamais de photo elle-même, jamais automatiquement ni en arrière-plan.

Ce n'est pas une « caméra cachée » (§2, point 3) : l'initiative, le choix et la prise de vue
appartiennent à l'enfant, à visage découvert, dans le seul but d'alerter ses parents.
Garde-fous exigés (à vérifier par des tests) :

- **Aucune autorisation** caméra ni lecture de la galerie : sélecteur de photos du système
  (`PickMultipleVisualMedia`) et appareil photo du système par intention (`TakePicture` vers un
  `FileProvider` de l'application) ; le manifeste livré ne déclare pas `CAMERA` (garde-fou APK).
- **Geste de l'enfant obligatoire** pour chaque photo ; jamais de photo de SOS hors d'un SOS qu'il a
  lui-même déclenché.
- **Le SOS part immédiatement**, sans attendre les photos ; elles suivent ensuite (file d'attente,
  reprise sans réseau) ; l'échec d'une photo ne bloque jamais l'alerte.
- **Minimisation** : photos redimensionnées et **métadonnées EXIF supprimées** avant l'envoi.
- **Stockage privé, en base** : lisible par les seuls parents de la famille (règles d'accès
  testées, chaque consultation journalisée), écrit par le seul appareil appairé, 600 Ko et
  3 photos au plus par SOS, jamais de lien public, **effacement automatique**
  à durée bornée (30 jours), inclus dans l'export et l'effacement RGPD.

### Deuxième exception encadrée : pièces jointes dans la messagerie interne (Lot B3)

Approuvée par le parent. **Règle** : dans la messagerie interne, l'enfant ou le parent peut
joindre à un message qu'il envoie lui-même des images, une courte vidéo, un message vocal ou un
document. L'enfant choisit les fichiers ou utilise les applications du téléphone, dont le
dictaphone pour sa voix. L'application enfant ne filme ni n'enregistre elle-même. Seul le
parent peut enregistrer sa propre voix dans l'application parent, sur son appareil et après
un geste explicite. Dans les deux applications, aucun enregistrement automatique, en
arrière-plan ou à distance, aucun envoi automatique de vocal.

Le banc SQL `55_lot_b_pieces_jointes_test.sql`, le contrôle du manifeste de l'APK,
les essais Robolectric `VocalTest` et le parcours Playwright `vocaux` vérifient ces garde-fous.

- **Application enfant** — sélecteurs et applications du système uniquement
  (`PickMultipleVisualMedia`, `OpenDocument`, `TakePicture`, `RECORD_SOUND_ACTION` avec repli
  vers un fichier audio) ; le manifeste livré ne déclare ni `CAMERA`, ni `RECORD_AUDIO`, ni
  accès large aux fichiers.
- **Aperçu et validation avant envoi**, côté parent comme côté enfant (« Envoyer » ou « Retirer »).
- **Application parent** — le parent choisit un fichier ou appuie sur « Enregistrer un vocal »
  dans la conversation pour demander le micro du navigateur. Le temps écoulé reste visible.
  La prise s'arrête à 60 s au plus tard. Le micro est libéré à la fin, en cas d'erreur ou
  d'annulation, au changement de page ou d'enfant, au masquage de l'onglet et à la déconnexion,
  même si le navigateur accorde l'autorisation tardivement. Le vocal reste local jusqu'à l'envoi.
- **Quotas et types fermés** : 3 images max par message (réduites et EXIF supprimés), 1 vidéo
  ≤ 30 s et 20 Mo, 1 vocal ≤ 60 s, 1 document ≤ 10 Mo (PDF, Word, Excel, PowerPoint, texte ;
  aucun APK, exécutable ni script), 20 pièces par jour et par personne, plafond familial 700 Mo.
- **Stockage privé et effacement à 30 jours** : compartiment privé Supabase Storage
  `message-attachments` à accès limité à la famille par liens signés courts ; le texte du
  message reste conservé 90 jours ; les fichiers expirés sont effacés automatiquement sous RLS
  (sans `service_role`).

### Troisième exception encadrée, approuvée le 2 janvier 2027

Pour sa photo de profil facultative, dans « Mon style », l'enfant touche Galerie ou Photo.
Seul le sélecteur du système ou l'appareil photo du système s'ouvre, sur cet appui.
Un parent peut choisir une image dans sa galerie. Aucune permission CAMERA ni lecture
générale, aucune capture par l'application, en arrière-plan, automatique ou à distance.
Après ajustement et confirmation, seul le carré JPEG de 320 pixels sans métadonnées ni
lieu est envoyé. Les parents de la famille et les appareils appairés à cet enfant y ont
accès. Chacun peut la retirer. La base ne conserve qu'une image, remplacée ou effacée
avec le profil. Le dessin reste disponible sans photo. Les seuils des appels et des SOS
restent inchangés. La notice 2027-01-02 conserve les réponses du 29 décembre, y compris les refus, sans rouvrir l’écran (le passage à 15 ans reste indépendant). Vérifications dans SosPhotosTest et 60_identite_test.sql.

## 2 ter. SMS du SOS par l'opérateur du parent (LOT 26, Free Mobile)

Un parent abonné Free peut recevoir les SMS du SOS par l'option gratuite « Notifications par
SMS » de **son propre** abonnement. Rien ne change pour l'enfant : mêmes données (prénom,
heure, messages joints, lien, nombre de photos ; jamais la position ni les photos), même
destinataire (le téléphone du parent). Pour cette route, **Twilio n'intervient pas** : le SMS
est remis directement par Free Mobile, opérateur français, **sans transfert hors de l'UE** — et
l'opérateur de la ligne du parent achemine de toute façon chaque SMS qu'elle reçoit, quelle que
soit la route. C'est donc un intermédiaire de moins, pas un destinataire de plus.

Garde-fous (testés : banc SQL `26_sms_operateurs_test.sql`, `core.free.test.ts`,
`e2e/sms-operateurs.mjs`, téléphone virtuel S24.7) :

- identifiants saisis par le **titulaire** du numéro seulement, en **écriture seule**, chiffrés
  au repos (Vault ou pgcrypto, clé hors table), illisibles par tout client, absents des
  journaux, des réponses et de la file d'envoi ; journal d'audit sans la clé ;
- Free n'envoie qu'à la ligne titulaire de la clé : aucun inconnu ne peut recevoir le message ;
  le code de vérification part par Free (preuve que le parent détient cette ligne) ;
- plafonds anti-dérapage communs à toutes les routes.

### WhatsApp gratuit par CallMeBot (tiers NON officiel, choix explicite du parent)

Le parent a choisi, en connaissance de cause et malgré l'avis contraire de l'équipe, de pouvoir
recevoir les SOS sur WhatsApp par **CallMeBot**, un service gratuit **non officiel** (sans lien
avec WhatsApp / Meta), sans garantie de délai ni de confidentialité, **possiblement hors UE**.
WhatsApp Business officiel (Meta, via Twilio) reste l'option propre ; il n'est pas retiré.

Garde-fous (testés : banc SQL `26_sms_operateurs_test.sql` §D, `core.callmebot.test.ts`,
`e2e/sms-operateurs.mjs` §F) :

- **désactivé par défaut**, activé **numéro par numéro** par le titulaire, avec un
  **avertissement visible** à l'activation et tant qu'il est actif ;
- **contenu minimal**, plus strict que le SMS : prénom, heure, « SOS — ouvrez la console » et
  le lien (connexion requise). Jamais le message de l'enfant, sa position, ses photos ni même
  leur nombre — retirés **dès la base** (`app.relay_post`) et ignorés par la fonction
  (`composeMinimal`) ;
- clé en **écriture seule**, chiffrée au repos, journal sans la clé ; CallMeBot n'envoie qu'au
  numéro lié à la clé ; code de vérification envoyé par cette route ; débit espacé (20 s entre
  deux envois vers un même numéro), reprises bornées, plafonds communs.

### Textes légaux : nouvelle version, ré-attestation limitée à CallMeBot

CallMeBot est un **nouveau tiers** qui reçoit le prénom de l'enfant et l'heure du SOS : par
transparence (règle n° 1), la politique de confidentialité et les **deux notices enfant** le
disent (« selon le choix de tes parents, l'alerte peut aussi passer par l'opérateur de leur
téléphone (SMS) ou par un service WhatsApp non officiel ; il ne reçoit que ton prénom et
l'heure »). Versions montées au **2026-12-11** (`LEGAL_VERSION`, `CHILD_NOTICE_VERSION`,
`app.legal_version()`) ; l'application enfant redemande l'avis de l'enfant à la mise à jour.

Version à **deux niveaux** (`app.legal_base_version()` = 2026-12-09, `app.legal_version_ok`) :
l'attestation sur la version de base garde **tout** ce qui existait (appairage, SOS,
notification, SMS Free et payant, WhatsApp officiel) ; **seules** l'activation de CallMeBot et
ses envois exigent l'attestation sur la version en vigueur (`app.has_current_attestation`,
`app.relay_callmebot_terms_ok`). Si CallMeBot n'est activé pour aucun numéro, rien ne change
pour l'enfant ; la console propose la relecture (encadré « textes mis à jour ») sans rien
bloquer. La route Free seule n'aurait pas justifié de nouvelle version (un intermédiaire de
moins, aucun destinataire nouveau) ; elle est décrite dans la même révision.

## 2 quater. Alertes SOS par Telegram (LOT 28, Bot API officielle)

Deuxième canal gratuit, à la demande du parent : **Telegram**, service officiel (Bot API),
gratuit, **situé hors de l'UE** (société établie hors de l'Union européenne ; données
possiblement traitées hors UE). C'est un **nouveau tiers** : il reçoit le prénom de l'enfant et l'heure du SOS, et connaît
le compte Telegram de l'adulte qui reçoit l'alerte.

Garde-fous (testés : banc SQL `28_telegram_test.sql`, `core.telegram.test.ts`,
`e2e/telegram.mjs`) :

- **désactivé par défaut** : un parent qui gère la famille crée lui-même le bot (@BotFather) et
  en saisit le jeton ; **chaque adulte** relie ensuite **son** compte (lien t.me à usage unique,
  10 min, dont seule l'empreinte est gardée ; « Vérifier ») ; « Retirer » à tout moment ;
- **contenu minimal**, comme CallMeBot : prénom, heure, lien vers la console (connexion
  requise). Jamais le message de l'enfant, sa position, ses photos ni leur nombre — retirés
  **dès la base** et ignorés par la fonction ; texte brut, sans mise en forme ni aperçu de lien ;
- jeton du bot en **écriture seule**, chiffré au repos dans le même coffre que Free / CallMeBot,
  jamais relu par la console ni journalisé ; l'URL de l'API (qui contient le jeton) n'est jamais
  journalisée et aucune réponse de la fonction ne peut contenir le jeton ; numéro de
  conversation (chat_id) chiffré, jamais rendu à un client, **jamais visible de l'enfant** ;
- **aucun webhook public** ni nouvelle Edge Function : la liaison passe par `getUpdates` depuis
  `sos-relay` (requête signée par la base) ; aucun `service_role` ;
- journal d'audit (bot enregistré / retiré, compte relié / retiré) sans jeton ni conversation,
  lisible par l'enfant dans « Mon journal » ; effacement en cascade (famille, compte, départ d'un
  adulte).

### Textes légaux : version 2026-12-12, trois niveaux

La politique de confidentialité et les **deux notices enfant** nomment Telegram (« selon le
choix de tes parents, l'alerte peut aussi passer par […] Telegram ; ces services ne reçoivent
que ton prénom et l'heure »). Versions montées au **2026-12-12** (`LEGAL_VERSION`,
`CHILD_NOTICE_VERSION`, `app.legal_version()`) ; l'application enfant redemande l'avis de
l'enfant à la mise à jour. Trois niveaux :

| Attestation | Ce qu'elle garde |
|---|---|
| 2026-12-09 (base) | tout l'existant : appairage, SOS, notification, SMS Free / payant, WhatsApp officiel, 112 |
| 2026-12-11 | + CallMeBot (`app.legal_callmebot_version()` — **inchangé** : pas de ré-attestation pour CallMeBot) |
| 2026-12-12 | + Telegram (`app.has_telegram_attestation`, `app.relay_telegram_terms_ok`) |

La nouvelle attestation ne bloque **que** l'activation et les envois Telegram — jamais le SOS,
la notification, Free, CallMeBot ni le 112.

## 2 quinquies. Détail des appels : l'accord de l'enfant (LOT 38 + Lot B2)

À la demande du parent, l'enfant peut partager le type, la date, l'heure et la durée de ses
appels. Depuis le Lot B2, avec un **nouvel accord explicite sur les textes du 2026-12-29**, le
numéro entier est transmis par HTTPS, chiffré côté serveur dans une table privée et lisible par
les seuls adultes de la famille. Les appels antérieurs gardent leurs 4 derniers chiffres. Le parent
peut donner lui-même un nom à un correspondant connu ; le carnet d'adresses de l'enfant n'est
jamais lu et rien de ce qui est dit n'est écouté ni enregistré.

**Pour les appels, un refus ou un retrait arrête tout.** C'est l'inverse de la supervision, où
le refus de l'enfant est montré aux parents sans rien arrêter (§4). Raison : la supervision
relève de l'autorité parentale, alors que les appels concernent aussi des tiers qui n'ont rien
demandé, et dire oui n'a de sens que si l'on peut dire non.

- **coupé par défaut**, à chaque appairage ; un parent peut demander, jamais activer lui-même ;
- « J'accepte » et « Je refuse » de même taille ; après un refus, pas de nouvelle demande avant
  7 jours ; l'enfant coupe d'un geste, sans explication à donner ;
- les appels aux secours et aux numéros d'aide aux enfants ne sont ni envoyés, ni comptés, ni
  montrés, et les deux côtés le lisent avant de choisir ;
- rien d'antérieur à l'accord n'est envoyé ; rien sans notification de supervision visible ;
- à l'arrêt ou au refus, tous les numéros complets enregistrés sont effacés immédiatement et la
  liste des appels n'est plus visible ; l'historique texte et les 4 chiffres antérieurs restent
  soumis aux durées de conservation et à l'effacement manuel.

**Âge** (*règle à faire valider par le parent*) : avant 15 ans, l'accord de l'enfant **et**
l'attestation d'un parent sur les textes qui décrivent les appels ; à partir de 15 ans, le
consentement du jeune, qui remplace un accord donné plus tôt.

### Textes légaux : version 2026-12-29, cinq niveaux

La politique de confidentialité et les **deux notices enfant** décrivent ce partage. Versions
montées au **2026-12-29** (`LEGAL_VERSION`, `CHILD_NOTICE_VERSION`, `app.legal_version()`,
migration 0117) ; l'application enfant redemande l'avis de l'enfant à la mise à jour.

| Attestation | Ce qu'elle garde |
|---|---|
| 2026-12-09 (base) | tout l'existant : appairage, SOS, notification, SMS Free / payant, WhatsApp officiel, 112 |
| 2026-12-11 | + CallMeBot (`app.legal_callmebot_version()`, **inchangé**) |
| 2026-12-12 | + Telegram (`app.legal_telegram_version()`, **inchangé**) |
| 2026-12-26 | ancien détail des appels à 4 chiffres, remplacé pour tout nouvel accord par la version suivante |
| 2026-12-29 | + numéro entier chiffré avec nouvel accord (`app.legal_full_calls_version()`, `app.calls_terms_ok`) |

**27/12/2026, sans montée de version** (décision du parent) : pour placer une zone de sécurité,
le parent peut taper une adresse au lieu de viser la carte. Les adresses proposées viennent du
service public français des adresses (Géoplateforme de l'IGN, sans compte ni clé), qui reçoit le
texte tapé par le parent, son adresse internet et l'adresse du site de la console (en-tête imposé
par le navigateur), jamais l'enfant ni sa position ; la console ne garde pas l'adresse tapée (ni
brouillon, ni cache), seule la position de la zone est enregistrée. La politique de confidentialité le dit en une ligne. Rien de nouveau
n'est recueilli sur l'enfant : aucune confirmation n'est redemandée au parent, et l'écran
d'accord de l'enfant ne se rouvre pas.

**27/12/2026, sans montée de version non plus** : l'invitation d'un adulte peut partir en
e-mail automatique, de la boîte qui envoie déjà les e-mails du compte (migration 0110, livrée
dormante — `docs/18-COMPTE-CONFORMITE.md` §1.3). L'e-mail porte l'adresse invitée, le nom affiché
de l'adulte qui invite (à défaut son adresse), le code et le lien ; **jamais le nom d'un enfant
ni celui de la famille**. Aucun nouveau prestataire : c'est le service d'envoi d'e-mails déjà
nommé dans la politique de confidentialité, qui le dit en une ligne. Rien n'est recueilli ni
transmis de plus sur l'enfant, l'application enfant n'est pas touchée : aucune confirmation
n'est redemandée, l'écran d'accord de l'enfant ne se rouvre pas. Garde-fous : fonction sans clé
ni accès à la base (toujours aucun `service_role`), requêtes signées, texte et destinataire
fixés par le serveur (pas de relais ouvert), plafonds, aucune trace du code en clair, rien dans
les journaux.

Ne jamais monter les versions de CallMeBot ni de Telegram pour une autre raison qu'un
changement de ces services : les alertes SOS par ces canaux s'arrêteraient jusqu'à une nouvelle
attestation du parent.

## 3. Contraintes réglementaires structurantes

### France / UE (RGPD, CNIL)
- **Base légale & âge du consentement** : en France, majorité numérique **15 ans** (RGPD art. 8). En
  dessous → **co-consentement** du titulaire de l'autorité parentale + assentiment de l'enfant « dans
  la mesure du possible ». Le parent ne peut pas consentir à la place de l'enfant pour légitimer une
  surveillance **occulte**. → *Onboarding distinguant parent/enfant, attestation d'autorité parentale.*
- **Transparence & proportionnalité (CNIL)** : information claire **adaptée à l'âge** ; surveillance
  secrète/très intrusive = non conforme. → *Notice visible persistante, langage adapté, pas de mode furtif.*
- **Minimisation (art. 5‑1‑c)** : collecte limitée au nécessaire. → *Alertes/filtrage on-device plutôt
  qu'exfiltration ; métadonnées plutôt que contenu.*
- **Privacy by default (art. 25)** : paramètres les plus protecteurs **activés par défaut** ; options
  intrusives **désactivées** par défaut.
- **Droits de l'enfant (art. 12‑22)** : information, accès, rectification, effacement — y compris pour
  le mineur. → *Portail de transparence + exercice des droits.*
- **Rétention (art. 5‑1‑e)** : durée limitée, politique écrite. → *Durées par type + purge auto.*
- **Secret des correspondances (art. 226‑15 + ePrivacy)** : ne jamais capter le contenu impliquant un
  tiers non consentant.
- **Audio/vidéo (art. 226‑1)** : exclure micro d'ambiance et caméra cachée ; géoloc transparente.
- **AIPD/DPIA (art. 35)** : **obligatoire** (traitement à grande échelle de personnes vulnérables).
  → *À réaliser avant mise en service ; registre des traitements ; référent/DPO.*
- **Contexte FR récent** : contrôle parental devant être activable gratuitement sur les terminaux ;
  restrictions d'accès aux réseaux sociaux sous 15 ans → oriente vers **filtrage & médiation** plutôt
  qu'espionnage.

### USA (COPPA 2025, ECPA)
- **Verifiable Parental Consent (VPC)** avant toute collecte pour les **< 13 ans** ; consentement
  **séparé** avant tout partage tiers (Final Rule 2025, conformité 22 avril 2026). → *Flux VPC réel
  (SMS text-plus, knowledge-based auth) ; pas de partage tiers par défaut.*
- **Lois d'écoute à 1 ou 2 parties** : dans les États « à deux parties » (CA, FL, PA, IL, WA…), toutes
  les parties doivent consentir → **feature-gating géographique** ; par prudence, **pas
  d'enregistrement audio/appels, nulle part**.
- **Interdiction de monétisation** des données d'enfants (pub ciblée, partage).
- **Identifiants étendus** (biométrie, identifiants d'État) = données personnelles protégées.

### Transversal (stores)
- **Interdiction stalkerware** (Apple/Google, Coalition Against Stalkerware) : utiliser les **API
  officielles**, app **visible et désinstallable** selon règles d'âge, flag **`isMonitoringTool =
  child_monitoring`** dans tous les manifests, **jamais** se présenter comme outil d'espionnage, usage
  réservé à la surveillance **d'un enfant** (jamais d'un adulte/conjoint). Retrait immédiat sinon.

## 4. Garde-fous obligatoires à implémenter

1. Onboarding **rôles séparés** parent/enfant + attestation d'autorité parentale + vérification
   d'identité/âge du parent (VPC pour < 13 ans).
2. **Co-consentement** du mineur < 15 ans (FR) / consentement direct ≥ 15 ans ; consentement **séparé
   par finalité** ; **aucun partage tiers par défaut**.
3. **Notice visible et permanente** côté enfant (icône d'état + notification + rappels) — **zéro mode furtif**.
4. **Minimisation & privacy by default** : seulement le nécessaire ; options intrusives off par défaut + justifiées.
5. Architecture **sans captation du contenu de tiers** : filtrage/détection **on-device**, alertes
   plutôt qu'exfiltration ; **aucun** enregistrement d'appels ni micro d'ambiance.
6. **Politique de rétention écrite et publiée** (durées par type + purge/anonymisation auto).
7. **Chiffrement** en transit et au repos ; contrôle d'accès strict ; MFA parent ; cloisonnement ;
   journal de sécurité ; procédure de notification de violation (art. 33‑34).
8. **Portail de transparence & droits** (accès, rectification, effacement, portabilité).
9. **AIPD/DPIA** avant mise en service ; registre ; référent/DPO.
10. **Feature-gating géographique** des fonctions à risque (audio off dans les États à deux parties).
11. **Politique de confidentialité** réelle + **notice spécifique enfant** ; pas de SDK pub/analytics
    invasifs ; pas de revente.
12. **API officielles** des OS ; app visible/désinstallable selon l'âge ; conforme aux stores.
13. Mécanisme de **fin de surveillance à 18 ans** + suppression des données.
14. **Intrusivité dégressive selon l'âge**, implication croissante de l'ado (dashboard partagé,
    localisation mutuelle plutôt qu'unilatérale).

### État de mise en œuvre (LOT 15, décembre 2026)

| Garde-fou | État |
|---|---|
| 1. Rôles séparés + attestation d'autorité parentale | ✅ attestation enregistrée, datée, versionnée, exigée avant tout appairage (0048). Vérification d'identité / VPC (US) : **non faite** |
| 2. Co-consentement / consentement ≥ 15 ans | 🟡 côté serveur (`child_record_assent`, base `child_consent` dès 15 ans) ; écran Android **à venir** ; un refus est montré aux parents mais **n'arrête rien automatiquement** (choix assumé, écrit dans la notice 11 ans et plus), sauf pour le détail des appels, où il arrête tout (§2 quinquies) |
| 4. Privacy by default | ✅ position désactivée par défaut pour tout nouvel enfant, assistant sans rien d'intrusif coché ; bien-être refusé par le serveur pour un jeune enfant |
| 6. Rétention écrite et publiée | ✅ purge complète, y compris le journal (0050) et les alertes du LOT 14 (lancées par la même passe surveillée) ; politique dans la console |
| 7. MFA parent, journal de sécurité | ✅ double authentification fortement proposée, **exigée par le serveur** une fois activée (0045) ; journal complet (0049) |
| 8. Portail de droits | ✅ export brut et lisible, rectification, effacement, suppression du compte ; demandes de l'enfant côté serveur (écran Android à venir) |
| 9. AIPD/DPIA, registre | ❌ **à faire** par le responsable avant mise en service — y inscrire aussi les services de notification des navigateurs (Google, Mozilla, Apple, Microsoft : messages chiffrés, adresse d'abonnement, adresse de contact VAPID) et, avant toute activation de l'e-mail du SOS, son prestataire |
| Alertes et notifications (LOT 14) | 🟡 notification sans position (prénom et type d'alerte), chiffrée pour le seul appareil abonné, abonnement voulu par le parent et soumis à la double authentification (0054) ; alertes dans l'export (0051) et dans la purge surveillée ; textes légaux à jour ; « Mes données » côté Android à aligner (docs/18 §2.5) |
| Relevé chaque minute pendant que la console est ouverte (LOT 30) | ✅ seul le **rythme** change : mêmes données, même condition (rien ne part si la notification de supervision n'est pas visible) ; l'enfant le lit dans « Mes données », avant et pendant ; côté parent, ni auteur ni historique : une échéance par enfant, effacée au bout d'un jour ([`27-DIRECT.md`](27-DIRECT.md)) |
| 11. Politique de confidentialité + notice enfant | ✅ [`legal/`](legal/) (deux notices : 6-10 ans, 11 ans et plus), versionnées |
| 13. Fin de surveillance à 18 ans | ✅ arrêt automatique le jour des 18 ans, effacement 90 jours après (0047, 0050) |
| 14. Intrusivité dégressive | ✅ tranche d'âge tenue par le serveur, propositions d'allègement (jamais d'activation automatique) |

Détails : [`18-COMPTE-CONFORMITE.md`](18-COMPTE-CONFORMITE.md).

## 5. Curseur par âge (nos deux profils)

| | **~6 ans (jeune enfant)** | **~12 ans (pré-ado)** |
|--|---------------------------|------------------------|
| Cadre admis | Le plus large : filtrage, limites de temps, géoloc transparente, blocage fort | Plus restreint : transparence **accrue**, autonomie, visibilité **mutuelle** |
| Consentement | Porté par le titulaire de l'autorité parentale | Co-consentement + assentiment ; information renforcée de l'ado |
| Fonctions sensibles (G/F) | Désactivées / minimales | Activables **en version transparente on-device**, affichées à l'ado |
| Esprit | Protection & encadrement | **Médiation & co-régulation**, pas espionnage |

À l'approche de **15 ans** (majorité numérique FR) puis **18 ans** : **propositions** d'allègement
du monitoring (jamais appliquées sans le parent), réponse du jeune enregistrée comme son
consentement propre, puis **arrêt automatique** le jour des 18 ans.
