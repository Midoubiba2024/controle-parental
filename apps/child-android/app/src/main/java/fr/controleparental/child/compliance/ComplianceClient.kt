package fr.controleparental.child.compliance

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/**
 * LOT 21 — Appels du contrat « application enfant » (docs/18-COMPTE-CONFORMITE.md §2),
 * sous la session de l'APPAREIL. Toutes ces actions sont DÉCLENCHÉES PAR L'ENFANT
 * (répondre à l'accord, lire son journal, déposer ou retirer une demande) : comme le
 * SOS, elles ne dépendent pas de la notification de supervision. Rien n'est collecté
 * à son insu.
 */
class ComplianceClient(context: Context) {

    private val app = context.applicationContext ?: context
    private val store = SupervisionStore(app)
    private val client = SupabaseClient(store)
    private val local = ComplianceStore(app)

    /** Résultat d'une lecture : null = illisible / hors ligne. */
    sealed interface Answer<out T> {
        data class Ok<T>(val value: T) : Answer<T>
        /** [code] : code du contrat (§2) s'il est connu, sinon null (réseau, serveur…). */
        data class Failed(val code: String?) : Answer<Nothing>
    }

    // --- Accord (§2.1) ---------------------------------------------------------------

    suspend fun consents(): List<ComplianceModels.ConsentRow>? {
        // Filtre SERVEUR sur les réponses de l'enfant (relecture, constat 17) : les autres
        // lignes (bascules de position, etc.) ne repoussent jamais sa réponse hors de la fenêtre.
        val filter = "purpose=eq.supervision&basis=in.(${ComplianceModels.CHILD_BASES.joinToString(",")})"
        val res = client.get("consents", "select=purpose,basis,granted,version,created_at&$filter&order=created_at.desc&limit=50")
        return (res as? SupabaseClient.GetResult.Ok)?.body?.let(ComplianceModels::parseConsents)
    }

    /**
     * L'enfant répond (accord ou refus) : la réponse est MÉMORISÉE (version répondue + file
     * d'attente) et son envoi confié à WorkManager AVANT tout envoi (relecture, constat 10) —
     * rejouée jusqu'au succès, même après un redémarrage ; une rotation ou une fermeture de
     * l'écran pendant l'envoi ne la perd jamais. Sans suspension : appelé directement depuis
     * l'écran, qui tente aussitôt l'envoi ([flushAssents]). Faux si l'appareil n'est plus appairé.
     */
    fun record(granted: Boolean, version: String, textHash: String?, asConsent: Boolean = false): Boolean {
        val device = store.load()?.deviceId ?: return false
        local.addAnswer(device, AssentQueue.Pending(granted, version, textHash, System.currentTimeMillis(), asConsent = asConsent))
        AssentSyncWorker.schedule(app, keepRunning = true)
        return true
    }

    /** File non vide (envoi impossible tout de suite) : l'envoi en tâche de fond est programmé. */
    fun ensureSync() {
        if (pendingAnswers().isNotEmpty()) AssentSyncWorker.schedule(app, keepRunning = true)
    }

    /** Réponses en attente d'envoi sur cet appairage (affichage « pas encore envoyée »). */
    fun pendingAnswers(): List<AssentQueue.Pending> =
        store.load()?.deviceId?.let { local.queue(it) } ?: emptyList()

    fun localAnsweredVersion(): String? = store.load()?.deviceId?.let { local.answeredVersion(it) }

    /**
     * Envoie les réponses en attente, dans l'ordre. Vrai si la file est vide à la fin.
     * Un seul envoi à la fois dans le processus (écran et tâche de fond).
     */
    suspend fun flushAssents(): Boolean = flushLock.withLock {
        val device = store.load()?.deviceId ?: return@withLock true
        var queue = local.queue(device)
        var serverRows: List<ComplianceModels.ConsentRow>? = null
        while (queue.isNotEmpty()) {
            val now = System.currentTimeMillis()
            if (!AssentQueue.ready(queue, now)) return@withLock false
            val first = queue.first()
            // Jamais de doublon : réponse déjà écrite par le serveur (réponse perdue) ?
            if (serverRows == null) serverRows = consents() ?: return@withLock false
            val outcome = if (ComplianceModels.alreadyRecorded(serverRows!!, first.granted, first.version, first.asConsent)) {
                AssentQueue.Outcome.ALREADY_RECORDED
            } else {
                val args = JSONObject().put("p_granted", first.granted).put("p_version", first.version)
                first.textHash?.let { args.put("p_text_hash", it) }
                val reply = client.rpcReply("child_record_assent", args)
                serverRows = null   // relire avant l'envoi suivant
                AssentQueue.outcome(reply.ok, if (reply.ok) null else ComplianceModels.errorCode(reply.body))
            }
            // Appliqué à la file RELUE (relecture N11) : une réponse donnée pendant l'envoi reste.
            // Jamais réécrit après un démontage ou pour un autre appairage.
            Unenrollment.ifStillEnrolled(device) { local.applyOutcome(device, first, outcome, now) } ?: return@withLock false
            queue = local.queue(device)
            if (outcome == AssentQueue.Outcome.RETRY || outcome == AssentQueue.Outcome.RATE_LIMITED) return@withLock false
        }
        true
    }

    // --- Journal (§2.2) ----------------------------------------------------------------

