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
 * Chaque borne de l'USAGE est ramenée dans le repère RE-DATÉ par Android. SOURCE UNIQUE
 * du décalage : ce fichier (le LOT 17 décalait aussi coupures et purgedThrough dans
 * VisibilityGaps, ce qui doublait le décalage ; retiré). VisibilityGaps reste en heure
 * murale brute (appels, positions, inventaire ne sont pas re-datés).
 *  - un ancrage (heure murale, temps écoulé, numéro de démarrage, processus) est gardé ;
 *    sur le même démarrage, l'écart heure murale ↔ temps écoulé depuis l'ancrage mesure le
 *    changement d'heure ; l'ancrage ne bouge qu'au-delà de [THRESHOLD_MS] : de petits écarts
 *    répétés se CUMULENT (comme chez Android) au lieu de passer chacun sous le seuil ;
 *  - chaque changement reçoit un numéro ([State.seq]) ; chaque borne notée (coupure,
 *    purgedThrough, plancher « le pire ») garde le nombre de changements connus quand
 *    elle a été notée : elle n'est décalée QUE par les changements POSTÉRIEURS ([shiftFrom]).
 *    Une coupure en cours pendant un changement est exclue à chacune de ses positions
 *    possibles (de son début à sa fin) — on exclut plus, jamais moins ;
 *  - l'appairage (noté avant tout changement) devient `appairage + décalage net` : une
 *    heure avancée puis remise revient à zéro, rien n'est exclu pour rien ;
 *  - Android ne re-date pas forcément TOUT l'historique (constaté sur émulateur Android 15 :
 *    S19.1 et S19.2 rouges quand seule la position re-datée était exclue) : chaque borne
 *    exclut aussi sa position d'ORIGINE — plancher jamais sous l'appairage brut, coupures
 *    exclues aussi à leur heure notée ;
 *  - compteur de démarrages illisible : la mesure reste possible dans le MÊME processus ;
 *  - autre démarrage : Android ne re-date rien d'un démarrage à l'autre (son ancrage repart).
 *    Si le démarrage précédent n'a pas été CLOS proprement ([close], à l'extinction), un
 *    changement non observé a pu re-dater l'historique d'un écart inconnu : on suppose le
 *    pire et rien d'antérieur au premier constat du nouveau démarrage n'est plus compté
 *    ([State.worstFloor], décalé ensuite par les seuls changements postérieurs). Idem quand
 *    on ne peut pas savoir s'il s'agit d'un autre démarrage (compteur illisible, autre
 *    processus) ;
 *  - appareil appairé AVANT le LOT 21 (aucun ancrage) : l'état est amorcé par le décalage
 *    déjà mesuré par le LOT 17 ([legacy]) — jamais moins que ce que faisait main.
 * Le journal d'appels et la date d'installation ne sont PAS re-datés par Android : ils ne
 * suivent jamais ce décalage (VisibilityGaps.excluded, installedAtSince).
 */
object ClockRebase {

    /** Seuil d'Android (UsageStatsService.TIME_CHANGE_THRESHOLD_MILLIS). */
    const val THRESHOLD_MS = 2_000L

