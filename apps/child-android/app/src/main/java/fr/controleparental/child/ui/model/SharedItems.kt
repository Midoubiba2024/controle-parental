package fr.controleparental.child.ui.model

import fr.controleparental.child.R

/**
 * LOT 16 — Onglet « Partagé » (« Ce que voient tes parents ») : la liste est calculée
 * d'après le code et les réglages RÉELS (même logique que l'ancien écran « Mes
 * données », inventaire du LOT 10b). Chaque ligne a un titre court, un résumé vrai et
 * le texte détaillé d'origine (rien n'est minimisé ni promis en plus). Aucune
 * fréquence de relevé n'est annoncée ici (LOT 17).
 */
object SharedItems {

    /** Réglage de partage de position lu (null = jamais lu : texte PRUDENT). */
    data class LocationFacts(
        /** Partage désactivé (enabled=false ou mode « off »). */
        val off: Boolean,
        /** Mode « périodique » : intervalle en minutes ; null sinon. */
        val periodicMinutes: Int?,
        val geofenceAlertsEnabled: Boolean,
    )

    data class Facts(
        val location: LocationFacts?,
        val sosLiveMinutes: Int,
        val zoneCount: Int,
        /** Zones réellement surveillées sur ce téléphone (GeofencePolicy). */
        val zonesActive: Boolean,
        val callLogFeature: Boolean,
        /** Accord de l'enfant ET autorisation d'Android (LOT 38). */
        val callLogShared: Boolean,
        val filterFeature: Boolean,
        val filterOn: Boolean,
        val filterLogsAllSites: Boolean,
        /** Section bien-être visible : fonction compilée ET profil préado / ado. */
        val showSafety: Boolean,
        val analysisEnabled: Boolean,
        val listenerEnabled: Boolean,
        val pauseActive: Boolean,
        /** Zones où une arrivée est attendue : nom, heure (minutes depuis minuit). */
        val expectedArrivals: List<Pair<String, Int>> = emptyList(),
    )

    private fun item(icon: SharedIcon, title: Int, summary: Int, detail: UiText) =
        SharedItemUi(icon, UiText.Res(title), UiText.Res(summary), detail)

    private fun item(icon: SharedIcon, title: Int, summary: Int, detail: Int) =
        item(icon, title, summary, UiText.Res(detail))

