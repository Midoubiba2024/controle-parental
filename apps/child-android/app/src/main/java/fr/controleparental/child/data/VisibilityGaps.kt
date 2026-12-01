package fr.controleparental.child.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * Coupures OBSERVÉES de la supervision visible (LOT 12b) — logique PURE.
 *
 * Une coupure n'est JAMAIS déduite d'un écart d'heure murale : la veille du
 * processeur (écran éteint, Doze) avec le service vivant et la notification
 * affichée n'en est pas une. Seuls comptent :
 *  - un constat « supervision non visible » (boucle du service, MetricsWorker) ;
 *  - un NOUVEAU processus ou un NOUVEAU démarrage sans état visible continu :
 *    la coupure part alors du dernier battement visible persisté.
 * Au retour à la visibilité, l'intervalle [début, maintenant) est ajouté à
 * [State.gaps] ; la collecte exclut ces intervalles (CollectionWindows) sans
 * jamais rien rattraper ni écraser à tort. Intervalles purgés après 4 jours.
 *
 * LOT 13d — heure du téléphone modifiée PENDANT une coupure : la coupure garde
 * la plus petite et la plus grande heure observées (elle n'est plus annulée par
 * un recul d'horloge). Les coupures qui se chevauchent sont fusionnées et la
 * liste est plafonnée à [MAX_GAPS] (on fusionne alors les deux plus proches :
 * on exclut plus, jamais moins). Une coupure purgée relève [State.purgedThrough],
 * plancher de TOUTE collecte ([collectionFloor]).
 */
object VisibilityGaps {

    const val HEARTBEAT_MS = 60_000L
    /** 4 jours (journée de 25 h au passage à l'heure d'hiver comprise). */
    const val RETENTION_MS = 4 * 24 * 3_600_000L
    /** Plafond de la liste des coupures conservées. */
    const val MAX_GAPS = 48

    data class Gap(val from: Long, val to: Long)

    data class State(
        val lastVisibleAt: Long = 0L,
        /** Début de la coupure en cours (0 = aucune). */
        val invisibleFrom: Long = 0L,
        val processToken: String? = null,
        val boot: Int = -1,
        val gaps: List<Gap> = emptyList(),
        /**
         * Fin la plus tardive des coupures PURGÉES : les appels plus anciens ne
         * peuvent plus être exclus, ils ne sont donc jamais relus (tour 6 V4).
         */
        val purgedThrough: Long = 0L,
        /**
         * Plus grande heure observée pendant la coupure en cours (0 = aucune) :
         * borne haute de la coupure si l'horloge recule avant le retour (LOT 13d).
         */
        val invisibleHigh: Long = 0L,
    )

    data class Step(val state: State, val persist: Boolean)

    fun observe(s: State, visible: Boolean, now: Long, processToken: String, boot: Int): Step {
        var st = s
        var persist = false
        // Nouveau processus / démarrage : la continuité n'est plus garantie depuis
        // le dernier battement persisté (le service et sa notification ont disparu).
        if (st.processToken != processToken || st.boot != boot) {
            if (st.invisibleFrom == 0L && st.lastVisibleAt > 0L) {
                st = st.copy(invisibleFrom = st.lastVisibleAt, invisibleHigh = st.lastVisibleAt)
            }
            st = st.copy(processToken = processToken, boot = boot)
            persist = true
        }
        if (!visible) {
            if (st.invisibleFrom == 0L) {
                val from = if (st.lastVisibleAt > 0L) st.lastVisibleAt else now
                st = st.copy(invisibleFrom = from, invisibleHigh = maxOf(from, now))
                persist = true
            } else {
                // Horloge reculée pendant la coupure : le début recule avec elle.
                if (now < st.invisibleFrom) {
                    st = st.copy(invisibleFrom = now)
                    persist = true
                }
                // Borne haute suivie au rythme du battement (pas une écriture par tick).
                if (now - st.invisibleHigh >= HEARTBEAT_MS) {
                    st = st.copy(invisibleHigh = now)
                    persist = true
                }
            }
        } else {
            if (st.invisibleFrom != 0L) {
                // Toute la plage d'heures observée pendant la coupure, même si
                // l'horloge a été avancée ou reculée entre-temps.
                val from = minOf(st.invisibleFrom, now)
                val to = maxOf(st.invisibleFrom, st.invisibleHigh, now)
                st = st.copy(gaps = normalize(st.gaps + Gap(from, to)), invisibleFrom = 0L, invisibleHigh = 0L)
                persist = true
            }
            if (persist || now - st.lastVisibleAt >= HEARTBEAT_MS || now < st.lastVisibleAt) {
                st = st.copy(lastVisibleAt = now)
                persist = true
            }
        }
        // Purge (et intervalles incohérents après un recul d'horloge).
        val kept = st.gaps.filter { it.to > it.from && it.to >= now - RETENTION_MS }
        if (kept.size != st.gaps.size) {
            val purged = st.gaps.filter { it !in kept && it.to > it.from }.maxOfOrNull { it.to } ?: 0L
            st = st.copy(gaps = kept, purgedThrough = maxOf(st.purgedThrough, purged))
            persist = true
        }
        return Step(st, persist)
    }

    /**
     * Coupures triées, fusionnées quand elles se chevauchent, et plafonnées à
     * [cap] : au-delà, les deux coupures les plus proches sont réunies en une
     * seule (la période entre elles est exclue aussi — on exclut plus, jamais moins).
     */
    fun normalize(gaps: List<Gap>, cap: Int = MAX_GAPS): List<Gap> {
        val merged = ArrayList<Gap>()
        for (g in gaps.filter { it.to > it.from }.sortedWith(compareBy({ it.from }, { it.to }))) {
            val last = merged.lastOrNull()
            if (last != null && g.from < last.to) {
                merged[merged.size - 1] = Gap(last.from, maxOf(last.to, g.to))
            } else {
                merged += g
            }
        }
        while (merged.size > cap.coerceAtLeast(1)) {
            var best = 0
            for (i in 0 until merged.size - 1) {
                if (merged[i + 1].from - merged[i].to < merged[best + 1].from - merged[best].to) best = i
            }
            merged[best] = Gap(merged[best].from, merged[best + 1].to)
            merged.removeAt(best + 1)
        }
        return merged
    }

    /** Borne basse de lecture des appels : appairage ET coupures purgées (V4). */
    fun callsFloor(enrolledAt: Long, s: State): Long = collectionFloor(enrolledAt, s)

    /**
     * Borne basse de TOUTE collecte : appairage ET fin de la dernière coupure
     * purgée. Une coupure purgée (ancienneté, ou heure du téléphone avancée puis
     * remise) ne peut plus être exclue : rien d'antérieur n'est relu (LOT 13d).
     */
    fun collectionFloor(enrolledAt: Long, s: State): Long = maxOf(enrolledAt, s.purgedThrough)

    /**
     * Intervalles à EXCLURE de la collecte : coupures closes + coupure en cours
     * (de la plus petite à la plus grande heure observée, jusqu'à [now]).
     */
    fun excluded(s: State, now: Long): List<Gap> =
        if (s.invisibleFrom != 0L) {
            s.gaps + Gap(minOf(s.invisibleFrom, now), maxOf(s.invisibleFrom, s.invisibleHigh, now))
        } else s.gaps

    fun gapsToJson(gaps: List<Gap>): String =
        JSONArray().apply { gaps.forEach { put(JSONObject().put("from", it.from).put("to", it.to)) } }.toString()

    fun gapsFromJson(json: String?): List<Gap> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { Gap(it.optLong("from"), it.optLong("to")) }
        }
    }
}
