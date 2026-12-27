<!-- Fichier GÉNÉRÉ depuis apps/parent-web/src/i18n/locales/fr.ts (clé legal.policy) : ne pas modifier ici. -->
<!-- Régénérer : cd apps/parent-web && npm run legal:export -->

# Politique de confidentialité

Version du 2026-12-26. Texte affiché dans la console parent, page Confidentialité.

## 1. Qui est responsable de vos données

Ce service de contrôle parental est installé et administré par votre famille, pour votre famille. Le responsable du traitement est le parent propriétaire de la famille dans la console. Pour toute question, adressez-vous à lui, puis à la personne qui administre l’hébergement du service.

Les données sont hébergées chez Supabase (société américaine), dans son centre de données de Paris (Union européenne). La console parent est une page web publiée sur GitHub Pages. Les e-mails du compte (confirmation, mot de passe oublié) passent par le service d’envoi d’e-mails choisi par la personne qui administre l’hébergement. L’invitation d’un adulte peut partir par ce même service : elle porte son adresse, le nom affiché de l’adulte qui invite (à défaut son adresse e-mail) et le code d’invitation, jamais le nom de la famille ni celui d’un enfant.

Il n’y a ni publicité, ni mesure d’audience, ni revente, ni partage des données de l’enfant à des fins commerciales.

## 2. Ce que le service enregistre sur l’enfant

Surtout des informations générales et des totaux. Seule exception : les messages écrits dans l’application entre les parents et l’enfant sont gardés en entier, pour que chacun puisse les relire.

- Le profil : prénom, date de naissance, tranche d’âge.
- Le temps d’écran : pour chaque application et chaque jour, la durée, le nombre d’ouvertures, l’heure de la dernière utilisation et le type d’application.
- La liste des applications installées, avec leur date d’installation.
- L’état de l’appareil : modèle, batterie, espace libre, et si les autorisations de l’application enfant sont actives ; si l’heure du téléphone a été changée de plus de 5 minutes depuis l’appairage, de combien (l’écart seulement).
- Les appels, seulement si l’enfant l’accepte dans son application : type d’appel (reçu, passé, manqué, refusé ou bloqué), date, heure, durée et les 4 derniers chiffres du numéro. Le téléphone envoie le numéro au serveur, qui n’en garde que ces 4 chiffres et un code, toujours le même pour un même numéro. Aucun chiffre n’est gardé pour un numéro de moins de 8 chiffres, un numéro en 08 ou un appel par Internet. Les parents ne voient jamais le numéro entier, ni un nom de contact, ni ce qui est dit. Ils peuvent toutefois reconnaître un correspondant, par exemple s’ils ont déjà son numéro, et la personne qui administre l’hébergement a les moyens techniques de retrouver un numéro à partir de son code.
- La position, seulement si un parent l’a activée : quand un parent la demande, quand la batterie est presque vide, ou régulièrement si le suivi régulier est choisi ; et pendant un SOS déclenché par l’enfant, même si le partage est éteint. Pour un enfant ajouté avant cette version du service, la position à la demande et les alertes de zones restent actives comme avant : la console invite le parent à vérifier ce réglage.
- Les entrées et sorties des zones créées par un parent, si les alertes de zones sont activées.
- Le filtrage web : le nom des sites bloqués, leur type et l’heure. Tous les sites visités (nom et heure seulement) uniquement si un parent active le journal complet, jamais avant 11 ans. L’état du filtrage (actif ou coupé).
- L’analyse de bien-être, pour un préado ou un ado seulement et si un parent l’active : le texte des notifications est analysé sur l’appareil et n’en sort jamais ; seule une alerte est transmise (catégorie, gravité, application concernée, nombre, heure), ainsi que l’état de l’analyse et ses pauses.
- Les demandes de l’enfant, les messages que ses parents lui écrivent dans l’application, les alertes SOS.
- Avec un SOS qu’il déclenche lui-même, et seulement s’il le choisit : un court message (message tout prêt ou texte de 200 caractères au plus) et jusqu’à 3 photos qu’il choisit dans sa galerie ou qu’il prend lui-même avec l’appareil photo du téléphone. L’application n’a pas accès à la caméra et ne prend jamais de photo elle-même. Les photos sont réduites et débarrassées de leurs informations cachées (position, date, modèle du téléphone) avant d’être envoyées.
- Le numéro du téléphone de l’enfant, si un parent l’enregistre (pour l’appeler en un geste depuis la console).
- Les alertes envoyées aux parents à partir de ces informations (SOS et fin du SOS, arrivée ou départ d’une zone, demande ou message de l’enfant, batterie presque vide, protection coupée ou contournée, nouvelle application, appareil sans nouvelles depuis une journée ou retiré, alerte de bien-être) : type, heure et court détail (nom de la zone ou de l’application, niveau de batterie, catégorie et gravité) ; jamais le texte d’un message, sauf le message que l’enfant joint lui-même à son SOS. Pour chaque alerte, l’état de la notification et, pour chaque parent, s’il l’a lue.
- Les règles choisies par les parents, les accords enregistrés (dont les demandes faites à l’enfant pour ses appels, et ses réponses) et le journal des actions.

