package fr.controleparental.child.ui.theme

import fr.controleparental.child.coran.Tajwid

/** Même code couleur dans le livre et la légende, pour toutes les apparences. */
fun Tajwid.ink(dark: Boolean): Long = when (this) {
    Tajwid.MADD_2 -> if (dark) 0xFF96D4FF else 0xFF005893
    Tajwid.MADD_45, Tajwid.MUNFASIL -> if (dark) 0xFFFFBC81 else 0xFF994000
    Tajwid.MADD_6 -> if (dark) 0xFFFF989F else 0xFFAD1029
    Tajwid.STOP -> if (dark) 0xFFC5BDFF else 0xFF5341A2
    Tajwid.GHUNNA -> if (dark) 0xFF91E99E else 0xFF08622F
    Tajwid.IDGHAM, Tajwid.IDGHAM_SHAF, Tajwid.IDGHAM_PLAIN,
    Tajwid.MUTAJANISAYN, Tajwid.MUTAQARIBAYN -> if (dark) 0xFFFFAFE1 else 0xFF94125B
    Tajwid.IKHFA, Tajwid.IKHFA_SHAF -> if (dark) 0xFFE4AEFF else 0xFF702494
    Tajwid.IQLAB -> if (dark) 0xFF8EE6DF else 0xFF00625F
    Tajwid.QALQALA -> if (dark) 0xFFFFDC80 else 0xFF745200
    Tajwid.WASL, Tajwid.SOLAR, Tajwid.SILENT -> if (dark) 0xFFBCC5CE else 0xFF535E64
}
