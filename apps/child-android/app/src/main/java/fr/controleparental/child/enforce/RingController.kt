package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import fr.controleparental.child.R

/**
 * LOT 13d — « Faire sonner » (retrouver le téléphone).
 *
 * Le son passe par le flux ALARME : il s'entend même en mode silencieux ou
 * vibreur. La sonnerie est BORNÉE ([RingPolicy.MAX_MS]) et l'enfant peut
 * l'arrêter depuis la notification « Arrêter la sonnerie ». Le volume d'alarme
 * est rétabli à l'arrêt. Seule limite : « Ne pas déranger — silence total »
 * coupe aussi les alarmes ; on le rapporte alors au parent ([RingPolicy]).
 *
 * Action VISIBLE et audible par nature : rien d'occulte.
 */
object RingController {

    private val lock = Any()
    private val handler = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var previousVolume: Int? = null
    private val stopRunnable = Runnable { appContext?.let { stop(it) } }
    @Volatile private var appContext: Context? = null

    /** Démarre la sonnerie ; retourne le code de résultat à rapporter au parent. */
    fun start(context: Context, serviceForeground: Boolean): String {
        val app = context.applicationContext ?: context
        appContext = app
        val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val filter = runCatching { nm.currentInterruptionFilter }.getOrDefault(RingPolicy.FILTER_ALL)
        if (RingPolicy.blockedByDoNotDisturb(filter)) return RingPolicy.resultCode(blockedByDnd = true, started = false)

        val started = synchronized(lock) {
            stopLocked(app)
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            // Volume d'alarme au maximum le temps de la sonnerie, rétabli ensuite.
            runCatching {
                previousVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
                am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
            }
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            val ok = runCatching {
                val uri = RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                val mp = MediaPlayer()
                try {
                    mp.setAudioAttributes(attrs)
                    mp.setDataSource(app, uri)
                    mp.isLooping = RingPolicy.loop(serviceForeground)
                    mp.setOnCompletionListener { stop(app) }
                    mp.setOnErrorListener { _, _, _ -> stop(app); true }
                    mp.prepare()
                    mp.start()
                    player = mp
                } catch (e: Exception) {
                    runCatching { mp.release() }
                    throw e
                }
            }.isSuccess
            if (ok) {
                vibrate(app, attrs)
                handler.removeCallbacks(stopRunnable)
                handler.postDelayed(stopRunnable, RingPolicy.MAX_MS)
                runCatching { showNotification(app, nm) }
            } else {
                restoreVolumeLocked(app)
            }
            ok
        }
        return RingPolicy.resultCode(blockedByDnd = false, started = started)
    }

    /** Arrête la sonnerie (bouton de la notification, durée écoulée, désenrôlement). Idempotent. */
    fun stop(context: Context) {
        val app = context.applicationContext ?: context
        synchronized(lock) { stopLocked(app) }
    }

    private fun stopLocked(app: Context) {
        handler.removeCallbacks(stopRunnable)
        player?.let { mp ->
            runCatching { mp.stop() }
            runCatching { mp.release() }
        }
        player = null
        runCatching { vibrator(app)?.cancel() }
        restoreVolumeLocked(app)
        runCatching { (app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID) }
    }

    private fun restoreVolumeLocked(app: Context) {
        val previous = previousVolume ?: return
        previousVolume = null
        runCatching {
            (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager)
                .setStreamVolume(AudioManager.STREAM_ALARM, previous, 0)
        }
    }

    @Suppress("DEPRECATION")
    private fun vibrator(app: Context): Vibrator? = app.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator

    private fun vibrate(app: Context, attrs: AudioAttributes) {
        runCatching {
            val vib = vibrator(app) ?: return
            val pattern = longArrayOf(0, 600, 400)
            // Usage ALARME : la vibration reste permise app en arrière-plan.
            @Suppress("DEPRECATION")
            vib.vibrate(VibrationEffect.createWaveform(pattern, 0), attrs)
        }
    }

    private fun showNotification(app: Context, nm: NotificationManager) {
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
        val n = NotificationCompat.Builder(app, CHANNEL)
            .setContentTitle(app.getString(R.string.ring_notification_title))
            .setContentText(app.getString(R.string.ring_notification_text))
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setContentIntent(stopIntent)
            .addAction(0, app.getString(R.string.ring_stop_action), stopIntent)
            .build()
        nm.notify(NOTIF_ID, n)
    }

    const val ACTION_STOP = "fr.controleparental.child.action.STOP_RING"
    private const val CHANNEL = "ring"
    private const val NOTIF_ID = 2003
}

/** Bouton « Arrêter la sonnerie » de la notification (récepteur interne, non exporté). */
class RingStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == RingController.ACTION_STOP) RingController.stop(context)
    }
}
