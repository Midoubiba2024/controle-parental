package fr.controleparental.child.location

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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * LOT 20 — Envoi des compléments du SOS (messages de l'enfant) et synchronisation
 * des contacts « Appeler ». Le SOS lui-même n'est jamais concerné : il part avant,
 * par LocationRepository.startSos, inchangé.
 *
 * Un message part tout de suite s'il y a du réseau ; sinon il reste dans la file
 * (SosExtrasStore) et [SosExtrasWorker] le reprend dès le retour du réseau
 * (WorkManager, contrainte « réseau disponible »). Le SOS est un geste de l'enfant :
 * ses compléments passent toujours, comme lui (invariant (b) de CLAUDE.md).
 */
class SosExtrasSender(context: Context) {

    private val appContext = context.applicationContext
    private val store = SosExtrasStore(appContext)
    private val supervision = SupervisionStore(appContext)

    /** Envoie les messages dus. Rend vrai s'il en reste à reprendre plus tard. */
    suspend fun flush(): Boolean = lock.withLock {
        if (!supervision.isEnrolled) return@withLock false
        val client = SupabaseClient(supervision)
        val now = System.currentTimeMillis()
        val notes = store.notes(now)
        // Le serveur connaît-il le SOS ? Sinon on le lui demande (le SOS a pu partir
        // pendant que l'écran était fermé) ; jamais de complément avant lui.
        val pendingSos = (notes.filter { it.state == SosExtras.State.PENDING }.map { it.sosId } +
            store.photos(now).filter { it.state == SosPhotos.State.PENDING }.map { it.sosId }).toSet() - store.confirmed()
        val repo = LocationRepository(supervision)
        for (sos in pendingSos) {
            if (repo.sosDeliveryState(sos) is SosDelivery.Read.Ok) store.markConfirmed(sos)
        }
        var retry = false
        for (n in SosExtras.toSend(store.notes(now), store.confirmed(), now)) {
            val args = JSONObject().put("p_id", n.id).put("p_sos", n.sosId)
                .put("p_quick", n.quick ?: JSONObject.NULL).put("p_body", n.text ?: JSONObject.NULL)
            val outcome = when (val r = client.rpc("sos_add_note", args)) {
                is SupabaseClient.GetResult.Ok -> SosExtras.outcome(r.body, null)
                is SupabaseClient.GetResult.Error -> SosExtras.outcome(null, r.code)
            }
            when (outcome) {
                SosExtras.Outcome.Sent -> store.setState(n.id, SosExtras.State.SENT, now)
                SosExtras.Outcome.Refused -> store.setState(n.id, SosExtras.State.REFUSED, now)
                SosExtras.Outcome.Retry -> retry = true
            }
        }
        // Photos : enregistrées, déposées, puis signalées prêtes. Indépendantes des
        // messages et du SOS : un échec ne bloque rien d'autre.
        for (p in SosPhotos.toSend(store.photos(now), store.confirmed(), now)) {
            if (!sendPhoto(client, p, now)) retry = true
        }
        store.cleanPhotoFiles(now)
        // Messages ou photos d'un SOS pas encore confirmé : à reprendre aussi.
        retry || store.notes(now).any { it.state == SosExtras.State.PENDING && it.sosId !in store.confirmed() } ||
            store.photos(now).any { it.state == SosPhotos.State.PENDING && it.sosId !in store.confirmed() }
    }

    /** Une photo : rend vrai si elle est traitée (envoyée ou refusée), faux s'il faut reprendre. */
    private suspend fun sendPhoto(client: SupabaseClient, p: SosPhotos.Photo, now: Long): Boolean {
        val bytes = store.photoBytes(p.id) ?: run { store.setPhotoState(p.id, SosPhotos.State.REFUSED, now); return true }
        val reg = JSONObject().put("p_id", p.id).put("p_sos", p.sosId).put("p_bytes", bytes.size)
            .put("p_width", p.width).put("p_height", p.height)
        val registered = when (val r = client.rpc("sos_photo_register", reg)) {
            is SupabaseClient.GetResult.Ok -> SosPhotos.registered(r.body, null)
            is SupabaseClient.GetResult.Error -> SosPhotos.registered(null, r.code)
        }
        val path = when (registered) {
            SosPhotos.Registered.Refused -> { store.setPhotoState(p.id, SosPhotos.State.REFUSED, now); return true }
            SosPhotos.Registered.Retry -> return false
            is SosPhotos.Registered.Path -> {
                if (registered.ready) { store.setPhotoState(p.id, SosPhotos.State.SENT, now); return true }
                registered.path
            }
        }
        // Un dépôt déjà fait (reprise après une réponse perdue) est refusé par le stockage :
        // la confirmation ci-dessous tranche, le serveur vérifie que le fichier existe.
        client.uploadObject(BUCKET, path, bytes, "image/jpeg")
        return when (val r = client.rpc("sos_photo_uploaded", JSONObject().put("p_id", p.id))) {
            is SupabaseClient.GetResult.Ok -> {
                val o = runCatching { JSONObject(r.body) }.getOrNull()
                when {
                    o?.optString("state") == "ready" -> { store.setPhotoState(p.id, SosPhotos.State.SENT, now); true }
                    o?.optString("error") == "not_allowed" -> { store.setPhotoState(p.id, SosPhotos.State.REFUSED, now); true }
                    else -> false
                }
            }
            is SupabaseClient.GetResult.Error -> false
        }
    }

    /** Contacts « Appeler » relus sur le serveur (gardés pour marcher hors ligne). */
    suspend fun refreshContacts(): List<SosCall.Contact> {
        if (!supervision.isEnrolled) return store.contacts()
        val r = SupabaseClient(supervision).rpc("sos_call_contacts", JSONObject())
        val parsed = (r as? SupabaseClient.GetResult.Ok)?.let { SosCall.parse(it.body) }
        if (parsed != null) store.saveContacts(parsed)
        return parsed ?: store.contacts()
    }

    companion object {
        private val lock = Mutex()
        private const val WORK = "sos_extras_flush"
        const val BUCKET = "sos-photos"

        /** Reprise dès le retour du réseau (une seule tâche à la fois). */
        fun schedule(context: Context) {
            val req = OneTimeWorkRequestBuilder<SosExtrasWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(WORK, ExistingWorkPolicy.REPLACE, req)
        }
    }
}

class SosExtrasWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val again = runCatching { SosExtrasSender(applicationContext).flush() }.getOrDefault(true)
        // Au-delà de 24 h les messages sont abandonnés par la file elle-même (SosExtras.prune).
        return if (again && runAttemptCount < 40) Result.retry() else Result.success()
    }
}
