package fr.controleparental.child.filter

import java.net.InetAddress

/**
 * LOT 23 — Réseaux d'ORIGINE (Wi-Fi, données mobiles ; jamais un VPN), tenus à jour
 * par un NetworkCallback d'Android. PUR (testé en JVM : UnderlyingNetworksTest) :
 * le service lui passe les rappels, il dit ce qui a changé.
 *
 * Avant le LOT 23, les DNS du réseau n'étaient relus que toutes les 30 s : un passage
 * Wi-Fi ↔ données mobiles laissait le filtre interroger, jusqu'à 30 s, les DNS d'un
 * réseau disparu (et garder en tête un « dernier bon serveur » injoignable).
 */
class UnderlyingNetworks {

    private class Net(var validated: Boolean = false, var dns: List<InetAddress> = emptyList())

    /** [networksChanged] : un réseau est apparu ou a disparu ; [dnsChanged] : la liste des DNS a changé. */
    data class Change(val networksChanged: Boolean, val dnsChanged: Boolean) {
        /** Oublier le « dernier bon serveur » et les réponses gardées. */
        val reset: Boolean get() = networksChanged || dnsChanged
    }

    private val nets = LinkedHashMap<Long, Net>()

    /** DNS de tous les réseaux d'origine, sans doublon, dans l'ordre d'apparition. */
    @get:Synchronized
    val dnsServers: List<InetAddress>
        get() = nets.values.flatMap { it.dns }.distinct()

    /** Au moins un réseau d'origine a un Internet validé par Android. */
    @get:Synchronized
    val anyValidated: Boolean
        get() = nets.values.any { it.validated }

    @get:Synchronized
    val isEmpty: Boolean
        get() = nets.isEmpty()

    @Synchronized
    fun onCapabilities(id: Long, validated: Boolean): Change {
        val before = dnsServers
        val isNew = id !in nets
        nets.getOrPut(id) { Net() }.validated = validated
        return Change(isNew, before != dnsServers)
    }

    @Synchronized
    fun onLinkProperties(id: Long, dns: List<InetAddress>): Change {
        val before = dnsServers
        val isNew = id !in nets
        nets.getOrPut(id) { Net() }.dns = dns.distinct()
        return Change(isNew, before != dnsServers)
    }

    @Synchronized
    fun onLost(id: Long): Change {
        val before = dnsServers
        val removed = nets.remove(id) != null
        return Change(removed, before != dnsServers)
    }

    @Synchronized fun clear() = nets.clear()
}
