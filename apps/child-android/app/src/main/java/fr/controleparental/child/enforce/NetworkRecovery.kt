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
    private var firstSignalAt = 0L
    private var reportPending = false
    private var cyclePending = false
    private var commandsFinishedAt: Long? = null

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
                if (!busy() && !reportPending && !cyclePending) {
                    firstSignalAt = now
                    reportPending = true
                    cyclePending = true
                }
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
        if (read == Read.COMMANDS) commandsFinishedAt = now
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

    // Aucun autre signal ni nouvel essai ne décale cette échéance.
    @Synchronized
    fun blocksRoutine(now: Long): Boolean = busy() && now - firstSignalAt < 10_000L

    /** Le cycle qui lit notamment les messages doit partir même entre deux échéances.
     * Ne le consommer que lorsque le cycle précédent a libéré sa place. */
    @Synchronized
    fun takeCycle(now: Long): Boolean {
        if (!cyclePending || blocksRoutine(now)) return false
        cyclePending = false
        return true
    }

    @Synchronized
    fun commandsCovered(now: Long): Boolean =
        Read.COMMANDS in running || Read.COMMANDS in pending ||
            commandsFinishedAt?.let { now - it < NetworkCadence.COMMANDS_MS } == true

    /** Une seule demande de relevé, après les lectures ou au bout de dix secondes. */
    @Synchronized
    fun takeReport(now: Long): Boolean {
        if (!reportPending || blocksRoutine(now)) return false
        reportPending = false
        return true
    }
}
