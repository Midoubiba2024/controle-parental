package fr.controleparental.child.compliance

import java.io.File

/**
 * LOT 21 — Fichiers du dépôt lus par les tests de cohérence (notices légales, catalogue
 * de la console, ressources de l'app). Le répertoire de travail des tests est le module
 * `app` (Gradle) ou `apps/child-android` : on remonte jusqu'à la racine du dépôt.
 * Introuvable → échec (un test de cohérence ne passe jamais à vide).
 */
object RepoFiles {
    val root: File by lazy {
        generateSequence(File(".").absoluteFile) { it.parentFile }
            .firstOrNull { File(it, "docs/legal").isDirectory && File(it, "apps/parent-web").isDirectory }
            ?: error("racine du dépôt introuvable depuis ${File(".").absolutePath}")
    }

    fun file(path: String): File = File(root, path).also { require(it.isFile) { "fichier introuvable : $path" } }

    fun text(path: String): String = file(path).readText()

    const val RES = "apps/child-android/app/src/main/res/values"
    const val FR_TS = "apps/parent-web/src/i18n/locales/fr.ts"

    /** Valeur d'une ressource Android, échappements retirés (\' \" \\ \@ \?). */
    fun unescape(v: String): String = v.trim().removeSurrounding("\"")
        .replace(Regex("""\\(.)""")) { m -> when (val ch = m.groupValues[1]) { "n" -> "\n"; else -> ch } }
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&")

    private val stringRe = Regex("""<string name="([a-z0-9_]+)"[^>]*>(.*?)</string>""", RegexOption.DOT_MATCHES_ALL)

    /** Toutes les chaînes (nom → valeur) des fichiers res/values/strings*.xml et notices_enfant.xml. */
    fun androidStrings(): Map<String, String> {
        val dir = file("$RES/strings.xml").parentFile
        return dir.listFiles { f -> f.name.endsWith(".xml") && (f.name.startsWith("strings") || f.name.startsWith("notices")) }!!
            .flatMap { f -> stringRe.findAll(f.readText()).map { it.groupValues[1] to unescape(it.groupValues[2]) }.toList() }
            .toMap()
    }

    /** Éléments d'un `<string-array name="…">`. */
    fun androidArray(fileName: String, name: String): List<String> {
        val xml = text("$RES/$fileName")
        val block = Regex("""<string-array name="$name">(.*?)</string-array>""", RegexOption.DOT_MATCHES_ALL).find(xml)
            ?: error("tableau $name absent de $fileName")
        return Regex("""<item>(.*?)</item>""", RegexOption.DOT_MATCHES_ALL).findAll(block.groupValues[1])
            .map { unescape(it.groupValues[1]) }.toList()
    }

    /**
     * Clés d'un objet du catalogue de la console, dans l'ordre : bloc `<nom>: {` dont
     * l'indentation est [indent] espaces, jusqu'à l'accolade fermante au même niveau.
     */
    fun consoleKeys(blockStart: String, indent: Int): List<String> {
        val lines = text(FR_TS).lines()
        val start = lines.indexOfFirst { it == " ".repeat(indent) + blockStart }
        require(start >= 0) { "bloc « $blockStart » introuvable dans fr.ts" }
        val inner = " ".repeat(indent + 2)
        val keyRe = Regex("""^$inner([a-zA-Z0-9_]+):""")
        val out = mutableListOf<String>()
        for (l in lines.drop(start + 1)) {
            if (l.startsWith(" ".repeat(indent) + "}")) break
            keyRe.find(l)?.let { out += it.groupValues[1] }
        }
        return out
    }

    /** Valeur d'une clé simple (chaîne entre guillemets) d'un bloc de fr.ts. */
    fun consoleValue(blockStart: String, indent: Int, key: String): String {
        val lines = text(FR_TS).lines()
        val start = lines.indexOfFirst { it == " ".repeat(indent) + blockStart }
        require(start >= 0) { "bloc « $blockStart » introuvable dans fr.ts" }
        val re = Regex("""^${" ".repeat(indent + 2)}$key: "(.*)",\s*$""")
        for (l in lines.drop(start + 1)) {
            if (l.startsWith(" ".repeat(indent) + "}")) break
            re.find(l)?.let { return it.groupValues[1] }
        }
        error("clé $key absente du bloc « $blockStart »")
    }
}
