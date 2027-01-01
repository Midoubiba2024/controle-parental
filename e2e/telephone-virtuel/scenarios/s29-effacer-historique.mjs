// LOT 25 — Effacer tout ou partie des historiques, depuis la VRAIE console.
// Joué juste après S24 : Léa a des SOS clos (S10, S24 avec messages, photo et
// positions SOS) et des positions (S09, S24).
//   S29.1 SOS clos effacés dans « Sécurité / SOS » (sélection + confirmation) : en
//         base, SOS, messages, photos (image comprise), positions SOS, relais et
//         alertes sont partis ; consents et journal intacts.
//   S29.2 Positions effacées dans « Localisation » (tous les jours, par jour).
//   S29.3 Après la synchro de l'appareil (appli relancée, règles relues, demande de
//         position) : rien d'effacé ne revient.
//   S29.4 « Mon journal » de Léa affiche la ligne d'effacement (sans contenu).
//   S29.5 L'enfant rappuie sur SOS peu après : une NOUVELLE alerte part (le téléphone se
//         souvient encore du SOS effacé, et son identifiant est ignoré par le serveur).
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua } from "../lib/outils.mjs";
import { motifAppli as M, texteAppli as T } from "../lib/textes.mjs";
import { exiger, relireLesRegles, attendreEcranPrincipal, ouvrirOnglet, commander } from "./commun.mjs";
import { cloreSos } from "./s10-sos.mjs";

