import { APPLI, JEU } from "../lib/telephone.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { motifAppli as M } from "../lib/textes.mjs";
import { jusqua, lancer, resteAbsent } from "../lib/outils.mjs";
import { restrictionsEnVigueur } from "../lib/restrictions.mjs";
import { exiger, relireLesRegles, ouvrirSansPause, cibleActive, activerFiltrage, attendreEcranPrincipal,
  commander, ouvrirEtAttendrePause, saisirCode } from "./commun.mjs";

const ADMIN = `${APPLI}/fr.controleparental.child.service.AdminReceiver`;

export default {
  id: "S18",
  titre: "Mode Renforcé (téléphone dédié à l'enfant)",
  fonctions: {
    "S18.1": "L’assistant USB active un téléphone déjà appairé, verrou des réglages demandé avant activation",
    "S18.2": "En mode Renforcé, une appli bloquée est suspendue par Android, qui le signale à l'enfant",
    "S18.3": "Le message d'Android dit à l'enfant que ce sont ses parents qui ont mis l'appli en pause (pas « l'administrateur informatique »)",
    "S18.4": "Règle retirée : l'appli redevient utilisable",
    "S18.5": "Désinstallation et arrêt forcé refusés, VPN permanent sans coupure réseau",
    "S18.6": "Le composeur reste libre avec le 112 prérempli pendant une pause, sans appel",
    "S18.7": "Le verrou se ferme seul, sans interdire le mode sans échec ni la remise à zéro",
    "S18.8": "Retrait depuis la console, restitution du statut et désinstallation",
  },

  async executer(ctx) {
    const { tel, verifier, etat } = ctx;
    const nouvelAppairage = !etat.hugo && etat.retraitLe;
    const cible = { ...(nouvelAppairage ? etat.lea : cibleActive(etat)), paquet: JEU };
    const restrictions = async () => restrictionsEnVigueur(await tel.shell("dumpsys user"));
    // Le verrou livré ferme aussi les options développeur, donc adb : la variante d'essai s'en passe
    // (ReinforcedPolicy, tenu par ReinforcedPolicyTest). Tout le reste du verrou est celui des familles.
    const VERROU = ["no_config_date_time", "no_modify_accounts", "no_add_user", "no_config_vpn", "disallow_config_private_dns"];
    const vpn = async () => (await tel.shell("settings get secure always_on_vpn_app")).trim();
    const secours = (r) => {
      const interdites = r.filter((x) => /^(no_safe_boot|no_factory_reset|no_outgoing_calls|no_sms|no_config_wifi|no_config_mobile_networks|no_airplane_mode)$/.test(x));
      exiger(!interdites.length, `Une voie de secours, les appels ou la connexion sont restreints : ${interdites.join(", ")}.`);
    };
    const parent = etat.parent;
    const suspendu = async () => /suspended=true/.test(await tel.shell(`dumpsys package ${JEU} | grep -m1 'suspended='`, { tolere: true }));
    let proprietaire = false;
    let dialogue = null;   // textes de la boîte d'Android à l'ouverture du jeu suspendu

    await verifier("S18.1", async () => {
      const dossier = process.env.MAJ_DOSSIER;
      const { signingCertSha256 } = JSON.parse(readFileSync(join(dossier, "latest.json"), "utf8"));
      exiger(/^[a-f0-9]{64}$/i.test(signingCertSha256), "Certificat du banc absent.");
      // Essai partiel sans S22 : mettre à jour sur place, sans effacer l’appairage.
      await tel.installer(join(dossier, "controle-parental-enfant-v101.apk"));
      await tel.lancerAppli();
      if (nouvelAppairage) {
        const code = await parent.genererCode(cible.familleId, cible.enfantId);
        await saisirCode(tel, code.code);
      }
      await attendreEcranPrincipal(tel);
      const [actuel] = await ctx.base.lignes(`select id, mode from public.devices where child_id = '${cible.enfantId}' and revoked_at is null order by created_at desc limit 1`);
      exiger(actuel?.mode === "standard" && (nouvelAppairage || actuel.id === cible.appareilId), "Appairage Standard absent ou remplacé.");
      cible.appareilId = actuel.id;
      await parent.politique(cible, { lock_system_settings: true });
      await parent.regleAppli(cible, "block");
      await relireLesRegles(tel);
      await tel.lancerAppli();
      await attendreEcranPrincipal(tel);
      if (!(await tel.tunnelVpn())) await activerFiltrage(tel);
      await tel.shell(`dpm set-active-admin ${ADMIN}`);
      await tel.accueil();
      const script = fileURLToPath(new URL("../../../outils/mode-renforce/Activer-ModeRenforce.ps1", import.meta.url));
      const args = ["-NoLogo", "-NoProfile", "-File", script, "-EmpreinteCertificat", signingCertSha256];
      await lancer("pwsh", [...args, "-Verifier"], { entree: "" });
      const { sortie } = await lancer("pwsh", args, { entree: "ACTIVER\n" });
      exiger(sortie.includes("Mode Renforcé confirmé"), "Confirmation absente de l’assistant.");
      proprietaire = true;
      await jusqua(suspendu, { delai: 15_000, quoi: "la suspension immédiate, sans relance" });
      const r = await restrictions();
      secours(r);
      exiger(![...VERROU, "no_debugging_features"].some((v) => r.includes(v)), `Réglages verrouillés dès l’activation : ${r.join(", ")}.`);
      await jusqua(async () => (await tel.notifications(APPLI)).some(n => n.numero === 2012),
        { delai: 15_000, quoi: "la notification du mode Renforcé" });
      return "Assistant réel, même appareil, suspension immédiate et réglages encore accessibles.";
    });

    try {
      await verifier("S18.2", async () => {
        exiger(proprietaire, "Échec de l’activation.");
        let ok = await jusqua(suspendu, { delai: 30_000, quoi: "la suspension du jeu par Android" }).then(() => true).catch(() => false);
        if (!ok) {
          // Seconde chance : l'appli relit les règles une nouvelle fois.
          await relireLesRegles(tel);
          ok = await jusqua(suspendu, { delai: 30_000, quoi: "la suspension du jeu par Android" }).then(() => true).catch(() => false);
        }
        if (!ok) {
          const etatPaquet = (await tel.shell(`dumpsys package ${JEU} | grep -m2 -E 'suspended|User 0:'`, { tolere: true })).replace(/\s+/g, " ").slice(0, 300);
          const proprietaire = (await tel.shell("dumpsys device_policy | grep -i -m3 -E 'Device Owner|admin=|package='", { tolere: true })).replace(/\s+/g, " ").slice(0, 300);
          const traces = (await tel.shell(`logcat -d -v time | grep -i -E 'setPackagesSuspended|suspend' | tail -4`, { tolere: true })).replace(/\s+/g, " ").slice(0, 400);
          throw new Error(`Mode Renforcé actif et règle « bloquer » posée, mais Android ne suspend pas le jeu après deux relectures des règles. État du paquet : ${etatPaquet || "?"} ; propriétaire : ${proprietaire || "?"} ; journal : ${traces || "(rien)"}`);
        }
        await tel.lancerJeu();
        let jeuOuvert = false;
        try {
          // La boîte peut tarder sur un émulateur chargé : on la guette. Selon la version d'Android, elle vient
          // du système (« android » : appli indisponible) ou des Réglages (« bloqué par l'administrateur »).
          await jusqua(async () => {
            const ecran = await tel.lireEcran();
            jeuOuvert = ecran.some((e) => e.paquet === JEU);
            dialogue = ecran.filter((e) => e.texte && ["android", "com.android.settings"].includes(e.paquet)).map((e) => e.texte.replace(/\s+/g, " "));
            return jeuOuvert || dialogue.some((t) => /disponible|available|admin|suspend|pause|bloqu|blocked|policy|règle|parent/i.test(t));
          }, { delai: 15_000, pas: 1_000, quoi: "la boîte d'Android qui explique à l'enfant pourquoi le jeu ne s'ouvre pas" });
        } finally {
          await tel.capture("renforce-suspendu", "Mode Renforcé : Android refuse d'ouvrir le jeu bloqué et dit pourquoi");
          await tel.retour();   // la boîte est refermée dans tous les cas (rien de laissé à S18.3 et S18.4)
        }
        exiger(!jeuOuvert, "Le jeu suspendu s'est quand même ouvert.");
        return `Jeu suspendu par Android ; l'enfant lit : « ${dialogue.slice(0, 3).join(" — ").slice(0, 200)} »`;
      });

      await verifier("S18.3", async () => {
        if (!dialogue?.length) throw new Error("Aucune boîte d'Android lue à l'ouverture du jeu suspendu (S18.2) : rien à vérifier.");
        // L'appli peut donner à Android le message à afficher (message d'assistance du
        // propriétaire de l'appareil) ; sans lui, Android parle « d'administrateur informatique ».
        exiger(dialogue.some((t) => /parent/i.test(t)), `L'enfant lit seulement le message générique d'Android (« ${dialogue.slice(0, 3).join(" — ").slice(0, 200)} ») : rien ne lui dit que ce sont ses parents qui ont mis le jeu en pause, ni comment leur demander.`);
        return `Le message d'Android nomme les parents : « ${dialogue.find((t) => /parent/i.test(t)).slice(0, 160)} »`;
      });

      await verifier("S18.4", async () => {
        if (!proprietaire) throw new Error("Le mode Renforcé n'a pas pu être installé sur ce téléphone virtuel.");
        await parent.retirerRegleAppli(cible);
        await relireLesRegles(tel);
        await jusqua(async () => !(await suspendu()), { delai: 30_000, quoi: "la fin de la suspension du jeu" });
        await ouvrirSansPause(tel, { duree: 8_000 });
        return "Règle retirée : Android ne suspend plus le jeu, qui s'ouvre normalement.";
      });
      await verifier("S18.5", async () => {
        exiger(proprietaire && await vpn() === APPLI, "VPN permanent absent.");
        exiger((await tel.shell("settings get secure always_on_vpn_lockdown")).trim() !== "1", "Coupure réseau imposée.");
        const refus = await tel.shell(`pm uninstall ${APPLI} 2>&1`, { tolere: true });
        // Le motif change avec Android (14 répond « INTERNAL_ERROR ») : ce qui compte est le refus et l'appli toujours là.
        exiger(/Failure \[DELETE_FAILED_\w+/.test(refus), `Refus de désinstallation attendu : ${refus}`);
        exiger(/^package:/m.test(await tel.shell(`pm path ${APPLI}`, { tolere: true })), "L’application a été désinstallée.");
        const pid = async () => (await tel.shell(`pidof ${APPLI}`, { tolere: true })).trim();
        const avant = await pid();
        await tel.shell(`am force-stop ${APPLI}`, { tolere: true });
        exiger(avant && avant === await pid(), "Android a laissé arrêter l’application.");
        return "Application toujours installée et même processus en vie.";
      });

      await verifier("S18.6", async () => {
        await commander(ctx, cible, "pause");
        try {
          await ouvrirEtAttendrePause(tel);
          await tel.toucher(M("block_emergency_call"), { paquet: APPLI });
          const ouvert = await jusqua(async () => (await tel.lireEcran()).find(
            e => /dialer|telecom|phone/.test(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
            { delai: 15_000, quoi: "le 112 prérempli" });
          await tel.capture("renforce-urgence", "Pause : composeur ouvert, aucun appel");
          exiger(await resteAbsent(async () => (await tel.fenetrePausePosee()) || (await tel.appelEnCours()),
            { duree: 10_000, pas: 1_000 }), "Composeur recouvert ou appel en cours.");
          exiger(await tel.premierPlan() === ouvert.paquet, "Le composeur a été recouvert.");
          return "112 prérempli et composeur libre, sans appel.";
        } finally {
          await tel.accueil();
          await commander(ctx, cible, "resume");
        }
      });

      await verifier("S18.7", async () => {
        await parent.regleAppli(cible, "block");
        await jusqua(suspendu, { delai: 60_000, quoi: "la nouvelle suspension avant retrait" });
        const r = await jusqua(async () => {
          const etat = await restrictions();
          return VERROU.every((v) => etat.includes(v)) && etat;
        }, { delai: 210_000, pas: 3_000, quoi: "le verrou après la fenêtre accélérée du banc" })
          .catch(async (e) => { throw new Error(`${e.message} — en vigueur : ${(await restrictions()).join(", ") || "rien"}`); });
        secours(r);
        return "Réglages verrouillés, voies de secours libres.";
      });
    } finally {
      await verifier("S18.8", async () => {
        exiger(proprietaire, "Le retrait ne peut pas être prouvé sans activation.");
        const [a] = await ctx.base.lignes(`select coalesce(nullif(label, ''), model) as nom from public.devices where id = '${cible.appareilId}'`);
        await ctx.console.retirerAppareil(cible.enfantId === etat.hugo?.enfantId ? "Hugo" : "Léa", a.nom);
        await jusqua(async () => {
          const owners = await tel.shell("dpm list-owners");
          return !owners.includes(APPLI) && !(await tel.shell("dumpsys device_policy")).includes(ADMIN)
            && !(await suspendu()) && await vpn() !== APPLI;
        }, { delai: 180_000, pas: 3_000, quoi: "la restitution du statut, de l’administration, du VPN et du jeu" });
        const r = await restrictions();
        secours(r);
        exiger(!VERROU.some((v) => r.includes(v)), `Réglages encore verrouillés : ${r.join(", ")}.`);
        exiger(/Success/.test(await tel.shell(`pm uninstall ${APPLI}`)), "Application non désinstallable après retrait.");
        return "Statut rendu et application désinstallée.";
      });
      await parent.retirerRegleAppli(cible).catch(() => {});
      await parent.politique(cible, { lock_system_settings: false });
    }
  },
};
