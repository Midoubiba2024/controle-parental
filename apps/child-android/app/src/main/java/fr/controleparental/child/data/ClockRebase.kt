package fr.controleparental.child.data

import kotlin.math.abs
import org.json.JSONArray

/**
 * LOT 21 — Défaut S19.1 (invariant c) : bornes de collecte de l'USAGE ancrées sur le temps
 * écoulé depuis le démarrage. Logique PURE, testée sur JVM (ClockRebaseTest).
 *
 * Quand l'heure du téléphone change, Android RE-DATE tout l'historique d'usage du même
 * écart (UsageStatsService : « Time changed in by … seconds », seuil 2 s, mesuré comme ici :
 * heure murale contre `elapsedRealtime`, cumulé tant qu'il reste sous le seuil). L'heure
 * d'appairage et les coupures, datées en heure murale, ne bougeaient pas : après une avance
 * de l'heure, de l'usage d'AVANT l'appairage (ou d'une coupure) passait pour de l'usage
 * d'après.
 *
 * Chaque borne est ramenée dans le repère RE-DATÉ par Android :
 *  - un ancrage (heure murale, temps écoulé, numéro de démarrage, processus) est gardé ;
 *    sur le même démarrage, l'écart heure murale ↔ temps écoulé depuis l'ancrage mesure le
 *    changement d'heure ; l'ancrage ne bouge qu'au-delà de [THRESHOLD_MS] : de petits écarts
 *    répétés se CUMULENT (comme chez Android) au lieu de passer chacun sous le seuil ;
 *  - décalage NET depuis l'appairage ([State.shift], somme signée) : une heure avancée puis
 *    remise revient à zéro — rien n'est exclu pour rien pendant un an ;
 *  - l'appairage (pris au décalage 0) devient `appairage + décalage net` : exact ;
 *  - les coupures (même EN COURS pendant le changement) ne savent pas à quel décalage elles
 *    ont été notées : chacune est exclue à TOUTES ses positions possibles (sans décalage, et
 *    décalée de chaque somme des derniers changements) — on exclut plus, jamais moins ;
 *  - compteur de démarrages illisible : la mesure reste possible dans le MÊME processus ;
 *  - autre démarrage : Android ne re-date rien d'un démarrage à l'autre (son ancrage repart).
 *    Si le démarrage précédent n'a pas été CLOS proprement ([close], à l'extinction, ou
 *    changement vu par ClockChangeReceiver), un changement non observé a pu re-dater
 *    l'historique d'un écart inconnu : on suppose le pire et rien d'antérieur au premier
 *    constat du nouveau démarrage n'est plus compté ([State.worstFloor]). Idem quand on ne
 *    peut pas savoir s'il s'agit d'un autre démarrage (compteur illisible, autre processus).
 * Le journal d'appels et la date d'installation ne sont PAS re-datés par Android : leurs
 * bornes restent en heure murale brute (VisibilityGaps.callsFloor, installedAtSince).
 */
object ClockRebase {

    /** Seuil d'Android (UsageStatsService.TIME_CHANGE_THRESHOLD_MILLIS). */
    const val THRESHOLD_MS = 2_000L

    /** Changements gardés un par un ; au-delà, les plus anciens sont fusionnés (somme). */
    const val MAX_CHANGES = 12

    /** Décalage net à partir duquel le parent est prévenu (ligne d'état, sans contenu). */
    const val REPORT_MIN_SHIFT_MS = 5 * 60_000L

    data class State(
        val anchorWall: Long = 0L,
        val anchorElapsed: Long = 0L,
        /** Numéro de démarrage de l'ancrage (-1 = illisible). */
        val anchorBoot: Int = -1,
        /** Processus de l'ancrage (mesure possible sans numéro de démarrage). */
        val anchorProcess: String? = null,
        /** Changements d'heure mesurés depuis l'appairage (ms, signés), du plus ancien au plus récent. */
        val changes: List<Long> = emptyList(),
        /** Démarrage de l'ancrage clos proprement (décalage mesuré jusqu'à l'extinction). */
        val closed: Boolean = false,
        /** « Supposer le pire » : rien d'antérieur n'est compté (0 = aucun), dans le repère de sa notation. */
        val worstFloor: Long = 0L,
    ) {
        /** Décalage NET depuis l'appairage. */
        val shift: Long get() = changes.sum()
    }

    /** État pris à l'appairage : ancrage, aucun décalage. */
    fun atEnrollment(now: Long, nowElapsed: Long, boot: Int, process: String?) = State(now, nowElapsed, boot, process)

