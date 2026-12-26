package fr.controleparental.child.attention

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 19 — Règle n° 3 sur les écrans « Message de tes parents » et « Arrêter la sonnerie » :
 * l'APPEL D'URGENCE (et « J'ai lu ») restent ENTIÈREMENT visibles et cliquables SANS
 * défiler, avec un message de 500 caractères, le texte du téléphone à 200 %, sur un petit
 * écran (360 × 640 dp) et en paysage. Le bouton n'est jamais DANS la zone qui défile.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class AttentionUrgenceVisibleTest {

    private val messageLong: String = buildString {
        append("Léa, ")
        while (length < 500) append("pense à ranger ta chambre puis à préparer ton sac pour demain. ")
    }.take(500)

    private fun monter(fontScale: Float, construire: (android.content.Context) -> View): Pair<Activity, View> {
        val activity: Activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val conf = Configuration(activity.resources.configuration).apply { this.fontScale = fontScale }
        val ctx = activity.createConfigurationContext(conf)
        val racine = construire(ctx)
        activity.setContentView(racine)
        shadowOf(Looper.getMainLooper()).idle()
        return activity to racine
    }

    private fun dansUnDefilement(v: View): Boolean {
        var p = v.parent
        while (p is View) {
            if (p is ScrollView) return true
            p = p.parent
        }
        return false
    }

    private fun entierementVisible(racine: View, tag: String, quoi: String) {
        val bouton = racine.findViewWithTag<View>(tag)
        assertTrue("$quoi absent", bouton != null && bouton.visibility == View.VISIBLE && bouton.isShown)
        assertTrue("$quoi est dans la zone qui défile : il doit être épinglé", !dansUnDefilement(bouton))
        val visible = Rect()
        val affiche = bouton.getGlobalVisibleRect(visible)
        assertTrue(
            "$quoi doit être entièrement visible sans défiler (visible $visible, taille ${bouton.width}×${bouton.height}, " +
                "écran ${racine.width}×${racine.height})",
            affiche && bouton.height > 0 && visible.height() >= bouton.height && visible.width() >= bouton.width,
        )
        assertTrue("$quoi non cliquable", bouton.isClickable && bouton.isEnabled)
        // Aucun texte rogné dans le bouton.
        fun textes(v: View): List<TextView> = when (v) {
            is TextView -> listOf(v)
            is ViewGroup -> (0 until v.childCount).flatMap { textes(v.getChildAt(it)) }
            else -> emptyList()
        }
        for (t in textes(bouton)) {
            assertTrue("texte « ${t.text} » rogné dans $quoi", t.layout != null && t.lineCount * t.lineHeight <= t.height + 1)
        }
    }

    private fun message(fontScale: Float, verrouille: Boolean = false, accusePart: Boolean = true) {
        val (_, racine) = monter(fontScale) { ctx ->
            AttentionViews.message(
                ctx, messageLong, receivedWallMs = 0L, onRead = {}, onEmergency = {},
                guide = {}, onUnlock = if (verrouille) ({}) else null, receiptSent = accusePart, listenKey = "m1",
            )
        }
        entierementVisible(racine, AttentionViews.TAG_EMERGENCY, "« Appel d'urgence 112 »")
        // « Écouter » défile avec le texte (le 112 garde sa place) ; jamais écran verrouillé : le texte y est caché.
        val ecouter = racine.findViewWithTag<View>(AttentionViews.TAG_LISTEN)
        if (verrouille) assertNull("pas de lecture à voix haute écran verrouillé", ecouter)
        else assertTrue("« Écouter » est dans la zone qui défile", dansUnDefilement(ecouter))
        // Le 112 est EN TÊTE du bandeau épinglé : si la place manque, ce n'est jamais lui qui est rogné.
        val urgence = racine.findViewWithTag<View>(AttentionViews.TAG_EMERGENCY)
        val bandeau = urgence.parent as ViewGroup
        assertEquals("le 112 est le premier élément du bandeau épinglé", 0, bandeau.indexOfChild(urgence))
        val indication = racine.findViewWithTag<View>(AttentionViews.TAG_READ_HINT)
        if (indication != null) assertTrue("l'indication sous « J'ai lu » défile (elle ne pousse pas le 112)", dansUnDefilement(indication))
        if (!verrouille) {
            entierementVisible(racine, AttentionViews.TAG_READ, "« J'ai lu »")
            val texte = racine.findViewWithTag<TextView>(AttentionViews.TAG_MESSAGE_TEXT)
            assertEquals("le message du parent est affiché en entier (il défile)", messageLong, texte.text.toString())
            assertTrue("le texte du parent défile", dansUnDefilement(texte))
        }
    }

    private fun sonnerie(fontScale: Float) {
        val (_, racine) = monter(fontScale) { ctx -> AttentionViews.ring(ctx, 45_000L, onStop = {}, onEmergency = {}).root }
        entierementVisible(racine, AttentionViews.TAG_EMERGENCY, "« Appel d'urgence 112 » (sonnerie)")
    }

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun messageLongPetitEcranTexte200() = message(2f)

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun messageLongEtroitTexte200() = message(2f)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun messageLongPaysageTexte200() = message(2f)

    /** Taille d'affichage au maximum (moins de dp), paysage, texte à 200 %, indication longue. */
    @Test @Config(qualifiers = "w560dp-h280dp-land")
    fun messageTailleAffichageMaxPaysageTexte200IndicationLongue() = message(2f, accusePart = false)

    @Test @Config(qualifiers = "w280dp-h560dp")
    fun messageTailleAffichageMaxPortraitTexte200IndicationLongue() = message(2f, accusePart = false)

    @Test @Config(qualifiers = "w560dp-h280dp-land")
    fun sonnerieTailleAffichageMaxPaysageTexte200() = sonnerie(2f)

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun messageVerrouillePetitEcranTexte200() = message(2f, verrouille = true)

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun sonneriePetitEcranTexte200() = sonnerie(2f)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun sonneriePaysageTexte200() = sonnerie(2f)

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun indicationHonneteQuandLAccuseNePartPas() {
        val (_, racine) = monter(1f) { ctx ->
            AttentionViews.message(ctx, "À table !", 0L, onRead = {}, onEmergency = {}, receiptSent = false)
        }
        val indication = racine.findViewWithTag<TextView>(AttentionViews.TAG_READ_HINT)
        assertEquals(racine.context.getString(fr.controleparental.child.R.string.attention_message_read_hint_unseen), indication.text.toString())
    }
}
