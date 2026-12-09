package fr.controleparental.child.location

/**
 * Acceptation PURE d'un relevé de position (LOT 12b, tour 6 V1 ; LOT 17b).
 *  - toute source : capturé après l'appairage ;
 *  - SOS : accepté aussi s'il est FRAIS en temps MONOTONE (âge depuis le
 *    démarrage ≤ 2 min) — une horloge en retard sur l'appairage ne bloque donc
 *    jamais un SOS, mais un relevé en cache d'avant l'appairage (repli
 *    lastLocation sans limite d'âge) est refusé.
 * [ageNs] : null si le relevé ne porte pas d'horodatage monotone.
 */
object FixPolicy {

    const val SOS_MAX_AGE_NS = 2 * 60 * 1_000_000_000L

    /**
     * LOT 17b — Tolérance DOCUMENTÉE (docs/08-LOT3-LOCALISATION.md) : la réponse à une
     * demande de position (« Où es-tu ? », relevé périodique, suivi SOS) peut reprendre
     * un relevé du système capté au plus 30 s AVANT la demande (même borne que le cache
     * admis par la requête au fournisseur, `setMaxUpdateAgeMillis`).
     */
    const val REQUEST_TOLERANCE_NS = 30 * 1_000_000_000L

    fun accept(source: String, capturedAtMs: Long, enrolledAt: Long, ageNs: Long?): Boolean {
        if (source == "sos" && ageNs != null && ageNs in 0..SOS_MAX_AGE_NS) return true
        return capturedAtMs >= enrolledAt
    }

    /**
     * LOT 17b — Un relevé peut-il répondre à une demande faite à [requestedAtNs] ?
     * Tout est en temps MONOTONE depuis le démarrage (`elapsedRealtimeNanos`), insensible
     * aux changements d'heure. Refusé :
     *  - sans horodatage monotone (≤ 0) : impossible de dater le relevé ;
     *  - horodaté APRÈS maintenant : horodatage incohérent (autre démarrage, fournisseur fautif) ;
     *  - capté plus de [REQUEST_TOLERANCE_NS] avant la demande : position périmée
     *    (dernière position connue du système, d'un autre lieu ou d'avant la demande).
     */
    fun freshForRequest(fixElapsedNs: Long, requestedAtNs: Long, nowElapsedNs: Long): Boolean {
        if (fixElapsedNs <= 0L || requestedAtNs <= 0L || nowElapsedNs < requestedAtNs) return false
        if (fixElapsedNs > nowElapsedNs) return false
        return fixElapsedNs >= requestedAtNs - REQUEST_TOLERANCE_NS
    }

    /** Origine du relevé retenu pour répondre à une demande. */
    enum class Pick { LIVE, CACHE, NONE }

    /**
     * LOT 17b — Choix PUR entre le relevé de la demande ([liveNs], résultat de
     * `getCurrentLocation`) et le repli sur la dernière position connue du système
     * ([cachedNs], `lastLocation`) : chacun n'est retenu que s'il est frais pour la
     * demande ([freshForRequest]). null = pas de relevé. Avant le LOT 17b, le repli
     * `lastLocation` n'avait AUCUNE borne d'âge : une position d'un autre lieu, captée
     * avant la demande, pouvait répondre à « Où es-tu ? ».
     */
    fun pick(liveNs: Long?, cachedNs: Long?, requestedAtNs: Long, nowElapsedNs: Long): Pick = when {
        liveNs != null && freshForRequest(liveNs, requestedAtNs, nowElapsedNs) -> Pick.LIVE
        cachedNs != null && freshForRequest(cachedNs, requestedAtNs, nowElapsedNs) -> Pick.CACHE
        else -> Pick.NONE
    }
}
