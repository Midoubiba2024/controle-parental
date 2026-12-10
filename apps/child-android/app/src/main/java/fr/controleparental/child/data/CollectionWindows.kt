package fr.controleparental.child.data

/**
 * Fenêtres de collecte PURES (LOT 12b, minimisation) : rien d'antérieur à
 * l'appairage de CET appareil ne part, même au premier cycle et même si
 * l'appareil a déjà servi à un autre enfant. [enrolledAt] = 0 (enrôlement
 * antérieur au LOT 12b) : comportement inchangé.
 */
object CollectionWindows {

    /**
     * Borne basse de l'usage compté pour les QUOTAS (application des règles SUR
     * l'appareil, rien n'est envoyé). Normalement l'appairage. Si l'horloge du
     * téléphone est EN RETARD sur l'appairage (heure reculée), on compte depuis
     * le début du jour : reculer l'heure ne désactive plus les limites (LOT 13d).
     */
    fun quotaFloor(enrolledAt: Long, now: Long): Long = if (now < enrolledAt) 0L else enrolledAt

    /**
     * Début du comptage des QUOTAS d'un jour commençant à [dayStart] (LOT 13d, S7) :
     * l'appairage s'il a eu lieu ce jour-là, sinon le début du jour — et le début
     * du jour si l'horloge est en retard sur l'appairage ([quotaFloor]). Point
     * d'entrée unique pour tout calcul local des quotas (EnforcementManager, LOT 13a) :
     * reculer l'heure ne vide jamais la fenêtre de comptage.
     */
    fun quotaCountFrom(dayStart: Long, enrolledAt: Long, now: Long): Long = maxOf(dayStart, quotaFloor(enrolledAt, now))

    /**
     * LOT 21 (invariant c) — date d'installation envoyée pour l'inventaire : rien d'avant
     * l'appairage ni d'une coupure observée ne part, pas même cette date. Une installation
     * ANTÉRIEURE à l'appairage, ou tombée dans une coupure ([gaps]), est envoyée INCONNUE
     * (null) — jamais remplacée par l'appairage (relecture, constat 4 : 40 applis
     * « installées le jour de l'appairage » et une « dernière installée » arbitraire).
     * [enrolledAt] = 0 : pas de borne. Android ne re-date pas cette date quand l'heure
     * change : bornes en heure murale BRUTE (appairage, coupures telles que notées).
     */
    /**
     * Borne basse de l'inventaire (relecture N3) : appairage ET fin des coupures PURGÉES —
     * une installation faite dans une coupure déjà purgée ne peut plus être exclue par
     * [inGap] : elle part inconnue. Heure murale brute (date non re-datée par Android).
     */
    fun inventoryFloor(enrolledAt: Long, purgedThrough: Long): Long = maxOf(enrolledAt, purgedThrough)

    fun installedAtSince(installedAt: Long?, enrolledAt: Long, gaps: List<VisibilityGaps.Gap> = emptyList()): Long? =
        installedAt?.takeIf { (enrolledAt <= 0L || it >= enrolledAt) && !inGap(it, gaps) }

    /** Début de lecture du journal d'appels (epoch ms). */
    fun callsSince(watermark: Long, enrolledAt: Long): Long = maxOf(watermark, enrolledAt)

    /**
     * Sous-fenêtres VISIBLES d'un jour [[dayStart], [dayEnd]) : bornées à
     * l'appairage puis privées des coupures de supervision ([gaps]). Vide si rien
     * ne reste. L'usage du jour est la somme de ces sous-fenêtres.
     */
    fun visibleWindows(dayStart: Long, dayEnd: Long, enrolledAt: Long, gaps: List<VisibilityGaps.Gap>): List<Pair<Long, Long>> {
        val base = usageWindow(dayStart, dayEnd, enrolledAt) ?: return emptyList()
        var windows = listOf(base)
        for (g in gaps.sortedBy { it.from }) {
            windows = windows.flatMap { (a, b) ->
                if (g.to <= a || g.from >= b) listOf(a to b)
                else listOfNotNull((a to g.from).takeIf { g.from > a }, (g.to to b).takeIf { g.to < b })
            }
        }
        return windows
    }

    /** Un appel (ou tout événement daté) tombe-t-il dans une coupure ? Bornes [from, to). */
    fun inGap(ts: Long, gaps: List<VisibilityGaps.Gap>): Boolean = gaps.any { ts >= it.from && ts < it.to }

    /**
     * Fenêtre d'agrégation d'un jour [[dayStart], [dayEnd]) bornée à [enrolledAt] :
     * null si le jour est entièrement antérieur à l'appairage, sinon le début
     * ramené à l'appairage.
     */
    fun usageWindow(dayStart: Long, dayEnd: Long, enrolledAt: Long): Pair<Long, Long>? {
        if (dayEnd <= enrolledAt || dayEnd <= dayStart) return null
        return maxOf(dayStart, enrolledAt) to dayEnd
    }
}
