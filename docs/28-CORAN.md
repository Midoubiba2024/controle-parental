# 28 — Onglet « Mon Coran » de l'application enfant

Demande du parent (31/12/2026, ordre confirmé le 1er janvier 2027) : lire, écouter, réciter et
comprendre le Coran dans l'application enfant, à tout moment.

## Étapes

| Étape | Contenu | Micro |
|---|---|---|
| **C1** (ce lot) | lecture du Coran entier, écoute, pause pour répéter, sens des mots | non |
| C2 | essai d'écoute de la récitation sur un vrai téléphone, mesuré avec les enfants | oui, à approuver |
| C3 | correction : le passage fautif est relu par le récitateur, puis répété ; texte caché | oui |
| C4 | temps de bonus, sourate de la semaine, bilan pour le parent, blocage possible par le parent | oui |
| C5 | reconnaissance de la voix de l'enfant | oui |

**Aucune étape avec micro ne commence** sans la mise à jour de `CLAUDE.md` (règle 1), de
`docs/02-CONFORMITE.md`, des textes légaux et de `autorisations-attendues.txt`, dans une revue à part.

## Ce que fait C1

- **Toujours accessible.** L'écran de pause ne recouvre jamais notre application ; il propose en
  plus « Lire le Coran ». L'appel d'urgence (112) reste le premier bouton, hors de la zone qui défile.
- **Lire** : les 114 sourates, dans l'ordre du livre ou les petites d'abord ; reprise à la
  dernière aya ; taille du texte par A− et A+, ou par zoom à deux doigts (le texte passe à la ligne,
  rien ne sort de l'écran et aucun mot n'est jamais coupé). Tout le texte est dans l'application : lisible sans Internet.
- **Écouter** : une aya, plusieurs, ou la sourate. « Pause pour répéter » laisse, après chaque
  aya, un silence un peu plus long qu'elle. Le son s'arrête quand on quitte l'onglet, à un appel,
  à une sonnerie.
- **Comprendre** : le sens des mots de l'aya choisie, en arabe, tel qu'il est écrit dans le livre cité.
- **Rien n'est envoyé aux parents ni à nos serveurs** : ni ce qui est lu, ni ce qui est écouté.
  L'écoute demande le son à EveryAyah.com, qui voit l'adresse Internet du téléphone et l'aya
  demandée, comme tout site, sans aucun nom ni identifiant.

« Appareil » (autorisations) quitte la barre du bas et s'ouvre par la roue en haut de chaque page :
à six onglets, les libellés ne seraient plus lisibles sur un petit téléphone.

## Exactitude du texte

`outils/coran/preparer.py` télécharge les sources et fabrique les fichiers de
`apps/child-android/app/src/main/assets/coran/`. Le texte est le fichier officiel, **à l'octet
près**. Le script le compare, lettre par lettre, à l'édition indépendante de Tanzil sur les
6 236 ayas, et s'arrête au moindre écart. `CoranLibraryTest` vérifie à chaque construction
l'empreinte du texte et de la police, et qu'aucune aya ne manque ni ne change de place.

Chaque son est comparé à l'empreinte publiée par EveryAyah avant d'être joué : un fichier coupé ou
modifié n'est ni récité ni gardé.

## Mon Coran — relecture du 2 janvier 2027

Le texte Hafs reste intact. [Le générateur](../outils/coran/tajwid.py) place dans un fichier
séparé la page et les plages de couleurs. Pour chaque aya il vérifie la référence, isole la
basmala initiale de Tanzil puis compare **dans l’ordre** les lettres, espaces et signes avec
une liste fermée de correspondances de codage. Chaque unité conserve son indice d’origine.
Aucun décalage deviné. Les plages englobent la lettre et ses signes. En cas de chevauchement,
la dernière couleur est visible et le toucher donne les deux règles.

