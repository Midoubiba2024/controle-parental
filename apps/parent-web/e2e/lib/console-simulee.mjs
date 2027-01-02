/* =============================================================================
   Console réelle + serveur Supabase SIMULÉ AVEC ÉTAT, pour les parcours Playwright.

   Les parcours plus anciens servent des tables figées : une écriture n'y change
   rien, l'ordre et la limite demandés sont ignorés, et une réponse arrive toujours
   aussitôt. Impossible d'y voir un réglage qui en annule un autre, un bouton touché
   pendant une relecture lente ou un fil de plus de 300 messages. Ici :
     - les lectures respectent filtres, tri, limite et curseur (`or=(…)`) ;
     - une écriture modifie les tables comme PostgREST : l'upsert ne touche que les
       colonnes envoyées et prend, sans ligne existante, les valeurs par défaut de la
       table ; une garde peut refuser (SOS clos, migration 0043) ;
     - une réponse peut être RETENUE (`retenir`), refusée (`refuser`) ou coupée ;
     - le temps réel peut répondre et diffuser un changement (`diffuser`).
   Rien ne sort : toute autre origine est coupée. Données 100 % fictives.
   ============================================================================= */
import { randomUUID } from "node:crypto";
import { deplierLesRegles } from "./regles-ouvertes.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { TABLES, RPC, USER } from "../fixtures.mjs";

const SUPABASE_URL = "https://demo-cocon.supabase.co";
const STORAGE_KEY = "sb-demo-cocon-auth-token";
const CORS = {
  "access-control-allow-origin": "*", "access-control-allow-headers": "*",
  "access-control-allow-methods": "*", "access-control-expose-headers": "Content-Range",
};
/** Plafond de lignes d'une réponse (réglage `max-rows` de Supabase). */
const LIGNES_MAX = 1000;

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Attend qu'une condition devienne vraie ; la phrase `quoi` dit ce qui n'est pas arrivé. */
export async function jusquA(condition, quoi, delai = 6_000) {
  const fin = Date.now() + delai;
  for (;;) {
    const v = await condition();
    if (v) return v;
    if (Date.now() > fin) throw new Error(`pas arrivé en ${delai / 1000} s : ${quoi}`);
    await pause(20);
  }
}

/* --------------------------- Filtres PostgREST --------------------------- */

const HORS_FILTRES = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

/** « payload->>minutes » : champ (en texte) d'une colonne JSON ; « devices.x » : ligne jointe. */
function valeurDe(ligne, chemin) {
  if (chemin.includes("->>")) {
    const [colonne, cle] = chemin.split("->>");
    const v = ligne[colonne]?.[cle];
    return v == null ? null : String(v);
  }
  return chemin.split(".").reduce((o, k) => (o == null ? undefined : o[k]), ligne);
}

const sansGuillemets = (v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v);

/** Découpe aux virgules qui ne sont ni entre parenthèses ni entre guillemets. */
function decouper(texte) {
  const parts = [];
  let niveau = 0, cite = false, debut = 0;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (c === '"') cite = !cite;
    else if (!cite && c === "(") niveau++;
    else if (!cite && c === ")") niveau--;
    else if (!cite && niveau === 0 && c === ",") { parts.push(texte.slice(debut, i)); debut = i + 1; }
  }
  parts.push(texte.slice(debut));
  return parts;
}

function compare(ligne, chemin, critere) {
  const v = valeurDe(ligne, chemin);
  // Colonne absente de la donnée fictive : le filtre ne s'y applique pas.
  if (v === undefined) return true;
  const negation = critere.startsWith("not.");
  const [, op, brut] = (negation ? critere.slice(4) : critere).match(/^(\w+)\.([\s\S]*)$/);
  const cible = sansGuillemets(brut);
  const nombre = typeof v === "number";
  const ordre = () => (v == null ? NaN : nombre ? v - Number(cible) : String(v) < cible ? -1 : String(v) > cible ? 1 : 0);
  const res = (() => {
    switch (op) {
      case "eq": return v !== null && String(v) === cible;
      case "neq": return v !== null && String(v) !== cible;
      case "is": return cible === "null" ? v === null : String(v) === cible;
      case "in": return decouper(cible.slice(1, -1)).map(sansGuillemets).includes(String(v));
      case "lt": return ordre() < 0;
      case "lte": return ordre() <= 0;
      case "gt": return ordre() > 0;
      case "gte": return ordre() >= 0;
      case "ilike": {
        const motif = cible.replace(/[.*+?^${}()|[\]]/g, "\\$&").replace(/%/g, ".*").replace(/\\\\(.)/g, "$1");
        return new RegExp(`^${motif}$`, "i").test(String(v ?? ""));
      }
      default: throw new Error(`filtre non simulé : ${chemin}=${critere}`);
    }
  })();
  return negation ? !res : res;
}

