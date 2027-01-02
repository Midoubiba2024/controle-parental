# Avis de designer — Écrans Amana (parent et enfant)

*Revue courte, écran par écran, le 2 janvier 2027. Pour chaque écran : ce qui est bon, ce qui gêne, et la correction précise conseillée (**à faire** ou **facultatif**).*

---

## 1. Accueil court sur « Tous » (`2e-accueil-court/`) — nouveau dessin

Maquettes créées à partir de `2b` :
- Ordinateur (1440 px) : [`accueil-court-ordinateur-clair.png`](2e-accueil-court/accueil-court-ordinateur-clair.png) · [`accueil-court-ordinateur-sombre.png`](2e-accueil-court/accueil-court-ordinateur-sombre.png)
- Téléphone (390 px) : [`accueil-court-telephone-clair.png`](2e-accueil-court/accueil-court-telephone-clair.png) · [`accueil-court-telephone-sombre.png`](2e-accueil-court/accueil-court-telephone-sombre.png)

- **Ce qui est bon** : lecture complète en un coup d’œil sans défilement sur ordinateur et en un écran sur téléphone (attention → 3 enfants → Qui est où) ; date et heure toujours visibles en haut sur téléphone, hors du menu ; identité couleur + dessin (`childIdentity.ts`) lisible en clair et en sombre ; toucher un enfant ouvre son détail complet comme aujourd’hui.
- **Ce qui gêne** : avec 4 enfants ou plus, la rangée des boutons « Tous + prénoms » sur 320–390 px devra défiler horizontalement sans masquer le dernier prénom.
- **Correction conseillée** :
  - **À faire** : sur « Tous », afficher le bandeau rouge SOS tout en haut avant la carte « Attention » dès qu’un SOS est ouvert, et donner un défilement horizontal fluide (avec `min-height: 44px`) à la rangée « Tous + enfants » à partir de 3 enfants sur 320 px.
  - **Facultatif** : ajouter un petit chevron discret sur la carte de chaque enfant sur téléphone pour montrer qu’elle s’ouvre au toucher.

---

## 2. « Famille & appareils » (`2a-famille-appareils/`) — textes corrigés + version mélangée choisie

Maquettes mises à jour (samedi 2 janvier 2027, vrais noms d’onglets, 3 enfants, mots simples) et version mélangée choisie par le parent :
- Ordinateur (style A) : [`version-choisie-ordinateur.png`](2a-famille-appareils/version-choisie-ordinateur.png)
- Téléphone (petites cartes style B) : [`version-choisie-telephone.png`](2a-famille-appareils/version-choisie-telephone.png)

- **Ce qui est bon** : sur ordinateur, les fiches par enfant regroupent naturellement téléphone, tablette et actions ; sur téléphone, les petites cartes par appareil montrent l’appareil à vérifier en premier et économisent deux écrans de défilement ; « Retirer » reste protégé dans « Détails ».
- **Ce qui gêne** : sur les anciennes maquettes `direction-A`/`direction-B`, il restait des termes techniques (« 2FA », « attestation », « appairé », « audit »), « Vendredi » au lieu de « Samedi » et seulement 2 enfants. C’est corrigé dans les textes et dans la version choisie.
- **Correction conseillée** :
  - **À faire** : en programmation (lot Famille), implémenter exactement la bascule choisie : grandes fiches par enfant ≥ 768 px, petites cartes par appareil < 768 px avec tri « à vérifier en premier », et garder le bouton « Retirer » dans la vue Détails.
  - **Facultatif** : proposer le filtre « À vérifier » uniquement quand au moins un appareil est en anomalie, pour alléger la barre quand tout va bien.

---

## 3. Audit parent (`1-audit-parent/`) et Identité / Matin / Exception (`2b`, `2d`, `3a`)

- **Ce qui est bon** : la règle couleur unifiée (bleu nuit = action positive, neutre = refus/secondaire, rouge = SOS et suppressions), le bandeau « Vous réglez le téléphone de … » teinté de la couleur de l’enfant (`2b`), le sélecteur de période sans mot coupé (`r06`), l’alignement des deux durées sur l’Accueil (`r07`), l’exception d’un soir (`2d`) et le parcours clair en 3 étapes du chiffrement (`3a`).
- **Ce qui gêne** :
  - `r01` avait rangé la date/heure dans le tiroir mobile : le parent veut la **date et l’heure visibles en haut sur téléphone, hors du menu**.
  - `r06` cachait « Hier » et « 15 jours » : le parent les garde dans **« Plus »**.
  - `r07` ne précisait pas où allait le compteur d’applications installées : il passe dans la page **« Applications »**.
  - Dans `2d-notification-matin`, la case « Notifications discrètes » parlait d’« écran verrouillé » sans rappeler qu’une page web ne peut pas détecter le verrouillage (corrigé dans les décisions §5 : phrase neutre partout, détails au toucher).
