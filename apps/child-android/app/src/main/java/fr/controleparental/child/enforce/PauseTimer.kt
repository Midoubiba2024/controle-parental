package fr.controleparental.child.enforce

/**
 * LOT 13d — Pause avec durée (15, 30, 60 minutes ou jusqu'à reprise), logique PURE.
 *
 * La fin de la pause est appliquée PAR LE TÉLÉPHONE, même hors ligne. Tant que
 * le téléphone n'a pas redémarré, elle est mesurée en temps ÉCOULÉ depuis le
 * démarrage : changer l'heure du téléphone ne raccourcit ni n'allonge la pause.
 * Après un redémarrage (le temps écoulé repart de zéro), on se rabat sur l'heure
 * murale enregistrée.
 */
object PauseTimer {

    data class State(
        val active: Boolean = false,
        val startedWallMs: Long = 0L,
        /** Fin en heure murale (0 = jusqu'à reprise). */
        val untilWallMs: Long = 0L,
        /** Fin en temps écoulé depuis le démarrage (valable pour [boot] seulement). */
        val untilElapsedMs: Long = 0L,
        val boot: Int = -1,
        /** Message du parent à montrer sur l'écran de pause (null = aucun). */
        val message: String? = null,
    ) {
        val timed: Boolean get() = untilWallMs != 0L
    }

    /** Durées proposées par la console ; toute autre valeur de 1 à 1440 min reste acceptée. */
    const val MAX_MINUTES = 24 * 60

    /** [durationMs] null ou ≤ 0 : jusqu'à reprise. */
    fun start(durationMs: Long?, message: String?, nowWallMs: Long, nowElapsedMs: Long, boot: Int): State {
        val d = durationMs?.takeIf { it > 0 }?.coerceAtMost(MAX_MINUTES * 60_000L)
        return State(
            active = true,
            startedWallMs = nowWallMs,
            untilWallMs = if (d == null) 0L else nowWallMs + d,
            untilElapsedMs = if (d == null) 0L else nowElapsedMs + d,
            boot = boot,
            message = message?.trim()?.takeIf { it.isNotEmpty() }?.take(MAX_MESSAGE),
        )
    }

    /** Temps de pause restant ; null = jusqu'à reprise ; 0 = terminée (ou inactive). */
    fun remainingMs(s: State, nowWallMs: Long, nowElapsedMs: Long, boot: Int): Long? {
        if (!s.active) return 0L
        if (!s.timed) return null
        val left = if (boot != -1 && boot == s.boot) s.untilElapsedMs - nowElapsedMs else s.untilWallMs - nowWallMs
        return left.coerceAtLeast(0L)
    }

    fun isActive(s: State, nowWallMs: Long, nowElapsedMs: Long, boot: Int): Boolean =
        s.active && remainingMs(s, nowWallMs, nowElapsedMs, boot) != 0L

    const val MAX_MESSAGE = 500
}
