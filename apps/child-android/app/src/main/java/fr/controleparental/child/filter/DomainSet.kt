package fr.controleparental.child.filter

/**
 * LOT 13b — Ensemble de domaines à correspondance par SUFFIXE : un domaine couvre
 * aussi tous ses sous-domaines (« exemple.fr » couvre « www.exemple.fr » et
 * « m.exemple.fr », jamais « monexemple.fr »). Pur, testé en JVM.
 *
 * La recherche coûte un accès par étiquette du nom demandé, quelle que soit la
 * taille de la liste. Les grandes listes embarquées (catégories) sont tenues en
 * empreintes ([DomainPrints]) ; les listes du parent, en clair.
 */
class DomainSet private constructor(
    private val domains: Set<String>,
    private val prints: DomainPrints = DomainPrints.EMPTY,
) {

    val size: Int get() = domains.size + prints.size
    fun isEmpty(): Boolean = size == 0

    /** Le domaine le plus précis de l'ensemble qui couvre [host], ou null. */
    fun match(host: String): String? {
        var h = host
        while (true) {
            if (h in domains || h in prints) return h
            val dot = h.indexOf('.')
            if (dot < 0) return null
            h = h.substring(dot + 1)
        }
    }

    fun matches(host: String): Boolean = match(host) != null

    companion object {
        val EMPTY = DomainSet(emptySet())
        fun of(domains: Iterable<String>): DomainSet {
            val set = HashSet<String>()
            for (d in domains) DomainRules.normalizeHost(d)?.let { set.add(it) }
            return if (set.isEmpty()) EMPTY else DomainSet(set)
        }
        fun of(vararg domains: String): DomainSet = of(domains.asIterable())
        fun of(prints: DomainPrints): DomainSet = if (prints.size == 0) EMPTY else DomainSet(emptySet(), prints)
    }
}

/**
 * Listes de domaines PAR CATÉGORIE (app.filter_category). La catégorie retenue
 * pour un hôte est celle de la correspondance la plus précise.
 */
class CategoryLists(lists: Map<String, DomainSet>) {

    private val lists: Map<String, DomainSet> = lists.filterValues { !it.isEmpty() }

    /** Catégories qui ont au moins un domaine. Une catégorie absente NE BLOQUE RIEN. */
    val populated: Set<String> get() = lists.keys

    fun categoryOf(host: String): String? {
        var best: String? = null
        var bestLen = -1
        for ((category, set) in lists) {
            val m = set.match(host) ?: continue
            if (m.length > bestLen) { best = category; bestLen = m.length }
        }
        return best
    }
}

/**
 * FORMAT DE LISTE en clair (listes-sites/base/, tenues à la main). Fichier
 * texte UTF-8, un domaine par ligne :
 *
 *     # commentaire (ligne entière ou fin de ligne)
 *     exemple.com
 *     0.0.0.0 autre-exemple.net      ← format « hosts » accepté (l'adresse est ignorée)
 *     *.exemple.org                  ← l'étoile de tête est ignorée (les sous-domaines
 *                                      sont toujours couverts)
 *
 * Les lignes illisibles sont ignorées, jamais fatales. Un fichier par catégorie,
 * nommé d'après la catégorie (ex. « adult.txt »).
 */
object DomainListParser {
    private val HOSTS_PREFIXES = setOf("0.0.0.0", "127.0.0.1", "::", "::1")

    fun parse(text: String): DomainSet = DomainSet.of(domains(text.lineSequence()).asIterable())

    fun domains(lines: Sequence<String>): Sequence<String> = lines.mapNotNull { raw ->
        val line = raw.substringBefore('#').trim()
        if (line.isEmpty()) return@mapNotNull null
        val parts = line.split(' ', '\t').filter { it.isNotEmpty() }
        val candidate = when {
            parts.size == 1 -> parts[0]
            parts.size == 2 && parts[0] in HOSTS_PREFIXES -> parts[1]
            else -> return@mapNotNull null
        }
        DomainRules.normalizeHost(candidate)
    }
}

/** Normalisation des noms d'hôte et des règles saisies par le parent. Pur. */
object DomainRules {

    /**
     * Nom d'hôte nu : minuscules, sans point final ni « *. » de tête. Null si ce
     * n'est pas un nom d'hôte plausible (caractère interdit, pas de point,
     * étiquette vide ou trop longue).
     */
    fun normalizeHost(input: String): String? {
        var h = input.trim().lowercase()
        if (h.startsWith("*.")) h = h.substring(2)
        h = h.trimEnd('.')
        if (h.isEmpty() || h.length > 253 || !h.contains('.')) return null
        for (label in h.split('.')) {
            if (label.isEmpty() || label.length > 63) return null
            for (c in label) if (!(c in 'a'..'z' || c in '0'..'9' || c == '-' || c == '_')) return null
        }
        return h
    }

    /**
     * Règle de liste blanche/noire : comme [normalizeHost], et un « www. » de tête
     * est retiré — une règle saisie « www.exemple.fr » couvre TOUT le site
     * (exemple.fr, m.exemple.fr…), ce que le parent attend.
     */
    fun normalizeRule(input: String): String? {
        val h = normalizeHost(input) ?: return null
        val bare = h.removePrefix("www.")
        return if (bare.contains('.')) bare else h
    }
}

/**
 * « Domaine principal » d'un nom d'hôte (le site, sans ses sous-domaines) :
 * « video.cdn.exemple.fr » → « exemple.fr ». Sert à regrouper les sites bloqués
 * et à formuler une demande d'accès qui couvre tout le site.
 *
 * APPROXIMATION assumée : la liste officielle des suffixes publics n'est pas
 * embarquée ; on reconnaît les suffixes à deux niveaux les plus courants
 * (co.uk, com.br, gouv.fr…). Un suffixe inconnu donne un regroupement un cran
 * trop large ou trop étroit, jamais une erreur.
 *
 * Les adresses techniques de YouTube ([DomainLists.SITE_ALIASES] : googlevideo.com,
 * ytimg.com, youtubei.googleapis.com…) donnent « youtube.com » : c'est ce que
 * l'enfant a voulu ouvrir et ce que le parent peut autoriser.
 */
object SiteName {
    private val SECOND_LEVEL = setOf("co", "com", "net", "org", "gov", "gouv", "edu", "ac", "or", "ne", "go", "asso")

    fun of(host: String): String {
        val h = host.trim().lowercase().trimEnd('.')
        if (DomainLists.SITE_ALIASES.matches(h)) return DomainLists.YOUTUBE_SITE
        val labels = h.split('.').filter { it.isNotEmpty() }
        if (labels.size <= 2) return labels.joinToString(".")
        val tld = labels[labels.size - 1]
        val sld = labels[labels.size - 2]
        val keep = if (tld.length == 2 && sld in SECOND_LEVEL) 3 else 2
        return labels.takeLast(keep).joinToString(".")
    }
}
