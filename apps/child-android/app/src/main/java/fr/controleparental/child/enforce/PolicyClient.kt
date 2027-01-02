package fr.controleparental.child.enforce

import android.content.Context
import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.ui.model.Conversation
import fr.controleparental.child.ui.model.ChatPage
import fr.controleparental.child.ui.model.ChatReaction
import fr.controleparental.child.ui.model.HideMessages
import fr.controleparental.child.ui.model.Quote
import fr.controleparental.child.ui.model.ChatMessageUi
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import java.net.URLEncoder
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 2 — Récupération des RÈGLES et des COMMANDES depuis Supabase (PostgREST),
 * sous la session de l'appareil enfant (lecture RLS de SES règles). Normalise le
 * résultat en un objet JSON stable (mis en cache chiffré pour l'hors-ligne) puis
 * en [RuleSet] pour le moteur.
 */
class PolicyClient(
    private val store: SupervisionStore,
    // LOT 13a : délai court (15 s) — règles, commandes et demandes passent par la
    // boucle réseau, qui ne doit pas rester bloquée par un réseau lent.
    private val client: SupabaseClient = SupabaseClient(store, Http.syncClient),
) {

    data class MessageRow(val id: String, val body: String, val createdAt: String)

    /** Règles lues du serveur : JSON normalisé (pour le cache) + jeu de règles. */
    class FetchedRules(val json: String, val ruleSet: RuleSet, val validatedNewApps: Set<String> = emptySet())

    data class RequestStatusRow(val id: String, val status: String)

    /**
     * Écrit [fetched] dans le cache (et la base d'apps approuvées). Séparé de
     * [fetchRules] pour passer sous Unenrollment.ifStillEnrolled (LOT 12b).
     */
    fun commitToCache(cache: PolicyCache, fetched: FetchedRules, installedPackages: Set<String>) {
        cache.rulesJson = fetched.json
        val merged = ApprovedApps.merge(
            if (cache.hasBaseline) cache.approvedPackages else null, installedPackages, fetched.validatedNewApps,
        )
        if (merged != null) cache.approvedPackages = merged
    }

    /**
     * Lit les règles (sans rien écrire). null en cas d'échec réseau (l'appelant
     * conserve alors le cache précédent).
     */
    suspend fun fetchRules(): FetchedRules? {
        val e = store.load() ?: return null
        val cid = e.childId
        val localMidnight = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toString()

        val pol = firstRow(client.get("access_policies", "child_id=eq.$cid&select=*")) ?: run {
            // Distinguer « pas de règle » (ok, objet vide) d'une erreur réseau.
            if (lastWasNetworkError) return null
            null
        }
        val limArr = rows(client.get("screen_time_limits", "child_id=eq.$cid&select=day_of_week,limit_minutes")) ?: return null
        val appQuery = "child_id=eq.$cid&select=target_type,target_value,action,daily_limit_minutes"
        val withNote = client.get("app_rules", "$appQuery,parent_note")
        val arArr = rows(if (isMissingColumn(withNote, "parent_note")) client.get("app_rules", appQuery) else withNote)
            ?: return null
        val schArr = rows(client.get("child_schedules",
            "child_id=eq.$cid&enabled=is.true&select=schedule:schedules(id,kind,schedule_windows(id,dow_mask,start_minute,end_minute))")) ?: return null
        // Un échec transitoire conserve tout le dernier cache, y compris l'exception.
        val eveningResult = client.get("evening_exceptions",
            "child_id=eq.$cid&select=window_id,starts_at,ends_at,time_zone,note")
        val evening = if (eveningResult is SupabaseClient.GetResult.Error &&
            eveningResult.code.startsWith("http_404")) null
        else (rows(eveningResult) ?: return null).optJSONObject(0)
        // Bonus « d'aujourd'hui » = accordés depuis minuit à l'heure DU TÉLÉPHONE
        // (grant_date est le jour du serveur, en UTC : un bonus donné à 0 h 30
        // serait daté de la veille et resterait sans effet).
        val grArr = rows(client.get("time_grants", "child_id=eq.$cid&created_at=gte.$localMidnight&select=bonus_minutes,scope_package,allow_package,created_at")) ?: return null
        // Nouvelles applis VALIDÉES par le parent (B2) : demandes de validation
        // acceptées. L'appli validée reste soumise aux limites (aucune règle créée).
        // Lecture NON bloquante : en cas d'échec, les autres règles s'appliquent
        // quand même (les validations déjà connues restent en cache).
        val okArr = rows(client.get("requests",
            "child_id=eq.$cid&kind=eq.unblock_app&status=eq.approved&payload->>reason=eq.${RequestAction.REASON_NEW_APP}" +
                "&select=payload&order=created_at.desc&limit=500")) ?: JSONArray()
        val validated = HashSet<String>()
        for (i in 0 until okArr.length()) {
            okArr.optJSONObject(i)?.optJSONObject("payload")?.optString("package_name")
                ?.takeIf { it.isNotBlank() }?.let { validated += it }
        }

        // --- Normalisation en objet stable ------------------------------------
        val combined = JSONObject()
        if (pol != null) combined.put("policy", pol)
        combined.put("evening", evening)
        combined.put("limits", limArr)
        combined.put("appRules", arArr)
        val schedules = JSONArray()
        for (i in 0 until schArr.length()) {
            val s = schArr.optJSONObject(i)?.optJSONObject("schedule") ?: continue
            val windows = JSONArray()
            val w = s.optJSONArray("schedule_windows") ?: JSONArray()
            for (j in 0 until w.length()) {
                val wo = w.optJSONObject(j) ?: continue
                windows.put(JSONObject()
                    .put("id", wo.optString("id"))
                    .put("dowMask", wo.optInt("dow_mask"))
                    .put("startMinute", wo.optInt("start_minute"))
                    .put("endMinute", wo.optInt("end_minute")))
            }
            schedules.put(JSONObject().put("id", s.optString("id")).put("kind", s.optString("kind")).put("windows", windows))
        }
        combined.put("schedules", schedules)
        combined.put("grants", grArr)

        return FetchedRules(combined.toString(), parseRuleSet(combined), validated)
    }

    /** Commandes relevées + instant de la relève (temps écoulé depuis le démarrage). */
    class Pulled(val commands: List<CommandPolicy.Command>, val fetchedElapsedMs: Long, val legacy: Boolean)

    /**
     * LOT 13d — Relève des commandes de CET appareil par la RPC `commands_pull` :
     * le serveur marque « expiré » ce qui est échu, « reçu » ce qui est en attente,
     * et renvoie le temps restant de chaque commande (l'horloge du téléphone ne
     * compte pas). null = relève impossible (réseau, session) : rien n'est traité.
     *
     * Repli si la RPC n'existe pas encore sur le serveur (`http_404`, PGRST202 :
     * migration 0035 non appliquée) : lecture directe des commandes en attente,
     * date limite vérifiée avec l'horloge du téléphone. Toute autre erreur : rien.
     *
     * [nowElapsedMs] est pris AVANT la requête : le temps restant est donc compté
     * un peu court (voir CommandPolicy.remainingNow) — jamais d'exécution tardive.
     */
    suspend fun pullCommands(nowElapsedMs: Long, nowWallMs: Long = System.currentTimeMillis()): Pulled? {
        val e = store.load() ?: return null
        when (val res = client.rpc("commands_pull", JSONObject().put("p_device", e.deviceId))) {
            is SupabaseClient.GetResult.Ok -> return Pulled(CommandPolicy.parsePull(res.body), nowElapsedMs, legacy = false)
            is SupabaseClient.GetResult.Error -> if (!CommandPolicy.pullFallsBackToLegacy(res.code)) return null
        }
        val legacy = client.get(
            "commands",
            "device_id=eq.${e.deviceId}&status=in.(pending,delivered)&select=id,type,payload,expires_at&order=created_at.asc",
        )
        return when (legacy) {
            is SupabaseClient.GetResult.Ok -> Pulled(CommandPolicy.parseLegacy(legacy.body, nowWallMs), nowElapsedMs, legacy = true)
            is SupabaseClient.GetResult.Error -> null
        }
    }

    /**
     * Compte rendu d'une commande : exécutée / échec / expirée + code de résultat
     * (ce qui s'est réellement passé). Le garde-fou serveur n'accepte que ces
     * transitions, et seulement pour les commandes de cet appareil ; il accepte
     * aussi expired (expired_before_execution) → acked / failed : compte rendu
     * tardif d'une commande réellement exécutée.
     *
     * SENT : reçu. REFUSED : refus définitif (CommandPolicy.reportAction : 55000
     * « déjà clôturée » / « pas encore expirée », 42501, autre 4xx) — ne jamais le
     * renvoyer. RETRY_LATER : panne passagère (réseau, 5xx, session), le compte
     * rendu reste au registre. Ancien accusé « acked » seul : [legacy] (relève par
     * l'ancienne lecture) ou serveur sans la migration 0034 (`:PGRST204`,
     * `:22P02` seulement).
     */
    suspend fun reportCommand(id: String, outcome: CommandPolicy.Outcome, legacy: Boolean = false): CommandPolicy.Delivery {
        if (!legacy) {
            val patch = JSONObject().put("status", outcome.status).put("result_code", outcome.code)
            if (outcome.status == CommandPolicy.STATUS_ACKED) patch.put("acked_at", nowIso())
            when (val res = client.patch("commands", "id=eq.$id", patch)) {
                is SupabaseClient.Result.Ok -> return CommandPolicy.Delivery.SENT
                is SupabaseClient.Result.Error -> when (CommandPolicy.reportAction(res.code)) {
                    CommandPolicy.ReportAction.DROP -> return CommandPolicy.Delivery.REFUSED
                    CommandPolicy.ReportAction.KEEP -> return CommandPolicy.Delivery.RETRY_LATER
                    CommandPolicy.ReportAction.LEGACY -> Unit   // ancien serveur : accusé seul ci-dessous
                }
            }
        }
        // Ancien serveur : une commande expirée n'y est pas rapportée (rien à envoyer).
        val status = CommandPolicy.legacyStatus(outcome) ?: return CommandPolicy.Delivery.SENT
        val patch = JSONObject().put("status", status).put("acked_at", nowIso())
        return when (val res = client.patch("commands", "id=eq.$id", patch)) {
            is SupabaseClient.Result.Ok -> CommandPolicy.Delivery.SENT
            // Même l'ancien accusé est refusé : définitif, sauf panne passagère.
            is SupabaseClient.Result.Error ->
                if (CommandPolicy.reportAction(res.code) == CommandPolicy.ReportAction.KEEP) {
                    CommandPolicy.Delivery.RETRY_LATER
                } else {
                    CommandPolicy.Delivery.REFUSED
                }
        }
    }

    /** Messages du PARENT postés après [sinceIso] (null = depuis l'origine). */
    suspend fun newParentMessages(sinceIso: String?): List<MessageRow> {
        val e = store.load() ?: return emptyList()
        // LOT 24 — jamais un message d'un appairage précédent (accueil comme notifications) :
        // borne basse = le plus tardif du filigrane et de l'appairage courant.
        val floor = ParentMessages.floorMs(sinceIso, store.enrolledAt)
        val sinceEffective = if (sinceIso != null && ParentMessages.epochMs(sinceIso) == floor) {
            sinceIso
        } else {
            ParentMessages.iso(floor)
        }
        // URL-encode : created_at renvoyé par PostgREST contient « +00:00 », dont le
        // '+' deviendrait un espace dans la query → le curseur casserait au 2e sondage.
        val since = URLEncoder.encode(sinceEffective, "UTF-8")
        // Lot B7 : les messages miroirs d'une commande « À l'écran » (source_command_id non null)
        // ont déjà été affichés par la commande : ne pas les notifier une seconde fois.
        // Repli sans le filtre UNIQUEMENT si le serveur renvoie « colonne inconnue » (0116 pas encore appliquée),
        // jamais sur une panne réseau.
        val filtered = client.get(
            "messages",
            "child_id=eq.${e.childId}&sender=eq.parent&source_command_id=is.null&created_at=gt.$since" +
                "&order=created_at.asc&select=id,body,created_at",
        )
        val res = if (isMissingColumn(filtered, "source_command_id")) client.get(
            "messages",
            "child_id=eq.${e.childId}&sender=eq.parent&created_at=gt.$since" +
                "&order=created_at.asc&select=id,body,created_at",
        ) else filtered
        val arr = rows(res) ?: return emptyList()
        val out = mutableListOf<MessageRow>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out += MessageRow(o.optString("id"), o.optString("body"), o.optString("created_at"))
        }
        return out
    }

    /**
     * Onglet « Messages » : la conversation de l'appairage courant (parents et enfant), et les
     * messages reçus par une commande. null : lecture impossible (hors ligne). `sentWhen` reste à
     * calculer par l'écran (il dépend de l'heure affichée).
     */
    suspend fun conversation(before: ChatMessageUi? = null): ChatPage? {
        val e = store.load() ?: return null
        val since = URLEncoder.encode(ParentMessages.iso(ParentMessages.floorMs(null, store.enrolledAt)), "UTF-8")
        val cursor = before?.let {
            val at = URLEncoder.encode(it.createdAt, "UTF-8")
            "&or=(created_at.lt.$at,and(created_at.eq.$at,id.lt.${it.id}))"
        }.orEmpty()
        val tail = "&created_at=gt.$since$cursor&order=created_at.desc,id.desc&limit=${Conversation.MAX_SHOWN + 1}"
        val base = "child_id=eq.${e.childId}$tail&select=id,body,sender,created_at,read_at"
        var response = client.get("messages", "$base,source_command_id,reply_to,child_hidden_at")
        val modern = !isMissingColumn(response, "reply_to")
        if (!modern) response = client.get("messages", "$base,source_command_id")
        if (isMissingColumn(response, "source_command_id")) response = client.get("messages", base)
        val thread = rows(response) ?: return null
        // Depuis 0121 la table messages fait foi. Une commande brute ferait réapparaître
        // le contenu d'un miroir masqué, y compris depuis un autre téléphone.
        val commands = if (modern) JSONArray() else rows(client.get(
            "commands", "child_id=eq.${e.childId}&device_id=eq.${e.deviceId}&type=eq.message&status=eq.acked$tail&select=id,payload,created_at",
        )) ?: JSONArray()
        val mirroredCommandIds = thread.objects().mapNotNull { o ->
            if (o.isNull("source_command_id")) null else o.optString("source_command_id").takeIf { it.isNotBlank() }
        }.toSet()
        // Lot B3 : lire UNIQUEMENT les pièces jointes des messages affichés (sans troncature à 200).
        val messageIds = thread.objects().mapNotNull { it.optString("id").takeIf(String::isNotBlank) }.distinct()
        val nowMs = System.currentTimeMillis()
        val byMsg = HashMap<String, MutableList<MessageAttachments.AttachmentUi>>()
        for (chunk in messageIds.chunked(40)) {
            val inList = chunk.joinToString(",")
            val attArr = rows(client.get(
                "message_attachments",
                "child_id=eq.${e.childId}&message_id=in.($inList)&order=created_at.asc" +
                    "&select=id,message_id,kind,file_name,size_bytes,duration_sec,storage_path,expires_at,purged_at",
            )) ?: continue
            for (o in attArr.objects()) {
                val mid = o.optString("message_id").takeIf { it.isNotBlank() } ?: continue
                val kind = MessageAttachments.Kind.fromWire(o.optString("kind")) ?: continue
                val expMs = ParentMessages.epochMs(o.optString("expires_at")) ?: 0L
                val expired = !o.isNull("purged_at") || (expMs > 0L && expMs <= nowMs)
                byMsg.getOrPut(mid) { mutableListOf() } += MessageAttachments.AttachmentUi(
                    id = o.optString("id"),
                    messageId = mid,
                    kind = kind,
                    fileName = o.optString("file_name"),
                    sizeBytes = o.optLong("size_bytes", 0L),
                    durationSec = if (o.isNull("duration_sec")) null else o.optInt("duration_sec"),
                    storagePath = o.optString("storage_path"),
                    expired = expired,
                )
            }
        }
        val reactions = mutableMapOf<String, MutableList<ChatReaction>>()
        val quotes = mutableMapOf<String, Quote>()
        var available = modern
        if (modern) {
            for (chunk in messageIds.chunked(40)) {
                val result = client.get("message_reactions",
                    "child_id=eq.${e.childId}&message_id=in.(${chunk.joinToString(",")})&select=message_id,emoji,author_kind")
                val rows = rows(result)
                if (rows == null) {
                    // Table absente (ancien serveur, code PostgREST explicite) : ni réagir ni répondre.
                    // Toute autre panne (y compris un 404 de portail captif) : lecture ratée.
                    if (!Conversation.isMissingTableError((result as? SupabaseClient.GetResult.Error)?.code)) return null
                    available = false
                    break
                }
                for (o in rows.objects()) {
                    reactions.getOrPut(o.getString("message_id")) { mutableListOf() } +=
                        ChatReaction(o.getString("emoji"), o.getString("author_kind") == "child")
                }
            }
            fun rememberQuote(o: JSONObject) {
                quotes[o.getString("id")] = Quote(o.getString("body"), o.getString("sender") == "child")
            }
            thread.objects().forEach(::rememberQuote)
            val outside = thread.objects().mapNotNull { if (it.isNull("reply_to")) null else it.getString("reply_to") }
                .distinct().filterNot(quotes::containsKey)
            for (chunk in outside.chunked(40)) {
                // Une réponse vide signifie « effacé », une panne ne le signifie pas.
                val cited = rows(client.get("messages",
                    "child_id=eq.${e.childId}&created_at=gt.$since&id=in.(${chunk.joinToString(",")})&select=id,body,sender"))
                    ?: return null
                cited.objects().forEach(::rememberQuote)
            }
        }
        val combined = Conversation.combine(
            thread.objects().mapNotNull { o ->
                val sent = ParentMessages.epochMs(o.optString("created_at")) ?: return@mapNotNull null
                val id = o.optString("id")
                ChatMessageUi(id, o.optString("body"), o.optString("sender") == "child", sent, !o.isNull("read_at"), createdAt = o.getString("created_at"),
                    replyTo = if (o.isNull("reply_to")) null else o.getString("reply_to"),
                    quote = quotes[o.optString("reply_to")], reactions = reactions[id].orEmpty(),
                    sourceCommandId = o.optString("source_command_id").takeUnless { o.isNull("source_command_id") },
                    attachments = byMsg[id].orEmpty())
            },
            commands.objects().mapNotNull { o ->
                val cid = o.optString("id")
                if (cid in mirroredCommandIds) return@mapNotNull null
                val sent = ParentMessages.epochMs(o.optString("created_at")) ?: return@mapNotNull null
                val body = o.optJSONObject("payload")?.let(CommandPolicy::messageOf) ?: return@mapNotNull null
                // Déjà affiché à sa réception, avec son propre « J'ai lu » : jamais compté comme nouveau.
                ChatMessageUi(cid, body, mine = false, sentAtMs = sent, read = true, createdAt = o.getString("created_at"))
            },
        )
        return ChatPage(combined.take(Conversation.MAX_SHOWN), combined.size > Conversation.MAX_SHOWN, available)
    }

    /**
     * Revalide les messages déjà chargés au-delà des 50 plus récents, par lots de 40 :
     * renvoie les identifiants encore lisibles (null en cas d'erreur réseau).
     */
    suspend fun existingMessageIds(ids: List<String>): Set<String>? {
        if (ids.isEmpty()) return emptySet()
        val e = store.load() ?: return null
        val since = URLEncoder.encode(ParentMessages.iso(ParentMessages.floorMs(null, store.enrolledAt)), "UTF-8")
        val alive = HashSet<String>(ids.size)
        for (chunk in ids.distinct().chunked(40)) {
            val arr = rows(client.get(
                "messages",
                "child_id=eq.${e.childId}&created_at=gt.$since&id=in.(${chunk.joinToString(",")})&select=id",
            )) ?: return null
            for (o in arr.objects()) o.optString("id").takeIf(String::isNotBlank)?.let(alive::add)
        }
        return alive
    }

    /** Seule frontière de la conversation pour le texte, les citations et les fichiers. */
    suspend fun postMessage(
        context: Context, id: String, body: String, files: List<MessageAttachments.PendingFile>, replyTo: String?,
    ): SupabaseClient.Result {
        val e = store.load() ?: return SupabaseClient.Result.Error("not_enrolled")
        val row = JSONObject().put("id", id).put("family_id", e.familyId).put("child_id", e.childId)
            .put("sender", "child").put("body", body)
        if (replyTo != null) row.put("reply_to", replyTo)
        val result = client.upsert("messages", JSONArray().put(row), onConflict = "id", ignoreDuplicates = true)
        if (result !is SupabaseClient.Result.Ok || files.isEmpty()) return result
        return if (MessageAttachments.uploadAll(context, client, e.childId, id, files)) result
        else SupabaseClient.Result.Error("attachment")
    }

    suspend fun react(id: String, emoji: String?) = client.rpc("message_react",
        JSONObject().put("p_message", id).put("p_emoji", emoji ?: JSONObject.NULL))

    suspend fun hide(scope: HideMessages) = client.rpc("messages_hide_for_child", hideArguments(scope))

    /** Lot B3 : lien signé court pour ouvrir une pièce jointe de la famille. */
    suspend fun signAttachmentUrl(storagePath: String): String? =
        client.storageSignUrl(MessageAttachments.BUCKET, storagePath)

    /** Lot B3 : nettoyage client des fichiers expirés (> 30 j), sans service_role. */
    suspend fun purgeExpiredAttachments() {
        val e = store.load() ?: return
        MessageAttachments.purgeExpired(client, e.childId)
    }

    private fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }

    /** Repli colonne absente (code PostgREST explicite) : jamais sur panne réseau ni proxy. */
    private fun isMissingColumn(res: SupabaseClient.GetResult, col: String): Boolean {
        val code = (res as? SupabaseClient.GetResult.Error)?.code ?: return false
        return Conversation.isMissingColumnError(code) || col in code
    }

    /** Accuse la LECTURE (read_at) des messages que l'enfant a ouverts dans l'onglet « Messages ». */
    suspend fun markMessagesRead(ids: List<String>): Boolean {
        if (ids.isEmpty()) return true
        val inList = ids.joinToString(",")
        val patch = JSONObject().put("read_at", nowIso())
        return client.patch("messages", "id=in.($inList)", patch) is SupabaseClient.Result.Ok
    }

    /**
     * L'enfant crée une demande (temps supplémentaire, validation, déblocage) —
     * co-régulation. Renvoie l'identifiant de la demande (généré ici, pour pouvoir
     * relire son statut), ou null en cas d'échec.
     */
    suspend fun createRequest(kind: String, payload: JSONObject, note: String?): String? {
        val e = store.load() ?: return null
        val id = UUID.randomUUID().toString()
        val row = JSONObject()
            .put("id", id)
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("kind", kind)
            .put("payload", payload)
        if (note != null) row.put("child_note", note)
        return id.takeIf { client.upsert("requests", JSONArray().put(row)) is SupabaseClient.Result.Ok }
    }

    /** Bilan de la dernière semaine complète (réponse brute de week_summary ; null : échec réseau). */
    suspend fun weekSummary(): String? {
        val e = store.load() ?: return null
        return (client.rpc("week_summary", JSONObject().put("p_child", e.childId)) as? SupabaseClient.GetResult.Ok)?.body
    }

    /** Dépose le temps compté aujourd'hui et reçoit celui des autres appareils (null : échec, on garde l'ancien). */
    suspend fun shareUsage(share: SharedUsage.Share): SharedUsage.Others? {
        val e = store.load() ?: return null
        return when (val res = client.rpc("usage_share", SharedUsage.args(e.deviceId, share))) {
            is SupabaseClient.GetResult.Ok -> SharedUsage.parseReply(res.body, share.day)
            is SupabaseClient.GetResult.Error -> null
        }
    }

    /** Statut actuel des demandes [ids] (null en cas d'échec réseau). */
    suspend fun requestStatuses(ids: List<String>): List<RequestStatusRow>? {
        if (ids.isEmpty()) return emptyList()
        val arr = rows(client.get("requests", "id=in.(${ids.joinToString(",")})&select=id,status")) ?: return null
        val out = mutableListOf<RequestStatusRow>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out += RequestStatusRow(o.optString("id"), o.optString("status"))
        }
        return out
    }

    // --- Helpers ------------------------------------------------------------
    private var lastWasNetworkError = false

    private fun rows(res: SupabaseClient.GetResult): JSONArray? = when (res) {
        is SupabaseClient.GetResult.Ok -> { lastWasNetworkError = false; try { JSONArray(res.body) } catch (_: Exception) { JSONArray() } }
        is SupabaseClient.GetResult.Error -> { lastWasNetworkError = true; null }
    }

    private fun firstRow(res: SupabaseClient.GetResult): JSONObject? {
        val arr = rows(res) ?: return null
        return if (arr.length() > 0) arr.optJSONObject(0) else null
    }

    private fun nowIso(): String = java.time.Instant.now().toString()

    companion object {
        fun parseRuleSet(o: JSONObject): RuleSet {
            val policy = o.optJSONObject("policy")?.let { p ->
                AccessPolicyData(
                    enforcementMode = p.optString("enforcement_mode", "standard"),
                    dailyLimitMinutes = if (p.isNull("daily_limit_minutes")) null else p.optInt("daily_limit_minutes"),
                    graceEnabled = p.optBoolean("grace_enabled", true),
                    graceMinutes = p.optInt("grace_minutes", 1),
                    graceUsesPerDay = p.optInt("grace_uses_per_day", 1),
                    blockNewApps = p.optBoolean("block_new_apps", false),
                    maxContentRating = if (p.isNull("max_content_rating")) null else p.optString("max_content_rating"),
                    lockSystemSettings = p.optBoolean("lock_system_settings", false),
                    vacationFrom = if (p.isNull("vacation_from")) null else p.optString("vacation_from"),
                    vacationUntil = if (p.isNull("vacation_until")) null else p.optString("vacation_until"),
                    vacationKeepBedtime = p.optBoolean("vacation_keep_bedtime", true),
                    // Absent (serveur d'avant 0120, ancien cache) = allumé.
                    finishPraise = p.optBoolean("finish_praise", true),
                    socialVideoAlertMinutes = when {
                        !p.has("social_video_alert_minutes") -> 60
                        p.isNull("social_video_alert_minutes") -> null
                        else -> p.optInt("social_video_alert_minutes", 60)
                    },
                )
            }
            val weekday = HashMap<Int, Int>()
            o.optJSONArray("limits")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    if (r.isNull("day_of_week")) continue
                    weekday[r.optInt("day_of_week")] = r.optInt("limit_minutes")
                }
            }
            val appRules = mutableListOf<AppRuleData>()
            o.optJSONArray("appRules")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    appRules += AppRuleData(
                        targetType = r.optString("target_type"),
                        parentNote = if (r.isNull("parent_note")) null else r.optString("parent_note").trim().ifEmpty { null },
                        targetValue = r.optString("target_value"),
                        action = r.optString("action"),
                        dailyLimitMinutes = if (r.isNull("daily_limit_minutes")) null else r.optInt("daily_limit_minutes"),
                    )
                }
            }
            val schedules = mutableListOf<ScheduleData>()
            o.optJSONArray("schedules")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    val windows = mutableListOf<ScheduleWindowData>()
                    val w = r.optJSONArray("windows") ?: JSONArray()
                    for (j in 0 until w.length()) {
                        val wo = w.optJSONObject(j) ?: continue
                        windows += ScheduleWindowData(wo.optInt("dowMask"), wo.optInt("startMinute"), wo.optInt("endMinute"), wo.optString("id"))
                    }
                    schedules += ScheduleData(id = r.optString("id"), kind = r.optString("kind"), windows = windows)
                }
            }
            val grants = mutableListOf<TimeGrantData>()
            o.optJSONArray("grants")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    grants += TimeGrantData(
                        bonusMinutes = r.optInt("bonus_minutes"),
                        scopePackage = if (r.isNull("scope_package")) null else r.optString("scope_package"),
                        createdAtMs = runCatching {
                            java.time.OffsetDateTime.parse(r.optString("created_at")).toInstant().toEpochMilli()
                        }.getOrNull(),
                        allowPackage = if (r.isNull("allow_package")) null else r.optString("allow_package").ifBlank { null },
                    )
                }
            }
            val evening = o.optJSONObject("evening")?.let { row ->
                runCatching {
                    val id = row.getString("window_id")
                    require(id.isNotBlank() && schedules.any { s -> s.windows.any { it.id == id } })
                    EveningException(id,
                        java.time.OffsetDateTime.parse(row.getString("starts_at")).toInstant().toEpochMilli(),
                        java.time.OffsetDateTime.parse(row.getString("ends_at")).toInstant().toEpochMilli(),
                        ZoneId.of(row.getString("time_zone")),
                        if (row.isNull("note")) null else row.getString("note"))
                }.getOrNull()
            }
            return RuleSet(policy, weekday, appRules, schedules, grants, evening)
        }
    }
}

internal fun hideArguments(scope: HideMessages): JSONObject = when (scope) {
    is HideMessages.Until -> JSONObject().put("p_until", scope.createdAt)
    is HideMessages.Selected -> JSONObject().put("p_ids", JSONArray(scope.ids.toList()))
}
