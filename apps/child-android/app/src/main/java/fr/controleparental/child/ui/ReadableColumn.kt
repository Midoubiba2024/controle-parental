package fr.controleparental.child.ui

import android.annotation.SuppressLint
import android.content.Context
import android.widget.LinearLayout

/**
 * Colonne des écrans posés par-dessus le téléphone (pause, message des parents, sonnerie). Sur
 * une tablette, son contenu reste centré, dans [MAX_CONTENT_DP] de large : l'appel d'urgence et
 * les boutons ne s'étirent pas d'un bord à l'autre. Sur téléphone, rien ne change.
 *
 * Les marges sont calculées à CHAQUE mesure, pas à la création : ces écrans restent en place
 * quand la tablette tourne, et des marges prévues pour la largeur du paysage écraseraient les
 * boutons en portrait.
 */
@SuppressLint("ViewConstructor")
class ReadableColumn(context: Context, private val sidePx: Int, topPx: Int, bottomPx: Int) : LinearLayout(context) {
    private val maxContentPx = (MAX_CONTENT_DP * context.resources.displayMetrics.density + 0.5f).toInt()

    init {
        orientation = VERTICAL
        setPadding(sidePx, topPx, sidePx, bottomPx)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val side = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) sidePx
        else maxOf(sidePx, (MeasureSpec.getSize(widthMeasureSpec) - maxContentPx) / 2)
        if (paddingLeft != side || paddingRight != side) setPadding(side, paddingTop, side, paddingBottom)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    companion object {
        const val MAX_CONTENT_DP = 560
    }
}
