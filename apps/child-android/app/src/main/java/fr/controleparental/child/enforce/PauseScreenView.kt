package fr.controleparental.child.enforce

import android.content.Context
import android.content.res.Configuration
import fr.controleparental.child.ui.theme.ChildStyle
import fr.controleparental.child.ui.theme.Palette
import fr.controleparental.child.ui.theme.StylePreferences
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.format.DateFormat
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.ui.ReadableColumn
import java.util.Calendar

/**
 * LOT 16 — Contenu de l'écran de PAUSE à la charte Amana (fond
 * clair ou sombre selon le téléphone, police Nunito, boutons arrondis de 56 dp). Vues
 * classiques : l'écran de pause est une fenêtre superposée (BlockOverlay), hors de
 * Compose. Mêmes textes et mêmes boutons qu'avant (LOT 13a) : motif en clair, demande
 * seulement si elle peut avoir un effet, retour à l'accueil, et l'APPEL D'URGENCE
 * toujours présent.
 */
class PauseScreenView(private val context: Context, private val preview: ChildStyle? = null) {
    private var palette = Palette.Clair
    private var round = false
    private var scale = 1f

    private enum class Style { PRIMARY, TEAL, NEUTRAL, EMERGENCY }

    private val regular: Typeface? by lazy { font(R.font.nunito_regular) }
    private val bold: Typeface? by lazy { font(R.font.nunito_bold) }
    private val extraBold: Typeface? by lazy { font(R.font.nunito_extrabold) }

    private fun font(id: Int): Typeface? = runCatching { ResourcesCompat.getFont(context, id) }.getOrNull()

    private fun color(id: Int): Int = ContextCompat.getColor(context, id)

