package fr.controleparental.child.filter

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings
import java.net.InetAddress

/**
 * LOT 13b — Relève sur le téléphone des RÉGLAGES réseau (jamais le trafic) :
 *   * le « DNS privé » (DNS sur TLS) : [facts] / [detect] ; la décision est pure
 *     ([BypassDetector], [PrivateDnsPolicy]) ;
 *   * un AUTRE VPN actif quand le nôtre ne tourne pas ([otherVpnActive]) ;
 *   * les serveurs DNS du réseau d'origine ([underlyingDnsServers]), dernier recours
 *     quand le résolveur public est injoignable (portail captif, réseau scolaire) ;
 *   * LOT 23 : un réseau d'origine a-t-il un Internet VALIDÉ par Android
 *     ([underlyingValidated]) — la veille du tunnel ne suspend le filtrage que dans ce cas.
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

    /** Un VPN tourne sur le téléphone. À n'appeler que quand NOTRE tunnel est arrêté. */
    fun otherVpnActive(context: Context, ifUnknown: Boolean = false): Boolean = runCatching {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        @Suppress("DEPRECATION")
        cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
    }.getOrDefault(ifUnknown)

    /** Serveurs DNS annoncés par les réseaux qui ne sont pas un VPN (Wi-Fi, données mobiles). */
    fun underlyingDnsServers(context: Context): List<InetAddress> = runCatching {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val out = LinkedHashSet<InetAddress>()
        @Suppress("DEPRECATION")
        for (network in cm.allNetworks) {
            val caps = cm.getNetworkCapabilities(network) ?: continue
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue
            cm.getLinkProperties(network)?.dnsServers?.let { out.addAll(it) }
        }
        out.toList()
    }.getOrDefault(emptyList())

    /** LOT 23 — Un réseau d'origine (pas un VPN) a un Internet validé par Android. */
    fun underlyingValidated(context: Context): Boolean = runCatching {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        @Suppress("DEPRECATION")
        cm.allNetworks.any { network ->
            val caps = cm.getNetworkCapabilities(network) ?: return@any false
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        }
    }.getOrDefault(false)
}
