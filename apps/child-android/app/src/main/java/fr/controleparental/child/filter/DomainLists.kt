package fr.controleparental.child.filter

/**
 * LOT 4 / 13b — Listes de domaines embarquées (données statiques, pures).
 * Approche DNS : on ne connaît QUE des noms de domaine.
 *
 * ⚠️ Les listes de CATÉGORIES sont des EXEMPLES (quelques sites très connus par
 * catégorie), pas un blocage exhaustif ; « weapons » et « hate » sont VIDES. La
 * console le dit au parent. Elles seront remplacées par des listes maintenues
 * dans un lot suivant, au format décrit par [DomainListParser].
 */
object DomainLists {

    /**
     * INVIOLABLES — toujours résolus, AVANT même la liste noire du parent : sans
     * eux le téléphone perd Internet (sondes de connectivité, heure) ou la
     * supervision elle-même (notre serveur : une règle « bloquer supabase.co »
     * empêcherait à jamais le téléphone de recevoir la règle qui l'annule).
     */
    val INVIOLABLE: DomainSet = DomainSet.of(
        "connectivitycheck.gstatic.com", "connectivitycheck.android.com",
        "clients3.google.com", "clients4.google.com",
        "connectivitycheck.platform.hicloud.com", "connect.rom.miui.com",
        "time.android.com", "time.google.com", "pool.ntp.org",
        "supabase.co",
    )

    /**
     * ESSENTIELS — toujours résolus, même en mode « seulement les sites
     * autorisés », pour ne pas casser le système (services Google du téléphone,
     * mises à jour, notifications) ni entraver les secours en ligne. La liste
     * noire explicite du parent passe AVANT (son choix prime).
     *
     * Note : l'appel d'urgence (112) passe par le réseau TÉLÉPHONIQUE, jamais par
     * le DNS — il n'est de toute façon pas concerné par ce filtrage.
     *
     * La console en garde une copie miroir, vérifiée par un test qui lit ce
     * fichier : toute modification de cette liste doit y être reportée.
     */
    val ESSENTIAL: DomainSet = DomainSet.of(
        // Système Android / services Google du téléphone / boutique d'applications.
        // google.com lui-même est volontairement ABSENT (c'est un moteur de recherche).
        "android.com", "gstatic.com", "googleapis.com", "googleusercontent.com",
        "play.google.com", "android.clients.google.com",
        // Notifications, Firebase Cloud Messaging : hôtes publiés par Google sur
        // firebase.google.com/docs/cloud-messaging/network-configuration
        "mtalk.google.com", "mtalk4.google.com",
        "alt1-mtalk.google.com", "alt2-mtalk.google.com", "alt3-mtalk.google.com", "alt4-mtalk.google.com",
        "alt5-mtalk.google.com", "alt6-mtalk.google.com", "alt7-mtalk.google.com", "alt8-mtalk.google.com",
        "android.apis.google.com",
        "accounts.google.com", "dl.google.com", "gvt1.com", "gvt2.com",
        "clients1.google.com", "clients2.google.com", "clients5.google.com", "clients6.google.com",
        // Services d'urgence / secours en ligne (France)
        "gouv.fr", "service-public.fr", "sante.fr", "sos-medecins-france.fr",
        "supabase.com",
    )

    /**
     * HÉBERGEMENT DE CONTENU PUBLIC sous des domaines « essentiels » : n'importe qui
     * peut y publier un site, des images ou des vidéos. Exclus de l'exception
     * [ESSENTIAL] (sinon le mode « seulement les sites autorisés » les laisserait
     * ouverts) ; le parent peut les autoriser par la liste blanche.
     */
    val USER_CONTENT_HOSTING: DomainSet = DomainSet.of(
        "storage.googleapis.com", "firebasestorage.googleapis.com",
        "commondatastorage.googleapis.com", "script.googleusercontent.com",
    )

