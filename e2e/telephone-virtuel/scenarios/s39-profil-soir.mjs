import { APPLI } from "../lib/telephone.mjs";
import { jusqua } from "../lib/outils.mjs";
import { motifAppli as M } from "../lib/textes.mjs";
import { avecExif, choisirPhotoDuSysteme, deposerPhoto, exiger, ouvrirOnglet } from "./commun.mjs";

export default {
  id: "S39",
  titre: "Profil et horaires de Léa",
  fonctions: {
    "S39.1": "Choisir une photo de profil, confirmer le carré sans lieu, puis retirer la photo",
  },
  async executer(ctx) {
    const { tel, etat, verifier } = ctx;
    const p_child = etat.lea.enfantId;
    const profil = () => etat.parent.rpc("child_identity", { p_child });
    const toucher = async (nom) => {
      await tel.defilerJusqua(M(nom), { paquet: APPLI });
      await tel.toucherImmobile(M(nom), { paquet: APPLI });
    };
    await verifier("S39.1", async () => {
      const jpeg = avecExif(await ctx.console.page.screenshot({ type: "jpeg" }), "POSITION-FICTIVE");
      await deposerPhoto(tel, jpeg, "profil-fictif.jpg");
      try {
        await tel.lancerAppli();
        await ouvrirOnglet(tel, "nav_home");
        const image = await jusqua(async () => (await tel.lireEcran()).find(e =>
          e.paquet === APPLI && e.identifiant.endsWith("accueil-style")), { delai: 15000, quoi: "Mon style" });
        await tel.toucherPoint(image.x, image.y);
        await toucher("profile_gallery");
        const fermer = await choisirPhotoDuSysteme(tel, ctx.journal);
        try {
          await tel.defilerJusqua(M("profile_confirm"), { paquet: APPLI });
          exiger(!(await profil()).jpeg_base64, "Photo transmise avant confirmation");
          await tel.capture("profil-carre", "Recadrage avant partage avec les parents");
          await toucher("profile_confirm");
        } finally { await fermer(); }
        const photo = await jusqua(async () => (await profil()).jpeg_base64, { delai: 30000, quoi: "la photo du profil" });
        const bytes = Buffer.from(photo, "base64");
        exiger(!bytes.includes("Exif") && !bytes.includes("POSITION-FICTIVE") &&
          bytes.includes(Buffer.from("ffc000110801400140", "hex")), "Carré 320 px sans EXIF attendu");
        await toucher("profile_remove");
        await jusqua(async () => (await profil()).jpeg_base64 === null, { delai: 20000, quoi: "le retrait" });
        return "Photo confirmée, recadrée, sans EXIF, retirée par Léa.";
      } finally {
        await tel.shell("rm -f /sdcard/Pictures/profil-fictif.jpg", { tolere: true });
        await ouvrirOnglet(tel, "nav_home");
      }
    });
  },
};
