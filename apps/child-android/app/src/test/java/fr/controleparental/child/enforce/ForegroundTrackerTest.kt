package fr.controleparental.child.enforce

import fr.controleparental.child.data.CollectionWindows
import fr.controleparental.child.enforce.ForegroundTracker.Event
import fr.controleparental.child.enforce.ForegroundTracker.Type
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13a — Suivi de l'appli au premier plan et du temps du jour. Chaque test
 * rejoue un défaut constaté : l'écran de pause disparaissait ~10 s après
 * l'ouverture d'une appli bloquée et n'apparaissait jamais en cours d'usage.
 */
class ForegroundTrackerTest {

    private val SEC = 1_000L
    private val MIN = 60_000L
    private val HOUR = 60 * MIN
    private val T0 = 1_000_000_000L
    private val GAME = "com.exemple.jeu"
    private val HOME = "com.exemple.accueil"

    private fun resumed(pkg: String, ts: Long, cls: String = "Main") = Event(Type.RESUMED, pkg, cls, ts)
    private fun paused(pkg: String, ts: Long, cls: String = "Main") = Event(Type.PAUSED, pkg, cls, ts)
    private fun tracker(countFrom: Long = 0L) = ForegroundTracker().apply { reset(countFrom) }

    @Test fun appOpenedFiveMinutesAgoIsStillForeground() {
        // Avant : seules les 10 dernières secondes étaient lues → null → écran de pause retiré.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        // Passages suivants sans aucun nouvel événement.
        t.apply(emptyList(), T0 + 4 * MIN)
        assertEquals(GAME, t.foregroundPackage(T0 + 5 * MIN))
        assertEquals(GAME, t.foregroundPackage(T0 + 45 * SEC))
    }

    @Test fun usageOfTheRunningSessionCountsImmediately() {
        // Limite atteinte EN COURS d'usage : le temps de la session ouverte compte.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        assertEquals(29 * MIN, t.usageSnapshot(T0 + 29 * MIN)[GAME])
        assertEquals(31 * MIN, t.usageSnapshot(T0 + 31 * MIN)[GAME])
    }

    @Test fun limitReachedDuringSessionBlocksWithoutAnyNewEvent() {
        val rules = RuleSet(null, emptyMap(), listOf(AppRuleData("package", GAME, "limit", 30)), emptyList(), emptyList())
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        fun decisionAt(now: Long): Decision {
            val pkg = t.foregroundPackage(now)!!
            return PolicyEngine.evaluate(
                pkg, null, rules, PolicyEngine.Clock(3, 600), false, false,
                t.usageSnapshot(now)[pkg] ?: 0L, 0L, 0L, emptySet(), null,
            )
        }
        assertFalse(decisionAt(T0 + 29 * MIN).blocked)
        val d = decisionAt(T0 + 30 * MIN)
        assertTrue(d.blocked)
        assertEquals(BlockReason.LIMIT_APP, d.reason)
    }

