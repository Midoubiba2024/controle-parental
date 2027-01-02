package fr.controleparental.child.coran

/** Codes de la couche de repères produite par outils/coran/tajwid.py. */
enum class Tajwid(val code: Char) {
    MADD_2('2'), MADD_45('4'), MUNFASIL('F'), MADD_6('6'), STOP('A'), GHUNNA('G'),
    IDGHAM('D'), IDGHAM_PLAIN('P'), MUTAJANISAYN('J'), MUTAQARIBAYN('R'), IDGHAM_SHAF('M'),
    IKHFA('K'), IKHFA_SHAF('H'), IQLAB('I'), QALQALA('Q'), SILENT('S'), WASL('W'), SOLAR('L'),
}

data class RuleSpan(val rule: Tajwid, val start: Int, val end: Int)

data class AyaMarks(
    val page: Int,
    val spans: List<RuleSpan>,
    val noCalt: List<IntRange> = emptyList(),
    val naturalMadd: List<RuleSpan> = emptyList(),
) {
    companion object {
        private val codes = Tajwid.entries.associateBy { it.code }

        fun parse(line: String, text: String): AyaMarks {
            fun boundary(at: Int) = at == text.length ||
                (text[at].category != CharCategory.NON_SPACING_MARK && text[at] !in "ۥۦ")
            val fields = line.split(' ')
            val page = fields.first().toInt()
            require(page in 1..604)
            val spans = mutableListOf<RuleSpan>()
            val noCalt = mutableListOf<IntRange>()
            val naturalMadd = mutableListOf<RuleSpan>()
            for (token in fields.drop(1)) {
                val from = token.substring(1, token.indexOf(':')).toInt()
                val to = token.substringAfter(':').toInt()
                require(from >= 0 && from < to && to <= text.length && boundary(from) && boundary(to))
                when (token.first()) {
                    'X' -> {
                        require((from == 0 || text[from - 1].isWhitespace()) && (to == text.length || text[to].isWhitespace()))
                        noCalt += from until to
                    }
                    'N' -> naturalMadd += RuleSpan(Tajwid.MADD_2, from, to)
                    else -> spans += RuleSpan(codes.getValue(token.first()), from, to)
                }
            }
            return AyaMarks(page, spans, noCalt, naturalMadd)
        }
    }
}
