// LOT 38 — Appels : accord de l'enfant pour le détail de ses appels (docs/26-APPELS-ACCORD.md).
// Téléphone de Hugo, 12 ans, avec les vrais boutons des deux côtés : la demande part de la page
// « Appels » de la console, la réponse de l'application. Les appels sont simulés par le modem de
// l'émulateur, avec des numéros de la plage réservée à la fiction. Les numéros d'aide sont seulement
// ÉCRITS dans le journal d'appels d'Android, jamais composés ; le 112 n'y est même pas écrit (il est
// couvert par ProtectedNumbersTest et par supabase/tests/38_appels_accord_test.sql).
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua, lancer, lectureStable, mots, normaliser, NonVerifiable, resteAbsent } from "../lib/outils.mjs";
import { exiger, commander, boutonDemande, attendreEcranPrincipal, ouvrirOnglet, notificationSupervision } from "./commun.mjs";
import { texteAppli as T, motifAppli as M, texteConsole } from "../lib/textes.mjs";
import { boutonsDUrgence } from "./s20-sos-onglets.mjs";

const NOTIF_DEMANDE = 2041;   // NotificationIds.CALLS_REQUESTED
const NUMERO_A = "0639984101";
const NUMERO_B = "0639984102";
/** Ce que les deux numéros ont en commun, écrits « 06… » ou « +336… » ; absent de tout le reste du parcours. */
const TRACE = "63998410";
const AIDE = ["3114", "119", "0800235236"];
/** Sens d'un appel : code d'Android (CallLog.Calls.TYPE) → valeur du serveur. */
const SENS = { 1: "incoming", 2: "outgoing", 3: "missed" };

// --- Téléphone -----------------------------------------------------------------------------

const autorisationAccordee = async (tel) =>
  /android\.permission\.READ_CALL_LOG: granted=true/.test(await tel.shell(`dumpsys package ${APPLI}`, { tolere: true, delai: 30_000 }));

/** Commande « content » sur le journal d'appels d'Android, avec les droits de l'émulateur si l'interpréteur ne suffit pas. */
async function journalAndroid(tel, action, options) {
  let sortie = "";
  for (const droits of ["", "su 0 "]) {
    sortie = await tel.shell(`${droits}content ${action} --uri content://call_log/calls ${options} 2>&1`, { tolere: true, delai: 30_000 });
    if (!/error|exception|denial/i.test(sortie)) return sortie;
  }
  throw new Error(`Journal d'appels d'Android inaccessible : ${sortie.slice(0, 300)}`);
}

/** Appels ajoutés au journal d'Android après la ligne `apres` ; `duree` en secondes, `date` en millisecondes. */
async function appelsDuTelephone(tel, apres) {
  const sortie = await journalAndroid(tel, "query", `--projection _id:number:type:duration:date --where "_id>${apres}"`);
  return [...sortie.matchAll(/_id=(\d+), number=([^,]*), type=(\d+), duration=(\d+), date=(\d+)/g)]
    .map(([, id, numero, type, duree, date]) => ({ id: Number(id), numero, type: Number(type), duree: Number(duree), date: Number(date) }))
    .sort((a, b) => a.id - b.id);
}

/** L'enfant touche « Répondre » là où il le voit, une fois le bandeau d'appel immobile (comme en S07.4). */
async function repondre(tel) {
  const bouton = async () => (await tel.lireEcran()).find((e) => e.paquet !== APPLI &&
    /^(answer|répondre|décrocher|accept|accepter)$/i.test(mots(e.texte || e.description)));
  if (!(await jusqua(bouton, { delai: 12_000, quoi: "« Répondre »" }).catch(() => null))) await tel.ouvrirVolet();   // bandeau déjà replié
  const { lecture } = await lectureStable(bouton, (b) => JSON.stringify([b?.x, b?.y]));
  exiger(lecture, `Bouton « Répondre » introuvable pendant la sonnerie. Écran : ${tel.resumeEcran(30)}`);
  await tel.toucherPoint(lecture.x, lecture.y);
}

