package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.ui.model.ParentMessageUi
import fr.controleparental.child.ui.model.ParentMessages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime
import java.time.ZoneId

/**
 * LOT 24 — « Message de tes parents · 01:22 — couc salut » restait affiché en permanence,
 * même après un retrait et un nouvel appairage (constat PROD du 10/12/2026).
 */
class ParentMessagesTest {

    private val paris = ZoneId.of("Europe/Paris")
    private fun ms(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()
    private fun msg(id: String, sentIso: String?) = ParentMessageUi(id, "couc salut", null, sentIso?.let(::ms))

    @Test
    fun `nouvel appairage - aucun message de l'appairage précédent`() {
        val message = ms("2026-12-09T00:22:00Z")             // nuit du 09/12, ANCIEN appairage
        val repairage = ms("2026-12-10T21:45:00Z")
        val floor = ParentMessages.floorMs(null, repairage)
        assertTrue("le message de l'ancien appairage n'est plus lu", message < floor)
        assertEquals("tolérance d'horloge d'une minute seulement", repairage - 60_000, floor)
        // Filigrane plus récent que l'appairage : il l'emporte (pas de message notifié deux fois).
        assertEquals(ms("2026-12-10T22:00:00Z"), ParentMessages.floorMs("2026-12-10T22:00:00Z", repairage))
        // Enrôlement ancien sans date d'appairage : comportement d'avant (depuis le début).
        assertEquals(0L, ParentMessages.floorMs(null, 0L))
    }

    @Test
    fun `lecture des messages bornée à l'appairage courant (accueil et notifications)`() {
        val src = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/enforce/PolicyClient.kt")
        val fn = src.substringAfter("suspend fun newParentMessages(").substringBefore("\n    }\n")
        assertTrue(fn.contains("ParentMessages.floorMs(sinceIso, store.enrolledAt)"))
        assertTrue("plus de lecture « depuis 1970 »", !fn.contains("1970-01-01"))
    }

    @Test
    fun `carte mise en avant - le dernier message, pendant 24 h au plus`() {
        val now = ms("2026-12-10T21:50:00Z")
        val recent = listOf(msg("a", "2026-12-10T08:00:00Z"), msg("b", "2026-12-10T21:00:00Z"))
        assertEquals("b", ParentMessages.highlightedId(recent, now))
        val vieux = listOf(msg("a", "2026-12-09T00:22:00Z"))
        assertNull("plus de 24 h : plus mis en avant (consultable, replié)", ParentMessages.highlightedId(vieux, now))
        assertNull(ParentMessages.highlightedId(listOf(msg("x", null)), now))
        assertNull(ParentMessages.highlightedId(emptyList(), now))
        assertEquals("pile 24 h moins 1 ms", "c",
            ParentMessages.highlightedId(listOf(msg("c", "2026-12-09T21:50:00.001Z")), now))
    }

    @Test
    fun `date - jamais l'heure seule pour un autre jour`() {
        val now = ms("2026-12-10T21:50:00Z")                  // 22:50 à Paris
        val aujourdhui = ParentMessages.whenOf(ms("2026-12-10T20:00:00Z"), now, paris)
        assertEquals(ParentMessages.Day.TODAY, aujourdhui.day)
        assertEquals(21 * 60, aujourdhui.minuteOfDay)
        val hier = ParentMessages.whenOf(ms("2026-12-09T22:30:00Z"), now, paris)   // 23:30 le 09/12
        assertEquals(ParentMessages.Day.YESTERDAY, hier.day)
        val avant = ParentMessages.whenOf(ms("2026-12-08T00:22:00Z"), now, paris)  // 01:22 le 08/12
        assertEquals(ParentMessages.When(ParentMessages.Day.OTHER, 8, 12, 60 + 22), avant)
        // 01:22 le 09/12 (heure de Paris) vu le 10/12 : « hier à 01:22 ».
        assertEquals(ParentMessages.Day.YESTERDAY, ParentMessages.whenOf(ms("2026-12-09T00:22:00Z"), now, paris).day)
    }

    @Test
    fun `désenrôlement - aucun état de message ne survit`() {
        val store = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/data/SupervisionStore.kt")
        assertTrue("filigrane des messages effacé au retrait", store.contains(".remove(KEY_MSG_WM)"))
    }
}
