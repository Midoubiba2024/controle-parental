package fr.controleparental.child.ui.tabs

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.toArgb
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
import androidx.compose.ui.unit.dp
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
    val noCalt = mutableListOf<IntRange>()
    val rules = mutableListOf<RuleSpan>()
    val naturalMadd = mutableListOf<RuleSpan>()
    val plain = buildString {
        for (number in range) {
            if (isNotEmpty()) append(' ')
            val start = length
            val ref = AyaRef(sura, number)
            append(library.text(ref))
            val textEnd = length
            if (numbered) append('\u00A0').append(ayaMark(number))
            ayas += AyaPart(number, start, textEnd, length)
            val marks = library.marks(ref)
            for (word in marks.noCalt) noCalt += (start + word.first)..(start + word.last)
            for (span in marks.spans) {
                rules += RuleSpan(span.rule, start + span.start, start + span.end)
            }
            for (span in marks.naturalMadd) {
                naturalMadd += RuleSpan(span.rule, start + span.start, start + span.end)
            }
        }
    }

    /** Indices UTF-16 dans le paragraphe d’origine, sans ornement ni numéro. */
    fun words(aya: AyaPart): List<IntRange> = Regex("[^\\s\u00a0۞۩]+")
        .findAll(plain.substring(aya.start, aya.textEnd))
        .map { (aya.start + it.range.first)..(aya.start + it.range.last) }.toList()

    fun activeRules(includeNaturalMadd: Boolean): List<RuleSpan> =
        if (includeNaturalMadd) rules + naturalMadd else rules

    fun display(ink: Brush?): AnnotatedString = buildAnnotatedString {
        append(plain)
        // Uniquement les mots signalés par HarfBuzz, avec ou sans couleur.
        for (word in noCalt) {
            addStyle(SpanStyle(fontFeatureSettings = "'calt' 0"), word.first, word.last + 1)
        }
        if (ink != null) addStyle(SpanStyle(brush = ink), 0, length)
    }

    fun rulesAt(index: Int, includeNaturalMadd: Boolean = true) =
        activeRules(includeNaturalMadd).filter { index in it.start until it.end }.map { it.rule }.distinct()
}

/** Un pinceau par paragraphe. Aucun changement de style au milieu des mots.
 * La même géométrie sert aux couleurs, aux appuis et aux repères TalkBack.
 * Le masque ne contient que les encres, à huit rangées par ligne pour limiter la mémoire.
 */
