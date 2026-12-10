package fr.controleparental.child.compliance

import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 21 — File d'attente HORS LIGNE des réponses de l'enfant à l'écran d'accord
 * (logique PURE, testée sur JVM). Chaque réponse (accord ou refus) est gardée jusqu'à
 * ce que le serveur l'ait enregistrée, dans l'ordre, sans doublon :
 *  - avant un envoi, la dernière réponse connue du serveur est relue : si elle porte
 *    déjà la même décision et la même version (réponse perdue après l'écriture), la
 *    réponse est retirée sans être renvoyée ([ComplianceModels.alreadyRecorded]) ;
 *  - `too_many_requests` (10 par appareil et par 24 h) : on attend, jamais de rafale ;
 *  - erreur définitive du contrat (`missing_params`) : la réponse est abandonnée ;
 *  - réseau, session, serveur, appareil à vérifier : réessayée plus tard.
 * Deux réponses identiques à la suite n'en font qu'une (un double appui n'est pas un doublon).
 */
object AssentQueue {

    data class Pending(
        val granted: Boolean,
        val version: String,
        val textHash: String?,
        /** Heure murale de la réponse (affichage, ordre). */
        val answeredAt: Long,
        /** Pas de nouvel essai avant cette heure (0 = tout de suite). */
        val notBefore: Long = 0L,
        /** Réponse redemandée à 15 ans : le serveur doit l'enregistrer comme CONSENTEMENT (relecture N2). */
        val asConsent: Boolean = false,
    )

    /** Attente après `too_many_requests` (la limite du serveur court sur 24 h). */
    const val RATE_LIMIT_BACKOFF_MS = 60 * 60_000L

    /** Ajoute une réponse ; identique à la dernière en attente → rien de plus. */
    fun add(queue: List<Pending>, answer: Pending): List<Pending> {
        val last = queue.lastOrNull()
        return if (last != null && last.granted == answer.granted && last.version == answer.version && last.asConsent == answer.asConsent) queue else queue + answer
    }

    /** Résultat d'un envoi, vu par la file. */
    enum class Outcome { RECORDED, ALREADY_RECORDED, RATE_LIMITED, REJECTED, RETRY }

    /** Classe la réponse du serveur à `child_record_assent`. */
    fun outcome(ok: Boolean, contractError: String?): Outcome = when {
        ok -> Outcome.RECORDED
        contractError == "too_many_requests" -> Outcome.RATE_LIMITED
        contractError == "missing_params" -> Outcome.REJECTED
        else -> Outcome.RETRY
    }

    /** File après l'envoi de sa PREMIÈRE réponse. */
    fun after(queue: List<Pending>, outcome: Outcome, now: Long): List<Pending> {
        if (queue.isEmpty()) return queue
        return when (outcome) {
            Outcome.RECORDED, Outcome.ALREADY_RECORDED, Outcome.REJECTED -> queue.drop(1)
            Outcome.RATE_LIMITED -> listOf(queue.first().copy(notBefore = now + RATE_LIMIT_BACKOFF_MS)) + queue.drop(1)
            Outcome.RETRY -> queue
        }
    }

    /**
     * Résultat de l'envoi de [item] appliqué à la file COURANTE (relecture N11) : une réponse
     * ajoutée pendant l'envoi n'est jamais écrasée. [item] n'est plus dans la file : inchangée.
     */
    fun afterItem(current: List<Pending>, item: Pending, outcome: Outcome, now: Long): List<Pending> {
        val i = current.indexOf(item)
        if (i < 0) return current
        return when (outcome) {
            Outcome.RECORDED, Outcome.ALREADY_RECORDED, Outcome.REJECTED -> current.filterIndexed { j, _ -> j != i }
            Outcome.RATE_LIMITED -> current.mapIndexed { j, p -> if (j == i) p.copy(notBefore = now + RATE_LIMIT_BACKOFF_MS) else p }
            Outcome.RETRY -> current
        }
    }

    /** La première réponse peut-elle partir maintenant ? */
    fun ready(queue: List<Pending>, now: Long): Boolean = queue.firstOrNull()?.let { now >= it.notBefore } == true

    fun toJson(queue: List<Pending>): String = JSONArray().apply {
        queue.forEach {
            put(
                JSONObject().put("granted", it.granted).put("version", it.version)
                    .put("hash", it.textHash ?: JSONObject.NULL).put("at", it.answeredAt).put("notBefore", it.notBefore)
                    .put("consent", it.asConsent),
            )
        }
    }.toString()

    fun fromJson(json: String?): List<Pending> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val version = o.optString("version").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            Pending(
                granted = o.optBoolean("granted"),
                version = version,
                textHash = if (o.isNull("hash")) null else o.optString("hash"),
                answeredAt = o.optLong("at"),
                notBefore = o.optLong("notBefore"),
                asConsent = o.optBoolean("consent", false),
            )
        }
    }
}
