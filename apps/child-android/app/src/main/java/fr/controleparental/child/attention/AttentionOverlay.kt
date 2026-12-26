package fr.controleparental.child.attention

import android.content.Context
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import fr.controleparental.child.R

/**
 * LOT 19 — Superposition plein écran (écran allumé et déverrouillé) du message des
 * parents ou de l'écran « Arrêter la sonnerie ». Même autorisation que l'écran de
 * pause (« Affichage par-dessus les autres applications »), déjà accordée.
 *
 * * Une seule fenêtre à la fois ; la sonnerie passe avant le message.
 * * Écran « Arrêter la sonnerie » seulement : l'écran reste allumé (FLAG_KEEP_SCREEN_ON),
 *   sinon la mise en veille automatique passerait pour un appui sur marche/arrêt. La
 *   carte du message laisse l'écran se mettre en veille normalement.
 * * Sonnerie : la fenêtre prend le focus pour recevoir les touches de volume, qui
 *   arrêtent la sonnerie ([onStopKey]). Le message ne prend pas le focus clavier.
 * * Elle ne recouvre jamais un appel, le composeur d'urgence ou l'écran SOS : c'est
 *   AttentionCoordinator qui la retire dans ces cas (AttentionPolicy.decide).
 *
 * Toutes les méthodes s'appellent sur le fil principal.
 */
class AttentionOverlay(private val context: Context) {

    enum class Kind { MESSAGE, RING }

    private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var root: FrameLayout? = null
    @Volatile var kind: Kind? = null
        private set
    var messageId: String? = null
        private set
    private var ringHandle: AttentionViews.RingHandle? = null

    val isShowing: Boolean get() = root != null

    fun canDraw(): Boolean = Settings.canDrawOverlays(context)

    /** Affiche le message [p] (sans effet s'il est déjà affiché). Vrai si affiché. */
    fun showMessage(p: AttentionPolicy.Pending, onRead: () -> Unit, onEmergency: () -> Unit): Boolean {
        if (kind == Kind.MESSAGE && messageId == p.id) return true
        val content = AttentionViews.message(context, p.text, p.receivedWallMs, onRead, onEmergency, listenKey = p.id,
            receiptSent = AttentionCoordinator.receiptWillBeSent(context))
        return attach(content, Kind.MESSAGE, focusable = false, onStopKey = null).also { if (it) messageId = p.id }
    }

    /** Affiche l'écran « Arrêter la sonnerie » (ou met à jour son compte à rebours). */
    fun showRing(remainingMs: Long, onStop: () -> Unit, onStopKey: () -> Unit, onEmergency: () -> Unit): Boolean {
        if (kind == Kind.RING) {
            ringHandle?.setRemaining(remainingMs)
            return true
        }
        val handle = AttentionViews.ring(context, remainingMs, onStop, onEmergency)
        return attach(handle.root, Kind.RING, focusable = true, onStopKey = onStopKey).also { if (it) ringHandle = handle }
    }

    fun hide() {
        val v = root ?: return
        MessageReader.stop()
        runCatching { wm.removeView(v) }
        root = null
        kind = null
        messageId = null
        ringHandle = null
    }

    private fun attach(content: View, newKind: Kind, focusable: Boolean, onStopKey: (() -> Unit)?): Boolean {
        if (!canDraw()) { hide(); return false }
        hide()
        val host = object : FrameLayout(context) {
            override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                if (onStopKey != null && AttentionPolicy.isStopKey(event.keyCode)) {
                    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) onStopKey()
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }
        host.addView(content, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        val type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY   // minSdk 26
        var flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
        if (newKind == Kind.RING) flags = flags or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (!focusable) flags = flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            flags,
            PixelFormat.OPAQUE,
        ).apply {
            // Titre de fenêtre (lecteur d'écran, gestionnaire de fenêtres) : celui de l'écran affiché.
            title = context.getString(if (newKind == Kind.RING) R.string.attention_ring_title else R.string.attention_message_title)
        }
        return try {
            wm.addView(host, params)
            root = host
            kind = newKind
            if (focusable) host.isFocusableInTouchMode = true
            if (focusable) host.requestFocus()
            true
        } catch (_: Exception) {
            root = null
            kind = null
            false
        }
    }
}
