package fr.controleparental.child.attention

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.WindowManager
import fr.controleparental.child.enforce.RingController

/**
 * LOT 19 — Écran plein écran PAR-DESSUS L'ÉCRAN VERROUILLÉ : message des parents
 * (« J'ai lu ») ou « Arrêter la sonnerie ». Ouvert par une notification plein écran
 * (lancée seulement écran ÉTEINT), ou en touchant la notification.
 *   * Sonnerie : utilisable SANS déverrouiller ; l'écran reste allumé.
 *   * Message : téléphone verrouillé, le TEXTE n'est pas montré (confidentialité) —
 *     « Déverrouille ton téléphone pour le lire » et « Lire le message », qui demande
 *     le déverrouillage puis affiche la carte et « J'ai lu ».
 *
 * Transparence : rien de caché, tout est dit à l'écran ; le bouton « Appel d'urgence
 * 112 » ouvre le composeur d'urgence (numéro pré-rempli, jamais composé
 * automatiquement). La touche Retour et l'accueil restent opérants.
 */
class AttentionActivity : Activity() {

    private val handler = Handler(Looper.getMainLooper())
    private var ringHandle: AttentionViews.RingHandle? = null
    private var mode: String? = null
    private var messageId: String? = null
    /** Carte affichée en version « verrouillée » (texte caché). */
    private var shownLocked = false

    private val ringTicker = object : Runnable {
        override fun run() {
            val session = RingController.session.value
            if (session == null) {
                finish()
                return
            }
            ringHandle?.setRemaining(AttentionPolicy.ringRemainingMs(session.startedElapsed, SystemClock.elapsedRealtime()))
            handler.postDelayed(this, 1_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        render(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        render(intent)
    }

    override fun onResume() {
        super.onResume()
        // Déverrouillé entre-temps : la carte complète (texte, « J'ai lu »).
        if (mode == MODE_MESSAGE && shownLocked && !keyguardLocked()) render(intent)
        AttentionCoordinator.activityShowing = if (mode == MODE_RING) AttentionCoordinator.ACTIVITY_RING else messageId
        if (mode == MODE_RING) {
            handler.removeCallbacks(ringTicker)
            handler.post(ringTicker)
        }
    }

    override fun onPause() {
        MessageReader.stop()
        super.onPause()
        handler.removeCallbacks(ringTicker)
        AttentionCoordinator.activityShowing = null
    }

    /** Volume (et sourdine) : arrêtent la sonnerie, comme un réveil. */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (mode == MODE_RING && AttentionPolicy.isStopKey(keyCode)) {
            if (event.repeatCount == 0) RingController.stop(this, AttentionPolicy.RingStop.CHILD_KEY)
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun render(intent: Intent?) {
        mode = intent?.getStringExtra(EXTRA_MODE)
        when (mode) {
            MODE_RING -> renderRing()
            MODE_MESSAGE -> renderMessage(intent?.getStringExtra(EXTRA_ID))
            else -> finish()
        }
    }

    private fun renderRing() {
        val session = RingController.session.value ?: run { finish(); return }
        messageId = null
        shownLocked = false
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val handle = AttentionViews.ring(
            this,
            AttentionPolicy.ringRemainingMs(session.startedElapsed, SystemClock.elapsedRealtime()),
            onStop = {
                RingController.stop(this, AttentionPolicy.RingStop.CHILD_BUTTON)
                finish()
            },
            onEmergency = { emergency() },
        )
        ringHandle = handle
        setContentView(handle.root)
    }

    private fun renderMessage(id: String?) {
        // Déjà lu (ou effacé) : rien à montrer.
        val p = AttentionCoordinator.pending(this).firstOrNull { it.id == id } ?: run { finish(); return }
        messageId = p.id
        ringHandle = null
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        shownLocked = AttentionPolicy.hideTextWhenLocked(keyguardLocked())
        val unlock: (() -> Unit)? = if (shownLocked) {
            {
                val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
                km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                    override fun onDismissSucceeded() { render(intent) }
                })
            }
        } else null
        val guide = if (!AttentionCoordinator.canUseFullScreen(this)) {
            AttentionCoordinator.fullScreenSettingsIntent(this)?.let { settings -> { runCatching { startActivity(settings) }; Unit } }
        } else null
        setContentView(
            AttentionViews.message(
                this, p.text, p.receivedWallMs,
                onRead = {
                    AttentionCoordinator.markRead(this, p.id)
                    finish()
                },
                onEmergency = { emergency() },
                listenKey = p.id,
                guide = guide,
                onUnlock = unlock,
                receiptSent = AttentionCoordinator.receiptWillBeSent(this),
            ),
        )
    }

    private fun keyguardLocked(): Boolean =
        runCatching { (getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked }.getOrDefault(true)

    private fun emergency() {
        // Sonnerie coupée d'abord (dans openEmergency), puis composeur. Cet écran se retire :
        // il ne doit pas réapparaître à la fermeture du composeur, pendant la retenue de
        // 2 minutes (le message reste en attente et revient après).
        if (AttentionCoordinator.openEmergency(this, keyguardLocked())) finish()
    }

    companion object {
        private const val EXTRA_MODE = "mode"
        private const val EXTRA_ID = "id"
        private const val MODE_MESSAGE = "message"
        private const val MODE_RING = "ring"

        fun messageIntent(context: Context, id: String): Intent =
            Intent(context, AttentionActivity::class.java)
                .putExtra(EXTRA_MODE, MODE_MESSAGE)
                .putExtra(EXTRA_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        fun ringIntent(context: Context): Intent =
            Intent(context, AttentionActivity::class.java)
                .putExtra(EXTRA_MODE, MODE_RING)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
