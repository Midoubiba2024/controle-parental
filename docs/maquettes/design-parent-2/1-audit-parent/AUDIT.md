# Contrôle du design — Application parent (`apps/parent-web`)

Toutes les pages de l’application parent (16 vues, plus les états vide, erreur et menu mobile) ont été construites en local (`npm ci && npm run build`) et photographiées avec Playwright et le réseau simulé `apps/parent-web/e2e`, en **390 px** et **1440 px**, en **clair** et en **sombre** (données fictives famille DURAND / Léa / `parent@exemple.fr`).

## Planches complètes des 16 pages photographiées (captures réelles)

- Ordinateur 1440 px : [`planche-1440-clair.png`](captures/planche-1440-clair.png) · [`planche-1440-sombre.png`](captures/planche-1440-sombre.png)
- Téléphone 390 px : [`planche-390-clair.png`](captures/planche-390-clair.png) · [`planche-390-sombre.png`](captures/planche-390-sombre.png)

*(Les images « Avant » ci-dessous sont des extraits authentiques de ces captures réelles ; les images « Après » sont des maquettes proposées.)*

---

## Les 12 recommandations, classées par effet pour un parent pressé

### 1. En-tête mobile trop haut et boutons sous 44 px (toutes les pages sur téléphone)
- **Avant (capture réelle)** : [`r01-entete-mobile-avant.png`](avant/r01-entete-mobile-avant.png)
- **Après (maquette)** : [`r01-entete-mobile-apres.png`](apres/r01-entete-mobile-apres.png) ([HTML](apres/r01-entete-mobile-apres.html))
- **Pourquoi** : En passant l’en-tête de 320 px à la moitié, en agrandissant les boutons de 36 px à 44 px et en rangeant « Déconnexion » dans le menu, le parent voit tout de suite s’il y a quelque chose à regarder sans risquer de se déconnecter par erreur.

### 2. Contraste insuffisant sur les titres de pages « Demandes », « Messagerie » et « Activité » (WCAG AA)
- **Avant (capture réelle)** : [`r02-contrastes-titres-avant.png`](avant/r02-contrastes-titres-avant.png)
- **Après (maquette)** : [`r02-contrastes-titres-apres.png`](apres/r02-contrastes-titres-apres.png) ([HTML](apres/r02-contrastes-titres-apres.html))
- **Pourquoi** : L’ocre clair actuel (`2,79:1`) et le bleu clair sur téléphone (`4,31:1`) n’atteignent pas la norme de lisibilité AA (4,5:1), alors qu’en fonçant légèrement l’encre les titres restent nets même au soleil.

### 3. Aligner l’application parent sur l’identité « Amana » et éviter le pied de menu coupé
- **Avant (capture réelle)** : [`r03-identite-amana-sidebar-avant.png`](avant/r03-identite-amana-sidebar-avant.png)
- **Après (maquette)** : [`r03-identite-amana-sidebar-apres.png`](apres/r03-identite-amana-sidebar-apres.png) ([HTML](apres/r03-identite-amana-sidebar-apres.html))
- **Pourquoi** : Reprendre le logo et les couleurs bleu nuit et crème d’Amana unifie les deux applications familiales, tout en raccourcissant la phrase en bas du menu pour qu’elle ne soit plus coupée au milieu d’un mot.

### 4. Replier la page « Internet & sites » en tiroirs (actuellement 8 565 px sur téléphone)
- **Avant (capture réelle)** : [`r04-internet-tiroirs-avant.png`](avant/r04-internet-tiroirs-avant.png)
- **Après (maquette)** : [`r04-internet-tiroirs-apres.png`](apres/r04-internet-tiroirs-apres.png) ([HTML](apres/r04-internet-tiroirs-apres.html))
- **Pourquoi** : Ranger les catégories, les listes et le journal dans des blocs dépliables comme sur « Règles & pauses » évite de faire défiler dix écrans pour vérifier si le filtre fonctionne.

### 5. Alléger « Famille & appareils » : une ligne par téléphone sain, « Retirer » rangé dans Détails
- **Avant (capture réelle)** : [`r05-famille-compacte-avant.png`](avant/r05-famille-compacte-avant.png)
- **Après (maquette)** : [`r05-famille-compacte-apres.png`](apres/r05-famille-compacte-apres.png) ([HTML](apres/r05-famille-compacte-apres.html))
- **Pourquoi** : Replier les explications longues et les téléphones qui vont bien fait ressortir aussitôt l’unique appareil à vérifier, sans exposer le bouton « Retirer » sous le pouce.

