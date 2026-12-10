package fr.controleparental.child.data

import kotlin.math.abs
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
 *
 * LOT 13d (S10) — heure modifiée pendant une coupure NON observée (application
 * arrêtée de force, processus tué) : chaque constat enregistré garde aussi le temps
 * écoulé depuis le démarrage ([State.lastCheckElapsed], insensible à l'heure). Au
 * premier constat d'un NOUVEAU processus sur le MÊME démarrage, l'écart entre temps
 * écoulé et heure murale mesure le changement d'heure (voir [unobservedClockChange]).
 * Sur un démarrage DIFFÉRENT (ou compteur de démarrages illisible), le temps écoulé
 * repart de zéro : ce n'est pas mesurable, la coupure va de la plus petite à la plus
 * grande heure connue, comme avant ; seule une heure affichée ANTÉRIEURE à une heure
 * déjà observée prouve un recul et relève le plancher ([setBackFloor]).
 *
 * Tour 3 (T2) — APPELS : un appel daté pendant une coupure NON observée peut porter
 * une heure fausse (heure changée pendant l'arrêt, puis remise : même sur le même
 * démarrage, deux changements qui s'annulent ne se mesurent pas) et tomber hors de
 * la coupure. Au premier constat de TOUT nouveau processus :
 *  - le plancher des appels ([State.callsFloorAt]) est relevé au DÉBUT de la coupure
 *    (dernier battement visible) : rien d'antérieur n'est plus relu ;
 *  - le journal d'appels est consulté ([Step.callLogCheckNeeded]) : un appel daté
 *    APRÈS maintenant ne peut pas être légitime, le plancher monte à sa date ; si un
 *    recul est prouvé ([Step.callLogFloorNeeded]), il monte à la date du dernier appel
 *    quelle qu'elle soit ([withCallLogFloor]).
 * Prix connu : les appels survenus avant l'arrêt et pas encore envoyés (le relevé
 * est horaire) ne sont plus jamais remontés. La fonction « journal d'appels » est
 * désactivée par défaut (Config.featureCallLog).
 */
object VisibilityGaps {

    const val HEARTBEAT_MS = 60_000L
    /** 4 jours (journée de 25 h au passage à l'heure d'hiver comprise). */
    const val RETENTION_MS = 4 * 24 * 3_600_000L
    /** Plafond de la liste des coupures conservées. */
    const val MAX_GAPS = 48
    /**
     * Écart toléré entre heure murale et temps écoulé avant de conclure à un
     * changement d'heure (resynchronisation réseau, arrondis) : 2 minutes.
     */
    const val CLOCK_TOLERANCE_MS = 120_000L

    /**
     * Coupure [from, to] en heure murale BRUTE (telle que notée). LOT 21 : [fromSeq] et
     * [toSeq] = nombre de changements d'heure connus de ClockRebase au début et à la fin
     * de la coupure ([LEGACY_SEQ] = notée avant le LOT 21). Seul l'USAGE (re-daté par
     * Android) s'en sert, pour ne décaler la coupure que des changements POSTÉRIEURS à
     * sa prise (ClockRebase.usageGaps) ; appels, positions… restent en heure brute.
     */
    data class Gap(val from: Long, val to: Long, val fromSeq: Int = 0, val toSeq: Int = 0)

    /** Coupure ou plancher noté avant le LOT 21 (ClockRebase le situe à l'amorce). */
    const val LEGACY_SEQ = -1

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
        /**
         * Dernier constat ENREGISTRÉ (visible ou non) : heure murale et temps écoulé
         * depuis le démarrage, pris au MÊME instant (0 = inconnu). Sans coupure en
         * cours, c'est un constat visible (le dernier battement, à une minute près).
         */
        val lastCheckAt: Long = 0L,
        val lastCheckElapsed: Long = 0L,
        /**
         * Plancher PROPRE aux appels (tour 3, T2) : début d'une coupure non mesurable,
         * ou date du dernier appel du journal après un recul prouvé (0 = aucun).
         */
        val callsFloorAt: Long = 0L,
        /**
         * LOT 17 — décalage CUMULÉ des heures avancées, mesuré ici jusqu'au LOT 21. Figé
         * depuis : il ne sert plus qu'à amorcer ClockRebase sur un appareil appairé avant
         * le LOT 21 (ClockRebase.legacy) et à [collectionFloor].
         */
        val clockShift: Long = 0L,
        /** LOT 21 — changements d'heure connus au début de la coupure en cours. */
        val invisibleFromSeq: Int = 0,
        /**
         * LOT 21 (relecture N1) — changements d'heure connus au dernier battement visible : une
         * coupure qui part de [lastVisibleAt] part aussi de ce repère (jamais 0, jamais l'actuel).
         */
        val lastVisibleSeq: Int = 0,
        /**
         * LOT 21 — fin de la DERNIÈRE coupure purgée (dans le temps réel : repère le plus récent)
         * et ses repères de début et de fin. Une fois re-datées, les fins de coupure gardent
         * l'ordre du temps réel : la dernière domine, sans mêler les repères de plusieurs
         * coupures (relecture N1). [purgedThrough] reste le maximum BRUT (appels).
         */
        val purgedLastTo: Long = 0L,
        val purgedFromSeq: Int = 0,
        val purgedToSeq: Int = 0,
    )

    /** Relève [State.purgedThrough] à [value], noté entre [loSeq] et [hiSeq] changements d'heure. */
    private fun raisePurged(s: State, value: Long, loSeq: Int, hiSeq: Int): State {
        if (value <= 0L) return s
        val later = s.purgedLastTo <= 0L || hiSeq > s.purgedToSeq || (hiSeq == s.purgedToSeq && value >= s.purgedLastTo)
        return s.copy(
            purgedThrough = maxOf(s.purgedThrough, value),
            purgedLastTo = if (later) value else s.purgedLastTo,
            purgedFromSeq = if (later) loSeq else s.purgedFromSeq,
            purgedToSeq = if (later) hiSeq else s.purgedToSeq,
        )
    }

    /**
     * [callLogCheckNeeded] : premier constat d'un nouveau processus — l'appelant lit la
     * date du dernier appel du journal et appelle [withCallLogFloor].
     * [callLogFloorNeeded] : recul d'horloge prouvé sans mesure possible — le plancher
     * des appels monte à cette date quelle qu'elle soit (`force`).
     */
    data class Step(
        val state: State,
        val persist: Boolean,
        val callLogFloorNeeded: Boolean = false,
        val callLogCheckNeeded: Boolean = false,
    )

    /**
     * [now] : heure murale ; [nowElapsed] : temps écoulé depuis le démarrage
     * (SystemClock.elapsedRealtime), lu au même instant ; [boot] : compteur de
     * démarrages (-1 = illisible).
     */
    fun observe(
        s: State,
        visible: Boolean,
        now: Long,
        nowElapsed: Long,
        processToken: String,
        boot: Int,
        /** LOT 21 — changements d'heure connus de ClockRebase à cet instant. */
        seq: Int = 0,
    ): Step {
        var st = s
        var persist = false
        var callLogFloorNeeded = false
        var callLogCheckNeeded = false
        // LOT 21 — les changements d'heure ne sont plus appliqués ici (LOT 17 le faisait,
        // cumul des seules avances, sur les coupures ET sur purgedThrough, partagé avec les
        // appels) : SOURCE UNIQUE = ClockRebase, qui mesure tous les changements et décale
        // les bornes de l'USAGE seulement. Ici, tout reste en heure murale brute.
        // Nouveau processus / démarrage : la continuité n'est plus garantie depuis
        // le dernier battement persisté (le service et sa notification ont disparu).
        if (st.processToken != processToken || st.boot != boot) {
            if (st.invisibleFrom == 0L && st.lastVisibleAt > 0L) {
                st = st.copy(invisibleFrom = st.lastVisibleAt, invisibleHigh = st.lastVisibleAt, invisibleFromSeq = st.lastVisibleSeq)
            }
            // Heure modifiée pendant que rien ne tournait : la coupure couvre toutes
            // les heures qu'elle a pu porter, et rien d'antérieur à sa fin n'est plus
            // relu (échec fermé, appels compris).
            if (st.invisibleFrom != 0L) {
                // T2 — dates de la coupure non observée invérifiables (heure changée puis
                // remise) : aucun appel antérieur à son début n'est plus relu ; ceux
                // d'après sont exclus par la coupure, ceux datés du futur par le journal.
                st = st.copy(callsFloorAt = maxOf(st.callsFloorAt, st.invisibleFrom))
                callLogCheckNeeded = true
                if (measurable(st, nowElapsed, boot)) {
                    unobservedClockChange(st, now, nowElapsed)?.let { (lo, hi) ->
                        st = raisePurged(
                            st.copy(invisibleFrom = minOf(st.invisibleFrom, lo), invisibleHigh = maxOf(st.invisibleHigh, hi)),
                            hi, seq, seq,
                        )
                    }
                } else {
                    setBackFloor(st, now)?.let {
                        st = raisePurged(st, it, seq, seq)
                        callLogFloorNeeded = true
                    }
                }
            }
            st = st.copy(processToken = processToken, boot = boot)
            persist = true
        }
        if (!visible) {
            if (st.invisibleFrom == 0L) {
                val from = if (st.lastVisibleAt > 0L) st.lastVisibleAt else now
                val fromSeq = if (st.lastVisibleAt > 0L) st.lastVisibleSeq else seq
                st = st.copy(invisibleFrom = from, invisibleHigh = maxOf(from, now), invisibleFromSeq = fromSeq)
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
                st = st.copy(
                    gaps = normalize(st.gaps + Gap(from, to, st.invisibleFromSeq, seq)),
                    invisibleFrom = 0L, invisibleHigh = 0L, invisibleFromSeq = 0,
                )
                persist = true
            }
            if (persist || now - st.lastVisibleAt >= HEARTBEAT_MS || now < st.lastVisibleAt) {
                st = st.copy(lastVisibleAt = now, lastVisibleSeq = seq)
                persist = true
            }
        }
        // Purge (et intervalles incohérents après un recul d'horloge).
        val kept = st.gaps.filter { it.to > it.from && it.to >= now - RETENTION_MS }
        if (kept.size != st.gaps.size) {
            val gone = st.gaps.filter { it !in kept && it.to > it.from }
            st = st.copy(gaps = kept)
            // Chaque coupure purgée avec SES repères (jamais de mélange entre coupures).
            for (g in gone.sortedWith(compareBy({ it.toSeq }, { it.to }))) st = raisePurged(st, g.to, g.fromSeq, g.toSeq)
            persist = true
        }
        // Référence du prochain processus : écrite avec chaque constat enregistré.
        if (persist) st = st.copy(lastCheckAt = now, lastCheckElapsed = nowElapsed)
        return Step(st, persist, callLogFloorNeeded, callLogCheckNeeded)
    }

    /**
     * Heure du téléphone modifiée pendant une coupure NON observée (S10) : bornes
     * [début, fin] des heures que les événements de la coupure ont pu porter, ou
     * null si l'heure n'a pas bougé (écart ≤ [CLOCK_TOLERANCE_MS]). Appelée
     * seulement si l'écart se mesure ([measurable]).
     *
     * Depuis le dernier constat enregistré (heure W, temps écoulé E), il s'est
     * écoulé dE = nowElapsed − E ; l'heure murale a bougé de dW = now − W. Si
     * |dW − dE| dépasse la tolérance, l'heure a été changée. Avant le changement,
     * les événements portent au plus l'heure W + dE ; après, au moins now − dE :
     *  - début = min(W, now − dE) − tolérance ;
     *  - fin = max(now, W + dE + tolérance). Heure RECULÉE : la fin dépasse now — ce
     *    qui a été daté de l'ancienne heure est POSTÉRIEUR à l'heure affichée ; un
     *    plancher à now (ou au dernier battement visible) ne l'exclurait pas.
     * Le plancher de toute collecte (appels compris) est relevé à la fin : rien de
     * daté avant elle n'est plus relu, même si plusieurs changements d'heure ont daté
     * des événements hors de [début, fin]. Ce qui serait daté APRÈS la fin (heure
     * avancée plusieurs fois, au-delà de l'heure affichée) n'est pas borné : limite
     * connue, pour l'usage comme pour les appels. Quand l'heure affichée est
     * antérieure au dernier battement visible, la fin lui est postérieure
     * (W ≥ dernier battement visible).
     */
    private fun unobservedClockChange(s: State, now: Long, nowElapsed: Long): Pair<Long, Long>? {
        val dElapsed = nowElapsed - s.lastCheckElapsed
        val dWall = now - s.lastCheckAt
        if (abs(dWall - dElapsed) <= CLOCK_TOLERANCE_MS) return null
        val lo = minOf(s.lastCheckAt, now - dElapsed) - CLOCK_TOLERANCE_MS
        val hi = maxOf(now, s.lastCheckAt + dElapsed + CLOCK_TOLERANCE_MS)
        return lo to hi
    }

    /**
     * Le temps écoulé depuis le dernier constat se mesure-t-il ? Même démarrage
     * (compteur lisible et identique) et temps écoulé qui n'a pas reculé.
     */
    private fun measurable(s: State, nowElapsed: Long, boot: Int): Boolean =
        boot >= 0 && s.boot == boot && s.lastCheckAt > 0L && s.lastCheckElapsed > 0L &&
            nowElapsed >= s.lastCheckElapsed

    /**
     * Coupure non mesurable (autre démarrage) : si l'heure affichée est ANTÉRIEURE
     * (au-delà de la tolérance) à la plus grande heure déjà observée, l'horloge a
     * reculé pendant la coupure. L'usage d'après le recul est daté AVANT l'heure
     * affichée, donc hors de la coupure [heure affichée, heure observée] : le
     * plancher de toute collecte est relevé à cette heure observée (au moins le
     * dernier battement visible). Ce qui a été daté de l'ancienne heure au-delà
     * reste impossible à borner sans mesure (limite connue). null = rien à relever.
     */
    private fun setBackFloor(s: State, now: Long): Long? {
        val seen = maxOf(s.lastVisibleAt, s.lastCheckAt, s.invisibleHigh)
        return seen.takeIf { now < it - CLOCK_TOLERANCE_MS }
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
                merged[merged.size - 1] = Gap(last.from, maxOf(last.to, g.to), minSeq(last.fromSeq, g.fromSeq), maxOf(last.toSeq, g.toSeq))
            } else {
                merged += g
            }
        }
        while (merged.size > cap.coerceAtLeast(1)) {
            var best = 0
            for (i in 0 until merged.size - 1) {
                if (merged[i + 1].from - merged[i].to < merged[best + 1].from - merged[best].to) best = i
            }
            val a = merged[best]; val b = merged[best + 1]
            merged[best] = Gap(a.from, b.to, minSeq(a.fromSeq, b.fromSeq), maxOf(a.toSeq, b.toSeq))
            merged.removeAt(best + 1)
        }
        return merged
    }

    /**
     * Borne basse de lecture des appels : appairage, coupures purgées (V4) et
     * plancher propre aux appels (coupure non mesurable, recul prouvé — T2). Jamais le
     * décalage d'heure [State.clockShift] (LOT 21) : Android ne re-date pas le journal
     * d'appels, ses dates restent en heure murale.
     */
    fun callsFloor(enrolledAt: Long, s: State): Long = maxOf(enrolledAt, s.purgedThrough, s.callsFloorAt)

    /**
     * Tour 3 (T2) — plancher des appels d'après le journal, au premier constat d'un
     * nouveau processus : relevé à la date du dernier appel ([maxCallDate]) si elle est
     * postérieure à [now] (au-delà de la tolérance : un appel légitime n'est jamais
     * daté dans le futur), ou quelle qu'elle soit si [force] (recul prouvé). null =
     * journal illisible ou vide → plancher inchangé (celui du début de la coupure reste).
     */
    fun withCallLogFloor(s: State, maxCallDate: Long?, now: Long, force: Boolean): State {
        if (maxCallDate == null || maxCallDate <= s.callsFloorAt) return s
        if (!force && maxCallDate <= now + CLOCK_TOLERANCE_MS) return s
        return s.copy(callsFloorAt = maxCallDate)
    }

    /**
     * Borne basse de TOUTE collecte : appairage ET fin de la dernière coupure
     * purgée. Une coupure purgée (ancienneté, ou heure du téléphone avancée puis
     * remise) ne peut plus être exclue : rien d'antérieur n'est relu (LOT 13d).
     */
    fun collectionFloor(enrolledAt: Long, s: State): Long = maxOf(enrolledAt + s.clockShift, s.purgedThrough)

    /**
     * Intervalles à EXCLURE de la collecte : coupures closes + coupure en cours
     * (de la plus petite à la plus grande heure observée, jusqu'à [now]).
     */
    fun excluded(s: State, now: Long, seq: Int = 0): List<Gap> =
        if (s.invisibleFrom != 0L) {
            s.gaps + Gap(minOf(s.invisibleFrom, now), maxOf(s.invisibleFrom, s.invisibleHigh, now), s.invisibleFromSeq, seq)
        } else s.gaps

    /** Plus petit numéro de changement ; [LEGACY_SEQ] (avant le LOT 21) l'emporte. */
    private fun minSeq(a: Int, b: Int): Int = if (a == LEGACY_SEQ || b == LEGACY_SEQ) LEGACY_SEQ else minOf(a, b)

    fun gapsToJson(gaps: List<Gap>): String =
        JSONArray().apply {
            gaps.forEach { put(JSONObject().put("from", it.from).put("to", it.to).put("fs", it.fromSeq).put("ts", it.toSeq)) }
        }.toString()

    fun gapsFromJson(json: String?): List<Gap> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let {
                Gap(it.optLong("from"), it.optLong("to"), it.optInt("fs", LEGACY_SEQ), it.optInt("ts", LEGACY_SEQ))
            }
        }
    }
}
