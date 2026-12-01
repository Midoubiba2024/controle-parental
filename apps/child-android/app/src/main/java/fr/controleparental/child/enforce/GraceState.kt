package fr.controleparental.child.enforce

/**
 * LOT 13a — Délai de grâce (V6) : état des prolongations « encore X minutes »
 * prises par l'enfant (pur, testable, sérialisé en texte dans PolicyCache).
 *
 * [day] = jour local (AAAA-MM-JJ) des [uses] ; [until] = fin de la prolongation
 * en cours (epoch ms). La prolongation est rattachée à l'appli [pkg] pour
 * laquelle elle a été prise : elle lève, le temps qu'elle dure, toutes les limites
 * atteintes NON NULLES de CETTE appli, jamais celles d'une autre (null = ancien
 * format : vaut pour toutes, le temps qu'elle se termine — 15 minutes au plus).
 * [reason] est conservé (trace) mais n'est plus lu par le moteur (revue tour 3).
 */
data class GraceState(
    val day: String,
    val uses: Int,
    val until: Long,
    val pkg: String? = null,
    val reason: BlockReason? = null,
) {

    fun usesOn(today: String): Int = if (day == today) uses else 0

    /**
     * Prolongation en cours ? Bornée à [MAX_GRACE_MS] dans le futur : reculer
     * l'horloge du téléphone ne transforme pas une minute en journée.
     */
    fun activeAt(now: Long, today: String): Boolean =
        day == today && now < until && until - now <= MAX_GRACE_MS

    /** L'enfant prend une prolongation de [minutes] sur [pkg], pour la limite [reason]. */
    fun use(now: Long, today: String, minutes: Int, pkg: String?, reason: BlockReason?): GraceState =
        GraceState(today, usesOn(today) + 1, now + minutes.coerceIn(0, MAX_GRACE_MINUTES) * 60_000L, pkg, reason)

    /** Vue du moteur pour l'appli [pkg] : la prolongation n'est active que sur l'appli où elle a été prise. */
    fun input(now: Long, today: String, pkg: String): GraceInput {
        val active = activeAt(now, today) && (this.pkg == null || this.pkg == pkg)
        return GraceInput(active, usesOn(today), reason.takeIf { active })
    }

    /** « jour|usages|fin|paquet|motif » (paquet et motif vides si inconnus). */
    fun serialize(): String = "$day|$uses|$until|${pkg.orEmpty()}|${reason?.name.orEmpty()}"

    companion object {
        /** Maximum accepté par le serveur (access_policies.grace_minutes ≤ 15). */
        const val MAX_GRACE_MINUTES = 15
        const val MAX_GRACE_MS = MAX_GRACE_MINUTES * 60_000L
        val NONE = GraceState("", 0, 0L)

        /** Relit [serialize] ; accepte aussi l'ancien format « jour|usages|fin ». Illisible → [NONE]. */
        fun parse(s: String?): GraceState {
            val p = s?.split('|') ?: return NONE
            if (p.size != 3 && p.size != 5) return NONE
            val uses = p[1].toIntOrNull() ?: return NONE
            val until = p[2].toLongOrNull() ?: return NONE
            if (p.size == 3) return GraceState(p[0], uses, until)
            val reason = if (p[4].isEmpty()) null else BlockReason.entries.firstOrNull { it.name == p[4] } ?: return NONE
            return GraceState(p[0], uses, until, p[3].ifEmpty { null }, reason)
        }
    }
}
