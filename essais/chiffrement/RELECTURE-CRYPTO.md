# Relecture indépendante de la cryptographie

Relecture du 2 janvier 2027 par une autre IA que l'auteur du code, sur `8221ea63`. Elle porte sur
`hpke-solution-b.ts`, `HpkeSolutionB.kt`, la messagerie, le format binaire et le rangement des clés.

**Avis : oui, on peut programmer la messagerie sur cette base, à condition de traiter les points A à D
avant d'activer quoi que ce soit.** Cette relecture ne remplace pas un audit par un spécialiste.

## Ce qui est correct

- **HPKE (RFC 9180, mode Base)** : étiquettes, `suite_id`, ordre des dérivations, nonce et export conformes
  sur le web et sur Android. Point reçu contrôlé (format, corps, courbe) avant tout calcul.
- **Secret commençant par zéro** (1 échange sur 256) : il garde ses 32 octets avec WebCrypto, Java et
  Conscrypt. Valeur attendue calculée hors du code relu (`vecteurs/ecdh-zero-de-tete.json`).
  Non prouvé avec une clé rangée dans AndroidKeyStore.
- **Messages** : une clé par message (sel de 32 octets), IV aléatoire, en-tête complet authentifié,
  signature vérifiée avant le déchiffrement.
- **Fichiers** : bloc retiré, échangé, répété ou fin coupée, tout est refusé. Rien n'est rendu avant la fin.

## Défauts trouvés et corrigés

Essais : `RelectureCryptoTest.kt` et `verifier-relecture.mjs`, rouges avant, verts après.

| Gravité | Défaut | Conséquence | Correction |
|---|---|---|---|
| Important | La vérification ne comparait pas le rôle, l'installation ni l'appairage au registre, et l'auteur était facultatif | Un parent pouvait signer un message « de Léa » avec sa propre clé | `SignataireApprouve` obligatoire : les quatre champs viennent du registre, jamais du message reçu |
| Important | Android : `pos + n` débordait pour une longueur annoncée de 2 Go (constaté avec Java 17 : `OutOfMemoryError`, pas un simple refus) | Un message piégé de 9 octets pouvait arrêter l'application de l'enfant, donc aussi sa supervision | Contrôle par soustraction |
| Mineur | UTF-8 invalide remplacé en silence sur Android, marque invisible en tête effacée sur le web | Le même message accepté d'un côté et refusé de l'autre | Lecture stricte et identique des deux côtés |
| Mineur | Nombre de pièces annoncées non comparé au nombre d'empreintes signées | Une pièce sans empreinte passait | Les deux nombres doivent être égaux |
| Mineur | Web : disque plein pendant l'enregistrement des clés (lu dans le code, pas d'essai) | Attente sans fin | L'annulation est traitée comme une erreur |

## À traiter avant d'activer la messagerie

**A. Enveloppe signée.** Le mode Base ne dit pas qui a envoyé la clé. Sans signature, le serveur pourrait
fabriquer sa propre clé de conversation, l'envoyer à tous et tout lire. `docs/32` (§ 2) exige cette signature,
mais la preuve ne la programme pas encore. Une clé reçue sans signature d'un parent approuvé doit être
refusée, avec un essai.

**B. Liaison par QR, dans les deux sens.** Un QR affiché par l'enfant prouve sa clé au parent, mais rien ne
prouve le parent à l'enfant, qui n'a pas de caméra. Correction dans `docs/32` : le QR contient aussi un secret
de 128 bits à usage unique, jamais envoyé au serveur. Le parent s'en sert pour authentifier sa réponse.

**C. Code court.** C'est chaque appareil, et non le serveur, qui garde l'engagement reçu et refuse tout
remplacement avant de révéler son aléa. Il compte aussi lui-même l'essai unique.

**D. Message renvoyé deux fois.** La vérification accepte deux fois les mêmes octets, c'est normal. Le
tri des doublons doit se faire par conversation et UUID, jamais par signature : une signature ECDSA valide
peut être réécrite sous une deuxième forme valide.

## Règles pour le code définitif

- Retirer les paramètres réservés aux essais (`seqForce`, `paireEphemere`, `aleasTest`, `selForce`, `ivForce`)
  et ne pas exposer les secrets bruts de `etat`.
- Ne jamais recréer une clé si une clé existe déjà : la création actuelle la remplace sans prévenir.
- Android 8 à 11 : écrire le fichier de clé de façon atomique, sinon une coupure pendant l'écriture la perd.
- Borner la taille d'un message avant de le décoder.
- Refuser à l'envoi un texte mal formé (demi-émoji) : le web et Android l'écrivent différemment.

## Pas encore écrit, donc pas relu

Registre signé, descripteurs de pièces, liaison des appareils, feuille de secours, révocation. À relire de la
même façon quand ils existeront.