- **Correction conseillée** :
  - **À faire** : appliquer ces quatre précisions dès la programmation (lot 1 pour l’en-tête mobile, « Plus », et le compteur dans « Applications » ; lot suivant pour le texte exact de la notification discrète).
  - **Facultatif** : sur `2d-exception-soir`, garder la vignette « Ce que Léa voit » repliable sur téléphone pour éviter d’allonger la page.

---

## 4. « Mon Coran » (`2c-mon-coran/`)

- **Ce qui est bon** : lecture calme et respectueuse, aucune décoration autour des ayas, police Hafs fidèle, double page droite→gauche naturelle sur grand écran, bouton « Sortir » toujours visible en mode « En grand ».
- **Ce qui gêne** : en mode « Comme un livre » sur téléphone (`comme-un-livre-telephone.png`), la barre supérieure cumule deux rangées d’outils + la barre d’écoute en bas, ce qui réduit légèrement la zone de lecture des ayas.
- **Correction conseillée** :
  - **Facultatif** : sur téléphone, regrouper `A−` / `A+` et le basculement tajwid dans un petit panneau rapide ou les resserrer sur une seule barre compacte pour laisser 1 à 2 lignes d’ayas supplémentaires visibles.

---

## 5. Bonus du Coran (`docs/maquettes/bonus-coran/`) — avis seulement

Maquettes revues : [`1-parent.png`](../bonus-coran/1-parent.png), [`2-enfant.png`](../bonus-coran/2-enfant.png), [`3-par-coeur.png`](../bonus-coran/3-par-coeur.png).

- **Ce qui est bon** : pédagogie remarquable côté parent (exemples chiffrés en direct pour 5 min, règle « seul le coefficient le plus avantageux compte » limpide) ; côté enfant, la séparation douce 6 ans / sobre 12 ans est très réussie, l’état « Micro actif » reste toujours visible en haut, et la fleur / rosace de réussite sans culpabilisation correspond exactement à l’esprit d’Amana.
- **Ce qui gêne** :
  1. Sur `1-parent.png` (PC), la barre de navigation du haut (`Accueil`, `Mes enfants`, `Échanges`) ne reprend pas le vrai menu latéral de l’application parent et indique « Vendredi 1er janvier » au lieu de samedi 2 janvier 2027.
  2. Sur `1-parent.png`, la phrase rouge/terracotta `20 minutes par cœur = 3 h 20 d'écran` sous « Plafond par jour : Aucun » attire l’œil comme une erreur alors que c’est une mise en garde utile.
  3. Sur `2-enfant.png` et `3-par-coeur.png`, le bouton « Réciter par cœur » / « Recommencer les 5 ayas » en terre cuite foncé est visuellement proche du rouge SOS ; et sur `3-par-coeur.png` (« Écouter et reprendre »), le bloc explicatif en français + arabe est un peu dense pour un enfant de 6 ans pendant qu’il récite.
  4. Sur `1-parent.png` (téléphone), les boutons `−` et `+` des coefficients semblent proches de 32–36 px : il faut garantir 44 px.
- **Correction conseillée** :
  - **À faire** : intégrer la page parent dans le vrai cadre latéral Amana (avec bandeau « Vous réglez le téléphone de Léa ») ; assurer des cibles `−`/`+` ≥ 44 px ; remplacer le fond rouge/terre cuite des boutons d’action de récitation par le bleu nuit ou le thème de l’enfant pour garder le rouge exclusif au SOS.
  - **Facultatif** : simplifier le bandeau « Écouter et reprendre » à 6 ans en deux lignes courtes (« Écoute Al-Husary », puis « À toi ! ») et passer l’avertissement « 3 h 20 d’écran » en encadré ambre doux plutôt qu’en texte rouge isolé.

---

## 6. « Ma voix » (`docs/maquettes/ma-voix/`) — avis seulement

Maquette revue : [`1-parent.png`](../ma-voix/1-parent.png).

- **Ce qui est bon** : transparence exemplaire (« Privé : famille seulement », « Le micro s’allume seulement quand vous appuyez · 5 secondes au plus · Jamais pour le Coran ») ; indicateur rouge « Micro allumé » avec minuteur et « Annuler » très clair ; tableau complet des 15 phrases masculin / féminin en Amiri parfaitement lisible ; reprise intelligente d’un enfant à l’autre expliquée honnêtement.
- **Ce qui gêne** :
  1. Les boutons « Enregistrer » de chaque ligne sont en terre cuite / rouge foncé : en en mettant 11 à la suite sur ordinateur, toute la colonne de droite paraît « urgente » ou destructive, alors que le rouge doit être réservé au micro actif et à la suppression.
  2. Sur ordinateur, la liste des 15 phrases a un menu latéral simplifié (`Accueil / Messagerie / Règles / Ma voix / Famille`) au lieu du vrai menu de la console, et le sélecteur d’enfant `L Léa / T Tom` utilise des pastilles grises/noires sans la couleur ni le dessin de l’enfant.
  3. Les boutons `Modifier` et l’icône corbeille à droite de chaque phrase enregistrée sont petits et sans séparation visuelle forte par rapport à `Refaire`.
  4. Le bouton « Reprendre pour un autre enfant » dans la vue téléphone n’indique pas d’emblée que seule 1 phrase sur 15 sera reprise entre une fille et un garçon (on ne le découvre qu’après appui).
