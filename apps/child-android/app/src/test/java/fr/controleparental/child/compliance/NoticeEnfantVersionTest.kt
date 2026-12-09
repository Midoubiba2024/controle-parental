package fr.controleparental.child.compliance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 21 — Les notices EMBARQUÉES dans l'app (écran d'accord, res/values/notices_enfant.xml)
 * sont celles de docs/legal/notice-enfant-*.md : même version, mêmes lignes. Quand un lot
 * change les textes légaux (ou monte leur version), ce test échoue tant que l'app n'a pas
 * été mise à jour : `cd apps/parent-web && npm run legal:export`.
 */
class NoticeEnfantVersionTest {

    private val docs = mapOf(
        "child6" to "docs/legal/notice-enfant-6-10-ans.md",
        "child11" to "docs/legal/notice-enfant-11-ans-et-plus.md",
    )

    private fun mdVersion(md: String): String =
        Regex("""^Version du (\S+)\.""", RegexOption.MULTILINE).find(md)?.groupValues?.get(1) ?: error("version absente")

    @Test fun memeVersionQueLesNoticesEtLaConsole() {
        val app = RepoFiles.androidStrings().getValue("notice_version")
        for ((_, path) in docs) assertEquals("version de $path", mdVersion(RepoFiles.text(path)), app)
        val console = Regex("""LEGAL_VERSION = "([^"]+)"""").find(RepoFiles.text("apps/parent-web/src/lib/legal.ts"))!!.groupValues[1]
        assertEquals("version de la console (LEGAL_VERSION)", console, app)
    }

    @Test fun memesLignesQueLesNotices() {
        val strings = RepoFiles.androidStrings()
        for ((doc, path) in docs) {
            val md = RepoFiles.text(path).lines()
            val title = md.first { it.startsWith("# ") }.removePrefix("# ")
            assertEquals("titre de $path", title, strings.getValue("notice_${doc}_title"))
            val start = md.indexOfFirst { it.startsWith("Version du ") }
            val expected = md.drop(start + 1).filter { it.isNotBlank() }
            val actual = RepoFiles.androidArray("notices_enfant.xml", "notice_${doc}_lines")
            assertTrue("notice $doc vide ?", expected.size > 5)
            assertEquals("lignes de $path (npm run legal:export)", expected, actual)
        }
    }
}
