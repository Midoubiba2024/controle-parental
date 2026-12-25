package fr.controleparental.child.update

import fr.controleparental.child.BuildConfig
import fr.controleparental.child.compliance.RepoFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 18 — Le délai aléatoire avant chaque installation (3 à 30 min, invariant b) est
 * celui des APK livrés : seule la variante d'essai « e2e » (téléphone virtuel) le
 * réduit. Ces tests tournent sur la variante debug, construite comme la release.
 */
class UpdateBuildConfigTest {
    @Test fun shippedBuildsWaitThreeToThirtyMinutesBeforeInstalling() {
        assertEquals(3 * 60_000L, BuildConfig.UPDATE_START_MIN_MS)
        assertEquals(27 * 60_000L, BuildConfig.UPDATE_START_JITTER_MS)
        assertEquals(UpdatePolicy.START_DELAY_MAX_MS, BuildConfig.UPDATE_START_MIN_MS + BuildConfig.UPDATE_START_JITTER_MS)
    }

    /**
     * LOT 37 — Android n'installe une mise à jour sans rien demander que si l'APK cible une API
     * assez récente, et relève ce seuil à chaque version : 33 sous Android 15, 34 sous Android 16,
     * 35 sous Android 17. En dessous, chaque mise à jour attendrait un appui sur le téléphone.
     * Pour une version suivante d'Android, relever le seuil ici.
     */
    @Test fun lApiCiblePermetLaMiseAJourSansAppuiJusquAAndroid17() {
        val gradle = RepoFiles.text("apps/child-android/app/build.gradle.kts")
        val cibles = Regex("""^\s*targetSdk\s*=\s*(\d+)\s*$""", RegexOption.MULTILINE).findAll(gradle)
            .map { it.groupValues[1].toInt() }.toList()
        assertEquals("une seule API cible attendue dans build.gradle.kts : $cibles", 1, cibles.size)
        assertTrue("targetSdk = ${cibles.single()} : sous Android 17, la mise à jour demanderait un appui (35 au moins)",
            cibles.single() >= 35)
    }
}
