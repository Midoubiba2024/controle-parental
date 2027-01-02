package fr.controleparental.child.location

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * LOT 20 — Photos jointes par l'enfant à SON SOS (règle n° 1, exception encadrée,
 * docs/02-CONFORMITE.md §2 bis) : métadonnées EXIF supprimées, jamais avant le SOS,
 * 3 au plus, photo uniquement sur geste de l'enfant, aucune autorisation caméra.
 */
class SosPhotosTest {

    private val now = 1_800_000_000_000L

    /** Petit JPEG FICTIF : APP0 (JFIF), APP1 (EXIF avec une « position »), COM, APP13, puis l'image. */
    private fun jpegWithExif(): ByteArray {
        val out = ByteArrayOutputStream()
        fun seg(marker: Int, payload: ByteArray) {
            out.write(0xFF); out.write(marker)
            val len = payload.size + 2
            out.write(len shr 8); out.write(len and 0xFF); out.write(payload)
        }
        out.write(0xFF); out.write(0xD8)
        seg(0xE0, "JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000".toByteArray(Charsets.ISO_8859_1))
        seg(0xE1, "Exif\u0000\u0000II*\u0000GPS 48.8566 2.3522 POSITION-FICTIVE".toByteArray(Charsets.ISO_8859_1))
        seg(0xFE, "commentaire avec un nom".toByteArray(Charsets.ISO_8859_1))
        seg(0xED, "Photoshop 3.0 IPTC".toByteArray(Charsets.ISO_8859_1))
        seg(0xDB, ByteArray(65) { 1 })                         // table de quantification
        seg(0xC0, byteArrayOf(8, 0, 16, 0, 16, 1, 1, 0x11, 0)) // en-tête d'image
        out.write(0xFF); out.write(0xDA)                        // début des données (longueur + données fictives)
        out.write(0); out.write(8); out.write(byteArrayOf(1, 1, 0, 0x3F, 0, 0x12, 0x34, 0xFF.toByte(), 0x00, 0x56))
        out.write(0xFF); out.write(0xD9)
        return out.toByteArray()
    }

    @Test
    fun `métadonnées EXIF, XMP, IPTC et commentaires supprimés, image intacte`() {
        val src = jpegWithExif()
        assertTrue(JpegMetadata.hasMetadata(src))
        val clean = JpegMetadata.strip(src)!!
        val text = String(clean, Charsets.ISO_8859_1)
        assertFalse("EXIF encore présent", text.contains("Exif"))
        assertFalse("position encore présente", text.contains("48.8566") || text.contains("POSITION-FICTIVE"))
        assertFalse(text.contains("commentaire") || text.contains("Photoshop"))
        assertTrue("en-tête JFIF gardé", text.contains("JFIF"))
        assertFalse(JpegMetadata.hasMetadata(clean))
        // Les données de l'image (après SOS) sont recopiées à l'identique.
        val sos = src.indexOfSos()
        assertArrayEquals(src.copyOfRange(sos, src.size), clean.copyOfRange(clean.indexOfSos(), clean.size))
        // Idempotent.
        assertArrayEquals(clean, JpegMetadata.strip(clean))
    }

