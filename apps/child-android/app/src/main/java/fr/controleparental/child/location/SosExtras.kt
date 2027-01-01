package fr.controleparental.child.location

import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 20 — Compléments d'un SOS (#34) : messages de l'enfant envoyés APRÈS son SOS.
 *
 * Règles (logique PURE, testée en JVM — SosExtrasTest) :
 *  - le SOS part toujours d'abord, tel quel : un complément n'est JAMAIS un préalable
 *    ni un retard ; il ne part que pour un SOS que le serveur CONNAÎT (envoi confirmé
 *    ou état relu), sinon il attend dans la file ;
 *  - file hors ligne : chaque message garde son identifiant (rejeu sans doublon côté
 *    serveur, RPC `sos_add_note`) et son état visible par l'enfant (en attente,
 *    envoyé, refusé) ;
 *  - messages rapides (codes, textes dans strings.xml) ou texte libre de
 *    [MAX_TEXT] caractères au plus.
 */
object SosExtras {

    const val MAX_TEXT = 200

    /** Au-delà, un message encore en attente n'est plus envoyé (même borne que le serveur). */
    const val MAX_AGE_MS = 24 * 60 * 60_000L

    /** Messages rapides : code envoyé au serveur → texte traduit à l'affichage (enfant, console, SMS). */
    enum class Quick(val code: String) { LOST("lost"), DANGER("danger"), CALL_ME("call_me"), BATTERY_LOW("battery_low") }

    enum class State { PENDING, SENT, REFUSED }

    data class Note(
        val id: String,
        val sosId: String,
        val quick: String?,
        val text: String?,
        val createdWallMs: Long,
        val state: State = State.PENDING,
        // Repère local du bouton de réassurance. Une saisie identique reste indépendante.
        val presetText: Boolean = false,
    )

    /** Texte libre normalisé (espaces, caractères de contrôle) ; null s'il est vide ou trop long. */
    fun cleanText(raw: String?): String? {
        val t = raw.orEmpty().replace(Regex("[\\p{Cntrl}]+"), " ").replace(Regex("\\s{2,}"), " ").trim()
        return t.takeIf { it.isNotEmpty() && it.length <= MAX_TEXT }
    }

    /** Coupe une saisie à [MAX_TEXT] sans jamais séparer une paire de substitution (émoji). */
    fun limitInput(raw: String): String =
        fr.controleparental.child.ui.model.Conversation.safeTake(raw, MAX_TEXT)

    /**
     * LOT 24 — Anti-rebond des messages rapides : un même message rapide n'est pas
     * renvoyé pour le même SOS dans cette fenêtre (constat du 10/12/2026 : 10 fois
     * « Je suis perdu(e) » en 3 s, la confirmation étant cachée par le clavier).
     */
    const val QUICK_REPEAT_MS = 30_000L

    /**
     * LOT 24 — Le message rapide [quick] déjà ajouté à [sosId] dans les [windowMs]
     * (le plus récent), ou null. Mesure en valeur absolue : une horloge reculée ne
     * fait pas échapper un doublon ; une horloge très décalée laisse passer le message
     * (jamais un premier message bloqué). Le retour affiché SUR le bouton en découle.
     */
    fun recentQuick(notes: List<Note>, sosId: String, quick: String, nowWallMs: Long, windowMs: Long = QUICK_REPEAT_MS): Note? =
        notes.filter { it.sosId == sosId && it.quick == quick && kotlin.math.abs(nowWallMs - it.createdWallMs) < windowMs }
            .maxByOrNull { it.createdWallMs }

    fun recentPreset(notes: List<Note>, sosId: String, text: String, nowWallMs: Long): Note? =
        notes.filter { it.presetText && it.sosId == sosId && it.text == text &&
            kotlin.math.abs(nowWallMs - it.createdWallMs) < QUICK_REPEAT_MS }
            .maxByOrNull { it.createdWallMs }

    /** Message valide : un code rapide connu, ou un texte libre accepté. */
    fun valid(quick: String?, text: String?): Boolean =
        (quick != null && Quick.entries.any { it.code == quick } && text == null) ||
            (quick == null && cleanText(text) != null)

    /**
     * Messages à envoyer maintenant : en attente, récents, et seulement pour un SOS
     * que le serveur connaît ([confirmedSos]) — jamais avant le SOS lui-même. Dans
     * l'ordre où l'enfant les a écrits.
     */
    fun toSend(notes: List<Note>, confirmedSos: Set<String>, nowWallMs: Long): List<Note> =
        notes.filter { it.state == State.PENDING && it.sosId in confirmedSos && nowWallMs - it.createdWallMs <= MAX_AGE_MS }
            .sortedBy { it.createdWallMs }

    /** Résultat d'un envoi. */
    sealed interface Outcome {
        data object Sent : Outcome
        /** Refus définitif du serveur (SOS d'un autre, clos depuis longtemps, message invalide). */
        data object Refused : Outcome
        /** Réseau, session, serveur : on réessaiera. */
        data object Retry : Outcome
    }

