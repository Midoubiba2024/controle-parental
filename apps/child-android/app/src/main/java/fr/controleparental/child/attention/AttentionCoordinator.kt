package fr.controleparental.child.attention

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import fr.controleparental.child.Config
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.data.UsageStatsCollector
import fr.controleparental.child.enforce.DialerIntent
import fr.controleparental.child.enforce.RingController
import fr.controleparental.child.enforce.RingPolicy
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/**
 * LOT 19 — Message des parents en plein écran (#38) et écran « Arrêter la
 * sonnerie » (#39). Décisions pures : [AttentionPolicy].
 *
 * Message Important : mis en FILE (survit à la mort du processus, 24 h, 5 au plus),
 * affiché un à la fois, le plus ancien d'abord, jusqu'à « J'ai lu ». Décision
 * PRUDENTE ([AttentionPolicy.decide]) :
 *   * écran allumé et déverrouillé, premier plan CONNU et récent, service au
 *     premier plan → superposition ([AttentionOverlay]) ;
 *   * écran ÉTEINT → notification plein écran ([AttentionActivity] par-dessus
 *     l'écran verrouillé, texte caché tant que le téléphone est verrouillé) —
 *     seulement pour un message jamais affiché : appuyer sur marche/arrêt après
 *     l'avoir vu ne rallume pas l'écran ;
 *   * sinon (écran allumé verrouillé, premier plan inconnu, supervision arrêtée) :
 *     notification prioritaire qui ouvre la carte ;
 *   * appel en cours, composeur / écran d'urgence, écran SOS, bouton 112 touché il
 *     y a moins de 2 minutes → RIEN n'est posé ; la boucle du service ([tick],
 *     chaque seconde) l'affiche quand c'est fini, et RETIRE la carte dès que la
 *     situation l'exige.
 * Son court sur le flux alarme au premier affichage (au plus un toutes les 5 min,
 * jamais pendant un appel, « Ne pas déranger » respecté, volume non modifié), sauf si le
 * parent a choisi « Sans son » (LOT 36). Le message en petit est une notification envoyée
 * par CommandExecutor ; le canal et le son se décident ici ([decideSmall]).
 *
 * Sonnerie : tant que RingController sonne, l'écran « Arrêter la sonnerie » est posé
 * en superposition si l'écran est allumé et déverrouillé (sinon c'est la notification
 * plein écran de la sonnerie qui l'ouvre), avec le compte à rebours.
 *
 * Accusés (« J'ai lu », fin de sonnerie et sa raison) : mis en file puis envoyés par
 * la RPC command_receipt, réessayés au cycle réseau suivant ([flushReceipts]) —
 * seulement si la supervision est VISIBLE (invariant (b)) : un accusé né pendant une
 * coupure est jeté. Tout est lié à l'appairage courant : un autre appairage ou le
 * désenrôlement efface file, accusés et notification ([reset]).
 */
object AttentionCoordinator {

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val flushMutex = Mutex()
    private val lock = Any()

    @Volatile private var prefsRef: SharedPreferences? = null
    @Volatile private var storeRef: SupervisionStore? = null
    /** Nombre de messages en file (-1 : inconnu, à relire). Évite toute lecture quand il n'y a rien. */
    @Volatile private var pendingCount = -1

    /** Créée et modifiée sur le fil principal ; lue ailleurs par [importantCardShown]. */
    @Volatile private var overlay: AttentionOverlay? = null
    /** Fil principal : comment chaque message a déjà été affiché (premier affichage = son). */
    private val displayed = HashMap<String, AttentionPolicy.Display>()
    /** Retenue « urgence » : 112 de la carte ou de l'écran de sonnerie, composeur ou écran d'appel vu au premier plan. */
    private val emergency = AttentionPolicy.EmergencyHold()
    /** La même après le 112 de l'appli ou de l'écran de pause, pour les MESSAGES seulement ([onDialerOpening]). */
    private val dialer = AttentionPolicy.EmergencyHold()
    /** Son court en cours : le son de notification du téléphone, ou le bip de secours. */
    private class Chime(val player: MediaPlayer? = null, val tone: ToneGenerator? = null) {
        fun release() {
            runCatching { player?.release() }
            runCatching { tone?.stopTone() }
            runCatching { tone?.release() }
        }
    }

    /** Fil principal : son court en cours, pour pouvoir le couper ([stopChime]). */
    private var chiming: Chime? = null
    /** Contexte du dernier son court, pour remettre le volume quand il se termine. */
    @Volatile private var chimeApp: Context? = null
    private val chimeVolumeLock = Any()
    /** Volume d'alarme d'avant le son court, et celui que le son a réglé ; null : rien de changé. */
    @Volatile private var chimeVolume: Pair<Int, Int>? = null
    /** Dernier son d'un message, en grand ou en petit. */
    private val chimes = AttentionPolicy.ChimeCounter()

    /** Écran plein écran au premier plan : "ring" ou l'id du message (AttentionActivity). */
    @Volatile var activityShowing: String? = null

    /**
     * Premier plan (connu ? écran d'urgence ?), fourni par le service de supervision
     * (EnforcementManager.foregroundProbe) tant qu'il tourne ; retiré à son arrêt.
     * Absent : premier plan INCONNU (jamais de superposition).
     */
    @Volatile var foregroundProbe: (() -> AttentionPolicy.ForegroundProbe)? = null

