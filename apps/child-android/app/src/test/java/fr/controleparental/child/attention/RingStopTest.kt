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

    @Test fun everyStopRestoresTheAlarmVolumeAndRemovesTheScreens() {
        for (reason in AttentionPolicy.RingStop.values()) {
            val plan = AttentionPolicy.ringStopPlan(reason, "cmd-1")
            assertTrue("$reason : volume rétabli", plan.restoreVolume)
            assertTrue("$reason : vibration coupée", plan.cancelVibration)
            assertTrue("$reason : écran « Arrêter » retiré", plan.removeScreens)
            assertEquals("$reason : raison rapportée au parent", reason.wire, plan.receipt)
        }
        // Sonnerie sans commande connue (ancienne version) : rien à rapporter, mais volume rétabli.
        val unknown = AttentionPolicy.ringStopPlan(AttentionPolicy.RingStop.TIMEOUT, null)
        assertTrue(unknown.restoreVolume)
        assertNull(unknown.receipt)
    }

    @Test fun reasonsMatchTheServer() {
        // Mêmes valeurs que la contrainte command_receipts_ring_end_reason_known (0066).
        assertEquals(
            listOf("child_button", "child_key", "parent", "timeout", "call", "other"),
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