## 3. Ce que le service n’enregistre jamais

- Le contenu des SMS, des appels, des autres messageries (WhatsApp, Snapchat…) et des notifications.
- Les pages web consultées et leur contenu.
- Le nom des contacts, et le numéro entier des personnes que l’enfant appelle ou qui l’appellent (seulement ses 4 derniers chiffres, si l’enfant partage ses appels).
- Les appels aux secours et aux numéros d’aide (112, 15, 17, 18, 114, 115, 119, 116 000, 116 006, 116 111, 3018, 3020, 3114, 3919…) : ils passent normalement, et l’application n’en transmet rien, pas même qu’ils ont eu lieu.
- Les mots de passe et ce qui est tapé au clavier.
- L’image de l’écran, de la caméra ou le son du micro. Seule exception : les photos que l’enfant choisit lui-même de joindre à son SOS (voir plus haut).

L’application n’est jamais cachée : une notification permanente indique à l’enfant que la supervision est active, et l’écran « Mes données » lui montre ce qui est partagé. L’appel d’urgence (112) n’est jamais bloqué.

## 4. Ce que le service enregistre sur les parents

- L’adresse e-mail et le mot de passe du compte (le mot de passe est conservé par Supabase sous une forme brouillée qui ne permet pas de le relire), et, si vous l’activez, la double authentification.
- Le nom affiché que vous choisissez et votre rôle dans la famille.
- Vos préférences d’affichage.
- Le journal de vos actions : réglages modifiés, commandes envoyées à l’appareil, exports, et ouverture des pages sensibles depuis la console (carte, historique des sites, alertes de sécurité ado, journal des appels).
- L’adresse e-mail d’une personne que vous invitez, jusqu’à 30 jours après la fin de l’invitation.
- Si vous recevez les alertes sur un appareil : l’adresse d’abonnement fournie par son navigateur, les clés qui servent à chiffrer les notifications, un nom d’appareil (par exemple « iPhone · Safari ») et les dates d’abonnement, du dernier envoi réussi et du dernier échec. Vos choix de notification par type d’alerte, les alertes que vous avez lues et quand ; pour un SOS, le parent qui l’a vu en premier.
- Si vous voulez être prévenu d’un SOS par SMS ou WhatsApp : vos numéros de téléphone, le nom vu par l’enfant (« Papa », « Maman »…), vos choix (SMS, WhatsApp, montrer le numéro à l’enfant pour son bouton « Appeler »), la date de vérification du numéro et, pour chaque envoi, son type, son canal, son état et son heure. Le code de vérification n’est jamais gardé en clair. Les numéros ne sont montrés à l’enfant qu’une fois vérifiés.

## 5. Pourquoi, et sur quelle base

Le service aide les parents à protéger et accompagner leur enfant mineur. Il repose sur l’autorité parentale et sur l’information de l’enfant : avant tout appairage, le parent atteste exercer l’autorité parentale et avoir expliqué à l’enfant ce que fait l’application, avec la notice adaptée à son âge. À partir de 15 ans, la réponse du jeune est enregistrée comme son consentement ; un refus est montré aux parents, qui doivent en tenir compte, mais n’arrête rien automatiquement. L’application demande cette réponse à l’enfant sur son appareil, après l’appairage.

Le détail des appels fait exception : rien n’est recueilli sans l’accord de l’enfant, donné dans son application. Un parent peut le lui demander, ou arrêter le partage, jamais accepter à sa place. L’enfant peut refuser, ou arrêter quand il veut, sans donner de raison : plus rien n’est alors recueilli. Avant 15 ans, il faut aussi qu’un parent ait accepté ces textes ; à partir de 15 ans, l’accord du jeune suffit, il est enregistré comme son consentement, et un accord donné avant cet âge ne compte plus.

Les fonctions les plus sensibles (analyse de bien-être, journal complet des sites, suivi régulier de la position) sont éteintes par défaut. Les activer enregistre l’accord du parent qui le fait ; l’enfant en est informé dans « Mes données ».

