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

    // ---- LOT 17b : « Où es-tu ? » ne répond jamais par une position périmée ou étrangère ----
    // Cas trouvé sur le téléphone virtuel (S09.2, Android 14 et 15) : le GPS s'est allumé
    // ~3 min 30 avant la demande, quand l'émulateur était encore à sa position par défaut
    // (Californie) ; le téléphone est ensuite placé place de la Concorde, GPS éteint. En
    // précision équilibrée, le fournisseur fusionné rend le point californien, précision
    // dégradée à 100 m, daté de l'instant de la demande (âge 2 ms).

    private val s = 1_000_000_000L
    private val demande = 1_331 * s                       // et = +22 min 11 s
    private val californie = 39.237255 to -123.150032
    private val concorde = 48.8656 to 2.3212
    private fun fix(et: Long, p: Pair<Double, Double>, acc: Double) = FixPolicy.Fix(et, p.first, p.second, acc)

    private val gpsAncien = fix(1_117 * s, californie, 5.0)      // et = +18 min 37 s, GPS éteint depuis
    private val fusionneReHorodate = fix(demande + 10 * s, californie, 100.0)

    @Test fun restampedFusedFixFromAnOldGpsFixIsNotAnAnswer() {
        val maintenant = demande + 10 * s
        assertTrue(FixPolicy.restamped(fusionneReHorodate, listOf(gpsAncien), demande, maintenant))
        assertFalse(FixPolicy.usable(fusionneReHorodate, listOf(gpsAncien), demande, maintenant))
        // … ni en relevé direct, ni en repli sur la dernière position connue (le même point).
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(fusionneReHorodate, fusionneReHorodate, listOf(gpsAncien), demande, maintenant))
    }

    @Test fun freshGpsAtConcordeAnswersAndContradictsTheRestampedPoint() {
        val maintenant = demande + 15 * s
        val gpsFrais = fix(demande + 14 * s, concorde, 5.0)
        assertEquals(FixPolicy.Pick.LIVE, FixPolicy.pick(gpsFrais, null, listOf(gpsFrais), demande, maintenant))
        // Si un relevé démenti était retenu, le GPS frais le remplace.
        assertTrue(FixPolicy.gpsContradicts(fusionneReHorodate, gpsFrais, demande, maintenant))
        assertFalse(FixPolicy.gpsContradicts(gpsFrais, gpsFrais, demande, maintenant))
        // Un GPS ancien ne contredit rien.
        assertFalse(FixPolicy.gpsContradicts(fix(demande + 1 * s, concorde, 30.0), gpsAncien, demande, maintenant))
    }

    @Test fun samePlaceConfirmedByAFreshSystemFixIsAccepted() {
        // L'enfant n'a pas bougé : le relevé fusionné tombe sur un ancien point GPS, mais un
        // relevé réseau FRAIS le confirme : c'est une vraie position actuelle.
        val maintenant = demande + 5 * s
        val reseauFrais = fix(demande + 3 * s, 39.2373 to -123.1501, 40.0)
        assertFalse(FixPolicy.restamped(fusionneReHorodate.copy(elapsedNs = demande + 4 * s), listOf(gpsAncien, reseauFrais), demande, maintenant))
    }

    @Test fun genuineFusedFixElsewhereThanOldSystemFixesIsAccepted() {
        val maintenant = demande + 5 * s
        val wifi = fix(demande + 4 * s, concorde, 30.0)
        assertEquals(FixPolicy.Pick.LIVE, FixPolicy.pick(wifi, null, listOf(gpsAncien), demande, maintenant))
        assertEquals(FixPolicy.Pick.LIVE, FixPolicy.pick(wifi, null, emptyList(), demande, maintenant))
    }

    @Test fun lastKnownFromBeforeTheRequestIsNeverAnAnswer() {
        val maintenant = demande + 3 * s
        val autreLieu = fix(demande - 5 * 60 * s, californie, 5.0)   // 5 min avant la demande
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(null, autreLieu, emptyList(), demande, maintenant))
        assertFalse(FixPolicy.freshForRequest(autreLieu.elapsedNs, demande, maintenant))
    }

    @Test fun staleLiveFixIsRefusedEvenWhenTheProviderReturnsIt() {
        val maintenant = demande + 2 * s
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(fix(demande - 31 * s, concorde, 5.0), null, emptyList(), demande, maintenant))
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
        assertEquals(FixPolicy.Pick.NONE, FixPolicy.pick(fix(maintenant + 10 * s, concorde, 5.0), fix(0L, concorde, 5.0), emptyList(), demande, maintenant))
    }

    @Test fun freshLiveFixWinsAndFreshCacheIsAFallback() {
        val maintenant = demande + 4 * s
        val direct = fix(demande + 3 * s, concorde, 5.0)
        val cache = fix(demande - 10 * s, concorde, 5.0)
        assertEquals(FixPolicy.Pick.LIVE, FixPolicy.pick(direct, cache, emptyList(), demande, maintenant))
        assertEquals(FixPolicy.Pick.CACHE, FixPolicy.pick(null, cache, emptyList(), demande, maintenant))
        assertEquals(FixPolicy.Pick.CACHE, FixPolicy.pick(fix(demande - 2 * 60 * s, californie, 5.0), direct, emptyList(), demande, maintenant))
    }

    @Test fun distanceIsInMetres() {
        // Concorde → École (~1,7 km au nord) : ordre de grandeur vérifié.
        val d = FixPolicy.distanceM(fix(1, concorde, 0.0), fix(1, 48.8806 to 2.3212, 0.0))
        assertTrue("distance $d", d in 1_600.0..1_750.0)
        assertEquals(0.0, FixPolicy.distanceM(gpsAncien, fusionneReHorodate), 0.01)
    }

    // ---- LOT 17b : SOS — frais > repli système HONNÊTE > rien ----

    private val murMaintenant = 1_765_000_000_000L          // horloge murale « maintenant » (ms)
    private val appairage = murMaintenant - 3_600_000L      // appairé il y a 1 h

    @Test fun sosFreshFixWins() {
        val c = FixPolicy.sosChoice(true, gpsAncien, null, demande, murMaintenant, appairage)
        assertEquals(FixPolicy.SosPick.FRESH, c.pick)
    }

    @Test fun sosFallsBackToSystemGpsWithItsRealCaptureTime() {
        // GPS du système capté 214 s avant maintenant (et = 18 min 37 s, maintenant = 22 min 11 s).
        val c = FixPolicy.sosChoice(false, gpsAncien, null, demande, murMaintenant, appairage)
        assertEquals(FixPolicy.SosPick.SYSTEM_GPS, c.pick)
        assertEquals(murMaintenant - 214_000L, c.capturedAtMs)
    }

    @Test fun sosFallsBackToNetworkWhenNoUsableGps() {
        val reseau = fix(demande - 60 * s, concorde, 40.0)
        val c = FixPolicy.sosChoice(false, null, reseau, demande, murMaintenant, appairage)
        assertEquals(FixPolicy.SosPick.SYSTEM_NETWORK, c.pick)
        assertEquals(murMaintenant - 60_000L, c.capturedAtMs)
        // GPS à l'horodatage incohérent : ignoré, le réseau répond.
        val gpsFutur = fix(demande + 5 * s, concorde, 5.0)
        assertEquals(FixPolicy.SosPick.SYSTEM_NETWORK, FixPolicy.sosChoice(false, gpsFutur, reseau, demande, murMaintenant, appairage).pick)
    }

    @Test fun sosNeverSendsAPositionFromBeforePairing() {
        // Relevé de 2 h avant maintenant, appairage il y a 1 h : rien (invariant c).
        val avant = fix(100 * s, concorde, 5.0)                 // capté 7 200 s avant « maintenant »
        assertEquals(FixPolicy.SosPick.NONE, FixPolicy.sosChoice(false, avant, avant, 7_300 * s, murMaintenant, appairage).pick)
    }

    @Test fun sosWithIncoherentOrMissingTimestampsSendsNothing() {
        val sansHorodatage = fix(0L, concorde, 5.0)
        val futur = fix(demande + 1, concorde, 5.0)
        assertEquals(FixPolicy.SosPick.NONE, FixPolicy.sosChoice(false, sansHorodatage, futur, demande, murMaintenant, appairage).pick)
        assertEquals(FixPolicy.SosPick.NONE, FixPolicy.sosChoice(false, null, null, demande, murMaintenant, appairage).pick)
        assertEquals(null, FixPolicy.honestCapturedAtMs(-1L, demande, murMaintenant))
    }

    // --- Appareil sans services Google (tablettes) ---------------------------------------------

    @Test fun systemProvidersWithoutGoogleServices() {
        val all = setOf("gps", "network", "fused", "passive")
        assertEquals(listOf("gps", "fused", "network"), FixPolicy.systemProviders(true, true, all))
        assertEquals("économie de batterie : le GPS en dernier", listOf("network", "fused", "gps"), FixPolicy.systemProviders(false, true, all))
        assertEquals("tablette Wi-Fi sans GPS", listOf("network"), FixPolicy.systemProviders(true, true, setOf("network", "passive")))
        assertEquals("position approximative : jamais le GPS", listOf("fused", "network"), FixPolicy.systemProviders(true, false, all))
        assertEquals("localisation coupée sur l'appareil", emptyList<String>(), FixPolicy.systemProviders(true, true, setOf("passive")))
    }
}