    /** Listes de catégories (exemples). Clé = valeur de app.filter_category. */
    val CATEGORIES: CategoryLists = CategoryLists(
        mapOf(
            "adult" to DomainSet.of(
                "pornhub.com", "xvideos.com", "xnxx.com", "youporn.com",
                "redtube.com", "xhamster.com", "onlyfans.com",
            ),
            "gambling" to DomainSet.of(
                "bet365.com", "pokerstars.com", "winamax.fr", "unibet.fr",
                "betclic.fr", "pmu.fr", "888casino.com",
            ),
            "violence" to DomainSet.of("liveleak.com"),
            "drugs" to DomainSet.of("leafly.com", "weedmaps.com"),
            "dating" to DomainSet.of("tinder.com", "badoo.com", "meetic.fr", "adopteunmec.com"),
            "social" to DomainSet.of(
                "facebook.com", "instagram.com", "tiktok.com", "snapchat.com", "x.com", "twitter.com",
            ),
            "piracy" to DomainSet.of("thepiratebay.org", "1337x.to", "yggtorrent.wtf"),
            "malware" to DomainSet.of("testsafebrowsing.appspot.com"),
            "ads_trackers" to DomainSet.of(
                "doubleclick.net", "googlesyndication.com", "adservice.google.com",
                "ads.yahoo.com", "scorecardresearch.com",
            ),
            // "weapons" et "hate" : AUCUNE liste pour l'instant → ne bloquent rien.
        ),
    )

    /** Toutes les valeurs de app.filter_category (migration 0015). */
    val ALL_CATEGORIES: Set<String> = setOf(
        "adult", "violence", "gambling", "drugs", "weapons", "hate",
        "dating", "social", "piracy", "malware", "ads_trackers",
    )

    /**
     * Catégories dont on ne signale pas le blocage à l'enfant (« Site bloqué —
     * demander l'accès ? ») : ce sont des adresses techniques contactées par les
     * applis, pas des sites qu'il a voulu ouvrir.
     */
    val SILENT_CATEGORIES: Set<String> = setOf("ads_trackers", "malware")

    // ---------------------------------------------------------------- Recherche sécurisée

    const val GOOGLE_SAFE = "forcesafesearch.google.com"
    const val BING_SAFE = "strict.bing.com"
    const val DUCKDUCKGO_SAFE = "safe.duckduckgo.com"
    const val BRAVE_SAFE = "forcesafe.search.brave.com"
    const val ECOSIA_SAFE = "strict-safe-search.ecosia.org"
    const val PIXABAY_SAFE = "safesearch.pixabay.com"
    const val YOUTUBE_STRICT = "restrict.youtube.com"
    const val YOUTUBE_MODERATE = "restrictmoderate.youtube.com"

    /**
     * Recherche sécurisée (C3) : hôte EXACT du moteur → hôte « sécurisé » publié
     * par le moteur lui-même (sources : docs/09 §Recherche sécurisée). Le filtre
     * répond les adresses de la cible sous le nom demandé.
     *
     * Correspondance EXACTE (jamais par suffixe) : on ne réécrit que les hôtes
     * que chaque moteur documente — réécrire « images.exemple.com » ou une cible
     * casserait le service.
     */
    val SAFE_SEARCH_REWRITE: Map<String, String> = buildMap {
        for (d in GoogleDomains.DOMAINS) { put(d, GOOGLE_SAFE); put("www.$d", GOOGLE_SAFE) }
        for (h in listOf("bing.com", "www.bing.com", "edgeservices.bing.com")) put(h, BING_SAFE)
        for (h in listOf("duckduckgo.com", "www.duckduckgo.com")) put(h, DUCKDUCKGO_SAFE)
        put("search.brave.com", BRAVE_SAFE)
        for (h in listOf("ecosia.org", "www.ecosia.org")) put(h, ECOSIA_SAFE)
        put("pixabay.com", PIXABAY_SAFE)
    }

    /**
     * YouTube restreint (C4) : hôtes EXACTS documentés par Google. Ne surtout pas
     * ajouter youtube.com (sans www), youtu.be, ytimg.com ni googleapis.com : Google
     * précise que YouTube peut alors cesser de fonctionner.
     * youtubei.googleapis.com est l'adresse qu'utilise l'APPLI YouTube.
     */
    val YOUTUBE_HOSTS: Set<String> = setOf(
        "www.youtube.com", "m.youtube.com", "youtubei.googleapis.com",
        "youtube.googleapis.com", "www.youtube-nocookie.com",
    )

    fun youtubeTarget(mode: String): String? = when (mode) {
        "strict" -> YOUTUBE_STRICT
        "moderate" -> YOUTUBE_MODERATE
        else -> null
    }

    /**
     * Cibles de réécriture : JAMAIS réécrites (aucune n'est une clé de
     * [SAFE_SEARCH_REWRITE] ni de [YOUTUBE_HOSTS]). Demandées directement, elles
     * suivent les règles ordinaires (liste noire, liste blanche) ; le résolveur, lui,
     * les résout en amont sans passer par le moteur de décision.
     */
    val REWRITE_TARGETS: Set<String> =
        SAFE_SEARCH_REWRITE.values.toSet() + setOf(YOUTUBE_STRICT, YOUTUBE_MODERATE)

