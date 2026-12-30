package fr.controleparental.child.enforce

import android.content.ActivityNotFoundException
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DialerIntentTest {

    @Test fun `le 112 devient l'intent de base d'une tâche vidée, avec repli`() {
        val intents = DialerIntent.intents("112", locked = false, callInProgress = false)

        assertEquals(2, intents.size)
        assertEquals(Intent.ACTION_DIAL, intents[0].action)
        assertEquals("tel:112", intents[0].dataString)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, intents[0].flags)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intents[1].flags)
        assertEquals("tel:112", intents[1].dataString)
    }

    @Test fun `l'ouverture sans numéro ne fabrique aucune adresse`() {
        val intent = DialerIntent.intents(null, locked = false, callInProgress = false).first()

        assertEquals(Intent.ACTION_DIAL, intent.action)
        assertNull(intent.data)
    }

    @Test fun `l'écran verrouillé essaie le composeur d'urgence puis le composeur ordinaire`() {
        val intents = DialerIntent.intents("112", locked = true, callInProgress = false)

        assertEquals(4, intents.size)
        assertEquals(listOf(
            "com.android.phone.EmergencyDialer.DIAL",
            "com.android.phone.EmergencyDialer.DIAL",
            Intent.ACTION_DIAL,
            Intent.ACTION_DIAL,
        ), intents.map { it.action })
        assertTrue(intents.all { it.dataString == "tel:112" })
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, intents[0].flags)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intents[1].flags)
    }

    @Test fun `un échec avec CLEAR_TASK est suivi de NEW_TASK seul`() {
        val lances = mutableListOf<Intent>()

        val ouvert = DialerIntent.open("112", locked = false, callInProgress = false) {
            lances += it
            if (lances.size == 1) throw ActivityNotFoundException()
        }

        assertTrue(ouvert)
        assertEquals(2, lances.size)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, lances[0].flags)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, lances[1].flags)
    }

    @Test fun `l'échec total est rendu après les deux tentatives`() {
        val lances = mutableListOf<Intent>()

        val ouvert = DialerIntent.open("112", locked = false, callInProgress = false) {
            lances += it
            throw SecurityException()
        }

        assertFalse(ouvert)
        assertEquals(2, lances.size)
    }

    @Test fun `un appel fictif en cours interdit de vider sa tâche`() {
        val intents = DialerIntent.intents(NUMERO_FICTIF, locked = true, callInProgress = true)

        assertEquals(2, intents.size)
        assertTrue(intents.all { it.flags == Intent.FLAG_ACTIVITY_NEW_TASK })
        assertTrue(intents.all { it.dataString == "tel:$NUMERO_FICTIF" })
    }

    @Test fun `un composeur avérément disparu est rouvert une fois`() {
        for (premierPlan in listOf(DialerIntent.Foreground.OTHER, DialerIntent.Foreground.OWN_APP)) {
            assertTrue(DialerIntent.shouldRetry(premierPlan, callInProgress = false, alreadyRetried = false))
        }
    }

    @Test fun `un composeur visible n'est jamais rouvert`() {
        assertFalse(DialerIntent.shouldRetry(DialerIntent.Foreground.DIALER, callInProgress = false, alreadyRetried = false))
    }

    @Test fun `un appel en cours interdit la reprise`() {
        assertFalse(DialerIntent.shouldRetry(DialerIntent.Foreground.OTHER, callInProgress = true, alreadyRetried = false))
    }

    @Test fun `un premier plan inconnu interdit la reprise`() {
        assertFalse(DialerIntent.shouldRetry(DialerIntent.Foreground.UNKNOWN, callInProgress = false, alreadyRetried = false))
    }

    @Test fun `la reprise n'est jamais répétée`() {
        assertFalse(DialerIntent.shouldRetry(DialerIntent.Foreground.OTHER, callInProgress = false, alreadyRetried = true))
    }

    private companion object {
        const val NUMERO_FICTIF = "0199001234"
    }
}
