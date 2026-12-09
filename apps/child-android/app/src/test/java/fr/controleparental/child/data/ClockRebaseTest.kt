package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 21 — Défaut S19.1, rejoué de façon DÉTERMINISTE : un faux historique d'usage
 * qu'« Android » re-date du même écart quand l'heure du téléphone change (comme
 * UsageStatsService), et la vraie chaîne de calcul de l'appli (ClockRebase →
 * CollectionWindows.visibleWindows → UsageAggregation). Rien d'avant l'appairage ni
 * d'une coupure ne doit jamais être compté ; l'usage légitime reste compté.
 */
class ClockRebaseTest {

    private val min = 60_000L
    private val jeu = "fr.exemple.jeu"
    private val video = "fr.exemple.video"

    /** Téléphone fictif : heure murale, temps écoulé, numéro de démarrage, historique d'usage. */
    private class Telephone(var wall: Long, var elapsed: Long, var boot: Int = 7, var process: String = "p1") {
        val events = mutableListOf<UsageAggregation.Event>()
        fun passer(ms: Long) { wall += ms; elapsed += ms }
        fun jouer(pkg: String, ms: Long) {
            events += UsageAggregation.Event(pkg, UsageAggregation.Type.RESUMED, wall)
            passer(ms)
            events += UsageAggregation.Event(pkg, UsageAggregation.Type.PAUSED, wall)
        }
        /** L'enfant change l'heure : Android re-date TOUT l'historique du même écart. */
        fun changerHeure(delta: Long) {
            wall += delta
            for (i in events.indices) events[i] = events[i].copy(ts = events[i].ts + delta)
        }
        fun redemarrer(ms: Long) { boot++; elapsed = 5_000L; wall += ms; process = "p$boot" }
    }

    /** Ce que l'appli enverrait pour [pkg] (ms), avec ou sans le correctif. */
    private fun envoye(t: Telephone, pkg: String, enrolledAt: Long, gaps: List<VisibilityGaps.Gap>, clock: ClockRebase.State?): Long {
        val floor = clock?.let { ClockRebase.usageFloor(enrolledAt, 0L, it) } ?: enrolledAt
        val excl = clock?.let { ClockRebase.usageGaps(gaps, it) } ?: gaps
        val agg = HashMap<String, UsageAggregation.Agg>()
        val dayStart = t.wall - 24 * 60 * min
        for ((a, b) in CollectionWindows.visibleWindows(dayStart, t.wall, floor, excl)) {
            UsageAggregation.aggregate(t.events.filter { it.ts in a until b }.sortedBy { it.ts }, a, b, agg)
        }
        return agg[pkg]?.foregroundMs ?: 0L
    }

    private data class Scene(val t: Telephone, val pairing: Long, var clock: ClockRebase.State, val gaps: List<VisibilityGaps.Gap>)

    /** Jeu AVANT l'appairage (20 min), vidéo légitime (5 min), jeu pendant une coupure (3 min). */
    private fun scene(): Scene {
        val t = Telephone(wall = 1_796_000_000_000L, elapsed = 3_600_000L)
        t.jouer(jeu, 20 * min)
        t.passer(10 * min)
        val pairing = t.wall
        val clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.passer(5 * min)
        t.jouer(video, 5 * min)
        t.passer(5 * min)
        val coupureDebut = t.wall
        t.passer(1 * min)
        t.jouer(jeu, 3 * min)
        t.passer(1 * min)
        val gaps = listOf(VisibilityGaps.Gap(pairing, pairing + min), VisibilityGaps.Gap(coupureDebut, t.wall))
        t.passer(10 * min)
        return Scene(t, pairing, clock, gaps)
    }

    private fun constat(s: Scene) { s.clock = ClockRebase.observe(s.clock, s.t.wall, s.t.elapsed, s.t.boot, s.t.process).state }

