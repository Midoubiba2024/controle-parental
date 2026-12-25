package fr.controleparental.child.data

/**
 * LOT 38 — Numéros d'urgence et d'aide. Un appel vers eux, ou venant d'eux, n'est JAMAIS
 * envoyé, compté ni montré au parent. Fonctions PURES.
 *
 * La liste est FERMÉE ; elle et les règles d'écriture ([normalize]) sont les mêmes que
 * celles du serveur (migration 0096 : app.call_number_protected, app.call_number_normalize),
 * qui écarte aussi ces appels. ProtectedNumbersTest relit les deux et les compare. Sources
 * officielles : docs/26-APPELS-ACCORD.md §2.
 */
object ProtectedNumbers {

    val LIST: Set<String> = setOf(
        "112",            // urgence, toute l'Europe
        "15",             // Samu
        "17",             // police, gendarmerie
        "18",             // pompiers
        "114",            // urgence, personnes sourdes, malentendantes, sourdaveugles, aphasiques
        "115",            // urgence sociale
        "116000",         // enfants disparus
        "116006",         // aide aux victimes
        "116111",         // enfance en danger (numéro européen)
        "116117",         // médecin de garde
        "119",            // enfance en danger
        "191",            // secours aéronautiques
        "196",            // secours en mer
        "197",            // alerte attentat, alerte enlèvement
        "3018",           // harcèlement et cyberharcèlement
        "3020",           // harcèlement à l'école (ancien numéro)
        "3114",           // prévention du suicide
        "3919",           // violences faites aux femmes
        "+33800235236",   // Fil santé jeunes
        "+33800112112",   // rappel par les services d'urgence
    )

    /** [number] tel que lu dans le journal du téléphone, quelle que soit son écriture. */
    fun isProtected(number: String?): Boolean {
        val n = normalize(number) ?: return false
        return n in LIST || "+33$n" in LIST
    }

    /**
     * Une seule écriture par numéro : « +33639980001 », un numéro court (« 3114 »), un numéro
     * étranger, ou une adresse d'appel par Internet en minuscules. null = numéro masqué ou
     * inconnu. Ce qui suit une pause (« 0639980001,,12 ») n'est jamais gardé.
     */
    fun normalize(number: String?): String? {
        var v = number.orEmpty().trim(' ').lowercase()
        // Vide, ou marqueurs d'Android : inconnu (-1), masqué (-2), cabine (-3).
        if (v.isEmpty() || v in UNKNOWN_MARKERS) return null
        v = v.replace(SCHEME, "").substringBefore(',').substringBefore(';')
        v = buildString { for (c in v) append(asciiDigit(c)) }
        var n = v.substringBefore('@')
        if (n.any { it.isLetter() }) return v.trim(' ')          // une adresse, pas un numéro
        if (n.none { it in '0'..'9' }) return null               // ni l'un ni l'autre : inconnu
        n = n.filter { it in '0'..'9' || it == '+' || it == '*' || it == '#' }
            .replace(HIDE_MY_NUMBER, "").trimEnd('*', '#')
            .replace(DOUBLE_ZERO, "+$1").replace(FRENCH_EXTRA_ZERO, "+33$1").replace(FRENCH_NUMBER, "+33$1")
        return when {
            FRENCH_SHORT.matches(n) -> n.removePrefix("+33")     // +33 3114
            SHORT.matches(n) -> n.removePrefix("+")              // +112
            else -> n
        }.ifEmpty { null }
    }

    private val UNKNOWN_MARKERS = setOf("-1", "-2", "-3")
    private val SCHEME = Regex("^(?:tel|sips?):(?://)?")
    /** « Masquer mon numéro » composé devant le numéro. */
    private val HIDE_MY_NUMBER = Regex("^[*#]31#")
    private val DOUBLE_ZERO = Regex("^00([1-9])")
    private val FRENCH_EXTRA_ZERO = Regex("^\\+330([0-9]{9})$")
    /** 9 chiffres utiles après 0, 33, +33 ou l'indicatif d'un département d'outre-mer. */
    private val FRENCH_NUMBER = Regex("^(?:\\+262|\\+590|\\+594|\\+596|33|0)([1-9][0-9]{8})$")
    private val FRENCH_SHORT = Regex("^\\+33[0-9]{2,6}$")
    private val SHORT = Regex("^\\+[0-9]{2,6}$")

    /** Chiffres arabes (٠…٩) et persans (۰…۹) : le même numéro. */
    private fun asciiDigit(c: Char): Char = when (c) {
        in '\u0660'..'\u0669' -> '0' + (c - '\u0660')
        in '\u06F0'..'\u06F9' -> '0' + (c - '\u06F0')
        else -> c
    }
}
