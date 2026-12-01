package fr.controleparental.child.data

import fr.controleparental.child.data.DeviceCheck.Verdict
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13d (S2) — l'appareil est-il retiré ? SEUL `{"state":"removed"}` avec une raison
 * connue (RPC `device_supervision_state`) mène au retrait du statut de propriétaire de
 * l'appareil, étape IRRÉVERSIBLE. Réponses fictives.
 */
class DeviceCheckTest {

    private fun ok(body: String) = DeviceCheck.Reply.Ok(body)
    private fun err(code: String) = DeviceCheck.Reply.Error(code)
    private fun classify(rpc: DeviceCheck.Reply, devices: DeviceCheck.Reply? = null, same: Boolean = true) =
        DeviceCheck.classify(rpc, devices, sameEnrollment = same)

    private val emptyRows = ok("[]")
    private val revokedRow = ok("""[{"id":"appareil-test","revoked_at":"2026-12-01T10:00:00+00:00"}]""")
    private val activeRow = ok("""[{"id":"appareil-test","revoked_at":null}]""")

    @Test fun removedWithAKnownReasonIsTheOnlyRemoval() {
        listOf("parent_removed", "erased").forEach { reason ->
            val rpc = ok("""{"state":"removed","reason":"$reason"}""")
            assertFalse(DeviceCheck.needsDevicesRead(rpc))
            assertEquals(Verdict.REMOVED, classify(rpc))
            // La lecture de `devices` n'est pas consultée.
            assertEquals(Verdict.REMOVED, classify(rpc, activeRow))
        }
    }

    @Test fun activeIsActive() {
        val rpc = ok("""{"state":"active"}""")
        assertFalse(DeviceCheck.needsDevicesRead(rpc))
        assertEquals(Verdict.ACTIVE, classify(rpc))
    }

    @Test fun unknownStateFallsBackToTheLot12Read() {
        val rpc = ok("""{"state":"unknown"}""")
        assertTrue(DeviceCheck.needsDevicesRead(rpc))
        // Tableau vide ou revoked_at : retiré SANS rendre le statut (comportement LOT 12).
        assertEquals(Verdict.REVOKED, classify(rpc, emptyRows))
        assertEquals(Verdict.REVOKED, classify(rpc, revokedRow))
        assertEquals(Verdict.ACTIVE, classify(rpc, activeRow))
        // Lecture impossible ou illisible : rien.
        assertEquals(Verdict.UNKNOWN, classify(rpc, null))
        assertEquals(Verdict.UNKNOWN, classify(rpc, err("http_0")))
        assertEquals(Verdict.UNKNOWN, classify(rpc, err("http_403:42501")))
        assertEquals(Verdict.UNKNOWN, classify(rpc, ok("<html>")))
        assertEquals(Verdict.UNKNOWN, classify(rpc, ok("""{"id":"appareil-test"}""")))
        assertEquals(Verdict.UNKNOWN, classify(rpc, ok("""["appareil-test"]""")))
    }

    @Test fun missingRpcFallsBackToTheLot12Read() {
        // Migration pas encore appliquée : PostgREST répond 404 / PGRST202.
        listOf("http_404:PGRST202", "http_404").forEach { code ->
            assertTrue(DeviceCheck.needsDevicesRead(err(code)))
            assertEquals(Verdict.REVOKED, classify(err(code), emptyRows))
            assertEquals(Verdict.ACTIVE, classify(err(code), activeRow))
        }
    }

    @Test fun removedWithoutAKnownReasonNeverRelinquishes() {
        // Réponse hors contrat : pas d'étape irréversible ; repli sur la lecture LOT 12.
        listOf(
            """{"state":"removed"}""",
            """{"state":"removed","reason":null}""",
            """{"state":"removed","reason":"autre"}""",
            """{"state":"removed","reason":1}""",
        ).forEach { body ->
            assertTrue(body, DeviceCheck.needsDevicesRead(ok(body)))
            assertEquals(body, Verdict.REVOKED, classify(ok(body), emptyRows))
            assertEquals(body, Verdict.ACTIVE, classify(ok(body), activeRow))
            assertEquals(body, Verdict.UNKNOWN, classify(ok(body), null))
        }
    }

