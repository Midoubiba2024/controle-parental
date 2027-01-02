package fr.controleparental.child.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.annotation.StringRes
import androidx.core.app.NotificationCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.AppInventoryCollector
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.enforce.RingController
import fr.controleparental.child.filter.FilterCache
import fr.controleparental.child.filter.FilterNotifications
import fr.controleparental.child.filter.FilterRuntime
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.location.GeofenceManager
import fr.controleparental.child.safety.SafetyCache
import fr.controleparental.child.data.ChildProfileStore
import fr.controleparental.child.data.LastUpload
import fr.controleparental.child.enforce.TodayStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Démontage CENTRALISÉ et IDEMPOTENT après un désenrôlement (session perdue,
 * appareil retiré par le parent — docs/14-APPAIRAGE.md §4–§5).
 *
 * 🔴 Transparence (docs/02-CONFORMITE.md) : aucune restriction ne doit survivre à
 * la notification de supervision. Ordre : (1) levée de TOUTES les restrictions et
 * effacement des caches, (2) notification visible expliquant ce qui s'est passé,
 * (3) arrêt du service de supervision (sa notification disparaît en dernier).
 *
 * Indépendant de la boucle du service : lancé par [SupervisionStore.unenroll]
 * quel que soit l'appelant, et rejoué (drapeau « démontage en attente », écrit
 * dans le même commit que l'effacement) au démarrage de l'appli et au boot si le
 * processus a été tué en cours de route.
 *
 * Statut « propriétaire de l'appareil » (LOT 13d, S2) : rendu SEULEMENT quand le
 * serveur CONFIRME le retrait ([SupervisionStore.UnenrollReason.DEVICE_REMOVED],
 * RPC `device_supervision_state`, étape 6) — étape irréversible. Conservé après
 * une perte de session et après un retrait seulement DÉDUIT d'une lecture vide de
 * `devices` (DEVICE_REVOKED, repli LOT 12) ; toutes les restrictions sont levées
 * dans tous les cas.
 */
object Unenrollment {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()

    /**
     * Nombre de démontages terminés dans ce processus : l'écran d'appairage relit
     * alors l'état réel (statut de propriétaire rendu ou non) pour son message.
     */
    private val _finished = MutableStateFlow(0)
    val finished: StateFlow<Int> = _finished.asStateFlow()

    /** Lance le démontage en tâche de fond (n'attend pas). */
    fun releaseAsync(
        context: Context,
        reason: SupervisionStore.UnenrollReason?,
        previousEnrollment: SupervisionStore.Enrollment? = null,
    ) {
        val app = context.applicationContext ?: context
        scope.launch { release(app, reason, previousEnrollment) }
    }

    /**
     * Filet de sécurité (démarrage de l'appli, boot) : rejoue le démontage s'il a
     * été interrompu. Ne fait rien pour un appareil enrôlé ou jamais désenrôlé.
     */
    fun resumeIfPending(context: Context) {
        val app = context.applicationContext ?: context
        scope.launch { resumeIfPendingNow(app) }
    }

    /** Variante bloquante du filet (BroadcastReceiver avec goAsync). */
    suspend fun resumeIfPendingNow(context: Context) {
        val store = runCatching { SupervisionStore(context) }.getOrNull() ?: return
        if (!store.isEnrolled && store.teardownPending) release(context, null)
    }

    /**
     * Exécute [block] SEULEMENT si l'enrôlement [deviceId] (capturé AVANT les appels
     * réseau) est toujours le courant, sous le MÊME verrou que [release] : une
     * synchro en vol ne peut plus réappliquer une restriction, réécrire un cache
     * ou réenregistrer un géorepère après (ou pendant) le démontage. null sinon.
     * [block] ne doit ni suspendre ni rappeler [Unenrollment].
     */
    suspend fun <T> ifStillEnrolled(deviceId: String, block: () -> T): T? = mutex.withLock {
        if (SupervisionStore.current.value?.deviceId == deviceId) block() else null
    }

    /**
     * Exécute [block] en exclusion mutuelle avec le démontage (appairage) : un
     * appairage ne peut pas aboutir PENDANT un démontage, et inversement.
     */
    suspend fun <T> exclusive(block: () -> T): T = mutex.withLock { block() }