/** « (a.lt."x",and(a.eq."x",id.lt."y")) » : une condition vraie suffit (ou toutes, pour « and »). */
function groupe(ligne, texte, toutes) {
  const vrai = (part) => {
    const g = part.match(/^(and|or)(\([\s\S]*\))$/);
    if (g) return groupe(ligne, g[2], g[1] === "and");
    const [, chemin, critere] = part.match(/^([^.]+)\.([\s\S]+)$/);
    return compare(ligne, chemin, critere);
  };
  const parts = decouper(texte.slice(1, -1));
  return toutes ? parts.every(vrai) : parts.some(vrai);
}

function filtrer(lignes, params) {
  return lignes.filter((l) => [...params].every(([cle, critere]) =>
    HORS_FILTRES.has(cle) ? true
      : cle === "or" || cle === "and" ? groupe(l, critere, cle === "and")
        : compare(l, cle, critere)));
}

function trierEtBorner(lignes, params) {
  const ordre = (params.get("order") ?? "").split(",").filter(Boolean).map((o) => {
    const [col, ...options] = o.split(".");
    const sens = options.includes("desc") ? -1 : 1;
    // Comme PostgreSQL : valeurs vides à la fin en ordre croissant, au début en ordre décroissant.
    const vides = options.includes("nullsfirst") ? -1 : options.includes("nullslast") ? 1 : sens;
    return { col, sens, vides };
  });
  const triees = ordre.length === 0 ? lignes : [...lignes].sort((a, b) => {
    for (const { col, sens, vides } of ordre) {
      const x = a[col] ?? null, y = b[col] ?? null;
      if (x === y) continue;
      if (x === null) return vides;
      if (y === null) return -vides;
      return (x < y ? -1 : 1) * sens;
    }
    return 0;
  });
  const debut = Number(params.get("offset") ?? 0);
  return triees.slice(debut, debut + Math.min(LIGNES_MAX, Number(params.get("limit") ?? LIGNES_MAX)));
}

/* ----------------------------- Serveur simulé ---------------------------- */

/** Valeurs par défaut des tables créées par un upsert (migrations 0015, 0019 et 0052). */
const DEFAUTS = {
  safety_settings: { analysis_enabled: false, mutual_visibility: true },
  filter_policy: {
    enabled: true, age_preset: "young_child", blocked_categories: ["adult"], safe_search: true,
    youtube_restriction: "moderate", whitelist_only: false, ask_to_browse: false, log_allowed: false, retention_days: 30,
  },
  location_settings: { enabled: false, mode: "off", periodic_interval_sec: 900, retention_days: 30, high_accuracy: false, geofence_alerts_enabled: false },
  // Une commande naît « en attente », avec la date limite fixée par le serveur (0035 : 10 minutes pour « locate »).
  commands: () => ({ status: "pending", delivered_at: null, acked_at: null, result_code: null,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }),
};
const defautsDe = (table) => (typeof DEFAUTS[table] === "function" ? DEFAUTS[table]() : DEFAUTS[table] ?? {});

/** Gardes du serveur sur une modification : rend l'erreur, ou rien. */
const GARDES = {
  // Migration 0043 : un épisode clos reste clos ; « acquitté » ne redevient pas « actif ».
  sos_events(avant, apres) {
    if (avant.status === "resolved" && (apres.status !== "resolved" || apres.ended_at !== avant.ended_at))
      return { code: "42501", message: "sos : un épisode clos ne peut pas être rouvert" };
    if (avant.status === "acked" && apres.status === "active")
      return { code: "42501", message: "sos : un épisode acquitté ne redevient pas « actif »" };
    return null;
  },
};