export default {
  id: "S29",
  titre: "Effacer tout ou partie des historiques (LOT 25)",
  fonctions: {
    "S29.1": "Console → Sécurité / SOS : les SOS clos de Léa sont sélectionnés puis effacés après confirmation ; ils partent avec leurs messages, photos, positions, relais et alertes ; consents et journal intacts",
    "S29.2": "Console → Localisation : toutes les positions de Léa sont effacées (sélection des jours, confirmation)",
    "S29.3": "Après la synchro de l'appareil (appli relancée, règles relues, demande de position), rien d'effacé ne revient",
    "S29.4": "« Mon journal » de Léa affiche « Ton parent a effacé des éléments de l'historique », avec le nombre et le type",
    "S29.5": "Le SOS que le téléphone suivait vient d'être effacé : un nouvel appui sur SOS envoie bien une nouvelle alerte",
  },

  async executer({ tel, base, verifier, etat, journal, console: consoleParent, ...ctx }) {
    const cible = etat.lea;
    const enfant = cible.enfantId;
    const page = consoleParent?.page;
    const vue = async (v) => {
      await page.evaluate((x) => localStorage.setItem("cp.view", x), v);
      await page.reload();
    };
    // Confirmation de la barre d'effacement : aperçu, puis « Effacer définitivement ».
    const confirmer = async (carte) => {
      const boite = carte.locator(".confirm-box");
      await boite.getByText("Effacer définitivement ?").waitFor({ timeout: 20_000 });
      await boite.getByText(/définitif/).waitFor({ timeout: 20_000 });
      const texte = await boite.innerText();
      const bouton = boite.getByRole("button", { name: /^Effacer définitivement \d+/ });
      await bouton.waitFor({ timeout: 20_000 });
      return { texte, valider: () => bouton.click() };
    };
    let effaceA = null;
    let sosEffaces = [];

    // Point de départ CALME. Le scénario précédent (S27, LOT 24) clôt son SOS juste avant :
    // le téléphone met jusqu'à 15 s à le voir et envoie encore des positions SOS « en
    // direct ». Une position prise avant l'effacement mais reçue après est une donnée
    // NOUVELLE (jamais écartée pour un SOS), pas une donnée effacée qui revient : on attend
    // qu'aucun SOS ne soit ouvert et que plus aucune position n'arrive pendant 30 s.
    exiger(await base.compter("public.sos_events", `child_id = '${enfant}' and status <> 'resolved'`) === 0,
      "Un SOS de Léa est encore ouvert au début de S29 (le scénario précédent doit le clore).");
    let derniere = null, calmeDepuis = Date.now();
    await jusqua(async () => {
      const [r] = await base.lignes(`select max(created_at)::text as t from public.location_fixes where child_id = '${enfant}'`);
      if (r?.t !== derniere) { derniere = r?.t ?? null; calmeDepuis = Date.now(); }
      return Date.now() - calmeDepuis >= 30_000 ? true : null;
    }, { delai: 120_000, pas: 5_000, quoi: "30 s sans nouvelle position de Léa (fin du suivi SOS du scénario précédent)" });

    await verifier("S29.1", async () => {
      exiger(page, "Console parent non ouverte (S01).");
      sosEffaces = (await base.lignes(`select id from public.sos_events where child_id = '${enfant}' and status = 'resolved'`)).map((r) => r.id);
      exiger(sosEffaces.length >= 1, "Aucun SOS clos de Léa à effacer (S10, S24).");
      const ids = sosEffaces.map((i) => `'${i}'`).join(",");
      const avant = {
        notes: await base.compter("public.sos_notes", `sos_id in (${ids})`),
        photos: await base.compter("public.sos_photos", `sos_id in (${ids})`),
        alertes: await base.compter("public.parent_alerts", `source_table = 'sos_events' and source_id in (${ids})`),
        consents: await base.compter("public.consents", `child_id = '${enfant}'`),
        journal: await base.compter("public.audit_log", `subject_child_id = '${enfant}'`),
        effacements: await base.compter("public.audit_log", `subject_child_id = '${enfant}' and action = 'history.erased'`),
      };
      await vue("security");
      const carte = page.locator("#sos-history");
      await carte.waitFor({ timeout: 30_000 });
      await carte.getByLabel("Tout sélectionner (sur ce filtre)").check();
      await carte.getByRole("button", { name: "Supprimer la sélection" }).click();
      const c = await confirmer(carte);
      exiger(new RegExp(`${sosEffaces.length} éléments? (sera|seront) effacés? \\(SOS\\)`).test(c.texte), `Confirmation inattendue : ${c.texte}`);
      await consoleParent.capture("effacer-sos-confirmation", "Effacer les SOS clos : la confirmation dit combien, que c'est définitif, et ce qui part avec", "S29");
      await c.valider();
      // Résultat dans le bandeau de la console : il reste visible même si la liste vidée disparaît.
      await page.getByTestId("dashboard-flash").getByText(/éléments? effacés?\./).waitFor({ timeout: 30_000 });
      effaceA = await base.maintenant();
      const restes = {
        sos: await base.compter("public.sos_events", `id in (${ids})`),
        notes: await base.compter("public.sos_notes", `sos_id in (${ids})`),
        photos: await base.compter("public.sos_photos", `sos_id in (${ids})`),
        images: await base.compter("app.sos_photo_blobs b", `not exists (select 1 from public.sos_photos p where p.id = b.photo_id)`),
        relais: await base.compter("app.sos_relay_outbox", `sos_id in (${ids})`),
        alertes: await base.compter("public.parent_alerts", `source_table = 'sos_events' and source_id in (${ids})`),
      };
      exiger(Object.values(restes).every((n) => n === 0), `Restes après effacement : ${JSON.stringify(restes)}`);
      exiger(await base.compter("public.consents", `child_id = '${enfant}'`) === avant.consents, "Les preuves d'accord ont changé.");
      const lignes = await base.compter("public.audit_log", `subject_child_id = '${enfant}' and action = 'history.erased'`);
      exiger(lignes === avant.effacements + 1 && await base.compter("public.audit_log", `subject_child_id = '${enfant}'`) >= avant.journal + 1,
        `Journal : ${lignes - avant.effacements} ligne(s) « history.erased » ajoutée(s) au lieu d'une (avant ${avant.effacements}, après ${lignes}) ; le journal ne perd jamais de ligne.`);
      await consoleParent.capture("effacer-sos-fait", "SOS clos effacés : seule reste la liste vide (ou le SOS en cours)", "S29");
      return `${sosEffaces.length} SOS clos effacés (avant : ${avant.notes} message(s), ${avant.photos} photo(s), ${avant.alertes} alerte(s)) ; plus aucune ligne liée ; consents intacts ; une ligne de journal ajoutée.`;
    });

    await verifier("S29.2", async () => {
      exiger(page, "Console parent non ouverte (S01).");
      const avant = await base.compter("public.location_fixes", `child_id = '${enfant}'`);
      exiger(avant >= 1, "Aucune position de Léa à effacer (S09, S24).");
      await vue("location");
      const carte = page.locator("#positions-history");
      await carte.waitFor({ timeout: 30_000 });
      await carte.getByLabel("Tout sélectionner (sur ce filtre)").check();
      await carte.getByRole("button", { name: "Supprimer la sélection" }).click();
      const c = await confirmer(carte);
      await consoleParent.capture("effacer-positions-confirmation", "Effacer les positions, jour par jour : confirmation explicite", "S29");
      await c.valider();
      // Résultat dans le bandeau de la console : il reste visible même si la liste vidée disparaît.
      await page.getByTestId("dashboard-flash").getByText(/éléments? effacés?\./).waitFor({ timeout: 30_000 });
      effaceA = await base.maintenant();
      const reste = await base.compter("public.location_fixes", `child_id = '${enfant}'`);
      exiger(reste === 0, `${reste} position(s) de Léa encore en base.`);
      return `${avant} position(s) effacée(s) depuis la console ; plus aucune en base.`;
    });

    await verifier("S29.3", async () => {
      exiger(effaceA, "Rien n'a été effacé (S29.1, S29.2).");
      // Synchro complète de l'appareil : appli relancée, règles relues, puis une demande de
      // position (l'appareil écrit de nouveau dans location_fixes).
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel, { delai: 20_000 });
      await relireLesRegles(tel);
      const demande = await commander({ tel, base, etat, journal, ...ctx }, cible, "locate", {}, { delai: 80_000,
        issuesAttendues: ["location_unavailable", "location_sharing_off", "location_permission_denied"] }).catch((e) => ({ erreur: e.message }));
      await dormir(30_000);
      const ids = sosEffaces.map((i) => `'${i}'`).join(",") || "null";
      const revenus = {
        sos: await base.compter("public.sos_events", `id in (${ids})`),
        notes: await base.compter("public.sos_notes", `sos_id in (${ids})`),
        photos: await base.compter("public.sos_photos", `sos_id in (${ids})`),
        positionsAnciennes: await base.compter("public.location_fixes", `child_id = '${enfant}' and captured_at < '${effaceA}'`),
      };
      exiger(Object.values(revenus).every((n) => n === 0), `Des données effacées sont revenues : ${JSON.stringify(revenus)}`);
      const nouvelles = await base.compter("public.location_fixes", `child_id = '${enfant}' and captured_at >= '${effaceA}'`);
      await tel.capture("apres-effacement", "Après l'effacement et la synchro de l'appareil : l'appli fonctionne normalement");
      return `Après relance, relecture des règles et demande de position (${demande?.statut ?? demande?.erreur ?? "?"}) : aucun SOS, message, photo ni position d'avant l'effacement n'est revenu ; ${nouvelles} position(s) nouvelle(s) reçue(s).`;
    });

    await verifier("S29.4", async () => {
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel);
      await ouvrirOnglet(tel, "mydata_title");
      const entree = await tel.defilerJusqua(T("rights_journal_title"), { paquet: APPLI, tentatives: 14 });
      await tel.toucherPoint(entree.x, entree.y);
      await tel.attendreTexte(T("journal_title"), { paquet: APPLI, delai: 15_000 });
      const ligne = await tel.attendreTexte(T("journal_action_history_erased"), { paquet: APPLI, delai: 30_000 });
      await tel.capture("mon-journal-effacement", "« Mon journal » : ton parent a effacé des éléments de l'historique (nombre et type, jamais le contenu)");
      const textes = tel.textesAffiches(APPLI);
      exiger(textes.some((t) => /effacés? \((SOS|positions)\)/.test(t)), `Le nombre et le type ne sont pas affichés : ${textes.join(" | ").slice(0, 300)}`);
      exiger(!textes.some((t) => /history\.erased|history_erased/.test(t)), "Un code brut d'action est affiché à l'enfant.");
      exiger(await tel.visible(M("journal_by"), { paquet: APPLI }), "L'auteur de l'effacement n'est pas affiché.");
      await tel.accueil().catch(() => {});
      return `« ${ligne.texte} » affiché dans « ${T("journal_title")} », avec le nombre, le type et l'auteur.`;
    });

    try {
      await verifier("S29.5", async () => {
        exiger(sosEffaces.length, "Aucun SOS effacé (S29.1).");
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel, { delai: 20_000 });
        await ouvrirOnglet(tel, "nav_home");
        const t0 = await base.maintenant();
        const bouton = await tel.defilerJusqua(M("sos_button"), { paquet: APPLI });
        await tel.toucherPoint(bouton.x, bouton.y);
        const nouveau = await jusqua(async () => (await base.lignes(`select id, status from public.sos_events
            where device_id = '${cible.appareilId}' and created_at > '${t0}'`)).find((e) => e.status === "active"),
          { delai: 20_000, quoi: "une NOUVELLE alerte SOS après l'effacement de la précédente" });
        await tel.capture("sos-apres-effacement", "Historique des SOS effacé par le parent : un nouvel appui envoie bien une nouvelle alerte");
        exiger(!sosEffaces.includes(nouveau.id), "Le SOS effacé est revenu au lieu d'une nouvelle alerte.");
        return `Après l'effacement des SOS, un nouvel appui crée l'alerte ${nouveau.id.slice(0, 8)}… (active).`;
      });
    } finally {
      await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
      await tel.accueil().catch(() => {});
    }
  },
};