    /** [reason] null = reprise du filet (la notification a déjà pu être publiée). */
    suspend fun release(
        context: Context,
        reason: SupervisionStore.UnenrollReason?,
        previousEnrollment: SupervisionStore.Enrollment? = null,
    ) = mutex.withLock {
        val store = runCatching { SupervisionStore(context) }.getOrNull() ?: return@withLock
        // Ré-appairé entre-temps : ne surtout rien démonter.
        if (store.isEnrolled) return@withLock
        // Reprise en double (filet déjà passé) : rien à refaire.
        if (reason == null && !store.teardownPending) return@withLock

        // 1. Restrictions système (device owner) : suspensions, verrou des réglages, VPN always-on.
        runCatching { releaseDeviceOwnerRestrictions(context) }
        // 1 bis. LOT 13d (T10) : plus de message « tes parents ont… » dans les dialogues
        //    système. Avant l'étape 6 : une fois le statut rendu, l'app ne pourrait plus
        //    les effacer. Aussi hors propriétaire (simple administrateur) : sans effet
        //    s'il n'y a rien.
        runCatching { ReinforcedEnforcer(context).clearSupportMessages() }
        // 2. Filtrage DNS : arrêt du tunnel (le service vide aussi son journal en attente).
        // LOT 23 : aussi quand le filtrage est suspendu faute d'amont (service vivant, tunnel fermé).
        if (LocalDnsVpnService.isActive) runCatching { LocalDnsVpnService.stop(context) }
        // 3. Géorepères de l'ancien enfant.
        runCatching { GeofenceManager(context).removeAll() }
        // 4. Caches de règles, de filtrage et de bien-être (jamais réutilisés pour un autre enfant).
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(NotificationIds.REINFORCED) }
        runCatching { PolicyCache(context).clear() }
        runCatching { FilterCache(context).clear() }
        // LOT 13b : plus aucune alerte de filtrage (« Réactiver », « site bloqué »).
        runCatching { FilterRuntime.reset(); FilterNotifications.clearAll(context) }
        runCatching { SafetyCache(context).clear() }
        // LOT 16 : profil (prénom, âge), heure du dernier relevé et temps du jour affichés.
        runCatching { ChildProfileStore(context).clear() }
        // Messagerie : les smileys récents sont ceux de l'ancien appairage.
        runCatching { context.getSharedPreferences("chat_emoji", Context.MODE_PRIVATE).edit().clear().commit() }
        runCatching { LastUpload.clear(context) }
        runCatching { TodayStatus.clear() }
        // LOT 20 — compléments du SOS : file des messages et des photos, contacts
        // « Appeler » de l'ancienne famille (invariant c : rien d'un autre appairage).
        runCatching { fr.controleparental.child.location.SosExtrasStore(context).clear() }
        // … plus aucun envoi en attente, ni photo en cours de prise (avec sa position EXIF).
        runCatching { fr.controleparental.child.location.SosExtrasSender.cancel(context) }
        runCatching { fr.controleparental.child.location.SosExtrasSender.captureDir(context).deleteRecursively() }
        // 4 bis. Plus aucune collecte planifiée (périodique et ponctuelle).
        runCatching { MetricsWorker.cancel(context) }
        // 4 ter. Surveillance du service, notification « supervision arrêtée » et
        //        sonnerie en cours (LOT 13d) : rien ne survit au désenrôlement.
        runCatching { SupervisionWatchdog.cancel(context) }
        runCatching { RingController.stop(context) }
        // LOT 19 : messages Importants en attente, accusés non envoyés, carte et
        // notification : rien de cet appairage ne survit (invariant (c)).
        runCatching { fr.controleparental.child.attention.AttentionCoordinator.reset(context) }
        // LOT 38 : plus de demande sur les appels (l'accord est effacé avec l'enregistrement).
        runCatching { fr.controleparental.child.compliance.CallConsentNotice.clear(context) }
        // Lot B1 : effacement de l'abonnement de réveil push (avec le jeton capturé avant vidage) et cache pièces jointes.
        runCatching { fr.controleparental.child.sync.DeviceWakeClient.unregister(context, previousEnrollment = previousEnrollment) }
        context.getSharedPreferences("chat_emoji", Context.MODE_PRIVATE).edit().clear().apply()
        runCatching { java.io.File(context.cacheDir, "msg-capture").deleteRecursively() }
        // 5. Information visible, puis arrêt de la supervision (overlay masqué à l'arrêt).
        //    Reprise d'un démontage interrompu : le motif PERSISTÉ avec le drapeau fait
        //    foi (le message de l'écran a pu être lu et effacé entre-temps).
        val shown = reason ?: store.teardownReason ?: SupervisionStore.unenrolled.value
        if (shown != null) runCatching { notifyUnenrolled(context, shown) }
        runCatching { SupervisionService.stop(context) }

