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

    /** Un relevé réduit à ce qui sert à le juger (pur, testable sur JVM). */
    data class Fix(val elapsedNs: Long, val latitude: Double, val longitude: Double, val accuracyM: Double)

    /** Deux relevés à moins de 1 m l'un de l'autre sont « le même point ». */
    const val SAME_POINT_M = 1.0

    /**
     * LOT 17b — Position RÉ-HORODATÉE : le fournisseur fusionné peut rendre, avec un
     * horodatage « frais », une position qui n'est que la reprise d'un relevé ANCIEN d'un
     * fournisseur du système (GPS ou réseau). Cas trouvé sur le téléphone virtuel : le GPS
     * s'est allumé quelques minutes avant la demande, AILLEURS ; en précision équilibrée
     * (GPS éteint), le fournisseur fusionné a rendu exactement ce point (précision dégradée
     * à 100 m) daté de l'instant de la demande. Le relevé est jugé ré-horodaté s'il tombe
     * sur le point d'un relevé du système PÉRIMÉ pour la demande, et qu'aucun relevé FRAIS
     * du système ne le confirme. [platform] : dernières positions connues des fournisseurs
     * du système (GPS, réseau), quel que soit leur âge.
     */
    fun restamped(fix: Fix, platform: List<Fix>, requestedAtNs: Long, nowElapsedNs: Long): Boolean {
        val (fresh, stale) = platform.partition { freshForRequest(it.elapsedNs, requestedAtNs, nowElapsedNs) }
        if (fresh.any { distanceM(fix, it) <= maxOf(fix.accuracyM, it.accuracyM, SAME_POINT_M) }) return false
        return stale.any { distanceM(fix, it) <= SAME_POINT_M }
    }

    /** Relevé utilisable pour répondre à la demande : frais, horodatage cohérent, pas ré-horodaté. */
    fun usable(fix: Fix, platform: List<Fix>, requestedAtNs: Long, nowElapsedNs: Long): Boolean =
        freshForRequest(fix.elapsedNs, requestedAtNs, nowElapsedNs) && !restamped(fix, platform, requestedAtNs, nowElapsedNs)

    /**
     * LOT 17b — Choix PUR entre le relevé de la demande ([live], résultat de
     * `getCurrentLocation`) et le repli sur la dernière position connue ([cached],
     * `lastLocation`) : chacun n'est retenu que s'il est [usable]. Avant le LOT 17b, le
     * repli n'avait AUCUNE borne d'âge, et aucune provenance n'était vérifiée.
     */
    fun pick(live: Fix?, cached: Fix?, platform: List<Fix>, requestedAtNs: Long, nowElapsedNs: Long): Pick = when {
        live != null && usable(live, platform, requestedAtNs, nowElapsedNs) -> Pick.LIVE
        cached != null && usable(cached, platform, requestedAtNs, nowElapsedNs) -> Pick.CACHE
        else -> Pick.NONE
    }

    /**
     * LOT 17b — Un relevé GPS FRAIS du système (mesure directe) qui CONTREDIT le relevé
     * retenu (distance supérieure à la somme des deux précisions) le remplace : le parent
     * reçoit la position mesurée, pas une estimation démentie. Réservé à la position
     * précise autorisée par l'enfant (l'appelant vérifie la permission).
     */
    fun gpsContradicts(chosen: Fix, gps: Fix?, requestedAtNs: Long, nowElapsedNs: Long): Boolean =
        gps != null && freshForRequest(gps.elapsedNs, requestedAtNs, nowElapsedNs) &&
            distanceM(chosen, gps) > chosen.accuracyM + gps.accuracyM

    /**
     * Appareil sans services Google : fournisseurs du système à essayer, dans l'ordre, parmi ceux
     * qui sont en service ([enabled]). Le GPS demande la position précise ([fine]) et n'existe pas
     * sur beaucoup de tablettes Wi-Fi : le réseau prend alors le relais.
     */
    fun systemProviders(highAccuracy: Boolean, fine: Boolean, enabled: Set<String>): List<String> =
        (if (highAccuracy) listOf("gps", "fused", "network") else listOf("network", "fused", "gps"))
            .filter { it in enabled && (fine || it != "gps") }

    /** Distance orthodromique (haversine), en mètres. */
    fun distanceM(a: Fix, b: Fix): Double {
        val r = 6_371_008.8
        val dLat = Math.toRadians(b.latitude - a.latitude)
        val dLon = Math.toRadians(b.longitude - a.longitude)
        val h = Math.sin(dLat / 2).let { it * it } +
            Math.cos(Math.toRadians(a.latitude)) * Math.cos(Math.toRadians(b.latitude)) * Math.sin(dLon / 2).let { it * it }
        return 2 * r * Math.asin(Math.min(1.0, Math.sqrt(h)))
    }

    /** LOT 17b — Origine de la position d'un SOS. */
    enum class SosPick { FRESH, SYSTEM_GPS, SYSTEM_NETWORK, NONE }

    /** Choix SOS : origine, et VRAI instant de relevé (horloge murale) pour un repli. */
    data class SosChoice(val pick: SosPick, val capturedAtMs: Long?)

    /**
     * LOT 17b — Instant RÉEL d'un relevé, converti depuis son horodatage monotone
     * (`elapsedRealtimeNanos`) : maintenant − âge. Jamais `Location.time`, qu'un
     * fournisseur peut ré-horodater. null si l'horodatage est absent ou dans le futur.
     */
    fun honestCapturedAtMs(fixElapsedNs: Long, nowElapsedNs: Long, nowWallMs: Long): Long? {
        if (fixElapsedNs <= 0L || fixElapsedNs > nowElapsedNs) return null
        return nowWallMs - (nowElapsedNs - fixElapsedNs) / 1_000_000L
    }

    /**
     * LOT 17b — Position d'un SOS (et SEULEMENT d'un SOS) : un relevé frais d'abord
     * ([freshAvailable], déjà jugé par [pick]) ; sinon un repli HONNÊTE sur la dernière
     * position d'un fournisseur du SYSTÈME — GPS, puis réseau ; jamais le fusionné, qui
     * peut ré-horodater — envoyée avec son VRAI instant de relevé, et seulement si elle
     * a été captée après l'appairage (invariant c). Sinon rien. La console affiche
     * l'heure de relevé : un repli n'est jamais présenté comme une position actuelle.
     */
    fun sosChoice(
        freshAvailable: Boolean, gps: Fix?, network: Fix?,
        nowElapsedNs: Long, nowWallMs: Long, enrolledAt: Long,
    ): SosChoice {
        if (freshAvailable) return SosChoice(SosPick.FRESH, null)
        for ((fix, pick) in listOf(gps to SosPick.SYSTEM_GPS, network to SosPick.SYSTEM_NETWORK)) {
            if (fix == null) continue
            val at = honestCapturedAtMs(fix.elapsedNs, nowElapsedNs, nowWallMs) ?: continue
            if (at >= enrolledAt) return SosChoice(pick, at)
        }
        return SosChoice(SosPick.NONE, null)
    }
}