/**
 * Un appel reçu, manqué ou bien décroché et tenu `duree` ms. Rend la ligne qu'Android en a gardée.
 * Le modem de l'émulateur perd parfois l'appel à l'instant où on le décroche (« INCOMING_MISSED »,
 * vu le 31/12/2026 sur Android 16) : la ligne rendue est alors celle d'un appel manqué, de durée nulle.
 */
async function recevoirAppel(tel, numero, duree = 0) {
  const avant = (await appelsDuTelephone(tel, 0)).at(-1)?.id ?? 0;
  await tel.appelEntrant(numero);
  try {
    await jusqua(async () => (await tel.etatAppel()) === 1, { delai: 15_000, pas: 500, quoi: "la sonnerie de l'appel simulé" });
    if (duree) {
      await repondre(tel);
      const etat = await jusqua(async () => { const e = await tel.etatAppel(); return e === 1 ? null : { decroche: e === 2 }; },
        { delai: 12_000, pas: 500, quoi: "l'appel décroché" });
      if (etat.decroche) await dormir(duree);
    }
  } finally {
    await tel.raccrocher(numero);
  }
  return jusqua(async () => (await appelsDuTelephone(tel, avant))[0], { delai: 15_000, pas: 700, quoi: "l'appel dans le journal d'Android" });
}

/** Les deux réponses, tout en bas de l'écran d'accord, une fois la page immobile. */
async function reponses(tel) {
  await tel.defilerJusqua(T("calls_refuse"), { paquet: APPLI });
  await tel.glisserVersLeBas();
  const { lecture } = await lectureStable(async () => {
    const ecran = (await tel.lireEcran()).filter((e) => e.paquet === APPLI);
    const bouton = (repere) => ecran.find((e) => e.identifiant.endsWith(repere));
    return { oui: bouton("appels-oui"), non: bouton("appels-non") };
  }, ({ oui, non }) => JSON.stringify([oui?.haut, non?.haut]));
  exiger(lecture.oui && lecture.non, `« ${T("calls_accept")} » et « ${T("calls_refuse")} » ne sont pas ensemble à l'écran : ${tel.textesComplets()}`);
  return lecture;
}

/** Après une réponse : l'écran propose de revenir à l'accueil. */
async function retourAccueil(tel) {
  const bouton = await jusqua(async () => (await tel.chercher(null, { paquet: APPLI, identifiant: "appels-retour-accueil" }))[0],
    { delai: 10_000, quoi: `« ${T("assent_back_home")} » après la réponse` });
  await tel.toucherPoint(bouton.x, bouton.y);
  await attendreEcranPrincipal(tel);
}

// --- Serveur -------------------------------------------------------------------------------

/**
 * Tables, tous schémas confondus, dont une ligne contient `valeur` (en clair, ou en hexadécimal comme
 * l'écrit Postgres). `illisibles` : tables internes de Supabase fermées au compte de l'essai.
 */
async function tablesContenant(base, valeur) {
  const lignes = await base.lignes(`
    select t.nom, t.lisible, case when t.lisible then (xpath('/row/n/text()', query_to_xml(format(
             'select count(*) as n from %s ligne where ligne::text like %L or ligne::text like %L',
             t.nom, '%${valeur}%', '%${Buffer.from(valeur).toString("hex")}%'), false, true, '')))[1]::text::int end as n
      from (select format('%I.%I', n.nspname, c.relname) as nom,
                   has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select') as lisible
              from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where c.relkind in ('r', 'm') and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')) t`);
  return {
    examinees: lignes.filter((l) => l.lisible).length,
    illisibles: lignes.filter((l) => !l.lisible).map((l) => l.nom),
    trouvees: lignes.filter((l) => l.n > 0).map((l) => l.nom),
  };
}

