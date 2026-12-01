package fr.controleparental.child.enforce

import android.app.NotificationManager
import android.media.AudioManager
import android.media.RingtoneManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13d — « Faire sonner » : flux alarme, durée bornée, jamais pendant un appel
 * (112 compris), jamais depuis la tâche de fond, limites « Ne pas déranger ».
 */
class RingPolicyTest {

    private val alarmsAllowed = NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS or
        NotificationManager.Policy.PRIORITY_CATEGORY_CALLS
    private val alarmsNotAllowed = NotificationManager.Policy.PRIORITY_CATEGORY_CALLS or
        NotificationManager.Policy.PRIORITY_CATEGORY_MESSAGES

    @Test fun constantsMatchAndroid() {
        assertEquals(NotificationManager.INTERRUPTION_FILTER_ALL, RingPolicy.FILTER_ALL)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_PRIORITY, RingPolicy.FILTER_PRIORITY)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_NONE, RingPolicy.FILTER_NONE)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_ALARMS, RingPolicy.FILTER_ALARMS)
        assertEquals(NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS, RingPolicy.PRIORITY_CATEGORY_ALARMS)
        assertEquals(AudioManager.MODE_NORMAL, RingPolicy.MODE_NORMAL)
        assertEquals(AudioManager.MODE_RINGTONE, RingPolicy.MODE_RINGTONE)
        assertEquals(AudioManager.MODE_IN_CALL, RingPolicy.MODE_IN_CALL)
        assertEquals(AudioManager.MODE_IN_COMMUNICATION, RingPolicy.MODE_IN_COMMUNICATION)
        assertEquals(AudioManager.MODE_CALL_SCREENING, RingPolicy.MODE_CALL_SCREENING)
        assertEquals(AudioManager.MODE_CALL_REDIRECT, RingPolicy.MODE_CALL_REDIRECT)
        assertEquals(AudioManager.MODE_COMMUNICATION_REDIRECT, RingPolicy.MODE_COMMUNICATION_REDIRECT)
        assertEquals(RingtoneManager.TYPE_ALARM, RingPolicy.SOURCE_ALARM)
        assertEquals(RingtoneManager.TYPE_RINGTONE, RingPolicy.SOURCE_RINGTONE)
        assertEquals(RingtoneManager.TYPE_NOTIFICATION, RingPolicy.SOURCE_NOTIFICATION)
    }

    @Test fun neverRingsDuringACall() {
        // Appel téléphonique (112 compris), appel entrant, filtrage, appel VoIP.
        for (mode in listOf(
            RingPolicy.MODE_IN_CALL, RingPolicy.MODE_IN_COMMUNICATION, RingPolicy.MODE_RINGTONE,
            RingPolicy.MODE_CALL_SCREENING, RingPolicy.MODE_CALL_REDIRECT, RingPolicy.MODE_COMMUNICATION_REDIRECT,
        )) {
            assertTrue("mode $mode", RingPolicy.callInProgress(mode))
            // L'appel passe avant tout le reste, même service arrêté ou « Ne pas déranger ».
            assertEquals(
                "ring_in_call",
                RingPolicy.refusal(mode, serviceForeground = true, interruptionFilter = RingPolicy.FILTER_ALL, priorityCategories = null),
            )
            assertEquals("ring_in_call", RingPolicy.refusal(mode, false, RingPolicy.FILTER_NONE, null))
        }
        assertFalse(RingPolicy.callInProgress(RingPolicy.MODE_NORMAL))
        assertNull(RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_ALL, null))
    }

    @Test fun noSoundFromTheBackgroundTask() {
        // Service de supervision pas au premier plan (commande relevée par la tâche
        // de fond) : pas de son depuis un Worker (Android 15+), le parent le sait.
        assertEquals("ring_supervision_stopped", RingPolicy.refusal(RingPolicy.MODE_NORMAL, serviceForeground = false, RingPolicy.FILTER_ALL, null))
        assertEquals("ring_supervision_stopped", RingPolicy.refusal(RingPolicy.MODE_NORMAL, false, RingPolicy.FILTER_NONE, null))
    }

    @Test fun totalSilenceBlocksTheAlarmStream() {
        assertTrue(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_NONE, null))
        assertTrue(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_NONE, alarmsAllowed))
        assertEquals("ring_blocked_dnd", RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_NONE, null))
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_ALL, null))
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_ALARMS, alarmsNotAllowed))   // « alarmes seulement »
        assertFalse(RingPolicy.blockedByDoNotDisturb(0, null))      // inconnu : on essaie
    }

    @Test fun priorityOnlyWithoutAlarmsBlocksTheAlarmStream() {
        assertTrue(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_PRIORITY, alarmsNotAllowed))
        assertEquals("ring_blocked_dnd", RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_PRIORITY, alarmsNotAllowed))
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_PRIORITY, alarmsAllowed))
        assertNull(RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_PRIORITY, alarmsAllowed))
        // Avant Android 9 (pas de catégorie « alarmes ») ou réglage illisible : alarmes permises.
        assertFalse(RingPolicy.blockedByDoNotDisturb(RingPolicy.FILTER_PRIORITY, null))
    }

    @Test fun mutedAlarmStreamIsReportedAsDoNotDisturb() {
        // Flux alarme encore muet APRÈS le réglage du volume : « Ne pas déranger » le coupe.
        assertEquals("ring_blocked_dnd", RingPolicy.afterVolumeSet(alarmStreamMuted = true))
        assertNull(RingPolicy.afterVolumeSet(alarmStreamMuted = false))
    }

    @Test fun soundSourcesAreTriedInOrderUntilOnePlays() {
        assertEquals(listOf(RingPolicy.SOURCE_ALARM, RingPolicy.SOURCE_RINGTONE, RingPolicy.SOURCE_NOTIFICATION), RingPolicy.SOURCE_ORDER)
        // Alarme personnelle illisible (content://media sans READ_MEDIA_AUDIO) : on
        // passe à la sonnerie, sans tout faire échouer.
        val tried = mutableListOf<Int>()
        val played = RingPolicy.firstPlayable(RingPolicy.SOURCE_ORDER) { tried += it; it != RingPolicy.SOURCE_ALARM }
        assertEquals(RingPolicy.SOURCE_RINGTONE, played)
        assertEquals(listOf(RingPolicy.SOURCE_ALARM, RingPolicy.SOURCE_RINGTONE), tried)
        // Échec seulement quand TOUT est épuisé.
        tried.clear()
        assertNull(RingPolicy.firstPlayable(RingPolicy.SOURCE_ORDER) { tried += it; false })
        assertEquals(RingPolicy.SOURCE_ORDER, tried)
        // Une source qui lève une exception compte comme « ne joue pas ».
        assertEquals(RingPolicy.SOURCE_NOTIFICATION, RingPolicy.firstPlayable(RingPolicy.SOURCE_ORDER) {
            if (it != RingPolicy.SOURCE_NOTIFICATION) throw SecurityException("fictif") else true
        })
    }

    @Test fun ringIsBoundedToOneMinute() {
        assertEquals(60_000L, RingPolicy.MAX_MS)
        // Vibration FINIE : pas de répétition, motif d'une minute au plus.
        assertEquals(-1, RingPolicy.VIBRATION_REPEAT)
        val pattern = RingPolicy.vibrationPattern()
        assertEquals(0L, pattern[0])
        assertTrue(pattern.sum() <= RingPolicy.MAX_MS)
        assertTrue(pattern.sum() >= RingPolicy.MAX_MS - 1_000L)
        assertTrue(pattern.all { it >= 0L })
    }

    @Test fun alarmVolumeIsRestoredAfterAnInterruptedRing() {
        // Sonnerie interrompue (processus tué) : volume resté au maximum → rétabli.
        assertTrue(RingPolicy.shouldRestoreSavedVolume(saved = 3, current = 7, max = 7))
        // L'enfant a déjà changé le volume depuis : on ne touche à rien.
        assertFalse(RingPolicy.shouldRestoreSavedVolume(saved = 3, current = 5, max = 7))
        // Rien de mémorisé, ou déjà au bon niveau.
        assertFalse(RingPolicy.shouldRestoreSavedVolume(saved = null, current = 7, max = 7))
        assertFalse(RingPolicy.shouldRestoreSavedVolume(saved = 7, current = 7, max = 7))
    }

    @Test fun parentGetsTheRealResult() {
        assertEquals("ringing", RingPolicy.resultCode(started = true))
        assertEquals("ring_failed", RingPolicy.resultCode(started = false))
    }
}
