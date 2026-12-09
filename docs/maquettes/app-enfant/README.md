# Maquettes validées — nouvelle interface de l'app enfant (LOT 16)

Maquettes **validées par le parent le 9 décembre 2026** (ticket #43). Elles sont la
référence visuelle du LOT 16 et des lots qui ajoutent des écrans (#38, #39).
Données fictives uniquement (enfant Léa).

Chaque fichier `.dc.html` est la source d'un écran (HTML + styles en ligne) : il se lit
comme une spécification — couleurs, tailles, espacements, textes, ordre des blocs.

| Fichier | Écran |
|---|---|
| `Main.dc.html` | Onglet **Accueil** (préado / ado) : SOS, 112, anneau du temps restant, message des parents, « Demander du temps en plus » |
| `Regles.dc.html` | Onglet **Mes règles** |
| `Partage.dc.html` | Onglet **Partagé** — « Ce que voient tes parents » (transparence) |
| `Reglages.dc.html` | Onglet **Réglages** — carte « Tout fonctionne », mon téléphone, version, aide |
| `Message.dc.html` | Message des parents **en plein écran** (#38) |
| `Sonnerie.dc.html` | « Faire sonner » : **arrêter la sonnerie** en plein écran (#39) |
| `Petite.dc.html` | Accueil **jeune enfant** (6 ans) |
| `Logo.dc.html` | Nouveau logo (icône adaptative, ronde, thème, sombre, notification) |

## Repères de la charte

- Police : **Nunito** (400, 600, 700, 800), licence SIL OFL — à embarquer dans l'APK.
- Couleurs : fond `#FAF6EF`, cartes `#FFFFFF` bordure `#EADFD3`, encre `#2A1E1A`,
  texte secondaire `#6B5A52`, marque terracotta `#B5472F` (survol `#8E3522`, fond doux
  `#F6E4DC`), action secondaire sarcelle `#1F6F6B` (fond doux `#E7EFEE`), succès
  `#2E7D4F` (fond doux `#E5F2EA`), **SOS `#C62828`** (texte sur blanc `#A21F1F`),
  attention `#FCEBD9` / `#7A3E06`.
- Tailles (sp) : titre d'écran 28, titre de carte 20, corps 17–19, secondaire 15–16,
  barre d'onglets 14, bouton principal 18 ; cartes arrondies 20–22, boutons 14–18.
- Logo : bouclier + cœur, trait crème `#FFFDF9` sur carré arrondi terracotta (identique
  à `apps/parent-web/public/favicon.svg`).
