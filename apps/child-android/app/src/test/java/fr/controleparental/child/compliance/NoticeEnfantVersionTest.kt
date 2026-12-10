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
        // Les notices enfant ont leur propre version (CHILD_NOTICE_VERSION), jamais antérieure à
        // celle des textes du parent (LEGAL_VERSION) : la monter redemande l'avis de l'enfant.
        val legal = RepoFiles.text("apps/parent-web/src/lib/legal.ts")
        val child = Regex("""CHILD_NOTICE_VERSION = "([^"]+)"""").find(legal)!!.groupValues[1]
        val parent = Regex("""LEGAL_VERSION = "([^"]+)"""").find(legal)!!.groupValues[1]
        assertEquals("version des notices enfant de la console (CHILD_NOTICE_VERSION)", child, app)
        assertTrue("CHILD_NOTICE_VERSION $child antérieure à LEGAL_VERSION $parent", child >= parent)
    }

    @Test fun appelEnCoursDitALEnfant() {
        // Sonnerie ou verrouillage pendant un appel : le parent voit que le téléphone était
        // occupé (ring_in_call, lock_in_call). L'enfant le lit dans sa notice et dans « Mes
        // données », avec ce que le parent ne voit jamais.
        val strings = RepoFiles.androidStrings()
        val textes = docs.mapValues { (doc, _) -> RepoFiles.androidArray("notices_enfant.xml", "notice_${doc}_lines").joinToString(" ") } +
            mapOf("Mes données (shared_messages)" to strings.getValue("shared_messages"))
        for ((ou, texte) in textes) {
            assertTrue("$ou : « occupé » absent", "occupé" in texte)
            assertTrue("$ou : « jamais avec qui tu parles » absent", "jamais avec qui tu parles" in texte)
        }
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
