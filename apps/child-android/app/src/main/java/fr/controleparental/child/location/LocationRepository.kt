package fr.controleparental.child.location

import android.content.Context
import android.location.Location
import android.os.SystemClock
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 3 — Accès Supabase (PostgREST) pour la localisation & la sécurité, sous la
 * session de l'appareil enfant (RLS : écrit SES lignes, lit SES zones/réglages).
 *
 * MINIMISATION : les coordonnées sont ARRONDIES à 5 décimales (~1 m) avant envoi
 * (précision bornée) ; on ne transmet ni vitesse, ni cap. La rétention est bornée
 * côté base (purge L8) selon location_settings.retention_days.
 */
class LocationRepository(private val store: SupervisionStore) {

    private val client = SupabaseClient(store)

    // LOT 14 — suivi de l'état d'un SOS : chaque requête HTTP vers la base est bornée
    // à 8 s (elles tournent aussi dans la boucle du service, qui retire l'écran de
    // blocage). Un rafraîchissement du jeton de session, s'il est nécessaire avant la
    // requête, passe par AuthClient, SANS cette borne.
    private val sosClient = SupabaseClient(store, SOS_HTTP)

    data class Settings(
        val enabled: Boolean,
        val mode: String,                 // off | on_demand | periodic
        val periodicIntervalSec: Int,
        val retentionDays: Int,
        val highAccuracy: Boolean,
        // Alertes d'entrée/sortie de zones : réglage SÉPARÉ du partage de position.
        val geofenceAlertsEnabled: Boolean = true,
    ) {
        companion object {
            /**
             * LOT 21 (docs/18 §2.5) — valeurs HORS LIGNE avant toute lecture réussie : le
             * serveur fournit toujours une ligne explicite ; sans elle, la position est
             * DÉSACTIVÉE (jamais plus permissif que le défaut protecteur du serveur).
             * Les alertes de zones restent à vrai pour une base sans la colonne (0030),
             * mais aucune zone n'est surveillée sans réglage lu (GeofencePolicy).
             */
            val DEFAULT = Settings(false, "off", 900, 30, false, true)
        }
    }

    data class Geofence(
        val id: String, val name: String, val type: String,
        val lat: Double, val lng: Double, val radiusM: Float,
        val notifyEnter: Boolean, val notifyExit: Boolean,
        /** Arrivée attendue (minutes depuis minuit) : les parents sont prévenus si elle n'est pas signalée. */
        val expectedMinute: Int? = null,
        val expectedDays: Int? = null,
    )

    /**
     * Réglage de partage de l'enfant.
     *  - lecture réussie : le réglage (DEFAULT si aucune ligne), MÉMORISÉ ;
     *  - erreur (réseau, réponse illisible) : le dernier réglage lu avec succès ;
     *  - rien de connu : null. L'appelant ÉCHOUE ALORS FERMÉ (aucune zone
     *    enregistrée) et « mes données » affiche un texte prudent.
     */
    suspend fun settings(): Settings? = fetchSettings() ?: cachedSettings()

    /** Dernier réglage lu avec succès (sans réseau), ou null. */
    fun cachedSettings(): Settings? =
        store.lastLocationSettingsJson?.let { json -> runCatching { parseSettings(JSONObject(json)) }.getOrNull() }

    private suspend fun fetchSettings(): Settings? {
        val e = store.load() ?: return null
        val deviceId = e.deviceId
        val res = client.get("location_settings",
            // select=* : tolère une base où la colonne geofence_alerts_enabled n'existe
            // pas encore (migration 0030) — elle vaut alors true, comme avant.
            "child_id=eq.${e.childId}&select=*")
        val body = (res as? SupabaseClient.GetResult.Ok)?.body ?: return null
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return null
        val row = (if (arr.length() > 0) arr.optJSONObject(0) else null) ?: JSONObject()
        // Jamais écrit après (ou pendant) un démontage : sinon hérité par l'appairage suivant.
        Unenrollment.ifStillEnrolled(deviceId) { store.lastLocationSettingsJson = row.toString() }
        return parseSettings(row)
    }

    /** Ligne location_settings → Settings ("{}" = aucune ligne → valeurs par défaut). */
    private fun parseSettings(o: JSONObject): Settings = Settings(
        enabled = o.optBoolean("enabled", Settings.DEFAULT.enabled),
        mode = o.optString("mode", Settings.DEFAULT.mode),
        periodicIntervalSec = o.optInt("periodic_interval_sec", Settings.DEFAULT.periodicIntervalSec),
        retentionDays = o.optInt("retention_days", Settings.DEFAULT.retentionDays),
        highAccuracy = o.optBoolean("high_accuracy", Settings.DEFAULT.highAccuracy),
        geofenceAlertsEnabled = o.optBoolean("geofence_alerts_enabled", Settings.DEFAULT.geofenceAlertsEnabled),
    )

