package fr.controleparental.child.enforce

/** Budget de temps non renouvelable. Une synchro ou un deuxième onEnabled ne le recrée pas. */
data class SetupWindow(val remaining: Long, val elapsed: Long, val wall: Long, val boot: Int) {
    fun at(now: Long, clock: Long, currentBoot: Int): SetupWindow {
        if (remaining <= 0L) return this
        // Le temps monotone comprend la veille. Après redémarrage, soustraire
        // aussi le temps éteint. Un recul incohérent ferme la fenêtre.
        val used = when {
            boot == currentBoot && now >= elapsed -> now - elapsed
            boot < 0 || currentBoot <= boot || clock < wall -> remaining
            else -> maxOf(now, clock - wall)
        }
        return SetupWindow((remaining - used).coerceIn(0L, remaining), now, clock, currentBoot)
    }

    companion object {
        const val DURATION = 30 * 60_000L
    }
}
