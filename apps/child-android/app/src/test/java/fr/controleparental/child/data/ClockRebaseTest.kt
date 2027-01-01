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
        /**
         * L'enfant change l'heure : Android re-date l'historique du même écart. [sauf] : nombre
         * d'événements les plus ANCIENS laissés à leur heure d'origine (constaté sur émulateur :
         * Android ne re-date pas forcément tout).
         */
        fun changerHeure(delta: Long, sauf: Int = 0) {
            wall += delta
            for (i in events.indices) if (i >= sauf) events[i] = events[i].copy(ts = events[i].ts + delta)
        }
        fun redemarrer(ms: Long) { boot++; elapsed = 5_000L; wall += ms; process = "p$boot" }
    }

    /** Ce que l'appli enverrait pour [pkg] (ms), avec ou sans le correctif. */
    private fun envoye(t: Telephone, pkg: String, enrolledAt: Long, vis: VisibilityGaps.State, clock: ClockRebase.State?): Long {
        val floor = clock?.let { ClockRebase.usageFloor(enrolledAt, vis, it) } ?: maxOf(enrolledAt, vis.purgedThrough)
        val excl = clock?.let { ClockRebase.usageGaps(vis, it, t.wall) } ?: VisibilityGaps.excluded(vis, t.wall)
        val agg = HashMap<String, UsageAggregation.Agg>()
        val dayStart = t.wall - 24 * 60 * min
        for ((a, b) in CollectionWindows.visibleWindows(dayStart, t.wall, floor, excl)) {
            UsageAggregation.aggregate(t.events.filter { it.ts in a until b }.sortedBy { it.ts }, a, b, agg)
        }
        return agg[pkg]?.foregroundMs ?: 0L
    }

    private data class Scene(val t: Telephone, val pairing: Long, var clock: ClockRebase.State, val gaps: VisibilityGaps.State)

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
        val gaps = VisibilityGaps.State(gaps = listOf(VisibilityGaps.Gap(pairing, pairing + min), VisibilityGaps.Gap(coupureDebut, t.wall)))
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
    private fun visibilite(st: VisibilityGaps.State, t: Telephone, visible: Boolean, seq: Int = 0) =
        VisibilityGaps.observe(st, visible, t.wall, t.elapsed, t.process, t.boot, seq).state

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
            vis = visibilite(vis, t, visible = false, seq = clock.seq)
            // Encore du jeu APRÈS le changement, coupure toujours en cours (non re-daté, lui).
            t.jouer(jeu, min); vis = visibilite(vis, t, visible = false, seq = clock.seq)
            t.passer(2 * min); vis = visibilite(vis, t, visible = false, seq = clock.seq)
            t.passer(min); vis = visibilite(vis, t, visible = true, seq = clock.seq)   // retour de la supervision
            t.passer(5 * min)
            assertTrue("delta=$delta : le défaut se reproduit sans le correctif", envoye(t, jeu, pairing, vis, clock = null) > 0L)
            assertEquals("delta=$delta : jeu d'avant l'appairage ou de la coupure", 0L, envoye(t, jeu, pairing, vis, clock))
            // Changement pendant une coupure : on exclut plus, jamais moins (vidéo au plus comptée en entier).
            assertTrue("delta=$delta : jamais plus que la vidéo réelle", envoye(t, video, pairing, vis, clock) <= 5 * min)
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

    // --- Relecture adversariale (constats 1, 7, 8, 18, 19) ------------------------------

    @Test fun coupureNoteeEntreDeuxChangementsDecaleeParLesSuivantsSeulement() {
        // Constat 18 : +60 min, PUIS une coupure (jeu dedans), PUIS +30 min. La coupure n'a
        // été re-datée que de +30 min : décalée de +90 (tout l'historique) ou de 0, elle
        // laisserait passer le jeu.
        val s = scene(); constat(s)
        s.t.changerHeure(60 * min); constat(s)
        s.t.passer(20 * min)
        var vis = s.gaps
        vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        vis = visibilite(vis, s.t, visible = false, seq = s.clock.seq)
        s.t.jouer(jeu, 4 * min)
        s.t.passer(min); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(10 * min)
        s.t.changerHeure(30 * min); constat(s)
        s.t.passer(2 * min)
        assertEquals(1, vis.gaps.last().fromSeq)
        assertEquals("jeu de la coupure (et d'avant l'appairage)", 0L, envoye(s.t, jeu, s.pairing, vis, s.clock))
        assertEquals("vidéo légitime", 5 * min, envoye(s.t, video, s.pairing, vis, s.clock))
    }

    @Test fun coupureFutureNonDecaleeParDesChangementsAnciens() {
        // Constat 8 : heure reculée de 2 h puis remise (net 0). Une coupure prise APRÈS ne
        // bouge pas ; l'usage réel 2 h après elle reste compté (avant : exclu à +2 h, sans bandeau).
        val s = scene(); constat(s)
        s.t.changerHeure(-120 * min); constat(s)
        s.t.passer(min)
        s.t.changerHeure(120 * min); constat(s)
        assertEquals(0L, s.clock.shift)
        var vis = visibilite(s.gaps, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(min); vis = visibilite(vis, s.t, visible = false, seq = s.clock.seq)
        val debut = s.t.wall
        s.t.passer(10 * min); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(debut + 120 * min - s.t.wall)
        s.t.jouer(video, 6 * min)              // 2 h après la coupure : là où l'ancien calcul l'excluait
        s.t.passer(min)
        assertEquals("vidéo d'après la coupure", 11 * min, envoye(s.t, video, s.pairing, vis, s.clock))
        assertEquals(0L, envoye(s.t, jeu, s.pairing, vis, s.clock))
    }

    @Test fun decalageGardeApresUnRedemarragePropre() {
        // Constat 19 : extinction propre, autre démarrage — le décalage déjà subi par
        // l'historique reste (Android ne re-date rien au démarrage, ne « dé-date » rien non plus).
        val s = scene()
        s.t.changerHeure(70 * min); constat(s)
        s.clock = ClockRebase.close(s.clock, s.t.wall, s.t.elapsed, s.t.boot, s.t.process)
        s.t.redemarrer(2 * min); constat(s)
        assertEquals(70 * min, s.clock.shift)
        assertEquals(0L, s.clock.worstFloor)
        assertEquals("jeu d'avant l'appairage, re-daté de +70 min", 0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        assertEquals(5 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun plancherLePireDecaleParUnChangementSuivant() {
        // Constat 19 : redémarrage non clos (le pire), PUIS heure avancée : ce qui précédait
        // le plancher « le pire » est re-daté par Android, le plancher doit le suivre.
        val s = scene(); constat(s)
        s.t.jouer(video, 3 * min)                // juste avant le redémarrage : exclu (on suppose le pire)
        s.t.redemarrer(1_000L); constat(s)
        val pire = s.clock.worstFloor
        assertTrue(pire > 0L)
        s.t.passer(min)
        s.t.changerHeure(40 * min); constat(s)
        assertEquals(pire + 40 * min, ClockRebase.usageFloor(s.pairing, s.gaps, s.clock))
        assertEquals("rien d'avant le plancher le pire", 0L, envoye(s.t, video, s.pairing, s.gaps, s.clock))
        s.t.jouer(video, 4 * min)
        assertEquals("l'usage d'après reste compté", 4 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun miseAJourDepuisUnEtatSansAncrage() {
        // Constat 1 : appareil appairé AVANT le LOT 21 (aucun ancrage), heure avancée de 2 h
        // vue par le LOT 17 (clockShift), puis mise à jour automatique. Appairage 10:00, jeu
        // 8:30–9:50 re-daté 10:30–11:50 par Android : il ne doit pas remonter.
        val t = Telephone(wall = 1_796_000_000_000L, elapsed = 3_600_000L)
        t.jouer(jeu, 80 * min)
        t.passer(10 * min)
        val pairing = t.wall
        t.passer(60 * min)
        t.changerHeure(120 * min)              // mesuré par le LOT 17 : clockShift = +2 h
        t.passer(20 * min)                     // mise à jour : nouveau processus
        t.process = "p-maj"
        val json = "[{\"from\":${pairing + 10 * min},\"to\":${pairing + 15 * min}}]"
        val vis = VisibilityGaps.State(gaps = VisibilityGaps.gapsFromJson(json))
        var clock = ClockRebase.legacy(120 * min)
        clock = ClockRebase.observe(clock, t.wall, t.elapsed, t.boot, t.process).state
        assertEquals(0L, clock.worstFloor)
        assertEquals(pairing + 120 * min, ClockRebase.usageFloor(pairing, vis, clock))
        assertEquals("jeu d'avant l'appairage", 0L, envoye(t, jeu, pairing, vis, clock))
        // Sans amorce : le défaut revient (c'est ce que l'amorce corrige).
        val sansAmorce = ClockRebase.observe(ClockRebase.State(), t.wall, t.elapsed, t.boot, t.process).state
        assertTrue(envoye(t, jeu, pairing, vis, sansAmorce) > 0L)
        // Les coupures héritées (déjà décalées par le LOT 17) ne le sont pas une 2e fois…
        val brute = VisibilityGaps.Gap(pairing + 10 * min, pairing + 15 * min)
        assertEquals(listOf(brute), ClockRebase.usageGaps(vis, clock, t.wall).map { VisibilityGaps.Gap(it.from, it.to) })
        // … mais un changement APRÈS la mise à jour les décale, une fois (position d'origine gardée).
        t.passer(min); t.changerHeure(30 * min)
        clock = ClockRebase.observe(clock, t.wall, t.elapsed, t.boot, t.process).state
        assertEquals(listOf(brute, VisibilityGaps.Gap(pairing + 40 * min, pairing + 45 * min)),
            ClockRebase.usageGaps(vis, clock, t.wall).map { VisibilityGaps.Gap(it.from, it.to) })
    }

    @Test fun purgedThroughDecaleUneSeuleFoisEtRedescend() {
        // Constat 7 : fin de coupure purgée, heure avancée d'une semaine. Le plancher suit
        // (+7 j) une seule fois — jamais au-delà de maintenant — et redescend quand l'heure
        // est remise.
        val jour = 24 * 60 * min
        val s = scene(); constat(s)
        val vis = s.gaps.copy(purgedThrough = s.pairing + 2 * min, purgedFromSeq = 0, purgedToSeq = 0)
        s.t.changerHeure(7 * jour); constat(s)
        val floor = ClockRebase.usageFloor(s.pairing, vis, s.clock)
        assertEquals(s.pairing + 7 * jour + 2 * min, floor)
        assertTrue("plancher dans le passé", floor < s.t.wall)
        s.t.jouer(video, 2 * min)
        assertEquals(7 * min, envoye(s.t, video, s.pairing, vis, s.clock))
        s.t.passer(min); s.t.changerHeure(-7 * jour); constat(s)
        assertEquals(s.pairing + 2 * min, ClockRebase.usageFloor(s.pairing, vis, s.clock))
        // VisibilityGaps ne touche plus purgedThrough (appels en heure brute) : source unique.
        val avant = VisibilityGaps.State(lastVisibleAt = 1_000L, lastCheckAt = 1_000L, lastCheckElapsed = 1_000L,
            processToken = "p", boot = 1, purgedThrough = 500L)
        val vu = VisibilityGaps.observe(avant, true, 1_000L + 7 * jour + min, 1_000L + min, "p", 1).state
        assertEquals(500L, vu.purgedThrough)
        assertEquals(0L, vu.clockShift)
    }

    @Test fun repereInconnuApresFusionOnExclutPlus() {
        // Au-delà de MAX_CHANGES, les plus anciens changements sont fusionnés : une borne
        // notée au milieu de la fusion est exclue à toutes les positions possibles.
        var st = ClockRebase.atEnrollment(1_000_000L, 10_000L, 1, "p")
        var wall = 1_000_000L; var el = 10_000L
        repeat(ClockRebase.MAX_CHANGES + 3) { wall += 10 * min + 60_000L; el += 10 * min; st = ClockRebase.observe(st, wall, el, 1, "p").state }
        assertEquals(ClockRebase.MAX_CHANGES + 3, st.seq)
        assertEquals(null, ClockRebase.shiftFrom(st, 2))
        assertEquals(st.shift, ClockRebase.shiftFrom(st, 0))
        assertEquals(60_000L, ClockRebase.shiftFrom(st, st.seq - 1))
        val p = ClockRebase.shiftsBetween(st, 2, 2)
        assertTrue("vrai décalage (33 min) dans l'enveloppe ${p.min()}..${p.max()}", 33 * 60_000L in p.min()..p.max())
    }

    @Test fun coupureAChevalPuisChangementSuivant() {
        // Coupure pendant laquelle l'heure recule de 5 min (jeu joué APRÈS ce recul, coupure
        // encore en cours), puis, coupure finie, l'heure avance d'une heure. Le jeu est re-daté
        // de +60 min seulement ; la fin de la coupure aussi. Une coupure décalée seulement du
        // repère de son début (−5 + 60) s'arrêterait 5 min trop tôt : le jeu passerait.
        val s = scene(); constat(s)
        var vis = visibilite(s.gaps, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(min); vis = visibilite(vis, s.t, visible = false, seq = s.clock.seq)
        s.t.passer(min)
        s.t.changerHeure(-5 * min); constat(s)
        vis = visibilite(vis, s.t, visible = false, seq = s.clock.seq)
        s.t.passer(30_000)
        s.t.jouer(jeu, 2 * min)
        s.t.passer(30_000); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(2 * min)
        s.t.changerHeure(60 * min); constat(s)
        s.t.passer(min)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, vis, s.clock))
        assertEquals("vidéo légitime", 5 * min, envoye(s.t, video, s.pairing, vis, s.clock))
    }

    @Test fun reculPuisRemiseRelancePuisPurgeLUsageResteCompte() {
        // Relecture N1 : heure reculée de 7 jours puis remise, appli relancée (nouveau processus),
        // puis la coupure de la relance est purgée. Sa fin ne doit être décalée que des
        // changements postérieurs au dernier battement visible : aucun. Sinon le plancher
        // part à « maintenant + 2 jours » et plus aucun temps d'écran ne remonte.
        val jour = 24 * 60 * min
        val s = scene(); constat(s)
        var vis = visibilite(s.gaps, s.t, visible = true, seq = s.clock.seq)
        s.t.passer(min); s.t.changerHeure(-7 * jour); constat(s)
        s.t.passer(min); s.t.changerHeure(7 * jour); constat(s)
        assertEquals(2, s.clock.seq)
        s.t.passer(2 * min); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        assertEquals(2, vis.lastVisibleSeq)
        s.t.process = "p-relance"; s.t.passer(5 * min); constat(s)
        vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        assertEquals("la coupure de la relance part du repère du dernier battement", 2, vis.gaps.last().fromSeq)
        repeat(5) { s.t.passer(jour); constat(s); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq) }
        assertTrue("coupure purgée", vis.purgedThrough > 0L)
        val floor = ClockRebase.usageFloor(s.pairing, vis, s.clock)
        assertTrue("plancher ($floor) jamais après maintenant (${s.t.wall})", floor <= s.t.wall)
        s.t.jouer(video, 4 * min)
        s.t.passer(min)
        assertEquals("l'usage légitime remonte", 4 * min, envoye(s.t, video, s.pairing, vis, s.clock))
    }

    @Test fun coupureConstateeApresUnChangementPartDuRepereDuBattement() {
        // Relecture N1 (effet inverse) : heure reculée APRÈS le dernier battement visible, puis
        // la coupure est constatée ; elle part de ce battement, noté AVANT le recul.
        val s = scene(); constat(s)
        var vis = visibilite(s.gaps, s.t, visible = true, seq = s.clock.seq)
        s.t.jouer(jeu, 2 * min)                      // supervision déjà coupée, pas encore constaté
        s.t.changerHeure(-10 * min); constat(s)
        vis = visibilite(vis, s.t, visible = false, seq = s.clock.seq)
        assertEquals(0, vis.invisibleFromSeq)
        s.t.passer(min); vis = visibilite(vis, s.t, visible = true, seq = s.clock.seq)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, vis, s.clock))
    }

    @Test fun fusionGardeLEnveloppeDesDecalagesPossibles() {
        // Relecture N4 : au-delà de MAX_CHANGES, les plus anciens changements sont fusionnés.
        // Une borne notée au milieu du bloc fusionné a subi un décalage compris entre les
        // sommes partielles extrêmes du bloc (+ ce qui suit) : l'enveloppe le couvre.
        var st = ClockRebase.atEnrollment(1_000_000L, 10_000L, 1, "p")
        var wall = 1_000_000L; var el = 10_000L
        val deltas = (1..ClockRebase.MAX_CHANGES + 3).map { if (it % 2 == 0) 5 * min else -3 * min }
        for (d in deltas) { wall += 10 * min + d; el += 10 * min; st = ClockRebase.observe(st, wall, el, 1, "p").state }
        assertTrue(st.seq - st.changes.size > 0)
        for (k in 1 until st.seq - st.changes.size + 1) {
            val vrai = deltas.drop(k).sum()
            val possibles = ClockRebase.shiftsBetween(st, k, k)
            assertTrue("repère $k : $vrai dans ${possibles.min()}..${possibles.max()}", vrai in possibles.min()..possibles.max())
        }
        assertEquals(deltas.sum(), st.shift)
    }

    @Test fun deuxRedemarragesNonClosSeparesParUnChangement() {
        // Relecture N5 : redémarrage non clos (le pire), heure avancée de 30 min, nouveau
        // redémarrage non clos. Le second plancher est noté APRÈS le changement : il ne doit
        // pas en être décalé (sinon 30 min d'usage légitime perdues).
        val s = scene(); constat(s)
        s.t.redemarrer(1_000L); constat(s)
        s.t.passer(min); s.t.changerHeure(30 * min); constat(s)
        s.t.redemarrer(1_000L); constat(s)
        assertEquals(1, s.clock.worstSeq)
        assertEquals("jeu d'avant l'appairage", 0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        s.t.passer(min)
        s.t.jouer(video, 4 * min)
        assertEquals("usage d'après le second redémarrage", 4 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun reculPuisRedemarrageNonClosGardeLUsageLegitime() {
        val s = scene(); constat(s)
        s.t.changerHeure(-30 * min); constat(s)
        s.t.redemarrer(1_000L); constat(s)
        s.t.passer(min)
        s.t.jouer(video, 3 * min)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
        assertEquals(3 * min, envoye(s.t, video, s.pairing, s.gaps, s.clock))
    }

    @Test fun amorceDuLot17JamaisSignaleeAuParent() {
        // Relecture N6 : le clockShift du LOT 17 (cumul des seules avances) borne l'usage mais
        // n'est pas un décalage mesuré depuis la mise à jour : pas de bandeau permanent.
        var c = ClockRebase.legacy(3 * 60 * min)
        assertEquals(null, ClockRebase.reportMinutes(c))
        c = ClockRebase.observe(c, 10_000_000L, 50_000L, 1, "p").state
        c = ClockRebase.observe(c, 10_000_000L + min + 20 * min, 50_000L + min, 1, "p").state
        assertEquals(20, ClockRebase.reportMinutes(c))
        assertEquals(3 * 60 * min + 20 * min, c.shift)
    }

    @Test fun androidNeReDatePasToutLHistorique() {
        // Constaté sur émulateur Android 15 (S19.1, S19.2) : des événements restent à leur heure
        // d'origine. La position d'origine ET la position re-datée sont exclues.
        for (delta in listOf(-3 * min, 24 * min)) {
            for (sauf in listOf(0, 2, 6)) {
                val s = scene(); constat(s)
                s.t.changerHeure(delta, sauf = sauf); constat(s)
                s.t.passer(min)
                assertEquals("delta=$delta sauf=$sauf : jeu d'avant l'appairage ou de la coupure", 0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
            }
        }
    }

    @Test fun leJournalDAppelsNeSuitPasLeDecalage() {
        // Android ne re-date pas le journal d'appels : les coupures qui en écartent des appels
        // restent en heure murale, même après une avance d'heure observée par le LOT 17
        // (clockShift). Le point de départ des appels ne dépend d'aucune date (CallReporterTest).
        val coupure = VisibilityGaps.Gap(1_000L, 2_000L)
        val st = VisibilityGaps.State(clockShift = 365L * 24 * 60 * min, gaps = listOf(coupure))
        assertEquals(listOf(coupure), VisibilityGaps.excluded(st, 5_000L))
    }

    /** Jeu compté dans le jour [jour, fin), comme UsageStatsCollector : fenêtre re-datée, coupures exclues. */
    private fun duJour(t: Telephone, jour: Long, fin: Long, pairing: Long, vis: VisibilityGaps.State, clock: ClockRebase.State): Long {
        val day = ClockRebase.dayWindow(jour, fin, t.wall, clock)
        if (day.isEmpty()) return 0L
        val agg = HashMap<String, UsageAggregation.Agg>()
        val windows = CollectionWindows.visibleWindows(day.first, day.last + 1, ClockRebase.usageFloor(pairing, vis, clock), ClockRebase.usageGaps(vis, clock, t.wall))
        for ((a, b) in windows) {
            UsageAggregation.aggregate(t.events.filter { it.ts in a until b }.sortedBy { it.ts }, a, b, agg)
        }
        return agg[jeu]?.foregroundMs ?: 0L
    }

    private fun constater(t: Telephone, s: ClockRebase.State) = ClockRebase.observe(s, t.wall, t.elapsed, t.boot, t.process).state

    @Test
    fun `minuit - avance avant minuit puis petit recul - le jeu de la veille n'est pas recompte`() {
        val minuit = 1_767_052_800_000L
        val lendemain = minuit + 24 * 60 * min
        // Essai complet du 1er janvier : appairage 23:18, jeu 23:34, avance de 31 min à 23:39, recul de 3 min.
        val t = Telephone(wall = minuit - 42 * min, elapsed = 3_600_000L)
        val pairing = t.wall
        var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.passer(16 * min)
        t.jouer(jeu, 17_000L)
        t.passer(5 * min)
        t.changerHeure(31 * min)
        clock = constater(t, clock)
        t.passer(min)
        assertEquals(0L, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
        t.changerHeure(-3 * min)
        clock = constater(t, clock)
        t.passer(min)
        assertEquals("le jeu de la veille est recompté", 0L, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
        assertEquals("la veille garde son total", 17_000L, duJour(t, minuit - 24 * 60 * min, minuit, pairing, VisibilityGaps.State(), clock))
        // Le jeu d'aujourd'hui, lui, compte aussitôt et en entier (aucun temps offert à l'enfant).
        t.jouer(jeu, 2 * min)
        assertEquals(2 * min, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
    }

    @Test
    fun `minuit - heure avancee le soir puis remise - le lendemain compte depuis minuit`() {
        val minuit = 1_767_052_800_000L
        val lendemain = minuit + 24 * 60 * min
        val t = Telephone(wall = minuit - 60 * min, elapsed = 3_600_000L)
        val pairing = t.wall
        var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.jouer(jeu, 10 * min)
        t.passer(20 * min)
        t.changerHeure(40 * min)      // 23:30 → 00:10
        clock = constater(t, clock)
        t.passer(min)
        t.changerHeure(-40 * min)     // 00:11 → 23:31
        clock = constater(t, clock)
        t.passer(29 * min)            // vrai minuit
        t.jouer(jeu, 5 * min)
        assertEquals(5 * min, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
        // La veille garde son jeu, une seule fois.
        assertEquals(10 * min, duJour(t, minuit - 24 * 60 * min, minuit, pairing, VisibilityGaps.State(), clock))
    }

    @Test
    fun `minuit - avance apres minuit - la veille exclue, le jeu du jour garde`() {
        val minuit = 1_767_052_800_000L
        val lendemain = minuit + 24 * 60 * min
        val t = Telephone(wall = minuit - 20 * min, elapsed = 3_600_000L)
        val pairing = t.wall
        var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.jouer(jeu, 15 * min)
        t.passer(5 * min)
        t.jouer(jeu, 4 * min)         // 00:00 → 00:04
        t.passer(min)
        t.changerHeure(30 * min)      // 00:05 → 00:35
        clock = constater(t, clock)
        assertEquals(4 * min, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
        assertEquals(15 * min, duJour(t, minuit - 24 * 60 * min, minuit, pairing, VisibilityGaps.State(), clock))
        // La fin de la veille ne glisse pas non plus dans le jour d'après.
        t.passer(24 * 60 * min)
        t.jouer(jeu, min)
        assertEquals(min, duJour(t, lendemain, lendemain + 24 * 60 * min, pairing, VisibilityGaps.State(), clock))
    }

    @Test
    fun `minuit - le jeu d'une coupure de la veille reste exclu apres l'avance et le recul`() {
        val minuit = 1_767_052_800_000L
        val jour = 24 * 60 * min
        val t = Telephone(wall = minuit - 42 * min, elapsed = 3_600_000L)
        val pairing = t.wall
        var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.passer(10 * min)
        val debut = t.wall
        t.jouer(jeu, 15_000L)
        val coupure = VisibilityGaps.State(gaps = listOf(VisibilityGaps.Gap(debut, t.wall)))
        t.passer(10 * min)
        for (delta in listOf(31 * min, -3 * min)) {
            t.changerHeure(delta)
            clock = constater(t, clock)
            t.passer(min)
            assertEquals(0L, duJour(t, minuit, minuit + jour, pairing, coupure, clock))
            assertEquals(0L, duJour(t, minuit - jour, minuit, pairing, coupure, clock))
        }
    }

    @Test
    fun `minuit - beaucoup de changements fusionnes - la veille n'est jamais recomptee`() {
        val minuit = 1_767_052_800_000L
        val lendemain = minuit + 24 * 60 * min
        val t = Telephone(wall = minuit - 40 * min, elapsed = 3_600_000L)
        val pairing = t.wall
        var clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot, t.process)
        t.jouer(jeu, 10 * min)
        t.changerHeure(35 * min)      // 23:30 → 00:05
        clock = constater(t, clock)
        repeat(ClockRebase.MAX_CHANGES + 6) { k ->
            t.passer(1_000L)
            t.changerHeure(if (k % 2 == 0) -10_000L else 10_000L)
            clock = constater(t, clock)
            assertEquals("changement $k", 0L, duJour(t, minuit, lendemain, pairing, VisibilityGaps.State(), clock))
        }
    }
}
