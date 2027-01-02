package fr.controleparental.child.data

import fr.controleparental.child.data.CallReporter.Outcome
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 38 — Envoi des appels : rien sans l'accord de l'enfant, l'autorisation Android et la
 * notification de supervision ; rien d'avant l'accord, d'une coupure ni d'un autre appairage ;
 * et jamais de trou silencieux ensuite, même si l'heure du téléphone a été changée.
 *
 * Téléphone et serveur FICTIFS, comme dans la réalité : Android écrit la ligne d'un appel à la
 * FIN de celui-ci, datée de son début, avec un numéro d'ordre toujours croissant.
 */
class CallReporterTest {

    private val m = 60_000L
    private val h = 60 * m
    private val jour = 24 * h
    private val d0 = 20_000 * jour                  // minuit d'un jour quelconque

    private val accordLea = CallSharing("telephone-lea", "2026-12-20T09:00:00+00:00")
    private fun reponse(statut: String) = SupabaseClient.RpcReply("""{"status":"$statut"}""", null)
    private fun panne(code: String, corps: String = "") = SupabaseClient.RpcReply(corps, code)

    /** Un téléphone, ce que l'enfant a choisi, et le serveur en face. */
    private inner class Scene(var heure: Long = d0 + 9 * h) : CallLogSource {
        val journal = mutableListOf<CallLogCollector.Entry>()
        private var numeroDOrdre = 0L
        var accord: CallSharing? = accordLea
        var autorisation = true
        var notificationVisible = true
        var journalLisible = true
        var lectures = 0
        var coupures = emptyList<VisibilityGaps.Gap>()
        var depart = CallStart()

        /** Appels acceptés par le serveur ; chaque requête reçue, dans l'ordre. */
        val recus = mutableListOf<String?>()
        val requetes = mutableListOf<JSONArray>()
        var serveur: () -> SupabaseClient.RpcReply = { reponse("ok") }
        var pendantLaLecture: () -> Unit = {}

        override fun isEnabledAndGranted() = accord != null && autorisation
        override fun lastId(): Long? { lectures++; return if (journalLisible) journal.lastOrNull()?.id ?: 0L else null }
        override fun after(id: Long): List<CallLogCollector.Entry>? {
            lectures++
            val lignes = journal.filter { it.id > id }
            pendantLaLecture()
            return if (journalLisible) lignes else null
        }

        /** Un appel se termine : sa ligne est écrite maintenant. */
        fun appel(qui: String?, debut: Long = heure) {
            journal += CallLogCollector.Entry(++numeroDOrdre, CallLogCollector.CallRow("incoming", qui, 65_000, debut))
        }
        fun appelDUrgence() { journal += CallLogCollector.Entry(++numeroDOrdre, null) }
        fun journalRemisAZero() { journal.clear(); numeroDOrdre = 0 }

        fun releve(): Outcome = runBlocking {
            CallReporter(
                log = this@Scene, visible = { notificationVisible }, sharing = { accord },
                endSharing = { if (accord == it) accord = null },
                gaps = { coupures },
                send = { a, appels ->
                    assertEquals("envoi pour un autre accord", accord, a)
                    requetes += appels
                    serveur().also { r ->
                        if (r.error == null && r.body.contains("ok")) {
                            for (i in 0 until appels.length()) recus += appels.getJSONObject(i).opt("number") as? String
                        }
                    }
                },
                start = depart, now = { heure },
            ).report()
        }

        /** Application arrêtée puis relancée : tout ce qui est en mémoire est perdu. */
        fun relancer() { depart = CallStart() }

        fun passer(ms: Long) { heure += ms }
    }

    /** Scène où l'accord est déjà en place et le point de départ posé. */
    private fun enCours(heure: Long = d0 + 9 * h) = Scene(heure).also { assertEquals(Outcome.STARTED, it.releve()); it.passer(m) }

    // --- Rien sans accord, autorisation et notification ----------------------------------

    @Test fun sansAccordRienNEstLu() {
        val s = Scene().apply { accord = null; appel("avant") }
        assertEquals(Outcome.OFF, s.releve())
        assertEquals("aucune lecture du journal", 0, s.lectures)
        assertTrue(s.requetes.isEmpty())
    }

