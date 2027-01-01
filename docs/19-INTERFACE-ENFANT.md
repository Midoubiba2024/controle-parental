# Interface de l'app enfant (LOT 16)

Nouvelle interface de l'application enfant, d'après les maquettes validées par le parent
le 9 décembre 2026 ([`maquettes/app-enfant/`](maquettes/app-enfant/)) — tickets #43 et #36.

## 1. Ce que voit l'enfant

| Onglet | Contenu |
|---|---|
| **Accueil** | Barre fixe **SOS** et **appel d'urgence 112** au-dessus des onglets ; état VRAI de l'alerte (LOT 14) ; « Aujourd'hui » (anneau du temps restant **seulement si une limite existe**, prochaine pause du soir) ; dernier message des parents, avec « Ouvrir et répondre » ; « Demander du temps en plus » |
| **Messages** | Le dernier message des parents, en grand ; « Écrire à mes parents » (texte, ou réponse en un appui) ; toute la conversation depuis l'appairage, messages « En grand » compris. Pastille : nombre de nouveaux messages |
| **Mes règles** | Temps d'écran (par jour), horaires, applications et catégories, toujours permis, autres règles, filtrage du web (avec l'écran dédié) |
| **Mes données** | « Ce que voient tes parents » (nom repris des notices légales et de la console) : chaque donnée partagée (titre, résumé vrai, détail complet dépliable), la liste « Jamais », le **dernier envoi**, l'analyse de bien-être et son bouton de pause (préado / ado seulement) |
| **Réglages** | Autorisations **regroupées** (carte verte « Tout fonctionne » ou, d'abord, les seules cartes à corriger), « Un réglage est grisé ? » seulement s'il sert (#36), mode, version, affichage, aide |

Profil **jeune enfant** (`young_child`) : accueil simplifié (maquette `Petite.dc.html`) — peu
de mots, gros pictogrammes ; les autres onglets restent les mêmes. Le profil et le prénom sont
relus par la synchro existante des réglages (`SafetyClient.syncSettings`), sans migration ;
tant qu'ils ne sont pas connus, l'accueil complet s'affiche.

**Coran et « Appareil » (01/01/2027)** : la barre du bas a cinq onglets, Accueil, Messages, Coran
(docs/28-CORAN.md), Mes données et Règles. « Appareil » (les « Réglages » ci-dessus) s'ouvre par la
roue en haut de chaque page, avec la même pastille.

**Numéro de version (LOT 36)** : une ligne courte en haut à gauche des onglets, « Appli
enfant v345 », ou « v345 » si la place manque. La forme longue, avec la date, reste dans Réglages et
sur l'écran d'appairage. C'est le numéro de l'appli enfant ; la console a le sien.

**Bouton « Mettre en pause » / « Reprendre l'analyse » (LOT 36)** : « Envoi… » dès l'appui, et le
bouton attend ; un second appui ne relance rien. L'écran change dès que le serveur a enregistré.
Sinon un message le dit, et le bouton permet de réessayer.

**Messages** (demande du parent du 26/12/2026). Toucher la notification d'un message ouvre cet onglet
(avant, elle disparaissait sans rien ouvrir) ; l'appli ouverte relit les messages toutes les 15 s, 5 s
dans l'onglet. « Lu » ne se pose que quand l'enfant ouvre l'onglet, jamais à la notification. Un
message de l'enfant alerte ses parents (type `message`). Il s'agit de la messagerie de l'appli :
aucun message d'une autre application n'est lu. « Un message me gêne » n'envoie que cette phrase.

**Tablettes** (demande du parent du 25/12/2026). L'application est la même sur téléphone et sur
tablette. Sur un écran large, debout ou couché, le contenu reste centré, dans 640 dp au plus
(`readableWidth`, posé après le défilement de chaque page). Les écrans posés par-dessus (pause, message, sonnerie) gardent 560 dp au plus et suivent
la tablette quand elle tourne (`ReadableColumn`). Une nouvelle page doit utiliser `readableWidth` :
`TabletteTest` le vérifie sur chaque onglet et chaque page.

Ce qui change aussi sur une tablette : deux applis peuvent être affichées côte à côte (règles :
docs/06, §2.1) ; sans téléphonie, le bouton d'urgence devient « Urgence (112) : que faire ? » ;
sans services Google (certaines marques), la position vient des fournisseurs du système
(docs/08), et les arrivées et départs de zones ne sont pas signalés. Une tablette partagée se
supervise dans la session (l'utilisateur Android) où l'appli est installée.

## 2. Invariants

- **SOS et 112 sur l’accueil seulement** (décision du parent du 1er janvier 2027). Les deux
  boutons rouges restent fixes côte à côte, au-dessus des onglets, avec au moins 12 dp vides
  avant les onglets. Le SOS est plus large. Les deux mesurent au moins 60 dp de haut.
  La page défile entièrement au-dessus de la barre, y compris les compléments du SOS.
  Les boutons restent entiers à l’ouverture et en bas de page, aussi à 200 %, sur 320 dp et
  en paysage. Depuis les autres pages, « Accueil » les ramène en un appui.
  Sur l’écran de pause, l’appel d’urgence reste fixé en haut, hors de la zone qui défile.
  - Un appui envoie le SOS immédiatement. « SOS » reste affiché. « Envoi… » remplace « Alerter mes parents » sans déplacer le 112,
    qui ouvre toujours le composeur prérempli. La page remonte sur l’état ou l’échec.
    Seule la visibilité de la carte d’état sert à confirmer sa lecture.
  - La version reste en haut de page. Les essais de position couvrent le retour depuis les pages
    de droits, l’envoi et l’échec (`SosToujoursVisibleTest`, `PagesDroitsSosVisibleTest`,
    `UrgencePendantEnvoiTest`, `LigneVersionTest`).
- **L'interface ne promet jamais ce que le code ne fait pas** : l’onglet « Mes données » est
  calculé d'après les réglages réels (`SharedItems`, mêmes conditions que l'ancien écran
  « Mes données ») ; l'anneau du temps restant vient du moteur de règles (`TodayStatus`,
  publié par `EnforcementManager`) et n'apparaît pas s'il n'est pas connu ; aucune
  fréquence de relevé n'est affichée (LOT 17).
- **Rien n'est caché, seulement rangé** : une autorisation accordée reste consultable
  (« Voir le détail ») ; chaque texte détaillé de l'ancien écran est toujours affiché.
- **Aucun texte en dur** : tout est dans `strings.xml` ; la logique décrit les textes
  (`UiText`), l'interface les résout.

## 3. Architecture

```
MainActivity ─ ChildTheme ─ MyDataScreen (contrôleur : états réels, lanceurs, SOS…)
                                  │  ChildUiState (pur)        ▲ ChildActions
                                  ▼                            │
                             ChildApp (onglets) ─ ui/tabs/* ─ ui/components/*
```

- `ui/model/` : état d'écran et logique **pure** testée sur JVM (`PermissionGroups`,
  `RestrictedSettings`, `SharedItems`, `TodaySummary`, `RulesSummary`, `SosTexts`).
