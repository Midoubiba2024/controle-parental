package fr.controleparental.child.ui.tabs

import android.animation.ValueAnimator
import android.content.Context
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.coran.AyaRef
import fr.controleparental.child.coran.CoranLibrary
import fr.controleparental.child.coran.Sura
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import kotlin.math.abs
import kotlinx.coroutines.launch

/** Le bas d'une ligne est de l'interligne vide : l'aya reste lisible si seul ce bord dépasse. */
internal val VISIBLE_SLACK = 6.dp

/** Effet léger de page qui tourne, entièrement coupé si le système réduit les animations. */
internal data class PageTurnEffect(val alpha: Float, val scale: Float, val rotationY: Float)

internal fun pageTurnEffect(pageOffset: Float, reducedMotion: Boolean): PageTurnEffect {
    if (reducedMotion) return PageTurnEffect(alpha = 1f, scale = 1f, rotationY = 0f)
    val distance = abs(pageOffset).coerceIn(0f, 1f)
    return PageTurnEffect(
        alpha = 1f - 0.18f * distance,
        scale = 1f - 0.03f * distance,
        rotationY = pageOffset.coerceIn(-1f, 1f) * 6f,
    )
}

internal fun animationsReduced(context: Context): Boolean =
    !ValueAnimator.areAnimatorsEnabled() ||
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) <= 0f

@Composable
internal fun rememberAnimationsReduced(): Boolean {
    val context = LocalContext.current
    var reduced by remember(context) { mutableStateOf(animationsReduced(context)) }
    DisposableEffect(context) {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                reduced = animationsReduced(context)
            }
        }
        context.contentResolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
            false,
            observer,
        )
        reduced = animationsReduced(context)
        onDispose { context.contentResolver.unregisterContentObserver(observer) }
    }
    return reduced
}

/**
 * Lecture « Comme un livre » : pages de Médine tournées de gauche à droite (comme un mushaf),
 * effet léger coupé si le système réduit les animations, défilement vertical dans la page en cas
 * de zoom, proposition des sourates précédente / suivante aux extrémités.
 */
