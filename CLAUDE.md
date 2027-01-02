# Contrôle parental familial — repères pour les sessions de développement

Suite de contrôle parental **100 % transparente et légale** pour une famille (enfants de
6 et 12 ans) :

- `apps/child-android` — application enfant Android (Kotlin/Compose, minSdk 26, targetSdk 35) ;
- `apps/parent-web` — console parent web (React/TypeScript), publiée sur GitHub Pages à
  chaque fusion sur `main` ;
- `supabase/` — serveur Supabase (migrations numérotées, RLS partout, RPC) ;
- `e2e/telephone-virtuel` — essais de bout en bout sur émulateur (docs/16-TELEPHONE-VIRTUEL.md).

À lire en premier : `docs/30-AJOUTS-DECIDES.md` (fiche mémoire : tout ce que le parent a décidé d'ajouter,
à tenir à jour à chaque décision).

À lire avant de coder : `docs/01-CAHIER-DES-CHARGES.md`, `docs/02-CONFORMITE.md`,
`docs/14-APPAIRAGE.md`, `docs/10-INSTALLATION.md`, `docs/16-TELEPHONE-VIRTUEL.md`.

## Règles non négociables

1. **Jamais** de capture caméra / micro / écran, d'enregistrement d'appels, de lecture du
   CONTENU des messages ou appels de tiers, de keylogger, de service d'accessibilité, ni
   de mode caché dans l'APPLICATION. (Les outils de test — UI Automator, captures d'écran
   de l'émulateur par adb — vivent uniquement dans le code de test et la CI, jamais dans
   l'APK livré.)
   **Première exception, approuvée par le parent** : dans un SOS qu'il déclenche lui-même,
   l'enfant peut joindre 1 à 3 photos qu'il choisit (sélecteur de photos du système) ou qu'il
   prend lui-même avec l'appareil photo du système. L'application ne demande jamais
   l'autorisation CAMERA, ne prend jamais de photo elle-même, jamais automatiquement ni en
   arrière-plan (détail et garde-fous : `docs/02-CONFORMITE.md` §2 bis).
   **Deuxième exception, approuvée par le parent** : dans la messagerie interne, l'enfant ou
   le parent peut joindre à un message qu'il envoie lui-même des images, une courte vidéo, un
   message vocal ou un document. L'application enfant utilise les sélecteurs du système et le
   dictaphone du téléphone. Elle ne demande jamais CAMERA, RECORD_AUDIO ni d'accès large aux
   fichiers et ne filme ni n'enregistre elle-même. Dans l'application parent uniquement, le
   parent peut aussi enregistrer sa propre voix sur son appareil par un geste explicite dans
   la conversation (60 s maximum), puis écouter et décider de l'envoi. Dans les deux applications,
   aucun enregistrement automatique, en arrière-plan ou à distance, aucun envoi automatique de
   vocal (détail et garde-fous dans `docs/02-CONFORMITE.md` §2 bis).
   **Troisième exception, approuvée le 2 janvier 2027** : dans « Mon style », sur appui
   explicite, l'enfant peut choisir une photo de profil dans le sélecteur système ou la
   prendre lui-même avec l'appareil photo du système. Un parent peut la choisir dans sa
   galerie. Validation du recadrage avant partage familial, retrait par l'un ou l'autre.
   Jamais de permission CAMERA, de capture par l'application, automatique ou à distance.
2. **Invariants à vérifier par des tests** :
   - (a) aucune restriction active sans signal visible pour l'enfant ;
   - (b) aucune collecte ni analyse sans notification de supervision VISIBLE — seul le SOS
     déclenché par l'enfant passe toujours ;
   - (c) aucune donnée d'avant l'appairage, d'une coupure observée ou d'un autre appairage ;
   - (d) analyse de bien-être : profils préado / ado uniquement.
3. **L'appel d'urgence (112) n'est JAMAIS bloqué ni recouvert.** Les tests ne composent
   JAMAIS réellement le 112 : ils vérifient seulement que le composeur s'ouvre avec le
   numéro pré-rempli, et utilisent un numéro fictif pour simuler un appel.
