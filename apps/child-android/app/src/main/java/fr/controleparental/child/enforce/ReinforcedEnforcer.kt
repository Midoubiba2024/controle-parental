package fr.controleparental.child.enforce

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.AdminReceiver

/**
 * LOT 2 — Application RENFORCÉE via DevicePolicyManager (fiable, non contournable),
 * disponible uniquement si l'app est DEVICE OWNER (activation par câble avec dpm)
 * ou administrateur d'appareil.
 *
 * Conformité : réservé à la supervision d'un ENFANT, VISIBLE (notification de
 * supervision persistante), réversible. Jamais de masquage furtif.
 *
 * - Blocage : setPackagesSuspended() (l'app reste visible mais ne s'ouvre pas) —
 *   plus respectueux que setApplicationHidden(). Les apps d'urgence ne sont
 *   JAMAIS suspendues (filtrées par l'appelant via la liste d'exemption).
 * - Verrouillage instantané : lockNow().
 * - Verrou des réglages système (V5) : user restrictions (date/heure, comptes,
 *   options développeur) — device owner requis.
 */
class ReinforcedEnforcer(private val context: Context) : ReinforcedProtectionPlan.Target {

    private val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val admin: ComponentName = ComponentName(context, AdminReceiver::class.java)

    fun isDeviceOwner(): Boolean = dpm.isDeviceOwnerApp(context.packageName)
    fun isAdminActive(): Boolean = dpm.isAdminActive(admin)
    fun canLock(): Boolean = isAdminActive() || isDeviceOwner()

    /** Verrouille immédiatement l'écran (commande de verrouillage visible). */
    fun lockNow(): Boolean {
        if (!canLock()) return false
        return try { dpm.lockNow(); true } catch (_: SecurityException) { false }
    }

    /**
     * Suspend [toBlock] et lève la suspension de [toUnblock]. Ne fait rien si on
     * n'est pas device owner. Les packages d'urgence doivent être exclus par
     * l'appelant (jamais suspendre le composeur / la télécom).
     */
    fun applySuspensions(toBlock: Collection<String>, toUnblock: Collection<String>) {
        if (!isDeviceOwner()) return
        runCatching {
            if (toBlock.isNotEmpty()) dpm.setPackagesSuspended(admin, toBlock.toTypedArray(), true)
            if (toUnblock.isNotEmpty()) dpm.setPackagesSuspended(admin, toUnblock.toTypedArray(), false)
        }
    }

    /**
     * Configure l'app comme VPN « always-on » du système (device owner uniquement).
     * C'est le mécanisme FIABLE de relance du filtrage après redémarrage : Android
     * redémarre lui-même un VPN always-on au boot (pas de contrainte FGS-depuis-boot).
     * `lockdown = false` IMPÉRATIF : on ne bloque JAMAIS le trafic quand le VPN est
     * absent (notre VPN est fail-open, DNS-only ; les urgences/112 et la connectivité
     * ne doivent jamais être entravés — docs/02-CONFORMITE.md). No-op hors device owner.
     */
    override fun setAlwaysOnVpn(enabled: Boolean) {
        if (!isDeviceOwner()) return
        runCatching {
            val current = dpm.getAlwaysOnVpnPackage(admin)
            if (enabled) {
                if (current == null || current == context.packageName) {
                    dpm.setAlwaysOnVpnPackage(admin, context.packageName, false)
                }
            } else if (current == context.packageName) {
                dpm.setAlwaysOnVpnPackage(admin, null, false)
            }
        }
    }

    fun applyBaseProtections(enrolled: Boolean, settingsLocked: Boolean) {
        if (!isDeviceOwner()) return
        val window = PolicyCache(context).updateSetupWindow()
        val desired = Config.featureNetworkFilter && SupervisionStore(context).filterDesired
        ReinforcedProtectionPlan.apply(this, enrolled, true, settingsLocked && window.remaining == 0L, desired)
    }

    fun releaseBaseProtections() {
        ReinforcedProtectionPlan.release(this, isDeviceOwner())
    }

    /**
     * LOT 13d — Retrait EXPLICITE du statut « propriétaire de l'appareil » et de
     * l'administrateur, quand le PARENT retire l'appareil de la famille : sans
     * cela, l'app resterait impossible à désinstaller sans réinitialisation
     * d'usine alors qu'elle ne supervise plus rien. À appeler APRÈS la levée des
     * restrictions (suspensions, verrou des réglages, VPN permanent).
     * Retourne vrai si un statut a réellement été retiré.
     */
    fun relinquishDeviceControl(): Boolean {
        if (isDeviceOwner()) {
            // API marquée obsolète (prévue pour les tests) mais fonctionnelle : c'est
            // la seule façon pour un propriétaire de l'appareil de se retirer lui-même.
            @Suppress("DEPRECATION")
            runCatching { dpm.clearDeviceOwnerApp(context.packageName) }
        }
        if (isAdminActive()) {
            runCatching { dpm.removeActiveAdmin(admin) }
        }
        return !isDeviceOwner() && !isAdminActive()
    }

