package fr.controleparental.child.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.ui.tabs.CoranPage
import fr.controleparental.child.ui.tabs.PageParagraph
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.ink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Vérification sur les pixels de vraies lignes, indépendamment des coordonnées du masque. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h4800dp-mdpi")
class CoranPlacementTest {
    @get:Rule val compose = createComposeRule()

    @Test fun ecran360() = verifier(360, 1f)
    @Test fun ecran320() = verifier(320, 1f)
    @Test fun grandTexte() = verifier(320, 2f)

    private fun verifier(largeur: Int, zoom: Float) {
        val ui = CoranFixtures.ui()
        val livre = ui.library!!
        val fatiha = CoranPage(livre, 1, 1..1)
        val fatihaFin = CoranPage(livre, 1, 5..7)
        val baqara = CoranPage(livre, 2, 2..4)
        val pages = listOf(fatiha, fatihaFin, baqara)
        val mises = mutableMapOf<CoranPage, TextLayoutResult>()
        lateinit var mesure: TextMeasurer
        val utile = largeur - 32
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(1f, zoom)) {
                    mesure = rememberTextMeasurer()
                    Surface(Modifier.width(utile.dp)) {
                        Column {
                            for (page in pages) {
                                PageParagraph(page, ui, utile.toFloat(), onLayout = { mises[page] = it }) { _, _ -> }
                            }
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
        val fichier = "build/outputs/roborazzi/coran-placement-$largeur-$zoom.png"
        compose.onRoot().captureRoboImage(fichier)
        val image = requireNotNull(BitmapFactory.decodeFile(fichier))
        val encres = Tajwid.entries.map { it.ink(false).toInt() }.toSet()
        for (page in pages) {
            val rendu = mises.getValue(page)
            val zone = compose.onNodeWithTag("coran-paragraphe-" + page.ayas.first().number).fetchSemanticsNode().boundsInRoot
            val reference = mesure.measure(
                page.display(null), style = rendu.layoutInput.style.copy(textAlign = TextAlign.Right),
                constraints = Constraints.fixedWidth(utile),
            )
            assertEquals(reference.size.height, zone.height.toInt())
            val pixels = IntArray(utile * reference.size.height)
            image.getPixels(pixels, 0, utile, zone.left.toInt(), zone.top.toInt(), utile, reference.size.height)
            fun boite(debut: Int, fin: Int): Set<Int> {
                val couleurs = mutableSetOf<Int>()
                for (i in debut until fin) {
                    val r = reference.getBoundingBox(i)
                    for (y in r.top.toInt() until r.bottom.toInt()) {
                        for (x in r.left.toInt().coerceAtLeast(0) until r.right.toInt().coerceAtMost(utile)) {
                            val pixel = pixels[y * utile + x]
                            if (pixel in encres) couleurs += pixel
                        }
                    }
                }
                return couleurs
            }

            // Points de référence lus sur les deux éditions, indépendants du générateur.
            fun lettre(aya: Int, position: Int, fin: Int, attendu: Tajwid) {
                val rang = page.ayas.single { it.number == aya }.start
                val debut = rang + position
                val mot = page.plain.lastIndexOf(' ', debut) + 1
                val finMot = page.plain.indexOf(' ', debut).takeIf { it >= 0 } ?: page.plain.length
                val couleur = attendu.ink(false).toInt()
                assertTrue("mot $aya/$position", couleur in boite(mot, finMot))
                assertTrue("lettre $aya/$position $attendu", couleur in boite(debut, rang + fin))
            }
            if (page == fatiha) {
                lettre(1, 22, 25, Tajwid.MADD_2)
                lettre(1, 35, 36, Tajwid.STOP)
                assertTrue("bism", boite(0, 6).isEmpty())
                assertTrue("noun de Rahman", boite(25, 27).isEmpty())
            } else if (page == fatihaFin) {
                lettre(5, 5, 6, Tajwid.MADD_2)
                lettre(5, 25, 26, Tajwid.MADD_2)
                lettre(7, 14, 15, Tajwid.MADD_2)
                lettre(7, 56, 57, Tajwid.MADD_2)
                // Chute devant ٱ dans ٱهۡدِنَا ٱلصِّرَٰطَ : ا de ٱهۡدِنَا non coloré.
                val aya6 = page.ayas.single { it.number == 6 }.start
                assertTrue("ihdina chute devant wasl", boite(aya6 + 7, aya6 + 8).isEmpty())
            } else {
                lettre(2, 13, 16, Tajwid.MADD_2)
                lettre(3, 40, 41, Tajwid.MADD_2)
                lettre(3, 43, 44, Tajwid.MADD_2)
                lettre(3, 54, 56, Tajwid.MADD_2)
                lettre(3, 63, 66, Tajwid.GHUNNA)
                lettre(3, 72, 74, Tajwid.QALQALA)
                lettre(3, 84, 87, Tajwid.IKHFA)
                lettre(4, 69, 71, Tajwid.QALQALA)
                assertTrue("rayba", boite(23, 30).isEmpty())
            }

            // Aucune encre pleine hors des boîtes prévues, même après un retour à la ligne.
            val permis = mutableMapOf<Int, MutableSet<Int>>()
            for (plage in page.activeRules(ui.naturalMadd)) {
                val masque = permis.getOrPut(plage.rule.ink(false).toInt()) { mutableSetOf() }
                for (i in plage.start until plage.end) {
                    if (page.plain[i].isWhitespace()) continue
                    val r = reference.getBoundingBox(i)
                    for (y in r.top.toInt() until r.bottom.toInt()) for (x in r.left.toInt() until r.right.toInt()) {
                        masque += y * utile + x
                    }
                }
            }
            for ((i, couleur) in pixels.withIndex()) if (couleur in encres) {
                assertTrue("encre $couleur en ${i % utile},${i / utile}", permis[couleur]?.contains(i) == true)
            }
        }
        image.recycle()
    }
}
