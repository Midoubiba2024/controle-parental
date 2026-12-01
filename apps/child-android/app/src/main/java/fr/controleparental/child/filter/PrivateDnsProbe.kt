package fr.controleparental.child.filter

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings

/**
 * LOT 13b — Relève sur le téléphone les faits qui permettent de savoir si le
 * réglage Android « DNS privé » contourne le filtre. La décision elle-même est
 * pure : [BypassDetector.evaluate]. On ne lit que des RÉGLAGES réseau.
 */
object PrivateDnsProbe {

    fun facts(context: Context): BypassDetector.Facts {
        // Le « DNS privé » n'existe qu'à partir d'Android 9.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return BypassDetector.Facts(null, false, null, null)
        var serverName: String? = null
        var vpnActive = false
        runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            @Suppress("DEPRECATION")
            for (network in cm.allNetworks) {
                val lp = cm.getLinkProperties(network) ?: continue
                if (serverName == null) serverName = lp.privateDnsServerName
                val vpn = cm.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
                if (vpn && lp.isPrivateDnsActive) vpnActive = true
            }
        }
        val resolver = context.contentResolver
        val mode = runCatching { Settings.Global.getString(resolver, "private_dns_mode") }.getOrNull()
        val host = runCatching { Settings.Global.getString(resolver, "private_dns_specifier") }.getOrNull()
        return BypassDetector.Facts(serverName, vpnActive, mode, host)
    }

    fun detect(context: Context): BypassDetector.Bypass? = BypassDetector.evaluate(facts(context))
}