    @Test
    fun `fichier illisible - rien n'est envoyé`() {
        assertNull(JpegMetadata.strip(byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte())))
        assertNull(JpegMetadata.strip(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x7F, 0x7F)))
        assertTrue(JpegMetadata.hasMetadata(byteArrayOf(1, 2, 3, 4)))
    }

    @Test
    fun `réduction - 1600 px au plus, proportions gardées, décodage économe`() {
        assertEquals(1600 to 1200, SosPhotos.scaledSize(4000, 3000))
        assertEquals(900 to 1600, SosPhotos.scaledSize(2700, 4800))
        assertEquals(800 to 600, SosPhotos.scaledSize(800, 600))
        assertEquals(2, SosPhotos.sampleSize(4000, 3000))
        assertEquals(1, SosPhotos.sampleSize(1600, 1200))
    }

    @Test
    fun `jamais avant le SOS, trois au plus, file hors ligne`() {
        val p = listOf(
            SosPhotos.Photo("p2", "s", 10, 1, 1, now - 1_000),
            SosPhotos.Photo("p1", "s", 10, 1, 1, now - 5_000),
            SosPhotos.Photo("x", "autre", 10, 1, 1, now),
        )
        assertTrue("SOS inconnu du serveur : aucune photo ne part", SosPhotos.toSend(p, emptySet(), now).isEmpty())
        assertEquals(listOf("p1", "p2"), SosPhotos.toSend(p, setOf("s"), now).map { it.id })
        assertEquals(1, SosPhotos.remaining(p, "s"))
        assertEquals(0, SosPhotos.remaining(p + SosPhotos.Photo("p3", "s", 10, 1, 1, now), "s"))
        assertEquals(2, SosPhotos.remaining(p + SosPhotos.Photo("r", "s", 10, 1, 1, now, SosPhotos.State.REFUSED), "s") + 1)
        assertEquals(p, SosPhotos.decode(SosPhotos.encode(p)))
        assertTrue(SosPhotos.prune(listOf(SosPhotos.Photo("vieille", "s", 1, 1, 1, now - SosExtras.MAX_AGE_MS - 1)), now).isEmpty())
    }

    @Test
    fun `réponses du serveur - envoyée, refus définitif ou reprise`() {
        assertEquals(SosExtras.Outcome.Sent, SosPhotos.uploaded("""{"id":"p1"}""", null))
        for (e in listOf("not_allowed", "invalid", "too_large", "too_many")) {
            assertEquals(e, SosExtras.Outcome.Refused, SosPhotos.uploaded("""{"error":"$e"}""", null))
        }
        assertEquals(SosExtras.Outcome.Retry, SosPhotos.uploaded("""{"error":"rate_limited"}""", null))
        assertEquals(SosExtras.Outcome.Retry, SosPhotos.uploaded(null, "http_0"))
        assertEquals(SosExtras.Outcome.Refused, SosPhotos.uploaded(null, "http_403"))
        // Plafond identique à celui du serveur (0073 : 600 Ko décodés).
        assertEquals(614400, SosPhotos.MAX_BYTES)
    }

    @Test
    fun `photos du SOS gardées en base par RPC, jamais dans un stockage de fichiers`() {
        val sender = File("src/main/java/fr/controleparental/child/location/SosExtrasSender.kt").readText()
        assertFalse(sender.contains("/storage/v1/"))
        assertTrue(sender.contains("\"sos_photo_upload\""))
    }

    @Test
    fun `photo uniquement sur geste de l'enfant, par le sélecteur ou l'appareil photo DU SYSTÈME`() {
        val main = File("src/main/java")
        val all = main.walkTopDown().filter { it.extension == "kt" }.associateWith { it.readText() }
        // Aucune prise de vue par l'appli : ni API caméra, ni capture d'écran.
        for ((f, src) in all) {
            assertFalse("${f.name} utilise une API caméra", Regex("""android\.hardware\.camera|androidx\.camera|CameraManager|MediaRecorder|MediaProjection""").containsMatchIn(src))
        }
        // Sélecteur et appareil photo du système : uniquement dans le SOS, les échanges et le profil.
        val users = all.filter { (_, src) -> Regex("""PickVisualMedia|PickMultipleVisualMedia|TakePicture|IMAGE_CAPTURE""").containsMatchIn(src) }.keys.map { it.name }.sorted()
        assertEquals(listOf("MessageAttachments.kt", "MessagesTab.kt", "ProfilePhoto.kt", "SosExtrasCard.kt"), users)
        // Chaque lancement est dans un onClick (geste de l'enfant), jamais automatique.
        for (name in listOf("SosExtrasCard.kt", "MessagesTab.kt", "ProfilePhoto.kt")) {
            val card = all.entries.first { it.key.name == name }.value
            val launches = Regex("""(pickMany|pickOne|pickMedia|takePicture)\.launch\(""").findAll(card).toList()
            assertEquals(if (name == "SosExtrasCard.kt") 3 else 2, launches.size)
            if (name == "ProfilePhoto.kt") {
                assertEquals(1, launches.count { it.value.startsWith("pickOne.") })
                assertEquals(1, launches.count { it.value.startsWith("takePicture.") })
                assertTrue(card.contains("PickVisualMedia.ImageOnly"))
                assertFalse(card.contains("PickMultipleVisualMedia"))
            }
            for (m in launches) {
                val before = card.substring(maxOf(0, m.range.first - 600), m.range.first)
                assertTrue("$name : lancement hors d'un appui : ${m.value}", before.lastIndexOf("onClick") > before.lastIndexOf("LaunchedEffect"))
            }
            assertFalse("$name : aucun lancement dans un effet automatique", Regex("""LaunchedEffect[^}]*\.launch\(""").containsMatchIn(card))
        }
    }

    @Test
    fun `le FileProvider ne prête QUE les dossiers des prises de vue choisies par l'enfant`() {
        val paths = File("src/main/res/xml/sos_photo_paths.xml").readText().replace(Regex("<!--[\\s\\S]*?-->"), "")
        assertEquals(2, Regex("<(cache|files|external|external-files|external-cache|root)-path").findAll(paths).count())
        assertTrue(paths.contains("""<cache-path name="sos_capture" path="sos-capture/" />"""))
        assertTrue(paths.contains("""<cache-path name="msg_capture" path="msg-capture/" />"""))
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android:exported=\"false\"") && manifest.contains("\${applicationId}.sosphotos"))
        assertFalse(manifest.contains("android.permission.CAMERA\""))
    }

    private fun ByteArray.indexOfSos(): Int {
        for (i in 0 until size - 1) if (this[i] == 0xFF.toByte() && this[i + 1] == 0xDA.toByte()) return i
        return -1
    }
}
