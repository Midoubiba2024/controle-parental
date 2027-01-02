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
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import androidx.compose.material3.TextButton
import fr.controleparental.child.ui.components.SectionDivider
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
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
    spread: Boolean,
    previous: () -> Unit,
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
    val step = if (spread) 2 else 1
    val pagerState = rememberPagerState(initialPage = initialPage / step, pageCount = { (ranges.size + step - 1) / step })
    val density = LocalDensity.current.density
    // En français (LTR), reverseLayout = true place la page suivante à gauche : glisser de gauche
    // à droite tourne vers la page suivante, comme un livre arabe. En RTL, c'est déjà le sens natif.
    val reverse = LocalLayoutDirection.current == LayoutDirection.Ltr
    LaunchedEffect(pagerState) {
        snapshotFlow { pagerState.currentPage }.collect { onPageChanged(it * step) }
    }

    LaunchedEffect(target, ranges, reducedMotion) {
        if (target == null) return@LaunchedEffect
        val index = ranges.indexOfFirst { target in it }
        if (index < 0) return@LaunchedEffect
        val sheet = index / step
        if (sheet != pagerState.currentPage) {
            if (reducedMotion) pagerState.scrollToPage(sheet) else pagerState.animateScrollToPage(sheet)
        }
    }

    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        val current = pagerState.currentPage * step
        fun number(index: Int) = library.marks(AyaRef(sura.number, ranges[index].first)).page
        val first = number(current)
        val last = number(minOf(current + step - 1, ranges.lastIndex))
        fun turn(delta: Int) {
            val next = pagerState.currentPage + delta
            if (next !in 0 until pagerState.pageCount) return
            scope.launch {
                if (reducedMotion) pagerState.scrollToPage(next) else pagerState.animateScrollToPage(next)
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
        ) { sheet ->
            val start = sheet * step
            Row(
                Modifier.fillMaxSize().padding(horizontal = if (full) 0.dp else 10.dp, vertical = if (full) 0.dp else 5.dp)
                    .graphicsLayer {
                        val offset = (pagerState.currentPage - sheet) + pagerState.currentPageOffsetFraction
                        val effect = pageTurnEffect(offset, reducedMotion)
                        alpha = effect.alpha
                        scaleX = effect.scale
                        scaleY = effect.scale
                        rotationY = effect.rotationY
                        cameraDistance = 14f * density
                    }.then(if (full) Modifier else Modifier.clip(RoundedCornerShape(20.dp))
                        .background(MaterialTheme.colorScheme.surface).border(1.dp, c.border, RoundedCornerShape(20.dp))),
            ) {
                // La page la plus petite se trouve à droite du pli.
                val end = minOf(start + step - 1, ranges.lastIndex)
                for (pageIndex in (if (reverse) end downTo start else start..end)) {
                    if (pageIndex != (if (reverse) end else start)) {
                        Box(Modifier.fillMaxSize().weight(0.005f).background(c.border))
                    }
                    BoxWithConstraints(Modifier.weight(1f).fillMaxSize()) {
                        val pageLineWidth = with(LocalDensity.current) { (maxWidth - 28.dp).toPx() }
                        BookPage(library, sura, ranges, pageIndex, ui, pageLineWidth, full,
                            sheet == pagerState.currentPage, target, reducedMotion, previous, actions, onRules)
                    }
                }
            }
        }
        SectionDivider()
        val indicator = when {
            full && last == first -> stringResource(R.string.coran_number_total, first)
            last != first -> stringResource(R.string.coran_pages_pair, first, last)
            ranges.size > 1 -> stringResource(R.string.coran_page_position, first, current + 1, ranges.size)
            else -> stringResource(R.string.coran_page_number, first)
        }
        val hasPrev = current > 0
        val hasNext = current + step < ranges.size
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val tight = maxWidth < 390.dp || LocalDensity.current.fontScale > 1.2f
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                PageArrow(true, hasNext, if (hasNext && !tight) number(current + step) else null) { turn(1) }
                Text(
                    indicator, style = MaterialTheme.typography.labelMedium.capped(), color = c.inkSecondary,
                    textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).testTag("coran-numero-page").semantics { liveRegion = LiveRegionMode.Polite },
                )
                PageArrow(false, hasPrev, if (hasPrev && !tight) number(current - 1) else null) { turn(-1) }
            }
        }
    }
}

