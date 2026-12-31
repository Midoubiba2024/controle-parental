package fr.controleparental.child.ui

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Bundle
import android.widget.Toast
import fr.controleparental.child.R
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.filter.PrivateDnsProbe
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import fr.controleparental.child.ui.theme.ChildTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import fr.controleparental.child.Config
import fr.controleparental.child.data.SupervisionStore

/**
 * LOT 13b — Écran enfant dédié au FILTRAGE du web : état réel (actif, coupé,
 * contourné), bouton « Réactiver », derniers sites bloqués et demandes d'accès.
 * Ouvert depuis « Mes données » et depuis les notifications du filtrage.
 */
class FilterActivity : ComponentActivity() {

    /** Incrémenté à chaque arrivée par le bouton « Réactiver » d'une notification. */
    private var reactivateSignal by mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = runCatching { SupervisionStore(this) }.getOrNull()
        if (!Config.featureNetworkFilter || store == null || !store.isEnrolled) {
            finish()
            return
        }
        if (savedInstanceState == null) handle(intent)
        // Android 15 impose l'affichage bord à bord : l'écran gère lui-même les marges
        // des barres système (safeDrawingPadding dans FilterScreen).
        enableEdgeToEdge()
        setContent {
            ChildTheme {
                Surface {
                    val current by SupervisionStore.current.collectAsState()
                    // Désenrôlé pendant que l'écran est ouvert : il n'a plus lieu d'être.
                    LaunchedEffect(current) { if (current == null) finish() }
                    current?.let { enrollment ->
                        FilterScreen(
                            store = store,
                            deviceId = enrollment.deviceId,
                            reactivateSignal = reactivateSignal,
                            onBack = { finish() },
                        )
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent?) {
        if (intent?.action == ACTION_REACTIVATE) reactivateSignal++
    }

    companion object {
        const val ACTION_REACTIVATE = "fr.controleparental.child.filter.REACTIVATE"

        /** Geste explicite depuis l’un des deux écrans. Ne jamais évincer un autre VPN. */
        fun enable(context: Context, ask: (Intent) -> Unit) {
            if (LocalDnsVpnService.isActive) return
            if (PrivateDnsProbe.otherVpnActive(context, ifUnknown = true)) {
                Toast.makeText(context, R.string.filter_other_vpn_notice, Toast.LENGTH_LONG).show()
                return
            }
            val consent = runCatching { VpnService.prepare(context) }.getOrElse { return }
            if (consent != null) ask(consent) else LocalDnsVpnService.start(context)
        }

        fun intent(context: Context, action: String?): Intent =
            Intent(context, FilterActivity::class.java)
                .setAction(action)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
}
