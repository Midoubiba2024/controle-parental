package fr.controleparental.child.data

import fr.controleparental.child.enforce.CommandPolicy
import fr.controleparental.child.location.SosDelivery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Intégration LOT 13d + LOT 14 — une erreur de JETON pendant un appel RPC
 * (`SupabaseClient.rpcCall` : `auth_<code>`, ex. un `http_404` renvoyé par un portail
 * captif pendant le rafraîchissement) n'est JAMAIS prise pour une réponse de la RPC
 * elle-même : ni « fonction absente » (repli sur l'ancienne lecture des commandes,
 * oubli de la confirmation « Aide en route »), ni un verdict sur l'appareil.
 * Seule une réponse HTTP de la RPC (`http_404`, `http_404:PGRST202`) signe une RPC
 * absente. Codes fictifs.
 */
class RpcTokenErrorTest {

    private val tokenErrors = listOf("auth_http_404", "auth_http_404:PGRST202", "auth_session_lost", "auth_not_enrolled", "auth_http_0")

    @Test
    fun tokenErrorsNeverTriggerTheLegacyCommandsRead() {
        for (code in tokenErrors) assertFalse(code, CommandPolicy.pullFallsBackToLegacy(code))
        assertTrue(CommandPolicy.pullFallsBackToLegacy("http_404"))
        assertTrue(CommandPolicy.pullFallsBackToLegacy("http_404:PGRST202"))
    }

    @Test
    fun tokenErrorsAreNeverAMissingSosRpc() {
        for (code in tokenErrors) assertFalse(code, SosDelivery.rpcMissing(code))
        assertTrue(SosDelivery.rpcMissing("http_404"))
        assertTrue(SosDelivery.rpcMissing("http_404:PGRST202"))
    }

    @Test
    fun tokenErrorsGiveNoVerdictOnTheDevice() {
        for (code in tokenErrors) {
            val rpc = DeviceCheck.Reply.Error(code)
            // Pas de repli sur la lecture de devices (réservé à une RPC absente) : inconnu.
            assertFalse(code, DeviceCheck.needsDevicesRead(rpc))
            assertEquals(code, DeviceCheck.Verdict.UNKNOWN, DeviceCheck.classify(rpc, null, sameEnrollment = true))
        }
        assertTrue(DeviceCheck.needsDevicesRead(DeviceCheck.Reply.Error("http_404:PGRST202")))
    }
}
