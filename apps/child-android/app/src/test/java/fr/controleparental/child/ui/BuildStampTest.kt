package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.ui.model.BuildStamp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

/** LOT 24 — « Version 301 · éditée le 10/12/2026 à 23:40 » : date figée à la compilation. */
class BuildStampTest {

    private val paris = ZoneId.of("Europe/Paris")

    @Test
    fun `heure UTC de la CI affichée en heure locale, format court`() {
        assertEquals(BuildStamp.Stamp("10/12/2026", "23:40"), BuildStamp.of("2026-12-10T22:40:00Z", paris))
        // Passage de minuit en heure locale : la date locale, pas celle d'UTC.
        assertEquals(BuildStamp.Stamp("11/12/2026", "00:15"), BuildStamp.of("2026-12-10T23:15:00Z", paris))
        assertEquals(BuildStamp.Stamp("10/07/2026", "01:05"), BuildStamp.of("2026-07-09T23:05:00Z", paris))
    }

    @Test
    fun `version de développement ou valeur illisible - pas de date`() {
        assertNull(BuildStamp.of("", paris))
        assertNull(BuildStamp.of(null, paris))
        assertNull(BuildStamp.of("hier soir", paris))
    }

    @Test
    fun `date figée par la CI (heure du commit), versionName la porte pour la console`() {
        val gradle = RepoFiles.text("apps/child-android/app/build.gradle.kts")
        assertTrue(gradle.contains("buildConfigField(\"String\", \"BUILD_TIME\""))
        assertTrue("heure du commit, pas l'horloge locale", gradle.contains("\"git\", \"log\", \"-1\", \"--format=%cI\""))
        assertTrue(gradle.contains("(build \$appVersionCode, \${appBuildTime.take(10)})"))
        assertTrue("jamais new Date / heure courante", !gradle.contains("Instant.now()") && !gradle.contains("System.currentTimeMillis()"))
    }
}
