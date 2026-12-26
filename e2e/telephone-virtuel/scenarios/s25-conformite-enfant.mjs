// LOT 21 — Conformité côté enfant (docs/24-CONFORMITE-ENFANT.md) : l'enfant voit et exerce
// ses droits depuis son téléphone. Trois temps dans le parcours :
//  - « accord » : juste après l'appairage de Léa (6 ans), l'écran d'accord s'affiche avec la
//    notice 6-10 ans ; un refus puis un accord sont enregistrés tels quels par le serveur ;
//  - « droits » : juste après l'appairage de Hugo (12 ans) — notice 11 ans et plus, demande de
//    position du parent (notification vue, entrée de « Mon journal »), demande d'effacement
//    créée puis retirée, inventaire sans aucune date antérieure à l'appairage ;
//  - « majorite » : en tout dernier, fin de la supervision à 18 ans (app.end_supervision sur la
//    pile locale) : le téléphone dit « Tu as 18 ans : la supervision est terminée ».
// Captures à chaque étape. Le 112 n'est jamais composé.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APPLI } from "../lib/telephone.mjs";
import { jusqua, dormir, NonVerifiable } from "../lib/outils.mjs";
import { exiger, commander, refuserSiDemande, attendreEcranPrincipal, ouvrirOnglet, cibleActive } from "./commun.mjs";
import { texteAppli as T, motifAppli as M } from "../lib/textes.mjs";

const ICI = dirname(fileURLToPath(import.meta.url));
/** Version des textes embarquée dans l'appli (res/values/notices_enfant.xml, = docs/legal). */
function versionEmbarquee() {
  const xml = readFileSync(resolve(ICI, "../../../apps/child-android/app/src/main/res/values/notices_enfant.xml"), "utf8");
  return /<string name="notice_version"[^>]*>([^<]+)<\/string>/.exec(xml)[1];
}
/** Titre d'une notice embarquée (child6 / child11). */
function titreNotice(doc) {
  const xml = readFileSync(resolve(ICI, "../../../apps/child-android/app/src/main/res/values/notices_enfant.xml"), "utf8");
  return new RegExp(`<string name="notice_${doc}_title">([^<]+)</string>`).exec(xml)[1].replace(/\\'/g, "'");
}

const NOTIF_POSITION = 2040;   // NotificationIds.LOCATE_REQUESTED

/** Touche un élément de l'appli trouvé par son identifiant (testTag), en faisant défiler au besoin. */
async function toucherIdentifiant(tel, identifiant, texteRepere) {
  if (texteRepere) await tel.defilerJusqua(texteRepere, { paquet: APPLI, tentatives: 8 }).catch(() => null);
  const el = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.endsWith(identifiant)),
    { delai: 15_000, quoi: `l'élément « ${identifiant} »` });
  await tel.toucherPoint(el.x, el.y);
  return el;
}

/** Réponses de l'enfant à l'écran d'accord, telles que le serveur les a enregistrées. */
async function reponses(base, enfantId) {
  return base.lignes(`select granted, basis, version from public.consents where child_id = '${enfantId}' and basis in ('child_assent', 'child_consent') order by created_at`);
}

export default {
  id: "S25",
  titre: "Conformité côté enfant : accord, journal, demandes, 18 ans",
  fonctions: {
    "S25.1": "Juste après l'appairage, l'écran d'accord s'affiche avec la notice adaptée à l'âge (6-10 ans) ; l'onglet « Accueil », où sont le SOS et le 112, reste à un appui",
    "S25.2": "Un refus puis un accord de l'enfant sont enregistrés tels quels par le serveur (même version que les notices), et l'écran n'est plus reproposé",
    "S25.3": "Après l'appairage d'un préado, l'écran d'accord montre la notice « 11 ans et plus » ; son accord est enregistré",
    "S25.4": "Une demande de position du parent est notifiée à l'enfant (« Tes parents ont demandé où tu es »)",
    "S25.5": "« Mon journal » montre la demande de position, avec son auteur, reformulée pour l'enfant",
    "S25.6": "Une demande d'effacement est déposée depuis le téléphone, puis retirée tant qu'elle est en attente",
    "S25.7": "L'inventaire des applications n'envoie aucune date d'installation antérieure à l'appairage (elle part inconnue, jamais remplacée par l'appairage)",
    "S25.8": "Le jour des 18 ans (app.end_supervision), le téléphone dit que la supervision est terminée et qu'on peut désinstaller l'application",
    "S25.10": "LOT 24 — Un message des parents envoyé AVANT l'appairage courant (ancien appairage) n'apparaît ni sur l'accueil ni en notification ; un message du jour s'affiche, daté",
    "S25.9": "LOT 24 — Réponse enregistrée : la confirmation et un bouton « Retour à l'accueil », sans les deux gros boutons (aucune 2e réponse par erreur) ; « Changer ma réponse » les ré-affiche ; « Retour à l'accueil » ramène à l'accueil",
  },

  async executer(ctx, phase) {
    if (phase === "accord") return accord(ctx);
    if (phase === "droits") return droits(ctx);
    if (phase === "majorite") return majorite(ctx);
    throw new Error(`Phase inconnue : ${phase}`);
  },
};

