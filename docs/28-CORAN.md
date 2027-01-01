# 28 — Onglet « Coran » de l'application enfant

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

## Sources et droits

| Élément | Source | Conditions lues à la source (1er janvier 2027) |
|---|---|---|
| Texte et police Hafs v20 | Complexe du roi Fahd, par [QuranEnc.com](https://quranenc.com/en/home/api) | police et texte prévus l'un pour l'autre, proposés aux applications ; rien n'est modifié ; source citée dans l'écran |
| Noms, nombre d'ayas, lieu | [Tanzil.net](https://tanzil.net/docs/text_license) | CC BY 3.0 : source et lien |
| Noms français | [QuranEnc.com](https://quranenc.com/en/home/api) | source citée |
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
