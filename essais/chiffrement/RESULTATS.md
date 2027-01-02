# Résultats de la preuve technique — Messagerie chiffrée

- **Branche** : `lot-chiffre/1-preuve` (aucune modification dans `apps/child-android`, `apps/parent-web` ni `supabase/`).
- **Run CI de référence (6/6 vert)** : `#53282476405` (commit `7012678c`, [actions/runs/53282476405](https://github.com/Midoubiba2024/controle-parental/actions/runs/53282476405)), précédé du run `#53280234512` (6/6 vert, production du vecteur `android_vers_web` sur émulateur API 34) et du run `#53281054989` (annulé après blocage d'API 30 sur `adb wait-for-device` sans délai après `adb reboot`, corrigé dans `7012678c`).
- **Données** : 100 % fictives (famille DURAND, enfant Léa), aucun secret, aucune action sur le serveur réel.

## 1. Tableau vert / rouge par plateforme

| Plateforme / Vérification | Statut | Stockage clé privée ECDH / ECDSA | RFC 9180 officiel | Croisé Web ↔ Android + refus | Survie (rechargement / MAJ / reboot) | Remarque factuelle |
|---|---|---|---|---|---|---|
| **Web — Chromium 141** (CI Ubuntu 24.04) | **VERT** | WebCrypto `extractable=false` + IndexedDB (`exportKey` → `InvalidAccessError`) | **VERT** (A et B) | **VERT** (A et B, 11/11 refus) | **VERT** (rechargement page + détection éviction IDB) | `navigator.storage.persist()` disponible, renvoie `false` en headless sans PWA |
| **Web — Chromium 156** (local Windows) | **VERT** | WebCrypto `extractable=false` + IndexedDB | **VERT** (A et B) | **VERT** (A et B, 11/11 refus) | **VERT** (rechargement page + détection éviction IDB) | Même comportement que Chromium CI |
| **Web — WebKit 26.0** (CI Ubuntu 24.04) | **VERT** | WebCrypto `extractable=false` + IndexedDB (`InvalidAccessError: The CryptoKey is nonextractable`) | **VERT** (A et B) | **VERT** (A et B, 11/11 refus) | **VERT** (rechargement page + détection éviction IDB) | `navigator.storage` absent sur WebKit Linux Playwright (`apiDisponible=false`) |
| **Android — JVM** (tests unitaires CI) | **VERT** | JCA logiciel (banc unitaire) | **VERT** (B complet ; A sur AAD vide) | **VERT** (A et B, 20/20 refus) | s.o. | Inclut vidéo 20 Mio (`20 973 760` octets, 80 IV aléatoires uniques) |
| **Android — Émulateur API 26** (Android 8.0) | **VERT** | **ECDH : clé logicielle** chiffrée au repos par AES-256-GCM Keystore (**NON non-extractible**) ; ECDSA : Keystore `PURPOSE_SIGN` (`encoded=null`) | **VERT** (B) | **VERT** (A et B, refus OK) | **VERT** (`adb install -r` v1→v2 + `adb reboot`, `boot_id` changé) | Pas de `PURPOSE_AGREE_KEY` avant API 31 : la clé ECDH passe en RAM |
| **Android — Émulateur API 30** (Android 11) | **VERT** | **ECDH : clé logicielle** chiffrée au repos par AES-256-GCM Keystore (**NON non-extractible**) ; ECDSA : Keystore `PURPOSE_SIGN` (`encoded=null`) | **VERT** (B) | **VERT** (A et B, refus OK) | **VERT** (`adb install -r` v1→v2 + `adb reboot`, `boot_id` changé) | Incident corrigé : `adb wait-for-device` sans délai bloquait parfois après `adb reboot` |
| **Android — Émulateur API 34** (Android 14) | **VERT** | **ECDH : `AndroidKeyStore PURPOSE_AGREE_KEY`** (`encoded=null`, non extractible, `userAuthRequired=false`) ; ECDSA : Keystore `PURPOSE_SIGN` | **VERT** (B) | **VERT** (A et B, refus OK) | **VERT** (`adb install -r` v1→v2 + `adb reboot`, `boot_id` changé) | `SOFTWARE_KEYMINT` (`insideSecureHardware=false`) car émulateur x86_64 |
| **Android — Émulateur API 36** (Android 16) | **VERT** | **ECDH : `AndroidKeyStore PURPOSE_AGREE_KEY`** (`encoded=null`, non extractible, `userAuthRequired=false`) ; ECDSA : Keystore `PURPOSE_SIGN` | **VERT** (B) | **VERT** (A et B, refus OK) | **VERT** (`adb install -r` v1→v2 + `adb reboot`, `boot_id` changé) | `SOFTWARE_KEYMINT` (`insideSecureHardware=false`) car émulateur x86_64 |
| **Solution A (`tink-android:1.17.0`) avec `PURPOSE_AGREE_KEY` (API 31–36)** | **ROUGE** | Impossible : `HpkePrivateKey.create` exige le scalaire brut (`SecretBytes` via `InsecureSecretKeyAccess`) | Partiel (API publique fixe `aad=""`) | **VERT** (en logiciel seul) | s.o. (force clé logicielle même sur API 31–36) | **Échec structurel utile** : Tink ne sait pas déléguer l'ECDH au Keystore |

## 2. Comparaison mesurée : Solution A vs Solution B

### Lignes de code et taille ajoutée

| Critère | Solution A (bibliothèque HPKE par plateforme) | Solution B (fine couche RFC 9180 sur crypto système) |
|---|---|---|
| **Web — dépendance** | `@hpke/core@1.11.0` (+ `@hpke/common`) | Aucune (WebCrypto natif seul) |
| **Web — code propre** | 51 lignes utiles (59 totales) dans `hpke-solution-a.ts` | 219 lignes utiles (250 totales) dans `hpke-solution-b.ts` |
| **Web — taille ajoutée (esbuild)** | **23 836 octets minifiés / 6 036 octets gzip** | **3 684 octets minifiés / 1 478 octets gzip** (4,1× plus léger) |
| **Android — dépendance** | `com.google.crypto.tink:tink-android:1.17.0` | Aucune (JCA / `AndroidKeyStore` natif) |
| **Android — code propre** | 67 lignes utiles (84 totales) dans `HpkeSolutionA.kt` | 241 lignes utiles (281 totales) dans `HpkeSolutionB.kt` |
| **Android — taille ajoutée (APK release `isMinifyEnabled=false`)** | **+946 644 octets APK (~924 Kio) / +2 722 080 octets DEX (~2,60 Mio)** sur appli vierge *(note : `apps/child-android` embarque déjà `tink-android:1.17.0` pour UnifiedPush/security-crypto)* | **+8 388 octets APK (~8,2 Kio) / +19 004 octets DEX (~18,6 Kio)** |
| **Accepte clé non exportable WebCrypto** | Oui (`CryptoKeyPair` avec `privateKey.extractable=false`) | Oui (`CryptoKeyPair` avec `privateKey.extractable=false`) |
| **Accepte `AndroidKeyStore PURPOSE_AGREE_KEY` (API 31–36)** | **Non (ROUGE)** : impose une clé logicielle en RAM | **Oui (VERT)** : le scalaire privé ne quitte jamais le Keystore |
| **Vecteurs officiels RFC 9180 (AAD non vide, multi-`seq`, exports)** | Web oui (`@hpke/core`) ; Android non via API publique Tink (`aad` fixé à vide) | **Oui des deux côtés** (9 encryptions dont `seq=256`, `DeriveKeyPair`, 3 exports) |

*Code commun aux deux solutions (format binaire canonique unique, messagerie IV aléatoire 96 bits + ECDSA `R || S`, stockage) : 662 lignes utiles côté Web, 809 lignes utiles côté Android.*

### Temps mesurés (run CI `#53282476405`, moyenne sur 20 tours après chauffe pour HPKE et texte ; 1 passe complète pour la vidéo de 20 Mio)

| Plateforme | HPKE A aller-retour (primitives réutilisées / recréées) | HPKE B aller-retour (clé réelle de la plateforme) | Texte chiffrer / déchiffrer (AES-256-GCM + ES256) | Vidéo 20 Mio (80 × 256 Kio, IV aléatoire) chiffrer / déchiffrer |
|---|---|---|---|---|
| **Chromium 141 (CI Linux)** | 0,84 ms | 0,83 ms | 0,20 ms / 0,23 ms | 86,8 ms / 87,4 ms |
| **WebKit 26.0 (CI Linux)** | 8,65 ms | 8,90 ms | 1,20 ms / 1,30 ms | 47,0 ms / 28,0 ms |
| **Android API 26 (émulateur x86_64)** | 3,76 ms / 37,30 ms | 2,58 ms *(logiciel)* | 2,79 ms / 2,07 ms | 47,8 ms / 47,6 ms |
| **Android API 30 (émulateur x86_64)** | 3,04 ms / 31,65 ms | 1,60 ms *(logiciel)* | 2,88 ms / 0,53 ms | 148,0 ms / 102,3 ms |
| **Android API 34 (émulateur x86_64)** | 5,11 ms / 153,99 ms | 18,81 ms *(Keystore IPC)* | 10,31 ms / 2,76 ms | 176,8 ms / 205,5 ms |
| **Android API 36 (émulateur x86_64)** | 3,49 ms / 42,87 ms | 4,43 ms *(Keystore IPC)* | 7,12 ms / 1,69 ms | 56,3 ms / 38,4 ms |

*Notes de lecture honnêtes :*
- Sur Android API 34/36, HPKE B appelle réellement `AndroidKeyStore` (`PURPOSE_AGREE_KEY`, passage IPC vers KeyMint) alors que HPKE A reste en RAM. Le coût (~4 à 19 ms) n'intervient qu'à l'ouverture d'une enveloppe de clé d'époque, jamais par message.
- Pour la vidéo de 20 Mio (`20 971 520` octets), la taille chiffrée mesurée est exactement **`20 973 760` octets** (80 blocs × 28 octets de surcoût : 12 octets d'IV aléatoire neuf + 16 octets d'étiquette GCM) sur toutes les plateformes, avec 80 IV distincts vérifiés.

## 3. Preuves croisées et vecteurs figés

- **Vecteurs officiels RFC 9180** : `essais/chiffrement/vecteurs/rfc9180-p256-aes256gcm.json` extrait directement du dépôt CFRG officiel (`cfrg/draft-irtf-cfrg-hpke/master/test-vectors.json`, SHA-256 `61fc662f01996cd06d713dacf5e133167bd309a1f329442d53f1e21a47b3ede6`), suite `mode=0`, `kem_id=0x0010`, `kdf_id=0x0001`, `aead_id=0x0002`.
- **Vecteurs croisés bidirectionnels figés** : `essais/chiffrement/vecteurs/croises-web-android.json` :
  - `web_vers_android` : chiffré par le Web (`@hpke/core` + WebCrypto), ouvert et vérifié sur Android JVM et émulateurs API 26, 30, 34 et 36.
  - `android_vers_web` : chiffré sur émulateur Android 14 (API 34) avec `HpkeSolutionB` et signé par une clé ECDSA `AndroidKeyStore`, ouvert et vérifié sur Node, Chromium 141 et WebKit 26.0 par les deux solutions A et B.
- **Refus vérifiés des deux côtés** : 1 octet modifié (`enc`, `chiffre`, signature, corps, bloc vidéo), mauvais destinataire, mauvais contexte `info`, mauvais `enfantUuid`, mauvaise `epoque` → tous rejetés sans exception.

## 4. Solution conseillée (5 lignes)

1. Retenir la **Solution B** (fine couche RFC 9180 ~220–240 lignes sur WebCrypto et JCA/`AndroidKeyStore`) des deux côtés, sans aucune autre cryptographie maison.
2. C'est la **seule** option qui exploite réellement `AndroidKeyStore PURPOSE_AGREE_KEY` sur Android 12–16 (API 31–36) sans extraire la clé privée en mémoire, là où Tink échoue structurellement.
3. Elle n'ajoute **aucune dépendance cryptographique externe**, pèse 1,5 Kio gzip sur le Web et 8,2 Kio sur Android, et s'aligne octet par octet sur les vecteurs officiels CFRG de la RFC 9180 (y compris AAD non vide et `seq=256`).
4. Avant Android 12 (API 26–30), elle bascule proprement sur une clé ECDH logicielle chiffrée au repos par une clé AES-256-GCM du Keystore, en documentant honnêtement qu'elle n'est pas non extractible.
5. Les temps mesurés (texte ~0,2–10 ms, vidéo 20 Mio < 210 ms) et la survie prouvée après `adb install -r` et `adb reboot` confirment qu'elle est prête pour les lots suivants après revue humaine du module HPKE.

## 5. Ce qui n'a pas pu être prouvé

1. **Matériel sécurisé réel (TEE / StrongBox)** : les émulateurs CI x86_64 utilisent `SOFTWARE_KEYMINT` (`insideSecureHardware=false`). Le comportement réel d'un TEE ou d'une puce StrongBox (certains constructeurs ont des particularités KeyMint sur `PURPOSE_AGREE_KEY`) devra être vérifié sur téléphone physique.
2. **Changement de code PIN / verrouillage d'écran** : `setUserAuthenticationRequired(false)` est vérifié dans `KeyInfo`, mais la survie après un changement effectif de code PIN / schéma sur un vrai téléphone Android n'est pas prouvable sur émulateur CI sans matériel physique.
3. **Performances sur téléphone ARM réel** : les temps Android ci-dessus viennent d'émulateurs x86_64 KVM, pas d'un smartphone enfant d'entrée de gamme (notamment pour la vidéo de 20 Mio et le PBKDF2 de la feuille de secours).
4. **Vrai Safari iOS / macOS et éviction ITP à 7 jours** : Playwright sous Linux teste WebKitGTK/WPE (`navigator.storage` y est absent). L'octroi effectif de `navigator.storage.persist()` en application ajoutée à l'écran d'accueil et la survie réelle après 7 jours d'inactivité dans Safari iOS restent à confirmer sur un iPhone/Mac réel ; seule la détection logicielle d'une base IndexedDB effacée a été prouvée.
5. **Clé de signature release de production** : la survie après `adb install -r` a été prouvée avec la clé debug jetable du banc d'essai, pas avec le keystore release de `apps/child-android` (intact dans ce lot).
6. **Revue cryptographique indépendante** : faite le 2 janvier 2027 par une autre IA que l'auteur, voir [RELECTURE-CRYPTO.md](RELECTURE-CRYPTO.md) (5 défauts corrigés, 4 points à traiter avant activation). Elle ne remplace pas un audit par un spécialiste.

**PREUVE CHIFFREMENT : À RELIRE**