    @Test fun sansAutorisationAndroidRienNEstLuEtLeRetourRepartDuPresent() {
        val s = enCours()
        s.autorisation = false; s.lectures = 0
        s.appel("sans autorisation"); s.passer(m)
        assertEquals(Outcome.OFF, s.releve())
        assertEquals(0, s.lectures)
        s.autorisation = true
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.appel("après"); s.passer(m)
        s.releve()
        assertEquals(listOf("après"), s.recus)
    }

    @Test fun sansNotificationVisibleRienNEstLu() {
        val s = enCours()
        s.notificationVisible = false; s.lectures = 0; s.appel("a")
        assertEquals(Outcome.LATER, s.releve())
        assertEquals(0, s.lectures)
        assertTrue(s.requetes.isEmpty())
    }

    // --- Rien d'avant l'accord -----------------------------------------------------------

    @Test fun lesAppelsDAvantLAccordNePartentJamais() {
        val s = Scene().apply { appel("il y a un mois", heure - 30 * jour); appel("il y a une minute", heure - m) }
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(5 * m)
        assertEquals(Outcome.DONE, s.releve())
        s.appel("depuis l'accord"); s.passer(m)
        assertEquals(Outcome.DONE, s.releve())
        assertEquals(listOf("depuis l'accord"), s.recus)
    }

    @Test fun restaurationApresLAccordAucunAncienAppelNEstEnvoye() {
        // Un changement de téléphone (Smart Switch, sauvegarde Google) remet d'ANCIENS appels dans
        // le journal, avec des numéros d'ordre neufs : leur date reste une borne en plus.
        val s = enCours()
        val anciens = listOf(400 * jour, 30 * jour, 2 * h, 2 * m)
        anciens.forEach { s.appel("restauré", s.heure - it) }
        s.appel("depuis l'accord"); s.passer(m)
        assertEquals(Outcome.DONE, s.releve())
        // Même chose quand l'application est relancée entre-temps : on repart du présent.
        s.passer(h); s.relancer(); assertEquals(Outcome.STARTED, s.releve()); s.passer(m)
        anciens.forEach { s.appel("restauré", s.heure - it) }
        s.appel("après la relance"); s.passer(m)
        assertEquals(Outcome.DONE, s.releve())
        assertEquals(listOf("depuis l'accord", "après la relance"), s.recus)
    }

    @Test fun unAppelCommenceAvantLAccordNePartPas() {
        val s = Scene()
        val debut = s.heure - 10 * m
        s.releve(); s.passer(5 * m)
        s.appel("commencé avant", debut); s.appel("après"); s.passer(m)
        s.releve()
        assertEquals(listOf("après"), s.recus)
    }

    @Test fun lesAppelsEntreUnRetraitEtUnNouvelAccordNePartentJamais() {
        val s = enCours()
        s.appel("premier accord"); s.passer(m); s.releve()
        s.accord = null; s.releve()
        s.passer(m); s.appel("pendant le retrait"); s.passer(m)
        s.accord = CallSharing("telephone-lea", "2026-12-21T09:00:00+00:00")
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.appel("nouvel accord"); s.passer(m); s.releve()
        assertEquals(listOf("premier accord", "nouvel accord"), s.recus)
    }

    @Test fun retraitEtNouvelAccordEntreDeuxRelevesRepartDuPresent() {
        // Aucun relevé pendant le retrait : seul l'instant donné par le serveur les distingue.
        val s = enCours()
        s.appel("pendant le retrait")
        s.accord = CallSharing("telephone-lea", "2026-12-21T09:00:00+00:00")
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.releve()
        assertTrue(s.requetes.isEmpty())
    }

    @Test fun unAutreAppairageRepartDuPresent() {
        val s = enCours()
        s.appel("ancien appairage")
        s.accord = accordLea.copy(deviceId = "telephone-hugo")
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.appel("nouvel appairage"); s.passer(m); s.releve()
        assertEquals(listOf("nouvel appairage"), s.recus)
    }

    // --- Ce qui part ---------------------------------------------------------------------

    @Test fun seulementQuatreInformationsParAppel() {
        val s = enCours()
        s.appel("+33639980001"); s.appel(null); s.passer(m); s.releve()
        val (a, b) = listOf(s.requetes.single().getJSONObject(0), s.requetes.single().getJSONObject(1))
        assertEquals(setOf("number", "direction", "duration_ms", "occurred_at"), a.keys().asSequence().toSet())
        assertEquals("+33639980001", a.getString("number"))
        assertEquals("incoming", a.getString("direction"))
        assertEquals(65_000L, a.getLong("duration_ms"))
        assertEquals(BatchRows.iso(d0 + 9 * h + m), a.getString("occurred_at"))
        assertTrue("numéro masqué : clé présente, valeur nulle", b.has("number") && b.isNull("number"))
    }

