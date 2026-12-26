package fr.controleparental.child.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import fr.controleparental.child.BuildConfig
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.Granularity
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * LOT 3 — Récupération de position via FusedLocationProviderClient, ou par les fournisseurs du
 * système sur un appareil sans services Google (certaines tablettes).
 *
 * On privilégie des relevés PONCTUELS (getCurrentLocation one-shot) plutôt qu'un
 * flux continu : plus économe en batterie, plus résistant à Doze, et surtout plus
 * respectueux de la minimisation (on ne capte une position que quand c'est utile —
 * check-in, SOS, cadence périodique pilotée par le parent).
 *
 * Aucune localisation occulte : la notification de supervision persistante (K1)
 * est toujours affichée, et l'écran « mes données » explique quand/comment la
 * position est partagée.
 */
class LocationClient(private val context: Context) {

    private val fused = LocationServices.getFusedLocationProviderClient(context)
    private val platform = context.getSystemService(LocationManager::class.java)

    fun hasAnyLocationPermission(): Boolean =
        hasFine() || ContextCompat.checkSelfPermission(
            context, Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED

    fun hasFine(): Boolean = ContextCompat.checkSelfPermission(
        context, Manifest.permission.ACCESS_FINE_LOCATION,
    ) == PackageManager.PERMISSION_GRANTED

    fun hasBackground(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true
        return ContextCompat.checkSelfPermission(
            context, Manifest.permission.ACCESS_BACKGROUND_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Un relevé ponctuel. [highAccuracy] = GPS précis (plus de batterie) sinon
     * compromis batterie/précision. Retourne null si permission absente, timeout,
     * erreur, ou si aucun relevé n'est FRAIS pour la demande. S'exécute hors du
     * thread principal.
     *
     * LOT 17b : le relevé rendu (y compris le repli sur la dernière position connue
     * du système) est capté au plus 30 s avant la demande, en temps monotone, avec un
     * horodatage cohérent (FixPolicy.pick) — jamais une position périmée d'un autre lieu.
     */
    @SuppressLint("MissingPermission")  // garde-fou runtime : hasAnyLocationPermission()
    suspend fun currentFix(highAccuracy: Boolean): Location? = withContext(Dispatchers.IO) {
        if (!hasAnyLocationPermission()) return@withContext null
        val requestedAtNs = SystemClock.elapsedRealtimeNanos()
        fun now() = SystemClock.elapsedRealtimeNanos()
        var live = acquire(highAccuracy, maxAgeMs = FixPolicy.REQUEST_TOLERANCE_NS / 1_000_000L)
        var retried = false
        if (live != null && !FixPolicy.usable(live.fix(), platformFixes(), requestedAtNs, now())) {
            // Relevé périmé ou ré-horodaté (souvent tiré du cache) : une seule nouvelle
            // acquisition, sans cache, avant de conclure.
            retried = true
            live = acquire(highAccuracy, maxAgeMs = 0L)
        }
        val platform = platformFixes()
        val cached = if (live != null && FixPolicy.usable(live.fix(), platform, requestedAtNs, now())) null
        else runCatching { Tasks.await(fused.lastLocation) }.getOrNull()
        val pick = FixPolicy.pick(live?.fix(), cached?.fix(), platform, requestedAtNs, now())
        var chosen = when (pick) {
            FixPolicy.Pick.LIVE -> live
            FixPolicy.Pick.CACHE -> cached
            FixPolicy.Pick.NONE -> null
        }
        // Un relevé GPS frais du système qui contredit le relevé retenu le remplace
        // (position précise autorisée seulement).
        val gps = if (hasFine()) platformLast(LocationManager.GPS_PROVIDER) else null
        val replaced = chosen != null && FixPolicy.gpsContradicts(chosen.fix(), gps?.fix(), requestedAtNs, now())
        if (replaced) chosen = gps
        trace(highAccuracy, requestedAtNs, live, cached, platform.size, retried, pick, replaced)
        chosen
    }

    @SuppressLint("MissingPermission")  // garde-fou runtime : hasAnyLocationPermission()
    private fun acquire(highAccuracy: Boolean, maxAgeMs: Long): Location? {
        val priority = if (highAccuracy) Priority.PRIORITY_HIGH_ACCURACY
        else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val req = CurrentLocationRequest.Builder()
            .setPriority(priority)
            .setGranularity(Granularity.GRANULARITY_PERMISSION_LEVEL)
            .setMaxUpdateAgeMillis(maxAgeMs)       // cache récent admis (0 : nouvelle acquisition)
            .setDurationMillis(20_000L)            // borne le temps d'acquisition
            .build()
        val cts = CancellationTokenSource()
        return try {
            Tasks.await(fused.getCurrentLocation(req, cts.token))
        } catch (_: ExecutionException) {
            // Refus immédiat (un délai dépassé rend null, sans exception) : services Google absents
            // ou désactivés, comme sur certaines tablettes. Le système sait aussi se situer.
            cts.cancel()
            acquireFromSystem(highAccuracy)
        } catch (_: Exception) {
            cts.cancel()
            null
        }
    }

    /** Relevé ponctuel par les fournisseurs du système, l'un après l'autre ([FixPolicy.systemProviders]). */
    @SuppressLint("MissingPermission")  // garde-fou runtime : hasAnyLocationPermission()
    private fun acquireFromSystem(highAccuracy: Boolean): Location? {
        val manager = platform ?: return null
        val usable = runCatching { manager.getProviders(true) }.getOrDefault(emptyList()).toSet()
        return FixPolicy.systemProviders(highAccuracy, hasFine(), usable).firstNotNullOfOrNull { provider ->
            val cancel = android.os.CancellationSignal()
            val fix = CompletableFuture<Location?>()
            runCatching {
                LocationManagerCompat.getCurrentLocation(manager, provider, cancel, Runnable::run) { fix.complete(it) }
                fix.get(SYSTEM_WAIT_S, TimeUnit.SECONDS)
            }.onFailure { cancel.cancel() }.getOrNull()
        }
    }

    /** Dernières positions connues des fournisseurs du système (GPS, réseau), pour juger la provenance. */
    private fun platformFixes(): List<FixPolicy.Fix> =
        listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).mapNotNull { platformLast(it)?.fix() }

    @SuppressLint("MissingPermission")  // garde-fou runtime : hasAnyLocationPermission()
    private fun platformLast(provider: String): Location? = runCatching {
        if (!hasAnyLocationPermission()) return@runCatching null
        platform?.getLastKnownLocation(provider)
    }.getOrNull()

    private fun Location.fix() = FixPolicy.Fix(
        elapsedNs = elapsedRealtimeNanos, latitude = latitude, longitude = longitude,
        accuracyM = if (hasAccuracy()) accuracy.toDouble() else 0.0,
    )

    /**
     * Trace de diagnostic, versions d'essai SEULEMENT (debug / e2e, jamais la version
     * livrée) : origine, âge, précision et décision — JAMAIS les coordonnées.
     */
    private fun trace(
        highAccuracy: Boolean, requestedAtNs: Long, live: Location?, cached: Location?,
        platformCount: Int, retried: Boolean, pick: FixPolicy.Pick, replaced: Boolean,
    ) {
        if (!BuildConfig.DEBUG) return
        val now = SystemClock.elapsedRealtimeNanos()
        fun d(l: Location?): String = if (l == null) "aucun" else
            "fournisseur=${l.provider} age_depuis_demande_ms=${(requestedAtNs - l.elapsedRealtimeNanos) / 1_000_000L} " +
                "age_ms=${(now - l.elapsedRealtimeNanos) / 1_000_000L} precision_m=${if (l.hasAccuracy()) l.accuracy.toInt() else -1}"
        Log.i(
            TRACE_TAG,
            "releve precision_elevee=$highAccuracy direct[${d(live)}] cache[${d(cached)}] systeme=$platformCount " +
                "nouvelle_acquisition=$retried retenu=$pick remplace_par_gps=$replaced",
        )
    }

    private companion object {
        const val TRACE_TAG = "CP-Position"
        const val SYSTEM_WAIT_S = 20L
    }

    /** Relevé d'un SOS : position et instant de relevé à transmettre. */
    class SosFix(val location: Location, val capturedAtMs: Long)

    /**
     * LOT 17b — Position d'un SOS : relevé frais (currentFix) ; sinon repli HONNÊTE sur
     * la dernière position d'un fournisseur du système (GPS puis réseau), datée de son
     * VRAI instant de relevé, seulement si captée après l'appairage [enrolledAt]
     * (FixPolicy.sosChoice). Réservé au SOS déclenché par l'enfant.
     */
    suspend fun sosFix(enrolledAt: Long): SosFix? = withContext(Dispatchers.IO) {
        val fresh = currentFix(highAccuracy = true)
        val gps = if (hasFine()) platformLast(LocationManager.GPS_PROVIDER) else null
        val network = platformLast(LocationManager.NETWORK_PROVIDER)
        val choice = FixPolicy.sosChoice(
            freshAvailable = fresh != null, gps = gps?.fix(), network = network?.fix(),
            nowElapsedNs = SystemClock.elapsedRealtimeNanos(), nowWallMs = System.currentTimeMillis(), enrolledAt = enrolledAt,
        )
        if (BuildConfig.DEBUG) Log.i(TRACE_TAG, "sos retenu=${choice.pick}")
        when (choice.pick) {
            FixPolicy.SosPick.FRESH -> fresh?.let { SosFix(it, it.time.takeIf { t -> t > 0 } ?: System.currentTimeMillis()) }
            FixPolicy.SosPick.SYSTEM_GPS -> gps?.let { SosFix(it, choice.capturedAtMs ?: return@withContext null) }
            FixPolicy.SosPick.SYSTEM_NETWORK -> network?.let { SosFix(it, choice.capturedAtMs ?: return@withContext null) }
            FixPolicy.SosPick.NONE -> null
        }
    }
}