private fun CoranPage.brush(layout: TextLayoutResult, base: Color, dark: Boolean, includeNaturalMadd: Boolean): Brush {
    val mask = Bitmap.createBitmap(layout.size.width, layout.lineCount * 8, Bitmap.Config.ARGB_8888)
    val scale = mask.height.toFloat() / layout.size.height
    val canvas = Canvas(mask)
    canvas.drawColor(base.toArgb())
    canvas.scale(1f, scale)
    val paint = Paint()
    for (span in activeRules(includeNaturalMadd)) {
        paint.color = span.rule.ink(dark).toInt()
        for (i in span.start until span.end) {
            if (plain[i].isWhitespace()) continue
            val box = layout.getBoundingBox(i)
            if (box.width > 0) canvas.drawRect(box.left, box.top, box.right, box.bottom, paint)
        }
    }
    val shader = BitmapShader(mask, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    shader.setLocalMatrix(Matrix().apply { setScale(1f, 1f / scale) })
    return ShaderBrush(shader)
}

/** getOffsetForPosition renvoie le curseur le plus proche, parfois APRÈS la lettre touchée. */
internal fun TextLayoutResult.letterAt(point: Offset): Int? {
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

/**
 * Rectangles de surlignage ligne par ligne : exclut l'espace de fin de ligne (cause d'un petit
 * rectangle détaché dans la marge gauche en RTL) et les marqueurs bidirectionnels invisibles,
 * sans jamais toucher au texte ni aux positions des ayas.
 */
internal fun TextLayoutResult.highlightBoxes(text: String, start: Int, end: Int): List<Rect> {
    if (start >= end || lineCount == 0) return emptyList()
    val firstLine = getLineForOffset(start)
    val lastLine = getLineForOffset((end - 1).coerceAtLeast(start))
    val boxes = mutableListOf<Rect>()
    for (line in firstLine..lastLine) {
        var lineStart = maxOf(start, getLineStart(line))
        var lineEnd = minOf(end, getLineEnd(line, visibleEnd = true))
        while (lineStart < lineEnd && text[lineStart].isWhitespace()) lineStart++
        while (lineEnd > lineStart && text[lineEnd - 1].isWhitespace()) lineEnd--
        if (lineStart >= lineEnd) continue
        var left = Float.POSITIVE_INFINITY
        var right = Float.NEGATIVE_INFINITY
        for (i in lineStart until lineEnd) {
            val ch = text[i]
            if (ch == '\u202E' || ch == '\u202C') continue
            val box = getBoundingBox(i)
            if (box.width > 0f) {
                if (box.left < left) left = box.left
                if (box.right > right) right = box.right
            }
        }
        if (left < right) {
            boxes += Rect(left, getLineTop(line), right, getLineBottom(line))
        }
    }
    return boxes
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
    val textStyle = arabic(fontSize).copy(textAlign = if (basmala) TextAlign.Center else TextAlign.Right)
    var layout by remember(page, width, textStyle, LocalDensity.current) { mutableStateOf<TextLayoutResult?>(null) }
    val result = layout
    val ink = remember(page, ui.colors, ui.naturalMadd, c.dark, textStyle, result?.size) {
        val hasRules = page.rules.isNotEmpty() || (ui.naturalMadd && page.naturalMadd.isNotEmpty())
        if (ui.colors && result != null && result.size.width > 0 && result.size.height > 0 && hasRules) {
            page.brush(result, textStyle.color, c.dark, ui.naturalMadd)
        } else null
    }
    val display = remember(page, ink) { page.display(ink) }
    val tap by rememberUpdatedState(onTap)
    val paragraph = if (basmala) Modifier else Modifier.testTag("coran-paragraphe-" + page.ayas.first().number)
    val tracked = if (basmala) paragraph else paragraph.trackParagraph(page, result)
    Box(tracked.fillMaxWidth().pointerInput(page, ui.colors, ui.naturalMadd, width, textStyle, LocalDensity.current) {
        detectTapGestures { point ->
            val at = layout?.letterAt(point) ?: return@detectTapGestures
            val aya = page.ayas.firstOrNull { at in it.start until it.end } ?: return@detectTapGestures
            tap(aya.number.takeUnless { basmala }, if (ui.colors) page.rulesAt(at, ui.naturalMadd) else emptyList())
        }
    }) {
        Text(
            display, style = textStyle,
            modifier = Modifier.fillMaxWidth().drawWithCache {
                // Le fond reste indépendant de l'encre, y compris pendant la récitation.
                val radius = CornerRadius(6.dp.toPx())
                val highlights = page.ayas.flatMap { aya ->
                    val background = when {
                        aya.number == playing -> c.warningBg
                        selection?.contains(aya.number) == true -> c.tealSoft
                        else -> return@flatMap emptyList()
                    }
                    result?.highlightBoxes(page.plain, aya.start, aya.end)?.map { it to background }.orEmpty()
                }
                onDrawWithContent {
                    for ((box, background) in highlights) {
                        drawRoundRect(background, Offset(box.left, box.top), Size(box.width, box.height), radius)
                    }
                    drawContent()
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

/**
 * Numéro de l'aya en chiffres arabes : la police l'entoure de son ornement (un seul dessin par numéro).
 *
 * Les chiffres gardent leur ordre (« ١ » puis « ٣ » pour 13), mais sont mis en page de droite à gauche
 * (U+202E … U+202C, invisibles) : laissés de gauche à droite, un HarfBuzz antérieur à 2.8.2
 * (anciens Android) les retourne et la police dessine 31 à la place de 13.
 */
internal fun ayaMark(aya: Int): String =
    aya.toString().map { '\u0660' + (it - '0') }.joinToString("", prefix = "\u202E", postfix = "\u202C")
