package fr.controleparental.child.update

import java.io.InputStream
import java.security.MessageDigest
import org.json.JSONObject

/**
 * LOT 18 — Règles PURES de la mise à jour automatique de l'app (sans Android,
 * testées par UpdatePolicyTest). Voir docs/22-MISES-A-JOUR-AUTO.md.
 *
 * Le service de supervision lit chaque minute un petit manifeste publié par la CI
 * (`latest.json` : versionCode, adresse de l'APK, SHA-256, empreinte du certificat
 * de signature). Ici : lecture du manifeste, décision « installer maintenant ? »,
 * attente croissante après un échec, traduction des codes de PackageInstaller,
 * vérifications de l'APK téléchargé et cadence des comptes rendus au serveur.
 *
 * Règle n° 3 du projet : rien ne doit gêner un SOS ni un appel (112 compris) —
 * l'installation remplace l'app et coupe un instant la supervision : elle est
 * REPORTÉE pendant un SOS, un appel, et 3 à 30 min après (tirage au hasard).
 *
 * Invariant (b) : AUCUNE collecte PASSIVE liée aux appels (ni raison, ni horodatage,
 * ni alerte, ni cadence de comptes rendus) :
 *  - TOUT démarrage d'installation (nouvelle version, essai dû, commande du parent)
 *    attend un délai tiré au hasard, 3 à 30 min ([startDelayMs], instant « pas
 *    avant » gardé dans les préférences) ; un SOS ou un appel ne fait qu'allonger
 *    cette attente ([Action.WAIT_START], même chose qu'au calme) ;
 *  - pendant toute attente, le téléphone remonte exactement ce qu'il remonterait au
 *    calme ([outgoing] : état précédent, même cadence) — jamais un nouvel état,
 *    jamais un silence ;
 *  - après la fin d'un SOS ou d'un appel, l'attente repart d'un tirage aléatoire.
 * Sans notification de supervision visible, ni vérification, ni installation, ni
 * compte rendu ([Action.SUSPENDED]).
 */
object UpdatePolicy {

    // --- États remontés au serveur (liste fermée de 0062) ----------------------
    const val STATE_UNKNOWN = "unknown"
    const val STATE_UP_TO_DATE = "up_to_date"
    const val STATE_UPDATE_AVAILABLE = "update_available"
    const val STATE_DOWNLOADING = "downloading"
    const val STATE_INSTALLING = "installing"
    const val STATE_NEEDS_PERMISSION = "needs_permission"
    const val STATE_PENDING_USER_ACTION = "pending_user_action"
    const val STATE_FAILED = "failed"
    const val STATE_INCOMPATIBLE = "incompatible"
    const val STATE_CHECK_FAILED = "check_failed"

    // --- Raisons (codes courts, format vérifié par le serveur) -----------------
    // LISTE FERMÉE : toute raison remontée au parent est déclarée ici, en toutes lettres, et
    // nulle part ailleurs. La console a un libellé pour chacune : son contrôle
    // (apps/parent-web/scripts/check-updates.mjs) lit ce bloc, jusqu'au titre suivant.
    /** Notifications de l'app ou canal « Mises à jour » coupés : pas d'installation silencieuse. */
    const val UPDATE_NOTICE_OFF = "update_notifications_off"
    const val SIGNATURE_MISMATCH = "signature_mismatch"
    const val MANIFEST_UNREACHABLE = "manifest_unreachable"
    const val MANIFEST_INVALID = "manifest_invalid"
    const val NETWORK = "network"
    const val STORAGE = "storage"
    const val CHECKSUM_MISMATCH = "checksum_mismatch"
    const val PACKAGE_MISMATCH = "package_mismatch"
    const val VERSION_MISMATCH = "version_mismatch"
    const val ARCHIVE_UNREADABLE = "archive_unreadable"
    const val USER_ACTION_REQUIRED = "user_action_required"
    /** Android n'a pas répondu à temps ([INSTALL_TIMEOUT_MS]), ou dit lui-même avoir trop attendu. */
    const val INSTALL_TIMEOUT = "install_timeout"
    const val INSTALL_SESSION = "install_session"
    const val DOWNLOAD_TOO_LARGE = "download_too_large"
    /** Refus d'Android sans plus de précision (voir [installFailureReason]). */
    const val INSTALL_ABORTED = "install_aborted"
    /** La protection du téléphone (le vérificateur d'Android, par exemple Play Protect) a refusé. */
    const val INSTALL_VERIFIER_REJECTED = "install_verifier_rejected"
    /** Cette protection n'a pas répondu à temps. */
    const val INSTALL_VERIFIER_TIMEOUT = "install_verifier_timeout"
    /** La confirmation demandée par Android a été refusée sur le téléphone. */
    const val INSTALL_USER_DECLINED = "install_user_declined"
    /** La session EN COURS a été abandonnée (pas par l'app : ses propres abandons sont ignorés). */
    const val INSTALL_SESSION_ABANDONED = "install_session_abandoned"
    /** La vérification du développeur, demandée par les Android récents, n'a pas abouti. */
    const val INSTALL_DEVELOPER_VERIFICATION = "install_developer_verification"
    const val INSTALL_BLOCKED = "install_blocked"
    const val INSTALL_INVALID = "install_invalid"
    const val INSTALL_CONFLICT = "install_conflict"
    const val INSTALL_INCOMPATIBLE = "install_incompatible"
    const val INSTALL_FAILED = "install_failed"

