// LOT 24 — Ergonomie du SOS côté enfant (défauts constatés en production le 10/12/2026) :
//  - trois appuis rapprochés sur « SOS » avaient créé TROIS épisodes actifs : un appui
//    pendant un SOS en cours doit réutiliser le même épisode, et l'enfant doit le lire ;
//  - un appui sur « Je suis perdu(e) » ne donnait aucun retour visible (la confirmation
//    était plus bas, cachée par le clavier) : 10 messages identiques en 3 s.
// Joué juste après S24 (téléphone de Léa). Le 112 n'est jamais composé.
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir } from "../lib/outils.mjs";
import { texteAppli as T, motifAppli as M, estTexte } from "../lib/textes.mjs";
import { exiger, attendreEcranPrincipal, ouvrirOnglet } from "./commun.mjs";
import { declencherSos, cloreSos } from "./s10-sos.mjs";

/**
 * Simule « 30 secondes plus tard » pour la fenêtre de relance de CE SOS (base locale jetable :
 * les gardes de sos_events sont mises de côté le temps de cette seule écriture).
 */
async function vieillirRelance(base, sosId) {
  await base.executer(`set session_replication_role = replica; update public.sos_events set last_realert_at = now() - interval '31 seconds' where id = '${sosId}'; set session_replication_role = origin;`);
}

/** Élément de l'appli trouvé par son identifiant (testTag), à l'écran maintenant. */
async function parIdentifiant(tel, identifiant) {
  return (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.endsWith(identifiant)) ?? null;
}

