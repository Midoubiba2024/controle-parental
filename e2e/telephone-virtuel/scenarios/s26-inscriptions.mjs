// LOT 22 — Inscriptions sur invitation, prouvées sur la VRAIE pile GoTrue locale (hook
// « Before User Created » activé par supabase/config.toml, migration 0075). Joué juste
// après S01 et l'accord de S25 : la famille DURAND existe, le téléphone de Léa et la tablette fictive se
// sont appairés APRÈS la fermeture de la fenêtre d'inscription ouverte pour le parent.
// Données fictives uniquement (famille DURAND, adresses en @exemple.fr).
import { exiger } from "./commun.mjs";
import { etatFenetre, inscriptionAnonyme, inscriptionEmail } from "../lib/inscriptions.mjs";
import { texteConsole } from "../lib/textes.mjs";

const SANS_INVITATION = "inconnu.durand@exemple.fr";
const INVITE = "second.parent@exemple.fr";
const MOT_DE_PASSE = "Mot-de-passe-fictif-2026";

/** Message d'erreur d'une réponse de Supabase Auth (selon la version d'API : msg ou message). */
const messageAuth = (d) => (d && typeof d === "object" ? d.msg ?? d.message ?? d.error_description ?? "" : String(d ?? ""));

export default {
  id: "S26",
  titre: "Inscriptions sur invitation (l'appairage n'est jamais bloqué)",
  fonctions: {
    "S26.1": "Fenêtre d'inscription fermée : un adulte SANS invitation ne peut pas créer de compte (refus 403 « signup_closed », aucun compte créé)",
    "S26.2": "Fenêtre fermée : l'appairage d'un appareil (session anonyme) fonctionne toujours",
    "S26.3": "Une invitation créée par un parent permet à l'adresse invitée de créer son compte (casse indifférente)",
    "S26.4": "La console explique le refus (message traduit) et annonce sous le bouton que la création de compte est réservée aux invités",
    "S26.5": "Une session anonyme ne peut pas devenir un compte adulte en se donnant une adresse e-mail sans invitation (autre porte, même règle)",
  },

  async executer(ctx) {
    const { base, reglages, verifier, etape, etat, journal } = ctx;
    const { url, cle } = reglages;

    await verifier("S26.1", async () => {
      const fenetre = await etatFenetre(base);
      exiger(!fenetre.ouverte, `La fenêtre d'inscription est encore ouverte (jusqu'à ${fenetre.jusqua}) : le banc ne l'a pas refermée.`);
      const [{ hook }] = await base.lignes("select count(*)::int as hook from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'hook_before_user_created'");
      exiger(hook === 1, "Fonction public.hook_before_user_created absente : la migration 0075 n'est pas appliquée.");
      etape(`inscription de ${SANS_INVITATION} (aucune invitation), fenêtre fermée`);
      const r = await inscriptionEmail(url, cle, SANS_INVITATION, MOT_DE_PASSE);
      journal(`      réponse de Supabase Auth : HTTP ${r.statut} ${JSON.stringify(r.donnees)}`);
      exiger(r.statut === 403, `Inscription sans invitation : HTTP ${r.statut} au lieu de 403 (le hook « Before User Created » est-il actif ?) — ${JSON.stringify(r.donnees)}`);
      exiger(messageAuth(r.donnees) === "signup_closed", `Message de refus « ${messageAuth(r.donnees)} » au lieu de « signup_closed ».`);
      exiger(!r.donnees?.access_token, "Une session a été ouverte malgré le refus.");
      const crees = await base.compter("auth.users", `lower(email) = '${SANS_INVITATION}'`);
      exiger(crees === 0, `${crees} compte(s) ${SANS_INVITATION} existe(nt) dans auth.users malgré le refus.`);
      return `Inscription de ${SANS_INVITATION} refusée par le serveur : HTTP 403, message « signup_closed » ; aucun compte créé.`;
    });

    await verifier("S26.2", async () => {
      exiger(etat.fenetreFermeeA, "Heure de fermeture de la fenêtre inconnue : S01 n'a pas créé le parent.");
      exiger(etat.lea?.familleId, "La famille DURAND n'existe pas (S01 incomplet).");
      // 1. Les appareils de S01 se sont appairés APRÈS la fermeture (téléphone de Léa : vraie appli).
      const appareils = await base.lignes(`select d.id, coalesce(nullif(d.label, ''), d.model) as nom, d.enrolled_at, u.is_anonymous
          from public.devices d join auth.users u on u.id = d.auth_user_id
         where d.family_id = '${etat.lea.familleId}' and d.enrolled_at > '${etat.fenetreFermeeA}' order by d.enrolled_at`);
      const telephone = appareils.find((a) => a.id === etat.lea.appareilId);
      exiger(telephone, `Le téléphone de Léa ne figure pas parmi les appareils appairés après la fermeture de la fenêtre (${etat.fenetreFermeeA}) : ${JSON.stringify(appareils)}`);
      exiger(appareils.every((a) => a.is_anonymous === true), `Un appareil appairé n'a pas de session anonyme : ${JSON.stringify(appareils)}`);
      // 2. Une nouvelle session anonyme s'ouvre toujours, fenêtre fermée.
      const fenetre = await etatFenetre(base);
      exiger(!fenetre.ouverte, "La fenêtre d'inscription est ouverte : la preuve ne vaudrait rien.");
      const anonyme = await inscriptionAnonyme(url, cle);
      exiger(anonyme.statut === 200 && anonyme.donnees?.access_token && anonyme.donnees?.user?.is_anonymous === true,
        `Session anonyme refusée, fenêtre fermée : HTTP ${anonyme.statut} ${JSON.stringify(anonyme.donnees)}`);
      // Session d'essai jamais appairée : effacée tout de suite (la purge quotidienne le ferait à 7 jours).
      await base.executer(`delete from auth.users where id = '${anonyme.donnees.user.id}' and is_anonymous`);
      return `Fenêtre refermée à ${etat.fenetreFermeeA} ; ${appareils.length} appareil(s) appairé(s) ensuite par session anonyme (${appareils.map((a) => a.nom).join(", ")}), dont le téléphone de Léa ; une nouvelle session anonyme s'ouvre toujours (HTTP 200).`;
    });

    await verifier("S26.3", async () => {
      exiger(etat.parent && etat.lea?.familleId, "Parent ou famille DURAND absents (S01 incomplet).");
      etape(`le parent invite ${INVITE} (RPC family_invite_create, comme la page Famille)`);
      const invitation = await etat.parent.rpc("family_invite_create", { p_family_id: etat.lea.familleId, p_email: INVITE, p_role: "parent" });
      exiger(invitation?.invitation_id, `Invitation non créée : ${JSON.stringify(invitation)}`);
      let compte = null;
      try {
        exiger(!(await etatFenetre(base)).ouverte, "La fenêtre d'inscription est ouverte : la preuve ne vaudrait rien.");
        const adresse = "Second.Parent@Exemple.fr";   // casse différente de l'invitation
        etape(`inscription de ${adresse}, fenêtre fermée`);
        const r = await inscriptionEmail(url, cle, adresse, MOT_DE_PASSE);
        journal(`      réponse de Supabase Auth : HTTP ${r.statut} ${r.donnees?.access_token ? "(session ouverte)" : JSON.stringify(r.donnees)}`);
        compte = r.donnees?.user?.id ?? r.donnees?.id ?? null;
        exiger(r.statut === 200 && compte, `Inscription de l'adresse invitée refusée : HTTP ${r.statut} ${JSON.stringify(r.donnees)}`);
        const [{ n }] = await base.lignes(`select count(*)::int as n from auth.users where lower(email) = '${INVITE}' and not is_anonymous`);
        exiger(n === 1, `${n} compte(s) ${INVITE} dans auth.users après l'inscription.`);
        return `Invitation créée par parent@exemple.fr pour ${INVITE} ; l'adresse invitée (écrite « ${adresse} ») crée son compte, fenêtre fermée (HTTP 200).`;
      } finally {
        // Le second parent n'est pas gardé (il changerait les destinataires des alertes des scénarios suivants).
        await etat.parent.rpc("family_invite_revoke", { p_invitation_id: invitation.invitation_id }).catch((e) => journal(`      !! invitation non révoquée : ${e.message}`));
        if (compte) await base.executer(`delete from auth.users where id = '${compte}' and not is_anonymous`).catch((e) => journal(`      !! compte d'essai non effacé : ${e.message}`));
      }
    });

    await verifier("S26.5", async () => {
      exiger(!(await etatFenetre(base)).ouverte, "La fenêtre d'inscription est ouverte : la preuve ne vaudrait rien.");
      const anonyme = await inscriptionAnonyme(url, cle);
      exiger(anonyme.donnees?.access_token, `Session anonyme refusée : HTTP ${anonyme.statut} ${JSON.stringify(anonyme.donnees)}`);
      const id = anonyme.donnees.user.id;
      try {
        etape(`la session anonyme demande l'adresse ${SANS_INVITATION} (PUT /auth/v1/user)`);
        const r = await fetch(`${url}/auth/v1/user`, {
          method: "PUT",
          headers: { apikey: cle, "Content-Type": "application/json", Authorization: `Bearer ${anonyme.donnees.access_token}` },
          body: JSON.stringify({ email: SANS_INVITATION }),
        });
        const corps = await r.text();
        journal(`      réponse de Supabase Auth : HTTP ${r.status} ${corps.slice(0, 200)}`);
        const [compte] = await base.lignes(`select is_anonymous, email, nullif(email_change, '') as en_attente from auth.users where id = '${id}'`);
        exiger(compte?.is_anonymous === true && !compte.email && !compte.en_attente,
          `La session anonyme est devenue un compte e-mail sans invitation (HTTP ${r.status}) : ${JSON.stringify(compte)}`);
        exiger(r.status >= 400, `Conversion acceptée par Supabase Auth (HTTP ${r.status}) alors que le compte reste anonyme : réponse incohérente.`);
        const crees = await base.compter("auth.users", `lower(email) = '${SANS_INVITATION}'`);
        exiger(crees === 0, `Un compte ${SANS_INVITATION} existe après la tentative de conversion.`);
        return `Session anonyme + PUT /auth/v1/user {email: ${SANS_INVITATION}} : refusé (HTTP ${r.status}) ; le compte reste anonyme, sans adresse.`;
      } finally {
        await base.executer(`delete from auth.users where id = '${id}' and is_anonymous`).catch(() => {});
      }
    });

    await verifier("S26.4", async () => {
      exiger(ctx.console?.navigateur, "Console parent non ouverte (S01 incomplet).");
      const attendu = texteConsole("signupClosed");
      const explication = texteConsole("signUpInviteOnly");
      // Navigateur VIERGE (aucune session) : un visiteur qui tente de créer un compte.
      const contexte = await ctx.console.navigateur.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      try {
        const p = await contexte.newPage();
        await p.goto(ctx.console.adresse);
        await p.locator("#login-email").waitFor({ timeout: 30_000 });
        await p.getByRole("button", { name: "Créer un compte parent" }).click();
        const sousBouton = p.locator('[data-testid="signup-invite-only"]');
        await sousBouton.waitFor({ timeout: 10_000 });
        const lu = (await sousBouton.textContent())?.trim();
        exiger(lu === explication, `Phrase sous le bouton : « ${lu} » au lieu de « ${explication} ».`);
        await p.locator("#login-email").fill(SANS_INVITATION);
        await p.locator("#login-password").fill(MOT_DE_PASSE);
        await p.locator("#login-confirm").fill(MOT_DE_PASSE);
        await p.locator("form button[type=submit]").click();
        const alerte = p.locator('[role="alert"]', { hasText: attendu });
        await alerte.waitFor({ timeout: 20_000 }).catch(async () => {
          const vu = await p.locator('[role="alert"]').textContent().catch(() => "?");
          throw new Error(`Message affiché après le refus : « ${vu?.trim()} » au lieu de « ${attendu} ».`);
        });
        const fichier = "console-inscription-refusee.png";
        await p.screenshot({ path: `${ctx.console.dossier}/${fichier}`, fullPage: false });
        ctx.console.captures.push({ fichier, legende: "Console : création de compte refusée sans invitation (message traduit)", scenario: "S26" });
      } finally {
        await contexte.close().catch(() => {});
      }
      const crees = await base.compter("auth.users", `lower(email) = '${SANS_INVITATION}'`);
      exiger(crees === 0, `Un compte ${SANS_INVITATION} a été créé depuis la console malgré le refus.`);
      return `Console : sous « Créer un compte », la phrase « ${explication} » ; après l'envoi, le message « ${attendu} » ; aucun compte créé.`;
    });
  },
};
