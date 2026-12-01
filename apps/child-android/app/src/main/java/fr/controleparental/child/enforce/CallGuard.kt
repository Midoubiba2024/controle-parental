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
 * Sans verrou (le bouton d'urgence ne doit JAMAIS attendre la boucle) : état
 * atomique, et un compteur de [generation] incrémenté à chaque appui. La boucle
 * lit la génération AVANT d'évaluer ; si elle a changé entre-temps, la décision
 * calculée avant l'appui est jetée (sinon l'écran de pause repasserait par-dessus
 * le composeur).
 */
class DismissHold {
    private val startedAt = AtomicLong(0L)
    private val gen = AtomicLong(0L)

    val generation: Long get() = gen.get()

    fun start(now: Long) {
        startedAt.set(now)
        gen.incrementAndGet()
    }

    /** L'appui n'a pas eu d'effet (composeur introuvable) : la règle normale reprend. */
    fun cancel() {
        startedAt.set(0L)
        gen.incrementAndGet()
    }

    /** [foregroundSince] : instant où l'appli actuellement devant y est passée. */
    fun active(now: Long, foregroundSince: Long): Boolean {
        val s = startedAt.get()
        return s != 0L && now in s until s + HOLD_MS && foregroundSince <= s
    }

    companion object {
        const val HOLD_MS = 10_000L
    }
}
