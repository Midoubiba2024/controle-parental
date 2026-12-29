package fr.controleparental.child.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.location.LocationCoordinator
import fr.controleparental.child.sync.DeviceWakeClient
import fr.controleparental.child.update.AppUpdater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Au redémarrage de l'appareil OU après une mise à jour de l'app
 * (MY_PACKAGE_REPLACED — report L8a) :
 *  1. relance la supervision (notification persistante). LOT 13d : le service est
 *     de type `specialUse`, qu'Android accepte de démarrer depuis BOOT_COMPLETED
 *     et MY_PACKAGE_REPLACED sur toutes les versions (8 à 15) — l'ancien type
 *     `dataSync` était refusé au redémarrage sous Android 15. Si le démarrage est
 *     malgré tout refusé, la surveillance (SupervisionWatchdog) prévient l'enfant
 *     et le parent et retente ;
 *  2. RELANCE le filtrage web (VpnService) s'il était activé — best-effort en mode
 *     Standard ; en device owner, le VPN always-on système l'a déjà relancé ;
 *  3. RÉ-ENREGISTRE les geofences — les geofences OS ne survivent pas au reboot
 *     (LOT 3, D4). Ceci ne dépend pas du service de premier plan (GeofencingClient
 *     fonctionne indépendamment), donc reste fiable même si le FGS est différé.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) return
        // LOT 18 — mise à jour installée (automatique ou non) : notification de
        // transparence pour l'enfant ; la version est remontée au premier passage du service.
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) runCatching { AppUpdater.onPackageReplaced(context) }
        // Fail-safe : la construction de SupervisionStore (EncryptedSharedPreferences)
        // peut lever si le keyset est corrompu (changement de credential, migration
        // OEM, restauration). Dans un BroadcastReceiver lancé au boot / à chaque MAJ,
        // une exception non gardée ferait PLANTER le process (ligne rouge). On la
        // capture → on ne démarre rien plutôt que de tomber.
        val enrolled = runCatching { SupervisionStore(context).isEnrolled }.getOrDefault(false)
        if (!enrolled) {
            // Filet LOT 12b : un démontage interrompu (processus tué pendant un
            // désenrôlement) est rejoué — aucune restriction ne survit sans
            // supervision visible. Sans démontage en attente : ne fait rien.
            val appCtx = context.applicationContext
            val pendingResult = goAsync()
            CoroutineScope(Dispatchers.IO).launch {
                try {
                    runCatching { Unenrollment.resumeIfPendingNow(appCtx) }
                } finally {
                    pendingResult.finish()
                }
            }
            return
        }

        val origin = if (intent.action == Intent.ACTION_BOOT_COMPLETED) FgsPolicy.Origin.BOOT else FgsPolicy.Origin.UPDATE
        if (!SupervisionService.start(context, origin)) {
            SupervisionWatchdog.onStartRefused(context, origin)
        }
        // Filet : la tâche périodique vérifie que le service tient (et le relance).
        SupervisionWatchdog.schedule(context)
        SupervisionWatchdog.checkSoon(context)

        // Relance du filtrage de contenu (report L8a) — best-effort, ne plante jamais.
        runCatching { LocalDnsVpnService.restartIfDesired(context) }

        // Ré-enregistrement des geofences, borné dans le temps par le receiver.
        val appContext = context.applicationContext
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                LocationCoordinator(appContext).registerGeofencesAfterBoot()
                // Lot B1 — ré-enregistrement du réveil instantané au redémarrage et après mise à jour.
                runCatching { DeviceWakeClient.register(appContext) }
            } finally {
                pending.finish()
            }
        }
    }
}
