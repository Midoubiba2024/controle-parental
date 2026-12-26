package fr.controleparental.child.filter

import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Listes de sites embarquées (listes-sites/generer.mjs → resources/listes-sites). */
class DomainPrintsTest {

    private fun file(magic: String, count: Int, vararg prints: Long, extra: Int = 0): ByteArray {
        val out = ByteArrayOutputStream()
        DataOutputStream(out).apply {
            writeBytes(magic); writeInt(count)
            prints.forEach { writeLong(it) }
            repeat(extra) { writeByte(0) }
        }
        return out.toByteArray()
    }

    private fun fails(bytes: ByteArray) = runCatching { DomainPrints.read(bytes.inputStream()) }.isFailure

    @Test
    fun printIsTheOneTheGeneratorWrites() {
        // Valeurs de référence publiées pour FNV-1a 64 bits.
        assertEquals(-0x340d631b7bdddcdbL, DomainPrints.print(""))
        assertEquals(0xaf63dc4c8601ec8cUL.toLong(), DomainPrints.print("a"))
        assertEquals(0x85944171f73967e8UL.toLong(), DomainPrints.print("foobar"))
    }

    @Test
    fun aSetOfPrintsCoversSubdomainsLikeAPlainOne() {
        val sorted = listOf("exemple.fr", "autre.org").map { DomainPrints.print(it) }.sorted().toLongArray()
        val s = DomainSet.of(DomainPrints.read(file("LDS1", 2, *sorted).inputStream()))
        assertEquals(2, s.size)
        assertEquals("exemple.fr", s.match("a.b.exemple.fr"))
        assertTrue(s.matches("autre.org"))
        assertFalse(s.matches("monexemple.fr"))
        assertFalse(s.matches("fr"))
    }

    @Test
    fun aDamagedFileIsRefusedNotHalfRead() {
        assertFalse(fails(file("LDS1", 2, 1, 2)))
        assertTrue("autre format", fails(file("XXXX", 1, 1)))
        assertTrue("tronqué", fails(file("LDS1", 3, 1, 2)))
        assertTrue("données en trop", fails(file("LDS1", 1, 1, extra = 1)))
        assertTrue("non trié", fails(file("LDS1", 2, 2, 1)))
        assertTrue("taille absurde", fails(file("LDS1", -1)))
        assertNull("liste absente : jamais fatal", DomainPrints.embedded("categorie-inconnue"))
    }

    @Test
    fun embeddedListsAreRealListsAndHoldEveryHandKeptSite() {
        assertTrue("adult", DomainPrints.embedded("adult")!!.size > 40_000)
        assertTrue("gambling", DomainPrints.embedded("gambling")!!.size > 4_000)
        // Un ajout dans base/ sans relancer le générateur serait sans effet : il échoue ici.
        val base = listOf(File("../listes-sites/base"), File("listes-sites/base"), File("apps/child-android/listes-sites/base")).first { it.isDirectory }
        for (category in DomainLists.ALL_CATEGORIES) {
            val list = DomainSet.of(DomainPrints.embedded(category)!!)
            val kept = DomainListParser.domains(File(base, "$category.txt").readLines().asSequence()).toList()
            assertTrue("$category : liste tenue à la main vide", kept.isNotEmpty())
            for (d in kept) assertTrue("$category : $d absent, relancer listes-sites/generer.mjs", list.matches(d))
        }
    }

    @Test
    fun lookingUpANameStaysCheap() {
        val adult = DomainSet.of(DomainPrints.embedded("adult")!!)
        val start = System.nanoTime()
        repeat(100_000) { adult.matches("a$it.b.c.exemple-$it.fr") }
        val ms = (System.nanoTime() - start) / 1_000_000
        assertTrue("100 000 recherches en $ms ms", ms < 5_000)
    }
}
