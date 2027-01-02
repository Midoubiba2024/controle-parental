package fr.controleparental.child.enforce

import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.UserManager
import fr.controleparental.child.data.AppMeta
import fr.controleparental.child.data.ClockRebase
import fr.controleparental.child.location.SosExtras
import fr.controleparental.child.ui.model.Conversation
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Contrôle renforcé (Device Owner) + correctifs Lot B7 (§4.2 minuit, messageries, émojis).
 */
class ReinforcedPolicyTest {

    @Test
    fun `restrictions système renforcées par niveau d'API`() {
        val api26 = ReinforcedPolicy.systemLockRestrictions(Build.VERSION_CODES.O)
        assertTrue(UserManager.DISALLOW_CONFIG_DATE_TIME in api26)
        assertTrue(UserManager.DISALLOW_MODIFY_ACCOUNTS in api26)
        assertFalse(UserManager.DISALLOW_SAFE_BOOT in api26)
        assertFalse(UserManager.DISALLOW_FACTORY_RESET in api26)
        assertTrue(UserManager.DISALLOW_ADD_USER in api26)
        assertTrue(UserManager.DISALLOW_CONFIG_VPN in api26)
        assertFalse(UserManager.DISALLOW_DEBUGGING_FEATURES in api26)
        assertFalse(UserManager.DISALLOW_CONFIG_PRIVATE_DNS in api26)

        val api28 = ReinforcedPolicy.systemLockRestrictions(Build.VERSION_CODES.P)
        assertTrue(UserManager.DISALLOW_DEBUGGING_FEATURES in api28)
        assertFalse(UserManager.DISALLOW_CONFIG_PRIVATE_DNS in api28)

        val api29 = ReinforcedPolicy.systemLockRestrictions(Build.VERSION_CODES.Q)
        assertTrue(UserManager.DISALLOW_DEBUGGING_FEATURES in api29)
        assertTrue(UserManager.DISALLOW_CONFIG_PRIVATE_DNS in api29)
    }

    @Test
    fun `seule la variante d'essai garde adb, l'APK livré verrouille les options développeur`() {
        for (sdk in listOf(28, 34, 35, 36)) {
            val livre = ReinforcedPolicy.systemLockRestrictions(sdk, "release")
            assertTrue(UserManager.DISALLOW_DEBUGGING_FEATURES in livre)
            assertTrue(livre == ReinforcedPolicy.systemLockRestrictions(sdk, "debug"))
            // Un seul écart, et rien d'autre : tout le reste est éprouvé tel quel par S18.
            assertTrue(livre - UserManager.DISALLOW_DEBUGGING_FEATURES == ReinforcedPolicy.systemLockRestrictions(sdk, "e2e"))
        }
    }

    @Test
    fun `aucune restriction n'entrave jamais le 112 ni le réseau`() {
        assertTrue(UserManager.DISALLOW_SAFE_BOOT in ReinforcedPolicy.FORBIDDEN_RESTRICTIONS)
        assertTrue(UserManager.DISALLOW_FACTORY_RESET in ReinforcedPolicy.FORBIDDEN_RESTRICTIONS)
        for (sdk in listOf(26, 28, 29, 34, 35, 36)) {
            val applied = ReinforcedPolicy.systemLockRestrictions(sdk).toSet()
            val overlap = applied.intersect(ReinforcedPolicy.FORBIDDEN_RESTRICTIONS)
            assertTrue("API $sdk : restriction interdite $overlap", overlap.isEmpty())
        }
    }

    @Test
    fun `désinstallation protégée seulement si appairé et propriétaire`() {
        assertTrue(ReinforcedPolicy.shouldBlockUninstall(enrolled = true, isDeviceOwner = true))
        assertFalse(ReinforcedPolicy.shouldBlockUninstall(enrolled = false, isDeviceOwner = true))
        assertFalse(ReinforcedPolicy.shouldBlockUninstall(enrolled = true, isDeviceOwner = false))
        assertFalse(ReinforcedPolicy.shouldBlockUninstall(enrolled = false, isDeviceOwner = false))
    }

