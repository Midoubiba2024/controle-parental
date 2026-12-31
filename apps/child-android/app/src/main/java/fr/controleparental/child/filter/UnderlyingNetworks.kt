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

    /**
     * [networksChanged] : un réseau est apparu ou a disparu ; [dnsChanged] : la liste des DNS
     * a changé ; [basisLost] : plus aucun réseau validé avant et après, ou un DNS a disparu.
     */
    data class Change(val networksChanged: Boolean, val dnsChanged: Boolean, val basisLost: Boolean) {
        /** Oublier le « dernier bon serveur » et les réponses gardées. */
        val reset: Boolean get() = networksChanged || dnsChanged

        /**
         * Recommencer à mesurer une panne de l'amont. Un réseau SECONDAIRE qui va et vient
         * (données mobiles pendant que le Wi-Fi marche) ne prouve rien : remettre la mesure à
         * zéro retardait la suspension, donc le retour d'Internet pour l'enfant. Un nouveau
         * DNS qui répond remet lui-même la mesure à zéro ([UpstreamHealth.onAnswer]).
         */
        val restartsOutage: Boolean get() = reset && basisLost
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
    fun onCapabilities(id: Long, validated: Boolean): Change =
        change { nets.getOrPut(id) { Net() }.validated = validated }

    @Synchronized
    fun onLinkProperties(id: Long, dns: List<InetAddress>): Change =
        change { nets.getOrPut(id) { Net() }.dns = dns.distinct() }

    @Synchronized
    fun onLost(id: Long): Change = change { nets.remove(id) }

    private fun change(apply: () -> Unit): Change {
        val ids = nets.keys.toSet()
        val dns = dnsServers
        val validated = nets.filterValues { it.validated }.keys.toSet()
        apply()
        val after = dnsServers
        return Change(
            networksChanged = ids != nets.keys, dnsChanged = dns != after,
            basisLost = validated.none { nets[it]?.validated == true } || !after.containsAll(dns),
        )
    }

    @Synchronized fun clear() = nets.clear()
}
