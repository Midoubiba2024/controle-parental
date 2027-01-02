# Messagerie chiffrée de bout en bout

**Proposition à relire · famille DURAND · conversation de Léa.** Mise à jour distincte, après la nouvelle messagerie. Ce document décrit le comportement à construire. La version étudiée (`05fdd318`) enregistre encore les textes et fichiers lisibles par le serveur.

## 1. Ce que voit la famille

Quand le parent active la protection, chaque nouveau texte, photo, vidéo, document ou vocal est chiffré sur l’appareil qui l’envoie. Seuls les appareils vérifiés des parents autorisés et de Léa peuvent l’ouvrir. Le cadenas s’applique à chaque envoi protégé, y compris « Message à afficher ». Les échanges précédents gardent la mention « Avant le chiffrement ». Une autre conversation a ses propres clés.

**Avant toute activation**, afficher d’un seul tenant, puis demander une confirmation explicite, distincte de la vérification du papier.

> Si vous perdez tous vos appareils autorisés et votre phrase de secours, vous risquez de perdre vos anciens messages. Nous ne pouvons pas les déverrouiller pour vous. Notez votre phrase sur papier et rangez-la en lieu sûr.
>
> Les anciens échanges envoyés en clair le restent jusqu’à leur effacement. Le site qui ouvre cette page pourrait lire vos messages s’il était modifié par une personne malveillante.
>
> Le SOS fonctionne séparément, même sans clé de messagerie.

**Urgence indépendante.** Ni le SOS, ni ses notes, photos, relais et accusés ne passent par cette protection. Envoi immédiat de l’alerte, photos éventuelles ensuite, selon [les garde-fous existants](02-CONFORMITE.md). Aucun test de clé, écran d’activation, verrou, attente de fichier ou file de relance de messagerie sur ce chemin. Même séparation au démarrage et dans la console qui reçoit l’alerte. L’accès au 112 depuis l’accueil ne doit jamais être recouvert. Le chiffrement ne garantit ni le réseau ni la livraison.

Le reste du [contrat des échanges](31-MESSAGERIE-ENFANT.md) demeure, notamment le premier non-lu, la réponse à un message précis, les réactions et le masquage. [Décisions du parent, § 3](30-AJOUTS-DECIDES.md). Aucun accès aux conversations d’autres applications.

### Qui peut encore lire quoi ?

| Situation | Protection et limite |
|---|---|
| Copie de la base, des sauvegardes ou du stockage de fichiers, hébergeur ou administrateur qui consulte les données | Les contenus protégés et les clés secrètes ne sont pas lisibles. Les métadonnées et les anciens échanges en clair le restent. HTTPS, accès privé, règles par ligne et authentification restent indispensables. |
| Serveur qui change une clé, un fichier ou la destination | Les deux appareils vérifient leur association hors du serveur. L’application contrôle ensuite les signatures, le contexte et l’intégrité avant affichage. Le serveur peut encore bloquer, retarder, supprimer ou présenter une vue ancienne des échanges. |
| Compte parent usurpé | Une connexion seule ne suffit pas pour déchiffrer. Elle peut toutefois exposer l’ancien clair et les métadonnées ou permettre des actions sur le compte. Maintenir le second facteur et la réauthentification. |
| Appareil ouvert ou infecté, extension malveillante, parent autorisé, copie d’écran, export ou feuille volée avec accès aux données de secours | Le clair peut être lu ou conservé. Un retrait ne reprend pas une copie déjà obtenue. |
| Page parent ou mise à jour Android malveillante | Elle peut lire avant chiffrement ou après ouverture, utiliser une clé locale et intercepter les mots. La vérification mutuelle suppose deux applications honnêtes. |

Sur le web, une clé non exportable limite la copie par l’API. Un script de la page peut toujours demander à cette clé de travailler. Isoler la console sur une origine dédiée, sans autre projet sous la même origine, sans script distant, publicité ni analyse de session. Limiter scripts et destinations réseau par une politique CSP stricte, traiter les textes comme du texte, figer les dépendances, contrôler les mises à jour du service worker, protéger la publication par revue indépendante et artefacts vérifiables. Vérifier les en-têtes réellement servis par l’hébergement. Une personne capable de remplacer la page entière peut aussi remplacer ses contrôles. À terme, un client parent signé distribué séparément réduit ce risque.

Références techniques — [W3C, risques de WebCrypto](https://www.w3.org/TR/webcrypto/#security-considerations), [CSP](https://www.w3.org/TR/CSP3/).

### Relecture des dessins

Les neuf écrans HTML de [3a, branche design](https://github.com/Midoubiba2024/controle-parental/tree/docs/design-parent-gemini/docs/maquettes/design-parent-2/3a-messagerie-chiffree) ont été relus, variantes claires et sombres comprises.

- **Mise en route, ordinateur et téléphone.** Garder l’avertissement web et les douze mots. Retirer « Imprimer » (file d’impression, PDF, imprimante distante), vérifier la feuille entière au lieu de trois positions fixes. Inclure les documents sur mobile. Remplacer la promesse de réception automatique par « Un parent doit vérifier chaque téléphone une fois ». Le SOS n’attend jamais une clé. Éviter « il part toujours, quoi qu’il arrive ».
- **Nouvel appareil et secours.** Les dessins inversent le sens du scan selon l’adulte. Uniformiser le parcours, ajouter la copie manuelle et la confirmation réciproque. Un scan seul ne suffit pas. Une nouvelle phrase ne rend pas inutilisable une ancienne sauvegarde déjà copiée. Un appareil peut n’avoir qu’une partie de l’historique.
- **Conversation parent et enfant.** Distinguer le clair antérieur, le contenu protégé et la bulle impossible à ouvrir. Éviter « personne d’autre » et « dès que » sans condition. Il n’y a pas de clé commune à toute la famille. Garder l’enfant hors des réglages et indiquer quand appeler le parent.
