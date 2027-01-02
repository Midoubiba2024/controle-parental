# Propositions de design — Amana (application parent et application enfant)

Toutes les données affichées sont **100 % fictives** (famille DURAND, Léa 6 ans, Inès 9 ans, Hugo 12 ans, `parent@exemple.fr`, samedi 2 janvier 2027).
Toutes les polices (`Figtree`, `Fraunces`, `Nunito`, police Hafs du Complexe du roi Fahd) et icônes sont sous licence libre et embarquées dans des maquettes HTML autonomes.

- **Avis de designer sur tous les écrans** (parent, Coran, bonus Coran, Ma voix, messagerie enfant + CI PR #112) : [`AVIS-DESIGN.md`](AVIS-DESIGN.md)

## 2e. Accueil court sur « Tous » (décision validée)

Ce qui demande l'attention (SOS en cours toujours tout en haut), une carte par enfant (couleur et dessin de `childIdentity.ts`), carte « Qui est où » ; un enfant choisi ouvre son détail complet. Sur téléphone, date et heure visibles en haut, hors du menu :

- Ordinateur (1440 px, clair et sombre) :
  [`accueil-court-ordinateur-clair.png`](2e-accueil-court/accueil-court-ordinateur-clair.png) ([HTML](2e-accueil-court/accueil-court-ordinateur-clair.html)) ·
  [`accueil-court-ordinateur-sombre.png`](2e-accueil-court/accueil-court-ordinateur-sombre.png) ([HTML](2e-accueil-court/accueil-court-ordinateur-sombre.html))
- Téléphone (390 px, clair et sombre) :
  [`accueil-court-telephone-clair.png`](2e-accueil-court/accueil-court-telephone-clair.png) ([HTML](2e-accueil-court/accueil-court-telephone-clair.html)) ·
  [`accueil-court-telephone-sombre.png`](2e-accueil-court/accueil-court-telephone-sombre.png) ([HTML](2e-accueil-court/accueil-court-telephone-sombre.html))

## 2a. « Famille & appareils », à refaire

**★ Version mélangée choisie par le parent** (style A par enfant sur ordinateur, petites cartes du style B par appareil sur téléphone, appareil à vérifier en premier, 3 enfants, samedi 2 janvier 2027, vrais noms d'onglets et mots simples) :

- Ordinateur (1440 px) : [`version-choisie-ordinateur.png`](2a-famille-appareils/version-choisie-ordinateur.png) ([HTML](2a-famille-appareils/version-choisie-ordinateur.html))
- Téléphone (390 px) : [`version-choisie-telephone.png`](2a-famille-appareils/version-choisie-telephone.png) ([HTML](2a-famille-appareils/version-choisie-telephone.html))

Les deux pistes initiales (textes corrigés) :

- **Direction A — Fiches par enfant et cartes d'état (★ ma préférence)** :
  [`direction-A-ordinateur.png`](2a-famille-appareils/direction-A-ordinateur.png) ([HTML](2a-famille-appareils/direction-A-ordinateur.html)) ·
  [`direction-A-telephone.png`](2a-famille-appareils/direction-A-telephone.png) ([HTML](2a-famille-appareils/direction-A-telephone.html))
- **Direction B — Tour de contrôle par onglets et tableau de parc** :
  [`direction-B-ordinateur.png`](2a-famille-appareils/direction-B-ordinateur.png) ([HTML](2a-famille-appareils/direction-B-ordinateur.html)) ·
  [`direction-B-telephone.png`](2a-famille-appareils/direction-B-telephone.png) ([HTML](2a-famille-appareils/direction-B-telephone.html))

**Ma préférence : Direction A.** Un parent pressé pense d'abord à son enfant (« comment va le téléphone de Léa ? ») : le bandeau de santé en haut signale immédiatement l'unique appareil à vérifier, chaque enfant regroupe ses téléphones avec 3 tuiles scannables (batterie, version Amana, filtre/relevés), et les réglages rares (journal d'audit, code d'invitation) restent repliés sans masquer les adultes dans un autre onglet.

## 2b. Couleur, image et photo par enfant (application parent + enfant 6 et 12 ans)

**★ Version fusionnée recommandée** (regroupe le meilleur de A et de B, pour 3 enfants : Léa 6 ans, Inès 9 ans, Hugo 12 ans ; photo toujours choisie ou prise par l'enfant ou le parent avec les outils du téléphone, jamais automatiquement) :

- Application parent — `Famille & appareils` (où vit la photo et son recadrage) :
  [`recommandee-parent-famille-ordinateur.png`](2b-identite-photo-enfant/recommandee-parent-famille-ordinateur.png) ([HTML](2b-identite-photo-enfant/recommandee-parent-famille-ordinateur.html)) ·
  [`recommandee-parent-famille-telephone.png`](2b-identite-photo-enfant/recommandee-parent-famille-telephone.png) ([HTML](2b-identite-photo-enfant/recommandee-parent-famille-telephone.html))
- Application parent — `Accueil` (bouton « Tous », 3 enfants, Alertes et carte avec anneaux) et bandeau `Règles & pauses` :
  [`recommandee-parent-vues-ordinateur.png`](2b-identite-photo-enfant/recommandee-parent-vues-ordinateur.png) ([HTML](2b-identite-photo-enfant/recommandee-parent-vues-ordinateur.html)) ·
  [`recommandee-parent-accueil-telephone.png`](2b-identite-photo-enfant/recommandee-parent-accueil-telephone.png) ([HTML](2b-identite-photo-enfant/recommandee-parent-accueil-telephone.html))
- Application enfant (6 ans et 12 ans — `Mon style`, recadrage au doigt, aperçu « Chez Papa et Maman ») :
  [`recommandee-enfant-6-et-12-ans.png`](2b-identite-photo-enfant/recommandee-enfant-6-et-12-ans.png) ([HTML](2b-identite-photo-enfant/recommandee-enfant-6-et-12-ans.html))

*(Note : les onglets de l'application enfant suivent l'ordre réel affiché par `ChildApp.kt` + `strings.xml` + `strings_messages.xml` : Accueil, Échanges, Coran, Mes données, Règles ; le menu parent suit exactement `Dashboard.tsx` et `fr.ts`.)*

**Contraste WCAG AA vérifié (≥ 4,5:1) sur les 5 thèmes, en clair et en sombre** (le prénom reste toujours écrit à côté de la couleur) :

| Thème | Clair (bouton / pastille / bandeau) | Sombre (bouton / pastille / bandeau) |
|---|---|---|
| **Amana** | 9,5:1 / 9,2:1 / 11,5:1 | 10,5:1 / 9,1:1 / 11,4:1 |
| **Princesse** | 6,7:1 / 7,9:1 / 8,6:1 | 9,9:1 / 9,5:1 / 12,2:1 |
| **Océan** | 6,4:1 / 7,9:1 / 8,6:1 | 10,5:1 / 9,3:1 / 12,4:1 |
| **Forêt** | 7,0:1 / 8,0:1 / 8,6:1 | 10,6:1 / 9,6:1 / 13,1:1 |
| **Nuit étoilée** | 11,4:1 / 10,9:1 / 12,1:1 | 10,0:1 / 9,5:1 / 13,0:1 |

**Les deux pistes initiales conservées à côté pour comparaison** :
- Direction A : [`direction-A-parent-ordinateur.png`](2b-identite-photo-enfant/direction-A-parent-ordinateur.png) · [`direction-A-parent-telephone.png`](2b-identite-photo-enfant/direction-A-parent-telephone.png) · [`direction-A-enfant-6-et-12-ans.png`](2b-identite-photo-enfant/direction-A-enfant-6-et-12-ans.png)
- Direction B : [`direction-B-parent-ordinateur.png`](2b-identite-photo-enfant/direction-B-parent-ordinateur.png) · [`direction-B-parent-telephone.png`](2b-identite-photo-enfant/direction-B-parent-telephone.png) · [`direction-B-enfant-6-et-12-ans.png`](2b-identite-photo-enfant/direction-B-enfant-6-et-12-ans.png)

## Partie 1. Contrôle du design de toute l'application parent (`apps/parent-web`)

- **Planches comparatives pour le parent (avant / après, lisibles sur téléphone)** :
  [`pour-le-parent-1.png`](1-audit-parent/pour-le-parent-1.png) ·
  [`pour-le-parent-2.png`](1-audit-parent/pour-le-parent-2.png) ·
  [`pour-le-parent-3.png`](1-audit-parent/pour-le-parent-3.png) ·
  [`pour-le-parent-4.png`](1-audit-parent/pour-le-parent-4.png)
- **Rapport détaillé des 12 recommandations avant / après** : [`1-audit-parent/AUDIT.md`](1-audit-parent/AUDIT.md)
- **Planches des 16 pages photographiées sur le build local** (Playwright + réseau simulé e2e) :
  [`planche-1440-clair.png`](1-audit-parent/captures/planche-1440-clair.png) ·
  [`planche-1440-sombre.png`](1-audit-parent/captures/planche-1440-sombre.png) ·
  [`planche-390-clair.png`](1-audit-parent/captures/planche-390-clair.png) ·
  [`planche-390-sombre.png`](1-audit-parent/captures/planche-390-sombre.png)

## 2c. Application enfant, « Mon Coran »

Digne, sobre et sans aucune décoration sur la page de lecture (pas de motif zellige autour des ayas). Le texte coranique, les noms phonétiques (`Al-Mulk`), les numéros de page du mushaf de Médine (`Page 562`, `Page 563`) et les repères de tajwid sont extraits directement des fichiers officiels de la branche `lot-coran/2-mon-coran` (`hafs-texte.csv`, `hafs-reperes.txt`, `sourates.txt`), jamais retapés ni modifiés, affichés avec la police officielle `coran_hafs.ttf` (Complexe du roi Fahd) et les encres exactes de `TajwidColors.kt`, alignés à droite sans espaces étirés :

- **Lecture « Comme un livre »** (n° 34 — couleurs du tajwid allumées par défaut, défilement dans la page 562 si elle dépasse l'écran du téléphone, changement de page du mushaf `Page 562` → `Page 563`, double page de droite à gauche sur tablette/ordinateur) :
  - Téléphone (clair et sombre) : [`comme-un-livre-telephone.png`](2c-mon-coran/comme-un-livre-telephone.png) ([HTML](2c-mon-coran/comme-un-livre-telephone.html)) · [`comme-un-livre-telephone-sombre.png`](2c-mon-coran/comme-un-livre-telephone-sombre.png) ([HTML](2c-mon-coran/comme-un-livre-telephone-sombre.html))
  - Téléphone (couleurs du tajwid éteintes) : [`comme-un-livre-sans-couleurs-telephone.png`](2c-mon-coran/comme-un-livre-sans-couleurs-telephone.png) ([HTML](2c-mon-coran/comme-un-livre-sans-couleurs-telephone.html))
  - Tablette / ordinateur (double page 562–563) : [`comme-un-livre-tablette-pc.png`](2c-mon-coran/comme-un-livre-tablette-pc.png) ([HTML](2c-mon-coran/comme-un-livre-tablette-pc.html))
- **« Coran en grand »** (n° 39 — plein écran nu, couleurs du tajwid actives, Page 562, bouton « Sortir » toujours visible) :
  - Téléphone (clair et sombre) : [`coran-en-grand-telephone.png`](2c-mon-coran/coran-en-grand-telephone.png) ([HTML](2c-mon-coran/coran-en-grand-telephone.html)) · [`coran-en-grand-telephone-sombre.png`](2c-mon-coran/coran-en-grand-telephone-sombre.png) ([HTML](2c-mon-coran/coran-en-grand-telephone-sombre.html))
  - Tablette / ordinateur : [`coran-en-grand-tablette-pc.png`](2c-mon-coran/coran-en-grand-tablette-pc.png) ([HTML](2c-mon-coran/coran-en-grand-tablette-pc.html))

## 2d. Notification du matin (n° 30) et exception pour un seul soir (n° 11)

Conçues pour 3 enfants (Léa 6 ans, Inès 9 ans, Hugo 12 ans), avec la règle couleur unifiée (action positive en bleu nuit, action secondaire neutre, rouge réservé au SOS et aux suppressions) et les vrais libellés de `Réglages › Alertes et notifications` et `Règles & pauses › Plannings` :

- **Notification du matin (n° 30)** — temps d'écran d'hier et prochaine règle du jour, heure au choix, mode discret sur écran verrouillé (n° 14) et aperçu sur téléphone :
  [`notification-matin-telephone.png`](2d-matin-et-exception/notification-matin-telephone.png) ([HTML](2d-matin-et-exception/notification-matin-telephone.html)) ·
  [`notification-matin-ordinateur.png`](2d-matin-et-exception/notification-matin-ordinateur.png) ([HTML](2d-matin-et-exception/notification-matin-ordinateur.html))
- **Exception pour un seul soir (n° 11)** — décale le coucher pour ce soir uniquement (un ou plusieurs enfants), sans modifier les plannings habituels, retour automatique le lendemain et carte transparente sur l'accueil de l'enfant :
  [`exception-soir-telephone.png`](2d-matin-et-exception/exception-soir-telephone.png) ([HTML](2d-matin-et-exception/exception-soir-telephone.html)) ·
  [`exception-soir-ordinateur.png`](2d-matin-et-exception/exception-soir-ordinateur.png) ([HTML](2d-matin-et-exception/exception-soir-ordinateur.html))

## 3a. Messagerie chiffrée de bout en bout (dessin pour décision)

Alignée sur les remarques de `docs/32-MESSAGERIE-CHIFFREE.md` (§1 et §9) et sur la vraie barre de saisie de l'application enfant (aucun bouton micro direct : l'enfant passe par `+` puis le dictaphone du téléphone). **Le SOS fonctionne séparément**, même sans clé de messagerie, et la **limite de la page web** est annoncée avant activation :

- **Première mise en route en 3 étapes** (avertissement complet avant activation, 12 mots **fictifs d'exemple** à recopier à la main sans bouton « Imprimer » ni copie automatique ni e-mail, vérification des **12 mots en entier** + confirmation distincte) :
  [`mise-en-route-ordinateur.png`](3a-messagerie-chiffree/mise-en-route-ordinateur.png) ([HTML](3a-messagerie-chiffree/mise-en-route-ordinateur.html)) ·
  [`mise-en-route-ordinateur-sombre.png`](3a-messagerie-chiffree/mise-en-route-ordinateur-sombre.png) ([HTML](3a-messagerie-chiffree/mise-en-route-ordinateur-sombre.html)) ·
  [`mise-en-route-telephone.png`](3a-messagerie-chiffree/mise-en-route-telephone.png) ([HTML](3a-messagerie-chiffree/mise-en-route-telephone.html))
- **Relier un nouvel appareil et phrase de secours** (même parcours quel que soit l'adulte avec QR code + code à copier toujours proposé sans appareil photo + confirmation réciproque ; remplacement ou nouveau départ avec les textes exacts) :
  [`nouvel-appareil-et-secours-ordinateur.png`](3a-messagerie-chiffree/nouvel-appareil-et-secours-ordinateur.png) ([HTML](3a-messagerie-chiffree/nouvel-appareil-et-secours-ordinateur.html)) ·
  [`nouvel-appareil-et-secours-telephone.png`](3a-messagerie-chiffree/nouvel-appareil-et-secours-telephone.png) ([HTML](3a-messagerie-chiffree/nouvel-appareil-et-secours-telephone.html))
- **Dans la conversation, des deux côtés** (trois sortes de bulles — *Avant le chiffrement*, *Protégée* avec petit cadenas discret, *Impossible à ouvrir* avec les phrases exactes ; 1 phrase à 6 ans / 2 phrases à 12 ans côté enfant sans bouton micro direct) :
  - Parent : [`conversation-parent-ordinateur.png`](3a-messagerie-chiffree/conversation-parent-ordinateur.png) ([HTML](3a-messagerie-chiffree/conversation-parent-ordinateur.html)) · [`conversation-parent-telephone.png`](3a-messagerie-chiffree/conversation-parent-telephone.png) ([HTML](3a-messagerie-chiffree/conversation-parent-telephone.html)) · [`conversation-parent-telephone-sombre.png`](3a-messagerie-chiffree/conversation-parent-telephone-sombre.png) ([HTML](3a-messagerie-chiffree/conversation-parent-telephone-sombre.html))
  - Enfant (6 ans et 12 ans) : [`conversation-enfant-6-et-12-ans.png`](3a-messagerie-chiffree/conversation-enfant-6-et-12-ans.png) ([HTML](3a-messagerie-chiffree/conversation-enfant-6-et-12-ans.html))

## 3b. « Mon Coran », ajouts acceptés côté enfant (6 et 12 ans)

Texte coranique, noms phonétiques (`Al-Fatiha`, `Al-Mulk`, `Ar-Rahman`, `Ya-Sin`, `Al-Ikhlas`), numéros de page du mushaf de Médine et couleurs du tajwid extraits directement de la branche `lot-coran/2-mon-coran` (`hafs-texte.csv`, `hafs-reperes.txt`, `sourates.txt`, `TajwidColors.kt`, police `coran_hafs.ttf`), alignés à droite sans grand espace vide et sans aucun compteur imposé :

- **Répéter en boucle (n° 20) et Marque-pages / Aller à une aya (n° 21)** — 6 ans et 12 ans, clair et sombre :
  [`boucle-et-marque-pages-6-et-12-ans.png`](3b-coran-ajouts/boucle-et-marque-pages-6-et-12-ans.png) ([HTML](3b-coran-ajouts/boucle-et-marque-pages-6-et-12-ans.html)) ·
  [`boucle-et-marque-pages-sombre.png`](3b-coran-ajouts/boucle-et-marque-pages-sombre.png) ([HTML](3b-coran-ajouts/boucle-et-marque-pages-sombre.html))
- **Rappel du moment de Coran (n° 32) et Garder une sourate sans Internet (n° 19)** — heure choisie facultative à 6 ans, place occupée et retrait à 12 ans :
  [`hors-ligne-et-rappel-6-et-12-ans.png`](3b-coran-ajouts/hors-ligne-et-rappel-6-et-12-ans.png) ([HTML](3b-coran-ajouts/hors-ligne-et-rappel-6-et-12-ans.html))
- **Explications selon l'âge (n° 42)** — séparées du texte coranique, aucune explication rédigée (`[texte de la source reconnue]` + emplacement de la source), 6 et 12 ans, clair et sombre :
  [`explications-par-age-6-et-12-ans.png`](3b-coran-ajouts/explications-par-age-6-et-12-ans.png) ([HTML](3b-coran-ajouts/explications-par-age-6-et-12-ans.html)) ·
  [`explications-par-age-sombre.png`](3b-coran-ajouts/explications-par-age-sombre.png) ([HTML](3b-coran-ajouts/explications-par-age-sombre.html))
- **Vue tablette / ordinateur** (Page 562 + outils d'étude côte à côte) :
  [`coran-ajouts-tablette-pc.png`](3b-coran-ajouts/coran-ajouts-tablette-pc.png) ([HTML](3b-coran-ajouts/coran-ajouts-tablette-pc.html))

## 3c. Changer un planning commun pour un seul enfant (n° 13)

Dans `Règles & pauses › Plannings`, quand un planning commun (« Coucher en semaine », partagé par Léa, Inès et Hugo) est modifié pour **Hugo**, deux choix limpides (**« Seulement Hugo »** — crée un planning séparé sans toucher à Léa ni Inès — ou **« Pour tous »**) avec l'effet immédiat sur chacun des 3 téléphones :

- **Ordinateur (clair et sombre)** :
  [`planning-un-enfant-ordinateur.png`](3c-planning-un-enfant/planning-un-enfant-ordinateur.png) ([HTML](3c-planning-un-enfant/planning-un-enfant-ordinateur.html)) ·
  [`planning-un-enfant-ordinateur-sombre.png`](3c-planning-un-enfant/planning-un-enfant-ordinateur-sombre.png) ([HTML](3c-planning-un-enfant/planning-un-enfant-ordinateur-sombre.html))
- **Téléphone (clair et sombre)** :
  [`planning-un-enfant-telephone.png`](3c-planning-un-enfant/planning-un-enfant-telephone.png) ([HTML](3c-planning-un-enfant/planning-un-enfant-telephone.html)) ·
  [`planning-un-enfant-telephone-sombre.png`](3c-planning-un-enfant/planning-un-enfant-telephone-sombre.png) ([HTML](3c-planning-un-enfant/planning-un-enfant-telephone-sombre.html))
