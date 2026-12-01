package fr.controleparental.child.enforce

/**
 * LOT 13a — Composants jamais recouverts par l'écran de pause (pur, testable).
 *
 * Deux niveaux, pour ne pas ouvrir de contournement :
 *
 *  [emergency] — rien ne les bloque, pas même une règle explicite :
 *    * notre appli ; le composeur par défaut, le composeur du système, la pile
 *      télécom et l'écran d'appel (règle n° 3 : le 112 n'est jamais gêné) ;
 *    * l'écran d'accueil : le lanceur PAR DÉFAUT et les lanceurs livrés avec le
 *      système. Un lanceur tiers installé mais non choisi comme accueil n'est PAS
 *      exempté (sinon installer un « lanceur » avec navigateur intégré suffirait
 *      à tout contourner) ;
 *    * l'interface système, les boîtes de dialogue du système (« android »),
 *      l'installateur de paquets et le gestionnaire d'autorisations (sans eux,
 *      impossible de redonner une autorisation ou de désinstaller une appli).
 *
 *  [essential] — exemptés des limites, horaires, pauses et de la validation des
 *    nouvelles applis, MAIS une règle « Bloquer » explicite du parent s'applique :
 *    * les Réglages (nécessaires pour redonner une autorisation à la supervision).
 *
 * Ces composants ne contiennent pas de contenu à consommer ; aucun navigateur,
 * magasin d'applis ni messagerie n'y figure.
 */
data class SystemExemptions(val emergency: Set<String>, val essential: Set<String>) {

    fun isExempt(pkg: String): Boolean = pkg in emergency || pkg in essential

    companion object {
        /** Téléphonie : composeurs et écrans d'appel courants (AOSP, Google, Samsung). */
        val TELEPHONY = setOf(
            "com.android.dialer", "com.google.android.dialer", "com.samsung.android.dialer",
            "com.android.phone", "com.android.server.telecom", "com.android.emergency",
            "com.android.incallui", "com.samsung.android.incallui",
        )

        /** Interface et boîtes de dialogue du système, installateur, autorisations. */
        val SYSTEM_CORE = setOf(
            "android", "com.android.systemui",
            "com.android.packageinstaller", "com.google.android.packageinstaller",
            "com.android.permissioncontroller", "com.google.android.permissioncontroller",
        )

        val SETTINGS = setOf("com.android.settings")

        /**
         * @param self notre paquet
         * @param defaultDialer composeur par défaut (rôle) ; [systemDialer] celui du système
         * @param defaultHome lanceur par défaut (null si aucun n'est choisi)
         * @param systemHomes lanceurs livrés avec le système
         */
        fun build(
            self: String,
            defaultDialer: String?,
            systemDialer: String?,
            defaultHome: String?,
            systemHomes: Set<String>,
        ): SystemExemptions {
            val emergency = HashSet<String>(TELEPHONY)
            emergency += SYSTEM_CORE
            emergency += self
            defaultDialer?.let { emergency += it }
            systemDialer?.let { emergency += it }
            emergency += homes(defaultHome, systemHomes)
            return SystemExemptions(emergency, SETTINGS - emergency)
        }

        /**
         * Écrans d'accueil exemptés : lanceur par défaut + lanceurs du système. Les
         * Réglages déclarent eux aussi un écran d'accueil de secours (avant le
         * déverrouillage) : ils restent au niveau [essential], pas ici.
         */
        fun homes(defaultHome: String?, systemHomes: Set<String>): Set<String> =
            systemHomes + setOfNotNull(defaultHome?.takeIf { it != "android" }) - SETTINGS

        /**
         * Paquets dont le temps n'est PAS du temps d'écran (ni dans les quotas ni
         * dans ce qui est envoyé au parent) : notre appli, l'accueil, l'interface
         * système. Le composeur et les Réglages restent visibles du parent (mais
         * hors quotas, puisqu'ils ne sont jamais mis en pause).
         */
        fun notScreenTime(self: String, defaultHome: String?, systemHomes: Set<String>): Set<String> =
            homes(defaultHome, systemHomes) + self + "android" + "com.android.systemui"
    }
}