    /** Écran de pause affiché ? (service de supervision ; fil principal) Absent : non. */
    @Volatile var pauseScreenProbe: (() -> Boolean)? = null

    const val ACTIVITY_RING = "ring"
    private const val CHANNEL_IMPORTANT = "parent_messages_important"
    /** Lot B (§16.5) : notification sans bandeau (IMPORTANCE_LOW) quand notre appli ou la pause affiche SOS / 112. */
    private const val CHANNEL_IMPORTANT_SILENT = "parent_messages_important_silent"
    private const val NOTIF_ID = NotificationIds.PARENT_MESSAGE_IMPORTANT

    // --- Messages ------------------------------------------------------------------

    /** Issue de la remise d'un message Important. */
    sealed interface Delivery {
        /** Pris en charge (affiché, en attente ou en notification) : code pour le parent. */
        data class Accepted(val code: String) : Delivery
        /** Rien d'affichable (notifications coupées, ni superposition ni plein écran). */
        data object NotDisplayable : Delivery
        /** Stockage chiffré indisponible : repli sur la notification normale. */
        data object StorageUnavailable : Delivery
    }

    /**
     * À appeler avant [deliverImportant], HORS du fil principal et de tout verrou. Juste après un
     * démarrage, la boucle n'a pas encore lu l'appli au premier plan : sans cette courte attente, le
     * parent lirait « en notification » alors que la carte s'affiche en grand aussitôt après
     * (S23.1). Sans l'accès aux données d'usage, elle n'est jamais lue : aucune attente.
     */
    suspend fun awaitForeground(context: Context) {
        val app = context.applicationContext ?: context
        if (!UsageStatsCollector(app).hasUsageAccess()) return
        AttentionPolicy.awaitForeground(read = { readScreenOffMain(app) }, pause = { delay(it) })
    }

    /**
     * Nouveau message Important (commande `message`, HORS du fil principal). Mis en file,
     * affiché aussitôt si possible. Rien d'affichable : le message n'est pas gardé.
     * [sound] : choix du parent ([AttentionPolicy.soundOf]), gardé avec le message.
     */
    fun deliverImportant(context: Context, id: String, text: String, sound: Boolean? = null): Delivery {
        val app = context.applicationContext ?: context
        val now = System.currentTimeMillis()
        val firstInLine: Boolean
        synchronized(lock) {
            val prefs = prefs(app) ?: return Delivery.StorageUnavailable
            checkPairing(app, prefs)
            val json = AttentionPolicy.enqueue(prefs.getString(KEY_QUEUE, null), AttentionPolicy.Pending(id, text, now, sound), now)
            prefs.edit().putString(KEY_QUEUE, json).commit()
            val queue = AttentionPolicy.queue(json, now)
            pendingCount = queue.size
            firstInLine = queue.firstOrNull()?.id == id
        }
        val display = AttentionPolicy.decide(readScreenOffMain(app))
        val code = AttentionPolicy.messageResultCode(display)
        if (code == null) {
            remove(app, id)
            return Delivery.NotDisplayable
        }
        val decided = AttentionPolicy.largeSound(sound, display, firstInLine, canChime(app, id))
        if (decided == AttentionPolicy.Sound.ON) chimes.take(id, SystemClock.elapsedRealtime())
        main.post { tick(app) }
        return Delivery.Accepted(AttentionPolicy.withSound(code, decided))
    }

    /**
     * LOT 36 — Message en petit (HORS du fil principal) : silencieux ou non, et que dire du son
     * au parent ? [channel] : canal « avec son » des messages.
     */
    fun decideSmall(context: Context, id: String, sound: Boolean?, channel: String): AttentionPolicy.Small {
        val app = context.applicationContext ?: context
        val now = SystemClock.elapsedRealtime()
        val screen = readScreenOffMain(app)
        val small = AttentionPolicy.small(
            sound,
            mustDefer = screen.mustDefer,
            canChime = RingController.session.value == null && AttentionPolicy.chimeSpaced(chimes.lastFor(id), now),
            audible = notificationAudible(app, channel),
            emergencyUiVisible = screen.overlayWouldCoverEmergencyUi,
        )
        if (small.sound == AttentionPolicy.Sound.ON) chimes.take(id, now)
        return small
    }

    /**
     * Prépare, HORS du fil principal, le stockage chiffré (Keystore) et l'état
     * d'enrôlement, puis compte les messages en attente. Le passage de la boucle
     * ([tick]) ne fait jamais lui-même ces opérations potentiellement lentes.
     */
    fun warmUp(context: Context) {
        val app = context.applicationContext ?: context
        if (warming) return
        warming = true
        scope.launch {
            try {
                runCatching { store(app) }
                val n = runCatching { pending(app).size }.getOrNull()
                if (n != null) pendingCount = n
            } finally {
                warming = false
                main.post { tick(app) }
            }
        }
    }

    @Volatile private var warming = false

    /** Messages en attente (le plus ancien d'abord). */
    fun pending(context: Context): List<AttentionPolicy.Pending> {
        val app = context.applicationContext ?: context
        val prefs = prefs(app) ?: return emptyList()
        synchronized(lock) {
            checkPairing(app, prefs)
            return AttentionPolicy.queue(prefs.getString(KEY_QUEUE, null), System.currentTimeMillis())
        }
    }

