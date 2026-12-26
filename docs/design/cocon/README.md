# Identité visuelle « Cocon » — console parent

Direction retenue (A · Cocon) : chaleureuse, rassurante et raffinée. C'est une évolution
de l'identité crème/corail d'origine, en plus élégant.

Les deux maquettes de ce dossier servent de **référence de conception** à la refonte
de la console (`apps/parent-web`) :

| Fichier | Écran |
|---|---|
| `vue-ensemble.dc.html` | Vue d'ensemble : coquille commune, tuiles, histogramme 7 jours, anneau par catégorie, top des applications, carte de transparence |
| `famille.dc.html` | Famille : ajout d'un enfant, fiche enfant, code d'appairage, journal d'audit |

Ce sont des maquettes HTML à styles en ligne, au format d'un outil de conception
(balise `<x-dc>`, trou `{{accent}}`). Elles **ne s'ouvrent pas telles quelles**
dans un navigateur, mais se lisent comme du HTML : valeurs de couleurs, tailles,
espacements, rayons, ombres et structure. **Elles ne sont jamais embarquées dans
l'application.**

Les noms, l'e-mail et les chiffres qui y figurent sont **100 % fictifs** (famille
« DURAND », enfant « Léa », `parent@exemple.fr`). N'y mettez jamais de données
réelles : le dépôt est public. Les maquettes ne chargent aucune police en ligne ;
l'application, elle, embarque Fraunces et Figtree en local (`apps/parent-web/src/fonts.css`).

## Ce qui fait foi

Les maquettes fixent l'**intention visuelle** ; elles ne sont pas mises à jour à
chaque itération. En cas d'écart, l'application fait foi :

- **textes** : le catalogue `apps/parent-web/src/i18n/locales/fr.ts`. En
  particulier, la liste « Vous voyez / Vous ne voyez jamais » de la carte de
  transparence (`views.overview.transparency.*`) est celle qui s'affiche
  réellement — à aligner avec ce que l'enfant lit dans « Mes données » (app
  enfant, PR #24) — la liste écrite
  dans `vue-ensemble.dc.html` n'est qu'une illustration antérieure ;
- **en-tête** (LOT 31) : les boutons du haut — menu, « Actualiser », clair/sombre,
  notifications, « Déconnexion » — forment un bandeau **fixe**, sur toutes les pages, et
  sur **une seule ligne** (boutons de 40 px ; sur téléphone, « Actualiser » et
  « Déconnexion » ont leur nom sous l'icône et la date est courte). L'alerte SOS,
  puis les messages, se collent dessous. Une seule exception : pendant un SOS, sur un
  écran minuscule (texte très grossi), le bandeau défile pour laisser la place à
  l'alerte et à la fiche du SOS. **Sur ordinateur** (fenêtre de 1024 px et plus), le bandeau
  porte aussi, sur toutes les pages, le nom de la famille et le choix de l'enfant (à la
  hauteur de « Déconnexion », la date dessous) et la ligne du prochain relevé, juste sous
  « Actualiser », et le nom de la page avec la date juste sous la famille. Sur téléphone et tablette, le nom de la page est fixe lui aussi : sous les boutons (téléphone debout), entre le menu et « Actualiser » sinon. Ailleurs, la famille, l'enfant et cette ligne
  défilent avec la page. Cette ligne est toujours haute de deux lignes : son texte change
  sans déplacer la page. Le numéro de version se lit sous « Console parent » sur
  ordinateur, en tête de la ligne de date sur téléphone et tablette. En haut, à côté de la
  date, rien d'autre (ni profil ni tranche d'âge). Décisions du parent du 25/12/2026 ;
- **jetons** (couleurs, rayons, ombres, polices) : `apps/parent-web/src/themes/cocon.css` (jetons communs dans `src/styles.css`).
- **mise en page** : la carte de transparence occupe toute la largeur, sous les
  rangées de graphiques, et ne montre que son titre ; un appui dessus ouvre la
  liste complète dans une fenêtre qui défile, en deux colonnes (une seule sous
  760 px). Décision du parent du 25/12/2026 (LOT 33).

## Jetons (résumé)

- **Couleurs (clair)**
  - fond ivoire `#FAF6EF`, surface des cartes `#FFFDF9`
  - bordure `#ECE2D3` (contrôles `#E2D6C4`, champs de saisie `#9C8B7E`)
  - encre aubergine `#2A1B2D`, texte secondaire `#6E5F69`
- **Barre latérale** : prune `#2A1B2D`, liens `#E8DEE5`, titres de section `#A9949F`, pied `#BFAFC0`.
- **Accent** corail profond `#B5472F` (5,4:1 avec du blanc). En sombre, le rouge
  de danger est volontairement plus froid (`#F26D6D`) pour ne pas se confondre
  avec l'accent.
  - teinte claire de l'accent `#F6E3DC`
  - survol des liens `#8E3522`
- **Couleurs secondaires**
  - sable `#F1E6D5` / `#E4D3BA` / `#D9B47A`
  - prune `#4A2F4E`
  - sauge `#7FA486`
  - états positifs : `#2B5236` sur `#E9F0E6`
  - mentions « ne voit jamais » en brique `#7A3524`
- **Typographie**
  - Fraunces : titres, h1 34 px/500, titres de cartes 18 px/600, grands chiffres 32 px, nom de famille ;
  - Figtree : texte 15 px, légendes 12–13 px, code d'appairage 40 px en chiffres tabulaires.
- **Formes**
  - rayons 12 px (contrôles) à 18 px (cartes et barre latérale) ;
  - ombres très douces sur deux couches ;
  - aucun dégradé, aucune bordure gauche colorée ;
  - cibles d'au moins 44 px.
