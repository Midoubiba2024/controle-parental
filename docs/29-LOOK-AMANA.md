# Nouveau look « أمانة / Amana »

Décidé par le parent le 1er janvier 2027, sur les maquettes de [`maquettes/look-amana/`](maquettes/look-amana/)
(données fictives) et le logo de [`maquettes/logo-amana/`](maquettes/logo-amana/). Les maquettes montrent
l'intention ; les règles de `CLAUDE.md` et de `docs/19` passent toujours avant elles.

Le [look principal Amana](maquettes/look-amana/3-look-principal.md) s’affiche au premier lancement.
Sa [maquette](maquettes/look-amana/3-look-principal.png) et son tableau de couleurs remplacent
les indications des deux premières images en cas de différence.

## Lot Za — identité et apparence (application enfant, sans serveur)

1. **Nom.** `app_name` = « أمانة Amana » sur une ligne (sous l'icône, à vérifier non coupé). À l'ouverture,
   dans l'en-tête et dans « Appareil » : le logo arabe en grand, « Amana » plus petit. La supervision reste
   dite clairement : « Amana, supervision familiale » dans les notifications, le filtre (VPN), les
   textes d'administration et « Mes données ». L'identifiant `fr.coconfamilial.enfant` et le nom des
   paquets Kotlin ne changent pas. Mot arabe isolé (bidi), lu « Amana » par le lecteur d'écran.
   Suivre le nom partout où un essai ou un outil le lit : `e2e/telephone-virtuel`, `outils/mode-renforce`
   (et le ZIP de la console), `fr.ts`.
2. **Icône et démarrage.** Lettres du logo choisi sur fond crème (sombre : lettres crème sur bleu nuit),
   icône adaptative dans sa zone sûre, version monochrome. Les notifications gardent une icône lisible à 24 dp.
3. **Ciel de l'accueil selon l'heure** : matin rose, journée bleue, coucher de soleil, nuit étoilée à l'approche du coucher
   réglé par le parent (21 h à défaut). Il bouge un peu quand on incline le téléphone : capteur sans
   autorisation, écouté seulement quand l'accueil est affiché, mouvement amorti de 6 dp au plus, coupé si les
   animations du système sont coupées ou en économie d'énergie.
4. **Fleur du temps restant** dans un fin anneau, avec le temps écrit dessous. Pour les jeunes enfants,
   une fleur ronde à six pétales se referme doucement. Pour les autres profils, une rosace dorée éclaire
   un pétale par douzième du temps restant. La fleur ne fane jamais. Elle reste absente sans limite
   ou quand le temps restant est inconnu.
5. **« Mon style »** (ouvert en touchant l'image de l'accueil, et dans « Appareil ») : image dessinée au
   choix, cinq palettes (Amana, Princesse, Océan, Forêt, Nuit étoilée), taille du texte. Gardé sur le téléphone.
   La photo viendra avec le serveur (lot Zd) : ne pas montrer de bouton qui ne marche pas.
6. **Deux styles selon l'âge**, même univers : jeune enfant, formes rondes, dessins doux, gros boutons ;
   préado et ado, traits fins, couleurs plus sobres, moins d'illustrations. Profil inconnu : style préado.
7. **Motifs géométriques** discrets inspirés des zelliges, dans les fonds seulement, jamais sous un texte
   ni dans la page de lecture du Coran (qui reste nue).
8. **Date et heure** sur l'accueil et sur chaque message, chaque demande et chaque entrée du journal.
9. **Texte à corriger** : `coran_private` dit que l'écoute reste sur le téléphone. En réalité EveryAyah.com
   reçoit l'aya demandée et l'adresse Internet à la première écoute, sans aucun nom. Le dire simplement.
10. **Cartes de l’accueil.** Le message des parents précède « Mon Coran ». Cette carte rouvre la
    dernière aya lue sur ce téléphone ou propose de choisir une sourate lors de la première lecture.
    Aucun score, aucun envoi.

## Lot Zb — des règles plus claires et plus douces (application enfant, sans serveur)

- **« Est-ce que je peux jouer maintenant ? »** : toucher une application montre si elle est permise, pour
  combien de temps, sinon pourquoi et à quelle heure elle revient. Réponse calculée par le moteur de règles
  existant, jamais par un second calcul. La même raison et la même heure s'affichent sur l'écran de pause.
- **Écouter mes règles** : haut-parleur sur chaque règle (voix du téléphone, comme pour les messages).
- **Fin du temps en douceur** : aux avertissements existants s'ajoute un affichage calme, sans clignotement.
- **« J'ai fini »** : l'enfant s'arrête de lui-même. Fierté seulement : ni temps, ni points, ni classement.

## Lot Zc — la vraie messagerie (application enfant, puis serveur)

Bulles groupées, séparateurs de jour, réponses rapides, recherche, lecteur vocal, grands émojis, bouton
« + » (sélecteurs et appareil photo du SYSTÈME), état de l'envoi (enveloppe en attente, avion une fois parti).
Réactions et réponse à un message précis des deux côtés : migration, avec le lot Zd.

## Lot Zd — serveur et application parent

Photo de profil partagée (stockage privé, position effacée), carreau zellige de chaque enfant réuni en frise,
couleurs de l'enfant dans la conversation, accueil du parent « Tout va bien » ou « N choses à regarder » et
les enfants côte à côte.

## Ce qui ne change pas

- **Décision du 1er janvier 2027** — SOS et 112 dans une barre fixe sur l’accueil seulement.
  La page défile au-dessus. Les deux boutons rouges restent entiers et immobiles dans chaque
  palette, même à 200 %, sur 320 dp et en paysage. Ils mesurent au moins 60 dp de haut.
  Au moins 12 dp vides les séparent des onglets. L’état et les compléments du SOS restent en haut
  de la page, qui remonte après l’appui. Voir [la règle détaillée](maquettes/look-amana/3-look-principal.md).
- Dès la réponse du parent, « Aide en route » reste en haut de tous les onglets jusqu’à la
  clôture. Le bandeau vert garde son titre et sa coche même si la phrase ne tient pas.
  Le lecteur d’écran annonce le message complet. Une seule vibration de notification par SOS,
  sans son supplémentaire, selon les réglages du téléphone.
- Supervision toujours visible et nommée comme telle. Aucune autorisation ajoutée. Aucun texte en dur.
- Contrastes AA pour CHAQUE palette, chaque ciel et chaque âge (`PaletteContrastTest` étendu).
- Aucun essai retiré, ignoré ni affaibli ; les captures Roborazzi couvrent chaque palette, chaque âge,
  clair et sombre, 100 et 200 %, ainsi que les quatre ciels.
