package fr.controleparental.child.update

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.pm.PackageInfoCompat
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.MainActivity
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.RingController
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.location.LocationCoordinator
import fr.controleparental.child.location.SosWindow
import fr.controleparental.child.service.SupervisionService
import java.io.File
import java.time.Instant
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * LOT 18 — Mise à jour AUTOMATIQUE de l'app, sans action de personne
 * (docs/22-MISES-A-JOUR-AUTO.md). Appelée par le service de supervision
 * ([tick], toutes les ~15 s ; une vérification par minute au plus).
 *
 * 1. lit le manifeste publié par la CI (adresse : BuildConfig.UPDATE_MANIFEST_URL) ;
 * 2. décide (UpdatePolicy.decide) : à jour / report (SOS, appel) / autorisation
 *    manquante / attente après un échec / installer ;
 * 3. télécharge l'APK, vérifie SHA-256, paquet, version et certificat de signature ;
 * 4. l'installe par PackageInstaller, SANS appui (USER_ACTION_NOT_REQUIRED,
 *    Android 12+, l'app se met à jour elle-même) ; Android remplace l'app puis
 *    MY_PACKAGE_REPLACED relance la supervision (BootReceiver) ;
 * 5. rend compte au serveur (RPC app_update_report) à chaque changement d'état.
 *
 * Transparence : notification « mise à jour installée » après chaque mise à jour
 * ([onPackageReplaced]) ; si Android exige un appui ou une autorisation, une
 * notification le dit. Aucune installation si l'enfant ne peut pas être prévenu
 * (notifications ou canaux « Mises à jour » coupés). Rien du tout — ni lecture du
 * manifeste, ni installation, ni compte rendu — sans notification de supervision
 * visible. Invariant (b) : tout démarrage attend un délai tiré au hasard (3 à 30 min) ;
 * un SOS ou un appel ne fait que l'allonger, et ce qui part au serveur est le même
 * qu'au calme (UpdatePolicy.outgoing, même cadence).
 */
object AppUpdater {
    private const val TAG = "MiseAJour"
    private const val PREFS = "app_update"
    private const val CHANNEL_INFO = "app_updates"
    private const val CHANNEL_ACTION = "app_update_action"
    private const val UPDATES_DIR = "updates"
    const val ACTION_INSTALL_STATUS = "fr.controleparental.child.update.INSTALL_STATUS"
    const val EXTRA_VERSION = "version"

    private val running = AtomicBoolean(false)
    @Volatile private var lastCheckElapsed = 0L
    @Volatile private var forceNext = false
    /** Instant (temps écoulé) où l'essai programmé devient possible : vérification dès lors. */
    @Volatile private var startDueElapsed = 0L
    /** Premier compte rendu de ce processus : toujours envoyé (version après une mise à jour). */
    @Volatile private var reportedThisProcess = false
    /** Suivi des épisodes « occupé » (SOS, appel, sonnerie, urgence, carte Important) : UpdatePolicy.BusyTracker. */
    private val busyTracker = UpdatePolicy.BusyTracker()

    /** Une seule instance par processus (préférences chiffrées coûteuses à ouvrir). */
    @Volatile private var storeCache: SupervisionStore? = null
    private fun store(context: Context): SupervisionStore =
        storeCache ?: SupervisionStore(context.applicationContext).also { storeCache = it }

    /** Client de téléchargement : APK de quelques Mo, réseau parfois lent. */
    private val downloadClient: OkHttpClient by lazy {
        Http.client.newBuilder().callTimeout(15, TimeUnit.MINUTES).readTimeout(60, TimeUnit.SECONDS).build()
    }

    /** « Mettre à jour maintenant » (commande du parent) : vérification au prochain passage, sans attente. */
    fun requestCheckNow() {
        forceNext = true
    }

    /**
     * Passage du service de supervision (~15 s). Ne bloque jamais : une seule
     * vérification à la fois, une par minute au plus (sauf commande du parent).
     */
    suspend fun tick(context: Context) {
        val app = context.applicationContext
        val now = SystemClock.elapsedRealtime()
        val busy = runCatching { observeBusy(app, now) }.getOrNull()
        // Invariant (b) : sans notification de supervision visible, rien (ni réseau, ni
        // installation, ni compte rendu). La commande du parent attend le retour de la notification.
        if (!SupervisionService.supervisionVisible(app)) {
            runCatching { prefs(app).edit().remove(K_NOT_BEFORE).apply() }   // blocage : « pas avant » retiré
            return
        }
        val startDue = startDueElapsed != 0L && now >= startDueElapsed
        if (!forceNext && !startDue && lastCheckElapsed != 0L && now - lastCheckElapsed < UpdatePolicy.CHECK_INTERVAL_MS) return
        if (!running.compareAndSet(false, true)) return
        try {
            lastCheckElapsed = now
            if (startDue) startDueElapsed = 0L
            val forced = forceNext
            forceNext = false
            withContext(Dispatchers.IO) { check(app, forced, busy) }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Log.w(TAG, "vérification interrompue : ${e.javaClass.simpleName}")
        } finally {
            running.set(false)
        }
    }

