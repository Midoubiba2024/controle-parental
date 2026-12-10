package fr.controleparental.child.attention

import android.media.AudioManager
import android.view.KeyEvent
import fr.controleparental.child.enforce.RingPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 19 (#39) — Arrêter la sonnerie : bouton à l'écran, touche physique, commande
 * du parent, échéance, appel ; volume d'alarme rétabli dans TOUS les cas ; compte à
 * rebours ; raison rapportée au parent.
 */
class RingStopTest {

    /** Le suivi utilisé TEL QUEL par RingController.start / stop. */
    @Test fun everyStopRestoresTheAlarmVolumeAndReportsItsReason() {
        for (reason in AttentionPolicy.RingStop.values()) {
            val t = AttentionPolicy.RingTracker()
            assertNull(t.begin("cmd-1", 1_000L))
            assertEquals("cmd-1", t.session?.commandId)
            val plan = t.end(reason)
            assertTrue("$reason : le téléphone sonnait", plan.wasRinging)
            assertTrue("$reason : volume rétabli", plan.restoreVolume)
            assertTrue("$reason : vibration coupée", plan.cancelVibration)
            assertTrue("$reason : écran « Arrêter » retiré", plan.removeScreens)
            assertEquals("$reason : raison rapportée au parent", reason.wire, plan.receipt)
            assertEquals("cmd-1", plan.commandId)
            assertNull("$reason : plus de sonnerie en cours", t.session)
        }
    }

    @Test fun stopIsIdempotentAndStillRestoresTheVolume() {
        val t = AttentionPolicy.RingTracker()
        t.begin("cmd-1", 0L)
        assertTrue(t.end(AttentionPolicy.RingStop.CHILD_BUTTON).wasRinging)
        // Deuxième arrêt (bouton + échéance) : rien à rapporter, volume quand même rétabli.
        val again = t.end(AttentionPolicy.RingStop.TIMEOUT)
        assertFalse(again.wasRinging)
        assertNull(again.receipt)
        assertTrue(again.restoreVolume)
    }

    @Test fun aNewRingReportsTheReplacedOne() {
        val t = AttentionPolicy.RingTracker()
        t.begin("cmd-1", 0L)
        val replaced = t.begin("cmd-2", 5_000L)
        assertEquals("cmd-1", replaced?.commandId)
        assertEquals("other", replaced?.receipt)
        assertEquals("cmd-2", t.session?.commandId)
        assertEquals(5_000L, t.session?.startedElapsed)
    }

    @Test fun unknownCommandStillRestoresTheVolume() {
        val t = AttentionPolicy.RingTracker()
        t.begin(null, 0L)
        val plan = t.end(AttentionPolicy.RingStop.TIMEOUT)
        assertTrue(plan.wasRinging)
        assertTrue(plan.restoreVolume)
        assertNull("sonnerie sans commande connue : rien à rapporter", plan.receipt)
    }

    @Test fun reasonsMatchTheServer() {
        // Mêmes valeurs que la contrainte command_receipts_ring_end_reason_known (0066).
        // Pas de « call » : aucune donnée dérivée d'un appel n'est rapportée (confidentialité).
        assertEquals(
            listOf("child_button", "child_key", "parent", "timeout", "other"),
            AttentionPolicy.RingStop.values().map { it.wire },
        )
    }

    @Test fun parentStopCommandReport() {
        assertEquals("ring_stopped", AttentionPolicy.ringStopResultCode(true))
        assertEquals("ring_not_ringing", AttentionPolicy.ringStopResultCode(false))
    }

    @Test fun physicalButtonsStopTheRing() {
        assertTrue(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_VOLUME_UP))
        assertTrue(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertTrue(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_VOLUME_MUTE))
        assertTrue(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_POWER))
        assertFalse(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_BACK))
        assertFalse(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_HOME))
        assertFalse(AttentionPolicy.isStopKey(KeyEvent.KEYCODE_A))
    }

    @Test fun ownMaxVolumeIsNotAChildKeyPress() {
        val max = 7
        // La sonnerie règle elle-même le flux alarme au maximum : pas un appui.
        assertFalse(AttentionPolicy.volumeChangeIsChildKey(AudioManager.STREAM_ALARM, max, max))
        // Volume baissé par l'enfant (flux alarme, ou autre flux réglé par les touches).
        assertTrue(AttentionPolicy.volumeChangeIsChildKey(AudioManager.STREAM_ALARM, max - 1, max))
        assertTrue(AttentionPolicy.volumeChangeIsChildKey(AudioManager.STREAM_MUSIC, 3, max))
        assertTrue(AttentionPolicy.volumeChangeIsChildKey(AudioManager.STREAM_RING, 0, max))
    }

    @Test fun countdownToTheAutomaticStop() {
        assertEquals(60_000L, RingPolicy.MAX_MS)   // inchangé (60 s)
        assertEquals(60_000L, AttentionPolicy.ringRemainingMs(1_000L, 1_000L))
        assertEquals(48_000L, AttentionPolicy.ringRemainingMs(1_000L, 13_000L))
        assertEquals(0L, AttentionPolicy.ringRemainingMs(1_000L, 90_000L))
        assertEquals(60_000L, AttentionPolicy.ringRemainingMs(5_000L, 1_000L))   // horloge incohérente : borné
        assertEquals("1:00", AttentionPolicy.countdown(60_000L))
        assertEquals("0:48", AttentionPolicy.countdown(48_000L))
        assertEquals("0:48", AttentionPolicy.countdown(47_200L))   // arrondi à la seconde supérieure
        assertEquals("0:00", AttentionPolicy.countdown(0L))
        assertEquals("0:00", AttentionPolicy.countdown(-5L))
    }
}