### 6. Sélecteur de période coupé au bord droit sur téléphone (« Ce m… »)
- **Avant (capture réelle)** : [`r06-selecteur-periode-avant.png`](avant/r06-selecteur-periode-avant.png)
- **Après (maquette)** : [`r06-selecteur-periode-apres.png`](apres/r06-selecteur-periode-apres.png) ([HTML](apres/r06-selecteur-periode-apres.html))
- **Pourquoi** : Quatre boutons entiers de 44 px (« Aujourd’hui », « 7 jours », « Ce mois », « Plus ») suppriment les mots coupés et rendent toutes les périodes accessibles sans deviner qu’il faut glisser.

### 7. Lever l’écart apparent entre « 1 h 24 » et « 2 h 05 » sur l’Accueil et équilibrer les tuiles
- **Avant (capture réelle)** : [`r07-tuiles-accueil-avant.png`](avant/r07-tuiles-accueil-avant.png)
- **Après (maquette)** : [`r07-tuiles-accueil-apres.png`](apres/r07-tuiles-accueil-apres.png) ([HTML](apres/r07-tuiles-accueil-apres.html))
- **Pourquoi** : Mettre en regard le temps compté dans la limite et le temps total sur des tuiles de même hauteur évite qu’un parent se demande pourquoi deux chiffres différents s’affichent à dix centimètres d’écart.

### 8. Dégager la « Messagerie » sur téléphone (5 rangées d’outils avant la première bulle)
- **Avant (capture réelle)** : [`r08-messagerie-mobile-avant.png`](avant/r08-messagerie-mobile-avant.png)
- **Après (maquette)** : [`r08-messagerie-mobile-apres.png`](apres/r08-messagerie-mobile-apres.png) ([HTML](apres/r08-messagerie-mobile-apres.html))
- **Pourquoi** : Regrouper la recherche, la période et le thème dans un seul bouton « Options » fait apparaître les messages dès l’ouverture et laisse la place à des boutons d’envoi et de vocal à 44 px.

### 9. Agrandir les filtres d’« Alertes » (36 px → 44 px) et afficher le vrai motif sur chaque carte
- **Avant (capture réelle)** : [`r09-alertes-lisibles-avant.png`](avant/r09-alertes-lisibles-avant.png)
- **Après (maquette)** : [`r09-alertes-lisibles-apres.png`](apres/r09-alertes-lisibles-apres.png) ([HTML](apres/r09-alertes-lisibles-apres.html))
- **Pourquoi** : Remplacer la mention répétitive « Notification envoyée (2 appareils sur 2) » par le contenu réel de la demande ou du lieu permet de décider tout de suite si une alerte est urgente.

### 10. Répondre aux « Demandes » en un geste (replier le champ « Raison » facultatif)
- **Avant (capture réelle)** : [`r10-demandes-rapides-avant.png`](avant/r10-demandes-rapides-avant.png)
- **Après (maquette)** : [`r10-demandes-rapides-apres.png`](apres/r10-demandes-rapides-apres.png) ([HTML](apres/r10-demandes-rapides-apres.html))
- **Pourquoi** : Aligner « Accorder 15 min » et « Refuser » sur une seule ligne et n’ouvrir le champ de commentaire que si l’on touche « Ajouter un mot » divise par deux la hauteur de chaque demande.

### 11. Replier les historiques de « Position & trajets » et agrandir les cases à cocher (18 px → 44 px)
- **Avant (capture réelle)** : [`r11-position-epuree-avant.png`](avant/r11-position-epuree-avant.png)
- **Après (maquette)** : [`r11-position-epuree-apres.png`](apres/r11-position-epuree-apres.png) ([HTML](apres/r11-position-epuree-apres.html))
- **Pourquoi** : Garder la carte en haut et ranger les réglages et suppressions dans des tiroirs à cibles de 44 px évite les faux appuis sur les petites cases de 18 px et raccourcit la page de moitié.

### 12. Rendre utiles et rassurants les états vide, chargement et erreur réseau
- **Avant (capture réelle)** : [`r12-etats-vide-erreur-avant.png`](avant/r12-etats-vide-erreur-avant.png)
- **Après (maquette)** : [`r12-etats-vide-erreur-apres.png`](apres/r12-etats-vide-erreur-apres.png) ([HTML](apres/r12-etats-vide-erreur-apres.html))
- **Pourquoi** : Remplacer quatre cartes vides par un seul bouton « Créer un code d’appairage », et rassurer le parent en cas de coupure réseau que les règles restent actives sur le téléphone, enlève toute inquiétude inutile.
