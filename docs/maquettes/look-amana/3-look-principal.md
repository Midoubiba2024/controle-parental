# Look principal « Amana »

Choisi par le parent le 1er janvier 2027 : [`3-look-principal.png`](3-look-principal.png) (données fictives).
C'est le look **au premier lancement**. Princesse, Océan, Forêt et Nuit étoilée restent au choix dans
« Mon style » et gardent la même mise en page. En cas de différence avec les images 1 et 2, celle-ci l'emporte ;
les règles de `CLAUDE.md` et de `docs/19` passent avant toutes les images.

## Couleurs (contrastes AA calculés, 5,0 au moins en clair et 5,6 en sombre)

| Rôle | Clair | Sombre |
|---|---|---|
| Fond / carte | `#FBF3E6` / `#FFFAF0` | `#14222A` / `#1E323C` |
| Texte / texte secondaire | `#22343E` / `#4C5B63` | `#FBF3E6` / `#D8CDBB` |
| Marque / texte dessus | `#2D4956` / `#FFFFFF` | `#F0C78E` / `#2A1B05` |
| Marque foncée / douce | `#22343E` / `#F0D6B0` | `#F7E0BD` / `#3B4A50` |
| Message : fond / titre | `#FBEEDC` / `#22343E` | `#263B45` / `#F7E0BD` |
| Neutre : fond / texte | `#F3EADB` / `#3A4A53` | `#2A3E48` / `#F0E6D6` |
| Bordure décorative | `#E5D3B8` | `#3F5662` |
| Carte bleu nuit / texte | `#2D4956` / `#FFFFFF` | `#35535F` / `#FFFFFF` |
| Carte terre cuite / texte | `#A54D35` / `#FFFFFF` | `#A54D35` / `#FFFFFF` |
| Bouton doré / texte | `#F3CD84` / `#4A2F06` | `#F3CD84` / `#4A2F06` |

Le doré du logo `#CF9C66` sert aux filets et aux pastilles, jamais à un texte sur fond clair. Les rouges de SOS
et du 112, ainsi que les couleurs d'état, ne changent dans aucune palette.

## Accueil

- **Ciel**, derrière l'en-tête et la fleur, fondu dans le fond crème : matin rose ; journée bleu clair avec
  soleil, nuages et deux oiseaux ; fin de journée en coucher de soleil (bleu nuit, terre cuite, doré) ; nuit
  étoilée à l'approche du coucher réglé par le parent. En thème sombre, mêmes ciels assombris. Contraste mesuré
  à l'endroit réel de chaque texte, sinon le texte repose sur une carte.
- **Grande fleur au centre, dans un fin anneau**, avec le temps écrit dessous.
  - 6 ans : fleur ronde à six pétales, tige et deux feuilles ; les pétales se referment doucement.
  - 12 ans : rosace dorée de douze pétales, un pétale éclairé par douzième du temps restant.
  - Jamais fanée ni triste. Rien sans limite, rien si le temps est inconnu, comme l'anneau actuel.
- **Cartes** : message des parents (bleu nuit) ; « Mon Coran », qui rouvre la dernière aya lue, ou propose de
  choisir une sourate. Cette carte ne montre aucun score et n'envoie rien.
- **12 ans** : angles de 15 dp au lieu de 20, traits fins, carte du Coran claire à filet terre cuite, bouton clair.
- **Zelliges** : étoile à huit branches au trait, au bord droit du bandeau de supervision et de quelques
  cartes, en fondu, jamais sous un texte.

## SOS et 112 en bas (demande du parent du 1er janvier 2027)

Les deux boutons quittent le haut de la page pour une barre **fixe, juste au-dessus des onglets**, sur
l'accueil seulement (la barre répétée sur toutes les pages a été retirée à sa demande le 25 décembre).

- Toujours visibles en entier sur l'accueil : à l'ouverture, page défilée, pendant l'envoi, après un échec. La
  page se termine au-dessus de la barre, rien n'est caché dessous.
- SOS plus large, 112 à côté, même hauteur (60 dp au moins). « SOS » et « 112 » en grand, l'explication à côté.
  Texte agrandi : explication sous le grand mot, toujours entière. Téléphone couché : une seule ligne.
- Un appui suffit toujours : ni confirmation ni attente. Contre un appui par erreur, 12 dp vides au moins
  entre la barre et les onglets, et rien à toucher dans cet espace.
- Pendant l'envoi, « Envoi… » prend la place de « SOS » sans rien déplacer. L'état du SOS, l'échec et les
  messages à ajouter s'affichent en haut de la page, qui y remonte toute seule.

## Ce qui reste vrai

SOS et 112 : deux boutons séparés, rouges, jamais animés ni recouverts, même à 200 % et sur 320 dp (section
« SOS et 112 en bas »). « Supervision active, visible par toi » reste toujours visible. Les cinq onglets restent.
Le logo est celui de `docs/maquettes/logo-amana/`, sans le redessiner. Aucune image extérieure : tout est
dessiné dans l'application. Léger : aucune animation continue, rien quand l'accueil n'est pas affiché.
