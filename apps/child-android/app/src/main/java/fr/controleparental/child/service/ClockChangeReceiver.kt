package fr.controleparental.child.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import fr.controleparental.child.data.SupervisionStore

/**
 * LOT 21 (défaut S19.1) — l'heure ou le fuseau du téléphone vient de changer : le décalage
 * est mesuré TOUT DE SUITE (ClockRebase), même si l'appli ne tournait pas, avant qu'un
 * redémarrage ne le rende impossible à mesurer. À l'extinction (ACTION_SHUTDOWN, reçu par
 * le service de supervision qui l'enregistre lui-même), dernier constat et démarrage « clos
 * proprement » : au démarrage suivant, pas besoin de supposer le pire.
 * Aucune collecte ici : seulement la mesure du décalage qui borne l'usage re-daté par
 * Android. Diffusions système protégées ; aucune autorisation.
 */
class ClockChangeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val store = runCatching { SupervisionStore(context.applicationContext) }.getOrNull() ?: return
        when (intent.action) {
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> runCatching { store.rebaseClock() }
            Intent.ACTION_SHUTDOWN -> runCatching { store.closeClock() }
        }
    }

    companion object {
        /** Extinction : non livrée aux récepteurs du manifeste, donc enregistrée par le service. */
        fun registerShutdown(context: Context): BroadcastReceiver? = runCatching {
            ClockChangeReceiver().also {
                // Diffusion SYSTÈME : livrée même à un récepteur non exporté.
                ContextCompat.registerReceiver(context, it, IntentFilter(Intent.ACTION_SHUTDOWN), ContextCompat.RECEIVER_NOT_EXPORTED)
            }
        }.getOrNull()
    }
}
