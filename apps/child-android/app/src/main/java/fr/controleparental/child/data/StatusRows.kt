package fr.controleparental.child.data

import org.json.JSONObject

/**
 * LOT 13d — Construction PURE des lignes `device_status` : état des protections
 * (autorisations, administrateur de l'appareil, batterie) et de la supervision
 * elle-même. Des booléens et un code d'état : jamais de contenu.
 *
 * Une ligne RÉDUITE (sans batterie ni stockage) sert de signal de transparence
 * quand la collecte normale est suspendue : notifications coupées, supervision
 * arrêtée, protection retirée. La console la reconnaît à l'absence de stockage
 * et ne la prend pas pour un « dernier relevé ».
 */
object StatusRows {

    data class Ids(val familyId: String, val childId: String, val deviceId: String)

    data class Protections(
        val usageAccess: Boolean? = null,
        val overlay: Boolean? = null,
        val notifications: Boolean? = null,
        val location: Boolean? = null,
        val deviceAdmin: Boolean? = null,
        val batteryUnrestricted: Boolean? = null,
        /** Valeur de FgsPolicy.State.wire, ou null si inconnue. */
        val supervisionState: String? = null,
        /**
         * L'app est-elle RÉELLEMENT propriétaire de l'appareil (mode Renforcé) ?
         * Distinct de [deviceAdmin] : le parent voit si le statut a été rendu.
         */
        val isDeviceOwner: Boolean? = null,
    )

    /** Colonnes ajoutées par la migration 0034. */
    val LOT13D_COLUMNS = listOf("supervision_state", "perm_device_admin", "battery_unrestricted", "is_device_owner")

    /**
     * LOT 21 (migration 0080) — décalage NET de l'heure du téléphone depuis l'appairage, en
     * minutes, présent seulement s'il est important (ClockRebase.reportMinutes) : le parent
     * sait que le temps d'écran d'une période a été exclu par prudence. Sans contenu.
     */
    const val CLOCK_SHIFT_COLUMN = "clock_shift_minutes"

    fun putClockShift(row: JSONObject, minutes: Int?): JSONObject =
        if (minutes != null) row.put(CLOCK_SHIFT_COLUMN, minutes) else row

    /** Même ligne sans la colonne du LOT 21 (serveur sans la migration 0080). */
    fun withoutClockShift(row: JSONObject): JSONObject = JSONObject(row.toString()).apply { remove(CLOCK_SHIFT_COLUMN) }

    /** Erreur PostgREST « colonne inconnue » (contrat : `http_<statut>:<code>`). */
    const val UNKNOWN_COLUMN_ERROR = "http_400:PGRST204"

    fun putProtections(row: JSONObject, p: Protections): JSONObject = row
        .put("perm_usage_access", p.usageAccess ?: JSONObject.NULL)
        .put("perm_overlay", p.overlay ?: JSONObject.NULL)
        .put("perm_notifications", p.notifications ?: JSONObject.NULL)
        .put("perm_location", p.location ?: JSONObject.NULL)
        .put("perm_device_admin", p.deviceAdmin ?: JSONObject.NULL)
        .put("battery_unrestricted", p.batteryUnrestricted ?: JSONObject.NULL)
        .put("supervision_state", p.supervisionState ?: JSONObject.NULL)
        .put("is_device_owner", p.isDeviceOwner ?: JSONObject.NULL)

    /**
     * Ligne réduite. [notificationsOff] : coupées au sens de la supervision
     * (autorisation refusée OU canal « supervision » coupé) → `perm_notifications`
     * vaut false même si l'autorisation générale est accordée.
     */
    fun reduced(ids: Ids, p: Protections, capturedAtIso: String, notificationsOff: Boolean = false): JSONObject =
        putProtections(
            JSONObject()
                .put("family_id", ids.familyId)
                .put("child_id", ids.childId)
                .put("device_id", ids.deviceId),
            if (notificationsOff) p.copy(notifications = false) else p,
        ).put("captured_at", capturedAtIso)

    /**
     * Même ligne sans les colonnes du LOT 13d — repli si le serveur n'a pas
     * encore la migration 0034 (PostgREST refuse une colonne inconnue par un 400) :
     * l'état des autorisations continue d'arriver.
     */
    fun withoutLot13dColumns(row: JSONObject): JSONObject {
        val copy = JSONObject(row.toString())
        LOT13D_COLUMNS.forEach { copy.remove(it) }
        return copy
    }

    /**
     * Seule une COLONNE INCONNUE (`PGRST204`, serveur sans la migration 0034) justifie
     * de retenter une fois sans les nouvelles colonnes. Tout autre refus (valeur
     * refusée, droits…) se reproduirait sans elles et masquerait la vraie cause.
     */
    fun shouldRetryWithoutLot13dColumns(errorCode: String): Boolean = errorCode == UNKNOWN_COLUMN_ERROR
}