const APRES_REPONSE = ["accord-resultat", "accord-retour-accueil", "accord-changer"];
const LES_DEUX_CHOIX = ["accord-oui", "accord-non"];

/**
 * LOT 24 — Ce que montre l'écran d'accord (repères testTag de CompliancePages). La page défile :
 * on descend tant qu'un des repères attendus n'a pas été vu.
 */
async function ecranAccord(tel, attendus) {
  const vu = await tel.reperesVus(attendus);
  return { oui: vu("accord-oui"), non: vu("accord-non"), resultat: vu("accord-resultat"), retour: vu("accord-retour-accueil"), changer: vu("accord-changer") };
}

/**
 * LOT 24 — Attend la fin de l'envoi de la réponse : le bouton « Retour à l'accueil » à l'écran
 * (la base peut avoir la réponse avant que l'appli n'ait lu la sienne). Sans lui au bout de
 * 20 s, on fait défiler ; s'il n'existe pas, S25.9 le dira.
 */
async function attendreConfirmation(tel) {
  const vu = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.identifiant.endsWith("accord-retour-accueil")) ?? null,
    { delai: 20_000, pas: 1_000, quoi: "« Retour à l'accueil »" }).catch(() => null);
  if (!vu) await tel.defilerJusqua(T("assent_back_home"), { paquet: APPLI, tentatives: 6 }).catch(() => null);
}

