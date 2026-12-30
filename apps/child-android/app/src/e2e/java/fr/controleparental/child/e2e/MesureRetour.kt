package fr.controleparental.child.e2e

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.SystemClock

/** S28.6, variante d'essai uniquement. Les deux instants sont pris sur le téléphone,
 * sans compter le délai de réponse d'adb ni confondre une panne DNS et un blocage. */
class MesureRetour(context: Context, private val domaine: String) : ConnectivityManager.NetworkCallback() {
    private val cm = requireNotNull(context.getSystemService(ConnectivityManager::class.java))
    private val reseaux = mutableSetOf<Network>()
    private var coupe = false
    private var retour: Long? = null
    private var duree: Long? = null

    init {
        cm.registerNetworkCallback(NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build(), this)
    }

    @Synchronized
    override fun onAvailable(network: Network) {
        reseaux.add(network)
        if (coupe && retour == null) retour = SystemClock.elapsedRealtime()
    }

    @Synchronized
    override fun onLost(network: Network) {
        if (reseaux.remove(network) && reseaux.isEmpty()) coupe = true
    }

    @Synchronized
    fun blocage(regle: String) {
        val debut = retour ?: return
        if (regle == domaine && duree == null) duree = SystemClock.elapsedRealtime() - debut
    }

    @Synchronized
    fun etat(): String {
        duree?.let { return "BLOQUE $it" }
        retour?.let { return "RETOUR ${SystemClock.elapsedRealtime() - it}" }
        return when {
            coupe -> "COUPE"
            reseaux.isEmpty() -> "ATTENTE"
            else -> "CONNECTE"
        }
    }

    fun fermer() = cm.unregisterNetworkCallback(this)
}
