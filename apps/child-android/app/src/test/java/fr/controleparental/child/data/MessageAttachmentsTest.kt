package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Lot B3 — Contrôle pur des règles de pièces jointes de la conversation :
 * types fermés (aucun APK, EXE, SVG), limites taille/durée, 3 images ou 1 autre pièce.
 */
class MessageAttachmentsTest {

    @Test
    fun refuseFichiersDangereuxEtSvg() {
        assertNull(MessageAttachments.classify("application/vnd.android.package-archive", "jeu.apk"))
        assertNull(MessageAttachments.classify("application/pdf", "faux.exe"))
        assertNull(MessageAttachments.classify("image/svg+xml", "dessin.svg"))
        assertNull(MessageAttachments.classify("application/octet-stream", "script.sh"))
    }

    @Test
    fun accepteTypesAutorises() {
        assertEquals(MessageAttachments.Kind.IMAGE, MessageAttachments.classify("image/jpeg", "photo.jpg")?.first)
        assertEquals(MessageAttachments.Kind.VIDEO, MessageAttachments.classify("video/mp4", "clip.mp4")?.first)
        assertEquals(MessageAttachments.Kind.AUDIO, MessageAttachments.classify("audio/mp4", "vocal.m4a")?.first)
        assertEquals(MessageAttachments.Kind.DOCUMENT, MessageAttachments.classify("application/pdf", "devoir.pdf")?.first)
        assertNotNull(MessageAttachments.classify(null, "notes.txt"))
    }

    @Test
    fun normaliseVariantesMimeAudio() {
        assertEquals(MessageAttachments.Kind.AUDIO to "audio/wav", MessageAttachments.classify("audio/x-wav", "son.wav"))
        assertEquals(MessageAttachments.Kind.AUDIO to "audio/mp4", MessageAttachments.classify("audio/m4a", "memo.m4a"))
        assertEquals(MessageAttachments.Kind.AUDIO to "audio/mp4", MessageAttachments.classify("audio/mp4a-latm", "memo.m4a"))
        assertEquals(MessageAttachments.Kind.AUDIO to "audio/ogg", MessageAttachments.classify("application/ogg", "memo.ogg"))
    }

    @Test
    fun appliqueLimitesDureeTailleEtNombre() {
        assertEquals(
            MessageAttachments.ValidationError.VIDEO_TOO_LONG,
            MessageAttachments.validateAddition(emptyList(), MessageAttachments.Kind.VIDEO, 2_000_000, 31),
        )
        assertEquals(
            MessageAttachments.ValidationError.AUDIO_TOO_LONG,
            MessageAttachments.validateAddition(emptyList(), MessageAttachments.Kind.AUDIO, 500_000, 61),
        )
        assertEquals(
            MessageAttachments.ValidationError.TOO_LARGE,
            MessageAttachments.validateAddition(emptyList(), MessageAttachments.Kind.DOCUMENT, 12L * 1024 * 1024, null),
        )
        assertEquals(
            MessageAttachments.ValidationError.DURATION_UNKNOWN,
            MessageAttachments.validateAddition(emptyList(), MessageAttachments.Kind.VIDEO, 2_000_000, null),
        )
        assertEquals(
            MessageAttachments.ValidationError.DURATION_UNKNOWN,
            MessageAttachments.validateAddition(emptyList(), MessageAttachments.Kind.AUDIO, 500_000, null),
        )
        val threeImages = List(3) {
            MessageAttachments.PendingFile(kind = MessageAttachments.Kind.IMAGE, mimeType = "image/jpeg", fileName = "p$it.jpg", sizeBytes = 100_000)
        }
        assertEquals(
            MessageAttachments.ValidationError.MAX_IMAGES,
            MessageAttachments.validateAddition(threeImages, MessageAttachments.Kind.IMAGE, 100_000, null),
        )
        assertEquals(
            MessageAttachments.ValidationError.SINGLE_NON_IMAGE,
            MessageAttachments.validateAddition(threeImages.take(1), MessageAttachments.Kind.VIDEO, 1_000_000, 10),
        )
    }

    @Test
    fun lectureBorneeSArreteAuPlafondPlusUnOctet() {
        val exact = ByteArray(1024) { 0x2A }
        val ok = MessageAttachments.readStreamBounded(exact.inputStream(), 1024L)
        assertNotNull(ok)
        assertEquals(1024, ok?.size)

        // Flux de 100 Ko lu avec plafond 4 Ko : doit s'arrêter dès dépassement sans tout lire.
        var readBytes = 0L
        val big = object : java.io.InputStream() {
            override fun read(): Int { readBytes++; return 1 }
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                val n = minOf(len, 1024)
                readBytes += n
                return n
            }
        }
        assertNull(MessageAttachments.readStreamBounded(big, 4096L))
        assertEquals("La lecture bornée doit s'arrêter dès le dépassement du plafond", true, readBytes <= 8192L)
    }
}