## 6. Qui peut voir ces données

- Les adultes de la famille (propriétaire, parent, tuteur) invités par le propriétaire.
- L’enfant, pour ses propres données, depuis son appareil.
- La personne qui administre l’hébergement du service pour la famille a un accès technique à la base de données.
- Supabase (hébergement) et GitHub (publication de la console) agissent comme prestataires techniques. Supabase garde des journaux techniques (dont l’adresse internet des appareils et des navigateurs), selon ses propres durées.
- Quand le filtrage web est actif, le téléphone de l’enfant demande l’adresse des sites autorisés au service Quad9 (fondation suisse) : Quad9 voit le nom de ces sites et l’adresse internet du téléphone, jamais le nom de l’enfant.
- Sur Android, la position est calculée par les services de localisation de Google présents sur le téléphone.
- Le fond de carte vient d’OpenStreetMap : pour l’afficher, le navigateur du parent demande les images de la zone regardée aux serveurs d’OpenStreetMap, qui voient donc cette zone et l’adresse internet du parent, jamais l’identité de l’enfant.
- Quand un parent cherche une adresse pour placer une zone de sécurité, le texte qu’il tape est envoyé au service public français des adresses (Géoplateforme de l’IGN), qui propose des adresses : ce service voit ce texte, l’adresse internet du parent et l’adresse du site de la console, jamais l’identité de l’enfant ni sa position. La console ne garde pas l’adresse tapée : seule la position de la zone est enregistrée.
- Si un parent active les notifications sur un appareil, chaque notification passe par le service de notification de son navigateur (Google, Mozilla, Apple ou Microsoft, selon le navigateur). Le message est chiffré pour ce seul appareil : ce service ne peut pas le lire ; il voit l’adresse d’abonnement de l’appareil, l’heure de l’envoi, un identifiant technique de l’alerte et si l’envoi est urgent (c’est le cas d’un SOS). Sur l’appareil du parent, la notification affiche le prénom de l’enfant et le type d’alerte (par exemple « SOS de Léa »), sans position ni détail, y compris sur l’écran verrouillé selon les réglages du téléphone.
- Si un parent choisit d’être prévenu d’un SOS par SMS ou par WhatsApp : ces messages passent par Twilio (société américaine, prestataire d’envoi), et, pour WhatsApp, par Meta (WhatsApp). Ils contiennent le prénom de l’enfant, l’heure du SOS, un lien vers la console (connexion requise), le texte des derniers messages que l’enfant a joints à son SOS et le nombre de photos jointes ; jamais sa position, jamais les photos elles-mêmes. Ils s’affichent sur l’écran du téléphone du parent, y compris verrouillé. Ces données peuvent être traitées hors de l’Union européenne : le transfert repose sur les garanties prévues par le RGPD (clauses contractuelles types de la Commission européenne, ou cadre de protection des données UE–États-Unis quand le prestataire y adhère). Le numéro du parent est aussi connu de ces prestataires. Un parent abonné Free Mobile peut aussi recevoir ces SMS par l’option gratuite « Notifications par SMS » de son propre abonnement : le SMS est alors remis directement par Free Mobile (opérateur français, sans transfert hors de l’Union européenne), sans passer par Twilio ; l’identifiant et la clé de cette option, saisis par le parent, sont gardés chiffrés et ne sont jamais réaffichés.
- Si un parent l’active explicitement pour son numéro, l’alerte d’un SOS peut aussi lui parvenir sur WhatsApp par CallMeBot, un service gratuit NON officiel (sans lien avec WhatsApp ni Meta), sans garantie de délai ni de confidentialité, qui peut traiter les données hors de l’Union européenne. Ce message ne contient que le prénom de l’enfant, l’heure du SOS et un lien vers la console (connexion requise) : jamais le texte de l’enfant, sa position, ses photos ni leur nombre. CallMeBot connaît aussi le numéro WhatsApp du parent. La clé de ce service, saisie par le parent, est gardée chiffrée et n’est jamais réaffichée.
- Si un adulte de la famille relie son compte Telegram (choix de chaque adulte, par un « bot » que la famille crée elle-même auprès de Telegram), l’alerte d’un SOS peut aussi lui parvenir par Telegram, un service gratuit situé hors de l’Union européenne (Telegram Messenger). Ce message ne contient que le prénom de l’enfant, l’heure du SOS et un lien vers la console (connexion requise) : jamais le texte de l’enfant, sa position, ses photos ni leur nombre. Telegram connaît le compte Telegram de l’adulte qui reçoit l’alerte. Le jeton du bot, saisi par un parent, et l’identifiant de la conversation sont gardés chiffrés et ne sont jamais réaffichés.