    @Test fun networkSessionAndServerErrorsChangeNothing() {
        listOf(
            "http_0", "http_401", "http_401:PGRST301", "http_403", "http_403:42501", "http_400:22P02",
            "http_500", "http_502", "http_503:PGRST001", "refresh_http_502", "refresh_over_request_rate_limit",
            "session_lost", "not_enrolled", "http_4040", "",
        ).forEach { code ->
            assertFalse(code, DeviceCheck.needsDevicesRead(err(code)))
            // Même avec une lecture `devices` vide sous la main : rien.
            assertEquals(code, Verdict.UNKNOWN, classify(err(code), emptyRows))
        }
    }

    @Test fun malformedRepliesChangeNothing() {
        listOf("", "pas du json", "null", "[]", """[{"state":"removed","reason":"erased"}]""", "{}",
            """{"state":1}""", """{"state":null}""", """{"state":"paused"}""", """{"state":"REMOVED","reason":"erased"}""",
            """{"etat":"removed","reason":"erased"}""",
        ).forEach { body ->
            assertFalse(body, DeviceCheck.needsDevicesRead(ok(body)))
            assertEquals(body, Verdict.UNKNOWN, classify(ok(body), emptyRows))
        }
    }

    @Test fun enrollmentChangedDuringTheCallChangesNothing() {
        // Nouvel appairage pendant la vérification : la réponse concerne l'ANCIEN appareil.
        assertEquals(Verdict.UNKNOWN, classify(ok("""{"state":"removed","reason":"parent_removed"}"""), same = false))
        assertEquals(Verdict.UNKNOWN, classify(ok("""{"state":"unknown"}"""), emptyRows, same = false))
        assertEquals(Verdict.UNKNOWN, classify(err("http_404:PGRST202"), revokedRow, same = false))
        assertEquals(Verdict.UNKNOWN, classify(ok("""{"state":"active"}"""), same = false))
    }

    // --- Format des erreurs de SupabaseClient (contrat commun) -------------------

    @Test fun errorCodeCarriesThePostgrestCode() {
        assertEquals(
            "http_400:PGRST204",
            PostgrestErrors.code(400, """{"code":"PGRST204","details":null,"hint":null,"message":"Could not find the 'is_device_owner' column of 'device_status' in the schema cache"}"""),
        )
        assertEquals("http_400:22P02", PostgrestErrors.code(400, """{"code":"22P02","message":"invalid input value for enum"}"""))
        assertEquals("http_400:55000", PostgrestErrors.code(400, """{"code":"55000","message":"command already closed"}"""))
        assertEquals("http_403:42501", PostgrestErrors.code(403, """{"code":"42501","message":"new row violates row-level security policy"}"""))
        assertEquals("http_404:PGRST202", PostgrestErrors.code(404, """{"code":"PGRST202","message":"Could not find the function"}"""))
    }

    @Test fun errorCodeWithoutAUsableCodeIsTheBareStatus() {
        assertEquals("http_0", PostgrestErrors.code(0, ""))
        assertEquals("http_502", PostgrestErrors.code(502, "<html>Bad Gateway</html>"))
        assertEquals("http_500", PostgrestErrors.code(500, null))
        assertEquals("http_400", PostgrestErrors.code(400, "[]"))
        assertEquals("http_400", PostgrestErrors.code(400, "{}"))
        // `code` numérique (passerelle, GoTrue) : ce n'est pas un code PostgREST.
        assertEquals("http_401", PostgrestErrors.code(401, """{"code":401,"msg":"jwt expired"}"""))
        // Jamais de texte libre dans le code (séparateur, espaces, longueur).
        assertEquals("http_400", PostgrestErrors.code(400, """{"code":"a b:c"}"""))
        assertEquals("http_400", PostgrestErrors.code(400, """{"code":""}"""))
        assertEquals("http_400", PostgrestErrors.code(400, """{"code":"${"X".repeat(40)}"}"""))
    }

    @Test fun statusAndCodeAreReadBack() {
        assertEquals(400, PostgrestErrors.status("http_400:PGRST204"))
        assertEquals(404, PostgrestErrors.status("http_404"))
        assertEquals(0, PostgrestErrors.status("http_0"))
        assertNull(PostgrestErrors.status("refresh_http_400"))
        assertNull(PostgrestErrors.status("not_enrolled"))
        assertNull(PostgrestErrors.status("http_4x"))
        assertEquals("PGRST204", PostgrestErrors.pgCode("http_400:PGRST204"))
        assertNull(PostgrestErrors.pgCode("http_400"))
        assertNull(PostgrestErrors.pgCode("refresh_http_400:PGRST204"))
        // Préfixe `http_<statut>` : reste vrai avec le suffixe (appelants en startsWith).
        assertTrue("http_404:PGRST202".startsWith("http_404"))
    }
}
