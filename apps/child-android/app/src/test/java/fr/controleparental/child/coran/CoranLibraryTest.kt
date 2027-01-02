package fr.controleparental.child.coran

import fr.controleparental.child.ui.tabs.CoranPage
import fr.controleparental.child.ui.theme.Look
import fr.controleparental.child.ui.theme.Palette
import fr.controleparental.child.ui.theme.ink
import java.io.File
import java.security.MessageDigest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Le texte du Coran livré : complet, à sa place, et identique au fichier officiel, à l'octet près. */
class CoranLibraryTest {

    @get:Rule
    val dossier = TemporaryFolder()

    private val assets = File("src/main/assets/coran")
    private val index = SuraIndex.parse(File(assets, "sourates.txt").readLines().asSequence())
    private val coran by lazy {
        CoranLibrary.parse(index, File(assets, "hafs-texte.csv").readLines().asSequence(), File(assets, "sens-siraj.txt").readLines().asSequence(),
            File(assets, "hafs-reperes.txt").readLines().asSequence())
    }

    private fun empreinte(algorithme: String, octets: ByteArray) =
        MessageDigest.getInstance(algorithme).digest(octets).joinToString("") { "%02x".format(it) }

    @Test
    fun `texte et police officiels - aucun octet changé`() {
        // Valeurs affichées par outils/coran/preparer.py, qui compare aussi le texte à celui de Tanzil.
        assertEquals("b8a49f903ade78a444c918d584f26ca184b5446720419a1d80b71a29573b3310", empreinte("SHA-256", File(assets, "hafs-texte.csv").readBytes()))
        assertEquals("27a0727ef2f644da13b5b254befb85a7f3539d095a94caaceea2079cf5d7be5a", empreinte("SHA-256", File("src/main/res/font/coran_hafs.ttf").readBytes()))
    }

    @Test
    fun `114 sourates, 6236 ayas, chacune à sa place`() {
        assertEquals(114, index.suras.size)
        assertEquals((1..114).toList(), index.suras.map { it.number })
        assertEquals(6236, index.ayaCount)
        assertEquals(0, index.position(AyaRef(1, 1)))
        assertEquals(6235, index.position(AyaRef(114, 6)))
        assertEquals(286, index.sura(2).ayas)
        assertTrue(coran.text(AyaRef(1, 1)) == coran.basmala)
        assertTrue("aucune aya vide", index.suras.all { s -> (1..s.ayas).all { coran.text(AyaRef(s.number, it)).isNotBlank() } })
        // La basmala n'est pas répétée dans la première aya : l'écran l'écrit au-dessus.
        assertTrue(index.suras.filter { it.showsBasmala }.none { coran.text(AyaRef(it.number, 1)).startsWith(coran.basmala) })
        assertEquals(listOf(1, 9), index.suras.filterNot { it.showsBasmala }.map { it.number })
    }

    @Test
    fun `une aya manquante ou déplacée - texte refusé`() {
        val lignes = File(assets, "hafs-texte.csv").readLines()
        for (abime in listOf(lignes.dropLast(1), lignes.take(5) + lignes.drop(6))) {
            try {
                CoranLibrary.parse(index, abime.asSequence(), emptySequence())
                fail("un texte incomplet a été accepté")
            } catch (_: IllegalArgumentException) {
            } catch (_: IllegalStateException) {
            }
        }
    }

    @Test
    fun `sens des mots - présent quand le livre l'explique, vide sinon`() {
        assertEquals(3, coran.meanings(AyaRef(1, 1)).size)
        assertTrue(coran.meanings(AyaRef(1, 1)).all { it.word.isNotBlank() && it.meaning.isNotBlank() })
        assertEquals(emptyList<WordMeaning>(), coran.meanings(AyaRef(1, 3)))
    }