    fun compute(f: Facts): List<SharedItemUi> {
        val out = mutableListOf<SharedItemUi>()
        out += item(SharedIcon.USAGE, R.string.shared_item_usage, R.string.shared_item_usage_summary, R.string.shared_usage)
        out += item(SharedIcon.APPS, R.string.shared_item_inventory, R.string.shared_item_inventory_summary, R.string.shared_inventory)
        out += item(SharedIcon.DEVICE, R.string.shared_item_device, R.string.shared_item_device_summary, R.string.shared_device)

        val loc = f.location
        val locationOff = loc != null && loc.off
        out += when {
            loc == null -> item(SharedIcon.LOCATION, R.string.shared_item_location, R.string.shared_item_location_unknown_summary, R.string.shared_location_unknown)
            locationOff && f.zonesActive ->
                item(SharedIcon.LOCATION, R.string.shared_item_location, R.string.shared_item_location_off_zones_summary, R.string.shared_location_off_with_zones)
            locationOff -> item(SharedIcon.LOCATION, R.string.shared_item_location, R.string.shared_item_location_off_summary, R.string.shared_location_off)
            loc.periodicMinutes != null -> item(
                SharedIcon.LOCATION, R.string.shared_item_location, R.string.shared_item_location_periodic_summary,
                UiText.Plural(R.plurals.shared_location_periodic, loc.periodicMinutes),
            )
            else -> item(SharedIcon.LOCATION, R.string.shared_item_location, R.string.shared_item_location_on_demand_summary, R.string.shared_location_on_demand)
        }
        if (!locationOff) {
            out += item(SharedIcon.MAP, R.string.shared_item_location_map, R.string.shared_item_location_map_summary, R.string.shared_location_details)
        }
        out += item(
            SharedIcon.SOS, R.string.shared_item_sos, R.string.shared_item_sos_summary,
            UiText.Plural(R.plurals.shared_sos, f.sosLiveMinutes),
        )
        when {
            loc?.geofenceAlertsEnabled == false ->
                out += item(SharedIcon.ZONES, R.string.shared_item_zones, R.string.shared_item_zones_disabled_summary, R.string.shared_zones_disabled)
            f.zoneCount == 0 -> Unit
            !f.zonesActive ->
                out += item(SharedIcon.ZONES, R.string.shared_item_zones, R.string.shared_item_zones_inactive_summary, R.string.shared_zones_inactive)
            locationOff ->
                out += item(SharedIcon.ZONES, R.string.shared_item_zones, R.string.shared_item_zones_summary, R.string.shared_zones_location_off)
            else -> out += item(SharedIcon.ZONES, R.string.shared_item_zones, R.string.shared_item_zones_summary, R.string.shared_zones)
        }
        // Dit même si les zones sont inactives sur ce téléphone : l'alerte part quand même.
        if (loc?.geofenceAlertsEnabled != false) {
            for ((zone, minute) in f.expectedArrivals) {
                val args = listOf(UiText.Raw(zone), UiText.TimeOfDay(minute))
                out += SharedItemUi(
                    SharedIcon.ZONES, UiText.Res(R.string.shared_item_expected),
                    UiText.Res(R.string.shared_item_expected_summary, args), UiText.Res(R.string.shared_expected, args),
                )
            }
        }
        if (f.callLogFeature) {
            out += if (f.callLogShared) {
                item(SharedIcon.CALLS, R.string.shared_item_calls, R.string.shared_item_calls_summary, R.string.shared_call_log)
            } else {
                item(SharedIcon.CALLS, R.string.shared_item_calls, R.string.shared_item_calls_pending_summary, R.string.shared_call_log_pending)
            }
        }
        if (f.filterFeature) {
            out += item(SharedIcon.FILTER, R.string.shared_item_filter, R.string.shared_item_filter_summary, R.string.shared_filter)
            // Journal de TOUS les sites : seulement quand le filtrage tourne vraiment.
            if (f.filterOn && f.filterLogsAllSites) {
                out += item(SharedIcon.WEB_LOG, R.string.shared_item_web_log, R.string.shared_item_web_log_summary, R.string.shared_filter_log_allowed)
            }
        }
        if (f.showSafety && f.analysisEnabled) {
            out += if (f.listenerEnabled && !f.pauseActive) {
                item(SharedIcon.SAFETY, R.string.shared_item_safety, R.string.shared_item_safety_summary, R.string.shared_safety_active)
            } else {
                item(SharedIcon.SAFETY, R.string.shared_item_safety, R.string.shared_item_safety_pending_summary, R.string.shared_safety_pending)
            }
        }
        out += item(SharedIcon.REQUESTS, R.string.shared_item_requests, R.string.shared_item_requests_summary, R.string.shared_requests)
        out += item(SharedIcon.MESSAGES, R.string.shared_item_messages, R.string.shared_item_messages_summary, R.string.shared_messages)
        // Ligne jumelle de la console (views.overview.transparency.see.alerts), après les messages.
        out += item(SharedIcon.ALERTS, R.string.shared_item_alerts, R.string.shared_item_alerts_summary, R.string.shared_alerts)
        out += item(SharedIcon.EXPORT, R.string.shared_item_export, R.string.shared_item_export_summary, R.string.shared_export)
        out += item(SharedIcon.RETENTION, R.string.shared_item_retention, R.string.shared_item_retention_summary, R.string.shared_history_retention)
        // Contrat du LOT 15 (docs/18-COMPTE-CONFORMITE.md §2.5) : journal gardé 2 ans, fin à 18 ans.
        out += item(SharedIcon.JOURNAL, R.string.shared_item_journal, R.string.shared_item_journal_summary, R.string.shared_journal)
        out += item(SharedIcon.MAJORITY, R.string.shared_item_majority, R.string.shared_item_majority_summary, R.string.shared_majority)
        return out
    }

    /** « Dernier envoi : il y a … » d'après l'heure du dernier relevé réussi. */
    fun lastUploadText(lastUploadAtMs: Long?, nowMs: Long): UiText {
        if (lastUploadAtMs == null || lastUploadAtMs <= 0L) return UiText.Res(R.string.shared_last_upload_none)
        val minutes = ((nowMs - lastUploadAtMs).coerceAtLeast(0L) / 60_000L).toInt()
        val ago = when {
            minutes < 1 -> UiText.Res(R.string.shared_ago_now)
            minutes < 60 -> UiText.Plural(R.plurals.shared_ago_minutes, minutes)
            minutes < 48 * 60 -> UiText.Plural(R.plurals.shared_ago_hours, minutes / 60)
            else -> UiText.Plural(R.plurals.shared_ago_days, minutes / (24 * 60))
        }
        return UiText.Res(R.string.shared_last_upload, listOf(ago))
    }

    /**
     * LOT 17 — « Tes parents reçoivent un relevé … toutes les 5 minutes » : la fréquence
     * choisie par les parents, dite telle quelle (chaque minute, toutes les heures…).
     */
    fun reportCadenceText(minutes: Int): UiText = when {
        minutes <= 1 -> UiText.Res(R.string.report_cadence_every_minute)
        minutes == 60 -> UiText.Res(R.string.report_cadence_every_hour)
        minutes % 60 == 0 -> UiText.Plural(R.plurals.report_cadence_every_hours, minutes / 60)
        else -> UiText.Plural(R.plurals.report_cadence_every_minutes, minutes)
    }
}
