import { APPLI, JEU } from "../lib/telephone.mjs";
import { jusqua } from "../lib/outils.mjs";
import { exiger, attendreEcranPrincipal, ouvrirEtAttendrePause, ouvrirSansPause } from "./commun.mjs";
import { appairerParApi } from "../lib/parent.mjs";
import { motifAppli as M, estTexte } from "../lib/textes.mjs";

const HEURE = 3_600_000;

/** Limite de temps commune au téléphone et à la tablette de Léa (migrations 0100 et 0119). */
export default {
  id: "S36",
  titre: "Limite de temps commune au téléphone et à la tablette",
  fonctions: {
    "S36.1": "Temps du jour épuisé sur la tablette : le jeu se met en pause sur le téléphone, qui dit à l'enfant que l'autre appareil compte",
    "S36.2": "Le parent choisit une limite par appareil : le jeu s'ouvre de nouveau, et le temps de la tablette n'est plus gardé",
    "S36.3": "Appareil retiré dans la journée (application réinstallée) : le temps déjà relevé ce jour-là compte encore, et l'enfant le lit sur son accueil",
  },

  async executer({ tel, base, reglages, verifier, etat }) {
    const { url, cle } = reglages;
    const lea = etat.lea;
    const cible = { ...lea, paquet: JEU };
    const [avant] = await base.lignes(`select shared_limit, daily_limit_minutes from public.access_policies where child_id = '${lea.enfantId}'`);
    let tablette = null;
    try {
      await verifier("S36.1", async () => {
        const code = await etat.parent.genererCode(lea.familleId, lea.enfantId);
        tablette = await appairerParApi(url, cle, code.code, "Tablette fictive de Léa");
        exiger(tablette.resultat.device_id, `La tablette n'a pas pu être appairée : ${JSON.stringify(tablette.resultat)}`);
        await etat.parent.politique(cible, { shared_limit: true, daily_limit_minutes: 900 });
        // La tablette dit : 4 heures de jeu aujourd'hui. Le téléphone, lui, a une limite de 3 heures.
        const r = await fetch(`${url}/rest/v1/rpc/usage_share`, {
          method: "POST",
          headers: { apikey: cle, "Content-Type": "application/json", Authorization: `Bearer ${tablette.jeton}` },
          body: JSON.stringify({ p_device: tablette.resultat.device_id, p_day: await tel.jour(), p_counted_ms: 4 * HEURE, p_by_category: { game: 4 * HEURE }, p_by_app: { [JEU]: 4 * HEURE } }),
        });
        exiger(r.ok, `Temps de la tablette refusé : HTTP ${r.status} ${await r.text()}`);
        await ouvrirSansPause(tel, { duree: 4_000 });
        await etat.parent.regleAppli(cible, "limit", 180);
        await jusqua(() => tel.ecranPause(), { delai: 60_000, pas: 1_000, quoi: "l'écran de pause (temps passé sur la tablette)" });
        const pause = await ouvrirEtAttendrePause(tel);
        await tel.capture("limite-commune-pause", "Trois heures de jeu par jour, quatre déjà passées sur la tablette : le jeu est en pause sur le téléphone");
        exiger(pause.textes.some((t) => estTexte(t, "block_reason_limit_app")), `Explication inattendue : ${pause.textes.join(" | ")}`);
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await jusqua(() => tel.visible(M("home_other_devices"), { paquet: APPLI }), { delai: 40_000, quoi: "le temps passé sur l'autre appareil, dit à l'enfant sur son accueil" });
        await tel.capture("limite-commune-accueil", "Accueil de Léa : le temps passé sur son autre appareil compte aussi");
        const [garde] = await base.lignes(`select count(*)::int as n from app.device_day_usage where child_id = '${lea.enfantId}'`);
        exiger(garde.n === 2, `${garde.n} ligne(s) de temps commun au lieu de 2 (téléphone et tablette).`);
        return "Limite de 3 h, 4 h passées sur la tablette : le jeu se met en pause sur le téléphone.";
      });

      await verifier("S36.2", async () => {
        exiger(tablette, "La tablette n'a pas pu être appairée.");
        await etat.parent.politique(cible, { shared_limit: false });
        await jusqua(async () => (await base.compter("app.device_day_usage", `child_id = '${lea.enfantId}'`)) === 0, { delai: 60_000, quoi: "le temps commun effacé après le choix du parent" });
        await ouvrirSansPause(tel, { duree: 12_000 });
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        exiger(!(await tel.visible(M("home_other_devices"), { paquet: APPLI })), "L'accueil parle encore de l'autre appareil alors que chacun a sa limite.");
        return "Limite par appareil : le jeu s'ouvre de nouveau et plus aucun temps commun n'est gardé.";
      });

      await verifier("S36.3", async () => {
        exiger(tablette, "La tablette n'a pas pu être appairée.");
        const ancien = tablette.resultat.device_id;
        // Ce que le parent voit déjà dans sa console : 4 heures de jeu aujourd'hui, puis l'appareil est retiré.
        await base.executer(`insert into public.usage_daily (family_id, child_id, device_id, day, package_name, category, total_foreground_ms)
          values ('${lea.familleId}', '${lea.enfantId}', '${ancien}', '${await tel.jour()}', '${JEU}', 'game', ${4 * HEURE})`);
        await etat.parent.retirerAppareil(ancien);
        await etat.parent.politique(cible, { shared_limit: true });
        await ouvrirEtAttendrePause(tel, { delai: 60_000 });
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await jusqua(() => tel.visible(M("home_earlier_today"), { paquet: APPLI }), { delai: 40_000, quoi: "le temps d'avant la nouvelle installation, dit à l'enfant sur son accueil" });
        await tel.capture("limite-apres-reinstallation", "Accueil de Léa : le temps déjà utilisé aujourd'hui avant la nouvelle installation compte aussi");
        exiger(!(await tel.visible(M("home_other_devices"), { paquet: APPLI })), "L'accueil parle d'un autre appareil alors que Léa n'en a plus d'autre.");
        exiger((await base.compter("app.device_day_usage", `child_id = '${lea.enfantId}'`)) === 0, "Un temps commun est gardé alors que Léa n'a qu'un appareil.");
        return "Quatre heures relevées avant le retrait de l'appareil : la limite de 3 heures reste atteinte.";
      });
    } finally {
      if (tablette?.resultat?.device_id) await base.executer(`delete from public.usage_daily where device_id = '${tablette.resultat.device_id}'`).catch(() => {});
      await etat.parent.retirerRegleAppli(cible).catch(() => {});
      if (tablette?.resultat?.device_id) await etat.parent.retirerAppareil(tablette.resultat.device_id).catch(() => {});
      await etat.parent.politique(cible, { shared_limit: avant?.shared_limit ?? true, daily_limit_minutes: avant?.daily_limit_minutes ?? null }).catch(() => {});
      await tel.accueil().catch(() => {});
    }
  },
};
