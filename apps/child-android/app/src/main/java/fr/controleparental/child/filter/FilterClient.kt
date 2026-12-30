package fr.controleparental.child.filter

import fr.controleparental.child.data.BatchRows
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.util.concurrent.atomic.AtomicLong
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 4 — Récupération de la POLITIQUE de filtrage et des LISTES depuis Supabase
 * (PostgREST), sous la session de l'appareil enfant (lecture RLS de SA politique
 * → transparence). Alimente aussi le JOURNAL de domaines (métadonnées), l'ÉTAT du
 * filtrage (anti-contournement transparent C9) et les demandes Ask-to-Browse (C6).
 *
 * LIGNE ROUGE : le journal ne contient QUE des métadonnées de domaines (nom +
 * catégorie + action + heure). Jamais d'URL complète, de requête ni de contenu.
 */
class FilterClient(
    private val store: SupervisionStore,
    private val client: SupabaseClient = SupabaseClient(store),
) {
    private var lastWasNetworkError = false

    /**
     * Synchronise la configuration et la met en cache. Renvoie la [FilterConfig]
     * à jour, ou null en cas d'échec réseau (l'appelant conserve alors le cache).
     */
    suspend fun syncAndCache(cache: FilterCache, onUpdate: (FilterConfig) -> Unit = {}): FilterConfig? {
        val read = sequence.incrementAndGet()
        val e = store.load() ?: return null
        val cid = e.childId
        val deviceId = e.deviceId

        val pol = firstRow(client.get("filter_policy", "child_id=eq.$cid&select=*"))
        if (pol == null && lastWasNetworkError) return null
        val rulesArr = rows(client.get("filter_rules", "child_id=eq.$cid&select=domain,action")) ?: return null

        // Sites autorisés « pour aujourd'hui seulement » : accordés depuis minuit, heure du téléphone.
        val midnight = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toString()
        val todayArr = rows(client.get("time_grants",
            "child_id=eq.$cid&allow_domain=not.is.null&created_at=gte.$midnight&select=allow_domain,created_at")) ?: return null

        val combined = JSONObject()
        if (pol != null) combined.put("policy", pol)
        combined.put("rules", rulesArr)
        combined.put("today", todayArr)
        // Jamais réécrit après (ou pendant) un démontage (LOT 12b).
        return Unenrollment.ifStillEnrolled(deviceId) {
            // La lecture périodique partie avant la coupure peut finir APRÈS la
            // reprise. Ne jamais réinstaller ses règles par-dessus les nouvelles.
            val config = if (read < lastSaved) fromCache(cache) else {
                val parsed = parseConfig(combined)
                cache.configJson = combined.toString()
                lastSaved = read
                parsed
            }
            config?.also(onUpdate)
        }
    }

    /** Charge la config depuis le cache chiffré (hors ligne / écran « mes données »). */
    fun fromCache(cache: FilterCache): FilterConfig? {
        val json = cache.configJson ?: return null
        return runCatching { parseConfig(JSONObject(json)) }.getOrNull()
    }

    internal suspend fun sendStatus(event: JSONObject, allowed: () -> Boolean): Boolean {
        if (!allowed()) return false
        return FilterQueue.deliver(
            rpc = { (client.rpc("report_filter_state", event) as? SupabaseClient.GetResult.Error)?.code },
            legacy = { allowed() && sendLegacy(event) },
        )
    }

    private suspend fun sendLegacy(event: JSONObject): Boolean {
        val e = store.load()?.takeIf { it.deviceId == event.getString("p_device") } ?: return false
        val reason = event.getString("p_reason")
        val vpn = event.getBoolean("p_vpn")
        val bypass = when (reason) {
            "private_dns", "other_vpn", "upstream_unreachable", "unstable_loop" -> reason
            else -> null
        }
        val row = JSONObject()
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("vpn_active", vpn)
        if (vpn) row.put("last_active_at", nowIso())
        if (reason == "revoked") row.put("last_revoked_at", nowIso())
        val full = JSONObject(row.toString())
            .put("bypass_reason", bypass ?: JSONObject.NULL)
            .put("notifications_blocked", event.getBoolean("p_blocked"))
        val res = client.upsert("filter_status", JSONArray().put(full), onConflict = "device_id")
        if (res is SupabaseClient.Result.Ok) return true
        // Serveur pas encore migré (colonnes 0037 inconnues → 400) : l'état
        // actif/coupé doit quand même remonter.
        if ((res as? SupabaseClient.Result.Error)?.code == "http_400") {
            val fallback = client.upsert("filter_status", JSONArray().put(row), onConflict = "device_id")
            return fallback is SupabaseClient.Result.Ok ||
                (fallback is SupabaseClient.Result.Error && FilterQueue.rejected(fallback.code))
        }
        return res is SupabaseClient.Result.Error && FilterQueue.rejected(res.code)
    }

    /**
     * Date (ISO, horloge du serveur) de la dernière « demande de réactivation »
     * du parent pour CET appareil ; null s'il n'y en a pas ou si la lecture échoue.
     */
    suspend fun reactivationRequestedAt(): String? {
        val e = store.load() ?: return null
        val row = firstRow(client.get("filter_status", "device_id=eq.${e.deviceId}&select=reactivation_requested_at"))
        return row?.optString("reactivation_requested_at")?.takeIf { it.isNotEmpty() && it != "null" }
    }

    /**
     * Signale au parent que la notification « Réactiver » a VRAIMENT été affichée
     * (appelé seulement si Android a pu l'afficher). Le serveur remplace la date par
     * la sienne (0037) : le parent compare deux horloges serveur.
     */
    suspend fun ackReactivation(): Boolean {
        val e = store.load() ?: return false
        val patch = JSONObject().put("reactivation_notified_at", nowIso())
        return client.patch("filter_status", "device_id=eq.${e.deviceId}", patch) is SupabaseClient.Result.Ok
    }

    /**
     * État des demandes d'accès de l'enfant (C6) : site → statut le plus récent
     * (pending | approved | denied | cancelled). null si la lecture échoue.
     */
    suspend fun browseRequestStatuses(): Map<String, String>? {
        val e = store.load() ?: return null
        val arr = rows(
            client.get(
                "requests",
                "child_id=eq.${e.childId}&kind=eq.browse&select=payload,status,created_at&order=created_at.desc&limit=100",
            ),
        ) ?: return null
        return parseBrowseStatuses(arr)
    }

    /** Journalise un lot d'événements de domaines (métadonnées seulement). */
    suspend fun logDomainEvents(events: List<DomainEvent>): Boolean {
        if (events.isEmpty()) return true
        val e = store.load() ?: return false
        // Seuls les événements capturés sous CET enrôlement partent : jamais ceux
        // d'un ancien appairage sous l'identité d'un nouvel enfant (LOT 12b).
        val mine = eventsForDevice(events, e.deviceId)
        if (mine.isEmpty()) return true
        // category null reste une clé PRÉSENTE : lot homogène exigé par PostgREST (PGRST102).
        val base = BatchRows.base(e.familyId, e.childId, e.deviceId)
        val arr = BatchRows.toJsonArray(
            mine.map { BatchRows.domainEvent(base, it.domain, it.category, it.action, it.occurredAtIso) },
        )
        return client.upsert("domain_events", arr) is SupabaseClient.Result.Ok
    }

    /**
     * L'enfant demande l'accès à un site bloqué (C6). Le serveur (0038) refuse si le
     * parent n'a pas autorisé les demandes, au-delà du plafond, ou pour un nom invalide.
     */
    suspend fun createBrowseRequest(domain: String, note: String?): BrowseRequestPolicy.Result {
        val e = store.load() ?: return BrowseRequestPolicy.Result.NETWORK
        val row = JSONObject()
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("kind", "browse")
            .put("payload", JSONObject().put("domain", domain))
        if (note != null) row.put("child_note", note)
        return when (val res = client.upsert("requests", JSONArray().put(row))) {
            is SupabaseClient.Result.Ok -> BrowseRequestPolicy.Result.SENT
            is SupabaseClient.Result.Error -> BrowseRequestPolicy.resultOf(res.code)
        }
    }

    /** Événement de domaine à journaliser (métadonnée). */
    data class DomainEvent(
        val domain: String,
        val category: String?,
        val action: String,        // blocked | allowed | rewritten
        val occurredAtIso: String,
        /** Appareil enrôlé AU MOMENT de la capture (jamais réattribué à un autre). */
        val deviceId: String,
    )

    // --- Helpers ------------------------------------------------------------
    private fun rows(res: SupabaseClient.GetResult): JSONArray? = when (res) {
        is SupabaseClient.GetResult.Ok -> { lastWasNetworkError = false; runCatching { JSONArray(res.body) }.getOrDefault(JSONArray()) }
        is SupabaseClient.GetResult.Error -> { lastWasNetworkError = true; null }
    }

    private fun firstRow(res: SupabaseClient.GetResult): JSONObject? {
        val arr = rows(res) ?: return null
        return if (arr.length() > 0) arr.optJSONObject(0) else null
    }

    private fun nowIso(): String = java.time.Instant.now().toString()

    companion object {
        private val sequence = AtomicLong()
        private var lastSaved = 0L // sous le verrou de ifStillEnrolled

        fun parseConfig(o: JSONObject, zone: ZoneId = ZoneId.systemDefault()): FilterConfig {
            val policy = o.optJSONObject("policy")?.let { p ->
                FilterPolicyData(
                    enabled = p.optBoolean("enabled", true),
                    agePreset = p.optString("age_preset", "young_child"),
                    blockedCategories = toStringSet(p.optJSONArray("blocked_categories")),
                    safeSearch = p.optBoolean("safe_search", true),
                    youtubeRestriction = p.optString("youtube_restriction", "moderate"),
                    whitelistOnly = p.optBoolean("whitelist_only", false),
                    askToBrowse = p.optBoolean("ask_to_browse", false),
                    logAllowed = p.optBoolean("log_allowed", false),
                    retentionDays = p.optInt("retention_days", 30),
                )
            } ?: FilterPolicyData.SAFE_DEFAULT

            val rules = ArrayList<FilterRuleData>()
            o.optJSONArray("rules")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    rules.add(FilterRuleData(r.optString("domain"), r.optString("action")))
                }
            }
            // Normalisation (« www. » retiré, adresses annexes) : FilterConfig.of.
            val today = ArrayList<String>()
            var until = 0L
            o.optJSONArray("today")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val r = arr.optJSONObject(i) ?: continue
                    val end = runCatching {
                        OffsetDateTime.parse(r.optString("created_at")).atZoneSameInstant(zone).toLocalDate()
                            .plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                    }.getOrNull() ?: continue
                    today.add(r.optString("allow_domain"))
                    // Tous datent du même jour (relevé depuis minuit).
                    until = maxOf(until, end)
                }
            }
            return FilterConfig.of(policy, rules, today, until)
        }

        /** [arr] trié du plus récent au plus ancien : la première ligne d'un site l'emporte. */
        fun parseBrowseStatuses(arr: JSONArray): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                val domain = r.optJSONObject("payload")?.optString("domain").orEmpty()
                val site = DomainRules.normalizeRule(domain) ?: continue
                if (site !in out) out[site] = r.optString("status")
            }
            return out
        }

        private fun toStringSet(arr: JSONArray?): Set<String> {
            if (arr == null) return emptySet()
            val s = HashSet<String>()
            for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotEmpty() }?.let { s.add(it) }
            return s
        }
    }
}
