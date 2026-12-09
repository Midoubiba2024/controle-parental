package fr.controleparental.child.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import fr.controleparental.child.data.SupervisionStore

/**
 * LOT 21 (défaut S19.1) — l'heure ou le fuseau du téléphone vient de changer : le décalage
 * est mesuré TOUT DE SUITE (ClockRebase), même si l'appli ne tournait pas, avant qu'un
 * redémarrage ne le rende impossible à mesurer. Aucune collecte ici : seulement la
 * mémorisation du décalage qui servira à borner l'usage re-daté par Android.
 * Diffusions système protégées, exemptées des limites d'Android 8 (aucune autorisation).
 */
class ClockChangeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED ->
                runCatching { SupervisionStore(context.applicationContext).rebaseClock() }
        }
    }
}
