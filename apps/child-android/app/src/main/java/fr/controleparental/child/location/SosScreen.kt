package fr.controleparental.child.location

import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.display.DisplayManager
import android.media.AudioManager
import android.view.Display
import androidx.core.content.ContextCompat

/**
 * LOT 14 (P3) — L'enfant peut-il VOIR « Aide en route » en ce moment ? Lit l'état
 * réel de l'appareil ; la décision est pure (SosFollow.childCanSee,
 * SosFollow.cardCanBeSeen). Rien n'est collecté ni envoyé.
 */
class SosScreen(context: Context) {

    private val appContext = context.applicationContext

    // Économiseur d'écran en cours, suivi par le récepteur ([register]). Avant son
    // enregistrement l'état est inconnu (pris pour « non ») : l'exigence d'un écran
    // déverrouillé couvre l'économiseur affiché sur l'écran verrouillé.
    @Volatile private var dreaming = false
    private var receiver: BroadcastReceiver? = null

    /** Une notification peut-elle être vue maintenant (écran, appel, verrou, économiseur, « Ne pas déranger ») ? */
    fun childCanSee(): Boolean = SosFollow.childCanSee(
        displayOn = displayOn(),
        inCall = inCall(),
        keyguardLocked = keyguardLocked(),
        dreaming = dreaming,
        doNotDisturb = doNotDisturb(),
    )

    /** Le bandeau ou la carte SOS au premier plan est-il lisible (écran allumé, aucun appel) ? */
    fun cardCanBeSeen(): Boolean = SosFollow.cardCanBeSeen(displayOn = displayOn(), inCall = inCall())

    /** Même écran éteint, mais jamais pendant un appel ou en mode discret. */
    fun canVibrate(): Boolean = runCatching {
        val audio = appContext.getSystemService(AudioManager::class.java) ?: return@runCatching false
        inCall() == false && doNotDisturb() == false && audio.ringerMode != AudioManager.RINGER_MODE_SILENT
    }.getOrDefault(false)

    /**
     * Écran PRINCIPAL réellement allumé (Display.STATE_ON). PowerManager.isInteractive
     * ne suffit pas : il reste vrai quand le capteur de proximité éteint l'écran
     * pendant un appel, et en économiseur d'écran.
     */
    private fun displayOn(): Boolean? = runCatching {
        val dm = appContext.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
        dm?.getDisplay(Display.DEFAULT_DISPLAY)?.let { it.state == Display.STATE_ON }
    }.getOrNull()

    /** Appel, sonnerie ou communication en cours : tout mode audio autre que « normal ». */
    private fun inCall(): Boolean? = runCatching {
        (appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.let { it.mode != AudioManager.MODE_NORMAL }
    }.getOrNull()

    private fun keyguardLocked(): Boolean? = runCatching {
        (appContext.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isKeyguardLocked
    }.getOrNull()

    /** « Ne pas déranger » actif (filtre autre que « tout ») : des notifications peuvent être masquées. */
    private fun doNotDisturb(): Boolean? = runCatching {
        (appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)
            ?.let { it.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL }
    }.getOrNull()

    /**
     * Suit l'économiseur d'écran, et appelle [onMaybeVisible] (fil principal) dès que
     * l'écran s'allume, se déverrouille ou quitte l'économiseur : une notification
     * en attente est alors évaluée sans attendre le passage suivant de la boucle.
     * Récepteur dynamique sur le contexte applicatif (diffusions système protégées).
     */
    @Synchronized
    fun register(onMaybeVisible: () -> Unit) {
        if (receiver != null) return
        val r = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                when (intent?.action) {
                    Intent.ACTION_DREAMING_STARTED -> dreaming = true
                    Intent.ACTION_DREAMING_STOPPED -> {
                        dreaming = false
                        onMaybeVisible()
                    }
                    Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> onMaybeVisible()
                }
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_DREAMING_STARTED)
            addAction(Intent.ACTION_DREAMING_STOPPED)
        }
        runCatching { ContextCompat.registerReceiver(appContext, r, filter, ContextCompat.RECEIVER_NOT_EXPORTED) }
            .onSuccess { receiver = r }
    }

    @Synchronized
    fun unregister() {
        val r = receiver ?: return
        receiver = null
        runCatching { appContext.unregisterReceiver(r) }
    }
}