    // --- Cadences ----------------------------------------------------------------
    /** Lecture du manifeste : chaque minute (quelques centaines d'octets). */
    const val CHECK_INTERVAL_MS = 60_000L
    /**
     * Après un SOS ou un appel, on attend encore au moins ce délai (l'enfant peut
     * rappeler), plus un tirage de 0 à [QUIET_JITTER_MS] fixé une fois par épisode.
     */
    const val QUIET_AFTER_BUSY_MS = 3 * 60_000L
    const val QUIET_JITTER_MS = 27 * 60_000L
    /** Attente croissante après un échec : 1, 2, 4, 8, 16 puis 30 min au plus. */
    const val RETRY_BASE_MS = 60_000L
    const val RETRY_MAX_MS = 30 * 60_000L
    /**
     * Android demande un appui (toujours sous Android 8–11) : nouvel essai après
     * 30 min, puis 1 h, 2 h, 4 h, 8 h au plus (l'APK déjà vérifié est réutilisé).
     */
    const val USER_ACTION_RETRY_MS = 30 * 60_000L
    const val USER_ACTION_RETRY_MAX_MS = 8 * 60 * 60_000L
    /** Manifeste : quelques centaines d'octets ; au-delà de 16 Kio, refusé sans être lu. */
    const val MAX_MANIFEST_BYTES = 16L * 1024
    /** Installation lancée sans nouvelles (pas de compte rendu d'Android) : essai perdu ([Action.INSTALL_LOST]). */
    const val INSTALL_TIMEOUT_MS = 10 * 60_000L
    /** Manifeste injoignable : « vérification impossible » au bout de ~30 essais (30 min). */
    const val CHECK_FAILED_AFTER = 30
    /** Comptes rendus : à chaque changement, sinon toutes les 15 min (6 h si à jour). */
    const val REPORT_EVERY_MS = 15 * 60_000L
    const val REPORT_EVERY_UP_TO_DATE_MS = 6 * 60 * 60_000L

    // --- Manifeste ---------------------------------------------------------------

    data class Manifest(
        val versionCode: Int,
        val versionName: String?,
        val apkUrl: String,
        /** SHA-256 du fichier APK, hexadécimal minuscule (64 caractères). */
        val sha256: String,
        val size: Long?,
        /** Empreinte SHA-256 du certificat de signature (hex minuscule), si publiée. */
        val signingCertSha256: String?,
    )

    private val HEX64 = Regex("^[0-9a-f]{64}$")

    /** Hexadécimal normalisé : minuscules, sans « : » ni espaces (sortie de keytool / apksigner). */
    fun normalizeHex(s: String?): String? =
        s?.replace(":", "")?.replace(" ", "")?.trim()?.lowercase()?.takeIf { HEX64.matches(it) }

    /**
     * Dossier du manifeste : l'APK doit être publié À CÔTÉ de lui (même Release
     * « app-enfant » du dépôt ; serveur local pour la variante d'essai).
     */
    fun apkUrlPrefix(manifestUrl: String): String =
        manifestUrl.substringBefore('?').substringBeforeLast('/') + "/"

    private val APK_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\\.apk$")

    /**
     * Adresse de l'APK permise : dans le dossier [prefix] (comparaison sans casse :
     * GitHub ne distingue pas la casse du propriétaire), un simple nom de fichier
     * `.apk` (ni sous-dossier, ni « .. », ni paramètres).
     */
    fun apkUrlAllowed(url: String, prefix: String): Boolean {
        if (prefix.length < 9 || !url.regionMatches(0, prefix, 0, prefix.length, ignoreCase = true)) return false
        return APK_NAME.matches(url.substring(prefix.length))
    }

    /**
     * Lit `latest.json`. null = manifeste invalide (rien n'est téléchargé). Adresse de
     * l'APK en https uniquement, sauf [allowCleartext] (variante d'essai : serveur
     * local de l'émulateur, déjà seul autorisé par la configuration réseau), et
     * uniquement dans le dossier [apkPrefix] ([apkUrlAllowed]).
     */
    fun parseManifest(body: String, allowCleartext: Boolean, apkPrefix: String): Manifest? {
        val o = runCatching { JSONObject(body) }.getOrNull() ?: return null
        val code = o.optInt("versionCode", 0)
        if (code <= 0) return null
        val url = o.optString("apkUrl").trim()
        val schemeOk = url.startsWith("https://") || (allowCleartext && url.startsWith("http://"))
        if (!schemeOk || url.length > 2048 || !apkUrlAllowed(url, apkPrefix)) return null
        val sha = normalizeHex(o.optString("sha256")) ?: return null
        val size = o.optLong("size", -1L).takeIf { it > 0 }
        val cert = if (o.has("signingCertSha256") && !o.isNull("signingCertSha256")) {
            normalizeHex(o.optString("signingCertSha256")) ?: return null   // présente mais illisible : refus
        } else null
        val name = o.optString("versionName").trim().takeIf { it.isNotEmpty() }?.take(64)
        return Manifest(code, name, url, sha, size, cert)
    }