    /**
     * ADRESSES ANNEXES d'un site : une règle du parent sur le site (clé) vaut aussi
     * pour ces domaines, sans lesquels le site ne fonctionne pas (ou n'est pas
     * vraiment bloqué). Volontairement minimal ; la console propose d'autoriser
     * les autres adresses annexes depuis le journal.
     */
    val COMPANIONS: Map<String, List<String>> = mapOf(
        "youtube.com" to listOf(
            "googlevideo.com", "ytimg.com", "youtu.be", "youtube-nocookie.com",
            "youtubei.googleapis.com", "youtube.googleapis.com",
        ),
    )

    /** Nom de site sous lequel [SITE_ALIASES] sont regroupés. */
    const val YOUTUBE_SITE = "youtube.com"

    /**
     * Adresses techniques de YouTube (le site et ses adresses annexes) : un hôte
     * couvert est présenté à l'enfant, et demandé au parent, sous le nom
     * [YOUTUBE_SITE] (SiteName) — pas « googleapis.com » ni « googlevideo.com ».
     */
    val SITE_ALIASES: DomainSet = DomainSet.of(listOf(YOUTUBE_SITE) + COMPANIONS.getValue(YOUTUBE_SITE))

    // ---------------------------------------------------------------- Contournements

    /**
     * Domaine « canari » : les navigateurs qui chiffrent eux-mêmes leurs
     * requêtes (Firefox) l'interrogent ; une réponse « n'existe pas » leur demande
     * de continuer à utiliser le DNS du système, donc le filtre.
     */
    const val CANARY = "use-application-dns.net"

    /**
     * Domaines spéciaux servant à DÉCOUVRIR un résolveur chiffré (RFC 9462,
     * « resolver.arpa ») : sans réponse, le client reste sur le DNS du système.
     */
    val DISCOVERY: DomainSet = DomainSet.of(CANARY, "resolver.arpa")

    /**
     * Résolveurs DNS CHIFFRÉS publics connus (DNS sur HTTPS / sur TLS). Quand le
     * filtrage est actif, leur NOM ne se résout pas : un navigateur réglé sur l'un
     * d'eux ne peut pas contourner le filtre en silence.
     *
     * Liste DOCUMENTÉE et MODIFIABLE (docs/09 §Contournements) : ajouter un
     * domaine suffit. Limites assumées : un résolveur absent de la liste, ou
     * joint directement par son adresse IP, n'est pas arrêté.
     */
    val ENCRYPTED_RESOLVERS: DomainSet = DomainSet.of(
        // Google
        "dns.google", "dns.google.com", "dns64.dns.google",
        // Cloudflare (mozilla., chrome., family., security.… sont des sous-domaines)
        "cloudflare-dns.com", "one.one.one.one", "1dot1dot1dot1.cloudflare-dns.com",
        // Quad9
        "dns.quad9.net", "dns9.quad9.net", "dns10.quad9.net", "dns11.quad9.net", "dns12.quad9.net",
        // OpenDNS / Cisco Umbrella
        "doh.opendns.com", "dns.opendns.com", "doh.familyshield.opendns.com",
        "doh.umbrella.com", "dns.umbrella.com",
        // AdGuard, NextDNS, CleanBrowsing, Control D, Mullvad
        "dns.adguard.com", "dns-family.adguard.com", "dns-unfiltered.adguard.com", "adguard-dns.com",
        "dns.nextdns.io",
        "doh.cleanbrowsing.org", "family-filter-dns.cleanbrowsing.org",
        "adult-filter-dns.cleanbrowsing.org", "security-filter-dns.cleanbrowsing.org",
        "dns.controld.com", "freedns.controld.com",
        "dns.mullvad.net", "doh.mullvad.net",
        // Autres résolveurs publics proposés par les navigateurs ou très répandus
        "dns0.eu", "doh.dns.sb", "dot.sb", "doh.libredns.gr", "dns.switch.ch",
        "dns.digitale-gesellschaft.ch", "doh.applied-privacy.net", "dns.njal.la",
        "odvr.nic.cz", "dnsforge.de", "ordns.he.net", "doh.ffmuc.net", "dot.ffmuc.net",
        "blahdns.com", "doh.li", "dns.aa.net.uk", "public.dns.iij.jp", "dns.twnic.tw",
        "dns.alidns.com", "doh.pub", "dot.pub", "doh.360.cn",
        "doh.xfinity.com", "doh.cox.net", "doh.quickline.ch", "dnsnl.alekberg.net",
        "doh-01.spectrum.com", "doh-02.spectrum.com",
    )
}
