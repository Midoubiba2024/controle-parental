package fr.controleparental.child.enforce

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13a (revue tour 1) — composants jamais recouverts, lanceurs, bouton
 * d'urgence sans verrou et double appui.
 */
class SystemExemptionsTest {

    private val SELF = "fr.controleparental.child"
    private val SYS_HOME = "com.exemple.accueil.systeme"
    private val KIOSK = "com.exemple.navigateur.kiosque"

    // --- K1 : écran SOS et aide d'urgence -------------------------------------

    @Test fun sosScreenIsEmergencyEvenWithoutResolution() {
        // Avant : com.google.android.apps.safetyhub (écran SOS des 5 appuis) n'était
        // pas exempté → recouvert par l'écran de pause pendant une pause.
        val e = SystemExemptions.build(SELF, null, null, null, emptySet())
        assertTrue("com.google.android.apps.safetyhub" in e.emergency)
        assertTrue("com.android.emergency" in e.emergency)
    }

    @Test fun systemEmergencyHandlersResolvedOnTheDeviceAreEmergency() {
        val e = SystemExemptions.build(SELF, null, null, null, emptySet(), setOf("com.constructeur.sos"))
        assertTrue("com.constructeur.sos" in e.emergency)
    }

    @Test fun settingsNeverBecomeEmergencyThroughAHandler() {
        val e = SystemExemptions.build(SELF, null, null, null, emptySet(), setOf("com.android.settings"))
        assertFalse(e.isExempt("com.android.settings"))
    }

    @Test fun systemUiInstallerPermissionsAndTelephonyAreEmergency() {
        val e = SystemExemptions.build(SELF, "com.exemple.telephone", "com.android.dialer", null, emptySet())
        for (p in listOf("com.android.systemui", "android", "com.google.android.packageinstaller",
            "com.google.android.permissioncontroller", "com.android.incallui", "com.android.server.telecom",
            "com.exemple.telephone", "com.android.dialer", SELF)) {
            assertTrue(p, p in e.emergency)
        }
        // Aucun navigateur ni magasin d'applis.
        assertFalse(e.isExempt("com.android.chrome"))
        assertFalse(e.isExempt("com.android.vending"))
    }

    // --- K5 : les Réglages ne sont plus exemptés ----------------------------------

    @Test fun settingsAreNoLongerExemptAndFallbackHomeIsNotALauncher() {
        // Avant : Réglages exemptés de la pause, des horaires et des limites (on y
        // change l'heure). FallbackHome (écran d'accueil de secours des Réglages)
        // est un HOME système : il ne doit pas compter comme lanceur.
        val e = SystemExemptions.build(SELF, null, null, "com.android.settings", setOf("com.android.settings", SYS_HOME))
        assertFalse(e.isExempt("com.android.settings"))
        assertTrue(SYS_HOME in e.emergency)
        assertFalse("com.android.settings" in SystemExemptions.notScreenTime(SELF, setOf("com.android.settings", SYS_HOME)))
    }

    // --- K6 : un lanceur tiers n'est pas « urgence » -------------------------------

    @Test fun thirdPartyDefaultHomeIsOnlyEssential() {
        // Avant : un navigateur « kiosque » choisi comme accueil devenait exempt de tout.
        val e = SystemExemptions.build(SELF, null, null, KIOSK, setOf(SYS_HOME))
        assertFalse(KIOSK in e.emergency)
        assertTrue(KIOSK in e.essential)
        assertTrue(SYS_HOME in e.emergency)
        // Son temps reste visible du parent.
        val n = SystemExemptions.notScreenTime(SELF, setOf(SYS_HOME))
        assertFalse(KIOSK in n)
        assertTrue(SYS_HOME in n)
    }

    @Test fun systemDefaultHomeIsEmergencyAndNotScreenTime() {
        val e = SystemExemptions.build(SELF, null, null, SYS_HOME, setOf(SYS_HOME))
        assertTrue(SYS_HOME in e.emergency)
        assertTrue(e.essential.isEmpty())
        val n = SystemExemptions.notScreenTime(SELF, setOf(SYS_HOME))
        assertTrue(SYS_HOME in n); assertTrue(SELF in n); assertTrue("com.android.systemui" in n)
        assertFalse("le composeur reste visible du parent", "com.android.dialer" in n)
    }

    @Test fun homeButtonAlwaysTargetsASystemLauncher() {
        assertEquals(SYS_HOME, SystemExemptions.homeForButton(SYS_HOME, setOf(SYS_HOME, "com.autre.systeme")))
        assertEquals(SYS_HOME, SystemExemptions.homeForButton(KIOSK, setOf(SYS_HOME)))
        assertEquals(SYS_HOME, SystemExemptions.homeForButton(KIOSK, setOf("com.android.settings", SYS_HOME)))
        assertNull(SystemExemptions.homeForButton(KIOSK, emptySet()))
    }

    // --- V2 : Android masque l'écran de pause au-dessus des Réglages ------------------

    @Test fun pauseScreenOverSettingsIsMaskedByTheSystem() {
        assertTrue(SystemExemptions.overlayMaskedBySystem("com.android.settings"))
        assertFalse(SystemExemptions.overlayMaskedBySystem("com.exemple.jeu"))
        assertFalse(SystemExemptions.overlayMaskedBySystem(null))
    }

    // --- K2 : bouton d'urgence sans verrou ------------------------------------------

    @Test fun cancelRestoresTheRule() {
        val h = DismissHold()
        h.start(10_000)
        assertTrue(h.active(12_000, 5_000))
        h.cancel()
        assertFalse("composeur introuvable : la règle normale reprend", h.active(12_000, 5_000))
    }

    @Test fun holdIsReadSafelyFromAnotherThread() {
        val h = DismissHold()
        val pool = Executors.newFixedThreadPool(2)
        val ready = CountDownLatch(1)
        val seenActive = AtomicInteger(0)
        pool.submit { ready.await(); repeat(10_000) { if (h.active(10_500, 0)) seenActive.incrementAndGet() } }
        pool.submit { ready.await(); h.start(10_000) }
        ready.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS))
        assertTrue(h.active(10_500, 0))
    }

    // --- K15 : double appui sur le bouton de demande --------------------------------

    @Test fun concurrentTapsSendOneRequest() {
        val gate = InFlightRequests()
        val pool = Executors.newFixedThreadPool(8)
        val start = CountDownLatch(1)
        val acquired = AtomicInteger(0)
        repeat(8) {
            pool.submit {
                start.await()
                if (gate.tryAcquire(RequestAction.EXTRA_TIME_APP, "com.jeu")) acquired.incrementAndGet()
            }
        }
        start.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS))
        assertEquals(1, acquired.get())
        gate.release(RequestAction.EXTRA_TIME_APP, "com.jeu")
        assertTrue(gate.tryAcquire(RequestAction.EXTRA_TIME_APP, "com.jeu"))
    }

    @Test fun inFlightKeysFollowTheRequestScope() {
        val gate = InFlightRequests()
        assertTrue(gate.tryAcquire(RequestAction.EXTRA_TIME_APP, "com.a"))
        assertTrue("autre appli : autre demande", gate.tryAcquire(RequestAction.EXTRA_TIME_APP, "com.b"))
        assertTrue(gate.tryAcquire(RequestAction.EXTRA_TIME_GLOBAL, "com.a"))
        assertFalse("« pour tout » : la même, quelle que soit l'appli", gate.tryAcquire(RequestAction.EXTRA_TIME_GLOBAL, "com.b"))
    }
}