    /** Adresse du manifeste avec un paramètre anti-cache (CDN, mandataires). */
    fun manifestUrlWithBuster(base: String, nowWallMs: Long): String =
        base + (if (base.contains('?')) "&" else "?") + "t=" + (nowWallMs / 1000)

    // --- Décision ----------------------------------------------------------------

    /** Ce que fait le téléphone à cette vérification. */
    enum class Action {
        /** La version installée est la plus récente. */
        UP_TO_DATE,
        /** APK publié signé par une autre clé : rien à télécharger (version DEBUG installée). */
        INCOMPATIBLE,
        /** Notification de supervision invisible : rien (ni réseau, ni compte rendu). */
        SUSPENDED,
        /** Notifications de l'app / canal « Mises à jour » coupés : l'enfant ne serait pas prévenu. */
        NOTICE_OFF,
        /** « Installer des applis inconnues » non accordé : le demander à l'enfant / au parent. */
        ASK_PERMISSION,
        /** Échec récent ou appui demandé : nouvel essai plus tard (état inchangé). */
        WAIT_RETRY,
        /** Installation déjà lancée, Android n'a pas encore répondu. */
        WAIT_INSTALL,
        /** Installation lancée il y a plus de [INSTALL_TIMEOUT_MS], toujours sans réponse : un échec, dit au parent. */
        INSTALL_LOST,
        /** Essai dû : tirer l'instant « pas avant » (3 à 30 min), puis attendre. */
        SCHEDULE_START,
        /** Avant l'instant « pas avant », ou SOS / appel (ou juste après) : attendre. */
        WAIT_START,
        /** Télécharger, vérifier, installer. */
        DOWNLOAD_AND_INSTALL,
    }

    data class Decision(val action: Action, val state: String?, val detail: String?)

    /**
     * Activité qui interdit de remplacer l'app maintenant (mesurée en temps écoulé).
     * Installer tue le processus : ni pendant un SOS ou un appel (LOT 18), ni pendant
     * que le téléphone sonne, la retenue « urgence » (112 touché ou composeur vu il y a
     * moins de 2 min) ou une carte « message Important » à l'écran (LOT 19b).
     */
    data class Busy(
        val sosLive: Boolean,
        val callActive: Boolean,
        /** Fin du dernier épisode « occupé » observé (temps écoulé depuis le démarrage), ou null. */
        val lastBusyEndedElapsedMs: Long?,
        /** Attente après cette fin, tirée une fois par épisode ([quietAfterBusyMs]). */
        val quietAfterMs: Long = QUIET_AFTER_BUSY_MS,
        /** « Faire sonner » en cours (RingController.session). */
        val ringing: Boolean = false,
        /** Retenue « urgence » (AttentionCoordinator.emergencyBusy) : 112, composeur, 2 min ensuite. */
        val emergencyHold: Boolean = false,
        /** Carte « message Important » affichée, et pas depuis plus de [IMPORTANT_CARD_MAX_DEFER_MS]. */
        val importantCard: Boolean = false,
    )

    /**
     * Carte Important laissée à l'écran : elle ne retient la mise à jour que
     * [IMPORTANT_CARD_MAX_DEFER_MS] d'affilée. Au-delà, l'installation reprend au prochain
     * moment libre (après l'attente habituelle) ; le message reste en file (il survit au
     * redémarrage de l'app) et réapparaît ensuite. Sonnerie (1 min au plus), SOS (15 min),
     * retenue « urgence » (2 min après le dernier appel vu) et appel se terminent d'eux-mêmes.
     */
    const val IMPORTANT_CARD_MAX_DEFER_MS = 2 * 60 * 60_000L

    /** Signaux bruts lus à chaque passage (~15 s). */
    data class Signals(
        val sosLive: Boolean = false,
        val callActive: Boolean = false,
        val ringing: Boolean = false,
        val emergencyHold: Boolean = false,
        val importantCardShown: Boolean = false,
    )

    /** Résultat d'un passage de [BusyTracker.observe]. */
    data class Observation(
        val busy: Busy,
        /** Un épisode « occupé » vient de finir : l'instant « pas avant » gardé est repoussé de [Busy.quietAfterMs]. */
        val episodeEnded: Boolean,
    )

