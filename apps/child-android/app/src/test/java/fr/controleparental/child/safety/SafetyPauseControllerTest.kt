package fr.controleparental.child.safety

import fr.controleparental.child.safety.SafetyPauseController.Action
import java.time.Instant
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 36 — Bouton « Mettre en pause » / « Reprendre l'analyse ».
 *
 * Constaté sur un vrai téléphone : l'écran ne changeait qu'après plus d'une minute (il
 * attendait aussi l'envoi de l'état aux parents), un second appui relançait une pause, et une
 * horloge en retard de 40 s faisait refuser la reprise sans rien dire. Une pause suivie d'une
 * reprise rapide pouvait aussi envoyer aux parents une fausse alerte « protection coupée ».
 *
 * Tout tourne sur le fil de runBlocking : l'ordre des étapes est toujours le même.
 */
class SafetyPauseControllerTest {

    private val midi: Instant = Instant.parse("2026-12-10T12:00:00Z")

    /** Le téléphone : son horloge, l'état de pause qu'il connaît, et les gardes de l'analyse. */
    private inner class FauxTelephone(var retardSecondes: Long = 0) : SafetyPauseController.Phone {
        var enPause = false
        var accesAuxNotifications = true
        var analyseActivee = true
        override fun now(): Instant = midi.minusSeconds(retardSecondes)
        override suspend fun savePause(active: Boolean) { enPause = active }
        override fun analysisActive(): Boolean = analyseActivee && accesAuxNotifications && !enPause
    }

    /**
     * Le serveur, avec les règles de la base (migration 0019) : une seule pause ouverte par
     * appareil, et une clôture jamais antérieure au début de la pause.
     */
    private inner class FauxServeur : SafetyPauseController.Server {
        inner class Pause(val appareil: String, val debut: Instant, var fin: Instant? = null)

        val pauses = mutableListOf<Pause>()
        /** Tout ce que le serveur a reçu, dans l'ordre. */
        val recu = mutableListOf<String>()
        /** Posée : l'appel correspondant ne répond pas tant qu'elle n'est pas levée. */
        var attenteOuverture: CompletableDeferred<Unit>? = null
        var attenteEtat: CompletableDeferred<Unit>? = null
        /** Codes d'erreur à rendre, un par appel (vide : le serveur applique ses règles). */
        val pannesOuverture = ArrayDeque<String>()
        val pannesCloture = ArrayDeque<String>()
        var relectureEnPanne = false

        val ouvertes: List<Pause> get() = pauses.filter { it.fin == null }

        override suspend fun openPause(): String? {
            recu += "ouvrir"
            attenteOuverture?.await()
            pannesOuverture.removeFirstOrNull()?.let { return it }
            if (ouvertes.any { it.appareil == "nouveau" }) return "http_409:23505"
            pauses += Pause("nouveau", midi)
            return null
        }

        override suspend fun closePauses(endedAt: Instant): String? {
            recu += "clore"
            pannesCloture.removeFirstOrNull()?.let { return it }
            if (ouvertes.any { endedAt < it.debut }) return "http_400:23514"
            ouvertes.forEach { it.fin = endedAt }
            return null
        }

        override suspend fun openPausesSince(): List<String>? {
            recu += "relire"
            // Même format que PostgREST (décalage « +00:00 », microsecondes).
            return if (relectureEnPanne) null else ouvertes.map { it.debut.toString().replace("Z", "+00:00") }
        }

        override suspend fun reportStatus(active: Boolean) {
            recu += if (active) "état actif" else "état inactif"
            attenteEtat?.await()
        }
    }

    private val telephone = FauxTelephone()
    private val serveur = FauxServeur()

    private fun controleur(scope: CoroutineScope, file: Mutex = Mutex()) = SafetyPauseController(serveur, telephone, scope, file)

    /** Laisse avancer les envois en arrière-plan jusqu'à l'état voulu. */
    private suspend fun attendre(quoi: String, condition: () -> Boolean) {
        try {
            withTimeout(5_000) { while (!condition()) yield() }
        } catch (e: Exception) {
            throw AssertionError("Jamais obtenu : $quoi. Reçu par le serveur : ${serveur.recu}", e)
        }
    }

    private suspend fun laisserAvancer() = repeat(50) { yield() }

