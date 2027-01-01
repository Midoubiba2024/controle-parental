package fr.controleparental.child.attention

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.format.DateFormat
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.DrawableRes
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.ui.ReadableColumn
import java.util.Date
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * LOT 19 — Écrans « Message de tes parents » et « Arrêter la sonnerie », fidèles aux
 * maquettes validées (docs/maquettes/app-enfant/Message.dc.html, Sonnerie.dc.html).
 * Les MÊMES vues servent à la superposition (écran déverrouillé) et à l'activité
 * plein écran (écran verrouillé) : un seul rendu, une seule source de textes.
 *
 * Vues Android simples (comme l'écran de pause) : tailles en sp, boutons de 48 dp au
 * moins, APPEL D'URGENCE épinglé hors défilement (petits écrans, grande police), titres
 * annoncés comme en-têtes.
 */
object AttentionViews {

    /** Poignée de l'écran de sonnerie : le compte à rebours se met à jour chaque seconde. */
    class RingHandle(val root: View, private val countdown: TextView, private val context: Context) {
        fun setRemaining(remainingMs: Long) {
            countdown.text = context.getString(R.string.attention_ring_countdown, AttentionPolicy.countdown(remainingMs))
        }
    }

    /**
     * Carte du message. [onRead] : « J'ai lu » ; [onEmergency] : appel d'urgence.
     * [guide] : ligne facultative « Autoriser les notifications plein écran ».
     * [onUnlock] non null : téléphone VERROUILLÉ — le texte n'est pas montré
     * (confidentialité), seulement « Déverrouille pour le lire » et « Lire le message ».
     * [receiptSent] : l'accusé « J'ai lu » partira réellement (supervision visible) ;
     * sinon la ligne sous le bouton le dit honnêtement.
     * [listenKey] non null : bouton « Écouter » sous le texte (jamais écran verrouillé).
     *
     * Disposition (règle n° 3) : l'APPEL D'URGENCE (en tête) et le bouton d'action sont
     * ÉPINGLÉS en bas, hors de la zone qui défile — toujours visibles sans défiler, quelles que soient
     * la longueur du message, la taille de l'écran et la taille du texte. Seul le contenu
     * (dont le texte du parent) défile.
     */
    fun message(
        context: Context,
        text: String,
        receivedWallMs: Long,
        onRead: () -> Unit,
        onEmergency: () -> Unit,
        guide: (() -> Unit)? = null,
        onUnlock: (() -> Unit)? = null,
        receiptSent: Boolean = true,
        listenKey: String? = null,
    ): View {
        val bg = c(context, R.color.attention_message_fond)
        val column = column(context, bg, top = 20, bottom = 16)

        // Pastille « Message important ».
        val chip = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(c(context, R.color.attention_marque_doux), dp(context, 999).toFloat())
            setPadding(dp(context, 14), dp(context, 8), dp(context, 14), dp(context, 8))
            addView(icon(context, R.drawable.ic_attention_bell, c(context, R.color.attention_marque_survol), 18))
            addView(label(context, context.getString(R.string.attention_message_badge), 15f, c(context, R.color.attention_marque_survol), bold = true).apply {
                setPaddingRelative(dp(context, 8), 0, 0, 0)
            })
        }
        column.addView(chip, wrap())
        column.addView(spacer(context, 16))

        // Carte blanche au centre (défile avec le texte).
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = rounded(c(context, R.color.charte_carte), dp(context, 28).toFloat())
            setPadding(dp(context, 24), dp(context, 24), dp(context, 24), dp(context, 24))
        }
        val bubble = FrameLayout(context).apply {
            background = rounded(c(context, R.color.charte_marque), dp(context, 32).toFloat())
            addView(icon(context, R.drawable.ic_attention_message, c(context, R.color.charte_carte), 32),
                FrameLayout.LayoutParams(dp(context, 32), dp(context, 32), Gravity.CENTER))
        }
        card.addView(bubble, LinearLayout.LayoutParams(dp(context, 64), dp(context, 64)))
        card.addView(label(context, context.getString(R.string.attention_message_title), 18f, c(context, R.color.attention_marque_survol), bold = true).apply {
            setPadding(0, dp(context, 12), 0, 0)
            ViewCompat.setAccessibilityHeading(this, true)
        }, matchWrap())
        val received = Date(receivedWallMs)
        card.addView(label(context, context.getString(R.string.attention_message_time,
            DateFormat.getMediumDateFormat(context).format(received), DateFormat.getTimeFormat(context).format(received)), 15f, c(context, R.color.charte_secondaire)), matchWrap())
        if (onUnlock != null) {
            card.addView(label(context, context.getString(R.string.attention_locked_hint), 20f, c(context, R.color.charte_encre), bold = true).apply {
                setPadding(0, dp(context, 16), 0, 0)
            }, matchWrap())
        } else {
            card.addView(label(context, text, 27f, c(context, R.color.charte_encre), bold = true).apply {
                tag = TAG_MESSAGE_TEXT
                setPadding(0, dp(context, 16), 0, 0)
                setLineSpacing(0f, 1.1f)
            }, matchWrap())
            if (listenKey != null) card.addView(listenButton(context, listenKey, text), wrap().apply { topMargin = dp(context, 16) })
        }
        column.addView(card, matchWrap())

        if (guide != null) {
            column.addView(label(context, context.getString(R.string.attention_fullscreen_needed), 15f, c(context, R.color.charte_carte)).apply {
                setPadding(0, dp(context, 16), 0, dp(context, 8))
            }, matchWrap())
            column.addView(outlinedButton(context, context.getString(R.string.attention_fullscreen_allow), null) { guide() }, wrap())
        }

        // Indication sous la carte (zone qui défile : sa longueur ne pousse jamais le 112).
        if (onUnlock == null) {
            column.addView(label(context, context.getString(
                if (receiptSent) R.string.attention_message_read_hint else R.string.attention_message_read_hint_unseen,
            ), 15f, c(context, R.color.attention_marque_doux)).apply {
                tag = TAG_READ_HINT
                setPadding(0, dp(context, 12), 0, 0)
            }, matchWrap())
        }

        // Bas épinglé : l'APPEL D'URGENCE EN TÊTE (jamais rogné, même si la place manque),
        // puis l'action principale.
        val actions = pinnedBar(context, bg)
        actions.addView(emergencyButton(context, onEmergency), matchWrap())
        val action = if (onUnlock != null) {
            filledButton(context, context.getString(R.string.attention_locked_open), c(context, R.color.charte_marque), c(context, R.color.charte_carte), 20f, 56, disableOnClick = false) { onUnlock() }
        } else {
            filledButton(context, context.getString(R.string.attention_message_read), c(context, R.color.charte_marque), c(context, R.color.charte_carte), 20f, 56) { onRead() }.apply {
                tag = TAG_READ
            }
        }
        actions.addView(action, matchWrap().apply { topMargin = dp(context, 10) })
        return screen(context, column, actions, bg, context.getString(R.string.attention_message_title))
    }

    /**
     * Écran « Arrêter la sonnerie » ; [onStop] : grand bouton ; [onEmergency] : appel
     * d'urgence (qui coupe AUSSI la sonnerie, voir AttentionCoordinator.openEmergency).
     * L'appel d'urgence est épinglé en bas, hors de la zone qui défile.
     */
    fun ring(context: Context, remainingMs: Long, onStop: () -> Unit, onEmergency: () -> Unit): RingHandle {
        val bg = c(context, R.color.attention_sonnerie_fond)
        val column = column(context, bg, top = 24, bottom = 16)
        val fontScale = context.resources.configuration.fontScale

        if (fontScale < LARGE_FONT_SCALE) {
            // Cloche décorative : retirée en très grande police pour laisser la place au bouton.
            val bell = FrameLayout(context).apply {
                background = rounded(c(context, R.color.charte_sarcelle), dp(context, 40).toFloat()).apply { setStroke(dp(context, 3), c(context, R.color.attention_sonnerie_lisere)) }
                addView(icon(context, R.drawable.ic_attention_bell, c(context, R.color.charte_carte), 40),
                    FrameLayout.LayoutParams(dp(context, 40), dp(context, 40), Gravity.CENTER))
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            column.addView(bell, LinearLayout.LayoutParams(dp(context, 80), dp(context, 80)))
        }
        column.addView(label(context, context.getString(R.string.attention_ring_title), 27f, c(context, R.color.charte_carte), bold = true).apply {
            setPadding(0, dp(context, 12), 0, 0)
            ViewCompat.setAccessibilityHeading(this, true)
        }, matchWrap())
        column.addView(spacer(context, 16))

        // Grand bouton rond « Arrêter la sonnerie » : taille bornée (il tient dans un
        // écran bas, en paysage) et texte borné à 130 % pour rester dans le rond.
        val heightDp = context.resources.configuration.screenHeightDp.takeIf { it > 0 } ?: 640
        val sizeDp = (heightDp * 0.42f).toInt().coerceIn(140, 210)
        val stop = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = rounded(c(context, R.color.charte_carte), dp(context, sizeDp / 2).toFloat())
            setPadding(dp(context, 12), dp(context, 12), dp(context, 12), dp(context, 12))
            isClickable = true
            isFocusable = true
            tag = TAG_STOP
            contentDescription = context.getString(R.string.attention_ring_stop_description)
            addView(icon(context, R.drawable.ic_attention_stop, c(context, R.color.attention_sonnerie_fond), if (sizeDp < 180) 28 else 40))
            addView(label(context, context.getString(R.string.attention_ring_stop), 0f, c(context, R.color.attention_sonnerie_fond), bold = true).apply {
                val sp = (if (sizeDp < 180) 18f else 24f) * minOf(fontScale, MAX_STOP_SCALE)
                setTextSize(TypedValue.COMPLEX_UNIT_DIP, sp)
                setPadding(0, dp(context, 6), 0, 0)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            })
            setOnClickListener {
                isEnabled = false
                onStop()
            }
        }
        column.addView(stop, LinearLayout.LayoutParams(dp(context, sizeDp), dp(context, sizeDp)))
        val countdown = label(context, "", 18f, c(context, R.color.charte_carte), bold = true).apply { setPadding(0, dp(context, 14), 0, 0) }
        column.addView(countdown, matchWrap())
        column.addView(label(context, context.getString(R.string.attention_ring_key_hint), 16f, c(context, R.color.attention_sonnerie_secondaire)).apply {
            setPadding(0, dp(context, 8), 0, 0)
        }, matchWrap())

        val actions = pinnedBar(context, bg)
        actions.addView(emergencyButton(context, onEmergency), matchWrap())
        val root = screen(context, column, actions, bg, context.getString(R.string.attention_ring_title))
        return RingHandle(root, countdown, context).also { it.setRemaining(remainingMs) }
    }

    /** Repères des vues (tests). */
    const val TAG_EMERGENCY = "attention-urgence"
    const val TAG_READ = "attention-lu"
    const val TAG_READ_HINT = "attention-lu-indication"
    const val TAG_MESSAGE_TEXT = "attention-texte"
    const val TAG_STOP = "attention-arreter"
    const val TAG_LISTEN = "attention-ecouter"
    private const val LARGE_FONT_SCALE = 1.3f
    private const val MAX_STOP_SCALE = 1.3f

    // --- Briques -------------------------------------------------------------------

    private fun emergencyButton(context: Context, onEmergency: () -> Unit): View =
        outlinedButton(context, context.getString(R.string.attention_emergency_call, Config.EMERGENCY_NUMBER), R.drawable.ic_attention_phone) {
            onEmergency()
        }.apply { tag = TAG_EMERGENCY }

    /** « Écouter » ↔ « Arrêter la lecture » : suit la voix, tant que la vue est à l'écran. */
    private fun listenButton(context: Context, key: String, text: String): View {
        val button = label(context, context.getString(R.string.message_listen), 18f, c(context, R.color.attention_marque_survol), bold = true).apply {
            background = rounded(c(context, R.color.attention_marque_doux), dp(context, 14).toFloat())
            minHeight = dp(context, 48)
            setPadding(dp(context, 24), dp(context, 10), dp(context, 24), dp(context, 10))
            isClickable = true
            isFocusable = true
            tag = TAG_LISTEN
            setOnClickListener { MessageReader.toggle(context, key, text) }
        }
        button.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            private var scope: CoroutineScope? = null
            override fun onViewAttachedToWindow(v: View) {
                scope = MainScope().also { s -> s.launch { MessageReader.state.collect { button.setText(MessageReader.labelRes(it.of(key))) } } }
            }
            override fun onViewDetachedFromWindow(v: View) { scope?.cancel(); scope = null }
        })
        return button
    }

    /** Bandeau du bas, hors défilement : toujours entièrement à l'écran. */
    private fun pinnedBar(context: Context, bg: Int) = column(context, bg, top = 8, bottom = 16)

    private fun column(context: Context, bg: Int, top: Int, bottom: Int): LinearLayout =
        ReadableColumn(context, sidePx = dp(context, 24), topPx = dp(context, top), bottomPx = dp(context, bottom)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(bg)
        }

    /**
     * Racine opaque (rien ne se lit dessous, aucun appui ne traverse) : contenu qui défile
     * en haut, bandeau [actions] épinglé en bas. Les marges suivent les barres du système
     * et l'encoche (targetSdk 35 bord à bord, superposition sous les barres) : rien sous
     * la barre de navigation à trois boutons.
     */
    private fun screen(context: Context, column: LinearLayout, actions: LinearLayout, bg: Int, paneTitle: String): View =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
            isClickable = true
            ViewCompat.setAccessibilityPaneTitle(this, paneTitle)
            ViewCompat.setOnApplyWindowInsetsListener(this) { v, insets ->
                val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
            val scroll = ScrollView(context).apply {
                isFillViewport = true
                setBackgroundColor(bg)
                addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            }
            addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(actions, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

    private fun spacer(context: Context, heightDp: Int) = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(context, heightDp))
    }

    private fun label(context: Context, value: String, sizeSp: Float, color: Int, bold: Boolean = false) = TextView(context).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color)
        gravity = Gravity.CENTER
        typeface = if (bold) Typeface.create("sans-serif", Typeface.BOLD) else Typeface.create("sans-serif", Typeface.NORMAL)
    }

    private fun icon(context: Context, @DrawableRes res: Int, tint: Int, sizeDp: Int) = ImageView(context).apply {
        setImageDrawable(ContextCompat.getDrawable(context, res)?.mutate()?.apply { setTint(tint) })
        layoutParams = LinearLayout.LayoutParams(dp(context, sizeDp), dp(context, sizeDp))
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun filledButton(context: Context, text: String, bg: Int, fg: Int, sizeSp: Float, heightDp: Int, disableOnClick: Boolean = true, onClick: () -> Unit) =
        label(context, text, sizeSp, fg, bold = true).apply {
            background = rounded(bg, dp(context, 16).toFloat())
            minHeight = dp(context, heightDp)
            isClickable = true
            isFocusable = true
            setOnClickListener {
                if (disableOnClick) isEnabled = false   // un double appui ne compte qu'une fois
                onClick()
            }
        }

    private fun outlinedButton(context: Context, text: String, @DrawableRes iconRes: Int?, onClick: () -> Unit) =
        LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            minimumHeight = dp(context, 48)
            background = rounded(Color.TRANSPARENT, dp(context, 14).toFloat()).apply { setStroke(dp(context, 2), c(context, R.color.charte_carte)) }
            setPadding(dp(context, 20), dp(context, 10), dp(context, 20), dp(context, 10))
            isClickable = true
            isFocusable = true
            contentDescription = text
            if (iconRes != null) addView(icon(context, iconRes, c(context, R.color.charte_carte), 20))
            addView(label(context, text, 17f, c(context, R.color.charte_carte), bold = true).apply {
                if (iconRes != null) setPaddingRelative(dp(context, 8), 0, 0, 0)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            })
            setOnClickListener { onClick() }
        }

    private fun rounded(color: Int, radius: Float) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius
    }

    private fun wrap() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    private fun matchWrap() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    private fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()

    // Couleurs de la charte (LOT 16, colors.xml) et nuances des deux écrans (colors_attention.xml).
    private fun c(context: Context, res: Int): Int = ContextCompat.getColor(context, res)
}
