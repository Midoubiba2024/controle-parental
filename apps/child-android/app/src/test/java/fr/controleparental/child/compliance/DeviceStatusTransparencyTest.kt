package fr.controleparental.child.compliance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Relecture du LOT 21 (constats 2 et 14) — tout ce que l'appli ENVOIE dans `device_status`
 * est dit à l'enfant (« Mes données » : `shared_device`) et figure sur la carte jumelle de la
 * console (`views.overview.transparency.see.device`). Une colonne ajoutée sans texte fait
 * échouer ce test : c'est ainsi que l'écart d'heure (`clock_shift_minutes`, LOT 21) avait été
 * envoyé au parent sans que l'enfant le sache. Ce qui touche à l'heure ou à la batterie est
 * aussi dans les deux notices enfant.
 */
class DeviceStatusTransparencyTest {

    private val data = "apps/child-android/app/src/main/java/fr/controleparental/child/data"

    /** Colonnes techniques (identifiants, horodatage du relevé) : pas une donnée sur l'enfant. */
    private val technical = setOf("family_id", "child_id", "device_id", "captured_at")

    /** Colonne → ce que les textes doivent en dire ; `notices` : aussi dans les deux notices enfant. */
    private data class Said(val concept: Regex, val notices: Boolean = false)

    private val autorisations = Said(Regex("autorisations"))
    private val contract = mapOf(
        "battery_level" to Said(Regex("batterie"), notices = true),
        "is_charging" to Said(Regex("batterie")),
        "storage_total_bytes" to Said(Regex("stockage|place libre|espace libre")),
        "storage_free_bytes" to Said(Regex("stockage|place libre|espace libre")),
        "perm_usage_access" to autorisations,
        "perm_overlay" to autorisations,
        "perm_notifications" to autorisations,
        "perm_location" to autorisations,
        "perm_device_admin" to autorisations,
        "battery_unrestricted" to autorisations,
        "is_device_owner" to autorisations,
        "supervision_state" to autorisations,
        "clock_shift_minutes" to Said(Regex("heure (du téléphone|de ton appareil).{0,40}changée|son heure a été changée"), notices = true),
    )

    /**
     * Colonnes écrites dans `device_status` : lignes réduites (StatusRows) et relevé complet
     * (MetricsCollector). Les `put(CONSTANTE, …)` sont résolus d'après les `const val` des deux
     * fichiers (relecture N9 : `clock_shift_minutes` passe par une constante).
     */
    private fun sentColumns(): Set<String> {
        val rows = RepoFiles.text("$data/StatusRows.kt")
        val metrics = RepoFiles.text("$data/MetricsCollector.kt")
        val block = metrics.substring(metrics.indexOf("val statusArr"), metrics.indexOf("\"device_status\", statusArr"))
        val consts = Regex("""const val ([A-Z_]+) = "([a-z_]+)"""").findAll(rows + metrics).associate { it.groupValues[1] to it.groupValues[2] }
        val literal = Regex("""put\("([a-z_]+)"""")
        val constant = Regex("""put\(([A-Z_]+)\s*,""")
        val sources = listOf(rows, block)
        val out = sources.flatMap { src -> literal.findAll(src).map { it.groupValues[1] }.toList() } +
            sources.flatMap { src -> constant.findAll(src).map { consts[it.groupValues[1]] ?: "constante inconnue ${it.groupValues[1]}" }.toList() }
        return out.toSet()
    }

    @Test fun chaqueColonneEnvoyeeADitALEnfantEtAuParent() {
        val sent = sentColumns()
        assertTrue("colonnes lues : $sent", "battery_level" in sent && "clock_shift_minutes" in sent && "perm_overlay" in sent)
        assertEquals("colonnes de device_status sans texte de transparence", emptyList<String>(), (sent - technical - contract.keys).sorted())
        val android = RepoFiles.androidStrings().getValue("shared_device").lowercase()
        val console = RepoFiles.consoleValue("see: {", 8, "device").lowercase()
        val notices = listOf("child6", "child11").associateWith {
            RepoFiles.androidArray("notices_enfant.xml", "notice_${it}_lines").joinToString(" ").replace('’', '\'').lowercase()
        }
        for (col in sent - technical) {
            val said = contract.getValue(col)
            assertTrue("« Mes données » (shared_device) ne dit rien de $col", said.concept.containsMatchIn(android.replace('’', '\'')))
            assertTrue("la carte de la console (see.device) ne dit rien de $col", said.concept.containsMatchIn(console.replace('’', '\'')))
            if (said.notices) notices.forEach { (doc, text) -> assertTrue("notice $doc : rien sur $col", said.concept.containsMatchIn(text)) }
        }
    }
}
