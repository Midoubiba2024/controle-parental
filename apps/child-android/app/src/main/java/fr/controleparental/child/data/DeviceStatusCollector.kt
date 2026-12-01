package fr.controleparental.child.data

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.service.FgsPolicy
import fr.controleparental.child.service.SupervisionService

/**
 * État de l'appareil : batterie & stockage (veille v2 — V17) + état des PERMISSIONS
 * clés (LOT 8b : signalement transparent du retrait d'une autorisation). Métadonnées
 * uniquement — jamais de contenu.
 */
class DeviceStatusCollector(private val context: Context) {

    data class StatusRow(
        val batteryLevel: Int?,     // 0..100
        val isCharging: Boolean?,
        val storageTotalBytes: Long?,
        val storageFreeBytes: Long?,
        // État des protections (true=accordée, false=révoquée). Remonté pour que le
        // parent voie, en toute transparence, qu'une protection est désactivée.
        val permUsageAccess: Boolean?,
        val permOverlay: Boolean?,
        val permNotifications: Boolean?,
        val permLocation: Boolean?,
        // LOT 13d — « administrateur de l'appareil » actif (verrouillage à distance).
        val permDeviceAdmin: Boolean? = null,
        // LOT 13d — app exemptée de l'optimisation de batterie (relance fiable).
        val batteryUnrestricted: Boolean? = null,
        // LOT 13d — état du service de supervision (FgsPolicy.State.wire).
        val supervisionState: String? = null,
        // LOT 13d — l'app est RÉELLEMENT propriétaire de l'appareil (mode Renforcé) :
        // le parent voit si le statut a été rendu ou n'a jamais été obtenu.
        val isDeviceOwner: Boolean? = null,
    ) {
        fun protections() = StatusRows.Protections(
            usageAccess = permUsageAccess,
            overlay = permOverlay,
            notifications = permNotifications,
            location = permLocation,
            deviceAdmin = permDeviceAdmin,
            batteryUnrestricted = batteryUnrestricted,
            supervisionState = supervisionState,
            isDeviceOwner = isDeviceOwner,
        )
    }

    /** L'app est-elle exemptée de l'optimisation de batterie ? */
    fun batteryUnrestricted(): Boolean? = runCatching {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
            .isIgnoringBatteryOptimizations(context.packageName)
    }.getOrNull()

    /**
     * État du service de supervision : « active » si la notification est au premier
     * plan dans ce processus, sinon la raison d'arrêt mémorisée (ou « stopped »).
     */
    fun supervisionState(): String {
        if (SupervisionService.foregroundActive) return FgsPolicy.State.ACTIVE.wire
        val stored = runCatching { FgsPolicy.State.fromWire(SupervisionStore(context).supervisionStopState) }.getOrNull()
        return (stored?.takeIf { it != FgsPolicy.State.ACTIVE } ?: FgsPolicy.State.STOPPED).wire
    }

    /** État des protections SEUL (ligne réduite) : ni batterie ni stockage ne sont lus. */
    fun collectProtections(): StatusRows.Protections {
        val enforcer = runCatching { ReinforcedEnforcer(context) }.getOrNull()
        return StatusRows.Protections(
            usageAccess = runCatching { UsageStatsCollector(context).hasUsageAccess() }.getOrNull(),
            overlay = runCatching { Settings.canDrawOverlays(context) }.getOrNull(),
            notifications = runCatching { NotificationManagerCompat.from(context).areNotificationsEnabled() }.getOrNull(),
            location = runCatching {
                ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
                    PackageManager.PERMISSION_GRANTED ||
                    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
                    PackageManager.PERMISSION_GRANTED
            }.getOrNull(),
            deviceAdmin = runCatching { enforcer?.canLock() }.getOrNull(),
            batteryUnrestricted = batteryUnrestricted(),
            supervisionState = runCatching { supervisionState() }.getOrNull(),
            isDeviceOwner = runCatching { enforcer?.isDeviceOwner() }.getOrNull(),
        )
    }

    fun collect(): StatusRow {
        // Batterie : lecture de l'intent sticky ACTION_BATTERY_CHANGED.
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        // Borne à 0..100 : certains OEM remontent un ratio > 1 (ou scale incohérent),
        // ce qui violerait la contrainte CHECK (battery_level 0..100) et ferait
        // échouer l'insert de façon PERMANENTE (voir MetricsWorker).
        val pct = if (level >= 0 && scale > 0) (level * 100 / scale).coerceIn(0, 100) else null
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = when (status) {
            BatteryManager.BATTERY_STATUS_CHARGING, BatteryManager.BATTERY_STATUS_FULL -> true
            BatteryManager.BATTERY_STATUS_DISCHARGING, BatteryManager.BATTERY_STATUS_NOT_CHARGING -> false
            else -> null
        }

        // Stockage interne (partition de données).
        val stat = StatFs(Environment.getDataDirectory().path)
        val total = stat.blockCountLong * stat.blockSizeLong
        val free = stat.availableBlocksLong * stat.blockSizeLong

        // État des protections (best-effort — chaque lecture est protégée).
        val p = collectProtections()

        return StatusRow(
            batteryLevel = pct,
            isCharging = charging,
            storageTotalBytes = total,
            storageFreeBytes = free,
            permUsageAccess = p.usageAccess,
            permOverlay = p.overlay,
            permNotifications = p.notifications,
            permLocation = p.location,
            permDeviceAdmin = p.deviceAdmin,
            batteryUnrestricted = p.batteryUnrestricted,
            supervisionState = p.supervisionState,
            isDeviceOwner = p.isDeviceOwner,
        )
    }
}
