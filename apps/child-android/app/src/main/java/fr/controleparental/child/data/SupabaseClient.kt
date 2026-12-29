package fr.controleparental.child.data

import fr.controleparental.child.Config
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.service.Unenrollment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/**
 * Client minimal pour remonter les AGRÉGATS L1 vers Supabase (PostgREST), sous
 * la session de l'APPAREIL (session anonyme appairée, LOT 12). Gère le
 * rafraîchissement du jeton (rotation stricte, un seul à la fois, proactif à
 * moins de 60 s de l'expiration et sur tout 401) et détecte la perte de session
 * ou le retrait de l'appareil par le parent (docs/14-APPAIRAGE.md §4–§5) : dans
 * les deux cas l'enrôlement local est effacé et l'appli revient à l'appairage.
 *
 * On ne transmet JAMAIS de contenu : uniquement des métadonnées / agrégats
 * (temps d'écran par app, inventaire, batterie/stockage, métadonnées d'appels).
 *
 * Erreurs (contrat LOT 13d, PostgrestErrors) : `http_<statut>`, ou
 * `http_<statut>:<code>` quand le corps de la réponse porte un champ JSON `code`
 * (ex. `http_400:PGRST204`) ; `http_0` = réseau ; `refresh_…`, `not_enrolled`,
 * `session_lost` pour la session. Comparer le préfixe `http_<statut>`, jamais la
 * chaîne entière sans le suffixe.
 */