    /** « J'ai lu » (fil principal) : retiré de la file, écrans fermés, accusé envoyé. */
    fun markRead(context: Context, id: String) {
        val app = context.applicationContext ?: context
        remove(app, id)
        if (overlay?.kind == AttentionOverlay.Kind.MESSAGE && overlay?.messageId == id) overlay?.hide()
        displayed.remove(id)
        runCatching { notificationManager(app).cancel(NOTIF_ID) }
        addReceipt(app, AttentionPolicy.Receipt(id, AttentionPolicy.EVENT_READ, null,
            SystemClock.elapsedRealtime(), BootClock.bootCount(app), System.currentTimeMillis()))
        main.post { tick(app) }     // message suivant éventuel
    }

    /** Miroir masqué : retirer aussi la commande locale, sans accusé de lecture (hors du fil principal). */
    fun forgetMessage(context: Context, id: String) {
        val app = context.applicationContext ?: context
        if (Looper.myLooper() == Looper.getMainLooper()) {
            scope.launch { forgetMessage(app, id) }
            return
        }
        val queue = pending(app)
        if (queue.none { it.id == id }) return
        remove(app, id)
        if (queue.firstOrNull()?.id == id) runCatching { notificationManager(app).cancel(NOTIF_ID) }
        main.post {
            if (overlay?.kind == AttentionOverlay.Kind.MESSAGE && overlay?.messageId == id) overlay?.hide()
            displayed.remove(id)
            tick(app)
        }
    }

    private fun remove(app: Context, id: String) {
        synchronized(lock) {
            val prefs = prefs(app) ?: return
            val now = System.currentTimeMillis()
            val json = AttentionPolicy.dequeue(prefs.getString(KEY_QUEUE, null), id, now)
            prefs.edit().putString(KEY_QUEUE, json).apply()   // appelé du fil principal : écriture différée
            pendingCount = AttentionPolicy.queue(json, now).size
        }
    }

    // --- Sonnerie --------------------------------------------------------------------

    /** La sonnerie vient de commencer : l'écran « Arrêter » est posé sans attendre la boucle. */
    fun onRingStarted(context: Context) {
        val app = context.applicationContext ?: context
        main.post { tick(app) }
    }

    /**
     * La notification de sonnerie peut-elle ouvrir l'écran « Arrêter » par-dessus
     * l'écran verrouillé ? (écran éteint, service au premier plan, rien d'urgent)
     */
    fun ringFullScreenAllowed(context: Context): Boolean =
        AttentionPolicy.ringFullScreen(readScreen(context.applicationContext ?: context))

    /** La sonnerie s'est arrêtée (n'importe quel fil) : écran retiré, raison rapportée au parent. */
    fun onRingStopped(context: Context, plan: AttentionPolicy.StopPlan) {
        val app = context.applicationContext ?: context
        val commandId = plan.commandId
        if (plan.receipt != null && commandId != null) {
            addReceipt(app, AttentionPolicy.Receipt(commandId, AttentionPolicy.EVENT_RING_END, plan.receipt,
                SystemClock.elapsedRealtime(), BootClock.bootCount(app), System.currentTimeMillis()))
        }
        if (plan.removeScreens) main.post {
            if (overlay?.kind == AttentionOverlay.Kind.RING) overlay?.hide()
            tick(app)
        }
    }

    /** L'accusé « J'ai lu » partira-t-il réellement ? (supervision visible : invariant b) */
    fun receiptWillBeSent(context: Context): Boolean =
        AttentionPolicy.receiptAllowed(SupervisionService.supervisionVisible(context.applicationContext ?: context))

    /** Un écran « Arrêter la sonnerie » est-il réellement affiché (écran maintenu allumé) ? */
    fun ringScreenVisible(): Boolean = overlay?.kind == AttentionOverlay.Kind.RING || activityShowing == ACTIVITY_RING

    // --- Passage de la boucle (fil principal, ~1 s) ------------------------------------

