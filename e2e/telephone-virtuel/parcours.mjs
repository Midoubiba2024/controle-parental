// Ordre d'exécution des scénarios sur le téléphone virtuel. L'ordre compte : chaque
// scénario part de l'état laissé par le précédent (appareil appairé, autorisations…).
// Un scénario joué en plusieurs temps s'écrit [scénario, "phase"].
import s00 from "./scenarios/s00-preparation.mjs";
import s01 from "./scenarios/s01-appairage.mjs";
import s02 from "./scenarios/s02-collecte.mjs";
import s03 from "./scenarios/s03-blocage.mjs";
import s04 from "./scenarios/s04-limite.mjs";
import s34 from "./scenarios/s34-ecran-partage.mjs";
import s35 from "./scenarios/s35-messages.mjs";
import s36 from "./scenarios/s36-limite-commune.mjs";
import s37 from "./scenarios/s37-coran.mjs";
import s39 from "./scenarios/s39-profil-soir.mjs";
import s38 from "./scenarios/s38-messagerie.mjs";
import s05 from "./scenarios/s05-horaires.mjs";
import s06 from "./scenarios/s06-commandes.mjs";
import s07 from "./scenarios/s07-appels.mjs";
import s08 from "./scenarios/s08-filtrage.mjs";
import s09 from "./scenarios/s09-localisation.mjs";
import s10 from "./scenarios/s10-sos.mjs";
import s11 from "./scenarios/s11-bien-etre.mjs";
import s12 from "./scenarios/s12-transparence.mjs";
import s13 from "./scenarios/s13-redemarrage.mjs";
import s14 from "./scenarios/s14-limite-android15.mjs";
import s15 from "./scenarios/s15-retrait.mjs";
import s16 from "./scenarios/s16-cloisonnement.mjs";
import s17 from "./scenarios/s17-garde-fous.mjs";
import s18 from "./scenarios/s18-renforce.mjs";
import s19 from "./scenarios/s19-changement-heure.mjs";
import s20 from "./scenarios/s20-sos-onglets.mjs";
import s21 from "./scenarios/s21-releves.mjs";
import s31 from "./scenarios/s31-direct.mjs";
import s25 from "./scenarios/s25-conformite-enfant.mjs";
import s22 from "./scenarios/s22-mise-a-jour.mjs";
import s23 from "./scenarios/s23-messages-sonnerie.mjs";
import s24 from "./scenarios/s24-sos-enrichi.mjs";
import s26 from "./scenarios/s26-inscriptions.mjs";
import s27 from "./scenarios/s27-ergonomie-sos.mjs";
import s30 from "./scenarios/s30-interface-enfant.mjs";
import s28 from "./scenarios/s28-dns-fiabilite.mjs";
import s29 from "./scenarios/s29-effacer-historique.mjs";
import s33 from "./scenarios/s33-appels-accord.mjs";

/**
 * Essai PARTIEL à la demande (docs/16-TELEPHONE-VIRTUEL.md, § 1) : ce qu'il faut jouer avant un
 * scénario isolé, selon l'enfant à qui appartient le téléphone. Ex. « lea,S02,S03 », « hugo,S20 ».
 * Les autorisations d'Android viennent d'autres scénarios : S02 donne « temps d'écran » et
 * « par-dessus les autres applis » (S15 en a besoin pour la pause), S09 donne la position.
 * Un scénario qui échouerait toujours sans un autre l'amène avec lui (S10 : position du SOS).
 */
export const PREALABLES = {
  lea: ["S00", "S01", "S25:accord"],
  hugo: ["S00", "S01", "S25:accord", "S02", "S15", "S25:droits"],
  s10: ["S09", "S10"],
};

export const PARCOURS = [
  s00, s01,                            // mise en place, appairage
  [s25, "accord"],                     // LOT 21 : écran d'accord juste après l'appairage (refus puis accord)
  s26,                                 // LOT 22 : inscriptions sur invitation (fenêtre fermée depuis S01)
  s17,                                 // garde-fous de l'APK
  s02, s03, s04, s05, s06,             // téléphone de Léa (6 ans) : collecte, règles, commandes
  s34,                                 // deux applis côte à côte : pause, et composeur jamais recouvert (tablettes)
  s21,                                 // relevés : fréquence, « Actualiser maintenant », envois immédiats (LOT 17)
  s31,                                 // direct : console ouverte, relevé chaque minute, commandes rapides (LOT 30)
  s07,                                 // appels
  s16,                                 // cloisonnement (par l'API)
  s09,                                 // localisation
  s30,                                 // LOT 36 : messages en grand / en petit, avec / sans son ; numéro de version (Léa) —
                                       // avant tout SOS : l'accueil est jugé sans la carte d'un SOS récent
  s37,                                 // onglet « Coran » : texte officiel, écoute, accessible pendant un blocage (Léa)
  s36,                                 // limite commune au téléphone et à une tablette jouée par l'API (avant S35)
  s35,                                 // onglet « Messages » : ouvrir, lire et répondre (avant le SOS, comme S30)
  s39,
  s38,                                 // messagerie de l'enfant : répondre, réagir, chercher, effacer (après S35)
  s10, s24,                            // SOS, SOS enrichi (LOT 20)
  s27,                                 // LOT 24 : appuis répétés sur SOS et sur un message rapide
  s29,                                 // LOT 25 : effacement des SOS clos et des positions de Léa (après S24)
  s08,                                 // filtrage web
  s28,                                 // LOT 23 : fiabilité du filtre DNS (amont muet, panne de lecture) — juste après S08
  s23,                                 // message des parents en grand, arrêt de la sonnerie (LOT 19) — après S09 :
                                       // joué avant, S09.2 recevait une position réseau en précision « équilibrée »
  [s11, "jeune enfant"],               // bien-être : rien pour un jeune enfant
  s15,                                 // retrait de l'appareil, puis nouvel appairage au profil de Hugo (12 ans)
  [s25, "droits"],                     // LOT 21 : accord préado, demande de position notifiée, journal, demandes, inventaire
  s33,                                 // LOT 38 : accord de l'enfant pour le détail de ses appels (Hugo, 12 ans)
  [s11, "préado"],                     // bien-être : profil préado
  s20,                                 // LOT 16 : SOS et 112 à un appui depuis chaque onglet (profil préado)
  s12, s13, s14,                       // transparence, redémarrage, limite Android 15
  s19,                                 // changement d'heure (rétablit la correction d'historique d'Android)
  s22,                                 // mise à jour Standard vers N+1 sans testOnly ni debug
  [s25, "majorite"],                   // fin de la supervision de Hugo à 18 ans
  s18,                                 // dernier : retrait depuis la console puis désinstallation réelle
];
