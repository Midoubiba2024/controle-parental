package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import fr.controleparental.child.ui.theme.ChildThemeColors

/** La sélection survit au recyclage du premier paragraphe pendant un glissement. */
internal class SelectionGeometry {
    data class Paragraph(val origin: Offset, val layout: TextLayoutResult)
    val visible = mutableStateMapOf<CoranPage, Paragraph>()
    var origin by mutableStateOf(Offset.Zero)
    var height by mutableStateOf(0)
    var anchor by mutableStateOf<Int?>(null)
    var finger by mutableStateOf(Offset.Zero)
    var handles by mutableStateOf(false)

    fun numberAt(point: Offset, snap: Boolean): Int? {
        for ((page, paragraph) in visible) {
            val pos = point + origin - paragraph.origin
            val layout = paragraph.layout
            if (pos.y < 0 || pos.y >= layout.size.height) continue
            val at = layout.letterAt(pos) ?: if (snap) layout.getOffsetForPosition(pos) else continue
            return page.ayas.firstOrNull { at in it.start until it.end }?.number
                ?: if (snap) page.ayas.lastOrNull { it.start <= at }?.number else null
        }
        return null
    }

    fun handle(number: Int, start: Boolean): Offset? {
        for ((page, paragraph) in visible) {
            val aya = page.ayas.firstOrNull { it.number == number } ?: continue
            val index = when {
                start -> aya.start
                aya.end - 1 > aya.start && page.plain[aya.end - 1] == '\u202C' -> aya.end - 2
                else -> aya.end - 1
            }
            val box = paragraph.layout.getBoundingBox(index)
            val anchor = if (start) {
                Offset(box.right, box.top + (box.bottom - box.top) * 0.12f)
            } else {
                Offset(box.left, box.top + (box.bottom - box.top) * 0.78f)
            }
            val point = anchor + paragraph.origin - origin
            return point.takeIf { it.y in 0f..height.toFloat() }
        }
        return null
    }
}

private val LocalSelection = staticCompositionLocalOf<SelectionGeometry?> { null }

@Composable
internal fun Modifier.trackParagraph(page: CoranPage, result: TextLayoutResult?): Modifier {
    val positions = LocalSelection.current ?: return this
    DisposableEffect(positions, page) { onDispose { positions.visible.remove(page) } }
    return onGloballyPositioned {
        if (result != null) positions.visible[page] = SelectionGeometry.Paragraph(it.positionInRoot(), result)
    }
}

@Composable
internal fun SelectionSurface(
    modifier: Modifier,
    geometry: SelectionGeometry,
    scroll: ScrollableState,
    selection: IntRange?,
    select: (IntRange) -> Unit,
    content: @Composable () -> Unit,
) {
    val chosen by rememberUpdatedState(selection)
    val update by rememberUpdatedState(select)
    val edge = with(LocalDensity.current) { 40.dp.toPx() }
    val color = ChildThemeColors.current.teal
    if (selection == null) LaunchedEffect(geometry) { geometry.handles = false }

    fun extend() {
        val fixed = geometry.anchor ?: return
        val point = geometry.finger
        val end = geometry.numberAt(point.copy(y = point.y.coerceIn(0f, (geometry.height - 1).coerceAtLeast(0).toFloat())), true)
            ?: return
        val range = minOf(fixed, end)..maxOf(fixed, end)
        if (range != chosen) update(range)
    }

    LaunchedEffect(geometry, geometry.anchor, scroll, edge) {
        while (geometry.anchor != null) {
            withFrameNanos { }
            val y = geometry.finger.y
            val speed = when {
                y < edge -> y - edge
                y > geometry.height - edge -> y - geometry.height + edge
                else -> continue
            }
            if (scroll.scrollBy(speed.coerceIn(-edge, edge) * 0.18f) != 0f) extend()
        }
    }

    Box(modifier.clipToBounds().onGloballyPositioned {
        geometry.origin = it.positionInRoot()
        geometry.height = it.size.height
    }.drawWithContent {
        drawContent()
        val range = chosen
        if (geometry.handles && range != null) {
            val radius = 5.dp.toPx()
            for (start in listOf(true, false)) {
                val point = geometry.handle(if (start) range.first else range.last, start) ?: continue
                val dy = (if (start) -4 else 3).dp.toPx()
                val cx = point.x.coerceIn(radius, (size.width - radius).coerceAtLeast(radius))
                val cy = (point.y + dy).coerceIn(radius, (size.height - radius).coerceAtLeast(radius))
                val center = Offset(cx, cy)
                drawLine(color, point, center, 2.5.dp.toPx())
                drawCircle(color, radius, center)
            }
        }
    }.pointerInput(geometry) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val range = chosen
            fun near(number: Int, start: Boolean): Boolean {
                val handle = geometry.handle(number, start) ?: return false
                return (handle - down.position).getDistance() <= 24.dp.toPx()
            }
            val fixed = when {
                !geometry.handles || range == null -> null
                near(range.first, true) -> range.last
                near(range.last, false) -> range.first
                else -> null
            }
            if (fixed != null) {
                down.consume()
                geometry.anchor = fixed
                geometry.finger = down.position
            } else {
                val number = geometry.numberAt(down.position, false) ?: return@awaitEachGesture
                // Le paragraphe traite le down au passage Main pour l’appui simple.
                // L’attente longue commence au mouvement suivant, après ce passage.
                awaitPointerEvent(PointerEventPass.Main)
                val press = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
                geometry.anchor = number
                geometry.finger = press.position
                geometry.handles = true
                update(number..number)
            }
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.singleOrNull { it.id == down.id } ?: break
                    if (event.changes.size > 1) break
                    change.consume()
                    if (!change.pressed) break
                    geometry.finger = change.position
                    extend()
                }
            } finally {
                geometry.anchor = null
            }
        }
    }) {
        CompositionLocalProvider(LocalSelection provides geometry, content = content)
    }
}
