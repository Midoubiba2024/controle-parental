# LOT 13c — Le « téléphone virtuel »

Avant de relier un vrai téléphone, toute la suite est essayée **virtuellement** : un
téléphone Android simulé (émulateur), un serveur de test jetable, la vraie console
parent, et une famille fictive — la famille **DURAND**, le parent `parent@exemple.fr`,
**Léa** (6 ans) et **Hugo** (12 ans). Aucune donnée réelle, aucun vrai compte, aucun
appel réel (et jamais le 112).

L'essai se rejoue tout seul avant chaque modification du projet. Il produit un **rapport en
français**, fonction par fonction, avec des captures d'écran.

---

## 1. Lancer l'essai

Il n'y a rien à installer : l'essai tourne sur les machines de GitHub.

- **Automatiquement** : quand une pull request est déclarée **prête** (elle n'est plus en
  brouillon), puis à chaque nouvelle modification de celle-ci, et à chaque fusion sur
  `main`. Tant qu'elle est en brouillon, seul le contrôle rapide de l'APK est lancé.
- **À la demande** : onglet **Actions** du dépôt → « **Téléphone virtuel (E2E)** » →
  bouton **Run workflow**, en choisissant la branche, la version d'Android et, au besoin,
  quelques scénarios seulement (essai partiel, ci-dessous).

Trois téléphones virtuels sont essayés en parallèle : **Android 14**, **Android 15** et
**Android 16**. Comptez **1 h 20 à 1 h 30** par téléphone : cinq à dix minutes de
préparation, puis environ 80 minutes de parcours (décembre 2026). Au-delà de 120 minutes
de parcours, les derniers scénarios ne sont pas lancés et l'essai est rouge.

**Essai partiel (pour les développeurs).** Pour mettre au point un scénario sans attendre
tout le parcours :

- `lea,S02,S03` joue l'installation, l'appairage et l'accord de Léa, puis S02 et S03 ;
- `hugo,S20` va jusqu'au téléphone de Hugo, puis joue S20 ;
- un scénario compte sur ce que les précédents ont laissé, surtout les autorisations
  d'Android : S02 donne « temps d'écran » et « par-dessus les autres applis », S09 donne la
  position (demander `lea,S10` joue donc aussi S09) ;
- ne pas demander S23 juste après S07 : pendant les deux minutes qui suivent un appui sur
  « Appel d'urgence », l'appli retient les messages en grand et la sonnerie, et c'est voulu ;
- la liste exacte convient aussi, dans n'importe quel ordre : `S00,S01,S25:accord,S02`. Un
  scénario en plusieurs temps se demande en entier (`S25`) ou temps par temps
  (`S25:droits`, `S11:preado`). Un nom inconnu arrête l'essai et donne la liste possible.

En ligne de commande, sur une branche déjà poussée :

```
gh api -X POST repos/{owner}/{repo}/actions/workflows/telephone-virtuel.yml/dispatches \
  -f ref=<branche> -f 'inputs[scenarios]=lea,S02,S03' -f 'inputs[android]=15'
```

Ajouter `-f 'inputs[appareil]=tablette'` pour jouer les mêmes scénarios sur une grande tablette
virtuelle (`pixel_tablet`, 2560 × 1600) au lieu du téléphone. Ce modèle n'a pas de GPS : le
workflow lui en donne un (`hw.gps`), sinon aucune position simulée n'arrive (S09, S10).

Comptez cinq minutes de préparation, puis la durée des scénarios : un quart d'heure en
général. Relancer la même liste, sur la même branche et le même Android, annule l'essai encore
en cours. Un essai partiel ne remplace **jamais** le parcours complet : son nom et son rapport
le disent. Une pull request n'est fusionnée qu'avec un parcours complet vert.

## 2. Lire le rapport

Dans l'onglet **Actions**, ouvrez la dernière exécution de « Téléphone virtuel (E2E) » :

1. le **résumé** (en bas de la page) affiche le tableau « fonction par fonction » pour
   chaque version d'Android ;
2. l'**artefact** `telephone-virtuel-android-14-…` (ou `-15-…`, `-16-…`) contient
   `rapport.html` — le même tableau **avec les captures d'écran** — à ouvrir dans un
   navigateur, ainsi que les journaux techniques.

Chaque ligne porte l'un de ces résultats :