    // --- Vérification ------------------------------------------------------------

    private suspend fun check(context: Context, forced: Boolean, observedBusy: UpdatePolicy.Busy?) {
        val store = store(context)
        val enrollment = store.load() ?: return          // non appairé : rien à faire ni à rendre
        val prefs = prefs(context)
        val installed = BuildConfig.VERSION_CODE
        val nowWall = System.currentTimeMillis()

        val manifest = fetchManifest()
        if (manifest == null) {
            val failures = prefs.getInt(K_MANIFEST_FAILURES, 0) + 1
            prefs.edit().putInt(K_MANIFEST_FAILURES, failures).remove(K_NOT_BEFORE).apply()
            val state = UpdatePolicy.stateWhenManifestMissing(failures, prefs.getString(K_STATE, null))
            val detail = if (state == UpdatePolicy.STATE_CHECK_FAILED) UpdatePolicy.MANIFEST_UNREACHABLE else prefs.getString(K_DETAIL, null)
            report(context, store, enrollment.deviceId, state, detail.takeIf { state != UpdatePolicy.STATE_UNKNOWN }, null)
            return
        }
        prefs.edit().putInt(K_MANIFEST_FAILURES, 0).apply()
        Log.i(TAG, "manifeste lu : version publiée ${manifest.versionCode}, installée $installed")

        val busy = observedBusy ?: UpdatePolicy.Busy(sosLive = false, callActive = false, lastBusyEndedElapsedMs = null)
        val honoured = forced && UpdatePolicy.forceHonoured(prefs.getString(K_STATE, null))
        if (honoured) prefs.edit().remove(K_RETRY_AT).apply()        // UpdatePolicy.afterForce
        val decision = UpdatePolicy.decide(
            installedVersion = installed,
            manifest = manifest,
            ownCertSha256 = ownCertificates(context).singleOrNull(),
            canInstall = canInstall(context),
            busy = busy,
            attempts = attempts(prefs),
            nowElapsedMs = SystemClock.elapsedRealtime(),
            nowWallMs = nowWall,
            // « Mettre à jour maintenant » : lève l'attente après un ÉCHEC seulement — et pour de
            // bon (afterForce : la date de nouvel essai est effacée des préférences).
            forced = honoured,
            supervisionVisible = SupervisionService.supervisionVisible(context),
            updateNoticeAllowed = updateNoticeAllowed(context),
        )
        // Pas de journal de la décision (elle pourrait refléter un appel) : seulement ce qui part.
        val local = prefs.getString(K_STATE, null)?.let { UpdatePolicy.Report(it, prefs.getString(K_DETAIL, null), null) }
        if (UpdatePolicy.clearsNotBefore(decision.action)) prefs.edit().remove(K_NOT_BEFORE).apply()
        val out = UpdatePolicy.outgoing(decision, local, manifest.versionCode) ?: return   // supervision non visible
        when (decision.action) {
            UpdatePolicy.Action.UP_TO_DATE -> {
                clearAttempts(prefs)
                cancelNotification(context, NotificationIds.APP_UPDATE_ACTION)
                deleteDownloads(context)
            }
            UpdatePolicy.Action.ASK_PERMISSION -> notifyPermissionNeeded(context)
            UpdatePolicy.Action.INSTALL_LOST -> recordLostInstall(context, nowWall)
            // Essai dû : instant « pas avant » tiré au hasard (3 à 30 min), gardé.
            UpdatePolicy.Action.SCHEDULE_START -> {
                val delay = UpdatePolicy.startDelayMs(
                    java.security.SecureRandom().nextDouble(), BuildConfig.UPDATE_START_MIN_MS, BuildConfig.UPDATE_START_JITTER_MS,
                )
                prefs.edit().putLong(K_NOT_BEFORE, nowWall + delay).apply()
                // Vérification dès l'instant atteint (sinon à la cadence d'une minute).
                if (delay < UpdatePolicy.CHECK_INTERVAL_MS) startDueElapsed = SystemClock.elapsedRealtime() + delay + 1_000L
            }
            UpdatePolicy.Action.DOWNLOAD_AND_INSTALL -> {
                prefs.edit().remove(K_NOT_BEFORE).apply()      // un nouvel essai retirera son délai
                cancelNotification(context, NotificationIds.APP_UPDATE_ACTION)
            }
            else -> Unit
        }
        report(context, store, enrollment.deviceId, out.state, out.detail, manifest)
        if (decision.action == UpdatePolicy.Action.DOWNLOAD_AND_INSTALL) {
            Log.i(TAG, "téléchargement de la version ${manifest.versionCode}")
            downloadAndInstall(context, store, enrollment.deviceId, manifest)
        }
    }

