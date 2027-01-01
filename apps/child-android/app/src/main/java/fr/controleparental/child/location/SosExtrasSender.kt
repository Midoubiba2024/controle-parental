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
    // Ouvert seulement au premier envoi (magasin chiffré) : afficher la carte ne touche à rien.
    private val supervision by lazy { SupervisionStore(appContext) }

    /** Envoie les messages dus. Rend vrai s'il en reste à reprendre plus tard. */
    internal suspend fun flush(client: SupabaseClient = SupabaseClient(supervision)): Boolean = lock.withLock {
        if (!supervision.isEnrolled) return@withLock false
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
        // Photo gardée EN BASE (RPC), jamais dans un stockage de fichiers : son effacement
        // (30 jours, SOS, enfant, famille) est réel et garanti par la base.
        val args = JSONObject().put("p_id", p.id).put("p_sos", p.sosId)
            .put("p_jpeg_base64", java.util.Base64.getEncoder().encodeToString(bytes))
            .put("p_width", p.width).put("p_height", p.height)
        val outcome = when (val r = client.rpc("sos_photo_upload", args)) {
            is SupabaseClient.GetResult.Ok -> SosPhotos.uploaded(r.body, null)
            is SupabaseClient.GetResult.Error -> SosPhotos.uploaded(null, r.code)
        }
        return when (outcome) {
            SosExtras.Outcome.Sent -> { store.setPhotoState(p.id, SosPhotos.State.SENT, now); true }
            SosExtras.Outcome.Refused -> { store.setPhotoState(p.id, SosPhotos.State.REFUSED, now); true }
            SosExtras.Outcome.Retry -> false
        }
    }

    /** Contacts « Appeler » et moyens d'alerte actifs, relus sur le serveur (gardés hors ligne). */
    suspend fun refreshContacts(): List<SosCall.Contact> {
        if (!supervision.isEnrolled) return store.contacts()
        val r = SupabaseClient(supervision).rpc("sos_call_contacts", JSONObject())
        val body = (r as? SupabaseClient.GetResult.Ok)?.body
        val parsed = body?.let { SosCall.parse(it) }
        if (parsed != null) store.saveContacts(parsed)
        body?.let { SosCall.channels(it) }?.let { store.saveChannels(it) }
        return parsed ?: store.contacts()
    }

    companion object {
        private val lock = Mutex()
        private const val WORK = "sos_extras_flush"

        /** Désappairage : plus aucun envoi en attente vers l'ancienne famille. */
        fun cancel(context: Context) {
            WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK)
        }

        /** Dossier PRIVÉ (cache) de la photo en cours de prise par l'appareil photo du système. */
        fun captureDir(context: Context): java.io.File = java.io.File(context.cacheDir, CAPTURE_DIR)
        const val CAPTURE_DIR = "sos-capture"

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
