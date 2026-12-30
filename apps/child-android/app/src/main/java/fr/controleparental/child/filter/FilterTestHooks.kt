package fr.controleparental.child.filter

import java.net.InetAddress

/**
 * LOT 23 — Points d'accroche du TÉLÉPHONE VIRTUEL dans le filtre. SANS AUCUN EFFET dans
 * l'APK livré : ce n'est qu'une interface aux méthodes vides. La seule implémentation
 * active vit dans la variante de build « e2e » (app/src/e2e/, jamais publiée) ; dans un
 * APK livré, la classe n'existe pas et [current] reste l'implémentation vide
 * (garde-fous-apk.mjs vérifie qu'aucun APK livré ne la contient).
 *
 * Elle permet à l'essai de rendre l'amont muet, de provoquer une erreur de lecture du
 * tunnel ou de figer sa boucle, pour vérifier l'auto-réparation (docs/16).
 */
interface FilterTestHooks {
    /** Serveurs amont imposés par l'essai (null : ceux de la configuration). */
    fun upstreamOverride(): List<InetAddress>? = null

    /** Appelé avant chaque lecture du tunnel [generation] : peut lever une erreur simulée ou figer le fil. */
    fun beforeRead(generation: Int) {}

    /** L'essai chronomètre la première réponse bloquée par sa règle fictive. */
    fun onRuleBlocked(rule: String) {}

    companion object {
        private const val E2E_CLASS = "fr.controleparental.child.e2e.CrochetsFiltreEssai"

        val current: FilterTestHooks by lazy {
            runCatching { Class.forName(E2E_CLASS).getField("INSTANCE").get(null) as FilterTestHooks }
                .getOrNull() ?: object : FilterTestHooks {}
        }
    }
}
