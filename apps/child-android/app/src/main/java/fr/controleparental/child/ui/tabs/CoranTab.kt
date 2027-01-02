package fr.controleparental.child.ui.tabs

import android.content.Context
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.MultiParagraphIntrinsics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import fr.controleparental.child.R
import fr.controleparental.child.coran.AyaRef
import fr.controleparental.child.coran.CoranLibrary
import fr.controleparental.child.coran.CoranPlayer
import fr.controleparental.child.coran.ListeningPlan
import fr.controleparental.child.coran.ListeningStep
import fr.controleparental.child.coran.ListeningUi
import fr.controleparental.child.coran.RecitationStore
import fr.controleparental.child.coran.Sura
import fr.controleparental.child.coran.SuraIndex
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.ContentMaxWidth
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.SectionDivider
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Police du Complexe du roi Fahd : faite pour CE texte, elle dessine aussi le numéro de l'aya. */
private val HafsFont = FontFamily(Font(R.font.coran_hafs))
/** Tailles des boutons A− et A+ ; le zoom à deux doigts prend aussi toutes celles d'entre elles. */
private val TEXT_SIZES = listOf(22, 26, 30, 36, 42, 50, 60, 72)
private const val DEFAULT_TEXT_SIZE = 30
private const val SMALLEST_FIT = 16

/** Ce que montre l'onglet « Coran ». Aucun micro, rien n'est envoyé (docs/28-CORAN.md). */
data class CoranUi(
    val index: SuraIndex,
    /** null : le texte se charge (moins d'une seconde, à la première ouverture). */
    val library: CoranLibrary?,
    val smallFirst: Boolean = false,
    val lastRead: AyaRef? = null,
    val open: Int? = null,
    val selection: IntRange? = null,
    val showMeanings: Boolean = false,
    val repeat: Boolean = false,
    val textSize: Int = DEFAULT_TEXT_SIZE,
    val listening: ListeningUi = ListeningUi(),
    val storedBytes: Long = 0L,
)

interface CoranActions {
    fun open(sura: Int, aya: Int?) {}
    fun close() {}
    fun orderSmallFirst(on: Boolean) {}
    fun select(ayas: IntRange?) {}
    fun showMeanings(on: Boolean) {}
    fun repeat(on: Boolean) {}
    fun textSize(size: Int) {}
    fun listen() {}
    fun stop() {}
    fun clearSounds() {}

    companion object { val NONE = object : CoranActions {} }
}

/** Une seule validation du marque-page local pour la carte, la liste et la lecture. */
internal fun Context.bookmark(index: SuraIndex? = null): Pair<Sura, Int>? {
    val prefs = getSharedPreferences("coran", Context.MODE_PRIVATE)
    val number = prefs.getInt("sura", 0)
    if (number == 0) return null
    val sura = (index ?: SuraIndex.load(this)).suras.getOrNull(number - 1) ?: return null
    val aya = prefs.getInt("aya", 1)
    return if (aya in 1..sura.ayas) sura to aya else null
}

