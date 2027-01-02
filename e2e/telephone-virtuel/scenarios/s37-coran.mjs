// Onglet « Mon Coran » (docs/28-CORAN.md), sur le téléphone de Léa (6 ans), juste après S30 :
//  - le texte affiché est celui du fichier officiel livré dans l'appli, aya par aya ;
//  - il reste ouvert à l'enfant pendant un blocage, depuis l'écran de pause ;
//  - la récitation s'entend, puis s'arrête dès que l'enfant quitte l'appli.
// Les sons viennent d'EveryAyah.com : si ce site ne répond pas non plus à l'ordinateur de l'essai,
// l'écoute est « non vérifiable ». S'il répond à l'ordinateur et pas au téléphone, c'est un échec.
import fs from "node:fs";
import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua, normaliser, NonVerifiable } from "../lib/outils.mjs";
import { texteAppli as T, egal, estTexte } from "../lib/textes.mjs";
import { exiger, relireLesRegles, ouvrirEtAttendrePause, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";
import { sonsLances } from "./s30-interface-enfant.mjs";

const TEXTE = new URL("../../../apps/child-android/app/src/main/assets/coran/hafs-texte.csv", import.meta.url);
const SON = "https://everyayah.com/data/Husary_64kbps/001001.mp3";

/** L'aya telle que l'écran doit l'écrire : texte officiel, puis son numéro en chiffres arabes. */
export function ayaOfficielle(sourate, aya, csv = fs.readFileSync(TEXTE, "utf8")) {
  const ligne = csv.split(/\r?\n/).find((l) => new RegExp(`^"\\d+","${sourate}","${aya}",`).test(l));
  exiger(ligne, `Aya ${sourate}:${aya} introuvable dans le fichier officiel.`);
  const numero = String(aya).replace(/\d/g, (c) => String.fromCharCode(0x660 + Number(c)));
  return `${/,"([^"]*)"$/.exec(ligne)[1]} ${numero}`;
}

/** Élément de l'appli d'après son repère (testTag), ou undefined. */
const repere = async (tel, nom) => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.split("/").pop() === nom);
const attendre = (tel, nom, delai = 15_000) => jusqua(() => repere(tel, nom), { delai, pas: 500, quoi: `« ${nom} » à l'écran` });
async function toucher(tel, nom) {
  const e = await attendre(tel, nom);
  await tel.toucherPoint(e.x, e.y);
}

/** Ouvre Al-Fatiha depuis la liste (un essai précédent a pu laisser une sourate ouverte). */
async function ouvrirAlFatiha(tel) {
  if (await repere(tel, "coran-retour")) await toucher(tel, "coran-retour");
  await toucher(tel, "coran-sourate-1");
  return attendre(tel, "coran-aya-1");
}

