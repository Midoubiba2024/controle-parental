package fr.controleparental.child.location

/**
 * LOT 21 (relecture du LOT 17) — mémoire de la cadence de position déjà ACCUSÉE au serveur,
 * rattachée à l'APPAREIL (comme ReportPrefs.ackedInterval(deviceId)) : après un
 * ré-appairage dans le même service, le nouvel appareil accuse sa cadence même si elle a
 * la même valeur que celle de l'ancien. Pur (testé sur JVM).
 */
data class LocationAckMemo(val deviceId: String, val intervalSec: Int) {
    companion object {
        /** Faut-il accuser [intervalSec] pour [deviceId], sachant le dernier accusé [last] ? */
        fun needsAck(last: LocationAckMemo?, deviceId: String, intervalSec: Int): Boolean =
            last == null || last.deviceId != deviceId || last.intervalSec != intervalSec
    }
}