/** Branche l'onglet : texte de l'application, sons, réglages gardés sur le téléphone. */
@Composable
fun CoranHost(resumeReading: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val index = remember { SuraIndex.load(context) }
    val store = remember { RecitationStore.create(context, index) }
    val player = remember { CoranPlayer(context, scope, store) }
    val prefs = remember { context.getSharedPreferences("coran", Context.MODE_PRIVATE) }
    var library by remember { mutableStateOf(CoranLibrary.ready) }
    var lastRead by remember {
        mutableStateOf(context.bookmark(index)?.let { (sura, aya) -> AyaRef(sura.number, aya) })
    }
    val start = lastRead.takeIf { resumeReading }
    var open by rememberSaveable { mutableStateOf(start?.sura) }
    var first by rememberSaveable { mutableIntStateOf(start?.aya ?: 0) }   // 0 : aucune aya choisie
    var last by rememberSaveable { mutableIntStateOf(start?.aya ?: 0) }
    var showMeanings by rememberSaveable { mutableStateOf(false) }
    var repeat by remember { mutableStateOf(prefs.getBoolean("repeat", false)) }
    var smallFirst by remember { mutableStateOf(prefs.getBoolean("small_first", false)) }
    var textSize by remember { mutableIntStateOf(prefs.getInt("text_size", DEFAULT_TEXT_SIZE).coerceIn(TEXT_SIZES.first(), TEXT_SIZES.last())) }
    var storedBytes by remember { mutableStateOf(0L) }
    val listening by player.ui.collectAsState()

    LaunchedEffect(Unit) { library = CoranLibrary.load(context, index) }
    LaunchedEffect(open, listening.active) { storedBytes = withContext(Dispatchers.IO) { store.storedBytes() } }

    // Onglet quitté, écran éteint ou autre application : la récitation s'arrête.
    val owner = @Suppress("DEPRECATION") androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) player.stop() }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer); player.stop() }
    }
    val view = LocalView.current
    DisposableEffect(listening.active) {
        view.keepScreenOn = listening.active
        onDispose { view.keepScreenOn = false }
    }

    val actions = object : CoranActions {
        private fun keepPlace(sura: Int, aya: Int) {
            lastRead = AyaRef(sura, aya)
            prefs.edit().putInt("sura", sura).putInt("aya", aya).apply()
        }

        override fun open(sura: Int, aya: Int?) {
            open = sura
            first = aya ?: 0
            last = aya ?: 0
            showMeanings = false
            keepPlace(sura, aya ?: 1)
        }

        override fun close() { player.stop(); open = null }
        override fun orderSmallFirst(on: Boolean) { smallFirst = on; prefs.edit().putBoolean("small_first", on).apply() }

        override fun select(ayas: IntRange?) {
            player.stop()
            first = ayas?.first ?: 0
            last = ayas?.last ?: 0
            val sura = open
            if (sura != null && ayas != null) keepPlace(sura, ayas.first)
        }

        override fun showMeanings(on: Boolean) { showMeanings = on }
        override fun repeat(on: Boolean) { player.stop(); repeat = on; prefs.edit().putBoolean("repeat", on).apply() }
        override fun textSize(size: Int) { textSize = size; prefs.edit().putInt("text_size", size).apply() }

        override fun listen() {
            val sura = open ?: return
            val ayas = if (first > 0) first..last else 1..index.sura(sura).ayas
            player.start(ListeningPlan(sura, ayas, repeat))
        }

        override fun stop() = player.stop()
        override fun clearSounds() { player.stop(); store.clear(); storedBytes = 0L }
    }

    CoranTab(
        CoranUi(
            index = index, library = library, smallFirst = smallFirst, lastRead = lastRead, open = open,
            selection = if (first > 0) first..last else null, showMeanings = showMeanings, repeat = repeat,
            textSize = textSize, listening = listening, storedBytes = storedBytes,
        ),
        actions,
    )
}

/** LOT Coran, étape 1 — lire, écouter, comprendre. SANS ÉTAT, comme les autres onglets. */
@Composable
fun CoranTab(ui: CoranUi, actions: CoranActions) {
    val open = ui.open
    if (open == null) SuraList(ui, actions) else Reader(ui, ui.index.sura(open), actions)
}

// --- Liste des sourates ---------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SuraList(ui: CoranUi, actions: CoranActions) {
    val suras = if (ui.smallFirst) ui.index.suras.asReversed() else ui.index.suras
    LazyColumn(
        Modifier.fillMaxSize().testTag("coran-liste"),
        contentPadding = PaddingValues(vertical = ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(Modifier.readableWidth().padding(horizontal = ScreenPadding), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ScreenHeader(stringResource(R.string.coran_title), stringResource(R.string.coran_subtitle))
                ui.lastRead?.let { ref ->
                    PrimaryButton(
                        stringResource(R.string.coran_resume, ui.index.sura(ref.sura).french, ref.aya),
                        onClick = { actions.open(ref.sura, ref.aya) },
                        modifier = Modifier.fillMaxWidth().testTag("coran-reprendre"),
                    )
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    CoranChip(stringResource(R.string.coran_order_book), !ui.smallFirst) { actions.orderSmallFirst(false) }
                    CoranChip(stringResource(R.string.coran_order_small), ui.smallFirst) { actions.orderSmallFirst(true) }
                }
            }
        }
        itemsIndexed(suras, key = { _, s -> s.number }) { _, sura ->
            Box(Modifier.readableWidth().padding(horizontal = ScreenPadding)) { SuraRow(sura) { actions.open(sura.number, null) } }
        }
        item { Sources(ui.storedBytes, actions, Modifier.readableWidth().padding(horizontal = ScreenPadding)) }
    }
}