async function accord({ tel, base, verifier, etat, etape }) {
  const version = versionEmbarquee();
  /** LOT 24 — observations de l'écran d'accord pendant S25.2, jugées par S25.9. */
  const ergonomie = {};
  await verifier("S25.1", async () => {
    if (!etat.lea?.enfantId) throw new NonVerifiable("Léa n'a pas été reliée (S01) : pas d'écran d'accord à éprouver.");
    await tel.lancerAppli();
    await refuserSiDemande(tel);
    await attendreEcranPrincipal(tel);
    await tel.attendreTexte(T("assent_title"), { paquet: APPLI, delai: 30_000 });
    await tel.attendreTexte(titreNotice("child6"), { paquet: APPLI, delai: 10_000 });
    await tel.capture("accord-apres-appairage", "Après l'appairage : l'écran d'accord (notice 6-10 ans), l'onglet « Accueil » reste à l'écran");
    exiger(await tel.visible(T("nav_home"), { paquet: APPLI }), "Écran d'accord : l'onglet « Accueil », où sont le SOS et le 112, n'est pas à l'écran.");
    return `Écran « ${T("assent_title")} » affiché avec « ${titreNotice("child6")} » ; l'onglet « ${T("nav_home")} » reste à l'écran.`;
  });

  await verifier("S25.2", async () => {
    if (!etat.lea?.enfantId) throw new NonVerifiable("Léa n'a pas été reliée (S01).");
    const avant = (await reponses(base, etat.lea.enfantId)).length;
    etape("Léa répond d'abord « Je ne suis pas d'accord »");
    await tel.toucher(T("assent_refuse"), { paquet: APPLI }).catch(async () => {
      const el = await tel.defilerJusqua(T("assent_refuse"), { paquet: APPLI, tentatives: 10 });
      await tel.toucherPoint(el.x, el.y);
    });
    const refus = await jusqua(async () => { const r = await reponses(base, etat.lea.enfantId); return r.length > avant ? r[r.length - 1] : null; },
      { delai: 30_000, pas: 2_000, quoi: "le refus de Léa dans la base" });
    exiger(refus.granted === false && refus.basis === "child_assent" && refus.version === version,
      `Refus mal enregistré : ${JSON.stringify(refus)} (attendu : refus, child_assent, version ${version}).`);
    // LOT 24 — après la réponse : confirmation + « Retour à l'accueil », plus les deux gros boutons.
    await attendreConfirmation(tel);
    ergonomie.apresRefus = await ecranAccord(tel, APRES_REPONSE);
    await tel.capture("accord-refus", "Le refus est enregistré tel quel (rien ne s'arrête) : confirmation et « Retour à l'accueil », plus les deux gros boutons");
    etape("puis elle change d'avis : « Changer ma réponse », puis « J'ai compris, d'accord »");
    await toucherIdentifiant(tel, "accord-changer", T("assent_change"));
    await tel.defilerJusqua(T("assent_accept"), { paquet: APPLI, tentatives: 10 }).catch(() => null);
    ergonomie.changer = await ecranAccord(tel, LES_DEUX_CHOIX);
    await tel.capture("accord-changer-reponse", "« Changer ma réponse » : les deux choix reviennent");
    const reponsesAvantAccord = (await reponses(base, etat.lea.enfantId)).length;
    ergonomie.aucuneReponseEnPlus = reponsesAvantAccord === avant + 1;
    const el = await tel.defilerJusqua(T("assent_accept"), { paquet: APPLI, tentatives: 10 });
    await tel.toucherPoint(el.x, el.y);
    const ok = await jusqua(async () => { const r = await reponses(base, etat.lea.enfantId); return r.length > avant + 1 ? r[r.length - 1] : null; },
      { delai: 30_000, pas: 2_000, quoi: "l'accord de Léa dans la base" });
    await attendreConfirmation(tel);
    ergonomie.apresAccord = await ecranAccord(tel, APRES_REPONSE);
    await tel.capture("accord-accepte", "L'accord est enregistré : confirmation et « Retour à l'accueil »");
    exiger(ok.granted === true && ok.version === version, `Accord mal enregistré : ${JSON.stringify(ok)}`);
    // LOT 24 — « Retour à l'accueil » referme l'écran d'accord et montre l'accueil.
    if (ergonomie.apresAccord.retour) {
      await toucherIdentifiant(tel, "accord-retour-accueil", T("assent_back_home"));
      await dormir(1_500);
      const ecran = await tel.lireEcran();
      ergonomie.accueil = {
        accordFerme: !ecran.some((e) => e.paquet === APPLI && /accord-(oui|non|resultat|retour-accueil)$/.test(e.identifiant)),
        boutonSos: ecran.some((e) => e.paquet === APPLI && e.identifiant.endsWith("sos-bouton")),
      };
      await tel.capture("accord-retour-accueil", "« Retour à l'accueil » : l'écran d'accord est refermé, l'accueil s'affiche");
    }
    const journal = await base.compter("public.audit_log", `subject_child_id = '${etat.lea.enfantId}' and action = 'consent.child_recorded'`);
    exiger(journal >= 2, `Journal : ${journal} entrée(s) « consent.child_recorded » au lieu de 2 au moins.`);
    // L'écran n'est plus reproposé à l'ouverture suivante.
    await tel.relancerAppli();
    await refuserSiDemande(tel);
    await attendreEcranPrincipal(tel);
    await dormir(6_000);
    exiger(!(await tel.visible(T("assent_title"), { paquet: APPLI })), "L'écran d'accord est reproposé alors que Léa a répondu.");
    await tel.capture("accord-plus-reproposé", "Réponse donnée : l'accueil s'ouvre normalement");
    await tel.accueil();
    return `Refus puis accord enregistrés (version ${version}, base child_assent), visibles dans le journal ; l'écran n'est plus reproposé.`;
  });

  await verifier("S25.9", async () => {
    if (!etat.lea?.enfantId) throw new NonVerifiable("Léa n'a pas été reliée (S01).");
    const { apresRefus, changer, apresAccord, accueil, aucuneReponseEnPlus } = ergonomie;
    exiger(apresRefus && apresAccord, "L'écran d'après la réponse n'a pas pu être observé (S25.2 interrompu).");
    for (const [quand, vu] of [["après le refus", apresRefus], ["après l'accord", apresAccord]]) {
      exiger(vu.resultat, `${quand} : la confirmation « réponse enregistrée » n'est pas affichée.`);
      exiger(vu.retour, `${quand} : aucun bouton « ${T("assent_back_home")} ».`);
      exiger(vu.changer, `${quand} : aucune action « ${T("assent_change")} ».`);
      exiger(!vu.oui && !vu.non, `${quand} : les deux gros boutons sont encore là (une 2e réponse par erreur reste possible).`);
    }
    exiger(changer?.oui && changer?.non, "« Changer ma réponse » ne ré-affiche pas les deux choix.");
    exiger(aucuneReponseEnPlus, "« Changer ma réponse » a envoyé une réponse au serveur à lui seul.");
    exiger(accueil?.accordFerme && accueil?.boutonSos, `« ${T("assent_back_home")} » ne ramène pas à l'accueil : ${JSON.stringify(accueil)}`);
    return `Après chaque réponse : confirmation, « ${T("assent_back_home")} » et « ${T("assent_change")} », sans les deux gros boutons ; « ${T("assent_change")} » les ré-affiche sans rien envoyer ; « ${T("assent_back_home")} » ramène à l'accueil.`;
  });
}

