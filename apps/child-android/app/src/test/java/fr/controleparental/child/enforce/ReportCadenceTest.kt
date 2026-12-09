package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 17 (#40) — Ordonnancement du RELEVÉ à la fréquence choisie par le parent,
 * filet de secours WorkManager, et indépendance des commandes (~15 s) et de la
 * localisation (SOS en direct) vis-à-vis de cette fréquence.
 */
class ReportCadenceTest {

    private val MIN = 60_000L
    private val CHOICES = listOf(1, 5, 15, 30, 45, 60)

    @Test fun chaqueChoixDuParentDonneSaFrequence() {
        for (m in CHOICES + listOf(2, 90, 240)) {
            assertEquals("fréquence $m min", m * MIN, NetworkCadence.reportIntervalMs(m))
        }
    }

    @Test fun laFrequenceEstBorneeCommeAuServeur() {
        assertEquals("sans réglage : 15 min", 15 * MIN, NetworkCadence.reportIntervalMs(null))
        assertEquals("0 → 1 min", 1 * MIN, NetworkCadence.reportIntervalMs(0))
        assertEquals("négatif → 1 min", 1 * MIN, NetworkCadence.reportIntervalMs(-5))
        assertEquals("999 → 240 min", 240 * MIN, NetworkCadence.reportIntervalMs(999))
    }

    /** Simule 4 h de service, un passage toutes les 3 s, relevés tous réussis. */
    private fun simulate(minutes: Int, durationMs: Long = 4 * 60 * MIN, fail: (Int) -> Boolean = { false }): List<Long> {
        val interval = NetworkCadence.reportIntervalMs(minutes)
        var lastSuccess: Long? = null
        var lastAttempt: Long? = null
        val sent = mutableListOf<Long>()
        var attempts = 0
        var now = 0L
        while (now <= durationMs) {
            if (NetworkCadence.reportDue(now, lastSuccess, lastAttempt, interval)) {
                lastAttempt = now
                if (!fail(attempts++)) { lastSuccess = now; sent += now }
            }
            now += 3_000L
        }
        return sent
    }

    @Test fun ordonnancementPourChaqueFrequence() {
        for (m in CHOICES + listOf(240)) {
            val sent = simulate(m)
            assertEquals("premier relevé tout de suite ($m min)", 0L, sent.first())
            val gaps = sent.zipWithNext { a, b -> b - a }
            assertTrue("$m min : jamais plus souvent que la fréquence ($gaps)", gaps.all { it >= m * MIN })
            assertTrue("$m min : jamais plus de 3 s de retard ($gaps)", gaps.all { it < m * MIN + 3_000L })
            val expected = (4 * 60) / m + 1
            assertEquals("$m min : nombre de relevés en 4 h", expected, sent.size)
        }
    }

    @Test fun releveEchoueRetenteAuPlusTard2MinSansDepasserLaFrequence() {
        // 60 min : 1er essai échoue → nouvel essai 2 min après, pas 60.
        val sent = simulate(60, durationMs = 10 * MIN) { it == 0 }
        assertEquals(listOf(2 * MIN), sent)
        // 1 min : l'échec ne fait JAMAIS relever plus souvent que la fréquence.
        val fast = simulate(1, durationMs = 5 * MIN) { it == 0 }
        assertEquals(1 * MIN, fast.first())
    }

    @Test fun prochainReleve() {
        assertNull(NetworkCadence.nextReportAt(null, null, 15 * MIN))
        assertEquals(10_000L + 15 * MIN, NetworkCadence.nextReportAt(10_000L, 10_000L, 15 * MIN))
        assertEquals("après un échec", 50_000L + 2 * MIN, NetworkCadence.nextReportAt(10_000L, 50_000L, 15 * MIN))
    }

    // --- Filet de secours WorkManager (horaire) -------------------------------------

    @Test fun filetDeSecoursNeDoublePasLeService() {
        val now = 1_800_000_000_000L
        // Service vivant à 15 min : dernier relevé il y a 5 min → la tâche horaire ne relève pas.
        assertFalse(NetworkCadence.fallbackShouldReport(now, now - 5 * MIN, NetworkCadence.reportIntervalMs(15)))
        // Service arrêté : dernier relevé il y a 61 min → la tâche horaire relève.
        assertTrue(NetworkCadence.fallbackShouldReport(now, now - 61 * MIN, NetworkCadence.reportIntervalMs(15)))
        // Fréquence 240 min : la tâche horaire respecte le choix du parent.
        assertFalse(NetworkCadence.fallbackShouldReport(now, now - 61 * MIN, NetworkCadence.reportIntervalMs(240)))
        assertTrue(NetworkCadence.fallbackShouldReport(now, now - 240 * MIN, NetworkCadence.reportIntervalMs(240)))
        // Jamais de relevé connu, ou heure reculée : relevé.
        assertTrue(NetworkCadence.fallbackShouldReport(now, null, NetworkCadence.reportIntervalMs(60)))
        assertTrue(NetworkCadence.fallbackShouldReport(now, now + 10 * MIN, NetworkCadence.reportIntervalMs(60)))
        // À 60 min, une tâche horaire un peu en avance (59 min 30) relève quand même.
        assertTrue(NetworkCadence.fallbackShouldReport(now, now - 59 * MIN - 30_000L, NetworkCadence.reportIntervalMs(60)))
    }

    // --- Ce que la fréquence ne touche PAS ---------------------------------------------

    @Test fun laFrequenceNeChangePasLaCadenceDesCommandes() {
        // 10 min de cycles réseau (un toutes les 3 s), pour chaque fréquence, y compris
        // 60 et 240 min : commandes relevées toutes les 15 s, exactement pareil.
        for (m in CHOICES + listOf(240)) {
            var lastCommands: Long? = null
            var lastFull: Long? = null
            val commandsAt = mutableListOf<Long>()
            var now = 0L
            while (now <= 10 * MIN) {
                val due = NetworkCadence.due(now, lastFull, lastCommands, NetworkCadence.FULL_SYNC_MS, NetworkCadence.COMMANDS_MS)
                if (due.fullSync) lastFull = now
                if (due.commands) { lastCommands = now; commandsAt += now }
                now += 3_000L
            }
            assertEquals("$m min : 41 relèves en 10 min", 41, commandsAt.size)
            assertTrue("$m min : toutes les 15 s", commandsAt.zipWithNext { a, b -> b - a }.all { it == 15_000L })
        }
        assertEquals(15_000L, NetworkCadence.COMMANDS_MS)
    }

    @Test fun unReleveEnCoursNeBloqueNiLesCommandesNiLaLocalisation() {
        // Le relevé tourne dans SA coroutine : le plan de la boucle ne dépend que du
        // cycle réseau et de la localisation. Même un relevé de plusieurs minutes laisse
        // partir les commandes et la position (SOS en direct) à chaque passage lent.
        for (tick in 0L until 300L step 3L) {
            val plan = NetworkCadence.plan(tick, 3, networkRunning = false, locationRunning = false)
            assertTrue(plan.evaluate && plan.launchNetwork && plan.launchLocation)
        }
    }

    private fun source(relative: String): String {
        val f = listOf("src/main/java", "app/src/main/java")
            .map { File(it, "fr/controleparental/child/$relative") }
            .firstOrNull { it.isFile } ?: error("$relative introuvable depuis ${File(".").absolutePath}")
        return f.readText()
    }

    @Test fun leSosEtLaLocalisationIgnorentLaFrequenceDesRelevés() {
        // Le SOS (déclenché par l'enfant, position en direct ~12 s) et la localisation
        // ne lisent jamais la fréquence des relevés et ne passent pas par le relevé.
        for (file in listOf("location/LocationCoordinator.kt", "location/LocationRepository.kt", "location/SosDelivery.kt")) {
            val src = source(file)
            for (word in listOf("ReportRunner", "ReportPrefs", "reportIntervalMs", "ReportTrigger")) {
                assertFalse("$file ne doit pas dépendre de $word", src.contains(word))
            }
        }
        assertTrue("diffusion SOS toutes les 12 s", source("location/LocationCoordinator.kt").contains("SOS_FIX_MS = 12_000L"))
        // Le service lance la localisation à chaque passage lent, sans condition de relevé.
        val service = source("service/SupervisionService.kt")
        assertTrue(service.contains("if (plan.launchLocation) locationJob = scope.launch { runCatching { location.onTick() } }"))
    }

    @Test fun lesCommandesNeDependentPasDeLaFrequence() {
        val service = source("service/SupervisionService.kt")
        assertTrue(service.contains("NetworkCadence.due(now, lastFullSyncAt, lastCommandsAt, NetworkCadence.FULL_SYNC_MS, NetworkCadence.COMMANDS_MS)"))
    }
}
