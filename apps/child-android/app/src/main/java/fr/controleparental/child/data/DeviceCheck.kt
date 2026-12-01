package fr.controleparental.child.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 13d (S2) — L'appareil est-il toujours supervisé ? Lecture PURE des réponses du
 * serveur (docs/14-APPAIRAGE.md §5, docs/15 §3), testée en JVM (DeviceCheckTest).
 *
 * Deux conséquences très différentes :
 *  - [Verdict.REMOVED] : le serveur CONFIRME (RPC `device_supervision_state`,
 *    `{"state":"removed","reason":…}`) que le parent a retiré l'appareil ou que la
 *    famille a été effacée. Démontage AVEC retrait du statut de propriétaire de
 *    l'appareil et de l'administrateur : étape IRRÉVERSIBLE (refaire le mode
 *    Renforcé demande une réinitialisation du téléphone). Rien d'autre n'y mène.
 *  - [Verdict.REVOKED] : repli LOT 12 (RPC absente ou réponse `unknown`) — la ligne
 *    `devices` est invisible ou révoquée. Démontage SANS retrait du statut.
 * Réseau, session (401), droits (403), serveur (5xx), réponse illisible :
 * [Verdict.UNKNOWN], rien ne change.
 */
object DeviceCheck {

    /** RPC LOT 13d `public.device_supervision_state` (migration 0036_l13d_sos_guard_device_endings) ; argument `p_device`. */
    const val RPC = "device_supervision_state"

    /** Raisons de fin d'appareil du contrat serveur (`app.device_endings.reason`). */
    val REMOVAL_REASONS = setOf("parent_removed", "erased")

    enum class Verdict { ACTIVE, REMOVED, REVOKED, UNKNOWN }

    /** Réponse brute d'un appel (corps 2xx, ou code d'erreur de SupabaseClient). */
    sealed interface Reply {
        data class Ok(val body: String) : Reply
        data class Error(val code: String) : Reply
    }

    /** Faut-il lire `devices` (repli LOT 12) après cette réponse de la RPC ? */
    fun needsDevicesRead(rpc: Reply): Boolean = fromRpc(rpc) == null

    /**
     * Verdict final. [devices] : réponse de `devices?id=eq.<id>&select=id,revoked_at`
     * (null = non lue). [sameEnrollment] : l'enrôlement local est-il TOUJOURS celui
     * qui a été vérifié ? Sinon (nouvel appairage pendant l'appel) la réponse
     * concerne l'ancien appareil : [Verdict.UNKNOWN].
     */
    fun classify(rpc: Reply, devices: Reply?, sameEnrollment: Boolean): Verdict {
        if (!sameEnrollment) return Verdict.UNKNOWN
        return fromRpc(rpc) ?: devices?.let(::fromDevices) ?: Verdict.UNKNOWN
    }

    /** Verdict de la RPC seule ; null = repli sur la lecture de `devices`. */
    private fun fromRpc(rpc: Reply): Verdict? = when (rpc) {
        // RPC absente (migration pas encore appliquée) : 404 / PGRST202.
        is Reply.Error -> if (PostgrestErrors.status(rpc.code) == 404) null else Verdict.UNKNOWN
        is Reply.Ok -> {
            val obj = runCatching { JSONObject(rpc.body) }.getOrNull()
            when (obj?.opt("state") as? String) {
                "active" -> Verdict.ACTIVE
                // Raison absente ou inconnue : réponse hors contrat, pas d'étape
                // irréversible ; la lecture LOT 12 décide (démontage sans retrait).
                "removed" -> if ((obj?.opt("reason") as? String) in REMOVAL_REASONS) Verdict.REMOVED else null
                "unknown" -> null
                else -> Verdict.UNKNOWN // illisible, état absent ou inconnu
            }
        }
    }

    /** Lecture LOT 12 : tableau vide ou `revoked_at` renseigné = retiré. */
    private fun fromDevices(devices: Reply): Verdict {
        val body = (devices as? Reply.Ok)?.body ?: return Verdict.UNKNOWN
        val rows = runCatching { JSONArray(body) }.getOrNull() ?: return Verdict.UNKNOWN
        if (rows.length() == 0) return Verdict.REVOKED
        val row = rows.optJSONObject(0) ?: return Verdict.UNKNOWN
        if (!row.has("id")) return Verdict.UNKNOWN
        return if (row.isNull("revoked_at")) Verdict.ACTIVE else Verdict.REVOKED
    }
}

/**
 * Codes d'erreur de SupabaseClient (contrat commun du LOT 13d) : `http_<statut>`, ou
 * `http_<statut>:<code>` quand le corps de la réponse PostgREST porte un champ JSON
 * `code` (ex. `http_400:PGRST204` colonne inconnue, `http_403:42501`,
 * `http_404:PGRST202` fonction absente). `http_0` = réseau. Les appelants comparent
 * le préfixe `http_<statut>` ([status]) ou le code ([pgCode]), jamais la chaîne
 * entière sans le suffixe.
 */
object PostgrestErrors {

    /** Codes PostgREST (`PGRST…`) et SQLSTATE : courts, alphanumériques. */
    private val PG_CODE = Regex("[A-Za-z0-9_]{1,32}")
    private val HTTP = Regex("^http_(\\d{1,3})(?::(.+))?$")

    /** Code d'erreur d'une réponse non 2xx ([status] 0 = réseau ; [body] peut être tronqué). */
    fun code(status: Int, body: String?): String {
        val pg = body?.takeIf { it.isNotBlank() }
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?.opt("code") as? String
        return if (pg != null && PG_CODE.matches(pg)) "http_$status:$pg" else "http_$status"
    }

    /** Statut HTTP de `http_<statut>[:<code>]` ; null pour `refresh_…`, `not_enrolled`… */
    fun status(error: String): Int? = HTTP.find(error)?.groupValues?.get(1)?.toIntOrNull()

    /** Code PostgREST / SQLSTATE de `http_<statut>:<code>` ; null s'il n'y en a pas. */
    fun pgCode(error: String): String? = HTTP.find(error)?.groupValues?.get(2)?.takeIf { it.isNotEmpty() }
}