    @Test
    fun `le désenrôlement lève la protection anti-désinstallation avant de rendre le statut`() {
        val src = File("src/main/java/fr/controleparental/child/service/Unenrollment.kt").readText()
        val releaseBody = src.substringAfter("suspend fun release(").substringBefore("fun messageRes(")
        val restrictionsBody = src.substringAfter("private fun releaseDeviceOwnerRestrictions(")
        val callRestrictions = releaseBody.indexOf("releaseDeviceOwnerRestrictions(context)")
        val callRelinquish = releaseBody.indexOf("relinquishDeviceControl()")
        assertTrue("releaseDeviceOwnerRestrictions doit lever les protections de base", "releaseBaseProtections()" in restrictionsBody)
        assertTrue("release() doit appeler releaseDeviceOwnerRestrictions avant relinquishDeviceControl()", callRestrictions in 0 until callRelinquish)
        assertTrue("le démontage ne doit se clore que sur l'état réel", "if (teardownCompleted) store.finishTeardown()" in releaseBody)
    }

    @Test
    fun `la protection contre l'arrêt forcé ne concerne que notre paquet`() {
        assertEquals(listOf("fr.coconfamilial.enfant"), ReinforcedPolicy.userControlPackages("fr.coconfamilial.enfant", true))
        assertTrue(ReinforcedPolicy.userControlPackages("fr.coconfamilial.enfant", false).isEmpty())
    }

    @Test
    fun `messageries classées en messaging avant CATEGORY_SOCIAL`() {
        for (pkg in listOf(
            "com.google.android.apps.messaging",
            "com.samsung.android.messaging",
            "com.whatsapp",
            "org.telegram.messenger",
            "org.thoughtcrime.securesms",
            "com.facebook.orca",
            "com.viber.voip",
            "com.skype.raider",
        )) {
            assertEquals("$pkg doit être messaging", "messaging", AppMeta.categoryFor(pkg, ApplicationInfo.CATEGORY_SOCIAL))
        }
        assertEquals("social", AppMeta.categoryFor("com.zhiliaoapp.musically", ApplicationInfo.CATEGORY_SOCIAL))
        assertEquals("video", AppMeta.categoryFor("com.google.android.youtube", ApplicationInfo.CATEGORY_VIDEO))
    }

    @Test
    fun `troncature sans jamais couper un émoji en deux`() {
        val emoji = "\uD83D\uDE0A" // 😊 (2 unités UTF-16)
        assertEquals("ab", Conversation.safeTake("ab$emoji", 3))
        assertEquals("ab$emoji", Conversation.safeTake("ab$emoji", 4))
        assertEquals("a", Conversation.safeTake("a", 5))
        val long201 = "a".repeat(199) + emoji
        assertEquals(199, SosExtras.limitInput(long201).length)
    }

    @Test
    fun `minuit - une avance d'horloge après minuit ne recompte pas la veille`() {
        val midnight = 1_767_052_800_000L // 00:00:00
        val dayEnd = midnight + 86_400_000L
        val shift = 30 * 60_000L // +30 min
        // Appairage la veille à 23:00 (elapsed 1000)
        val s0 = ClockRebase.atEnrollment(midnight - 3_600_000L, 1_000L, boot = 1, process = "p1")
        // Avance de +30 min à 00:05 → l'heure murale passe à 00:35 (elapsed +65 min)
        val s1 = ClockRebase.observe(s0, midnight + 35 * 60_000L, 1_000L + 65 * 60_000L, boot = 1, process = "p1").state
        assertEquals(midnight + shift, ClockRebase.dayWindow(midnight, dayEnd, dayEnd, s1).first)
        // Android re-date TOUT l'historique : la veille occupe le même créneau décalé de 30 min.
        // Elle garde donc son total, sans reprendre la fin de l'avant-veille.
        val yesterday = ClockRebase.dayWindow(midnight - 86_400_000L, midnight, dayEnd, s1)
        assertEquals(midnight - 86_400_000L + shift, yesterday.first)
        assertEquals(midnight + shift, yesterday.last + 1)
        // Heure remise ensuite (-30 min) → décalage net nul, aucun retrait inutile
        val s2 = ClockRebase.observe(s1, midnight + 15 * 60_000L, 1_000L + 75 * 60_000L, boot = 1, process = "p1").state
        assertEquals(midnight, ClockRebase.dayWindow(midnight, dayEnd, dayEnd, s2).first)
        assertEquals(
            midnight - 86_400_000L until midnight,
            ClockRebase.dayWindow(midnight - 86_400_000L, midnight, dayEnd, s2),
        )
    }
}