Personne d’autre que ces prestataires. Un adulte qui a activé la double authentification ne peut rien lire sans son code, même avec son mot de passe, ni abonner un appareil à ses alertes.

## 7. Combien de temps

Les données anciennes sont effacées automatiquement par une tâche quotidienne du serveur (la page Confidentialité de la console indique son dernier passage) :

- État de l’appareil, commandes : 30 jours.
- Positions et sites : la durée choisie par le parent, 30 jours par défaut, un an au plus.
- Appels, zones, alertes (dont celles de la page « Alertes » des parents, avec leur état lu ou non lu) : 90 jours. Si l’enfant arrête de partager ses appels, ceux qui l’étaient déjà restent visibles jusque-là, sauf si un parent les efface avant.
- Demandes faites à l’enfant pour ses appels : un an après sa réponse ou leur annulation. Réglage de ce partage sur un téléphone retiré : un an.
- Temps d’écran, bonus, demandes traitées : 180 jours.
- Messages, SOS et leurs alertes, demandes sur les données une fois traitées : un an. Les messages joints par l’enfant à son SOS et la trace des SMS / WhatsApp envoyés pour ce SOS suivent le SOS : un an.
- Photos jointes par l’enfant à un SOS : 30 jours.
- Numéros de téléphone des parents : tant que le parent les garde (un numéro jamais vérifié : 30 jours), avec les clés des services d’envoi gratuits (Free, CallMeBot) que le parent y a enregistrées, effacées avec le numéro ou dès que le parent les retire. Bot Telegram de la famille et comptes Telegram reliés : jusqu’à leur retrait par un parent (ou le départ de l’adulte, l’effacement de son compte ou de la famille) ; code de liaison Telegram : effacé dès qu’il sert, au plus tard un jour après son expiration (10 minutes). Numéro de l’enfant : tant que le profil existe. SMS d’essai et codes de vérification envoyés : 30 jours ; trace des demandes de code (pour limiter les envois) : 24 heures.
- Notifications envoyées aux appareils des parents (file d’envoi) : 7 jours. Appareil abonné aux notifications : jusqu’à son retrait, ou 30 jours après l’expiration de son abonnement. Choix de notification : tant que le compte du parent existe.
- Journal des actions : deux ans. Quand un enfant est supprimé, ses entrées perdent son prénom, le lien vers lui et leur détail : seule reste la trace de ce qu’ont fait les adultes (qui, quoi, quand).
- Applications désinstallées : 90 jours après la désinstallation.
- Pauses de l’analyse de bien-être : 90 jours après leur fin.
- Notes sur l’âge : 90 jours après lecture, un an au plus.
- Codes d’appairage et invitations : 30 jours après usage ou expiration ; essais de codes : 24 heures.
- Profil, liste des applications installées, règles, état du filtrage et de l’analyse, accords et demandes en attente : tant que le profil existe.

Le détail figure dans la page Confidentialité de la console.

## 8. La fin de la supervision à 18 ans

La supervision s’arrête automatiquement le jour des 18 ans de l’enfant, d’après sa date de naissance (obligatoire dans la console) : ses appareils sont retirés, plus rien n’est recueilli, et un nouvel appairage est refusé. Les parents sont prévenus 90, 30 et 7 jours avant. Les données restantes suivent les durées ci-dessus, et le profil est effacé 90 jours après l’arrêt (le journal garde, sans le prénom, la trace des actions des adultes).

## 9. Vos droits et ceux de l’enfant

Depuis la console, un parent peut à tout moment : télécharger toutes les données d’un enfant (fichier brut et version lisible), corriger son prénom et sa date de naissance, supprimer un enfant, supprimer la famille, supprimer son propre compte. Par sécurité, ces trois suppressions demandent de confirmer son identité juste avant (mot de passe, ou code à 6 chiffres si la double authentification est active).

L’enfant a les mêmes droits sur ses données : il peut demander à ses parents une copie ou un effacement, de vive voix ou depuis son appareil, dans « Mes données ». Il faut lui répondre dans un délai d’un mois, et expliquer un refus.

Vous pouvez aussi vous adresser à la CNIL (www.cnil.fr) si vous estimez que vos droits ne sont pas respectés.

## 10. Évolution de ce texte

Ce texte porte une date de version. S’il change sur le fond, la nouvelle version est datée et les accords déjà enregistrés gardent la trace de la version acceptée.