export default {
  id: "S37",
  titre: "Onglet « Mon Coran » : lire, écouter, et toujours accessible",
  fonctions: {
    "S37.1": "L'onglet « Mon Coran » ouvre Al-Fatiha : les premières ayas affichées sont, mot pour mot, celles du fichier officiel",
    "S37.2": "Jeu bloqué : « Lire le Coran », sur l'écran de pause, ouvre le Coran, que rien ne recouvre ; l'appel d'urgence (112) reste proposé sur l'écran de pause",
    "S37.3": "« Écouter » : la récitation d'une aya se lance pour de vrai sur le téléphone, puis l'écran revient tout seul à « Écouter »",
    "S37.4": "L'enfant quitte l'appli pendant la récitation : le son s'arrête aussitôt",
  },

  async executer({ tel, verifier, etat }) {
    const cible = { ...etat.lea, paquet: JEU };
    await tel.reveiller();
    try {
      await verifier("S37.1", async () => {
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "nav_coran");
        await attendre(tel, "coran-sourate-1");
        await tel.capture("coran-liste", "Onglet « Mon Coran » : la liste des sourates");
        await ouvrirAlFatiha(tel);
        for (const aya of [1, 2]) {
          const affichee = normaliser((await attendre(tel, `coran-aya-${aya}`)).texte);
          exiger(affichee === normaliser(ayaOfficielle(1, aya)), `Aya ${aya} : « ${affichee} » au lieu de « ${ayaOfficielle(1, aya)} ».`);
        }
        await tel.capture("coran-lecture", "Al-Fatiha, texte officiel (lecture Hafs)");
        await toucher(tel, "coran-tajwid");
        await attendre(tel, "coran-madd-naturel");
        await tel.capture("coran-legende", "Couleurs et allongements naturels");
        await toucher(tel, "coran-couleurs");
        await toucher(tel, "coran-fermer-legende");
        const sansCouleurs = normaliser((await attendre(tel, "coran-aya-1")).texte);
        exiger(sansCouleurs === normaliser(ayaOfficielle(1, 1)), "Le texte a changé sans les couleurs.");
        await toucher(tel, "coran-tajwid");
        await toucher(tel, "coran-couleurs");
        await toucher(tel, "coran-fermer-legende");
        await toucher(tel, "coran-mode-livre-lecteur");
        await attendre(tel, "coran-numero-page");
        await toucher(tel, "coran-grand");
        await attendre(tel, "coran-sortir");
        await attendre(tel, "coran-urgence");
        await tel.capture("coran-grand", "Lecture en grand, Sortir et le 112 restent accessibles");
        await toucher(tel, "coran-sortir");
        await attendre(tel, "coran-numero-page");
        await toucher(tel, "coran-mode-livre-lecteur");
        await attendre(tel, "coran-aya-1");
        return "Liste des sourates, puis Al-Fatiha : ayas 1 et 2 identiques au fichier officiel.";
      });

      await verifier("S37.2", async () => {
        await etat.parent.regleAppli(cible, "block");
        await relireLesRegles(tel);
        const pause = await ouvrirEtAttendrePause(tel);
        exiger(pause.textes.some((t) => egal(t, "block_emergency_call", "112")), `« ${T("block_emergency_call", "112")} » absent de l'écran de pause.`);
        const bouton = pause.elements.find((e) => egal(e.texte, "block_open_coran"));
        exiger(bouton, `« ${T("block_open_coran")} » absent de l'écran de pause : ${pause.textes.join(" | ")}`);
        await tel.capture("coran-pause", "Jeu bloqué : l'écran de pause propose « Lire le Coran »");
        await tel.toucherPoint(bouton.x, bouton.y);
        await jusqua(async () => (await repere(tel, "coran-sourate-1")) ?? (await repere(tel, "coran-aya-1")), { delai: 20_000, quoi: "le Coran ouvert depuis l'écran de pause" });
        await ouvrirAlFatiha(tel);
        exiger(!(await tel.ecranPause()), "L'écran de pause recouvre le Coran.");
        exiger(await tel.premierPlan() === APPLI, "L'appli n'est pas au premier plan.");
        return "Depuis le jeu bloqué, le Coran s'ouvre et se lit ; le 112 est proposé sur l'écran de pause.";
      });

      /** Lance l'écoute et rend le premier état où un son joue ; non vérifiable si le site est en panne. */
      const ecouter = async () => {
        const avant = await sonsLances(tel);
        await toucher(tel, "coran-ecouter");
        const issue = await jusqua(async () => {
          if ([...await sonsLances(tel)].some(([numero]) => !avant.has(numero))) return "son";
          const ecrit = (await repere(tel, "coran-etat"))?.texte ?? "";
          return estTexte(ecrit, "coran_unavailable") ? "indisponible" : null;
        }, { delai: 45_000, pas: 500, quoi: "le début de la récitation" });
        if (issue === "son") return;
        const site = await fetch(SON, { signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false);
        if (!site) throw new NonVerifiable("EveryAyah.com ne répond pas non plus à l'ordinateur de l'essai ; l'appli l'a dit à l'enfant et le texte reste lisible.");
        throw new Error("EveryAyah.com répond à l'ordinateur de l'essai, mais l'appli n'a pas obtenu le son.");
      };

      await verifier("S37.3", async () => {
        await ouvrirAlFatiha(tel);
        await toucher(tel, "coran-aya-1");
        await ecouter();
        await tel.capture("coran-ecoute", "Récitation de la première aya");
        await attendre(tel, "coran-ecouter", 40_000);
        return "Un son de récitation a été lancé par l'appli ; à la fin de l'aya, « Écouter » est revenu.";
      });

      await verifier("S37.4", async () => {
        // Toute la sourate : assez longue pour être quittée en route.
        await ouvrirAlFatiha(tel);
        await ecouter();
        await tel.accueil();
        await jusqua(async () => !(await tel.sonnerie()).lecteurs.length, { delai: 8_000, pas: 500, quoi: "l'arrêt de la récitation après avoir quitté l'appli" });
        return "L'enfant revient à l'accueil d'Android : plus aucun son joué par l'appli.";
      });
    } finally {
      // Jamais de blocage laissé aux scénarios suivants.
      await etat.parent.retirerRegleAppli(cible).catch(() => {});
      await relireLesRegles(tel).catch(() => {});
    }
  },
};
