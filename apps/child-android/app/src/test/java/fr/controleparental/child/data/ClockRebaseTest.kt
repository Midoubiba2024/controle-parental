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
    private class Telephone(var wall: Long, var elapsed: Long, var boot: Int = 7) {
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
        fun redemarrer(ms: Long) { boot++; elapsed = 5_000L; wall += ms }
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
        val clock = ClockRebase.atEnrollment(t.wall, t.elapsed, t.boot)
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

    private fun constat(s: Scene) { s.clock = ClockRebase.observe(s.clock, s.t.wall, s.t.elapsed, s.t.boot).state }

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

    @Test fun autreDemarrageReAncreSansDecalage() {
        val s = scene()
        s.t.redemarrer(20 * min)   // Android ne re-date rien d'un démarrage à l'autre
        constat(s)
        assertEquals(0L, s.clock.shift)
        assertEquals(s.t.boot, s.clock.anchorBoot)
        s.t.changerHeure(90 * min); constat(s)
        assertEquals(90 * min, s.clock.shift)
        assertEquals(0L, envoye(s.t, jeu, s.pairing, s.gaps, s.clock))
    }

    @Test fun listeBorneeSansPerdreLeCumul() {
        var st = ClockRebase.atEnrollment(1_000_000L, 10_000L, 1)
        var wall = 1_000_000L; var el = 10_000L
        repeat(30) { wall += 10 * min + 60_000L; el += 10 * min; st = ClockRebase.observe(st, wall, el, 1).state }
        assertTrue(st.changes.size <= ClockRebase.MAX_CHANGES)
        assertEquals(30 * 60_000L, st.shift)
        assertEquals(st.changes, ClockRebase.changesFromJson(ClockRebase.changesToJson(st.changes)))
    }
}
