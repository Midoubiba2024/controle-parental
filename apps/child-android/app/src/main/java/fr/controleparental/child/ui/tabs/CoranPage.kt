package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.withSaveLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.getTextLayoutResult
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import fr.controleparental.child.coran.AyaRef
import fr.controleparental.child.coran.CoranLibrary
import fr.controleparental.child.coran.RuleSpan
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.ui.theme.ChildThemeColors
import fr.controleparental.child.ui.theme.ink
import kotlin.math.roundToInt

internal data class AyaPart(val number: Int, val start: Int, val textEnd: Int, val end: Int)

internal class CoranPage(library: CoranLibrary, sura: Int, range: IntRange, numbered: Boolean = true) {
    val ayas = mutableListOf<AyaPart>()
    val rules = mutableListOf<RuleSpan>()
    val plain = buildString {
        for (number in range) {
            if (isNotEmpty()) append(' ')
            val start = length
            val ref = AyaRef(sura, number)
            append(library.text(ref))
            val textEnd = length
            if (numbered) append('\u00A0').append(ayaMark(number))
            ayas += AyaPart(number, start, textEnd, length)
            for (span in library.marks(ref).spans) {
                rules += RuleSpan(span.rule, start + span.start, start + span.end)
            }
        }
    }

    fun display(dark: Boolean): AnnotatedString = buildAnnotatedString {
        append(plain)
        // Android place les lettres et leurs signes ensemble, y compris après justification.
        for (span in rules) {
            addStyle(SpanStyle(color = Color(span.rule.ink(dark))), span.start, span.end)
        }
    }

    fun rulesAt(index: Int) = rules.filter { index in it.start until it.end }.map { it.rule }.distinct()
}

/** getOffsetForPosition renvoie le curseur le plus proche, parfois APRÈS la lettre touchée. */
private fun TextLayoutResult.letterAt(point: Offset): Int? {
    val line = getLineForVerticalPosition(point.y)
    if (point.x !in getLineLeft(line)..getLineRight(line)) return null
    val cursor = getOffsetForPosition(point)
    val start = getLineStart(line)
    val end = getLineEnd(line)
    for (i in cursor.coerceAtMost(end - 1) downTo start) {
        val box = getBoundingBox(i)
        if (point.x in box.left..box.right && box.width > 0) return i
        if (i < cursor && box.width > 0) break
    }
    return cursor.takeIf { it in start until end }
}

@Composable
internal fun PageParagraph(
    page: CoranPage, ui: CoranUi, width: Float, basmala: Boolean = false,
    onLayout: (TextLayoutResult) -> Unit = {},
    onTap: (Int?, List<Tajwid>) -> Unit,
) {
    val c = ChildThemeColors.current
    val selection = ui.selection.takeUnless { basmala }
    val playing = ui.listening.aya.takeIf { ui.listening.active && !basmala }
    val fontSize = fittingSize(page.plain, ui.textSize, width)
    val textStyle = arabic(fontSize).copy(textAlign = if (basmala) TextAlign.Center else TextAlign.Justify)
    var layout by remember(page, width, textStyle, LocalDensity.current) { mutableStateOf<TextLayoutResult?>(null) }
    val result = layout
    val display = remember(page, c.dark) { page.display(c.dark) }
    val tap by rememberUpdatedState(onTap)
    val paragraph = if (basmala) Modifier else Modifier.testTag("coran-paragraphe-" + page.ayas.first().number)
    Box(paragraph.fillMaxWidth().pointerInput(page, ui.colors, width, textStyle, LocalDensity.current) {
        detectTapGestures { point ->
            val at = layout?.letterAt(point) ?: return@detectTapGestures
            val aya = page.ayas.firstOrNull { at in it.start until it.end } ?: return@detectTapGestures
            tap(aya.number.takeUnless { basmala }, if (ui.colors) page.rulesAt(at) else emptyList())
        }
    }) {
        Text(
            display, style = textStyle,
            modifier = Modifier.fillMaxWidth().drawWithCache {
                // Le fond reste indépendant de l'encre, y compris pendant la récitation.
                val highlights = page.ayas.mapNotNull { aya ->
                    val background = when {
                        aya.number == playing -> c.warningBg
                        selection?.contains(aya.number) == true -> c.tealSoft
                        else -> return@mapNotNull null
                    }
                    result?.getPathForRange(aya.start, aya.end)?.let { it to background }
                }
                // Une seule mise en page. Retirer les changements d'encre ferait recalculer
                // les ligatures par Android. En monochrome on teinte les glyphes déjà formés.
                val mono = if (ui.colors) null else Paint().apply { colorFilter = ColorFilter.tint(textStyle.color) }
                onDrawWithContent {
                    for ((path, background) in highlights) drawPath(path, background)
                    if (mono == null) drawContent()
                    else drawContext.canvas.withSaveLayer(Rect(Offset.Zero, size), mono) { drawContent() }
                }
            }.then(
                if (basmala) Modifier.testTag("coran-basmala") else Modifier.clearAndSetSemantics {}
            ),
            onTextLayout = { layout = it; onLayout(it) },
        )
        // Un point de navigation par aya pour TalkBack. La zone correspond au début de l'aya
        // sur sa première ligne. Le toucher direct utilise tout le paragraphe, numéro inclus.
        if (!basmala && result != null) for (aya in page.ayas) {
            val line = result.getLineForOffset(aya.start)
            val last = minOf(aya.end, result.getLineEnd(line, visibleEnd = true))
            val firstBox = result.getBoundingBox(aya.start)
            val endBox = result.getBoundingBox(maxOf(aya.start, last - 1))
            val left = minOf(firstBox.left, endBox.left)
            val right = maxOf(firstBox.right, endBox.right)
            with(LocalDensity.current) {
                Box(Modifier.offset { IntOffset(left.roundToInt(), firstBox.top.roundToInt()) }
                    .requiredSize((right - left).coerceAtLeast(1f).toDp(), firstBox.height.toDp())
                    .testTag("coran-aya-" + aya.number)
                    .semantics {
                        text = display.subSequence(aya.start, aya.end)
                        selected = selection?.contains(aya.number) == true
                        onClick { tap(aya.number, emptyList()); true }
                        getTextLayoutResult { it.add(result); true }
                    })
            }
        }
    }
}

/** Numéro de l'aya en chiffres arabes : la police l'entoure de son ornement. */
internal fun ayaMark(aya: Int): String = aya.toString().map { '\u0660' + (it - '0') }.joinToString("")