    /**
     * Suivi des épisodes « occupé » (pur, testé). Un épisode est un intervalle où au moins
     * une cause tient ; à sa fin, attente tirée UNE fois ([quietAfterBusyMs]). Jamais
     * d'abandon : la mise à jour reste due et reprend d'elle-même dès que tout est libre.
     */
    class BusyTracker {
        private var wasBusy = false
        private var lastEndedElapsed: Long? = null
        private var quietAfterMs: Long = QUIET_AFTER_BUSY_MS
        /** Début de l'affichage continu de la carte Important (null : pas affichée). */
        private var cardSinceElapsed: Long? = null

        @Synchronized
        fun observe(s: Signals, nowElapsedMs: Long, random01: () -> Double): Observation {
            cardSinceElapsed = if (s.importantCardShown) (cardSinceElapsed ?: nowElapsedMs) else null
            val card = importantCardBlocks(cardSinceElapsed, nowElapsedMs)
            val busyNow = s.sosLive || s.callActive || s.ringing || s.emergencyHold || card
            var ended = false
            if (wasBusy && !busyNow) {
                lastEndedElapsed = nowElapsedMs
                quietAfterMs = quietAfterBusyMs(random01())   // une fois par épisode
                ended = true
            }
            if (busyNow) lastEndedElapsed = null
            wasBusy = busyNow
            return Observation(
                Busy(s.sosLive, s.callActive, lastEndedElapsed, quietAfterMs, s.ringing, s.emergencyHold, card),
                ended,
            )
        }
    }

    /**
     * La carte Important (affichée sans interruption depuis [shownSinceElapsedMs]) retient-elle
     * encore la mise à jour ? Oui pendant [IMPORTANT_CARD_MAX_DEFER_MS] ; une date incohérente
     * (dans le futur) compte comme « vient d'apparaître ».
     */
    fun importantCardBlocks(shownSinceElapsedMs: Long?, nowElapsedMs: Long): Boolean {
        val since = shownSinceElapsedMs ?: return false
        return nowElapsedMs - since < IMPORTANT_CARD_MAX_DEFER_MS
    }

    /**
     * Attente après la fin d'un SOS / appel : 3 min + [random01] × 27 min. Le tirage
     * ([random01] dans [0, 1[) est fait UNE fois par épisode par l'appelant (injecté
     * dans les tests).
     */
    fun quietAfterBusyMs(random01: Double): Long =
        QUIET_AFTER_BUSY_MS + (random01.coerceIn(0.0, 1.0) * QUIET_JITTER_MS).toLong().coerceAtMost(QUIET_JITTER_MS)

    /** Mémoire des essais précédents (préférences de l'app). */
    data class Attempts(
        /** Prochain essai permis (heure murale), null = tout de suite. */
        val retryAtWallMs: Long? = null,
        /** Version dont l'installation a été lancée, et quand (heure murale). */
        val installingVersion: Int? = null,
        val installStartedWallMs: Long? = null,
        /** Démarrage de l'installation « pas avant » (heure murale), tiré au hasard. */
        val notBeforeWallMs: Long? = null,
    )

    /** Délai avant un démarrage d'installation : au plus 30 min (au-delà : valeur ignorée). */
    const val START_DELAY_MAX_MS = 30 * 60_000L

    /**
     * Délai avant TOUT démarrage d'installation : [minMs] + [random01] × [jitterMs]
     * (3 + 0–27 min dans l'APK livré ; réduit dans la variante d'essai e2e seulement).
     * Tiré une fois par essai ; [random01] injecté dans les tests.
     */
    fun startDelayMs(random01: Double, minMs: Long, jitterMs: Long): Long =
        (minMs + (random01.coerceIn(0.0, 1.0) * jitterMs).toLong()).coerceIn(0L, START_DELAY_MAX_MS)

    /** Instant « pas avant » utilisable (pas plus de 30 min dans le futur : horloge changée sinon). */
    fun validNotBefore(notBeforeWallMs: Long?, nowWallMs: Long): Long? =
        notBeforeWallMs?.takeIf { it - nowWallMs <= START_DELAY_MAX_MS }

    /**
     * « Mettre à jour maintenant » du parent : lève l'attente après un ÉCHEC seulement
     * (état local failed / check_failed) ; sinon sans effet. Jamais le délai aléatoire
     * de démarrage, jamais le report SOS / appel.
     */
    fun forceHonoured(localState: String?): Boolean =
        localState == STATE_FAILED || localState == STATE_CHECK_FAILED

    /**
     * Commande du parent honorée : l'attente après l'échec est VRAIMENT levée (gardée
     * ainsi pour les vérifications suivantes) ; reste le seul tirage de démarrage.
     */
    fun afterForce(attempts: Attempts): Attempts = attempts.copy(retryAtWallMs = null)

    /**
     * Un « pas avant » ne survit jamais à un blocage : dès qu'un démarrage est empêché
     * par autre chose que lui (à jour, incompatible, autorisation ou notifications
     * manquantes, attente après un échec, installation en cours, supervision non
     * visible, manifeste injoignable), il est retiré — le prochain essai en tirera un neuf.
     */
    fun clearsNotBefore(action: Action?): Boolean = when (action) {
        Action.SCHEDULE_START, Action.WAIT_START, Action.DOWNLOAD_AND_INSTALL -> false
        else -> true   // null : manifeste injoignable
    }

