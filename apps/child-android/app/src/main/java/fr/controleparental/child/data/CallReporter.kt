package fr.controleparental.child.data

import org.json.JSONArray
import org.json.JSONObject

/** Ce que l'envoi a besoin de savoir du journal d'appels du téléphone ([CallLogCollector]). */
interface CallLogSource {
    /** Fonction présente, accord de l'enfant en cours ET autorisation Android. */
    fun isEnabledAndGranted(): Boolean

    /** Numéro d'ordre de la dernière ligne du journal ; 0 = journal vide, null = illisible. */
    fun lastId(): Long?

    /** Lignes écrites après la ligne [id], dans l'ordre d'écriture ; null = illisible. */
    fun after(id: Long): List<CallLogCollector.Entry>?
}

/**
 * LOT 38 — Envoi des appels après l'accord de l'enfant (docs/26-APPELS-ACCORD.md §5). Logique
 * PURE : téléphone, réseau et heure sont injectés (CallReporterTest).
 *
 * Aucune erreur ne remonte au relevé : batterie et état des protections partent toujours, et
 * les appels non envoyés repartent au relevé suivant. Le point de départ ([CallStart]) n'avance
 * qu'après un envoi accepté.
 */
class CallReporter(
    private val log: CallLogSource,
    /** Notification de supervision visible en ce moment (invariant b). */
    private val visible: () -> Boolean,
    private val sharing: () -> CallSharing?,
    /** Le serveur dit que ce partage n'existe plus : il est oublié ici aussi. */
    private val endSharing: (CallSharing) -> Unit,
    private val gaps: () -> List<VisibilityGaps.Gap>,
    private val send: suspend (CallSharing, JSONArray) -> SupabaseClient.RpcReply,
    private val start: CallStart = CallStart.shared,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** Où en est l'envoi. Ne dit jamais combien d'appels sont partis ou ont été écartés. */
    enum class Outcome { OFF, STARTED, DONE, LATER, STOPPED }

    suspend fun report(): Outcome {
        val agreed = sharing()
        if (agreed == null || !log.isEnabledAndGranted()) {
            start.clear()
            return Outcome.OFF
        }
        if (!visible()) return Outcome.LATER
        val last = log.lastId() ?: return Outcome.LATER
        val point = start.current()?.takeIf { it.sharing == agreed && now() >= it.startedAt }
        if (point == null) {
            // Nouvel accord, application relancée ou heure reculée : on part du présent. La ligne
            // est lue AVANT l'heure : un appel terminé entre les deux est daté d'avant le point.
            start.open(CallStart.Point(agreed, last, now()))
            return Outcome.STARTED
        }
        if (last <= point.lastId) {
            // Rien de nouveau, ou journal effacé : on repart de sa dernière ligne.
            start.advance(point, last)
            return Outcome.DONE
        }
        val entries = log.after(point.lastId) ?: return Outcome.LATER
        // Coupures lues APRÈS les lignes : une coupure constatée entre-temps compte aussi.
        val cuts = gaps()
        var from: CallStart.Point = point
        for (batch in entries.chunked(BATCH_SIZE)) {
            // Relu avant CHAQUE envoi : un retrait arrête la suite aussitôt.
            if (sharing() != agreed || !log.isEnabledAndGranted()) {
                start.clear()
                return Outcome.STOPPED
            }
            if (!visible() || start.current() != from) return Outcome.LATER
            val calls = batch.mapNotNull { it.call }.filter { mayLeave(it, from.startedAt, cuts) }
            if (calls.isNotEmpty()) {
                when (read(send(agreed, BatchRows.toJsonArray(calls.map { BatchRows.call(it) })))) {
                    Answer.ACCEPTED, Answer.REFUSED -> Unit
                    Answer.LATER -> return Outcome.LATER
                    Answer.NOT_SHARED -> {
                        endSharing(agreed)
                        start.clear()
                        return Outcome.STOPPED
                    }
                }
            }
            from = start.advance(from, batch.last().id) ?: return Outcome.LATER
        }
        return Outcome.DONE
    }

    /** Ni avant le point de départ, ni pendant une coupure, ni daté du futur. */
    private fun mayLeave(call: CallLogCollector.CallRow, startedAt: Long, cuts: List<VisibilityGaps.Gap>): Boolean =
        call.occurredAt > startedAt && call.occurredAt <= now() + FUTURE_TOLERANCE_MS &&
            !CollectionWindows.inGap(call.occurredAt, cuts)

    private enum class Answer { ACCEPTED, REFUSED, NOT_SHARED, LATER }

    private fun read(reply: SupabaseClient.RpcReply): Answer {
        val error = reply.error
        if (error != null) {
            // Contenu refusé pour de bon : ce lot est abandonné, sinon il bloquerait les suivants.
            // Tout le reste (réseau, session, serveur en panne, fonction absente) : plus tard.
            return if (PostgrestErrors.status(error) in REFUSED_FOR_GOOD) Answer.REFUSED else Answer.LATER
        }
        return when (runCatching { JSONObject(reply.body).optString("status") }.getOrNull()) {
            "ok" -> Answer.ACCEPTED
            "not_shared" -> Answer.NOT_SHARED
            else -> Answer.LATER                              // rate_limited, réponse illisible
        }
    }

    private companion object {
        /** Le serveur accepte 200 appels au plus par envoi (calls_report, 0097). */
        const val BATCH_SIZE = 100

        /** Même tolérance que le serveur (0097) : horloge du téléphone un peu en avance. */
        const val FUTURE_TOLERANCE_MS = 10 * 60_000L

        val REFUSED_FOR_GOOD = setOf(400, 413, 422)
    }
}
