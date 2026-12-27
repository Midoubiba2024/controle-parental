# 27 — Direct : relevé chaque minute quand la console est ouverte (LOT 30)

Ticket #59. Demande du parent (25/12/2026) : « je veux que l'actualisation de la
synchronisation entre l'application parent et celle de l'enfant s'effectue chaque minute
quand l'application parent soit ouverte ; sinon, dans le cas où l'application parent est
fermée, je te laisse le choix de mettre la bonne période d'actualisation ».

Le relevé lui-même (contenu, conditions, envois immédiats) est décrit dans
[`21-RELEVES.md`](21-RELEVES.md). Ici, seul le **rythme** change.

## 1. À quel rythme

| Côté parent | Relevé du téléphone | Commandes (« Actualiser », « Faire sonner », pause, « Demander la position »…) |
|---|---|---|
| Application ouverte et visible, parent **actif** (un geste depuis moins de 2 minutes), sur n'importe quelle page | environ **chaque minute** | **~3 s** (depuis le 27/12/2026, § 11) |
| Page « Règles d'accès » ouverte | environ chaque minute | **~3 s** |
| Application ouverte et visible, hors de « Règles d'accès », sans geste depuis 2 à 10 minutes | environ chaque minute | ~15 s ; le premier geste redemande les 3 s |
| Le téléphone sonne | inchangé | **~2 s** (« Arrêter la sonnerie ») |
| Application fermée, cachée, ou 10 minutes sans aucun geste | la **fréquence choisie** (15 min par défaut) | ~15 s |

Ces délais valent pour un téléphone **éveillé et connecté** ; en veille, tout attend son réveil
(§ 6). Le direct concerne l'enfant choisi dans l'en-tête. Le **SOS** et les **alertes** restent
immédiats dans tous les cas : ils ne dépendent ni de la console ni de cette fréquence.

