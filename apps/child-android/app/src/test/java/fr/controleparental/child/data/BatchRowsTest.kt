package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Tests de la construction PURE des lots PostgREST (LOT 10b). PostgREST rejette un
 * lot entier si ses objets n'ont pas tous le même jeu de clés (PGRST102). Deux cas :
 *  - colonne qui DOIT valoir NULL (removed_at, catégorie de domaine inconnue, numéro
 *    d'un appel masqué…) : clé PRÉSENTE avec null ;
 *  - colonne FACULTATIVE d'un upsert en fusion (app_label, category, installed_at) :
 *    clé RETIRÉE si inconnue (pas d'écrasement par NULL), puis un upsert par jeu de
 *    clés (groupByKeys), chaque sous-lot restant homogène.
 *
 * Données FICTIVES uniquement (identifiants et paquets d'exemple).
 */
class BatchRowsTest {

    private val ids = BatchRows.base("famille-test", "enfant-test", "appareil-test")

    @Test fun unknownLabelOrCategoryIsDroppedSoAKnownValueIsNotOverwritten() {
        val rows = listOf(
            UsageStatsCollector.UsageRow("2026-01-15", "org.exemple.jeu", "Jeu", "game", 60_000, 3, 1_000L),
            UsageStatsCollector.UsageRow("2026-01-15", "org.exemple.inconnu", null, null, 1_000, 1, 2_000L),
            UsageStatsCollector.UsageRow("2026-01-16", "org.exemple.jeu", "Jeu", "game", 5_000, 1, 3_000L),
        ).map { BatchRows.usage(ids, it) }
        assertFalse(rows[1].containsKey("app_label"))
        assertFalse(rows[1].containsKey("category"))
        // Un upsert par jeu de clés : chaque sous-lot est homogène (PGRST102).
        val groups = BatchRows.groupByKeys(rows)
        assertEquals(2, groups.size)
        assertEquals(listOf(2, 1), groups.map { it.size })
        assertTrue(groups.all { BatchRows.haveSameKeys(it) })
    }

    @Test fun inventoryNeverDropsRemovedAtAndSendsUnknownInstallDateAsNull() {
        val rows = listOf(
            AppInventoryCollector.AppRow("org.exemple.dessin", "Dessin", "image", false, 1_700_000_000_000L),
            AppInventoryCollector.AppRow("org.exemple.systeme", null, null, true, null),
        ).map { BatchRows.inventory(ids, it, seenAtMs = 1_700_000_100_000L) }
        // LOT 21 (relecture N12) : date inconnue (avant l'appairage, dans une coupure) envoyée
        // NULL — elle efface une date envoyée par une version précédente de l'appli.
        assertTrue(rows[1].containsKey("installed_at"))
        assertNull(rows[1]["installed_at"])
        assertTrue(rows.all { it.containsKey("removed_at") && it["removed_at"] == null })
        assertTrue(BatchRows.groupByKeys(rows).all { BatchRows.haveSameKeys(it) })
    }

    @Test fun anonymousCallKeepsTheNumberKeyWithNull() {
        val rows = listOf(
            CallLogCollector.CallRow("incoming", "+33639980001", 30_000, 1_000L),
            CallLogCollector.CallRow("missed", null, 0, 2_000L),
        ).map { BatchRows.call(it) }
        assertTrue(BatchRows.haveSameKeys(rows))
        assertTrue(rows[1].containsKey("number"))
        assertNull(rows[1]["number"])
    }

    @Test fun callCarriesNoIdentity() {
        // LOT 38 : la famille, l'enfant et l'appareil viennent de la session, pas de la ligne.
        val row = BatchRows.call(CallLogCollector.CallRow("outgoing", "+33639980001", 5_000, 1_000L))
        assertEquals(listOf("number", "direction", "duration_ms", "occurred_at"), row.keys.toList())
        assertEquals("1970-01-01T00:00:01Z", row["occurred_at"])
    }

    @Test fun domainEventsKeepTheSameKeysWhenCategoryIsUnknown() {
        val rows = listOf(
            BatchRows.domainEvent(ids, "bloque.example", "adult", "blocked", "2026-01-15T10:00:00Z"),
            BatchRows.domainEvent(ids, "recherche.example", null, "rewritten", "2026-01-15T10:01:00Z"),
        )
        assertTrue(BatchRows.haveSameKeys(rows))
        assertNull(rows[1]["category"])
    }

    @Test fun safetySignalsAlwaysCarrySourceAppKey() {
        val withApp = BatchRows.safetySignal(ids, "harassment", "high", 2, "2026-01-15T10:00:00Z", "org.exemple.chat")
        val withoutApp = BatchRows.safetySignal(ids, "drugs", "low", 1, "2026-01-15T10:00:00Z", "  ")
        assertTrue(BatchRows.haveSameKeys(listOf(withApp, withoutApp)))
        assertNull(withoutApp["source_app"])
        assertEquals(200, BatchRows.safetySignal(ids, "drugs", "low", 1, "t", "x".repeat(300))["source_app"].toString().length)
    }

    @Test fun everyRowStartsWithTheIdentityColumns() {
        val rows = listOf(
            BatchRows.usage(ids, UsageStatsCollector.UsageRow("2026-01-15", "org.exemple.jeu", null, null, 1_000, 1, 1_000L)),
            BatchRows.inventory(ids, AppInventoryCollector.AppRow("org.exemple.jeu", null, null, false, null), seenAtMs = 1_000L),
            BatchRows.domainEvent(ids, "bloque.example", null, "blocked", "2026-01-15T10:00:00Z"),
            BatchRows.safetySignal(ids, "drugs", "low", 1, "2026-01-15T10:00:00Z", null),
        )
        for (row in rows) {
            assertEquals(listOf("family_id", "child_id", "device_id"), row.keys.take(3))
            assertEquals("enfant-test", row["child_id"])
        }
    }

    @Test fun nullBecomesJsonNullAndTheKeyStaysPresent() {
        val arr = BatchRows.toJsonArray(listOf(BatchRows.call(CallLogCollector.CallRow("missed", null, 0, 0L))))
        val o = arr.getJSONObject(0)
        assertTrue(o.has("number"))
        assertTrue(o.isNull("number"))
        assertEquals(org.json.JSONObject.NULL, o.get("number"))
    }

    @Test(expected = IllegalStateException::class)
    fun heterogeneousBatchIsRefused() {
        BatchRows.toJsonArray(listOf(mapOf("a" to 1, "b" to null), mapOf("a" to 2)))
    }

    @Test fun heterogeneousBatchIsDetected() {
        assertFalse(BatchRows.haveSameKeys(listOf(mapOf("a" to 1, "b" to null), mapOf("a" to 2))))
        assertTrue(BatchRows.haveSameKeys(emptyList()))
    }

    @Test fun isoIsUtcAndLocaleIndependent() {
        assertEquals("1970-01-01T00:00:01Z", BatchRows.iso(1_000L))
    }
}
