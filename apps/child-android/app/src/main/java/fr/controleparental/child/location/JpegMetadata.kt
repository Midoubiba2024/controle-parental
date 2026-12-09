package fr.controleparental.child.location

import java.io.ByteArrayOutputStream

/**
 * LOT 20 — Suppression des MÉTADONNÉES d'un JPEG avant qu'une photo du SOS quitte le
 * téléphone (docs/02-CONFORMITE.md §2 bis) : segments APP1 à APP15 (EXIF avec position
 * GPS, modèle de l'appareil, date ; XMP ; IPTC ; ICC…) et commentaires (COM) retirés.
 * Ne restent que l'image et l'en-tête JFIF (APP0).
 *
 * La photo est déjà ré-encodée par Android (ce qui n'écrit aucune EXIF) : ce filtre est
 * une seconde barrière, PURE (testée en JVM — JpegMetadataTest). Un fichier mal formé
 * rend null : il n'est alors pas envoyé (jamais d'envoi « au cas où »).
 */
object JpegMetadata {

    /** JPEG sans métadonnées, ou null si le fichier n'est pas un JPEG lisible. */
    fun strip(jpeg: ByteArray): ByteArray? {
        if (jpeg.size < 4 || u(jpeg, 0) != 0xFF || u(jpeg, 1) != 0xD8) return null
        val out = ByteArrayOutputStream(jpeg.size)
        out.write(0xFF); out.write(0xD8)
        var i = 2
        while (i < jpeg.size) {
            if (u(jpeg, i) != 0xFF) return null
            // Octets de remplissage 0xFF entre segments.
            while (i < jpeg.size && u(jpeg, i) == 0xFF) i++
            if (i >= jpeg.size) return null
            val marker = u(jpeg, i)
            i++
            when {
                marker == 0xD9 -> { out.write(0xFF); out.write(0xD9); return out.toByteArray() }       // fin d'image
                marker == 0xDA -> {                                                                    // début des données
                    // Tout le reste (données compressées jusqu'à EOI) est recopié tel quel.
                    out.write(0xFF); out.write(0xDA)
                    out.write(jpeg, i, jpeg.size - i)
                    return out.toByteArray()
                }
                marker in 0xD0..0xD7 || marker == 0x01 -> { out.write(0xFF); out.write(marker) }       // sans longueur
                else -> {
                    if (i + 2 > jpeg.size) return null
                    val len = (u(jpeg, i) shl 8) or u(jpeg, i + 1)
                    if (len < 2 || i + len > jpeg.size) return null
                    val drop = marker in 0xE1..0xEF || marker == 0xFE
                    if (!drop) { out.write(0xFF); out.write(marker); out.write(jpeg, i, len) }
                    i += len
                }
            }
        }
        return null
    }

    /** Le JPEG porte-t-il encore des métadonnées (APP1–APP15 ou commentaire) avant l'image ? */
    fun hasMetadata(jpeg: ByteArray): Boolean {
        if (jpeg.size < 4 || u(jpeg, 0) != 0xFF || u(jpeg, 1) != 0xD8) return true
        var i = 2
        while (i + 4 <= jpeg.size) {
            if (u(jpeg, i) != 0xFF) return true
            while (i < jpeg.size && u(jpeg, i) == 0xFF) i++
            if (i >= jpeg.size) return true
            val marker = u(jpeg, i)
            i++
            if (marker == 0xDA || marker == 0xD9) return false
            if (marker in 0xD0..0xD7 || marker == 0x01) continue
            if (marker in 0xE1..0xEF || marker == 0xFE) return true
            if (i + 2 > jpeg.size) return true
            i += (u(jpeg, i) shl 8) or u(jpeg, i + 1)
        }
        return true
    }

    private fun u(b: ByteArray, i: Int): Int = b[i].toInt() and 0xFF
}
