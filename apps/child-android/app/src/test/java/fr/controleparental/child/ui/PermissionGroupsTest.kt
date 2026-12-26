package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.ui.model.PermissionGroups
import fr.controleparental.child.ui.model.PermissionKind
import fr.controleparental.child.ui.model.PermissionUi
import fr.controleparental.child.ui.model.RestrictedSettings
import fr.controleparental.child.ui.model.UiText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 16 — Autorisations regroupées dans « Réglages », et #36 : la carte « Un réglage est
 * grisé ? » (bouton « Ouvrir les infos de l'application ») n'apparaît que si elle sert.
 */
class PermissionGroupsTest {

    private fun perm(kind: PermissionKind, granted: Boolean, required: Boolean = true) = PermissionUi(
        kind = kind, granted = granted, required = required,
        title = UiText.Raw(kind.name), explanation = UiText.Raw("explication"), actionLabel = UiText.Raw("action"),
    )

    private val tout = listOf(
        perm(PermissionKind.USAGE, true), perm(PermissionKind.OVERLAY, true), perm(PermissionKind.DEVICE_ADMIN, true),
        perm(PermissionKind.BATTERY, true), perm(PermissionKind.INSTALL_UPDATES, true),
        perm(PermissionKind.LOCATION, true), perm(PermissionKind.FILTER, true),
        perm(PermissionKind.BACKGROUND_LOCATION, true, required = false),
    )

    @Test fun toutAccordeUneSeuleCarteVerte() {
        val g = PermissionGroups.of(tout)
        assertTrue("tout le nécessaire est accordé : carte « Tout fonctionne »", g.allRequiredGranted)
        assertEquals("le compte annoncé ne porte que sur le nécessaire", 7, g.requiredCount)
        assertTrue(g.toFix.isEmpty())
        assertTrue(g.optionalMissing.isEmpty())
        assertEquals("rien n'est caché : tout reste consultable dans le détail", tout.size, g.granted.size)
    }

    @Test fun uneAutorisationManquanteSeuleACorriger() {
        val items = tout.map { if (it.kind == PermissionKind.OVERLAY) it.copy(granted = false) else it }
        val g = PermissionGroups.of(items)
        assertFalse(g.allRequiredGranted)
        assertEquals(listOf(PermissionKind.OVERLAY), g.toFix.map { it.kind })
        assertEquals("les autres restent consultables", tout.size - 1, g.granted.size)
    }

    @Test fun facultativeRefuseeNEmpechePasToutFonctionne() {
        val items = tout.map { if (it.kind == PermissionKind.BACKGROUND_LOCATION) it.copy(granted = false) else it } +
            perm(PermissionKind.CALL_LOG, false, required = false)
        val g = PermissionGroups.of(items)
        assertTrue("l'enfant peut refuser une autorisation facultative", g.allRequiredGranted)
        assertTrue(g.toFix.isEmpty())
        assertEquals(setOf(PermissionKind.BACKGROUND_LOCATION, PermissionKind.CALL_LOG), g.optionalMissing.map { it.kind }.toSet())
    }

    @Test fun ordreDesCartesACorrigerConserve() {
        val items = tout.map { if (it.kind == PermissionKind.USAGE || it.kind == PermissionKind.BATTERY) it.copy(granted = false) else it }
        assertEquals(listOf(PermissionKind.USAGE, PermissionKind.BATTERY), PermissionGroups.of(items).toFix.map { it.kind })
    }

    // --- LOT 37 — « Installer des applis inconnues » --------------------------------------

    @Test fun sansLAutorisationDInstallerLesMisesAJourResteACorriger() {
        val items = tout.map { if (it.kind == PermissionKind.INSTALL_UPDATES) it.copy(granted = false) else it }
        val g = PermissionGroups.of(items)
        assertFalse("jamais « Tout fonctionne » : l'appli ne se mettrait plus à jour", g.allRequiredGranted)
        assertEquals(listOf(PermissionKind.INSTALL_UPDATES), g.toFix.map { it.kind })
    }

    /** Ce que l'écran réel (MyDataScreen) fait de cette autorisation : place, état relu, réglage ouvert. */
    @Test fun carteDesMisesAJourPresenteDansReglages() {
        val ecran = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/ui/MyDataScreen.kt")
        val liste = ecran.substringAfter("val permissions = buildList {").substringBefore("val sosViewNow")
        val ordre = Regex("PermissionKind\\.([A-Z_]+), (\\w+)[^,]*, required = (true|false)").findAll(liste).map { it.destructured.toList() }.toList()
        val place = ordre.indexOfFirst { it[0] == "INSTALL_UPDATES" }
        assertEquals("juste après la batterie : $ordre", "BATTERY", ordre.getOrNull(place - 1)?.get(0))
        assertEquals("nécessaire, état lu sur le téléphone", listOf("INSTALL_UPDATES", "installUpdatesGranted", "true"), ordre[place])
        // Plusieurs lectures suivent le retour à l'écran : l'une d'elles doit être celle-ci.
        val retours = ecran.split("LaunchedEffect(resumeTick) {").drop(1).map { it.substringBefore("\n    }") }
        assertTrue("état relu à chaque retour à l'écran", retours.any { "installUpdatesGranted = AppUpdater.canInstall(context)" in it })
        val action = ecran.substringAfter("PermissionKind.INSTALL_UPDATES -> {").substringBefore("PermissionKind.LOCATION ->")
        assertTrue("le bouton ouvre le réglage d'Android, pour cette appli : $action",
            "Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES" in action && "\"package:\" + context.packageName" in action)
        val textes = RepoFiles.androidStrings()
        assertTrue("l'explication nomme l'interrupteur d'Android", "« Autoriser cette source »" in textes.getValue("permission_updates_explanation"))
    }

    // --- #36 ---------------------------------------------------------------------------

    private fun restreint(
        fichier: Boolean = true, usage: Boolean = true, superposition: Boolean = true, admin: Boolean = true,
        notifNecessaire: Boolean = false, notif: Boolean = false,
    ) = RestrictedSettings.shouldShow(fichier, usage, superposition, admin, notifNecessaire, notif)

    @Test fun carteGriseeAbsenteQuandToutEstAccorde() {
        assertFalse("installée depuis un fichier, tout accordé : plus de raccourci vers les infos", restreint())
    }

    @Test fun carteGriseePresenteTantQuUneAutorisationRestreinteManque() {
        assertTrue(restreint(usage = false))
        assertTrue(restreint(superposition = false))
        assertTrue(restreint(admin = false))
    }

    @Test fun carteGriseeJamaisHorsInstallationDepuisUnFichier() {
        assertFalse(restreint(fichier = false, usage = false, superposition = false, admin = false, notifNecessaire = true))
    }

    @Test fun accesAuxNotificationsSeulementSiAnalyseActivee() {
        assertFalse("analyse non activée : l'accès aux notifications ne compte pas", restreint(notifNecessaire = false, notif = false))
        assertTrue("analyse activée (préado / ado) et accès manquant", restreint(notifNecessaire = true, notif = false))
        assertFalse(restreint(notifNecessaire = true, notif = true))
    }

    @Test fun carteGriseeRevientSiUneAutorisationEstRetiree() {
        assertFalse(restreint())
        assertTrue("autorisation retirée ensuite : la carte revient", restreint(admin = false))
    }

    // --- LOT 24 — forme de l'aide « Un réglage est grisé ? » ---------------------------

    @Test fun tousNecessairesAccordesPasDeCarteOrangeSousToutFonctionne() {
        // Constat du 10/12/2026 : les 6 nécessaires accordées, une facultative restreinte
        // (administrateur de l'appareil) manquante → la carte orange restait affichée.
        val groups = PermissionGroups.of(tout)
        assertTrue(groups.allRequiredGranted)
        val montre = restreint(admin = false)
        assertEquals(RestrictedSettings.Display.LINK, RestrictedSettings.display(montre, groups.allRequiredGranted))
    }

    @Test fun carteOrangeSeulementSiUneAutorisationNecessaireManque() {
        val items = tout.map { if (it.kind == PermissionKind.USAGE) it.copy(granted = false) else it }
        val groups = PermissionGroups.of(items)
        assertEquals(RestrictedSettings.Display.CARD, RestrictedSettings.display(restreint(usage = false), groups.allRequiredGranted))
    }

    @Test fun rienQuandToutEstAccordeOuHorsFichier() {
        assertEquals(RestrictedSettings.Display.NONE, RestrictedSettings.display(restreint(), allRequiredGranted = true))
        assertEquals(RestrictedSettings.Display.NONE, RestrictedSettings.display(restreint(fichier = false, usage = false), allRequiredGranted = false))
    }
}