async function droits(ctx) {
  const { tel, base, verifier, etat, etape } = ctx;
  const version = versionEmbarquee();

  await verifier("S25.3", async () => {
    if (!etat.hugo?.enfantId) throw new NonVerifiable("Hugo n'a pas été relié (S15).");
    await tel.lancerAppli();
    await refuserSiDemande(tel);
    await attendreEcranPrincipal(tel);
    await tel.attendreTexte(T("assent_title"), { paquet: APPLI, delai: 30_000 });
    await tel.attendreTexte(titreNotice("child11"), { paquet: APPLI, delai: 10_000 });
    await tel.capture("accord-preado", "Après l'appairage de Hugo (12 ans) : notice « 11 ans et plus »");
    const el = await tel.defilerJusqua(T("assent_accept"), { paquet: APPLI, tentatives: 14 });
    await tel.toucherPoint(el.x, el.y);
    const ok = await jusqua(async () => (await reponses(base, etat.hugo.enfantId)).at(-1) ?? null,
      { delai: 30_000, pas: 2_000, quoi: "l'accord de Hugo dans la base" });
    exiger(ok.granted === true && ok.version === version, `Accord de Hugo mal enregistré : ${JSON.stringify(ok)}`);
    await tel.capture("accord-preado-accepte", "Accord de Hugo enregistré");
    return `Notice « ${titreNotice("child11")} » affichée ; accord enregistré (${ok.basis}, version ${ok.version}).`;
  });

  await verifier("S25.4", async () => {
    const cible = cibleActive(etat);
    await tel.accueil();
    await tel.shell(`cmd notification cancel ${APPLI} ${NOTIF_POSITION}`, { tolere: true });
    const commande = await commander(ctx, cible, "locate", {}, {
      delai: 80_000,
      issuesAttendues: ["location_sharing_off", "location_permission_denied", "location_unavailable", "location_needs_app_open", "position_upload_failed"],
    });
    const notif = await jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.numero === NOTIF_POSITION) ?? null,
      { delai: 20_000, quoi: "la notification « Tes parents ont demandé où tu es »" });
    await tel.ouvrirVolet();
    await tel.capture("position-demandee", "La demande de position du parent est notifiée à l'enfant");
    await tel.fermerVolet();
    exiger(notif.titre === T("locate_notice_title"), `Titre inattendu : « ${notif.titre} »`);
    exiger(notif.canal === "locate_requests", `Canal inattendu : ${notif.canal}`);
    etat.locateS25 = commande.id;
    return `Commande « locate » (${commande.statut}${commande.resultat ? `, ${commande.resultat}` : ""}) : notification « ${notif.titre} — ${notif.texte} ».`;
  });

  await verifier("S25.5", async () => {
    await tel.lancerAppli();
    await attendreEcranPrincipal(tel);
    await ouvrirOnglet(tel, "mydata_title");
    const entree = await tel.defilerJusqua(T("rights_journal_title"), { paquet: APPLI, tentatives: 14 });
    await tel.toucherPoint(entree.x, entree.y);
    await tel.attendreTexte(T("journal_title"), { paquet: APPLI, delai: 15_000 });
    const ligne = await tel.attendreTexte(T("journal_action_command_locate"), { paquet: APPLI, delai: 30_000 });
    await tel.capture("mon-journal", "« Mon journal » : la demande de position, qui l'a faite et quand");
    exiger(await tel.visible(M("journal_by"), { paquet: APPLI }), "L'auteur de l'action n'est pas affiché.");
    exiger(!tel.textesAffiches(APPLI).some((t) => /command\.|command_locate/.test(t)), "Un code brut d'action est affiché à l'enfant.");
    return `« ${ligne.texte} » affiché dans « ${T("journal_title")} », avec son auteur.`;
  });

  await verifier("S25.6", async () => {
    const hugo = etat.hugo;
    await tel.retour();
    await tel.attendreTexte(T("shared_screen_title"), { paquet: APPLI, delai: 10_000 }).catch(() => ouvrirOnglet(tel, "mydata_title"));
    const entree = await tel.defilerJusqua(T("rights_requests_title"), { paquet: APPLI, tentatives: 14 });
    await tel.toucherPoint(entree.x, entree.y);
    await tel.attendreTexte(T("requests_title"), { paquet: APPLI, delai: 15_000 });
    await tel.capture("mes-demandes", "« Mes demandes » : voir ou effacer ses données");
    etape("Hugo demande l'effacement de ses données");
    await toucherIdentifiant(tel, "demande-envoyer-erasure", T("requests_kind_erasure_hint"));
    const demande = await jusqua(async () => (await base.lignes(`select id, status from public.data_requests where child_id = '${hugo.enfantId}' and kind = 'erasure' order by created_at desc limit 1`))[0] ?? null,
      { delai: 30_000, pas: 2_000, quoi: "la demande d'effacement dans la base" });
    exiger(demande.status === "pending", `Demande créée avec le statut « ${demande.status} ».`);
    await tel.attendreTexte(T("requests_sent_ok"), { paquet: APPLI, delai: 15_000 }).catch(() => null);
    await tel.capture("demande-envoyee", "Demande d'effacement envoyée, en attente");
    etape("puis la retire tant qu'elle est en attente");
    await toucherIdentifiant(tel, "demande-retirer", T("requests_cancel"));
    const apres = await jusqua(async () => { const [l] = await base.lignes(`select status from public.data_requests where id = '${demande.id}'`); return l?.status === "cancelled" ? l : null; },
      { delai: 30_000, pas: 2_000, quoi: "la demande retirée dans la base" });
    await tel.capture("demande-retiree", "La demande est retirée (statut « Retirée »)");
    const trace = await base.compter("public.audit_log", `subject_child_id = '${hugo.enfantId}' and action in ('rights.requested', 'rights.cancelled')`);
    exiger(trace >= 2, `Journal : ${trace} entrée(s) pour la demande et son retrait.`);
    await tel.accueil();
    return `Demande d'effacement ${demande.id.slice(0, 8)}… créée (pending) puis retirée (${apres.status}) ; journal : ${trace} entrées.`;
  });

  await verifier("S25.7", async () => {
    const hugo = etat.hugo;
    // Relecture du LOT 21 (constat 4) : une installation d'avant l'appairage part INCONNUE
    // (null), jamais datée de l'appairage. Les applis du système de l'émulateur précèdent
    // toutes l'appairage de Hugo : elles doivent arriver sans date.
    const [n] = await base.lignes(`select count(*)::int as total,
        count(*) filter (where i.installed_at is null)::int as inconnues,
        count(*) filter (where i.installed_at < d.enrolled_at - interval '2 minutes')::int as avant,
        count(*) filter (where i.installed_at between d.enrolled_at - interval '2 minutes' and d.enrolled_at + interval '2 minutes')::int as appairage
      from public.app_inventory i join public.devices d on d.id = i.device_id
      where i.device_id = '${hugo.appareilId}'`);
    if (n.total === 0) throw new NonVerifiable("Aucune application inventoriée pour l'appareil de Hugo.");
    exiger(n.avant === 0, `${n.avant} application(s) sur ${n.total} envoyées avec une date d'installation antérieure à l'appairage.`);
    exiger(n.inconnues > 0, `Aucune application sans date sur ${n.total} : les applis installées avant l'appairage ont reçu une date.`);
    exiger(n.appairage <= 1, `${n.appairage} applications « installées » à l'instant de l'appairage : la date d'appairage remplace la vraie date.`);
    return `${n.total} applications inventoriées : ${n.inconnues} sans date (installées avant l'appairage), aucune datée d'avant ni de l'appairage.`;
  });

  await verifier("S25.10", async () => {
    const hugo = etat.hugo;
    if (!hugo?.appareilId) throw new NonVerifiable("Hugo n'a pas été relié (S15).");
    // Constat PROD du 10/12/2026 : « couc salut », envoyé pendant un ANCIEN appairage, restait
    // sur l'accueil après un retrait et un nouvel appairage. Message daté d'avant l'appairage
    // courant (posé par le banc, base locale), puis un message du jour.
    const ancien = "ANCIEN-APPAIRAGE couc salut";
    const nouveau = "Message du jour pour Hugo";
    await base.executer(`insert into public.messages (family_id, child_id, sender, body, created_at)
      select d.family_id, d.child_id, 'parent', '${ancien}', d.enrolled_at - interval '1 day'
        from public.devices d where d.id = '${hugo.appareilId}'`);
    await etat.parent.message(hugo, nouveau);
    await tel.relancerAppli();
    await attendreEcranPrincipal(tel, { delai: 30_000 });
    await ouvrirOnglet(tel, "nav_home");
    const vu = await tel.defilerJusqua(nouveau, { paquet: APPLI, tentatives: 8 }).catch(() => null);
    const titre = vu ? (await tel.chercher(/Message de tes parents ·/, { paquet: APPLI }))[0] : null;
    await tel.capture("message-du-jour-seul", "Accueil après un nouvel appairage : seul le message du jour, daté ; rien de l'ancien appairage");
    const ancienVu = await tel.visible(ancien, { paquet: APPLI });
    const precedents = (await tel.lireEcran()).some((e) => e.paquet === APPLI && e.identifiant.endsWith("messages-precedents"));
    const notifs = await tel.notifications(APPLI);
    exiger(vu, `Le message du jour n'est pas affiché sur l'accueil. Textes : ${tel.textesAffiches(APPLI).slice(0, 20).join(" | ")}`);
    exiger(!ancienVu && !precedents, "Un message d'avant l'appairage courant est encore proposé sur l'accueil.");
    exiger(!notifs.some((n) => `${n.titre} ${n.texte}`.includes("ANCIEN-APPAIRAGE")), "Un message d'avant l'appairage courant a été notifié.");
    await tel.accueil();
    return `Accueil : « ${titre?.texte ?? "?"} — ${nouveau} » ; le message d'avant l'appairage n'apparaît ni sur l'accueil ni en notification.`;
  });
}

async function majorite({ tel, base, verifier, etat, etape }) {
  await verifier("S25.8", async () => {
    const hugo = etat.hugo;
    if (!hugo?.appareilId) throw new NonVerifiable("Hugo n'est pas relié : pas de fin de supervision à éprouver.");
    etape("le serveur arrête la supervision de Hugo comme le jour de ses 18 ans (app.end_supervision)");
    await base.executer(`select app.end_supervision('${hugo.enfantId}')`);
    const [fin] = await base.lignes(`select reason from app.device_endings where device_id = '${hugo.appareilId}'`);
    exiger(fin?.reason === "majority", `Fin d'appareil inattendue : ${JSON.stringify(fin)}`);
    await tel.relancerAppli();
    await refuserSiDemande(tel);
    const message = await tel.attendreTexte(M("pairing_majority_ended"), { paquet: APPLI, delai: 60_000 });
    await tel.capture("fin-18-ans", "18 ans : « la supervision est terminée, tu peux désinstaller l'application »");
    exiger(!(await tel.visible(M("pairing_device_revoked"), { paquet: APPLI })), "Le message générique de retrait (« demande un nouveau code ») est affiché.");
    etat.hugo = null;
    return `Le téléphone affiche « ${message.texte} ».`;
  });
}
