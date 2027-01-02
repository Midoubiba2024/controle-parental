package fr.controleparental.child.filter

import android.os.SystemClock

/**
 * Horloge du téléphone ÉVEILLÉ : elle s'arrête pendant la veille profonde, comme les fils
 * d'exécution du filtre. Toute la surveillance de vivacité compte avec elle.
 *
 * Défaut du 02/01/2027 : la surveillance comptait avec l'horloge « depuis le démarrage »,
 * qui avance pendant la veille. Au réveil, un fil de lecture sain paraissait figé depuis
 * plusieurs minutes ; trois réveils en dix minutes suffisaient à suspendre le filtre.
 */
object AwakeClock {
    fun now(): Long = SystemClock.uptimeMillis()
}
