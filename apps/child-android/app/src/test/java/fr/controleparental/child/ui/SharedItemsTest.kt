package fr.controleparental.child.ui

import fr.controleparental.child.R
import fr.controleparental.child.ui.model.SharedIcon
import fr.controleparental.child.ui.model.SharedItems
import fr.controleparental.child.ui.model.UiText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 16 — L'onglet « Partagé » n'affirme que ce que le code fait réellement, d'après
 * les réglages réels (mêmes conditions que l'ancien écran « Mes données »).
 */
class SharedItemsTest {

    private val base = SharedItems.Facts(
        location = SharedItems.LocationFacts(off = false, periodicMinutes = 15, geofenceAlertsEnabled = true),
        sosLiveMinutes = 60,
        zoneCount = 0, zonesActive = false,
        callLogFeature = false, callLogShared = false,
        filterFeature = true, filterOn = false, filterLogsAllSites = false,
        showSafety = false, analysisEnabled = false, listenerEnabled = false, pauseActive = false,
    )

    private fun details(f: SharedItems.Facts) = SharedItems.compute(f).map { it.detail }
    private fun icons(f: SharedItems.Facts) = SharedItems.compute(f).map { it.icon }
    private fun res(id: Int) = UiText.Res(id)

    @Test fun lesDonneesToujoursPartageesSontAnnoncees() {
        val d = details(base)
        for (id in listOf(R.string.shared_usage, R.string.shared_inventory, R.string.shared_device, R.string.shared_requests,
            R.string.shared_messages, R.string.shared_alerts, R.string.shared_export, R.string.shared_history_retention,
            R.string.shared_journal, R.string.shared_majority)) {
            assertTrue("texte $id absent", res(id) in d)
        }
        assertTrue("le SOS est toujours annoncé", UiText.Plural(R.plurals.shared_sos, 60) in d)
    }

    @Test fun positionPeriodiqueAnnonceeAvecSonTexteDetaille() {
        assertTrue(UiText.Plural(R.plurals.shared_location_periodic, 15) in details(base))
        assertTrue(SharedIcon.MAP in icons(base))
    }

    @Test fun positionCoupeePasDeCarteNiDePositionsAnnoncees() {
        val f = base.copy(location = SharedItems.LocationFacts(off = true, periodicMinutes = null, geofenceAlertsEnabled = true))
        val d = details(f)
        assertTrue(res(R.string.shared_location_off) in d)
        assertFalse("pas de « positions sur une carte » quand le partage est coupé", SharedIcon.MAP in icons(f))
    }

    @Test fun reglageDePositionInconnuTextePrudent() {
        assertTrue(res(R.string.shared_location_unknown) in details(base.copy(location = null)))
    }

    @Test fun zonesSeulementSiElles() {
        assertFalse("aucune zone : rien n'est annoncé", SharedIcon.ZONES in icons(base))
        assertTrue(res(R.string.shared_zones_inactive) in details(base.copy(zoneCount = 2, zonesActive = false)))
        assertTrue(res(R.string.shared_zones) in details(base.copy(zoneCount = 2, zonesActive = true)))
        val desactivees = base.copy(location = base.location!!.copy(geofenceAlertsEnabled = false), zoneCount = 2)
        assertTrue(res(R.string.shared_zones_disabled) in details(desactivees))
    }

    @Test fun arriveeAttendueDiteAvecSaZoneEtSonHeure() {
        val f = base.copy(zoneCount = 1, zonesActive = true, expectedArrivals = listOf("École" to 510))
        val args = listOf(UiText.Raw("École"), UiText.TimeOfDay(510))
        assertTrue(UiText.Res(R.string.shared_expected, args) in details(f))
        assertTrue("dite aussi si les zones sont inactives", UiText.Res(R.string.shared_expected, args) in details(f.copy(zonesActive = false)))
        val coupees = f.copy(location = base.location!!.copy(geofenceAlertsEnabled = false))
        assertFalse("alertes de zones coupées : aucune alerte", UiText.Res(R.string.shared_expected, args) in details(coupees))
    }

    @Test fun journalDAppelsSeulementSiLaFonctionExiste() {
        assertFalse(SharedIcon.CALLS in icons(base))
        assertTrue(res(R.string.shared_call_log_pending) in details(base.copy(callLogFeature = true)))
        assertTrue(res(R.string.shared_call_log) in details(base.copy(callLogFeature = true, callLogShared = true)))
    }

    @Test fun tousLesSitesSeulementQuandLeFiltreTourneVraiment() {
        assertFalse(SharedIcon.WEB_LOG in icons(base.copy(filterLogsAllSites = true, filterOn = false)))
        assertTrue(SharedIcon.WEB_LOG in icons(base.copy(filterLogsAllSites = true, filterOn = true)))
        assertFalse("filtre non compilé : rien n'est annoncé", SharedIcon.FILTER in icons(base.copy(filterFeature = false)))
    }

    @Test fun bienEtreJamaisPourUnJeuneEnfant() {
        assertFalse(SharedIcon.SAFETY in icons(base.copy(showSafety = false, analysisEnabled = true, listenerEnabled = true)))
    }

    @Test fun bienEtreActifOuEnAttenteSelonLEtatReel() {
        val ado = base.copy(showSafety = true, analysisEnabled = true)
        assertTrue(res(R.string.shared_safety_pending) in details(ado))
        assertTrue(res(R.string.shared_safety_active) in details(ado.copy(listenerEnabled = true)))
        assertTrue("pause : plus « active »", res(R.string.shared_safety_pending) in details(ado.copy(listenerEnabled = true, pauseActive = true)))
        assertFalse("analyse non activée par les parents : rien", SharedIcon.SAFETY in icons(base.copy(showSafety = true)))
    }

    @Test fun dernierEnvoi() {
        val now = 10_000_000_000L
        assertEquals(res(R.string.shared_last_upload_none), SharedItems.lastUploadText(null, now))
        assertEquals(
            UiText.Res(R.string.shared_last_upload, listOf(UiText.Plural(R.plurals.shared_ago_minutes, 3))),
            SharedItems.lastUploadText(now - 3 * 60_000L, now),
        )
        assertEquals(
            UiText.Res(R.string.shared_last_upload, listOf(UiText.Res(R.string.shared_ago_now))),
            SharedItems.lastUploadText(now - 10_000L, now),
        )
        assertEquals(
            UiText.Res(R.string.shared_last_upload, listOf(UiText.Plural(R.plurals.shared_ago_hours, 2))),
            SharedItems.lastUploadText(now - 2 * 3_600_000L, now),
        )
    }
}