/**
 * Nom d'une requête : « GET safety_settings », « POST filter_policy » (ajout ou upsert),
 * « PATCH requests », « DELETE geofences », « RPC history_erase », « AUTH user ».
 */
export function creerServeur(modifier = () => {}) {
  const tables = structuredClone(TABLES);
  modifier(tables);
  const regles = [];
  const recues = [];           // toutes les requêtes, dans l'ordre d'arrivée
  const abonnements = new Set();
  let numero = 0;

  const convient = (quand, r) => (typeof quand === "string" ? r.nom === quand : quand(r));
  const attente = (quand, moment, reponse, fois) => {
    let ouvrir;
    const porte = new Promise((r) => { ouvrir = r; });
    const regle = { quand, moment, porte, reponse, reste: fois ?? Infinity, retenues: [] };
    regles.push(regle);
    return { regle, retirer: () => { const i = regles.indexOf(regle); if (i >= 0) regles.splice(i, 1); }, ouvrir };
  };

  const serveur = {
    tables,
    rpc: {},                   // fonctions propres au cas : { nom: (args) => réponse }
    tempsReel: false,          // vrai : les canaux répondent (« SUBSCRIBED ») et `diffuser` marche

    /** Requêtes reçues portant ce nom. */
    recues: (nom) => recues.filter((r) => r.nom === nom),
    /** Écritures reçues sur une table (POST, PATCH, DELETE), dans l'ordre. */
    ecritures: (table) => recues.filter((r) => r.table === table && r.methode !== "GET" && r.methode !== "HEAD"),

    /**
     * Retient les réponses qui conviennent jusqu'à `ouvrir()`. `moment` :
     *  « avant » : la requête n'est pas encore traitée (envoi lent) ;
     *  « apres » : elle est traitée, sa réponse tarde (une lecture devient donc périmée).
     */
    retenir(quand, { moment = "apres", fois } = {}) {
      const { regle, retirer, ouvrir } = attente(quand, moment, null, fois);
      return {
        get nombre() { return regle.retenues.length; },
        attendre: (n = 1) => jusquA(() => regle.retenues.length >= n, `${n} requête(s) retenue(s) : ${quand}`),
        ouvrir: () => { retirer(); ouvrir(); },
      };
    },

    /** Répond une erreur sans rien écrire. `coupee` : la connexion tombe (aucune réponse). */
    refuser(quand, { statut = 503, code, message = "indisponible", fois, coupee = false, traiterDAbord = false } = {}) {
      const { retirer, ouvrir, regle } = attente(quand, "avant", { statut, corps: { code, message }, coupee, traiterDAbord }, fois);
      ouvrir();
      return { get nombre() { return regle.retenues.length; }, retirer };
    },

    /** Nombre de canaux temps réel abonnés à une table. */
    abonnes: (table) => [...abonnements].filter((a) => a.filtres.some((f) => f.table === table)).length,
    /** Diffuse un changement aux canaux temps réel abonnés (INSERT, UPDATE, DELETE). */
    diffuser(type, table, ligne, ancienne = {}) {
      for (const a of abonnements) {
        const ids = a.filtres.filter((f) => f.table === table && (f.event === "*" || f.event === type)
          && (!f.filter || compare({ ...ancienne, ...ligne }, ...f.filter.split(/=([\s\S]*)/).slice(0, 2)))).map((f) => f.id);
        if (ids.length === 0) continue;
        const colonnes = Object.keys({ ...ancienne, ...ligne }).map((name) => ({ name, type: "text" }));
        a.ws.send(JSON.stringify([a.jonction, null, a.sujet, "postgres_changes", {
          ids, data: { schema: "public", table, type, commit_timestamp: new Date().toISOString(), columns: colonnes,
            record: ligne, old_record: ancienne, errors: null },
        }]));
      }
    },

    async brancher(context, base) {
      await context.route("**/*", (route) => repondre(route, base).catch((e) => {
        // Page fermée pendant une réponse retenue : sans importance pour l'essai.
        if (!/closed|Target page|Route is already handled/i.test(String(e))) throw e;
      }));
      await context.routeWebSocket(/\/realtime\/v1\//, (ws) => {
        ws.onMessage((texte) => {
          if (!serveur.tempsReel || typeof texte !== "string") return;
          const [jonction, ref, sujet, evenement, charge] = JSON.parse(texte);
          const reponse = (response = {}) => ws.send(JSON.stringify([jonction, ref, sujet, "phx_reply", { status: "ok", response }]));
          if (evenement === "phx_join") {
            const filtres = (charge.config?.postgres_changes ?? []).map((f) => ({ ...f, id: ++numero }));
            abonnements.add({ ws, sujet, jonction, filtres });
            reponse({ postgres_changes: filtres });
          } else if (evenement === "phx_leave") {
            for (const a of abonnements) if (a.sujet === sujet && a.ws === ws) abonnements.delete(a);
            reponse();
          } else if (evenement === "heartbeat") reponse();
        });
        ws.onClose(() => { for (const a of abonnements) if (a.ws === ws) abonnements.delete(a); });
      });
    },
  };

  async function repondre(route, base) {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== SUPABASE_URL) return route.abort();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers: CORS, body: "" });

    const r = decrire(req, url);
    recues.push(r);
    const suivies = regles.filter((x) => x.reste > 0 && convient(x.quand, r));
    for (const x of suivies) { x.reste--; x.retenues.push(r); }
    for (const x of suivies.filter((s) => s.moment === "avant")) await x.porte;
    const refus = suivies.find((x) => x.reponse)?.reponse;
    let rendu;
    if (refus) {
      if (refus.traiterDAbord) traiter(r, req);
      if (refus.coupee) return route.abort("connectionreset");
      rendu = { statut: refus.statut, corps: refus.corps };
    } else rendu = traiter(r, req);
    for (const x of suivies.filter((s) => s.moment === "apres")) await x.porte;
    return route.fulfill({
      status: rendu.statut ?? 200, contentType: "application/json",
      headers: { ...CORS, ...(rendu.entetes ?? {}) },
      body: rendu.corps === undefined ? "" : JSON.stringify(rendu.corps),
    });
  }

  function decrire(req, url) {
    const chemin = url.pathname;
    let corps = null;
    try { corps = req.postData() ? JSON.parse(req.postData()) : null; } catch { /* corps illisible */ }
    const r = { methode: req.method(), corps, params: url.searchParams, prefere: req.headers()["prefer"] ?? "" };
    if (chemin.startsWith("/rest/v1/rpc/")) {
      const fonction = chemin.split("/").pop();
      return { ...r, methode: "RPC", fonction, nom: `RPC ${fonction}` };
    }
    if (chemin.startsWith("/rest/v1/")) {
      const table = chemin.slice("/rest/v1/".length);
      return { ...r, table, nom: `${r.methode} ${table}` };
    }
    return { ...r, methode: "AUTH", nom: `AUTH ${chemin.split("/").pop()}` };
  }

  function traiter(r, req) {
    if (r.methode === "AUTH") {
      if (r.nom === "AUTH user") return { corps: USER };
      if (r.nom === "AUTH token") return { corps: session() };
      return { corps: {} };
    }
    if (r.methode === "RPC") {
      const fn = serveur.rpc[r.fonction] ?? RPC_AVEC_ETAT[r.fonction] ?? RPC[r.fonction];
      return { corps: fn ? fn(r.corps ?? {}, tables) : null };
    }
    const objet = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const rendre = (lignes, statut) => {
      if (!r.prefere.includes("return=representation") && r.methode !== "GET") return { statut: r.methode === "POST" ? 201 : 204 };
      if (!objet) return { statut, corps: lignes };
      return lignes.length === 1 ? { statut, corps: lignes[0] } : { statut: 406, corps: { code: "PGRST116", message: `${lignes.length} rows` } };
    };
    const toutes = (tables[r.table] ??= []);
    if (r.methode === "GET" || r.methode === "HEAD") {
      const filtrees = filtrer(toutes, r.params);
      const lignes = trierEtBorner(filtrees, r.params);
      const plage = `${lignes.length ? `0-${lignes.length - 1}` : "*"}/${filtrees.length}`;
      if (r.methode === "HEAD") return { entetes: { "content-range": plage } };
      // Copie : une réponse retenue garde l'état du moment où elle a été calculée.
      return { ...rendre(structuredClone(lignes), 200), entetes: { "content-range": plage } };
    }
    if (r.methode === "POST") {
      const recus = Array.isArray(r.corps) ? r.corps : [r.corps];
      const cles = (r.params.get("on_conflict") ?? "id").split(",");
      const faites = [];
      for (const ligne of recus) {
        const deja = toutes.find((x) => cles.every((c) => ligne[c] !== undefined && x[c] === ligne[c]));
        if (deja && r.prefere.includes("resolution=merge-duplicates")) { Object.assign(deja, ligne); faites.push(deja); continue; }
        if (deja) return { statut: 409, corps: { code: "23505", message: "duplicate key value violates unique constraint" } };
        const neuve = { id: randomUUID(), created_at: new Date().toISOString(), ...defautsDe(r.table), ...ligne };
        toutes.push(neuve);
        faites.push(neuve);
      }
      return rendre(structuredClone(faites), 201);
    }
    const visees = filtrer(toutes, r.params);
    if (r.methode === "DELETE") {
      tables[r.table] = toutes.filter((l) => !visees.includes(l));
      return rendre(structuredClone(visees), 200);
    }
    for (const l of visees) {
      const erreur = GARDES[r.table]?.(l, { ...l, ...r.corps });
      if (erreur) return { statut: 403, corps: erreur };
    }
    for (const l of visees) Object.assign(l, r.corps);
    return rendre(structuredClone(visees), 200);
  }

  return serveur;
}

