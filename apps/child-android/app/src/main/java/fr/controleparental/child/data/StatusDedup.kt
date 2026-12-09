package fr.controleparental.child.data

/**
 * LOT 17 (revue N4) — Volume : un relevé à la fréquence choisie n'ajoute une ligne
 * d'état de l'appareil (device_status) que si son CONTENU a changé — batterie (par
 * paliers de 5 %), charge, place libre (par Go), autorisations, état de la
 * supervision — ou au plus tard toutes les heures. Sinon seul l'horodatage du
 * dernier relevé avance côté serveur (device_report_ack). Les relevés sur
 * événement (autorisation, démarrage, « Actualiser maintenant »…) ajoutent
 * toujours leur ligne. Logique pure.
 */
object StatusDedup {

    const val MAX_SILENCE_MS = 60 * 60_000L
    private const val GB = 1_000_000_000L

    fun fingerprint(batteryLevel: Int?, isCharging: Boolean?, storageFreeBytes: Long?, p: StatusRows.Protections): String =
        listOf(
            batteryLevel?.let { it / 5 }, isCharging, storageFreeBytes?.let { it / GB },
            p.usageAccess, p.overlay, p.notifications, p.location, p.deviceAdmin,
            p.batteryUnrestricted, p.supervisionState, p.isDeviceOwner,
        ).joinToString("|")

    fun shouldInsert(force: Boolean, fingerprint: String, lastFingerprint: String?, lastInsertWallMs: Long, nowWallMs: Long): Boolean =
        force || lastFingerprint == null || fingerprint != lastFingerprint ||
            nowWallMs < lastInsertWallMs || nowWallMs - lastInsertWallMs >= MAX_SILENCE_MS
}
