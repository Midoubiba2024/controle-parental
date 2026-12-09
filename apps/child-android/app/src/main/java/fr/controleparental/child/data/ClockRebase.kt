package fr.controleparental.child.data

import kotlin.math.abs
import org.json.JSONArray

/**
 * LOT 21 — Défaut S19.1 (invariant c) : bornes de collecte de l'USAGE ancrées sur le temps
 * écoulé depuis le démarrage. Logique PURE, testée sur JVM (ClockRebaseTest).
 *
 * Quand l'heure du téléphone change, Android RE-DATE tout l'historique d'usage du même
 * écart (UsageStatsService : « Time changed in by … seconds », seuil 2 s, mesuré comme ici :
 * heure murale contre `elapsedRealtime`). L'heure d'appairage et les coupures, datées en
 * heure murale, ne bougeaient pas : après une avance de l'heure, de l'usage d'AVANT
 * l'appairage (ou d'une coupure) se retrouvait daté d'après et remontait.
 *
 * Chaque borne est donc ramenée dans le repère RE-DATÉ par Android :
 *  - un ancrage (heure murale, temps écoulé, numéro de démarrage) est tenu à jour ; tant
 *    que le démarrage est le même, l'écart entre l'heure murale écoulée et le temps écoulé
 *    mesure le changement d'heure (au-delà de [THRESHOLD_MS], comme Android) ;
 *  - l'appairage (pris au décalage 0) devient `appairage + décalage cumulé` : exact ;
 *  - les coupures ne savent pas à quel décalage elles ont été notées : chacune est exclue
 *    à TOUTES ses positions possibles (sans décalage, et décalée de chaque somme des
 *    derniers changements) — on exclut plus, jamais moins ;
 *  - autre démarrage (ou compteur illisible) : Android ne re-date rien d'un démarrage à
 *    l'autre (son propre ancrage repart) ; on ré-ancre sans décalage. Un changement d'heure
 *    fait puis suivi d'un redémarrage SANS que l'appli l'ait vu n'est pas mesurable : le
 *    récepteur ACTION_TIME_CHANGED (ClockChangeReceiver) le note dès qu'il se produit, même
 *    appli fermée (sauf arrêt forcé : limite connue, documentée).
 * Le journal d'appels et la date d'installation ne sont PAS re-datés par Android : leurs
 * bornes restent en heure murale brute (VisibilityGaps.callsFloor, installedAtSince).
 */
object ClockRebase {

    /** Seuil d'Android (UsageStatsService.TIME_CHANGE_THRESHOLD_MILLIS). */
    const val THRESHOLD_MS = 2_000L

    /** Changements gardés un par un ; au-delà, les plus anciens sont fusionnés (somme). */
    const val MAX_CHANGES = 12

    data class State(
        val anchorWall: Long = 0L,
        val anchorElapsed: Long = 0L,
        /** Numéro de démarrage de l'ancrage (-1 = inconnu). */
        val anchorBoot: Int = -1,
        /** Changements d'heure mesurés depuis l'appairage (ms, signés), du plus ancien au plus récent. */
        val changes: List<Long> = emptyList(),
    ) {
        /** Décalage cumulé depuis l'appairage. */
        val shift: Long get() = changes.sum()
    }

    /** État pris à l'appairage : ancrage, aucun décalage. */
    fun atEnrollment(now: Long, nowElapsed: Long, boot: Int) = State(now, nowElapsed, boot)

    data class Step(val state: State, val changed: Boolean)

    /**
     * Constat à l'instant ([now] heure murale, [nowElapsed] temps écoulé, [boot] numéro de
     * démarrage). [changed] : l'état est à enregistrer.
     */
    fun observe(s: State, now: Long, nowElapsed: Long, boot: Int): Step {
        val sameBoot = boot >= 0 && s.anchorBoot == boot && s.anchorWall > 0L && nowElapsed >= s.anchorElapsed
        if (!sameBoot) {
            // Premier constat, autre démarrage, compteur illisible : nouvel ancrage, sans décalage.
            return Step(s.copy(anchorWall = now, anchorElapsed = nowElapsed, anchorBoot = boot), changed = true)
        }
        val delta = (now - s.anchorWall) - (nowElapsed - s.anchorElapsed)
        if (abs(delta) <= THRESHOLD_MS) return Step(s, changed = false)
        var changes = s.changes + delta
        while (changes.size > MAX_CHANGES) changes = listOf(changes[0] + changes[1]) + changes.drop(2)
        return Step(State(now, nowElapsed, boot, changes), changed = true)
    }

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
     * Borne basse de l'USAGE : appairage re-daté (exact), et fin des coupures purgées à sa
     * position la plus tardive possible. [purgedThrough] : 0 = aucune.
     */
    fun usageFloor(enrolledAt: Long, purgedThrough: Long, s: State): Long {
        val floor = if (enrolledAt > 0L) enrolledAt + s.shift else 0L
        val purged = if (purgedThrough > 0L) purgedThrough + (possibleShifts(s).maxOrNull() ?: 0L) else 0L
        return maxOf(floor, purged)
    }

    /** Coupures à exclure de l'USAGE : chacune à toutes ses positions possibles (fusionnées). */
    fun usageGaps(gaps: List<VisibilityGaps.Gap>, s: State): List<VisibilityGaps.Gap> {
        if (s.changes.isEmpty()) return gaps
        val shifts = possibleShifts(s)
        return VisibilityGaps.normalize(gaps.flatMap { g -> shifts.map { d -> VisibilityGaps.Gap(g.from + d, g.to + d) } }, cap = Int.MAX_VALUE)
    }

    fun changesToJson(changes: List<Long>): String = JSONArray().apply { changes.forEach { put(it) } }.toString()

    fun changesFromJson(json: String?): List<Long> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).map { arr.optLong(it) }
    }
}