    /** Changements gardés un par un ; au-delà, les plus anciens sont fusionnés (somme). */
    const val MAX_CHANGES = 32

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
        /** Lot B7 (§4.2) : heure murale observée (epoch ms) de chaque changement de [changes], alignée par index. */
        val changeWalls: List<Long> = emptyList(),
        /** Démarrage de l'ancrage clos proprement (décalage mesuré jusqu'à l'extinction). */
        val closed: Boolean = false,
        /** « Supposer le pire » : rien d'antérieur n'est compté (0 = aucun), dans le repère de sa notation. */
        val worstFloor: Long = 0L,
        /** Nombre TOTAL de changements mesurés depuis l'appairage (fusionnés compris). */
        val seq: Int = 0,
        /** Changements connus quand [worstFloor] a été noté. */
        val worstSeq: Int = 0,
        /** Repère des bornes notées avant le LOT 21 (VisibilityGaps.LEGACY_SEQ) : celui de l'amorce. */
        val legacySeq: Int = 0,
        /**
         * Changements fusionnés (au-delà de [MAX_CHANGES]) : plus petite et plus grande somme
         * partielle du bloc fusionné ([changes] [0]) — une borne notée au milieu du bloc a été
         * décalée d'une valeur comprise entre les deux (relecture N4).
         */
        val blockMin: Long = 0L,
        val blockMax: Long = 0L,
        /** Amorce du LOT 17 : décalage déjà appliqué aux bornes héritées, jamais signalé au parent (N6). */
        val legacyShift: Long = 0L,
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
            val previousWorst = if (s.worstFloor > 0L) s.worstFloor + maxShift(s, s.worstSeq, s.worstSeq) else 0L
            return Step(
                s.copy(
                    anchorWall = now, anchorElapsed = nowElapsed, anchorBoot = boot, anchorProcess = process,
                    closed = false,
                    worstFloor = if (doubt) maxOf(previousWorst, now) else s.worstFloor,
                    worstSeq = if (doubt) s.seq else s.worstSeq,
                ),
                changed = true,
            )
        }
        // Même démarrage, autre processus (compteur lisible) : le jeton suit, la mesure aussi.
        val base = if (s.anchorProcess != process) s.copy(anchorProcess = process) else s
        val delta = (now - s.anchorWall) - (nowElapsed - s.anchorElapsed)
        if (abs(delta) <= THRESHOLD_MS) return Step(base, changed = base !== s)
        var changes = s.changes + delta
        val paddedWalls = if (s.changeWalls.size == s.changes.size) s.changeWalls
        else List(s.changes.size) { i -> s.changeWalls.getOrElse(i) { 0L } }
        var changeWalls = paddedWalls + now
        var merged = s.seq - s.changes.size > 0
        var bMin = s.blockMin
        var bMax = s.blockMax
        while (changes.size > MAX_CHANGES) {
            val c0 = changes[0]
            val c1 = changes[1]
            if (!merged) { bMin = c0; bMax = c0; merged = true }
            // Sommes partielles du bloc : celles d'avant, prolongées de c1, et c1 seul.
            bMin = minOf(bMin + c1, c1)
            bMax = maxOf(bMax + c1, c1)
            changes = listOf(c0 + c1) + changes.drop(2)
            changeWalls = listOf(maxOf(changeWalls[0], changeWalls[1])) + changeWalls.drop(2)
        }
        return Step(
            base.copy(
                anchorWall = now, anchorElapsed = nowElapsed, changes = changes, changeWalls = changeWalls,
                seq = s.seq + 1, blockMin = bMin, blockMax = bMax,
            ),
            changed = true,
        )
    }

    /** Extinction propre : dernier constat, puis démarrage marqué clos (pas de doute au suivant). */
    fun close(s: State, now: Long, nowElapsed: Long, boot: Int, process: String?): State =
        observe(s, now, nowElapsed, boot, process).state.copy(closed = true)

    /** Amorce d'un appareil appairé avant le LOT 21 : le décalage du LOT 17, déjà appliqué à ses bornes. */
    fun legacy(lot17Shift: Long): State {
        val changes = if (lot17Shift != 0L) listOf(lot17Shift) else emptyList()
        return State(changes = changes, seq = changes.size, legacySeq = changes.size, legacyShift = lot17Shift)
    }

    /** Repère réel d'une borne ([VisibilityGaps.LEGACY_SEQ] → celui de l'amorce). */
    fun resolve(s: State, seq: Int): Int = if (seq < 0) s.legacySeq else seq

    /**
     * Décalage d'une borne notée quand [k] changements étaient connus : somme des
     * changements de numéro ≥ k. null = inconnu (k tombe dans des changements fusionnés).
     */
    fun shiftFrom(s: State, k: Int): Long? {
        if (k >= s.seq) return 0L
        if (k <= 0) return s.shift
        val first = s.seq - s.changes.size           // changes[0] couvre les numéros 0..first
        val i = k - first
        return if (i >= 1) s.changes.subList(i, s.changes.size).sum() else null
    }

    /**
     * Repère tombé dans le bloc fusionné : décalage compris entre `reste + blockMin` et
     * `reste + blockMax` (reste = changements d'après le bloc). Les deux bornes de cet
     * intervalle sont rendues : planchers au plus grand, coupures sur toute l'enveloppe.
     */
    private fun mergedShifts(s: State): Set<Long> {
        val rest = s.changes.drop(1).sum()
        return linkedSetOf(rest + s.blockMin, rest + s.blockMax)
    }

    /** Décalages possibles d'une borne notée entre [lo] et [hi] changements connus. */
    fun shiftsBetween(s: State, lo: Int, hi: Int): Set<Long> {
        val from = resolve(s, lo).coerceIn(0, s.seq)
        val to = resolve(s, hi).coerceIn(from, s.seq)
        val out = linkedSetOf<Long>()
        for (k in from..to) {
            val d = shiftFrom(s, k)
            if (d == null) out += mergedShifts(s) else out += d
        }
        return out
    }

    private fun maxShift(s: State, lo: Int, hi: Int): Long = shiftsBetween(s, lo, hi).maxOrNull() ?: 0L

    /**
     * Borne basse de l'USAGE : appairage re-daté (exact) ; fin des coupures purgées et
     * plancher « le pire », décalés des seuls changements postérieurs à leur notation.
     * 0 = aucune.
     */
    fun usageFloor(enrolledAt: Long, v: VisibilityGaps.State, s: State): Long {
        // Position d'origine ET position re-datée (« on exclut plus, jamais moins ») : Android
        // ne re-date pas forcément TOUT l'historique (constaté sur émulateur Android 15,
        // S19.1/S19.2) ; un événement resté à son heure d'origine reste donc exclu.
        val floor = if (enrolledAt > 0L) enrolledAt + maxOf(0L, s.shift) else 0L
        // Fin des coupures purgées : maximum brut, et dernière coupure purgée re-datée de ses propres repères.
        val last = if (v.purgedLastTo > 0L) v.purgedLastTo else v.purgedThrough
        val purged = maxOf(v.purgedThrough, if (last > 0L) last + maxOf(0L, maxShift(s, v.purgedFromSeq, v.purgedToSeq)) else 0L)
        val worst = if (s.worstFloor > 0L) s.worstFloor + maxOf(0L, maxShift(s, s.worstSeq, s.worstSeq)) else 0L
        return maxOf(floor, purged, worst)
    }

    /**
     * Coupures à exclure de l'USAGE (fusionnées). Le début d'une coupure est noté dans le
     * repère de [VisibilityGaps.Gap.fromSeq], sa fin dans celui de [VisibilityGaps.Gap.toSeq] :
     * re-datée, elle va de `début + S(fromSeq)` à `fin + S(toSeq)`. Pour une coupure à
     * cheval sur des changements, l'enveloppe de toutes ses positions possibles est exclue ;
     * la position d'ORIGINE aussi (voir usageFloor).
     */
    fun usageGaps(v: VisibilityGaps.State, s: State, now: Long): List<VisibilityGaps.Gap> {
        val raw = VisibilityGaps.excluded(v, now, s.seq)
        if (s.changes.isEmpty()) return raw
        return VisibilityGaps.normalize(
            raw.flatMap { g ->
                val shifts = shiftsBetween(s, g.fromSeq, g.toSeq)
                listOf(VisibilityGaps.Gap(g.from, g.to), VisibilityGaps.Gap(g.from + shifts.min(), g.to + shifts.max()))
            },
            cap = Int.MAX_VALUE,
        )
    }

    /**
     * Lot B7 (§4.2) — Défaut autour de minuit : quand l'heure du téléphone change, Android
     * re-date l'usage de la veille et peut l'amener dans le nouveau jour, où il serait compté
     * une seconde fois. Rend le premier instant du jour commençant à [dayStartMs] dans le repère
     * RE-DATÉ : la position la plus tardive qu'un usage de la VEILLE peut occuper après tous les
     * changements connus. Jamais avant [dayStartMs].
     *
     * Juste avant un changement, l'heure valait `observée - écart` ; la veille s'arrêtait donc au
     * plus tard à cette heure, ou à minuit si elle était passée. Cet usage a ensuite suivi ce
     * changement et TOUS les suivants. Le jour du changement n'entre pas en compte : une avance
     * d'avant minuit suivie d'un petit recul laisse la veille dans le nouveau jour, alors que
     * l'heure observée à l'avance est encore à venir (essai S19.2 passé à minuit).
     */
    private fun firstInstant(dayStartMs: Long, s: State): Long {
        var floor = dayStartMs
        var shiftAfter = 0L
        for (i in minOf(s.changes.size, s.changeWalls.size) - 1 downTo 0) {
            val wall = s.changeWalls[i]
            val merged = i == 0 && s.seq > s.changes.size
            // Bloc fusionné : ordre et heures exacts perdus, on borne au plus tard.
            val before = if (merged) maxOf(wall, wall - s.changes[i]) else wall - s.changes[i]
            val shift = shiftAfter + if (merged) maxOf(s.changes[i], s.blockMax) else s.changes[i]
            if (wall > 0L) floor = maxOf(floor, minOf(dayStartMs, before) + shift)
            shiftAfter += s.changes[i]
        }
        return floor
    }

    /**
     * Fenêtre d'usage d'un jour [[dayStartMs], [nextDayMs]), arrêtée à [now] : chaque jour finit
     * là où le suivant commence. L'usage re-daté reste ainsi dans SON jour, une seule fois (la
     * veille garde son total, le nouveau jour ne le reprend pas).
     */
    fun dayWindow(dayStartMs: Long, nextDayMs: Long, now: Long, s: State): LongRange {
        val end = minOf(now, firstInstant(nextDayMs, s))
        return minOf(end, firstInstant(dayStartMs, s)) until end
    }

    /**
     * Décalage net à signaler au parent (minutes, signé), ou null s'il est faible : sans
     * contenu, seulement « l'heure du téléphone a été changée de … ».
     */
    fun reportMinutes(s: State): Int? =
        (s.shift - s.legacyShift).takeIf { abs(it) >= REPORT_MIN_SHIFT_MS }?.let { (it / 60_000L).toInt() }

    fun changesToJson(changes: List<Long>): String = JSONArray().apply { changes.forEach { put(it) } }.toString()

    fun changesFromJson(json: String?): List<Long> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).map { arr.optLong(it) }
    }
}