    private suspend fun downloadAndInstall(context: Context, store: SupervisionStore, deviceId: String, manifest: UpdatePolicy.Manifest) {
        val dir = File(context.noBackupFilesDir, UPDATES_DIR).apply { mkdirs() }
        val free = runCatching { StatFs(dir.path).availableBytes }.getOrDefault(Long.MAX_VALUE)
        if (!UpdatePolicy.enoughSpace(free, manifest.size)) {
            fail(context, store, deviceId, manifest, UpdatePolicy.STORAGE)
            return
        }
        val apk = File(dir, "app-${manifest.versionCode}.apk")
        // APK déjà téléchargé et vérifié (Android attendait un appui) : réutilisé tel quel
        // s'il a toujours la somme publiée — pas de nouveau téléchargement complet.
        val kept = if (apk.isFile) runCatching { apk.inputStream().use { UpdatePolicy.sha256Hex(it) } }.getOrNull() else null
        val fileSha = if (kept != null && kept == manifest.sha256) {
            Log.i(TAG, "APK ${manifest.versionCode} déjà téléchargé : réutilisé")
            kept
        } else when (val d = download(manifest.apkUrl, apk, UpdatePolicy.maxDownloadBytes(manifest.size))) {
            is Download.Ok -> d.sha256
            is Download.Failed -> {
                fail(context, store, deviceId, manifest, d.detail)
                return
            }
        }
        // Vérifications AVANT l'installation (Android vérifie en plus la signature).
        val archive = runCatching { archiveInfo(context, apk) }.getOrNull()
        val refused = UpdatePolicy.verifyArchive(
            manifest = manifest,
            fileSha256 = fileSha,
            ownPackage = context.packageName,
            archivePackage = archive?.packageName,
            archiveVersion = archive?.let { PackageInfoCompat.getLongVersionCode(it) },
            ownCerts = ownCertificates(context),
            archiveCerts = archive?.let { certificatesOf(it) } ?: emptySet(),
        )
        if (refused != null) {
            apk.delete()
            fail(context, store, deviceId, manifest, refused)
            return
        }
        // Le téléchargement a pu durer : SOS ou appel commencé entre-temps, notification
        // coupée → on attend ; l'état « downloading » continue d'être remonté à la cadence
        // normale (prochaine vérification : nouvel instant « pas avant », APK réutilisé).
        // Blocages indépendants de l'enfant testés AVANT l'appel : « needs_permission » part au
        // même moment, appel ou non.
        val nowElapsed = SystemClock.elapsedRealtime()
        if (!SupervisionService.supervisionVisible(context)) return
        if (!updateNoticeAllowed(context)) {
            report(context, store, deviceId, UpdatePolicy.STATE_NEEDS_PERMISSION, UpdatePolicy.UPDATE_NOTICE_OFF, manifest)
            return
        }
        if (!canInstall(context)) {
            notifyPermissionNeeded(context)
            report(context, store, deviceId, UpdatePolicy.STATE_NEEDS_PERMISSION, null, manifest)
            return
        }
        if (UpdatePolicy.isBusy(observeBusy(context, nowElapsed), nowElapsed)) return
        report(context, store, deviceId, UpdatePolicy.STATE_INSTALLING, null, manifest)
        try {
            install(context, apk, manifest)
            Log.i(TAG, "installation de la version ${manifest.versionCode} lancée")
        } catch (e: Exception) {
            Log.w(TAG, "session d'installation refusée : ${e.javaClass.simpleName}")
            prefs(context).edit().remove(K_INSTALLING_VERSION).remove(K_INSTALL_STARTED).commit()
            fail(context, store, deviceId, manifest, UpdatePolicy.INSTALL_SESSION)
        }
    }

    /** Échec : état remonté, nouvel essai automatique après une attente croissante. */
    private suspend fun fail(context: Context, store: SupervisionStore, deviceId: String, manifest: UpdatePolicy.Manifest, detail: String) {
        val p = prefs(context)
        val failures = p.getInt(K_FAILURES, 0) + 1
        p.edit().putInt(K_FAILURES, failures)
            .putLong(K_RETRY_AT, System.currentTimeMillis() + UpdatePolicy.backoffMs(failures)).apply()
        Log.w(TAG, "échec de la mise à jour vers ${manifest.versionCode} : $detail (essai n° $failures)")
        report(context, store, deviceId, UpdatePolicy.STATE_FAILED, detail, manifest)
    }

    // --- Réseau ------------------------------------------------------------------

