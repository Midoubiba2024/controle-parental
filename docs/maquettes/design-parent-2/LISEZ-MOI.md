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