@Composable
private fun SuraRow(sura: Sura, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surface)
            .clickable(role = Role.Button, onClick = onClick)
            .testTag("coran-sourate-${sura.number}")
            .heightIn(min = 68.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(c.tealSoft), contentAlignment = Alignment.Center) {
            Text(sura.number.toString(), style = MaterialTheme.typography.labelMedium, color = c.tealInk, maxLines = 1, softWrap = false)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(sura.french, style = MaterialTheme.typography.titleSmall)
            Text(
                pluralStringResource(if (sura.meccan) R.plurals.coran_sura_mecca else R.plurals.coran_sura_medina, sura.ayas, sura.ayas),
                style = MaterialTheme.typography.bodySmall,
                color = c.inkSecondary,
            )
        }
        Spacer(Modifier.width(8.dp))
        Text(sura.arabic, style = arabic(24), maxLines = 1)
    }
}

/** D'où viennent le texte, la voix et le sens ; place prise par les sons. */
@Composable
private fun Sources(storedBytes: Long, actions: CoranActions, modifier: Modifier) {
    val c = ChildThemeColors.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SectionDivider()
        for (line in listOf(R.string.coran_source_text, R.string.coran_source_voice, R.string.coran_source_meaning, R.string.coran_private)) {
            Text(stringResource(line), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
        }
        if (storedBytes > 0) {
            val size = Formatter.formatShortFileSize(LocalContext.current, storedBytes)
            TextButton(onClick = actions::clearSounds, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(R.string.coran_clear_sounds, size), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

// --- Lecture d'une sourate --------------------------------------------------------------------

@Composable
private fun Reader(ui: CoranUi, sura: Sura, actions: CoranActions) {
    val c = ChildThemeColors.current
    BackHandler { actions.close() }
    val library = ui.library
    // Une ligne de titre précède les ayas : l'aya n est à la position n.
    val list = rememberLazyListState(initialFirstVisibleItemIndex = ui.selection?.first ?: 0)
    // « Reprendre » alors que le texte se chargeait encore : on va à l'aya dès qu'il est là.
    LaunchedEffect(library != null) {
        val aya = ui.selection?.first ?: return@LaunchedEffect
        if (library != null && list.firstVisibleItemIndex == 0) list.scrollToItem(aya)
    }
    // L'aya récitée reste à l'écran.
    LaunchedEffect(ui.listening.aya) {
        val aya = ui.listening.aya ?: return@LaunchedEffect
        if (list.layoutInfo.visibleItemsInfo.none { it.index == aya && it.offset >= 0 }) list.animateScrollToItem(aya)
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.readableWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = actions::close, modifier = Modifier.heightIn(min = 48.dp).testTag("coran-retour")) {
                Text(stringResource(R.string.coran_back), style = MaterialTheme.typography.labelMedium)
            }
            Spacer(Modifier.weight(1f))
            val smaller = TEXT_SIZES.lastOrNull { it < ui.textSize }
            val bigger = TEXT_SIZES.firstOrNull { it > ui.textSize }
            SizeButton(R.string.coran_text_smaller, R.string.coran_text_smaller_description, smaller != null) { smaller?.let(actions::textSize) }
            SizeButton(R.string.coran_text_bigger, R.string.coran_text_bigger_description, bigger != null) { bigger?.let(actions::textSize) }
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            // Place d'une ligne : la page, moins les marges de l'aya (12 + 10 dp de chaque côté).
            val lineWidth = with(LocalDensity.current) { (minOf(maxWidth, ContentMaxWidth) - 44.dp).toPx() }
            LazyColumn(
                Modifier.fillMaxSize().pinchToZoom(ui.textSize, actions::textSize).testTag("coran-lecture"), state = list, contentPadding = PaddingValues(bottom = 24.dp),
            ) {
                item {
                    Column(
                        Modifier.readableWidth().padding(horizontal = ScreenPadding, vertical = 8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(sura.arabic, style = arabic(34).copy(textAlign = TextAlign.Center), modifier = Modifier.semantics { heading() })
                        Text(sura.french, style = MaterialTheme.typography.titleMedium, color = c.inkSecondary)
                        if (library != null && sura.showsBasmala) {
                            Text(library.basmala, style = arabic(ui.textSize).copy(textAlign = TextAlign.Center), modifier = Modifier.padding(top = 8.dp).testTag("coran-basmala"))
                        }
                    }
                }
                if (library != null) itemsIndexed((1..sura.ayas).toList(), key = { _, aya -> aya }) { _, aya ->
                    val ref = AyaRef(sura.number, aya)
                    val chosen = ui.selection?.contains(aya) == true
                    val heard = ui.listening.active && ui.listening.aya == aya
                    val text = "${library.text(ref)}\u00A0${ayaMark(aya)}"
                    Column(Modifier.readableWidth().padding(horizontal = 12.dp, vertical = 2.dp)) {
                        Text(
                            text,
                            style = arabic(fittingSize(text, ui.textSize, lineWidth)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(if (heard) c.warningBg else if (chosen) c.tealSoft else MaterialTheme.colorScheme.background)
                                .clickable { actions.select(if (chosen && ui.selection?.first == ui.selection?.last) null else aya..aya) }
                                .semantics { selected = chosen }
                                .testTag("coran-aya-$aya")
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                        if (ui.showMeanings && chosen) Meanings(library, ref)
                    }
                }
            }
        }
        ListeningPanel(ui, sura, actions)
    }
}

/**
 * Zoom à deux doigts : le texte grandit ou rétrécit sous les doigts et passe à la ligne, donc rien
 * ne sort de l'écran. Un seul doigt défile ou choisit une aya, comme avant.
 */
@Composable
private fun Modifier.pinchToZoom(size: Int, onSize: (Int) -> Unit): Modifier {
    val current by rememberUpdatedState(size)
    val change by rememberUpdatedState(onSize)
    return pointerInput(Unit) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            var wanted = current.toFloat()
            do {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.changes.count { it.pressed } >= 2) {
                    wanted = (wanted * event.calculateZoom()).coerceIn(TEXT_SIZES.first().toFloat(), TEXT_SIZES.last().toFloat())
                    if (wanted.roundToInt() != current) change(wanted.roundToInt())
                    event.changes.forEach { it.consume() }
                }
            } while (event.changes.any { it.pressed })
        }
    }
}

/**
 * Taille demandée, ou la plus grande qui laisse entrer le mot le plus long de l'aya : sans cela, un
 * très grand zoom couperait ce mot en deux lignes, et ses lettres ne seraient plus liées.
 */
@Composable
private fun fittingSize(text: String, size: Int, lineWidth: Float): Int {
    val density = LocalDensity.current
    val fonts = LocalFontFamilyResolver.current
    val style = arabic(size)
    return remember(text, size, lineWidth, density) {
        var fitting = size
        while (fitting > SMALLEST_FIT) {
            val longestWord = MultiParagraphIntrinsics(
                AnnotatedString(text), style.copy(fontSize = fitting.sp), emptyList(), density, fonts,
            ).minIntrinsicWidth
            if (longestWord <= lineWidth) break
            fitting = minOf(fitting - 1, (fitting * lineWidth / longestWord).toInt())
        }
        fitting.coerceAtLeast(minOf(size, SMALLEST_FIT))
    }
}

@Composable
private fun SizeButton(label: Int, description: Int, enabled: Boolean, onClick: () -> Unit) {
    val spoken = stringResource(description)
    TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) {
        Text(stringResource(label), style = MaterialTheme.typography.titleSmall, modifier = Modifier.semantics { contentDescription = spoken })
    }
}

/** Sens des mots de l'aya, en arabe, tel que l'écrit le livre cité en source. */
@Composable
private fun Meanings(library: CoranLibrary, ref: AyaRef) {
    val c = ChildThemeColors.current
    ChildCard(Modifier.padding(vertical = 6.dp).testTag("coran-sens-${ref.aya}"), color = c.messageBg, borderColor = c.messageBorder) {
        val words = library.meanings(ref)
        // Police du téléphone : celle du Coran n'a pas la ponctuation courante (« ، » y devient un ornement).
        val explanation = arabic(20).copy(fontFamily = FontFamily.Default, lineHeight = 1.7.em)
        if (words.isEmpty()) Text(stringResource(R.string.coran_no_meaning), style = MaterialTheme.typography.bodyMedium)
        for (w in words) {
            Text(w.word, style = explanation.copy(fontSize = 24.sp, color = c.messageTitle), modifier = Modifier.fillMaxWidth())
            Text(w.meaning, style = explanation, modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ListeningPanel(ui: CoranUi, sura: Sura, actions: CoranActions) {
    val c = ChildThemeColors.current
    val chosen = ui.selection
    val now = ui.listening
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)) {
        SectionDivider()
        Column(
            // Texte très agrandi, petit écran : le panneau défile au lieu de cacher le Coran.
            Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState()).readableWidth().padding(horizontal = ScreenPadding, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val status = when (now.step) {
                ListeningStep.IDLE -> when {
                    chosen == null -> stringResource(R.string.coran_choose_hint)
                    chosen.first == chosen.last -> stringResource(R.string.coran_chosen_one, chosen.first)
                    else -> stringResource(R.string.coran_chosen_many, chosen.first, chosen.last)
                }
                ListeningStep.LOADING -> stringResource(R.string.coran_loading, now.aya ?: 1)
                ListeningStep.PLAYING -> stringResource(R.string.coran_playing, now.aya ?: 1)
                ListeningStep.YOUR_TURN -> stringResource(R.string.coran_your_turn, now.aya ?: 1)
                ListeningStep.UNAVAILABLE -> stringResource(R.string.coran_unavailable)
            }
            Text(
                status,
                style = MaterialTheme.typography.labelMedium,
                color = if (now.step == ListeningStep.YOUR_TURN) c.successInk else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.testTag("coran-etat").semantics { liveRegion = LiveRegionMode.Polite },
            )
            if (now.active) {
                PrimaryButton(stringResource(R.string.coran_stop), actions::stop, Modifier.fillMaxWidth().testTag("coran-arreter"), container = c.teal, content = c.onTeal)
            } else {
                if (chosen != null) Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.coran_until), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                    StepButton(ChildIcons.ChevronDown, R.string.coran_until_less, chosen.last > chosen.first, "coran-moins") { actions.select(chosen.first..chosen.last - 1) }
                    Text(chosen.last.toString(), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.width(48.dp))
                    StepButton(ChildIcons.ChevronUp, R.string.coran_until_more, chosen.last < sura.ayas, "coran-plus") { actions.select(chosen.first..chosen.last + 1) }
                }
                PrimaryButton(
                    stringResource(if (chosen == null) R.string.coran_listen_sura else R.string.coran_listen),
                    actions::listen, Modifier.fillMaxWidth().testTag("coran-ecouter"), icon = ChildIcons.Speaker, container = c.teal, content = c.onTeal,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    CoranChip(stringResource(R.string.coran_repeat), ui.repeat, Modifier.testTag("coran-repeter")) { actions.repeat(!ui.repeat) }
                    if (chosen != null) {
                        CoranChip(stringResource(R.string.coran_meanings), ui.showMeanings, Modifier.testTag("coran-sens")) { actions.showMeanings(!ui.showMeanings) }
                    }
                }
            }
        }
    }
}

@Composable
private fun StepButton(icon: ImageVector, description: Int, enabled: Boolean, tag: String, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.testTag(tag)) {
        Icon(icon, contentDescription = stringResource(description))
    }
}