    /** Réponse de la RPC `sos_add_note` (corps JSON) ou code d'erreur client → [Outcome]. */
    fun outcome(body: String?, errorCode: String?): Outcome {
        if (errorCode != null) {
            // Refus CERTAIN reçu (4xx) : définitif ; réseau / 5xx / session : reprise.
            return if (errorCode.startsWith("http_4") && !errorCode.startsWith("http_401") && !errorCode.startsWith("http_408") &&
                !errorCode.startsWith("http_429")) Outcome.Refused else Outcome.Retry
        }
        val o = runCatching { JSONObject(body.orEmpty()) }.getOrNull() ?: return Outcome.Retry
        return when {
            o.has("id") -> Outcome.Sent
            o.optString("error") in setOf("not_allowed", "invalid", "too_many") -> Outcome.Refused
            else -> Outcome.Retry
        }
    }

    /** Messages gardés : ceux de moins de [MAX_AGE_MS] (la file ne grossit pas indéfiniment). */
    fun prune(notes: List<Note>, nowWallMs: Long): List<Note> = notes.filter { nowWallMs - it.createdWallMs <= MAX_AGE_MS }

    // --- Sérialisation de la file (SharedPreferences) -------------------------------
    fun encode(notes: List<Note>): String = JSONArray().apply {
        notes.forEach { n ->
            put(JSONObject().put("id", n.id).put("sos", n.sosId).put("q", n.quick ?: JSONObject.NULL)
                .put("t", n.text ?: JSONObject.NULL).put("at", n.createdWallMs).put("s", n.state.name).put("preset", n.presetText))
        }
    }.toString()

    fun decode(raw: String?): List<Note> {
        val a = runCatching { JSONArray(raw.orEmpty()) }.getOrNull() ?: return emptyList()
        return (0 until a.length()).mapNotNull { i ->
            val o = a.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val sos = o.optString("sos").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            Note(
                id = id, sosId = sos,
                quick = if (o.isNull("q")) null else o.optString("q"),
                text = if (o.isNull("t")) null else o.optString("t"),
                createdWallMs = o.optLong("at"),
                presetText = o.optBoolean("preset"),
                state = runCatching { State.valueOf(o.optString("s")) }.getOrDefault(State.PENDING),
            )
        }
    }
}

/**
 * LOT 20 — Boutons « Appeler papa / maman » (#35) : numéros que les parents ont choisi
 * de montrer, synchronisés depuis le serveur (RPC `sos_call_contacts`) et gardés sur
 * le téléphone pour marcher SANS Internet.
 *
 * L'appel passe UNIQUEMENT par le composeur du système, numéro pré-rempli
 * (ACTION_DIAL) : l'enfant appuie lui-même sur « Appeler ». Jamais d'appel
 * passé à sa place (pas de CALL_PHONE, pas d'ACTION_CALL) — vérifié par
 * SosExtrasTest.
 */
object SosCall {

    data class Contact(val label: String, val phone: String)

    private val E164 = Regex("^\\+[1-9][0-9]{7,14}$")

    /** Adresse du composeur pré-rempli ; null pour un numéro invalide (jamais composé). */
    fun dialUri(phone: String): String? = phone.takeIf { E164.matches(it) }?.let { "tel:$it" }

    /** Réponse de `sos_call_contacts` → contacts valides (3 au plus par parent, 6 en tout). */
    fun parse(body: String?): List<Contact>? {
        val o = runCatching { JSONObject(body.orEmpty()) }.getOrNull() ?: return null
        val a = o.optJSONArray("contacts") ?: return null
        return (0 until a.length()).mapNotNull { i ->
            val c = a.optJSONObject(i) ?: return@mapNotNull null
            val label = c.optString("label").trim().take(30)
            val phone = c.optString("phone")
            if (label.isEmpty() || dialUri(phone) == null) null else Contact(label, phone)
        }.distinctBy { it.phone }.take(6)
    }

    /** Moyens par lesquels un SOS de l'enfant prévient ses parents aujourd'hui (transparence). */
    data class Channels(val push: Boolean, val sms: Boolean, val whatsapp: Boolean)

    fun channels(body: String?): Channels? {
        val o = runCatching { JSONObject(body.orEmpty()) }.getOrNull()?.optJSONObject("channels") ?: return null
        return Channels(o.optBoolean("push"), o.optBoolean("sms"), o.optBoolean("whatsapp"))
    }

    fun encodeChannels(c: Channels): String =
        JSONObject().put("channels", JSONObject().put("push", c.push).put("sms", c.sms).put("whatsapp", c.whatsapp)).toString()

    fun encode(contacts: List<Contact>): String =
        JSONObject().put("contacts", JSONArray().apply { contacts.forEach { put(JSONObject().put("label", it.label).put("phone", it.phone)) } }).toString()
}
