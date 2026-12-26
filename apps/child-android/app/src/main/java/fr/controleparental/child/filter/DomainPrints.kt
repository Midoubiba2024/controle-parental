package fr.controleparental.child.filter

import java.io.DataInputStream
import java.io.InputStream
import java.nio.ByteBuffer

/**
 * Grande liste de domaines sous forme d'EMPREINTES (FNV-1a 64 bits, triées) : 8 octets par
 * site et une recherche dichotomique, au lieu d'une chaîne par site en mémoire. À ces tailles
 * (moins de 100 000 entrées), la probabilité qu'un nom demandé tombe par hasard sur une
 * empreinte est de l'ordre d'un sur cent mille milliards.
 *
 * Fichiers fabriqués par `listes-sites/generer.mjs` : « LDS1 », nombre d'entrées, empreintes
 * (gros-boutiste). Pur, testé en JVM.
 */
class DomainPrints private constructor(private val sorted: LongArray) {

    val size: Int get() = sorted.size

    /** [domain] : nom normalisé (minuscules), sans ses parents. */
    operator fun contains(domain: String): Boolean = sorted.isNotEmpty() && sorted.binarySearch(print(domain)) >= 0

    companion object {
        val EMPTY = DomainPrints(LongArray(0))
        private const val MAGIC = 0x4C445331 // « LDS1 »
        private const val MAX_ENTRIES = 2_000_000

        fun print(domain: String): Long {
            var h = -0x340d631b7bdddcdbL // 0xcbf29ce484222325
            for (c in domain) h = (h xor c.code.toLong()) * 0x100000001b3L
            return h
        }

        /** Lit une liste ; lève une exception si le fichier est tronqué ou n'est pas trié. */
        fun read(input: InputStream): DomainPrints {
            val data = DataInputStream(input.buffered())
            require(data.readInt() == MAGIC) { "format inconnu" }
            val n = data.readInt()
            require(n in 0..MAX_ENTRIES) { "taille invalide : $n" }
            val bytes = ByteArray(n * Long.SIZE_BYTES)
            data.readFully(bytes)
            require(data.read() == -1) { "données en trop" }
            val out = LongArray(n)
            ByteBuffer.wrap(bytes).asLongBuffer().get(out)
            for (i in 1 until n) require(out[i - 1] < out[i]) { "liste non triée" }
            return DomainPrints(out)
        }

        /** Liste embarquée d'une catégorie, ou null si elle manque ou est illisible (jamais fatal). */
        fun embedded(category: String): DomainPrints? = runCatching {
            DomainPrints::class.java.getResourceAsStream("/listes-sites/$category.bin")?.use { read(it) }
        }.getOrNull()
    }
}
