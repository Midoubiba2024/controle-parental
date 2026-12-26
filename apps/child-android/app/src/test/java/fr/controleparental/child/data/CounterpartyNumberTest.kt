package fr.controleparental.child.data

import android.provider.CallLog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Tests de la fonction PURE « numéro du journal → numéro à envoyer, ou null » (LOT 10b,
 * LOT 38). Un appel anonyme (numéro absent, vide, privé, masqué) ne doit JAMAIS avoir un
 * correspondant commun : sinon la console regrouperait tous les appels masqués sous un faux
 * correspondant. Le code est calculé par le serveur (38_appels_accord_test.sql).
 *
 * Numéros FICTIFS uniquement (plage réservée à la fiction en France : 01 99 00 xx xx).
 */
class CounterpartyNumberTest {

    private val allowed = CallLog.Calls.PRESENTATION_ALLOWED
    private val fakeNumber = "+33199001234"
    private val otherFakeNumber = "+33199005678"

    @Test fun normalNumberIsSentWithOneSingleSpelling() {
        assertEquals(fakeNumber, CounterpartyNumber.toSend(fakeNumber, allowed))
        assertEquals(fakeNumber, CounterpartyNumber.toSend("  $fakeNumber ", allowed))
        assertEquals(fakeNumber, CounterpartyNumber.toSend("01 99 00 12 34", allowed))
        assertEquals(fakeNumber, CounterpartyNumber.toSend("0033199001234", allowed))
    }

    @Test fun differentNumbersStayDifferent() {
        assertNotEquals(CounterpartyNumber.toSend(fakeNumber, allowed), CounterpartyNumber.toSend(otherFakeNumber, allowed))
    }

    @Test fun absentOrBlankNumberGivesNull() {
        assertNull(CounterpartyNumber.toSend(null, allowed))
        assertNull(CounterpartyNumber.toSend("", allowed))
        assertNull(CounterpartyNumber.toSend("   ", allowed))
    }

    @Test fun hiddenPresentationsGiveNullEvenWithANumber() {
        for (p in listOf(
            CallLog.Calls.PRESENTATION_RESTRICTED,
            CallLog.Calls.PRESENTATION_UNKNOWN,
            CallLog.Calls.PRESENTATION_PAYPHONE,
            CallLog.Calls.PRESENTATION_UNAVAILABLE,
        )) {
            assertNull("présentation $p", CounterpartyNumber.toSend(fakeNumber, p))
            assertNull("présentation $p", CounterpartyNumber.toSend("", p))
        }
    }

    @Test fun legacyPrivateMarkersGiveNull() {
        for (marker in listOf("-1", "-2", "-3", " -2 ")) {
            assertNull("marqueur « $marker »", CounterpartyNumber.toSend(marker, allowed))
        }
    }

    @Test fun missingPresentationColumnFallsBackOnTheNumber() {
        val notRead = CounterpartyNumber.PRESENTATION_NOT_READ
        assertEquals(fakeNumber, CounterpartyNumber.toSend(fakeNumber, notRead))
        assertNull(CounterpartyNumber.toSend("", notRead))
        assertNull(CounterpartyNumber.toSend("-2", notRead))
    }

    @Test fun anonymousCallsNeverShareAFakeCounterparty() {
        // Avant le LOT 10b, deux appels masqués recevaient le MÊME code.
        assertNull(CounterpartyNumber.toSend(null, CallLog.Calls.PRESENTATION_RESTRICTED))
        assertNull(CounterpartyNumber.toSend("", CallLog.Calls.PRESENTATION_UNKNOWN))
    }
}
