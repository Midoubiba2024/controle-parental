package fr.controleparental.child.data

import android.provider.CallLog

/**
 * Numéro du correspondant tel qu'il part au serveur, ou null si l'appel est ANONYME.
 * Fonction PURE (testable en JVM, aucun accès au système).
 *
 * LOT 38 : le téléphone ne calcule plus aucun code. L'ancien dépendait d'un secret présent
 * dans l'application : on pouvait donc retrouver le numéro. Le numéro part dans le corps de
 * la requête ; le serveur le remplace aussitôt par un code et ne le garde pas (migration
 * 0096, docs/26-APPELS-ACCORD.md §3).
 *
 * Un appel est anonyme quand le numéro est absent ou vide, quand Android signale
 * une présentation autre que « autorisée » (CallLog.Calls.PRESENTATION_RESTRICTED,
 * _UNKNOWN, _PAYPHONE, _UNAVAILABLE), ou quand le numéro est un ancien marqueur
 * de numéro privé ou inconnu (« -1 », « -2 », « -3 », encore écrit par certains
 * constructeurs). Dans ces cas, on renvoie null : rien ne doit faire croire au parent
 * que tous les appels masqués viennent du même correspondant. La console affiche alors
 * « Numéro masqué ».
 */
object CounterpartyNumber {

    /** Présentation inconnue (colonne absente du curseur) : on juge sur le numéro seul. */
    const val PRESENTATION_NOT_READ = -1

    /** Numéro à envoyer, écrit d'une seule façon ; null si l'appel est anonyme. */
    fun toSend(number: String?, presentation: Int = PRESENTATION_NOT_READ): String? {
        val hidden = presentation != PRESENTATION_NOT_READ && presentation != CallLog.Calls.PRESENTATION_ALLOWED
        return if (hidden) null else ProtectedNumbers.normalize(number)
    }
}