@Composable
private fun PageArrow(next: Boolean, enabled: Boolean, number: Int?, action: () -> Unit) {
    val c = ChildThemeColors.current
    val tag = if (next) "coran-page-suivante" else "coran-page-precedente"
    val label = stringResource(if (next) R.string.coran_page_next else R.string.coran_page_previous)
    TextButton(onClick = action, enabled = enabled, contentPadding = PaddingValues(horizontal = 6.dp),
        modifier = Modifier.heightIn(min = 48.dp).background(c.neutralBg, RoundedCornerShape(14.dp)).testTag(tag)) {
        if (next) Icon(ChildIcons.ChevronRight, label, Modifier.rotate(180f).size(20.dp))
        if (number != null) Text(stringResource(R.string.coran_page_number, number), style = MaterialTheme.typography.labelMedium)
        if (!next) Icon(ChildIcons.ChevronRight, label, Modifier.size(20.dp))
    }
}

@Composable
private fun BookPage(
    library: CoranLibrary, sura: Sura, ranges: List<IntRange>, pageIndex: Int, ui: CoranUi,
    pageLineWidth: Float, full: Boolean, visible: Boolean, target: Int?, reducedMotion: Boolean,
    previous: () -> Unit, actions: CoranActions, onRules: (List<Tajwid>) -> Unit,
) {
    val c = ChildThemeColors.current
    val scope = rememberCoroutineScope()
    val range = ranges[pageIndex]
    val mushaf = library.marks(AyaRef(sura.number, range.first)).page
    val page = remember(library, sura, range) { CoranPage(library, sura.number, range) }
    val pageScroll = rememberScrollState()
    val geometry = remember(page) { SelectionGeometry() }
    var layout by remember(page, pageLineWidth, ui.textSize) { mutableStateOf<TextLayoutResult?>(null) }
    var scrollOrigin by remember { mutableStateOf(Offset.Zero) }
    var paragraphOrigin by remember { mutableStateOf(Offset.Zero) }
    val slack = with(LocalDensity.current) { VISIBLE_SLACK.toPx() }
    val scrollable = pageScroll.maxValue > 0 && pageScroll.maxValue < Int.MAX_VALUE
    val moreBelow = scrollable && pageScroll.value < pageScroll.maxValue - 4

    // En cas de zoom dans la page, ne défiler QUE si l'aya sort vraiment de la fenêtre visible.
    LaunchedEffect(target, layout, pageIndex, visible) {
        if (geometry.anchor != null || !visible || target == null || target !in range) return@LaunchedEffect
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

    Column(Modifier.fillMaxSize()) {
        SelectionSurface(
            Modifier.weight(1f).fillMaxWidth().testTag("coran-page-zone-$pageIndex").drawWithContent {
                drawContent()
                if (pageScroll.maxValue > 0 && pageScroll.maxValue < Int.MAX_VALUE) {
                    val track = size.height - 24.dp.toPx()
                    val length = track * size.height / (size.height + pageScroll.maxValue)
                    val top = 12.dp.toPx() + (track - length) * pageScroll.value / pageScroll.maxValue
                    drawRoundRect(c.inkSecondary.copy(alpha = 0.5f), Offset(5.dp.toPx(), top),
                        Size(3.dp.toPx(), length), CornerRadius(2.dp.toPx()))
                }
            },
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
                    .padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 16.dp)
                    .testTag("coran-page-contenu-$pageIndex"),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (!full || LocalDensity.current.fontScale > 1.25f || pageLineWidth < with(LocalDensity.current) { 352.dp.toPx() }) {
                    PageHeading(sura, range, mushaf, pageLineWidth)
                }
                if (pageIndex == 0 && sura.showsBasmala) {
                    val basmala = remember(library) { CoranPage(library, 1, 1..1, numbered = false) }
                    PageParagraph(basmala, ui, pageLineWidth, basmala = true) { _, touched -> onRules(touched) }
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
                if (!full && pageIndex == 0 && sura.number > 1) {
                    Spacer(Modifier.height(12.dp))
                    AdjacentSuraCard(
                        label = stringResource(R.string.coran_prev_sura),
                        sura = ui.index.sura(sura.number - 1),
                        tag = "coran-sourate-precedente",
                        onClick = previous,
                    )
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
        if (scrollable) {
            val hint = stringResource(R.string.coran_page_more, mushaf)
            Row(
                Modifier
                    .fillMaxWidth()
                    .alpha(if (moreBelow) 1f else 0f)
                    .then(
                        if (moreBelow) {
                            Modifier
                                .clickable(role = Role.Button) {
                                    val step = (pageScroll.viewportSize * 0.6f).coerceAtLeast(120f)
                                    scope.launch {
                                        if (reducedMotion) pageScroll.scrollBy(step) else pageScroll.animateScrollBy(step)
                                    }
                                }
                                .testTag("coran-suite-page")
                        } else {
                            Modifier.clearAndSetSemantics {}
                        },
                    )
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(ChildIcons.ChevronDown, contentDescription = null, tint = c.inkSecondary, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text(
                    hint,
                    style = MaterialTheme.typography.bodySmall.capped(),
                    color = c.inkSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun TextStyle.capped(maxScale: Float = 1.35f): TextStyle {
    val scale = LocalDensity.current.fontScale
    if (scale <= maxScale) return this
    val ratio = maxScale / scale
    return copy(
        fontSize = if (fontSize.isSp) (fontSize.value * ratio).sp else fontSize,
        lineHeight = if (lineHeight.isSp) (lineHeight.value * ratio).sp else lineHeight,
    )
}

@Composable
private fun PageHeading(sura: Sura, range: IntRange, number: Int, pageLineWidth: Float) {
    val c = ChildThemeColors.current
    val compactHeading = LocalDensity.current.fontScale > 1.25f || pageLineWidth < with(LocalDensity.current) { 300.dp.toPx() }
    if (compactHeading) {
        Column(Modifier.fillMaxWidth().padding(bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    sura.arabic,
                    style = arabic(21),
                    maxLines = 1,
                    modifier = Modifier.testTag("coran-entete-arabe"),
                )
                Spacer(Modifier.weight(1f))
                Text(
                    stringResource(R.string.coran_page_number, number),
                    style = MaterialTheme.typography.bodySmall.capped(),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier.background(c.neutralBg, RoundedCornerShape(20.dp)).padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
            Text(
                sura.phonetic,
                style = MaterialTheme.typography.bodySmall,
                color = c.inkSecondary,
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth().testTag("coran-entete-phonetique"),
            )
        }
    } else {
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            val label = if (range.first == 1) stringResource(R.string.coran_book_heading, sura.phonetic, sura.ayas)
                else stringResource(R.string.coran_page_continued, sura.phonetic, range.first, range.last)
            Text(
                label,
                Modifier.weight(1f).testTag("coran-entete-phonetique"),
                style = MaterialTheme.typography.bodySmall,
                color = c.inkSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.width(8.dp))
            Text(
                sura.arabic,
                style = arabic(23),
                maxLines = 1,
                textAlign = TextAlign.Center,
                modifier = Modifier.testTag("coran-entete-arabe"),
            )
            Spacer(Modifier.width(8.dp))
            Text(
                stringResource(R.string.coran_page_number, number),
                style = MaterialTheme.typography.labelMedium,
                maxLines = 1,
                softWrap = false,
                modifier = Modifier.background(c.neutralBg, RoundedCornerShape(20.dp)).padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
    }
    SectionDivider()
    Spacer(Modifier.height(6.dp))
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