- **6 204 / 6 236 alignées (99,49 %)** sur le [Tanzil de 2017 utilisé par cpfair](https://github.com/cpfair/quran-tajweed/files/7281388/quran-uthmani.txt).
  Ce texte sert au contrôle uniquement.
- Recoupe avec [Quran.com](https://api.quran.com/api/v4/quran/verses/uthmani_tajweed) sur la suite
  des règles par aya, sans réutiliser son texte ni ses positions. Ce contrôle ne certifie pas
  chaque position et l’indépendance des deux jeux d’annotations est inconnue.
- **6 173 ayas colorées par la couche source** (5 953 complètes et 220 partielles).
  [Le bilan détaillé](28-AYAS-SANS-COULEUR.md) distingue les **220 ayas incertaines** (188
  désaccords partiels entre cpfair et Quran.com, 32 alignements partiels entre Tanzil 2017 et
  Hafs) des **63 ayas « aucune règle »** (aucune annotation dans les deux sources). Sur les 220
  ayas incertaines, l’aya n’est plus retirée en entier : seules les règles où les deux sources
  concordent mot à mot sur des mots alignés à l’identique sont colorées (**3 018 règles retenues** :
  2 746 sur les 188 désaccords et 272 sur les 32 alignements partiels ; **420 règles incertaines**
  restent sans couleur). Le jeu cpfair, désormais non maintenu, ne marque pas les allongements
  naturels portés par `ا و ي`.
- **Allongements naturels (`ا و ي`) — couche séparée, calculée** ([`madd_naturel.py`](../outils/coran/madd_naturel.py)) :
  calculée directement sur le texte Hafs officiel (jamais modifié) par la règle classique
  (lettre `ا`, `و` ou `ي` sans signe autre qu’une pause facultative, précédée respectivement de
  fatha, damma ou kasra sans tanwin), et stockée à part (`N<début>:<fin>`) dans `hafs-reperes.txt`.
  Exceptions exclues et testées ([`test_madd_naturel.py`](../outils/coran/test_madd_naturel.py)) :
  lettre portant un signe (`35 109` : voyelle, chadda, soukoun `ۡ`, madda `ٓ`, `اْ` muet après `و`
  du pluriel, zéro droit `۠` de `أَنَا۠` et des sept alifs, alif suscrit `ٰ`, sakta `ۜ`…), fin d’aya
  en madd 2/4/6 (`4 477`, dont `4 454 / 4 454` concordances exactes avec `madd_246` de cpfair sur
  les ayas alignées), `ا` du tanwin et d’iqlab `َۢا` (`3 059`), chute devant `ٱ` hamzat al-wasl
  (`2 101`, y compris `واْ ٱ`), voyelle précédente différente (`25`), début de mot (`14`), arrêt
  obligatoire `ۘ` (`2` : 6:36 et 29:26), ainsi que hamza ou soukoun/chadda suivants.
  **Recoupement avec cpfair** : `27 016` allongements naturels retenus (dont `1 555` madd badal
  à 2 temps en Hafs et `412` devant une pause facultative `ۖ ۗ ۚ ۛ`), **0 chevauchement** avec la
  couche source sur les 6 204 ayas entièrement alignées ni sur les mots alignés des 32 autres ; en
  cas de doute ou de chevauchement, aucune couleur n’est posée. Pour les **32 ayas à l’alignement
  global refusé**, les mots qui diffèrent entre Tanzil 2017 et Hafs n’ont pas pu être recoupés avec
  cpfair pour cette couche ; un essai fixe ce nombre (32) et vérifie qu’aucun repère `N` n’y tombe
  sur une lettre portant un signe. Parmi les 63 ayas « aucune règle », 46 reçoivent des
  allongements naturels calculés et 17 n’ont aucune couleur. L’interrupteur « Allongements
  naturels » dans la légende (allumé par défaut, local au téléphone) active ou coupe cette couche
  indépendamment.
- **Mode de lecture local au téléphone** : « Défiler » (par défaut, une portion de page par élément
  de liste) ou « Comme un livre » (pages de Médine tournées de gauche à droite, effet léger coupé
  automatiquement si le système réduit les animations, défilement vertical dans la page en cas de
  zoom, conservation de la page lue au changement de mode, proposition de la sourate précédente /
  suivante aux extrémités sans chargement automatique). Le lien vers la sourate précédente
  est sous le texte et ouvre sa dernière page. Chaque page montre la partie de la sourate ouverte.
  Dès 840 dp, le livre et la lecture en grand montrent deux pages de la sourate, la première à
  droite, avec défilement vertical indépendant. « Sortir » et le 112 restent fixés en haut en
  grand. Le 112 ouvre le composeur sans appel automatique et sans autorisation supplémentaire.
- L’appui long puis le glissement étend la sélection dans la sourate, avec deux poignées et
  défilement au bord. Dans le livre, le glissement vertical reste dans la page. « Jusqu’à l’aya »
  permet aussi d’étendre le choix. Les indices des mots excluent les numéros et ornements.
- Le compteur, éteint par défaut, additionne le temps dans le lecteur au premier plan, écran
  allumé. Le total seul reste dans les préférences privées du téléphone, sans envoi.
  Le compteur est en pause dans la liste et dans la légende.

### Recoupe et rendu

Les 9 028 balises `madda_normal` de [Quran.com](https://api.quran.com/api/v4/quran/verses/uthmani_tajweed)
portent sur de petites lettres ou variantes graphiques (5 632 `ٰ`, 1 503 `ٲ`, 1 066 `ۥ`,
793 `ۦ`, 34 `ۧ`). La couche commune retient 8 921 repères de cette classe. Aucune balise
ne vise directement un ا و ي plein. Les 27 016 ajouts sont donc calculés, sans confirmation
individuelle par cette API. Voir [Diyanet, p. 102](https://yayin.diyanet.gov.tr/File/Download?id=526&path=kuran_ogreniyorum_elif_ba_ingilizce.pdf)
et [les conditions de la liaison](https://noureddinacademy.com/natural-madd-rules/).

Les 32 écarts de graphie sont répartis ainsi (les mots divergents sont exclus du transfert) :

- Trait de prosternation ۤ en 7:206, 13:15, 16:49, 17:107, 19:58, 22:18, 22:77, 25:60,
  27:25, 32:15, 38:24, 41:37, 53:62, 84:21 et 96:19.
- Petit sīn ۜ en 18:1, 36:52, 69:28, 75:27, 83:14, position différente en 52:37.
- Espaces de بعد ما en 2:181, 8:6 et 13:37, de لوما en 15:7, de مالي en 27:20 et 36:22.
- Hamza en 2:72, signe ۫ ou ۬ en 12:11, yā en 12:39 et 12:41, petit wāw et madda en 17:7.

Après comparaison avec le [mushaf de Dar Al-Maarifah](https://www.salaf-as-salih.nl/koran/tajweed),
le thème reprend les dix couleurs de la maquette 2c validée (jour et nuit). « Tous les détails » et le toucher distinguent les
18 règles, même si deux partagent une teinte. Un seul pinceau par paragraphe aligné à droite.
HarfBuzz désactive `calt` sur les 172 mots où un dessin franchirait une limite de couleur,
y compris pour la couche calculée. Les mêmes mots conservent cette forme sans les couleurs.

Avec `uharfbuzz==0.57.0`, relancer `python -B outils/coran/tajwid.py` pour reproduire les repères et le rapport.
Le script vérifie les empreintes des quatre sources et du CSV. Les couleurs, activées par
défaut, se coupent dans « Tajwid ». Le choix reste sur le téléphone.

## Sources et droits

| Élément | Source | Conditions lues à la source (1er janvier 2027) |
|---|---|---|
| Texte et police Hafs v20 | Complexe du roi Fahd, par [QuranEnc.com](https://quranenc.com/en/home/api) | police et texte prévus l'un pour l'autre, proposés aux applications ; rien n'est modifié ; source citée dans l'écran |
| Noms, transcription simplifiée, nombre d’ayas, lieu et 604 pages de Médine | [Tanzil Project](https://tanzil.net/docs/quran_metadata), [XML v1.0](https://tanzil.net/res/text/metadata/quran-data.xml) | CC BY selon le XML, source et adaptation citées |
| Tajwid Hafs | [cpfair, annotations JSON](https://github.com/cpfair/quran-tajweed/tree/496f71cd191da00fa2a37ded79dbbddb033bb0ad#using-the-tajweed-json-file) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), attribution, positions adaptées à Hafs, 18 règles, écarts exclus |
| Sens des mots | « السراج في بيان غريب القرآن », Muhammad Al-Khudayri, par [Quranpedia.net](https://quranpedia.net), version 2026-12-26 | gratuit dans les applications ; republier les données exige de citer Quranpedia.net, avec le lien et la version |
| Récitation | Mahmoud Khalil Al-Husary, murattal, 64 kbit/s, [EveryAyah.com](https://everyayah.com) | selon [QUL](https://qul.tarteel.ai/resources/recitation/mahmoud-khalil-al-husary-murattal?tab=licence) : écoute personnelle permise, **vente interdite**, copie sur un autre serveur à demander |

Conséquences : les sons ne sont **ni dans le dépôt, ni dans l'APK, ni sur notre serveur** ; chaque
téléphone les prend chez EveryAyah à la première écoute. L'application reste **gratuite**.

Doute restant : le livre du sens des mots est un ouvrage contemporain (2008). Quranpedia autorise
son usage dans les applications, mais rappelle que les droits d'auteur restent à l'auteur et à
l'éditeur. À vérifier auprès d'eux avant une diffusion plus large que la famille.

## Ajouter une lecture (Warsh…) ou un récitateur

`CoranEdition` regroupe le texte, le sens, l'adresse des sons et leurs empreintes. Une édition de
plus = des fichiers et une ligne ; les écrans et les réglages de l'enfant ne changent pas. Une
autre lecture peut découper les ayas autrement : elle aura aussi son propre `sourates.txt`.
Aucun choix n'est affiché tant qu'il n'y en a qu'un.