/** Colonnes de texte, toutes tables confondues, dont une ligne vaut exactement `valeur`. */
async function colonnesValant(base, valeur) {
  const lignes = await base.lignes(`
    select t.nom || '.' || x.colonne::text as colonne
      from (select format('%I.%I', n.nspname, r.relname) as nom, r.oid
              from pg_class r join pg_namespace n on n.oid = r.relnamespace
             where r.relkind in ('r', 'm') and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
               and has_schema_privilege(n.oid, 'usage') and has_table_privilege(r.oid, 'select')) t
           cross join lateral unnest(xpath('/table/row/c/text()', query_to_xml(format(
             'select distinct e.key as c from %s ligne cross join lateral jsonb_each(to_jsonb(ligne)) e where e.value = to_jsonb(%L::text)',
             t.nom, '${valeur}'), false, false, ''))) as x(colonne)`);
  return lignes.map((l) => l.colonne);
}

/** Services de la pile Supabase locale : ceux dont le journal a pu être lu, et ceux qui y ont écrit `valeur`. */
async function journauxContenant(valeur, depuis) {
  const noms = (await lancer("docker", ["ps", "--format", "{{.Names}}"])).sortie.split("\n").filter((n) => n.startsWith("supabase_"));
  const lus = [];
  for (const nom of noms) {
    const { sortie, erreur, code } = await lancer("docker", ["logs", "--since", depuis, nom], { tolere: true, delai: 60_000 });
    if (code === 0 && (sortie || erreur)) lus.push({ nom: nom.split("_")[1], trouve: `${sortie}${erreur}`.includes(valeur) });
  }
  return { lus: lus.map((j) => j.nom), trouves: lus.filter((j) => j.trouve).map((j) => j.nom) };
}

