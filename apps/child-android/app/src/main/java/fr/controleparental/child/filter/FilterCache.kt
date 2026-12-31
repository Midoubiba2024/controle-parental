package fr.controleparental.child.filter

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * LOT 4 — Cache CHIFFRÉ de la configuration de filtrage (politique + listes) pour
 * une application fiable même hors ligne (le filtrage reste celui de la dernière
 * synchro). Même schéma que PolicyCache (clé maître dans l'Android Keystore).
 */
class FilterCache(context: Context) {

    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "filter_cache_secure",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    /** Config de filtrage sérialisée (JSON stable produit par FilterClient). */
    var configJson: String?
        get() = prefs.getString(KEY_CONFIG, null)
        set(v) { prefs.edit().putString(KEY_CONFIG, v).apply() }

    /**
     * Derniers SITES bloqués (LOT 13b), pour l'écran de filtrage de l'enfant et sa
     * demande d'accès. Reste sur l'appareil ; effacé au désenrôlement.
     */
    var recentBlocksJson: String?
        get() = prefs.getString(KEY_RECENT, null)
        set(v) { prefs.edit().putString(KEY_RECENT, v).apply() }

    /** Dernière demande de réactivation du parent déjà AFFICHÉE (date ISO du serveur). */
    var lastReactivationHandled: String?
        get() = prefs.getString(KEY_REACTIVATION, null)
        set(v) { prefs.edit().putString(KEY_REACTIVATION, v).apply() }

    /**
     * Accusé de réception d'une demande de réactivation affichée mais pas encore
     * transmis au serveur (échec réseau) : il est retenté sans réafficher la notification.
     */
    var reactivationAckPending: String?
        get() = prefs.getString(KEY_ACK_PENDING, null)
        set(v) { prefs.edit().putString(KEY_ACK_PENDING, v).apply() }

    /**
     * Le filtrage est SUSPENDU parce que le « DNS privé » strict est réglé (le tunnel
     * rendrait sinon toute résolution impossible). Il repart quand le réglage revient
     * sur « Automatique » ou « Désactivé ».
     */
    var suspendedPrivateDns: Boolean
        get() = prefs.getBoolean(KEY_SUSPENDED, false)
        set(v) { prefs.edit().putBoolean(KEY_SUSPENDED, v).apply() }

    /**
     * Le tunnel a été COUPÉ et n'a pas encore
     * été rétabli : l'écran et la notification proposent « Réactiver ».
     */
    var revoked: Boolean
        get() = prefs.getBoolean(KEY_REVOKED, false)
        set(v) { prefs.edit().putBoolean(KEY_REVOKED, v).commit() }

    /** File des constats du filtre, effacée avec le reste à la fin de l’appairage. */
    internal val reports: String?
        get() = prefs.getString("filter_reports", null)

    // Même transaction chiffrée, deux clés distinctes. Ne jamais envoyer une
    // séquence qui n'a pas été réservée durablement pour cet appairage.
    internal fun saveReports(queue: FilterQueue) {
        check(prefs.edit().putLong("filter_seq_" + queue.device, queue.sequence)
            .putString("filter_reports", queue.toString()).commit())
    }

    internal fun loadReports(device: String): FilterQueue {
        val floor = prefs.getLong("filter_seq_" + device, 0)
        return FilterQueue(reports, device, floor)
    }

    /** Désenrôlement (LOT 12b) : rien de l'ancien enfant ne doit subsister. */
    fun clear() { prefs.edit().clear().commit() }

    private companion object {
        const val KEY_CONFIG = "filter_config_json"
        const val KEY_RECENT = "filter_recent_blocks_json"
        const val KEY_ACK_PENDING = "filter_reactivation_ack_pending"
        const val KEY_SUSPENDED = "filter_suspended_private_dns"
        const val KEY_REACTIVATION = "filter_reactivation_handled"
        const val KEY_REVOKED = "filter_revoked"
    }
}
