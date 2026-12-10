package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.ui.model.SharedIcon
import fr.controleparental.child.ui.model.SharedItems
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * LOT 21 (docs/18 §2.5) — « Mes données » (app enfant) et la carte « Vous voyez » de la
 * console (`views.overview.transparency.see.*`) restent IDENTIQUES : mêmes lignes, même
 * ordre. Lignes propres à l'enfant, sans jumelle : le détail de la position sur la carte
 * (MAP, sous « Position »), le journal de TOUS les sites (WEB_LOG, sous « Filtrage »), le
 * journal des actions et la fin à 18 ans (expliqués à l'enfant ; la console les montre
 * ailleurs). Les durées de conservation annoncées sont les mêmes des deux côtés.
 */
class SharedListsTwinTest {

    private val twins = mapOf(
        "usage" to SharedIcon.USAGE, "inventory" to SharedIcon.APPS, "device" to SharedIcon.DEVICE,
        "location" to SharedIcon.LOCATION, "sos" to SharedIcon.SOS, "zones" to SharedIcon.ZONES,
        "calls" to SharedIcon.CALLS, "filter" to SharedIcon.FILTER, "safety" to SharedIcon.SAFETY,
        "requests" to SharedIcon.REQUESTS, "messages" to SharedIcon.MESSAGES, "alerts" to SharedIcon.ALERTS,
        "export" to SharedIcon.EXPORT, "retention" to SharedIcon.RETENTION,
    )
    private val childOnly = setOf(SharedIcon.MAP, SharedIcon.WEB_LOG, SharedIcon.JOURNAL, SharedIcon.MAJORITY)

    /** Tout activé : chaque ligne possible de « Mes données » apparaît. */
    private val everything = SharedItems.Facts(
        location = SharedItems.LocationFacts(off = false, periodicMinutes = 15, geofenceAlertsEnabled = true),
        sosLiveMinutes = 15, zoneCount = 2, zonesActive = true,
        callLogFeature = true, callLogGranted = true,
        filterFeature = true, filterOn = true, filterLogsAllSites = true,
        showSafety = true, analysisEnabled = true, listenerEnabled = true, pauseActive = false,
    )

    @Test fun memesLignesDansLeMemeOrdre() {
        val console = RepoFiles.consoleKeys("see: {", 8)
        assertEquals("ligne de la console sans jumelle connue", emptyList<String>(), console.filter { it !in twins })
        val android = SharedItems.compute(everything).map { it.icon }.filter { it !in childOnly }
        assertEquals(console.map { twins.getValue(it) }, android)
    }

    private fun numbers(text: String): List<Int> = Regex("""\d+""").findAll(text).map { it.value.toInt() }.sorted().toList()

    @Test fun memesDureesDeConservation() {
        val console = RepoFiles.consoleValue("see: {", 8, "retention")
        val android = RepoFiles.androidStrings().getValue("shared_history_retention")
        assertEquals("durées de la console : « $console » / app : « $android »", numbers(console), numbers(android))
        // Contrat §2.5 : appli désinstallée 90 j, demande traitée 180 j, journal 2 ans, 18 ans.
        for (n in listOf(90, 180, 2, 18)) assertEquals("durée $n absente", true, n in numbers(android))
    }

    @Test fun alertesAnnonceesDesDeuxCotes() {
        val android = RepoFiles.androidStrings().getValue("shared_alerts")
        // Texte imposé par docs/18 §2.5 (ligne jumelle de see.alerts).
        assertEquals(true, android.contains("La notification montre seulement ton prénom et le type d'alerte."))
    }
}
