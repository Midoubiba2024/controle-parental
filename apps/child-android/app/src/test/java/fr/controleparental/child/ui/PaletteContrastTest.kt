package fr.controleparental.child.ui

import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.theme.HomeSky
import fr.controleparental.child.ui.theme.Look
import fr.controleparental.child.ui.theme.Palette
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** LOT 16 — Charte : contraste AA (4,5:1) de chaque couple texte / fond, en clair et en sombre. */
class PaletteContrastTest {

    @Test fun clairAA() = verifier("clair", Palette.Clair)

    @Test fun sombreAA() = verifier("sombre", Palette.Sombre)

    @Test fun toutesLesAmbiancesEtTousLesProfils() {
        for (look in Look.entries) for (dark in listOf(false, true)) for (profile in AgeProfile.entries) {
            val p = look.palette(dark, profile.simpleHome)
            verifier("$look sombre=$dark profil=$profile", p)
            assertTrue("Aide en route, $look sombre=$dark profil=$profile",
                Palette.contrast(p.surSucces, p.succes) >= 4.5 && p.succes ushr 24 == 255L)
            for (sky in HomeSky.entries) {
                val top = sky.top(dark)
                val logo = if (sky.evening || dark) Palette.Sombre.encre else Palette.Clair.marque
                for (ink in listOf(sky.ink(dark), logo)) {
                    assertTrue("$look $profile $sky sombre=$dark : texte sur le ciel", Palette.contrast(ink, top) >= 4.5)
                }
            }
            val reference = if (dark) Palette.Sombre else Palette.Clair
            if (look == Look.AMANA) assertEquals(reference, p)
            assertEquals(reference.sos, p.sos)
            assertEquals(reference.surSos, p.surSos)
            assertEquals(reference.sosTexte, p.sosTexte)
            if (profile != AgeProfile.YOUNG_CHILD) assertEquals(look.palette(dark, false), p)
        }
    }

    private fun verifier(nom: String, p: Palette) {
        for ((texte, fond) in p.textPairs()) {
            val r = Palette.contrast(texte, fond)
            assertTrue(
                "Thème $nom : contraste %.2f:1 < 4,5:1 pour #%06X sur #%06X".format(r, texte and 0xFFFFFFL, fond and 0xFFFFFFL),
                r >= 4.5,
            )
        }
    }

    /** Les couleurs des vues classiques (écran de pause) sont celles de la charte. */
    @Test fun couleursXmlIdentiquesALaCharte() {
        fun couleurs(dossier: String): Map<String, Long> {
            val f = listOf("src/main/res/$dossier/colors.xml", "app/src/main/res/$dossier/colors.xml").map(::File).first { it.isFile }
            return Regex("""<color name="([a-z_]+)">#([0-9A-Fa-f]{6})</color>""").findAll(f.readText())
                .associate { it.groupValues[1] to (0xFF000000L or it.groupValues[2].toLong(16)) }
        }
        for ((dossier, p) in listOf("values" to Palette.Clair, "values-night" to Palette.Sombre)) {
            val c = couleurs(dossier)
            val attendu = mapOf(
                "charte_bordure" to p.bordure, "ic_launcher_background" to p.fond,
                "charte_fond" to p.fond, "charte_carte" to p.carte, "charte_encre" to p.encre,
                "charte_secondaire" to p.secondaire, "charte_marque" to p.marque, "charte_sur_marque" to p.surMarque,
                "charte_sarcelle" to p.sarcelle, "charte_sur_sarcelle" to p.surSarcelle,
                "charte_sos" to p.sos, "charte_sos_texte" to p.sosTexte,
            )
            for ((nom, valeur) in attendu) {
                assertTrue("$dossier/colors.xml : $nom = ${c[nom]?.toString(16)} au lieu de ${valeur.toString(16)}", c[nom] == valeur)
            }
            assertTrue("$dossier : signature du logo", Palette.contrast(c.getValue("amana_encre"), p.fond) >= 4.5)
            // Couples de l'écran de pause (vues classiques).
            for ((t, f) in listOf("charte_encre" to "charte_fond", "charte_secondaire" to "charte_fond",
                "charte_sur_marque" to "charte_marque", "charte_sur_sarcelle" to "charte_sarcelle",
                "charte_sos_texte" to "charte_carte", "charte_encre" to "charte_carte")) {
                assertTrue("$dossier : $t sur $f", Palette.contrast(c.getValue(t), c.getValue(f)) >= 4.5)
            }
        }
    }
}
