package fr.controleparental.child.enforce

import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 21 — « Tes parents ont demandé où tu es » à chaque commande `locate` exécutée. */
class LocateNoticeTest {

    @Test fun texteSelonLeCompteRendu() {
        assertEquals(R.string.locate_notice_sent, LocateNotice.detailRes(CommandPolicy.POSITION_SENT))
        assertEquals(R.string.locate_notice_sharing_off, LocateNotice.detailRes(CommandPolicy.LOCATION_SHARING_OFF))
        assertEquals(R.string.locate_notice_not_sent, LocateNotice.detailRes(CommandPolicy.LOCATION_PERMISSION_DENIED))
    }

    private fun source(relative: String): String =
        listOf("src/main/java", "app/src/main/java").map { File(it, "fr/controleparental/child/$relative") }
            .firstOrNull { it.isFile }?.readText() ?: error("$relative introuvable depuis ${File(".").absolutePath}")

    @Test fun chaqueLocateExecuteEstNotifie() {
        // La branche « locate » de CommandExecutor affiche la notification pour TOUT compte
        // rendu définitif (position envoyée ou non), jamais pour un état transitoire (null).
        val exec = source("enforce/CommandExecutor.kt")
        val branch = exec.substringAfter("\"locate\" ->").substringBefore("else ->")
        assertTrue("LocateNotice absent de la branche locate", "LocateNotice.show(" in branch)
        assertTrue(branch.contains("?.also"))
        // Canal dédié, petite icône imposée, identifiant du registre.
        val notice = source("enforce/LocateNotice.kt")
        assertTrue("R.drawable.ic_notification" in notice)
        assertTrue("NotificationIds.LOCATE_REQUESTED" in notice)
        assertTrue(NotificationIds.LOCATE_REQUESTED in 2000..2999)
    }
}
