# Listes de sites par catégorie : origines et licences

## Listes importées

Prises dans [StevenBlack/hosts](https://github.com/StevenBlack/hosts) (licence MIT,
© Steven Black), à la révision indiquée dans `sources.json`. Seules les sources sous licence
MIT ou CC BY sont utilisées ; les sources « non commercial », « partage à l'identique » ou
sans licence indiquée sont écartées.

| Catégorie | Source | Licence |
|---|---|---|
| Contenu adulte | [Sinfonietta/hostfiles](https://github.com/Sinfonietta/hostfiles) | MIT |
| Contenu adulte | [Clefspeare13/pornhosts](https://github.com/Clefspeare13/pornhosts) | MIT |
| Contenu adulte, jeux d'argent | [bigdargon/hostsVN](https://github.com/bigdargon/hostsVN) | MIT |
| Contenu adulte | [tiuxo/hosts](https://github.com/tiuxo/hosts) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Violence, jeux d'argent | [Sinfonietta/hostfiles](https://github.com/Sinfonietta/hostfiles) | MIT |
| Sites malveillants, pubs et traceurs | [FadeMind/hosts.extras](https://github.com/FadeMind/hosts.extras) | MIT |
| Sites malveillants | [mitchellkrogza/Badd-Boyz-Hosts](https://github.com/mitchellkrogza/Badd-Boyz-Hosts) | MIT |
| Pubs et traceurs | [AdAway](https://adaway.org/) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| Pubs et traceurs | [StevenBlack/hosts](https://github.com/StevenBlack/hosts) | MIT |

**Modifications apportées** : fusion, retrait des doublons et des sous-domaines déjà
couverts, retrait des entrées du garde-fou (`jamais-bloques.txt`), conversion en empreintes.

## Listes tenues à la main

Drogues, armes, haine, rencontres, réseaux sociaux, assistants IA et piratage n'ont pas de source libre
satisfaisante : elles ne contiennent que les sites de `base/`. La console les annonce comme
des « listes courtes ». WhatsApp et les messageries familiales ne sont dans aucune liste.

## Renouveler les listes

```sh
git clone --depth 1 https://github.com/StevenBlack/hosts /chemin/hosts
# reporter la révision (git rev-parse HEAD) et sa date dans sources.json
node apps/child-android/listes-sites/generer.mjs /chemin/hosts
```

Les fichiers générés se valident avec le reste ; le téléphone reçoit les nouvelles listes
avec la mise à jour suivante de l'application.
