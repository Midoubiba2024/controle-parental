package fr.controleparental.child.service

/**
 * LOT 13d (S4) — retrait de l'administrateur de l'appareil : décisions PURES.
 *
 * Android appelle DeviceAdminReceiver.onDisabled AVANT la désactivation effective
 * (et, tant que le récepteur n'a pas fini — goAsync —, l'app est encore
 * administrateur) : lire l'état à ce moment donnerait perm_device_admin = true et
 * le parent ne serait jamais prévenu. On envoie donc `false` explicitement, sauf
 * si l'app est propriétaire de l'appareil (elle reste alors administrateur).
 * On n'utilise pas DevicePolicyManager.isRemovingAdmin (API cachée).
 *
 * Si l'envoi échoue (pas de réseau…), le retrait est mémorisé (PolicyCache) et
 * renvoyé par la surveillance (SupervisionWatchdog, passage périodique) tant
 * que l'administrateur n'est pas réactivé, puis oublié.
 */
object AdminRemovalPolicy {

    /** Valeur de perm_device_admin à envoyer depuis onDisabled ; null = valeur lue. */
    fun overrideOnDisabled(isDeviceOwner: Boolean): Boolean? = if (isDeviceOwner) null else false

    /** Faut-il garder « retrait à signaler » après la tentative d'envoi de onDisabled ? */
    fun pendingAfterDisabled(isDeviceOwner: Boolean, sent: Boolean): Boolean = !isDeviceOwner && !sent

    enum class Action {
        /** Rien à signaler (ou état illisible : on attend le prochain passage). */
        NONE,
        /** Administrateur réactivé (onEnabled l'a signalé) : on oublie le retrait. */
        CLEAR,
        /** Toujours retiré : renvoyer perm_device_admin = false, puis oublier si reçu. */
        RESEND,
    }

    /** Passage de la surveillance. [adminActiveNow] null = état illisible. */
    fun watchdogAction(pending: Boolean, adminActiveNow: Boolean?): Action = when {
        !pending || adminActiveNow == null -> Action.NONE
        adminActiveNow -> Action.CLEAR
        else -> Action.RESEND
    }
}
