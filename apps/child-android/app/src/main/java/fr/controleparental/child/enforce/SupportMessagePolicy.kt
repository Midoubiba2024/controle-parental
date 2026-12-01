package fr.controleparental.child.enforce

/**
 * LOT 13d (T10) — Texte des dialogues système « bloqué par l'administrateur ».
 *
 * En mode Renforcé, une appli suspendue (`setPackagesSuspended`) ou un réglage
 * verrouillé (restrictions d'utilisateur) ouvre un dialogue système dont le texte
 * par défaut parle d'entreprise (« contact your IT admin ») : l'enfant ne comprend
 * pas pourquoi (restriction sans signal compréhensible). Le propriétaire de
 * l'appareil peut remplacer ce texte par son « message d'assistance court »
 * (`DevicePolicyManager.setShortSupportMessage`) ; le « long » s'affiche dans
 * l'écran système des applis d'administration de l'appareil.
 *
 * Ce message est UNIQUE pour tous les dialogues de ce type (applis en pause,
 * réglages verrouillés, désinstallation de l'app bloquée…) : son texte doit rester
 * vrai dans chacun (docs/15 §3). Il remplace le CORPS du dialogue (vérifié dans
 * AOSP 14 et 15) ; le TITRE (« Blocked by work policy ») ne peut pas être changé par
 * une app propriétaire ordinaire : le texte commence donc par « C'est une règle de
 * tes parents ».
 *
 * Logique pure (sans Android), testée en JVM.
 */
object SupportMessagePolicy {

    /** Au-delà, Android peut tronquer le message court (documentation officielle). */
    const val SHORT_MAX_CHARS = 200

    enum class Texts {
        /** Rien de notre fait n'est bloqué : on efface (texte par défaut d'Android). */
        NONE,
        /** Mode Renforcé en cours : nos textes, au tutoiement. */
        REINFORCED,
    }

    /**
     * [enrolled] : appareil appairé (supervision en cours) ; [deviceOwner] : l'app
     * est propriétaire de l'appareil (seul cas où elle suspend des applis et
     * verrouille des réglages). Un simple administrateur ne bloque rien : aucun
     * dialogue de ce type ne vient de lui.
     */
    fun choose(enrolled: Boolean, deviceOwner: Boolean): Texts =
        if (enrolled && deviceOwner) Texts.REINFORCED else Texts.NONE
}
