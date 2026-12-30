package fr.controleparental.child.data

import android.content.Context
import android.util.Log
import fr.controleparental.child.service.SupervisionService
import java.time.Instant
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/**
 * Orchestration de la collecte d'OBSERVATION (LOT 1) et de la remontée chiffrée
 * des AGRÉGATS vers Supabase. Jamais de contenu : temps d'écran agrégé,
 * inventaire d'apps, batterie/stockage, métadonnées d'appels (accord de l'enfant).
 */
class MetricsCollector(
    private val context: Context,
    private val store: SupervisionStore = SupervisionStore(context),
    private val client: SupabaseClient = SupabaseClient(store),
    private val callLog: CallLogSource = CallLogCollector(context, sharing = { store.callSharing }),
    private val visible: () -> Boolean = { SupervisionService.supervisionVisible(context) },
) {

    data class Report(
        val usageRows: Int = 0,
        val inventoryRows: Int = 0,
        val statusWritten: Boolean = false,
        val errors: List<String> = emptyList(),
        /** LOT 17 : état inchangé, aucune ligne ajoutée (StatusDedup). */
        val statusUnchanged: Boolean = false,
    )

    /**
     * [forceStatusRow] (LOT 17) : faux pour un relevé à la fréquence choisie — la
     * ligne d'état n'est ajoutée que si son contenu a changé (StatusDedup).
     */
    suspend fun collectAndUpload(forceStatusRow: Boolean = true): Report {
        val e = store.load() ?: return Report(errors = listOf("not_enrolled"))
        val errors = mutableListOf<String>()

        // 1) Temps d'écran (agrégat par app/jour).
        // Jamais rien d'antérieur à l'appairage (LOT 12b, minimisation).
        // … ni des coupures OBSERVÉES de la supervision visible (VisibilityGaps) :
        // elles sont exclues, rien n'est rattrapé ni écrasé à tort.
        // … ni d'avant la fin d'une coupure PURGÉE (heure avancée puis remise, LOT 13d).
        // … ni, l'heure du téléphone ayant changé, ce qu'Android a re-daté d'autant : bornes
        // ramenées dans son repère (ClockRebase, LOT 21 — défaut S19.1).
        val gaps = store.excludedGaps()
        val clock = store.rebaseClock()
        val usage = UsageStatsCollector(context).collect(
            daysBack = 3, notBefore = store.usageFloor(clock), gaps = store.usageExcludedGaps(clock), clock = clock,
        )
        val ids = BatchRows.base(e.familyId, e.childId, e.deviceId)
        // Un upsert PAR JEU DE CLÉS : une colonne facultative inconnue est retirée
        // (pas d'écrasement par NULL) sans casser l'homogénéité du lot (PGRST102).
        for (group in BatchRows.groupByKeys(usage.map { BatchRows.usage(ids, it) })) {
            val res = client.upsert(
                "usage_daily", BatchRows.toJsonArray(group), onConflict = "child_id,device_id,day,package_name",
            )
            if (res is SupabaseClient.Result.Error) errors += "usage:${res.code}"
        }

        // 2) Inventaire des apps installées.
        // … date d'installation inconnue si elle précède l'appairage ou tombe dans une coupure
        // (LOT 21, invariant c) — heure brute : Android ne re-date pas cette date.
        val inventory = AppInventoryCollector(context).collect(notBefore = store.inventoryFloor(), gaps = store.excludedGaps())
        val seenAt = System.currentTimeMillis()
        var inventoryOk = true
        for (group in BatchRows.groupByKeys(inventory.map { BatchRows.inventory(ids, it, seenAt) })) {
            val res = client.upsert(
                "app_inventory", BatchRows.toJsonArray(group), onConflict = "child_id,device_id,package_name",
            )
            if (res is SupabaseClient.Result.Error) { errors += "inventory:${res.code}"; inventoryOk = false }
        }

        // Réconciliation : stamper removed_at pour les packages encore en base
        // (non déjà marqués) mais ABSENTS de l'inventaire courant → apps
        // désinstallées. Sinon elles resteraient affichées « à vie » côté parent.
        // On ne le fait qu'après un upsert réussi et si l'inventaire n'est pas
        // vide (une collecte vide, ex. erreur, ne doit pas tout marquer supprimé).
        // TOUS les sous-lots doivent avoir réussi : sinon des apps présentes seraient
        // marquées désinstallées.
        if (inventoryOk && inventory.isNotEmpty()) {
            val present = inventory.joinToString(",") { it.packageName }
            val query = "child_id=eq.${e.childId}" +
                "&device_id=eq.${e.deviceId}" +
                "&removed_at=is.null" +
                "&package_name=not.in.($present)"
            val reconciled = client.patch(
                "app_inventory", query,
                JSONObject().put("removed_at", iso(System.currentTimeMillis())),
            )
            if (reconciled is SupabaseClient.Result.Error) errors += "inventory_reconcile:${reconciled.code}"
        }

        // 3) Batterie & stockage — après l'usage et l'inventaire, et seulement s'ils
        //    ont réussi. IDEMPOTENCE : on réutilise le captured_at en attente (filigrane)
        //    tant que l'upload n'a pas abouti, et on upsert sur (device_id,
        //    captured_at) en ignore-duplicates (migration 0009). Ainsi une réponse
        //    perdue puis ré-émise au rejeu ne crée PAS de doublon. (La purge de
        //    rétention de device_status est planifiée en L8.)
        var statusOk = false
        var statusUnchanged = false
        val prefs = ReportPrefs(context)
        if (errors.isEmpty()) {
            val status = DeviceStatusCollector(context).collect()
            // LOT 21 : un changement du décalage d'heure signalé au parent est un changement d'état.
            val clockShift = store.clockShiftMinutes()
            val print = StatusDedup.fingerprint(status.batteryLevel, status.isCharging, status.storageFreeBytes, status.protections()) +
                "|clock=" + (clockShift ?: 0)
            val (lastPrint, lastAt) = prefs.lastStatusRow(e.deviceId)
            if (store.pendingStatusCapturedAt == 0L &&
                !StatusDedup.shouldInsert(forceStatusRow, print, lastPrint, lastAt, System.currentTimeMillis())
            ) {
                statusOk = true
                statusUnchanged = true
            } else {
            val capturedAt = store.pendingStatusCapturedAt.takeIf { it != 0L }
                ?: System.currentTimeMillis()
            store.pendingStatusCapturedAt = capturedAt
            val statusArr = JSONArray().put(
                base(e).apply {
                    put("battery_level", status.batteryLevel ?: JSONObject.NULL)
                    put("is_charging", status.isCharging ?: JSONObject.NULL)
                    put("storage_total_bytes", status.storageTotalBytes ?: JSONObject.NULL)
                    put("storage_free_bytes", status.storageFreeBytes ?: JSONObject.NULL)
                    // Protections + état de la supervision (LOT 13d).
                    StatusRows.putProtections(this, status.protections())
                    // LOT 21 — heure du téléphone fortement décalée depuis l'appairage (sans contenu).
                    StatusRows.putClockShift(this, clockShift)
                    put("captured_at", iso(capturedAt))
                },
            )
            var res = client.upsert(
                "device_status", statusArr,
                onConflict = "device_id,captured_at", ignoreDuplicates = true,
            )
            // Serveur sans la migration 0080 (LOT 21) : même relevé sans le décalage d'heure.
            val clockFree = StatusRows.withoutClockShift(statusArr.getJSONObject(0))
            if (res is SupabaseClient.Result.Error && StatusRows.shouldRetryWithoutLot13dColumns(res.code) &&
                statusArr.getJSONObject(0).has(StatusRows.CLOCK_SHIFT_COLUMN)
            ) {
                res = client.upsert("device_status", JSONArray().put(clockFree), onConflict = "device_id,captured_at", ignoreDuplicates = true)
            }
            // Serveur sans la migration 0034 (colonne inconnue, `http_400:PGRST204`
            // seulement) : même relevé sans les nouvelles colonnes.
            if (res is SupabaseClient.Result.Error && StatusRows.shouldRetryWithoutLot13dColumns(res.code)) {
                res = client.upsert(
                    "device_status",
                    JSONArray().put(StatusRows.withoutLot13dColumns(clockFree)),
                    onConflict = "device_id,captured_at", ignoreDuplicates = true,
                )
            }
            when (res) {
                is SupabaseClient.Result.Error -> errors += "status:${res.code}"
                else -> {
                    statusOk = true
                    store.pendingStatusCapturedAt = 0L
                    prefs.recordStatusRow(e.deviceId, print, System.currentTimeMillis())
                }
            }
            }
        }

        // 4) Appels (LOT 38), EN DERNIER et jamais comptés comme une erreur du relevé : un
        //    refus, une fonction absente du serveur ou une panne n'empêchent ni la batterie
        //    ni l'état des protections de partir.
        runCatching { reportCalls() }.onFailure { if (it is CancellationException) throw it }

        return Report(usage.size, inventory.size, statusOk, errors, statusUnchanged)
    }

    /** Appels faits depuis l'accord de l'enfant (docs/26-APPELS-ACCORD.md). */
    private suspend fun reportCalls() {
        val outcome = CallReporter(
            log = callLog,
            visible = visible,
            sharing = { store.callSharing },
            endSharing = { ended -> store.changeCallConsent(ended.deviceId) { it.ended(ended) } },
            gaps = { store.excludedGaps() },
            send = { agreed, calls ->
                client.rpcReply("calls_report", JSONObject().put("p_device_id", agreed.deviceId).put("p_calls", calls))
            },
        ).report()
        // Trace sans numéro ni nombre d'appels (lue par le téléphone virtuel).
        if (outcome != CallReporter.Outcome.OFF) Log.i("Appels", "envoi des appels : $outcome")
    }

    /** Colonnes communes (identité famille/enfant/appareil) pour chaque ligne. */
    private fun base(e: SupervisionStore.Enrollment): JSONObject = JSONObject()
        .put("family_id", e.familyId)
        .put("child_id", e.childId)
        .put("device_id", e.deviceId)

    private fun iso(epochMs: Long): String = Instant.ofEpochMilli(epochMs).toString()
}
