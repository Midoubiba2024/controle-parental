package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Coupures OBSERVÉES de la supervision (tour 5, U1) et exclusion de la
 * collecte. Horodatages FICTIFS.
 */
class VisibilityGapsTest {

    private val p = "processus-1"
    private val boot = 3
    private val h = 3_600_000L
    private val d0 = 20_000 * 24 * h                 // minuit d'un jour quelconque
    private val gap = VisibilityGaps::Gap

    private fun visible(s: VisibilityGaps.State, now: Long, token: String = p, b: Int = boot) =
        VisibilityGaps.observe(s, true, now, token, b).state

    private fun hidden(s: VisibilityGaps.State, now: Long, token: String = p, b: Int = boot) =
        VisibilityGaps.observe(s, false, now, token, b).state

    @Test fun shortObservedCutIsExcluded() {
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + 5_000)          // constat : non visible
        s = visible(s, d0 + 10 * h + 35_000)        // retour 30 s plus tard
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 10 * h + 35_000)), s.gaps)
    }

    @Test fun twoHourSleepWithoutObservedCutExcludesNothing() {
        // Doze : la boucle ne tourne pas, mais le service et la notification vivent.
        var s = visible(VisibilityGaps.State(), d0 + 8 * h)
        s = visible(s, d0 + 10 * h)
        assertEquals(emptyList<VisibilityGaps.Gap>(), s.gaps)
        assertEquals(0L, s.invisibleFrom)
    }

    @Test fun newProcessIsACutFromLastPersistedHeartbeat() {
        var s = visible(VisibilityGaps.State(), d0 + 8 * h)
        s = visible(s, d0 + 9 * h, token = "processus-2")
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 9 * h)), s.gaps)
        // Nouveau démarrage : idem.
        s = visible(s, d0 + 11 * h, token = "processus-2", b = boot + 1)
        assertEquals(gap(d0 + 9 * h, d0 + 11 * h), s.gaps.last())
    }

    @Test fun severalCutsInADayAreAllExcludedFromUsage() {
        var s = visible(VisibilityGaps.State(), d0 + 8 * h)
        s = hidden(s, d0 + 9 * h); s = visible(s, d0 + 10 * h)
        s = visible(s, d0 + 14 * h)                 // battement de la boucle
        s = hidden(s, d0 + 14 * h + 1); s = visible(s, d0 + 15 * h)
        val w = CollectionWindows.visibleWindows(d0, d0 + 18 * h, enrolledAt = d0 + 7 * h, gaps = s.gaps)
        // Coupures ouvertes au DERNIER battement visible connu (échec fermé).
        assertEquals(listOf(d0 + 7 * h to d0 + 8 * h, d0 + 10 * h to d0 + 14 * h, d0 + 15 * h to d0 + 18 * h), w)
    }

    @Test fun cutObservedAfterLongSilenceStartsAtLastKnownVisible() {
        // Aucune observation pendant 3 h, puis constat « non visible » : on ne sait
        // pas quand la coupure a commencé → depuis le dernier battement (échec fermé).
        var s = visible(VisibilityGaps.State(), d0 + 8 * h)
        s = hidden(s, d0 + 11 * h)
        assertEquals(d0 + 8 * h, s.invisibleFrom)
    }

    @Test fun callsBeforeDuringAndAfterACut() {
        val gaps = listOf(gap(d0 + 10 * h, d0 + 11 * h))
        assertFalse(CollectionWindows.inGap(d0 + 10 * h - 1, gaps))   // juste avant
        assertTrue(CollectionWindows.inGap(d0 + 10 * h, gaps))        // début inclus
        assertTrue(CollectionWindows.inGap(d0 + 10 * h + 30 * 60_000L, gaps))
        assertFalse(CollectionWindows.inGap(d0 + 11 * h, gaps))       // juste après
    }

    @Test fun ongoingCutIsExcludedUntilNow() {
        var s = visible(VisibilityGaps.State(), d0 + 8 * h)
        s = hidden(s, d0 + 9 * h)
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 12 * h)), VisibilityGaps.excluded(s, d0 + 12 * h))
    }

    @Test fun gapsArePurgedAfterThreeDaysAndSerialised() {
        var s = VisibilityGaps.State(lastVisibleAt = d0, processToken = p, boot = boot, gaps = listOf(gap(d0 - 5 * 24 * h, d0 - 4 * 24 * h)))
        s = visible(s, d0 + 1)
        assertEquals(emptyList<VisibilityGaps.Gap>(), s.gaps)
        val g = listOf(gap(1, 2), gap(10, 20))
        assertEquals(g, VisibilityGaps.gapsFromJson(VisibilityGaps.gapsToJson(g)))
        assertEquals(emptyList<VisibilityGaps.Gap>(), VisibilityGaps.gapsFromJson("pas du json"))
    }

    @Test fun periodBetweenPairingAndFirstVisibleIsExcluded() {
        // V3 : completeEnrollment pose invisibleFrom = enrolledAt.
        val enrolledAt = d0 + 9 * h
        val s = visible(VisibilityGaps.State(invisibleFrom = enrolledAt), enrolledAt + 5_000)
        assertEquals(listOf(gap(enrolledAt, enrolledAt + 5_000)), s.gaps)
    }

    @Test fun purgedGapsRaiseTheCallsFloor() {
        // V4 : une coupure purgée ne peut plus être exclue → les appels antérieurs ne sont plus relus.
        val old = gap(d0 - 6 * 24 * h, d0 - 5 * 24 * h)
        var s = VisibilityGaps.State(lastVisibleAt = d0, processToken = p, boot = boot, gaps = listOf(old))
        s = visible(s, d0 + 1)
        assertEquals(emptyList<VisibilityGaps.Gap>(), s.gaps)
        assertEquals(old.to, s.purgedThrough)
        assertEquals(old.to, VisibilityGaps.callsFloor(enrolledAt = d0 - 10 * 24 * h, s = s))
        assertEquals(d0, VisibilityGaps.callsFloor(enrolledAt = d0, s = s))
    }

    @Test fun gapsAreKeptFourDays() {
        val recent = gap(d0 - 3 * 24 * h - h, d0 - 3 * 24 * h)     // 3 j 1 h : conservée (< 4 j)
        val s = visible(VisibilityGaps.State(lastVisibleAt = d0, processToken = p, boot = boot, gaps = listOf(recent)), d0 + 1)
        assertEquals(listOf(recent), s.gaps)
    }

    // --- LOT 13d : heure du téléphone modifiée pendant une coupure, fusion, plafond ---

    @Test fun clockSetBackDuringACutDoesNotCancelIt() {
        // Coupure constatée à 10 h ; l'enfant recule l'heure à 7 h ; retour visible à 7 h 30.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + 60_000)
        s = hidden(s, d0 + 7 * h)                   // horloge reculée, toujours non visible
        assertEquals(d0 + 7 * h, s.invisibleFrom)
        s = visible(s, d0 + 7 * h + 30 * 60_000L)
        // Avant ce lot : intervalle « fin < début » jeté, donc coupure annulée.
        assertEquals(listOf(gap(d0 + 7 * h, d0 + 10 * h + 60_000)), s.gaps)
        // L'usage enregistré aux deux heures (avant et après le recul) est exclu.
        assertTrue(CollectionWindows.inGap(d0 + 10 * h + 30_000, s.gaps))
        assertTrue(CollectionWindows.inGap(d0 + 7 * h + 10 * 60_000L, s.gaps))
    }

    @Test fun clockSetBackWhileProcessWasDeadDoesNotCancelTheCut() {
        // Dernier battement visible à 10 h, processus tué, heure reculée, relance à 8 h.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 8 * h, token = "processus-2")
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 10 * h)), s.gaps)
        assertEquals(0L, s.invisibleFrom)
    }

    @Test fun clockSetForwardThenBackDuringACutKeepsTheWholeObservedRange() {
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + 1_000)
        s = hidden(s, d0 + 20 * h)                  // heure avancée de 10 h
        s = hidden(s, d0 + 10 * h + 120_000)        // puis remise
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 20 * h)), VisibilityGaps.excluded(s, d0 + 10 * h + 130_000))
        s = visible(s, d0 + 10 * h + 180_000)
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 20 * h)), s.gaps)
    }

    @Test fun ongoingCutHighMarkIsPersistedAtMostOncePerHeartbeat() {
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + 1_000)
        // Tick suivant, 3 s plus tard : rien à écrire.
        assertFalse(VisibilityGaps.observe(s, false, d0 + 10 * h + 4_000, p, boot).persist)
        // Une minute plus tard : la borne haute est mise à jour.
        val step = VisibilityGaps.observe(s, false, d0 + 10 * h + 61_000, p, boot)
        assertTrue(step.persist)
        assertEquals(d0 + 10 * h + 61_000, step.state.invisibleHigh)
    }

    @Test fun overlappingGapsAreMergedAndTouchingOnesAreKept() {
        val merged = VisibilityGaps.normalize(listOf(gap(50, 60), gap(10, 20), gap(15, 30), gap(30, 40), gap(7, 7), gap(9, 3)))
        // (10,20)+(15,30) se chevauchent ; (30,40) ne fait que toucher ; vides et inversées jetées.
        assertEquals(listOf(gap(10, 30), gap(30, 40), gap(50, 60)), merged)
        assertEquals(listOf(gap(1, 100)), VisibilityGaps.normalize(listOf(gap(1, 100), gap(5, 6), gap(20, 90))))
    }

    @Test fun gapListIsCappedByMergingTheClosestOnes() {
        // 60 coupures d'une minute espacées de 10 minutes, sauf deux très proches.
        val m = 60_000L
        val many = (0 until 60).map { gap(d0 + it * 10 * m, d0 + it * 10 * m + m) } + gap(d0 + 5 * m, d0 + 6 * m)
        val capped = VisibilityGaps.normalize(many)
        assertEquals(VisibilityGaps.MAX_GAPS, capped.size)
        // Rien de ce qui était exclu ne redevient collectable.
        many.forEach { g -> assertTrue(capped.any { it.from <= g.from && it.to >= g.to }) }
        // Triées, sans chevauchement.
        capped.zipWithNext().forEach { (a, b) -> assertTrue(a.to <= b.from) }
        assertEquals(1, VisibilityGaps.normalize(many, cap = 1).size)
    }

    @Test fun manyRestartsNeverGrowTheListBeyondTheCap() {
        var s = visible(VisibilityGaps.State(), d0)
        for (i in 1..200) {
            s = hidden(s, d0 + i * 120_000L)
            s = visible(s, d0 + i * 120_000L + 30_000)
        }
        assertTrue(s.gaps.size <= VisibilityGaps.MAX_GAPS)
        // La première et la dernière coupure sont toujours exclues.
        assertTrue(CollectionWindows.inGap(d0 + 120_000L + 10_000, s.gaps))
        assertTrue(CollectionWindows.inGap(d0 + 200 * 120_000L + 10_000, s.gaps))
    }

    @Test fun gapPurgedByAClockJumpRaisesTheFloorOfEveryCollection() {
        // Coupure d'hier ; l'heure est avancée de 10 jours (la coupure est purgée), puis remise.
        val yesterday = gap(d0 - 20 * h, d0 - 18 * h)
        var s = VisibilityGaps.State(lastVisibleAt = d0, processToken = p, boot = boot, gaps = listOf(yesterday))
        s = visible(s, d0 + 10 * 24 * h)
        assertEquals(emptyList<VisibilityGaps.Gap>(), s.gaps)
        s = visible(s, d0 + h)
        // La coupure ne peut plus être exclue : rien d'antérieur à sa fin n'est relu,
        // ni les appels ni l'usage.
        val floor = VisibilityGaps.collectionFloor(enrolledAt = d0 - 30 * 24 * h, s = s)
        assertEquals(yesterday.to, floor)
        assertEquals(floor, VisibilityGaps.callsFloor(enrolledAt = d0 - 30 * 24 * h, s = s))
        val windows = CollectionWindows.visibleWindows(d0 - 24 * h, d0, enrolledAt = floor, gaps = s.gaps)
        assertEquals(listOf(yesterday.to to d0), windows)
    }

    @Test fun quotasStillCountWhenTheClockIsBehindPairing() {
        val enrolledAt = d0 + 10 * h
        // Cas normal : l'usage d'avant l'appairage ne compte pas.
        assertEquals(enrolledAt, CollectionWindows.quotaFloor(enrolledAt, now = d0 + 12 * h))
        assertEquals(enrolledAt, CollectionWindows.quotaFloor(enrolledAt, now = enrolledAt))
        // Heure reculée avant l'appairage : sans ce plancher, la fenêtre d'usage était
        // vide (usageWindow → null) et aucune limite ne s'appliquait.
        assertEquals(null, CollectionWindows.usageWindow(d0 - 24 * h, d0, enrolledAt))
        val floor = CollectionWindows.quotaFloor(enrolledAt, now = d0 - h)
        assertEquals(0L, floor)
        assertEquals(d0 - 24 * h to d0, CollectionWindows.usageWindow(d0 - 24 * h, d0, floor))
    }
}
