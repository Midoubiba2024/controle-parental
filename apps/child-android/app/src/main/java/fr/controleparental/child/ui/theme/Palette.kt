package fr.controleparental.child.ui.theme

/** Amana est la charte de référence, également utilisée par les vues Android classiques. */
enum class Look {
    AMANA, PRINCESS, OCEAN, FOREST, STARRY_NIGHT;

    private data class Accents(
        val accent: Long, val vivid: Long, val pastel: Long, val lightAccent: Long, val deep: Long,
    )

    fun palette(dark: Boolean, young: Boolean): Palette {
        val base = if (dark) Palette.Sombre else Palette.Clair
        val (accent, vivid, pastel, lightAccent, deep) = when (this) {
            AMANA -> return base
            PRINCESS -> Accents(0xFF574499, 0xFF6041CC, 0xFFEDE6FF, 0xFFCCBCFF, 0xFF3B326C)
            OCEAN -> Accents(0xFF225E7A, 0xFF006497, 0xFFDDF2FF, 0xFF92DAFF, 0xFF193E59)
            FOREST -> Accents(0xFF306040, 0xFF156637, 0xFFDFF5E5, 0xFFA0E6B2, 0xFF20452F)
            STARRY_NIGHT -> Accents(0xFF393464, 0xFF453091, 0xFFE5E6FF, 0xFFB8C6FF, 0xFF303765)
        }
        // Les quatre variantes gardent leur papier et leur encre, sans toucher aux couleurs d'état.
        val paper = if (dark) 0xFF121324 else 0xFFFBFAFF
        val card = if (dark) 0xFF21213A else 0xFFFFFFFF
        val soft = if (dark) deep else pastel
        val primary = when {
            dark -> lightAccent
            young -> vivid
            else -> accent
        }
        // Une pointe de la couleur choisie dans le papier et les cartes en mode sombre.
        return base.copy(
            fond = tint(paper, soft, if (young) 0.38f else 0.18f),
            carte = if (dark) tint(card, soft, if (young) 0.4f else 0.22f) else card,
            bordure = tint(if (dark) 0xFF494767 else 0xFFDAD7EB, soft, 0.5f),
            encre = if (dark) 0xFFFAF8FF else 0xFF211D3C, secondaire = if (dark) 0xFFD3CFE5 else 0xFF57516F,
            neutreFond = if (dark) 0xFF34324D else 0xFFF0EFF7, neutreEncre = if (dark) 0xFFECE9FA else 0xFF3E3956,
            surMarque = if (dark) 0xFF201637 else 0xFFFFFFFF,
            carteBleue = if (dark) deep else primary,
            marque = primary, marqueDoux = soft, marqueFonce = if (dark) lightAccent else accent,
            messageFond = tint(card, soft, 0.45f), messageBordure = soft,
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
    val carteBleue: Long,
    val carteTerre: Long = 0xFFA54D35,
    val surCarteColoree: Long = 0xFFFFFFFF,
    val boutonOr: Long = 0xFFF3CD84,
    val surBoutonOr: Long = 0xFF4A2F06,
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
        surCarteColoree to carteBleue, surCarteColoree to carteTerre, surBoutonOr to boutonOr,
    )

    companion object {
        val Clair = Palette(
            fond = 0xFFFBF3E6, carte = 0xFFFFFAF0, bordure = 0xFFE5D3B8,
            encre = 0xFF22343E, secondaire = 0xFF4C5B63,
            marque = 0xFF2D4956, surMarque = 0xFFFFFFFF, marqueFonce = 0xFF22343E, marqueDoux = 0xFFF0D6B0,
            sarcelle = 0xFF1F6F6B, surSarcelle = 0xFFFFFFFF, sarcelleDoux = 0xFFE7EFEE, sarcelleEncre = 0xFF174F4C,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFFE5F2EA, succesEncre = 0xFF1E5A38,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFA21F1F, sosDoux = 0xFFFCE4E4, sosDouxEncre = 0xFF7F1515,
            attentionFond = 0xFFFCEBD9, attentionEncre = 0xFF7A3E06,
            messageFond = 0xFFFBEEDC, messageBordure = 0xFFE5D3B8, messageTitre = 0xFF22343E,
            nuitFond = 0xFFEEF0FA, nuitEncre = 0xFF2B3768,
            neutreFond = 0xFFF3EADB, neutreEncre = 0xFF3A4A53,
            carteBleue = 0xFF2D4956,
        )

        val Sombre = Palette(
            fond = 0xFF14222A, carte = 0xFF1E323C, bordure = 0xFF3F5662,
            encre = 0xFFFBF3E6, secondaire = 0xFFD8CDBB,
            marque = 0xFFF0C78E, surMarque = 0xFF2A1B05, marqueFonce = 0xFFF7E0BD, marqueDoux = 0xFF3B4A50,
            sarcelle = 0xFF8FD0CA, surSarcelle = 0xFF06302D, sarcelleDoux = 0xFF1F3A38, sarcelleEncre = 0xFFCDEBE8,
            succes = 0xFF2E7D4F, surSucces = 0xFFFFFFFF, succesDoux = 0xFF1F3A2C, succesEncre = 0xFFDCEFE6,
            sos = 0xFFC62828, surSos = 0xFFFFFFFF, sosTexte = 0xFFFF8A80, sosDoux = 0xFF4A1F1F, sosDouxEncre = 0xFFFFD6D2,
            attentionFond = 0xFF3D2A1C, attentionEncre = 0xFFF5C9A8,
            messageFond = 0xFF263B45, messageBordure = 0xFF3F5662, messageTitre = 0xFFF7E0BD,
            nuitFond = 0xFF2A2E45, nuitEncre = 0xFFC8D0FF,
            neutreFond = 0xFF2A3E48, neutreEncre = 0xFFF0E6D6,
            carteBleue = 0xFF35535F,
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