        // 6. LOT 13d — retrait CONFIRMÉ par le serveur (DEVICE_REMOVED) : l'app rend
        //    aussi le statut « propriétaire de l'appareil » et l'administrateur. Sinon
        //    elle resterait impossible à désinstaller sans réinitialisation d'usine
        //    alors qu'elle ne supervise plus rien. Étape irréversible : jamais sur une
        //    simple lecture vide (DEVICE_REVOKED) ni une perte de session (un nouvel
        //    appairage est attendu ; toutes les restrictions sont déjà levées).
        var teardownCompleted = true
        if (shown == SupervisionStore.UnenrollReason.DEVICE_REMOVED) {
            val release = DeviceControlRelease.run(
                isEnrolled = { store.isEnrolled },
                relinquish = { ReinforcedEnforcer(context).relinquishDeviceControl() },
                isReleased = { deviceControlReleased(context) },
                wait = { delay(it) },
            )
            teardownCompleted = release.released
            // Succès ou échec : la notification décrit l'état réellement constaté.
            runCatching { notifyUnenrolled(context, shown) }
        }

        // Un statut non rendu reste « en attente » : le démarrage et le boot réessaieront.
        if (teardownCompleted) store.finishTeardown()
        _finished.value = _finished.value + 1
    }

    /**
     * Texte pour l'enfant après un désenrôlement (écran d'appairage et notification).
     * DEVICE_REMOVED : le texte « tu peux désinstaller » seulement si l'app n'est
     * RÉELLEMENT plus ni propriétaire de l'appareil ni administrateur.
     */
    @StringRes
    fun messageRes(context: Context, reason: SupervisionStore.UnenrollReason): Int = when (reason) {
        SupervisionStore.UnenrollReason.SESSION_LOST -> R.string.pairing_session_expired
        SupervisionStore.UnenrollReason.DEVICE_REVOKED -> R.string.pairing_device_revoked
        SupervisionStore.UnenrollReason.DEVICE_REMOVED ->
            if (deviceControlReleased(context)) R.string.pairing_device_removed_released else R.string.pairing_device_removed_retry
    }

    private fun deviceControlReleased(context: Context): Boolean = runCatching {
        val enforcer = ReinforcedEnforcer(context)
        !enforcer.isDeviceOwner() && !enforcer.isAdminActive()
    }.getOrDefault(false)

    private fun releaseDeviceOwnerRestrictions(context: Context) {
        val enforcer = ReinforcedEnforcer(context)
        if (!enforcer.isDeviceOwner()) return
        // Lever la suspension de TOUT paquet connu (lançables + visibles), pas
        // seulement ceux des dernières règles : idempotent si rien n'est suspendu.
        val packages = buildSet {
            runCatching { AppInventoryCollector(context).collect().forEach { add(it.packageName) } }
            runCatching {
                @Suppress("QueryPermissionsNeeded")
                context.packageManager.getInstalledPackages(0).forEach { add(it.packageName) }
            }
            remove(context.packageName)
        }
        enforcer.applySuspensions(emptyList(), packages)
        enforcer.releaseBaseProtections()
    }

    private fun notifyUnenrolled(context: Context, reason: SupervisionStore.UnenrollReason) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    context.getString(R.string.unenroll_channel),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ),
            )
        }
        val text = context.getString(messageRes(context, reason))
        val open = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val n = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(R.string.unenroll_notification_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setContentIntent(open)
            .setAutoCancel(true)
            // Mise à jour après le retrait du statut (étape 6) : pas de seconde alerte.
            .setOnlyAlertOnce(true)
            .setGroup(NotificationGroups.alert(NOTIF_ID))
            .build()
        nm.notify(NOTIF_ID, n)
    }

    private const val CHANNEL_ID = "pairing_status"
    private const val NOTIF_ID = NotificationIds.UNENROLLED
}