    suspend fun journal(limit: Int, before: Pair<String, String>?): Answer<List<ComplianceModels.JournalEntry>> {
        val args = JSONObject().put("p_limit", limit)
            .put("p_before", before?.first ?: JSONObject.NULL)
            .put("p_before_id", before?.second ?: JSONObject.NULL)
        val reply = client.rpcReply("child_audit_log", args)
        if (!reply.ok) return Answer.Failed(ComplianceModels.errorCode(reply.body))
        return ComplianceModels.parseJournal(reply.body)?.let { Answer.Ok(it) } ?: Answer.Failed(null)
    }

    // --- Demandes sur ses données (§2.3) ---------------------------------------------

    suspend fun requests(): List<ComplianceModels.DataRequest>? {
        val res = client.get(
            "data_requests",
            "select=id,kind,status,child_note,response_note,handled_at,created_at&order=created_at.desc&limit=50",
        )
        return (res as? SupabaseClient.GetResult.Ok)?.body?.let(ComplianceModels::parseRequests)
    }

    /** Dépose une demande ; [Answer.Failed] porte `already_pending`, `too_many_requests`… */
    suspend fun request(kind: ComplianceModels.RequestKind, note: String?): Answer<Unit> {
        val args = JSONObject().put("p_kind", kind.wire)
        ComplianceModels.cleanNote(note)?.let { args.put("p_note", it) }
        val reply = client.rpcReply("child_request_data", args)
        return if (reply.ok) Answer.Ok(Unit) else Answer.Failed(ComplianceModels.errorCode(reply.body))
    }

    suspend fun cancel(requestId: String): Answer<Unit> {
        val reply = client.rpcReply("child_cancel_data_request", JSONObject().put("p_request_id", requestId))
        return if (reply.ok) Answer.Ok(Unit) else Answer.Failed(ComplianceModels.errorCode(reply.body))
    }

    // --- Notes sur l'âge (§2.4) ----------------------------------------------------------

    suspend fun notices(): List<ComplianceModels.ChildNotice>? {
        val res = client.get("child_notices", "select=kind,payload,created_at&order=created_at.desc&limit=20")
        return (res as? SupabaseClient.GetResult.Ok)?.body?.let(ComplianceModels::parseNotices)
    }

    private companion object {
        val flushLock = Mutex()
    }
}

/**
 * Mémoire LOCALE de l'accord, rattachée à l'appairage (identifiant d'appareil) : jamais
 * héritée par un appairage suivant. Contenu non sensible (décision, version, empreinte).
 */
class ComplianceStore(context: Context) {
    private val prefs = (context.applicationContext ?: context).getSharedPreferences("compliance_lot21", Context.MODE_PRIVATE)

    fun queue(device: String): List<AssentQueue.Pending> =
        if (prefs.getString(KEY_DEVICE, null) == device) AssentQueue.fromJson(prefs.getString(KEY_QUEUE, null)) else emptyList()

    fun answeredVersion(device: String): String? =
        if (prefs.getString(KEY_DEVICE, null) == device) prefs.getString(KEY_ANSWERED, null) else null

    // Verrou COMMUN à toutes les instances (écran, tâche de fond) : lire-modifier-écrire atomique.
    fun addAnswer(device: String, answer: AssentQueue.Pending) = synchronized(STORE_LOCK) {
        val queue = AssentQueue.add(queue(device), answer)
        prefs.edit().putString(KEY_DEVICE, device).putString(KEY_QUEUE, AssentQueue.toJson(queue))
            .putString(KEY_ANSWERED, answer.version).commit()
        Unit
    }

    fun saveQueue(device: String, queue: List<AssentQueue.Pending>): Unit = synchronized(STORE_LOCK) {
        if (prefs.getString(KEY_DEVICE, null) != device) return
        prefs.edit().putString(KEY_QUEUE, AssentQueue.toJson(queue)).commit()
        Unit
    }

    /** Résultat d'un envoi appliqué à la file relue SOUS VERROU (jamais d'écrasement). */
    fun applyOutcome(device: String, item: AssentQueue.Pending, outcome: AssentQueue.Outcome, now: Long): Unit = synchronized(STORE_LOCK) {
        if (prefs.getString(KEY_DEVICE, null) != device) return
        saveQueue(device, AssentQueue.afterItem(queue(device), item, outcome, now))
    }

    private companion object {
        val STORE_LOCK = Any()
        const val KEY_DEVICE = "device_id"
        const val KEY_QUEUE = "assent_queue"
        const val KEY_ANSWERED = "assent_answered_version"
    }
}

/** Rejoue les réponses d'accord en attente dès que le réseau revient (WorkManager). */
class AssentSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (!SupervisionStore(applicationContext).isEnrolled) return Result.success()
        val client = ComplianceClient(applicationContext)
        if (runCatching { client.flushAssents() }.getOrDefault(false)) return Result.success()
        // `too_many_requests` : la première réponse attend son heure ; sinon, réessai avec recul.
        val next = client.pendingAnswers().firstOrNull()?.notBefore ?: 0L
        val wait = next - System.currentTimeMillis()
        if (wait > 0) {
            schedule(applicationContext, wait)
            return Result.success()
        }
        return Result.retry()
    }

    companion object {
        private const val NAME = "assent_sync"

        /** [keepRunning] : une tâche déjà programmée (ou en cours d'envoi) est gardée telle quelle. */
        fun schedule(context: Context, delayMs: Long = 0L, keepRunning: Boolean = false) {
            val request = OneTimeWorkRequestBuilder<AssentSyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .setInitialDelay(delayMs.coerceAtLeast(0L), TimeUnit.MILLISECONDS)
                .build()
            val policy = if (keepRunning) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.REPLACE
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, policy, request)
        }
    }
}