    @Test fun unAppelLongPendantLequelUnAutreArriveNEstPasPerdu() {
        // La ligne de l'appel long est écrite APRÈS celle de l'appel manqué, avec une date plus
        // ancienne. L'ancien filigrane (plus grande date envoyée) la sautait pour toujours.
        val s = enCours()
        val debut = s.heure
        s.passer(10 * m); s.appel("manqué pendant l'appel long"); s.passer(m); s.releve()
        s.passer(20 * m); s.appel("appel long", debut); s.passer(m); s.releve()
        assertEquals(listOf("manqué pendant l'appel long", "appel long"), s.recus)
    }

    @Test fun unAppelDUrgenceNeDeclencheAucuneRequete() {
        val s = enCours()
        s.appelDUrgence(); s.passer(m)
        assertEquals("même issue qu'un relevé sans appel", Outcome.DONE, s.releve())
        assertTrue(s.requetes.isEmpty())
        s.appel("après"); s.appelDUrgence(); s.passer(m); s.releve()
        assertEquals(listOf("après"), s.recus)
        assertEquals(1, s.requetes.single().length())
    }

    @Test fun centAppelsAuPlusParRequete() {
        val s = enCours()
        repeat(250) { s.appel("appel $it") }
        s.passer(m)
        assertEquals(Outcome.DONE, s.releve())
        assertEquals(listOf(100, 100, 50), s.requetes.map { it.length() })
        assertEquals((0 until 250).map { "appel $it" }, s.recus)
    }

    // --- Arrêt immédiat ------------------------------------------------------------------

    @Test fun unRetraitPendantLEnvoiArreteLaSuite() {
        val s = enCours()
        repeat(250) { s.appel("appel $it") }
        s.serveur = { s.accord = null; reponse("ok") }
        s.passer(m)
        assertEquals(Outcome.STOPPED, s.releve())
        assertEquals("un seul lot parti", 1, s.requetes.size)
        assertNull(s.depart.current())
        assertEquals(Outcome.OFF, s.releve())
        assertEquals(1, s.requetes.size)
    }

    @Test fun lAutorisationRetireeEntreDeuxLotsArreteLaSuite() {
        val s = enCours()
        repeat(150) { s.appel("appel $it") }
        s.serveur = { s.autorisation = false; reponse("ok") }
        s.passer(m)
        assertEquals(Outcome.STOPPED, s.releve())
        assertEquals("un seul lot parti", 1, s.requetes.size)
        assertNull(s.depart.current())
    }

    @Test fun laNotificationDisparueEntreDeuxLotsSuspendLEnvoi() {
        val s = enCours()
        repeat(150) { s.appel("appel $it") }
        s.serveur = { s.notificationVisible = false; reponse("ok") }
        s.passer(m)
        assertEquals(Outcome.LATER, s.releve())
        assertEquals(1, s.requetes.size)
        // Elle revient : la suite part, sans rien renvoyer.
        s.notificationVisible = true; s.serveur = { reponse("ok") }
        s.releve()
        assertEquals((0 until 150).map { "appel $it" }, s.recus)
    }

    @Test fun leServeurDitQueLePartageEstArrete() {
        val s = enCours()
        s.appel("a"); s.serveur = { reponse("not_shared") }; s.passer(m)
        assertEquals(Outcome.STOPPED, s.releve())
        assertNull("accord oublié sur le téléphone aussi", s.accord)
        s.lectures = 0
        assertEquals(Outcome.OFF, s.releve())
        assertEquals(0, s.lectures)
    }

    @Test fun unNouvelAccordDonnePendantLaReponseNestPasEfface() {
        val s = enCours()
        val nouveau = accordLea.copy(since = "2026-12-21T09:00:00+00:00")
        s.appel("a"); s.passer(m)
        s.serveur = { s.accord = nouveau; reponse("not_shared") }
        assertEquals(Outcome.STOPPED, s.releve())
        assertEquals(nouveau, s.accord)
        assertEquals(Outcome.STARTED, s.releve())
    }

