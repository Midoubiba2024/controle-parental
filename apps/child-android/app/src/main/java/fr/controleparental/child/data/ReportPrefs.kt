package fr.controleparental.child.data

import android.content.Context
import fr.controleparental.child.enforce.NetworkCadence
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * LOT 17 — Mémoire LOCALE de la cadence des relevés : fréquence choisie par le
 * parent (reçue du serveur) et heure du dernier relevé envoyé. Rien de personnel
 * (deux nombres) : préférences simples, rattachées à l'appareil enrôlé — après un
 * nouvel appairage, les valeurs de l'ancien sont ignorées (défaut 15 min, aucun
 * envoi). L'heure du dernier envoi vit dans LastUpload (LOT 16, une seule source).
 * Lue par l'onglet « Partagé » (transparence : fréquence et dernier envoi).
 */
class ReportPrefs(context: Context) {

    private val appContext = context.applicationContext ?: context
    private val prefs = appContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Ce que voit l'enfant : fréquence (minutes) et dernier envoi (heure murale, ms). */
    data class Snapshot(val intervalMin: Int, val lastSentAtMs: Long?)

    fun snapshot(deviceId: String?): Snapshot {
        if (deviceId == null) return Snapshot(NetworkCadence.REPORT_DEFAULT_MINUTES, null)
        if (prefs.getString(KEY_DEVICE, null) != deviceId) {
            return Snapshot(NetworkCadence.REPORT_DEFAULT_MINUTES, LastUpload.read(appContext, deviceId))
        }
        val minutes = prefs.getInt(KEY_INTERVAL, NetworkCadence.REPORT_DEFAULT_MINUTES)
            .coerceIn(NetworkCadence.REPORT_MIN_MINUTES, NetworkCadence.REPORT_MAX_MINUTES)
        // Dernier envoi : UNE seule source (LastUpload, LOT 16), écrite par ReportRunner
        // quel que soit le chemin (service, tâche de secours, « Actualiser maintenant »).
        return Snapshot(minutes, LastUpload.read(appContext, deviceId))
    }

    fun intervalMin(deviceId: String?): Int = snapshot(deviceId).intervalMin

    fun setInterval(deviceId: String, minutes: Int) {
        val clamped = minutes.coerceIn(NetworkCadence.REPORT_MIN_MINUTES, NetworkCadence.REPORT_MAX_MINUTES)
        val current = snapshot(deviceId)
        if (prefs.getString(KEY_DEVICE, null) == deviceId && current.intervalMin == clamped) return
        edit(deviceId).putInt(KEY_INTERVAL, clamped).apply()
        publish(deviceId)
    }

    fun recordSent(deviceId: String, wallMs: Long) {
        LastUpload.record(appContext, deviceId, wallMs)
        publish(deviceId)
    }

    /** Fréquence déjà accusée au serveur (device_report_ack), null = jamais. */
    fun ackedInterval(deviceId: String?): Int? =
        if (deviceId != null && prefs.getString(KEY_DEVICE, null) == deviceId) prefs.getInt(KEY_ACKED, 0).takeIf { it > 0 } else null

    fun setAcked(deviceId: String, minutes: Int) { edit(deviceId).putInt(KEY_ACKED, minutes).apply() }

    /** Dernière ligne d'état ENVOYÉE : empreinte de son contenu et heure murale. */
    fun lastStatusRow(deviceId: String?): Pair<String?, Long> =
        if (deviceId != null && prefs.getString(KEY_DEVICE, null) == deviceId) {
            prefs.getString(KEY_STATUS_PRINT, null) to prefs.getLong(KEY_STATUS_AT, 0L)
        } else null to 0L

    fun recordStatusRow(deviceId: String, fingerprint: String, wallMs: Long) {
        edit(deviceId).putString(KEY_STATUS_PRINT, fingerprint).putLong(KEY_STATUS_AT, wallMs).apply()
    }

    /** Autre appareil enrôlé : on repart de zéro (rien de l'ancien appairage). */
    private fun edit(deviceId: String): android.content.SharedPreferences.Editor {
        val e = prefs.edit()
        if (prefs.getString(KEY_DEVICE, null) != deviceId) {
            e.clear().putString(KEY_DEVICE, deviceId)
        }
        return e
    }

    private fun publish(deviceId: String) { changes.value = snapshot(deviceId) }

    companion object {
        private const val FILE = "lot17_report_cadence"
        private const val KEY_DEVICE = "device_id"
        private const val KEY_INTERVAL = "interval_min"
        private const val KEY_ACKED = "acked_interval_min"
        private const val KEY_STATUS_PRINT = "status_fingerprint"
        private const val KEY_STATUS_AT = "status_row_at"

        private val changes = MutableStateFlow<Snapshot?>(null)
        /** Dernière valeur écrite dans ce processus (null = rien d'écrit encore). */
        val updates: StateFlow<Snapshot?> = changes.asStateFlow()
    }
}
