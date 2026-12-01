package fr.controleparental.child.enforce

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13a (revue tour 2) — logique pure autour de l'écran de pause : génération
 * unique (V14), échec silencieux du composeur (V1), consigne rattachée à un écran
 * (V13), ordonnancement de la boucle (V3).
 */
class PauseScreenLogicTest {

    // --- V14 : UNE source de génération, la garde réelle -------------------------

    @Test fun decisionTakenBeforeATapIsStale() {
        val g = UiGeneration()
        val before = g.snapshot()
        assertFalse(g.isStale(before))
        g.bump()                                   // appui sur « Appel d'urgence »
        assertTrue("décision calculée avant l'appui : jetée", g.isStale(before))
        assertFalse(g.isStale(g.snapshot()))
    }

    @Test fun bumpFromAnotherThreadIsSeen() {
        val g = UiGeneration()
        val snap = g.snapshot()
        val pool = Executors.newFixedThreadPool(4)
        val go = CountDownLatch(1)
        repeat(4) { pool.submit { go.await(); repeat(1_000) { g.bump() } } }
        go.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS))
        assertTrue(g.isStale(snap))
        assertEquals(snap + 4_000, g.snapshot())
    }

    // --- V1 : lancement bloqué sans exception -----------------------------------------

    @Test fun coveredAppStillInFrontThreeSecondsAfterTheTapIsASilentFailure() {
        val h = DismissHold()
        h.start(10_000, "com.jeu", DismissHold.Kind.EMERGENCY)
        // Pendant 3 s : on attend que le composeur passe devant.
        assertNull(h.silentFailure(12_999, "com.jeu", 1_000))
        // 3 s après, l'appli recouverte est toujours devant, sans y être revenue.
        assertEquals(DismissHold.Kind.EMERGENCY, h.silentFailure(13_000, "com.jeu", 1_000))
    }

    @Test fun dialerInFrontOrChildBackInTheAppIsNoFailure() {
        val h = DismissHold()
        h.start(10_000, "com.jeu", DismissHold.Kind.HOME)
        assertNull("le composeur / l'accueil est devant", h.silentFailure(14_000, "com.android.dialer", 10_500))
        assertNull("l'enfant est revenu dans l'appli : règle normale", h.silentFailure(14_000, "com.jeu", 11_000))
        assertNull("attente terminée", h.silentFailure(10_000 + DismissHold.HOLD_MS, "com.jeu", 1_000))
        assertEquals(DismissHold.Kind.HOME, h.silentFailure(14_000, "com.jeu", 1_000))
        h.cancel()
        assertNull(h.silentFailure(14_000, "com.jeu", 1_000))
    }

    // --- V13 : consigne rattachée à UN écran ------------------------------------------

    private fun model(pkg: String, reason: BlockReason, state: RequestState = RequestState.NONE) =
        PauseScreenModel(pkg, reason, null, null, 30, RequestAction.forReason(reason), state, null)

    @Test fun noticeIsShownOnlyOnTheSameScreen() {
        val n = PauseNotice()
        n.onModel(model("com.jeu", BlockReason.LIMIT_APP))
        assertTrue(n.showFor("com.jeu", BlockReason.LIMIT_APP, "Demande impossible"))
        assertEquals("Demande impossible", n.text)
        // Réponse arrivée pour un AUTRE écran : jamais affichée.
        n.onModel(model("com.autre", BlockReason.LIMIT_GLOBAL))
        assertNull(n.text)
        assertFalse(n.showFor("com.jeu", BlockReason.LIMIT_APP, "Demande impossible"))
        assertNull(n.text)
    }

    @Test fun noticeIsClearedWhenTheScreenChangesOrOnRetry() {
        val n = PauseNotice()
        val m = model("com.jeu", BlockReason.LIMIT_APP)
        n.onModel(m)
        n.showFor("com.jeu", BlockReason.LIMIT_APP, "Demande impossible")
        n.onModel(m)                                         // même écran, seconde suivante
        assertEquals("Demande impossible", n.text)
        n.onModel(model("com.jeu", BlockReason.LIMIT_APP, RequestState.PENDING))  // renvoi réussi
        assertNull("« en attente » remplace la consigne d'échec", n.text)
        n.showFor("com.jeu", BlockReason.LIMIT_APP, "Demande impossible")
        n.clear()                                            // nouvel appui
        assertNull(n.text)
        n.onModel(null)                                      // écran retiré
        assertFalse(n.showFor("com.jeu", BlockReason.LIMIT_APP, "x"))
    }

    // --- V3 : la boucle évalue chaque seconde, le réseau tourne à part ------------------

    @Test fun evaluationRunsEverySecondWhileTheNetworkIsSlow() {
        // Simulation sur 120 s : chaque cycle réseau dure 40 s (réseau lent).
        // L'ancienne boucle exécutait le réseau EN LIGNE : ~5 évaluations en 120 s.
        val networkDurationS = 40
        var networkBusyUntil = -1
        var evaluations = 0
        var networkLaunches = 0
        for (second in 0 until 120) {
            val plan = NetworkCadence.plan(second.toLong(), 3, networkRunning = second < networkBusyUntil, locationRunning = false)
            if (plan.launchNetwork) { networkLaunches++; networkBusyUntil = second + networkDurationS }
            if (plan.evaluate) evaluations++
        }
        assertEquals("une évaluation par seconde, réseau lent ou non", 120, evaluations)
        assertEquals("jamais deux cycles réseau à la fois", 3, networkLaunches)
    }

    @Test fun slowWorkEveryThirdTick() {
        assertTrue(NetworkCadence.plan(0, 3, false, false).launchNetwork)
        assertFalse(NetworkCadence.plan(1, 3, false, false).launchNetwork)
        assertTrue(NetworkCadence.plan(3, 3, false, false).localSlowWork)
        assertFalse("cycle encore en cours", NetworkCadence.plan(3, 3, true, false).launchNetwork)
        assertTrue("la localisation garde son propre cycle", NetworkCadence.plan(3, 3, true, false).launchLocation)
    }

    @Test fun networkCadences() {
        val first = NetworkCadence.due(1_000, null, null, 300_000, 15_000)
        assertTrue(first.fullSync); assertTrue(first.commands)
        val soon = NetworkCadence.due(10_000, 1_000, 1_000, 300_000, 15_000)
        assertFalse(soon.fullSync); assertFalse(soon.commands)
        val commands = NetworkCadence.due(16_000, 1_000, 1_000, 300_000, 15_000)
        assertFalse(commands.fullSync); assertTrue(commands.commands)
        assertTrue(NetworkCadence.due(301_000, 1_000, 286_000, 300_000, 15_000).fullSync)
    }

    // --- V1 (tour final) : consigne honnête selon que l'appareil sait appeler -------

    @Test fun failedEmergencyOnACallCapableDeviceDoesNotClaimItCannotCall() {
        // Avant : « Cet appareil ne peut pas appeler » même sur un téléphone dont le
        // lancement du composeur avait seulement été bloqué.
        assertEquals(DismissHold.Failure.CALL_NOT_OPENED, DismissHold.failure(DismissHold.Kind.EMERGENCY, canCall = true))
        assertEquals(DismissHold.Failure.CANNOT_CALL, DismissHold.failure(DismissHold.Kind.EMERGENCY, canCall = false))
        assertEquals(DismissHold.Failure.HOME_NOT_OPENED, DismissHold.failure(DismissHold.Kind.HOME, canCall = true))
        assertEquals(DismissHold.Failure.HOME_NOT_OPENED, DismissHold.failure(DismissHold.Kind.HOME, canCall = false))
    }
}
