package fr.controleparental.child.enforce

import android.app.NotificationManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13d — « Faire sonner » : flux alarme, durée bornée, limite « Ne pas déranger ». */
class RingPolicyTest {

    @Test fun constantsMatchAndroid() {
        assertEquals(NotificationManager.INTERRUPTION_FILTER_ALL, RingPolicy.FILTER_ALL)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_PRIORITY, RingPolicy.FILTER_PRIORITY)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_NONE, RingPolicy.FILTER_NONE)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_ALARMS, RingPolicy.FILTER_ALARMS)
    }

    @Test fun onlyTotalSilenceBlocksTheAlarmStream() {
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_ALL))
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_PRIORITY))
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_ALARMS))
        assertTrue(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_NONE))
        assertFalse(RingPolicy.blockedByDoNotDisturb(0))      // inconnu : on essaie
    }

    @Test fun ringIsBoundedToOneMinute() {
        assertEquals(60_000L, RingPolicy.MAX_MS)
        assertTrue(RingPolicy.loop(serviceForeground = true))
        // Sans service vivant, pas de boucle : la sonnerie s'arrête d'elle-même.
        assertFalse(RingPolicy.loop(serviceForeground = false))
    }

    @Test fun parentGetsTheRealResult() {
        assertEquals("ringing", RingPolicy.resultCode(blockedByDnd = false, started = true))
        assertEquals("ring_failed", RingPolicy.resultCode(blockedByDnd = false, started = false))
        assertEquals("ring_blocked_dnd", RingPolicy.resultCode(blockedByDnd = true, started = false))
    }
}
