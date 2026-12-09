package fr.controleparental.child.data

import fr.controleparental.child.data.ReportTrigger.Decision
import fr.controleparental.child.data.ReportTrigger.Reason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 17 (#37, #40) — Envois immédiats sur événement : changement d'autorisation
 * (accès à l'utilisation surtout → relevé COMPLET), démarrage, retour du réseau,
 * fin de l'appairage, ouverture de l'appli, « Actualiser maintenant ».
 */
class ReportTriggerTest {

    private val base = StatusRows.Protections(
        usageAccess = false, overlay = false, notifications = true, location = false,
        deviceAdmin = false, batteryUnrestricted = false, supervisionState = "active", isDeviceOwner = false,
    )

    @Test fun accesALUtilisationAccordeDemandeUnReleveComplet() {
        assertEquals(Reason.USAGE_ACCESS_GRANTED, ReportTrigger.permissionChange(base, base.copy(usageAccess = true)))
        assertEquals("inconnu → accordé", Reason.USAGE_ACCESS_GRANTED,
            ReportTrigger.permissionChange(base.copy(usageAccess = null), base.copy(usageAccess = true)))
    }

    @Test fun touteAutreAutorisationAccordeeOuRetireeEstSignalee() {
        val changes = listOf(
            base.copy(overlay = true), base.copy(notifications = false), base.copy(location = true),
            base.copy(deviceAdmin = true), base.copy(batteryUnrestricted = true), base.copy(isDeviceOwner = true),
        )
        for (c in changes) assertEquals(c.toString(), Reason.PERMISSION_CHANGED, ReportTrigger.permissionChange(base, c))
        // Retrait de l'accès à l'utilisation : signalé aussi (pas comme un octroi).
        val granted = base.copy(usageAccess = true)
        assertEquals(Reason.PERMISSION_CHANGED, ReportTrigger.permissionChange(granted, base))
    }

    @Test fun rienDeNouveauOuPremiereLecture() {
        assertNull("première lecture : le démarrage relève déjà", ReportTrigger.permissionChange(null, base))
        assertNull("aucun changement", ReportTrigger.permissionChange(base, base.copy()))
        assertNull("l'état du service a son propre signal", ReportTrigger.permissionChange(base, base.copy(supervisionState = "stopped")))
    }

    @Test fun evenementImmediatMaisJamaisDeuxEnvoisEn10s() {
        for (r in listOf(Reason.PERMISSION_CHANGED, Reason.USAGE_ACCESS_GRANTED, Reason.START, Reason.PAIRED)) {
            assertEquals("$r sans envoi récent", Decision.RUN, ReportTrigger.decide(r, 100_000L, null, null))
            assertEquals("$r 12 s après", Decision.RUN, ReportTrigger.decide(r, 100_000L, 88_000L, 88_000L))
            assertEquals("$r 5 s après : attend (pas perdu)", Decision.DEFER, ReportTrigger.decide(r, 100_000L, 95_000L, 95_000L))
            assertEquals("$r juste après un ÉCHEC : attend aussi", Decision.DEFER, ReportTrigger.decide(r, 100_000L, null, 95_000L))
        }
    }

    @Test fun ouvertureDeLAppli() {
        assertEquals(Decision.SKIP, ReportTrigger.decide(Reason.APP_OPENED, 100_000L, 40_000L, 40_000L))
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.APP_OPENED, 300_000L, 40_000L, 40_000L))
        assertEquals("aucun relevé réussi", Decision.RUN, ReportTrigger.decide(Reason.APP_OPENED, 300_000L, null, 200_000L))
    }

    @Test fun retourDuReseau() {
        assertEquals("relevé récent réussi", Decision.SKIP, ReportTrigger.decide(Reason.NETWORK_BACK, 100_000L, 70_000L, 70_000L))
        assertEquals("relevé ancien", Decision.RUN, ReportTrigger.decide(Reason.NETWORK_BACK, 200_000L, 70_000L, 70_000L))
        assertEquals("dernier essai en échec", Decision.RUN, ReportTrigger.decide(Reason.NETWORK_BACK, 200_000L, 70_000L, 170_000L))
    }

    @Test fun actualiserMaintenant() {
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.REFRESH_COMMAND, 100_000L, null, null))
        assertEquals("aucune limite d'événement", Decision.RUN, ReportTrigger.decide(Reason.REFRESH_COMMAND, 100_000L, 85_000L, 99_000L))
        assertEquals("relevé réussi il y a 3 s : réutilisé", Decision.REUSE, ReportTrigger.decide(Reason.REFRESH_COMMAND, 100_000L, 97_000L, 97_000L))
    }

    @Test fun lEvenementLePlusImportantEstGarde() {
        assertEquals(Reason.USAGE_ACCESS_GRANTED, ReportTrigger.merge(Reason.APP_OPENED, Reason.USAGE_ACCESS_GRANTED))
        assertEquals(Reason.USAGE_ACCESS_GRANTED, ReportTrigger.merge(Reason.USAGE_ACCESS_GRANTED, Reason.NETWORK_BACK))
        assertEquals(Reason.START, ReportTrigger.merge(null, Reason.START))
    }

    @Test fun etatDesProtectionsEnvoyeSiLaSupervisionNEstPlusVisible() {
        // Événements : le parent apprend au moins l'état des protections (ligne réduite).
        for (r in listOf(Reason.PERMISSION_CHANGED, Reason.USAGE_ACCESS_GRANTED, Reason.REFRESH_COMMAND, Reason.START, Reason.PAIRED)) {
            assertTrue(r.toString(), r.sendsProtectionsWhenHidden)
        }
        // Cadence et filet de secours : rien (le signal « notifications coupées » s'en charge).
        for (r in listOf(Reason.CADENCE, Reason.FALLBACK, Reason.APP_OPENED, Reason.NETWORK_BACK)) {
            assertFalse(r.toString(), r.sendsProtectionsWhenHidden)
        }
    }

    @Test fun raisonTransmiseALaTacheWorkManager() {
        for (r in Reason.values()) assertEquals(r, Reason.fromWire(r.wire))
        assertNull(Reason.fromWire(null))
        assertNull(Reason.fromWire("inconnue"))
    }

    @Test fun auPlusSixEnvoisSurEvenementParDixMinutes() {
        val now = 1_000_000L
        // 6 envois sur événement dans les 10 dernières minutes : le suivant attend (regroupé).
        val runs = (1..6).map { now - it * 60_000L }
        assertEquals(6, ReportTrigger.eventsInWindow(runs, now))
        assertEquals(Decision.DEFER, ReportTrigger.decide(Reason.PERMISSION_CHANGED, now, now - 60_000L, now - 60_000L, eventsInWindow = 6))
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.PERMISSION_CHANGED, now, now - 60_000L, now - 60_000L, eventsInWindow = 5))
        // Les envois plus anciens que 10 min sortent de la fenêtre.
        assertEquals(0, ReportTrigger.eventsInWindow(listOf(now - 11 * 60_000L), now))
        // La fréquence choisie et « Actualiser maintenant » ne sont pas plafonnés.
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.CADENCE, now, null, null, eventsInWindow = 99))
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.REFRESH_COMMAND, now, null, null, eventsInWindow = 99))
        assertFalse(Reason.REFRESH_COMMAND.isEvent)
        assertTrue(Reason.START.isEvent && Reason.APP_OPENED.isEvent && Reason.NETWORK_BACK.isEvent)
    }

    @Test fun ligneDEtatAjouteeSeulementSiElleChange() {
        val p = base.copy(usageAccess = true)
        val f1 = StatusDedup.fingerprint(76, false, 18_400_000_000L, p)
        val t = 1_800_000_000_000L
        assertTrue("première ligne", StatusDedup.shouldInsert(false, f1, null, 0L, t))
        assertFalse("rien n'a changé (cadence)", StatusDedup.shouldInsert(false, f1, f1, t - 5 * 60_000L, t))
        assertEquals("batterie 76 → 77 % : même palier de 5 %", f1, StatusDedup.fingerprint(77, false, 18_400_000_000L, p))
        assertTrue("autorisation retirée", StatusDedup.shouldInsert(false, StatusDedup.fingerprint(76, false, 18_400_000_000L, base), f1, t - 60_000L, t))
        assertTrue("au plus tard toutes les heures", StatusDedup.shouldInsert(false, f1, f1, t - 60 * 60_000L, t))
        assertTrue("événement : toujours une ligne", StatusDedup.shouldInsert(true, f1, f1, t - 60_000L, t))
        assertTrue(Reason.START.forcesStatusRow && Reason.REFRESH_COMMAND.forcesStatusRow)
        assertFalse(Reason.CADENCE.forcesStatusRow || Reason.FALLBACK.forcesStatusRow)
    }

    @Test fun lOctroiDuTempsDEcranNEstJamaisRetenuParLesAutresEvenements() {
        val now = 1_000_000L
        // Six changements d'autorisation (administrateur, superposition…) dans la fenêtre :
        val runs = (1..6).map { Reason.PERMISSION_CHANGED to now - it * 60_000L }
        assertEquals(6, ReportTrigger.eventsInWindow(runs, Reason.PERMISSION_CHANGED, now))
        // … l'accès au temps d'écran accordé part quand même (compteur propre, vide).
        assertEquals(0, ReportTrigger.eventsInWindow(runs, Reason.USAGE_ACCESS_GRANTED, now))
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.USAGE_ACCESS_GRANTED, now, now - 60_000L, now - 60_000L,
            ReportTrigger.eventsInWindow(runs, Reason.USAGE_ACCESS_GRANTED, now)))
        // Bascule répétée de l'accès : au plus 2 relevés immédiats par 10 min.
        val grants = listOf(Reason.USAGE_ACCESS_GRANTED to now - 120_000L, Reason.USAGE_ACCESS_GRANTED to now - 60_000L)
        assertEquals(Decision.DEFER, ReportTrigger.decide(Reason.USAGE_ACCESS_GRANTED, now, now - 60_000L, now - 60_000L,
            ReportTrigger.eventsInWindow(grants, Reason.USAGE_ACCESS_GRANTED, now)))
        // Démarrage et appairage : jamais retenus.
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.START, now, null, null, eventsInWindow = 99))
        assertEquals(Decision.RUN, ReportTrigger.decide(Reason.PAIRED, now, null, null, eventsInWindow = 99))
    }
}