    // Valeurs de android.media.AudioManager (recopiées pour rester pur JVM).
    const val MODE_RINGTONE = 1
    const val MODE_IN_CALL = 2
    const val MODE_IN_COMMUNICATION = 3
    const val MODE_CALL_SCREENING = 4

    /**
     * Appel en cours, y compris un appel par Internet : pour une mise à jour (simple
     * report de quelques minutes), on est plus prudent que pour l'écran de pause.
     */
    fun callActive(audioMode: Int?): Boolean =
        audioMode == MODE_RINGTONE || audioMode == MODE_IN_CALL ||
            audioMode == MODE_IN_COMMUNICATION || audioMode == MODE_CALL_SCREENING

    /**
     * SOS en cours ? L'état suivi par la localisation ([coordinatorLiveOpen] : dans la
     * fenêtre de diffusion ET non lu clos par le serveur) fait foi ; tant qu'il n'est
     * pas encore connu dans ce processus (juste après un redémarrage), la seule
     * fenêtre locale de 15 min compte (prudence).
     */
    fun sosActive(coordinatorLiveOpen: Boolean?, inLocalWindow: Boolean): Boolean =
        coordinatorLiveOpen ?: inLocalWindow

    /**
     * @param installedVersion BuildConfig.VERSION_CODE
     * @param ownCertSha256 empreinte du certificat de l'app installée (null = illisible)
     * @param canInstall « Installer des applis inconnues » accordé (canRequestPackageInstalls)
     * @param forced « Mettre à jour maintenant » du parent, déjà filtré par [forceHonoured] :
     *               l'attente après un échec est levée (jamais le délai de démarrage)
     * @param supervisionVisible notification de supervision réellement visible (invariant b)
     * @param updateNoticeAllowed notifications de l'app et canal « Mises à jour » actifs :
     *               l'enfant sera prévenu de la mise à jour (invariant a)
     *
     * Ordre : l'activité de l'enfant (SOS, appel) n'est regardée qu'en DERNIER, et ne
     * fait qu'allonger une attente qui existe de toute façon ([Action.WAIT_START]) ;
     * l'écart entre l'annonce d'une version et son installation peut donc s'allonger
     * (risque résiduel décrit dans docs/22 §5).
     */
    fun decide(
        installedVersion: Int,
        manifest: Manifest,
        ownCertSha256: String?,
        canInstall: Boolean,
        busy: Busy,
        attempts: Attempts,
        nowElapsedMs: Long,
        nowWallMs: Long,
        forced: Boolean,
        supervisionVisible: Boolean = true,
        updateNoticeAllowed: Boolean = true,
    ): Decision {
        if (!supervisionVisible) return Decision(Action.SUSPENDED, null, null)
        if (manifest.versionCode <= installedVersion) return Decision(Action.UP_TO_DATE, STATE_UP_TO_DATE, null)
        val publishedCert = manifest.signingCertSha256
        if (publishedCert != null && ownCertSha256 != null && publishedCert != ownCertSha256) {
            return Decision(Action.INCOMPATIBLE, STATE_INCOMPATIBLE, SIGNATURE_MISMATCH)
        }
        if (!canInstall) return Decision(Action.ASK_PERMISSION, STATE_NEEDS_PERMISSION, null)
        if (!updateNoticeAllowed) return Decision(Action.NOTICE_OFF, STATE_NEEDS_PERMISSION, UPDATE_NOTICE_OFF)
        // Installation de CETTE version lancée récemment : Android répond (ou l'app est
        // remplacée et relancée). Au-delà du délai, l'essai est perdu : on le DIT (sinon le
        // parent lirait « installation en cours » sans fin), puis nouvel essai après l'attente.
        val started = attempts.installStartedWallMs
        if (attempts.installingVersion == manifest.versionCode && started != null) {
            return if (nowWallMs - started in 0 until INSTALL_TIMEOUT_MS) Decision(Action.WAIT_INSTALL, null, null)
            else Decision(Action.INSTALL_LOST, STATE_FAILED, INSTALL_TIMEOUT)
        }
        val retryAt = attempts.retryAtWallMs
        if (!forced && retryAt != null && nowWallMs < retryAt && retryAt - nowWallMs <= USER_ACTION_RETRY_MAX_MS) {
            return Decision(Action.WAIT_RETRY, null, null)
        }
        // Délai aléatoire avant TOUT démarrage ; règle n° 3 : ni pendant un SOS, ni pendant
        // un appel, ni juste après — même si le parent force. Même attente qu'au calme.
        val notBefore = validNotBefore(attempts.notBeforeWallMs, nowWallMs)
            ?: return Decision(Action.SCHEDULE_START, null, null)
        if (nowWallMs < notBefore || isBusy(busy, nowElapsedMs)) return Decision(Action.WAIT_START, null, null)
        return Decision(Action.DOWNLOAD_AND_INSTALL, STATE_DOWNLOADING, null)
    }