    @Test fun backToHomeScreenChangesForeground() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), paused(GAME, T0 + 2 * MIN), resumed(HOME, T0 + 2 * MIN + 30)))
        assertEquals(HOME, t.foregroundPackage(T0 + 3 * MIN))
        // Le temps du jeu s'arrête à sa mise en pause.
        assertEquals(2 * MIN, t.usageSnapshot(T0 + 10 * MIN)[GAME])
    }

    @Test fun screenOffThenOnAgain() {
        val t = tracker()
        t.apply(listOf(
            resumed(GAME, T0),
            paused(GAME, T0 + MIN),
            Event(Type.SCREEN_OFF, "android", null, T0 + MIN + 5),
        ))
        // Écran éteint : plus rien devant (passé le court anti-rebond), temps figé.
        assertNull(t.foregroundPackage(T0 + 2 * MIN))
        assertEquals(MIN, t.usageSnapshot(T0 + 30 * MIN)[GAME])
        // Rallumage : le jeu repasse devant, le temps reprend à la reprise.
        t.apply(listOf(Event(Type.SCREEN_ON, "android", null, T0 + 30 * MIN), resumed(GAME, T0 + 30 * MIN + 5 * SEC)))
        assertEquals(GAME, t.foregroundPackage(T0 + 31 * MIN))
        assertEquals(MIN + 55 * SEC, t.usageSnapshot(T0 + 31 * MIN)[GAME])
    }

    @Test fun screenOffWithoutPauseEventDoesNotCountTheNight() {
        // Certains constructeurs n'émettent pas la mise en pause à l'extinction.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), Event(Type.SCREEN_OFF, "android", null, T0 + MIN)))
        assertEquals(MIN, t.usageSnapshot(T0 + 8 * 60 * MIN)[GAME])
        t.apply(listOf(Event(Type.SCREEN_ON, "android", null, T0 + 8 * 60 * MIN)))
        // Aucun événement de reprise : l'appli jamais mise en pause est toujours devant.
        assertEquals(GAME, t.foregroundPackage(T0 + 8 * 60 * MIN + SEC))
        assertEquals(MIN + SEC, t.usageSnapshot(T0 + 8 * 60 * MIN + SEC)[GAME])
    }

    @Test fun screenStateObservedLiveStopsTheClockWithoutAnyEvent() {
        // Avant Android 9 : aucun événement d'écran ; pause de l'appli jamais signalée.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        t.setScreenOn(false, T0 + MIN)
        t.setScreenOn(false, T0 + 2 * MIN)              // répété à chaque passage : sans effet
        assertEquals(MIN, t.usageSnapshot(T0 + 8 * 60 * MIN)[GAME])
        t.setScreenOn(true, T0 + 8 * 60 * MIN)
        assertEquals(MIN + 30 * SEC, t.usageSnapshot(T0 + 8 * 60 * MIN + 30 * SEC)[GAME])
        // Les vrais événements, lus après coup avec des horodatages plus anciens,
        // ne recomptent rien.
        t.apply(listOf(Event(Type.SCREEN_OFF, "android", null, T0 + MIN - 10), Event(Type.SCREEN_ON, "android", null, T0 + 8 * 60 * MIN - 10)))
        assertEquals(MIN + 30 * SEC, t.usageSnapshot(T0 + 8 * 60 * MIN + 30 * SEC)[GAME])
    }

    @Test fun lostScreenOnEventIsRepairedByNextResume() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), paused(GAME, T0 + MIN), Event(Type.SCREEN_OFF, "android", null, T0 + MIN)))
        t.apply(listOf(resumed(GAME, T0 + 10 * MIN)))   // SCREEN_ON perdu
        assertEquals(2 * MIN, t.usageSnapshot(T0 + 11 * MIN)[GAME])
    }

    @Test fun serviceRestartRebuildsStateFromWideWindow() {
        val history = listOf(resumed(HOME, T0), paused(HOME, T0 + SEC), resumed(GAME, T0 + SEC))
        val before = tracker().apply { apply(history) }
        // Redémarrage : nouvel objet, mêmes événements relus sur une fenêtre large.
        val after = tracker().apply { apply(history, T0 - 24 * 60 * MIN) }
        val now = T0 + 5 * MIN
        assertEquals(GAME, after.foregroundPackage(now))
        assertEquals(before.usageSnapshot(now), after.usageSnapshot(now))
        assertEquals(5 * MIN - SEC, after.usageSnapshot(now)[GAME])
    }

    @Test fun activityChangeInsideTheAppKeepsItForeground() {
        val t = tracker()
        // Ordre habituel : pause de A puis reprise de B (quelques ms d'écart).
        t.apply(listOf(resumed(GAME, T0, "A"), paused(GAME, T0 + MIN, "A")))
        assertEquals("anti-rebond", GAME, t.foregroundPackage(T0 + MIN + 100))
        t.apply(listOf(resumed(GAME, T0 + MIN + 200, "B")))
        assertEquals(GAME, t.foregroundPackage(T0 + 2 * MIN))
        // Ordre inversé (reprise de C avant la pause de B) : toujours devant.
        t.apply(listOf(resumed(GAME, T0 + 3 * MIN, "C"), paused(GAME, T0 + 3 * MIN + 10, "B")))
        assertEquals(GAME, t.foregroundPackage(T0 + 10 * MIN))
    }

    @Test fun lostPauseEventIsHarmless() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), resumed(HOME, T0 + MIN)))   // pause du jeu perdue
        assertEquals(HOME, t.foregroundPackage(T0 + 2 * MIN))
        assertEquals(MIN, t.usageSnapshot(T0 + 5 * MIN)[GAME])
    }

    @Test fun overlappingReadsDoNotReplayEvents() {
        val t = tracker()
        val batch = listOf(resumed(GAME, T0), paused(GAME, T0 + MIN), resumed(HOME, T0 + MIN))
        t.apply(batch, T0 - 2 * SEC)
        // Lecture suivante recouvrant la précédente (mêmes événements + un nouveau).
        t.apply(batch + resumed(GAME, T0 + 2 * MIN), T0 - 2 * SEC)
        assertEquals(GAME, t.foregroundPackage(T0 + 3 * MIN))
        assertEquals(2 * MIN, t.usageSnapshot(T0 + 3 * MIN)[GAME])
        assertEquals(MIN, t.usageSnapshot(T0 + 3 * MIN)[HOME])
    }

    @Test fun eventsOutOfOrderInsideABatchAreSorted() {
        val t = tracker()
        t.apply(listOf(resumed(HOME, T0 + MIN), paused(GAME, T0 + MIN - 5), resumed(GAME, T0)))
        assertEquals(HOME, t.foregroundPackage(T0 + 2 * MIN))
        assertEquals(MIN - 5, t.usageSnapshot(T0 + 2 * MIN)[GAME])
    }

    @Test fun lateStaleEventsDoNotRewindTheState() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), resumed(HOME, T0 + MIN)))
        // Arrivent en retard : une reprise du jeu plus ancienne, puis sa pause.
        t.apply(listOf(resumed(GAME, T0 + 30 * SEC, "Autre")))
        assertEquals(HOME, t.foregroundPackage(T0 + 2 * MIN))
        t.apply(listOf(paused(HOME, T0 + 3 * MIN)))
        t.apply(listOf(resumed(HOME, T0 + 2 * MIN)))   // reprise antérieure à la pause connue
        assertNull(t.foregroundPackage(T0 + 4 * MIN))
    }

    @Test fun onlyTimeSinceCountFromIsCounted() {
        // Jeu ouvert 10 min avant minuit (ou avant l'appairage) : seul l'après compte.
        val midnight = T0 + 10 * MIN
        val t = tracker(countFrom = midnight)
        t.apply(listOf(resumed(GAME, T0)))
        assertNull(t.usageSnapshot(midnight - MIN)[GAME])
        assertEquals(5 * MIN, t.usageSnapshot(midnight + 5 * MIN)[GAME])
        assertEquals(GAME, t.foregroundPackage(midnight + 5 * MIN))
    }

    @Test fun rolloverResetsCountersButKeepsForeground() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        val midnight = T0 + 50 * MIN
        t.rollover(midnight)
        assertEquals(GAME, t.foregroundPackage(midnight + MIN))
        assertEquals(MIN, t.usageSnapshot(midnight + MIN)[GAME])
    }

    @Test fun timeBehindThePauseScreenIsNotCounted() {
        // Limite atteinte à 30 min, l'enfant laisse l'écran de pause 20 min, puis
        // reçoit un bonus : le bonus ne doit pas être déjà entamé.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        t.setBlockShown(true, T0 + 30 * MIN)
        assertEquals(30 * MIN, t.usageSnapshot(T0 + 50 * MIN)[GAME])
        t.setBlockShown(false, T0 + 50 * MIN)
        assertEquals(35 * MIN, t.usageSnapshot(T0 + 55 * MIN)[GAME])
    }

    @Test fun longPressOnThePowerButtonChangesNothing() {
        // K12 : DEVICE_SHUTDOWN est aussi émis après ~3,5 s d'appui sur le bouton
        // marche, sans que le téléphone s'éteigne : l'écran de pause ne doit pas tomber.
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), Event(Type.SHUTDOWN, "android", null, T0 + 5 * MIN)))
        assertEquals(GAME, t.foregroundPackage(T0 + 30 * MIN))
        assertEquals(30 * MIN, t.usageSnapshot(T0 + 30 * MIN)[GAME])
    }

    @Test fun restartClosesEverythingAtTheLastSignOfLife() {
        // Ancien « shutdownClosesEverything » : c'est le STARTUP qui vide l'état, et le
        // temps s'arrête au dernier signe de vie (le SHUTDOWN), pas au redémarrage.
        val t = tracker()
        t.apply(listOf(
            resumed(GAME, T0 + 10 * HOUR),
            Event(Type.SHUTDOWN, "android", null, T0 + 10 * HOUR + 5 * MIN),
            Event(Type.STARTUP, "android", null, T0 + 18 * HOUR),
        ))
        assertNull(t.foregroundPackage(T0 + 18 * HOUR + MIN))
        assertEquals(5 * MIN, t.usageSnapshot(T0 + 20 * HOUR)[GAME])
        assertFalse(t.isBlockShown)
    }

    @Test fun startupResetsScreenAndPauseScreenState() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0)))
        t.setBlockShown(true, T0 + MIN)
        t.setScreenOn(false, T0 + 2 * MIN)
        t.apply(listOf(Event(Type.STARTUP, "android", null, T0 + HOUR), resumed(HOME, T0 + HOUR + MIN)))
        assertFalse(t.isBlockShown)
        // Écran rallumé et pause retirée : le temps de l'accueil compte aussitôt.
        assertEquals(HOME, t.foregroundPackage(T0 + HOUR + 2 * MIN))
        assertEquals(MIN, t.usageSnapshot(T0 + HOUR + 2 * MIN)[HOME])
        assertEquals(MIN, t.usageSnapshot(T0 + HOUR + 2 * MIN)[GAME])
    }

    /** Android 9 : téléphone éteint depuis le jeu, ni PAUSED ni DEVICE_SHUTDOWN/STARTUP. */
    private val nightWithoutSystemEvents = listOf(
        resumed(GAME, T0 + 22 * HOUR, "A"),
        resumed(GAME, T0 + 22 * HOUR + 20 * MIN, "B"),   // dernier signe de vie avant l'arrêt
        resumed(HOME, T0 + 31 * HOUR + MIN),             // accueil après le redémarrage (07:01)
    )
    private val bootAt = T0 + 31 * HOUR                  // 07:00 le lendemain

    @Test fun syntheticStartupStopsTheNightBeingCounted() {
        val without = tracker().apply { apply(nightWithoutSystemEvents) }
        assertEquals("avant : toute la nuit comptée", 9 * HOUR + MIN, without.usageSnapshot(bootAt + 2 * MIN)[GAME])

        val window = T0
        val boot = ForegroundTracker.syntheticStartup(bootAt, window)!!
        val t = tracker().apply { apply(nightWithoutSystemEvents + boot, window) }
        assertEquals(20 * MIN, t.usageSnapshot(bootAt + 2 * MIN)[GAME])
        assertEquals(HOME, t.foregroundPackage(bootAt + 2 * MIN))

        // Le lendemain (compté depuis minuit) : rien de la veille au soir.
        val midnight = T0 + 24 * HOUR
        val nextDay = tracker(countFrom = midnight).apply { apply(nightWithoutSystemEvents + boot, window) }
        assertNull(nextDay.usageSnapshot(bootAt + 2 * MIN)[GAME])
    }

    @Test fun syntheticAndRealStartupDoNotCountTwice() {
        val window = T0
        val synthetic = ForegroundTracker.syntheticStartup(bootAt, window)!!
        // Android 10+ : SHUTDOWN ajouté par le système au dernier événement connu,
        // STARTUP réel au déverrouillage, après le démarrage du noyau.
        val real = listOf(
            Event(Type.SHUTDOWN, "android", null, T0 + 22 * HOUR + 20 * MIN),
            Event(Type.STARTUP, "android", null, bootAt + 40 * SEC),
        )
        val now = bootAt + 2 * MIN
        val realOnly = tracker().apply { apply(nightWithoutSystemEvents + real, window) }
        val both = tracker().apply { apply(listOf(synthetic) + nightWithoutSystemEvents + real, window) }
        val syntheticOnly = tracker().apply { apply(nightWithoutSystemEvents + synthetic, window) }
        assertEquals(20 * MIN, realOnly.usageSnapshot(now)[GAME])
        assertEquals(realOnly.usageSnapshot(now), both.usageSnapshot(now))
        assertEquals(syntheticOnly.usageSnapshot(now), both.usageSnapshot(now))
        assertEquals(HOME, both.foregroundPackage(now))
    }

    @Test fun noSyntheticStartupWhenBootPrecedesTheWindow() {
        assertNull(ForegroundTracker.syntheticStartup(bootAtMs = T0, windowStartMs = T0))
        assertNull(ForegroundTracker.syntheticStartup(bootAtMs = T0 - HOUR, windowStartMs = T0))
        val e = ForegroundTracker.syntheticStartup(bootAtMs = T0 + 1, windowStartMs = T0)!!
        assertEquals(Type.STARTUP, e.type)
        assertEquals(T0 + 1, e.ts)
    }

    // --- V8 : Android 8 à 9, dernier signe de vie persisté par le service -------

    private val noon = T0 + 12 * HOUR
    /** Jeu ouvert à 12:00, plus aucun événement, extinction vers 12:50, démarrage à 12:51, accueil à 12:52. */
    private val silentLunch = listOf(resumed(GAME, noon), resumed(HOME, noon + 52 * MIN))
    private val lunchBoot = noon + 51 * MIN
    private val signOfLife = noon + 49 * MIN + 30 * SEC

    @Test fun signOfLifeClosesTheSessionNearTheShutdown() {
        val window = T0
        // Avant : le STARTUP synthétique closait au dernier ÉVÉNEMENT (12:00) → rien compté.
        val before = tracker().apply { apply(silentLunch + ForegroundTracker.syntheticStartup(lunchBoot, window)!!, window) }
        assertNull(before.usageSnapshot(lunchBoot + 2 * MIN)[GAME])

        val synthetic = ForegroundTracker.syntheticStartupEvents(lunchBoot, window, signOfLife)
        assertEquals(listOf(Event(Type.SHUTDOWN, null, null, signOfLife), Event(Type.STARTUP, null, null, lunchBoot)), synthetic)
        val t = tracker().apply { apply(silentLunch + synthetic, window) }
        assertEquals(49 * MIN + 30 * SEC, t.usageSnapshot(lunchBoot + 2 * MIN)[GAME])
        assertEquals(HOME, t.foregroundPackage(lunchBoot + 2 * MIN))
        // Signe de vie plus ancien que le dernier événement : clos au dernier événement (le max des deux).
        val older = ForegroundTracker.syntheticStartupEvents(lunchBoot, window, noon - HOUR)
        val withOlder = tracker().apply { apply(silentLunch + resumed(GAME, noon + 10 * MIN, "B") + older, window) }
        assertEquals(10 * MIN, withOlder.usageSnapshot(lunchBoot + 2 * MIN)[GAME])
    }

    @Test fun signOfLifeOutsideTheWindowOrAfterBootIsIgnored() {
        val window = T0
        val startupOnly = listOf(ForegroundTracker.syntheticStartup(lunchBoot, window)!!)
        // Postérieur (ou égal) au démarrage : écrit par le téléphone déjà redémarré → ignoré.
        assertEquals(startupOnly, ForegroundTracker.syntheticStartupEvents(lunchBoot, window, lunchBoot + 10 * SEC))
        assertEquals(startupOnly, ForegroundTracker.syntheticStartupEvents(lunchBoot, window, lunchBoot))
        val late = tracker().apply { apply(silentLunch + ForegroundTracker.syntheticStartupEvents(lunchBoot, window, lunchBoot + 10 * SEC), window) }
        assertNull("jamais au-delà du démarrage", late.usageSnapshot(lunchBoot + 2 * MIN)[GAME])
        // Antérieur à la fenêtre relue : ignoré.
        assertEquals(startupOnly, ForegroundTracker.syntheticStartupEvents(lunchBoot, window, window - 1))
        assertEquals(2, ForegroundTracker.syntheticStartupEvents(lunchBoot, window, window).size)
        // Absent : comportement actuel (STARTUP seul).
        assertEquals(startupOnly, ForegroundTracker.syntheticStartupEvents(lunchBoot, window, null))
        // Démarrage antérieur à la fenêtre : rien à injecter, même avec un signe de vie.
        assertEquals(emptyList<Event>(), ForegroundTracker.syntheticStartupEvents(T0, T0, T0 - MIN))
        assertEquals(emptyList<Event>(), ForegroundTracker.syntheticStartupEvents(T0 - HOUR, T0, T0 - 2 * HOUR))
    }

    @Test fun signOfLifeAndRealStartupDoNotCountTwice() {
        val window = T0
        val synthetic = ForegroundTracker.syntheticStartupEvents(lunchBoot, window, signOfLife)
        // Android 10+ : vrais DEVICE_SHUTDOWN (à l'extinction) et DEVICE_STARTUP (au déverrouillage).
        val real = listOf(
            Event(Type.SHUTDOWN, "android", null, noon + 50 * MIN),
            Event(Type.STARTUP, "android", null, lunchBoot + 40 * SEC),
        )
        val now = lunchBoot + 2 * MIN
        val realOnly = tracker().apply { apply(silentLunch + real, window) }
        val both = tracker().apply { apply(synthetic + silentLunch + real, window) }
        val syntheticOnly = tracker().apply { apply(silentLunch + synthetic, window) }
        assertEquals(50 * MIN, realOnly.usageSnapshot(now)[GAME])
        assertEquals(realOnly.usageSnapshot(now), both.usageSnapshot(now))
        assertEquals(49 * MIN + 30 * SEC, syntheticOnly.usageSnapshot(now)[GAME])
        assertEquals(HOME, both.foregroundPackage(now))
        // Relecture recouvrante (mêmes événements) : rien n'est recompté.
        both.apply(synthetic + silentLunch + real, window)
        assertEquals(realOnly.usageSnapshot(now), both.usageSnapshot(now))
    }

    @Test fun timeZoneRoundTripLosesNoUsageWhenTheTrackerIsRebuilt() {
        // K5 : le fuseau passe de Paris aux Samoa américaines (UTC−11 : on y est la
        // veille), puis revient. Le « jour apparent » change deux fois.
        val paris = ZoneId.of("Europe/Paris")
        val samoa = ZoneId.of("Pacific/Pago_Pago")
        fun dayStart(now: Long, z: ZoneId) =
            Instant.ofEpochMilli(now).atZone(z).toLocalDate().atStartOfDay(z).toInstant().toEpochMilli()
        val at8 = ZonedDateTime.of(2026, 12, 1, 8, 0, 0, 0, paris).toInstant().toEpochMilli()
        val enrolledAt = at8 - 30 * 24 * HOUR
        val events = listOf(resumed(GAME, at8), paused(GAME, at8 + 40 * MIN), resumed(HOME, at8 + 40 * MIN))
        val now = at8 + 2 * HOUR
        val window = now - 24 * HOUR
        fun rebuilt(z: ZoneId) = ForegroundTracker().apply {
            reset(CollectionWindows.quotaCountFrom(dayStart(now, z), enrolledAt, now)); apply(events, window)
        }
        val before = rebuilt(paris)
        assertEquals(40 * MIN, before.usageSnapshot(now)[GAME])

        // Ce que faisait le code au changement de jour apparent : rollover → usage effacé.
        val rolled = rebuilt(paris)
        rolled.rollover(CollectionWindows.quotaCountFrom(dayStart(now, samoa), enrolledAt, now))
        rolled.rollover(CollectionWindows.quotaCountFrom(dayStart(now, paris), enrolledAt, now))
        assertNull("40 min de jeu perdues", rolled.usageSnapshot(now)[GAME])

        // Reconstruction à chaque changement : rien n'est perdu, ni aux Samoa ni au retour.
        assertEquals(40 * MIN, rebuilt(samoa).usageSnapshot(now)[GAME])
        assertEquals(before.usageSnapshot(now), rebuilt(paris).usageSnapshot(now))
    }

    @Test fun androidEventCodesAreMapped() {
        assertEquals(Type.RESUMED, ForegroundTracker.typeOf(1))
        assertEquals(Type.PAUSED, ForegroundTracker.typeOf(2))
        assertEquals(Type.SCREEN_ON, ForegroundTracker.typeOf(15))
        assertEquals(Type.SCREEN_OFF, ForegroundTracker.typeOf(16))
        assertEquals(Type.SHUTDOWN, ForegroundTracker.typeOf(26))
        assertEquals(Type.STARTUP, ForegroundTracker.typeOf(27))
        assertEquals(Type.STOPPED, ForegroundTracker.typeOf(23))   // ACTIVITY_STOPPED
        assertEquals(Type.STOPPED, ForegroundTracker.typeOf(24))   // ACTIVITY_DESTROYED
        assertNull(ForegroundTracker.typeOf(7))    // USER_INTERACTION : ignoré
    }

    // --- Écran partagé et fenêtres (tablettes, 25/12/2026) -----------------------------------

    private val CALC = "com.exemple.calculatrice"
    private val DIALER = "com.exemple.composeur"
    private fun stopped(pkg: String, ts: Long, cls: String = "Main") = Event(Type.STOPPED, pkg, cls, ts)
    /** Comme sur Android 10 et plus : seul l'accueil est toujours seul à l'écran. */
    private fun splitTracker() = ForegroundTracker(isHome = { it == HOME }, isEmergency = { it == DIALER }).apply { reset(0L) }

    @Test fun appOpenedBesideAnotherStaysOnScreenAndCounts() {
        // Le jeu, puis la calculatrice à côté : avant, le jeu n'était plus ni évalué ni compté.
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + 10 * MIN)))
        val now = T0 + 30 * MIN
        assertEquals(CALC, t.foregroundPackage(now))
        assertEquals(listOf(GAME), t.besides(now))
        assertEquals(30 * MIN, t.usageSnapshot(now)[GAME])
        assertEquals(20 * MIN, t.usageSnapshot(now)[CALC])
        assertEquals("30 min d'écran, pas 50", 30 * MIN, t.usageByScreen(now).values.sum())
    }

    @Test fun closingOneHalfLeavesTheOther() {
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN)))
        t.apply(listOf(paused(GAME, T0 + 5 * MIN)))              // le jeu est fermé
        assertEquals(CALC to emptyList<String>(), t.foregroundPackage(T0 + 6 * MIN) to t.besides(T0 + 6 * MIN))
        assertEquals(5 * MIN, t.usageSnapshot(T0 + 9 * MIN)[GAME])
        assertEquals(8 * MIN, t.usageSnapshot(T0 + 9 * MIN)[CALC])

        val u = splitTracker()
        u.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN), paused(CALC, T0 + 5 * MIN)))   // la calculatrice est fermée
        assertEquals("le jeu, resté ouvert, redevient l'appli de devant", GAME, u.foregroundPackage(T0 + 9 * MIN))
        assertEquals(9 * MIN, u.usageSnapshot(T0 + 9 * MIN)[GAME])
        assertEquals(4 * MIN, u.usageSnapshot(T0 + 9 * MIN)[CALC])
    }

    @Test fun ordinarySwitchKeepsNothingBeside() {
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), paused(GAME, T0 + MIN), resumed(CALC, T0 + MIN + 20)))
        assertEquals(emptyList<String>(), t.besides(T0 + 2 * MIN))
        // Mise en pause signalée un instant APRÈS la reprise de la suivante : jamais vue à côté.
        val late = splitTracker()
        late.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN)))
        assertEquals(emptyList<String>(), late.besides(T0 + MIN + 300))
        late.apply(listOf(paused(GAME, T0 + MIN + 400)))
        assertEquals(emptyList<String>(), late.besides(T0 + 5 * MIN))
        assertEquals(MIN + 400, late.usageSnapshot(T0 + 5 * MIN)[GAME])
    }

    @Test fun lostPauseNeverKeepsAnAppBesideForLong() {
        val lost = listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN))      // pause du jeu perdue
        val after = T0 + 3 * MIN
        fun besidesAfter(vararg next: Event) = splitTracker().apply { apply(lost); apply(next.toList()) }.besides(after)
        assertEquals("arrêtée ou plantée", emptyList<String>(), besidesAfter(stopped(GAME, T0 + 2 * MIN)))
        assertEquals("retour à l'accueil", emptyList<String>(), besidesAfter(paused(CALC, T0 + 2 * MIN), resumed(HOME, T0 + 2 * MIN)))
        assertEquals("retour à l'accueil, puis une autre appli", emptyList<String>(),
            besidesAfter(resumed(HOME, T0 + 2 * MIN), resumed(CALC, T0 + 2 * MIN + SEC)))
        assertEquals("écran éteint puis rallumé", emptyList<String>(),
            besidesAfter(Event(Type.SCREEN_OFF, null, null, T0 + 2 * MIN), Event(Type.SCREEN_ON, null, null, T0 + 2 * MIN + SEC), resumed(CALC, T0 + 2 * MIN + SEC)))
        assertEquals("redémarrage", emptyList<String>(), besidesAfter(Event(Type.STARTUP, null, null, T0 + 2 * MIN), resumed(CALC, T0 + 2 * MIN + SEC)))
    }

    @Test fun dialerOnHalfTheScreenIsAlwaysSeen() {
        // Règle n° 3 : composeur sur une moitié, quel que soit l'ordre d'ouverture → rien n'est recouvert.
        for (apps in listOf(listOf(GAME, DIALER), listOf(DIALER, GAME))) {
            val t = splitTracker()
            t.apply(listOf(resumed(apps[0], T0), resumed(apps[1], T0 + MIN)))
            assertTrue("dès l'ouverture", DIALER in t.onScreen(T0 + MIN))
            assertTrue(DIALER in t.onScreen(T0 + 20 * MIN))
        }
    }

    @Test fun dialerThenCallScreenBesideAGameLeavesNoGap() {
        // Le composeur se ferme, l'écran d'appel s'ouvre un instant plus tard : entre les deux, seul
        // le jeu est « repris ». Il ne doit pas faire apparaître l'écran de pause par-dessus l'appel.
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(DIALER, T0 + MIN), paused(DIALER, T0 + 2 * MIN)))
        assertEquals(DIALER, t.foregroundPackage(T0 + 2 * MIN + 4_900))
        // Composeur vraiment fermé : le jeu, resté à l'écran, est de nouveau évalué.
        assertEquals(listOf(GAME), t.onScreen(T0 + 2 * MIN + 5_000))
        assertEquals(3 * MIN, t.usageSnapshot(T0 + 3 * MIN)[GAME])
    }

    @Test fun retryProbeDoesNotInheritTheEmergencyDisplayGrace() {
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(DIALER, T0 + MIN), paused(DIALER, T0 + 2 * MIN)))

        assertTrue(DIALER in t.onScreen(T0 + 2 * MIN + 700))
        assertEquals(listOf(GAME), t.onScreenNow())
    }

    /** Règle n° 3 : le composeur est vu à l'écran à chaque instant de [from] à [to]. */
    private fun assertDialerSeen(quoi: String, t: ForegroundTracker, from: Long, to: Long) {
        for (now in from..to step 100) assertTrue("$quoi : composeur oublié à +${now - from} ms", DIALER in t.onScreen(now))
    }

    @Test fun dialerRestartedBySplitScreenIsNeverForgotten() {
        // Le jeu bloqué est ouvert à côté du composeur. Android peut mettre le
        // composeur en pause, puis le relancer : entre les deux, le jeu semblait seul à l'écran.
        val split = T0 + 3 * SEC
        val t = splitTracker()
        t.apply(listOf(resumed(DIALER, T0), paused(DIALER, split), resumed(GAME, split + 200)))
        assertDialerSeen("pas encore relancé", t, split + 200, split + 2 * SEC)
        t.apply(listOf(stopped(DIALER, split + 300), resumed(DIALER, split + 2 * SEC)))
        assertDialerSeen("relancé", t, split + 2 * SEC, split + 30 * SEC)
        // Arrêt de l'ancien écran signalé APRÈS la reprise du nouveau (même nom d'activité).
        t.apply(listOf(resumed(GAME, split + 2 * SEC + 50, "Autre"), stopped(DIALER, split + 2 * SEC + 100)))
        assertDialerSeen("ancien écran arrêté", t, split + 2 * SEC + 100, split + 30 * SEC)
    }

    @Test fun dialerResumeLearnedLateStillCounts() {
        // La reprise du composeur, un instant plus ancienne que celle du jeu, est lue après elle.
        val t = splitTracker()
        t.apply(listOf(resumed(DIALER, T0), paused(DIALER, T0 + SEC), resumed(GAME, T0 + 2 * SEC)))
        t.apply(listOf(resumed(DIALER, T0 + 2 * SEC - 50)))
        assertDialerSeen("reprise en retard", t, T0 + 2 * SEC, T0 + MIN)
        assertEquals("le jeu reste l'appli de devant", GAME, t.foregroundPackage(T0 + MIN))
        assertEquals("une seule période d'écran, sans doublon", MIN - SEC, t.usageByScreen(T0 + MIN).values.sum())
        // Fermé ensuite : l'écran de pause du jeu peut revenir.
        t.apply(listOf(paused(DIALER, T0 + 2 * MIN)))
        assertEquals(listOf(GAME), t.onScreen(T0 + 2 * MIN + 5 * SEC))
    }

    @Test fun dialerReallyLeftNeverProtectsABlockedApp() {
        val quit = listOf(resumed(DIALER, T0), paused(DIALER, T0 + MIN))
        fun after(vararg next: Event) = splitTracker().apply { apply(quit); apply(next.toList()) }.onScreen(T0 + MIN + SEC)
        assertEquals("retour à l'accueil, puis le jeu : aucun délai", listOf(GAME),
            after(resumed(HOME, T0 + MIN + 100), paused(HOME, T0 + MIN + 400), resumed(GAME, T0 + MIN + 500)))
        assertEquals("écran éteint entre-temps", listOf(GAME),
            after(Event(Type.SCREEN_OFF, null, null, T0 + MIN + 100), Event(Type.SCREEN_ON, null, null, T0 + MIN + 300), resumed(GAME, T0 + MIN + 500)))
        // Vieille reprise du composeur relue après un passage par l'accueil : il n'est plus là.
        val t = splitTracker()
        t.apply(listOf(resumed(HOME, T0 + MIN), paused(HOME, T0 + 2 * MIN), resumed(GAME, T0 + 2 * MIN)))
        t.apply(listOf(resumed(DIALER, T0 + 10 * SEC)))
        assertEquals(listOf(GAME), t.onScreen(T0 + 3 * MIN))
        // Déjà mis en pause : sa reprise, lue en désordre, ne le ramène pas.
        val u = splitTracker()
        u.apply(listOf(resumed(DIALER, T0), paused(DIALER, T0 + SEC), resumed(GAME, T0 + 2 * SEC)))
        u.apply(listOf(resumed(DIALER, T0 + 500, "Autre")))
        assertEquals(listOf(GAME), u.onScreen(T0 + MIN))
    }

    @Test fun emergencyButtonStaysPendingWhenOneHalfCloses() {
        // Appui sur « Appel d'urgence » : une moitié se ferme avant que le composeur n'arrive. L'autre
        // moitié n'est pas « revenue devant » : l'attente continue, l'écran de pause ne revient pas.
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN)))
        val press = T0 + 5 * MIN
        val hold = DismissHold().apply { start(press, GAME) }
        t.apply(listOf(paused(CALC, press + 200)))
        assertEquals(GAME, t.foregroundPackage(press + 900))
        assertTrue(hold.active(press + 900, t.foregroundSince))
    }

    @Test fun screenChangeInsideOneHalfDoesNotMakeTheOtherBlink() {
        val t = splitTracker()
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN)))
        val at = T0 + 5 * MIN
        t.apply(listOf(paused(CALC, at)))
        assertEquals(listOf(CALC, GAME), t.onScreen(at + 100))
        assertEquals(listOf(GAME), t.besides(at + 100))
        t.apply(listOf(resumed(CALC, at + 200, "Autre")))
        assertEquals("le jeu reste vu à côté sans interruption", listOf(GAME), t.besides(at + 210))
        assertEquals(CALC, t.foregroundPackage(at + 210))
    }

    @Test fun threeWindowsAndPauseScreen() {
        val t = splitTracker()
        val video = "com.exemple.video"
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN), resumed(video, T0 + 2 * MIN)))
        assertEquals(listOf(GAME, CALC), t.besides(T0 + 4 * MIN))
        t.setBlockShown(true, T0 + 4 * MIN)
        assertEquals("sous l'écran de pause, rien ne compte", 4 * MIN, t.usageByScreen(T0 + 20 * MIN).values.sum())
        t.apply(listOf(resumed(GAME, T0 + 21 * MIN, "Autre")))              // le jeu repasse devant
        assertEquals(GAME to listOf(CALC, video), t.foregroundPackage(T0 + 23 * MIN) to t.besides(T0 + 23 * MIN))
    }

    @Test fun beforeAndroid10OnlyTheLastAppIsFollowed() {
        val t = tracker()
        t.apply(listOf(resumed(GAME, T0), resumed(CALC, T0 + MIN)))
        assertEquals(emptyList<String>(), t.besides(T0 + 5 * MIN))
        assertEquals(MIN, t.usageSnapshot(T0 + 5 * MIN)[GAME])
    }
}