| Résultat | Ce que cela veut dire |
|---|---|
| ✅ Réussi | La fonction a été essayée et marche. |
| ❌ Échoué | La fonction ne marche pas : la modification en cours ne doit pas être fusionnée. |
| ⚠️ Défaut déjà connu | L'essai confirme un défaut déjà identifié, en cours de correction dans le lot indiqué. Il ne bloque pas. |
| 🎉 Défaut connu désormais corrigé | Le correctif est arrivé : la ligne doit être retirée de la liste des défauts connus. |
| ➖ Non vérifiable sur émulateur | Un téléphone virtuel ne peut pas le prouver (raison indiquée) : **à vérifier sur le vrai téléphone**, voir § 5. |
| ⏭️ Non exécuté | Une étape précédente a échoué ; compte comme un échec. |

Le job est **vert** si tout le « socle » est réussi. Les défauts déjà connus sont
rappelés en avertissement, sans rendre le job rouge.

## 3. Ce qui est essayé

| N° | Scénario |
|---|---|
| S00 | Serveur de test démarré à neuf avec toutes les migrations ; tâches d'entretien RGPD (pg_cron) ; installation de l'appli |
| S01 | Appairage : code affiché par la **vraie console**, saisi sur le téléphone ; codes faux, expirés, déjà utilisés ; blocage après cinq essais |
| S02 | Collecte : applications, temps d'écran (filet de secours horaire programmé, collecte au redémarrage de la supervision), état de l'appareil ; rien d'avant l'appairage ; rien sans autorisation |
| S03 | Blocage d'une appli : écran de pause, demande de temps, tenue dans la durée, accord pour la journée seulement, retrait de la règle |
| S04 | Limite d'une minute atteinte pendant l'utilisation ; bonus du parent |
| S05 | Heure du coucher (atteinte en temps réel), mode vacances (coucher gardé, puis suspendu), plage réservée |
| S06 | Commandes : pause, reprise, verrouillage (avec et sans administrateur), sonnerie en silencieux, arrêtée depuis le volet (LOT 37, S06.9), message, commande périmée ; « À table ! » pour toute la famille (S06.10) |
| S34 | Deux applis côte à côte (écran partagé, courant sur tablette) : le jeu bloqué par le parent à côté d'une vidéo autorisée → écran de pause ; composeur (vide, **sans jamais appeler**) à côté du jeu bloqué → jamais recouvert. Joué juste après S06 |
| S07 | Appels sortant et entrant (numéro fictif) pendant une pause ; bouton « Appel d'urgence » (le composeur s'ouvre avec 112, **sans jamais appeler**). S07.5 et S07.6 ouvrent d'abord le composeur vide, le tuent sous `su 0` dès le `START dat=tel:` depuis la pause ou l'accueil, puis exigent un seul START, un délai logcat `START → Displayed` inférieur à 5 s et le 112 lu séparément à l'écran ; mort attestée par logcat ou par un nouveau PID, sinon « non vérifiable » |
| S08 | Filtrage web (jugé par une vraie appli, le « Jeu fictif ») : site interdit, catégorie interdite, Google / Bing / YouTube toujours joignables, liste blanche, coupure signalée à l'enfant (S08.7) et au parent (S08.8). S08.5 : ses 7 échecs de décembre 2026, tous sur Android 15, venaient très probablement de l'essai et non du filtre (§ 4, « Le réseau du Jeu fictif ») ; à l'échec, S08 écrit `journaux/s08-5-dns.txt` (réponse du résolveur, second essai, DNS privé, VPN, journal Android filtré) |
| S09 | Localisation : sans autorisation, « Où es-tu ? », mode régulier (téléphone déplacé), partage désactivé, zones (GPS gardé allumé par le « Jeu fictif »), arrivée attendue visible par l'enfant |
| S10 | SOS : alerte (le 112 reste proposé avant et après ; l'appli ne prétend jamais les parents prévenus quand aucun de leurs téléphones ne peut recevoir l'alerte), position en direct même partage désactivé, clôture par le parent |
| S11 | Bien-être : rien pour un jeune enfant ; pour un préado, un signal **sans jamais le texte** ; pause de confidentialité ; LOT 36 : bouton de pause sur un serveur ralenti — « Envoi… » dès l'appui, second appui sans effet, état changé en moins de 5 s, dans les deux sens, sans fausse alerte « protection coupée » |
| S12 | Transparence : notifications coupées → plus rien n'est collecté, le parent est prévenu, le SOS passe quand même ; au retour, rien n'est rattrapé (avec un témoin : le jeu d'après le retour remonte) |
| S13 | Redémarrage du téléphone |
| S14 | Android 15 et plus : durée maximale des services (6 heures, raccourcie pour l'essai) |
| S15 | Retrait de l'appareil par le parent (depuis la console), puis nouvel appairage |
| S16 | Cloisonnement : autre famille, autre enfant, visiteur sans compte |
| S17 | Garde-fous de l'APK livré : ni caméra, ni micro, ni accessibilité, ni trafic en clair ; liste d'autorisations approuvée ; un numéro distinct par notification ; à la fin de tout essai, même partiel : l'application enfant ne s'est jamais arrêtée toute seule |
| S18 | Mode Renforcé : activation par l’assistant réel sur un téléphone déjà appairé, appli suspendue et message qui nomme les parents, désinstallation et arrêt forcé refusés, 112 pré-rempli, verrou des réglages après la fenêtre, retrait depuis la console puis désinstallation. La variante d’essai garde adb, que le verrou livré coupe |
| S19 | Changement d'heure après l'appairage : rien d'avant l'appairage ne doit remonter (S19.1) ; heure reculée **pendant une coupure** : rien de la coupure ne remonte (S19.2, LOT 21) |
| S25 | **LOT 21** — conformité côté enfant, en trois temps : écran d'accord juste après l'appairage de Léa (notice 6-10 ans ; refus puis accord enregistrés par le serveur ; LOT 24, S25.9 : après chaque réponse, confirmation et « Retour à l'accueil » sans les deux gros boutons, « Changer ma réponse » pour changer d'avis), puis après celui de Hugo (notice 11 ans et plus) ; demande de position notifiée et visible dans « Mon journal » ; demande d'effacement créée puis retirée ; inventaire sans date antérieure à l'appairage ; en tout dernier, fin de la supervision à 18 ans (`app.end_supervision`) et message « Tu as 18 ans » |
| S33 | **LOT 38** — appels : accord de l'enfant (joué juste après S25 sur le téléphone de Hugo, 12 ans). « Demander l'accord » touché dans la console → notification, rien ne s'ouvre par-dessus ; écran d'accord, l'onglet « Accueil » (SOS et 112) toujours à l'écran, deux réponses de même taille ; refus : aucun appel ne part ; partage activé par l'enfant dans « Réglages » sans demande, question d'Android seulement après l'accord ; type, date, durée et 4 derniers chiffres du numéro chez le parent ; appels d'aide (3114, 119, 0 800 235 236) **écrits dans le journal d'Android, jamais composés** : ni envoyés ni comptés ; numéro entier introuvable dans la base, les journaux du serveur, l'appli et la console, ses 4 derniers chiffres dans une seule colonne ; partage coupé par l'enfant : plus rien ne part |
| S20 | SOS et appel d'urgence (112) **une seule fois, sur l'accueil** de l'appli enfant, entiers sans défiler, et aucun sur « Mes règles », « Mes données » et « Réglages » ; « Accueil » les ramène à l'écran en un appui ; composeur ouvert avec le 112 pré-rempli (**sans jamais appeler**) ; SOS envoyé après « Mes règles » |
| S21 | Relevés (LOT 17, joué juste après S06) : bilan de la semaine identique chez l'enfant et ses parents ; fréquence d'une minute (relevé en ≤ 90 s, puis chaque minute), fréquence et dernier envoi visibles par l'enfant, « Actualiser maintenant » (≤ 30 s), autorisation retirée puis remise (≤ 30 s), relevé complet dès l'accès au temps d'écran redonné, commandes toujours rapides à 60 min, règle appliquée écran éteint en < 15 s, notifications coupées : « Actualiser » échoue sans aucun relevé complet |
| S22 | Mise à jour automatique (LOT 18) : version N installée, N+1 publiée sur un serveur local (même clé, même exécution de CI, manifeste du script de production) → sans l'autorisation « Installer des applis inconnues » rien ne s'installe (notification + état chez le parent) ; autorisation accordée → N+1 installée **sans aucun appui en ≤ 2 min** (point d'essai : la variante e2e réduit le délai aléatoire de démarrage à 0–10 s ; l'APK livré garde 3–30 min, couvert par `UpdatePolicyTest`), supervision relancée, appairage conservé, version remontée, enfant prévenu ; **LOT 24 (S22.6)** : la fiche de l'appareil dans la console affiche « Appli enfant : vN · à jour » avec le **même numéro** que l'APK installé (`dumpsys package`), l'enfant lit « Version N » en bas de Réglages, le pied du menu de la console porte son propre numéro ; **LOT 37** : l'autorisation retirée, Réglages montre la carte « Mises à jour automatiques », dont le bouton ouvre le bon écran d'Android, puis la carte est rangée (S22.8) ; toutes les autorisations accordées, « Tout fonctionne » doit s'afficher (S22.7) |
| S23 | LOT 19 : message des parents en grand (écran allumé ; écran éteint, texte caché tant que verrouillé ; pendant un appel fictif ; bouton 112 de la carte sans rien par-dessus pendant 2 min ; message de 500 caractères à 200 % sur 360 × 640 dp, 112 visible sans défiler), « J’ai lu » → « Lu à … » en console ; « Arrêter la sonnerie » sans déverrouiller, depuis la console, par la touche volume, par le bouton 112 (son coupé avant le composeur) ; volume d’alarme rétabli (joué après S08) |
| S24 | SOS enrichi (LOT 20) : relais SMS / WhatsApp vers un **prestataire simulé local** (aucun message ne sort du banc), numéro du parent vérifié dans la console, SOS jamais retardé, message de l'enfant et photo fictive (reçue **sans EXIF**) sur la fiche du SOS, « Appeler Papa » (composeur pré-rempli, aucun appel) |
| S26 | Inscriptions sur invitation (LOT 22, joué juste après S01 et l'accord de S25) : fenêtre d'inscription fermée → la création de compte d'un adulte sans invitation est refusée par le serveur (403 « signup_closed », aucun compte) ; l'appairage (session anonyme) marche toujours — le téléphone de Léa s'est appairé **après** la fermeture de la fenêtre ; une invitation créée par le parent permet à l'adresse invitée (casse différente) de créer son compte ; une session anonyme ne peut pas devenir un compte adulte en se donnant une adresse sans invitation ; la console affiche le refus traduit et annonce, sous le bouton, que la création de compte est réservée aux invités |
| S27 | **LOT 24** — ergonomie du SOS (joué juste après S24) : trois appuis rapprochés sur « SOS » → **un seul** épisode, les appuis de plus y sont **comptés** (×2) avec **une seule** nouvelle alerte aux parents, l'enfant lit que son appui est compté (jamais « prévenus » sans téléphone de parent abonné), la console affiche « a appuyé de nouveau sur SOS (×2, dernier à …) », SOS et 112 restent utilisables ; relance **au plus une alerte par 30 s** (demande du parent du 27/12/2026, migration 0108), y compris après « Aide en route » (S27.4). Léa attend la réponse sur « Mes règles ». Le robot vérifie le bandeau en haut de cet onglet (titre et phrase lus ensemble, capture `sos-aide-regles`), la confirmation d’affichage avant le retour à l’accueil, puis le bandeau et les deux boutons utilisables après la relance ; cinq appuis rapides sur « Je suis perdu(e) », clavier ouvert → retour « ✓ » sur le bouton, **un seul** message, clavier refermé, « Tes messages » à l'écran ; SOS clos par le parent → un nouvel appui crée bien un **nouvel** épisode. (L'écran d'accord après la réponse est vérifié en S25.9.) |
| S30 | **LOT 36** — appli de Léa, 6 ans (joué juste après S09, avant tout SOS : la carte d'un SOS récent change l'accueil) : message « En grand » ou « En petit », « Avec son » ou « Sans son » (carte sans son ; « Sans son » en petit : notification en bandeau sur le canal sans bruit ; son d'alarme lancé ; « au plus un son toutes les 15 secondes » (deux messages en petit envoyés ensemble : un seul son, et chacun garde sa notification dans le volet)) et ce que le téléphone en dit au parent ; sur tous les onglets, avec l'accueil du jeune enfant, numéro de version qui ne touche ni au SOS ni au 112 (S20 le vérifie aussi pour le préado) ; composeur ouvert sur le 112 (**sans jamais appeler**) : les messages en petit arrivent sans son ni bandeau |
| S37 | Onglet « Coran » (appli de Léa, juste après S30, docs/28-CORAN.md) : Al-Fatiha affichée mot pour mot comme dans le fichier officiel ; jeu bloqué → « Lire le Coran » ouvre le Coran depuis l'écran de pause ; « Écouter » lance une vraie récitation, qui s'arrête quand l'enfant quitte l'appli. Écoute « non vérifiable » seulement si EveryAyah.com ne répond pas non plus à l'ordinateur de l'essai |
| S36 | Limite commune (juste avant S35) : une tablette fictive de Léa, appairée par l'API, a déjà 4 h de jeu ; limite de 3 h → le jeu se met en pause sur le téléphone, et l'accueil dit que l'autre appareil compte ; « une limite par appareil » → le jeu s'ouvre de nouveau et le temps commun est effacé ; tablette retirée après un relevé de 4 h → ce temps compte encore et l'accueil le dit |
| S35 | Onglet « Messages » (appli de Léa, juste après S30) : toucher la notification d'un message ouvre l'onglet, le texte s'y lit en grand, et le parent ne le voit « lu » qu'alors ; un nouveau message apparaît tout seul dans l'onglet ouvert ; réponse en un appui et message écrit au clavier arrivent en base et alertent les parents ; « Ouvrir et répondre » depuis l'accueil ; « Écouter » lit le message ou dit qu'aucune voix n'est installée (S35.5) |
| S39 | Léa choisit une photo fictive avec lieu, vérifie le cadrage, confirme le partage et la retire. Le parent reçoit un carré sans EXIF. Le mot du soir est visible sur les deux écrans et la pause revient après annulation. |
| S38 | Messagerie de l'enfant (appli de Léa, juste après S35, docs/31-MESSAGERIE-ENFANT.md) : l'enfant reçoit, réagit, répond à un message précis, cherche un mot sur son téléphone, efface un message puis tout ; un message arrivé pendant la confirmation reste ; le parent garde sa copie et voit la réponse et la réaction. Les messages de l'essai sont retirés de la base à la fin ; ceux des essais précédents restent masqués sur le téléphone de Léa ; il envoie une image choisie dans sa galerie, que le parent reçoit réduite et sans métadonnées. |
| S28 | LOT 23 — fiabilité du filtre DNS (juste après S08) : amont du filtre rendu muet → notre appli résout encore (hors du tunnel), puis filtrage SUSPENDU visiblement (alerte de l'enfant, « suspendu » chez le parent, Internet qui marche) et reprise toute seule quand l'amont revient ; erreurs de lecture du tunnel → la boucle continue ; boucle figée → relancée par la veille sur le même tunnel (réseau VPN inchangé) ; témoins mesurés après chaque (re)mise en service ; jamais de redémarrage. S28.7–9 vérifient que la première suspension, brève, reste dans l’historique, puis laissent une deuxième panne durer plus de 90 secondes pour vérifier l’alerte unique créée par la tâche serveur (passage toutes les 30 secondes) et son rétablissement sans nouveau son. S28.6 coupe Wi-Fi et données, ajoute une règle fictive, puis mesure sur le téléphone le délai entre le premier réseau hors VPN et le premier blocage par cette règle. Mention au-delà de 5 s, échec au-delà de 15 s. Le robot vérifie ensuite Internet et ouvre le composeur sur le 112 sans appeler. Journaux du filtre : `journaux/s28-*.txt` |
| S31 | **LOT 30** — direct (joué juste après S21, environ 5 min) : fréquence choisie de 60 min ; console ouverte → « Mes données » dit « En ce moment… » et l'appli déclare qu'elle connaît le mode direct ; console quittée → aucun relevé pendant 90 s ; console rouverte → premier relevé en < 90 s, puis environ chaque minute, relu tout seul par la console ; page « Règles d'accès » → commandes exécutées en < 5 s ; « Arrêter la sonnerie » depuis la console → silence en < 3 s ; délai écran éteint mesuré et rapporté, **sans seuil**. Le journal donne le poids des relectures et des relevés |
| S29 | Effacement des historiques (LOT 25, joué juste après S24) : depuis la **vraie console**, les SOS clos de Léa sont sélectionnés puis effacés après confirmation (nombre, « définitif », ce qui part avec) — en base, plus aucun message, photo (image comprise), position SOS, relais ni alerte liés ; consents intacts, une ligne « history.erased » au journal ; ses positions sont effacées jour par jour ; après relance de l'appli, relecture des règles et demande de position, rien d'effacé ne revient ; « Mon journal » de Léa affiche « Ton parent a effacé des éléments de l'historique » avec le nombre et le type ; un nouvel appui sur SOS, peu après, envoie bien une nouvelle alerte |

## 4. Comment c'est fait (pour les développeurs)

Tout est dans `e2e/telephone-virtuel/` et dans le workflow
`.github/workflows/telephone-virtuel.yml`.

| Rôle | Réalisation |
|---|---|
| Serveur | Supabase **local** : `supabase start` (CLI + Docker) avec `supabase/config.toml` et toutes les migrations du dépôt, sur une base neuve à chaque exécution |
| Parent | La vraie console (`apps/parent-web`, construite pour le serveur local) pilotée par Playwright pour l'appairage et le retrait ; l'API du serveur (mêmes écritures que la console, sous le jeton du parent — jamais de clé de service) pour les réglages et commandes |
| Enfant | Émulateur Android (API 34, 35 et 36, image *Google APIs*, accélération KVM) piloté par `adb` : toucher, saisir, lancer une appli, changer l'heure, simuler une position |
| Œil | `apps/child-android/essais/robot` : lit l'écran, toutes fenêtres confondues (UI Automator, **code de test uniquement**) |
| Applis à bloquer | `apps/child-android/essais/jeufictif` : « Jeu fictif » et « Vidéo fictive », qui savent aussi publier une notification de test, résoudre un nom de domaine comme une appli ordinaire (essais du filtre) et garder le GPS simulé allumé (essais des zones) |
| Juge | Lecture directe de la base : lignes attendues, et surtout lignes **absentes** quand rien ne doit être collecté |

**Variante de build « e2e ».** L'application essayée est exactement le code livré, plus
deux différences (`app/src/e2e/`) : elle a le droit de parler en HTTP simple à `10.0.2.2`,
l'adresse de l'ordinateur hôte vue depuis l'émulateur, où tourne le serveur local ; et
(LOT 23) elle porte les **crochets d'essai du filtre** (paquet `fr.controleparental.child.e2e` :
amont rendu muet vers `192.0.2.1`, adresse réservée qui ne répond jamais ; erreurs ou gel
de la lecture du tunnel ; résolution d'un nom depuis l'appli), pilotés par
`adb shell am broadcast` (récepteur réservé au shell : permission DUMP). Dans le code
livré, `FilterTestHooks` n'est qu'une interface aux méthodes vides. Elle n'est jamais
publiée. Le contrôle `garde-fous-apk.mjs` vérifie à chaque exécution que les APK
**livrés** (debug et release) n'ont ni cette permission, ni aucun trafic en clair, ni les
crochets d'essai — et, témoin positif, que l'APK d'essai les a bien.

**Deux écarts assumés avec la production**, sur la copie jetable de la CI uniquement :
la limite d'inscriptions anonymes par heure (10 en production) est relevée, parce que
l'essai appaire plusieurs appareils depuis une seule machine ; et si le résolveur DNS
public de l'appli (Quad9) n'est pas joignable depuis la machine d'essai, la variante
d'essai utilise celui de l'émulateur.

**Le réseau du « Jeu fictif » (LOT 37).** Depuis Android 15, une appli perd le réseau quelques
secondes après avoir quitté l'écran
([Android](https://developer.android.com/about/versions/15/behavior-changes-all)). Or c'est
en arrière-plan que le Jeu fictif cherche les noms demandés par les essais du filtre. Mesuré
le 25 décembre 2026 sur Android 15 : il est bien coupé (`effective=APP_BACKGROUND`). C'est la
cause très probable des échecs de S08.5 en décembre 2026 : 7 sur Android 15, aucun sur
Android 14, toujours sur le premier nom demandé. Le banc dispense donc le Jeu fictif de cette
coupure (`cmd deviceidle whitelist`) et écrit au journal son état avant et après. Seule cette
appli d'essai est dispensée, jamais l'appli enfant, dont le service visible garde le réseau.
Une vraie panne du filtre reste vue : S28.1 rend muet le serveur amont et exige que la même
recherche échoue.

**Émulateur sans réseau (LOT 37).** Avant d'installer l'appli, le lanceur vérifie que le
téléphone atteint la machine d'essai. Sinon il relance le Wi-Fi une fois, puis s'arrête en
disant que la machine est en panne : l'appli n'est pas accusée à tort (vu une fois, sur
Android 15). Il suffit alors de relancer le job.

**Inscriptions sur invitation (LOT 22).** La pile locale applique le même hook
« Before User Created » que la production : un compte e-mail sans invitation est refusé.
Les parents fictifs (`parent@exemple.fr` en S01, `autre.parent@exemple.fr` en S16) n'ont
pas d'invitation : le banc ouvre donc la **fenêtre d'inscription** du propriétaire
(`app.security_settings.signup_open_until`, accès superutilisateur à la base **locale**
seulement, refusé pour toute autre adresse) le temps de créer chacun d'eux, et la
referme aussitôt. Chaque ouverture et chaque fermeture sont écrites dans
`journaux/deroulement.txt` (lignes « 🔓 FENÊTRE D'INSCRIPTION OUVERTE » et
« 🔒 … REFERMÉE »). Tout le reste de l'essai, appairages compris, se joue fenêtre fermée.

**Textes de l'appli.** Les scénarios ne recopient jamais un texte de l'appli : ils le
lisent par son nom dans `apps/child-android/app/src/main/res/values/strings.xml`
(`lib/textes.mjs`). Un lot qui reformule un message ne casse pas l'essai ; un lot qui en
supprime un le fait échouer franchement.

**Données sensibles.** Avant toute publication (résumé du job et artefact), les codes
d'appairage générés, les jetons de session et la clé du serveur local sont caviardés,
puis un contrôle vérifie qu'il n'en reste aucun (`caviarder.mjs`) ; les captures de la
console masquent le code d'appairage. Le workflow n'utilise aucun secret.

**L'horloge du téléphone.** Le parcours ne change JAMAIS l'heure du téléphone (seul
son fuseau est choisi pour qu'il soit le matin). Android « corrige » l'historique
d'usage quand l'heure change : tout l'historique est décalé du même saut, ce qui peut
faire passer un usage d'avant l'appairage pour un usage d'après (défaut S19.1). Et
désactiver cette correction n'est pas une issue : après un saut d'heure, Android date
alors les nouveaux événements sur l'heure du démarrage, et l'appli ne voit plus quelle
appli est au premier plan (constaté : plus aucun écran de pause). Le téléphone virtuel
garde donc le comportement normal d'Android, et seul le scénario S19, en dernier,
avance l'heure pour éprouver ce cas.

**Accélérer sans tricher.** Trois attentes de la vraie vie sont raccourcies, et le
rapport le dit à chaque fois :
- les règles sont relues toutes les 5 minutes : l'essai ferme puis rouvre l'appli (elle
  relit alors tout de suite) ;
- la collecte part toutes les heures, et aussitôt au démarrage de la supervision : l'essai
  vérifie que la tâche horaire est programmée, et relance la supervision (comme au
  rallumage du téléphone) une minute après l'usage à faire remonter. Cette minute n'est
  pas du temps perdu : l'appli exclut par prudence le temps écoulé depuis son dernier
  « battement » de visibilité (toutes les 60 s) quand elle est arrêtée brutalement ;
- la limite Android 15 de 6 heures est ramenée à 40 secondes avec le réglage de test
  prévu par Android.

**Liste unique des défauts connus** : `e2e/telephone-virtuel/defauts-connus.json`.
Chaque vérification qui échoue aujourd'hui pour une raison connue y figure avec le lot
qui la corrige. Rien n'est désactivé : tout tourne et tout est rapporté. Quand un
correctif est fusionné, on **supprime la ligne** ; la vérification rejoint le socle et
tout retour en arrière rendra la CI rouge.

**Nouvelle autorisation Android** : elle fait échouer la CI tant qu'elle n'est pas
ajoutée, en connaissance de cause, à `apps/child-android/autorisations-attendues.txt`.

**Ajouter un scénario** : créer `scenarios/sNN-….mjs` (déclarer ses `fonctions`, écrire
`executer`), l'ajouter à `parcours.mjs`. Rejouer une partie seulement : essai partiel (§ 1),
c'est-à-dire la variable `SCENARIOS` du lanceur (choix des étapes : `lib/selection.mjs`,
essayé sans émulateur par `essais/selection.test.mjs`).

**Vérifier une page qui défile** : le robot ne voit que ce qui est à l'écran, et le dernier
bouton d'une page peut se trouver juste sous le bord. Utiliser `tel.reperesVus([...])`, qui
descend tant qu'un repère attendu manque, plutôt qu'une seule lecture (essayé sans émulateur
par `essais/reperes.test.mjs`).

**Quand le robot ne voit rien** : il arrive qu'une lecture revienne sans aucun élément, même
pas la barre d'état. Ce n'est pas un écran vide. `tel.lireEcran()` relit alors l'écran, jusqu'à
trois fois, et l'écrit au journal (essayé sans émulateur par `essais/lecture.test.mjs`).

## 5. Ce que le téléphone virtuel ne peut pas prouver

Un émulateur est un téléphone idéal : pas de constructeur, pas d'opérateur, pas de
vrais capteurs, une batterie toujours pleine. Ce qui suit **reste à vérifier sur le
vrai téléphone**. C'est la liste de contrôle du parent, à dérouler après l'installation
(docs/10-INSTALLATION.md).

### Le jour de l'installation

- [ ] **Appairage** : le code de la console (10 caractères) est accepté ; la
      notification « Supervision parentale active » apparaît aussitôt.
- [ ] **Économie de batterie du constructeur** (Samsung, Xiaomi, Oppo, Huawei…) : dans
      Réglages → Batterie, mettre « Supervision familiale » en **« Non restreinte »** /
      « Ne pas optimiser », et l'autoriser à démarrer automatiquement. C'est la première
      cause d'arrêt silencieux sur un vrai téléphone ; l'émulateur n'a rien de tel.
- [ ] **Autorisations** accordées une à une dans « Mes données » : temps d'écran, écran
      de pause, localisation (« Toujours autoriser »), filtrage web. La console ne doit
      plus afficher « Une protection est désactivée ».
- [ ] **Paramètres restreints** (Android 13+) : pour une appli installée hors magasin,
      l'accès aux notifications (analyse de bien-être) exige « Autoriser les paramètres
      restreints » depuis la fiche de l'appli.

### Le lendemain

- [ ] La notification de supervision est **toujours là** après une nuit (téléphone en
      veille, écran éteint).
- [ ] Le temps d'écran de la veille est arrivé dans la console (la collecte horaire a
      survécu à la veille et au mode économie d'énergie).
- [ ] **Redémarrer le téléphone** : la notification revient-elle sans ouvrir l'appli ?
      (Sur Android 15, voir le défaut connu S13.)

### Ce qui dépend du matériel réel

- [ ] **Sonnerie** : téléphone en silencieux, envoyer « Faire sonner » depuis la
      console → il doit sonner **fort**. L'émulateur n'a pas de haut-parleur : l'essai
      vérifie qu'un son est lancé, pas qu'on l'entend.
- [ ] **Localisation réelle** : « Où es-tu ? » en intérieur et en extérieur ; précision
      affichée ; délai de réponse (le vrai GPS met parfois 30 secondes).
- [ ] **Zones** (maison, école) : entrer et sortir réellement d'une zone. Les zones
      dépendent des services Google et des capteurs ; sur émulateur elles sont souvent
      « non vérifiables ».
- [ ] **Vrai appel** pendant une pause : appeler le téléphone de l'enfant depuis un autre
      téléphone → l'écran d'appel n'est pas recouvert, on peut décrocher. **Ne jamais
      composer le 112 pour essayer** : vérifier seulement que le bouton « Appel
      d'urgence » ouvre le composeur avec le numéro déjà saisi, puis revenir en arrière.
- [ ] **Filtrage web sur le vrai réseau** : en Wi-Fi puis en 4G/5G, un site interdit ne
      s'ouvre pas, les sites habituels s'ouvrent. Certains opérateurs et certains
      navigateurs (« DNS privé », « DNS sécurisé ») contournent un filtre DNS : le
      désactiver dans les réglages si un site interdit s'ouvre quand même.
- [ ] **Batterie** : noter le niveau le soir pendant quelques jours ; une consommation
      anormale de « Supervision familiale » se voit dans Réglages → Batterie.
- [ ] **Batterie faible** : l'alerte « batterie presque vide » arrive dans la console.
- [ ] **Mode Renforcé** (téléphone dédié) : il ne s'installe que sur un téléphone remis à
      zéro, sans compte Google (docs/10-INSTALLATION.md).

### Ce que l'enfant doit pouvoir constater lui-même

- [ ] L'écran « Mes données » lui dit ce qui est partagé, et le bouton SOS est en haut.
- [ ] Quand une appli est en pause, l'écran explique pourquoi et propose de demander du
      temps, de revenir à l'accueil et d'appeler les urgences.
- [ ] S'il coupe les notifications de l'appli, plus rien n'est collecté et un bandeau
      lui explique comment rétablir la supervision — rien n'est caché.