    /**
     * SOS, appel, sonnerie, retenue « urgence », carte Important (voir [Busy]), ou fin
     * de l'un d'eux il y a moins de [Busy.quietAfterMs]. Une fin
     * datée dans le futur (horloge incohérente) compte comme OCCUPÉ.
     */
    fun isBusy(busy: Busy, nowElapsedMs: Long): Boolean {
        if (busy.sosLive || busy.callActive || busy.ringing || busy.emergencyHold || busy.importantCard) return true
        val ended = busy.lastBusyEndedElapsedMs ?: return false
        val since = nowElapsedMs - ended
        return since < 0 || since < maxOf(busy.quietAfterMs, QUIET_AFTER_BUSY_MS)
    }

    /** États qu'une attente laisse tels quels ; les autres deviennent « nouvelle version en attente ». */
    private val KEPT_WHILE_WAITING = setOf(
        STATE_UPDATE_AVAILABLE, STATE_DOWNLOADING, STATE_INSTALLING, STATE_PENDING_USER_ACTION, STATE_FAILED,
    )

    /**
     * CE QUI PART vers le serveur pour une décision (null = rien : supervision non
     * visible). Pendant toute attente ([Action.WAIT_RETRY], [Action.WAIT_INSTALL],
     * [Action.SCHEDULE_START], [Action.WAIT_START]) : l'état local précédent, tel quel —
     * le même qu'un SOS ou un appel soit en cours ou non (invariant b). La cadence
     * d'envoi est ensuite celle de [shouldReport], qui ne dépend que de ce rapport.
     *
     * @param local dernier état local (préférences), ou null
     * @param available version publiée lue dans le manifeste
     */
    fun outgoing(decision: Decision, local: Report?, available: Int?): Report? = when (decision.action) {
        Action.SUSPENDED -> null
        Action.WAIT_RETRY, Action.WAIT_INSTALL, Action.SCHEDULE_START, Action.WAIT_START ->
            if (local != null && local.state in KEPT_WHILE_WAITING) Report(local.state, local.detail, available)
            else Report(STATE_UPDATE_AVAILABLE, null, available)
        else -> Report(decision.state ?: STATE_UNKNOWN, decision.detail, available)
    }

    /** Attente avant l'essai sans appui n° [prompts] + 1 (prompts ≥ 1) : 30 min, 1 h, 2 h… 8 h. */
    fun userActionRetryMs(prompts: Int): Long {
        val shift = (prompts - 1).coerceIn(0, 10)
        return (USER_ACTION_RETRY_MS shl shift).coerceAtMost(USER_ACTION_RETRY_MAX_MS)
    }

    /** Attente avant l'essai n° [failures] + 1 (failures ≥ 1). */
    fun backoffMs(failures: Int): Long {
        if (failures <= 1) return RETRY_BASE_MS
        val shift = (failures - 1).coerceAtMost(10)
        return (RETRY_BASE_MS shl shift).coerceAtMost(RETRY_MAX_MS)
    }

    // --- Comptes rendus de PackageInstaller ------------------------------------

    // Valeurs de android.content.pm.PackageInstaller (recopiées pour rester pur JVM).
    const val STATUS_PENDING_USER_ACTION = -1
    const val STATUS_SUCCESS = 0
    const val STATUS_FAILURE = 1
    const val STATUS_FAILURE_BLOCKED = 2
    const val STATUS_FAILURE_ABORTED = 3
    const val STATUS_FAILURE_INVALID = 4
    const val STATUS_FAILURE_CONFLICT = 5
    const val STATUS_FAILURE_STORAGE = 6
    const val STATUS_FAILURE_INCOMPATIBLE = 7
    const val STATUS_FAILURE_TIMEOUT = 8

    // Codes internes d'Android (android.content.pm.PackageManager, INSTALL_FAILED_VERIFICATION_*).
    private const val LEGACY_VERIFICATION_TIMEOUT = -21
    private const val LEGACY_VERIFICATION_FAILURE = -22

    /**
     * Compte rendu d'Android sur UNE session d'installation, tel que reçu
     * (UpdateStatusReceiver). [message] et [legacyStatus] servent à trouver la raison et au
     * journal du téléphone ; ils ne partent JAMAIS au serveur (le message contient des
     * chemins de fichiers) : seule la raison fermée part.
     */
    data class InstallReport(
        val status: Int,
        /** Session dont parle Android ; null : non précisée. */
        val sessionId: Int? = null,
        /** « CODE_ANDROID: texte ». */
        val message: String? = null,
        /** Code interne d'Android, plus précis que [status]. */
        val legacyStatus: Int? = null,
        /** Android joint une raison d'échec de la vérification du développeur. */
        val developerVerificationFailed: Boolean = false,
    )