    /** Zones ACTIVES de l'enfant (à (ré)enregistrer dans GeofencingClient). */
    suspend fun geofences(): List<Geofence> = geofencesOrNull() ?: emptyList()

    /** Comme [geofences], mais null en cas d'erreur (pour ne pas confondre « aucune
     *  zone » et « réseau indisponible »). */
    suspend fun geofencesOrNull(): List<Geofence>? {
        val e = store.load() ?: return null
        // select=* : tolère une base où la colonne expected_minute n'existe pas encore.
        val res = client.get("geofences", "child_id=eq.${e.childId}&enabled=is.true&select=*")
        val arr = asArray(res) ?: return null
        val out = mutableListOf<Geofence>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out += Geofence(
                id = o.optString("id"),
                name = o.optString("name"),
                type = o.optString("type", "custom"),
                lat = o.optDouble("center_lat"),
                lng = o.optDouble("center_lng"),
                radiusM = o.optDouble("radius_m", 150.0).toFloat(),
                notifyEnter = o.optBoolean("notify_enter", true),
                notifyExit = o.optBoolean("notify_exit", false),
                expectedMinute = o.optInt("expected_minute", -1).takeIf { it in 0..1439 },
                expectedDays = o.optInt("expected_days", 0).takeIf { it in 1..127 },
            )
        }
        return out
    }

    /** Insère un relevé de position (idempotent sur device_id+captured_at). */
    suspend fun insertFix(loc: Location, source: String, batteryLevel: Int?, capturedAtMs: Long = loc.time.takeIf { it > 0 } ?: System.currentTimeMillis()): Boolean {
        val e = store.load() ?: return false
        // Minimisation (LOT 12b) : jamais une position antérieure à l'appairage
        // (repli lastLocation du cache système SANS limite d'âge). Un relevé SOS est
        // aussi accepté s'il est FRAIS en temps monotone (≤ 2 min) : une horloge en
        // retard sur l'appairage ne bloque pas un SOS, mais un relevé en cache
        // d'avant l'appairage est refusé (FixPolicy, tour 6 V1).
        val ageNs = loc.elapsedRealtimeNanos.takeIf { it > 0 }?.let { SystemClock.elapsedRealtimeNanos() - it }
        if (!FixPolicy.accept(source, capturedAtMs, store.enrolledAt, ageNs)) return false
        val row = JSONObject()
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("latitude", round5(loc.latitude))
            .put("longitude", round5(loc.longitude))
            .put("accuracy_m", if (loc.hasAccuracy()) loc.accuracy else JSONObject.NULL)
            .put("source", source)
            .put("captured_at", iso(capturedAtMs))
        if (batteryLevel != null) row.put("battery_level", batteryLevel)
        return client.upsert(
            "location_fixes", JSONArray().put(row),
            onConflict = "device_id,captured_at", ignoreDuplicates = true,
        ) is SupabaseClient.Result.Ok
    }

    /**
     * Déclenche un SOS (déclenché par l'enfant → transparent). L'identifiant [id]
     * est généré SUR L'APPAREIL (ici par défaut ; l'écran le fournit pour lier un
     * échec d'envoi au SOS TENTÉ) et mémorisé avec l'instant de déclenchement (temps
     * écoulé) : seul ce SOS local pourra être diffusé en direct (T1 — une ligne
     * rouverte côté serveur ne déclenche jamais de suivi).
     */
    suspend fun startSos(context: Context, message: String?, id: String = UUID.randomUUID().toString()): Boolean {
        val e = store.load() ?: return false
        val boot = BootClock.bootCount(context)
        val startedElapsed = BootClock.elapsedMs()
        // Mémoire locale bornée du suivi : heure murale du déclenchement (borne de repli
        // de l'âge de ce SOS après un redémarrage, SosFollow.localAge) ; un nouveau SOS
        // tenté remplace le refus affiché pour le précédent.
        val follow = SosFollowStore(context)
        runCatching {
            follow.clearFailures()
            follow.recordStart(id, System.currentTimeMillis())
        }
        val row = JSONObject()
            .put("id", id)
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("status", "active")
        if (!message.isNullOrBlank()) row.put("message", message)
        // Ni une rotation d'écran ni la fin de la coroutine appelante n'interrompent
        // l'enregistrement du SOS (tour 5, U3).
        return withContext(NonCancellable) {
            // Mémorisé AVANT l'envoi : une réponse perdue ou un délai dépassé laisse
            // un SOS peut-être créé côté serveur — il doit rester diffusable.
            // L'ancien SOS local devient le « précédent » : relais tant qu'il est
            // dans sa fenêtre si celui-ci n'est jamais créé côté serveur (V2).
            val previous = Unenrollment.ifStillEnrolled(e.deviceId) {
                store.localSos.also { old ->
                    if (old != null) store.localSosPrevious = old
                    store.localSos = SupervisionStore.LocalSos(id, boot, startedElapsed, startedWallMs = System.currentTimeMillis())
                }
            }
            // Idempotent sur l'identifiant local : un rejeu (OkHttp ou manuel) ne
            // donne jamais de conflit 409.
            val res = client.upsert("sos_events", JSONArray().put(row), onConflict = "id", ignoreDuplicates = true)
            // Échec CERTAIN (refus 4xx reçu) seulement : on restaure l'ancien SOS local,
            // et le refus de CE SOS est mémorisé hors de l'écran (relu à sa réouverture,
            // même après la mort du processus ; FOLLOW_MAX_MS au plus).
            if (res is SupabaseClient.Result.Error && SosCard.certainRefusal(res.code)) {
                Unenrollment.ifStillEnrolled(e.deviceId) {
                    if (store.localSos?.id == id) store.localSos = previous
                    runCatching { follow.recordFailure(id, System.currentTimeMillis()) }
                }
            }
            res is SupabaseClient.Result.Ok
        }
    }

    /**
     * LOT 24 — Renvoie le SOS local [id] TEL QUEL (même identifiant), sans en créer un
     * nouveau : nouvel appui sur « SOS » pendant un SOS en cours (SosRepeat). Idempotent
     * (upsert « ignorer les doublons » sur l'identifiant) : sans effet si le serveur le
     * connaît déjà, et c'est la reprise de l'envoi si le premier n'est pas arrivé (hors
     * ligne). La mémoire locale du SOS (courant, précédent) n'est pas touchée. Un refus
     * CERTAIN est mémorisé comme pour startSos (le prochain appui crée un nouveau SOS).
     */
    suspend fun resendSos(context: Context, id: String): Boolean {
        val e = store.load() ?: return false
        if (store.localSos?.id != id) return false
        val row = JSONObject()
            .put("id", id)
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("status", "active")
        return withContext(NonCancellable) {
            val res = client.upsert("sos_events", JSONArray().put(row), onConflict = "id", ignoreDuplicates = true)
            if (res is SupabaseClient.Result.Error && SosCard.certainRefusal(res.code)) {
                Unenrollment.ifStillEnrolled(e.deviceId) {
                    runCatching { SosFollowStore(context).recordFailure(id, System.currentTimeMillis()) }
                }
            }
            res is SupabaseClient.Result.Ok
        }
    }

    /**
     * LOT 24 — Appui répété sur le SOS en cours [id] (RPC `sos_repress`, 0084) : compté sur
     * l'épisode ; le serveur alerte de nouveau les parents au plus une fois par 2 min.
     * Serveur sans la RPC, réseau : [SosRealert.Result.Unknown] (rien de bloqué).
     */
    suspend fun sosRepress(id: String): SosRealert.Result =
        when (val res = sosRpc("sos_repress", id)) {
            is SupabaseClient.GetResult.Ok -> SosRealert.parse(res.body)
            is SupabaseClient.GetResult.Error -> SosRealert.Result.Unknown
        }

    /**
     * LOT 14 — État VRAI de la prise en charge d'UN SOS (RPC `sos_delivery_state`,
     * qui fait aussi avancer l'envoi côté serveur). Serveur pas encore à jour
     * (RPC absente, HTTP 404) : repli sur la lecture directe de la ligne — on sait
     * alors seulement si le SOS existe, jamais qu'il a été envoyé ou vu.
     */
    suspend fun sosDeliveryState(id: String): SosDelivery.Read {
        return when (val res = sosRpc("sos_delivery_state", id)) {
            is SupabaseClient.GetResult.Ok -> SosDelivery.parse(res.body)
            is SupabaseClient.GetResult.Error ->
                if (SosDelivery.rpcMissing(res.code)) legacySosState(id) else SosDelivery.Read.Error
        }
    }

    private suspend fun legacySosState(id: String): SosDelivery.Read {
        val res = sosClient.get("sos_events", "id=eq.$id&select=status,acked_at,ended_at&limit=1")
        val body = (res as? SupabaseClient.GetResult.Ok)?.body ?: return SosDelivery.Read.Error
        val arr = try { JSONArray(body) } catch (_: Exception) { return SosDelivery.Read.Error }
        val row = arr.optJSONObject(0) ?: return SosDelivery.Read.Absent
        // can_notify absent : inconnu (ni « envoi en cours », ni « aucun appareil »).
        return SosDelivery.parse(row.toString())
    }

    /**
     * Signale au serveur que l'appli a réellement AFFICHÉ « Aide en route » à
     * l'enfant (RPC `sos_ack_shown`) — le parent le voit dans sa console.
     */
    suspend fun sosAckShown(id: String): Boolean {
        val res = sosRpc("sos_ack_shown", id)
        // Serveur pas encore à jour (RPC absente) : rien à signaler, inutile de réessayer.
        return res is SupabaseClient.GetResult.Ok ||
            (res is SupabaseClient.GetResult.Error && SosDelivery.rpcMissing(res.code))
    }

    /**
     * SEUL point d'appel des RPC du SOS (`sos_delivery_state`, `sos_ack_shown`,
     * argument `p_sos`), par le client borné. Repose uniquement sur
     * `SupabaseClient.rpc(name, args): GetResult` — même signature que celle du
     * LOT 13d : à la fusion, rien ne change ici. « Fonction absente » : préfixe de
     * statut `http_404` ([SosDelivery.rpcMissing]), quel que soit le format du code.
     */
    private suspend fun sosRpc(name: String, sosId: String): SupabaseClient.GetResult =
        sosClient.rpc(name, JSONObject().put("p_sos", sosId))

    /** L'enfant clôt son propre SOS (status → resolved). */
    suspend fun resolveSos(id: String): Boolean {
        val patch = JSONObject().put("status", "resolved").put("ended_at", iso(System.currentTimeMillis()))
        return client.patch("sos_events", "id=eq.$id", patch) is SupabaseClient.Result.Ok
    }

    /** Enregistre une transition de geofence (ENTER/EXIT/DWELL). */
    suspend fun insertGeofenceEvent(geofenceId: String?, name: String?, transition: String): Boolean {
        val e = store.load() ?: return false
        val row = JSONObject()
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("transition", transition)
            .put("occurred_at", iso(System.currentTimeMillis()))
        if (geofenceId != null) row.put("geofence_id", geofenceId)
        if (name != null) row.put("geofence_name", name)
        return client.upsert("geofence_events", JSONArray().put(row)) is SupabaseClient.Result.Ok
    }

    /** Alerte de sécurité (batterie faible) — D7. */
    suspend fun insertSafetyAlert(kind: String, batteryLevel: Int?): Boolean {
        val e = store.load() ?: return false
        val row = JSONObject()
            .put("family_id", e.familyId)
            .put("child_id", e.childId)
            .put("device_id", e.deviceId)
            .put("kind", kind)
        if (batteryLevel != null) row.put("battery_level", batteryLevel)
        return client.upsert("safety_alerts", JSONArray().put(row)) is SupabaseClient.Result.Ok
    }

    // --- Helpers ------------------------------------------------------------
    private fun asArray(res: SupabaseClient.GetResult): JSONArray? = when (res) {
        is SupabaseClient.GetResult.Ok -> try { JSONArray(res.body) } catch (_: Exception) { JSONArray() }
        is SupabaseClient.GetResult.Error -> null
    }

    private fun round5(v: Double): Double = Math.round(v * 1e5) / 1e5

    private fun iso(epochMs: Long): String = Instant.ofEpochMilli(epochMs).toString()

    private companion object {
        /**
         * Durée maximale d'UNE requête HTTP du suivi SOS vers la base (DNS, connexion,
         * envoi, réponse). Ne couvre pas le rafraîchissement du jeton (AuthClient).
         */
        const val SOS_CALL_TIMEOUT_S = 8L

        /** Dérivé du client partagé (même pool de connexions et mêmes threads). */
        val SOS_HTTP: OkHttpClient by lazy {
            Http.client.newBuilder().callTimeout(SOS_CALL_TIMEOUT_S, TimeUnit.SECONDS).build()
        }
    }
}
