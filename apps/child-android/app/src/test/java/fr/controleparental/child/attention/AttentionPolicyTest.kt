package fr.controleparental.child.attention

import android.media.AudioManager
import android.view.KeyEvent
import fr.controleparental.child.enforce.CommandPolicy
import fr.controleparental.child.enforce.RingPolicy
import fr.controleparental.child.enforce.SystemExemptions
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 19 (#38) — Message des parents en plein écran : niveau, décision d'affichage
 * (écran allumé / éteint / verrouillé, appel en cours, écran d'urgence, SOS → report),
 * son borné, file des messages et accusés de lecture. LOT 36 : taille et son séparés.
 */
class AttentionPolicyTest {

    /** Écran allumé, déverrouillé, premier plan connu, service au premier plan, rien d'urgent. */
    private val free = AttentionPolicy.Screen(
        serviceForeground = true, foregroundKnown = true,
        inCall = false, emergencyInFront = false, sosInFront = false, emergencyHold = false,
        interactive = true, keyguardLocked = false, canOverlay = true, canFullScreen = true, notificationsAllowed = true,
    )
    private val off = free.copy(interactive = false, keyguardLocked = true, foregroundKnown = false)

    // --- Niveau -------------------------------------------------------------------

    @Test fun levelImportantOnlyWhenAsked() {
        assertEquals(AttentionPolicy.Level.IMPORTANT, AttentionPolicy.levelOf(JSONObject("""{"message":"x","level":"important"}""")))
        assertEquals(AttentionPolicy.Level.NORMAL, AttentionPolicy.levelOf(JSONObject("""{"message":"x","level":"normal"}""")))
        // Console d'avant le LOT 19 (et essais existants) : notification, comme avant.
        assertEquals(AttentionPolicy.Level.NORMAL, AttentionPolicy.levelOf(JSONObject("""{"message":"x"}""")))
        assertEquals(AttentionPolicy.Level.NORMAL, AttentionPolicy.levelOf(JSONObject("""{"level":"URGENT"}""")))
        assertEquals(AttentionPolicy.Level.NORMAL, AttentionPolicy.levelOf(null))
    }

    // --- Décision d'affichage ---------------------------------------------------------

    @Test fun screenOnUnlockedShowsOverlay() {
        assertEquals(AttentionPolicy.Display.OVERLAY, AttentionPolicy.decide(free))
    }

    @Test fun fullScreenOnlyWhenTheScreenIsOff() {
        assertEquals(AttentionPolicy.Display.FULL_SCREEN, AttentionPolicy.decide(off))
        // Écran ALLUMÉ et verrouillé : jamais d'écran lancé par-dessus (le composeur
        // d'urgence du verrou pourrait être ouvert) → notification prioritaire.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(keyguardLocked = true)))
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(keyguardLocked = true, foregroundKnown = false)))
        // Supervision arrêtée (tâche de fond) : rien ne surveillerait l'écran → notification.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(off.copy(serviceForeground = false)))
    }

    @Test fun unknownForegroundNeverGetsAnOverlay() {
        // Règle n° 3 (prudence) : sans premier plan connu et récent, la carte pourrait
        // recouvrir le composeur d'urgence → notification seule.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(foregroundKnown = false)))
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(serviceForeground = false)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(foregroundKnown = false)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(serviceForeground = false)))
    }

    /** Lectures successives de l'état ; rend le temps attendu (la dernière lecture se répète). */
    private fun attente(vararg lectures: AttentionPolicy.Screen): Long {
        val suite = lectures.toMutableList()
        var attendu = 0L
        runBlocking {
            AttentionPolicy.awaitForeground(read = { if (suite.size > 1) suite.removeAt(0) else suite[0] }, pause = { attendu += it })
        }
        return attendu
    }

    /** S23.1 — message reçu dès le démarrage de l'appli, avant la première lecture du premier plan. */
    @Test fun messageAuDemarrageAttendLaPremiereLectureDuPremierPlan() {
        val demarrage = free.copy(foregroundKnown = false)
        assertEquals(2 * AttentionPolicy.FOREGROUND_STEP_MS, attente(demarrage, demarrage, free))
        // Jamais lu : on n'attend pas plus longtemps que prévu, puis la notification part comme avant.
        assertEquals(AttentionPolicy.FOREGROUND_WAIT_MS, attente(demarrage))
    }

    @Test fun aucuneAttenteQuandLePremierPlanNeChangeraitRien() {
        assertEquals("déjà connu", 0L, attente(free))
        val inconnu = free.copy(foregroundKnown = false)
        for ((cas, etat) in mapOf(
            "écran éteint" to off,
            "écran verrouillé" to inconnu.copy(keyguardLocked = true),
            "appel en cours" to inconnu.copy(inCall = true),
            "112 touché" to inconnu.copy(emergencyHold = true),
            "écran SOS" to inconnu.copy(sosInFront = true),
            "écran de pause" to inconnu.copy(pauseScreenShown = true),
            "notre appli à l'écran" to inconnu.copy(ownAppInFront = true),
            "superposition refusée" to inconnu.copy(canOverlay = false),
            "supervision arrêtée" to inconnu.copy(serviceForeground = false),
        )) assertEquals(cas, 0L, attente(etat))
    }

    @Test fun neverOverThePauseScreenOrTheAppItself() {
        // LOT 16 : l'écran de pause a son bouton 112 fixé en haut, l'appli ses boutons SOS et 112 —
        // jamais recouverts par une superposition : notification à la place.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(pauseScreenShown = true)))
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(ownAppInFront = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(pauseScreenShown = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(ownAppInFront = true)))
    }

    @Test fun callInProgressDefersEverything() {
        // Règle n° 3 : rien par-dessus un appel (112 compris), écran allumé ou non.
        for (s in listOf(free, off, free.copy(keyguardLocked = true), free.copy(canOverlay = false), free.copy(foregroundKnown = false))) {
            assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(s.copy(inCall = true)))
            assertFalse(AttentionPolicy.ringOverlay(s.copy(inCall = true)))
            assertFalse(AttentionPolicy.ringFullScreen(s.copy(inCall = true)))
        }
    }

    @Test fun nothingAfterThe112ButtonForTwoMinutesAndDuringTheCall() {
        assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(free.copy(emergencyHold = true)))
        assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(off.copy(emergencyHold = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(emergencyHold = true)))
        assertFalse(AttentionPolicy.ringFullScreen(off.copy(emergencyHold = true)))
        val pressed = 10_000L
        assertTrue(AttentionPolicy.emergencyHold(pressed, null, pressed + 5_000L))
        assertTrue("1 min 59 après l'appui", AttentionPolicy.emergencyHold(pressed, null, pressed + AttentionPolicy.EMERGENCY_HOLD_MS - 1_000L))
        assertFalse("2 min après l'appui, sans appel", AttentionPolicy.emergencyHold(pressed, null, pressed + AttentionPolicy.EMERGENCY_HOLD_MS))
        // Appel de 10 minutes : retenue pendant tout l'appel, puis 2 minutes encore.
        val callEnd = pressed + 10 * 60_000L
        assertTrue(AttentionPolicy.emergencyHold(pressed, callEnd, callEnd + 60_000L))
        assertFalse(AttentionPolicy.emergencyHold(pressed, callEnd, callEnd + AttentionPolicy.EMERGENCY_HOLD_MS))
        assertFalse("jamais appuyé", AttentionPolicy.emergencyHold(null, null, pressed))
        assertEquals(2 * 60_000L, AttentionPolicy.EMERGENCY_HOLD_MS)
    }

    @Test fun lockedFullScreenHidesTheText() {
        assertTrue(AttentionPolicy.hideTextWhenLocked(keyguardLocked = true))
        assertFalse(AttentionPolicy.hideTextWhenLocked(keyguardLocked = false))
    }

    @Test fun receiptsOnlyWithVisibleSupervision() {
        // Invariant (b) : un accusé né pendant une coupure est jeté, rien ne part.
        assertFalse(AttentionPolicy.receiptAllowed(supervisionVisible = false))
        assertTrue(AttentionPolicy.receiptAllowed(supervisionVisible = true))
    }

    @Test fun emergencyDialerAndSosScreenDefer() {
        assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(free.copy(emergencyInFront = true)))
        // Composeur d'urgence ouvert depuis l'écran verrouillé : rien par-dessus.
        assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(free.copy(keyguardLocked = true, emergencyInFront = true)))
        assertEquals(AttentionPolicy.Display.DEFER, AttentionPolicy.decide(free.copy(sosInFront = true)))
    }

    @Test fun fallbacksWhenAccessIsMissing() {
        // Android 14+ : plein écran refusé → notification prioritaire.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(off.copy(canFullScreen = false)))
        // Superposition retirée, écran déverrouillé → notification prioritaire.
        assertEquals(AttentionPolicy.Display.PRIORITY_NOTIFICATION, AttentionPolicy.decide(free.copy(canOverlay = false)))
        // Notifications coupées, écran éteint : rien d'affichable (le parent le sait).
        assertEquals(AttentionPolicy.Display.NONE, AttentionPolicy.decide(off.copy(notificationsAllowed = false)))
        // Notifications coupées mais superposition possible : la carte s'affiche quand même.
        assertEquals(AttentionPolicy.Display.OVERLAY, AttentionPolicy.decide(free.copy(notificationsAllowed = false)))
        assertEquals(AttentionPolicy.Display.NONE, AttentionPolicy.decide(free.copy(canOverlay = false, notificationsAllowed = false)))
    }

    @Test fun resultCodesForTheParent() {
        assertEquals("message_fullscreen", AttentionPolicy.messageResultCode(AttentionPolicy.Display.OVERLAY))
        assertEquals("message_fullscreen", AttentionPolicy.messageResultCode(AttentionPolicy.Display.FULL_SCREEN))
        assertEquals("message_waiting", AttentionPolicy.messageResultCode(AttentionPolicy.Display.DEFER))
        assertEquals("message_priority_notification", AttentionPolicy.messageResultCode(AttentionPolicy.Display.PRIORITY_NOTIFICATION))
        assertNull(AttentionPolicy.messageResultCode(AttentionPolicy.Display.NONE))
        // Format accepté par le serveur (commands_result_code_format).
        for (code in AttentionPolicy.RESULT_CODES) assertTrue(code, Regex("^[a-z][a-z0-9_]{0,63}$").matches(code))
    }

    @Test fun ringOverlayOnlyOnUnlockedScreenAndNeverOverEmergency() {
        assertTrue(AttentionPolicy.ringOverlay(free))
        assertFalse("écran verrouillé : la notification plein écran s'en charge", AttentionPolicy.ringOverlay(free.copy(keyguardLocked = true)))
        assertFalse(AttentionPolicy.ringOverlay(off))
        assertTrue("écran éteint : plein écran par-dessus le verrou", AttentionPolicy.ringFullScreen(off))
        assertFalse("écran allumé verrouillé : pas de plein écran", AttentionPolicy.ringFullScreen(free.copy(keyguardLocked = true)))
        assertFalse(AttentionPolicy.ringFullScreen(off.copy(serviceForeground = false)))
        assertFalse(AttentionPolicy.ringFullScreen(off.copy(canFullScreen = false)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(inCall = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(emergencyInFront = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(sosInFront = true)))
        assertFalse(AttentionPolicy.ringOverlay(free.copy(canOverlay = false)))
    }

    @Test fun emergencyScreensAreDialersAndSosButNotHomeOrSystemUi() {
        val ex = SystemExemptions.build(
            self = "fr.controleparental.child", defaultDialer = "com.google.android.dialer", systemDialer = "com.android.dialer",
            defaultHome = "com.android.launcher3", systemHomes = setOf("com.android.launcher3"),
            emergencyHandlers = setOf("com.android.emergency"),
        )
        val notScreen = SystemExemptions.notScreenTime("fr.controleparental.child", setOf("com.android.launcher3"))
        assertTrue(AttentionPolicy.isEmergencyScreen("com.google.android.dialer", ex.emergency, notScreen))
        assertTrue(AttentionPolicy.isEmergencyScreen("com.android.phone", ex.emergency, notScreen))
        assertTrue(AttentionPolicy.isEmergencyScreen("com.android.emergency", ex.emergency, notScreen))
        assertTrue(AttentionPolicy.isEmergencyScreen("com.google.android.apps.safetyhub", ex.emergency, notScreen))
        assertFalse(AttentionPolicy.isEmergencyScreen("com.android.launcher3", ex.emergency, notScreen))
        assertFalse(AttentionPolicy.isEmergencyScreen("com.android.systemui", ex.emergency, notScreen))
        assertFalse(AttentionPolicy.isEmergencyScreen("fr.controleparental.child", ex.emergency, notScreen))
        assertFalse(AttentionPolicy.isEmergencyScreen("fr.controleparental.essais.jeufictif", ex.emergency, notScreen))
        assertFalse(AttentionPolicy.isEmergencyScreen(null, ex.emergency, notScreen))
    }

    @Test fun sosScreenIsOurAppWithARecentSosOfThisBoot() {
        assertTrue(AttentionPolicy.sosInFront(true, 1_000L, 7, 7, 61_000L))
        assertFalse("appli pas à l'écran", AttentionPolicy.sosInFront(false, 1_000L, 7, 7, 61_000L))
        assertFalse("pas de SOS", AttentionPolicy.sosInFront(true, null, null, 7, 61_000L))
        assertFalse("SOS d'un autre démarrage", AttentionPolicy.sosInFront(true, 1_000L, 6, 7, 61_000L))
        assertFalse("SOS ancien", AttentionPolicy.sosInFront(true, 1_000L, 7, 7, 1_000L + AttentionPolicy.SOS_SCREEN_MS + 1))
    }

    // --- Son -----------------------------------------------------------------------

    @Test fun chimeIsRateLimitedAndNeverDuringACall() {
        val all = RingPolicy.FILTER_ALL
        assertTrue(AttentionPolicy.chimeAllowed(null, 10_000L, AudioManager.MODE_NORMAL, all, null))
        assertFalse("cinq secondes après le précédent", AttentionPolicy.chimeAllowed(10_000L, 15_000L, AudioManager.MODE_NORMAL, all, null))
        assertTrue("15 secondes après", AttentionPolicy.chimeAllowed(10_000L, 10_000L + AttentionPolicy.CHIME_MIN_INTERVAL_MS, AudioManager.MODE_NORMAL, all, null))
        assertEquals("15 secondes entre deux sons (délai choisi par le parent, 27/12/2026)", 15_000L, AttentionPolicy.CHIME_MIN_INTERVAL_MS)
        assertTrue("horloge repartie de zéro (redémarrage)", AttentionPolicy.chimeAllowed(500_000L, 1_000L, AudioManager.MODE_NORMAL, all, null))
        assertFalse("appel en cours", AttentionPolicy.chimeAllowed(null, 10_000L, AudioManager.MODE_IN_CALL, all, null))
        assertFalse("téléphone qui sonne", AttentionPolicy.chimeAllowed(null, 10_000L, AudioManager.MODE_RINGTONE, all, null))
        assertFalse("« Ne pas déranger » total", AttentionPolicy.chimeAllowed(null, 10_000L, AudioManager.MODE_NORMAL, RingPolicy.FILTER_NONE, null))
        assertTrue("« Alarmes seulement »", AttentionPolicy.chimeAllowed(null, 10_000L, AudioManager.MODE_NORMAL, RingPolicy.FILTER_ALARMS, null))
        assertTrue(AttentionPolicy.CHIME_MAX_MS <= 10_000L)
    }

    // --- LOT 36 : taille et son, deux choix séparés du parent (contrat C1) ---------------

    /** Code rapporté pour un message en grand, le téléphone étant libre. */
    private fun codeEnGrand(son: Boolean?, d: AttentionPolicy.Display = AttentionPolicy.Display.OVERLAY, premier: Boolean = true, peutSonner: Boolean = true) =
        AttentionPolicy.withSound(AttentionPolicy.messageResultCode(d)!!, AttentionPolicy.largeSound(son, d, premier, peutSonner))

    /** Canal (avec son, sans bruit ou caché) et code rapporté pour un message en petit. */
    private fun enPetit(son: Boolean?, occupe: Boolean = false, peutSonner: Boolean = true, audible: Boolean = true) =
        AttentionPolicy.small(son, occupe, peutSonner, audible).let { it.channel to AttentionPolicy.withSound(CommandPolicy.MESSAGE_SHOWN, it.sound) }

    private val avecSon = AttentionPolicy.SmallChannel.SOUND
    private val sansBruit = AttentionPolicy.SmallChannel.QUIET
    private val cache = AttentionPolicy.SmallChannel.HIDDEN

    @Test
    fun leSonEstUnBooleenOuRien() {
        assertEquals(true, AttentionPolicy.soundOf(JSONObject("""{"message":"x","sound":true}""")))
        assertEquals(false, AttentionPolicy.soundOf(JSONObject("""{"message":"x","sound":false}""")))
        // Console d'avant le lot, ou valeur inattendue : « rien dit », donc comme avant.
        for (p in listOf("""{"message":"x"}""", """{"sound":null}""", """{"sound":"true"}""", """{"sound":1}""")) {
            assertNull(p, AttentionPolicy.soundOf(JSONObject(p)))
        }
        assertNull(AttentionPolicy.soundOf(null))
    }

    @Test
    fun lesQuatreCombinaisonsTailleEtSon() {
        assertEquals("message_fullscreen_sound_on", codeEnGrand(true))
        assertEquals("message_fullscreen_sound_off", codeEnGrand(false))
        assertEquals(avecSon to "message_shown_sound_on", enPetit(true))
        // 27/12/2026 : « Sans son » s'affiche en bandeau (canal sans bruit), il n'est plus caché dans le volet.
        assertEquals("sans son : bandeau, sans bruit", sansBruit to "message_shown_sound_off", enPetit(false))
        // Le parent n'a rien dit du son : mêmes codes et même canal qu'avant le lot.
        assertEquals("message_fullscreen", codeEnGrand(null))
        assertEquals("message_waiting", codeEnGrand(null, AttentionPolicy.Display.DEFER))
        assertEquals(avecSon to "message_shown", enPetit(null))
        assertEquals("la limite de 15 secondes ne concerne pas ces messages", avecSon to "message_shown", enPetit(null, peutSonner = false, audible = false))
    }

    @Test
    fun sonDemandeMaisPasAlArriveeDuMessage() {
        // En grand : pas encore affiché, derrière un autre message, ou son interdit.
        assertEquals("message_waiting_sound_limited", codeEnGrand(true, AttentionPolicy.Display.DEFER))
        assertEquals("message_fullscreen_sound_limited", codeEnGrand(true, premier = false))
        assertEquals("message_fullscreen_sound_limited", codeEnGrand(true, peutSonner = false))
        assertEquals("message_priority_notification_sound_on", codeEnGrand(true, AttentionPolicy.Display.PRIORITY_NOTIFICATION))
        // En petit : un autre son il y a moins de 15 secondes (ou sonnerie en cours) → bandeau, sans bruit.
        assertEquals(sansBruit to "message_shown_sound_limited", enPetit(true, peutSonner = false))
        // Téléphone en silencieux ou « Ne pas déranger » : c'est le système qui tait le canal habituel.
        assertEquals(avecSon to "message_shown_sound_limited", enPetit(true, audible = false))
        // « Sans son » reste « comme demandé » dans tous les cas.
        assertEquals("message_waiting_sound_off", codeEnGrand(false, AttentionPolicy.Display.DEFER, premier = false, peutSonner = false))
        assertEquals(sansBruit to "message_shown_sound_off", enPetit(false, peutSonner = false, audible = false))
    }

    @Test
    fun enPetitNiSonNiBandeauPendantUnAppelOuUnSos() {
        // Règle n° 3 : appel, composeur, écran SOS et les 2 minutes qui suivent.
        val occupes = listOf(free.copy(inCall = true), free.copy(emergencyInFront = true), free.copy(sosInFront = true), free.copy(emergencyHold = true))
        for (ecran in occupes) {
            assertTrue(ecran.mustDefer)
            assertEquals(cache to "message_shown_sound_limited", enPetit(true, occupe = ecran.mustDefer))
            assertEquals(cache to "message_shown_sound_off", enPetit(false, occupe = ecran.mustDefer))
            assertEquals("même quand le parent n'a rien dit du son", cache to "message_shown", enPetit(null, occupe = ecran.mustDefer))
        }
        assertFalse(free.mustDefer)
    }

    @Test
    fun enPetitSansBandeauQuandSosOuPauseEstAlEcran() {
        // Lot B (§16.5) : ne jamais laisser une bannière de notification couvrir le bouton SOS / 112.
        for (ecran in listOf(free.copy(ownAppInFront = true), free.copy(pauseScreenShown = true))) {
            assertTrue(ecran.overlayWouldCoverEmergencyUi)
            for (son in listOf(true, false, null)) {
                val res = AttentionPolicy.small(son, mustDefer = false, canChime = true, audible = true, emergencyUiVisible = ecran.overlayWouldCoverEmergencyUi)
                assertEquals("son=$son ne doit pas afficher de bandeau sur SOS/112", cache, res.channel)
            }
        }
    }

    @Test
    fun enPetitToujoursUnBandeauQuandLeTelephoneEstLibre() {
        // 27/12/2026 — « le message en petit ne passe pas » : sans bandeau, le parent le croyait perdu.
        // Téléphone libre : jamais le canal caché, quels que soient le son choisi et les limites du son.
        for (son in listOf(true, false, null)) for (peutSonner in listOf(true, false)) for (audible in listOf(true, false)) {
            val canal = AttentionPolicy.small(son, mustDefer = false, canChime = peutSonner, audible = audible).channel
            assertTrue("son=$son, peutSonner=$peutSonner, audible=$audible : $canal", canal != cache)
        }
    }

    @Test
    fun leSonCourtReleveLeVolumeDAlarmeLeTempsDuSonSeulement() {
        // 27/12/2026 — « avec son » arrivait sans son : volume d'alarme presque nul sur le téléphone.
        assertEquals("muet : relevé à 60 % du maximum", 9, AttentionPolicy.chimeVolume(0, 15))
        assertEquals(9, AttentionPolicy.chimeVolume(8, 15))
        assertNull("déjà assez fort : rien n'est changé", AttentionPolicy.chimeVolume(9, 15))
        assertNull(AttentionPolicy.chimeVolume(15, 15))
        assertEquals("petite échelle : arrondi au-dessus", 5, AttentionPolicy.chimeVolume(1, 7))
        assertNull("volume illisible", AttentionPolicy.chimeVolume(0, 0))
        // Après le son : le volume d'avant est remis, sauf si quelqu'un l'a changé entre-temps.
        assertTrue(AttentionPolicy.chimeVolumeRestore(saved = 2, raised = 9, current = 9))
        assertFalse("l'enfant a baissé le son pendant le bip", AttentionPolicy.chimeVolumeRestore(saved = 2, raised = 9, current = 4))
        assertFalse("une sonnerie a pris le volume", AttentionPolicy.chimeVolumeRestore(saved = 2, raised = 9, current = 15))
        assertTrue("le bip de secours reste court", AttentionPolicy.CHIME_BEEP_MS in 200..2_000)
    }

    @Test
    fun unSeulSonToutesLesQuinzeSecondesPourLesDeuxTailles() {
        val compteur = AttentionPolicy.ChimeCounter()
        fun peutSonner(id: String, t: Long) = AttentionPolicy.chimeSpaced(compteur.lastFor(id), t)
        assertTrue("jamais sonné", peutSonner("petit-1", 1_000L))
        compteur.take("petit-1", 1_000L)
        assertFalse("en grand, cinq secondes après un message en petit", peutSonner("grand-1", 6_000L))
        assertTrue("le message qui a pris le son n'est pas bloqué par lui-même", peutSonner("petit-1", 1_500L))
        val apres = 1_000L + AttentionPolicy.CHIME_MIN_INTERVAL_MS
        assertFalse(peutSonner("grand-1", apres - 1))
        assertTrue("15 secondes après", peutSonner("grand-1", apres))
        compteur.take("grand-1", apres)
        assertFalse("en petit, juste après un message en grand", peutSonner("petit-2", apres + 1_000L))
    }

    @Test
    fun leMessageEnAttenteGardeLeChoixDuSon() {
        val now = 1_000_000_000L
        var json: String? = null
        for ((id, son) in listOf("avec" to true, "sans" to false, "rien-dit" to null)) {
            json = AttentionPolicy.enqueue(json, AttentionPolicy.Pending(id, "Message $id", now, son), now)
        }
        // Relu (redémarrage), puis réécrit au retrait d'un autre message : le choix reste.
        assertEquals(listOf(true, false, null), AttentionPolicy.queue(json, now).map { it.sound })
        assertEquals(listOf(false, null), AttentionPolicy.queue(AttentionPolicy.dequeue(json, "avec", now), now).map { it.sound })
        // File écrite par la version d'avant : aucun champ, donc comme avant.
        assertNull(AttentionPolicy.queue("""[{"id":"m1","text":"Bonjour","at":$now}]""", now).single().sound)
    }

    @Test
    fun lesSuffixesDuSonSontAcceptesParLeServeurEtNeDisentPasPourquoi() {
        val succes = listOf(AttentionPolicy.MESSAGE_FULLSCREEN, AttentionPolicy.MESSAGE_WAITING, AttentionPolicy.MESSAGE_PRIORITY_NOTIFICATION,
            AttentionPolicy.MESSAGE_NOTIFICATION_FALLBACK, CommandPolicy.MESSAGE_SHOWN)
        assertEquals(listOf("_sound_on", "_sound_off", "_sound_limited"), AttentionPolicy.Sound.entries.map { it.suffix })
        for (code in succes) for (son in AttentionPolicy.Sound.entries) {
            val complet = AttentionPolicy.withSound(code, son)
            assertTrue(complet, Regex("^[a-z][a-z0-9_]{0,63}$").matches(complet))
            assertFalse("$complet : la liste commune garde les codes sans le son", complet in AttentionPolicy.RESULT_CODES)
        }
        // Un appel, une urgence, une sonnerie, « Ne pas déranger » : même code, sans la raison.
        assertEquals(1, setOf(enPetit(true, occupe = true).second, enPetit(true, peutSonner = false).second, enPetit(true, audible = false).second).size)
    }

    // --- File des messages ----------------------------------------------------------

    @Test fun queueKeepsOldestFirstWithoutDuplicatesAndBounded() {
        var json: String? = null
        val now = 1_000_000_000L
        for (i in 1..7) json = AttentionPolicy.enqueue(json, AttentionPolicy.Pending("m$i", "Message $i", now + i), now + 10)
        json = AttentionPolicy.enqueue(json, AttentionPolicy.Pending("m7", "doublon", now + 7), now + 10)
        val q = AttentionPolicy.queue(json, now + 10)
        assertEquals(listOf("m3", "m4", "m5", "m6", "m7"), q.map { it.id })
        assertEquals("Message 3", q.first().text)
        val after = AttentionPolicy.queue(AttentionPolicy.dequeue(json, "m3", now + 10), now + 10)
        assertEquals("m4", after.first().id)
        // Plus de 24 h : oublié.
        assertTrue(AttentionPolicy.queue(json, now + AttentionPolicy.QUEUE_MAX_AGE_MS + 100).isEmpty())
        assertTrue(AttentionPolicy.queue("pas du json", now).isEmpty())
    }

    // --- Accusés -----------------------------------------------------------------------

    @Test fun readReceiptKeepsTheTimeOfTheGesture() {
        val r = AttentionPolicy.Receipt("c1", AttentionPolicy.EVENT_READ, null, atElapsed = 50_000L, boot = 3, atWall = 9_000_000L)
        var json = AttentionPolicy.outboxAdd(null, r)
        // Second appui (ou rejeu) : le premier geste compte.
        json = AttentionPolicy.outboxAdd(json, r.copy(atElapsed = 90_000L))
        val list = AttentionPolicy.outbox(json)
        assertEquals(1, list.size)
        assertEquals(50_000L, list.single().atElapsed)
        // Âge mesuré en temps écoulé (insensible à l'heure du téléphone) …
        assertEquals(30_000L, AttentionPolicy.ageMs(list.single(), nowElapsed = 80_000L, currentBoot = 3, nowWall = 1L))
        // … et, après un redémarrage, sur l'heure murale (jamais négatif).
        assertEquals(60_000L, AttentionPolicy.ageMs(list.single(), nowElapsed = 1_000L, currentBoot = 4, nowWall = 9_060_000L))
        assertEquals(0L, AttentionPolicy.ageMs(list.single(), nowElapsed = 1_000L, currentBoot = 4, nowWall = 1L))
        assertTrue(AttentionPolicy.outbox(AttentionPolicy.outboxRemove(json, r)).isEmpty())
    }

    @Test fun receiptDeliveryActions() {
        assertEquals(AttentionPolicy.ReceiptAction.SENT, AttentionPolicy.receiptAction(null, 0L))
        // Message pas encore « affiché » pour le serveur (compte rendu en route) : on garde.
        assertEquals(AttentionPolicy.ReceiptAction.KEEP, AttentionPolicy.receiptAction("http_400:55000", 1_000L))
        assertEquals(AttentionPolicy.ReceiptAction.KEEP, AttentionPolicy.receiptAction("http_0", 1_000L))
        assertEquals(AttentionPolicy.ReceiptAction.KEEP, AttentionPolicy.receiptAction("http_503", 1_000L))
        assertEquals(AttentionPolicy.ReceiptAction.KEEP, AttentionPolicy.receiptAction("http_401", 1_000L))
        // Pas notre commande / appareil retiré / RPC absente : refus définitif.
        assertEquals(AttentionPolicy.ReceiptAction.DROP, AttentionPolicy.receiptAction("http_403:42501", 1_000L))
        assertEquals(AttentionPolicy.ReceiptAction.DROP, AttentionPolicy.receiptAction("http_400:22023", 1_000L))
        assertEquals(AttentionPolicy.ReceiptAction.DROP, AttentionPolicy.receiptAction("http_404", 1_000L))
        // Trop vieux : abandonné.
        assertEquals(AttentionPolicy.ReceiptAction.DROP, AttentionPolicy.receiptAction("http_0", AttentionPolicy.OUTBOX_MAX_AGE_MS + 1))
    }

    @Test fun keyCodesMatchAndroid() {
        assertEquals(KeyEvent.KEYCODE_VOLUME_UP, AttentionPolicy.KEYCODE_VOLUME_UP)
        assertEquals(KeyEvent.KEYCODE_VOLUME_DOWN, AttentionPolicy.KEYCODE_VOLUME_DOWN)
        assertEquals(KeyEvent.KEYCODE_POWER, AttentionPolicy.KEYCODE_POWER)
        assertEquals(KeyEvent.KEYCODE_VOLUME_MUTE, AttentionPolicy.KEYCODE_VOLUME_MUTE)
        assertEquals(AudioManager.STREAM_ALARM, AttentionPolicy.STREAM_ALARM)
    }

    // --- Revue finale : 112 de la sonnerie et retenue armée par le composeur -------------

    @Test
    fun le112CoupeLaSonnerieAvantDOuvrirLeComposeur() {
        val plan = AttentionPolicy.emergencyPlan(ringing = true)
        val stop = plan.indexOf(AttentionPolicy.EmergencyStep.STOP_RING)
        val dial = plan.indexOf(AttentionPolicy.EmergencyStep.OPEN_DIALER)
        assertTrue("la sonnerie doit être coupée", stop >= 0)
        assertTrue("la sonnerie est coupée AVANT l'ouverture du composeur", stop < dial)
        assertTrue("retenue armée avant le composeur", plan.indexOf(AttentionPolicy.EmergencyStep.HOLD) < dial)
        assertTrue("écrans retirés avant le composeur", plan.indexOf(AttentionPolicy.EmergencyStep.HIDE_SCREENS) < dial)
        assertEquals(AttentionPolicy.EmergencyStep.OPEN_DIALER, plan.last())
        assertEquals("rapporté au parent : arrêtée par l'enfant", "child_button", AttentionPolicy.EMERGENCY_RING_STOP.wire)
        assertFalse("sans sonnerie, rien à couper", AttentionPolicy.EmergencyStep.STOP_RING in AttentionPolicy.emergencyPlan(ringing = false))
        assertEquals(AttentionPolicy.EmergencyStep.OPEN_DIALER, AttentionPolicy.emergencyPlan(ringing = false).last())
        // LOT 36 : le son court d'un message (flux des alarmes) se tait lui aussi avant le composeur.
        assertEquals(AttentionPolicy.EmergencyStep.STOP_CHIME, AttentionPolicy.emergencyPlan(ringing = false, chiming = true).first())
    }

    @Test
    fun laRetenueTientDeuxMinutesMemeSansVoirLeComposeur() {
        // 112 touché dans l'appli, accès aux données d'usage refusé : rien n'est vu au premier plan.
        val retenue = AttentionPolicy.EmergencyHold()
        assertFalse(retenue.active(1_000))
        retenue.press(1_000)
        retenue.see(emergencyInFront = false, inCall = false, nowElapsed = 2_000)
        assertTrue(retenue.active(1_000 + AttentionPolicy.EMERGENCY_HOLD_MS - 1))
        assertFalse(retenue.active(1_000 + AttentionPolicy.EMERGENCY_HOLD_MS))
        // Un appel la prolonge : 2 minutes encore après sa fin.
        retenue.see(emergencyInFront = false, inCall = true, nowElapsed = 90_000)
        assertTrue(retenue.active(90_000 + AttentionPolicy.EMERGENCY_HOLD_MS - 1))
        retenue.clear()
        assertFalse(retenue.active(90_000))
    }

    @Test
    fun leComposeurAuPremierPlanArmeLaRetenueSansLeBouton() {
        val vide = AttentionPolicy.HoldMarks(null, null)
        // Composeur vu à t = 10 s, sans appui sur le bouton du lot.
        val armee = AttentionPolicy.holdMarks(vide, emergencyInFront = true, inCall = false, nowElapsed = 10_000)
        assertEquals(10_000L, armee.pressedElapsed)
        assertTrue(AttentionPolicy.emergencyHold(armee.pressedElapsed, armee.lastSeenElapsed, 10_000))
        // Encore vu à t = 70 s : la retenue court 2 minutes à partir de là.
        val encore = AttentionPolicy.holdMarks(armee, emergencyInFront = true, inCall = false, nowElapsed = 70_000)
        assertEquals("l'instant d'armement ne bouge pas", 10_000L, encore.pressedElapsed)
        val quitte = AttentionPolicy.holdMarks(encore, emergencyInFront = false, inCall = false, nowElapsed = 75_000)
        assertEquals(encore, quitte)
        assertTrue(AttentionPolicy.emergencyHold(quitte.pressedElapsed, quitte.lastSeenElapsed, 70_000 + AttentionPolicy.EMERGENCY_HOLD_MS - 1))
        assertFalse(AttentionPolicy.emergencyHold(quitte.pressedElapsed, quitte.lastSeenElapsed, 70_000 + AttentionPolicy.EMERGENCY_HOLD_MS))
    }

    @Test
    fun unAppelNeProlongeQueLaRetenueDejaArmee() {
        val vide = AttentionPolicy.HoldMarks(null, null)
        assertEquals("un appel seul n'arme pas la retenue (le report pendant l'appel suffit)", vide,
            AttentionPolicy.holdMarks(vide, emergencyInFront = false, inCall = true, nowElapsed = 5_000))
        val armee = AttentionPolicy.HoldMarks(1_000, null)
        assertEquals(AttentionPolicy.HoldMarks(1_000, 90_000),
            AttentionPolicy.holdMarks(armee, emergencyInFront = false, inCall = true, nowElapsed = 90_000))
    }

    @Test
    fun repliEnNotificationSimpleACodePropre() {
        assertTrue(AttentionPolicy.MESSAGE_NOTIFICATION_FALLBACK in AttentionPolicy.RESULT_CODES)
    }

    @Test
    fun laSonnerieCedeAuComposeurEtALaRetenue() {
        assertTrue("composeur / écran d'appel au premier plan", AttentionPolicy.ringMustYield(emergencyInFront = true, emergencyHold = false))
        assertTrue("retenue de 2 minutes après le 112", AttentionPolicy.ringMustYield(emergencyInFront = false, emergencyHold = true))
        assertFalse(AttentionPolicy.ringMustYield(emergencyInFront = false, emergencyHold = false))
        // Scénario de la relecture : 112 touché pendant la sonnerie, le parent relance
        // « Faire sonner » 30 s plus tard → refus, avec le code NEUTRE de l'appel en cours.
        val marks = AttentionPolicy.HoldMarks(pressedElapsed = 0L, lastSeenElapsed = null)
        val hold = AttentionPolicy.emergencyHold(marks.pressedElapsed, marks.lastSeenElapsed, 30_000L)
        val busy = AttentionPolicy.ringMustYield(emergencyInFront = false, emergencyHold = hold)
        assertEquals("ring_in_call", RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_ALL, null, emergencyBusy = busy))
        // Retenue écoulée, composeur fermé : la sonnerie est de nouveau permise.
        val later = AttentionPolicy.emergencyHold(marks.pressedElapsed, marks.lastSeenElapsed, AttentionPolicy.EMERGENCY_HOLD_MS)
        assertNull(RingPolicy.refusal(RingPolicy.MODE_NORMAL, true, RingPolicy.FILTER_ALL, null,
            emergencyBusy = AttentionPolicy.ringMustYield(false, later)))
    }

    @Test
    fun aucuneRaisonDeFinNeNommeUnAppel() {
        assertFalse(AttentionPolicy.RingStop.values().any { it.wire == "call" })
        assertFalse(AttentionPolicy.RESULT_CODES.any { "call" in it })
    }
}
