package fr.controleparental.child.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tour 6 V1 : fraîcheur MONOTONE des relevés SOS, borne d'appairage sinon. */
class FixPolicyTest {

    private val enrolledAt = 1_000_000_000L
    private val min = 60 * 1_000_000_000L

    @Test fun yesterdaysCachedFixIsRejectedEvenForSos() {
        val yesterday = enrolledAt - 86_400_000L
        assertFalse(FixPolicy.accept("sos", yesterday, enrolledAt, ageNs = 24 * 60 * min))
        assertFalse(FixPolicy.accept("periodic", yesterday, enrolledAt, ageNs = 1))
    }

    @Test fun freshSosFixWithClockBehindPairingIsAccepted() {
        assertTrue(FixPolicy.accept("sos", enrolledAt - 3_600_000L, enrolledAt, ageNs = 10 * 1_000_000_000L))
        // Hors SOS, la borne d'appairage s'applique.
        assertFalse(FixPolicy.accept("on_demand", enrolledAt - 3_600_000L, enrolledAt, ageNs = 10 * 1_000_000_000L))
    }

    @Test fun negativeHugeOrMissingAgeFallsBackToPairingBound() {
        assertFalse(FixPolicy.accept("sos", enrolledAt - 1, enrolledAt, ageNs = -5))
        assertFalse(FixPolicy.accept("sos", enrolledAt - 1, enrolledAt, ageNs = Long.MAX_VALUE))
        assertFalse(FixPolicy.accept("sos", enrolledAt - 1, enrolledAt, ageNs = null))
        assertTrue(FixPolicy.accept("sos", enrolledAt + 1, enrolledAt, ageNs = null))
    }

    // ---- LOT 17b : « Où es-tu ? » ne répond jamais par une position périmée ou incohérente ----
    // Cas trouvé sur le téléphone virtuel (S09.2) : demande faite à t = 600 s depuis le
    // démarrage, le relevé direct manque, la dernière position connue du système date d'un
    // autre lieu, captée bien avant la demande : elle ne doit PAS répondre.

    private val s = 1_000_000_000L
    private val demande = 600 * s

    @Test fun lastKnownFromBeforeTheRequestIsNeverAnAnswer() {
        val maintenant = demande + 3 * s
        val autreLieu = demande - 5 * 60 * s      // dernière position connue, 5 min avant la demande
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(liveNs = null, cachedNs = autreLieu, demande, maintenant))
        assertFalse(FixPolicy.freshForRequest(autreLieu, demande, maintenant))
    }

    @Test fun staleLiveFixIsRefusedEvenWhenTheProviderReturnsIt() {
        val maintenant = demande + 2 * s
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(liveNs = demande - 31 * s, cachedNs = null, demande, maintenant))
    }

    @Test fun documentedToleranceIsThirtySecondsBeforeTheRequest() {
        val maintenant = demande + 1 * s
        assertTrue(FixPolicy.freshForRequest(demande - 30 * s, demande, maintenant))
        assertFalse(FixPolicy.freshForRequest(demande - 30 * s - 1, demande, maintenant))
        assertEquals(30 * s, FixPolicy.REQUEST_TOLERANCE_NS)
    }

    @Test fun incoherentTimestampsAreRefused() {
        val maintenant = demande + 5 * s
        assertFalse("sans horodatage monotone", FixPolicy.freshForRequest(0L, demande, maintenant))
        assertFalse("horodatage négatif", FixPolicy.freshForRequest(-1L, demande, maintenant))
        assertFalse("horodaté dans le futur", FixPolicy.freshForRequest(maintenant + 1, demande, maintenant))
        assertFalse("horloge monotone qui recule", FixPolicy.freshForRequest(demande, demande, demande - 1))
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(liveNs = maintenant + 10 * s, cachedNs = 0L, demande, maintenant))
    }

    @Test fun freshLiveFixWinsAndFreshCacheIsAFallback() {
        val maintenant = demande + 4 * s
        assertEquals(FixPolicy.Pick.LIVE, FixPolicy.pick(liveNs = demande + 3 * s, cachedNs = demande - 1 * s, demande, maintenant))
        assertEquals(FixPolicy.Pick.CACHE, FixPolicy.pick(liveNs = null, cachedNs = demande - 10 * s, demande, maintenant))
        assertEquals(FixPolicy.Pick.CACHE, FixPolicy.pick(liveNs = demande - 2 * 60 * s, cachedNs = demande + 1 * s, demande, maintenant))
    }
}
