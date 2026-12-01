package fr.controleparental.child.enforce

/**
 * LOT 13a — Délai de grâce (V6) : état des prolongations « encore X minutes »
 * prises par l'enfant (pur, testable, sérialisé en texte dans PolicyCache).
 *
 * [day] = jour local (AAAA-MM-JJ) des [uses] ; [until] = fin de la prolongation
 * en cours (epoch ms).
 */
data class GraceState(val day: String, val uses: Int, val until: Long) {

    fun usesOn(today: String): Int = if (day == today) uses else 0

    /**
     * Prolongation en cours ? Bornée à [MAX_GRACE_MS] dans le futur : reculer
     * l'horloge du téléphone ne transforme pas une minute en journée.
     */
    fun activeAt(now: Long, today: String): Boolean =
        day == today && now < until && until - now <= MAX_GRACE_MS

    fun use(now: Long, today: String, minutes: Int): GraceState =
        GraceState(today, usesOn(today) + 1, now + minutes.coerceIn(0, MAX_GRACE_MINUTES) * 60_000L)

    fun input(now: Long, today: String) = GraceInput(activeAt(now, today), usesOn(today))

    fun serialize(): String = "$day|$uses|$until"

    companion object {
        /** Maximum accepté par le serveur (access_policies.grace_minutes ≤ 15). */
        const val MAX_GRACE_MINUTES = 15
        const val MAX_GRACE_MS = MAX_GRACE_MINUTES * 60_000L
        val NONE = GraceState("", 0, 0L)

        fun parse(s: String?): GraceState {
            val p = s?.split('|') ?: return NONE
            if (p.size != 3) return NONE
            return GraceState(p[0], p[1].toIntOrNull() ?: return NONE, p[2].toLongOrNull() ?: return NONE)
        }
    }
}