    /**
     * Ce compte rendu parle-t-il de l'essai EN COURS ? Android rend compte de chaque session, y
     * compris de celles que l'app abandonne avant un nouvel essai, et parfois bien après
     * (abandon pendant une vérification). Rien de tout cela ne dit quoi que ce soit de l'essai
     * en cours.
     * @param currentSession session mémorisée avant `commit` ; null : aucun essai en cours
     */
    fun concernsCurrentSession(report: InstallReport, currentSession: Int?): Boolean =
        currentSession != null && (report.sessionId == null || report.sessionId == currentSession)

    /** Raison fermée d'un échec d'installation ; null : ce compte rendu n'est pas un échec. */
    fun installFailureReason(report: InstallReport): String? = when {
        report.status == STATUS_SUCCESS || report.status == STATUS_PENDING_USER_ACTION -> null
        // Avant le texte : Android écrit alors, lui aussi, « Verification timed out… ».
        report.developerVerificationFailed -> INSTALL_DEVELOPER_VERIFICATION
        report.status == STATUS_FAILURE_ABORTED -> abortedReason(report)
        else -> REASON_BY_STATUS[report.status] ?: INSTALL_FAILED
    }

    private val REASON_BY_STATUS = mapOf(
        STATUS_FAILURE_BLOCKED to INSTALL_BLOCKED,
        STATUS_FAILURE_INVALID to INSTALL_INVALID,
        STATUS_FAILURE_CONFLICT to INSTALL_CONFLICT,
        STATUS_FAILURE_STORAGE to STORAGE,
        STATUS_FAILURE_INCOMPATIBLE to INSTALL_INCOMPATIBLE,
        STATUS_FAILURE_TIMEOUT to INSTALL_TIMEOUT,
    )

    /**
     * STATUS_FAILURE_ABORTED mélange le refus de la protection du téléphone, celui d'une
     * personne et l'abandon d'une session. Android les distingue dans son message, lu APRÈS les
     * deux-points : le code placé avant ne suffit pas (un délai dépassé porte le même code qu'un
     * refus). Textes relevés dans le code d'Android 14, 16 et 17. À défaut de texte connu
     * (constructeur, version future), le code interne ; à défaut encore, « annulée » sans plus.
     */
    private fun abortedReason(report: InstallReport): String {
        val text = report.message.orEmpty().let { it.substringAfter(": ", it) }.trim()
        fun says(start: String) = text.startsWith(start, ignoreCase = true)
        return when {
            says("Install not allowed") -> INSTALL_VERIFIER_REJECTED
            says("Verification timed out") -> INSTALL_VERIFIER_TIMEOUT
            says("User rejected permissions") -> INSTALL_USER_DECLINED
            says("Session was abandoned") -> INSTALL_SESSION_ABANDONED
            report.legacyStatus == LEGACY_VERIFICATION_TIMEOUT -> INSTALL_VERIFIER_TIMEOUT
            report.legacyStatus == LEGACY_VERIFICATION_FAILURE -> INSTALL_VERIFIER_REJECTED
            else -> INSTALL_ABORTED
        }
    }

    /**
     * Suite à donner à un compte rendu d'installation.
     * @param retryInMs nouvel essai automatique dans ce délai (null = aucun : succès)
     * @param askUser publier « Touche pour installer la mise à jour »
     */
    data class InstallOutcome(val state: String, val detail: String?, val retryInMs: Long?, val askUser: Boolean)

    fun installOutcome(report: InstallReport, failures: Int, userActionPrompts: Int = 1): InstallOutcome = when (report.status) {
        // Android veut une confirmation (toujours sous Android < 12 ; sinon si une
        // condition de l'installation silencieuse manque) : on le dit à l'enfant par
        // une notification, et on retentera plus tard, de moins en moins souvent.
        STATUS_PENDING_USER_ACTION -> InstallOutcome(STATE_PENDING_USER_ACTION, USER_ACTION_REQUIRED, userActionRetryMs(userActionPrompts), askUser = true)
        // Normalement jamais reçu : l'app est remplacée (et relancée) avant.
        STATUS_SUCCESS -> InstallOutcome(STATE_INSTALLING, null, null, askUser = false)
        else -> installFailureReason(report).let { reason ->
            InstallOutcome(STATE_FAILED, reason, retryAfterMs(reason, failures, userActionPrompts), askUser = false)
        }
    }

    /** Attente avant un nouvel essai, selon la raison de l'échec. */
    private fun retryAfterMs(reason: String?, failures: Int, userActionPrompts: Int): Long = when (reason) {
        // Refus qui ne changera pas dans la minute : on n'insiste pas (chaque essai peut faire
        // réapparaître un avertissement d'Android sur le téléphone).
        INSTALL_BLOCKED, INSTALL_CONFLICT, INSTALL_INCOMPATIBLE, INSTALL_VERIFIER_REJECTED, INSTALL_DEVELOPER_VERIFICATION -> RETRY_MAX_MS
        // Quelqu'un a dit non : même attente, de plus en plus longue, qu'après une demande de confirmation.
        INSTALL_USER_DECLINED -> userActionRetryMs(userActionPrompts)
        else -> backoffMs(failures)
    }

