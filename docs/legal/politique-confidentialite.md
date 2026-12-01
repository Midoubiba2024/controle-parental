<!-- Fichier GÉNÉRÉ depuis apps/parent-web/src/i18n/locales/fr.ts (clé legal.policy) : ne pas modifier ici. -->
<!-- Régénérer : cd apps/parent-web && npm run legal:export -->

# Politique de confidentialité

Version du 2026-12-01. Texte affiché dans la console parent, page Confidentialité.

## 1. Qui est responsable de vos données

Ce service de contrôle parental est installé et administré par votre famille, pour votre famille. Le responsable du traitement est le parent propriétaire de la famille dans la console.

Les données sont hébergées chez Supabase, dans un centre de données situé à Paris (Union européenne). La console parent est une page web publiée sur GitHub Pages.

Il n’y a ni publicité, ni mesure d’audience, ni revente, ni partage des données de l’enfant avec qui que ce soit.

## 2. Ce que le service enregistre sur l’enfant

Uniquement des informations générales et des totaux, jamais de contenu :

- Le profil : prénom, date de naissance, tranche d’âge.
- Le temps d’écran : pour chaque application et chaque jour, la durée, le nombre d’ouvertures, l’heure de la dernière utilisation et le type d’application.
- La liste des applications installées, avec leur date d’installation.
- L’état de l’appareil : modèle, batterie, espace libre, et si les autorisations de l’application enfant sont actives.
- Les appels, si l’enfant donne l’accès : type d’appel, date, heure et durée. Le numéro est remplacé par un code ; ni nom de contact, ni contenu.
- La position, seulement si un parent l’a activée : à la demande, ou régulièrement si le suivi régulier est choisi ; et pendant un SOS déclenché par l’enfant.
- Les entrées et sorties des zones créées par un parent, si les alertes de zones sont activées.
- Le filtrage web : le nom des sites bloqués, leur type et l’heure. Tous les sites visités (nom et heure seulement) uniquement si un parent active le journal complet.
- L’analyse de bien-être, pour un préado ou un ado seulement et si un parent l’active : le texte des notifications est analysé sur l’appareil et n’en sort jamais ; seule une alerte est transmise (catégorie, gravité, application concernée, nombre, heure).
- Les demandes de l’enfant, les messages échangés avec ses parents dans l’application, les alertes SOS.
- Les règles choisies par les parents, les accords enregistrés et le journal des actions.

## 3. Ce que le service n’enregistre jamais

- Le contenu des messages, des appels et des notifications.
- Les pages web consultées et leur contenu.
- Le nom des contacts.
- Les mots de passe et ce qui est tapé au clavier.
- L’image de l’écran, de la caméra ou le son du micro.

L’application n’est jamais cachée : une notification permanente indique à l’enfant que la supervision est active, et l’écran « Mes données » lui montre ce qui est partagé. L’appel d’urgence (112) n’est jamais bloqué.

## 4. Ce que le service enregistre sur les parents

- L’adresse e-mail et le mot de passe du compte (le mot de passe est conservé sous forme chiffrée par Supabase), et, si vous l’activez, la double authentification.
- Le nom affiché que vous choisissez et votre rôle dans la famille.
- Vos préférences d’affichage.
- Le journal de vos actions : réglages modifiés, commandes envoyées à l’appareil, exports, et ouverture des pages sensibles depuis la console (carte, historique des sites, alertes de sécurité ado, journal des appels).
- L’adresse e-mail d’une personne que vous invitez, le temps de l’invitation.

Supabase garde aussi des journaux techniques des connexions (dont l’adresse internet), selon ses propres durées.

## 5. Pourquoi, et sur quelle base

Le service aide les parents à protéger et accompagner leur enfant mineur. Il repose sur l’autorité parentale et sur l’information de l’enfant : avant tout appairage, le parent atteste exercer l’autorité parentale et avoir expliqué à l’enfant ce que fait l’application, avec la notice adaptée à son âge. À partir de 15 ans, l’accord du jeune lui-même compte.

Le serveur sait déjà enregistrer la réponse de l’enfant depuis son appareil ; l’écran correspondant arrivera avec une prochaine mise à jour de l’application enfant. En attendant, c’est au parent de recueillir son avis.

Les fonctions les plus sensibles (analyse de bien-être, journal complet des sites, suivi régulier de la position) sont éteintes par défaut. Les activer enregistre l’accord du parent qui le fait ; l’enfant en est informé dans « Mes données ».

## 6. Qui peut voir ces données

- Les adultes de la famille (propriétaire, parent, tuteur) invités par le propriétaire.
- L’enfant, pour ses propres données, depuis son appareil.
- La personne qui administre l’hébergement du service pour la famille a un accès technique à la base de données.
- Supabase (hébergement) et GitHub (publication de la console) agissent comme prestataires techniques.
- Le fond de carte vient d’OpenStreetMap : pour l’afficher, le navigateur du parent demande les images de la zone regardée aux serveurs d’OpenStreetMap, qui voient donc cette zone et l’adresse internet du parent, jamais l’identité de l’enfant.

Personne d’autre. Un adulte qui a activé la double authentification ne peut rien lire sans son code, même avec son mot de passe.

## 7. Combien de temps

Les données anciennes sont effacées automatiquement chaque jour :

- État de l’appareil, commandes : 30 jours.
- Positions et sites : la durée choisie par le parent, 30 jours par défaut, un an au plus.
- Appels, zones, alertes : 90 jours.
- Temps d’écran, bonus, demandes traitées : 180 jours.
- Messages, SOS, demandes sur les données une fois traitées : un an.
- Journal des actions : deux ans. Quand un enfant est supprimé, ses entrées perdent son prénom, le lien vers lui et leur détail : seule reste la trace de ce qu’ont fait les adultes (qui, quoi, quand).
- Applications désinstallées : 90 jours après la désinstallation.
- Codes d’appairage et invitations : 30 jours après usage ou expiration ; essais de codes : 24 heures.
- Profil, liste des applications installées, règles, accords et demandes en attente : tant que le profil existe.

Le détail figure dans la page Confidentialité de la console.

## 8. La fin de la supervision à 18 ans

La supervision s’arrête automatiquement le jour des 18 ans de l’enfant : ses appareils sont retirés, plus rien n’est recueilli, et un nouvel appairage est refusé. Les parents sont prévenus 90, 30 et 7 jours avant. Les données restantes suivent les durées ci-dessus, et le profil est effacé 90 jours après l’arrêt.

## 9. Vos droits et ceux de l’enfant

Depuis la console, un parent peut à tout moment : télécharger toutes les données d’un enfant (fichier brut et version lisible), corriger son prénom et sa date de naissance, supprimer un enfant, supprimer la famille, supprimer son propre compte. Par sécurité, ces trois suppressions demandent de confirmer son identité juste avant (mot de passe, ou code à 6 chiffres si la double authentification est active).

L’enfant a les mêmes droits sur ses données : il peut demander à ses parents une copie ou un effacement. Le serveur est prêt pour qu’il le fasse aussi depuis son appareil ; cet écran arrivera avec une prochaine mise à jour de l’application enfant. Il faut lui répondre dans un délai d’un mois, et expliquer un refus.

Vous pouvez aussi vous adresser à la CNIL (www.cnil.fr) si vous estimez que vos droits ne sont pas respectés.

## 10. Évolution de ce texte

Ce texte porte une date de version. S’il change sur le fond, la nouvelle version est datée et les accords déjà enregistrés gardent la trace de la version acceptée.