@Composable
private fun CoranChip(text: String, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(text, style = MaterialTheme.typography.labelMedium, overflow = TextOverflow.Visible) },
        leadingIcon = if (selected) ({ Icon(ChildIcons.Check, contentDescription = null, modifier = Modifier.size(18.dp)) }) else null,
        modifier = modifier.heightIn(min = 48.dp),
        colors = FilterChipDefaults.filterChipColors(
            selectedContainerColor = c.tealSoft, selectedLabelColor = c.tealInk, selectedLeadingIconColor = c.tealInk,
        ),
    )
}

/**
 * Numéro de l'aya en chiffres arabes : la police l'entoure de son ornement (un seul dessin par numéro).
 *
 * Les chiffres gardent leur ordre (« ١ » puis « ٣ » pour 13), mais sont mis en page de droite à gauche
 * (U+202E … U+202C, invisibles) : laissés de gauche à droite, un HarfBuzz antérieur à 2.8.2
 * (anciens Android) les retourne et la police dessine 31 à la place de 13.
 */
internal fun ayaMark(aya: Int): String =
    aya.toString().map { '\u0660' + (it - '0') }.joinToString("", prefix = "\u202E", postfix = "\u202C")

/** Texte arabe dans la police du Coran : lignes hautes, pour que les voyelles ne se touchent pas. */
@Composable
private fun arabic(size: Int) = TextStyle(
    fontFamily = HafsFont,
    fontSize = size.sp,
    lineHeight = (size * 1.9f).sp,
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    color = MaterialTheme.colorScheme.onSurface,
    textAlign = TextAlign.Right,
    textDirection = TextDirection.Rtl,
    localeList = LocaleList("ar"),
)