- `ui/theme/` : palette (clair / sombre, contrastes AA vérifiés), police **Nunito** embarquée
  (licence OFL : `apps/child-android/licences/Nunito-OFL.txt`), pictogrammes vectoriels.
- Écran de pause : vues classiques (fenêtre superposée), contenu dans `PauseScreenView`.
- `safety/SafetyPauseController` (pur, testé sur JVM) : le bouton de pause de l'analyse. Ses
  écritures et l'état « l'analyse tourne » envoyé aux parents passent par **une seule file**
  (`SafetyPauses`, portée du processus) : un « inactif » arrivé après une reprise serait lu par le
  serveur comme une protection coupée, donc comme une fausse alerte. Une reprise clôt les pauses
  ouvertes de l'**enfant**, celle d'un ancien téléphone comprise.
- Logo : icône adaptative + monochrome + ronde, petite icône `ic_notification` pour toutes
  les notifications, écran de démarrage (API SplashScreen).

## 4. Tests

- JVM : `PermissionGroupsTest` (regroupement, #36), `SharedItemsTest`, `TodaySummaryTest`,
  `PaletteContrastTest`, `NotificationIconTest` ; LOT 36 : `LigneVersionTest`,
  `UrgencePendantEnvoiTest`, `BoutonPauseTest`, `SafetyPauseControllerTest`.
- Banc SQL : `36_pause_analyse_test.sql` (les règles du serveur sur lesquelles compte le bouton de
  pause).
- **Captures d'écran de référence** (`ChildScreenshotsTest`, Robolectric + Roborazzi, données
  fictives) : chaque onglet et état, clair / sombre, texte 100 % / 200 %, préado / jeune
  enfant, autorisations OK / à corriger, SOS, écran de pause. Publiées en artefact
  « captures-app-enfant-N » du workflow « Build APK & console ».
- Téléphone virtuel : parcours adaptés aux onglets, nouveau parcours **S20** (SOS et 112 depuis
  chaque onglet, composeur ouvert avec le 112 pré-rempli — jamais composé) ; LOT 36 : ligne de
  version sur chaque onglet dans S20 (préado) et **S30** (jeune enfant), bouton de pause dans S11.7.

## 5. Aperçu (captures de référence, données fictives)

Clair, texte 100 % — accueil préado, accueil jeune enfant, Mes règles, Mes données, Réglages (tout
fonctionne / à corriger), écran de pause :

![Captures en clair](captures/app-enfant/planche-clair.jpg)

Sombre :

![Captures en sombre](captures/app-enfant/planche-sombre.jpg)

Texte du téléphone à 200 %, puis SOS envoyé (état vrai et conseil d'appel) :

![Captures à 200 % et SOS](captures/app-enfant/planche-texte-200-et-sos.jpg)
