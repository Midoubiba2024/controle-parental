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
    fun marqueUniquementLesCheminsVraimentEffacesParStorage() {
        val rows = listOf("id1" to "fam/lea/a.jpg", "id2" to "fam/lea/b.jpg")
        assertEquals(emptySet<String>(), MessageAttachments.parseRemovedPaths("[]"))
        assertEquals(emptyList<String>(), MessageAttachments.selectPurgedIds(rows, MessageAttachments.parseRemovedPaths("[]")))
        val removed = MessageAttachments.parseRemovedPaths("""[{"name":"fam/lea/a.jpg"}]""")
        assertEquals(setOf("fam/lea/a.jpg"), removed)
        assertEquals(listOf("id1"), MessageAttachments.selectPurgedIds(rows, removed))
    }
}
