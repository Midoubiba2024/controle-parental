package fr.controleparental.child.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 38 — Ce que le téléphone sait de l'accord de l'enfant sur ses appels, pour UN appairage
 * (docs/26-APPELS-ACCORD.md §4). PUR : chaque changement rend un nouvel état (CallConsentTest).
 *
 * Une seule règle ouvre la lecture du journal d'appels, [sharing] : le serveur a enregistré
 * l'accord ET aucune réponse de l'enfant n'attend. Hors réseau, un retrait compte donc tout de
 * suite, et un accord seulement quand le serveur l'a enregistré.
 */
data class CallConsent(
    val device: String,
    /** Dernier état donné par le serveur ; null = jamais lu. */
    val server: Server? = null,
    /** Réponses pas encore enregistrées par le serveur : un accord, un retrait, ou un retrait puis un accord. */
    val waiting: List<Answer> = emptyList(),
    /** Pourquoi le serveur n'a pas gardé le dernier accord, quand son état ne le dit pas déjà. */
    val problem: String? = null,
    /** Demande déjà annoncée par une notification ; demande déjà montrée à l'écran. */
    val notified: String? = null,
    val opened: String? = null,
) {
    /** [AGE], [TERMS] : son âge ou les textes ont changé, l'ancien accord ne compte plus ; il choisit de nouveau. */
    enum class Sharing { ON, OFF, AGE, TERMS }

    data class Request(val id: String, val requestedAt: String)

    data class Server(
        val sharing: Sharing,
        val since: String? = null,
        /** Un parent a arrêté le partage à cette date, et l'enfant n'a rien choisi depuis. */
        val stoppedAt: String? = null,
        /** Nombre d'arrêts connus. Joint à un accord : donné sans connaître le dernier, il ne rouvre rien. */
        val stops: Int = 0,
        val termsOk: Boolean = true,
        val request: Request? = null,
    )

    /** [textHash] : empreinte du texte lu ; null pour l'interrupteur, qui coupe sans rien faire lire. */
    data class Answer(val accept: Boolean, val requestId: String?, val stops: Int, val version: String, val textHash: String?)

    /** Accord en cours : la seule clé du journal d'appels. */
    val sharing: CallSharing?
        get() = server?.since?.takeIf { server.sharing == Sharing.ON && waiting.isEmpty() }?.let { CallSharing(device, it) }

    /** Position de l'interrupteur : le dernier choix de l'enfant, même pas encore envoyé. */
    val chosen: Boolean
        get() = waiting.lastOrNull()?.accept ?: (server?.sharing == Sharing.ON)

    /** Demande des parents qui attend une réponse. */
    val request: Request? get() = server?.request?.takeIf { waiting.isEmpty() }

    /** L'enfant répond, sur l'écran d'accord ou avec l'interrupteur. */
    fun answered(accept: Boolean, version: String, textHash: String?): CallConsent {
        val requestId = request?.id ?: waiting.firstNotNullOfOrNull { it.requestId }
        val answer = Answer(accept, requestId, server?.stops ?: 0, version, textHash)
        // Un accord part APRÈS le retrait qui attend ; un retrait efface l'accord pas encore parti.
        return copy(waiting = if (accept) waiting.filterNot { it.accept } + answer else listOf(answer), problem = null)
    }

    /** Le serveur a traité [answer] et donne son nouvel état. */
    fun recorded(answer: Answer, state: Server, result: String): CallConsent {
        if (waiting.firstOrNull() != answer) return this      // l'enfant a changé d'avis pendant l'envoi
        return copy(server = state, waiting = waiting.drop(1), problem = result.takeIf { it !in SAID_BY_STATE })
    }

    /** Le serveur dit que le partage [s] n'existe plus ; la raison viendra avec le prochain état lu. */
    fun ended(s: CallSharing): CallConsent =
        if (sharing == s) copy(server = server?.copy(sharing = Sharing.OFF, since = null)) else this

    fun toJson(): String = JSONObject()
        .put("device", device)
        .put("server", server?.let { s ->
            JSONObject().put("sharing", s.sharing.name.lowercase()).put("since", s.since)
                .put("decision", s.stoppedAt?.let { STOPPED }).put("decided_at", s.stoppedAt)
                .put("stops", s.stops).put("terms_ok", s.termsOk)
                .put("request", s.request?.let { JSONObject().put("id", it.id).put("requested_at", it.requestedAt) })
        })
        .put("waiting", JSONArray(waiting.map { a ->
            JSONObject().put("accept", a.accept).put("request", a.requestId).put("stops", a.stops)
                .put("version", a.version).put("hash", a.textHash)
        }))
        .put("problem", problem).put("notified", notified).put("opened", opened)
        .toString()

    companion object {
        private const val STOPPED = "stopped"

        /** Résultats que l'état du serveur explique déjà à l'enfant. */
        private val SAID_BY_STATE = setOf("ok", "terms_required", "stopped_meanwhile")

        fun fromJson(json: String?): CallConsent? = runCatching {
            val o = JSONObject(json ?: return null)
            val answers = o.getJSONArray("waiting")
            CallConsent(
                device = o.getString("device"),
                server = o.optJSONObject("server")?.let(::server),
                waiting = List(answers.length()) { i ->
                    val a = answers.getJSONObject(i)
                    Answer(a.getBoolean("accept"), a.text("request"), a.getInt("stops"), a.getString("version"), a.text("hash"))
                },
                problem = o.text("problem"), notified = o.text("notified"), opened = o.text("opened"),
            )
        }.getOrNull()

        /** État donné par calls_consent_sync et calls_consent_answer (0097). */
        fun server(o: JSONObject): Server = Server(
            // Un mot inconnu (serveur plus récent) ne vaut jamais accord.
            sharing = Sharing.entries.firstOrNull { it.name.equals(o.getString("sharing"), ignoreCase = true) } ?: Sharing.OFF,
            since = o.text("since"),
            stoppedAt = o.text("decided_at")?.takeIf { o.text("decision") == STOPPED },
            stops = o.optInt("stops"),
            termsOk = o.optBoolean("terms_ok", true),
            request = o.optJSONObject("request")?.let { Request(it.getString("id"), it.getString("requested_at")) },
        )

        private fun JSONObject.text(name: String): String? = if (isNull(name)) null else getString(name)
    }
}