    /** Deux envois lancés ensemble peuvent partir dans l'autre ordre (plusieurs fils) : ici, l'essai choisit. */
    private class OrdreChoisi : CoroutineDispatcher() {
        val taches = ArrayDeque<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { taches += block }
    }

    // --- Retour immédiat -----------------------------------------------------------------

    @Test fun `« Envoi… » s'affiche dès l'appui, avant toute réponse du serveur`() = runBlocking<Unit> {
        serveur.attenteOuverture = CompletableDeferred()
        val c = controleur(this)
        assertTrue(c.pause())
        // Aucune étape réseau n'a encore eu lieu : l'écran le dit déjà.
        assertEquals(Action.PAUSE, c.state.value.sending)
        assertEquals(emptyList<String>(), serveur.recu)
        laisserAvancer()
        assertEquals("toujours en cours tant que le serveur n'a pas répondu", Action.PAUSE, c.state.value.sending)
        assertFalse("rien n'est annoncé avant la confirmation", telephone.enPause)
        serveur.attenteOuverture!!.complete(Unit)
        attendre("la pause confirmée") { c.state.value.sending == null }
        assertTrue(telephone.enPause)
    }

    @Test fun `l'écran change dès l'écriture confirmée, sans attendre l'envoi de l'état aux parents`() = runBlocking<Unit> {
        serveur.attenteEtat = CompletableDeferred()      // réseau très lent pour l'état
        val c = controleur(this)
        c.pause()
        attendre("l'envoi de l'état commencé") { "état inactif" in serveur.recu }
        assertNull("le bouton est de nouveau disponible", c.state.value.sending)
        assertTrue("la pause est affichée", telephone.enPause)
        serveur.attenteEtat!!.complete(Unit)
    }

    @Test fun `un second appui pendant l'envoi ne relance rien`() = runBlocking<Unit> {
        serveur.attenteOuverture = CompletableDeferred()
        val c = controleur(this)
        assertTrue(c.pause())
        assertFalse(c.pause())
        laisserAvancer()
        assertFalse(c.pause())
        assertFalse("ni dans l'autre sens", c.resume())
        serveur.attenteOuverture!!.complete(Unit)
        attendre("l'état envoyé") { "état inactif" in serveur.recu }
        assertEquals(listOf("ouvrir", "état inactif"), serveur.recu)
        assertEquals(1, serveur.pauses.size)
    }

    // --- Échecs --------------------------------------------------------------------------

    @Test fun `pause pas enregistrée - l'échec est affiché, l'analyse continue, un nouvel appui réessaie`() = runBlocking<Unit> {
        serveur.pannesOuverture += "http_0"
        val c = controleur(this)
        c.pause()
        attendre("l'échec affiché") { c.state.value.failed != null }
        assertEquals(Action.PAUSE, c.state.value.failure(pauseActive = false))
        assertNull(c.state.value.sending)
        assertFalse(telephone.enPause)
        laisserAvancer()
        assertEquals("aucun état envoyé pour une pause qui n'existe pas", listOf("ouvrir", "relire"), serveur.recu)

        assertTrue(c.pause())
        assertNull("le message d'échec s'efface dès le nouvel appui", c.state.value.failed)
        attendre("la pause enregistrée") { telephone.enPause && c.state.value.sending == null }
        assertNull(c.state.value.failed)
    }

