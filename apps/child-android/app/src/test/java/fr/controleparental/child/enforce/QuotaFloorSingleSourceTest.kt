package fr.controleparental.child.enforce

import fr.controleparental.child.data.CollectionWindows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 13d (T8) — UN SEUL plancher pour le temps compté dans les limites.
 *
 * Le LOT 13a (pump() / rebuild() d'EnforcementManager) et le LOT 13d
 * (CollectionWindows) calculaient chacun « depuis quand compter aujourd'hui »
 * (l'appairage, ou minuit si l'horloge est en retard sur lui). Deux calculs
 * finissent par diverger : un temps de jeu perdu ou compté deux fois. Ce test
 * prouve qu'il n'en reste qu'un, et qu'il ne perd jamais l'usage du jour.
 */
class QuotaFloorSingleSourceTest {

    private val H = 3_600_000L
    private val DAY = 24 * H
    private val D0 = 1_800_000_000_000L   // un minuit (valeur arbitraire)

    // --- 1. Plus de second calcul ----------------------------------------------------

    @Test fun usageClockNoLongerHasItsOwnFloor() {
        val names = UsageClock::class.java.declaredMethods.map { it.name }.toSet()
        assertTrue("UsageClock ne doit plus définir floor / countFrom : $names",
            names.none { it == "floor" || it == "countFrom" })
    }

    private fun source(relative: String): String {
        val f = listOf("src/main/java", "app/src/main/java")
            .map { File(it, "fr/controleparental/child/$relative") }
            .firstOrNull { it.isFile } ?: error("$relative introuvable depuis ${File(".").absolutePath}")
        return f.readText()
    }

    /** Corps de `fun name(` (accolades équilibrées), sans les commentaires de ligne. */
    private fun body(src: String, name: String): String {
        val start = Regex("""fun $name\(""").find(src)?.range?.first ?: error("fun $name( introuvable")
        val open = src.indexOf('{', start)
        var depth = 0
        for (i in open until src.length) {
            when (src[i]) {
                '{' -> depth++
                '}' -> if (--depth == 0) return src.substring(open, i + 1).lines()
                    .joinToString("\n") { it.substringBefore("//") }
            }
        }
        error("corps de $name non fermé")
    }

    @Test fun pumpAndRebuildUseTheSingleFloor() {
        val em = source("enforce/EnforcementManager.kt")
        for (fn in listOf("pump", "rebuild")) {
            val b = body(em, fn)
            assertTrue("$fn() doit appeler CollectionWindows.quotaCountFrom", "CollectionWindows.quotaCountFrom(" in b)
        }
        assertTrue("rebuild() borne sa relecture par CollectionWindows.quotaFloor",
            "CollectionWindows.quotaFloor(" in body(em, "rebuild"))
        // Aucune autre borne « maison » sur l'appairage dans le moteur de blocage.
        val stray = em.lines().map { it.substringBefore("//").trim() }
            .filter { it.isNotEmpty() && !it.startsWith("*") && !it.startsWith("/*") }
            .filter { "enrolledAt" in it }
            .filterNot { "CollectionWindows.quota" in it || it == "val enrolledAt = store.enrolledAt" }
        assertEquals("bornes sur l'appairage hors CollectionWindows", emptyList<String>(), stray)
    }

    @Test fun theFloorRuleIsWrittenOnlyInCollectionWindows() {
        val root = listOf("src/main/java", "app/src/main/java").map(::File).first { it.isDirectory }
        val rule = Regex("""now\s*<\s*enrolledAt""")
        val hits = root.walkTopDown().filter { it.isFile && it.extension == "kt" }
            .filter { f -> f.readLines().any { l -> rule.containsMatchIn(l.substringBefore("//")) && !l.trim().startsWith("*") } }
            .map { it.name }.toList()
        assertEquals(listOf("CollectionWindows.kt"), hits)
    }

    // --- 2. Le plancher unique ne perd jamais l'usage du jour ------------------------

    @Test fun countWindowIsNeverInTheFutureWhateverTheClock() {
        val enrolledAts = listOf(0L, D0 - 3 * DAY, D0 + 9 * H, D0 + 23 * H)
        // Horloge normale, reculée de quelques heures ou de plusieurs jours, avancée.
        val nows = listOf(D0 + 15 * H, D0 + 8 * H, D0 - 2 * DAY + 15 * H, D0 + 5 * DAY)
        for (enrolledAt in enrolledAts) for (now in nows) {
            val dayStart = now - Math.floorMod(now - D0, DAY)   // minuit du jour affiché
            val countFrom = CollectionWindows.quotaCountFrom(dayStart, enrolledAt, now)
            assertTrue("compte à partir de $countFrom > maintenant $now (enrolledAt=$enrolledAt)", countFrom <= now)
            assertTrue("jamais avant minuit", countFrom >= dayStart)
        }
    }

    @Test fun enrollmentDayCountsFromEnrollmentThenFromMidnight() {
        // pump() (passage de jour) et rebuild() (reconstruction) appellent la même
        // fonction (test ci-dessus) : ils repartent donc du même instant.
        val enrolledAt = D0 + 9 * H
        assertEquals(enrolledAt, CollectionWindows.quotaCountFrom(D0, enrolledAt, D0 + 15 * H))
        assertEquals(D0 + DAY, CollectionWindows.quotaCountFrom(D0 + DAY, enrolledAt, D0 + DAY + H))
    }
}
