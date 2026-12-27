# LOT 19 — Message des parents en plein écran (#38) et arrêt de la sonnerie (#39)

Constat (essai réel) : un message du parent n'arrivait que comme une notification
ordinaire (l'enfant pouvait ne pas le voir) ; pendant « Faire sonner », l'arrêt n'était
possible que depuis la notification, que le parent n'a pas trouvée.

Maquettes validées : `docs/maquettes/app-enfant/Message.dc.html` et `Sonnerie.dc.html`
(branche du LOT 16).

## 1. Ce que voit et fait chacun

### Message des parents

La **taille** et le **son** sont deux choix séparés (LOT 36).

| Taille (`payload.level`) | Sur le téléphone |
|---|---|
| **En grand** (`important`, défaut de la console) | Carte **en grand au milieu de l'écran**, bouton **« J'ai lu »**, bouton **« Appel d'urgence 112 »** (en tête du bandeau épinglé) |
| **En petit** (`normal`) | Notification |

| Son (`payload.sound`) | En grand | En petit |
|---|---|---|
| **Avec son** (`true`) | Son court (≈ 4 s), qui s'entend même en mode silencieux | Son de notification, qui respecte le silencieux |
| **Sans son** (`false`) | Carte sans son (écran éteint ou verrouillé, elle passe par une notification qui peut vibrer) | Notification en bandeau, sans son ni vibration (depuis le 27/12/2026 ; avant, cachée dans le volet, le parent la croyait perdue) |

Une commande sans niveau (console ancienne, essais existants) reste **en petit** ; sans champ
`sound`, elle se comporte **comme avec son**, comme avant le LOT 36.

Pendant un appel, devant l'écran SOS ou le composeur, et encore 2 minutes après le composeur
(prolongées par l'appel qui suit), un message en petit arrive **toujours** sans son, sans vibration
et sans bandeau, quel que soit le choix du parent : rien ne sonne ni ne recouvre le 112.
C'est le seul cas où un message en petit n'affiche pas de bandeau.

Affichage d'un message en grand (« Important » ; décision pure et **prudente** :
`attention/AttentionPolicy.decide`).
Règle n° 3 : dans le doute, notification seule — jamais une carte qui pourrait recouvrir le
composeur d'urgence.

| Situation | Affichage |
|---|---|
| Appel en cours ou qui sonne (112 compris ; mode audio illisible = en appel), composeur / écran d'appel ou d'urgence du système au premier plan **ou vu il y a moins de 2 min** (on ne sait pas quel numéro a été composé : un appel ordinaire retarde donc aussi le message de 2 min), écran SOS de l'appli ouvert, bouton « 112 » de la carte, de l'écran de sonnerie, de l'appli ou de l'écran de pause, ou « Appeler papa / maman » de la carte SOS, touché il y a moins de 2 min (prolongé pendant tout appel) | **Différé** : rien n'est posé par-dessus ; affiché quand la situation cesse |
| Écran allumé et déverrouillé, premier plan **connu et récent** (boucle du service, accès aux données d'usage), service au premier plan, superposition accordée | **Superposition** plein écran ; la boucle la retire dès que la situation change |
| Écran **éteint**, service au premier plan, notifications plein écran permises | **Notification plein écran** : l'écran s'allume sur la carte, par-dessus l'écran verrouillé ; tant que le téléphone est verrouillé, le **texte n'est pas montré** (« Déverrouille ton téléphone pour le lire », « Lire le message ») |
| Sinon (écran allumé mais verrouillé, premier plan inconnu, supervision arrêtée, accès plein écran refusé sous Android 14+, superposition refusée) | **Notification prioritaire** (heads-up) ; la toucher ouvre la carte ; affiché en grand dès que possible |
| Notifications coupées et rien d'affichable | Le message n'est **pas** gardé ; le parent lit « notifications coupées » |
| Stockage chiffré du téléphone indisponible | Repli sur la notification normale ; la console lit « affiché en simple notification : l'affichage en grand n'a pas pu être préparé », jamais « appli à mettre à jour » ni « Pas encore lu » |

* **Juste après un démarrage de l'appli** (téléphone rallumé, mise à jour), un message peut arriver
  avant la première lecture de l'écran. S'il ne manque que cette lecture pour l'afficher en grand,
  l'appli l'attend, 8 secondes au plus. Le parent lit alors ce que l'enfant voit vraiment, et non
  « en notification » pour un message affiché en grand aussitôt après.
* **Son en grand** : flux ALARME (s'entend en silencieux), jamais pendant un appel, respecte
  « Ne pas déranger » qui coupe les alarmes (réglage jamais modifié). Depuis le 27/12/2026
  (« avec son » rapporté joué mais inaudible) : si le volume d'alarme est sous 60 % du maximum,
  il y est porté le temps du son (4 s au plus) puis remis — noté avant d'être changé, donc remis
  même si le processus meurt, et jamais par-dessus un réglage changé entre-temps ; une sonnerie
  qui commence retrouve d'abord le volume de l'enfant. Si le son de notification du téléphone ne
  peut pas être joué (aucun son choisi, fichier retiré), un bip court le remplace.
* **Au plus un son toutes les 15 secondes** (5 minutes jusqu'au 27/12/2026 ; délai choisi par le parent), pour les deux tailles
  ensemble (pas de harcèlement par sonneries) : au-delà, la carte ou la notification s'affiche
  quand même, en bandeau, sans son. Un message en petit sans champ `sound` n'est pas compté : il ne change pas.
* « Sans son » est gardé avec le message en grand qui attend : affiché plus tard, ou après
  un redémarrage, il reste sans son.
* **Compte rendu du son** : quand le parent a choisi le son, le code de résultat se termine
  par ce que le téléphone a **décidé en recevant le message** — `_sound_on` (demandé et
  permis), `_sound_off` (sans son, comme demandé), `_sound_limited` (demandé, mais pas à
  l'arrivée du message). Le compte rendu part avant le son : il ne dit jamais « son joué »,
  ni pourquoi un son n'a pas été joué.
* **Accusé de lecture** : « J'ai lu » → la console affiche « Lu à 18:45 » ; avant,
  « Pas encore lu » (appli enfant d'avant ce lot : « affiché en notification, appli à
  mettre à jour »). L'heure est celle du geste (temps écoulé mesuré sur le téléphone,
  recalé par le serveur), même si le réseau revient plus tard. Les accusés ne partent
  que si la supervision est visible (invariant (b)) ; un accusé né pendant une coupure
  est jeté. La ligne sous « J'ai lu » le dit honnêtement : « Tes parents verront que tu
  l'as lu » seulement si l'accusé partira, sinon « La supervision n'est pas visible en
  ce moment : tes parents ne verront pas que tu l'as lu ».
* **Console** (LOT 29) : la taille (« En grand », « En petit ») et le son (« Avec son »,
  « Sans son ») se choisissent à part ; au départ, « En grand » et « Avec son ». Sous
  « Envoyer » : « Envoyé, en attente du téléphone… », puis ce que le téléphone en a fait,
  son compris. La console n'écrit jamais « son joué » : elle rapporte la décision du
  téléphone, et le dit quand l'appli enfant est trop ancienne pour en tenir compte.
  « Envoyer » n'est bloqué que par un message **identique** encore en attente.
* **Disposition (règle n° 3)** : **« Appel d'urgence 112 » EN TÊTE** puis « J'ai lu »
  (ou « Lire le message ») sont **épinglés en bas**, hors de la zone qui défile : toujours
  entiers et cliquables sans défiler, quels que soient la longueur du message
  (500 caractères), la taille de l'écran, la taille d'affichage et la taille du texte
  (200 %) ; si la place manque, ce n'est jamais le 112 qui est rogné. Seul le contenu
  (dont le texte du parent et l'indication sous « J'ai lu ») défile. Les marges suivent les barres du système et l'encoche (bord à bord,
  targetSdk 35) : rien sous la barre de navigation à trois boutons. Même disposition
  pour l'écran « Arrêter la sonnerie » (112 épinglé ; rond « Arrêter » borné en taille).
* Les messages Importants non lus attendent sur le téléphone (24 h, 5 au plus), un à la
  fois, les plus anciens d'abord ; ils survivent à un redémarrage du processus.

### Émojis dans les messages du parent (27/12/2026, observation n° 18)

Partout où le parent écrit à son enfant — page « Messages », message de « Pause & verrouillage »,
message de « À table ! », raison d'une réponse à une demande —, un bouton **« Ajouter un émoji »**
ouvre **sous le champ** un panneau de 192 émojis rangés en huit groupes (visages, gestes, cœurs,
famille et école, activités, animaux et nature, repas, signes). Composant :
`apps/parent-web/src/components/EmojiField.tsx` ; liste : `src/lib/emojiData.ts` ; titres des
groupes : catalogue (`emoji.groups`). Rien n'est recueilli ni transmis de plus : c'est du texte.

* **Ni bibliothèque, ni image, ni police, ni requête** : les émojis sont ceux de l'appareil. La
  liste s'en tient à des émojis anciens (Unicode 12 au plus), sans drapeau (Windows ne les dessine
  pas) ni émoji composé de plusieurs personnes ; le clavier de l'appareil les propose toujours.
* **Souris** : un appui ajoute l'émoji à la place du curseur (ou de la sélection) et rend le focus
  au champ ; **doigt** : le clavier du téléphone ne s'ouvre pas tout seul ; **clavier** : flèches,
  Début / Fin, Page précédente / suivante (groupe d'à côté), Entrée ou Espace pour ajouter, Échap
  pour refermer — le champ reprend le focus, curseur après l'ajout. Le panneau reste ouvert pour
  ajouter plusieurs émojis ; il se referme après un geste ailleurs dans la page (après ce geste :
  le bouton touché ne bouge pas sous le doigt). Dans « À table ! », il s'ouvre sous la ligne.
* **Un émoji n'est jamais coupé en deux.** Ces champs n'ont plus de `maxLength` (le navigateur
  coupe au milieu d'un émoji composé). La longueur se compte en unités UTF-16, comme sur le
  téléphone (`String.length`), et le texte ne se coupe qu'entre deux graphèmes
  (`src/lib/emoji.ts` : `Intl.Segmenter`, avec un découpage de secours) : ce qui dépasse est
  retiré par signes entiers, un émoji qui n'entre plus n'est pas ajouté et le panneau le dit.
  Ce compte est le plus sévère des trois : le serveur compte en caractères Unicode
  (`char_length`, jamais plus que `length`) et accepte donc toujours ; l'application enfant, qui
  recoupe à 500 unités le message d'une commande (`CommandPolicy.messageOf`), n'a jamais à le faire.
  Limites inchangées : 2000 (messages), 500 (commande `message`), 200 (raison), 120 (« À table ! »).
* **Lecture** : une bulle garde les retours à la ligne tapés par l'enfant (`white-space: pre-wrap`)
  et se replie même sans espace ; le libellé d'une case « Sélectionner » prend 40 signes entiers.
* **Application enfant : inchangée.** Le clavier du téléphone a ses émojis ; le champ de l'onglet
  « Messages » refuse en entier ce qui dépasserait 500 (jamais une moitié). À reprendre au prochain
  APK : le mot joint à une demande « Mes données » (`CompliancePages.kt`, `note = it.take(NOTE_MAX)`,
  et `ComplianceModels.cleanNote`) peut couper un émoji tapé au 500ᵉ caractère ; les coupes de
  `CommandPolicy.messageOf`, `PauseTimer` et `PolicyCache` (`take(MAX_MESSAGE)`) et de
  `Conversation.clean` sont sans effet tant que l'expéditeur tient la limite, mais comptent aussi en
  unités UTF-16.

### « Faire sonner »

* Pendant la sonnerie : **grand écran « Arrêter la sonnerie »** — superposition si
  l'écran est allumé et déverrouillé (mêmes conditions prudentes que la carte), écran
  plein par-dessus l'écran verrouillé si l'écran était **éteint** au lancement
  (utilisable **sans déverrouiller**), sinon la notification « Arrêter la sonnerie » ;
  compte à rebours de l'arrêt automatique (60 s, inchangé), bouton 112 épinglé. Le
  bouton 112 **coupe la sonnerie immédiatement, AVANT d'ouvrir le composeur** (jamais
  d'alarme à plein volume pendant un appel d'urgence) ; le parent lit « arrêtée par
  l'enfant ».
* **Boutons physiques** : volume (+ ou −) ou marche/arrêt arrêtent la sonnerie.
* **Console** : un seul bouton, « Faire sonner », qui devient **« Arrêter la sonnerie »**
  tant que le téléphone sonne (nouvelle commande `ring_stop`, relevée par le canal existant
  ~15 s) et état de la sonnerie : « sonne », « arrêtée par l'enfant », « arrêtée par vous »,
  « arrêtée seule après 1 minute », « arrêtée » (autre arrêt, raison neutre). Le bouton suit
  l'état réel du téléphone, pas le dernier appui ; l'arrêt part vers le téléphone qui sonne,
  même si un autre est choisi. Le début de la sonnerie est l'heure de remise écrite par le
  serveur (`delivered_at`), jamais celle du téléphone (`acked_at`) (LOT 29).
* **Sonnerie demandée par erreur** (LOT 29) : tant que le téléphone n'a pas reçu la commande,
  « Annuler » est sous le bouton et il ne sonnera pas. Dès qu'il l'a reçue, le bouton est
  « Arrêter la sonnerie », sans attendre son compte rendu.
* **Téléphone occupé** : pas de sonnerie pendant un appel, quand le composeur ou l'écran
  d'appel est au premier plan, ni pendant les **2 minutes** qui suivent (retenue
  « urgence », aussi armée par le bouton 112) — refus avec le code existant
  `ring_in_call` (« occupé »), qui ne distingue jamais « composeur » ni « 112 ». Une
  sonnerie en cours s'arrête dès qu'un appel commence ou que le composeur / l'écran
  d'appel passe au premier plan (raison neutre `other`). **Limite** : sans accès aux
  données d'usage, le premier plan est inconnu ; seul le mode audio (appel lancé)
  protège alors — un composeur ouvert sans appel n'est pas vu (le bouton 112 de l'appli,
  lui, coupe toujours la sonnerie).
* Inchangé : 60 s au plus, volume d'alarme rétabli dans TOUS les cas d'arrêt, l'écran
  géant n'est jamais posé par-dessus le composeur d'urgence ou l'écran SOS (la
  notification « Arrêter la sonnerie » reste disponible).

