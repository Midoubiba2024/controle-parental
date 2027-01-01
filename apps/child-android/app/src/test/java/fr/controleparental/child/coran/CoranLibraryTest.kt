package fr.controleparental.child.coran

import java.io.File
import java.security.MessageDigest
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
        CoranLibrary.parse(index, File(assets, "hafs-texte.csv").readLines().asSequence(), File(assets, "sens-siraj.txt").readLines().asSequence())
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
