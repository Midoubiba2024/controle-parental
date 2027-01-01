package fr.controleparental.child.location

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SosVibrationTest {
    @Test fun uneSeuleVibrationParSosQuelQueSoitLePremierALireLaReponse() {
        val contexte = ApplicationProvider.getApplicationContext<Context>()
        val service = SosFollowStore(contexte)
        val ecran = SosFollowStore(contexte)
        val vu = SosDelivery.Snapshot("active", notified = true, seen = true, acked = false, ended = false, canNotify = true)
        val aide = vu.copy(acked = true)
        val vibrations = mutableListOf<String>()
        fun lire(suivi: SosFollowStore, id: String, etat: SosDelivery.Snapshot) {
            suivi.signalHelpOnce(id, etat) { vibrations += id }
        }
        lire(service, "premier", vu)
        lire(ecran, "clos", aide.copy(ended = true))
        lire(service, "deja-lu", aide.copy(ackShown = true))
        assertEquals(emptyList<String>(), vibrations)
        lire(service, "premier", aide)
        lire(ecran, "premier", aide)
        lire(SosFollowStore(contexte), "premier", aide)
        lire(ecran, "second", aide)
        lire(service, "second", aide)
        lire(service, "premier", aide)
        assertEquals(listOf("premier", "second"), vibrations)
    }
}
