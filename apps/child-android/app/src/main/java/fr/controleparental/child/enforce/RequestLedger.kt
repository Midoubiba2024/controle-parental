package fr.controleparental.child.enforce

/**
 * LOT 13a — Demandes de l'enfant depuis l'écran de pause (pur, testable).
 *
 * Une demande n'est proposée que si son acceptation a un EFFET sur le motif qui
 * bloque réellement :
 *   * limite d'appli ou de catégorie → « 15 minutes de plus » sur CETTE appli
 *     (le bonus repousse toutes les limites qui s'appliquent à elle) ;
 *   * limite du jour → « 15 minutes de plus » pour tout ;
 *   * nouvelle appli en attente → demande de validation (l'appli validée reste
 *     soumise aux limites) ;
 *   * appli ou catégorie bloquée → demande de déblocage (règle « Autoriser ») ;
 *   * horaire, coucher, mode École, pause demandée par les parents → AUCUN bouton :
 *     aucune « exception » n'existe côté serveur, on ne promet rien.
 */
enum class RequestAction(val kind: String, val perApp: Boolean) {
    EXTRA_TIME_APP("extra_time", true),
    EXTRA_TIME_GLOBAL("extra_time", false),
    APPROVE_NEW_APP("unblock_app", true),
    UNBLOCK_APP("unblock_app", true);

    companion object {
        const val EXTRA_MINUTES = 15
        /** Valeur de payload.reason d'une demande de validation de nouvelle appli. */
        const val REASON_NEW_APP = "new_app"
        const val REASON_BLOCKED = "blocked"

        fun forReason(reason: BlockReason): RequestAction? = when (reason) {
            BlockReason.LIMIT_APP, BlockReason.LIMIT_CATEGORY -> EXTRA_TIME_APP
            BlockReason.LIMIT_GLOBAL -> EXTRA_TIME_GLOBAL
            BlockReason.NEW_APP_PENDING -> APPROVE_NEW_APP
            BlockReason.BLOCK_APP, BlockReason.BLOCK_CATEGORY -> UNBLOCK_APP
            else -> null
        }
    }
}

enum class RequestStatus { PENDING, APPROVED, DENIED }

/** Ce que l'écran de pause dit de la demande en cours. */
enum class RequestState { NONE, PENDING, APPROVED, DENIED }

/**
 * Registre local des demandes récentes (identifiant généré sur l'appareil, statut
 * relu sur le serveur). Sert à montrer à l'enfant « en attente / acceptée /
 * refusée » et à éviter les demandes en double.
 */
class RequestLedger(entries: List<Entry> = emptyList()) {

    data class Entry(
        val id: String,
        val action: RequestAction,
        val pkg: String?,            // null pour une demande « pour tout »
        val createdAt: Long,
        val status: RequestStatus,
        val decidedAt: Long,         // instant où l'appareil a APPRIS la décision (0 = en attente)
    )

    private val entries = ArrayList(entries)

    fun all(): List<Entry> = entries.toList()

    fun pendingIds(): List<String> = entries.filter { it.status == RequestStatus.PENDING }.map { it.id }

    fun add(id: String, action: RequestAction, pkg: String?, now: Long) {
        entries += Entry(id, action, key(action, pkg), now, RequestStatus.PENDING, 0L)
    }

    /**
     * Statut lu sur le serveur ([serverStatus] : pending/approved/denied/cancelled).
     * Renvoie true si la demande vient d'être ACCEPTÉE (resynchroniser les règles).
     */
    fun update(id: String, serverStatus: String, now: Long): Boolean {
        val i = entries.indexOfFirst { it.id == id }
        if (i < 0) return false
        val e = entries[i]
        if (e.status != RequestStatus.PENDING) return false
        when (serverStatus) {
            "approved" -> { entries[i] = e.copy(status = RequestStatus.APPROVED, decidedAt = now); return true }
            "denied" -> entries[i] = e.copy(status = RequestStatus.DENIED, decidedAt = now)
            "cancelled" -> entries.removeAt(i)
        }
        return false
    }

    /** Oublie les demandes qui n'ont plus rien à dire à l'enfant. */
    fun prune(now: Long) {
        entries.removeAll { stateOf(it, now) == RequestState.NONE }
    }

    /** État à afficher pour ([action], [pkg]) : la demande la plus récente encore parlante. */
    fun state(action: RequestAction, pkg: String?, now: Long): RequestState {
        val k = key(action, pkg)
        return entries.filter { it.action == action && it.pkg == k }
            .sortedByDescending { it.createdAt }
            .map { stateOf(it, now) }
            .firstOrNull { it != RequestState.NONE } ?: RequestState.NONE
    }

    private fun stateOf(e: Entry, now: Long): RequestState = when (e.status) {
        // Une demande restée sans réponse un jour entier peut être refaite.
        RequestStatus.PENDING -> if (now - e.createdAt < PENDING_TTL_MS) RequestState.PENDING else RequestState.NONE
        // « Acceptée » ne s'affiche que le temps que les règles se resynchronisent.
        RequestStatus.APPROVED -> if (now - e.decidedAt < APPROVED_SHOWN_MS) RequestState.APPROVED else RequestState.NONE
        // Après un refus, pas de nouvelle demande identique pendant un quart d'heure.
        RequestStatus.DENIED -> if (now - e.decidedAt < DENIED_COOLDOWN_MS) RequestState.DENIED else RequestState.NONE
    }

    fun serialize(): String = entries.joinToString("\n") {
        listOf(it.id, it.action.name, it.pkg.orEmpty(), it.createdAt, it.status.name, it.decidedAt).joinToString("|")
    }

    companion object {
        const val PENDING_TTL_MS = 24 * 3_600_000L
        const val APPROVED_SHOWN_MS = 2 * 60_000L
        const val DENIED_COOLDOWN_MS = 15 * 60_000L

        private fun key(action: RequestAction, pkg: String?): String? = pkg.takeIf { action.perApp }

        fun parse(s: String?): RequestLedger {
            val out = ArrayList<Entry>()
            for (line in s.orEmpty().lines()) {
                val p = line.split('|')
                if (p.size != 6) continue
                out += Entry(
                    id = p[0],
                    action = runCatching { RequestAction.valueOf(p[1]) }.getOrNull() ?: continue,
                    pkg = p[2].ifEmpty { null },
                    createdAt = p[3].toLongOrNull() ?: continue,
                    status = runCatching { RequestStatus.valueOf(p[4]) }.getOrNull() ?: continue,
                    decidedAt = p[5].toLongOrNull() ?: continue,
                )
            }
            return RequestLedger(out)
        }
    }
}

/**
 * LOT 13a — Une seule demande à la fois par (type, appli) : un double appui sur le
 * bouton de l'écran de pause n'envoie pas deux demandes (pur, sûr entre fils).
 * [tryAcquire] renvoie false si la même demande est déjà en cours d'envoi ;
 * [release] la libère une fois l'envoi terminé (réussi ou non).
 */
class InFlightRequests {
    private val inFlight = HashSet<String>()

    fun tryAcquire(action: RequestAction, pkg: String?): Boolean =
        synchronized(inFlight) { inFlight.add(key(action, pkg)) }

    fun release(action: RequestAction, pkg: String?) {
        synchronized(inFlight) { inFlight.remove(key(action, pkg)) }
    }

    private fun key(action: RequestAction, pkg: String?): String =
        action.name + "|" + (if (action.perApp) pkg.orEmpty() else "")
}