### Confidentialité des appels

Aucune collecte passive liée aux appels : ni historique, ni horodatage, ni alerte, ni
rapport dérivé d'un appel. En particulier :

* l'heure et la raison de fin d'une sonnerie ne disent **jamais** qu'un appel a
  commencé : un appel ou le composeur arrête la sonnerie en `other` (« arrêtée ») ; le
  serveur **refuse** la valeur `call` (contrainte et RPC, défense en profondeur) ;
* un message Important différé est rapporté `message_waiting` (« pas encore affiché en
  grand, il le sera dès que possible ») sans cause : l'appareil ne remonte aucune raison
  « appel » ;
* `_sound_limited` est le même pour un son joué il y a moins de 15 secondes, un téléphone en
  silencieux, une sonnerie en cours ou un téléphone occupé : il ne révèle pas un appel ;
* seule l'inférence « occupé » d'une action du parent impossible à exécuter
  (`ring_in_call`, préexistante) subsiste, divulguée par le LOT 21.

## 2. Serveur (migrations 0065–0067, 0090 et 0091)

* `0065` : valeur `ring_stop` ajoutée au type `app.command_type` (migration séparée : une
  valeur d'énumération ne peut pas servir dans la transaction qui l'ajoute).
* `0066` :
  * `commands.payload.level` ∈ {`normal`, `important`}, seulement pour `message` ;
    `ring_stop` expire en 2 minutes (inutile au-delà d'une sonnerie de 60 s) ;
  * table `public.command_receipts` (une ligne par commande) : `read_at` (message lu),
    `ring_ended_at` + `ring_end_reason` (`child_button`, `child_key`, `parent`, `timeout`,
    `other` — **pas de `call`**, refusé par la contrainte et la RPC : confidentialité des
    appels). **Aucune écriture directe** pour les comptes clients ; lecture :
    parents de la famille et l'appareil concerné ; garde-fous génériques du LOT 15
    (MFA, cohérence de famille) appliqués s'ils existent ;
  * RPC `public.command_receipt(p_command, p_event, p_age_ms, p_reason)` (SECURITY
    DEFINER) : seul **l'appareil destinataire** (non retiré) peut marquer lu SON message
    **Important** exécuté (un message Normal n'a pas de « J'ai lu »), ou dire comment SA
    sonnerie s'est arrêtée ; premier accusé
    conservé (idempotent) ; heure recalée et bornée par le serveur.

* `0067` : `app.export_command_receipts(enfant)` inscrite au registre d'export du LOT 17
  (`app.rgpd_export_parts`) : les accusés figurent dans l'export RGPD des données de
  l'enfant (titre lisible : « Accusés du téléphone ») ; conservation 30 jours dans
  `app.retention_rules` (LOT 15), comme les commandes.
* `0090` (LOT 29) : `app.commands_before_insert()`, dont les règles de 0066 sont gardées.
  * `commands.payload.sound` (vrai ou faux), seulement pour `message` ; absent (console
    d'avant) : comportement inchangé ;
  * une commande **identique à la dernière de son groupe** (« Pause » / « Reprendre » /
    « Verrouiller », ou sonnerie / arrêt), encore en attente et pas échue, est refusée :
    `command_already_pending` (SQLSTATE 23505). Pour un message, tout message identique
    encore en attente compte. « Reprendre », « Pause », « Reprendre » reste accepté : le
    téléphone ne finit jamais en pause contre le dernier ordre du parent ;
  * côté console, un bouton redevient utilisable après 2 minutes sans réponse. Le toucher
    **remplace** la commande qui attendait encore : elle est annulée, puis la nouvelle part.
    Une pause de 30 minutes dure ainsi 30 minutes à partir du dernier appui.
* `0091` (LOT 29) : `public.server_now()`, l'heure du serveur, pour les comptes connectés.
  La console corrige ainsi l'horloge de l'appareil du parent ; sans cette fonction, elle
  garde cette horloge, comme avant.

## 3. Application enfant (nouveau paquet `attention/`)

Ajouts isolés dans des fichiers nouveaux (LOT 16 possède l'interface principale) :

* `AttentionPolicy` (pur, testé) : taille et son, décision d'affichage prudente, retenue
  après le 112, limite de son, file des messages et accusés en attente (JSON), suivi de la
  sonnerie (`RingTracker`, utilisé tel quel par `RingController`), compte à rebours.
* `AttentionCoordinator` : file chiffrée des messages Importants, affichage
  (superposition, notification plein écran, repli), passage chaque seconde depuis la
  boucle du service (report / reprise / retrait), son court, envoi des accusés
  (réessayés au cycle réseau suivant), remise à zéro au désenrôlement ; canal et son d'un
  message en petit (`decideSmall`).
* `CommandExecutor.notifyMessage` : message en petit, sur trois canaux (`AttentionPolicy.SmallChannel`),
  chaque message avec SA notification (`NotificationIds.parentMessage` : un second message ne
  remplace pas le premier dans le volet et ne coupe pas son son) : `parent_messages` (bandeau et son du téléphone),
  `parent_messages_quiet` (« Messages des parents, sans son » : bandeau, ni son ni vibration —
  « Sans son », ou trop tôt après un autre son) et `parent_messages_silent` (« Messages des
  parents pendant un appel ou un SOS » : ni bandeau, ni son). Le canal vérifié avant l'envoi est celui qui sert : si l'enfant l'a coupé, le
  parent lit « notifications coupées ».
* `AttentionOverlay`, `AttentionActivity` (`showWhenLocked`, `turnScreenOn`),
  `AttentionViews` (écrans fidèles aux maquettes, textes dans `strings_attention.xml`).
* `EnforcementManager.foregroundProbe` : premier plan connu seulement s'il a été lu il y a
  moins de 3 s par la boucle du service ; retiré à l'arrêt du service.
* `RingController` : session, raison d'arrêt, notification plein écran (écran éteint),
  écoute des touches volume / marche-arrêt pendant la sonnerie, accusé de fin.
* Autorisation **`USE_FULL_SCREEN_INTENT`** (approuvée par l'orchestrateur) ajoutée à
  `autorisations-attendues.txt`. Android 14+ : l'accès n'est pas refusé d'usine (S23.4 et S23.6
  passent sans l'accorder, sur Android 15 et 16), mais il peut être retiré dans les réglages du
  téléphone ; repli alors sur la notification prioritaire, qui porte un bouton « Autoriser » vers le réglage ; la carte ouverte
  depuis la notification rappelle aussi ce réglage.

## 4. Tests

* JVM : `AttentionPolicyTest` (dont l'ordre « sonnerie coupée avant le composeur », la
  retenue armée par le composeur, les quatre combinaisons taille × son, la limite des
  15 secondes, le bandeau garanti téléphone libre, le volume relevé puis remis, et les suffixes), `RingStopTest`, `AttentionUrgenceVisibleTest`
  (Robolectric : 112 et « J'ai lu » entiers, cliquables, hors défilement — message de
  500 caractères, texte à 200 %, 320 / 360 × 640 dp et paysage ; écran de sonnerie).
* Banc SQL : `supabase/tests/09_l19_messages_sonnerie_test.sql` et, pour 0090 et 0091,
  `supabase/tests/29_commandes_test.sql`.
* Console : `apps/parent-web/e2e/regles.mjs` (boutons, attente, message, sonnerie) et
  `apps/parent-web/scripts/check-commands.mjs` (horloges décalées, comptes rendus du son).
* Émojis : `apps/parent-web/scripts/test-logic-emojis.mjs` (graphèmes : famille, drapeau, teinte de
  peau ; coupe, ajout au curseur, limites égales à celles du serveur et du téléphone ; liste) et
  `apps/parent-web/e2e/emojis.mjs` (souris, doigt, clavier, limite, les quatre champs, écran étroit,
  texte à 200 %, écriture de droite à gauche, messages reçus). Ce parcours rapporte aussi, par une
  ligne « ! », un défaut connu et pas encore corrigé : « Envoyer », page Messages, est désactivé
  pendant son propre envoi et perd le focus (règle : `aria-busy`, jamais `disabled`).
* Téléphone virtuel : scénario `S23` (message Important écran allumé / éteint — texte
  caché tant que verrouillé —, « J'ai lu » → « Lu à » en console, report pendant un appel
  fictif, bouton 112 de la carte : composeur ouvert avec 112 pré-rempli SANS appeler et
  rien par-dessus pendant 2 min, message de 500 caractères à 200 % sur 360 × 640 dp avec
  112 et « J'ai lu » visibles sans défiler, écran « Arrêter la sonnerie » sans
  déverrouiller, arrêt depuis la console, touche volume, bouton 112 de la sonnerie qui
  coupe le son avant le composeur, volume d'alarme rétabli). S23 envoie sans champ `sound` :
  il prouve « absent = comme avant ». `S30` : les quatre combinaisons taille × son, la limite
  des 15 secondes (deux messages envoyés ensemble : un seul son), et deux messages en petit reçus sans bruit ni bandeau devant le composeur
  ouvert sur le 112 (jamais appelé).