    @Test
    fun chaqueAyaDuParagrapheAfficheConserveTousLesOctetsDuCsv() {
        val lignes = File(assets, "hafs-texte.csv").readLines().drop(1)
        val reperes = File(assets, "hafs-reperes.txt").readBytes()
        assertEquals("ef885cfda90d46aa8e891f9c405b1d295a6941ffeeb31d6f8be0cab533c61a94", empreinte("SHA-256", reperes))
        assertEquals(listOf("Al-Fatiha", "Al-Baqara", "An-Nisa"), listOf(1, 2, 4).map { index.sura(it).phonetic })
        assertTrue(index.suras.all { it.phonetic.matches(Regex("[a-zA-Z '-]+")) })
        var rang = 0
        var sansCouleur = 0
        val pages = mutableSetOf<Int>()
        for (s in index.suras) for (portion in coran.pages(s)) {
            val page = CoranPage(coran, s.number, portion)
            val affiche = page.display(dark = false)
            assertEquals(affiche.text, page.display(dark = true).text)
            assertEquals(page.rules.size, affiche.spanStyles.size)
            for ((regle, plage) in page.rules.zip(affiche.spanStyles)) {
                assertEquals(regle.start, plage.start)
                assertEquals(regle.end, plage.end)
                assertEquals(androidx.compose.ui.graphics.Color(regle.rule.ink(false)), plage.item.color)
            }
            for (aya in page.ayas) {
                val ref = AyaRef(s.number, aya.number)
                assertEquals(rang, index.position(ref))
                val original = lignes[rang++].split('"')[7]
                assertArrayEquals(ref.toString(), original.toByteArray(), affiche.text.substring(aya.start, aya.textEnd).toByteArray())
                val marques = coran.marks(ref)
                if (marques.spans.isEmpty()) sansCouleur++
                pages += marques.page
            }
        }
        assertEquals(6236, rang)
        assertEquals(283, sansCouleur)
        assertEquals((1..604).toList(), pages.toList())
    }

    @Test
    fun tajwidLisibleMemeSurUneAyaChoisieOuRecitee() {
        for (look in Look.entries) for (sombre in listOf(false, true)) for (jeune in listOf(false, true)) {
            val p = look.palette(sombre, jeune)
            for (fond in listOf(p.fond, p.carte, p.sarcelleDoux, p.attentionFond)) {
                for (regle in Tajwid.entries) {
                    assertTrue("$look $regle $fond", Palette.contrast(regle.ink(sombre), fond) >= 4.5)
                }
            }
        }
    }

    // --- Sons du récitateur ------------------------------------------------------------------

    private val petitIndex = SuraIndex(listOf(Sura(1, 2, "", "", true)))
    private val son = "récitation".toByteArray()
    private fun md5(octets: ByteArray) = MessageDigest.getInstance("MD5").digest(octets)

    @Test
    fun `empreintes des sons - une par aya`() {
        RecitationStore(dossier.root, index, File(assets, "husary-64.md5").readBytes()) { null }
        assertEquals("002255", AyaRef(2, 255).audioName)
    }

    @Test
    fun `son exact - gardé, puis relu sans Internet`() {
        val demandes = mutableListOf<String>()
        val sons = RecitationStore(File(dossier.root, "sons"), petitIndex, md5(son) + md5(son)) { demandes += it; son }
        assertTrue(sons.obtain(AyaRef(1, 2))!!.readBytes().contentEquals(son))
        sons.obtain(AyaRef(1, 2))
        assertEquals(listOf("001002"), demandes)
        assertEquals(son.size.toLong(), sons.storedBytes())
        sons.clear()
        assertEquals(0L, sons.storedBytes())
    }

    @Test
    fun `son coupé ou changé en route - jamais joué, jamais gardé`() {
        val sons = RecitationStore(File(dossier.root, "sons"), petitIndex, md5(son) + md5(son)) { son.copyOf(4) }
        assertNull(sons.obtain(AyaRef(1, 1)))
        assertEquals(0L, sons.storedBytes())
    }

    @Test
    fun `sans réseau - aucun son, sans erreur`() {
        assertNull(RecitationStore(dossier.root, petitIndex, md5(son) + md5(son)) { null }.obtain(AyaRef(1, 1)))
    }

    @Test
    fun `pause pour répéter - un peu plus longue que l'aya, jamais sans qu'on la demande`() {
        val plan = ListeningPlan(1, 1..7, repeat = true)
        assertEquals(13_000L, plan.pauseMs(10_000))
        assertEquals("une aya très courte laisse le temps de répondre", 2_500L, plan.pauseMs(500))
        assertEquals("une aya très longue ne fait pas attendre sans fin", 45_000L, plan.pauseMs(120_000))
        assertEquals(0L, plan.copy(repeat = false).pauseMs(10_000))
    }
}
