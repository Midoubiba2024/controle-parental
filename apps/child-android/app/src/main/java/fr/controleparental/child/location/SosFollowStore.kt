package fr.controleparental.child.location

import android.content.Context
import android.content.SharedPreferences

/**
 * LOT 14 — Mémoire LOCALE du suivi d'un SOS, qui survit à la mort du processus
 * (et au redémarrage) :
 *  - heure murale du déclenchement de chaque SOS local : borne de repli de son
 *    âge après un redémarrage (SosFollow.localAge) ;
 *  - « Aide en route » postée, en attente que l'enfant puisse la voir ;
 *  - première réponse déjà signalée par vibration (indépendante de la lecture) ;
 *  - « Aide en route » vue par l'enfant, à confirmer au serveur (`sos_ack_shown`) ;
 *  - refus CERTAIN de l'envoi d'un SOS (4xx, SosCard.certainRefusal) : id tenté,
 *    relu par l'écran « Mes données » à son (re)démarrage (SosCard.failureAtStart).
 *
 * Seulement des identifiants de SOS et des instants : aucune position, aucun
 * contenu. Chaque entrée expire après SosDelivery.FOLLOW_MAX_MS
 * (SosFollow.persistedValid) ; tout est effacé au désappairage
 * (GeofenceManager.removeAll, appelé par le démontage). Utilisable depuis
 * plusieurs fils (SharedPreferences).
 */
class SosFollowStore(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun recordStart(sosId: String, atWallMs: Long) = put(START, sosId, atWallMs)

    fun startOf(sosId: String, nowWallMs: Long): Long? = section(START, nowWallMs)[sosId]

    /** L'écran et le service peuvent lire la même réponse simultanément. Réserver le
     * premier signal avant de vibrer, même si les réglages du téléphone le taisent. */
    fun signalHelpOnce(sosId: String, snapshot: SosDelivery.Snapshot, vibrate: () -> Unit) {
        if (SosDelivery.stage(snapshot) != SosDelivery.Stage.HELP_COMING || snapshot.ackShown) return
        synchronized(vibrationLock) {
            val now = System.currentTimeMillis()
            if (sosId in section(VIBRATED, now)) return
            put(VIBRATED, sosId, now)
        }
        vibrate()
    }

    fun markWaiting(sosId: String, atWallMs: Long) = put(WAITING, sosId, atWallMs)

    fun waiting(nowWallMs: Long): Map<String, Long> = section(WAITING, nowWallMs)

    fun hasWaiting(sosId: String): Boolean = prefs.contains(WAITING + sosId)

    fun removeWaiting(sosId: String) = remove(WAITING, sosId)

    /** Vue par l'enfant : le premier instant compte (inchangé par les suivants). */
    fun markSeen(sosId: String, atWallMs: Long) {
        if (!prefs.contains(SEEN + sosId)) put(SEEN, sosId, atWallMs)
    }

    fun seen(nowWallMs: Long): Map<String, Long> = section(SEEN, nowWallMs)

    fun hasSeen(sosId: String): Boolean = prefs.contains(SEEN + sosId)

    fun removeSeen(sosId: String) = remove(SEEN, sosId)

    /** Seul le bandeau mesuré pour ce SOS peut confirmer la lecture depuis l’application. */
    suspend fun confirmHelpBanner(
        sosId: String,
        visibleId: String?,
        readable: Boolean,
        send: suspend (String) -> Boolean,
    ): Boolean {
        if (visibleId != sosId || !readable) return false
        SosNotifier.markShown(sosId, SosDelivery.Stage.HELP_COMING)
        // En cas d’échec ou de rotation, le service reprend l’envoi même hors connexion.
        markSeen(sosId, System.currentTimeMillis())
        removeWaiting(sosId)
        val sent = runCatching { send(sosId) }.getOrDefault(false)
        if (sent) removeSeen(sosId)
        return sent
    }

    /** Refus CERTAIN de l'envoi du SOS [sosId] (écrit par LocationRepository.startSos). */
    fun recordFailure(sosId: String, atWallMs: Long) = put(FAILED, sosId, atWallMs)

    fun failures(nowWallMs: Long): Map<String, Long> = section(FAILED, nowWallMs)

    /** Le serveur connaît ce SOS (lecture réussie) : son refus mémorisé ne vaut plus. */
    fun removeFailure(sosId: String) = remove(FAILED, sosId)

    /** Nouveau SOS tenté : les refus précédents ne sont plus affichés. */
    fun clearFailures() {
        val e = prefs.edit()
        for (key in prefs.all.keys) if (key.startsWith(FAILED)) e.remove(key)
        e.apply()
    }

    /** Désappairage : rien du suivi de l'ancien enfant ne subsiste. */
    fun clear() {
        prefs.edit().clear().commit()
    }

    private fun put(prefix: String, sosId: String, atWallMs: Long) {
        prefs.edit().putLong(prefix + sosId, atWallMs).apply()
    }

    private fun remove(prefix: String, sosId: String) {
        prefs.edit().remove(prefix + sosId).apply()
    }

    /** Entrées valables de la section ; les expirées sont effacées au passage. */
    private fun section(prefix: String, nowWallMs: Long): Map<String, Long> {
        val s = SosFollow.readSection(prefs.all, prefix, nowWallMs)
        if (s.expiredKeys.isNotEmpty()) {
            val e = prefs.edit()
            for (key in s.expiredKeys) e.remove(key)
            e.apply()
        }
        return s.valid
    }

    private companion object {
        const val PREFS = "sos_follow"
        const val START = "start:"
        const val VIBRATED = "vibration:"
        val vibrationLock = Any()
        const val WAITING = "wait:"
        const val SEEN = "seen:"
        const val FAILED = "failed:"
    }
}
