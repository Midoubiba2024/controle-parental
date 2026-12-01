package fr.controleparental.child.enforce

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.provider.Settings
import android.text.format.DateFormat
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.core.view.ViewCompat
import fr.controleparental.child.Config
import fr.controleparental.child.R
import java.util.Calendar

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
    }

    private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var view: ScrollView? = null
    private var currentModel: PauseScreenModel? = null
    private var currentActions: Actions? = null
    private var focusRequest: AudioFocusRequest? = null

    /** Consigne affichée dans l'écran de pause, rattachée à un écran (voir [PauseNotice]). */
    private val notice = PauseNotice()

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

        val root = ScrollView(context).apply {
            isFillViewport = true
            setBackgroundColor(COLOR_BACKGROUND)   // opaque : l'appli recouverte ne se lit pas
            isClickable = true                     // aucun appui ne traverse vers l'appli
        }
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

    private fun populate(root: ScrollView, model: PauseScreenModel, actions: Actions) {
        root.removeAllViews()
        val pad = dp(24)
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(pad, pad, pad, pad)
        }

        column.addView(text(context.getString(R.string.block_icon), 46f, COLOR_TITLE).apply {
            // Pictogramme décoratif : le titre « Pause » porte déjà le sens.
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        })
        column.addView(text(context.getString(R.string.block_title), 26f, COLOR_TITLE).apply {
            setPaddingRelative(0, dp(8), 0, dp(4))
            ViewCompat.setAccessibilityHeading(this, true)
        })
        model.appLabel?.let {
            column.addView(text(it, 18f, COLOR_TITLE).apply { setTypeface(typeface, Typeface.BOLD) })
        }
        column.addView(text(context.getString(messageRes(model.reason)), 16f, COLOR_TEXT).apply {
            setPaddingRelative(0, dp(8), 0, 0)
        })
        detail(model)?.let { column.addView(text(it, 16f, COLOR_TEXT).apply { setPaddingRelative(0, dp(4), 0, 0) }) }
        notice.text?.let {
            column.addView(text(it, 16f, COLOR_TITLE).apply {
                setPaddingRelative(0, dp(12), 0, 0)
                setTypeface(typeface, Typeface.BOLD)
                ViewCompat.setAccessibilityLiveRegion(this, ViewCompat.ACCESSIBILITY_LIVE_REGION_ASSERTIVE)
            })
        }
        requestStateRes(model.requestState)?.let {
            column.addView(text(context.getString(it), 16f, COLOR_TITLE).apply {
                setPaddingRelative(0, dp(12), 0, 0)
                setTypeface(typeface, Typeface.BOLD)
                ViewCompat.setAccessibilityLiveRegion(this, ViewCompat.ACCESSIBILITY_LIVE_REGION_POLITE)
            })
        }

        // Prolongation « encore X minutes » (délai de grâce réglé par les parents).
        model.graceMinutes?.let { minutes ->
            column.addView(button(context.resources.getQuantityString(R.plurals.block_grace_button, minutes, minutes)) {
                isEnabled = false          // un double appui ne compte qu'une fois
                actions.onGrace(model)
            })
        }
        // Demande aux parents : seulement si elle peut avoir un effet, et une seule à la fois.
        if (model.canRequest) {
            model.request?.let { action ->
                column.addView(button(requestLabel(action)) {
                    isEnabled = false      // une seule demande par appui
                    actions.onRequest(model)
                })
            }
        }
        // Accès à l'accueil (ne piège pas l'enfant).
        column.addView(button(context.getString(R.string.block_go_home)) { actions.onHome(model) })
        // URGENCE — toujours disponible.
        val emergencyLabel = if (canCall) R.string.block_emergency_call else R.string.block_emergency_help
        column.addView(button(context.getString(emergencyLabel, Config.EMERGENCY_NUMBER)) {
            actions.onEmergency(model)
        })

        root.addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    private fun detail(model: PauseScreenModel): String? {
        model.untilMinuteOfDay?.let { minute ->
            val cal = Calendar.getInstance().apply {
                set(Calendar.HOUR_OF_DAY, minute / 60); set(Calendar.MINUTE, minute % 60)
            }
            // Format d'heure choisi par l'utilisateur (12 h / 24 h).
            return context.getString(R.string.block_until, DateFormat.getTimeFormat(context).format(cal.time))
        }
        model.limitMinutes?.takeIf { it > 0 }?.let { limit ->
            return context.getString(R.string.block_limit_today, duration(limit))
        }
        return null
    }

    private fun duration(minutes: Int): String = when {
        minutes < 60 -> context.getString(R.string.block_duration_minutes, minutes)
        minutes % 60 == 0 -> context.getString(R.string.block_duration_hours, minutes / 60)
        else -> context.getString(R.string.block_duration_hours_minutes, minutes / 60, minutes % 60)
    }

    private fun requestLabel(action: RequestAction): String = when (action) {
        RequestAction.EXTRA_TIME_APP, RequestAction.EXTRA_TIME_GLOBAL ->
            context.getString(R.string.block_request_more_time, RequestAction.EXTRA_MINUTES)
        RequestAction.APPROVE_NEW_APP -> context.getString(R.string.block_request_approval)
        RequestAction.UNBLOCK_APP -> context.getString(R.string.block_request_unblock)
    }

    private fun text(value: String, sizeSp: Float, color: Int) = TextView(context).apply {
        text = value
        textSize = sizeSp
        setTextColor(color)
        gravity = Gravity.CENTER
    }

    private fun button(label: String, onClick: Button.() -> Unit) = Button(context).apply {
        text = label
        isAllCaps = false
        textSize = 16f
        minHeight = dp(48)
        minimumHeight = dp(48)
        // Pleine largeur : reste lisible après une rotation, sur un petit écran
        // comme avec une grande police.
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = dp(12)
        }
        setOnClickListener { onClick() }
    }

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()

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
        private val COLOR_BACKGROUND = Color.parseColor("#FBF6EF")   // crème, opaque
        private val COLOR_TITLE = Color.parseColor("#2A2330")
        private val COLOR_TEXT = Color.parseColor("#5A5361")          // contraste élevé sur crème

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
