# Interface de l'app enfant (LOT 16)

Nouvelle interface de l'application enfant, d'après les maquettes validées par le parent
le 9 décembre 2026 ([`maquettes/app-enfant/`](maquettes/app-enfant/)) — tickets #43 et #36.

## 1. Ce que voit l'enfant

| Onglet | Contenu |
|---|---|
| **Accueil** | Gros bouton **SOS** et **appel d'urgence 112** juste dessous ; état VRAI de l'alerte (LOT 14) ; « Aujourd'hui » (anneau du temps restant **seulement si une limite existe**, prochaine pause du soir) ; dernier message des parents ; « Demander du temps en plus » |
| **Mes règles** | Temps d'écran (par jour), horaires, applications et catégories, toujours permis, autres règles, filtrage du web (avec l'écran dédié) |
| **Mes données** | « Ce que voient tes parents » (nom repris des notices légales et de la console) : chaque donnée partagée (titre, résumé vrai, détail complet dépliable), la liste « Jamais », le **dernier envoi**, l'analyse de bien-être (préado / ado seulement) |
| **Réglages** | Autorisations **regroupées** (carte verte « Tout fonctionne » ou, d'abord, les seules cartes à corriger), « Un réglage est grisé ? » seulement s'il sert (#36), mode, version, affichage, aide |

Profil **jeune enfant** (`young_child`) : accueil simplifié (maquette `Petite.dc.html`) — peu
de mots, gros pictogrammes ; les autres onglets restent les mêmes. Le profil et le prénom sont
relus par la synchro existante des réglages (`SafetyClient.syncSettings`), sans migration ;
tant qu'ils ne sont pas connus, l'accueil complet s'affiche.

## 2. Invariants

- **SOS et 112 à un appui depuis chaque onglet, jamais masqués ni recouverts** : bloc SOS en
  tête de l'accueil (le 112 juste dessous, même pour le jeune enfant), barre SOS + 112
  épinglée en haut des autres onglets, et sur l'accueil dès que le bloc SOS n'est plus
  entier à l'écran. Sur l'écran de pause, l'appel d'urgence est fixé en haut, hors de la
  zone qui défile. Vérifié par assertions (`SosToujoursVisibleTest`) : texte à 200 %,
  téléphone de 320 dp, paysage.
  Un SOS lancé d'un autre onglet ramène sur l'accueil, où se lit l'état de l'alerte.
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
                             ChildApp (onglets, barre SOS) ─ ui/tabs/* ─ ui/components/*
```

- `ui/model/` : état d'écran et logique **pure** testée sur JVM (`PermissionGroups`,
  `RestrictedSettings`, `SharedItems`, `TodaySummary`, `RulesSummary`, `SosTexts`).
- `ui/theme/` : palette (clair / sombre, contrastes AA vérifiés), police **Nunito** embarquée
  (licence OFL : `apps/child-android/licences/Nunito-OFL.txt`), pictogrammes vectoriels.
- Écran de pause : vues classiques (fenêtre superposée), contenu dans `PauseScreenView`.
- Logo : icône adaptative + monochrome + ronde, petite icône `ic_notification` pour toutes
  les notifications, écran de démarrage (API SplashScreen).

## 4. Tests

- JVM : `PermissionGroupsTest` (regroupement, #36), `SharedItemsTest`, `TodaySummaryTest`,
  `PaletteContrastTest`, `NotificationIconTest`.
- **Captures d'écran de référence** (`ChildScreenshotsTest`, Robolectric + Roborazzi, données
  fictives) : chaque onglet et état, clair / sombre, texte 100 % / 200 %, préado / jeune
  enfant, autorisations OK / à corriger, SOS, écran de pause. Publiées en artefact
  « captures-app-enfant-N » du workflow « Build APK & console ».
- Téléphone virtuel : parcours adaptés aux onglets, nouveau parcours **S20** (SOS et 112 depuis
  chaque onglet, composeur ouvert avec le 112 pré-rempli — jamais composé).

## 5. Aperçu (captures de référence, données fictives)

Clair, texte 100 % — accueil préado, accueil jeune enfant, Mes règles, Mes données, Réglages (tout
fonctionne / à corriger), écran de pause :

![Captures en clair](captures/app-enfant/planche-clair.jpg)

Sombre :

![Captures en sombre](captures/app-enfant/planche-sombre.jpg)

Texte du téléphone à 200 %, puis SOS envoyé (état vrai et conseil d'appel) :

![Captures à 200 % et SOS](captures/app-enfant/planche-texte-200-et-sos.jpg)