    /** Refus de la protection du téléphone — ni celui d'une personne, ni un délai dépassé. */
    private val PROTECTION_REFUSALS = setOf(INSTALL_VERIFIER_REJECTED, INSTALL_BLOCKED, INSTALL_DEVELOPER_VERIFICATION)

    /**
     * Dire à l'enfant que la protection du téléphone a refusé cette version ? Une seule fois par
     * version : chaque nouvel essai peut être refusé de la même façon.
     */
    fun blockedNoticeDue(reason: String?, version: Int, lastNoticeVersion: Int?): Boolean =
        reason in PROTECTION_REFUSALS && version != lastNoticeVersion

    // --- Vérifications de l'APK téléchargé ----------------------------------------

    fun sha256Hex(bytes: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(bytes))

    /** SHA-256 d'un flux, lu par blocs (l'APK n'est jamais chargé en mémoire). */
    fun sha256Hex(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
        return hex(md.digest())
    }

    private fun hex(b: ByteArray): String = buildString(b.size * 2) {
        for (x in b) {
            val v = x.toInt() and 0xff
            append("0123456789abcdef"[v ushr 4]).append("0123456789abcdef"[v and 0x0f])
        }
    }

    /**
     * Contrôles AVANT d'installer (en plus de celui d'Android sur la signature) :
     * empreinte du fichier, paquet, version annoncée, certificat identique au nôtre.
     * Rend la raison du refus, ou null si tout concorde.
     */
    fun verifyArchive(
        manifest: Manifest,
        fileSha256: String,
        ownPackage: String,
        archivePackage: String?,
        archiveVersion: Long?,
        ownCerts: Set<String>,
        archiveCerts: Set<String>,
    ): String? = when {
        fileSha256.lowercase() != manifest.sha256 -> CHECKSUM_MISMATCH
        archivePackage == null || archiveVersion == null -> ARCHIVE_UNREADABLE
        archivePackage != ownPackage -> PACKAGE_MISMATCH
        archiveVersion != manifest.versionCode.toLong() -> VERSION_MISMATCH
        ownCerts.isEmpty() || archiveCerts.isEmpty() || ownCerts != archiveCerts -> SIGNATURE_MISMATCH
        else -> null
    }

    /** Place libre suffisante : l'APK téléchargé + sa copie dans la session d'installation + marge. */
    fun enoughSpace(freeBytes: Long, apkSize: Long?): Boolean =
        freeBytes >= (apkSize ?: DEFAULT_APK_SIZE) * 3 + SPACE_MARGIN_BYTES

    /**
     * Taille maximale téléchargée : celle annoncée par le manifeste + une petite marge ;
     * sans taille annoncée, un plafond fixe. Au-delà, le téléchargement est coupé.
     */
    fun maxDownloadBytes(announcedSize: Long?): Long =
        if (announcedSize != null && announcedSize > 0) announcedSize + DOWNLOAD_MARGIN_BYTES else MAX_APK_BYTES

    /**
     * Installation sans aucun appui possible ? Seulement à partir d'Android 12
     * (setRequireUserAction). Avant : Android demande toujours une confirmation
     * (STATUS_PENDING_USER_ACTION → notification « Touche pour installer »).
     */
    fun silentInstallSupported(sdk: Int): Boolean = sdk >= 31

    private const val DOWNLOAD_MARGIN_BYTES = 64L * 1024
    private const val MAX_APK_BYTES = 150L * 1024 * 1024
    private const val DEFAULT_APK_SIZE = 40L * 1024 * 1024
    private const val SPACE_MARGIN_BYTES = 50L * 1024 * 1024

    // --- Comptes rendus au serveur ----------------------------------------------

    data class Report(val state: String, val detail: String?, val availableVersion: Int?)

    /**
     * Rendre compte maintenant ? À chaque changement (état, raison, version
     * disponible), au premier passage du processus (version après une mise à jour),
     * sinon toutes les 15 min (6 h quand l'app est à jour).
     */
    fun shouldReport(previous: Report?, lastReportWallMs: Long?, next: Report, nowWallMs: Long): Boolean {
        if (previous == null || lastReportWallMs == null) return true
        val every = if (next.state == STATE_UP_TO_DATE) REPORT_EVERY_UP_TO_DATE_MS else REPORT_EVERY_MS
        val since = nowWallMs - lastReportWallMs
        return previous != next || since < 0 || since >= every
    }

    /**
     * Manifeste injoignable (réseau coupé, GitHub indisponible) : rien d'alarmant au
     * début (état précédent gardé) ; « vérification impossible » au bout de
     * [CHECK_FAILED_AFTER] échecs de suite.
     */
    fun stateWhenManifestMissing(consecutiveFailures: Int, previousState: String?): String = when {
        consecutiveFailures >= CHECK_FAILED_AFTER -> STATE_CHECK_FAILED
        previousState == null || previousState == STATE_DOWNLOADING || previousState == STATE_INSTALLING -> STATE_UNKNOWN
        else -> previousState
    }
}
