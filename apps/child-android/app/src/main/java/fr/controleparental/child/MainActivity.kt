package fr.controleparental.child

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.ChildThemeColors
import androidx.activity.result.contract.ActivityResultContracts
import android.app.PendingIntent
import android.content.Context
import android.os.SystemClock
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.FgsPolicy
import fr.controleparental.child.service.LegacyAppGuard
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.service.Unenrollment
import fr.controleparental.child.ui.MyDataScreen
import fr.controleparental.child.ui.PairingScreen
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    companion object {
        private const val ACTION_MESSAGES = "fr.controleparental.child.OUVRIR_MESSAGES"
        private const val ACTION_CORAN = "fr.controleparental.child.OUVRIR_CORAN"
        const val ACTION_PROTECTIONS = "fr.controleparental.child.OUVRIR_PROTECTIONS"

        /** Ouvre l'application sur l'onglet « Coran » (bouton de l'écran de pause). */
        fun coranIntent(context: Context): Intent = Intent(context, MainActivity::class.java).setAction(ACTION_CORAN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        /** Ouvre l'application sur l'onglet « Messages », sans empiler un second écran. */
        fun openMessages(context: Context): PendingIntent = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).setAction(ACTION_MESSAGES)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    /** Notifications autorisées (app + canal « supervision ») — relu à chaque reprise. */
    private var notificationsAllowed by mutableStateOf(true)

    /** Ancienne application (fr.controleparental.child) encore installée en même temps. */
    private var legacyAppInstalled by mutableStateOf(false)

    /** Change à chaque retour au premier plan : l'écran « mes données » relit ses états. */
    private var resumeTick by mutableIntStateOf(0)

    /** Notification d'un message touchée : instant de l'appui (0 : aucun) ; l'onglet « Messages » s'ouvre. */
    private var messagesAskedAt by mutableLongStateOf(0L)
    private var protectionsAskedAt by mutableLongStateOf(0L)
    private var coranAskedAt by mutableLongStateOf(0L)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_MESSAGES) messagesAskedAt = SystemClock.elapsedRealtime()
        if (intent.action == ACTION_PROTECTIONS) protectionsAskedAt = SystemClock.elapsedRealtime()
        if (intent.action == ACTION_CORAN) coranAskedAt = SystemClock.elapsedRealtime()
    }

    override fun onResume() {
        super.onResume()
        notificationsAllowed = SupervisionService.notificationsAllowed(this)
        legacyAppInstalled = LegacyAppGuard.isLegacyInstalled(this)
        resumeTick++
        // LOT 13d (S5) — relance du service à CHAQUE retour au premier plan, si
        // enrôlé : l'app est à l'écran, Android accorde alors le type `location`
        // (position « pendant l'utilisation »), que le service garde ensuite app
        // fermée. Indispensable après un redémarrage, une mise à jour ou une relance
        // automatique, où le service a démarré sans accès à la position. Sans
        // inconvénient si le service tourne déjà (le type est simplement mis à jour).
        // Lecture en mémoire (sans déchiffrement), chargée par onCreate.
        if (SupervisionStore.current.value != null) SupervisionService.start(this, FgsPolicy.Origin.APP)
    }

    private val requestNotif = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { /* l'état de supervision reste actif même si la notif est refusée */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        // LOT 16 — écran de démarrage (logo), puis le thème normal.
        installSplashScreen()
        super.onCreate(savedInstanceState)
        // Bord à bord (imposé par Android 15) : l'interface gère les barres système.
        enableEdgeToEdge()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            requestNotif.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        // Écran recréé (rotation) : l'onglet affiché est déjà gardé, la demande ne compte qu'une fois.
        if (savedInstanceState == null && intent?.action == ACTION_MESSAGES) messagesAskedAt = SystemClock.elapsedRealtime()
        if (savedInstanceState == null && intent?.action == ACTION_PROTECTIONS) protectionsAskedAt = SystemClock.elapsedRealtime()
        if (savedInstanceState == null && intent?.action == ACTION_CORAN) coranAskedAt = SystemClock.elapsedRealtime()

        legacyAppInstalled = LegacyAppGuard.isLegacyInstalled(this)
        val store = SupervisionStore(this)
        if (store.isEnrolled) {
            // Vérifier que le parent n'a pas retiré l'appareil entre-temps
            // (docs/14-APPAIRAGE.md §5 : détection au démarrage).
            // Forcée au premier lancement seulement ; une recréation (rotation) reste
            // soumise au plafond d'une vérification par minute.
            val force = savedInstanceState == null
            lifecycleScope.launch { SupabaseClient(store).verifyDeviceActive(force = force) }
        } else {
            // Filet LOT 12b : rejouer un démontage interrompu (processus tué).
            Unenrollment.resumeIfPending(this)
        }

        setContent {
            ChildTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    // Enrôlement courant : alimenté par l'enregistrement lui-même
                    // (appairage réussi, désenrôlement), donc juste même après une
                    // rotation pendant « Association… ».
                    val current by SupervisionStore.current.collectAsState()
                    val unenrolled by SupervisionStore.unenrolled.collectAsState()
                    val enrollment = remember(current) { if (current != null) store.load() else null }
                    LaunchedEffect(current) {
                        // (Re)démarre la notification de supervision dès qu'on est enrôlé.
                        if (current != null) SupervisionService.start(this@MainActivity, FgsPolicy.Origin.APP)
                    }
                    if (enrollment != null) {
                        MyDataScreen(
                            enrollment = enrollment,
                            resumeTick = resumeTick,
                            messagesAskedAt = messagesAskedAt,
                            protectionsAskedAt = protectionsAskedAt,
                            coranAskedAt = coranAskedAt,
                            topBanner = {
                                if (legacyAppInstalled) LegacyAppBanner { openLegacyUninstall() }
                                // Transparence (LOT 12b) : sans notification, la supervision
                                // ne se voit plus — collecte et analyse sont suspendues (seul
                                // l'état des permissions est signalé au parent) ; on explique
                                // pourquoi et comment la rétablir.
                                if (!notificationsAllowed) NotificationsOffBanner { openNotificationSettings() }
                            },
                        )
                    } else {
                        PairingScreen(
                            store = store,
                            notice = unenrolled,
                            legacyBlocked = legacyAppInstalled,
                            topBanner = if (legacyAppInstalled) {
                                { LegacyAppBanner { openLegacyUninstall() } }
                            } else {
                                null
                            },
                        )
                    }
                }
            }
        }
    }

    private fun openLegacyUninstall() {
        runCatching { startActivity(LegacyAppGuard.detailsIntent()) }
    }

    private fun openNotificationSettings() {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        runCatching { startActivity(intent) }
            .onFailure {
                runCatching {
                    startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)),
                    )
                }
            }
    }
}

/** Bandeau : ancienne application fr.controleparental.child encore installée (bascule). */
@Composable
private fun LegacyAppBanner(onUninstall: () -> Unit) {
    val c = ChildThemeColors.current
    Card(
        modifier = Modifier.readableWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = c.warningBg, contentColor = c.warningInk),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(
                stringResource(R.string.legacy_app_banner_title),
                style = MaterialTheme.typography.titleMedium,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.legacy_app_banner_body),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(10.dp))
            Button(onClick = onUninstall, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(R.string.legacy_app_banner_button), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

/** Bandeau : notifications refusées ou canal de supervision coupé (couleurs « attention »). */
@Composable
internal fun NotificationsOffBanner(onOpenSettings: () -> Unit) {
    val c = ChildThemeColors.current
    Card(
        modifier = Modifier.readableWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = c.warningBg, contentColor = c.warningInk),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(
                stringResource(R.string.notifications_off_banner),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(8.dp))
            Button(onClick = onOpenSettings, modifier = Modifier.heightIn(min = 48.dp).testTag("notifications-retablir")) {
                Text(stringResource(R.string.notifications_off_button), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
