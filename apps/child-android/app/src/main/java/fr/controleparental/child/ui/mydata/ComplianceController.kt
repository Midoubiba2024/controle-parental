package fr.controleparental.child.ui.mydata

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import fr.controleparental.child.R
import fr.controleparental.child.compliance.CallConsentNotice
import fr.controleparental.child.compliance.CallConsentSync
import fr.controleparental.child.compliance.ComplianceClient
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.data.CallConsent
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.UiText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * LOT 21 — Contrôleur des écrans de conformité (accord, journal, demandes, notes sur
 * l'âge). Il lit et écrit par ComplianceClient et expose un [ComplianceUi] pur.
 *
 * Écran d'accord : ouvert AUTOMATIQUEMENT une fois par appairage et par version des
 * textes (juste après l'appairage, puis quand une mise à jour apporte une nouvelle
 * version), jusqu'à ce que l'enfant le quitte ou réponde. Il ne bloque jamais rien :
 * la barre SOS + 112 reste épinglée au-dessus et les onglets restent utilisables ;
 * « Mes données » garde l'accès à la notice et à la réponse (changer d'avis).
 */
@Stable
class ComplianceController(
    private val context: Context,
    private val scope: CoroutineScope,
    private val deviceId: String,
    private val pageState: MutableState<MyDataPage>,
) {
    private val client = ComplianceClient(context)
    private val prefs = context.getSharedPreferences("compliance_lot21_ui", Context.MODE_PRIVATE)
    val version: String = context.getString(R.string.notice_version)

    val page: MyDataPage get() = pageState.value

    private var serverRows by mutableStateOf<List<ComplianceModels.ConsentRow>?>(null)
    private var localVersion by mutableStateOf(client.localAnsweredVersion())
    private var pending by mutableStateOf(client.pendingAnswers())
    private var assentBusy by mutableStateOf(false)
    private var assentResult by mutableStateOf<AssentResult?>(null)
    /** LOT 24 — « Changer ma réponse » touché : les deux choix sont de nouveau proposés. */
    private var assentChanging by mutableStateOf(false)

    private var journal by mutableStateOf(JournalUi())
    private var journalEntries: List<ComplianceModels.JournalEntry> = emptyList()
    private var journalCursor: Pair<String, String>? = null

    private var requests by mutableStateOf(RequestsUi())
    private var notices by mutableStateOf<List<NoticeUi>>(emptyList())
    /** Note « 15 ans » du serveur (epoch ms) : la réponse comptera comme consentement. */
    private var consentSince by mutableStateOf<Long?>(null)

    /** La lecture serveur des réponses a abouti (aucune ouverture automatique avant). */
    val consentsRead: Boolean get() = serverRows != null

    private fun needed(): Boolean = ComplianceModels.assentNeeded(
        version, serverRows, localVersion, consentSince, pending.maxOfOrNull { it.answeredAt },
    )

    // --- Lecture ---------------------------------------------------------------------

    /** Relit l'état (à l'ouverture et à chaque retour) et renvoie les réponses en attente. */
    fun refresh() {
        scope.launch {
            runCatching { client.flushAssents() }
            client.ensureSync()   // file restée non vide : envoi en tâche de fond (constat 10)
            pending = client.pendingAnswers()
            localVersion = client.localAnsweredVersion()
            client.consents()?.let { serverRows = it }
            client.notices()?.let {
                notices = ComplianceTexts.notices(it)
                consentSince = ComplianceModels.consentAgeSince(it)
            }
            loadRequests(quiet = true)
        }
    }

    fun ui(profile: AgeProfile, calls: CallConsentUi? = null): ComplianceUi {
        val doc = ComplianceTexts.docFor(profile)
        val needed = needed()
        val last = pending.lastOrNull()?.granted ?: serverRows?.let(ComplianceModels::latestChildAnswer)?.granted
        return ComplianceUi(
            page = page,
            assent = doc?.let {
                AssentUi(
                    doc = it,
                    teen = profile == AgeProfile.TEEN,
                    version = version,
                    needed = needed,
                    lastAnswer = last,
                    pending = pending.isNotEmpty(),
                    busy = assentBusy,
                    result = assentResult,
                    changing = assentChanging,
                )
            },
            journal = journal,
            requests = requests,
            notices = notices,
            calls = calls,
        )
    }

    /** Ouvre l'écran d'accord s'il est attendu et n'a pas encore été proposé pour cette version. */
    fun autoOpenAssent(profile: AgeProfile) {
        if (page != MyDataPage.NONE || ComplianceTexts.docFor(profile) == null) return
        // Constat 11 : jamais sur la seule absence de réponse du serveur (hors ligne, lecture lente).
        if (!ComplianceModels.shouldAutoOpen(serverRows, needed(), assentShown())) return
        pageState.value = MyDataPage.ASSENT
    }

    private fun assentShown() = prefs.getString(shownKey(), null) == shownMark()

    private fun shownKey() = "assent_shown_$deviceId"

    /** Proposé une fois par version… et une fois de plus à 15 ans (consentement). */
    private fun shownMark() = version + (consentSince?.let { "@15:$it" } ?: "")

    // --- Navigation ------------------------------------------------------------------

    fun open(target: MyDataPage) {
        if (page == MyDataPage.ASSENT && target != MyDataPage.ASSENT) markAssentShown()
        pageState.value = target
        when (target) {
            MyDataPage.JOURNAL -> if (!journal.loaded && !journal.loading) reloadJournal()
            MyDataPage.REQUESTS -> loadRequests(quiet = false)
            MyDataPage.ASSENT -> { assentResult = null; assentChanging = false }
            MyDataPage.CALLS -> {
                callsAnswer = null
                store.changeCallConsent(deviceId) { it.copy(opened = it.request?.id ?: it.opened) }
                CallConsentNotice.clear(context)
            }
            MyDataPage.NONE -> Unit
        }
    }

    fun close() = open(MyDataPage.NONE)

    private fun markAssentShown() {
        prefs.edit().putString(shownKey(), shownMark()).apply()
    }

    // --- Accord ----------------------------------------------------------------------

    /** LOT 24 — « Changer ma réponse » : les deux choix reviennent (rien n'est envoyé). */
    fun changeAssent() {
        if (assentBusy) return
        assentChanging = true
    }

    /** LOT 24 — « Garder ma réponse » : retour à la confirmation, sans rien envoyer. */
    fun keepAssent() {
        assentChanging = false
    }

    fun answer(granted: Boolean, doc: NoticeDoc) {
        if (assentBusy) return
        // LOT 24 : occupé AVANT tout (deux appuis dans la même image ne donnent qu'une réponse).
        assentBusy = true
        markAssentShown()
        val (title, lines) = noticeText(doc)
        // Mémorisée et confiée à WorkManager AVANT l'envoi, hors coroutine : une rotation ou
        // une fermeture pendant l'envoi ne perd jamais la réponse (constat 10).
        if (!client.record(granted, version, ComplianceModels.textHash(title, lines), asConsent = consentSince != null)) {
            assentBusy = false
            return
        }
        pending = client.pendingAnswers()
        localVersion = client.localAnsweredVersion()
        scope.launch {
            val sent = runCatching { client.flushAssents() }.getOrDefault(false)
            pending = client.pendingAnswers()
            localVersion = client.localAnsweredVersion()
            if (sent) client.consents()?.let { serverRows = it }
            assentResult = when {
                !sent -> AssentResult.QUEUED
                granted -> AssentResult.GRANTED
                else -> AssentResult.REFUSED
            }
            assentChanging = false
            assentBusy = false
        }
    }

    /** Titre et lignes de la notice EMBARQUÉE (res/values/notices_enfant.xml). */
    fun noticeText(doc: NoticeDoc): Pair<String, List<String>> = when (doc) {
        NoticeDoc.CHILD6 -> context.getString(R.string.notice_child6_title) to
            context.resources.getStringArray(R.array.notice_child6_lines).toList()
        NoticeDoc.CHILD11 -> context.getString(R.string.notice_child11_title) to
            context.resources.getStringArray(R.array.notice_child11_lines).toList()
    }

    // --- Appels (LOT 38) -------------------------------------------------------------

    private val store = SupervisionStore(context)
    private val callsAvailable = CallConsentSync.available(context)
    /** Réponse donnée sur l'écran d'accord depuis qu'il est ouvert. */
    private var callsAnswer by mutableStateOf<Boolean?>(null)

    fun calls(consent: CallConsent?, permission: Boolean, permissionBlocked: Boolean): CallConsentUi? =
        if (callsAvailable) CallConsentUi.of(consent, permission).copy(answered = callsAnswer, permissionBlocked = permissionBlocked) else null

    /** Gardée sur le téléphone AVANT l'envoi : un retrait vaut tout de suite, même sans réseau. */
    fun answerCalls(accept: Boolean) {
        val read = page == MyDataPage.CALLS
        if (read) callsAnswer = accept
        store.changeCallConsent(deviceId) { it.answered(accept, version, if (read) callsTextHash() else null) }
        refreshCalls()
    }

    fun refreshCalls() {
        scope.launch { CallConsentSync.refresh(context) }
    }

    /**
     * À chaque ouverture de l'application : une demande des parents jamais montrée ouvre l'écran
     * d'accord, une seule fois. D'abord d'après ce que le téléphone sait déjà, puis après l'avis
     * du serveur s'il répond vite (l'écran ne s'ouvre pas quand l'enfant fait déjà autre chose).
     */
    suspend fun proposeCalls() {
        openCallsIfAsked()
        val before = SystemClock.elapsedRealtime()
        CallConsentSync.refresh(context)
        if (SystemClock.elapsedRealtime() - before < CALLS_WAIT_MS) openCallsIfAsked()
    }

    private fun openCallsIfAsked() {
        if (!callsAvailable || page != MyDataPage.NONE) return
        val consent = store.callConsent ?: return
        val request = consent.request ?: return
        // L'avis général sur l'application passe d'abord ; jamais pendant un SOS ou un appel.
        if (request.id == consent.opened || needed() && !assentShown() || CallConsentSync.busy(context, store)) return
        open(MyDataPage.CALLS)
    }

    private fun callsTextHash(): String = ComplianceModels.textHash(
        context.getString(R.string.calls_title),
        CALLS_EXPLAINED.flatMap { (title, lines) -> listOf(context.getString(title)) + context.resources.getStringArray(lines) },
    )

    // --- Journal ---------------------------------------------------------------------

    fun reloadJournal() {
        journalEntries = emptyList()
        journalCursor = null
        journal = JournalUi(loading = true)
        loadJournalPage()
    }

    fun loadMoreJournal() {
        if (journal.loading || !journal.hasMore) return
        journal = journal.copy(loading = true, error = false)
        loadJournalPage()
    }

    private fun loadJournalPage() {
        scope.launch {
            when (val r = client.journal(JOURNAL_PAGE, journalCursor)) {
                is ComplianceClient.Answer.Ok -> {
                    journalEntries = ComplianceModels.mergePages(journalEntries, r.value)
                    journalCursor = ComplianceModels.nextCursor(r.value, JOURNAL_PAGE)
                    journal = JournalUi(
                        rows = journalEntries.map(ComplianceTexts::journalRow),
                        hasMore = journalCursor != null,
                        loaded = true,
                    )
                }
                is ComplianceClient.Answer.Failed -> journal = journal.copy(loading = false, error = true, loaded = true)
            }
        }
    }

    // --- Demandes --------------------------------------------------------------------

    fun loadRequests(quiet: Boolean) {
        if (!quiet) requests = requests.copy(loading = true, loadError = false)
        scope.launch {
            val rows = client.requests()
            requests = if (rows != null) {
                requests.copy(rows = rows.map(ComplianceTexts::requestRow), loading = false, loadError = false, loaded = true)
            } else {
                requests.copy(loading = false, loadError = !quiet || requests.loadError, loaded = true)
            }
        }
    }

    fun submit(kind: ComplianceModels.RequestKind, note: String?) {
        if (requests.sending) return
        requests = requests.copy(sending = true, message = null)
        scope.launch {
            val r = client.request(kind, note)
            requests = when (r) {
                is ComplianceClient.Answer.Ok -> requests.copy(sending = false, message = UiText.Res(R.string.requests_sent_ok), messageIsError = false)
                is ComplianceClient.Answer.Failed -> requests.copy(sending = false, message = ComplianceTexts.requestError(r.code), messageIsError = true)
            }
            loadRequests(quiet = true)
        }
    }

    fun cancel(id: String) {
        if (requests.cancelling != null) return
        requests = requests.copy(cancelling = id, message = null)
        scope.launch {
            val r = client.cancel(id)
            requests = when (r) {
                is ComplianceClient.Answer.Ok -> requests.copy(cancelling = null, message = UiText.Res(R.string.requests_cancelled_ok), messageIsError = false)
                is ComplianceClient.Answer.Failed -> requests.copy(cancelling = null, message = ComplianceTexts.requestError(r.code), messageIsError = true)
            }
            loadRequests(quiet = true)
        }
    }

    private companion object {
        const val JOURNAL_PAGE = 30
        const val CALLS_WAIT_MS = 3_000L
    }
}

/**
 * Contrôleur rattaché à l'appairage [deviceId] ; la page ouverte survit à la rotation.
 * [resumeTick] : relecture à chaque retour au premier plan.
 */
@Composable
fun rememberComplianceController(deviceId: String, profile: AgeProfile, resumeTick: Int): ComplianceController {
    val context = LocalContext.current
    val scope: CoroutineScope = rememberCoroutineScope()
    val pageState = rememberSaveable(deviceId) { mutableStateOf(MyDataPage.NONE) }
    val controller = remember(deviceId) { ComplianceController(context.applicationContext, scope, deviceId, pageState) }
    LaunchedEffect(deviceId, resumeTick) { controller.refresh() }
    LaunchedEffect(deviceId, resumeTick) { controller.proposeCalls() }
    // Profil connu (synchro des réglages) et état de l'accord relu : proposé si attendu.
    LaunchedEffect(deviceId, profile, controller.consentsRead, controller.ui(profile).assent?.needed) { controller.autoOpenAssent(profile) }
    return controller
}