/* --------------------- Fonctions du serveur, avec état ------------------- */

/** Table, date et identifiants visés par history_erase (0086), pour les types essayés ici. */
const HISTORIQUES = {
  alerts: ["parent_alerts", "created_at"], sos: ["sos_events", "started_at"], battery: ["safety_alerts", "created_at"],
  locations: ["location_fixes", "captured_at"], zones: ["geofence_events", "occurred_at"], web: ["domain_events", "occurred_at"],
  requests: ["requests", "created_at"], messages: ["messages", "created_at"], calls: ["comm_events", "occurred_at"],
  wellbeing: ["safety_signals", "occurred_at"],
};

/** Commande pour chaque appareil actif de la famille ; celles pas encore reçues sont remplacées (0101). */
function pourTous(tables, famille, type, payload, message) {
  const appareils = tables.devices.filter((d) => d.family_id === famille && !d.revoked_at);
  for (const d of appareils) {
    for (const c of tables.commands) if (c.device_id === d.id && ["pause", "resume"].includes(c.type) && c.status === "pending") c.status = "cancelled";
    const commande = { family_id: famille, child_id: d.child_id, device_id: d.id, status: "pending", delivered_at: null, acked_at: null,
      result_code: null, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + (payload.duration_minutes ?? 120) * 60_000).toISOString() };
    tables.commands.push({ id: randomUUID(), ...commande, type, payload });
    if (message) tables.commands.push({ id: randomUUID(), ...commande, type: "message", payload: { message, level: "important", sound: true } });
  }
  return appareils.length;
}

