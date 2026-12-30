# LOT 5 — Gestion à distance & communication (tranche 1)

> Suite de L2. Cette tranche livre la **messagerie interne** parent↔enfant et
> l'ancienne accélération FCM des commandes (retirée au LOT 14). Le **verrouillage/pause visible** (H1) et
> les **demandes/approbations** (H3) sont déjà livrés en L2 (`commands`,
> `requests`). Respecte la ligne rouge : messagerie propriétaire uniquement,
> jamais d'interception d'apps tierces ; urgence 112 jamais entravée.

## 1. Livré dans cette tranche

### Backend (migration additive `0011`)
- `messages` — fil parent↔enfant par enfant (`sender` contraint à `parent`/`child`
  pour empêcher l'usurpation), `read_at` (accusé de lecture). RLS 100 % : parent
  R/W sa famille, enfant lit/écrit **son** fil. Pas de contenu de tiers, pas de
  pièces jointes dans cette tranche.

### Réveil par push : RETIRÉ (LOT 14)
- L'Edge Function `dispatch-push` (FCM) visait le téléphone de l'enfant, que
  l'application n'intègre pas et pour lequel aucun jeton ne pouvait être enregistré :
  elle n'a jamais rien pu envoyer, et c'était le dernier usage de `service_role`.
  Elle est **supprimée**, ainsi que ses appels dans la console.
- Les commandes et les messages sont relevés par le téléphone **toutes les ~15 s**
  (`SupervisionService`) ; c'est le seul chemin. Les commandes le sont toutes les ~3 s tant que
  le parent est actif dans son application ; en veille, cette relève attend le réveil du
  téléphone ([`27-DIRECT.md`](27-DIRECT.md), § 6 et § 11).
- Les notifications vers les **parents** sont décrites dans
  [`17-ALERTES-PARENT.md`](17-ALERTES-PARENT.md).

### Console parent
- Onglet **Messages** : fil de discussion (bulles regroupées par auteur, séparateurs par jour,
  émojis seuls en grand, coches envoyé/lu, 4 thèmes locaux sur les jetons du thème, recherche
  branchée sur le retour d'étape `useStepValue`, son discret après premier geste utilisateur,
  Entrée pour envoyer / Maj+Entrée pour aller à la ligne, sélecteur d'émojis, pièces jointes
  Lot B, bascule « À l'écran, tout de suite » à côté d'« Envoyer », période « Aujourd’hui » par
  défaut via le modèle partagé avec accès aux messages plus anciens — Lot D, P21/P1/P2) et carte
  « Applications de messagerie » (« Aujourd’hui » par défaut, jour sélectionné sur `useStepValue`).
  Aucun micro/caméra, aucun GIF/aperçu externe, aucun appel réseau hors Supabase. `typecheck` + `build` OK.

### Application enfant (relue, non compilable ici)
- `SupervisionService` récupère les nouveaux messages du parent au même rythme que
  les commandes et affiche une **notification visible** (canal « Messages des
  parents »), puis marque lu + avance un filigrane (`SupervisionStore.messageWatermark`).
  `PolicyClient.newParentMessages` / `markMessagesRead`.

### Durcissement attaché
- Tests unitaires JVM du **`PolicyEngine`** (L2) : exemption 112, always_allow,
  pause, Downtime/plages/École, vacances, blocages app/catégorie, quotas
  (app/catégorie/global + bonus), fenêtres franchissant minuit. (Non exécutés ici :
  pas de SDK/Gradle — à lancer en CI/Android Studio.)
- Migration `0010_cleanup_l1_residuals.sql` : nettoyage des résidus L0/L1 (sonde
  `_l1_write_probe`, colonne `comm_events.counterparty_label`, trigger 0003). ⚠️
  **DESTRUCTIF → à appliquer via SQL Editor / `supabase db push`** (les DROP
  timeout par le MCP). Idempotent (IF EXISTS).

## 1 bis. Fiabilité des commandes (LOT 13d)

Détail dans `docs/15-LOT13-FIABILITE.md`. En résumé :

- **Date limite appliquée** : durée de vie fixée par le serveur selon le type
  (verrouillage 15 min, sonnerie et position 10 min, pause et message 2 h, reprise
  7 jours). Le téléphone n'exécute jamais une commande échue ; le serveur marque
  aussi les commandes échues (`app.expire_stale_commands`, pg_cron).
- **Statuts** : envoyée → reçue → exécutée / échec (avec la raison) / expirée. La
  console affiche ce qui s'est réellement passé (écran verrouillé ou simple pause,
  pourquoi aucune position n'a été envoyée…).
- **Pause avec durée** (15, 30, 60 minutes ou jusqu'à reprise), appliquée par le
  téléphone même hors ligne.
- **Faire sonner** : flux alarme (même en silencieux), 60 s au plus, notification
  « Arrêter la sonnerie ».
- **Message** : toujours envoyé comme une commande `message` à part, affichée en
  **notification** sur le téléphone, avec son propre compte rendu (« affiché » ou
  « notifications coupées »). Écrit avant « Pause » ou « Verrouiller », il part juste
  après la commande. Avec un vrai verrouillage de l'écran, aucune pause n'est posée :
  l'enfant voit le message dans la notification en déverrouillant. L'écran de pause
  pourra aussi le montrer (`PolicyCache.pauseInfo()`, affichage par le LOT 13a).
- **Repli** : quand le service de supervision ne tourne pas, une tâche de fond
  relève quand même les commandes (toutes les 15 min).

## 2. Tranches L5 suivantes (non livrées ici)

- **Code parent hors-ligne (V2)** : déverrouiller/accorder du temps sans réseau.
  Nuance de sécurité à traiter : la vérification hors-ligne exige le hash du code
  sur l'appareil, or l'enfant peut lire ses propres lignes (RLS) et brute-forcer
  un code court. Design retenu pour la prochaine tranche : hash **non exposé au
  compte enfant** (lecture via Edge Function réservée à l'appareil enrôlé, ou
  distribution chiffrée liée à l'appareil), codes courts à **usage unique + TTL**,
  robustesse réelle en mode **Renforcé** (stockage non lisible par l'enfant).
- **Contacts autorisés / blocage de contacts (V1/V11)** : nécessite une approche
  call-screening/`RoleManager` + listes ; déclaration Play. À cadrer séparément.
- **Compose côté enfant** d'une réponse dans le fil (actuellement : notification
  de réception ; le sens enfant→parent existe en base/RLS).
- **Verrouillage avec message personnalisé** (V16) : le message part comme une
  commande `message` séparée juste après « Verrouiller » / « Pause » et arrive en
  notification (LOT 13d) ; son affichage sur l'écran de pause lui-même relève du LOT 13a.
