package fr.controleparental.child.location

import org.json.JSONObject

/**
 * LOT 24 — Appui répété sur SOS pendant un SOS en cours : un signal d'urgence qui n'est
 * jamais perdu, mais qui ne crée pas de nouvel épisode. Le serveur (RPC `sos_repress`,
 * migration 0084) compte l'appui sur l'épisode et alerte de nouveau les parents AU PLUS
 * UNE FOIS PAR [WINDOW_MS] ET PAR SOS ; le premier appui de relance alerte toujours.
 *
 * Logique PURE (testée en JVM — SosRealertTest) : la règle de la fenêtre (même règle que
 * `app.sos_realert_due` côté serveur, vérifiée par le test), la lecture de la réponse, et
 * la phrase montrée à l'enfant — qui ne prétend jamais ses parents prévenus quand aucun
 * de leurs téléphones ne peut recevoir l'alerte (LOT 14).
 */
object SosRealert {

    /** Au plus une nouvelle alerte aux parents par 30 secondes et par SOS (0108). */
    const val WINDOW_MS = 30_000L

    /** Nouvelle alerte due ? (aucune encore, ou la dernière date d'au moins [WINDOW_MS]). */
    fun due(lastAlertAtMs: Long?, nowMs: Long): Boolean = lastAlertAtMs == null || nowMs - lastAlertAtMs >= WINDOW_MS

    /** Réponse du serveur à un appui répété. */
    sealed interface Result {
        /** Appui compté ; [alerted] : une nouvelle alerte est partie vers les parents. */
        data class Counted(val count: Int, val alerted: Boolean, val afterHelp: Boolean) : Result
        /** Le SOS est clos : l'appli crée aussitôt un NOUVEL épisode. */
        data object Resolved : Result
        /** Réponse impossible (réseau, serveur sans la RPC, SOS inconnu) : on ne sait pas. */
        data object Unknown : Result
    }

    /** Corps JSON de `sos_repress` (ou null si l'appel a échoué) → [Result]. */
    fun parse(body: String?): Result {
        val o = runCatching { JSONObject(body.orEmpty()) }.getOrNull() ?: return Result.Unknown
        if (o.has("error")) return if (o.optString("error") == "resolved") Result.Resolved else Result.Unknown
        if (!o.has("repress_count") || !o.has("alerted")) return Result.Unknown
        return Result.Counted(o.optInt("repress_count"), o.optBoolean("alerted"), o.optBoolean("after_help"))
    }

    /** Phrase montrée à l'enfant après un appui répété. */
    enum class Notice {
        /** Ton SOS est déjà parti. Tes parents sont prévenus à nouveau. */
        ALERTED_AGAIN,
        /** Ton SOS est déjà parti. Tes parents viennent déjà d'être prévenus : ton appui est compté. */
        ALREADY_ALERTED,
        /** Appui compté, mais aucun téléphone de parent ne peut recevoir l'alerte : on ne prétend rien. */
        COUNTED_ONLY,
        /** Réponse inconnue : « Ton SOS est déjà lancé » (le même SOS continue). */
        UNKNOWN,
    }

    /**
     * @param canNotify au moins un téléphone de parent peut recevoir l'alerte (état lu du
     *   SOS : `can_notify`) ; null = inconnu → on ne prétend rien.
     */
    fun notice(result: Result, canNotify: Boolean?): Notice = when (result) {
        is Result.Counted -> when {
            canNotify != true -> Notice.COUNTED_ONLY
            result.alerted -> Notice.ALERTED_AGAIN
            else -> Notice.ALREADY_ALERTED
        }
        else -> Notice.UNKNOWN
    }
}
