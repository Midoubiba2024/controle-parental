package fr.controleparental.child.data

import android.provider.CallLog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * LOT 38 — Une ligne du journal d'appels, prête à partir ou écartée (fonction PURE). Un appel
 * d'urgence ou d'aide ne laisse AUCUNE trace : ni numéro, ni date, ni durée, ni type.
 * Numéros FICTIFS (06 39 98 xx xx) ; un numéro d'urgence n'est ici qu'un texte, jamais composé.
 */
class CallLogEntryTest {

    private val permis = CallLog.Calls.PRESENTATION_ALLOWED
    private val masque = CallLog.Calls.PRESENTATION_RESTRICTED

    private fun ligne(
        numero: String?, type: Int = CallLog.Calls.INCOMING_TYPE, presentation: Int = permis,
        urgenceAndroid: (String) -> Boolean = { false },
    ) = CallLogCollector.entry(7, numero, presentation, type, date = 1_000L, durationSec = 65, isEmergency = urgenceAndroid)

    @Test fun unAppelGardeSeulementTypeNumeroDureeEtDate() {
        assertEquals(CallLogCollector.Entry(7, CallLogCollector.CallRow("incoming", "+33639980001", 65_000, 1_000L)), ligne("06 39 98 00 01"))
    }

    @Test fun chaqueTypeDAppelASonMot() {
        val types = mapOf(
            CallLog.Calls.INCOMING_TYPE to "incoming", CallLog.Calls.OUTGOING_TYPE to "outgoing",
            CallLog.Calls.MISSED_TYPE to "missed", CallLog.Calls.REJECTED_TYPE to "rejected",
            CallLog.Calls.BLOCKED_TYPE to "blocked", CallLog.Calls.ANSWERED_EXTERNALLY_TYPE to "incoming",
        )
        for ((type, mot) in types) assertEquals(mot, ligne("0639980001", type).call!!.direction)
    }

    @Test fun rienNestGardeDUnAppelDUrgenceOuDAide() {
        val types = listOf(CallLog.Calls.INCOMING_TYPE, CallLog.Calls.OUTGOING_TYPE, CallLog.Calls.MISSED_TYPE)
        for (n in ProtectedNumbers.LIST) for (type in types) assertNull("« $n »", ligne(n, type).call)
        assertNull(ligne("+33 3114").call)
        assertNull(ligne("0 800 235 236").call)
    }

    @Test fun unNumeroDUrgenceMasqueEstEcarteAussi() {
        // Jugé AVANT l'anonymat : sinon il partirait comme « Numéro masqué ».
        assertNull(ligne("112", presentation = masque).call)
        assertNull(ligne("3114", presentation = CallLog.Calls.PRESENTATION_UNKNOWN).call)
    }

    @Test fun unNumeroDUrgenceConnuDAndroidEstEcarteMemeHorsListe() {
        // Ailleurs en Europe ou selon l'opérateur : Android connaît d'autres numéros.
        assertNull(ligne("999", urgenceAndroid = { it == "999" }).call)
        assertNull(ligne("9 9 9", presentation = masque, urgenceAndroid = { it == "999" }).call)
        assertEquals("999", ligne("999").call!!.number)
    }

    @Test fun unAppelMasquePartSansNumero() {
        assertNull(ligne("0639980001", presentation = masque).call!!.number)
        assertNull(ligne(null).call!!.number)
        assertNull(ligne("-2").call!!.number)
    }

    @Test fun leNumeroNApparaitDansAucunTexteDErreurNiJournal() {
        val texte = ligne("0639980001").toString()
        assertFalse(texte, texte.contains("0001"))
    }
}
