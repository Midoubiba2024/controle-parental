import { Parent, appairerParApi } from "../lib/parent.mjs";
import { exiger } from "./commun.mjs";
import { avecFenetreInscription } from "../lib/inscriptions.mjs";
import { nePour } from "./s01-appairage.mjs";

const TABLES = ["families", "children", "devices", "usage_daily", "app_inventory", "device_status", "app_rules", "commands",
  "requests", "audit_log", "location_fixes", "pairing_codes", "messages", "time_grants", "sos_events", "access_policies",
  "parent_alerts"];   // LOT 14 : alertes au parent (SOS compris)

export default {
  id: "S16",
  titre: "Cloisonnement entre familles et entre enfants",
  fonctions: {
    "S16.1": "Un parent d'une autre famille ne voit rien de la famille DURAND",
    "S16.2": "Un parent d'une autre famille ne peut ni commander ni régler l'appareil de Léa",
    "S16.3": "L'appareil d'un autre enfant de la famille (Hugo) ne lit ni les règles ni les données de Léa",
    "S16.4": "Un visiteur sans compte ne lit rien",
  },

  async executer({ base, reglages, verifier, etat, journal }) {
    const { url, cle } = reglages;
    const lea = etat.lea;
    const parent = etat.parent;
    // De quoi lire : une règle et un message pour Léa (en plus de tout ce que les essais ont déjà produit).
    await parent.regleAppli({ ...lea, paquet: "fr.exemple.appli.interdite" }, "block");
    await parent.message(lea, "Message réservé à Léa");

    let autre = null;
    await verifier("S16.1", async () => {
      // LOT 22 : parent fictif sans invitation → fenêtre d'inscription ouverte EXPLICITEMENT (journal).
      autre = await avecFenetreInscription({ base, journal, etat }, "création du compte de autre.parent@exemple.fr (S16)",
        () => Parent.inscrire(url, cle, "autre.parent@exemple.fr", "Autre-mot-de-passe-fictif-2026"));
      await autre.creerFamille("MARTIN");
      let vues = 0;
      for (const table of TABLES) {
        const r = await autre.rest(`${table}?select=*`, { brut: true });
        const lignes = Array.isArray(r.donnees) ? r.donnees : [];   // un refus de lecture est aussi une réussite
        const fuites = lignes.filter((l) => (l.family_id ?? l.id) === lea.familleId);
        exiger(fuites.length === 0, `Le parent de la famille MARTIN lit ${fuites.length} ligne(s) de la famille DURAND dans « ${table} ».`);
        vues += lignes.length;
      }
      const durand = await base.compter("public.usage_daily", `family_id = '${lea.familleId}'`);
      return `${TABLES.length} tables interrogées par un parent de la famille MARTIN : aucune ligne de la famille DURAND (qui en a pourtant, dont ${durand} de temps d'écran) ; il ne voit que ses ${vues} propres lignes.`;
    });

    await verifier("S16.2", async () => {
      exiger(autre, "Le second parent n'a pas pu être créé.");
      const cibleLea = { familleId: lea.familleId, enfantId: lea.enfantId, appareilId: lea.appareilId };
      const commande = await autre.rest("commands", { methode: "POST", brut: true, corps: { family_id: lea.familleId, child_id: lea.enfantId, device_id: lea.appareilId, type: "pause", payload: {} } });
      exiger(commande.statut >= 400, `Commande acceptée (HTTP ${commande.statut}) pour un appareil d'une autre famille.`);
      const regle = await autre.rest("app_rules", { methode: "POST", brut: true, corps: { family_id: cibleLea.familleId, child_id: cibleLea.enfantId, target_type: "package", target_value: "x.y", action: "block" } });
      exiger(regle.statut >= 400, `Règle acceptée (HTTP ${regle.statut}) pour un enfant d'une autre famille.`);
      await autre.rest(`devices?id=eq.${lea.appareilId}`, { methode: "PATCH", brut: true, corps: { revoked_at: new Date().toISOString() } });
      const actif = await base.compter("public.devices", `id = '${lea.appareilId}' and revoked_at is null`);
      exiger(actif === 1, "Un parent étranger a pu retirer l'appareil de Léa.");
      const code = await autre.rest("rpc/pairing_start", { methode: "POST", brut: true, corps: { p_family_id: lea.familleId, p_child_id: lea.enfantId, p_mode: "standard" } });
      exiger(code.statut >= 400, "Un parent étranger a pu générer un code d'appairage pour Léa.");
      // Commande forgée : famille et enfant de l'autre parent, mais APPAREIL de Léa (corrigé par la migration 0023).
      const [martin] = await autre.lire("families", "select=id");
      const [enfantMartin] = await autre.inserer("children", { family_id: martin.id, display_name: "Jules", age_profile: "young_child" });
      const forgee = await autre.rest("commands", { methode: "POST", brut: true, corps: { family_id: martin.id, child_id: enfantMartin.id, device_id: lea.appareilId, type: "pause", payload: {} } });
      exiger(forgee.statut >= 400, `Commande forgée vers l'appareil de Léa acceptée (HTTP ${forgee.statut}).`);
      for (const table of ["safety_settings", "location_settings", "filter_policy"]) {
        const r = await autre.rest(`${table}?on_conflict=child_id`, { methode: "POST", brut: true, prefer: "resolution=merge-duplicates", corps: { family_id: lea.familleId, child_id: lea.enfantId } });
        exiger(r.statut >= 400, `Réglage « ${table} » de Léa modifiable par un parent étranger (HTTP ${r.statut}).`);
      }
      return `Commande refusée (HTTP ${commande.statut}), commande forgée vers l'appareil de Léa refusée (HTTP ${forgee.statut}), règle et réglages refusés, retrait de l'appareil sans effet, code d'appairage refusé (HTTP ${code.statut}).`;
    });

    await verifier("S16.3", async () => {
      etat.hugoEnfant ??= await parent.creerEnfant(lea.familleId, "Hugo", nePour(12), "preteen");
      const hugo = { familleId: lea.familleId, enfantId: etat.hugoEnfant.id };
      await parent.regleAppli({ ...hugo, paquet: "fr.exemple.appli.de.hugo" }, "block");
      const code = await parent.genererCode(hugo.familleId, hugo.enfantId);
      const tablette = await appairerParApi(url, cle, code.code, "Tablette fictive de Hugo");
      exiger(tablette.resultat.device_id, `La tablette de Hugo n'a pas pu être appairée : ${JSON.stringify(tablette.resultat)}`);
      const siennes = await tablette.lire(`app_rules?child_id=eq.${hugo.enfantId}&select=target_value`);
      exiger(siennes.donnees?.length === 1, `La tablette de Hugo devrait lire sa propre règle (témoin) : ${JSON.stringify(siennes)}`);
      for (const table of ["app_rules", "usage_daily", "app_inventory", "device_status", "location_fixes", "commands", "requests", "messages", "time_grants", "sos_events", "access_policies"]) {
        const r = await tablette.lire(`${table}?child_id=eq.${lea.enfantId}&select=*`);
        exiger(Array.isArray(r.donnees) ? r.donnees.length === 0 : r.statut >= 400, `La tablette de Hugo lit ${r.donnees?.length} ligne(s) de Léa dans « ${table} ».`);
      }
      const toutes = await tablette.lire("app_rules?select=child_id,target_value");
      exiger((toutes.donnees ?? []).every((l) => l.child_id === hugo.enfantId), "Sans filtre, la tablette de Hugo reçoit des règles d'un autre enfant.");
      for (const table of ["safety_signals", "safety_settings", "comm_events", "domain_events", "geofences", "geofence_events", "location_settings", "filter_policy", "filter_rules", "parent_alerts"]) {
        const r = await tablette.lire(`${table}?child_id=eq.${lea.enfantId}&select=*`);
        exiger(Array.isArray(r.donnees) ? r.donnees.length === 0 : r.statut >= 400, `La tablette de Hugo lit ${r.donnees?.length} ligne(s) de Léa dans « ${table} ».`);
      }
      // Constat (sans jugement automatique) : ce qu'un appareil voit des frères et sœurs.
      const fratrie = await tablette.lire(`children?id=eq.${lea.enfantId}&select=display_name,birth_date`);
      const appareils = await tablette.lire(`devices?child_id=eq.${lea.enfantId}&select=id`);
      const vu = (fratrie.donnees?.length ? "le prénom et la date de naissance de Léa" : "") + (appareils.donnees?.length ? `${fratrie.donnees?.length ? " et " : ""}la liste de ses appareils` : "");
      // Nettoyage : la tablette fictive ne reste pas reliée à Hugo.
      await parent.retirerAppareil(tablette.resultat.device_id).catch(() => {});
      await parent.supprimer("app_rules", `child_id=eq.${hugo.enfantId}`).catch(() => {});
      // LOT 15 (0052) : un appareil ne lit plus que le profil et les appareils de SON enfant.
      exiger(!fratrie.donnees?.length && !appareils.donnees?.length,
        `La tablette de Hugo lit ${fratrie.donnees?.length ?? 0} profil(s) et ${appareils.donnees?.length ?? 0} appareil(s) de Léa (LOT 15 : un appareil ne lit que son enfant).`);
      return `La tablette de Hugo lit sa propre règle (témoin) mais aucune règle, aucun temps d'écran, aucune position, aucun message, aucun réglage ni signal de Léa.${vu ? ` À savoir : elle voit ${vu} (membres de la même famille).` : ""}`;
    });

    await verifier("S16.4", async () => {
      for (const table of ["children", "devices", "usage_daily", "location_fixes", "audit_log"]) {
        const r = await fetch(`${url}/rest/v1/${table}?select=*`, { headers: { apikey: cle } });
        const corps = await r.json().catch(() => null);
        exiger(r.status >= 400 || (Array.isArray(corps) && corps.length === 0), `Un visiteur sans compte lit ${corps?.length} ligne(s) dans « ${table} ».`);
      }
      return "Sans session, toutes les lectures sont vides ou refusées.";
    });

    await parent.supprimer("app_rules", `child_id=eq.${lea.enfantId}&target_value=eq.fr.exemple.appli.interdite`).catch(() => {});
  },
};
