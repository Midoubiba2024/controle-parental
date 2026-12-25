package fr.controleparental.child.data

import fr.controleparental.child.compliance.RepoFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 38 — Numéros d'urgence et d'aide : même liste et mêmes règles d'écriture que le serveur.
 * La table des écritures vit dans le banc SQL (38_appels_accord_test.sql), qui la vérifie sur
 * les fonctions de la migration 0096 ; elle est relue ici, ligne par ligne. Les deux côtés ne
 * peuvent donc pas s'écarter sans qu'un essai échoue. Numéros FICTIFS (06 39 98 xx xx).
 */
class ProtectedNumbersTest {

    private data class Ligne(val ecriture: String, val forme: String, val protege: Boolean)

    private val tableCommune: List<Ligne> by lazy {
        val bloc = RepoFiles.text("supabase/tests/38_appels_accord_test.sql")
            .substringAfter("-- début de la table commune").substringBefore("-- fin de la table commune")
        val ligne = Regex("""^\s*\('([^']*)', '([^']*)', (true|false)\),?\s*$""")
        val attendues = bloc.lines().filter { it.isNotBlank() }
        attendues.map { l ->
            val (e, f, p) = (ligne.find(l) ?: error("ligne illisible : $l")).destructured
            Ligne(e, f, p.toBoolean())
        }.also { require(it.size > 50) { "table commune trop courte : ${it.size}" } }
    }

    @Test fun memeFormeQueLeServeurPourChaqueEcriture() {
        for (l in tableCommune) assertEquals("« ${l.ecriture} »", l.forme, ProtectedNumbers.normalize(l.ecriture))
    }

    @Test fun memesNumerosProtegesQueLeServeur() {
        for (l in tableCommune) assertEquals("« ${l.ecriture} »", l.protege, ProtectedNumbers.isProtected(l.ecriture))
    }

    @Test fun memeListeFermeeQueLeServeur() {
        val sql = RepoFiles.text("supabase/migrations/0096_l38_appels_numeros.sql")
            .substringAfter("select array[").substringBefore("]::text[]")
        // Une ligne par numéro, suivie d'un commentaire (qui peut contenir une apostrophe).
        val serveur = sql.lines()
            .mapNotNull { Regex("'([^']+)'").find(it.substringBefore("--"))?.groupValues?.get(1) }.toSet()
        assertEquals(20, serveur.size)
        assertEquals(serveur, ProtectedNumbers.LIST)
    }

    @Test fun chaqueNumeroDeLaListeEstReconnuSousToutesSesEcritures() {
        for (n in ProtectedNumbers.LIST) {
            val national = n.removePrefix("+33").let { if (n.startsWith("+33")) "0$it" else it }
            for (e in listOf(n, national, " $national ", "#31#$national", "$national#", "tel:$national", "+33${national.removePrefix("0")}")) {
                assertTrue("« $e »", ProtectedNumbers.isProtected(e))
            }
        }
    }

    @Test fun numeroAbsentVideOuMasqueNaPasDeForme() {
        for (n in listOf(null, "", "   ", "-1", "-2", "-3", " -2 ", "#", "*", "+", "()")) {
            assertNull("« $n »", ProtectedNumbers.normalize(n))
            assertFalse("« $n »", ProtectedNumbers.isProtected(n))
        }
    }

    @Test fun ceQuiEstComposeApresUnePauseNestJamaisGarde() {
        // Un code de répondeur ou de carte bancaire tapé après l'appel.
        assertEquals("+33639980001", ProtectedNumbers.normalize("0639980001,,1234#"))
        assertEquals("+33639980001", ProtectedNumbers.normalize("0639980001;1234\n5678"))
    }
}