    fun tick(context: Context) {
        val app = context.applicationContext ?: context
        val ring = RingController.session.value
        // Chaque passage : le composeur vu au premier plan arme la retenue, même sans
        // message ni sonnerie (une sonnerie demandée juste après sera refusée).
        noteEmergency(currentProbe().emergency, callOngoing(app), SystemClock.elapsedRealtime())
        // Règle n° 3 : le son court d'un message s'arrête aussi pour un appel, le composeur ou un SOS.
        if (chiming != null && readScreen(app).mustDefer) stopChime()
        if (ring == null && pendingCount == 0 && overlay?.isShowing != true) return
        // Stockage chiffré pas encore ouvert (Keystore, lent) : préparé hors du fil
        // principal, la boucle repasse ensuite. La sonnerie, elle, n'en a pas besoin.
        if (ring == null && (prefsRef == null || pendingCount < 0)) { warmUp(app); return }
        val ov = overlay ?: AttentionOverlay(app).also { overlay = it }
        val screen = readScreen(app)

        // 1) Sonnerie : passe avant le message.
        if (ring != null) {
            if (activityShowing != ACTIVITY_RING && AttentionPolicy.ringOverlay(screen)) {
                ov.showRing(
                    AttentionPolicy.ringRemainingMs(ring.startedElapsed, SystemClock.elapsedRealtime()),
                    onStop = { RingController.stop(app, AttentionPolicy.RingStop.CHILD_BUTTON) },
                    onStopKey = { RingController.stop(app, AttentionPolicy.RingStop.CHILD_KEY) },
                    onEmergency = { openEmergency(app, locked = false) },
                )
            } else if (ov.kind == AttentionOverlay.Kind.RING) {
                ov.hide()
            }
            if (ov.kind == AttentionOverlay.Kind.MESSAGE) ov.hide()
            return
        }
        if (ov.kind == AttentionOverlay.Kind.RING) ov.hide()

        // 2) Message Important en attente.
        val head = pending(app).firstOrNull()
        if (head == null) {
            pendingCount = 0
            if (ov.kind == AttentionOverlay.Kind.MESSAGE) ov.hide()
            return
        }
        val display = AttentionPolicy.decide(screen)
        val first = head.id !in displayed
        when (display) {
            AttentionPolicy.Display.DEFER, AttentionPolicy.Display.NONE -> {
                if (ov.kind == AttentionOverlay.Kind.MESSAGE) ov.hide()
            }
            AttentionPolicy.Display.OVERLAY -> {
                if (activityShowing == head.id) return
                if (ov.showMessage(head, onRead = { markRead(app, head.id) }, onEmergency = { openEmergency(app, locked = false) })) {
                    if (first) chime(app, head)
                    displayed[head.id] = display
                    runCatching { notificationManager(app).cancel(NOTIF_ID) }
                }
            }
            AttentionPolicy.Display.FULL_SCREEN -> {
                if (ov.kind == AttentionOverlay.Kind.MESSAGE) ov.hide()
                if (first) {
                    // Jamais vu : la notification plein écran allume l'écran et ouvre la carte.
                    if (notifyMessage(app, head, fullScreen = true)) { chime(app, head); displayed[head.id] = display }
                } else if (displayed[head.id] == AttentionPolicy.Display.OVERLAY) {
                    // Déjà vu, écran verrouillé depuis : rappel discret, sans rallumer l'écran.
                    if (notifyMessage(app, head, fullScreen = false)) displayed[head.id] = AttentionPolicy.Display.PRIORITY_NOTIFICATION
                }
            }
            AttentionPolicy.Display.PRIORITY_NOTIFICATION -> {
                if (ov.kind == AttentionOverlay.Kind.MESSAGE) ov.hide()
                if (first && notifyMessage(app, head, fullScreen = false)) { chime(app, head); displayed[head.id] = display }
            }
        }
    }

    /** Le service de supervision s'arrête : plus de boucle pour surveiller la carte → retirée. */
    fun onServiceStopped() {
        foregroundProbe = null
        pauseScreenProbe = null
        main.post { overlay?.hide() }
    }

    /**
     * Désenrôlement : plus rien de cet appairage (file, accusés, notification, carte).
     * Invariant (c).
     */
    fun reset(context: Context) {
        val app = context.applicationContext ?: context
        synchronized(lock) {
            runCatching { prefs(app)?.edit()?.clear()?.commit() }
            pendingCount = 0
        }
        runCatching { notificationManager(app).cancel(NOTIF_ID) }
        main.post {
            overlay?.hide()
            displayed.clear()
            emergency.clear()
            dialer.clear()
        }
    }

    /**
     * Carte « message Important » à l'écran (superposition ou écran plein écran) ?
     * Lecture légère, de n'importe quel fil (mise à jour automatique, LOT 19b).
     */
    fun importantCardShown(): Boolean =
        AttentionPolicy.importantCardShown(overlay?.kind == AttentionOverlay.Kind.MESSAGE, activityShowing, ACTIVITY_RING)

    // --- Urgence ---------------------------------------------------------------------

    /**
     * Retenue « urgence » : armée par le bouton 112 OU par le composeur / l'écran d'appel
     * vu au premier plan, prolongée tant qu'un appel est vu (simples affectations).
     */
    private fun noteEmergency(emergencyInFront: Boolean, inCall: Boolean, now: Long) {
        emergency.see(emergencyInFront, inCall, now)
        dialer.see(emergencyInFront = false, inCall, now)
    }

    /**
     * Fil principal, juste AVANT d'ouvrir le composeur depuis l'appli ou l'écran de pause : pendant
     * 2 minutes, prolongées par un appel, les messages attendent ou arrivent sans bruit. Voir le
     * composeur au premier plan prend une à deux secondes, et demande l'accès aux données d'usage.
     * La sonnerie et la mise à jour n'en dépendent pas ([emergencyBusy]).
     */
    fun onDialerOpening() {
        dialer.press(SystemClock.elapsedRealtime())
        stopChime()
    }

    private fun currentProbe(): AttentionPolicy.ForegroundProbe =
        if (SupervisionService.foregroundActive) {
            runCatching { foregroundProbe?.invoke() }.getOrNull() ?: AttentionPolicy.ForegroundProbe.UNKNOWN
        } else {
            AttentionPolicy.ForegroundProbe.UNKNOWN
        }

