package fr.controleparental.child.location

import fr.controleparental.child.compliance.RepoFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 24 — Appui répété sur SOS : compté sur le même épisode, et nouvelle alerte aux
 * parents au plus une fois par 2 minutes et par SOS (le premier appui de relance alerte
 * toujours). L'enfant lit ce qui s'est réellement passé, jamais plus.
 */
class SosRealertTest {

    private val t0 = 1_800_000_000_000L

    @Test
    fun `une alerte au plus par 2 minutes - la première relance alerte toujours`() {
        assertTrue("aucune relance encore", SosRealert.due(null, t0))
        assertFalse(SosRealert.due(t0, t0 + 1_000))
        assertFalse(SosRealert.due(t0, t0 + SosRealert.WINDOW_MS - 1))
        assertTrue(SosRealert.due(t0, t0 + SosRealert.WINDOW_MS))
        // Rafale du constat (10 appuis en quelques secondes) : une seule nouvelle alerte.
        var last: Long? = null
        var alerts = 0
        (0 until 10).forEach { i ->
            val now = t0 + i * 1_000L
            if (SosRealert.due(last, now)) { alerts++; last = now }
        }
        assertEquals(1, alerts)
        // Appuis toutes les 30 s pendant 5 min : une alerte toutes les 2 min (0, 2, 4 min).
        last = null; alerts = 0
        (0..10).forEach { i ->
            val now = t0 + i * 30_000L
            if (SosRealert.due(last, now)) { alerts++; last = now }
        }
        assertEquals(3, alerts)
    }

    @Test
    fun `même règle que le serveur (migration 0084)`() {
        val sql = RepoFiles.text("supabase/migrations/0084_l24_sos_relance.sql")
        val rule = sql.substringAfter("create or replace function app.sos_realert_due(").substringBefore("$$;")
        assertTrue("fenêtre du serveur : 2 minutes", rule.contains("p_now - p_last >= interval '2 minutes'"))
        assertTrue("première relance toujours", rule.contains("p_last is null"))
        assertEquals(120_000L, SosRealert.WINDOW_MS)
    }

    @Test
    fun `lecture de la réponse du serveur`() {
        assertEquals(SosRealert.Result.Counted(3, alerted = true, afterHelp = false),
            SosRealert.parse("""{"repress_count":3,"alerted":true,"after_help":false,"last_repress_at":"2026-12-10T21:27:00Z"}"""))
        assertEquals(SosRealert.Result.Counted(4, alerted = false, afterHelp = true),
            SosRealert.parse("""{"repress_count":4,"alerted":false,"after_help":true}"""))
        assertEquals("SOS clos : nouvel épisode", SosRealert.Result.Resolved, SosRealert.parse("""{"error":"resolved"}"""))
        assertEquals(SosRealert.Result.Unknown, SosRealert.parse("""{"error":"not_found"}"""))
        assertEquals(SosRealert.Result.Unknown, SosRealert.parse(null))
        assertEquals(SosRealert.Result.Unknown, SosRealert.parse("<html>"))
        assertEquals(SosRealert.Result.Unknown, SosRealert.parse("{}"))
    }

    @Test
    fun `phrase de l'enfant - jamais « prévenus » sans téléphone de parent abonné`() {
        val alerted = SosRealert.Result.Counted(2, alerted = true, afterHelp = false)
        val counted = SosRealert.Result.Counted(3, alerted = false, afterHelp = false)
        assertEquals(SosRealert.Notice.ALERTED_AGAIN, SosRealert.notice(alerted, canNotify = true))
        assertEquals(SosRealert.Notice.ALREADY_ALERTED, SosRealert.notice(counted, canNotify = true))
        assertEquals(SosRealert.Notice.COUNTED_ONLY, SosRealert.notice(alerted, canNotify = false))
        assertEquals("état inconnu : on ne prétend rien", SosRealert.Notice.COUNTED_ONLY, SosRealert.notice(alerted, canNotify = null))
        assertEquals(SosRealert.Notice.UNKNOWN, SosRealert.notice(SosRealert.Result.Unknown, canNotify = true))
    }

    @Test
    fun `le geste SOS compte l'appui répété et repart en nouvel épisode si le SOS est clos`() {
        val src = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/ui/MyDataScreen.kt")
        val sos = src.substringAfter("override fun sos() {").substringBefore("override fun dial(")
        assertTrue(sos.contains("locationRepo.sosRepress(decision.id)"))
        assertTrue(sos.substringAfter("SosRealert.Result.Resolved ->").substringBefore("}").contains("sendNewSos()"))
        assertFalse("aucun délai dans le geste SOS", sos.contains("delay("))
    }
}