    data class Step(val state: State, val changed: Boolean)

    private fun sameBoot(s: State, nowElapsed: Long, boot: Int, process: String?): Boolean {
        if (s.anchorWall <= 0L || nowElapsed < s.anchorElapsed) return false
        return if (boot >= 0 && s.anchorBoot >= 0) boot == s.anchorBoot else process != null && process == s.anchorProcess
    }

    /**
     * Constat à l'instant ([now] heure murale, [nowElapsed] temps écoulé, [boot] numéro de
     * démarrage, [process] jeton du processus). [Step.changed] : l'état est à enregistrer.
     */
    fun observe(s: State, now: Long, nowElapsed: Long, boot: Int, process: String?): Step {
        if (!sameBoot(s, nowElapsed, boot, process)) {
            // Autre démarrage (ou impossible de le savoir) : nouvel ancrage, sans décalage.
            // Démarrage précédent non clos : un changement a pu passer inaperçu → le pire.
            val doubt = s.anchorWall > 0L && !s.closed
            return Step(
                State(
                    anchorWall = now, anchorElapsed = nowElapsed, anchorBoot = boot, anchorProcess = process,
                    changes = s.changes, closed = false,
                    worstFloor = if (doubt) maxOf(s.worstFloor, now) else s.worstFloor,
                ),
                changed = true,
            )
        }
        // Même démarrage, autre processus (compteur lisible) : le jeton suit, la mesure aussi.
        val base = if (s.anchorProcess != process) s.copy(anchorProcess = process) else s
        val delta = (now - s.anchorWall) - (nowElapsed - s.anchorElapsed)
        if (abs(delta) <= THRESHOLD_MS) return Step(base, changed = base !== s)
        var changes = s.changes + delta
        while (changes.size > MAX_CHANGES) changes = listOf(changes[0] + changes[1]) + changes.drop(2)
        return Step(base.copy(anchorWall = now, anchorElapsed = nowElapsed, changes = changes), changed = true)
    }

    /** Extinction propre : dernier constat, puis démarrage marqué clos (pas de doute au suivant). */
    fun close(s: State, now: Long, nowElapsed: Long, boot: Int, process: String?): State =
        observe(s, now, nowElapsed, boot, process).state.copy(closed = true)

    /**
     * Décalages possibles d'une borne notée à un moment inconnu depuis l'appairage : 0 et
     * chaque somme des derniers changements (une borne notée avant le k-ième changement a
     * été re-datée de tous ceux d'après).
     */
    fun possibleShifts(s: State): List<Long> {
        val out = linkedSetOf(0L)
        var suffix = 0L
        for (d in s.changes.asReversed()) { suffix += d; out += suffix }
        return out.toList()
    }

    /**
     * Borne basse de l'USAGE : appairage re-daté (exact) ; fin des coupures purgées et
     * plancher « le pire » à leur position la plus tardive possible. 0 = aucune.
     */
    fun usageFloor(enrolledAt: Long, purgedThrough: Long, s: State): Long {
        val latest = possibleShifts(s).maxOrNull() ?: 0L
        val floor = if (enrolledAt > 0L) enrolledAt + s.shift else 0L
        val purged = if (purgedThrough > 0L) purgedThrough + latest else 0L
        val worst = if (s.worstFloor > 0L) s.worstFloor + latest else 0L
        return maxOf(floor, purged, worst)
    }

    /** Coupures à exclure de l'USAGE : chacune à toutes ses positions possibles (fusionnées). */
    fun usageGaps(gaps: List<VisibilityGaps.Gap>, s: State): List<VisibilityGaps.Gap> {
        if (s.changes.isEmpty()) return gaps
        val shifts = possibleShifts(s)
        return VisibilityGaps.normalize(gaps.flatMap { g -> shifts.map { d -> VisibilityGaps.Gap(g.from + d, g.to + d) } }, cap = Int.MAX_VALUE)
    }

    /**
     * Décalage net à signaler au parent (minutes, signé), ou null s'il est faible : sans
     * contenu, seulement « l'heure du téléphone a été changée de … ».
     */
    fun reportMinutes(s: State): Int? =
        s.shift.takeIf { abs(it) >= REPORT_MIN_SHIFT_MS }?.let { (it / 60_000L).toInt() }

    fun changesToJson(changes: List<Long>): String = JSONArray().apply { changes.forEach { put(it) } }.toString()

    fun changesFromJson(json: String?): List<Long> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).map { arr.optLong(it) }
    }
}