    // --- Pannes et refus -----------------------------------------------------------------

    @Test fun apresUnePanneLesMemesAppelsRepartentSansTrou() {
        val pannes = listOf(
            panne("http_0"), panne("http_500"), panne("http_503"), panne("http_429"), panne("http_408"),
            panne("http_401"), panne("auth_http_0"), panne("refresh_http_500"), panne("http_403:42501"),
            // Serveur sans la migration 0097.
            panne("http_404:PGRST202", """{"code":"PGRST202"}"""),
            reponse("rate_limited"), reponse("autre chose"), SupabaseClient.RpcReply("illisible", null), SupabaseClient.RpcReply("", null),
        )
        for (p in pannes) {
            val s = enCours()
            s.appel("a"); s.passer(m)
            s.serveur = { p }
            assertEquals("$p", Outcome.LATER, s.releve())
            assertEquals("$p : une seule tentative par relevé", 1, s.requetes.size)
            s.appel("b"); s.passer(m)
            s.serveur = { reponse("ok") }
            assertEquals("$p", Outcome.DONE, s.releve())
            assertEquals("$p", listOf("a", "b"), s.recus)
        }
    }

    @Test fun unLotRefusePourDeBonNeBloquePasLesSuivants() {
        for (code in listOf("http_400:22023", "http_413", "http_422")) {
            val s = enCours()
            s.appel("refusé"); s.passer(m)
            s.serveur = { panne(code) }
            s.releve()
            s.appel("suivant"); s.passer(m)
            s.serveur = { reponse("ok") }
            s.releve()
            assertEquals(code, listOf("suivant"), s.recus)
            assertEquals("$code : jamais renvoyé en boucle", 2, s.requetes.size)
        }
    }

    @Test fun journalIllisibleRienNeChange() {
        val s = enCours()
        s.appel("a"); s.journalLisible = false; s.passer(m)
        assertEquals(Outcome.LATER, s.releve())
        s.journalLisible = true
        s.releve()
        assertEquals(listOf("a"), s.recus)
    }

    @Test fun journalEffaceOuRemisAZeroLesSuivantsPartent() {
        val s = enCours()
        s.appel("a"); s.appel("b"); s.passer(m); s.releve()
        // L'enfant efface son dernier appel : rien n'est renvoyé.
        s.journal.removeAt(s.journal.lastIndex)
        assertEquals(Outcome.DONE, s.releve())
        s.appel("c"); s.passer(m); s.releve()
        // Journal remis à zéro (numéros d'ordre qui repartent de 1).
        s.journalRemisAZero()
        assertEquals(Outcome.DONE, s.releve())
        s.appel("d"); s.passer(m); s.releve()
        assertEquals(listOf("a", "b", "c", "d"), s.recus)
    }

    // --- Heure du téléphone changée ------------------------------------------------------

    @Test fun heureAvanceePuisRemiseLesAppelsSuivantsPartentToutDeSuite() {
        // Avant : l'appel daté du futur poussait le filigrane, plus rien ne partait pendant 30 jours.
        val s = enCours()
        s.passer(30 * jour); s.appel("daté du futur"); s.passer(-30 * jour + m)
        s.releve()
        s.appel("le jour même"); s.passer(m); s.releve()
        s.passer(jour); s.appel("le lendemain"); s.passer(m); s.releve()
        assertEquals(listOf("le jour même", "le lendemain"), s.recus)
    }

    @Test fun relanceeAvecLHeureAvanceeAucunTrouApresLaRemise() {
        // Avant : le plancher restait 30 jours dans le futur. L'enfant avance la date pour un
        // jeu, l'application est relancée, la date est remise.
        val s = enCours()
        s.passer(30 * jour); s.relancer()
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(-30 * jour + m)
        assertEquals("le point de départ revient au présent", Outcome.STARTED, s.releve())
        s.passer(m); s.appel("le jour même"); s.passer(m); s.releve()
        assertEquals(listOf("le jour même"), s.recus)
    }

    @Test fun heureReculeeLesAppelsSuivantsPartent() {
        val s = enCours()
        s.passer(2 * h); s.appel("avant le recul"); s.passer(m); s.releve()
        s.passer(-h); s.appel("après le recul"); s.passer(m); s.releve()
        s.passer(-3 * h)                                 // avant l'heure du point de départ
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.appel("après le second recul"); s.passer(m); s.releve()
        assertEquals(listOf("avant le recul", "après le recul", "après le second recul"), s.recus)
    }

