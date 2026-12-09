package fr.controleparental.child.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import fr.controleparental.child.BuildConfig
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.Granularity
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Tasks
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * LOT 3 — Récupération de position via FusedLocationProviderClient.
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
        val priority = if (highAccuracy) Priority.PRIORITY_HIGH_ACCURACY
        else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val req = CurrentLocationRequest.Builder()
            .setPriority(priority)
            .setGranularity(Granularity.GRANULARITY_PERMISSION_LEVEL)
            .setMaxUpdateAgeMillis(FixPolicy.REQUEST_TOLERANCE_NS / 1_000_000L)  // cache récent admis
            .setDurationMillis(20_000L)            // borne le temps d'acquisition
            .build()
        val cts = CancellationTokenSource()
        val live = try {
            Tasks.await(fused.getCurrentLocation(req, cts.token))
        } catch (_: Exception) {
            cts.cancel()
            null
        }
        val liveNs = live?.elapsedRealtimeNanos
        // Repli sur la dernière position connue : seulement si le relevé de la demande
        // manque ou est refusé, et lui aussi soumis à la borne de fraîcheur.
        val cached = if (live != null && FixPolicy.freshForRequest(liveNs ?: 0L, requestedAtNs, SystemClock.elapsedRealtimeNanos())) {
            null
        } else {
            runCatching { Tasks.await(fused.lastLocation) }.getOrNull()
        }
        val pick = FixPolicy.pick(liveNs, cached?.elapsedRealtimeNanos, requestedAtNs, SystemClock.elapsedRealtimeNanos())
        trace(highAccuracy, requestedAtNs, live, cached, pick)
        when (pick) {
            FixPolicy.Pick.LIVE -> live
            FixPolicy.Pick.CACHE -> cached
            FixPolicy.Pick.NONE -> null
        }
    }

    /**
     * Trace de diagnostic, versions d'essai SEULEMENT (debug / e2e, jamais la version
     * livrée) : origine, âge, précision et décision — JAMAIS les coordonnées.
     */
    private fun trace(highAccuracy: Boolean, requestedAtNs: Long, live: Location?, cached: Location?, pick: FixPolicy.Pick) {
        if (!BuildConfig.DEBUG) return
        val now = SystemClock.elapsedRealtimeNanos()
        fun d(l: Location?): String = if (l == null) "aucun" else
            "fournisseur=${l.provider} age_depuis_demande_ms=${(requestedAtNs - l.elapsedRealtimeNanos) / 1_000_000L} " +
                "age_ms=${(now - l.elapsedRealtimeNanos) / 1_000_000L} precision_m=${if (l.hasAccuracy()) l.accuracy.toInt() else -1}"
        Log.i(TRACE_TAG, "releve precision_elevee=$highAccuracy direct[${d(live)}] cache[${d(cached)}] retenu=$pick")
    }

    private companion object {
        const val TRACE_TAG = "CP-Position"
    }

    /** Dernière position connue (cache système), sans nouvelle acquisition. */
    @SuppressLint("MissingPermission")  // garde-fou runtime : hasAnyLocationPermission()
    suspend fun lastKnown(): Location? = withContext(Dispatchers.IO) {
        if (!hasAnyLocationPermission()) return@withContext null
        try {
            Tasks.await(fused.lastLocation)
        } catch (_: Exception) {
            null
        }
    }
}
