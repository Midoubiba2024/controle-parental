package fr.controleparental.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Une notification qui doit ALERTER porte son propre groupe ([NotificationGroups]).
 *
 * Android 16 regroupe d'office, dès la deuxième et avant de les afficher, les notifications
 * d'une appli qui n'ont pas de groupe, et les rend silencieuses : ni son, ni vibration, ni
 * bandeau, ni écran en grand. Ce test relève dans les sources chaque notification d'un canal
 * d'importance normale ou haute. La preuve sur Android 16 est le scénario S23 du téléphone
 * virtuel (message en grand et sonnerie par-dessus l'écran verrouillé).
 */
class NotificationGroupsTest {

    private data class Site(val file: String, val channel: String, val alerts: Boolean, val grouped: Boolean)

    private fun sourceRoot(): File =
        listOf("src/main/java", "app/src/main/java").map { File(it, "fr/controleparental/child") }
            .firstOrNull { it.isDirectory }
            ?: error("sources introuvables depuis ${File(".").absolutePath} : le test ne doit pas passer à vide")

    private val comments = Regex("""/\*[\s\S]*?\*/|(?m)//.*$""")
    private val channelRe = Regex("""\bNotificationChannel\(\s*(\w+)\s*,[\s\S]*?\bIMPORTANCE_(\w+)""")
    private val builderRe = Regex("""\bNotification(?:Compat)?\.Builder\(\s*[\w.]+\s*,\s*([\w.]+)\s*\)""")
    private val quiet = setOf("NONE", "MIN", "LOW")

    private fun sites(): List<Site> = sourceRoot().let { root ->
        root.walkTopDown().filter { it.isFile && it.extension == "kt" }.flatMap { f ->
            val src = f.readText().replace(comments, "")
            val importances = channelRe.findAll(src).associate { it.groupValues[1] to it.groupValues[2] }
            builderRe.findAll(src).mapNotNull { m ->
                val end = src.indexOf(".build()", m.range.last)
                check(end > 0) { "${f.name} : notification sans build() — revoir le test" }
                // Version publique d'une autre notification : jamais envoyée seule.
                val name = Regex("""val (\w+) = $""").find(src.substring(0, m.range.first))?.groupValues?.get(1)
                if (name != null && "setPublicVersion($name)" in src) return@mapNotNull null
                val channel = m.groupValues[1]
                // Canal inconnu ici : on le suppose sonore, il lui faut un groupe.
                Site(f.relativeTo(root).invariantSeparatorsPath, channel, importances[channel] !in quiet,
                    ".setGroup(" in src.substring(m.range.last, end))
            }
        }.toList()
    }

    @Test fun everyAlertingNotificationHasItsOwnGroup() {
        val missing = sites().filter { it.alerts && !it.grouped }.map { "${it.file} (${it.channel})" }
        assertEquals("notifications qu'Android 16 rendrait silencieuses : ajouter .setGroup(NotificationGroups.alert(…))",
            emptyList<String>(), missing)
    }

    @Test fun eachNotificationHasADifferentGroup() {
        val groups = listOf(NotificationIds.RING, NotificationIds.PARENT_MESSAGE_IMPORTANT, NotificationIds.SOS_FOLLOW)
            .map { NotificationGroups.alert(it) }
        assertEquals(groups.size, groups.toSet().size)
        assertTrue("groupe vide", groups.none { it.isBlank() })
    }

    /**
     * « Arrêter la sonnerie » reste visible dans le volet d'Android 16 : la sonnerie publie le résumé
     * de son groupe, muet, et le retire avec elle (un résumé oublié resterait seul à l'écran).
     * Preuve sur le téléphone virtuel : S06.9.
     */
    @Test fun ringKeepsItsButtonInTheShade() {
        val src = File(sourceRoot(), "enforce/RingController.kt").readText().replace(comments, "")
        fun count(call: String) = Regex.escape(call).toRegex().findAll(src).count()
        assertEquals("résumé publié", 1, count("nm.notify(NotificationGroups.SUMMARY_TAG, NOTIF_ID, "))
        assertEquals("résumé muet", 1, count(".setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)"))
        assertEquals("résumé retiré partout où l'alerte l'est", count(".cancel(NOTIF_ID)"), count(".cancel(NotificationGroups.SUMMARY_TAG, NOTIF_ID)"))
        assertEquals("Android 14 et 15 n'en ont pas besoin", listOf(false, false, true, true), listOf(34, 35, 36, 37).map(NotificationGroups::summaryNeeded))
    }

    /** Deux messages en attente : le groupe a NOTRE résumé, muet, qui ouvre « Messages » (téléphone virtuel : S35.1). */
    @Test fun messageGroupOpensTheMessages() {
        val src = File(sourceRoot(), "enforce/CommandExecutor.kt").readText().replace(comments, "")
        fun has(call: String) = assertTrue("$call absent", call in src)
        has("nm.notify(NotificationGroups.SUMMARY_TAG, CMD_MSG_NOTIF_ID, ")
        has("parentMessage().setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)")
        assertTrue("le résumé ouvre « Messages »", "setContentIntent(MainActivity.openMessages(context))" in src.substringAfter("fun parentMessage()").substringBefore("nm.notify("))
    }

    @Test fun scanIsNotVacuous() {
        val sites = sites()
        for (expected in listOf(
            "attention/AttentionCoordinator.kt", "compliance/CallConsentNotice.kt",
            "enforce/CommandExecutor.kt", "enforce/LocateNotice.kt",
            "enforce/PauseScreenController.kt", "enforce/RingController.kt", "filter/FilterNotifications.kt",
            "location/LocationCoordinator.kt", "location/SosNotifier.kt", "service/AdminReceiver.kt",
            "service/SupervisionWatchdog.kt", "service/Unenrollment.kt", "update/AppUpdater.kt",
        )) assertTrue("$expected : aucune notification sonore relevée parmi $sites", sites.any { it.file == expected && it.alerts })
        // La notification permanente est discrète : le relevé sait faire la différence.
        assertTrue("$sites", sites.any { it.file == "service/SupervisionService.kt" && !it.alerts })
    }
}