    @Test fun sansChangementDHeureRienDIndu() {
        val s = scene(); constat(s)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        assertEquals(5 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun heureAvanceeLeDefautSeReproduitSansCorrectif() {
        val s = scene()
        s.t.changerHeure(70 * min)
        // Sans le correctif (bornes en heure murale brute) : du jeu indû remonte — c'est S19.1.
        assertTrue(envoye(s.t, jeu, s.pairing, s.gaps, clock = null) > 0L)
    }

    @Test fun heureAvanceeRienDAvantLAppairageNiDUneCoupure() {
        val s = scene()
        s.t.changerHeure(70 * min)
        constat(s)
        assertEquals(70 * min, s.clock.shift)
        assertEquals("jeu d'avant l'appairage ou d'une coupure", 0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        assertEquals("vidéo légitime", 5 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun heureReculeePuisAvanceePlusieursFois() {
        val s = scene()
        s.t.changerHeure(-40 * min); constat(s)
        s.t.passer(2 * min)
        s.t.changerHeure(3 * 60 * min); constat(s)
        s.t.passer(1 * min)
        s.t.changerHeure(25 * min); constat(s)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        // Changements multiples : on exclut plus, jamais moins (la vidéo peut être sous-estimée).
        assertTrue(envoye(s.t, video, s.pairing, s.gaps, s.clock) <= 5 * min)
    }

    @Test fun changementVuSeulementApresCoupDeuxConstats() {
        // Le constat n'a lieu qu'après d'autres passages de temps : la mesure reste exacte.
        val s = scene()
        s.t.passer(30 * min); constat(s)
        s.t.changerHeure(45 * min)
        s.t.passer(7 * min)
        constat(s)
        assertEquals(45 * min, s.clock.shift)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        assertEquals(5 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun petitsRecalagesIgnoresCommeAndroid() {
        val s = scene()
        s.t.wall += 1_500L      // recalage réseau sous le seuil d'Android : rien n'est re-daté
        constat(s)
        assertEquals(0L, s.clock.shift)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
    }

    @Test fun autreDemarrageClosProprementReAncreSansDecalage() {
        val s = scene()
        s.clock = ClockRebase.close(s.clock, s.t.wall, s.t.elapsed, s.t.boot, s.t.process)   // extinction propre
        s.t.redemarrer(20 * min)   // Android ne re-date rien d'un démarrage à l'autre
        constat(s)
        assertEquals(0L, s.clock.worstFloor)
        assertEquals(0L, s.clock.shift)
        assertEquals(s.t.boot, s.clock.anchorBoot)
        s.t.changerHeure(90 * min); constat(s)
        assertEquals(90 * min, s.clock.shift)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
    }

    @Test fun listeBorneeSansPerdreLeCumul() {
        var st = ClockRebase.atEnrollment(1_000_000L, 10_000L, 1, "p")
        var wall = 1_000_000L; var el = 10_000L
        repeat(30) { wall += 10 * min + 60_000L; el += 10 * min; st = ClockRebase.observe(st, wall, el, 1, "p").state }
        assertTrue(st.changes.size <= ClockRebase.MAX_CHANGES)
        assertEquals(30 * 60_000L, st.shift)
        assertEquals(st.changes, ClockRebase.changesFromJson(ClockRebase.changesToJson(st.changes)))
    }

    // --- Revue de l'orchestrateur : six cas, chacun rejoué de façon déterministe ---------

    /** Coupure suivie par le VRAI VisibilityGaps (constats successifs), comme dans l'appli. */
    private fun visibilite(st: VisibilityGaps.State, t: Telephone, visible: Boolean) =
        VisibilityGaps.observe(st, visible, t.wall, t.elapsed, t.process, t.boot).state

    @Test fun cas1ChangementDHeurePendantUneCoupureEnCours() {
        // Écarts choisis pour que l'usage re-daté tombe HORS de la coupure élargie : +12 min
        // (jeu d'avant l'appairage re-daté juste après lui), −4 min (jeu de la coupure re-daté
        // juste avant son début reculé).
        for (delta in listOf(12 * min, -4 * min)) {
            val t = Telephone(wall = 1_796_000_000_000L, elapsed = 3_600_000L)
            t.jouer(jeu, 20 * min)              // avant l'appairage
            t.passer(10 * min)
            val pairing = t.wall
            var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
            var vis = VisibilityGaps.State(invisibleFrom = pairing, invisibleHigh = pairing, processToken = t.process, boot = t.boot)
            t.passer(min); vis = visibilite(vis, t, visible = true)
            t.jouer(video, 5 * min); vis = visibilite(vis, t, visible = true)
            // Coupure (notifications coupées) : le jeu y est joué, PUIS l'heure change, coupure en cours.
            vis = visibilite(vis, t, visible = false)
            t.jouer(jeu, 3 * min); vis = visibilite(vis, t, visible = false)
            t.changerHeure(delta)
            clock = ClockRebase.observe(clock, t.wall, t.elapsed, t.boot, t.process).state
            vis = visibilite(vis, t, visible = false)
            t.passer(2 * min); vis = visibilite(vis, t, visible = false)
            t.passer(min); vis = visibilite(vis, t, visible = true)   // retour de la supervision
            t.passer(5 * min)
            val gaps = VisibilityGaps.excluded(vis, t.wall)
            assertTrue("delta=$delta : le défaut se reproduit sans le correctif", envoye(t, jeu, pairing, gaps, clock = null) > 0L)
            assertEquals("delta=$delta : jeu d'avant l'appairage ou de la coupure", 0L, envoye(t, jeu, pairing, gaps, clock))
            // Changement pendant une coupure : on exclut plus, jamais moins (vidéo au plus comptée en entier).
            assertTrue("delta=$delta : jamais plus que la vidéo réelle", envoye(t, video, pairing, gaps, clock) <= 5 * min)
        }
    }

    @Test fun cas2ChangementNonObservePuisRedemarrageOnSupposeLePire() {
        val s = scene(); constat(s)
        s.t.changerHeure(3 * 60 * min)   // jamais vu par l'appli (arrêtée de force)…
        s.t.redemarrer(1_000L)           // … puis redémarrage aussitôt
        constat(s)
        assertTrue("démarrage précédent non clos : on suppose le pire", s.clock.worstFloor > 0L)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        // L'usage APRÈS ce premier constat reste compté.
        s.t.jouer(video, 4 * min)
        assertEquals(4 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun cas3PetitsEcartsQuiSeCumulent() {
        for (pas in listOf(100_000L, 1_500L)) {
            val s = scene(); constat(s)
            repeat(20) { s.t.passer(min); s.t.changerHeure(pas); constat(s) }
            assertTrue("20 écarts de $pas ms cumulés : ${s.clock.shift}", kotlin.math.abs(s.clock.shift - 20 * pas) <= 2 * ClockRebase.THRESHOLD_MS)
            assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        }
    }

    @Test fun cas4CompteurDeDemarragesIllisibleMesureDansLeMemeProcessus() {
        val s = scene()
        s.t.boot = -1
        s.clock = ClockRebase.atEnrollment(s.pairing, s.t.elapsed - 30 * min, -1, s.t.process)
        s.t.changerHeure(70 * min); constat(s)
        assertEquals(70 * min, s.clock.shift)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        // Autre processus, compteur toujours illisible : impossible de savoir → le pire.
        s.t.process = "p2"; s.t.passer(min); constat(s)
        assertTrue(s.clock.worstFloor > 0L)
    }

    @Test fun cas5ConstatsSousUnVerrouCommun() {
        // Boucle du service, tâche de fond, relevés et récepteurs créent chacun leur
        // SupervisionStore : les constats (visibilité, heure) passent sous UN verrou statique.
        val src = listOf("src/main/java", "app/src/main/java").map { java.io.File(it, "fr/controleparental/child/data/SupervisionStore.kt") }
            .first { it.isFile }.readText()
        assertTrue("verrou statique", Regex("""private val OBSERVE_LOCK = Any\(\)""").containsMatchIn(src))
        assertTrue("constat de visibilité sous le verrou", src.contains("synchronized(OBSERVE_LOCK) { observeVisibilityLocked("))
        assertTrue("mesure de l'heure sous le verrou", Regex("""fun rebaseClock[\s\S]{0,200}synchronized\(OBSERVE_LOCK\)""").containsMatchIn(src))
    }

    @Test fun cas6DecalageNetQuiRedescendEtSignalement() {
        val s = scene(); constat(s)
        s.t.changerHeure(365L * 24 * 60 * min); constat(s)
        assertEquals(365 * 24 * 60, ClockRebase.reportMinutes(s.clock))
        s.t.passer(min)
        s.t.changerHeure(-365L * 24 * 60 * min); constat(s)
        assertEquals("heure remise : décalage net nul", 0L, s.clock.shift)
        assertEquals(null, ClockRebase.reportMinutes(s.clock))
        // Plus rien n'est exclu pour rien : la vidéo légitime est de nouveau comptée.
        assertEquals(5 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        // Petit décalage : pas de signalement.
        s.t.changerHeure(3 * min); constat(s)
        assertEquals(null, ClockRebase.reportMinutes(s.clock))
    }

    @Test fun leJournalDAppelsNeSuitPasLeDecalage() {
        // Android ne re-date pas le journal d'appels : son plancher reste en heure murale,
        // même après une avance d'heure observée par le LOT 17 (clockShift).
        val st = VisibilityGaps.State(clockShift = 365L * 24 * 60 * min)
        assertEquals(1_000L, VisibilityGaps.callsFloor(1_000L, st))
    }
}
