package fr.controleparental.child.enforce

/**
 * LOT 13a — Composants jamais (ou moins) recouverts par l'écran de pause (pur,
 * testable). Deux niveaux, pour ne pas ouvrir de contournement :
 *
 *  [emergency] — rien ne les bloque, pas même une règle explicite :
 *    * notre appli ; le composeur par défaut, le composeur du système, la pile
 *      télécom et l'écran d'appel (règle n° 3 : le 112 n'est jamais gêné) ;
 *    * l'aide d'URGENCE du système : écran SOS (5 appuis sur le bouton marche,
 *      appli « Sécurité personnelle »), composeur d'urgence, fiche d'urgence.
 *      Liste fixe en filet de sécurité + gestionnaires SYSTÈME résolus sur
 *      l'appareil ([emergencyHandlers]) ;
 *    * l'écran d'accueil SYSTÈME (lanceur livré avec le téléphone) ;
 *    * l'interface système, les boîtes de dialogue du système (« android »),
 *      l'installateur de paquets et le gestionnaire d'autorisations.
 *
 *  [essential] — exemptés des limites, horaires et pauses, MAIS soumis à une règle
 *    « Bloquer » du parent et à la validation des nouvelles applis :
 *    * un lanceur TIERS choisi comme écran d'accueil. Il n'est pas « urgence » :
 *      sinon installer un navigateur « kiosque » et le choisir comme accueil
 *      suffirait à tout contourner.
 *
 * Les Réglages ne sont PAS exemptés (décision de revue LOT 13a) : le moteur les
 * traite comme toute appli. MAIS en mode Standard, Android MASQUE lui-même
 * l'écran de pause au-dessus des Réglages (protection contre les superpositions,
 * Android 10+) : pendant le coucher, un horaire ou une limite, l'enfant peut donc
 * encore ouvrir les Réglages, changer l'heure ou retirer une autorisation. Seul le
 * mode Renforcé l'empêche. Le temps passé ainsi n'est pas compté comme « écran de
 * pause affiché » ([overlayMaskedBySystem]). Leur écran d'accueil de secours
 * (FallbackHome) n'est jamais compté comme lanceur.
 *
 * Aucun navigateur, magasin d'applis ni messagerie n'y figure. Un paquet ne
 * devient « urgence » que par son NOM fixe ci-dessous ou parce qu'une appli
 * SYSTÈME le déclare (jamais par une appli installée par l'enfant).
 */
data class SystemExemptions(val emergency: Set<String>, val essential: Set<String>) {

    fun isExempt(pkg: String): Boolean = pkg in emergency || pkg in essential

    companion object {
        /** Téléphonie : composeurs et écrans d'appel courants (AOSP, Google, Samsung). */
        val TELEPHONY = setOf(
            "com.android.dialer", "com.google.android.dialer", "com.samsung.android.dialer",
            "com.android.phone", "com.android.server.telecom",
            "com.android.incallui", "com.samsung.android.incallui",
        )

        /**
         * Aide d'urgence du système, en filet de sécurité si la résolution par
         * intention échoue : SOS / « Sécurité personnelle » (Pixel) et l'appli
         * d'urgence AOSP (composeur et fiche d'urgence).
         */
        val EMERGENCY_FIXED = setOf("com.google.android.apps.safetyhub", "com.android.emergency")

        /** Interface et boîtes de dialogue du système, installateur, autorisations. */
        val SYSTEM_CORE = setOf(
            "android", "com.android.systemui",
            "com.android.packageinstaller", "com.google.android.packageinstaller",
            "com.android.permissioncontroller", "com.google.android.permissioncontroller",
        )

        /** Réglages : jamais comptés comme lanceur (FallbackHome), jamais exemptés. */
        val SETTINGS = setOf("com.android.settings")

        /**
         * @param self notre paquet
         * @param defaultDialer composeur par défaut (rôle) ; [systemDialer] celui du système
         * @param defaultHome lanceur par défaut (null si aucun n'est choisi)
         * @param systemHomes lanceurs livrés avec le système (MATCH_SYSTEM_ONLY)
         * @param emergencyHandlers applis SYSTÈME qui gèrent l'écran SOS, le
         *        composeur d'urgence ou l'assistance d'urgence (MATCH_SYSTEM_ONLY)
         */
        fun build(
            self: String,
            defaultDialer: String?,
            systemDialer: String?,
            defaultHome: String?,
            systemHomes: Set<String>,
            emergencyHandlers: Set<String> = emptySet(),
        ): SystemExemptions {
            val emergency = HashSet<String>(TELEPHONY)
            emergency += EMERGENCY_FIXED
            emergency += SYSTEM_CORE
            emergency += emergencyHandlers - SETTINGS
            emergency += self
            defaultDialer?.let { emergency += it }
            systemDialer?.let { emergency += it }
            emergency += systemHomes(systemHomes)
            val essential = setOfNotNull(thirdPartyHome(defaultHome, systemHomes)) - emergency
            return SystemExemptions(emergency, essential)
        }

        /**
         * Android masque l'écran de pause au-dessus de ce paquet (Réglages :
         * protection contre les superpositions) : l'écran de pause n'y est pas
         * réellement visible, son temps ne compte pas comme « affiché ».
         */
        fun overlayMaskedBySystem(pkg: String?): Boolean = pkg != null && pkg in SETTINGS

        /** Lanceurs système exemptés (FallbackHome des Réglages exclu). */
        fun systemHomes(systemHomes: Set<String>): Set<String> = systemHomes - SETTINGS - "android"

        /** Lanceur par défaut quand il n'est PAS livré avec le système, sinon null. */
        fun thirdPartyHome(defaultHome: String?, systemHomes: Set<String>): String? =
            defaultHome?.takeIf { it !in systemHomes && it != "android" && it !in SETTINGS }

        /**
         * Lanceur à ouvrir par le bouton « Retour à l'accueil » : toujours un
         * lanceur SYSTÈME (jamais un accueil tiers, qui peut être bloqué) — le
         * lanceur par défaut s'il est système, sinon le premier lanceur système.
         */
        fun homeForButton(defaultHome: String?, systemHomes: Set<String>): String? {
            val homes = systemHomes(systemHomes)
            return defaultHome?.takeIf { it in homes } ?: homes.minOrNull()
        }

        /**
         * Paquets dont le temps n'est PAS du temps d'écran (ni dans les quotas ni
         * dans ce qui est envoyé au parent) : notre appli, l'accueil SYSTÈME,
         * l'interface système. Un accueil tiers reste compté (le parent le voit).
         * Le composeur et les Réglages restent visibles du parent.
         */
        fun notScreenTime(self: String, systemHomes: Set<String>): Set<String> =
            systemHomes(systemHomes) + self + "android" + "com.android.systemui"
    }
}