class SupabaseClient(
    private val store: SupervisionStore,
    // Client HTTP injectable : le client partagé par défaut ; LOT 13a : Http.syncClient
    // pour la boucle réseau ; LOT 14 : client à délai borné pour le suivi du SOS.
    private val http: OkHttpClient = Http.client,
) {

    private val jsonType = "application/json".toMediaType()

    /** Réponse HTTP brute : statut (0 = réseau), corps, lignes touchées (PATCH). */
    private data class Resp(val code: Int, val body: String = "", val affected: Int? = null) {
        val ok: Boolean get() = code in 200..299
        /** Code d'erreur du contrat (`http_<statut>[:<code>]`). */
        fun error(): String = PostgrestErrors.code(code, body)
    }

    /**
     * Exécute [req]. Corps d'une réponse 2xx lu seulement si [wantBody] (son échec
     * de lecture = erreur réseau) ; corps d'une erreur toujours lu, borné et sans
     * jamais masquer le statut reçu.
     */
    private fun execute(req: Request, wantBody: Boolean): Resp = try {
        http.newCall(req).execute().use { r ->
            val affected = r.header("Content-Range")?.substringAfterLast('/')?.toIntOrNull()
            if (r.isSuccessful) {
                Resp(r.code, if (wantBody) r.body?.string().orEmpty() else "", affected)
            } else {
                Resp(r.code, runCatching { r.peekBody(MAX_ERROR_BODY_BYTES).string() }.getOrDefault(""), affected)
            }
        }
    } catch (_: Exception) {
        Resp(0)
    }

    sealed interface Result {
        data object Ok : Result
        data class Error(val code: String) : Result
    }

    sealed interface GetResult {
        data class Ok(val body: String) : GetResult
        data class Error(val code: String) : GetResult
    }

    /**
     * SELECT (GET) PostgREST avec un filtre ([query], ex.
     * "child_id=eq.…&select=*"). Rafraîchit la session et rejoue une fois sur 401.
     * Utilisé pour récupérer les RÈGLES et les COMMANDES (LOT 2).
     */
    suspend fun get(table: String, query: String): GetResult = withContext(Dispatchers.IO) {
        var token = when (val t = accessToken()) {
            is Token.Ok -> t.value
            is Token.Error -> return@withContext GetResult.Error(t.code)
        }
        // 2 tentatives max : la 2e (après rafraîchissement sur 401) retourne toujours.
        for (attempt in 1..2) {
            val resp = getRequest(table, query, token)
            when {
                resp.code == 401 && attempt == 1 -> {
                    when (val r = refreshAfter(token)) {
                        is Token.Ok -> token = r.value
                        is Token.Error -> return@withContext GetResult.Error("refresh_${r.code}")
                    }
                }
                resp.ok -> return@withContext GetResult.Ok(resp.body)
                else -> return@withContext GetResult.Error(resp.error())
            }
        }
        GetResult.Error("http_401")
    }

    /**
     * Appel d'une fonction RPC PostgREST (`POST /rpc/<name>`) sous la session de
     * l'appareil ; même rafraîchissement de session que [get]. LOT 13d : relève
     * des commandes (`commands_pull`). Un 403 peut signifier que l'appareil a été
     * retiré : on le vérifie (§5).
     */
    suspend fun rpc(name: String, args: JSONObject): GetResult = rpcCall(name, args, verifyOn403 = true)

    /** Lot B3 — Téléverse un fichier dans un compartiment privé Supabase Storage. */
    suspend fun storageUpload(bucket: String, path: String, bytes: ByteArray, mimeType: String): Result =
        withContext(Dispatchers.IO) {
            val token = when (val t = accessToken()) {
                is Token.Ok -> t.value
                is Token.Error -> return@withContext Result.Error(t.code)
            }
            val url = "${Config.supabaseUrl.trimEnd('/')}/storage/v1/object/$bucket/$path"
            val req = Request.Builder()
                .url(url)
                .addHeader("apikey", Config.supabaseAnonKey)
                .addHeader("Authorization", "Bearer $token")
                .addHeader("x-upsert", "false")
                .post(bytes.toRequestBody(mimeType.toMediaType()))
                .build()
            val resp = execute(req, wantBody = false)
            if (resp.ok) Result.Ok else Result.Error(resp.error())
        }

    /** Lot B3 — Demande un lien signé court (5 min) pour ouvrir une pièce jointe de la famille. */
    suspend fun storageSignUrl(bucket: String, path: String, expiresInSec: Int = 300): String? =
        withContext(Dispatchers.IO) {
            val token = (accessToken() as? Token.Ok)?.value ?: return@withContext null
            val url = "${Config.supabaseUrl.trimEnd('/')}/storage/v1/object/sign/$bucket/$path"
            val req = Request.Builder()
                .url(url)
                .addHeader("apikey", Config.supabaseAnonKey)
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .post(JSONObject().put("expiresIn", expiresInSec).toString().toRequestBody(jsonType))
                .build()
            val resp = execute(req, wantBody = true)
            if (!resp.ok) return@withContext null
            val signed = runCatching { JSONObject(resp.body).optString("signedURL") }.getOrNull()
                ?.takeIf { it.isNotBlank() } ?: return@withContext null
            if (signed.startsWith("http")) signed
            else "${Config.supabaseUrl.trimEnd('/')}/storage/v1${if (signed.startsWith("/")) signed else "/$signed"}"
        }

    /**
     * Lot B3 — Supprime des objets expirés du compartiment privé (autorisé par RLS sans service_role).
     * Retourne l'ensemble des chemins réellement rendus par Supabase Storage (ou null en cas d'erreur).
     */
    suspend fun storageRemove(bucket: String, paths: List<String>): Set<String>? =
        withContext(Dispatchers.IO) {
            if (paths.isEmpty()) return@withContext emptySet()
            val token = when (val t = accessToken()) {
                is Token.Ok -> t.value
                is Token.Error -> return@withContext null
            }
            val url = "${Config.supabaseUrl.trimEnd('/')}/storage/v1/object/$bucket"
            val body = JSONObject().put("prefixes", JSONArray(paths)).toString()
            val req = Request.Builder()
                .url(url)
                .addHeader("apikey", Config.supabaseAnonKey)
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .delete(body.toRequestBody(jsonType))
                .build()
            val resp = execute(req, wantBody = true)
            if (!resp.ok) return@withContext null
            MessageAttachments.parseRemovedPaths(resp.body)
        }

    /**
     * LOT 21 — Réponse d'une RPC du contrat « application enfant » (docs/18 §2) : en cas
     * d'erreur, le corps est GARDÉ, car le code du contrat (`already_pending`,
     * `too_many_requests`…) est dans son champ `message` (ComplianceModels.errorCode).
     * [error] : code de [rpc] (`http_<statut>[:<code>]`, `auth_…`, `refresh_…`) ; null = succès.
     */
    data class RpcReply(val body: String, val error: String?) {
        val ok: Boolean get() = error == null
    }

    suspend fun rpcReply(name: String, args: JSONObject): RpcReply = withContext(Dispatchers.IO) {
        var token = when (val t = accessToken()) {
            is Token.Ok -> t.value
            is Token.Error -> return@withContext RpcReply("", "auth_${t.code}")
        }
        for (attempt in 1..2) {
            val resp = rpcRequest(name, args, token)
            when {
                resp.code == 401 && attempt == 1 -> {
                    when (val r = refreshAfter(token)) {
                        is Token.Ok -> token = r.value
                        is Token.Error -> return@withContext RpcReply("", "refresh_${r.code}")
                    }
                }
                resp.ok -> return@withContext RpcReply(resp.body, null)
                else -> {
                    // 403 `device_required` : l'appareil a peut-être été retiré (§5).
                    if (resp.code == 403) verifyDeviceActive()
                    return@withContext RpcReply(resp.body, resp.error())
                }
            }
        }
        RpcReply("", "http_401")
    }

    /** [verifyOn403] faux pour la vérification elle-même (pas de récursion). */
    private suspend fun rpcCall(name: String, args: JSONObject, verifyOn403: Boolean): GetResult = withContext(Dispatchers.IO) {
        var token = when (val t = accessToken()) {
            is Token.Ok -> t.value
            // LOT 14 — préfixe `auth_` : une erreur de JETON (ex. `http_404` d'un portail
            // captif pendant le rafraîchissement) n'est jamais prise pour une réponse de
            // la RPC elle-même (« fonction absente », SosDelivery.rpcMissing).
            is Token.Error -> return@withContext GetResult.Error("auth_${t.code}")
        }
        for (attempt in 1..2) {
            val resp = rpcRequest(name, args, token)
            when {
                resp.code == 401 && attempt == 1 -> {
                    when (val r = refreshAfter(token)) {
                        is Token.Ok -> token = r.value
                        is Token.Error -> return@withContext GetResult.Error("refresh_${r.code}")
                    }
                }
                resp.ok -> return@withContext GetResult.Ok(resp.body)
                else -> {
                    if (resp.code == 403 && verifyOn403) verifyDeviceActive()
                    return@withContext GetResult.Error(resp.error())
                }
            }
        }
        GetResult.Error("http_401")
    }

    private fun rpcRequest(name: String, args: JSONObject, accessToken: String): Resp {
        val req = Request.Builder()
            .url(Config.restUrl("rpc/$name"))
            .addHeader("apikey", Config.supabaseAnonKey)
            .addHeader("Authorization", "Bearer $accessToken")
            .addHeader("Content-Type", "application/json")
            .addHeader("Accept", "application/json")
            .post(args.toString().toRequestBody(jsonType))
            .build()
        return execute(req, wantBody = true)
    }

    private fun getRequest(table: String, query: String, accessToken: String): Resp {
        val url = Config.restUrl(table) + "?" + query
        val req = Request.Builder()
            .url(url)
            .addHeader("apikey", Config.supabaseAnonKey)
            .addHeader("Authorization", "Bearer $accessToken")
            .addHeader("Accept", "application/json")
            .get()
            .build()
        return execute(req, wantBody = true)
    }

    /**
     * Upsert d'un lot de lignes dans [table]. [onConflict] = colonnes de la
     * contrainte d'unicité (merge) ; null = simple insert. Rafraîchit la session
     * et rejoue une fois en cas de 401. Un 403 (RLS, clause WITH CHECK) peut
     * signifier que l'appareil a été retiré : on le vérifie (§5).
     */
    suspend fun upsert(
        table: String,
        rows: JSONArray,
        onConflict: String? = null,
        ignoreDuplicates: Boolean = false,
    ): Result = withContext(Dispatchers.IO) {
        if (rows.length() == 0) return@withContext Result.Ok
        var token = when (val t = accessToken()) {
            is Token.Ok -> t.value
            is Token.Error -> return@withContext Result.Error(t.code)
        }
        // 2 tentatives max : la 2e (après rafraîchissement sur 401) retourne toujours.
        for (attempt in 1..2) {
            val resp = post(table, rows, onConflict, ignoreDuplicates, token)
            when {
                resp.code == 401 && attempt == 1 -> {
                    when (val r = refreshAfter(token)) {
                        is Token.Ok -> token = r.value
                        is Token.Error -> return@withContext Result.Error("refresh_${r.code}")
                    }
                }
                resp.ok -> return@withContext Result.Ok
                else -> {
                    if (resp.code == 403) verifyDeviceActive()
                    return@withContext Result.Error(resp.error())
                }
            }
        }
        Result.Error("http_401")
    }

    /**
     * PATCH (UPDATE) ciblé par un filtre PostgREST ([query], ex.
     * "child_id=eq.…&removed_at=is.null"). Applique [patch] aux lignes filtrées.
     * Même logique de rafraîchissement de session que [upsert]. Retourne Ok si
     * aucune ligne ne correspond — mais un PATCH sans effet est aussi le seul
     * symptôme d'un appareil retiré (clause USING) : on le vérifie alors (§5).
     */
    suspend fun patch(
        table: String,
        query: String,
        patch: JSONObject,
    ): Result = withContext(Dispatchers.IO) {
        var token = when (val t = accessToken()) {
            is Token.Ok -> t.value
            is Token.Error -> return@withContext Result.Error(t.code)
        }
        // 2 tentatives max : la 2e (après rafraîchissement sur 401) retourne toujours.
        for (attempt in 1..2) {
            val resp = patchRequest(table, query, patch, token)
            when {
                resp.code == 401 && attempt == 1 -> {
                    when (val r = refreshAfter(token)) {
                        is Token.Ok -> token = r.value
                        is Token.Error -> return@withContext Result.Error("refresh_${r.code}")
                    }
                }
                resp.ok -> {
                    if (resp.affected == 0) verifyDeviceActive()
                    return@withContext Result.Ok
                }
                else -> return@withContext Result.Error(resp.error())
            }
        }
        Result.Error("http_401")
    }

    /** Code HTTP + nombre de lignes modifiées (total de l'en-tête Content-Range ; null = inconnu). */
    private fun patchRequest(
        table: String,
        query: String,
        patch: JSONObject,
        accessToken: String,
    ): Resp {
        val url = Config.restUrl(table) + "?" + query
        val req = Request.Builder()
            .url(url)
            .addHeader("apikey", Config.supabaseAnonKey)
            .addHeader("Authorization", "Bearer $accessToken")
            .addHeader("Content-Type", "application/json")
            .addHeader("Prefer", "return=minimal,count=exact")
            .patch(patch.toString().toRequestBody(jsonType))
            .build()
        return execute(req, wantBody = false)
    }

    private fun post(
        table: String,
        rows: JSONArray,
        onConflict: String?,
        ignoreDuplicates: Boolean,
        accessToken: String,
    ): Resp {
        val url = buildString {
            append(Config.restUrl(table))
            if (onConflict != null) append("?on_conflict=").append(onConflict)
        }
        val prefer = when {
            onConflict != null && ignoreDuplicates -> "resolution=ignore-duplicates,return=minimal"
            onConflict != null -> "resolution=merge-duplicates,return=minimal"
            else -> "return=minimal"
        }
        val req = Request.Builder()
            .url(url)
            .addHeader("apikey", Config.supabaseAnonKey)
            .addHeader("Authorization", "Bearer $accessToken")
            .addHeader("Content-Type", "application/json")
            .addHeader("Prefer", prefer)
            .post(rows.toString().toRequestBody(jsonType))
            .build()
        return execute(req, wantBody = false)
    }

    // --- Session de l'appareil (§4) ------------------------------------------

    private sealed interface Token {
        data class Ok(val value: String) : Token
        data class Error(val code: String) : Token
    }

    /** Jeton courant, rafraîchi d'abord s'il expire dans moins de 60 s. */
    private suspend fun accessToken(): Token {
        val e = store.load() ?: return Token.Error("not_enrolled")
        return if (AuthClient.expiresSoon(e.expiresAt, e.obtainedAt)) refreshAfter(e.accessToken) else Token.Ok(e.accessToken)
    }

    /**
     * Rafraîchit la session après l'échec (ou l'expiration proche) de [staleToken].
     * UN SEUL rafraîchissement à la fois dans le processus (mutex) : si un autre
     * appelant l'a déjà fait, on reprend son jeton au lieu de réutiliser le même
     * refresh token (réutilisation = session invalidée côté serveur).
     */
    private suspend fun refreshAfter(staleToken: String): Token = refreshMutex.withLock {
        val e = store.load() ?: return@withLock Token.Error("not_enrolled")
        if (e.accessToken != staleToken && !AuthClient.expiresSoon(e.expiresAt, e.obtainedAt)) {
            return@withLock Token.Ok(e.accessToken)
        }
        when (val r = AuthClient.refresh(e.refreshToken)) {
            is AuthClient.Result.Ok -> {
                // Nouveau refresh token écrit (commit) AVANT tout usage de l'access token.
                store.updateTokens(r.session)
                Token.Ok(r.session.accessToken)
            }
            AuthClient.Result.Lost -> {
                store.unenroll(SupervisionStore.UnenrollReason.SESSION_LOST)
                Token.Error("session_lost")
            }
            is AuthClient.Result.Error -> Token.Error(r.code)
        }
    }

    // --- Retrait de l'appareil par le parent (§5) ------------------------------

    /**
     * [REMOVED] : retrait confirmé par le serveur (statut de propriétaire rendu) ;
     * [REVOKED] : retrait déduit de la lecture `devices` (repli LOT 12, statut conservé).
     */
    enum class DeviceState { ACTIVE, REMOVED, REVOKED, UNKNOWN }

    /**
     * Vérifie que l'appareil est toujours supervisé (§5, LOT 13d S2), avec le jeton
     * de l'appareil. Décision PURE : DeviceCheck.classify.
     *  1. RPC `device_supervision_state` : SEUL `{"state":"removed"}` (réponse 2xx
     *     lisible, raison connue) → désenrôlement DEVICE_REMOVED : démontage AVEC
     *     retrait du statut de propriétaire de l'appareil (étape irréversible).
     *  2. RPC absente (404) ou `unknown` : lecture `devices?id=eq.<id>` (LOT 12) ;
     *     tableau vide ou `revoked_at` → DEVICE_REVOKED, statut CONSERVÉ.
     * Réseau, 401, 403, 5xx, réponse illisible : rien (UNKNOWN). Hors [force], au
     * plus une vérification par minute : aucune boucle de requêtes.
     */
    suspend fun verifyDeviceActive(force: Boolean = false): DeviceState = withContext(Dispatchers.IO) {
        val e = store.load() ?: return@withContext DeviceState.UNKNOWN
        val now = System.currentTimeMillis()
        if (!force && now - lastDeviceCheckMs < DEVICE_CHECK_MIN_INTERVAL_MS) {
            return@withContext DeviceState.UNKNOWN
        }
        lastDeviceCheckMs = now
        val rpc = rpcCall(DeviceCheck.RPC, JSONObject().put("p_device", e.deviceId), verifyOn403 = false).toReply()
        val devices = if (DeviceCheck.needsDevicesRead(rpc)) {
            get("devices", "id=eq.${e.deviceId}&select=id,revoked_at").toReply()
        } else {
            null
        }
        // Décision et désenrôlement sous le verrou du démontage et de l'appairage :
        // un NOUVEL enrôlement survenu pendant les appels n'est jamais effacé.
        val verdict = Unenrollment.exclusive {
            val v = DeviceCheck.classify(rpc, devices, sameEnrollment = store.load()?.deviceId == e.deviceId)
            when (v) {
                // LOT 21 — `cause` = `majority` (18 ans) change seulement le MESSAGE affiché ;
                // le verdict ci-dessus ne dépend que de `reason`.
                DeviceCheck.Verdict.REMOVED -> store.unenroll(
                    SupervisionStore.UnenrollReason.DEVICE_REMOVED,
                    majority = (rpc as? DeviceCheck.Reply.Ok)?.let { ComplianceModels.majorityCause(it.body) } == true,
                )
                DeviceCheck.Verdict.REVOKED -> store.unenroll(SupervisionStore.UnenrollReason.DEVICE_REVOKED)
                DeviceCheck.Verdict.ACTIVE, DeviceCheck.Verdict.UNKNOWN -> Unit
            }
            v
        }
        when (verdict) {
            DeviceCheck.Verdict.ACTIVE -> DeviceState.ACTIVE
            DeviceCheck.Verdict.REMOVED -> DeviceState.REMOVED
            DeviceCheck.Verdict.REVOKED -> DeviceState.REVOKED
            DeviceCheck.Verdict.UNKNOWN -> DeviceState.UNKNOWN
        }
    }

    private fun GetResult.toReply(): DeviceCheck.Reply = when (this) {
        is GetResult.Ok -> DeviceCheck.Reply.Ok(body)
        is GetResult.Error -> DeviceCheck.Reply.Error(code)
    }

    private companion object {
        /** Partagé par toutes les instances (workers, service, écrans) du processus. */
        val refreshMutex = Mutex()

        @Volatile var lastDeviceCheckMs = 0L
        const val DEVICE_CHECK_MIN_INTERVAL_MS = 60_000L

        /** Corps d'erreur lu au plus (PostgREST : quelques centaines d'octets). */
        const val MAX_ERROR_BODY_BYTES = 8_192L
    }
}