@Composable
internal fun BookReader(
    library: CoranLibrary,
    sura: Sura,
    ranges: List<IntRange>,
    ui: CoranUi,
    lineWidth: Float,
    initialPageIndex: Int,
    full: Boolean,
    onPageChanged: (Int) -> Unit,
    actions: CoranActions,
    onRules: (List<Tajwid>) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ChildThemeColors.current
    val reducedMotion = rememberAnimationsReduced()
    val scope = rememberCoroutineScope()
    val target = ui.listening.aya.takeIf { ui.listening.active } ?: ui.selection?.first
    val initialPage = remember(sura.number, ranges) {
        val found = target?.let { t -> ranges.indexOfFirst { t in it } } ?: -1
        if (found >= 0) found else initialPageIndex.coerceIn(0, ranges.lastIndex)
    }
    val pagerState = rememberPagerState(initialPage = initialPage, pageCount = { ranges.size })
    val density = LocalDensity.current.density
    // En français (LTR), reverseLayout = true place la page suivante à gauche : glisser de gauche
    // à droite tourne vers la page suivante, comme un livre arabe. En RTL, c'est déjà le sens natif.
    val reverse = LocalLayoutDirection.current == LayoutDirection.Ltr
    // Largeur utile à l'intérieur du cadre de la page (12 dp de marge de chaque côté).
    val pageLineWidth = (lineWidth - with(LocalDensity.current) { 24.dp.toPx() }).coerceAtLeast(120f)

    LaunchedEffect(pagerState) {
        snapshotFlow { pagerState.currentPage }.collect { onPageChanged(it) }
    }

    LaunchedEffect(target, ranges, reducedMotion) {
        if (target == null) return@LaunchedEffect
        val pageIndex = ranges.indexOfFirst { target in it }
        if (pageIndex >= 0 && pageIndex != pagerState.currentPage) {
            if (reducedMotion) pagerState.scrollToPage(pageIndex)
            else pagerState.animateScrollToPage(pageIndex)
        }
    }

    Column(modifier.fillMaxWidth()) {
        val currentPage = pagerState.currentPage.coerceIn(0, ranges.lastIndex)
        val currentRange = ranges[currentPage]
        val mushafPage = library.marks(AyaRef(sura.number, currentRange.first)).page
        val hasNext = currentPage < ranges.lastIndex
        val hasPrev = currentPage > 0
        if (!full) Row(
            Modifier.readableWidth().padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            // À gauche : page suivante (sens du mushaf, de gauche à droite).
            IconButton(
                onClick = {
                    val next = (pagerState.currentPage + 1).coerceAtMost(ranges.lastIndex)
                    scope.launch {
                        if (reducedMotion) pagerState.scrollToPage(next)
                        else pagerState.animateScrollToPage(next)
                    }
                },
                enabled = hasNext,
                modifier = Modifier.heightIn(min = 48.dp).testTag("coran-page-suivante"),
            ) {
                Icon(ChildIcons.ChevronRight, stringResource(R.string.coran_page_next), Modifier.rotate(180f))
            }
            val indicator = if (ranges.size > 1) {
                stringResource(R.string.coran_page_position, mushafPage, currentPage + 1, ranges.size)
            } else {
                stringResource(R.string.coran_page_number, mushafPage)
            }
            Text(
                indicator,
                style = MaterialTheme.typography.labelMedium,
                color = c.inkSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).testTag("coran-numero-page").semantics { liveRegion = LiveRegionMode.Polite },
            )
            // À droite : page précédente.
            IconButton(
                onClick = {
                    val prev = (pagerState.currentPage - 1).coerceAtLeast(0)
                    scope.launch {
                        if (reducedMotion) pagerState.scrollToPage(prev)
                        else pagerState.animateScrollToPage(prev)
                    }
                },
                enabled = hasPrev,
                modifier = Modifier.heightIn(min = 48.dp).testTag("coran-page-precedente"),
            ) {
                Icon(ChildIcons.ChevronRight, stringResource(R.string.coran_page_previous))
            }
        }

        HorizontalPager(
            state = pagerState,
            reverseLayout = reverse,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .pinchToZoom(ui.textSize, actions::textSize)
                .testTag("coran-livre"),
        ) { pageIndex ->
            val range = ranges[pageIndex]
            val page = remember(library, sura, range) { CoranPage(library, sura.number, range) }
            val pageScroll = rememberScrollState()
            val geometry = remember(page) { SelectionGeometry() }
            var layout by remember(page, pageLineWidth, ui.textSize) { mutableStateOf<TextLayoutResult?>(null) }
            var scrollOrigin by remember { mutableStateOf(Offset.Zero) }
            var paragraphOrigin by remember { mutableStateOf(Offset.Zero) }
            val slack = with(LocalDensity.current) { VISIBLE_SLACK.toPx() }

            // En cas de zoom dans la page, ne défiler QUE si l'aya sort vraiment de la fenêtre visible.
            LaunchedEffect(target, layout, pageIndex, pagerState.currentPage) {
                if (geometry.anchor != null || pageIndex != pagerState.currentPage || target == null || target !in range) return@LaunchedEffect
                val res = layout ?: return@LaunchedEffect
                val viewport = pageScroll.viewportSize
                if (viewport <= 0) return@LaunchedEffect
                val aya = page.ayas.firstOrNull { it.number == target } ?: return@LaunchedEffect
                val ayaTop = paragraphOrigin.y + res.getLineTop(res.getLineForOffset(aya.start))
                val ayaBottom = paragraphOrigin.y + res.getLineBottom(res.getLineForOffset(aya.end - 1))
                val visibleTop = scrollOrigin.y
                val visibleBottom = scrollOrigin.y + viewport
                when {
                    ayaTop < visibleTop -> pageScroll.scrollBy(ayaTop - visibleTop)
                    // Une aya plus haute que la fenêtre se lit depuis son début.
                    ayaBottom > visibleBottom + slack ->
                        pageScroll.scrollBy(minOf(ayaBottom - visibleBottom, ayaTop - visibleTop))
                }
            }

            val shape = RoundedCornerShape(16.dp)
            SelectionSurface(
                Modifier
                    .fillMaxSize()
                    .readableWidth()
                    .padding(horizontal = 12.dp, vertical = 6.dp)
                    .graphicsLayer {
                        val offset = (pagerState.currentPage - pageIndex) + pagerState.currentPageOffsetFraction
                        val effect = pageTurnEffect(offset, reducedMotion)
                        alpha = effect.alpha
                        scaleX = effect.scale
                        scaleY = effect.scale
                        rotationY = effect.rotationY
                        cameraDistance = 14f * density
                    }
                    .clip(shape)
                    .background(MaterialTheme.colorScheme.surface)
                    .border(1.dp, c.border, shape),
                geometry, pageScroll, ui.selection, {
                    onRules(emptyList())
                    actions.select(it)
                },
            ) {
                Column(
                    Modifier
                        .fillMaxSize()
                        .onGloballyPositioned { scrollOrigin = it.positionInRoot() }
                        .verticalScroll(pageScroll)
                        .padding(horizontal = 12.dp, vertical = 12.dp)
                        .testTag("coran-page-contenu-$pageIndex"),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (!full && pageIndex == 0 && sura.number > 1) {
                        AdjacentSuraCard(
                            label = stringResource(R.string.coran_prev_sura),
                            sura = ui.index.sura(sura.number - 1),
                            tag = "coran-sourate-precedente",
                            onClick = { actions.open(sura.number - 1, null) },
                        )
                        Spacer(Modifier.height(8.dp))
                    }
                    if (pageIndex == 0) {
                        SuraName(sura, title = true)
                        if (sura.showsBasmala) {
                            val basmala = remember(library) { CoranPage(library, 1, 1..1, numbered = false) }
                            PageParagraph(basmala, ui, pageLineWidth, basmala = true) { _, touched -> onRules(touched) }
                        }
                    }
                    Box(Modifier.fillMaxWidth().onGloballyPositioned { paragraphOrigin = it.positionInRoot() }) {
                        PageParagraph(page, ui, pageLineWidth, onLayout = { layout = it }) { aya, touched ->
                            geometry.handles = false
                            onRules(touched)
                            if (aya != null) actions.select(if (ui.selection == (aya..aya)) null else aya..aya)
                        }
                    }
                    if (ui.showMeanings) for (aya in range) {
                        if (ui.selection?.contains(aya) == true) Meanings(library, AyaRef(sura.number, aya))
                    }
                    if (!full && pageIndex == ranges.lastIndex && sura.number < ui.index.suras.size) {
                        Spacer(Modifier.height(12.dp))
                        AdjacentSuraCard(
                            label = stringResource(R.string.coran_next_sura),
                            sura = ui.index.sura(sura.number + 1),
                            tag = "coran-sourate-suivante",
                            onClick = { actions.open(sura.number + 1, null) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun AdjacentSuraCard(label: String, sura: Sura, tag: String, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    ChildCard(
        modifier = Modifier
            .fillMaxWidth()
            .testTag(tag)
            .clip(MaterialTheme.shapes.large)
            .clickable(role = Role.Button, onClick = onClick),
        color = c.tealSoft,
        contentColor = c.tealInk,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.labelMedium, color = c.tealInk)
                Text(sura.phonetic, style = MaterialTheme.typography.bodyMedium, color = c.tealInk)
            }
            Text(sura.arabic, style = arabic(24).copy(color = c.tealInk))
        }
    }
}