    private fun callOngoing(app: Context): Boolean = RingPolicy.callInProgress(
        runCatching { (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode }.getOrDefault(RingPolicy.MODE_IN_CALL),
    )

    /**
     * La sonnerie doit-elle céder ? Composeur / écran d'appel au premier plan, ou retenue
     * « urgence » (112 touché, composeur vu il y a moins de 2 minutes). Léger (valeurs déjà
     * calculées), appelable de n'importe quel fil. Rapporté au parent comme « appel en
     * cours » / « autre arrêt » : jamais « composeur » ni « 112 ».
     */
    fun emergencyBusy(context: Context): Boolean {
        val app = context.applicationContext ?: context
        val now = SystemClock.elapsedRealtime()
        val probe = currentProbe()
        noteEmergency(probe.emergency, callOngoing(app), now)
        return AttentionPolicy.ringMustYield(
            probe.emergency, emergency.active(now),
        )
    }

    /**
     * « Appel d'urgence 112 » : la sonnerie en cours est coupée d'abord ; puis plus RIEN n'est posé (carte, plein écran, écran de
     * sonnerie) tant qu'un appel dure et pendant 2 minutes ensuite
     * ([AttentionPolicy.emergencyHold]) ; puis le composeur s'ouvre, numéro pré-rempli
     * — JAMAIS composé automatiquement. Écran verrouillé : composeur d'urgence du
     * système (utilisable sans déverrouiller), sinon composeur classique.
     */
    fun openEmergency(context: Context, locked: Boolean): Boolean {
        val app = context.applicationContext ?: context
        for (step in AttentionPolicy.emergencyPlan(ringing = RingController.session.value != null, chiming = chiming != null)) {
            when (step) {
                // Règle n° 3 : plus d'alarme AVANT que le composeur ne s'ouvre.
                AttentionPolicy.EmergencyStep.STOP_RING ->
                    runCatching { RingController.stop(app, AttentionPolicy.EMERGENCY_RING_STOP) }
                AttentionPolicy.EmergencyStep.STOP_CHIME -> stopChime()
                AttentionPolicy.EmergencyStep.HOLD -> emergency.press(SystemClock.elapsedRealtime())
                AttentionPolicy.EmergencyStep.HIDE_SCREENS -> overlay?.hide()
                AttentionPolicy.EmergencyStep.OPEN_DIALER -> if (dial(app, locked)) return true
            }
        }
        emergency.clear()
        runCatching {
            Toast.makeText(app, app.getString(R.string.attention_emergency_not_opened, Config.EMERGENCY_NUMBER), Toast.LENGTH_LONG).show()
        }
        main.post { tick(app) }
        return false
    }

    /** Composeur, numéro pré-rempli — JAMAIS composé automatiquement. */
    private fun dial(app: Context, locked: Boolean): Boolean =
        DialerIntent.open(app, Config.EMERGENCY_NUMBER, locked)

    // --- Accusés ---------------------------------------------------------------------

    private fun addReceipt(app: Context, r: AttentionPolicy.Receipt) {
        // Invariant (b) : rien ne part sans supervision visible ; né pendant une coupure → jeté.
        if (!AttentionPolicy.receiptAllowed(SupervisionService.supervisionVisible(app))) return
        // Stockage chiffré pas encore ouvert : ouverture hors du fil principal.
        if (prefsRef == null && Looper.myLooper() == Looper.getMainLooper()) {
            scope.launch { addReceipt(app, r) }
            return
        }
        synchronized(lock) {
            val prefs = prefs(app) ?: return
            checkPairing(app, prefs)
            prefs.edit().putString(KEY_OUTBOX, AttentionPolicy.outboxAdd(prefs.getString(KEY_OUTBOX, null), r)).apply()
        }
        scope.launch { runCatching { flushReceipts(app) } }
    }

    /** Envoie les accusés en attente (cycle réseau du service, et aussitôt après un geste). */
    suspend fun flushReceipts(context: Context) = flushMutex.withLock {
        val app = context.applicationContext ?: context
        val prefs = prefs(app) ?: return@withLock
        val list = synchronized(lock) {
            checkPairing(app, prefs)
            AttentionPolicy.outbox(prefs.getString(KEY_OUTBOX, null))
        }
        if (list.isEmpty()) return@withLock
        if (!AttentionPolicy.receiptAllowed(SupervisionService.supervisionVisible(app))) return@withLock
        val store = store(app) ?: return@withLock
        if (!store.isEnrolled) return@withLock
        val client = SupabaseClient(store)
        for (r in list) {
            val age = AttentionPolicy.ageMs(r, SystemClock.elapsedRealtime(), BootClock.bootCount(app), System.currentTimeMillis())
            val args = JSONObject().put("p_command", r.commandId).put("p_event", r.event).put("p_age_ms", age)
            if (r.reason != null) args.put("p_reason", r.reason)
            val error = when (val res = client.rpc("command_receipt", args)) {
                is SupabaseClient.GetResult.Ok -> null
                is SupabaseClient.GetResult.Error -> res.code
            }
            when (AttentionPolicy.receiptAction(error, age)) {
                AttentionPolicy.ReceiptAction.SENT, AttentionPolicy.ReceiptAction.DROP -> synchronized(lock) {
                    prefs.edit().putString(KEY_OUTBOX, AttentionPolicy.outboxRemove(prefs.getString(KEY_OUTBOX, null), r)).commit()
                }
                // Panne passagère : on garde, on réessaiera (et on s'arrête si c'est le réseau).
                AttentionPolicy.ReceiptAction.KEEP -> if (error == "http_0" || error?.startsWith("auth_") == true) return@withLock
            }
        }
    }

    // --- État de l'appareil ----------------------------------------------------------

    /** [readScreen], stockage ouvert d'abord (lent) : sans lui, l'écran SOS serait supposé ouvert. */
    private fun readScreenOffMain(app: Context): AttentionPolicy.Screen {
        store(app)
        return readScreen(app)
    }

    /**
     * État de l'appareil. Tout ce qui est illisible penche vers la prudence : mode
     * audio illisible = en appel ; écran illisible = allumé ; verrou illisible =
     * verrouillé ; premier plan inconnu = pas de superposition.
     */
    private fun readScreen(app: Context): AttentionPolicy.Screen {
        val now = SystemClock.elapsedRealtime()
        val audioMode = runCatching { (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode }
            .getOrDefault(RingPolicy.MODE_IN_CALL)
        val inCall = RingPolicy.callInProgress(audioMode)
        val interactive = runCatching { (app.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive }
            .getOrDefault(true)
        val locked = runCatching { (app.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked }
            .getOrDefault(true)
        val serviceForeground = SupervisionService.foregroundActive
        val probe = if (serviceForeground) {
            runCatching { foregroundProbe?.invoke() }.getOrNull() ?: AttentionPolicy.ForegroundProbe.UNKNOWN
        } else {
            AttentionPolicy.ForegroundProbe.UNKNOWN
        }
        noteEmergency(probe.emergency, inCall, now)
        val appOnScreen = SupervisionService.appOnScreen(app)
        // Jamais d'ouverture du stockage ici (fil principal) : s'il n'est pas prêt,
        // l'écran SOS est supposé ouvert (prudence) et la préparation est lancée.
        val storeReady = storeRef
        if (appOnScreen && storeReady == null) warmUp(app)
        val sos = if (appOnScreen) runCatching { storeReady?.localSos }.getOrNull() else null
        val sosUnknown = appOnScreen && storeReady == null
        return AttentionPolicy.Screen(
            serviceForeground = serviceForeground,
            foregroundKnown = probe.known,
            inCall = inCall,
            emergencyInFront = probe.emergency,
            sosInFront = sosUnknown || AttentionPolicy.sosInFront(appOnScreen, sos?.startedElapsedMs, sos?.boot, BootClock.bootCount(app), now),
            emergencyHold = emergency.active(now) || dialer.active(now),
            interactive = interactive,
            keyguardLocked = locked,
            pauseScreenShown = runCatching { pauseScreenProbe?.invoke() }.getOrNull() == true,
            ownAppInFront = appOnScreen,
            canOverlay = runCatching { Settings.canDrawOverlays(app) }.getOrDefault(false),
            canFullScreen = canUseFullScreen(app),
            notificationsAllowed = notificationsAllowed(app),
        )
    }

    /** Notifications plein écran permises (Android 14+ : accès spécial, accordable par l'enfant). */
    fun canUseFullScreen(app: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            runCatching { notificationManager(app).canUseFullScreenIntent() }.getOrDefault(false)
        } else {
            true
        }

    /** Réglage système « Notifications plein écran » de l'appli (Android 14+), sinon null. */
    fun fullScreenSettingsIntent(app: Context): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${app.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else {
            null
        }

    private fun notificationsAllowed(app: Context): Boolean {
        if (!NotificationManagerCompat.from(app).areNotificationsEnabled()) return false
        val ch = notificationManager(app).getNotificationChannel(CHANNEL_IMPORTANT)
        if (ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE) return false
        return true
    }

    // --- Notification ---------------------------------------------------------------

    private fun notifyMessage(app: Context, p: AttentionPolicy.Pending, fullScreen: Boolean): Boolean = runCatching {
        val nm = notificationManager(app)
        val hideHeadsUp = !fullScreen && readScreen(app).overlayWouldCoverEmergencyUi
        val channelId = if (hideHeadsUp) CHANNEL_IMPORTANT_SILENT else CHANNEL_IMPORTANT
        if (hideHeadsUp) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_IMPORTANT_SILENT, app.getString(R.string.attention_channel_important), NotificationManager.IMPORTANCE_LOW)
                    .apply {
                        description = app.getString(R.string.attention_channel_important_description)
                        setSound(null, null)
                        enableVibration(false)
                    },
            )
        } else {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_IMPORTANT, app.getString(R.string.attention_channel_important), NotificationManager.IMPORTANCE_HIGH)
                    .apply {
                        description = app.getString(R.string.attention_channel_important_description)
                        setSound(null, null)          // son joué par l'appli, une fois, borné (chime)
                        enableVibration(true)
                    },
            )
        }
        val open = PendingIntent.getActivity(
            app, p.id.hashCode(), AttentionActivity.messageIntent(app, p.id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val publicVersion = NotificationCompat.Builder(app, channelId)
            .setSubText(app.getString(R.string.amana_supervision))
            .setContentTitle(app.getString(R.string.attention_notification_title))
            .setContentText(app.getString(R.string.attention_notification_public))
            .setSmallIcon(R.drawable.ic_notification)
            .build()
        val b = NotificationCompat.Builder(app, channelId)
            .setSubText(app.getString(R.string.amana_supervision))
            .setContentTitle(app.getString(R.string.attention_notification_title))
            .setContentText(p.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(p.text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(if (hideHeadsUp) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion)
            .setWhen(p.receivedWallMs)
            .setShowWhen(true)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setGroup(NotificationGroups.alert(NOTIF_ID))
        if (fullScreen) b.setFullScreenIntent(open, true)
        // Plein écran refusé (Android 14+) : l'enfant peut l'autoriser d'un geste.
        if (!fullScreen && !canUseFullScreen(app)) {
            fullScreenSettingsIntent(app)?.let { settings ->
                val pi = PendingIntent.getActivity(app, 1, settings, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                b.addAction(0, app.getString(R.string.attention_fullscreen_allow), pi)
            }
        }
        nm.notify(NOTIF_ID, b.build())
        true
    }.getOrDefault(false)

    private fun notificationManager(app: Context): NotificationManager =
        app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    // --- Son court -------------------------------------------------------------------

    /**
     * Le message en grand [id] peut-il sonner maintenant ? Jamais pendant un appel ni pendant
     * une sonnerie ; « Ne pas déranger » respecté ; au plus un son toutes les 15 secondes.
     */
    private fun canChime(app: Context, id: String): Boolean {
        if (RingController.session.value != null) return false
        val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val nm = notificationManager(app)
        val mode = runCatching { am.mode }.getOrDefault(RingPolicy.MODE_IN_CALL)
        val filter = runCatching { nm.currentInterruptionFilter }.getOrDefault(RingPolicy.FILTER_ALL)
        val categories = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching { nm.notificationPolicy.priorityCategories }.getOrNull()
        } else null
        return AttentionPolicy.chimeAllowed(chimes.lastFor(id), SystemClock.elapsedRealtime(), mode, filter, categories)
    }

    /**
     * Une notification sur [channel] s'entendrait-elle maintenant ? Non si l'enfant a mis le
     * téléphone en silencieux ou en vibreur, activé « Ne pas déranger », ou coupé le son de ces
     * messages. Illisible : non (on n'annonce jamais un son sans en être sûr).
     */
    private fun notificationAudible(app: Context, channel: String): Boolean = runCatching {
        val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val nm = notificationManager(app)
        val ch = nm.getNotificationChannel(channel)   // null : pas encore créé, il aura le son par défaut
        am.ringerMode == AudioManager.RINGER_MODE_NORMAL &&
            am.getStreamVolume(AudioManager.STREAM_NOTIFICATION) > 0 &&
            nm.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL &&
            nm.areNotificationsEnabled() &&
            (ch == null || (ch.importance >= NotificationManager.IMPORTANCE_DEFAULT && ch.sound != null))
    }.getOrDefault(false)

    /**
     * Son court (≤ [AttentionPolicy.CHIME_MAX_MS]) sur le flux ALARME : il s'entend en
     * silencieux. Rien si le parent a choisi « Sans son », même pour un message affiché plus
     * tard, ni quand [canChime] l'interdit.
     *
     * 27/12/2026 — « Avec son » arrivait sans son : le son était joué au volume d'alarme du
     * téléphone, parfois presque nul, et rien ne sortait si aucun son de notification n'y est
     * choisi. Le volume d'alarme est donc relevé le temps du son puis remis
     * ([raiseChimeVolume], [restoreChimeVolume]), et un bip prend le relais d'un son illisible
     * ([beep]). « Ne pas déranger » n'est jamais modifié.
     */
    private fun chime(app: Context, p: AttentionPolicy.Pending) {
        if (p.sound == false || !canChime(app, p.id)) return
        stopChime()   // un seul son à la fois ; le volume d'avant est remis avant d'être relevé
        chimes.take(p.id, SystemClock.elapsedRealtime())
        chimeApp = app
        raiseChimeVolume(app)
        val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        if (uri == null) { beep(); return }
        val mp = MediaPlayer()
        val current = Chime(player = mp)
        chiming = current
        try {
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            mp.setDataSource(app, uri)
            mp.setOnCompletionListener { endChime(current) }
            mp.setOnErrorListener { _, _, _ -> replaceByBeep(current); true }
            // Préparation ASYNCHRONE : rien de lent sur le fil principal.
            mp.setOnPreparedListener { player ->
                if (chiming !== current) return@setOnPreparedListener   // coupé entre-temps
                if (RingController.session.value != null) { endChime(current); return@setOnPreparedListener }
                runCatching { player.start() }
                main.postDelayed({ endChime(current) }, AttentionPolicy.CHIME_MAX_MS)
            }
            mp.prepareAsync()
        } catch (_: Exception) {
            replaceByBeep(current)
        }
    }

    /** Fil principal : le son de notification est illisible, le bip de secours le remplace. */
    private fun replaceByBeep(failed: Chime) {
        val wasCurrent = chiming === failed
        failed.release()
        if (!wasCurrent) return   // déjà coupé (appel, composeur, SOS) : aucun bip
        chiming = null
        beep()
    }

    /** Bip de secours (fil principal), sur le flux ALARME lui aussi. Aucun son possible : volume remis. */
    private fun beep() {
        val tone = if (RingController.session.value != null) null else {
            runCatching { ToneGenerator(AudioManager.STREAM_ALARM, ToneGenerator.MAX_VOLUME) }.getOrNull()
        }
        if (tone == null) {
            chimeApp?.let { restoreChimeVolume(it) }
            return
        }
        val current = Chime(tone = tone)
        chiming = current
        runCatching { tone.startTone(ToneGenerator.TONE_PROP_BEEP2, AttentionPolicy.CHIME_BEEP_MS) }
        main.postDelayed({ endChime(current) }, AttentionPolicy.CHIME_BEEP_MS + 200L)
    }

    /** Fil principal : son court fini, ou coupé en cours de route ; le volume d'avant est remis. */
    private fun endChime(chime: Chime) {
        chime.release()
        if (chiming === chime) chiming = null
        if (chiming == null && chimeVolume != null) chimeApp?.let { restoreChimeVolume(it) }
    }

    /** Règle n° 3 : le son court d'un message se tait tout de suite. */
    private fun stopChime() {
        chiming?.let { endChime(it) }
    }

    /**
     * Fil principal : relève le volume d'alarme si le son court ne s'entendrait pas
     * ([AttentionPolicy.chimeVolume]). Le volume d'avant est noté AVANT d'être changé, dans un
     * fichier simple (ce n'est pas une donnée sur l'enfant) : il est remis même si le processus
     * meurt pendant le son.
     */
    private fun raiseChimeVolume(app: Context) {
        synchronized(chimeVolumeLock) {
            if (chimeVolume != null) return
            runCatching {
                val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                val before = am.getStreamVolume(AudioManager.STREAM_ALARM)
                val wanted = AttentionPolicy.chimeVolume(before, am.getStreamMaxVolume(AudioManager.STREAM_ALARM))
                if (wanted != null) {
                    chimePrefs(app).edit().putInt(KEY_CHIME_BEFORE, before).putInt(KEY_CHIME_SET, wanted).commit()
                    chimeVolume = before to wanted
                    am.setStreamVolume(AudioManager.STREAM_ALARM, wanted, 0)
                }
            }
        }
    }

    /**
     * Remet le volume d'alarme d'avant le son court (n'importe quel fil), à la fin du son. Une
     * sonnerie qui démarre passe par [withChimeVolumeRestored], le démarrage du service par
     * [restoreChimeVolumeAfterRestart]. Un volume changé entre-temps est respecté
     * ([AttentionPolicy.chimeVolumeRestore]).
     */
    fun restoreChimeVolume(context: Context) {
        val app = context.applicationContext ?: context
        synchronized(chimeVolumeLock) { restoreChimeVolumeLocked(app) }
    }

    /**
     * Au démarrage du service : volume laissé relevé par un processus mort pendant le son. Si un
     * son court de CE processus est en cours, sa fin remettra le volume : on n'y touche pas (le
     * service redémarre à chaque retour de l'enfant dans l'appli, parfois au milieu du son).
     */
    fun restoreChimeVolumeAfterRestart(context: Context) {
        val app = context.applicationContext ?: context
        synchronized(chimeVolumeLock) {
            if (chimeVolume == null) restoreChimeVolumeLocked(app)
        }
    }

    /**
     * Pour une sonnerie qui démarre : remet le volume d'avant le son court, PUIS exécute [block]
     * sous le même verrou. Un son court ne peut pas relever le volume entre les deux : la sonnerie
     * note bien le volume de l'enfant, pas celui du son court.
     */
    fun <T> withChimeVolumeRestored(context: Context, block: () -> T): T {
        val app = context.applicationContext ?: context
        return synchronized(chimeVolumeLock) {
            restoreChimeVolumeLocked(app)
            block()
        }
    }

    /** Sous [chimeVolumeLock]. */
    private fun restoreChimeVolumeLocked(app: Context) {
        val change = chimeVolume ?: savedChimeVolume(app) ?: return
        chimeVolume = null
        runCatching {
            val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (AttentionPolicy.chimeVolumeRestore(change.first, change.second, am.getStreamVolume(AudioManager.STREAM_ALARM))) {
                am.setStreamVolume(AudioManager.STREAM_ALARM, change.first, 0)
            }
        }
        runCatching { chimePrefs(app).edit().remove(KEY_CHIME_BEFORE).remove(KEY_CHIME_SET).commit() }
    }

    private fun chimePrefs(app: Context): SharedPreferences =
        app.getSharedPreferences("attention_chime", Context.MODE_PRIVATE)

    /** Volume noté par un processus précédent (avant, réglé) ; null : rien. */
    private fun savedChimeVolume(app: Context): Pair<Int, Int>? = runCatching {
        val p = chimePrefs(app)
        val before = p.getInt(KEY_CHIME_BEFORE, -1)
        val raised = p.getInt(KEY_CHIME_SET, -1)
        if (before >= 0 && raised >= 0) before to raised else null
    }.getOrNull()

    // --- Stockage --------------------------------------------------------------------

    private fun prefs(app: Context): SharedPreferences? = prefsRef ?: runCatching {
        val key = MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            app, "attention_secure", key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }.getOrNull()?.also { prefsRef = it }

    private fun store(app: Context): SupervisionStore? =
        storeRef ?: runCatching { SupervisionStore(app) }.getOrNull()?.also { storeRef = it }

    /**
     * Invariant (c) : rien d'un autre appairage. File et accusés sont rattachés à
     * l'appareil appairé ; s'il change (retrait, nouvel appairage), tout est effacé.
     * Appelé sous [lock].
     */
    private fun checkPairing(app: Context, prefs: SharedPreferences) {
        val current = SupervisionStore.current.value?.deviceId ?: return
        val saved = prefs.getString(KEY_DEVICE, null)
        if (saved == current) return
        prefs.edit().clear().putString(KEY_DEVICE, current).commit()
        pendingCount = 0
        main.post { overlay?.hide(); displayed.clear(); runCatching { notificationManager(app).cancel(NOTIF_ID) } }
    }

    private const val KEY_QUEUE = "queue"
    private const val KEY_OUTBOX = "outbox"
    private const val KEY_DEVICE = "device"
    private const val KEY_CHIME_BEFORE = "alarm_volume_before"
    private const val KEY_CHIME_SET = "alarm_volume_set"
}
