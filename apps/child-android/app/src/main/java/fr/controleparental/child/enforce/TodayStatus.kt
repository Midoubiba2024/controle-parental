package fr.controleparental.child.enforce

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * LOT 16 — Temps d'écran du jour tel que le MOTEUR DE RÈGLES le compte (même calcul
 * que l'écran de pause : QuotaUsage + limite du jour bonus compris), publié par
 * EnforcementManager pour l'anneau « temps restant » de l'accueil. Rien n'est publié
 * sans accès à l'usage ni écran allumé : l'accueil n'affiche alors pas d'anneau
 * plutôt qu'un chiffre inventé. Mémoire du processus seulement (jamais envoyé).
 */
object TodayStatus {

    data class App(val pkg: String, val label: String, val game: Boolean)
    data class Play(val app: App, val decision: Decision)

    // Une seule application à expliquer, jamais lancée ni transmise.
    @Volatile var selected: String? = null

    data class Snapshot(
        /** Temps compté aujourd'hui dans la limite globale (ms). */
        val usedMs: Long,
        /** Limite globale du jour, bonus « pour tout » compris (null = aucune). */
        val limitMinutes: Int?,
        /** Heure murale du calcul (epoch ms). */
        val atWallMs: Long,
        /** Début du jour local du calcul (epoch ms). */
        val dayStartMs: Long,
        /** Part de [usedMs] passée sur les autres appareils de l'enfant (limite commune). */
        val othersMs: Long = 0L,
        /** Part de [othersMs] d'avant le nouvel appairage d'aujourd'hui (appareil retiré depuis). */
        val earlierMs: Long = 0L,
        val apps: List<App> = emptyList(),
        val play: Play? = null,
        val rules: RuleSet? = null,
        /** Inventaire connu, mais ni choix explicite ni jeu par défaut. */
        val needsChoice: Boolean = false,
    )

    private val _state = MutableStateFlow<Snapshot?>(null)
    val state: StateFlow<Snapshot?> = _state.asStateFlow()

    fun publish(snapshot: Snapshot) { _state.value = snapshot }

    /** Désenrôlement : plus rien de l'ancien appairage. */
    fun clear() { selected = null; _state.value = null }
}
