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

    private val m = 60_000L
    private val tol = VisibilityGaps.CLOCK_TOLERANCE_MS
    /** Heure murale du démarrage du téléphone : sans changement d'heure, elapsed = now − bootWall. */
    private val bootWall = d0 - 2 * 24 * h
    private fun el(now: Long) = now - bootWall

    private fun visible(s: VisibilityGaps.State, now: Long, token: String = p, b: Int = boot, elapsed: Long = el(now)) =
        VisibilityGaps.observe(s, true, now, elapsed, token, b).state

    private fun hidden(s: VisibilityGaps.State, now: Long, token: String = p, b: Int = boot, elapsed: Long = el(now)) =
        VisibilityGaps.observe(s, false, now, elapsed, token, b).state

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
        // Dernier battement visible à 10 h ; processus tué ; relance 1 h plus tard (temps
        // écoulé depuis le démarrage) alors que le téléphone affiche 8 h : l'heure a été
        // reculée pendant la coupure. Usage possible à l'ancienne heure (10 h → 11 h, avant
        // le recul) et à la nouvelle (7 h → 8 h, après).
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 8 * h, token = "processus-2", elapsed = el(d0 + 10 * h) + h)
        // Avant ce correctif : [8 h, 10 h] seulement, l'usage de 10 h 30 et de 7 h 30 partait.
        assertEquals(listOf(gap(d0 + 7 * h - tol, d0 + 11 * h + tol)), s.gaps)
        assertEquals(0L, s.invisibleFrom)
        listOf(d0 + 10 * h + 30 * m, d0 + 7 * h + 30 * m).forEach { assertTrue(CollectionWindows.inGap(it, s.gaps)) }
        // Échec fermé : plus rien d'antérieur n'est relu, appels compris — y compris ce qui
        // est daté de l'ancienne heure, POSTÉRIEURE à l'heure affichée.
        assertEquals(d0 + 11 * h + tol, s.purgedThrough)
        assertEquals(d0 + 11 * h + tol, VisibilityGaps.callsFloor(enrolledAt = d0, s = s))
        assertTrue(VisibilityGaps.collectionFloor(enrolledAt = d0, s = s) >= d0 + 10 * h)
    }

    @Test fun clockSetBackLessThanTheCutStillCoversTheOldTime() {
        // Visible à 10 h ; 3 h de coupure non observée ; le téléphone affiche 12 h (reculé
        // de 1 h). Ancienne heure possible jusqu'à 13 h, nouvelle dès 9 h.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 12 * h, token = "processus-2", elapsed = el(d0 + 10 * h) + 3 * h)
        assertEquals(listOf(gap(d0 + 9 * h - tol, d0 + 13 * h + tol)), s.gaps)
        assertTrue(CollectionWindows.inGap(d0 + 12 * h + 30 * m, s.gaps))
        assertEquals(d0 + 13 * h + tol, s.purgedThrough)
    }

    @Test fun clockSetForwardWhileProcessWasDeadExcludesFromLastVisible() {
        // Visible à 10 h ; 1 h de coupure non observée ; le téléphone affiche 20 h (avancé de 9 h).
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 20 * h, token = "processus-2", elapsed = el(d0 + 10 * h) + h)
        assertEquals(listOf(gap(d0 + 10 * h - tol, d0 + 20 * h)), s.gaps)
        // Avant ce correctif, purgedThrough restait à 0 : un appel daté d'avant 10 h par un
        // recul intermédiaire (avancé puis reculé) aurait été relu.
        assertEquals(d0 + 20 * h, s.purgedThrough)
    }

    @Test fun unchangedClockWhileProcessWasDeadRaisesNoAlarm() {
        // Horloge non modifiée : coupure [dernier battement, relance], rien d'autre.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 11 * h, token = "processus-2")
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 11 * h)), s.gaps)
        assertEquals(0L, s.purgedThrough)
        // Dérive sous la tolérance (resynchronisation réseau de l'heure) : pas d'alerte.
        var t = visible(VisibilityGaps.State(), d0 + 10 * h)
        t = visible(t, d0 + 11 * h + 90_000, token = "processus-2", elapsed = el(d0 + 11 * h))
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 11 * h + 90_000)), t.gaps)
        assertEquals(0L, t.purgedThrough)
        var t2 = visible(VisibilityGaps.State(), d0 + 10 * h)
        t2 = visible(t2, d0 + 11 * h - 90_000, token = "processus-2", elapsed = el(d0 + 11 * h))
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 11 * h - 90_000)), t2.gaps)
        assertEquals(0L, t2.purgedThrough)
        // Au-delà de la tolérance : changement d'heure, échec fermé.
        var u = visible(VisibilityGaps.State(), d0 + 10 * h)
        u = visible(u, d0 + 11 * h + 3 * m, token = "processus-2", elapsed = el(d0 + 11 * h))
        assertEquals(d0 + 11 * h + 3 * m, u.purgedThrough)
        assertEquals(listOf(gap(d0 + 10 * h - tol, d0 + 11 * h + 3 * m)), u.gaps)
    }

    @Test fun clockSetBackWhileProcessWasDeadDuringAnObservedCut() {
        // Coupure constatée à 10 h 01 (enregistrée), puis processus tué ; relance 2 h plus
        // tard alors que le téléphone affiche 9 h.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + m)
        s = visible(s, d0 + 9 * h, token = "processus-2", elapsed = el(d0 + 10 * h + m) + 2 * h)
        // Avant ce correctif : [9 h, 10 h 01] seulement.
        assertEquals(listOf(gap(d0 + 7 * h - tol, d0 + 12 * h + m + tol)), s.gaps)
        assertEquals(d0 + 12 * h + m + tol, s.purgedThrough)
    }

    @Test fun clockChangeIsNotMeasurableAcrossAReboot() {
        // Le temps depuis le démarrage repart de zéro à chaque démarrage : un changement
        // d'heure pendant un redémarrage ne se mesure pas. Coupure comme avant :
        // [plus petite, plus grande heure connue].
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 11 * h, token = "processus-2", b = boot + 1, elapsed = 5 * m)
        assertEquals(listOf(gap(d0 + 10 * h, d0 + 11 * h)), s.gaps)
        assertEquals(0L, s.purgedThrough)
        // Heure affichée ANTÉRIEURE au dernier battement visible : le recul est certain.
        // L'usage d'après le recul (7 h 30, avant l'heure affichée) n'est plus relu :
        // plancher relevé au dernier battement visible. LIMITE CONNUE : ce qui a été daté
        // de l'ancienne heure après 10 h ne peut pas être borné sans mesure.
        var r = visible(VisibilityGaps.State(), d0 + 10 * h)
        r = visible(r, d0 + 8 * h, token = "processus-2", b = boot + 1, elapsed = 5 * m)
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 10 * h)), r.gaps)
        assertEquals(d0 + 10 * h, r.purgedThrough)
        assertTrue(VisibilityGaps.collectionFloor(enrolledAt = d0, s = r) > d0 + 7 * h + 30 * m)
        // Petit écart sous la tolérance (horloge resynchronisée au démarrage) : rien.
        var q = visible(VisibilityGaps.State(), d0 + 10 * h)
        q = visible(q, d0 + 10 * h - 90_000, token = "processus-2", b = boot + 1, elapsed = 5 * m)
        assertEquals(0L, q.purgedThrough)
        // Compteur de démarrages illisible (-1) : pas de mesure non plus.
        var t = visible(VisibilityGaps.State(), d0 + 10 * h, b = -1)
        t = visible(t, d0 + 8 * h, token = "processus-2", b = -1, elapsed = el(d0 + 10 * h) + h)
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 10 * h)), t.gaps)
        assertEquals(d0 + 10 * h, t.purgedThrough)
        // Temps écoulé qui recule sur le « même » démarrage : incohérent, pas de mesure.
        var u = visible(VisibilityGaps.State(), d0 + 10 * h)
        u = visible(u, d0 + 8 * h, token = "processus-2", elapsed = el(d0 + 10 * h) - h)
        assertEquals(listOf(gap(d0 + 8 * h, d0 + 10 * h)), u.gaps)
        assertEquals(d0 + 10 * h, u.purgedThrough)
    }

    @Test fun rebootAfterAClockSetBackDuringAnObservedCut() {
        // Coupure constatée (heures observées jusqu'à 10 h 05), redémarrage, heure affichée 9 h.
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = hidden(s, d0 + 10 * h + m)
        s = hidden(s, d0 + 10 * h + 5 * m)
        s = visible(s, d0 + 9 * h, token = "processus-2", b = boot + 1, elapsed = 3 * m)
        assertEquals(listOf(gap(d0 + 9 * h, d0 + 10 * h + 5 * m)), s.gaps)
        assertEquals(d0 + 10 * h + 5 * m, s.purgedThrough)
    }

    @Test fun referenceIsRecordedWithEveryPersistedObservation() {
        val s = visible(VisibilityGaps.State(), d0 + 10 * h)
        assertEquals(d0 + 10 * h, s.lastCheckAt)
        assertEquals(el(d0 + 10 * h), s.lastCheckElapsed)
        // Tick suivant sans écriture : la référence ne bouge pas (elle reste cohérente).
        val step = VisibilityGaps.observe(s, true, d0 + 10 * h + 5_000, el(d0 + 10 * h + 5_000), p, boot)
        assertFalse(step.persist)
        assertEquals(d0 + 10 * h, step.state.lastCheckAt)
        val hiddenStep = hidden(s, d0 + 10 * h + 7_000)
        assertEquals(d0 + 10 * h + 7_000, hiddenStep.lastCheckAt)
        assertEquals(el(d0 + 10 * h + 7_000), hiddenStep.lastCheckElapsed)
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
        assertFalse(VisibilityGaps.observe(s, false, d0 + 10 * h + 4_000, el(d0 + 10 * h + 4_000), p, boot).persist)
        // Une minute plus tard : la borne haute est mise à jour.
        val step = VisibilityGaps.observe(s, false, d0 + 10 * h + 61_000, el(d0 + 10 * h + 61_000), p, boot)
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

    // --- Tour 3 (T2) : plancher propre aux appels ---

    @Test fun rebootWithClockSetBackLessThanTheGapDoesNotLeakCallsDatedBeforeTheCut() {
        // Dernier battement visible à 10 h ; arrêt ; redémarrage ; l'heure a été reculée
        // pendant l'arrêt (appel daté 9 h 10) puis a « rattrapé » : 10 h 05 au constat.
        val enrolledAt = d0 + 6 * h
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 10 * h + 5 * m, token = "processus-2", b = boot + 1, elapsed = 30_000)
        val callDuringCut = d0 + 9 * h + 10 * m
        // Hors de la coupure [10 h, 10 h 05] : la coupure seule ne l'exclurait pas…
        assertFalse(CollectionWindows.inGap(callDuringCut, s.gaps))
        // … le plancher des appels, relevé au début de la coupure, l'exclut.
        assertEquals(d0 + 10 * h, VisibilityGaps.callsFloor(enrolledAt, s))
        assertTrue(callDuringCut < VisibilityGaps.callsFloor(enrolledAt, s))
        // L'usage, lui, garde son plancher (fenêtres + coupures, inchangé).
        assertEquals(enrolledAt, VisibilityGaps.collectionFloor(enrolledAt, s))
    }

    @Test fun sameBootClockSetBackThenRestoredDoesNotLeakCallsDatedBeforeTheCut() {
        // Arrêt forcé à 10 h ; l'heure est reculée à 9 h 20 (appel daté 9 h 25) puis
        // remise ; relance à 10 h 30 sur le MÊME démarrage : l'écart net est nul.
        val enrolledAt = d0 + 6 * h
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        s = visible(s, d0 + 10 * h + 30 * m, token = "processus-2")
        val callDuringCut = d0 + 9 * h + 25 * m
        assertFalse(CollectionWindows.inGap(callDuringCut, s.gaps))
        // Tour 3, T2 : le plancher des appels est relevé au début de la coupure pour TOUT
        // nouveau processus (prix connu : les appels pas encore envoyés avant l'arrêt).
        assertEquals(d0 + 10 * h, VisibilityGaps.callsFloor(enrolledAt, s))
        assertTrue(callDuringCut < VisibilityGaps.callsFloor(enrolledAt, s))
    }

    @Test fun everyNewProcessChecksForCallsDatedInTheFuture() {
        // Autre démarrage, heure avancée à 14 h pendant la coupure (appel daté 14 h) puis
        // remise : au constat de 11 h 30, aucun recul n'est prouvé.
        val s0 = visible(VisibilityGaps.State(), d0 + 10 * h)
        val step = VisibilityGaps.observe(s0, true, d0 + 11 * h + 30 * m, 40_000, "processus-2", boot + 1)
        assertFalse(step.callLogFloorNeeded)
        assertTrue(step.callLogCheckNeeded)
        val futureCall = d0 + 14 * h
        val s = VisibilityGaps.withCallLogFloor(step.state, futureCall, now = d0 + 11 * h + 30 * m, force = step.callLogFloorNeeded)
        // L'appel daté dans le futur n'est jamais relu (DATE > plancher).
        assertEquals(futureCall, VisibilityGaps.callsFloor(0L, s))
        // Dernier appel daté dans le passé et pas de recul prouvé : plancher inchangé.
        val past = VisibilityGaps.withCallLogFloor(step.state, d0 + 9 * h, now = d0 + 11 * h + 30 * m, force = false)
        assertEquals(d0 + 10 * h, VisibilityGaps.callsFloor(0L, past))
        // Constat ordinaire du même processus : aucune lecture du journal.
        assertFalse(VisibilityGaps.observe(s, true, d0 + 11 * h + 31 * m, 100_000, "processus-2", boot + 1).callLogCheckNeeded)
    }

    @Test fun provenSetBackAfterARebootAsksForTheCallLogFloor() {
        var s = visible(VisibilityGaps.State(), d0 + 10 * h)
        // Redémarrage, heure affichée 8 h : recul prouvé, non mesurable.
        val step = VisibilityGaps.observe(s, true, d0 + 8 * h, 40_000, "processus-2", boot + 1)
        assertTrue(step.callLogFloorNeeded)
        s = step.state
        // Le dernier appel du journal (daté de l'ancienne heure, après le battement) borne les appels.
        val lastCall = d0 + 10 * h + 40 * m
        s = VisibilityGaps.withCallLogFloor(s, lastCall, now = d0 + 8 * h, force = step.callLogFloorNeeded)
        assertEquals(lastCall, VisibilityGaps.callsFloor(0L, s))
        // Journal illisible : le plancher déjà relevé reste.
        assertEquals(s, VisibilityGaps.withCallLogFloor(s, null, now = d0 + 8 * h, force = true))
        assertEquals(s, VisibilityGaps.withCallLogFloor(s, d0, now = d0 + 8 * h, force = true))
        // Pas de recul : pas de lecture du journal.
        val calm = VisibilityGaps.observe(visible(VisibilityGaps.State(), d0 + 10 * h), true, d0 + 11 * h, 40_000, "processus-3", boot + 1)
        assertFalse(calm.callLogFloorNeeded)
        // Constat ordinaire du même processus : jamais.
        assertFalse(VisibilityGaps.observe(calm.state, true, d0 + 11 * h + m, 100_000, "processus-3", boot + 1).callLogFloorNeeded)
    }

    // --- LOT 17 (défaut S19.1) : heure changée PENDANT que la supervision est visible ---

    @Test fun clockSetForwardWhileVisibleShiftsThePairingFloorAndTheGaps() {
        val enrolledAt = d0 + 9 * h
        var s = visible(VisibilityGaps.State(), d0 + 9 * h)
        s = hidden(s, d0 + 9 * h + 10 * m); s = visible(s, d0 + 9 * h + 20 * m)      // coupure de 10 min
        s = visible(s, d0 + 10 * h)                                                   // battement
        // L'enfant avance l'heure de 30 min : 1 min s'écoule réellement.
        val delta = 30 * m
        val now = d0 + 10 * h + m + delta
        s = visible(s, now, elapsed = el(d0 + 10 * h + m))
        assertEquals(delta, s.clockShift)
        // Android a re-daté l'usage de +30 min : le plancher d'appairage le suit…
        assertEquals(enrolledAt + delta, VisibilityGaps.collectionFloor(enrolledAt, s))
        // … et la coupure aussi (l'ancienne copie reste : on exclut plus, jamais moins).
        assertTrue(s.gaps.toString(), s.gaps.contains(gap(d0 + 9 * h + delta, d0 + 9 * h + 20 * m + delta)))
        assertTrue(s.gaps.contains(gap(d0 + 9 * h, d0 + 9 * h + 20 * m)))
        // L'usage légitime (après l'appairage, hors coupure), re-daté, reste compté :
        // le plancher n'est PAS relevé à « maintenant » (pas de journée écrasée à la baisse).
        assertTrue(VisibilityGaps.collectionFloor(enrolledAt, s) < now - 30 * m)
        assertEquals(0L, s.invisibleFrom)
    }

    @Test fun clockShiftsAccumulateAndArePersistedOnce() {
        var s = visible(VisibilityGaps.State(), d0 + 9 * h)
        val first = VisibilityGaps.observe(s, true, d0 + 9 * h + m + 20 * m, el(d0 + 9 * h + m), p, boot)
        assertTrue(first.persist)
        s = first.state
        assertEquals(20 * m, s.clockShift)
        // Constat suivant, heure stable : aucun nouveau décalage.
        s = visible(s, d0 + 9 * h + 2 * m + 20 * m, elapsed = el(d0 + 9 * h + 2 * m))
        assertEquals(20 * m, s.clockShift)
        // Seconde avance de 15 min.
        s = visible(s, d0 + 9 * h + 3 * m + 35 * m, elapsed = el(d0 + 9 * h + 3 * m))
        assertEquals(35 * m, s.clockShift)
    }

    @Test fun smallClockCorrectionWhileVisibleShiftsNothing() {
        var s = visible(VisibilityGaps.State(), d0 + 9 * h)
        s = visible(s, d0 + 9 * h + m + 90_000, elapsed = el(d0 + 9 * h + m))      // +90 s (synchro réseau)
        assertEquals(0L, s.clockShift)
        assertEquals(d0 + 9 * h, VisibilityGaps.collectionFloor(d0 + 9 * h, s))
    }

    @Test fun clockSetBackWhileVisibleNeverLowersTheFloor() {
        val enrolledAt = d0 + 9 * h
        var s = visible(VisibilityGaps.State(), d0 + 9 * h)
        s = hidden(s, d0 + 9 * h + 10 * m); s = visible(s, d0 + 9 * h + 20 * m)
        s = visible(s, d0 + 10 * h)
        s = visible(s, d0 + 10 * h + m - 30 * m, elapsed = el(d0 + 10 * h + m))     // −30 min
        assertEquals(0L, s.clockShift)
        assertEquals(enrolledAt, VisibilityGaps.collectionFloor(enrolledAt, s))
        assertTrue("coupure re-datée plus tôt, exclue aussi",
            s.gaps.contains(gap(d0 + 9 * h - 30 * m, d0 + 9 * h + 20 * m - 30 * m)))
    }

    @Test fun observedChangeComputesTheSignedDelta() {
        val s = VisibilityGaps.State(lastCheckAt = d0, lastCheckElapsed = 1_000_000L)
        assertEquals(25 * m, VisibilityGaps.observedClockChange(s, d0 + m + 25 * m, 1_000_000L + m))
        assertEquals(-25 * m, VisibilityGaps.observedClockChange(s, d0 + m - 25 * m, 1_000_000L + m))
        assertEquals(null, VisibilityGaps.observedClockChange(s, d0 + m + tol, 1_000_000L + m))
    }
}