4. **Aucun secret** dans le dépôt, les journaux ou les PR. Les clés d'un Supabase LOCAL de
   test sont des valeurs publiques par défaut : c'est acceptable. Aucune clé du projet
   hébergé ne doit apparaître, hormis la clé publiable déjà présente.
5. **Dépôt public : données fictives uniquement** (famille DURAND, enfant Léa,
   `parent@exemple.fr`).
6. **Aucun texte en dur dans l'application** (`strings.xml` côté Android, catalogues
   `i18n` côté console) ; code de test en français lisible.
7. **Ne jamais désactiver ni ignorer un test pour passer au vert.** Un test qui révèle un
   vrai défaut est un succès : il se signale, il ne se cache pas. Un défaut connu et en
   cours de correction se déclare dans `e2e/telephone-virtuel/defauts-connus.json`
   (avec le lot qui le corrige) ; il continue de tourner et d'être rapporté.

## Méthode

- Sous Windows, aucun script ni aucune IA n’ouvre de fenêtre. Pas de `detached`, toujours `windowsHide: true`. Avec PowerShell, utiliser `-WindowStyle Hidden` ou `-NoNewWindow`.

- Une branche par lot, commits atomiques en français, PR en BROUILLON vers `main` dès le
  premier push ; description : Contexte / Ce qui change / Tests / Points ouverts.
- Tout ce qui touche Android et l'émulateur tourne dans **GitHub Actions** (KVM et Docker
  disponibles) : on itère par poussées sur la PR et lecture des résultats (journaux,
  artefacts). Un parcours complet du téléphone virtuel dure environ **1 h 30** par version
  d'Android : il ne part que sur une PR déclarée prête (pas en brouillon) et sur `main`, et
  une nouvelle poussée annule celui qui tourne. Pendant le développement, lancer à la demande
  un **essai partiel** de quelques scénarios (docs/16-TELEPHONE-VIRTUEL.md, § 1). Préparer
  soigneusement chaque poussée, faire produire aux jobs des journaux et des captures
  abondants, et garder un job rapide (sans émulateur) pour ce qui peut être vérifié autrement.
- La console se construit et se contrôle en local :
  `cd apps/parent-web && npm ci && npm run typecheck && npm run build`
  (plus `check:i18n`, `check:devices`, `check:theme`, `check:fonts`).
- Les migrations se vérifient avec le banc SQL `supabase/tests/run.sh` (Postgres jetable),
  et sur une vraie pile Supabase locale dans le workflow « Téléphone virtuel (E2E) ».
- Toute nouvelle autorisation Android doit être approuvée explicitement dans
  `apps/child-android/autorisations-attendues.txt`, sinon la CI échoue.
- Si l'on trouve un défaut hors du périmètre de son lot : écrire le test qui le montre et
  le signaler dans la PR, plutôt que de le corriger soi-même.
- Quand `main` avance, l'intégrer dans sa branche par un **merge** (pas de rebase d'une
  branche déjà poussée) ; ne jamais fusionner sa propre PR sans revue.

## Commandes utiles

| Besoin | Commande |
|---|---|
| Tests JVM de l'app enfant (CI) | `./gradlew :app:testWithBgLocationDebugUnitTest` |
| APK d'essai pour l'émulateur (jamais livré) | `./gradlew :app:assembleWithBgLocationE2e -PsupabaseUrl=http://10.0.2.2:54321 -PsupabaseAnonKey=<clé locale>` |
| Banc SQL des migrations | `supabase/tests/run.sh` |
| Parcours Playwright de la console (un fichier `e2e/<sujet>.mjs` de plus est pris en compte tout seul) | `cd apps/parent-web && npm run e2e:tous` |
| Téléphone virtuel | workflow « Téléphone virtuel (E2E) » (PR prête, `main`, ou à la demande : complet ou partiel) |
