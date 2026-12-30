package fr.controleparental.child.e2e

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import fr.controleparental.child.filter.FilterTestHooks
import fr.controleparental.child.filter.LocalDnsVpnService
import java.net.Inet4Address
import java.net.InetAddress

/**
 * LOT 23 — Ordres du téléphone virtuel au filtre (VARIANTE « e2e » SEULEMENT). Réservé au
 * shell d'adb : il faut la permission DUMP pour l'appeler (manifeste src/e2e/).
 *
 *   adb shell am broadcast -n <appli>/fr.controleparental.child.e2e.RecepteurEssaiFiltre --es ordre <ordre>
 *
 * Ordres : amont-muet, amont-normal, erreur-lecture (--ei nombre N), gel-lecture,
 * resoudre (--es nom <domaine> : résolution DEPUIS NOTRE APPLI, qui est hors du tunnel),
 * etat, remise-a-zero. Réponse dans « data » du résultat de la diffusion.
 */
class RecepteurEssaiFiltre : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val crochets = FilterTestHooks.current as? CrochetsFiltreEssai
        if (crochets == null) {
            resultData = "ECHEC crochets d'essai absents"
            return
        }
        val ordre = intent.getStringExtra("ordre").orEmpty()
        Log.i(TAG, "ordre d'essai : $ordre")
        resultData = when (ordre) {
            "amont-muet" -> { crochets.amontMuet = true; "OK amont muet" }
            "amont-normal" -> { crochets.amontMuet = false; "OK amont normal" }
            "erreur-lecture" -> intent.getIntExtra("nombre", 3).let { crochets.erreursDeLecture(it); "OK $it erreur(s) de lecture à venir" }
            "gel-lecture" -> { crochets.figerLecture(); "OK prochaine lecture figée" }
            "remise-a-zero" -> { crochets.remettreAZero(); "OK" }
            "suivre-retour" -> {
                crochets.mesure?.fermer()
                crochets.mesure = MesureRetour(context.applicationContext, requireNotNull(intent.getStringExtra("nom")))
                "OK"
            }
            "mesure-retour" -> crochets.mesure?.etat() ?: "ECHEC mesure absente"
            "etat" -> etat()
            "resoudre" -> { resoudre(intent.getStringExtra("nom").orEmpty()); return }
            else -> "ECHEC ordre inconnu : $ordre"
        }
    }

    private fun etat(): String {
        val veille = SystemClock.elapsedRealtime() - LocalDnsVpnService.lastMonitorTickAt
        return "OK phase=${LocalDnsVpnService.phase} enService=${LocalDnsVpnService.isRunning} veille=${veille}ms"
    }

    /** Résolution par NOTRE appli (hors du tunnel) : la supervision ne dépend pas du filtre. */
    private fun resoudre(nom: String) {
        val attente = goAsync()
        Thread {
            val r = runCatching { InetAddress.getAllByName(nom).firstOrNull { it is Inet4Address } }
            attente.resultData = r.fold(
                { a -> if (a != null) "RESOLU ${a.hostAddress}" else "ECHEC aucune adresse IPv4" },
                { e -> "ECHEC ${e.javaClass.simpleName}: ${e.message}" },
            )
            Log.i(TAG, "résolution par l'appli : ${attente.resultData}")
            attente.finish()
        }.start()
    }

    private companion object { const val TAG = "FiltreDnsEssai" }
}
