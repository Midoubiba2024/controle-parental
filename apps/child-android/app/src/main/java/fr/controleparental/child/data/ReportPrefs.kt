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
 * envoi). Lue par l'écran « Mes données » (transparence : l'enfant voit la
 * fréquence et l'heure du dernier envoi).
 */
class ReportPrefs(context: Context) {

    private val prefs = (context.applicationContext ?: context)
        .getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Ce que voit l'enfant : fréquence (minutes) et dernier envoi (heure murale, ms). */
    data class Snapshot(val intervalMin: Int, val lastSentAtMs: Long?)

    fun snapshot(deviceId: String?): Snapshot {
        if (deviceId == null || prefs.getString(KEY_DEVICE, null) != deviceId) {
            return Snapshot(NetworkCadence.REPORT_DEFAULT_MINUTES, null)
        }
        val minutes = prefs.getInt(KEY_INTERVAL, NetworkCadence.REPORT_DEFAULT_MINUTES)
            .coerceIn(NetworkCadence.REPORT_MIN_MINUTES, NetworkCadence.REPORT_MAX_MINUTES)
        val last = prefs.getLong(KEY_LAST_SENT, 0L).takeIf { it > 0L }
        return Snapshot(minutes, last)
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
        edit(deviceId).putLong(KEY_LAST_SENT, wallMs).apply()
        publish(deviceId)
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
        private const val KEY_LAST_SENT = "last_sent_at"

        private val changes = MutableStateFlow<Snapshot?>(null)
        /** Dernière valeur écrite dans ce processus (null = rien d'écrit encore). */
        val updates: StateFlow<Snapshot?> = changes.asStateFlow()
    }
}
