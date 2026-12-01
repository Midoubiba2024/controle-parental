package fr.controleparental.child.enforce

import java.util.concurrent.atomic.AtomicLong

/**
 * LOT 13a — Garde « jamais d'écran de pause pendant un appel » (pur, testable).
 *
 * L'ancien code lisait TelephonyManager.callState, qui exige READ_PHONE_STATE
 * depuis Android 12 : l'exception était avalée et la garde ne servait à rien. On
 * lit désormais le MODE AUDIO du système (AudioManager.getMode), accessible sans
 * autorisation : sonnerie, appel téléphonique en cours, filtrage d'appel.
 *
 * MODE_IN_COMMUNICATION (appels par Internet, mais aussi discussion vocale des
 * jeux) ne suspend PAS l'écran de pause : sinon un jeu bloqué resterait jouable
 * tant que son micro est ouvert. Le 112 passe toujours par la téléphonie.
 */
object CallGuard {
    // Valeurs de android.media.AudioManager (recopiées pour rester pur JVM).
    const val MODE_RINGTONE = 1
    const val MODE_IN_CALL = 2
    const val MODE_CALL_SCREENING = 4

    // android.telephony.TelephonyManager.CALL_STATE_IDLE
    private const val CALL_STATE_IDLE = 0

    /**
     * @param audioMode AudioManager.getMode(), ou null si illisible
     * @param telephonyState TelephonyManager.callState quand il est lisible sans
     *        autorisation (avant Android 12), sinon null
     * En cas de doute (les deux illisibles), on répond « pas d'appel » : l'écran
     * d'appel et le composeur restent de toute façon exemptés par leur paquet.
     */
    fun callInProgress(audioMode: Int?, telephonyState: Int?): Boolean =
        audioMode == MODE_RINGTONE || audioMode == MODE_IN_CALL || audioMode == MODE_CALL_SCREENING ||
            (telephonyState != null && telephonyState != CALL_STATE_IDLE)
}

/**
 * Retrait IMMÉDIAT de l'écran de pause quand l'enfant appuie sur « Appel
 * d'urgence » (ou « Retour à l'accueil ») : pendant [HOLD_MS] au plus, l'écran de
 * pause ne revient pas sur l'appli qui était recouverte, le temps que le composeur
 * passe devant. Il revient aussitôt si l'enfant RETOURNE dans l'appli bloquée
 * (nouveau passage au premier plan postérieur à l'appui).
 *
 * Échec SILENCIEUX (lancement d'arrière-plan bloqué par Android sans exception) :
 * si, [SILENT_FAILURE_MS] après l'appui, l'appli recouverte est toujours devant
 * sans y être revenue, [silentFailure] le signale ; l'appelant annule l'attente et
 * réaffiche l'écran de pause avec une consigne (rien ne disparaît sans effet).
 *
 * Sans verrou (le bouton d'urgence ne doit JAMAIS attendre la boucle) : un seul
 * état immuable, publié de façon atomique.
 */
class DismissHold {
    enum class Kind { EMERGENCY, HOME }

    private class State(val startedAt: Long, val coveredPkg: String?, val kind: Kind)

    @Volatile private var state: State? = null

    fun start(now: Long, coveredPkg: String? = null, kind: Kind = Kind.EMERGENCY) {
        state = State(now, coveredPkg, kind)
    }

    /** L'appui n'a pas eu d'effet : la règle normale reprend. */
    fun cancel() {
        state = null
    }

    /** [foregroundSince] : instant où l'appli actuellement devant y est passée. */
    fun active(now: Long, foregroundSince: Long): Boolean {
        val s = state ?: return false
        return now in s.startedAt until s.startedAt + HOLD_MS && foregroundSince <= s.startedAt
    }

    /**
     * Le composeur (ou l'accueil) ne s'est visiblement pas ouvert : l'appli
     * recouverte au moment de l'appui est toujours devant, sans y être revenue,
     * [SILENT_FAILURE_MS] après l'appui (et avant la fin de l'attente). Renvoie le
     * bouton concerné, sinon null.
     */
    fun silentFailure(now: Long, foregroundPkg: String?, foregroundSince: Long): Kind? {
        val s = state ?: return null
        val covered = s.coveredPkg ?: return null
        if (foregroundPkg != covered || foregroundSince > s.startedAt) return null
        val waited = now - s.startedAt
        return s.kind.takeIf { waited >= SILENT_FAILURE_MS && waited < HOLD_MS }
    }

    /** Consigne affichée quand l'appui est resté sans effet. */
    enum class Failure {
        /** L'appareil sait appeler, mais le composeur ne s'est pas ouvert. */
        CALL_NOT_OPENED,
        /** L'appareil ne déclare pas savoir appeler (tablette). */
        CANNOT_CALL,
        /** L'écran d'accueil ne s'est pas ouvert. */
        HOME_NOT_OPENED,
    }

    companion object {
        const val HOLD_MS = 10_000L
        const val SILENT_FAILURE_MS = 3_000L

        /**
         * V1 (tour final) : « Cet appareil ne peut pas appeler » seulement si
         * l'appareil ne déclare pas savoir appeler ([canCall] faux). Sinon le
         * lancement a été bloqué (exception ou silence) : le dire tel quel et
         * donner un autre chemin vers le composeur.
         */
        fun failure(kind: Kind, canCall: Boolean): Failure = when (kind) {
            Kind.EMERGENCY -> if (canCall) Failure.CALL_NOT_OPENED else Failure.CANNOT_CALL
            Kind.HOME -> Failure.HOME_NOT_OPENED
        }
    }
}

/**
 * Génération des actions de l'enfant sur l'écran de pause (LOT 13a, source
 * UNIQUE). La boucle prend un [snapshot] AVANT d'évaluer ; chaque appui sur
 * « Appel d'urgence », « Accueil » ou « Encore X minutes » fait un [bump] ; une
 * décision dont le snapshot est périmé ([isStale]) n'est pas affichée — sinon
 * l'écran de pause repasserait par-dessus le composeur. Sûr entre fils, sans verrou.
 */
class UiGeneration {
    private val n = AtomicLong(0L)

    fun snapshot(): Long = n.get()

    fun bump() {
        n.incrementAndGet()
    }

    fun isStale(snapshot: Long): Boolean = n.get() != snapshot
}
