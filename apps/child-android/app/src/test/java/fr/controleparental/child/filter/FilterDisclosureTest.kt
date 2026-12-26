package fr.controleparental.child.filter

import fr.controleparental.child.filter.FilterDisclosure.Seen
import org.junit.Assert.assertEquals
import org.junit.Test

class FilterDisclosureTest {

    private val default = FilterPolicyData.SAFE_DEFAULT

    @Test
    fun defaultPolicyDisclosesSearchEnginesAndYoutube() {
        // AVANT : l'écran disait seulement « le nom des sites bloqués », alors que les
        // passages par la recherche sécurisée et YouTube restreint partent au serveur.
        assertEquals(
            listOf(Seen.BLOCKED_SITES, Seen.SEARCH_ENGINES, Seen.YOUTUBE, Seen.FILTER_STATE),
            FilterDisclosure.parentsSee(default),
        )
    }

    @Test
    fun noPolicyYetDescribesTheDefaults() {
        assertEquals(FilterDisclosure.parentsSee(default), FilterDisclosure.parentsSee(null))
    }

    @Test
    fun linesFollowTheSettings() {
        assertEquals(listOf(Seen.BLOCKED_SITES, Seen.FILTER_STATE),
            FilterDisclosure.parentsSee(default.copy(safeSearch = false, youtubeRestriction = "off")))
        assertEquals(listOf(Seen.BLOCKED_SITES, Seen.YOUTUBE, Seen.FILTER_STATE),
            FilterDisclosure.parentsSee(default.copy(safeSearch = false, youtubeRestriction = "strict")))
        assertEquals(listOf(Seen.BLOCKED_SITES, Seen.SEARCH_ENGINES, Seen.YOUTUBE, Seen.ALL_SITES, Seen.FILTER_STATE),
            FilterDisclosure.parentsSee(default.copy(logAllowed = true)))
    }

    @Test
    fun pausedFilterStillDisclosesTheFullLogIfEnabled() {
        assertEquals(listOf(Seen.FILTER_STATE), FilterDisclosure.parentsSee(default.copy(enabled = false)))
        assertEquals(listOf(Seen.ALL_SITES, Seen.FILTER_STATE),
            FilterDisclosure.parentsSee(default.copy(enabled = false, logAllowed = true)))
    }

    @Test
    fun categoriesWithoutAListAreNotCounted() {
        // Une liste absente ou illisible ne bloque rien : ne pas l'annoncer « bloquée ».
        val lists = CategoryLists(mapOf("adult" to DomainSet.of("exemple.com"), "hate" to DomainSet.EMPTY))
        val p = default.copy(blockedCategories = setOf("adult", "weapons", "hate"))
        assertEquals(1, FilterDisclosure.effectiveBlockedCategories(p, lists))
        assertEquals("toutes les listes embarquées sont lues", 3, FilterDisclosure.effectiveBlockedCategories(p))
    }
}