**Console fermée : pourquoi 15 minutes ?** C'est déjà le réglage par défaut, et il convient :
consommation faible, et un tableau de bord assez récent quand le parent revient. Dès qu'il
rouvre la console, un relevé neuf arrive en une vingtaine de secondes. Il peut toujours
choisir une autre fréquence (Famille → fiche de l'enfant).

## 2. Comment ça marche

```
Console visible ── parent_watch_beat, toutes les 30 s ──► serveur : « ouverte jusqu'à… » (90 s)
                                                             │
Téléphone ◄── device_sync_hint, toutes les 15 s : temps restant (en millisecondes)
   │
   └── relevé chaque minute tant que ce temps court ──► serveur
                                                             │
Console ◄── le battement suivant rend l'heure du dernier relevé : plus récent ? → relecture
```

- **Le serveur fixe la durée** (90 s, soit trois battements), jamais la console. Page
  fermée, cachée ou plantée : plus de battement, l'échéance passe et le téléphone revient
  **tout seul** à la fréquence choisie, en 90 s au plus.
- **Aucun réveil du téléphone**, aucune notification, aucune autorisation Android nouvelle :
  il lit ce temps restant dans un signal qu'il relisait déjà toutes les 15 s.
- **Rien n'est gardé sur le parent** : une ligne par enfant avec deux échéances
  (`app.parent_watch`), sans auteur ni historique, réécrite à chaque battement et effacée au
  bout d'un jour.

Délais attendus : premier relevé 5 à 20 s après l'ouverture ; il s'affiche au battement
suivant, donc moins d'une minute après l'ouverture. Ensuite, un relevé par minute, affiché
30 s au plus après son arrivée.

Le téléphone apprend en 15 s au plus que la relève rapide est demandée. **Une commande envoyée
dans les 15 premières secondes** après l'ouverture de l'application peut donc attendre autant,
comme avant (environ 10 s aux essais) ; ensuite, elles partent en 3 s environ (§ 11).

## 3. Côté téléphone

- `DirectMode` garde l'échéance **en mémoire**, sur l'horloge monotone (changer l'heure ne
  la prolonge pas), rattachée à l'appareil appairé et bornée à 5 minutes quoi que réponde le
  serveur. Rien n'est écrit dans les réglages : l'accusé `device_report_ack` porte toujours
  la fréquence **choisie**.
- Le relevé en direct passe par le même chemin que les autres (`ReportRunner`, raison
  `CADENCE`) : **rien ne part si la notification de supervision n'est pas visible**, et les
  données d'avant l'appairage, d'une coupure ou d'un autre appairage restent exclues.
- La **relève rapide** des commandes tourne dans sa propre coroutine, en plus du cycle de
  15 s, qui ne change pas. Jamais deux à la fois, et une commande n'est jamais exécutée
  deux fois (même verrou que le cycle normal).
- L'appli déclare **une seule fois**, par appairage et par version, qu'elle connaît le mode
  direct (`device_direct_ack`). C'est la seule requête de plus.

**Ce que voit l'enfant** (« Mes données », carte « Dernier envoi ») :

- toujours : « Quand tes parents ont leur application ouverte, le relevé part environ chaque
  minute. » ;
- **une seule fréquence à la fois**, celle du moment : « Tes parents reçoivent un relevé
  environ toutes les 15 minutes. » ou, pendant que c'est vrai, « En ce moment, tes parents ont
  leur application ouverte : le relevé part environ chaque minute. » Cette seconde ligne ne
  s'affiche pas si la supervision n'est pas visible, puisque rien ne part. Un seul réglage du
  code la retire : `DirectMode.SHOW_LIVE_LINE`.

## 4. Côté console

- `lib/watchBeat.ts` : battement immédiat à l'ouverture, au changement d'enfant et au retour
  au premier plan ; puis toutes les 30 s. Sans réponse au bout de 15 s, l'appel est abandonné ;
  le suivant part à son heure. Quand la relève rapide n'était plus demandée, un battement part
  aussi tout de suite au premier geste, à l'entrée dans « Règles d'accès » et à chaque envoi
  vers le téléphone (§ 11). Ce qui part, et quand, est décidé par `nextBeat` (`lib/reports.ts`).
- **Relecture** (`lib/observation.ts`) : *légère* à chaque nouveau relevé, c'est-à-dire ce que
  le relevé contient et rien d'autre (temps d'écran des 3 derniers jours, applications,
  nouveaux appels, dernier état) avec les appareils ; *complète*, avec tout l'historique, à
  l'ouverture, au changement d'enfant et au retour au premier plan. Une application installée
  ou retirée pendant le direct apparaît donc toute seule. Un relevé se reconnaît à son accusé
  (`last_report_at`), jamais à une nouvelle ligne d'état : un relevé sans changement n'en
  crée pas.
  Si une lecture complète échoue, même en partie (réseau pas encore revenu), elle est
  refaite au battement suivant, et le message d'erreur part seul.