    @Test fun heureReculeePuisRemiseLEnvoiReprendSansRienDAncien() {
        val s = Scene().apply { appel("avant l'accord", heure - h) }
        assertEquals(Outcome.STARTED, s.releve()); s.passer(m)
        s.appel("a"); s.passer(m); s.releve()
        s.passer(-5 * h)                                 // bien avant l'accord et l'appel « avant »
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(5 * h); s.appel("après la remise"); s.passer(m)
        assertEquals(Outcome.DONE, s.releve())
        assertEquals(listOf("a", "après la remise"), s.recus)
    }

    // --- Coupures de la supervision (invariant c) ----------------------------------------

    /** Constats réels de la supervision (VisibilityGaps), au rythme de la scène. */
    private inner class Supervision(val s: Scene, private var processus: String = "processus-1", private var boot: Int = 3) {
        private var etat = VisibilityGaps.State()
        private var ecoule = 100 * h
        fun constat(visible: Boolean = true, apres: Long = 0): VisibilityGaps.Step {
            ecoule += apres
            val pas = VisibilityGaps.observe(etat, visible, s.heure, ecoule, processus, boot)
            if (pas.persist) {
                if (pas.forgottenUntil > 0L) s.depart.onGapForgotten(pas.forgottenUntil)
                etat = pas.state
            }
            s.coupures = VisibilityGaps.excluded(etat, s.heure)
            return pas
        }
        fun relancer(redemarrage: Boolean = false) {
            processus += "'"; if (redemarrage) { boot++; ecoule = 30_000 }
            s.relancer()
        }
    }

    @Test fun unAppelPendantUneCoupureObserveeNePartPas() {
        val s = enCours(); val v = Supervision(s)
        v.constat()
        s.appel("avant la coupure"); s.passer(m)
        s.notificationVisible = false; v.constat(visible = false, apres = m)
        s.passer(5 * m); s.appel("pendant la coupure"); s.passer(5 * m)
        s.notificationVisible = true; v.constat(apres = 10 * m)
        s.passer(m); s.appel("après la coupure"); s.passer(m); v.constat(apres = 2 * m)
        s.releve()
        // L'appel d'avant tombe entre deux constats : la coupure commence au dernier constat visible.
        assertEquals(listOf("après la coupure"), s.recus)
    }

    @Test fun uneCoupureConstateePendantLaLectureCompteAussi() {
        val s = enCours()
        s.appel("dans la coupure"); s.passer(m)
        s.pendantLaLecture = { s.coupures = listOf(VisibilityGaps.Gap(d0, s.heure)) }
        assertEquals(Outcome.DONE, s.releve())
        assertTrue(s.requetes.isEmpty())
    }

    @Test fun redemarrageAvecHeureReculeeAucunAppelDeLaCoupure() {
        // Visible à 10 h ; arrêt ; l'heure est reculée pendant l'arrêt (appel daté 9 h 10) puis
        // rattrapée : 10 h 05 au redémarrage. La coupure [10 h, 10 h 05] ne contient pas l'appel.
        val s = enCours(d0 + 6 * h); val v = Supervision(s)
        s.heure = d0 + 10 * h; v.constat()
        s.appel("pendant l'arrêt", d0 + 9 * h + 10 * m)
        s.heure = d0 + 10 * h + 5 * m; v.relancer(redemarrage = true); v.constat()
        assertFalse(CollectionWindows.inGap(d0 + 9 * h + 10 * m, s.coupures))
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(15 * m); s.appel("après la relance"); s.passer(m); v.constat(apres = 16 * m); s.releve()
        assertEquals(listOf("après la relance"), s.recus)
    }

    @Test fun memeDemarrageHeureReculeePuisRemiseAucunAppelDeLaCoupure() {
        // Arrêt forcé à 10 h ; heure reculée à 9 h 20 (appel daté 9 h 25) puis remise ; relance
        // à 10 h 30 : l'écart net est nul, rien ne le prouve.
        val s = enCours(d0 + 6 * h); val v = Supervision(s)
        s.heure = d0 + 10 * h; v.constat()
        s.appel("pendant l'arrêt", d0 + 9 * h + 25 * m)
        s.heure = d0 + 10 * h + 30 * m; v.relancer(); v.constat(apres = 30 * m)
        assertFalse(CollectionWindows.inGap(d0 + 9 * h + 25 * m, s.coupures))
        s.releve()
        s.passer(m); s.appel("après la relance"); s.passer(m); v.constat(apres = 2 * m); s.releve()
        assertEquals(listOf("après la relance"), s.recus)
    }

