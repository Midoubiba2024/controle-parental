package fr.controleparental.child.ui.theme

import fr.controleparental.child.coran.Tajwid

/** Même code couleur dans le livre et la légende, pour toutes les apparences. */
fun Tajwid.ink(dark: Boolean): Long = when (this) {
    Tajwid.MADD_2 -> if (dark) 0xFFFFCD97 else 0xFF874021
    Tajwid.STOP -> if (dark) 0xFFFFAC7F else 0xFFA63800
    Tajwid.MADD_45, Tajwid.MUNFASIL -> if (dark) 0xFFFF989F else 0xFFAD1029
    Tajwid.MADD_6 -> if (dark) 0xFFFFACCD else 0xFF790539
    Tajwid.GHUNNA -> if (dark) 0xFF91E99E else 0xFF08622F
    Tajwid.IDGHAM, Tajwid.IDGHAM_SHAF -> if (dark) 0xFFB4E684 else 0xFF416009
    Tajwid.IKHFA, Tajwid.IKHFA_SHAF -> if (dark) 0xFF8EE6DF else 0xFF00625F
    Tajwid.IQLAB -> if (dark) 0xFF76E1AA else 0xFF005538
    Tajwid.QALQALA -> if (dark) 0xFF96D4FF else 0xFF005893
    Tajwid.IDGHAM_PLAIN, Tajwid.MUTAJANISAYN, Tajwid.MUTAQARIBAYN,
    Tajwid.WASL, Tajwid.SOLAR, Tajwid.SILENT -> if (dark) 0xFFBCC5CE else 0xFF535E64
}
