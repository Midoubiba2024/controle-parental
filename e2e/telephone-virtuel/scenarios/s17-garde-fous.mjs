import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspecter, ecartsLivraison, lireListeApprouvee } from "../lib/apk.mjs";
import { inventaireNotifications } from "../lib/notifications.mjs";
import { exiger } from "./commun.mjs";

const liste = resolve(dirname(fileURLToPath(import.meta.url)), "../../../apps/child-android/autorisations-attendues.txt");
const sources = resolve(dirname(fileURLToPath(import.meta.url)), "../../../apps/child-android/app/src/main/java");

export default {
  id: "S17",
  titre: "Garde-fous de l'application livrée",
  fonctions: {
    "S17.1": "L'application livrée ne demande ni caméra, ni micro, ni SMS, ni contacts",
    "S17.2": "L'application livrée ne contient aucun service d'accessibilité",
    "S17.3": "L'application livrée interdit le trafic non chiffré ; seule la variante d'essai l'autorise vers l'émulateur",
    "S17.4": "Les autorisations demandées sont exactement celles de la liste approuvée",
    "S17.5": "Chaque notification de l'appli a son propre numéro (aucune ne peut en remplacer ou en effacer une autre)",
  },

  async executer({ reglages, verifier }) {
    const livres = (process.env.APK_LIVRES || "").split(":").filter(Boolean);
    const approuvees = lireListeApprouvee(liste);
    let inspections = null;
    const charger = async () => {
      exiger(livres.length > 0, "Aucun APK livré à inspecter (APK_LIVRES).");
      inspections ??= await Promise.all(livres.map(async (apk) => ({ apk, ...(await inspecter(apk)) })));
      return inspections;
    };
    const sans = async (famille) => {
      const ecarts = (await charger()).flatMap((i) => ecartsLivraison(i, approuvees)[famille]);
      exiger(ecarts.length === 0, [...new Set(ecarts)].join(" ; "));
    };

    await verifier("S17.1", async () => { await sans("interdites"); return `Vérifié dans le manifeste de ${livres.length} APK livré(s) (debug et release).`; });
    await verifier("S17.2", async () => { await sans("accessibilite"); return "Aucun service d'accessibilité déclaré."; });
    await verifier("S17.3", async () => {
      await sans("clair");
      const essai = await inspecter(reglages.apkAppli);
      exiger(essai.reseauPersonnalise, "La variante d'essai ne porte pas la configuration réseau des essais : le contrôle ne prouverait rien.");
      exiger(!essai.mentionneServeurHeberge, "La variante d'essai contient l'adresse du serveur hébergé : l'essai pourrait écrire dans la vraie base.");
      return "APK livrés : aucun trafic en clair possible. Variante d'essai (jamais livrée) : seule à autoriser le HTTP vers 10.0.2.2, et sans l'adresse du serveur hébergé.";
    });
    await verifier("S17.4", async () => { await sans("liste"); return `${approuvees.length} autorisations, identiques à apps/child-android/autorisations-attendues.txt.`; });
    await verifier("S17.5", async () => {
      const { numeros, doublons } = inventaireNotifications(sources);
      exiger(numeros.length > 0, "Aucun numéro de notification trouvé : contrôle inopérant.");
      exiger(doublons.length === 0, `Numéros partagés : ${doublons.join(" ; ")}`);
      return `${numeros.length} numéros de notification, tous distincts (${numeros.map((n) => n.valeur).sort((a, b) => a - b).join(", ")}).`;
    });
  },
};
