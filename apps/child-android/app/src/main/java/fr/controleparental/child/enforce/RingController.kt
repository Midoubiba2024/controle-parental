package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionActivity
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.attention.AttentionPolicy
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * LOT 13d — « Faire sonner » (retrouver le téléphone). Décisions : [RingPolicy].
 *
 * Le son passe par le flux ALARME : il s'entend même en mode silencieux ou
 * vibreur. La sonnerie est BORNÉE ([RingPolicy.MAX_MS]) et l'enfant peut
 * l'arrêter depuis la notification « Arrêter la sonnerie ». Le volume d'alarme
 * est rétabli à l'arrêt ; il est aussi MÉMORISÉ (PolicyCache) pour être rétabli
 * au prochain démarrage du service si le processus meurt pendant la sonnerie.
 *
 * Le téléphone ne sonne PAS (et le parent sait pourquoi) :
 *   * pendant un appel, 112 compris, quand le composeur / l'écran d'appel est au
 *     premier plan, et pendant les 2 minutes qui suivent (retenue « urgence ») — et
 *     une sonnerie s'arrête si l'un d'eux survient (raison neutre « autre arrêt ») ;
 *   * quand le service de supervision n'est pas au premier plan : pas de son
 *     depuis une tâche de fond (Android 15 refuse le focus audio en arrière-plan,
 *     et seul le service garantit l'arrêt au bout d'une minute) ;
 *   * quand « Ne pas déranger » coupe les alarmes. On ne modifie JAMAIS ce réglage.
 *
 * Gardes même si le processus meurt en pleine sonnerie : vibration FINIE (motif
 * d'une minute, sans répétition), notification retirée par Android au bout de
 * [RingPolicy.MAX_MS], volume rétabli au démarrage suivant.
 *
 * LOT 19 (#39) — pendant la sonnerie, un GRAND écran « Arrêter la sonnerie » :
 * superposition écran allumé et déverrouillé (AttentionCoordinator), sinon
 * notification PLEIN ÉCRAN par-dessus l'écran verrouillé (AttentionActivity),
 * utilisable sans déverrouiller — jamais par-dessus le composeur d'urgence ou
 * l'écran SOS. Les boutons physiques (volume, marche/arrêt) l'arrêtent aussi, et le
 * parent peut l'arrêter (commande `ring_stop`). La raison de l'arrêt est rapportée
 * au parent ([AttentionPolicy.RingStop]) ; le volume est rétabli dans tous les cas.
 *
 * Action VISIBLE et audible par nature : rien d'occulte.
 */
object RingController {

    /** Suivi PUR de la sonnerie (testé : RingStopTest) ; modifié sous [lock]. */
    private val tracker = AttentionPolicy.RingTracker()
    private val _session = MutableStateFlow<AttentionPolicy.RingTracker.Session?>(null)
    /** Sonnerie en cours (null : silence). Lu par les écrans « Arrêter la sonnerie ». */
    val session: StateFlow<AttentionPolicy.RingTracker.Session?> = _session.asStateFlow()


    private val lock = Any()
    private val handler = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var previousVolume: Int? = null
    @Volatile private var appContext: Context? = null
    @Volatile private var cacheRef: PolicyCache? = null
    private val stopRunnable = Runnable { appContext?.let { stop(it, AttentionPolicy.RingStop.TIMEOUT) } }
    /** Touches volume / marche-arrêt pendant la sonnerie (récepteur dynamique). */
    private var keyReceiver: BroadcastReceiver? = null
    /** Volume d'alarme posé par la sonnerie (son propre réglage n'est pas un appui de l'enfant). */
    @Volatile private var alarmMaxSet = -1

    /**
     * Un appel commence pendant la sonnerie (112 compris), ou le composeur / l'écran
     * d'appel passe au premier plan : on se tait aussitôt. Raison NEUTRE (« autre
     * arrêt ») : aucune donnée dérivée d'un appel n'est rapportée au parent.
     * Limite : sans accès aux données d'usage, le premier plan est inconnu ; seul le
     * mode audio (appel lancé) protège alors — le composeur ouvert sans appel n'est pas vu.
     */
    private val callWatch: Runnable = object : Runnable {
        override fun run() {
            val app = appContext ?: return
            if (!synchronized(lock) { player != null }) return
            val yieldNow = RingPolicy.callInProgress(audioMode(app)) ||
                runCatching { AttentionCoordinator.emergencyBusy(app) }.getOrDefault(false)
            if (yieldNow) stop(app, AttentionPolicy.RingStop.OTHER) else handler.postDelayed(this, CALL_CHECK_MS)
        }
    }

    /**
     * Démarre la sonnerie ; retourne le code de résultat à rapporter au parent.
     * [commandId] : commande d'origine, pour rapporter comment la sonnerie s'arrête.
     * [fullScreenAllowed] : la notification peut ouvrir l'écran « Arrêter » par-dessus
     * l'écran verrouillé (AttentionPolicy.ringFullScreen : écran éteint, rien d'urgent).
     */
    fun start(context: Context, serviceForeground: Boolean, commandId: String? = null, fullScreenAllowed: Boolean = true): String {
        val app = context.applicationContext ?: context
        appContext = app
        fr.controleparental.child.attention.MessageReader.stop()   // la voix ne couvre pas la sonnerie
        val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val filter = runCatching { nm.currentInterruptionFilter }.getOrDefault(RingPolicy.FILTER_ALL)
        val emergencyBusy = runCatching { AttentionCoordinator.emergencyBusy(app) }.getOrDefault(false)
        RingPolicy.refusal(audioMode(app), serviceForeground, filter, priorityCategories(nm), emergencyBusy)?.let { return it }

        // Une sonnerie déjà en cours est remplacée par la nouvelle : « autre arrêt »,
        // rapporté dans TOUS les cas (même si la nouvelle ne peut pas sonner).
        var replaced: AttentionPolicy.StopPlan? = null
        try {
        val started = synchronized(lock) {
            replaced = tracker.end(AttentionPolicy.RingStop.OTHER).takeIf { it.wasRinging }
            stopLocked(app)
            // Le son court d'un message a pu relever le volume d'alarme : celui de l'enfant est
            // remis d'abord, c'est lui que la sonnerie note et rétablira. Les deux se font sous le
            // verrou du son court : il ne peut pas relever le volume entre la remise et la lecture.
            // Volume d'alarme au maximum le temps de la sonnerie, rétabli ensuite.
            // Mémorisé AVANT d'être changé : rétabli même si le processus meurt.
            runCatching {
                AttentionCoordinator.withChimeVolumeRestored(app) {
                    val previous = am.getStreamVolume(AudioManager.STREAM_ALARM)
                    previousVolume = previous
                    cache(app)?.ringSavedAlarmVolume = previous
                    alarmMaxSet = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
                    am.setStreamVolume(AudioManager.STREAM_ALARM, alarmMaxSet, 0)
                }
            }
            // Flux alarme encore muet : « Ne pas déranger » le coupe (réglage non modifié).
            val muted = runCatching { am.isStreamMute(AudioManager.STREAM_ALARM) }.getOrDefault(false)
            RingPolicy.afterVolumeSet(muted)?.let { code ->
                restoreVolumeLocked(app)
                return code
            }
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            // Alarme, puis sonnerie, puis notification : échec seulement si aucune ne joue.
            val ok = RingPolicy.firstPlayable(RingPolicy.SOURCE_ORDER) { type -> playLocked(app, type, attrs) } != null
            if (ok) {
                vibrate(app, attrs)
                handler.removeCallbacks(stopRunnable)
                handler.postDelayed(stopRunnable, RingPolicy.MAX_MS)
                handler.removeCallbacks(callWatch)
                handler.postDelayed(callWatch, CALL_CHECK_MS)
                tracker.begin(commandId, SystemClock.elapsedRealtime())
                _session.value = tracker.session
                registerKeys(app)
                runCatching { showNotification(app, nm, fullScreenAllowed) }
            } else {
                restoreVolumeLocked(app)
            }
            ok
        }
        if (started) AttentionCoordinator.onRingStarted(app)
        return RingPolicy.resultCode(started)
        } finally {
            replaced?.let { AttentionCoordinator.onRingStopped(app, it) }
        }
    }

    /**
     * Arrête la sonnerie : bouton à l'écran ou de la notification, touche physique,
     * commande du parent, durée écoulée, appel. Le volume d'alarme est rétabli dans
     * tous les cas et la raison rapportée au parent, selon le plan du suivi pur
     * ([AttentionPolicy.RingTracker.end]). Idempotent ; vrai si le téléphone sonnait.
     */
    fun stop(context: Context, reason: AttentionPolicy.RingStop = AttentionPolicy.RingStop.OTHER): Boolean {
        val app = context.applicationContext ?: context
        val plan = synchronized(lock) {
            val p = tracker.end(reason)
            stopLocked(app, p)
            p
        }
        if (plan.wasRinging) AttentionCoordinator.onRingStopped(app, plan)
        return plan.wasRinging
    }

    /**
     * Démarrage du service de supervision : rétablit le volume d'alarme laissé au
     * maximum par une sonnerie interrompue (processus tué). Sans effet pendant une
     * sonnerie de CE processus (son arrêt rétablira le volume).
     */
    fun restoreAfterRestart(context: Context) {
        val app = context.applicationContext ?: context
        synchronized(lock) {
            if (player != null) return
            restoreVolumeLocked(app)
        }
    }

    private fun stopLocked(app: Context, plan: AttentionPolicy.StopPlan = AttentionPolicy.ringStopPlan(AttentionPolicy.RingStop.OTHER, null)) {
        handler.removeCallbacks(stopRunnable)
        handler.removeCallbacks(callWatch)
        // Touches libérées AVANT de rétablir le volume (ce réglage n'est pas un appui).
        unregisterKeys(app)
        _session.value = null
        player?.let { mp ->
            runCatching { mp.stop() }
            runCatching { mp.release() }
        }
        player = null
        if (plan.cancelVibration) runCatching { vibrator(app)?.cancel() }
        if (plan.restoreVolume) restoreVolumeLocked(app)
        runCatching {
            val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(NOTIF_ID)
            nm.cancel(NotificationGroups.SUMMARY_TAG, NOTIF_ID)
        }
    }

    /**
     * Rétablit le volume d'avant la sonnerie : celui gardé en mémoire, sinon celui
     * mémorisé par un processus précédent (seulement s'il est encore au maximum :
     * un réglage changé depuis par l'enfant est respecté). Puis l'oublie.
     */
    private fun restoreVolumeLocked(app: Context) {
        val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val inMemory = previousVolume
        previousVolume = null
        val cache = cache(app)
        val saved = runCatching { cache?.ringSavedAlarmVolume }.getOrNull()
        runCatching {
            if (inMemory != null) {
                am.setStreamVolume(AudioManager.STREAM_ALARM, inMemory, 0)
            } else if (saved != null) {
                val current = am.getStreamVolume(AudioManager.STREAM_ALARM)
                val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
                if (RingPolicy.shouldRestoreSavedVolume(saved, current, max)) {
                    am.setStreamVolume(AudioManager.STREAM_ALARM, saved, 0)
                }
            }
        }
        if (saved != null) runCatching { cache?.ringSavedAlarmVolume = null }
    }

    /**
     * Joue le son par défaut [type] (URI content://settings/… : Android lit sa copie
     * en cache, lisible sans permission) avec un lecteur NEUF. Faux, lecteur libéré,
     * si la source est illisible.
     */
    private fun playLocked(app: Context, type: Int, attrs: AudioAttributes): Boolean {
        val uri = RingtoneManager.getDefaultUri(type) ?: return false
        val mp = MediaPlayer()
        return try {
            mp.setAudioAttributes(attrs)
            mp.setDataSource(app, uri)
            mp.isLooping = true   // borné par stopRunnable (service au premier plan)
            mp.setOnCompletionListener { stop(app, AttentionPolicy.RingStop.OTHER) }
            mp.setOnErrorListener { _, _, _ -> stop(app, AttentionPolicy.RingStop.OTHER); true }
            mp.prepare()
            mp.start()
            player = mp
            true
        } catch (_: Exception) {
            runCatching { mp.release() }
            false
        }
    }

    /** Mode audio ; illisible : « en appel » (on ne sonne jamais par-dessus un appel). */
    private fun audioMode(app: Context): Int = runCatching {
        (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode
    }.getOrDefault(RingPolicy.MODE_IN_CALL)

    /**
     * Catégories de « Ne pas déranger — prioritaires » EFFECTIVES (tour 3, T5) :
     *  - Android 11+ (API 30) : politique CONSOLIDÉE (`consolidatedNotificationPolicy`),
     *    qui tient compte des règles automatiques actives (horaires, modes) — la
     *    politique par défaut de l'utilisateur peut exclure les alarmes alors que
     *    la règle active les autorise, ou l'inverse ;
     *  - Android 9 et 10 : politique par défaut (`notificationPolicy`), seule lisible ;
     *  - avant Android 9 : null (les alarmes sont toujours permises en « prioritaires »).
     * null aussi si illisible. Lecture seule : le réglage n'est jamais modifié. En
     * dernier recours, le contrôle isStreamMute après le réglage du volume prend
     * le relais.
     */
    private fun priorityCategories(nm: NotificationManager): Int? = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ->
            runCatching { nm.consolidatedNotificationPolicy.priorityCategories }
                .recoverCatching { nm.notificationPolicy.priorityCategories }
                .getOrNull()
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ->
            runCatching { nm.notificationPolicy.priorityCategories }.getOrNull()
        else -> null
    }

    private fun cache(app: Context): PolicyCache? =
        cacheRef ?: runCatching { PolicyCache(app) }.getOrNull()?.also { cacheRef = it }

    @Suppress("DEPRECATION")
    private fun vibrator(app: Context): Vibrator? = app.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator

    private fun vibrate(app: Context, attrs: AudioAttributes) {
        runCatching {
            val vib = vibrator(app) ?: return
            // Motif FINI (une minute au plus, sans répétition) : s'arrête même si
            // le processus meurt avant stopRunnable. Usage ALARME : la vibration
            // reste permise app en arrière-plan.
            val effect = VibrationEffect.createWaveform(RingPolicy.vibrationPattern(), RingPolicy.VIBRATION_REPEAT)
            @Suppress("DEPRECATION")
            vib.vibrate(effect, attrs)
        }
    }

    /**
     * Boutons physiques pendant la sonnerie (comme un réveil) :
     *   * volume : Android signale le changement de volume (le réglage au maximum
     *     posé par la sonnerie elle-même n'en est pas un) ;
     *   * marche/arrêt : l'écran s'éteint ALORS qu'un écran « Arrêter la sonnerie »
     *     le maintenait allumé (sinon ce pourrait être la mise en veille automatique).
     * Les écrans « Arrêter » reçoivent aussi directement les touches de volume.
     */
    private fun registerKeys(app: Context) {
        unregisterKeys(app)
        val r = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                when (intent?.action) {
                    ACTION_VOLUME_CHANGED -> {
                        val stream = intent.getIntExtra(EXTRA_VOLUME_STREAM_TYPE, -1)
                        val value = intent.getIntExtra(EXTRA_VOLUME_STREAM_VALUE, -1)
                        val previous = intent.getIntExtra(EXTRA_PREV_VOLUME_STREAM_VALUE, -1)
                        if (value == previous) return
                        if (AttentionPolicy.volumeChangeIsChildKey(stream, value, alarmMaxSet)) {
                            stop(app, AttentionPolicy.RingStop.CHILD_KEY)
                        }
                    }
                    Intent.ACTION_SCREEN_OFF ->
                        if (AttentionCoordinator.ringScreenVisible()) stop(app, AttentionPolicy.RingStop.CHILD_KEY)
                }
            }
        }
        val filter = IntentFilter().apply {
            addAction(ACTION_VOLUME_CHANGED)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        runCatching { ContextCompat.registerReceiver(app, r, filter, ContextCompat.RECEIVER_NOT_EXPORTED) }
            .onSuccess { keyReceiver = r }
    }

    private fun unregisterKeys(app: Context) {
        val r = keyReceiver ?: return
        keyReceiver = null
        runCatching { app.unregisterReceiver(r) }
    }

    private fun showNotification(app: Context, nm: NotificationManager, fullScreenAllowed: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, app.getString(R.string.ring_channel), NotificationManager.IMPORTANCE_HIGH)
                    .apply { setSound(null, null); enableVibration(false) },
            )
        }
        val stopIntent = PendingIntent.getBroadcast(
            app, 0, Intent(app, RingStopReceiver::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        fun ringing() = NotificationCompat.Builder(app, CHANNEL)
            .setSubText(app.getString(R.string.amana_supervision))
            .setContentTitle(app.getString(R.string.ring_notification_title))
            .setContentText(app.getString(R.string.ring_notification_text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            // Retirée par Android même si le processus meurt pendant la sonnerie.
            .setTimeoutAfter(RingPolicy.MAX_MS)
            .setContentIntent(stopIntent)
            .addAction(0, app.getString(R.string.ring_stop_action), stopIntent)
            // Écran « Arrêter la sonnerie » public : aucun contenu personnel.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setGroup(NotificationGroups.alert(NOTIF_ID))
        val n = ringing()
        // LOT 19 : écran éteint ou verrouillé → grand écran « Arrêter la sonnerie »
        // par-dessus l'écran verrouillé (jamais par-dessus le composeur d'urgence / SOS).
        if (fullScreenAllowed && AttentionCoordinator.canUseFullScreen(app)) {
            val screen = PendingIntent.getActivity(
                app, 2, AttentionActivity.ringIntent(app),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            n.setFullScreenIntent(screen, true)
        }
        nm.notify(NOTIF_ID, n.build())
        // LOT 37 : le bouton « Arrêter la sonnerie » reste visible dans le volet d'Android 16.
        if (NotificationGroups.summaryNeeded(Build.VERSION.SDK_INT)) {
            val summary = ringing().setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            nm.notify(NotificationGroups.SUMMARY_TAG, NOTIF_ID, summary.build())
        }
    }

    const val ACTION_STOP = "fr.controleparental.child.action.STOP_RING"
    // Diffusion système du changement de volume (non publique dans le SDK, stable depuis Android 4).
    private const val ACTION_VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION"
    private const val EXTRA_VOLUME_STREAM_TYPE = "android.media.EXTRA_VOLUME_STREAM_TYPE"
    private const val EXTRA_VOLUME_STREAM_VALUE = "android.media.EXTRA_VOLUME_STREAM_VALUE"
    private const val EXTRA_PREV_VOLUME_STREAM_VALUE = "android.media.EXTRA_PREV_VOLUME_STREAM_VALUE"
    private const val CHANNEL = "ring"
    /** 2003 est l'alerte « filtrage désactivé » (LocalDnsVpnService) : ID distinct. */
    private const val NOTIF_ID = NotificationIds.RING
    private const val CALL_CHECK_MS = 1_000L
}

/** Bouton « Arrêter la sonnerie » de la notification (récepteur interne, non exporté). */
class RingStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == RingController.ACTION_STOP) RingController.stop(context, AttentionPolicy.RingStop.CHILD_BUTTON)
    }
}
