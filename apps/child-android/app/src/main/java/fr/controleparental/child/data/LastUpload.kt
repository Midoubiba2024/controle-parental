package fr.controleparental.child.data

import android.content.Context

/**
 * LOT 16 — Heure du dernier relevé envoyé AVEC SUCCÈS (collecte périodique complète :
 * MetricsWorker), pour « Dernier envoi : il y a … » dans l'onglet « Partagé ».
 * Rattachée à l'appairage (device_id) : jamais l'heure d'un autre appairage. Simple
 * horodatage local, jamais envoyé.
 */
object LastUpload {
    private const val PREFS = "last_upload"
    private const val KEY_DEVICE = "device_id"
    private const val KEY_AT = "at_ms"

    fun record(context: Context, deviceId: String, atMs: Long = System.currentTimeMillis()) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_DEVICE, deviceId)
            .putLong(KEY_AT, atMs)
            .apply()
    }

    /** Heure (epoch ms) du dernier relevé réussi de CET appairage, ou null. */
    fun read(context: Context, deviceId: String): Long? {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (p.getString(KEY_DEVICE, null) != deviceId) return null
        return p.getLong(KEY_AT, 0L).takeIf { it > 0L }
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
    }
}
