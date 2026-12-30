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
    private val lastSuccess = mutableMapOf<Read, Long>()
    private val signalledWhileRunning = mutableSetOf<Read>()
    private var reportPending = false

    fun available(now: Long) = signal(now, null)

    // Une validation tardive ne rejoue pas le travail déjà fait sur ce réseau.
    fun validated(now: Long, availableAt: Long) = signal(now, availableAt)

    @Synchronized
    private fun signal(now: Long, availableAt: Long?) {
        for (read in Read.entries) {
            val success = lastSuccess[read]
            if (success != null && (now - success < 5_000L || (availableAt != null && success >= availableAt))) continue
            if (read in running) {
                signalledWhileRunning.add(read)
            } else if (read !in pending) {
                reportPending = true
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
    fun isRetry(read: Read): Boolean = read in retried

    @Synchronized
    fun finished(read: Read, success: Boolean, now: Long) {
        if (!running.remove(read)) return
        if (success) {
            signalledWhileRunning.remove(read)
            lastSuccess[read] = now
        } else {
            lastSuccess.remove(read)
            // Garder le signal reçu en vol jusqu'au résultat de la reprise
            // automatique. Si elle échoue aussi, une seule lecture supplémentaire.
            if (retried.add(read) || signalledWhileRunning.remove(read)) pending[read] = now + 1_000L
        }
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