    @Test fun redemarrageApresUneHeureAvanceeNiFuturNiTrou() {
        // Heure avancée à 14 h pendant l'arrêt (appel daté 14 h), puis remise : 11 h 30.
        val s = enCours(d0 + 6 * h); val v = Supervision(s)
        s.heure = d0 + 10 * h; v.constat()
        s.appel("daté de 14 h", d0 + 14 * h)
        s.heure = d0 + 11 * h + 30 * m; v.relancer(redemarrage = true); v.constat()
        s.releve()
        // Avant : plancher à 14 h, donc plus rien jusque-là.
        s.passer(10 * m); s.appel("à 11 h 40"); s.passer(m); v.constat(apres = 11 * m); s.releve()
        s.heure = d0 + 15 * h; v.constat(apres = 3 * h); s.releve()
        assertEquals(listOf("à 11 h 40"), s.recus)
    }

    @Test fun redemarrageAvecUnReculProuveNiAncienneHeureNiTrou() {
        // Dernier appel daté 10 h 40 ; redémarrage, le téléphone affiche 8 h.
        val s = enCours(d0 + 6 * h); val v = Supervision(s)
        s.heure = d0 + 10 * h; v.constat()
        s.appel("à l'ancienne heure", d0 + 10 * h + 40 * m)
        s.heure = d0 + 8 * h; v.relancer(redemarrage = true); v.constat()
        s.releve()
        // Avant : plancher à 10 h 40, donc plus rien jusque-là.
        s.heure = d0 + 11 * h; v.constat(apres = 3 * h); s.appel("à 11 h"); s.passer(m); v.constat(apres = m); s.releve()
        assertEquals(listOf("à 11 h"), s.recus)
    }

    @Test fun unAppelDUneCoupureOublieeNePartJamais() {
        // Téléphone sans réseau pendant des jours : la coupure est oubliée (4 jours) avant que
        // l'appel ait été lu. Il ne pourrait plus être écarté : on repart du présent.
        val s = enCours(d0); val v = Supervision(s)
        v.constat()
        s.serveur = { panne("http_0") }
        s.passer(h); s.notificationVisible = false; v.constat(visible = false, apres = h)
        s.passer(h); s.appel("pendant la coupure"); s.passer(h)
        s.notificationVisible = true; v.constat(apres = 2 * h)
        s.passer(5 * jour)
        val pas = v.constat(apres = 5 * jour)
        assertEquals("coupure oubliée", 0, pas.state.gaps.size)
        s.serveur = { reponse("ok") }
        assertEquals(Outcome.STARTED, s.releve())
        s.passer(m); s.appel("après"); s.passer(m); v.constat(apres = 2 * m); s.releve()
        assertEquals(listOf("après"), s.recus)
    }

    @Test fun unOubliPendantLEnvoiArreteLaSuite() {
        val s = enCours()
        repeat(150) { s.appel("appel $it") }
        s.passer(m)
        s.serveur = { s.depart.onGapForgotten(s.heure); reponse("ok") }
        assertEquals(Outcome.LATER, s.releve())
        assertEquals(1, s.requetes.size)
        assertEquals(Outcome.STARTED, s.releve())
    }

    @Test fun unOubliPendantLaLectureNEnvoieRien() {
        // La coupure est oubliée entre la lecture des lignes et l'envoi : elle ne figure plus
        // dans la liste, l'appel ne pourrait pas être écarté.
        val s = enCours()
        s.appel("pendant une coupure oubliée"); s.passer(m)
        s.pendantLaLecture = { s.depart.onGapForgotten(s.heure) }
        assertEquals(Outcome.LATER, s.releve())
        assertTrue(s.requetes.isEmpty())
    }

    @Test fun oublierUneCoupureDAvantLeDepartNeChangeRien() {
        val s = enCours()
        s.depart.onGapForgotten(d0 + 9 * h)
        s.appel("a"); s.passer(m); s.releve()
        assertEquals(listOf("a"), s.recus)
    }
}
