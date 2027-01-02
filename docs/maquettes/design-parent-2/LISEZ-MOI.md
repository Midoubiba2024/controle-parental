# Propositions de design — Amana (console parent et application enfant)

Toutes les données affichées sont **100 % fictives** (famille DURAND, Léa 6 ans, Hugo 12 ans, `parent@exemple.fr`).
Toutes les polices (`Figtree`, `Fraunces`, `Nunito`, police Hafs du Complexe du roi Fahd) et icônes sont sous licence libre et embarquées dans des maquettes HTML autonomes.

## 2a. « Famille & appareils », à refaire

Deux directions vraiment différentes (téléphone 390 px et ordinateur 1440 px) :

- **Direction A — Fiches par enfant et cartes d'état (★ ma préférence)** :
  [`direction-A-ordinateur.png`](2a-famille-appareils/direction-A-ordinateur.png) ([HTML](2a-famille-appareils/direction-A-ordinateur.html)) ·
  [`direction-A-telephone.png`](2a-famille-appareils/direction-A-telephone.png) ([HTML](2a-famille-appareils/direction-A-telephone.html))
- **Direction B — Tour de contrôle par onglets et tableau de parc** :
  [`direction-B-ordinateur.png`](2a-famille-appareils/direction-B-ordinateur.png) ([HTML](2a-famille-appareils/direction-B-ordinateur.html)) ·
  [`direction-B-telephone.png`](2a-famille-appareils/direction-B-telephone.png) ([HTML](2a-famille-appareils/direction-B-telephone.html))

**Ma préférence : Direction A.** Un parent pressé pense d'abord à son enfant (« comment va le téléphone de Léa ? ») : le bandeau de santé en haut signale immédiatement l'unique appareil à vérifier, chaque enfant regroupe ses téléphones avec 3 tuiles scannables (batterie, version Amana, filtre/relevés), et les réglages rares (journal d'audit, code d'invitation) restent repliés sans masquer les adultes dans un autre onglet.

## 2b. Couleur, image et photo par enfant (console parent + enfant 6 et 12 ans)

Deux directions vraiment différentes (prévues pour 3 enfants : Léa 6 ans, Inès 9 ans, Hugo 12 ans) :

- **Direction A — Bandeau teinté et signature douce sur toutes les pages (★ ma préférence)** :
  Parent ordinateur [`direction-A-parent-ordinateur.png`](2b-identite-photo-enfant/direction-A-parent-ordinateur.png) ([HTML](2b-identite-photo-enfant/direction-A-parent-ordinateur.html)) ·
  Parent téléphone [`direction-A-parent-telephone.png`](2b-identite-photo-enfant/direction-A-parent-telephone.png) ([HTML](2b-identite-photo-enfant/direction-A-parent-telephone.html)) ·
  Enfant 6 et 12 ans [`direction-A-enfant-6-et-12-ans.png`](2b-identite-photo-enfant/direction-A-enfant-6-et-12-ans.png) ([HTML](2b-identite-photo-enfant/direction-A-enfant-6-et-12-ans.html))
- **Direction B — Console neutre Amana et médaillons cerclés + assistant photo guidé** :
  Parent ordinateur [`direction-B-parent-ordinateur.png`](2b-identite-photo-enfant/direction-B-parent-ordinateur.png) ([HTML](2b-identite-photo-enfant/direction-B-parent-ordinateur.html)) ·
  Parent téléphone [`direction-B-parent-telephone.png`](2b-identite-photo-enfant/direction-B-parent-telephone.png) ([HTML](2b-identite-photo-enfant/direction-B-parent-telephone.html)) ·
  Enfant 6 et 12 ans [`direction-B-enfant-6-et-12-ans.png`](2b-identite-photo-enfant/direction-B-enfant-6-et-12-ans.png) ([HTML](2b-identite-photo-enfant/direction-B-enfant-6-et-12-ans.html))

**Ma préférence : Direction A.** Le bandeau supérieur légèrement teinté à la couleur de l'enfant actif évite toute erreur d'enfant quand on change une règle ou qu'on répond à un message, sans jamais nuire au contraste ni encombrer un téléphone à 3 enfants. Côté enfant, le recadrage direct avec curseur et retour automatique au dessin en cas de retrait fonctionne avec le même geste à 6 ans (rond) qu'à 12 ans (carré arrondi), en laissant SOS et 112 rouges et intacts sur l'accueil.
