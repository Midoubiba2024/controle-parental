# Messagerie de l'enfant : contrat commun

Validée par le parent le 2 janvier 2027, à partir de la maquette `docs/maquettes/messagerie-enfant/`. Ce contrat est
partagé par le serveur, l'application parent et l'application enfant : on ne le change qu'ici.

## Ce que l'enfant peut faire

Recherche, choix de la période, non lus, messages plus anciens, pièces jointes (photo, vidéo, document, vocal), smileys
et émojis, réponse à un message précis, réaction, effacement d'un message, de plusieurs ou de tout l'historique.
À 6 ans, l'essentiel en gros et le reste dans « Plus » ; à 12 ans, tout est visible.

## Règles

1. **Effacer côté enfant = masquer.** Le message disparaît de tous les téléphones de l'enfant ; les parents gardent leur
   copie. L'enfant le lit avant de confirmer. L'application parent n'affiche pas qu'un message a été masqué.
2. Un message effacé par un parent reste effacé pour tous, comme aujourd'hui.
3. Un masquage ne change pas l'état « lu » et n'est pas réversible par l'application.
4. « Tout effacer » s'arrête au dernier message affiché au moment de la confirmation : un message arrivé entre-temps reste.
5. Une réaction par personne et par message, à choisir parmi ❤️ 👍 😂 🤲 😮. Ni notification ni alerte.
6. La conversation s'ouvre sur le premier message non lu, sans cacher les précédents.
7. Ni SOS ni 112 sur cette page : ils restent sur l'Accueil.
8. Un ancien téléphone ou un ancien serveur continue de fonctionner : champ absent = rien à afficher.
   Limite passagère : un ancien téléphone (avant cette mise à jour) peut réafficher un message « à l'écran » masqué ailleurs, jusqu'à sa mise à jour.

## Serveur (migration 0121)

- Le fil appartient à l'enfant ; la borne d'appairage est appliquée par l'application, comme avant 0121.
- `messages.reply_to uuid null` : message cité, du même enfant (vérifié à l'insertion ; l'enfant ne peut pas citer un message qu'il a déjà masqué). Sans clé étrangère : si le message
  cité n'est plus lisible (effacé, ou masqué par l'enfant), l'application écrit « Message effacé ».
- `messages.child_hidden_at timestamptz null` : jamais modifiable directement. La lecture par l'enfant (RLS) exclut les
  messages masqués, et leurs pièces jointes (table et stockage).
- `public.message_reactions(message_id, family_id, child_id, author_kind 'parent'|'child', user_id, emoji, created_at)`,
  clé `(message_id, user_id)`, supprimée avec le message. Lecture : mêmes personnes que le message ; écriture par RPC.
- `public.message_react(p_message uuid, p_emoji text)` : pose ou remplace la réaction de l'appelant ; `null` la retire.
- `public.messages_hide_for_child(p_ids uuid[] default null, p_until timestamptz default null) returns integer` : réservé
  au téléphone de l'enfant, pour ses seuls messages ; l'un ou l'autre des deux paramètres ; rend le nombre de messages
  masqués ; rejouable sans effet.
- Export RGPD, conservation et nettoyage : les réactions suivent leur message.

## Émojis

Une seule liste, celle de `apps/parent-web/src/lib/emojiData.ts`. L'application enfant en garde une copie, avec un
contrôle automatique d'égalité dans la CI. Les derniers utilisés restent sur l'appareil.