- **Pastille** : elle ne dit que ce que l'on sait, sans cause supposée. **Toujours deux lignes,
  sans retour à la ligne** : son texte change tout seul, et la page ne doit pas bouger sous le
  doigt (alerte SOS, « Verrouiller »). Première ligne : « Appareil de Léa · relevé il y a
  2 min » (un prénom long est coupé, jamais l'âge). Seconde ligne :

| Situation | Seconde ligne | Verte ? |
|---|---|---|
| Des relevés arrivent | « Nouveau relevé environ chaque minute » | oui |
| … sur la page « Localisation » | « La position garde son propre rythme » | oui |
| Demandé, rien reçu depuis l'ouverture | « Relevé demandé, rien reçu pour l'instant » | non au bout de 4 min, ou si le relevé était déjà en retard |
| Des relevés arrivaient, plus rien depuis 4 min | « Plus aucun relevé reçu pour l'instant » | non |
| L'appli enfant n'a jamais déclaré le mode direct **alors que** le téléphone a donné signe de vie depuis l'ouverture | « Appli enfant trop ancienne pour le direct » | selon la fréquence choisie |
| 10 minutes sans geste | « En pause : touchez l'écran pour reprendre » | selon la fréquence choisie |
| Serveur sans le mode direct, ou sans réponse depuis 90 s (réseau du parent) | « Prochain relevé vers 14:35 », « Prochain relevé attendu maintenant » (jamais une heure passée) ou « Relevé en retard (prévu toutes les 15 min) » | selon la fréquence choisie |

  Tant qu'un battement est valable, l'âge, le retard et la couleur se calculent avec les deux
  heures qu'il porte, celles du serveur : dernier relevé et heure de la réponse. Sans battement
  (pause, réseau du parent coupé), ce qui est à l'écran vieillit : la pastille cesse d'être
  verte quand le dernier relevé lu devrait déjà avoir été remplacé.
- **Bandeau des protections** : l'âge de l'état affiché compte le dernier relevé réussi. Un
  relevé sans changement confirme l'état, même s'il n'ajoute aucune ligne.

## 5. Heure du serveur

`commands.acked_at` était écrit par le téléphone, à **son** heure : une horloge décalée
faussait la durée d'une sonnerie et tous les délais. Depuis 0094, c'est l'heure à laquelle
**le serveur a reçu le compte rendu**. Ce n'est donc pas l'instant exact du geste : si le
réseau était coupé, le compte rendu arrive plus tard.

## 6. Ce que « chaque minute » ne garantit pas

- Il faut un téléphone **éveillé, supervisé et connecté**. En veille, Android espace les
  envois : l'appli ne prend aucun verrou de veille permanent. Le premier relevé arrive quand
  le téléphone se réveille. Il en va de même pour les **commandes** : la relève rapide (§ 11)
  ne réveille pas un téléphone endormi.
- **« Où es-tu ? »** retient les autres commandes le temps de trouver la position (40 s au
  plus). C'était déjà le cas avant ce lot.
- Réseau du téléphone coupé : la relève rapide s'arrête seule en 90 s au plus.
- « Appli enfant trop ancienne » peut mettre environ 5 minutes à s'afficher : le serveur ne
  note le signe de vie du téléphone que toutes les 5 minutes.
- **La position garde son propre rythme** (réglage de la page « Localisation ») : elle ne fait
  pas partie du relevé. Console ouverte, elle peut donc dater de plusieurs minutes ; « Où
  es-tu ? » en demande une tout de suite.
- Une règle de **filtrage** modifiée s'applique au rythme du filtre (environ 2 minutes),
  console ouverte ou non.
- La relève rapide ne porte que sur les **commandes**. Les messages de la page « Messages »,
  les règles d'accès modifiées et les réponses aux demandes gardent leur rythme de 15 s (§ 11).

## 7. Poids mesuré

Mesuré le 25/12/2026 avec la vraie console et une base locale, pour un enfant fictif :
80 applications installées, 24 utilisées chaque jour, 65 jours d'historique.

| Échange | Requêtes | Contenu | Sur le réseau |
|---|---|---|---|
| Relevé du téléphone | 4 (5 si son état a changé) | 52 Ko envoyés | 52 Ko (l'appli ne compresse pas ses envois) |
| Battement de la console | 1 | 0,3 Ko | 0,2 Ko |
| Relecture **légère** de la console (à chaque relevé) | 7 | 74 Ko | 5,8 Ko |
| **Ouverture** de la console (relecture complète comprise) | 23 | 1 000 Ko | 62 Ko |

Une heure de console ouverte coûte donc environ **3 Mo envoyés par le téléphone** (0,2 Mo à la
fréquence de 15 minutes) et 0,4 Mo reçus par la console. Relire tout à chaque relevé aurait
coûté près de 4 Mo à la console. Les données d'essai sont plus régulières que les vraies : le
poids compressé réel est un peu plus élevé.

**Appels au serveur**, pour un enfant et un téléphone (console mesurée ; téléphone compté d'après
les rythmes du code, filtrage actif) :

| | Avant ce lot | Avec le direct |
|---|---|---|
| Par minute, console fermée | 15 | 15 |
| Par minute, console ouverte | 21 (téléphone 15, console 6) | 35 (téléphone 20, console 15) |
| Par minute, page « Règles d'accès » | 21 | 55 (20 relèves rapides de plus) |
| Par jour, console ouverte 1 h dont 10 min sur « Règles d'accès » | environ 22 600 | environ 23 600 (+ 4 %) |

Depuis le 27/12/2026 (§ 11), les 55 appels par minute valent sur toutes les pages tant que le
parent est actif, et 35 dès qu'il ne touche plus rien depuis 2 minutes. Cas le plus lourd, un
parent actif pendant toute une heure : environ 24 600 appels par jour (1 000 de plus).

L'offre gratuite de Supabase ne limite pas le nombre d'appels, mais le volume envoyé par le
serveur : 5 Go par mois (tarifs lus le 25/12/2026). À une heure par jour, le direct en ajoute
environ 0,01 Go (0,13 Go si rien n'était compressé). La base ne grossit presque pas : le temps
d'écran et les applications remplacent les mêmes lignes, et une ligne d'état n'est ajoutée que si
l'état change (batterie par paliers de 5 %).

## 8. Réglages (dans le code)

| Réglage | Valeur | Où |
|---|---|---|
| Durée de validité d'un battement | 90 s | serveur : `app.parent_watch_validity()` |
| Rythme du battement | 30 s | console : `BEAT_MS` (`lib/reports.ts`) |
| Abandon d'un battement sans réponse | 15 s | console : `BEAT_TIMEOUT_MS` (`lib/watchBeat.ts`) |
| Pause sans geste | 10 min | console : `DIRECT_IDLE_MS` (`lib/reports.ts`) |
| Relève rapide hors de « Règles d'accès » : arrêt sans geste | 2 min | console : `FAST_IDLE_MS` (`lib/reports.ts`) |
| Battements « à l'envoi » rapprochés | un toutes les 5 s au plus | console : `SEND_BEAT_GAP_MS` (`lib/reports.ts`) |
| Relecture du compte rendu d'« Actualiser » | 2 s | console : `REFRESH_POLL_MS` (`lib/reports.ts`) |
| Relevé en direct | 1 min | téléphone : `DIRECT_REPORT_MS` (`NetworkCadence`) |
| Relève pendant la sonnerie / sur « Règles d'accès » | 2 s / 3 s | téléphone : `RING_PULL_MS`, `FAST_PULL_MS` |
| Plafond d'une échéance reçue | 5 min | téléphone : `DirectMode.MAX_MS` |
| Ligne « En ce moment… » chez l'enfant | affichée | téléphone : `DirectMode.SHOW_LIVE_LINE` |

## 9. Migrations et versions mélangées

| N° | Contenu |
|---|---|
| 0092 | `app.parent_watch` (conservation 1 jour) ; `device_sync_hint` rend en plus `live_report_ms` et `fast_commands_ms` |
| 0093 | `device_report_state.direct_ack_at`, RPC `device_direct_ack` ; RPC `parent_watch_beat` |
| 0094 | `acked_at` à l'heure du serveur (`app.commands_guard_child_update`) |

À appliquer **avant** de publier la console et l'appli. Dans un autre ordre, rien ne casse :

| Ce qui manque | Ce qui se passe |
|---|---|
| Serveur sans 0093 | la console essaie une fois, s'arrête en silence et garde son texte habituel |
| Serveur sans 0092 | le téléphone ne voit aucun temps restant : fréquence choisie |
| Appli enfant plus ancienne | elle ignore les champs nouveaux ; la pastille dit qu'elle est trop ancienne |
| Console plus ancienne | aucun battement : fréquence choisie |

## 10. Essais

- Banc SQL : `supabase/tests/30_direct_test.sql`.
- Appli enfant (JVM) : `DirectModeTest`, `SyncHintTest`, `ReportCadenceTest`,
  `DirectTransparenceTest`.
- Console : `scripts/check-reports.mjs` (calculs), `scripts/test-logic-direct.mjs` (battement,
  horloge injectée, et délais calculés du § 11), `e2e/direct.mjs` (Playwright).
- Téléphone virtuel : S31 ([`16-TELEPHONE-VIRTUEL.md`](16-TELEPHONE-VIRTUEL.md)). S21 quitte
  la console le temps de son essai : il mesure la fréquence choisie, sans le direct.

## 11. Envois plus rapides sur toutes les pages (observation n° 2 du 27/12/2026)

Demande du parent : « Actualiser et tout envoi vers le téléphone de l'enfant doivent partir
immédiatement, sans attendre la synchronisation différée ».

**Ce qui est fait, sans toucher à l'application enfant ni au serveur.** Rien ne prévient le
téléphone : c'est lui qui vient chercher ses commandes, toutes les 15 s, ou toutes les 3 s tant que
le battement le demande (`p_fast`). Ce mode n'était demandé que sur « Règles d'accès ». Or
« Actualiser » est sur toutes les pages. Le battement le demande donc partout, avec ces
garde-fous pour la batterie de l'enfant :

- onglet **visible** seulement (page cachée : plus aucun battement) ;
- parent **actif** : hors de « Règles d'accès », un geste depuis moins de **2 minutes**
  (pointeur, clavier, molette, toucher) ; l'ouverture, le retour au premier plan et un envoi
  comptent comme un geste ;
- **arrêt tout seul** : le serveur n'accorde que 90 s par battement. Sans geste, le téléphone
  cesse la relève rapide 3 min 30 au plus après le dernier geste ; onglet caché ou fermé, 90 s
  au plus. Un onglet oublié, ouvert et visible toute la journée, ne coûte que ces 3 min 30,
  puis plus rien après 10 minutes ;
- côté téléphone, rien de nouveau : échéance en mémoire, bornée à 5 minutes, perdue avec le
  réseau (§ 3).

**Un battement part au moment de l'envoi.** « Actualiser », pause, reprise, verrouillage,
sonnerie, message, « Demander la position », « À table ! » et « Mettre à jour maintenant »
préviennent le battement (`lib/sendSignal.ts`) juste avant d'écrire la commande : s'il ne demandait
plus la relève rapide, ou s'il date de plus de 5 s, il repart tout de suite. Le téléphone garde
ainsi sa relève rapide 90 s à partir de l'envoi, le temps de rendre compte et de prendre la suite.

**Délais attendus, téléphone éveillé et connecté** (calculés avec le vrai code du battement et
un modèle du téléphone, `scripts/test-logic-direct.mjs` ; temps du réseau en plus, quelques
dixièmes de seconde ; **aucun téléphone n'a été mesuré pour ce lot**) :

| Situation, hors de « Règles d'accès » | Avant | Après |
|---|---|---|
| Parent actif, application ouverte depuis plus de 15 s : relève de la commande | 7,5 s en moyenne, 15 s au plus | **1,5 s en moyenne, 3 s au plus** |
| Envoi dans les 15 s qui suivent l'ouverture | 7,5 s en moyenne, 15 s au plus | 3,3 s en moyenne, 15 s au plus |
| Envoi après plus de 3 min 30 sans geste | 15 s au plus | 15 s au plus ; l'envoi suivant, 3 s au plus |
| « Actualiser », du bouton à « Relevé reçu » : relève, puis le relevé lui-même, puis sa lecture par l'application (2 s au plus, 3 s avant) | 9 s de plus que le relevé, en moyenne | 2,5 s de plus que le relevé, en moyenne |

**Ce qui ne change pas.**

- **Téléphone en veille** : la boucle de l'application enfant s'arrête avec le processeur, et
  rien ne le réveille. La commande est prise à son réveil, si elle est encore valable (10 minutes
  pour « Actualiser », « Demander la position » et la sonnerie ; 15 minutes pour le verrouillage ;
  2 heures pour un message ou une pause sans durée). C'est le vrai trou, et ce lot ne le ferme
  pas : il faut un réveil par notification, donc l'accord du parent et un nouvel APK.
- La **page « Messages »**, les **règles d'accès** modifiées et les **réponses aux demandes** : 15 s
  au plus. La relève rapide du téléphone ne lit que les commandes ; l'étendre demande un nouvel APK.
- Le **filtrage** : environ 2 minutes.
- Les **autres enfants** de la famille : le battement ne concerne que l'enfant affiché. « À
  table ! » est donc pris en 3 s par le téléphone de l'enfant affiché, en 15 s au plus par les
  autres.
- Le pire cas juste après l'ouverture (15 s), et le premier envoi après une longue immobilité.

**Ce que le parent lit.** Après « Actualiser » : « Demande envoyée. Le téléphone la prend dans
quelques secondes s'il est allumé ; sinon à son réveil. », puis « Relevé reçu à 14:32 : les données
sont à jour. » L'heure est celle où le serveur a reçu le compte rendu du téléphone (`acked_at`,
§ 5), pas celle où l'application l'a lu. Sans réponse au bout de 90 s, le message d'avant ce lot :
« Pas encore de réponse du téléphone… ». Après « Demander la position » : la même phrase, avec
l'heure limite de la demande, puis « Réponse reçue à 14:32. » ; la demande est relue toutes les
2 s pendant ses 2 premières minutes, comme les autres commandes, puis toutes les 5 s, et jamais plus
lentement (l'âge de la demande se compte avec l'horloge de l'ordinateur du parent, qui peut avancer
sur celle du serveur). Sur « Règles d'accès », les lignes sous les boutons disaient déjà
« Envoyé… », « Reçu par le téléphone… », puis le résultat et son heure.

Ces phrases sont plus longues que celles d'avant. Sur un téléphone dont le texte est grossi à
200 %, un message plus haut que la place qui reste sous le bandeau défile maintenant dans son
cadre : la zone des messages est collée en haut, et la fin de la phrase sortait de l'écran sans
pouvoir être lue (c'était déjà le cas de « Pas encore de réponse du téléphone… »).

**Coût pour le téléphone de l'enfant** (estimé, non mesuré) : une relève rapide est une petite
requête, 20 par minute en plus des 20 du direct. Poids estimé : 1 à 2 Ko chacune, soit 20 à 40 Ko
par minute de relève rapide ; une visite de 5 minutes du parent en ajoute environ 0,3 Mo au plus.
Batterie : la relève rapide ne tourne que téléphone éveillé, donc écran allumé le plus souvent. En
Wi-Fi, l'écart devrait être négligeable ; en 4G, une requête toutes les 3 s garde la radio active
en continu, alors qu'elle peut se reposer entre deux relèves de 15 s : surcoût réel, non mesuré.
Le parcours S31 du téléphone virtuel écrit déjà dans son journal les octets échangés par minute :
à relire au prochain parcours complet, et à vérifier sur le vrai téléphone.

**Transparence.** Rien de plus n'est recueilli ni transmis : même fonction du serveur
(`parent_watch_beat`), mêmes deux champs, aucune migration, aucune autorisation. La relève rapide
ne fait que demander plus souvent « y a-t-il une commande ? ». Chaque commande garde ses propres
conditions : aucun relevé ni aucune position ne part sans notification de supervision visible, et
le téléphone répond alors qu'elle ne l'est pas (`CommandExecutor`, `ReportRunner`) ; le relevé
chaque minute passe toujours par `ReportRunner`. Le parcours `e2e/direct.mjs` vérifie que le
battement ne porte que l'enfant et ce choix, et qu'aucun geste ne fait partir de commande.

**Versions mélangées.** Aucune fonction nouvelle du serveur : un serveur sans 0093 se comporte
comme au § 9. Une application enfant d'avant le LOT 30 ignore la relève rapide : 15 s, comme avant.

**Pour la suite** (hors de ce lot) : réveil du téléphone par notification (étude du 27/12/2026,
option d) ; dans le même APK, faire lire aussi les messages et le signal des règles par la relève
rapide ; ajouter au parcours S31 une mesure hors de « Règles d'accès ».