    /**
     * Racine opaque (l'appli recouverte ne se lit pas, aucun appui ne la traverse) : en
     * haut, l'APPEL D'URGENCE fixé — toujours visible sans défiler, quelles que soient la
     * taille de l'écran, l'orientation et la taille du texte —, puis le contenu qui défile.
     * Les marges suivent les barres du système (la fenêtre superposée peut passer dessous).
     */
    fun newRoot(): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(color(R.color.charte_fond))
        isClickable = true
        ViewCompat.setOnApplyWindowInsetsListener(this) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
    }

    fun populate(
        root: ViewGroup,
        model: PauseScreenModel,
        notice: String?,
        canCall: Boolean,
        actions: BlockOverlay.Actions,
    ) {
        root.removeAllViews()
        val style = preview ?: runCatching { StylePreferences(context).read() }.getOrDefault(ChildStyle())
        val config = context.resources.configuration
        round = model.young
        scale = style.scale(config.fontScale) / config.fontScale
        palette = style.look.palette(config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES, round)
        root.setBackgroundColor(palette.fond.toInt())
        val ink = palette.encre.toInt()
        val secondary = palette.secondaire.toInt()
        val pad = dp(24)

        // URGENCE — toujours disponible, FIXÉE en haut (hors de la zone qui défile).
        val emergencyLabel = if (canCall) R.string.block_emergency_call else R.string.block_emergency_help
        val emergency = button(context.getString(emergencyLabel, Config.EMERGENCY_NUMBER), Style.EMERGENCY) {
            actions.onEmergency(model)
        }.apply {
            tag = TAG_EMERGENCY
            (layoutParams as LinearLayout.LayoutParams).topMargin = 0
        }
        root.addView(
            ReadableColumn(context, sidePx = pad, topPx = dp(12), bottomPx = dp(4)).apply { addView(emergency) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )

        val scroll = ScrollView(context).apply { isFillViewport = true }
        val column = ReadableColumn(context, sidePx = pad, topPx = dp(12), bottomPx = pad).apply { gravity = Gravity.CENTER }

        // Logo de l'application : l'enfant reconnaît d'où vient la pause (transparence).
        column.addView(
            ImageView(context).apply {
                setImageResource(R.drawable.ic_launcher_foreground)
                background = GradientDrawable().apply {
                    cornerRadius = dp(16).toFloat()
                    setColor(color(R.color.ic_launcher_background))
                }
                contentDescription = context.getString(R.string.amana_name)
                layoutParams = LinearLayout.LayoutParams(dp(64), dp(64)).apply { bottomMargin = dp(8) }
            },
        )
        column.addView(text(context.getString(R.string.block_icon), 28f, palette.marque.toInt(), extraBold).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(if (round) 32 else 15).toFloat()
                setColor(palette.marqueDoux.toInt())
            }
            setPadding(dp(24), dp(4), dp(24), dp(4))
            // Pictogramme décoratif : le titre « Pause » porte déjà le sens.
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        })
        column.addView(text(context.getString(R.string.block_title), 28f, ink, extraBold).apply {
            setPaddingRelative(0, dp(4), 0, dp(4))
            ViewCompat.setAccessibilityHeading(this, true)
        })
        model.appLabel?.let { column.addView(text(it, 20f, ink, bold)) }
        column.addView(text(context.getString(BlockOverlay.messageRes(model.reason)), 18f, secondary, regular).apply {
            setPaddingRelative(0, dp(8), 0, 0)
        })
        detail(model)?.let { column.addView(text(it, 18f, secondary, regular).apply { setPaddingRelative(0, dp(4), 0, 0) }) }
        if (model.timeFinished) {
            val cue = if (round) R.string.pause_breathe_young else R.string.pause_breathe
            column.addView(text(context.getString(cue), 17f, palette.marque.toInt(), bold).apply {
                setPaddingRelative(dp(12), dp(10), dp(12), dp(10))
            })
        }
        notice?.let {
            column.addView(text(it, 17f, ink, bold).apply {
                setPaddingRelative(0, dp(12), 0, 0)
                ViewCompat.setAccessibilityLiveRegion(this, ViewCompat.ACCESSIBILITY_LIVE_REGION_ASSERTIVE)
            })
        }
        BlockOverlay.requestStateRes(model.requestState)?.let {
            column.addView(text(context.getString(it), 17f, ink, bold).apply {
                setPaddingRelative(0, dp(12), 0, 0)
                ViewCompat.setAccessibilityLiveRegion(this, ViewCompat.ACCESSIBILITY_LIVE_REGION_POLITE)
            })
        }

        // Prolongation « encore X minutes » (délai de grâce réglé par les parents).
        model.graceMinutes?.let { minutes ->
            column.addView(button(context.resources.getQuantityString(R.plurals.block_grace_button, minutes, minutes), Style.PRIMARY) {
                isEnabled = false          // un double appui ne compte qu'une fois
                actions.onGrace(model)
            })
        }
        // Demande aux parents : seulement si elle peut avoir un effet, et une seule à la fois.
        if (model.canRequest) {
            model.request?.let { action ->
                column.addView(button(requestLabel(action), Style.TEAL) {
                    isEnabled = false      // une seule demande par appui
                    actions.onRequest(model)
                })
            }
        }
        // Le Coran reste toujours lisible (décision du parent) : il s'ouvre dans cette application.
        column.addView(button(context.getString(R.string.block_open_coran), Style.NEUTRAL) { actions.onCoran(model) }.apply { tag = TAG_CORAN })
        // Accès à l'accueil (ne piège pas l'enfant).
        column.addView(button(context.getString(R.string.block_go_home), Style.NEUTRAL) { actions.onHome(model) })

        scroll.addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        ViewCompat.requestApplyInsets(root)
    }

    private fun detail(model: PauseScreenModel): String? {
        (model.untilMinuteOfDay ?: model.pauseEndMinute)?.let { minute ->
            val cal = Calendar.getInstance().apply {
                set(Calendar.HOUR_OF_DAY, minute / 60); set(Calendar.MINUTE, minute % 60)
            }
            // Format d'heure choisi par l'utilisateur (12 h / 24 h).
            return context.getString(if (model.pauseEndMinute != null) R.string.play_pause_end else R.string.block_until, DateFormat.getTimeFormat(context).format(cal.time))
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

    private fun text(value: String, sizeSp: Float, color: Int, face: Typeface?) = TextView(context).apply {
        text = value
        textSize = sizeSp * scale
        setTextColor(color)
        if (face != null) typeface = face
        gravity = Gravity.CENTER
    }

    private fun button(label: String, style: Style, onClick: Button.() -> Unit) = Button(context).apply {
        text = label
        isAllCaps = false
        textSize = if (style == Style.EMERGENCY) 18f else 18f * scale
        bold?.let { typeface = it }
        minHeight = dp(56)
        minimumHeight = dp(56)
        stateListAnimator = null
        setPadding(dp(16), dp(10), dp(16), dp(10))
        val (fill, ink, stroke) = when (style) {
            Style.PRIMARY -> Triple(palette.marque.toInt(), palette.surMarque.toInt(), null)
            Style.TEAL -> Triple(color(R.color.charte_sarcelle), color(R.color.charte_sur_sarcelle), null)
            Style.NEUTRAL -> Triple(palette.carte.toInt(), palette.encre.toInt(), palette.bordure.toInt())
            Style.EMERGENCY -> Triple(color(R.color.charte_carte), color(R.color.charte_sos_texte), color(R.color.charte_sos))
        }
        val shape = GradientDrawable().apply {
            cornerRadius = dp(if (style == Style.EMERGENCY) 16 else if (round) 24 else 15).toFloat()
            setColor(fill)
            if (stroke != null) setStroke(dp(2), stroke)
        }
        background = RippleDrawable(ColorStateList.valueOf(Color.argb(48, 0, 0, 0)), shape, null)
        setTextColor(ink)
        // Pleine largeur : reste lisible après une rotation, sur un petit écran
        // comme avec une grande police.
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = dp(12) }
        setOnClickListener { onClick() }
    }

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()

    companion object {
        /** Repère (View.tag) du bouton d'appel d'urgence, pour les tests. */
        const val TAG_EMERGENCY = "pause-urgence"
        const val TAG_CORAN = "pause-coran"
    }
}
