package fr.controleparental.child.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.CommandExecutor
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.enforce.RingController
import fr.controleparental.child.location.LocationCoordinator
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * LOT 13d — SURVEILLANCE du service de supervision.
 *
 * Android peut arrêter le service (mémoire, arrêt forcé, limite de durée) ou
 * refuser de le démarrer en arrière-plan (Android 12+). Tant qu'il ne tourne
 * pas, AUCUNE règle n'est appliquée et rien n'est collecté. Cette surveillance :
 *   1. tente de le relancer (tâche périodique toutes les 15 min, + juste après un
 *      arrêt constaté, + à chaque passage du MetricsWorker) ;
 *   2. s'il ne peut pas repartir, le DIT : notification claire pour l'enfant
 *      (« ouvre l'application pour reprendre ») et état de l'appareil pour le
 *      parent (device_status.supervision_state, ligne réduite sans collecte) ;
 *   3. relève quand même les commandes du parent (repli annoncé depuis le LOT 2) :
 *      verrouillage (avec administrateur de l'appareil), message et reprise
 *      restent possibles ; une pause est enregistrée ; « Verrouiller » sans
 *      administrateur ne pose rien (`lock_supervision_stopped`) ; le téléphone ne
 *      sonne pas (`ring_supervision_stopped` : pas de son depuis une tâche de
 *      fond) ; une position n'est jamais envoyée sans notification de
 *      supervision visible. Le parent voit chaque résultat ;
 *   4. renvoie le retrait de l'administrateur de l'appareil s'il n'a pas pu
 *      partir au moment du retrait (AdminRemovalPolicy).
 *
 * Transparence : rien ici n'est caché à l'enfant, et rien n'est collecté.
 */
object SupervisionWatchdog {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()

    /** Planifie la surveillance périodique (idempotent). */
    fun schedule(context: Context) {
        runCatching {
            val periodic = PeriodicWorkRequestBuilder<SupervisionWatchdogWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC, ExistingPeriodicWorkPolicy.KEEP, periodic,
            )
        }
    }

    /** Vérification rapprochée après un arrêt constaté. */
    fun checkSoon(context: Context) {
        runCatching {
            val once = OneTimeWorkRequestBuilder<SupervisionWatchdogWorker>()
                .setInitialDelay(20, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(SOON, ExistingWorkPolicy.REPLACE, once)
        }
    }

    /** Désenrôlement : plus de surveillance, plus de notification « arrêtée ». */
    fun cancel(context: Context) {
        runCatching {
            val wm = WorkManager.getInstance(context)
            wm.cancelUniqueWork(PERIODIC)
            wm.cancelUniqueWork(SOON)
        }
        cancelStoppedNotification(context)
    }

    /** Le service vient de passer au premier plan : la notification de supervision est visible. */
    fun onStarted(context: Context) {
        val app = context.applicationContext ?: context
        cancelStoppedNotification(app)
        schedule(app)
        scope.launch {
            // Sonnerie interrompue par la mort du processus : volume d'alarme rétabli.
            runCatching { RingController.restoreAfterRestart(app) }
            // De même pour le son court d'un message (volume relevé quelques secondes) — sauf si
            // un son de ce processus joue encore : sa fin remettra le volume.
            runCatching { fr.controleparental.child.attention.AttentionCoordinator.restoreChimeVolumeAfterRestart(app) }
            lock.withLock {
                val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return@withLock
                store.supervisionStopState = null
                reportIfNeeded(app, store, FgsPolicy.State.ACTIVE)
            }
        }
    }

    /** Android a refusé le démarrage (appel ou type de service). */
    fun onStartRefused(context: Context, origin: FgsPolicy.Origin) {
        val app = context.applicationContext ?: context
        scope.launch {
            lock.withLock {
                val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return@withLock
                val previous = FgsPolicy.State.fromWire(store.supervisionStopState)
                recordStopped(app, store, FgsPolicy.stateAfterAttempt(startAccepted = false, foregroundAfterWait = false, previous = previous))
            }
        }
        // La tâche périodique retentera (utile après un refus au redémarrage).
        if (origin != FgsPolicy.Origin.WATCHDOG) schedule(app)
    }

    /** Arrêt par la limite de durée d'Android (`onTimeout`). */
    fun onTimedOut(context: Context) {
        val app = context.applicationContext ?: context
        scope.launch {
            lock.withLock {
                val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return@withLock
                recordStopped(app, store, FgsPolicy.State.TIMED_OUT)
            }
        }
    }

    /** Service détruit sans désenrôlement : on vérifie dans quelques secondes. */
    fun onDestroyed(context: Context) {
        val app = context.applicationContext ?: context
        scope.launch {
            val enrolled = runCatching { SupervisionStore(app).isEnrolled }.getOrDefault(false)
            if (enrolled) checkSoon(app)
        }
    }

    /**
     * Passe de surveillance (tâches de fond). Retourne vrai si le service tourne
     * à la fin. Ne lève jamais.
     */
    suspend fun ensure(context: Context, origin: FgsPolicy.Origin = FgsPolicy.Origin.WATCHDOG): Boolean {
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return false
        if (!store.isEnrolled) {
            cancelStoppedNotification(app)
            return false
        }
        // Retrait de l'administrateur pas encore reçu par le serveur (S4) : à
        // chaque passage, que le service tourne ou non.
        runCatching { reportPendingAdminRemoval(app, store) }
        if (SupervisionService.foregroundActive) return true

        val accepted = SupervisionService.start(app, origin)
        var foreground = false
        if (accepted) {
            // Le service passe au premier plan dans onStartCommand (thread principal).
            for (i in 0 until START_WAIT_STEPS) {
                if (SupervisionService.foregroundActive) { foreground = true; break }
                delay(START_WAIT_STEP_MS)
            }
        }
        if (foreground) return true

        lock.withLock {
            // Le service a pu démarrer entre-temps.
            if (SupervisionService.foregroundActive) return true
            if (!store.isEnrolled) return false
            val previous = FgsPolicy.State.fromWire(store.supervisionStopState)
            recordStopped(app, store, FgsPolicy.stateAfterAttempt(accepted, foregroundAfterWait = false, previous = previous))
        }
        // Repli : les commandes ET les messages du parent (onglet Messages) sont relevés
        // même sans le service — notification visible, aucune collecte.
        runCatching {
            val executor = CommandExecutor(app, PolicyCache(app), ReinforcedEnforcer(app), LocationCoordinator(app))
            runCatching { executor.processPending() }
            runCatching { executor.processMessages() }
        }
        return false
    }

    /**
     * S4 — renvoie « administrateur retiré » (perm_device_admin = false) tant que
     * le serveur ne l'a pas reçu et que l'administrateur n'est pas réactivé, puis
     * l'oublie (AdminRemovalPolicy).
     */
    private suspend fun reportPendingAdminRemoval(app: Context, store: SupervisionStore) {
        val cache = runCatching { PolicyCache(app) }.getOrNull() ?: return
        val adminActive = runCatching { ReinforcedEnforcer(app).canLock() }.getOrNull()
        when (AdminRemovalPolicy.watchdogAction(cache.adminRemovalUnreported, adminActive)) {
            AdminRemovalPolicy.Action.NONE -> Unit
            AdminRemovalPolicy.Action.CLEAR -> cache.adminRemovalUnreported = false
            AdminRemovalPolicy.Action.RESEND -> {
                val sent = runCatching {
                    SupervisionSignal.reportProtections(app, store, deviceAdminOverride = false)
                }.getOrDefault(false)
                if (sent) cache.adminRemovalUnreported = false
            }
        }
    }

    /** Mémorise l'arrêt, prévient l'enfant, signale au parent (rappels espacés). */
    private suspend fun recordStopped(app: Context, store: SupervisionStore, state: FgsPolicy.State) {
        if (!store.isEnrolled || SupervisionService.foregroundActive) return
        store.supervisionStopState = state.wire
        runCatching { notifyStopped(app) }
        reportIfNeeded(app, store, state)
    }

    private suspend fun reportIfNeeded(app: Context, store: SupervisionStore, state: FgsPolicy.State) {
        val last = FgsPolicy.State.fromWire(store.supervisionReportedState)
        val now = System.currentTimeMillis()
        if (!FgsPolicy.shouldReport(state, last, store.supervisionReportedAt, now)) return
        val sent = runCatching { SupervisionSignal.reportProtections(app, store) }.getOrDefault(false)
        if (sent) store.markSupervisionReported(state.wire, now)
    }

    private fun notifyStopped(app: Context) {
        val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID, app.getString(R.string.supervision_stopped_channel), NotificationManager.IMPORTANCE_HIGH,
                ),
            )
        }
        val open = PendingIntent.getActivity(
            app, 0, Intent(app, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        // Tour 3, T3 — « tes parents peuvent encore verrouiller » seulement si
        // l'administrateur de l'appareil est réellement actif.
        val canLock = runCatching { ReinforcedEnforcer(app).canLock() }.getOrNull()
        val text = app.getString(
            when (FgsPolicy.stoppedNotice(canLock)) {
                FgsPolicy.StoppedNotice.CAN_LOCK -> R.string.supervision_stopped_text_can_lock
                FgsPolicy.StoppedNotice.DEFAULT -> R.string.supervision_stopped_text
            },
        )
        val n = NotificationCompat.Builder(app, CHANNEL_ID)
            .setSubText(app.getString(R.string.amana_supervision))
            .setContentTitle(app.getString(R.string.supervision_stopped_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setGroup(NotificationGroups.alert(NOTIF_ID))
            .build()
        nm.notify(NOTIF_ID, n)
    }

    private fun cancelStoppedNotification(context: Context) {
        runCatching {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID)
        }
    }

    private const val PERIODIC = "supervision_watchdog"
    private const val SOON = "supervision_watchdog_soon"
    private const val CHANNEL_ID = "supervision_stopped"
    /** 1002 est la notification du filtrage web (LocalDnsVpnService, LOT 4) : ID distinct. */
    private const val NOTIF_ID = NotificationIds.SUPERVISION_STOPPED
    private const val START_WAIT_STEPS = 12
    private const val START_WAIT_STEP_MS = 250L
}

/** Tâche WorkManager de la surveillance (périodique et ponctuelle). Sans contrainte réseau. */
class SupervisionWatchdogWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        runCatching { SupervisionWatchdog.ensure(applicationContext) }
        return Result.success()
    }
}
