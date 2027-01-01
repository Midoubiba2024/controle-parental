package fr.controleparental.child.ui.theme

/** Les quatre ambiances partagent les mêmes couleurs de sécurité et d'état. */
enum class Look(
    private val accent: Long, private val vivid: Long, private val pastel: Long,
    private val lightAccent: Long, private val deep: Long,
) {
    PRINCESS(0xFF574499, 0xFF6041CC, 0xFFEDE6FF, 0xFFCCBCFF, 0xFF3B326C),
    OCEAN(0xFF225E7A, 0xFF006497, 0xFFDDF2FF, 0xFF92DAFF, 0xFF193E59),
    FOREST(0xFF306040, 0xFF156637, 0xFFDFF5E5, 0xFFA0E6B2, 0xFF20452F),
    STARRY_NIGHT(0xFF393464, 0xFF453091, 0xFFE5E6FF, 0xFFB8C6FF, 0xFF303765);

    fun palette(dark: Boolean, young: Boolean): Palette {
        val base = if (dark) Palette.Sombre else Palette.Clair
        val soft = if (dark) deep else pastel
        val primary = when {
            dark -> lightAccent
            young -> vivid
            else -> accent
        }
        // Une pointe de la couleur choisie dans le papier et les cartes en mode sombre.
        return base.copy(
            fond = tint(base.fond, soft, if (young) 0.38f else 0.18f),
            carte = if (dark) tint(base.carte, soft, if (young) 0.4f else 0.22f) else base.carte,
            bordure = tint(base.bordure, soft, 0.5f),
            marque = primary, marqueDoux = soft, marqueFonce = if (dark) lightAccent else accent,
            messageFond = tint(base.carte, soft, 0.45f), messageBordure = soft,
            messageTitre = if (dark) lightAccent else accent,
        )
    }

    private fun tint(base: Long, color: Long, amount: Float): Long {
        fun channel(value: Long, shift: Int) = (value shr shift) and 255L
        return listOf(16, 8, 0).fold(0xFF000000L) { result, shift ->
            val value = channel(base, shift) * (1 - amount) + channel(color, shift) * amount
            result or (value.toLong() shl shift)
        }
    }
}

/** Couleurs ARGB sans dépendance Android. Les vues classiques utilisent la base commune. */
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
        marque to carte, marque to fond, surMarque to marque, marque to marqueDoux,
        encre to marqueDoux, secondaire to marqueDoux, secondaire to messageFond,
        marque to messageFond, secondaire to neutreFond, encre to neutreFond,
        marqueFonce to marqueDoux, marqueFonce to messageFond,
        surSarcelle to sarcelle, sarcelleEncre to sarcelleDoux, sarcelle to carte,
        surSucces to succes, succesEncre to succesDoux,
        surSos to sos, sosTexte to carte, sosTexte to fond, sosDouxEncre to sosDoux,
        attentionEncre to attentionFond, encre to messageFond, messageTitre to messageFond,
        nuitEncre to nuitFond, neutreEncre to neutreFond,
    )

    companion object {
        val Clair = Palette(
            fond = 0xFFFBFAFF, carte = 0xFFFFFFFF, bordure = 0xFFDAD7EB,
            encre = 0xFF211D3C, secondaire = 0xFF57516F,
            marque = 0xFF574499, surMarque = 0xFFFFFFFF, marqueFonce = 0xFF483581, marqueDoux = 0xFFEDE6FF,
            sarcelle = 0xFF1F6F6B, surSarcelle = 0xFFFFFFFF, sarcelleDoux = 0xFFE7EFEE, sarcelleEncre = 0xFF174F4C,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFFE5F2EA, succesEncre = 0xFF1E5A38,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFA21F1F, sosDoux = 0xFFFCE4E4, sosDouxEncre = 0xFF7F1515,
            attentionFond = 0xFFFCEBD9, attentionEncre = 0xFF7A3E06,
            messageFond = 0xFFF7F4FF, messageBordure = 0xFFE5DEFA, messageTitre = 0xFF483581,
            nuitFond = 0xFFEEF0FA, nuitEncre = 0xFF2B3768,
            neutreFond = 0xFFF0EFF7, neutreEncre = 0xFF3E3956,
        )

        val Sombre = Palette(
            fond = 0xFF121324, carte = 0xFF21213A, bordure = 0xFF494767,
            encre = 0xFFFAF8FF, secondaire = 0xFFD3CFE5,
            marque = 0xFFCCBCFF, surMarque = 0xFF201637, marqueFonce = 0xFFEDE6FF, marqueDoux = 0xFF3B326C,
            sarcelle = 0xFF8FD0CA, surSarcelle = 0xFF06302D, sarcelleDoux = 0xFF1F3A38, sarcelleEncre = 0xFFCDEBE8,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFF1F3A2C, succesEncre = 0xFFDCEFE6,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFFF8A80, sosDoux = 0xFF4A1F1F, sosDouxEncre = 0xFFFFD6D2,
            attentionFond = 0xFF3D2A1C, attentionEncre = 0xFFF5C9A8,
            messageFond = 0xFF2D2950, messageBordure = 0xFF49426D, messageTitre = 0xFFEDE6FF,
            nuitFond = 0xFF2A2E45, nuitEncre = 0xFFC8D0FF,
            neutreFond = 0xFF34324D, neutreEncre = 0xFFECE9FA,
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
