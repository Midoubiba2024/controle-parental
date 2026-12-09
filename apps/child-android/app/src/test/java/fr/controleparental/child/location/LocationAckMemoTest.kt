package fr.controleparental.child.location

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 21 (relecture du LOT 17) — l'accusé de cadence de position est rattaché à l'appareil. */
class LocationAckMemoTest {
    @Test fun premierAccuse() = assertTrue(LocationAckMemo.needsAck(null, "appareil-lea", 900))

    @Test fun memeAppareilMemeCadencePasDeNouvelAccuse() =
        assertFalse(LocationAckMemo.needsAck(LocationAckMemo("appareil-lea", 900), "appareil-lea", 900))

    @Test fun cadenceChangeeAccusee() =
        assertTrue(LocationAckMemo.needsAck(LocationAckMemo("appareil-lea", 900), "appareil-lea", 1800))

    @Test fun reAppairageDansLeMemeServiceLeNouvelAppareilAccuse() =
        assertTrue(LocationAckMemo.needsAck(LocationAckMemo("appareil-lea", 900), "appareil-hugo", 900))
}