    @Test fun `pause déjà ouverte sur le serveur (409) - c'est une réussite`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("nouveau", midi.minusSeconds(60))   // réponse perdue la première fois
        val c = controleur(this)
        c.pause()
        attendre("la pause affichée") { telephone.enPause && c.state.value.sending == null }
        assertNull(c.state.value.failed)
        assertEquals("toujours une seule pause", 1, serveur.pauses.size)
    }

    @Test fun `réponse perdue mais pause bien ouverte - c'est une réussite`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("nouveau", midi)   // le serveur a enregistré…
        serveur.pannesOuverture += "http_0"                // … mais sa réponse s'est perdue
        val c = controleur(this)
        c.pause()
        attendre("la fin de l'envoi") { c.state.value.sending == null }
        assertNull("les parents voient déjà la pause : aucun échec à annoncer", c.state.value.failed)
        assertTrue("l'analyse s'arrête", telephone.enPause)
    }

    @Test fun `une panne inattendue ne laisse jamais le bouton bloqué sur « Envoi… »`() = runBlocking<Unit> {
        val enPanne = object : SafetyPauseController.Server by serveur {
            override suspend fun openPause(): String? = throw IllegalStateException("panne")
        }
        val c = SafetyPauseController(enPanne, telephone, this, Mutex())
        c.pause()
        attendre("l'échec affiché") { c.state.value.failed == Action.PAUSE }
        assertNull(c.state.value.sending)
        assertTrue("un nouvel appui est possible", c.pause())
    }

    @Test fun `le message d'échec disparaît quand l'état réel le contredit`() {
        val reprise = SafetyPauseController.State(failed = Action.RESUME)
        assertEquals("toujours en pause : le message est vrai", Action.RESUME, reprise.failure(pauseActive = true))
        assertNull("la pause est close entre-temps : plus rien à dire", reprise.failure(pauseActive = false))
        val pause = SafetyPauseController.State(failed = Action.PAUSE)
        assertEquals(Action.PAUSE, pause.failure(pauseActive = false))
        assertNull(pause.failure(pauseActive = true))
        assertNull(SafetyPauseController.State().failure(pauseActive = true))
    }

    // --- Reprise -------------------------------------------------------------------------

    @Test fun `horloge du téléphone en retard de 40 s - la reprise réussit au deuxième essai`() = runBlocking<Unit> {
        val debut = Instant.parse("2026-12-10T12:00:00.123456Z")
        serveur.pauses += serveur.Pause("nouveau", debut)
        telephone.enPause = true
        telephone.retardSecondes = 40
        val c = controleur(this)
        c.resume()
        attendre("la reprise") { c.state.value.sending == null }
        assertNull(c.state.value.failed)
        assertFalse(telephone.enPause)
        assertEquals("fin de la pause = son début, à la microseconde près", debut, serveur.pauses.single().fin)
        attendre("l'état envoyé") { "état actif" in serveur.recu }
        assertEquals(listOf("clore", "relire", "clore", "état actif"), serveur.recu)
    }

    @Test fun `réponse perdue mais plus aucune pause ouverte - c'est une réussite`() = runBlocking<Unit> {
        serveur.pannesCloture += "http_0"
        telephone.enPause = true
        val c = controleur(this)
        c.resume()
        attendre("la reprise") { c.state.value.sending == null }
        assertNull(c.state.value.failed)
        assertFalse(telephone.enPause)
        attendre("l'état envoyé") { "état actif" in serveur.recu }
        assertEquals("aucun deuxième essai inutile", listOf("clore", "relire", "état actif"), serveur.recu)
    }

    @Test fun `reprise refusée deux fois - échec affiché, l'analyse reste en pause`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("nouveau", midi.minusSeconds(60))
        serveur.pannesCloture += listOf("http_503", "http_503")
        telephone.enPause = true
        val c = controleur(this)
        c.resume()
        attendre("l'échec affiché") { c.state.value.failed != null }
        assertEquals(Action.RESUME, c.state.value.failure(pauseActive = true))
        assertTrue(telephone.enPause)
        laisserAvancer()
        assertEquals("un seul nouvel essai", listOf("clore", "relire", "clore"), serveur.recu)
    }

    @Test fun `sans réseau - échec affiché sans insister`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("nouveau", midi.minusSeconds(60))
        serveur.pannesCloture += "http_0"
        serveur.relectureEnPanne = true
        telephone.enPause = true
        val c = controleur(this)
        c.resume()
        attendre("l'échec affiché") { c.state.value.failed == Action.RESUME }
        assertTrue(telephone.enPause)
        assertEquals(listOf("clore", "relire"), serveur.recu)
    }

    @Test fun `après un réappairage, la reprise clôt aussi la pause de l'ancien appareil`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("ancien", midi.minusSeconds(86_400))
        serveur.pauses += serveur.Pause("nouveau", midi.plusSeconds(25))    // et une horloge en retard
        telephone.enPause = true
        val c = controleur(this)
        c.resume()
        attendre("la reprise") { c.state.value.sending == null }
        assertNull(c.state.value.failed)
        assertEquals("plus aucune pause ouverte, quel que soit l'appareil", emptyList<Any>(), serveur.ouvertes)
        assertFalse(telephone.enPause)
    }

    @Test fun `la clôture vise l'enfant, pas l'appareil`() {
        // L'essai SQL des règles d'accès (0019) l'autorise : l'appareil appairé agit sur les pauses de son enfant.
        assertEquals("child_id=eq.lea&ended_at=is.null", SafetyPauseController.openPausesOf("lea"))
    }

    @Test fun `heure de fin - la plus tardive de l'horloge du téléphone et des débuts de pause`() {
        val apres = "2026-12-10T12:00:40.5+00:00"
        assertEquals(midi, SafetyPauseController.endedAt(midi, emptyList()))
        assertEquals(midi, SafetyPauseController.endedAt(midi, listOf("2026-12-10T11:59:00+00:00")))
        assertEquals(Instant.parse("2026-12-10T12:00:40.500Z"), SafetyPauseController.endedAt(midi, listOf("2026-12-10T11:59:00Z", apres)))
        assertEquals("un autre fuseau désigne le même instant", Instant.parse("2026-12-10T12:30:00Z"),
            SafetyPauseController.endedAt(midi, listOf("2026-12-10T13:30:00+01:00")))
        assertEquals("une heure illisible est ignorée", midi, SafetyPauseController.endedAt(midi, listOf("", "hier")))
    }

    // --- État envoyé aux parents : une seule file, valeur relue juste avant l'envoi ---------

    @Test fun `pause puis reprise rapides - la reprise attend la fin de l'envoi « inactif » en cours`() = runBlocking<Unit> {
        serveur.attenteEtat = CompletableDeferred()
        val c = controleur(this)
        c.pause()
        attendre("« inactif » en cours d'envoi") { "état inactif" in serveur.recu }
        assertTrue(c.resume())
        laisserAvancer()
        assertEquals("« Envoi… » pendant cette attente", Action.RESUME, c.state.value.sending)
        assertFalse("la reprise n'est pas encore écrite", "clore" in serveur.recu)
        serveur.attenteEtat!!.complete(Unit)
        attendre("l'état actif") { serveur.recu.last() == "état actif" }
        // Un « inactif » reçu après « clore » serait lu par le serveur comme « protection coupée ».
        assertEquals(listOf("ouvrir", "état inactif", "clore", "état actif"), serveur.recu)
    }

    @Test fun `la reprise double l'envoi de l'état - « inactif » n'est jamais envoyé`() {
        val ordre = OrdreChoisi()
        val c = controleur(CoroutineScope(ordre))
        c.pause()
        ordre.taches.removeFirst().run()        // la pause est écrite ; l'état attend son tour
        assertTrue(telephone.enPause)
        assertEquals(1, ordre.taches.size)
        c.resume()
        ordre.taches.removeLast().run()         // la reprise passe la première
        while (ordre.taches.isNotEmpty()) ordre.taches.removeFirst().run()
        assertEquals("relu au moment de partir : l'analyse a repris", listOf("ouvrir", "clore", "état actif", "état actif"), serveur.recu)
    }

    @Test fun `la valeur est relue juste avant l'envoi - accès aux notifications retiré entre-temps`() = runBlocking<Unit> {
        val file = Mutex()
        val c = controleur(this, file)
        file.withLock {
            c.reportStatus()
            laisserAvancer()
            telephone.accesAuxNotifications = false
        }
        attendre("l'état envoyé") { serveur.recu.isNotEmpty() }
        assertEquals(listOf("état inactif"), serveur.recu)
    }

    @Test fun `reprise sans accès aux notifications - les parents ne lisent pas « active »`() = runBlocking<Unit> {
        serveur.pauses += serveur.Pause("nouveau", midi.minusSeconds(60))
        telephone.enPause = true
        telephone.accesAuxNotifications = false
        val c = controleur(this)
        c.resume()
        attendre("l'état envoyé") { serveur.recu.any { it.startsWith("état") } }
        assertEquals(listOf("clore", "état inactif"), serveur.recu)
    }

    @Test fun `écouteur déconnecté - « inactif » dans la même file, même si l'accès est encore accordé`() = runBlocking<Unit> {
        val c = controleur(this)
        c.reportStatus(stopped = true)
        c.reportStatus()          // reconnecté juste après
        attendre("les deux états") { serveur.recu.size == 2 }
        assertEquals(listOf("état inactif", "état actif"), serveur.recu)
    }
}