    /**
     * LOT 13d (T10) — Texte des dialogues système « bloqué par l'administrateur »
     * (appli en pause, réglage verrouillé) : nos phrases au tutoiement à la place de
     * « contact your IT admin » (SupportMessagePolicy). À appeler AVANT de poser les
     * suspensions, à chaque synchro (idempotent : rien n'est réécrit s'il est déjà
     * en place). [enrolled] faux → effacés.
     */
    fun applySupportMessages(enrolled: Boolean) {
        when (SupportMessagePolicy.choose(enrolled, isDeviceOwner())) {
            SupportMessagePolicy.Texts.REINFORCED -> setSupportMessages(
                context.getText(R.string.admin_support_short),
                context.getText(R.string.admin_support_long),
            )
            SupportMessagePolicy.Texts.NONE -> clearSupportMessages()
        }
    }

    /**
     * Efface les deux messages (Android reprend son texte par défaut). Au
     * désenrôlement, AVANT tout retrait du statut : ensuite l'app n'est plus
     * administrateur et ne peut plus les effacer.
     */
    fun clearSupportMessages() = setSupportMessages(null, null)

    private fun setSupportMessages(short: CharSequence?, long: CharSequence?) {
        if (!isAdminActive()) return
        runCatching {
            if (dpm.getShortSupportMessage(admin)?.toString() != short?.toString()) dpm.setShortSupportMessage(admin, short)
        }
        runCatching {
            if (dpm.getLongSupportMessage(admin)?.toString() != long?.toString()) dpm.setLongSupportMessage(admin, long)
        }
    }

    /** Active/lève les restrictions autorisées et lève toujours les voies de secours interdites. */
    override fun setSystemSettingsLock(enabled: Boolean) {
        if (!isDeviceOwner()) return
        clearForbiddenRestrictions()
        val restrictions = ReinforcedPolicy.systemLockRestrictions(Build.VERSION.SDK_INT)
        for (r in restrictions) {
            runCatching {
                if (enabled) dpm.addUserRestriction(admin, r) else dpm.clearUserRestriction(admin, r)
            }
        }
    }

    override fun clearForbiddenRestrictions() {
        if (!isDeviceOwner()) return
        for (restriction in ReinforcedPolicy.FORBIDDEN_RESTRICTIONS) {
            runCatching { dpm.clearUserRestriction(admin, restriction) }
        }
    }

    override fun setUserControlProtection(enabled: Boolean) {
        if (!isDeviceOwner() || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        runCatching {
            dpm.setUserControlDisabledPackages(
                admin,
                ReinforcedPolicy.userControlPackages(context.packageName, enabled),
            )
        }
    }

    /**
     * Bloque ou autorise la désinstallation de l'application enfant (device owner).
     * Toujours levé au désenrôlement AVANT clearDeviceOwnerApp() (Unenrollment.kt).
     */
    override fun setUninstallProtection(enabled: Boolean) {
        if (!isDeviceOwner()) return
        runCatching { dpm.setUninstallBlocked(admin, context.packageName, enabled) }
    }

    fun isUninstallProtected(): Boolean =
        isDeviceOwner() && runCatching { dpm.isUninstallBlocked(admin, context.packageName) }.getOrDefault(false)

    fun isAlwaysOnVpnActive(): Boolean =
        isDeviceOwner() && runCatching { dpm.getAlwaysOnVpnPackage(admin) == context.packageName }.getOrDefault(false)

    fun isUserControlProtected(): Boolean =
        isDeviceOwner() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && runCatching {
            context.packageName in dpm.getUserControlDisabledPackages(admin)
        }.getOrDefault(false)

    /** État réel des protections du mode Renforcé, affiché en clair dans l'onglet Appareil. */
    data class Status(
        val isDeviceOwner: Boolean = false,
        val isAdminActive: Boolean = false,
        val uninstallProtected: Boolean = false,
        val userControlProtected: Boolean = false,
        val settingsLocked: Boolean = false,
        val alwaysOnVpn: Boolean = false,
        val suspended: Int? = null,
        val setup: Boolean = false,
    )

    fun status(cache: PolicyCache): Status {
        val owner = isDeviceOwner()
        return Status(
            isDeviceOwner = owner,
            isAdminActive = isAdminActive(),
            uninstallProtected = owner && isUninstallProtected(),
            userControlProtected = owner && isUserControlProtected(),
            settingsLocked = owner && runCatching {
                val restrictions = dpm.getUserRestrictions(admin)
                ReinforcedPolicy.systemLockRestrictions(Build.VERSION.SDK_INT).all { restrictions.getBoolean(it) }
            }.getOrDefault(false),
            setup = owner && (cache.setupWindow()?.remaining ?: 0L) > 0L,
            suspended = if (!owner) null else runCatching {
                @Suppress("DEPRECATION", "QueryPermissionsNeeded")
                context.packageManager.getInstalledApplications(0).count {
                    it.flags and android.content.pm.ApplicationInfo.FLAG_SUSPENDED != 0
                }
            }.getOrNull(),
            alwaysOnVpn = owner && isAlwaysOnVpnActive(),
        )
    }
}