- **Correction conseillée** :
  - **À faire** : passer les boutons « Enregistrer » en bleu nuit (ou contour neutre) et garder le rouge uniquement pour l’enregistrement en cours (« Micro allumé » / « Arrêter ») et « Effacer » ; brancher le vrai sélecteur couleur + dessin par enfant en haut et vérifier que `Modifier` et la corbeille atteignent 44 px.
  - **Facultatif** : ranger « Ma voix » dans une carte dédiée sous « Coran » ou « Famille » (pour ne pas allonger le menu principal), et confirmer le remplacement sur « Refaire » après une réécoute plutôt que d’écraser immédiatement l’ancien enregistrement.

---

## 7. Nouvelle messagerie de l’enfant (`docs/maquettes/messagerie-enfant/` et captures CI PR #112) — avis seulement

Revue faite sur la maquette [`1-enfant.png`](../messagerie-enfant/1-enfant.png) et sur les captures réelles de la CI de la PR #112 (`captures-app-enfant-699`, 6 et 12 ans, clair, sombre, 320 dp, 200 %). *Rien n’a été modifié dans le code.*

- **Ce qui est bon** :
  - Fidélité générale remarquable à la maquette : séparation nette 6 ans (gros caractères, bouton « Écouter » directement dans la bulle reçue, 3 réponses rapides illustrées, options rangées dans « Plus ») et 12 ans (recherche et période en haut, vue compacte).
  - Mode sombre propre et lisible, sélecteur d’émojis bien rangé par catégories dans la barre d’écriture, mode vide accueillant (« Bonjour ! »), menu « Plus » et panneau « Envoyer… » clairs avec de grandes cibles faciles à toucher.
  - Message de transparence avant suppression bien présent et explicite (l’enfant sait que ses parents gardent leur copie).
- **Ce qui gêne (observé sur les captures CI de la PR #112)** :
  1. **Bordure rouge vive sur les bulles reçues non lues** (`messagerie-conversation-6ans.png`, `12ans.png`, et mode sombre) : le contour rouge vif évoque une erreur ou un SOS, alors que la règle d’Amana réserve le rouge au SOS et aux suppressions.
  2. **Dialogue de confirmation d’effacement flottant au-dessus de la barre d’écriture** (`messagerie-confirmation-6ans.png`) : les réponses rapides (`D'accord`, `J'arrive`, `Appelle-moi`) et le champ de saisie restent visibles et non grisés en bas sous le bouton rouge `Oui, effacer` ; de plus, l’avertissement est tout en MAJUSCULES, plus difficile à déchiffrer à 6 ans.
  3. **Écran de recherche à 12 ans** (`messagerie-recherche-12ans.png`) : la rangée de filtres (`Aujourd'hui`, `7 jours`, `30 jours`, `Tout`, puis un 5e bouton coupé au bord droit) déborde sans indice visuel, et le seul résultat est collé tout en bas de l’écran avec un grand vide au milieu.
  4. **Petits écrans 320 dp et texte à 200 %** (`messagerie-conversation-320-6ans.png`, `messagerie-conversation-200-6ans.png`) : le troisième bouton rapide (`Appelle-moi`) est coupé à droite, et à 200 % le bouton « Écouter » de la dernière bulle est partiellement masqué derrière les réponses rapides.
  5. **Accusé d’envoi et aperçu vocal en sélection multiple** : les bulles envoyées affichent `✓ envoyé` / `✓✓ lu` au lieu de l’enveloppe puis l’avion en papier prévus (décision n° 8), et en sélection multiple (`messagerie-selection-12ans.png`) le message vocal perd sa durée et devient un libellé générique `Pièce jointe`.
- **Correction conseillée** :
  - **À faire** :
    1. Remplacer la bordure rouge des messages non lus par un accent doux (doré/sable ou couleur du thème de l’enfant, avec la séparation `2 nouveaux messages` déjà présente).
    2. Afficher la confirmation d’effacement dans une vraie feuille modale / boîte de dialogue avec fond assombri couvrant la barre d’écriture, et écrire la phrase d’avertissement en minuscules normales (gras sur « tes parents gardent leur copie ») pour la lecture à 6 ans.
    3. Aligner les résultats de recherche en haut de la liste (sous `Messages trouvés`) et éviter la puce coupée sur la droite dans la barre de période.
    4. À 320 dp et 200 %, laisser la liste défiler entièrement au-dessus des réponses rapides (sans couper « Écouter ») et rendre les réponses rapides défilables ou sur deux lignes propres sans couper `Appelle-moi`.
  - **Facultatif** :
    - Remplacer `✓` / `✓✓` par les icônes enveloppe / avion en papier (n° 8) et afficher `Message vocal · 0:12` à la place de `Pièce jointe` en mode sélection multiple.
    - Masquer la ligne `Appli enfant v42` (ou la fondre dans le bandeau de test) si elle provient uniquement du cadre de capture.
