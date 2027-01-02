package fr.controleparental.child.enforce

import fr.controleparental.child.ui.model.RulesSummary
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class EveningTest {
    private val zone = ZoneId.of("Europe/Paris")

    // Relu depuis le JSON du cache, sans réseau ni nouvelle réponse du serveur.
    private fun cached(start: String, end: String): RuleSet = PolicyClient.parseRuleSet(JSONObject("""
        {"schedules":[{"kind":"downtime","windows":[{"id":"soir","dowMask":127,"startMinute":1200,"endMinute":420}]}],
         "evening":{"window_id":"soir","starts_at":"$start","ends_at":"$end","time_zone":"Europe/Paris","note":"Film en famille"}}
    """))

    private fun decide(rules: RuleSet, iso: String, pkg: String = "jeu", pause: Boolean = false) =
        PolicyEngine.evaluate(pkg, null, rules, PolicyEngine.Clock.from(Instant.parse(iso).atZone(zone)),
            false, pause, 0, 0, 0, setOf("composeur", "sos"), null)

    @Test fun minuitHorsLignePuisRetourALaMinutePrevue() {
        val rules = cached("2027-01-02T19:00Z", "2027-01-02T23:30Z")
        assertFalse(decide(rules, "2027-01-02T23:05:00Z").blocked)
        assertEquals(2, decide(rules, "2027-01-02T23:28:00Z").scheduleInMinutes)
        assertTrue(decide(rules, "2027-01-02T23:30:00Z").blocked)
        assertTrue(decide(rules, "2027-01-03T19:00:00Z").blocked)
        assertTrue(decide(rules.copy(evening = null), "2027-01-02T23:05:00Z").blocked)
        assertTrue(decide(rules, "2027-01-02T23:05:00Z", pause = true).blocked)
        for (pkg in listOf("composeur", "sos")) assertFalse(decide(rules, "2027-01-02T23:30:00Z", pkg, true).blocked)
        val other = ScheduleData("autre", "blocked", listOf(ScheduleWindowData(127, 0, 60, "autre")))
        assertTrue(decide(rules.copy(schedules = rules.schedules + other), "2027-01-02T23:05:00Z").blocked)
        fun summary(iso: String) = RulesSummary.of(rules, { null }, null, nowMs = Instant.parse(iso).toEpochMilli())
        assertTrue(summary("2027-01-02T18:00:00Z").evening.toString().contains("Film en famille"))
        assertNull(summary("2027-01-02T23:30:00Z").evening)
    }

    @Test fun heureSauteeEtHeureRepetee() {
        val spring = cached("2027-03-27T19:00Z", "2027-03-28T01:02Z")
        val warning = decide(spring, "2027-03-28T00:59:00Z")
        assertEquals(3, warning.scheduleInMinutes)
        assertEquals(182, warning.scheduleStartMinuteOfDay)
        val fall = cached("2027-10-30T18:00Z", "2027-10-31T01:30Z")
        assertFalse(decide(fall, "2027-10-31T00:30:00Z").blocked)
        assertTrue(decide(fall, "2027-10-31T01:30:00Z").blocked)
    }
}
