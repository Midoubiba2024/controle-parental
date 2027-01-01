package fr.controleparental.child.enforce

import android.content.Context
import android.graphics.PixelFormat
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.provider.Settings
import android.view.WindowManager
import android.view.ViewGroup
import androidx.annotation.StringRes
import androidx.core.view.ViewCompat
import fr.controleparental.child.R

/**
 * LOT 2 / 13a — Écran de PAUSE plein écran (mode Standard, via SYSTEM_ALERT_WINDOW).
 *
 * Garde-fous de conformité (docs/02-CONFORMITE.md) :
 *   * VISIBLE et explicite : l'enfant lit POURQUOI l'appli est en pause (motif en
 *     clair), jusqu'à quand quand c'est connu, et où en est sa demande. Jamais furtif.
 *   * HONNÊTE : un bouton de demande n'apparaît que si la demande peut avoir un
 *     effet (voir [RequestAction]).
 *   * N'emprisonne pas : la touche Accueil reste opérante (on ne capture rien) ;
 *     l'overlay ne fait que recouvrir l'app bloquée.
 *   * URGENCE : le bouton « Appel d'urgence (112) » est TOUJOURS présent ; à
 *     l'appui, le composeur s'ouvre et l'écran de pause se retire dans le même
 *     geste (voir PauseScreenController). Sur un appareil qui ne peut pas
 *     appeler, le bouton donne une consigne honnête au lieu d'une fausse promesse.
 *
 * Accessibilité : titre de fenêtre et de volet annoncés par le lecteur d'écran,
 * titre marqué comme en-tête, état de la demande en zone « live », boutons d'au
 * moins 48 dp, tailles en sp, contenu défilant (petits écrans, mode paysage,
 * grande police). La fenêtre occupe tout l'écran dans les deux orientations.
 *
 * NB : en mode Renforcé (device owner), le blocage réel passe par
 * setPackagesSuspended (ReinforcedEnforcer) ; l'overlay sert alors de repli /
 * d'explication. Il requiert l'autorisation « Affichage par-dessus les autres
 * applications » (Settings.canDrawOverlays) — sinon on ne peut qu'informer.
 *
 * Toutes les méthodes s'appellent sur le fil principal.
 */
class BlockOverlay(private val context: Context) {

    /** Actions de l'enfant (appelées sur le fil principal). */
    interface Actions {
        fun onRequest(model: PauseScreenModel)
        fun onGrace(model: PauseScreenModel)
        fun onHome(model: PauseScreenModel)
        fun onEmergency(model: PauseScreenModel)

        /** Ouvre l'onglet « Coran » : toujours lisible, même pendant une pause. */
        fun onCoran(model: PauseScreenModel) {}
    }

    private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var view: ViewGroup? = null
    private var currentModel: PauseScreenModel? = null
    private var currentActions: Actions? = null
    private var focusRequest: AudioFocusRequest? = null

    /** Consigne affichée dans l'écran de pause, rattachée à un écran (voir [PauseNotice]). */
    private val notice = PauseNotice()

    /** LOT 16 — contenu de l'écran de pause à la charte. */
    private val content = PauseScreenView(context)

    /** L'appareil peut-il appeler ? Sinon le bouton d'urgence donne une consigne honnête. */
    var canCall: Boolean = true

    fun canDraw(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

    /**
     * Affiche l'écran de pause pour [model], ou met à jour son contenu SANS retirer
     * la fenêtre (pas de clignotement). Renvoie true si l'écran est affiché.
     */
    fun show(model: PauseScreenModel, actions: Actions): Boolean {
        if (!canDraw()) { hide(); return false }
        notice.onModel(model)          // contenu changé → consigne effacée
        currentActions = actions
        val existing = view
        if (existing != null) {
            if (currentModel != model) {
                populate(existing, model, actions)
                currentModel = model
            }
            return true
        }

        // Opaque (l'appli recouverte ne se lit pas) ; aucun appui ne traverse vers l'appli.
        val root = content.newRoot()
        ViewCompat.setAccessibilityPaneTitle(root, context.getString(R.string.block_title))
        populate(root, model, actions)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else
            @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            // NOT_FOCUSABLE : ne pas voler le focus clavier ; l'overlay reste
            // cliquable (pas de NOT_TOUCHABLE) pour ses propres boutons.
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.OPAQUE,
        ).apply { title = context.getString(R.string.block_title) }

        return try {
            wm.addView(root, params)
            view = root
            currentModel = model
            pauseMedia()
            true
        } catch (_: Exception) {
            view = null
            currentModel = null
            false
        }
    }

