package fr.controleparental.child.coran

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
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
        assertEquals("16f9156d8618e42d27dc0b57b96483c5e895b66deba6613ef3751d1ff7ecef1a", empreinte("SHA-256", reperes))
        assertEquals(listOf("Al-Fatiha", "Al-Baqara", "An-Nisa"), listOf(1, 2, 4).map { index.sura(it).phonetic })
        assertTrue(index.suras.all { it.phonetic.matches(Regex("[a-zA-Z '-]+")) })
        var rang = 0
        var sansRegleSource = 0
        var sansAucuneCouleur = 0
        val rules = mutableSetOf<Tajwid>()
        val pages = mutableSetOf<Int>()
        for (s in index.suras) for (portion in coran.pages(s)) {
            val page = CoranPage(coran, s.number, portion)
            val affiche = page.display(SolidColor(Color.Blue))
            assertEquals(affiche.text, page.display(null).text)
            assertEquals(page.noCalt.size + 1, affiche.spanStyles.size)
            for (regle in page.activeRules(includeNaturalMadd = true)) {
                assertTrue(regle.start >= 0 && regle.end <= affiche.length && regle.start < regle.end)
            }
            for (aya in page.ayas) {
                val ref = AyaRef(s.number, aya.number)
                assertEquals(rang, index.position(ref))
                val original = lignes[rang++].split('"')[7]
                assertArrayEquals(ref.toString(), original.toByteArray(), affiche.text.substring(aya.start, aya.textEnd).toByteArray())
                val mots = page.words(aya)
                assertTrue(mots.isNotEmpty())
                assertEquals(original.filterNot { it.isWhitespace() || it in "۞۩" },
                    mots.joinToString("") { affiche.text.substring(it) })
                val marques = coran.marks(ref)
                rules += marques.spans.map { it.rule }
                if (marques.spans.isEmpty()) {
                    sansRegleSource++
                    if (marques.naturalMadd.isEmpty()) sansAucuneCouleur++
                }
                pages += marques.page
            }
        }
        assertEquals(18, rules.size)
        assertEquals(Tajwid.entries.toSet(), rules)
        assertEquals(6236, rang)
        assertEquals(63, sansRegleSource)
        assertEquals(17, sansAucuneCouleur)
        assertEquals((1..604).toList(), pages.toList())
    }

    @Test
    fun maddNaturelEstUneCoucheSepareeAvecSesExceptions() {
        // Exemples clés : إِيَّاكَ (1:5), ٱلَّذِينَ et ٱلۡمَغۡضُوبِ (1:7), يُقِيمُونَ (2:3).
        assertEquals(listOf(5 to 6, 25 to 26), coran.marks(AyaRef(1, 5)).naturalMadd.map { it.start to it.end })
        assertEquals(listOf(14 to 15, 56 to 57), coran.marks(AyaRef(1, 7)).naturalMadd.map { it.start to it.end })
        assertEquals(listOf(6 to 7, 18 to 19, 40 to 41, 43 to 44, 66 to 67), coran.marks(AyaRef(2, 3)).naturalMadd.map { it.start to it.end })
        // Chute devant ٱ (1:6 ٱهۡدِنَا ٱلصِّرَٰطَ) et ا du tanwin (112:4 كُفُوًا).
        assertTrue(coran.marks(AyaRef(1, 6)).naturalMadd.isEmpty())
        assertTrue(coran.marks(AyaRef(112, 4)).naturalMadd.isEmpty())
        // اْ après و du pluriel exclu (2:6 كَفَرُواْ : و retenu, اْ exclu).
        val baqara6 = coran.text(AyaRef(2, 6))
        val kafarou = baqara6.indexOf("كَفَرُواْ")
        val nat6 = coran.marks(AyaRef(2, 6)).naturalMadd
        assertTrue(nat6.any { it.start in kafarou until (kafarou + "كَفَرُواْ".length) && baqara6[it.start] == 'و' })
        assertTrue(nat6.none { it.start in kafarou until (kafarou + "كَفَرُواْ".length) && baqara6[it.start] == 'ا' })
        // أَنَا۠ (2:258), tanwin d'iqlab أَبَدَۢا (2:95), arrêt obligatoire يَسۡمَعُونَۘ (6:36) exclus.
        fun aucunDans(ref: AyaRef, mot: String) {
            val texte = coran.text(ref)
            val debut = texte.indexOf(mot)
            assertTrue("mot absent : $mot", debut >= 0)
            assertTrue(coran.marks(ref).naturalMadd.none { it.start in debut until (debut + mot.length) })
        }
        aucunDans(AyaRef(2, 258), "أَنَا۠")
        aucunDans(AyaRef(2, 95), "أَبَدَۢا")
        aucunDans(AyaRef(6, 36), "يَسۡمَعُونَۘ")
        // Zéro chevauchement avec la couche source sur tout le Coran.
        var totalNaturel = 0
        for (s in index.suras) for (a in 1..s.ayas) {
            val m = coran.marks(AyaRef(s.number, a))
            totalNaturel += m.naturalMadd.size
            for (n in m.naturalMadd) {
                assertEquals(Tajwid.MADD_2, n.rule)
                assertTrue(m.spans.none { maxOf(n.start, it.start) < minOf(n.end, it.end) })
            }
        }
        assertEquals(27016, totalNaturel)
    }

    @Test
    fun couleursPartiellesSurLesAyasIncertainesEtControleDes32NonAlignees() {
        // Désaccords partiels : seules les règles où les deux sources concordent mot à mot sont colorées.
        assertEquals(listOf(Tajwid.IQLAB, Tajwid.IKHFA, Tajwid.STOP), coran.marks(AyaRef(2, 18)).spans.map { it.rule })
        assertEquals(listOf(Tajwid.MADD_2), coran.marks(AyaRef(78, 22)).spans.map { it.rule })
        assertEquals(10, coran.marks(AyaRef(32, 3)).spans.size)

        // Alignements partiels : mots alignés colorés (ex. 96:19 : وَٱقۡتَرِب coloré, وَٱسۡجُدۡۤ omis).
        assertEquals(listOf(Tajwid.WASL, Tajwid.QALQALA, Tajwid.QALQALA), coran.marks(AyaRef(96, 19)).spans.map { it.rule })
        val alaq19 = coran.text(AyaRef(96, 19))
        val sajdahWord = alaq19.indexOf("وَٱسۡجُدۡۤ")
        assertTrue(sajdahWord >= 0)
        assertTrue(coran.marks(AyaRef(96, 19)).spans.none { it.start in sajdahWord until (sajdahWord + "وَٱسۡجُدۡۤ".length) })

        // Les 32 ayas à alignement global refusé (non recoupées intégralement avec cpfair pour N) :
        // leur nombre est fixé et aucun repère N n'y tombe sur une lettre portant un signe hors pause.
        val alignementPartiel32 = listOf(
            AyaRef(2, 72), AyaRef(2, 181), AyaRef(7, 206), AyaRef(8, 6), AyaRef(12, 11), AyaRef(12, 39),
            AyaRef(12, 41), AyaRef(13, 15), AyaRef(13, 37), AyaRef(15, 7), AyaRef(16, 49), AyaRef(17, 7),
            AyaRef(17, 107), AyaRef(18, 1), AyaRef(19, 58), AyaRef(22, 18), AyaRef(22, 77), AyaRef(25, 60),
            AyaRef(27, 20), AyaRef(27, 25), AyaRef(32, 15), AyaRef(36, 22), AyaRef(36, 52), AyaRef(38, 24),
            AyaRef(41, 37), AyaRef(52, 37), AyaRef(53, 62), AyaRef(69, 28), AyaRef(75, 27), AyaRef(83, 14),
            AyaRef(84, 21), AyaRef(96, 19),
        )
        assertEquals(32, alignementPartiel32.size)
        val pauses = setOf('\u06D6', '\u06D7', '\u06D8', '\u06DA', '\u06DB')
        for (ref in alignementPartiel32) {
            val texte = coran.text(ref)
            val marques = coran.marks(ref)
            assertTrue("règles en accord attendues pour $ref", marques.spans.isNotEmpty())
            for (n in marques.naturalMadd) {
                assertTrue("$ref lettre ${texte[n.start]}", texte[n.start] in "اوي")
                for (i in (n.start + 1) until n.end) {
                    assertTrue("$ref signe inattendu U+%04X".format(texte[i].code), texte[i] in pauses)
                }
            }
        }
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
