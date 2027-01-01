package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Limite commune au téléphone et à la tablette (migration 0100). */
class SharedUsageTest {

    private val day = "2026-12-26"
    private val local = QuotaUsage.Totals(30 * MIN, mapOf("game" to 20 * MIN))
    private val tablet = SharedUsage.Others(day, 1, 45 * MIN, mapOf("game" to 15 * MIN, "video" to 30 * MIN), mapOf("com.jeu" to 15 * MIN))

    @Test fun theOtherDeviceCountsInTheDayTheCategoryAndTheApp() {
        val t = SharedUsage.total(local, tablet, day)
        assertEquals(75 * MIN, t.totalMs)
        assertEquals(mapOf("game" to 35 * MIN, "video" to 30 * MIN), t.byCategory)
        assertEquals(15 * MIN, SharedUsage.appMs(tablet, day, "com.jeu"))
        assertEquals(0L, SharedUsage.appMs(tablet, day, "com.autre"))
        assertEquals(45 * MIN, SharedUsage.othersMs(tablet, day))
    }

    @Test fun yesterdaysOrUnsharedTimeNeverCounts() {
        val tomorrow = "2026-12-27"
        assertEquals(local, SharedUsage.total(local, tablet, tomorrow))
        assertEquals(0L, SharedUsage.appMs(tablet, tomorrow, "com.jeu"))
        assertEquals(0L, SharedUsage.othersMs(tablet, tomorrow))
        assertEquals(local, SharedUsage.total(local, tablet.copy(devices = 0), day))
        assertEquals(local, SharedUsage.total(local, null, day))
    }

    @Test fun oneHourOnEachDeviceReachesATwoHourLimit() {
        val rules = RuleSet(
            AccessPolicyData("standard", 120, false, 0, 0, false, null, false, null, null),
            emptyMap(), emptyList(), emptyList(), emptyList(),
        )
        fun decide(totals: QuotaUsage.Totals) = PolicyEngine.evaluate(
            pkg = "com.jeu", category = null, rules = rules, clock = PolicyEngine.Clock(3, 600), vacationActive = false, pauseActive = false,
            usagePkgMs = 0, usageCatMs = 0, usageTotalMs = totals.totalMs, emergencyAllow = emptySet(), approvedPackages = null,
            essentialSystem = emptySet(), grace = GraceInput.NONE,
        )
        val hour = QuotaUsage.Totals(60 * MIN, emptyMap())
        assertFalse("seul, une heure sur deux", decide(hour).blocked)
        val both = decide(SharedUsage.total(hour, SharedUsage.Others(day, 1, 60 * MIN), day))
        assertTrue("une heure sur chaque appareil", both.blocked)
        assertEquals(BlockReason.LIMIT_GLOBAL, both.reason)
    }

    @Test fun exchangesOftenOnlyWhenAnotherDeviceCountsAndThisOneIsInUse() {
        val wall = 1_000_000_000L
        val share = SharedUsage.Share(day, 1, emptyMap(), emptyMap(), wall)
        assertFalse("rien compté encore", SharedUsage.due(100_000, 0, null, null, wall))
        assertTrue("première fois", SharedUsage.due(100_000, 0, null, share, wall))
        assertTrue(SharedUsage.due(100_000 + 60_000, 100_000, tablet, share, wall))
        assertFalse(SharedUsage.due(100_000 + 59_000, 100_000, tablet, share, wall))
        assertFalse("un seul appareil", SharedUsage.due(100_000 + 60_000, 100_000, tablet.copy(devices = 0), share, wall))
        assertFalse("écran éteint", SharedUsage.due(100_000 + 60_000, 100_000, tablet, share, wall + 200_000))
        assertTrue("de loin en loin", SharedUsage.due(100_000 + 600_000, 100_000, null, share, wall + 600_000))
    }

    @Test fun timeBeforeTodaysNewPairingCountsAndIsToldApart() {
        // 1 h 24 le matin sur l'ancien appairage, 34 min depuis : la limite de 1 h 30 est dépassée,
        // comme dans l'application des parents.
        val reply = """{"shared": true, "others": 1, "counted_ms": 5040000, "by_category": {"game": 5040000}, "by_app": {}, "active": 0, "earlier_ms": 5040000}"""
        val morning = SharedUsage.parseReply(reply, day)!!
        assertEquals(84 * MIN, morning.earlierMs)
        assertEquals(84 * MIN, SharedUsage.earlierMs(morning, day))
        assertEquals(0L, SharedUsage.earlierMs(morning, "2026-12-27"))
        assertEquals(118 * MIN, SharedUsage.total(QuotaUsage.Totals(34 * MIN, emptyMap()), morning, day).totalMs)
        assertEquals(morning, SharedUsage.parse(SharedUsage.serialize(morning)))
        val share = SharedUsage.Share(day, 1, emptyMap(), emptyMap(), 1_000_000_000L)
        assertFalse("un appareil retiré ne compte plus rien de nouveau", SharedUsage.due(160_000, 100_000, morning, share, 1_000_000_000L))
        assertTrue("avec une tablette appairée", SharedUsage.due(160_000, 100_000, morning.copy(devices = 2, active = 1), share, 1_000_000_000L))
        val ancienCache = """{"day":"$day","devices":1,"ms":60000,"categories":{},"apps":{}}"""
        assertEquals("cache de la version précédente", SharedUsage.Others(day, 1, MIN), SharedUsage.parse(ancienCache))
    }

    @Test fun requestReplyAndCacheRoundTrip() {
        val a = SharedUsage.args("appareil-1", SharedUsage.Share(day, 5, mapOf("game" to 5L), mapOf("com.jeu" to 5L), 0))
        assertEquals("appareil-1", a.getString("p_device"))
        assertEquals(day, a.getString("p_day"))
        assertEquals(5L, a.getLong("p_counted_ms"))
        assertEquals(5L, a.getJSONObject("p_by_app").getLong("com.jeu"))
        val reply = """{"shared": true, "others": 1, "counted_ms": 2700000, "by_category": {"game": 900000, "video": 1800000}, "by_app": {"com.jeu": 900000}}"""
        assertEquals(tablet, SharedUsage.parseReply(reply, day))
        assertEquals(tablet, SharedUsage.parse(SharedUsage.serialize(tablet)))
        assertEquals(SharedUsage.Others(day, 0), SharedUsage.parseReply("""{"shared": false, "others": 0}""", day))
        assertNull("réponse illisible : on garde l'ancienne", SharedUsage.parseReply("<html>", day))
        assertNull(SharedUsage.parse(null))
        assertNull(SharedUsage.parse("abîmé"))
    }

    private companion object { const val MIN = 60_000L }
}