export default {
  id: "S27",
  titre: "Ergonomie du SOS : appuis répétés sur SOS et sur un message rapide (LOT 24)",
  fonctions: {
    "S27.1": "Trois appuis rapprochés sur « SOS » : un SEUL épisode, les deux appuis de plus y sont comptés (×2) avec UNE seule nouvelle alerte aux parents ; l'enfant lit que son appui est compté (sans prétendre ses parents prévenus : aucun de leurs téléphones n'est abonné sur le banc) ; la console affiche « a appuyé de nouveau sur SOS (×2, dernier à …) » ; SOS et 112 restent utilisables",
    "S27.4": "Relance au plus une fois par 30 secondes, y compris après « Aide en route ». La réponse apparaît en haut de « Mes règles » et reste sur l’accueil avec SOS et 112.",
    "S27.2": "Appuis répétés sur « Je suis perdu(e) », clavier ouvert : retour « ✓ » immédiat SUR le bouton touché, un SEUL message envoyé, clavier refermé et « Tes messages » à l'écran",
    "S27.3": "Une fois le SOS clos par le parent, un nouvel appui crée bien un NOUVEL épisode (la réutilisation ne bloque jamais un SOS)",
  },

  async executer({ tel, base, verifier, etat, journal, etape, console: ctxConsole }) {
    const cible = etat.lea;
    const episodes = (depuis) => base.lignes(`select id, status from public.sos_events
        where device_id = '${cible.appareilId}' and created_at > '${depuis}' order by created_at`);
    let sos = null;

    try {
      await verifier("S27.1", async () => {
        const t0 = await base.maintenant();
        etape("premier appui sur SOS");
        const affiche = await declencherSos(tel);
        sos = await jusqua(async () => (await episodes(t0))[0], { delai: 15_000, quoi: "le SOS dans la base" });
        sos.t0 = t0;
        // Deuxième et troisième appuis, 9 s puis 2 s plus tard (le rythme du constat : 44, 53, 55 s).
        const bouton = await tel.defilerJusqua(M("sos_button"), { paquet: APPLI });
        await dormir(9_000);
        etape("deuxième et troisième appuis, rapprochés");
        await tel.shell(`input tap ${bouton.x} ${bouton.y}; sleep 2; input tap ${bouton.x} ${bouton.y}`);
        // Banc : aucun téléphone de parent abonné aux alertes → l'appli dit seulement que
        // l'appui est compté (jamais « tes parents sont prévenus à nouveau »).
        const deja = await tel.attendreTexte(M("sos_repress_counted"), { paquet: APPLI, delai: 15_000 }).catch(() => null);
        const pretendu = await tel.chercher(M("sos_repress_alerted"), { paquet: APPLI });
        await tel.capture("sos-deja-lance", "Appuis répétés sur SOS : « Ton SOS est déjà lancé », un seul épisode, le 112 reste proposé");
        // Laisser à d'éventuels envois en retard le temps d'arriver avant de compter.
        await dormir(10_000);
        const tous = await episodes(t0);
        exiger(tous.length === 1, `${tous.length} épisodes SOS créés pour trois appuis (attendu : 1) : ${JSON.stringify(tous)}`);
        const [compte] = await base.lignes(`select repress_count, last_repress_at, last_realert_at from public.sos_events where id = '${sos.id}'`);
        const alertes = await base.compter("public.parent_alerts", `source_id = '${sos.id}' and type = 'sos'`);
        exiger(compte?.repress_count === 2, `Appuis répétés comptés : ${compte?.repress_count} (attendu : 2).`);
        exiger(alertes === 2, `${alertes} alertes « sos » pour ce SOS (attendu : 2 — le SOS, puis UNE relance dans la fenêtre de 30 s).`);
        exiger(deja, `L'enfant ne lit pas « ${T("sos_repress_counted")} » après un nouvel appui.`);
        exiger(!pretendu.length, `L'appli affirme « ${pretendu[0]?.texte} » alors qu'aucun téléphone de parent ne peut recevoir l'alerte.`);
        // Console : le bandeau du SOS en cours montre les appuis répétés.
        const page = ctxConsole?.page;
        let bandeau = null;
        if (page) {
          await page.evaluate(() => localStorage.setItem("cp.view", "security"));
          await page.reload();
          bandeau = await page.locator('[data-testid="sos-repress"]').first().innerText({ timeout: 30_000 }).catch(() => null);
          await page.locator('[data-testid="sos-repress"]').first().scrollIntoViewIfNeeded().catch(() => {});
          await ctxConsole.capture("sos-relance", "Console : « a appuyé de nouveau sur SOS (×2, dernier à …) »", "S27");
        }
        exiger(bandeau && /×2/.test(bandeau), `La console n'affiche pas les appuis répétés : « ${bandeau} »`);
        exiger(await tel.visible(M("sos_call_emergency"), { paquet: APPLI }), "Le bouton d'appel d'urgence (112) n'est plus proposé.");
        const b = (await tel.chercher(M("sos_button"), { paquet: APPLI })).find((e) => e.cliquable);
        exiger(b?.actif, "Le bouton SOS n'est plus utilisable après les appuis répétés.");
        return `Premier appui : « ${affiche} » ; deux appuis de plus : 1 épisode (${tous[0].status}), compteur ×${compte.repress_count}, ${alertes} alertes (SOS + 1 relance) ; l'enfant lit « ${deja.texte} » ; console : « ${bandeau} » ; SOS et 112 utilisables.`;
      });

      await verifier("S27.2", async () => {
        exiger(sos, "Pas de SOS (S27.1).");
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel, { delai: 20_000 });
        await ouvrirOnglet(tel, "nav_home");
        await tel.defilerJusqua(M("sos_extras_add_message"), { paquet: APPLI });
        await tel.toucher(M("sos_extras_add_message"), { paquet: APPLI });
        // Comme sur le vrai téléphone : l'enfant a d'abord touché la zone de texte (clavier ouvert).
        await tel.defilerJusqua(M("sos_extras_text_label"), { paquet: APPLI });
        await tel.toucher(M("sos_extras_text_label"), { paquet: APPLI });
        await dormir(1_000);
        const clavierAvant = await tel.clavierOuvert();
        // Les messages rapides sont AU-DESSUS de la zone de texte : on remonte un peu s'il le faut.
        let rapide = await parIdentifiant(tel, "sos-rapide-lost");
        for (let i = 0; !rapide && i < 4; i++) {
          const { largeur, hauteur } = await tel.taille();
          await tel.shell(`input swipe ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.3)} ${Math.round(largeur / 2)} ${Math.round(hauteur * 0.5)} 300`);
          await dormir(800);
          rapide = await parIdentifiant(tel, "sos-rapide-lost");
        }
        exiger(rapide, `Bouton « ${T("sos_quick_lost")} » introuvable. Textes : ${tel.textesAffiches(APPLI).slice(0, 20).join(" | ")}`);
        etape("cinq appuis rapides sur « Je suis perdu(e) »");
        const t0 = Date.now();
        await tel.shell(Array.from({ length: 5 }, () => `input tap ${rapide.x} ${rapide.y}`).join("; sleep 0.4; "));
        // Retour SUR le bouton : « ✓ … » (pris en compte, puis envoyé), sans défiler.
        // Le texte du bouton porte le retour : on le cherche parmi les éléments de l'appli (le
        // repère testTag peut être posé sur un nœud parent sans texte).
        const retour = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI &&
            [e.texte, e.description].some((x) => (estTexte(x, "sos_quick_feedback_sent") || estTexte(x, "sos_quick_feedback_pending"))
              && estTexte(x, "sos_quick_lost"))) ?? null,
          { delai: 8_000, pas: 500, quoi: "le retour « ✓ » sur le bouton « Je suis perdu(e) »" }).catch(() => null);
        const delaiRetour = (Date.now() - t0) / 1000;
        await tel.capture("sos-message-rapide-retour", "Appuis répétés sur « Je suis perdu(e) » : retour « ✓ » sur le bouton, « Tes messages » à l'écran, clavier refermé");
        const clavierApres = await tel.clavierOuvert();
        const liste = await parIdentifiant(tel, "sos-tes-messages");
        const { hauteur } = await tel.taille();
        await dormir(15_000);
        const notes = await base.lignes(`select quick_code from public.sos_notes where sos_id = '${sos.id}' and quick_code = 'lost'`);
        exiger(retour, `Aucun retour « ✓ » sur le bouton touché. Textes : ${tel.textesAffiches(APPLI).slice(0, 20).join(" | ")}`);
        exiger(notes.length === 1, `${notes.length} messages « Je suis perdu(e) » envoyés pour cinq appuis rapides (attendu : 1).`);
        exiger(!clavierApres, "Le clavier reste ouvert après l'appui sur un message rapide (il cache la confirmation).");
        exiger(liste && liste.y > 0 && liste.y < hauteur * 0.95, `« ${T("sos_extras_sent_title")} » n'est pas à l'écran après l'appui.`);
        return `Clavier ${clavierAvant ? "ouvert" : "fermé"} avant ; retour « ${retour.texte || retour.description} » sur le bouton en ≈ ${delaiRetour.toFixed(1)} s ; 1 seul message en base pour 5 appuis ; clavier refermé ; « ${T("sos_extras_sent_title")} » à l'écran.`;
      });

      await verifier("S27.4", async () => {
        exiger(sos, "Pas de SOS (S27.1).");
        const alertes = () => base.compter("public.parent_alerts", `source_id = '${sos.id}' and type = 'sos'`);
        const avant = await alertes();
        const appuyer = async () => {
          await tel.lancerAppli();
          await attendreEcranPrincipal(tel, { delai: 20_000 });
          await ouvrirOnglet(tel, "nav_home");
          const b = await tel.defilerJusqua(M("sos_button"), { paquet: APPLI });
          await tel.toucherPoint(b.x, b.y);
          await dormir(6_000);
        };
        // Horloge du SERVEUR avancée de 30 s pour ce SOS (base locale jetable seulement).
        etape("30 secondes plus tard (fenêtre de relance passée), nouvel appui");
        await vieillirRelance(base, sos.id);
        await appuyer();
        const apresFenetre = await jusqua(async () => { const n = await alertes(); return n > avant ? n : null; },
          { delai: 20_000, quoi: "la nouvelle alerte de relance après 30 secondes" });
        etape("le parent répond « Aide en route », puis 30 secondes plus tard l'enfant appuie encore");
        await ouvrirOnglet(tel, "nav_rules");
        exiger(!await parIdentifiant(tel, "aide-en-route"), "Aide annoncée avant la réponse du parent.");
        await etat.parent.modifier("sos_events", `id=eq.${sos.id}`, { status: "acked", acked_at: new Date().toISOString(), acked_by: etat.parent.id });
        const aide = await jusqua(() => parIdentifiant(tel, "aide-en-route"),
          { delai: 30_000, quoi: "le bandeau d’aide sur Mes règles" });
        const { hauteur } = await tel.taille();
        await tel.capture("sos-aide-regles", "Léa lit la réponse du parent en haut de Mes règles");
        exiger(aide.haut >= 0 && aide.haut < hauteur / 5 && aide.bas > aide.haut,
          "Le bandeau d’aide n’est pas visible en haut de l’écran.");
        exiger(estTexte(aide.texte, "sos_notif_help_title") && estTexte(aide.texte, "sos_notif_help_text"),
          "Le titre et la phrase doivent être lus ensemble.");
        exiger(!await parIdentifiant(tel, "sos-bouton"), "La réponse a fait quitter Mes règles.");
        await jusqua(() => base.compter("public.sos_events", `id = '${sos.id}' and ack_shown_at is not null`),
          { delai: 25_000, quoi: "la confirmation d’affichage avant le retour à l’accueil" });
        await vieillirRelance(base, sos.id);
        await appuyer();
        const derniere = await jusqua(async () => (await base.lignes(`select detail from public.parent_alerts
            where source_id = '${sos.id}' and type = 'sos' order by created_at desc limit 1`))[0]?.detail?.after_help === true || null,
          { delai: 20_000, quoi: "l'alerte « relance après Aide en route »" }).catch(() => null);
        await tel.capture("sos-relance-apres-aide", "Appui après « Aide en route » : le même SOS, une nouvelle alerte aux parents");
        exiger(await parIdentifiant(tel, "aide-en-route"), "Le bandeau a disparu après la relance.");
        for (const tag of ["sos-bouton", "urgence-bouton"]) {
          const bouton = await parIdentifiant(tel, tag);
          exiger(bouton?.actif && bouton.cliquable && bouton.haut >= aide.bas && bouton.bas <= hauteur,
            `Secours masqué ou inactif après la réponse : ${tag}.`);
        }
        const [s] = await base.lignes(`select repress_count, status from public.sos_events where id = '${sos.id}'`);
        exiger(derniere, "Après « Aide en route », la relance n'alerte pas les parents (detail.after_help absent).");
        exiger((await episodes(sos.t0)).length === 1, "Un nouvel épisode a été créé pendant le SOS en cours.");
        return `Après 30 s : nouvelle alerte (${avant} → ${apresFenetre}) ; après « Aide en route » (statut ${s.status}) : nouvelle alerte « relance après Aide en route » ; compteur ×${s.repress_count} ; toujours 1 épisode.`;
      });

      await verifier("S27.3", async () => {
        exiger(sos, "Pas de SOS (S27.1).");
        await cloreSos(etat, base, cible.appareilId);
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel, { delai: 20_000 });
        await ouvrirOnglet(tel, "nav_home");
        // L'enfant n'attend pas que l'écran ait relu la clôture : il appuie tout de suite.
        const t0 = await base.maintenant();
        const bouton = await tel.defilerJusqua(M("sos_button"), { paquet: APPLI });
        await tel.toucherPoint(bouton.x, bouton.y);
        const nouveau = await jusqua(async () => (await episodes(t0)).find((e) => e.status === "active"),
          { delai: 20_000, quoi: "un NOUVEL épisode SOS après la clôture du précédent" });
        await tel.capture("sos-nouvel-episode", "SOS précédent clos par le parent : un nouvel appui crée un nouvel épisode");
        exiger(nouveau.id !== sos.id, "Le SOS clos a été rouvert au lieu d'en créer un nouveau.");
        return `Après la clôture par le parent, un nouvel appui crée l'épisode ${nouveau.id.slice(0, 8)}… (actif).`;
      });
    } finally {
      await tel.fermerClavier().catch(() => {});
      await cloreSos(etat, base, cible.appareilId).catch((e) => journal(`      ⚠ ${e.message}`));
      await tel.accueil().catch(() => {});
    }
  },
};
