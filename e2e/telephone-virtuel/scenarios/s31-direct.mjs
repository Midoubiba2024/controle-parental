// LOT 30 — Mode direct (docs/27-DIRECT.md), avec la VRAIE console et le téléphone de Léa.
// Joué juste après S21 (relevés).
//   S31.1 : console ouverte, l'enfant le lit dans « Mes données ».
//   S31.2 : console quittée, le téléphone revient seul à la fréquence choisie.
//   S31.3 et S31.4 : console rouverte, premier relevé puis un par minute.
//   S31.5 et S31.6 : page « Règles d'accès », commandes et arrêt de la sonnerie rapides.
//   S31.7 : écran éteint, délai mesuré et rapporté sans promesse.
// La fréquence choisie est de 60 minutes : un relevé plus rapproché ne peut venir que du direct.
// Les délais sont ceux du SERVEUR (created_at, acked_at, last_report_at, ring_ended_at) : ni
// l'horloge du téléphone ni le pas de lecture de l'essai n'y entrent.
// La console, ouverte depuis S01, sert encore après : elle est quittée (page vide), rouverte,
// puis remise comme trouvée.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, resteAbsent } from "../lib/outils.mjs";
import { motifAppli as M } from "../lib/textes.mjs";
import { exiger, commander, etatCommande, STATUTS_FINAUX, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";

const virgule = (n) => String(n).replace(".", ",");
const ko = (octets) => `${virgule((octets / 1024).toFixed(1))} Ko`;

/** Octets échangés par l'appli depuis le démarrage du téléphone (compteurs d'Android) ; [illisible] : ce qu'Android a répondu. */
async function octetsAppli(tel) {
  const uid = /uid:(\d+)/.exec(await tel.shell(`cmd package list packages -U ${APPLI}`, { tolere: true }))?.[1];
  const brut = await tel.shell("dumpsys netstats", { tolere: true, delai: 30_000 });
  // Table « mAppUidStatsMap », une ligne par appli : uid rxBytes rxPackets txBytes txPackets. Son nom
  // peut paraître avant, avec son seul état (« OK ») : la dernière fois est la bonne.
  const table = brut.split("mAppUidStatsMap").at(-1);
  const m = uid && new RegExp(`^\\s*${uid}\\s+(\\d+)\\s+\\d+\\s+(\\d+)\\s+\\d+\\s*$`, "m").exec(table);
  return m ? { recus: Number(m[1]), envoyes: Number(m[2]), a: Date.now() }
    : { illisible: `uid ${uid} ; ${brut.length} caractères ; ${table.slice(0, 200).replace(/\s+/g, " ")}` };
}

/** Trafic par minute entre deux lectures d'octetsAppli. */
function parMinute(avant, apres) {
  if (!avant || !apres || avant.illisible || apres.illisible) return null;
  const minutes = (apres.a - avant.a) / 60_000;
  return { recus: (apres.recus - avant.recus) / minutes, envoyes: (apres.envoyes - avant.envoyes) / minutes, minutes };
}

export default {
  id: "S31",
  titre: "Direct : console ouverte, relevé chaque minute et commandes rapides (LOT 30)",
  fonctions: {
    "S31.1": "Console du parent ouverte : l'enfant le lit dans « Mes données » (phrase permanente, et ligne « En ce moment… » tant que c'est vrai)",
    "S31.2": "Console quittée : le téléphone revient seul à la fréquence choisie (60 min), plus aucun relevé, et la ligne « En ce moment… » disparaît",
    "S31.3": "Console rouverte : premier relevé en moins de 90 secondes, alors que la fréquence choisie est de 60 min",
    "S31.4": "Puis un relevé par minute, que la console affiche toute seule (« en direct ») ; la fréquence choisie ne change pas",
    "S31.5": "Page « Règles d'accès » ouverte : chaque commande est exécutée en moins de 5 secondes",
    "S31.6": "« Arrêter la sonnerie » depuis la console : le téléphone se tait en moins de 3 secondes",
    "S31.7": "Écran éteint : la commande est exécutée, au plus tard au réveil (délai mesuré, rapporté sans promesse)",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    exiger(ctx.console?.page, "Console parent non ouverte (S01 incomplet).");
    const { page, adresse } = ctx.console;
    const { parent } = etat;
    const cible = etat.lea;

    // --- Ce que dit le serveur -----------------------------------------------------------
    const telephone = async () => (await base.lignes(
      `select applied_interval_min, last_report_at, direct_ack_at from public.device_report_state where device_id = '${cible.appareilId}'`))[0] ?? {};
    const releveApres = async (depuis) => {
      const { last_report_at: t } = await telephone();
      return t && Date.parse(t) > Date.parse(depuis) ? t : null;
    };
    /** Temps restant du direct (secondes) : relevé chaque minute, commandes rapides. */
    const direct = async () => {
      const [l] = await base.lignes(
        `select greatest(0, extract(epoch from live_until - now())) as releves, greatest(0, extract(epoch from fast_until - now())) as commandes
           from app.parent_watch where child_id = '${cible.enfantId}'`);
      return { releves: Number(l?.releves ?? 0), commandes: Number(l?.commandes ?? 0) };
    };
    const secondes = (de, a) => Math.round((Date.parse(a) - Date.parse(de)) / 100) / 10;
    const regler = (minutes) => parent.rpc("set_report_interval", { p_child: cible.enfantId, p_minutes: minutes });
    /** Envoie une commande, attend son compte rendu et rend son délai (secondes). */
    const delaiCommande = async (type) => {
      const { id } = await commander(ctx, cible, type);
      const [{ s }] = await base.lignes(`select round(extract(epoch from acked_at - created_at)::numeric, 1) as s from public.commands where id = '${id}'`);
      return Number(s);
    };

    // --- Poids des échanges de la console (requêtes de la page vers la base) ---------------
    const echanges = [];
    const noter = async (requete) => {
      const { pathname } = new URL(requete.url());
      if (!pathname.startsWith("/rest/v1/")) return;
      const a = Date.now();
      const t = await requete.sizes().catch(() => null);
      if (t) echanges.push({ quoi: pathname.slice("/rest/v1/".length), a, octets: t.requestHeadersSize + t.requestBodySize + t.responseHeadersSize + t.responseBodySize });
    };
    const poids = (liste) => {
      const parNom = new Map();
      for (const e of liste) { const n = parNom.get(e.quoi) ?? { fois: 0, octets: 0 }; n.fois++; n.octets += e.octets; parNom.set(e.quoi, n); }
      const total = liste.reduce((s, e) => s + e.octets, 0);
      return `${liste.length} requêtes, ${ko(total)} (${[...parNom].sort((x, y) => y[1].octets - x[1].octets).map(([nom, n]) => `${nom} ×${n.fois} ${ko(n.octets)}`).join(", ")})`;
    };

    // --- État trouvé, à remettre à la fin --------------------------------------------------
    if (!page.url().startsWith(adresse)) await page.goto(adresse);
    const vue = await page.evaluate(() => localStorage.getItem("cp.view"));
    const [reglage] = await base.lignes(`select interval_min from public.report_settings where child_id = '${cible.enfantId}'`);
    let enPause = false;

    try {
      etape("le parent choisit un relevé toutes les 60 minutes : tout relevé plus rapproché vient du direct");
      await regler(60);

      let declaration = null;
      await verifier("S31.1", async () => {
        // Un geste du parent : après 10 minutes sans geste, la console s'est mise en pause.
        await page.mouse.move(500, 400);
        await page.mouse.move(560, 420);
        await jusqua(async () => (await direct()).releves > 0, { delai: 30_000, quoi: "le battement de la console ouverte" });
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "mydata_title");
        const regle = await tel.defilerJusqua(M("report_direct_rule"), { paquet: APPLI });
        const ligne = await tel.attendreTexte(M("report_direct_now"), { paquet: APPLI, delai: 30_000 });
        await tel.capture("direct-mes-donnees", "Mes données : console d'un parent ouverte, relevé environ chaque minute");
        declaration = (await telephone()).direct_ack_at ?? null;
        exiger(declaration, "L'appli n'a pas déclaré au serveur qu'elle connaît le mode direct.");
        return `« ${ligne.texte} » — et, toujours affiché : « ${regle.texte} ».`;
      });

      // Le téléphone reste posé sur cet écran jusqu'à S31.4 : aucun geste ne provoque de relevé.
      let repos = null;
      await verifier("S31.2", async () => {
        await page.evaluate(() => localStorage.setItem("cp.view", "overview"));
        await page.goto("about:blank");
        const quittee = await base.maintenant();
        await jusqua(async () => (await direct()).releves === 0, { delai: 100_000, pas: 3_000, quoi: "la fin du direct (90 secondes au plus après le dernier battement)" });
        const fin = await base.maintenant();
        const avant = await octetsAppli(tel);
        // Un relevé commencé juste avant la fin peut encore arriver (15 s de marge). En une minute
        // et demie, un téléphone resté en direct en aurait envoyé un autre.
        const calme = await resteAbsent(() => releveApres(new Date(Date.parse(fin) + 15_000).toISOString()), { duree: 90_000, pas: 5_000 });
        repos = parMinute(avant, await octetsAppli(tel));
        const etatFinal = await telephone();
        exiger(calme, `Un relevé est encore arrivé ${secondes(fin, etatFinal.last_report_at)} s après la fin du direct, pour une fréquence choisie de 60 min.`);
        exiger(etatFinal.applied_interval_min === 60, `Fréquence appliquée par le téléphone : ${etatFinal.applied_interval_min} min au lieu de 60.`);
        await tel.attendreTexte(M("report_direct_rule"), { paquet: APPLI, delai: 5_000 });
        exiger(!(await tel.visible(M("report_direct_now"), { paquet: APPLI })), "« En ce moment, tes parents ont leur application ouverte » reste affiché alors que la console est quittée.");
        return `Direct terminé ${virgule(secondes(quittee, fin))} s après avoir quitté la console ; aucun relevé pendant la minute et demie suivante ; fréquence appliquée : 60 min.`;
      });

      let ouverte = null;
      let premier = null;
      page.on("requestfinished", noter);
      await verifier("S31.3", async () => {
        const t0 = await base.maintenant();
        ouverte = Date.now();
        await page.goto(adresse);
        premier = await jusqua(() => releveApres(t0), { delai: 90_000, pas: 2_000, quoi: "un relevé après l'ouverture de la console" });
        const delai = secondes(t0, premier);
        exiger(delai < 90, `Premier relevé ${delai} s après l'ouverture de la console.`);
        await tel.attendreTexte(M("report_direct_now"), { paquet: APPLI, delai: 10_000 });
        return `Premier relevé reçu ${virgule(delai)} s après l'ouverture de la console, sans aucun geste sur le téléphone ; la ligne « En ce moment… » est revenue.`;
      });

      await verifier("S31.4", async () => {
        exiger(premier, "Pas de premier relevé (S31.3).");
        const avant = await octetsAppli(tel);
        const debut = Date.now();
        const pastille = page.locator(".status-pill");
        await pastille.getByText(/Nouveau relevé environ chaque minute/).waitFor({ timeout: 45_000 });
        const affiche = Math.round((Date.now() - ouverte) / 1000);
        const second = await jusqua(() => releveApres(premier), { delai: 90_000, pas: 2_000, quoi: "le relevé suivant (une minute plus tard)" });
        const apres = await octetsAppli(tel);
        const enDirect = parMinute(avant, apres);
        const ecart = secondes(premier, second);
        exiger(ecart >= 45 && ecart <= 90, `Deux relevés à ${ecart} s d'écart au lieu d'environ une minute.`);
        const texte = (await pastille.innerText()).replace(/\s+/g, " ").trim();
        exiger(/Nouveau relevé environ chaque minute/.test(texte), `La pastille de la console ne dit plus que les relevés arrivent : « ${texte} ».`);
        await ctx.console.capture("direct", "Console : relevé reçu et affiché tout seul, « nouveau relevé environ chaque minute »", "S31");
        // Une lecture à l'ouverture, puis au moins une autre à l'arrivée d'un relevé, page intouchée.
        const lectures = echanges.filter((e) => e.quoi === "usage_daily").length;
        exiger(lectures >= 2, `Le temps d'écran n'a été lu que ${lectures} fois : la console n'a rien relu à l'arrivée d'un relevé.`);
        const t = await telephone();
        exiger(t.applied_interval_min === 60, `Le téléphone annonce une fréquence de ${t.applied_interval_min} min : la fréquence choisie (60 min) ne doit pas changer.`);
        exiger(t.direct_ack_at === declaration, `La déclaration du mode direct a été renvoyée (${declaration} puis ${t.direct_ack_at}) : une seule fois suffit.`);

        journal(`      poids, console, ouverture jusqu'au premier relevé : ${poids(echanges.filter((e) => e.a < debut))}`);
        journal(`      poids, console, de ce relevé au suivant : ${poids(echanges.filter((e) => e.a >= debut))}`);
        const releve = repos && enDirect
          ? { envoyes: (enDirect.envoyes - repos.envoyes) * enDirect.minutes, recus: (enDirect.recus - repos.recus) * enDirect.minutes } : null;
        journal(releve
          // Depuis le 27/12/2026, la console ouverte depuis moins de 3 min 30 demande aussi la relève des
          // commandes toutes les 3 s (docs/27-DIRECT.md, § 11) : cette mesure la compte avec le relevé.
          ? `      poids, téléphone (compteurs d'Android) : console quittée ${ko(repos.envoyes)} envoyés et ${ko(repos.recus)} reçus par minute ; en direct ${ko(enDirect.envoyes)} et ${ko(enDirect.recus)} ; soit pour un relevé, relève rapide des commandes comprise, environ ${ko(releve.envoyes)} envoyés et ${ko(releve.recus)} reçus`
          : `      poids, téléphone : compteurs d'Android illisibles (${avant.illisible ?? apres.illisible ?? "console quittée"})`);
        return `Relevé suivant ${virgule(ecart)} s après le premier ; premier relevé affiché dans la console ${affiche} s après son ouverture, sans rien toucher : « ${texte} ».`;
      });

      let rapide = false;
      await verifier("S31.5", async () => {
        await page.locator("nav button, nav a, aside button, aside a").filter({ hasText: /Règles & pauses|Règles d[’']accès/ }).first().click();
        await jusqua(async () => (await direct()).commandes > 0, { delai: 20_000, pas: 1_000, quoi: "le battement de la page « Règles & pauses »" });
        // Témoin (« Reprendre », sans effet ici) : relevé au plus tard par le cycle normal de 15 s,
        // qui lit le signal juste après les commandes. Une fois exécuté, le mode rapide est en place.
        const temoin = await delaiCommande("resume");
        rapide = true;
        const delais = [];
        for (const type of ["pause", "resume", "pause", "resume"]) {
          if (type === "pause") enPause = true;
          delais.push(await delaiCommande(type));
          if (type === "resume") enPause = false;
        }
        const liste = delais.map(virgule).join(" s, ");
        exiger(delais.every((d) => d < 5), `Commandes exécutées en ${liste} s : 5 secondes au plus attendues, page « Règles d'accès » ouverte.`);
        return `Quatre commandes exécutées en ${liste} s (la toute première, envoyée dès l'ouverture de la page : ${virgule(temoin)} s).`;
      });

      await verifier("S31.6", async () => {
        exiger(rapide, "La page « Règles & pauses » n'a pas pu mettre en place les commandes rapides (S31.5).");
        await tel.shell("cmd notification set_dnd off", { tolere: true });
        const instant = page.getByTestId("regles-instant");
        await instant.waitFor({ timeout: 20_000 });
        if ((await instant.getAttribute("open")) === null) await instant.locator("> summary").click();
        const t0 = await base.maintenant();
        await instant.getByRole("button", { name: "Faire sonner", exact: true }).click();
        await jusqua(async () => (await tel.sonnerie()).lecteurs.length > 0, { delai: 30_000, pas: 500, quoi: "la sonnerie du téléphone" });
        await instant.getByRole("button", { name: "Arrêter la sonnerie" }).click({ timeout: 20_000 });
        const fin = await jusqua(async () => (await base.lignes(
          `select r.ring_end_reason as raison, round(extract(epoch from r.ring_ended_at - arret.created_at)::numeric, 1) as delai
             from public.commands arret
             join public.commands sonnerie on sonnerie.device_id = arret.device_id and sonnerie.type = 'ring' and sonnerie.created_at > '${t0}'
             join public.command_receipts r on r.command_id = sonnerie.id
            where arret.device_id = '${cible.appareilId}' and arret.type = 'ring_stop' and arret.created_at > '${t0}' and r.ring_ended_at is not null`))[0],
          { delai: 45_000, pas: 2_000, quoi: "l'heure de fin de la sonnerie" });
        exiger(fin.raison === "parent", `Sonnerie arrêtée, mais pas par le parent : ${fin.raison}.`);
        exiger(Number(fin.delai) < 3, `Sonnerie arrêtée ${fin.delai} s après la demande du parent (moins de 3 attendues).`);
        exiger((await tel.sonnerie()).lecteurs.length === 0, "Le téléphone sonne encore après l'arrêt demandé par le parent.");
        await page.getByText("Sonnerie arrêtée par vous.").first().waitFor({ timeout: 30_000 });
        return `Sonnerie arrêtée ${virgule(fin.delai)} s après l'appui sur « Arrêter la sonnerie » (heures du serveur) ; la console affiche « Sonnerie arrêtée par vous. »`;
      });

      await verifier("S31.7", async () => {
        await tel.accueil();
        await tel.shell("input keyevent KEYCODE_SLEEP");
        await jusqua(async () => /mWakefulness=(Asleep|Dozing)/.test(await tel.shell("dumpsys power | grep -m1 mWakefulness=", { tolere: true })),
          { delai: 15_000, pas: 1_000, quoi: "l'extinction de l'écran" });
        const [{ id }] = await parent.commande(cible, "resume");
        const finie = async () => { const e = await etatCommande(base, id); return STATUTS_FINAUX.includes(e.statut) ? e : null; };
        const eteint = await jusqua(finie, { delai: 60_000, pas: 1_000, quoi: "la commande, écran éteint" }).catch(() => null);
        await tel.reveiller();
        const fin = eteint ?? await jusqua(finie, { delai: 30_000, quoi: "l'exécution de la commande au réveil du téléphone" });
        exiger(fin.statut === "acked", `Commande : ${fin.statut}${fin.resultat ? ` (${fin.resultat})` : ""}.`);
        const [{ s }] = await base.lignes(`select round(extract(epoch from acked_at - created_at)::numeric, 1) as s from public.commands where id = '${id}'`);
        return `${eteint ? "Écran éteint" : "Rien en 60 s écran éteint, puis exécutée au réveil"} : commande exécutée ${virgule(s)} s après son envoi. Mesure sur un téléphone virtuel branché : un vrai téléphone en veille peut mettre plus longtemps, rien n'est promis.`;
      });
    } finally {
      page.off("requestfinished", noter);
      await tel.reveiller().catch(() => {});
      await regler(reglage?.interval_min ?? 15).catch((e) => journal(`      !! après S31 : fréquence des relevés non rétablie (${e.message})`));
      if (enPause) await commander(ctx, cible, "resume").catch((e) => journal(`      !! après S31 : ${e.message}`));
      if ((await tel.sonnerie().catch(() => null))?.lecteurs.length) await commander(ctx, cible, "ring_stop").catch((e) => journal(`      !! après S31 : ${e.message}`));
      // La console, ouverte sur la même page qu'au début.
      await page.goto(adresse);
      await page.evaluate((v) => { if (v === null) localStorage.removeItem("cp.view"); else localStorage.setItem("cp.view", v); }, vue);
      await page.reload();
      await tel.accueil();
    }
  },
};