export default {
  id: "S33",
  titre: "Appels : l'enfant accepte, refuse ou coupe le partage du détail de ses appels",
  fonctions: {
    "S33.1": "Un parent touche « Demander l'accord » dans la page Appels : l'enfant reçoit une notification, rien ne s'ouvre par-dessus ce qu'il fait",
    "S33.2": "La notification ouvre l'écran d'accord : l'onglet « Accueil » (SOS et 112) reste à un appui, « J'accepte » et « Je refuse » de même taille ; refus respecté : aucun appel ne part, et la console ne peut pas redemander tout de suite",
    "S33.3": "L'enfant active le partage de lui-même dans « Réglages », sans aucune demande : l'autorisation d'Android n'est demandée qu'après son accord",
    "S33.4": "Partage actif : type, date, heure, durée et 4 derniers chiffres du numéro arrivent chez le parent, avec un même code pour un même numéro ; les appels aux numéros d'aide ne sont ni envoyés ni comptés",
    "S33.5": "Le numéro entier n'est jamais en clair en base, dans les journaux du serveur ni dans l'appli ; chiffré côté serveur après accord, il s'affiche chez le parent tant que le partage est actif",
    "S33.6": "L'enfant coupe le partage dans « Réglages » : les numéros entiers chiffrés sont effacés aussitôt, un nouvel appel ne part plus, l'autorisation d'Android est toujours là, et le parent le voit",
  },

  async executer(ctx) {
    const { tel, base, verifier, etat, etape, journal } = ctx;
    const hugo = etat.hugo;
    if (!hugo?.appareilId) throw new NonVerifiable("Hugo n'a pas été relié (S15).");
    const { page, adresse } = ctx.console;

    const demande = async () => (await base.lignes(`select status, received_at from public.call_consent_requests where child_id = '${hugo.enfantId}' order by requested_at desc limit 1`))[0];
    const partage = async () => (await base.lignes(`select active, decision, can_read from public.call_sharing where device_id = '${hugo.appareilId}'`))[0];
    const dernierAccord = async () => (await base.lignes(`select granted, basis, version, text_hash from public.consents where child_id = '${hugo.enfantId}' and purpose = 'call_details' order by created_at desc limit 1`))[0];
    const appelsRecus = () => base.lignes(`select direction::text as sens, counterparty_hash as code, counterparty_last4 as fin, coalesce(duration_ms, 0)::int as duree, (extract(epoch from occurred_at) * 1000)::bigint as date from public.comm_events where device_id = '${hugo.appareilId}' order by occurred_at`);
    /** Relevé demandé par le parent ; les appels partent en dernier, juste après son accusé de réception. */
    const releve = () => commander(ctx, hugo, "refresh_report", {}, { delai: 70_000 });
    const aucunNouvelAppel = (connus) => resteAbsent(async () => (await appelsRecus()).length > connus, { duree: 8_000 });

    /** Page « Appels » de Hugo, rechargée ; rend la carte d'accord. */
    const pageAppels = async () => {
      if (!page.url().startsWith(adresse)) await page.goto(adresse);
      await page.evaluate(([family, child]) => {
        localStorage.setItem("cp.view", "calls");
        sessionStorage.setItem("cp.selection", JSON.stringify({ family, child }));
      }, [hugo.familleId, hugo.enfantId]);
      await page.reload();
      const carte = page.getByTestId("calls-consent");
      await carte.getByTestId("calls-consent-badge").waitFor({ timeout: 30_000 });
      return carte;
    };
    const bouton = (carte, cle) => carte.getByRole("button", { name: texteConsole(cle).replace("{name}", "Hugo") });
    const etatConsole = async (carte) => normaliser(await carte.getByTestId("calls-consent-status").innerText());

    // --- État trouvé, à remettre à la fin ----------------------------------------------------
    await tel.reveiller();
    if (!page.url().startsWith(adresse)) await page.goto(adresse);
    const console0 = await page.evaluate(() => [localStorage.getItem("cp.view"), sessionStorage.getItem("cp.selection")]);
    const premier = (await appelsDuTelephone(tel, 0)).at(-1)?.id ?? 0;
    exiger(!(await autorisationAccordee(tel)), "L'autorisation « Journaux d'appels » est déjà accordée avant l'essai : il ne prouverait rien.");
    const debut = await base.maintenant();
    let recus = [];

    try {
      await verifier("S33.1", async () => {
        await tel.accueil();
        const carte = await pageAppels();
        await bouton(carte, "ask").click({ timeout: 20_000 });
        await bouton(carte, "cancelRequest").waitFor({ timeout: 15_000 });
        const t0 = Date.now();
        const avis = await jusqua(async () => (await tel.notifications(APPLI)).find((n) => n.numero === NOTIF_DEMANDE),
          { delai: 100_000, pas: 3_000, quoi: "la notification de la demande (un échange par minute au plus)" });
        const attente = Math.round((Date.now() - t0) / 1000);
        exiger(normaliser(avis.titre) === normaliser(T("calls_notice_title")) && normaliser(avis.texte) === normaliser(T("calls_notice_text")),
          `La notification dit « ${avis.titre} » / « ${avis.texte} ».`);
        exiger((await tel.premierPlan()) !== APPLI, "La demande s'est ouverte toute seule par-dessus l'écran de l'enfant.");
        const d = await demande();
        exiger(d?.status === "pending" && d.received_at, `Demande côté serveur : ${JSON.stringify(d)} (attendu : en attente, reçue par le téléphone).`);
        const dit = await etatConsole(await pageAppels());
        await ctx.console.capture("appels-demande", "Page Appels : demande envoyée, reçue par le téléphone de Hugo", "S33");
        return `Notification « ${avis.titre} » ${attente} s après le clic, sans rien ouvrir ; la console dit : « ${dit} »`;
      });

      await verifier("S33.2", async () => {
        await tel.ouvrirVolet();
        const avis = await jusqua(async () => (await tel.chercher(T("calls_notice_title"), { paquet: "com.android.systemui" }))[0],
          { delai: 15_000, quoi: "la demande des parents dans le volet" });
        await tel.capture("appels-notification", "La demande des parents, dans le volet des notifications");
        await tel.toucherPoint(avis.x, avis.y);
        await tel.attendreTexte(T("calls_intro_asked"), { paquet: APPLI });
        await tel.capture("appels-accord", "Écran d'accord : ce que les parents verraient");
        const { oui, non } = await reponses(tel);
        const { cadres } = await boutonsDUrgence(tel);
        await tel.capture("appels-reponses", "Écran d'accord, en bas : deux réponses de même taille");
        exiger(cadres.length === 0, "Écran d'accord : le SOS ou l'appel d'urgence (112) est affiché en double (ils sont sur l'accueil).");
        exiger(await tel.visible(T("nav_home"), { paquet: APPLI }), "Écran d'accord : l'onglet « Accueil », où sont le SOS et le 112, n'est pas à l'écran.");
        const ecarts = [oui.droite - oui.gauche - (non.droite - non.gauche), oui.bas - oui.haut - (non.bas - non.haut)].map(Math.abs);
        exiger(oui.actif && non.actif && ecarts.every((e) => e <= 2), `« J'accepte » et « Je refuse » n'ont pas la même taille : écarts de ${ecarts.join(" et ")} px.`);
        await jusqua(async () => !(await tel.notifications(APPLI)).some((n) => n.numero === NOTIF_DEMANDE), { delai: 10_000, quoi: "la notification retirée une fois la demande lue" });

        await tel.toucherPoint(non.x, non.y);
        await tel.attendreTexte(T("calls_refused"), { paquet: APPLI });
        await tel.capture("appels-refus", "Refus enregistré : aucun appel n'est envoyé");
        await retourAccueil(tel);
        await jusqua(async () => (await demande()).status === "refused", { delai: 90_000, pas: 2_000, quoi: "le refus enregistré par le serveur" });
        const accord = await dernierAccord();
        exiger(accord?.granted === false, `Registre des accords : ${JSON.stringify(accord)} (attendu : refus).`);

        await recevoirAppel(tel, NUMERO_A);
        await tel.accueil();
        await releve();
        exiger(await aucunNouvelAppel(0), "Un appel est arrivé chez le parent malgré le refus.");
        exiger(!(await autorisationAccordee(tel)), "L'autorisation d'Android est accordée alors que l'enfant a refusé.");
        const carte = await pageAppels();
        await carte.getByText(texteConsole("nextRequest").split("{")[0]).waitFor({ timeout: 15_000 });
        exiger(await bouton(carte, "ask").isDisabled(), "La console propose de redemander tout de suite après un refus.");
        await ctx.console.capture("appels-refus", "Page Appels : le refus est affiché, une nouvelle demande devra attendre", "S33");
        return `Écran ouvert par la notification, SOS et 112 au-dessus en haut comme en bas, réponses de même taille ; après le refus, un appel reçu n'est pas parti ; la console dit : « ${await etatConsole(carte)} »`;
      });

      let accepteLe = Infinity;
      await verifier("S33.3", async () => {
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "nav_settings");
        await tel.toucherImmobile(T("calls_card_title"), { paquet: APPLI });
        await tel.attendreTexte(T("calls_intro"), { paquet: APPLI });
        const { oui } = await reponses(tel);
        accepteLe = await tel.secondes();
        await tel.toucherPoint(oui.x, oui.y);
        const autoriser = await jusqua(() => boutonDemande(tel, true), { delai: 15_000, quoi: "la question d'Android sur le journal d'appels, après l'accord" });
        await tel.capture("appels-question-android", "La question d'Android vient après l'accord de l'enfant, jamais avant");
        await tel.toucherPoint(autoriser.x, autoriser.y);
        const affiche = await tel.attendreTexte(M("calls_state_shared"), { paquet: APPLI, delai: 90_000 });
        await tel.capture("appels-active", "Partage activé par l'enfant");
        const [p, accord] = [await partage(), await dernierAccord()];
        exiger(p?.active && p.decision === "accepted", `Partage côté serveur : ${JSON.stringify(p)}.`);
        exiger(accord?.granted === true && accord.basis === "child_assent" && accord.text_hash, `Registre des accords : ${JSON.stringify(accord)} (attendu : accord d'un enfant de 12 ans, avec l'empreinte du texte lu).`);
        exiger(await notificationSupervision(tel), "Partage actif sans notification de supervision visible.");
        await retourAccueil(tel);
        return `Interrupteur touché, explications lues, « ${T("calls_accept")} », puis question d'Android ; l'appli affiche « ${normaliser(affiche.texte)} » ; accord enregistré avec sa version (${accord.version}).`;
      });

      await verifier("S33.4", async () => {
        // Chaque accord repart de zéro : les appels comptent à partir du premier relevé qui le suit.
        await releve();
        await jusqua(async () => [...(await tel.shell("logcat -d -v epoch -s Appels:I", { tolere: true })).matchAll(/^\s*(\d+)\.\d+.*envoi des appels : STARTED/gm)]
          .some(([, quand]) => Number(quand) >= accepteLe), { delai: 30_000, pas: 2_000, quoi: "le départ du partage sur le téléphone, au premier relevé" });
        etape("appels aux numéros d'aide écrits dans le journal d'Android (jamais composés), puis trois appels reçus");
        for (const numero of AIDE) await journalAndroid(tel, "insert", `--bind number:s:${numero} --bind type:i:2 --bind date:l:${(await tel.secondes()) * 1000} --bind duration:l:60 --bind new:i:0`);
        const ecrits = (await appelsDuTelephone(tel, premier)).filter((a) => AIDE.includes(a.numero)).length;
        exiger(ecrits === AIDE.length, `${ecrits} appel(s) d'aide sur ${AIDE.length} dans le journal d'Android : l'essai ne prouverait rien.`);
        const passes = [await recevoirAppel(tel, NUMERO_A, 3_000)];
        // Appel perdu par l'émulateur : il doit arriver chez le parent comme les autres, et on en décroche un second.
        const perdu = SENS[passes[0].type] === "missed" ? 1 : 0;
        if (perdu) { journal("      appel perdu par l'émulateur au décroché : il compte comme manqué, un autre est simulé"); passes.push(await recevoirAppel(tel, NUMERO_A, 3_000)); }
        passes.push(await recevoirAppel(tel, NUMERO_A), await recevoirAppel(tel, NUMERO_B));
        await tel.accueil();
        exiger(passes.slice(perdu).map((a) => SENS[a.type]).join() === "incoming,missed,missed" && passes[perdu].duree > 0,
          `Appels simulés autrement que prévu : ${passes.map((a) => `type ${a.type}, ${a.duree} s`).join(" ; ")}.`);
        exiger(passes.every((a) => a.numero.includes(TRACE)), "Android n'a pas gardé les numéros des appels simulés : l'essai ne prouverait rien.");
        await releve();
        recus = await jusqua(async () => { const l = await appelsRecus(); return l.length >= passes.length ? l : null; }, { delai: 60_000, pas: 2_000, quoi: `les ${passes.length} appels chez le parent` });
        exiger(await aucunNouvelAppel(passes.length), `${(await appelsRecus()).length} appels chez le parent au lieu de ${passes.length} : un appel d'aide, ou d'avant l'accord, est parti.`);
        passes.forEach((a, i) => {
          const r = recus[i];
          exiger(r.sens === SENS[a.type] && r.duree === a.duree * 1000 && Math.abs(Number(r.date) - a.date) < 1_000,
            `Appel ${i + 1} : ${JSON.stringify(r)} chez le parent, ${JSON.stringify(a)} sur le téléphone.`);
          exiger(r.fin === a.numero.slice(-4), `Appel ${i + 1} : fin « ${r.fin} » chez le parent, numéro finissant par « ${a.numero.slice(-4)} » sur le téléphone.`);
        });
        const codes = recus.map((r) => r.code);
        const [a1, b] = [codes[0], codes.at(-1)];
        exiger(a1 && b && codes.slice(0, -1).every((c) => c === a1) && a1 !== b, "Le code du correspondant ne regroupe pas les appels d'un même numéro, ou confond deux numéros.");
        exiger((await partage()).can_read, "Le serveur ne sait pas que le téléphone peut lire ses appels.");
        return `${passes.length} appels reçus par le parent (décroché ${passes[perdu].duree} s, ${passes.length - 1} manqués), fins de numéro ${recus.map((r) => r.fin).join(", ")}, un code par numéro ; l'appel d'avant l'accord et les ${AIDE.length} appels d'aide n'y sont pas.`;
      });

      await verifier("S33.5", async () => {
        exiger(recus.length, "Aucun appel reçu en S33.4 : rien à chercher.");
        // Les journaux du serveur d'abord : les recherches en base, ensuite, citent le numéro et pourraient l'y écrire.
        const serveur = await journauxContenant(TRACE, debut);
        exiger(serveur.lus.length > 0, "Aucun journal du serveur lu : la recherche ne prouverait rien.");
        exiger(!serveur.trouves.length, `Numéro en clair dans les journaux du serveur : ${serveur.trouves.join(", ")}.`);

        const [tables, temoin] = [await tablesContenant(base, TRACE), await tablesContenant(base, recus[0].code)];
        exiger(temoin.trouvees.includes("public.comm_events"), "La recherche ne retrouve pas le code de l'appel, pourtant en base : elle ne prouverait rien.");
        exiger(!tables.trouvees.length, `Numéro en clair dans la base : ${tables.trouvees.join(", ")}.`);
        exiger(!tables.illisibles.some((nom) => /^(public|app)\./.test(nom)), `Tables du projet non lues : ${tables.illisibles.join(", ")}.`);
        for (const fin of new Set(recus.map((r) => r.fin))) {
          const colonnes = await colonnesValant(base, fin);
          exiger(colonnes.join() === "public.comm_events.counterparty_last4", `Les 4 derniers chiffres « ${fin} » sont dans : ${colonnes.join(", ") || "aucune colonne"} (attendu : la seule colonne prévue).`);
        }
        if (tables.illisibles.length) journal(`      tables internes de Supabase non lues : ${tables.illisibles.join(", ")}`);

        const trace = await tel.shell(`logcat -d --pid=${(await tel.pidAppli()).split(" ")[0]}`, { tolere: true, delai: 30_000 });
        exiger(/envoi des appels/.test(trace), "Journal de l'appli illisible : la recherche ne prouverait rien.");
        exiger(!trace.includes(TRACE), "L'appli écrit un numéro dans le journal d'Android.");
        const dossiers = `/data/data/${APPLI} /data/user_de/0/${APPLI}`;
        const lisibles = Number(await tel.shell(`su 0 grep -rl . ${dossiers} 2>/dev/null | wc -l`, { tolere: true }));
        exiger(lisibles > 0, "Fichiers de l'appli illisibles : la recherche ne prouverait rien.");
        const fichiers = (await tel.shell(`su 0 grep -rl ${TRACE} ${dossiers} 2>/dev/null`, { tolere: true })).trim();
        exiger(!fichiers, `L'appli garde un numéro : ${fichiers.split("\n").join(", ")}.`);

        const chiffres = await base.compter("app.call_full_numbers", `child_id = '${hugo.enfantId}'`);
        exiger(chiffres === recus.length, `${chiffres} numéro(s) chiffré(s) dans app.call_full_numbers (attendu ${recus.length}).`);

        await pageAppels();
        const motif = (num) => new RegExp(`(?:0|\\+33\\s*)${num.replace(/^0/, "").split("").join("\\s*")}`);
        const ligne = (num) => page.locator("table tbody tr td bdi").filter({ hasText: motif(num) });
        await ligne(NUMERO_A).first().waitFor({ timeout: 20_000 });
        const [duA, duB] = [await ligne(NUMERO_A).count(), await ligne(NUMERO_B).count()];
        await ctx.console.capture("appels-partages", "Page Appels : numéro entier déchiffré (accord Lot B2 actif), type, durée, date et heure", "S33");
        exiger(duA === recus.length - 1 && duB === 1, `La console montre ${duA} appel(s) du premier correspondant et ${duB} du second (attendu : ${recus.length - 1} et 1).`);
        return `Aucun numéro en clair dans ${tables.examinees} tables, les journaux du serveur (${serveur.lus.join(", ")}), ni le journal et ${lisibles} fichiers de l'appli ; ${chiffres} numéro(s) chiffré(s) déchiffrés pour le parent (${duA} et ${duB}).`;
      });

      await verifier("S33.6", async () => {
        await tel.lancerAppli();
        await attendreEcranPrincipal(tel);
        await ouvrirOnglet(tel, "nav_settings");
        await tel.toucherImmobile(T("calls_card_title"), { paquet: APPLI });
        // Selon les cartes du dessus, le titre dépasse seul de la barre d'onglets : l'enfant doit
        // quand même voir que c'est coupé, sans défiler (échec réel sur Android 14 et 15).
        await tel.attendreTexte(T("calls_state_off"), { paquet: APPLI });
        await tel.capture("appels-coupe", "« Réglages » : partage coupé par l'enfant, d'un seul geste");
        await jusqua(async () => { const p = await partage(); return !p.active && p.decision === "withdrawn"; }, { delai: 90_000, pas: 2_000, quoi: "l'arrêt enregistré par le serveur" });
        // Compté une fois l'arrêt enregistré, et pas d'après S33.4 : interrompue, elle laisserait « 0 »
        // alors qu'un appel est légitimement parti pendant le partage.
        const avantArret = (await appelsRecus()).length;
        const accord = await dernierAccord();
        exiger(accord?.granted === false, `Registre des accords : ${JSON.stringify(accord)} (attendu : arrêt).`);
        const restants = await base.compter("app.call_full_numbers", `child_id = '${hugo.enfantId}'`);
        exiger(restants === 0, `${restants} numéro(s) entier(s) encore présent(s) dans app.call_full_numbers après l'arrêt du partage.`);
        exiger(await autorisationAccordee(tel), "L'autorisation d'Android a disparu : l'absence d'appel ne prouverait rien.");
        await recevoirAppel(tel, NUMERO_B);
        await tel.accueil();
        await releve();
        exiger(await aucunNouvelAppel(avantArret), "Un appel est arrivé chez le parent après l'arrêt du partage.");
        exiger(await notificationSupervision(tel), "La supervision s'est arrêtée avec le partage : l'absence d'appel ne prouve rien.");
        const carte = await pageAppels();
        await carte.getByText(texteConsole("childCanEnable").replace("{name}", "Hugo")).waitFor({ timeout: 15_000 });
        exiger((await bouton(carte, "stop").count()) === 0, "La console propose encore d'arrêter un partage déjà coupé.");
        exiger(!(await page.content()).replace(/\s/g, "").includes(TRACE), "Un numéro entier reste affiché après l'arrêt du partage.");
        await ctx.console.capture("appels-arretes", "Page Appels : l'enfant a arrêté le partage", "S33");
        return `Interrupteur coupé d'un geste ; appel suivant jamais parti, autorisation d'Android toujours là ; la console dit : « ${await etatConsole(carte)} »`;
      });
    } finally {
      await tel.fermerVolet().catch(() => {});
      await tel.raccrocher().catch(() => {});
      await journalAndroid(tel, "delete", `--where "_id>${premier}"`).catch((e) => journal(`      ⚠ ${e.message}`));
      // Autorisation rendue comme elle a été trouvée ; Android arrête alors l'appli, l'enfant la rouvre.
      await tel.shell(`pm revoke ${APPLI} android.permission.READ_CALL_LOG`, { tolere: true });
      await tel.relancerAppli();
      await jusqua(() => notificationSupervision(tel), { delai: 25_000, quoi: "la supervision relancée après l'essai" }).catch((e) => journal(`      ⚠ ${e.message}`));
      await tel.accueil();
      await page.evaluate(([vue, selection]) => {
        const remettre = (stockage, cle, valeur) => (valeur === null ? stockage.removeItem(cle) : stockage.setItem(cle, valeur));
        remettre(localStorage, "cp.view", vue);
        remettre(sessionStorage, "cp.selection", selection);
      }, console0);
      await page.reload();
    }
  },
};