const RPC_AVEC_ETAT = {
  history_erase(args, tables) {
    const [table, date] = HISTORIQUES[args.p_kind];
    const protege = (l) => (args.p_kind === "sos" && l.status !== "resolved") || (args.p_kind === "requests" && l.status === "pending");
    const vise = (l) => {
      if (args.p_ids) return args.p_ids.includes(l.id);
      if (args.p_periods) return args.p_periods.some((p) => l[date] >= p.from && l[date] < p.to);
      if (args.p_older_than_days) return Date.parse(l[date]) < Date.now() - args.p_older_than_days * 86_400_000;
      return args.p_all === true;
    };
    const touchees = tables[table].filter(vise);
    const aEffacer = touchees.filter((l) => !protege(l));
    if (!args.p_dry_run) tables[table] = tables[table].filter((l) => !aEffacer.includes(l));
    return { kind: args.p_kind, count: aEffacer.length, kept: touchees.length - aEffacer.length, linked: {},
      dry_run: !!args.p_dry_run, deleted: args.p_dry_run ? 0 : aEffacer.length };
  },
  /** Réponse à une demande (0099) : tout ou rien, une demande tranchée ne l'est pas deux fois. */
  request_answer(args, tables) {
    const r = tables.requests.find((x) => x.id === args.p_request && x.status === "pending");
    if (!r) return { decided: false };
    const accord = { id: randomUUID(), family_id: r.family_id, child_id: r.child_id, grant_date: args.p_day, request_id: r.id,
      source: "request", bonus_minutes: 0, scope_package: null, allow_package: null, allow_domain: null, created_at: new Date().toISOString() };
    let answer = null;
    if (args.p_approve) {
      answer = args.p_today ? { today: true } : {};
      if (r.kind === "extra_time") { answer = { minutes: args.p_minutes ?? r.payload.minutes }; tables.time_grants.push({ ...accord, bonus_minutes: answer.minutes }); }
      else if (r.kind === "unblock_app" && args.p_today) tables.time_grants.push({ ...accord, allow_package: r.payload.package_name });
      else if (r.kind === "unblock_app") tables.app_rules.push({ id: randomUUID(), family_id: r.family_id, child_id: r.child_id, target_type: "package", target_value: r.payload.package_name, action: "allow", daily_limit_minutes: null });
      else if (args.p_today) tables.time_grants.push({ ...accord, allow_domain: r.payload.domain });
      else {
        tables.filter_rules = tables.filter_rules.filter((f) => !args.p_unblock.includes(f.id));
        tables.filter_rules.push({ id: randomUUID(), family_id: r.family_id, child_id: r.child_id, domain: r.payload.domain, action: "allow", note: "ask_to_browse" });
      }
    }
    Object.assign(r, { status: args.p_approve ? "approved" : "denied", decided_at: new Date().toISOString(), parent_note: args.p_note, answer });
    return { decided: true, told: args.p_message != null };
  },
  /** Bilan de la semaine (0105) : chiffres fictifs. */
  week_summary: () => ({ week_start: "2026-12-14", days: 7, avg_ms: 6_000_000, previous_avg_ms: 7_200_000,
    top_app: { package: "com.exemple.jeu", label: "Jeu Exemple", ms: 17_400_000 },
    longest: { day: "2026-12-19", ms: 10_200_000 }, shortest: { day: "2026-12-16", ms: 2_400_000 } }),
  /** Réglages dans un fichier (0103) : lus, puis remis tout ou rien. */
  settings_export(args, tables) {
    const a = (table) => tables[table].filter((l) => l.child_id === args.p_child);
    const { daily_limit_minutes, finish_praise = true } = a("access_policies")[0] ?? {};
    return { version: 1, rules: { daily_limit_minutes, finish_praise }, day_limits: [], schedules: [], places: [], filter: null,
      apps: a("app_rules").map(({ target_type, target_value, action, daily_limit_minutes, parent_note }) =>
        ({ target_type, target_value, action, daily_limit_minutes, parent_note: parent_note ?? null })),
      sites: a("filter_rules").map(({ domain, action, note }) => ({ domain, action, note })) };
  },
  settings_restore(args, tables) {
    const { rules, apps } = args.p_settings;
    Object.assign(tables.access_policies.find((p) => p.child_id === args.p_child), rules);
    const famille = tables.children.find((c) => c.id === args.p_child).family_id;
    tables.app_rules = [...tables.app_rules.filter((r) => r.child_id !== args.p_child),
      ...apps.map((r) => {
        const avant = tables.app_rules.find((a) => a.child_id === args.p_child &&
          a.target_type === r.target_type && a.target_value === r.target_value);
        return { id: avant?.id ?? randomUUID(), family_id: famille, child_id: args.p_child,
          parent_note: avant?.parent_note ?? null, ...r };
      })];
    return { apps: apps.length, sites: 0, schedules: 0, places: 0 };
  },
  /** « À table ! » et sa fin (0101) : une commande par appareil actif de la famille. */
  family_pause(args, tables) { return pourTous(tables, args.p_family, "pause", { duration_minutes: args.p_minutes }, args.p_message); },
  family_resume(args, tables) { return pourTous(tables, args.p_family, "resume", {}, null); },
  request_withdraw_today(args, tables) {
    const avant = tables.time_grants.length;
    tables.time_grants = tables.time_grants.filter((g) => !(g.request_id === args.p_request && (g.allow_package || g.allow_domain)));
    if (tables.time_grants.length === avant) return false;
    tables.requests.find((r) => r.id === args.p_request).answer = { today: true, withdrawn: true };
    return true;
  },
  alerts_unread_count: (_args, tables) => tables.parent_alerts.filter((a) => a.parent_alert_reads.length === 0).length,
  alerts_mark_read(args, tables) {
    for (const a of tables.parent_alerts) if (args.p_ids.includes(a.id)) a.parent_alert_reads = [{ read_at: new Date().toISOString() }];
    return null;
  },
  alerts_mark_all_read(args, tables) {
    for (const a of tables.parent_alerts) if (a.last_occurred_at <= args.p_seen_until) a.parent_alert_reads = [{ read_at: new Date().toISOString() }];
    return null;
  },
  set_report_interval(args, tables) {
    for (const r of tables.report_settings) if (r.child_id === args.p_child) r.interval_min = args.p_minutes;
    return null;
  },
};