    private fun fetchManifest(): UpdatePolicy.Manifest? {
        val base = BuildConfig.UPDATE_MANIFEST_URL
        if (base.isBlank()) return null
        val req = Request.Builder()
            .url(UpdatePolicy.manifestUrlWithBuster(base, System.currentTimeMillis()))
            .header("Cache-Control", "no-cache")
            .build()
        return runCatching {
            Http.syncClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body ?: return null
                // Taille contrôlée AVANT de lire : annoncée, puis lecture bornée à 16 Kio + 1.
                if (body.contentLength() > UpdatePolicy.MAX_MANIFEST_BYTES) return null
                val source = body.source()
                if (source.request(UpdatePolicy.MAX_MANIFEST_BYTES + 1)) return null
                val text = source.buffer.readUtf8()
                UpdatePolicy.parseManifest(
                    text,
                    allowCleartext = BuildConfig.UPDATE_ALLOW_CLEARTEXT,
                    apkPrefix = UpdatePolicy.apkUrlPrefix(base),
                )
            }
        }.getOrNull()
    }

    /** Issue d'un téléchargement : empreinte SHA-256, ou raison de l'échec. */
    private sealed interface Download {
        data class Ok(val sha256: String) : Download
        data class Failed(val detail: String) : Download
    }

    /**
     * Télécharge vers [target] (fichier partiel puis renommé). Jamais plus de
     * [maxBytes] : au-delà, le téléchargement est coupé et le fichier partiel supprimé
     * (un fichier plus gros que celui annoncé n'est pas le bon).
     */
    private fun download(url: String, target: File, maxBytes: Long): Download {
        val part = File(target.parentFile, target.name + ".part")
        val result = runCatching {
            downloadClient.newCall(Request.Builder().url(url).build()).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching Download.Failed(UpdatePolicy.NETWORK)
                val body = resp.body ?: return@runCatching Download.Failed(UpdatePolicy.NETWORK)
                if (body.contentLength() > maxBytes) return@runCatching Download.Failed(UpdatePolicy.DOWNLOAD_TOO_LARGE)
                var total = 0L
                part.outputStream().use { out ->
                    body.byteStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            total += n
                            if (total > maxBytes) return@runCatching Download.Failed(UpdatePolicy.DOWNLOAD_TOO_LARGE)
                            out.write(buf, 0, n)
                        }
                    }
                }
            }
            val sha = part.inputStream().use { UpdatePolicy.sha256Hex(it) }
            target.delete()
            if (!part.renameTo(target)) Download.Failed(UpdatePolicy.STORAGE) else Download.Ok(sha)
        }.getOrElse { Download.Failed(UpdatePolicy.NETWORK) }
        if (result is Download.Failed) part.delete()
        return result
    }

    // --- Installation ------------------------------------------------------------

    /**
     * Lance l'installation dans une session NEUVE, la seule dont les comptes rendus comptent
     * ensuite ([recordInstallStatus]). Visible du module : UpdateSessionTest vérifie l'ordre
     * des étapes, sur lequel tout repose.
     */
    internal fun install(context: Context, apk: File, manifest: UpdatePolicy.Manifest) {
        val installer = context.packageManager.packageInstaller
        beginAttempt(context, manifest)
        // Sessions laissées par un essai précédent (Android attendait un appui, ou n'a jamais
        // répondu) : abandonnées. Android en rend compte aussi, tout de suite ou plus tard :
        // plus aucune d'elles n'est « en cours », ces comptes rendus sont donc ignorés.
        runCatching {
            for (old in installer.mySessions) {
                if (old.appPackageName == null || old.appPackageName == context.packageName) {
                    runCatching { installer.abandonSession(old.sessionId) }
                }
            }
        }
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(apk.length())
            // Android 12+ : aucune confirmation quand l'app se met à jour elle-même
            // (UPDATE_PACKAGES_WITHOUT_USER_ACTION + « Installer des applis inconnues »).
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        try {
            setCurrentSession(context, sessionId)      // AVANT `commit` : la réponse peut arriver aussitôt
            installer.openSession(sessionId).use { session ->
                session.openWrite("base.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out, 64 * 1024) }
                    session.fsync(out)
                }
                val intent = Intent(context, UpdateStatusReceiver::class.java)
                    .setAction(ACTION_INSTALL_STATUS)
                    .setPackage(context.packageName)
                    .putExtra(EXTRA_VERSION, manifest.versionCode)
                // MUTABLE obligatoire : Android y ajoute le statut et, s'il faut un appui,
                // l'écran de confirmation. Intention EXPLICITE (composant fixé).
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
                val pending = PendingIntent.getBroadcast(context, sessionId, intent, flags)
                session.commit(pending.intentSender)
            }
        } catch (e: Exception) {
            setCurrentSession(context, null)           // échec compté une fois, par l'appelant : pas par cet abandon
            runCatching { installer.abandonSession(sessionId) }
            throw e
        }
    }

    /**
     * Compte rendu d'Android sur une session d'installation (UpdateStatusReceiver). Celui d'une
     * autre session que celle en cours est ignoré : il ne change rien, et rien ne part.
     */
    suspend fun onInstallStatus(context: Context, versionCode: Int, report: UpdatePolicy.InstallReport, confirm: Intent?) {
        val app = context.applicationContext
        val outcome = recordInstallStatus(app, versionCode, report) ?: return
        if (outcome.askUser && confirm != null) notifyTapToInstall(app, confirm)
        if (report.status == UpdatePolicy.STATUS_SUCCESS) return
        if (!outcome.askUser) {
            cancelNotification(app, NotificationIds.APP_UPDATE_ACTION)   // session finie : l'appui n'ouvrirait plus rien
            notifyBlocked(app, versionCode, outcome.detail)
        }
        val store = store(app)
        val deviceId = store.load()?.deviceId ?: return
        report(app, store, deviceId, outcome.state, outcome.detail, null, availableOverride = versionCode)
    }

    // Mémoire de l'essai en cours. Une fonction à la fois (@Synchronized) : la réponse d'Android
    // arrive sur un autre fil que celui qui lance l'essai.

    /** Nouvel essai : ses marques et, d'un seul bloc, plus aucune session « en cours » avant la sienne. */
    @Synchronized
    private fun beginAttempt(context: Context, manifest: UpdatePolicy.Manifest) {
        prefs(context).edit()
            .remove(K_SESSION_ID).remove(K_FAILURE_COUNTED)
            .putInt(K_INSTALLING_VERSION, manifest.versionCode)
            .putLong(K_INSTALL_STARTED, System.currentTimeMillis())
            .putInt(K_PREVIOUS_VERSION, BuildConfig.VERSION_CODE)
            .putString(K_PENDING_NAME, manifest.versionName)
            .commit()
    }

    @Synchronized
    private fun setCurrentSession(context: Context, sessionId: Int?) {
        val e = prefs(context).edit()
        if (sessionId == null) e.remove(K_SESSION_ID) else e.putInt(K_SESSION_ID, sessionId)
        e.commit()
    }

    /** Suite à donner au compte rendu, mémorisée ; null : il ne concerne pas l'essai en cours. */
    @Synchronized
    private fun recordInstallStatus(context: Context, versionCode: Int, report: UpdatePolicy.InstallReport): UpdatePolicy.InstallOutcome? {
        val p = prefs(context)
        val current = if (p.contains(K_SESSION_ID)) p.getInt(K_SESSION_ID, 0) else null
        val said = "statut ${report.status} — Android : ${report.message?.take(300) ?: "?"}"
        if (!UpdatePolicy.concernsCurrentSession(report, current)) {
            Log.i(TAG, "compte rendu ignoré : session ${report.sessionId ?: "?"}, en cours ${current ?: "aucune"}, $said")
            return null
        }
        val asked = report.status == UpdatePolicy.STATUS_PENDING_USER_ACTION
        val failed = !asked && report.status != UpdatePolicy.STATUS_SUCCESS
        val failures = p.getInt(K_FAILURES, 0) + (if (failed && !p.getBoolean(K_FAILURE_COUNTED, false)) 1 else 0)
        val prompts = p.getInt(K_USER_ACTION_PROMPTS, 0) + (if (asked) 1 else 0)
        val outcome = UpdatePolicy.installOutcome(report, failures, prompts)
        Log.i(TAG, "compte rendu d'installation (version $versionCode, session $current) : ${outcome.state} ${outcome.detail ?: ""}, $said")
        val e = p.edit().putInt(K_FAILURES, failures).putInt(K_USER_ACTION_PROMPTS, prompts)
            .remove(K_INSTALLING_VERSION).remove(K_INSTALL_STARTED)
        // Confirmation demandée : la réponse de la personne viendra de la MÊME session. Sinon,
        // Android n'a plus rien à en dire.
        if (!asked) e.remove(K_SESSION_ID)
        outcome.retryInMs?.let { e.putLong(K_RETRY_AT, System.currentTimeMillis() + it) }
        e.commit()
        return outcome
    }

    /**
     * Android n'a pas répondu à temps (UpdatePolicy.Action.INSTALL_LOST) : un échec de plus. La
     * session reste « en cours » jusqu'au prochain essai : une réponse tardive dira la vraie
     * raison, sans compter un second échec pour le même essai. Visible du module : UpdateSessionTest.
     */
    @Synchronized
    internal fun recordLostInstall(context: Context, nowWall: Long) {
        val p = prefs(context)
        val failures = p.getInt(K_FAILURES, 0) + 1
        Log.w(TAG, "aucune réponse d'Android à l'installation (essai n° $failures)")
        p.edit().putInt(K_FAILURES, failures).putLong(K_RETRY_AT, nowWall + UpdatePolicy.backoffMs(failures))
            .putBoolean(K_FAILURE_COUNTED, true).remove(K_INSTALLING_VERSION).remove(K_INSTALL_STARTED).commit()
    }

    // --- Après la mise à jour ----------------------------------------------------

    /**
     * MY_PACKAGE_REPLACED (BootReceiver) : la nouvelle version tourne. Notification
     * de transparence pour l'enfant, nettoyage ; le compte rendu (nouvelle version)
     * part au premier passage du service, relancé par BootReceiver.
     */
    fun onPackageReplaced(context: Context) {
        val app = context.applicationContext
        val p = prefs(app)
        val current = BuildConfig.VERSION_CODE
        val seen = p.getInt(K_LAST_RUNNING_VERSION, 0)
        p.edit()
            .putInt(K_LAST_RUNNING_VERSION, current)
            .putLong(K_UPDATED_AT, System.currentTimeMillis())
            .remove(K_INSTALLING_VERSION).remove(K_INSTALL_STARTED).remove(K_SESSION_ID).remove(K_RETRY_AT).remove(K_FAILURES)
            .remove(K_USER_ACTION_PROMPTS).remove(K_NOT_BEFORE).remove(K_STATE).remove(K_DETAIL)
            .commit()
        deleteDownloads(app)
        cancelNotification(app, NotificationIds.APP_UPDATE_ACTION)
        cancelNotification(app, NotificationIds.APP_UPDATE_BLOCKED)
        if (seen != current) notifyUpdated(app)
        // Nouveau processus : vérification et compte rendu tout de suite.
        lastCheckElapsed = 0L
        reportedThisProcess = false
    }

    /** Date de la dernière mise à jour observée (heure murale), ou null. Lu par l'écran « Mes données ». */
    fun lastUpdatedAt(context: Context): Long? =
        prefs(context.applicationContext).getLong(K_UPDATED_AT, 0L).takeIf { it > 0L }

    // --- Comptes rendus ------------------------------------------------------------

    private suspend fun report(
        context: Context,
        store: SupervisionStore,
        deviceId: String,
        state: String,
        detail: String?,
        manifest: UpdatePolicy.Manifest?,
        availableOverride: Int? = null,
    ) {
        // Invariant (b) : aucun compte rendu sans notification de supervision visible.
        if (!SupervisionService.supervisionVisible(context)) return
        val p = prefs(context)
        val available = manifest?.versionCode ?: availableOverride
        val next = UpdatePolicy.Report(state, detail, available ?: p.getInt(K_LAST_AVAILABLE, 0).takeIf { it > 0 })
        // Compte rendu précédent pour CET appareil seulement (un nouvel appairage = nouvel
        // identifiant : il est informé tout de suite).
        val previous = p.getString(K_REPORTED, null)?.takeIf { p.getString(K_REPORTED_DEVICE, null) == deviceId }?.let { decodeReport(it) }
        val lastAt = p.getLong(K_REPORTED_AT, 0L).takeIf { it > 0L }
        val e = p.edit().putString(K_STATE, state).putString(K_DETAIL, detail)
        if (available != null) e.putInt(K_LAST_AVAILABLE, available)
        manifest?.versionName?.let { e.putString(K_LAST_AVAILABLE_NAME, it) }
        e.apply()
        val now = System.currentTimeMillis()
        if (reportedThisProcess && previous != null && !UpdatePolicy.shouldReport(previous, lastAt, next, now)) return
        val args = JSONObject()
            .put("p_device", deviceId)
            .put("p_version_code", BuildConfig.VERSION_CODE)
            .put("p_version_name", BuildConfig.VERSION_NAME)
            .put("p_state", state)
            .put("p_detail", detail ?: JSONObject.NULL)
            .put("p_available_version_code", available ?: JSONObject.NULL)
            .put("p_available_version_name", manifest?.versionName ?: JSONObject.NULL)
            .put("p_installed_at", installedAtIso(context) ?: JSONObject.NULL)
        when (val res = SupabaseClient(store, Http.syncClient).rpc("app_update_report", args)) {
            is SupabaseClient.GetResult.Ok -> {
                reportedThisProcess = true
                p.edit().putString(K_REPORTED, encodeReport(next)).putString(K_REPORTED_DEVICE, deviceId).putLong(K_REPORTED_AT, now).apply()
                Log.i(TAG, "compte rendu envoyé : $state ${detail ?: ""} (installée ${BuildConfig.VERSION_CODE}, disponible ${next.availableVersion ?: "?"})")
            }
            // Serveur sans la migration 0063 (http_404) ou hors ligne : nouvel essai au passage suivant.
            is SupabaseClient.GetResult.Error -> Log.w(TAG, "compte rendu non envoyé : ${res.code}")
        }
    }

    private fun encodeReport(r: UpdatePolicy.Report): String =
        JSONObject().put("s", r.state).put("d", r.detail ?: JSONObject.NULL).put("a", r.availableVersion ?: JSONObject.NULL).toString()

    private fun decodeReport(s: String): UpdatePolicy.Report? = runCatching {
        val o = JSONObject(s)
        UpdatePolicy.Report(
            o.getString("s"),
            if (o.isNull("d")) null else o.getString("d"),
            if (o.isNull("a")) null else o.getInt("a"),
        )
    }.getOrNull()

    /** Date d'installation d'Android (premier compte rendu seulement, côté serveur). */
    private fun installedAtIso(context: Context): String? = runCatching {
        val t = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        if (t > 0) Instant.ofEpochMilli(t).toString() else null
    }.getOrNull()

    // --- Occupé : SOS, appel, sonnerie, urgence, carte Important ----------------------

    /**
     * Installer tue le processus : rien pendant un SOS, un appel, une sonnerie, la retenue
     * « urgence » (112, composeur, 2 min ensuite) ou une carte Important à l'écran (plafond :
     * UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS). Report seulement : la mise à jour reprend
     * d'elle-même au prochain moment libre.
     */
    private fun observeBusy(context: Context, nowElapsed: Long): UpdatePolicy.Busy {
        val mode = runCatching { (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode }.getOrNull()
        val signals = UpdatePolicy.Signals(
            sosLive = runCatching { sosLive(context, nowElapsed) }.getOrDefault(false),
            callActive = UpdatePolicy.callActive(mode),
            ringing = RingController.session.value != null,
            // Lecture déjà prudente en interne (audio illisible = appel) ; une exception
            // permanente ne doit pas bloquer les mises à jour pour toujours.
            emergencyHold = runCatching { AttentionCoordinator.emergencyBusy(context) }.getOrDefault(false),
            importantCardShown = AttentionCoordinator.importantCardShown(),
        )
        val obs = busyTracker.observe(signals, nowElapsed) { java.security.SecureRandom().nextDouble() }
        if (obs.episodeEnded) {
            // Essai en attente : son instant « pas avant » (gardé, survit à un redémarrage du
            // processus) est repoussé d'autant.
            runCatching {
                val p = prefs(context)
                val nowWall = System.currentTimeMillis()
                val nb = UpdatePolicy.validNotBefore(p.getLong(K_NOT_BEFORE, 0L).takeIf { it > 0L }, nowWall)
                if (nb != null) p.edit().putLong(K_NOT_BEFORE, maxOf(nb, nowWall + obs.busy.quietAfterMs)).apply()
            }
        }
        return obs.busy
    }

    /**
     * SOS en cours : déclenché sur CET appareil, dans sa fenêtre de diffusion (15 min) et
     * non clos par le parent (UpdatePolicy.sosActive).
     */
    private fun sosLive(context: Context, nowElapsed: Long): Boolean {
        val known = LocationCoordinator.sosLiveOpen
        if (known != null) return UpdatePolicy.sosActive(known, inLocalWindow = true)
        val store = store(context)
        val boot = BootClock.bootCount(context)
        val inWindow = listOfNotNull(store.localSos, store.localSosPrevious).any { s ->
            SosWindow.isLive(s.id, s.id, s.boot, boot, s.startedElapsedMs, nowElapsed, LocationCoordinator.MAX_SOS_LIVE_MS)
        }
        return UpdatePolicy.sosActive(null, inWindow)
    }

    // --- Autorisations, certificats --------------------------------------------------

    /** « Installer des applis inconnues » accordé à l'app (Android 8+). */
    fun canInstall(context: Context): Boolean =
        runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)

    @SuppressLint("PackageManagerGetSignatures")
    private fun ownCertificates(context: Context): Set<String> = runCatching {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES
        else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
        certificatesOf(context.packageManager.getPackageInfo(context.packageName, flags))
    }.getOrDefault(emptySet())

    @SuppressLint("PackageManagerGetSignatures")
    private fun archiveInfo(context: Context, apk: File): PackageInfo? {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES
        else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
        @Suppress("DEPRECATION")
        return context.packageManager.getPackageArchiveInfo(apk.path, flags)
    }

    /** Empreintes SHA-256 des certificats de signature ACTUELS d'un paquet. */
    private fun certificatesOf(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val s = info.signingInfo ?: return emptySet()
            if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory?.takeLast(1)?.toTypedArray()
        } else {
            @Suppress("DEPRECATION") info.signatures
        }
        return sigs.orEmpty().map { UpdatePolicy.sha256Hex(it.toByteArray()) }.toSet()
    }

    // --- Notifications (registre unique : NotificationIds) -------------------------

    private fun ensureChannels(nm: NotificationManager, context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_INFO, context.getString(R.string.update_channel), NotificationManager.IMPORTANCE_LOW)
                    .apply { description = context.getString(R.string.update_channel_description) },
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ACTION, context.getString(R.string.update_action_channel), NotificationManager.IMPORTANCE_DEFAULT),
            )
        }
    }

    private fun canNotify(context: Context): Boolean =
        runCatching { NotificationManagerCompat.from(context).areNotificationsEnabled() }.getOrDefault(false)

    /**
     * L'enfant sera-t-il prévenu de la mise à jour ? Notifications de l'app autorisées
     * ET canal « Mises à jour » non coupé (créé au besoin). Sinon : pas d'installation
     * (silencieuse ou non), état « en attente d'une autorisation » côté parent.
     */
    private fun updateNoticeAllowed(context: Context): Boolean = runCatching {
        if (!canNotify(context)) return@runCatching false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm, context)
            // « Mises à jour » (après l'installation) ET « Mise à jour à confirmer » (appui demandé).
            for (id in listOf(CHANNEL_INFO, CHANNEL_ACTION)) {
                val ch = nm.getNotificationChannel(id)
                if (ch == null || ch.importance == NotificationManager.IMPORTANCE_NONE) return@runCatching false
            }
        }
        true
    }.getOrDefault(false)

    private fun notifyUpdated(context: Context) {
        if (!canNotify(context)) return
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm, context)
            val text = context.getString(R.string.update_installed_text, BuildConfig.VERSION_NAME)
            nm.notify(NotificationIds.APP_UPDATED, information(context, context.getString(R.string.update_installed_title), text))
        }
    }

    /**
     * La protection du téléphone a refusé [version] : l'enfant l'apprend sans bruit, une fois par
     * version. Mémorisé seulement si l'avis a pu s'afficher ; sinon il partira au refus suivant.
     */
    private fun notifyBlocked(context: Context, version: Int, reason: String?) {
        val p = prefs(context)
        val last = p.getInt(K_BLOCKED_NOTICE_VERSION, 0).takeIf { it > 0 }
        if (!UpdatePolicy.blockedNoticeDue(reason, version, last) || !updateNoticeAllowed(context)) return
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val text = context.getString(R.string.update_blocked_text)
            nm.notify(NotificationIds.APP_UPDATE_BLOCKED, information(context, context.getString(R.string.update_blocked_title), text))
            p.edit().putInt(K_BLOCKED_NOTICE_VERSION, version).commit()
        }
    }

    /** Information discrète (canal « Mises à jour ») ; un appui ouvre l'application. */
    private fun information(context: Context, title: String, text: String): Notification {
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(context, CHANNEL_INFO)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
    }

    private fun notifyPermissionNeeded(context: Context) {
        if (!canNotify(context)) return
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm, context)
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val tap = PendingIntent.getActivity(context, 1, settings, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val text = context.getString(R.string.update_permission_text)
            val n = NotificationCompat.Builder(context, CHANNEL_ACTION)
                .setSubText(context.getString(R.string.amana_supervision))
                .setContentTitle(context.getString(R.string.update_permission_title))
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(tap)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setGroup(NotificationGroups.alert(NotificationIds.APP_UPDATE_ACTION))
                .build()
            nm.notify(NotificationIds.APP_UPDATE_ACTION, n)
        }
    }

    /** STATUS_PENDING_USER_ACTION : « Touche pour installer la mise à jour » (écran d'Android). */
    private fun notifyTapToInstall(context: Context, confirm: Intent) {
        if (!canNotify(context)) return
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            ensureChannels(nm, context)
            val tap = PendingIntent.getActivity(
                context, 2, confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val text = context.getString(R.string.update_tap_text)
            val n = NotificationCompat.Builder(context, CHANNEL_ACTION)
                .setSubText(context.getString(R.string.amana_supervision))
                .setContentTitle(context.getString(R.string.update_tap_title))
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(tap)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setGroup(NotificationGroups.alert(NotificationIds.APP_UPDATE_ACTION))
                .build()
            nm.notify(NotificationIds.APP_UPDATE_ACTION, n)
        }
    }

    private fun cancelNotification(context: Context, id: Int) {
        runCatching { (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(id) }
    }

    // --- Mémoire --------------------------------------------------------------------

    private fun prefs(context: Context): SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun attempts(p: SharedPreferences) = UpdatePolicy.Attempts(
        retryAtWallMs = p.getLong(K_RETRY_AT, 0L).takeIf { it > 0L },
        installingVersion = p.getInt(K_INSTALLING_VERSION, 0).takeIf { it > 0 },
        installStartedWallMs = p.getLong(K_INSTALL_STARTED, 0L).takeIf { it > 0L },
        notBeforeWallMs = p.getLong(K_NOT_BEFORE, 0L).takeIf { it > 0L },
    )

    private fun clearAttempts(p: SharedPreferences) {
        p.edit().remove(K_RETRY_AT).remove(K_FAILURES).remove(K_USER_ACTION_PROMPTS).remove(K_INSTALLING_VERSION).remove(K_INSTALL_STARTED)
            .remove(K_SESSION_ID).remove(K_NOT_BEFORE).apply()
    }

    private fun deleteDownloads(context: Context) {
        runCatching { File(context.noBackupFilesDir, UPDATES_DIR).deleteRecursively() }
    }

    private const val K_STATE = "state"
    private const val K_DETAIL = "detail"
    private const val K_FAILURES = "failures"
    private const val K_USER_ACTION_PROMPTS = "user_action_prompts"
    private const val K_NOT_BEFORE = "not_before"
    private const val K_RETRY_AT = "retry_at"
    private const val K_MANIFEST_FAILURES = "manifest_failures"
    private const val K_INSTALLING_VERSION = "installing_version"
    private const val K_INSTALL_STARTED = "install_started"
    /** Session d'installation en cours : la seule dont les comptes rendus comptent. */
    private const val K_SESSION_ID = "session_id"
    /** L'échec de cet essai est déjà compté (aucune réponse à temps). Remis à zéro à chaque essai. */
    private const val K_FAILURE_COUNTED = "failure_counted"
    /** Dernière version dont l'enfant sait qu'elle a été refusée par la protection du téléphone. */
    private const val K_BLOCKED_NOTICE_VERSION = "blocked_notice_version"
    private const val K_PREVIOUS_VERSION = "previous_version"
    private const val K_PENDING_NAME = "pending_name"
    private const val K_LAST_AVAILABLE = "last_available"
    private const val K_LAST_AVAILABLE_NAME = "last_available_name"
    private const val K_LAST_RUNNING_VERSION = "last_running_version"
    private const val K_UPDATED_AT = "updated_at"
    private const val K_REPORTED = "reported"
    private const val K_REPORTED_AT = "reported_at"
    private const val K_REPORTED_DEVICE = "reported_device"
}
