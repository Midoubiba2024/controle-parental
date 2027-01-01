package fr.controleparental.child.ui.mydata

import fr.controleparental.child.R
import fr.controleparental.child.data.CallConsent
import fr.controleparental.child.data.CallConsent.Sharing
import fr.controleparental.child.ui.model.UiText
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * LOT 38 — L'accord sur les appels, dit de la même façon par l'écran d'accord, l'interrupteur de
 * « Réglages » et « Mes données ». PUR : calculé par [of] (CallConsentUiTest).
 */
data class CallConsentUi(
    /** Position de l'interrupteur : le choix de l'enfant, même si rien ne part encore. */
    val on: Boolean = false,
    val state: State = State.OFF,
    /** Les parents attendent sa réponse. */
    val asked: Boolean = false,
    /** Début du partage, ou arrêt par un parent (epoch ms). */
    val dateMs: Long? = null,
    /** Réponse qu'il vient de donner sur l'écran d'accord ; null : aucune depuis son ouverture. */
    val answered: Boolean? = null,
    /** Android ne montre plus sa fenêtre d'autorisation (deux refus). */
    val permissionBlocked: Boolean = false,
) {
    enum class State(val text: Int) {
        OFF(R.string.calls_state_off),
        STOPPED(R.string.calls_state_stopped),
        AGE(R.string.calls_state_age),
        NEW_TEXTS(R.string.calls_state_new_texts),
        TERMS(R.string.calls_state_terms),
        TOO_MANY(R.string.calls_state_too_many),
        UPDATE(R.string.calls_state_update),
        WAITING(R.string.calls_state_waiting),
        NO_PERMISSION(R.string.calls_state_no_permission),
        SHARED(R.string.calls_state_shared),
    }

    /**
     * Réponse prise en compte : l'écran la confirme au lieu de reposer la question. Un refus
     * l'est toujours ; un accord que le serveur n'a pas gardé repose la question, avec la raison.
     */
    val done: Boolean get() = answered == false || answered == true && on

    /** Faux tant qu'un parent n'a pas accepté les nouveaux textes : le serveur refuserait l'accord. */
    val canAccept: Boolean get() = state != State.TERMS

    fun stateText(zone: ZoneId): UiText = UiText.Res(
        if (answered == false) R.string.calls_refused else state.text,
        dateMs?.let {
            val local = Instant.ofEpochMilli(it).atZone(zone)
            listOf(local.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG)), UiText.TimeOfDay(local.hour * 60 + local.minute))
        }.orEmpty(),
    )

    companion object {
        /** [permission] : autorisation d'Android accordée. */
        fun of(consent: CallConsent?, permission: Boolean): CallConsentUi {
            val server = consent?.server
            val on = consent?.chosen == true
            val waiting = consent?.waiting?.isNotEmpty() == true
            val state = when {
                on && waiting -> State.WAITING
                on && !permission -> State.NO_PERMISSION
                on -> State.SHARED
                server?.termsOk == false -> State.TERMS
                waiting -> State.OFF
                consent?.problem == "rate_limited" -> State.TOO_MANY
                consent?.problem == "update_required" -> State.UPDATE
                server?.sharing == Sharing.AGE -> State.AGE
                server?.sharing == Sharing.TERMS -> State.NEW_TEXTS
                server?.stoppedAt != null -> State.STOPPED
                else -> State.OFF
            }
            val date = when (state) {
                State.SHARED -> server?.since
                State.STOPPED -> server?.stoppedAt
                else -> null
            }
            return CallConsentUi(on, state, asked = consent?.request != null, dateMs = date?.let(ComplianceTexts::epochMs))
        }
    }
}
