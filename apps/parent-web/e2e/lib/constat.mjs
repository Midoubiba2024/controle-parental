/* =============================================================================
   Parcours de la console : dire ce que montrait la page quand un contrôle échoue.

   « Timeout … waiting for … » n'explique rien quand l'échec n'arrive que dans la CI :
   la page chargeait-elle encore, affichait-elle une erreur, attendait-elle une réponse ?

       import { constater, suivre } from "./lib/constat.mjs";
       suivre(page);               // dès que la page existe ; une page fermée s'oublie seule
       await constater(dossier);   // dans le « catch » du parcours

   Écrit dans le journal, et une image par page dans `dossier`. Ne change rien au parcours.
   ============================================================================= */
import { join } from "node:path";

const suivies = new Set();

/** Garde les messages d'une page et ses demandes sans réponse, tant qu'elle est ouverte. */
export function suivre(page) {
  const suivi = { page, messages: [], demandes: new Map() };
  const noter = (message) => suivi.messages.push(message.slice(0, 400));
  page.on("framenavigated", (cadre) => { if (cadre === page.mainFrame()) noter(`— page chargée : ${cadre.url()}`); });
  page.on("crash", () => noter("la page a planté"));
  page.on("pageerror", (e) => noter(`erreur JavaScript : ${e.stack ?? e}`));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) noter(`${m.type()} : ${m.text()}`); });
  page.on("request", (r) => suivi.demandes.set(r, Date.now()));
  page.on("requestfinished", (r) => suivi.demandes.delete(r));
  page.on("requestfailed", (r) => {
    suivi.demandes.delete(r);
    const raison = r.failure()?.errorText;
    // Un changement de page interrompt les demandes en cours : ce n'est pas une panne.
    if (raison !== "net::ERR_ABORTED") noter(`demande perdue (${raison}) : ${r.method()} ${r.url()}`);
  });
  page.on("close", () => suivies.delete(suivi));
  suivies.add(suivi);
}

/** Écrit ce que montrent les pages encore ouvertes : adresse, texte affiché, demandes, messages. */
export async function constater(dossier) {
  let n = 0;
  for (const { page, messages, demandes } of suivies) {
    n++;
    const sansReponse = [...demandes].map(([r, depuis]) => `${r.method()} ${r.url().slice(0, 200)} (depuis ${Date.now() - depuis} ms)`);
    let minuteur;
    const vu = await Promise.race([
      page.evaluate(() => {
        const contenu = document.querySelector("main") ?? document.body;
        const uneLigne = (t, max) => t.replace(/\s*\n\s*/g, " | ").trim().slice(0, max);
        const reperes = [...contenu.querySelectorAll("[data-testid]")].map((e) => e.dataset.testid);
        return [
          `${location.href} (${document.readyState}, chargée il y a ${Math.round(performance.now())} ms), vue « ${localStorage.getItem("cp.view")} »`,
          `texte : ${uneLigne(contenu.innerText, 900) || `aucun ; contenu : ${uneLigne(contenu.innerHTML, 300)}`}`,
          `repères présents : ${reperes.slice(0, 12).join(", ") || "aucun"}`,
        ].join("\n    ");
      }).catch(String),
      new Promise((r) => { minuteur = setTimeout(r, 5000, "la page ne répond plus"); }),
    ]);
    clearTimeout(minuteur);
    await page.screenshot({ path: join(dossier, `echec-${n}.png`), timeout: 5000 }).catch(() => {});
    console.error([
      `\n  Au moment de l'échec, page ${n} :`, `    ${vu}`,
      `    demandes sans réponse : ${sansReponse.join(" ; ") || "aucune"}`,
      "    derniers messages :", ...(messages.length ? messages.slice(-15) : ["aucun"]).map((m) => `      ${m}`),
    ].join("\n"));
  }
}
