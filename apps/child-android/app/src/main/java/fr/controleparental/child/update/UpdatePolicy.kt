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
 * REPORTÉE pendant un SOS, un appel, et quelques minutes après.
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
    const val DEFERRED_SOS = "deferred_sos"
    const val DEFERRED_CALL = "deferred_call"
    const val DEFERRED_RECENT = "deferred_recent"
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
    const val INSTALL_TIMEOUT = "install_timeout"
    const val INSTALL_SESSION = "install_session"
    const val DOWNLOAD_TOO_LARGE = "download_too_large"

    // --- Cadences ----------------------------------------------------------------
    /** Lecture du manifeste : chaque minute (quelques centaines d'octets). */
    const val CHECK_INTERVAL_MS = 60_000L
    /** Après un SOS ou un appel, on attend encore ce délai (l'enfant peut rappeler). */
    const val QUIET_AFTER_BUSY_MS = 3 * 60_000L
    /** Attente croissante après un échec : 1, 2, 4, 8, 16 puis 30 min au plus. */
    const val RETRY_BASE_MS = 60_000L
    const val RETRY_MAX_MS = 30 * 60_000L
    /** Android demande un appui : on retente sans appui au plus toutes les 30 min. */
    const val USER_ACTION_RETRY_MS = 30 * 60_000L
    /** Installation lancée sans nouvelles (pas de compte rendu d'Android) : abandon. */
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
     * Lit `latest.json`. null = manifeste invalide (rien n'est téléchargé). Adresse de
     * l'APK en https uniquement, sauf [allowCleartext] (variante d'essai : serveur
     * local de l'émulateur, déjà seul autorisé par la configuration réseau).
     */
    fun parseManifest(body: String, allowCleartext: Boolean): Manifest? {
        val o = runCatching { JSONObject(body) }.getOrNull() ?: return null
        val code = o.optInt("versionCode", 0)
        if (code <= 0) return null
        val url = o.optString("apkUrl").trim()
        val schemeOk = url.startsWith("https://") || (allowCleartext && url.startsWith("http://"))
        if (!schemeOk || url.length > 2048) return null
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
        /** SOS, appel, ou juste après : on attend (vérification suivante). */
        DEFER,
        /** « Installer des applis inconnues » non accordé : le demander à l'enfant / au parent. */
        ASK_PERMISSION,
        /** Échec récent ou appui demandé : nouvel essai plus tard (état inchangé). */
        WAIT_RETRY,
        /** Installation déjà lancée, Android n'a pas encore répondu. */
        WAIT_INSTALL,
        /** Télécharger, vérifier, installer. */
        DOWNLOAD_AND_INSTALL,
    }

    data class Decision(val action: Action, val state: String?, val detail: String?)

    /** Activité qui interdit de remplacer l'app maintenant (mesurée en temps écoulé). */
    data class Busy(
        val sosLive: Boolean,
        val callActive: Boolean,
        /** Fin du dernier SOS / appel observé (temps écoulé depuis le démarrage), ou null. */
        val lastBusyEndedElapsedMs: Long?,
    )

    /** Mémoire des essais précédents (préférences de l'app). */
    data class Attempts(
        /** Prochain essai permis (heure murale), null = tout de suite. */
        val retryAtWallMs: Long? = null,
        /** Version dont l'installation a été lancée, et quand (heure murale). */
        val installingVersion: Int? = null,
        val installStartedWallMs: Long? = null,
    )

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
     * @param forced « Mettre à jour maintenant » du parent : l'attente après un échec est levée
     *               (jamais le report SOS / appel)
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
    ): Decision {
        if (manifest.versionCode <= installedVersion) return Decision(Action.UP_TO_DATE, STATE_UP_TO_DATE, null)
        val publishedCert = manifest.signingCertSha256
        if (publishedCert != null && ownCertSha256 != null && publishedCert != ownCertSha256) {
            return Decision(Action.INCOMPATIBLE, STATE_INCOMPATIBLE, SIGNATURE_MISMATCH)
        }
        // Règle n° 3 : ni pendant un SOS, ni pendant un appel, ni juste après.
        if (busy.sosLive) return Decision(Action.DEFER, STATE_UPDATE_AVAILABLE, DEFERRED_SOS)
        if (busy.callActive) return Decision(Action.DEFER, STATE_UPDATE_AVAILABLE, DEFERRED_CALL)
        val ended = busy.lastBusyEndedElapsedMs
        if (ended != null && nowElapsedMs - ended in 0 until QUIET_AFTER_BUSY_MS) {
            return Decision(Action.DEFER, STATE_UPDATE_AVAILABLE, DEFERRED_RECENT)
        }
        if (!canInstall) return Decision(Action.ASK_PERMISSION, STATE_NEEDS_PERMISSION, null)
        // Installation de CETTE version lancée récemment : Android répond (ou l'app est
        // remplacée et relancée). Au-delà du délai, on considère l'essai perdu.
        val started = attempts.installStartedWallMs
        if (attempts.installingVersion == manifest.versionCode && started != null &&
            nowWallMs - started in 0 until INSTALL_TIMEOUT_MS
        ) {
            return Decision(Action.WAIT_INSTALL, null, null)
        }
        val retryAt = attempts.retryAtWallMs
        if (!forced && retryAt != null && nowWallMs < retryAt && retryAt - nowWallMs <= RETRY_MAX_MS * 2) {
            return Decision(Action.WAIT_RETRY, null, null)
        }
        return Decision(Action.DOWNLOAD_AND_INSTALL, STATE_DOWNLOADING, null)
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

    /**
     * Suite à donner à un compte rendu d'installation.
     * @param retryInMs nouvel essai automatique dans ce délai (null = aucun : succès)
     * @param askUser publier « Touche pour installer la mise à jour »
     */
    data class InstallOutcome(val state: String, val detail: String?, val retryInMs: Long?, val askUser: Boolean)

    fun installOutcome(status: Int, failures: Int): InstallOutcome = when (status) {
        // Android veut une confirmation (toujours sous Android < 12 ; sinon si une
        // condition de l'installation silencieuse manque) : on le dit à l'enfant par
        // une notification, et on retentera sans appui plus tard.
        STATUS_PENDING_USER_ACTION -> InstallOutcome(STATE_PENDING_USER_ACTION, USER_ACTION_REQUIRED, USER_ACTION_RETRY_MS, askUser = true)
        // Normalement jamais reçu : l'app est remplacée (et relancée) avant.
        STATUS_SUCCESS -> InstallOutcome(STATE_INSTALLING, null, null, askUser = false)
        STATUS_FAILURE_STORAGE -> InstallOutcome(STATE_FAILED, STORAGE, backoffMs(failures), askUser = false)
        STATUS_FAILURE_ABORTED -> InstallOutcome(STATE_FAILED, "install_aborted", backoffMs(failures), askUser = false)
        STATUS_FAILURE_BLOCKED -> InstallOutcome(STATE_FAILED, "install_blocked", RETRY_MAX_MS, askUser = false)
        STATUS_FAILURE_INVALID -> InstallOutcome(STATE_FAILED, "install_invalid", backoffMs(failures), askUser = false)
        STATUS_FAILURE_CONFLICT -> InstallOutcome(STATE_FAILED, "install_conflict", RETRY_MAX_MS, askUser = false)
        STATUS_FAILURE_INCOMPATIBLE -> InstallOutcome(STATE_FAILED, "install_incompatible", RETRY_MAX_MS, askUser = false)
        STATUS_FAILURE_TIMEOUT -> InstallOutcome(STATE_FAILED, "install_timeout", backoffMs(failures), askUser = false)
        else -> InstallOutcome(STATE_FAILED, "install_failed", backoffMs(failures), askUser = false)
    }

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
        if (previous != next) return true
        val every = if (next.state == STATE_UP_TO_DATE) REPORT_EVERY_UP_TO_DATE_MS else REPORT_EVERY_MS
        val since = nowWallMs - lastReportWallMs
        return since < 0 || since >= every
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
