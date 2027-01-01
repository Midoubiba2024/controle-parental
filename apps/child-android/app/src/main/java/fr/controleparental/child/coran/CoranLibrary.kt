package fr.controleparental.child.coran

import android.content.Context
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Lecture (riwaya) et récitateur, avec leurs fichiers : en ajouter une autre = ajouter des
 * fichiers et une ligne ici, sans toucher aux écrans. Sources et licences : docs/28-CORAN.md.
 */
data class CoranEdition(
    val id: String,
    val textAsset: String,
    val meaningsAsset: String,
    val audioId: String,
    val audioUrl: String,
    val checksumsAsset: String,
) {
    companion object {
        val HAFS_HUSARY = CoranEdition(
            id = "hafs",
            textAsset = "coran/hafs-texte.csv",
            meaningsAsset = "coran/sens-siraj.txt",
            audioId = "husary-64",
            audioUrl = "https://everyayah.com/data/Husary_64kbps/",
            checksumsAsset = "coran/husary-64.md5",
        )
        const val SURAS_ASSET = "coran/sourates.txt"
    }
}

/** Une aya : sourate (1 à 114) et numéro dans la sourate (à partir de 1). */
data class AyaRef(val sura: Int, val aya: Int) {
    /** Nom du son chez EveryAyah : « 002255 » (toujours en chiffres 0 à 9). */
    val audioName: String get() = String.format(Locale.ROOT, "%03d%03d", sura, aya)
}

data class Sura(val number: Int, val ayas: Int, val arabic: String, val french: String, val meccan: Boolean) {
    /** La basmala s'affiche au-dessus : déjà l'aya 1 d'Al-Fatiha, absente d'At-Tawba. */
    val showsBasmala: Boolean get() = number != 1 && number != 9
}

data class WordMeaning(val word: String, val meaning: String)

/** Les 114 sourates, dans l'ordre du Coran (fichier court : lu tout de suite). */
class SuraIndex(val suras: List<Sura>) {
    private val starts = suras.runningFold(0) { total, s -> total + s.ayas }
    val ayaCount: Int get() = starts.last()

    fun sura(number: Int): Sura = suras[number - 1]

    /** Rang de l'aya dans tout le Coran, à partir de 0. */
    fun position(ref: AyaRef): Int {
        require(ref.sura in 1..suras.size && ref.aya in 1..sura(ref.sura).ayas) { "aya inconnue : $ref" }
        return starts[ref.sura - 1] + ref.aya - 1
    }

    companion object {
        fun parse(lines: Sequence<String>): SuraIndex = SuraIndex(
            lines.filter { it.isNotBlank() }.map { line ->
                val (number, ayas, arabic, french, place) = line.split('|')
                Sura(number.toInt(), ayas.toInt(), arabic, french, meccan = place == "M")
            }.toList(),
        )

        fun load(context: Context): SuraIndex =
            context.assets.open(CoranEdition.SURAS_ASSET).bufferedReader().useLines { parse(it) }
    }
}

/**
 * Texte complet (fichier officiel, jamais modifié) et sens des mots : tout est dans
 * l'application, lisible sans Internet. Le texte est refusé s'il manque une seule aya.
 */
class CoranLibrary(
    val index: SuraIndex,
    private val texts: List<String>,
    private val meanings: Map<AyaRef, List<WordMeaning>>,
) {
    init {
        require(texts.size == index.ayaCount) { "texte incomplet : ${texts.size} ayas sur ${index.ayaCount}" }
    }

    val basmala: String get() = texts[0]

    fun text(ref: AyaRef): String = texts[index.position(ref)]

    fun meanings(ref: AyaRef): List<WordMeaning> = meanings[ref].orEmpty()

    companion object {
        private val ROW = Regex("^\"(\\d+)\",\"(\\d+)\",\"(\\d+)\",\"([^\"]+)\"$")

        fun parse(index: SuraIndex, text: Sequence<String>, meanings: Sequence<String>): CoranLibrary {
            val texts = ArrayList<String>(index.ayaCount)
            text.drop(1).filter { it.isNotBlank() }.forEach { line ->
                val (_, sura, aya, words) = requireNotNull(ROW.matchEntire(line.trimEnd())) { "ligne illisible" }.destructured
                check(index.position(AyaRef(sura.toInt(), aya.toInt())) == texts.size) { "aya $sura:$aya hors de sa place" }
                texts += words
            }
            val words = meanings.filter { it.isNotBlank() && !it.startsWith("#") }.map { line ->
                val (sura, aya, word, meaning) = line.split('|')
                AyaRef(sura.toInt(), aya.toInt()) to WordMeaning(word, meaning)
            }.groupBy({ it.first }, { it.second })
            return CoranLibrary(index, texts, words)
        }

        @Volatile private var loaded: CoranLibrary? = null

        /** Déjà lu depuis l'ouverture de l'application, sinon null. */
        val ready: CoranLibrary? get() = loaded

        suspend fun load(context: Context, index: SuraIndex, edition: CoranEdition = CoranEdition.HAFS_HUSARY): CoranLibrary =
            loaded ?: withContext(Dispatchers.IO) {
                val assets = context.applicationContext.assets
                assets.open(edition.textAsset).bufferedReader().useLines { text ->
                    assets.open(edition.meaningsAsset).bufferedReader().useLines { words -> parse(index, text, words) }
                }
            }.also { loaded = it }
    }
}
