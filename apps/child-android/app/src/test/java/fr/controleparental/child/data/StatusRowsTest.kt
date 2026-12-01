package fr.controleparental.child.data

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13d — lignes device_status : état des protections et de la supervision. Données fictives. */
class StatusRowsTest {

    private val ids = StatusRows.Ids("famille-test", "enfant-test", "appareil-test")
    private val iso = "2026-12-01T10:00:00Z"

    @Test fun reducedRowCarriesStateAndProtectionsButNoBatteryOrStorage() {
        val row = StatusRows.reduced(
            ids,
            StatusRows.Protections(usageAccess = true, overlay = true, notifications = true, location = false,
                deviceAdmin = false, batteryUnrestricted = false, supervisionState = "start_refused"),
            iso,
        )
        assertEquals("start_refused", row.getString("supervision_state"))
        assertFalse(row.getBoolean("perm_device_admin"))
        assertFalse(row.getBoolean("battery_unrestricted"))
        assertTrue(row.getBoolean("perm_notifications"))
        assertEquals("appareil-test", row.getString("device_id"))
        assertEquals(iso, row.getString("captured_at"))
        // Signal de transparence : aucune donnée collectée.
        listOf("battery_level", "is_charging", "storage_total_bytes", "storage_free_bytes").forEach { assertFalse(row.has(it)) }
    }

    @Test fun notificationsOffOverridesTheGeneralPermission() {
        // Canal « supervision » coupé alors que l'autorisation générale est accordée.
        val row = StatusRows.reduced(ids, StatusRows.Protections(notifications = true, supervisionState = "active"), iso, notificationsOff = true)
        assertFalse(row.getBoolean("perm_notifications"))
    }

    @Test fun unknownValuesAreExplicitNulls() {
        // PostgREST exige le même jeu de clés : une valeur inconnue est NULL, pas absente.
        val row = StatusRows.reduced(ids, StatusRows.Protections(), iso)
        listOf("perm_usage_access", "perm_overlay", "perm_notifications", "perm_location",
            "perm_device_admin", "battery_unrestricted", "supervision_state").forEach {
            assertTrue(it, row.has(it) && row.isNull(it))
        }
    }

    @Test fun legacyServerFallbackDropsOnlyTheNewColumns() {
        val row = StatusRows.putProtections(
            JSONObject().put("device_id", "appareil-test").put("battery_level", 80),
            StatusRows.Protections(usageAccess = true, deviceAdmin = true, batteryUnrestricted = true, supervisionState = "active"),
        )
        val legacy = StatusRows.withoutLot13dColumns(row)
        StatusRows.LOT13D_COLUMNS.forEach { assertFalse(legacy.has(it)) }
        assertEquals(80, legacy.getInt("battery_level"))
        assertTrue(legacy.getBoolean("perm_usage_access"))
        // L'original n'est pas modifié.
        assertTrue(row.has("supervision_state"))
        assertTrue(StatusRows.shouldRetryWithoutLot13dColumns("http_400"))
        assertFalse(StatusRows.shouldRetryWithoutLot13dColumns("http_403"))
        assertFalse(StatusRows.shouldRetryWithoutLot13dColumns("http_0"))
    }
}
