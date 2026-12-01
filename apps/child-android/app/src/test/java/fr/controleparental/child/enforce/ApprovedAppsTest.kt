package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** LOT 13a (B2, V6) — Qui peut être une « nouvelle appli » en attente de validation. */
class ApprovedAppsTest {

    private val base = setOf("com.connue")

    @Test fun thirdPartyHomeWithoutLauncherIconIsANewAppCandidate() {
        // Avant (revue V6) : un écran d'accueil tiers sans icône de lancement n'était
        // jamais « nouveau » : l'installer et le choisir comme accueil contournait la
        // validation des nouvelles applis.
        assertEquals(base, ApprovedApps.baselineFor(base, launchable = false, system = false, essential = true))
        // Avec icône : candidat aussi.
        assertEquals(base, ApprovedApps.baselineFor(base, launchable = true, system = false, essential = true))
    }

    @Test fun systemPackagesAreNeverCandidates() {
        assertNull(ApprovedApps.baselineFor(base, launchable = false, system = true, essential = true))
        assertNull(ApprovedApps.baselineFor(base, launchable = true, system = true, essential = true))
        assertNull(ApprovedApps.baselineFor(base, launchable = true, system = true))
    }

    @Test fun componentWithoutIconThatIsNotEssentialIsNotACandidate() {
        assertNull(ApprovedApps.baselineFor(base, launchable = false, system = false))
        assertNull(ApprovedApps.baselineFor(base, launchable = false, system = false, essential = false))
        assertEquals(base, ApprovedApps.baselineFor(base, launchable = true, system = false))
        // Pas de base : la validation est désactivée.
        assertNull(ApprovedApps.baselineFor(null, launchable = false, system = false, essential = true))
    }
}
