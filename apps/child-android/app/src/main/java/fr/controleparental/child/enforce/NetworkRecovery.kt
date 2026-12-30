package fr.controleparental.child.enforce

/**
 * Retour d'Internet, horloge monotone. Le callback signale, la boucle locale prend
 * le travail au prochain passage (~1 s), sans alarme ni verrou de réveil. Chaque
 * lecture avance indépendamment : un appel lent ne retarde pas le filtre DNS.
 */
class NetworkRecovery {
    enum class Read { FILTER, RULES, COMMANDS }

    private val pending = mutableMapOf<Read, Long>()
    private val running = mutableSetOf<Read>()
    private val retried = mutableSetOf<Read>()
    private var lastSignal: Long? = null
    private var reportPending = false

    @Synchronized
    fun available(now: Long) {
        if (lastSignal?.let { now - it < 5_000L } == true) return
        lastSignal = now
        reportPending = true
        for (read in Read.entries) {
            if (read !in running && read !in pending) {
                pending[read] = now
                retried.remove(read)
            }
        }
    }

    @Synchronized
    fun take(now: Long): List<Read> {
        val due = pending.filterValues { it <= now }.keys.toList()
        for (read in due) {
            pending.remove(read)
            running.add(read)
        }
        return due
    }

    @Synchronized
    fun finished(read: Read, success: Boolean, now: Long) {
        if (running.remove(read) && !success && retried.add(read)) pending[read] = now + 1_000L
    }

    @Synchronized
    fun busy(): Boolean = pending.isNotEmpty() || running.isNotEmpty()

    /** Une seule demande de relevé, une fois les lectures prioritaires terminées. */
    @Synchronized
    fun takeReport(): Boolean {
        if (!reportPending || busy()) return false
        reportPending = false
        return true
    }
}
