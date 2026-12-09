package fr.controleparental.child.ui.theme

/**
 * LOT 16 — Charte « Supervision familiale » (docs/maquettes/app-enfant/README.md),
 * en valeurs ARGB pures (sans dépendance Android) : le thème Compose les lit, et
 * PaletteContrastTest vérifie sur JVM que chaque couple texte / fond utilisé atteint
 * le contraste AA (4,5:1). Les vues classiques (écran de pause) lisent les mêmes
 * valeurs dans res/values(-night)/colors.xml.
 */
data class Palette(
    val fond: Long,
    val carte: Long,
    val bordure: Long,
    val encre: Long,
    val secondaire: Long,
    val marque: Long,
    val surMarque: Long,
    val marqueFonce: Long,
    val marqueDoux: Long,
    val sarcelle: Long,
    val surSarcelle: Long,
    val sarcelleDoux: Long,
    val sarcelleEncre: Long,
    val succes: Long,
    val surSucces: Long,
    val succesDoux: Long,
    val succesEncre: Long,
    val sos: Long,
    val surSos: Long,
    val sosTexte: Long,
    val sosDoux: Long,
    val sosDouxEncre: Long,
    val attentionFond: Long,
    val attentionEncre: Long,
    val messageFond: Long,
    val messageBordure: Long,
    val messageTitre: Long,
    val nuitFond: Long,
    val nuitEncre: Long,
    val neutreFond: Long,
    val neutreEncre: Long,
) {
    /** Couples (texte, fond) affichés par l'application : tous doivent atteindre AA. */
    fun textPairs(): List<Pair<Long, Long>> = listOf(
        encre to fond, encre to carte, secondaire to fond, secondaire to carte,
        marque to carte, marque to fond, surMarque to marque,
        marqueFonce to marqueDoux, marqueFonce to messageFond,
        surSarcelle to sarcelle, sarcelleEncre to sarcelleDoux, sarcelle to carte,
        surSucces to succes, succesEncre to succesDoux,
        surSos to sos, sosTexte to carte, sosTexte to fond, sosDouxEncre to sosDoux,
        attentionEncre to attentionFond, encre to messageFond, messageTitre to messageFond,
        nuitEncre to nuitFond, neutreEncre to neutreFond,
    )

    companion object {
        val Clair = Palette(
            fond = 0xFFFAF6EF, carte = 0xFFFFFFFF, bordure = 0xFFEADFD3,
            encre = 0xFF2A1E1A, secondaire = 0xFF6B5A52,
            marque = 0xFFB5472F, surMarque = 0xFFFFFFFF, marqueFonce = 0xFF8E3522, marqueDoux = 0xFFF6E4DC,
            sarcelle = 0xFF1F6F6B, surSarcelle = 0xFFFFFFFF, sarcelleDoux = 0xFFE7EFEE, sarcelleEncre = 0xFF174F4C,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFFE5F2EA, succesEncre = 0xFF1E5A38,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFA21F1F, sosDoux = 0xFFFCE4E4, sosDouxEncre = 0xFF7F1515,
            attentionFond = 0xFFFCEBD9, attentionEncre = 0xFF7A3E06,
            messageFond = 0xFFFFF4EF, messageBordure = 0xFFF0D2C6, messageTitre = 0xFF8E3522,
            nuitFond = 0xFFEEF0FA, nuitEncre = 0xFF2B3768,
            neutreFond = 0xFFF1ECE6, neutreEncre = 0xFF4A3B34,
        )

        val Sombre = Palette(
            fond = 0xFF1E1B1A, carte = 0xFF2A2523, bordure = 0xFF4A403B,
            encre = 0xFFF3ECE6, secondaire = 0xFFC9BBB2,
            marque = 0xFFE8957E, surMarque = 0xFF3A120A, marqueFonce = 0xFFFFD9CC, marqueDoux = 0xFF4A2A21,
            sarcelle = 0xFF8FD0CA, surSarcelle = 0xFF06302D, sarcelleDoux = 0xFF1F3A38, sarcelleEncre = 0xFFCDEBE8,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFF1F3A2C, succesEncre = 0xFFDCEFE6,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFFF8A80, sosDoux = 0xFF4A1F1F, sosDouxEncre = 0xFFFFD6D2,
            attentionFond = 0xFF3D2A1C, attentionEncre = 0xFFF5C9A8,
            messageFond = 0xFF3A2E2A, messageBordure = 0xFF5A4640, messageTitre = 0xFFFFD9CC,
            nuitFond = 0xFF2A2E45, nuitEncre = 0xFFC8D0FF,
            neutreFond = 0xFF3A3330, neutreEncre = 0xFFE8DFD8,
        )

        /** Rapport de contraste WCAG 2.x entre deux couleurs ARGB opaques. */
        fun contrast(a: Long, b: Long): Double {
            val la = luminance(a)
            val lb = luminance(b)
            return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
        }

        private fun luminance(argb: Long): Double {
            fun channel(shift: Int): Double {
                val c = ((argb shr shift) and 0xFF).toDouble() / 255.0
                return if (c <= 0.03928) c / 12.92 else Math.pow((c + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
        }
    }
}