/* ------------------------- Session et navigateur ------------------------- */

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const charge = { sub: USER.id, role: "authenticated", aud: "authenticated", exp, email: USER.email, aal: "aal1", amr: [{ method: "password", timestamp: exp - 60 }] };
  return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64(charge)}.c2lnbmF0dXJl`, token_type: "bearer", expires_in: 3600,
    expires_at: exp, refresh_token: "refresh-factice", user: USER };
}

/** Construit la console une fois, la sert, et ouvre des pages branchées sur un serveur simulé. */
export async function demarrer({ nom, port, microFactice = false }) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const outDir = mkdtempSync(join(tmpdir(), `cocon-${nom}-`));
  // Captures gardées si E2E_CAPTURES désigne un dossier (CI : artefact) ; sinon jetées avec le build.
  const captures = process.env.E2E_CAPTURES || outDir;
  mkdirSync(captures, { recursive: true });
  process.env.VITE_SUPABASE_URL = SUPABASE_URL;
  process.env.VITE_SUPABASE_ANON_KEY = "cle-publique-factice";
  console.log("→ build (dossier temporaire)…");
  await build({ root, logLevel: "warn", build: { outDir, emptyOutDir: true } });
  const web = await preview({ root, logLevel: "warn", build: { outDir }, preview: { port, strictPort: false, open: false } });
  const base = web.resolvedUrls.local[0];
  const executablePath = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
  // Aucun serveur extérieur n'est joignable : seule la console servie ici répond.
  const navigateur = await chromium.launch({ executablePath, args: ["--lang=fr-FR", "--no-proxy-server",
    ...(microFactice ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : []),
    `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${new URL(base).hostname}`] });

  return {
    /** Dossier des captures d'écran. */
    captures,
    /**
     * Ouvre la console sur une page. `style` : feuille ajoutée à la page (ancrage du
     * défilement coupé, par exemple). `vue` : son nom dans localStorage « cp.view ».
     */
    async ouvrir(serveur, vue, { taille = { width: 390, height: 844 }, style = "", rtl = false, initialiser } = {}) {
      const context = await navigateur.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", reducedMotion: "reduce",
        viewport: taille, bypassCSP: true });
      await serveur.brancher(context, base);
      if (initialiser) await initialiser(context);
      await context.addInitScript(([k, s, v]) => { localStorage.setItem(k, s); localStorage.setItem("cp.view", v); },
        [STORAGE_KEY, JSON.stringify(session()), vue]);
      await deplierLesRegles(context);
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const erreurs = [];
      page.on("pageerror", (e) => erreurs.push(String(e)));
      await page.goto(base);
      await page.waitForSelector("main h1");
      if (style) await page.addStyleTag({ content: style });
      if (rtl) await page.evaluate(() => { document.documentElement.dir = "rtl"; });
      await page.waitForLoadState("networkidle").catch(() => {});
      return { page, erreurs, fermer: () => context.close() };
    },
    async arreter() {
      await navigateur.close();
      await new Promise((r) => web.httpServer.close(r));
      rmSync(outDir, { recursive: true, force: true });
    },
  };
}