    fun hide() {
        notice.onModel(null)
        val v = view ?: return
        try { wm.removeView(v) } catch (_: Exception) { }
        view = null
        currentModel = null
        releaseMedia()
    }

    /**
     * Affiche une consigne DANS l'écran de pause (un Toast passerait dessous) :
     * appel impossible, accueil introuvable, demande non envoyée. Sans effet si
     * l'écran de pause n'est pas affiché.
     */
    fun showNoticeFor(pkg: String, reason: BlockReason, text: String) {
        if (!notice.showFor(pkg, reason, text)) return   // l'écran a changé entre-temps
        repopulate()
    }

    /** Efface la consigne (nouvel essai de l'enfant). */
    fun clearNotice() {
        if (notice.text == null) return
        notice.clear()
        repopulate()
    }

    private fun repopulate() {
        val v = view ?: return
        val model = currentModel ?: return
        val actions = currentActions ?: return
        populate(v, model, actions)
    }

    val isShowing: Boolean get() = view != null

    // --- Contenu --------------------------------------------------------------

    private fun populate(root: ViewGroup, model: PauseScreenModel, actions: Actions) {
        // LOT 16 : contenu à la charte (PauseScreenView), mêmes textes et mêmes boutons.
        content.populate(root, model, notice.text, canCall, actions)
    }

    // --- Son ------------------------------------------------------------------

    /**
     * Demande le focus audio : une vidéo ou une musique de l'appli recouverte se
     * met en pause au lieu de continuer derrière l'écran de pause. Sans effet sur
     * un appel (l'écran de pause ne s'affiche jamais pendant un appel).
     */
    private fun pauseMedia() {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_UNKNOWN)
                            .build(),
                    )
                    .build()
                audio.requestAudioFocus(request)
                focusRequest = request
            }
        }
    }

    private fun releaseMedia() {
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { audio.abandonAudioFocusRequest(it) }
            }
            focusRequest = null
        }
    }

    companion object {
        /** Message (traduit) expliquant à l'enfant le motif de la pause. */
        @StringRes
        fun messageRes(reason: BlockReason): Int = when (reason) {
            BlockReason.BLOCK_APP -> R.string.block_reason_block_app
            BlockReason.PAUSED -> R.string.block_reason_paused
            BlockReason.SCHEDULE_DOWNTIME -> R.string.block_reason_schedule_downtime
            BlockReason.SCHEDULE_BLOCKED -> R.string.block_reason_schedule_blocked
            BlockReason.OUTSIDE_ALLOWED_WINDOW -> R.string.block_reason_outside_allowed_window
            BlockReason.SCHOOL_MODE -> R.string.block_reason_school_mode
            BlockReason.BLOCK_CATEGORY -> R.string.block_reason_block_category
            BlockReason.NEW_APP_PENDING -> R.string.block_reason_new_app_pending
            BlockReason.LIMIT_APP -> R.string.block_reason_limit_app
            BlockReason.LIMIT_CATEGORY -> R.string.block_reason_limit_category
            BlockReason.LIMIT_GLOBAL -> R.string.block_reason_limit_global
            BlockReason.ALLOWED, BlockReason.EMERGENCY_EXEMPT, BlockReason.ALWAYS_ALLOWED,
            BlockReason.SYSTEM_EXEMPT -> R.string.block_default
        }

        /** Phrase d'état de la demande en cours (null = rien à dire). */
        @StringRes
        fun requestStateRes(state: RequestState): Int? = when (state) {
            RequestState.NONE -> null
            RequestState.PENDING -> R.string.block_request_pending
            RequestState.APPROVED -> R.string.block_request_approved
            RequestState.DENIED -> R.string.block_request_denied
        }
    }
}
