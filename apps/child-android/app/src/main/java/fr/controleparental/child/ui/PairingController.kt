package fr.controleparental.child.ui

import android.content.Context
import fr.controleparental.child.data.PairingClient
import fr.controleparental.child.data.ReportTrigger
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.FgsPolicy
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.sync.DeviceWakeClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * État de l'appairage en cours, de niveau PROCESSUS (rôle d'un ViewModel) : une
 * rotation ou une recréation de l'activité pendant « Association… » ne perd ni
 * l'appel en cours ni son résultat. Le passage à l'écran « mes données » ne
 * dépend pas de cet état : MainActivity observe SupervisionStore.current, mis à
 * jour par l'enregistrement de l'enrôlement lui-même.
 */
object PairingController {

    /** [errorSeq] change à chaque nouvelle erreur (même code répété). */
    data class State(val busy: Boolean = false, val errorCode: String? = null, val errorSeq: Int = 0)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** Lance l'appairage (ignoré si un appel est déjà en cours). */
    fun submit(context: Context, store: SupervisionStore, code: String) {
        val app = context.applicationContext ?: context
        val previous = _state.value
        if (previous.busy) return
        _state.value = State(busy = true, errorSeq = previous.errorSeq)
        scope.launch {
            val next = when (val r = PairingClient(store).complete(code)) {
                is PairingClient.Result.Ok -> {
                    // Notification de supervision dès l'enrôlement, même si l'écran a
                    // été quitté pendant l'appel (au mieux : un démarrage en arrière-
                    // plan peut être refusé ; MainActivity le relance à l'ouverture,
                    // et rien n'est collecté d'ici là — SupervisionService.foregroundActive).
                    // Origine RÉELLE (tour 3, T6) : « app » seulement si l'app est à
                    // l'écran à cet instant, sinon l'accès à la position serait déclaré
                    // effectif à tort sous Android 11 à 13.
                    SupervisionService.start(
                        app,
                        if (SupervisionService.appOnScreen(app)) FgsPolicy.Origin.APP else FgsPolicy.Origin.SYSTEM_RESTART,
                    )
                    // LOT 17 — fin de l'appairage : relevé tout de suite (jamais sans
                    // notification de supervision visible ; rien d'avant l'appairage).
                    SupervisionService.requestReport(app, ReportTrigger.Reason.PAIRED)
                    // Lot B1 — enregistrement du réveil instantané dès l'appairage terminé.
                    scope.launch(Dispatchers.IO) { runCatching { DeviceWakeClient.register(app) } }
                    State(errorSeq = previous.errorSeq)
                }
                is PairingClient.Result.Error -> State(errorCode = r.code, errorSeq = previous.errorSeq + 1)
            }
            _state.value = next
        }
    }
}
