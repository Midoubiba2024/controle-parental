package fr.controleparental.child.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Paint
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.R
import fr.controleparental.child.ui.tabs.CoranActions
import fr.controleparental.child.ui.tabs.CoranTab
import fr.controleparental.child.ui.tabs.CoranUi
import fr.controleparental.child.ui.tabs.ayaMark
import fr.controleparental.child.ui.theme.ChildTheme
import java.io.File
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Le numéro de l'aya se juge sur l'IMAGE : la chaîne « ١٣ » était juste alors que l'écran
 * dessinait « ٣١ » (HarfBuzz antérieur à 2.8.2, comme celui du rendu de Robolectric).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h740dp-xhdpi")
class CoranNumerosTest {

    @get:Rule
    val compose = createComposeRule()

    private val contexte = ApplicationProvider.getApplicationContext<Context>()
    private var ui by mutableStateOf<CoranUi?>(null)

    /** Sourate et aya qui portent chacun des numéros vérifiés. */
    private val numeros = listOf(1 to 7, 67 to 13, 2 to 31, 2 to 100, 2 to 286)

    @Test
    fun `numéro de l'aya - dessiné dans le bon ordre, 13 n'est pas 31 et 286 n'est pas 682`() {
        val depart = CoranFixtures.ui()
        ui = depart
        compose.setContent { ChildTheme { CoranTab(ui!!, CoranActions.NONE) } }
        val planche = mutableListOf<Bitmap>()
        val erreurs = mutableListOf<String>()

        for ((sourate, aya) in numeros) {
            ui = depart.copy(open = null)
            compose.waitForIdle()
            ui = depart.copy(open = sourate, selection = aya..aya)
            compose.waitForIdle()

            val mises = mutableListOf<TextLayoutResult>()
            compose.onNodeWithTag("coran-aya-$aya").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
            val page = mises.single()
            val image = ImageBitmap(page.size.width, page.size.height)
            page.multiParagraph.paint(Canvas(image), color = Color.Black)
            val rendu = image.asAndroidBitmap()

            // Plusieurs ayas partagent le même paragraphe : on vise le numéro de celle-ci, sans ses signes invisibles.
            val texte = page.layoutInput.text.text
            val repere = ayaMark(aya)
            val debut = texte.indexOf(repere) + 1
            assertTrue("le numéro $aya n'est pas dans la page", debut > 0)
            val fin = debut + repere.length - 2
            val place = page.getPathForRange(debut, fin).getBounds()
            val ligne = page.getLineForOffset(debut)
            val haut = floor(page.getLineTop(ligne)).toInt()
            val bas = ceil(page.getLineBottom(ligne)).toInt().coerceAtMost(rendu.height)
            val gauche = floor(place.left).toInt().coerceAtLeast(0)
            val droite = ceil(place.right).toInt().coerceAtMost(rendu.width)
            val dessine = encre(Bitmap.createBitmap(rendu, gauche, haut, droite - gauche, bas - haut))
            planche += Bitmap.createBitmap(rendu, 0, haut, rendu.width, bas - haut)

            val taille = with(page.layoutInput.density) { page.layoutInput.style.fontSize.toPx() }
            val chiffres = texte.substring(debut, fin)
            val juste = ecart(dessine, reference(chiffres, taille))
            println("Numéro $aya : écart $juste avec le numéro attendu")
            if (juste > SEUIL) erreurs += "$aya : le dessin s'éloigne du numéro attendu (écart $juste)"
            if (chiffres.reversed() != chiffres) {
                val envers = ecart(dessine, reference(chiffres.reversed(), taille))
                if (juste >= envers) erreurs += "$aya : dessiné à l'envers (écart $juste à l'endroit, $envers à l'envers)"
            }
        }

        enregistrer(planche)
        assertTrue(erreurs.joinToString("\n"), erreurs.isEmpty())
    }

    /**
     * Le numéro dessiné seul, le sens de droite à gauche étant imposé à Android : la police reçoit
     * alors les chiffres dans leur ordre de lecture, quelle que soit la version de HarfBuzz.
     */
    private fun reference(chiffres: String, taille: Float): Bitmap {
        val pinceau = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = contexte.resources.getFont(R.font.coran_hafs)
            textSize = taille
            textLocale = Locale("ar")
        }
        val image = Bitmap.createBitmap((taille * 6).toInt(), (taille * 4).toInt(), Bitmap.Config.ARGB_8888)
        android.graphics.Canvas(image).drawTextRun(
            chiffres, 0, chiffres.length, 0, chiffres.length, taille, taille * 2.5f, true, pinceau,
        )
        return encre(image)
    }

    /** L'image rognée au plus juste autour de ce qui est dessiné (fond transparent). */
    private fun encre(image: Bitmap): Bitmap {
        var gauche = image.width
        var droite = -1
        var haut = image.height
        var bas = -1
        for (y in 0 until image.height) for (x in 0 until image.width) {
            if (image.getPixel(x, y) ushr 24 > 96) {
                gauche = minOf(gauche, x)
                droite = maxOf(droite, x)
                haut = minOf(haut, y)
                bas = maxOf(bas, y)
            }
        }
        assertTrue("rien n'est dessiné", droite >= 0)
        return Bitmap.createBitmap(image, gauche, haut, droite - gauche + 1, bas - haut + 1)
    }

    /**
     * Part de l'encre sans aucune encre à moins d'un pixel dans l'autre dessin : 0 pour le même numéro.
     * Android lisse les bords selon l'encre (noire ici, colorée dans la page) : les traits y gagnent ou
     * perdent un bord, jamais plus. Mesuré : 0,000 pour le même numéro, 0,093 entre 13 et 31.
     */
    private fun ecart(a: Bitmap, b: Bitmap): Double {
        if (abs(a.width - b.width) > 2 || abs(a.height - b.height) > 2) return 1.0
        var isoles = 0
        var dessines = 0
        for (y in 0 until maxOf(a.height, b.height)) for (x in 0 until maxOf(a.width, b.width)) {
            val dansA = encreEn(a, x, y)
            val dansB = encreEn(b, x, y)
            if (dansA || dansB) dessines++
            if (dansA && !encrePres(b, x, y) || dansB && !encrePres(a, x, y)) isoles++
        }
        return isoles.toDouble() / dessines
    }

    private fun encreEn(image: Bitmap, x: Int, y: Int): Boolean =
        x in 0 until image.width && y in 0 until image.height && image.getPixel(x, y) ushr 24 > 96

    private fun encrePres(image: Bitmap, x: Int, y: Int): Boolean =
        (-1..1).any { dy -> (-1..1).any { dx -> encreEn(image, x + dx, y + dy) } }

    /** Capture de relecture : la dernière ligne des ayas 7, 13, 31, 100 et 286. */
    private fun enregistrer(lignes: List<Bitmap>) {
        val planche = Bitmap.createBitmap(lignes.maxOf { it.width }, lignes.sumOf { it.height }, Bitmap.Config.ARGB_8888)
        val toile = android.graphics.Canvas(planche)
        toile.drawColor(android.graphics.Color.WHITE)
        var haut = 0f
        for (ligne in lignes) {
            toile.drawBitmap(ligne, 0f, haut, null)
            haut += ligne.height
        }
        val fichier = File("build/outputs/roborazzi/coran-numeros.png")
        fichier.parentFile?.mkdirs()
        fichier.outputStream().use { planche.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private companion object {
        /** Trois fois moins que l'écart entre 13 et 31. */
        const val SEUIL = 0.03
    }
}
