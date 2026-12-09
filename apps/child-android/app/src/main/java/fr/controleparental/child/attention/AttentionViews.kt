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
import fr.controleparental.child.Config
import fr.controleparental.child.R
import java.util.Date

/**
 * LOT 19 — Écrans « Message de tes parents » et « Arrêter la sonnerie », fidèles aux
 * maquettes validées (docs/maquettes/app-enfant/Message.dc.html, Sonnerie.dc.html).
 * Les MÊMES vues servent à la superposition (écran déverrouillé) et à l'activité
 * plein écran (écran verrouillé) : un seul rendu, une seule source de textes.
 *
 * Vues Android simples (comme l'écran de pause) : aucune dépendance au thème de
 * l'appli, qui sera remplacé par le LOT 16. Tailles en sp, boutons de 48 dp au moins,
 * contenu défilant (petits écrans, grande police), titres annoncés comme en-têtes.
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
     */
    fun message(
        context: Context,
        text: String,
        receivedWallMs: Long,
        onRead: () -> Unit,
        onEmergency: () -> Unit,
        guide: (() -> Unit)? = null,
        onUnlock: (() -> Unit)? = null,
    ): View {
        val column = column(context, c(context, R.color.attention_message_fond), top = 28, bottom = 28)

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
        column.addView(spacer(context))

        // Carte blanche au centre.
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
        card.addView(label(context, context.getString(R.string.attention_message_time,
            DateFormat.getTimeFormat(context).format(Date(receivedWallMs))), 15f, c(context, R.color.charte_secondaire)), matchWrap())
        if (onUnlock != null) {
            card.addView(label(context, context.getString(R.string.attention_locked_hint), 20f, c(context, R.color.charte_encre), bold = true).apply {
                setPadding(0, dp(context, 16), 0, dp(context, 20))
            }, matchWrap())
            card.addView(filledButton(context, context.getString(R.string.attention_locked_open), c(context, R.color.charte_marque), c(context, R.color.charte_carte), 20f, 60, disableOnClick = false) { onUnlock() },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(context, 60)))
        } else {
            card.addView(label(context, text, 27f, c(context, R.color.charte_encre), bold = true).apply {
                setPadding(0, dp(context, 16), 0, dp(context, 20))
                setLineSpacing(0f, 1.1f)
            }, matchWrap())
            card.addView(filledButton(context, context.getString(R.string.attention_message_read), c(context, R.color.charte_marque), c(context, R.color.charte_carte), 20f, 60) { onRead() },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(context, 60)))
            card.addView(label(context, context.getString(R.string.attention_message_read_hint), 15f, c(context, R.color.charte_secondaire)).apply {
                setPadding(0, dp(context, 12), 0, 0)
            }, matchWrap())
        }
        column.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            val side = dp(context, 0)
            setMargins(side, 0, side, 0)
        })

        if (guide != null) {
            column.addView(label(context, context.getString(R.string.attention_fullscreen_needed), 15f, c(context, R.color.charte_carte)).apply {
                setPadding(0, dp(context, 16), 0, dp(context, 8))
            }, matchWrap())
            column.addView(outlinedButton(context, context.getString(R.string.attention_fullscreen_allow), null) { guide() }, wrap())
        }

        column.addView(spacer(context))
        column.addView(emergencyButton(context, onEmergency), wrap())
        return scroll(context, column, c(context, R.color.attention_message_fond), context.getString(R.string.attention_message_title))
    }

    /** Écran « Arrêter la sonnerie » ; [onStop] : grand bouton ; [onEmergency] : appel d'urgence. */
    fun ring(context: Context, remainingMs: Long, onStop: () -> Unit, onEmergency: () -> Unit): RingHandle {
        val column = column(context, c(context, R.color.attention_sonnerie_fond), top = 40, bottom = 28)

        val bell = FrameLayout(context).apply {
            background = rounded(c(context, R.color.charte_sarcelle), dp(context, 48).toFloat()).apply { setStroke(dp(context, 3), c(context, R.color.attention_sonnerie_lisere)) }
            addView(icon(context, R.drawable.ic_attention_bell, c(context, R.color.charte_carte), 48),
                FrameLayout.LayoutParams(dp(context, 48), dp(context, 48), Gravity.CENTER))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        column.addView(bell, LinearLayout.LayoutParams(dp(context, 96), dp(context, 96)))
        column.addView(label(context, context.getString(R.string.attention_ring_title), 27f, c(context, R.color.charte_carte), bold = true).apply {
            setPadding(0, dp(context, 16), 0, 0)
            ViewCompat.setAccessibilityHeading(this, true)
        }, matchWrap())
        column.addView(spacer(context))

        // Grand bouton rond « Arrêter la sonnerie ».
        val stop = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = rounded(c(context, R.color.charte_carte), dp(context, 105).toFloat())
            isClickable = true
            isFocusable = true
            contentDescription = context.getString(R.string.attention_ring_stop_description)
            addView(icon(context, R.drawable.ic_attention_stop, c(context, R.color.attention_sonnerie_fond), 40).apply {
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            })
            addView(label(context, context.getString(R.string.attention_ring_stop), 24f, c(context, R.color.attention_sonnerie_fond), bold = true).apply {
                setPadding(0, dp(context, 8), 0, 0)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            })
            setOnClickListener {
                isEnabled = false
                onStop()
            }
        }
        column.addView(stop, LinearLayout.LayoutParams(dp(context, 210), dp(context, 210)))
        val countdown = label(context, "", 18f, c(context, R.color.charte_carte), bold = true).apply { setPadding(0, dp(context, 18), 0, 0) }
        column.addView(countdown, matchWrap())
        column.addView(label(context, context.getString(R.string.attention_ring_key_hint), 16f, c(context, R.color.attention_sonnerie_secondaire)).apply {
            setPadding(0, dp(context, 8), 0, 0)
        }, matchWrap())
        column.addView(spacer(context))
        column.addView(emergencyButton(context, onEmergency), wrap())

        val root = scroll(context, column, c(context, R.color.attention_sonnerie_fond), context.getString(R.string.attention_ring_title))
        return RingHandle(root, countdown, context).also { it.setRemaining(remainingMs) }
    }

    // --- Briques -------------------------------------------------------------------

    private fun emergencyButton(context: Context, onEmergency: () -> Unit): View =
        outlinedButton(context, context.getString(R.string.attention_emergency_call, Config.EMERGENCY_NUMBER), R.drawable.ic_attention_phone) {
            onEmergency()
        }

    private fun column(context: Context, bg: Int, top: Int, bottom: Int) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setBackgroundColor(bg)
        setPadding(dp(context, 24), dp(context, top), dp(context, 24), dp(context, bottom))
    }

    private fun scroll(context: Context, column: LinearLayout, bg: Int, paneTitle: String): ScrollView =
        ScrollView(context).apply {
            isFillViewport = true
            setBackgroundColor(bg)          // opaque : rien ne se lit dessous
            isClickable = true              // aucun appui ne traverse
            ViewCompat.setAccessibilityPaneTitle(this, paneTitle)
            addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }

    private fun spacer(context: Context) = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(context, 24), 1f)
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
