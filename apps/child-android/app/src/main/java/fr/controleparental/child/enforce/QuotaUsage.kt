package fr.controleparental.child.enforce

/**
 * LOT 13a — Ce qui COMPTE dans les limites de temps (pur, testable en JVM).
 *
 * Choix (cohérent avec « Toujours autoriser » = « exempt de tout » côté console) :
 *   * les composants exemptés (accueil système et accueil tiers par défaut,
 *     interface système, composeur, aide d'urgence, notre appli) ne comptent
 *     jamais : l'écran d'accueil n'est pas du temps d'écran. Les Réglages, eux,
 *     comptent (ils ne sont pas exemptés) ;
 *   * une appli « toujours autorisée » (règle de l'appli ou de sa catégorie) ne
 *     consomme ni la limite du jour ni celle de sa catégorie : lire sur une appli
 *     de lecture toujours autorisée ne doit pas retirer du temps de jeu ;
 *   * une appli simplement « Autoriser » échappe aux règles de sa catégorie (elle
 *     n'en consomme donc pas le quota) mais compte dans la limite du jour.
 */
object QuotaUsage {

    data class Totals(val totalMs: Long, val byCategory: Map<String, Long>)

    fun compute(
        usageByPackage: Map<String, Long>,
        categoryOf: (String) -> String?,
        rules: RuleSet,
        exempt: (String) -> Boolean,
    ): Totals = computeByScreen(usageByPackage.mapKeys { (pkg, _) -> setOf(pkg) }, categoryOf, rules, exempt)

    /**
     * Même calcul à partir du temps par ENSEMBLE d'applis à l'écran (écran partagé, fenêtres) : une
     * heure avec deux applis côte à côte est UNE heure de la limite du jour, et une heure de chaque
     * catégorie présente, jamais deux.
     */
    fun computeByScreen(
        usageByScreen: Map<Set<String>, Long>,
        categoryOf: (String) -> String?,
        rules: RuleSet,
        exempt: (String) -> Boolean,
    ): Totals {
        var total = 0L
        val byCategory = HashMap<String, Long>()
        for ((apps, ms) in usageByScreen) {
            if (ms <= 0) continue
            var counts = false
            val categories = HashSet<String>()
            for (pkg in apps) {
                if (exempt(pkg)) continue
                val category = categoryOf(pkg)
                val appRule = PolicyEngine.appRuleFor(rules, pkg)
                if (PolicyEngine.isAlwaysAllowed(appRule, PolicyEngine.categoryRuleFor(rules, category))) continue
                counts = true
                if (category != null && appRule?.action != "allow") categories += category
            }
            if (counts) total += ms
            for (category in categories) byCategory[category] = (byCategory[category] ?: 0L) + ms
        }
        return Totals(total, byCategory)
    }
}
