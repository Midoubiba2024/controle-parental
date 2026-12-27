// LOT 29 — Petit serveur simulé pour les parcours de la page « Règles d'accès ».
//
// Il GARDE ce que la console écrit, colonne par colonne comme PostgREST : une valeur
// affichée se compare donc à ce que le serveur a vraiment. Il refuse sur demande, répond
// avec retard, et a sa propre horloge (celle du parent peut être fausse). Données fictives.
import { TABLES, RPC, USER } from "../fixtures.mjs";

const H = 3600_000;
const MIN = 60_000;

/** Durée de validité d'une commande selon son type (mêmes valeurs que la migration 0090). */
const VALIDITE = { lock_now: 15 * MIN, pause: 2 * H, resume: 7 * 24 * H, ring: 10 * MIN, ring_stop: 2 * MIN, message: 2 * H };
/** Commandes qui se remplacent l'une l'autre : seule la DERNIÈRE du groupe compte pour un doublon. */
const GROUPES = [["ring", "ring_stop"], ["pause", "resume", "lock_now"]];

/**
 * Dans la page, avant ses propres scripts : suit chaque requête, de son départ à la lecture de
 * sa réponse. `window.calme()` attend qu'il n'y en ait plus et que l'écran soit redessiné. Tout
 * se mesure au rythme de la PAGE : une machine lente allonge l'attente au lieu de la tromper.
 */
function suivreLesRequetes() {
  const { fetch, setTimeout, requestAnimationFrame } = window;   // avant l'horloge simulée
  let enCours = 0;
  let mouvements = 0;
  const compter = (n) => { enCours += n; mouvements += 1; };
  window.fetch = async (...demande) => {
    compter(1);
    try {
      const reponse = await fetch(...demande);
      const lue = () => compter(-1);
      reponse.clone().arrayBuffer().then(lue, lue);
      return reponse;
    } catch (e) {
      compter(-1);
      throw e;
    }
  };
  window.calme = () => new Promise((fin, rater) => {
    let vus = mouvements;
    let tranquilles = 0;
    let restants = 2_000;                                       // 30 secondes au moins
    const tour = () => {
      tranquilles = enCours > 0 || mouvements !== vus ? 0 : tranquilles + 1;
      vus = mouvements;
      if (tranquilles > 8) return requestAnimationFrame(() => requestAnimationFrame(() => fin()));
      if (--restants === 0) return rater(new Error(`la page n'est jamais au calme : ${enCours} requête(s) en cours`));
      setTimeout(tour, 15);
    };
    tour();
  });
}

export class ServeurRegles {
  constructor({ tables = {}, rpc = {}, decalageMs = 0 } = {}) {
    this.tables = structuredClone({ ...TABLES, commands: [], ...tables });
    this.rpc = rpc;
    /** Écart entre l'heure du serveur et celle du navigateur du parent. */
    this.decalageMs = decalageMs;
    /** Écritures reçues : { methode, table, cible, corps }. */
    this.ecritures = [];
    /** Lectures reçues, par table. */
    this.lectures = {};
    /** Refus à venir : (requete) => { code, message } | null. */
    this.refus = null;
    /** Retard de chaque réponse : (requete) => millisecondes, ou promesse à attendre. */
    this.retard = () => 0;
    this.suivant = 1;
  }

  maintenant() { return Date.now() + this.decalageMs; }
  heure(ilYaMs = 0) { return new Date(this.maintenant() - ilYaMs).toISOString(); }

  /** Lignes d'une table qui ont ces valeurs. */
  lignes(table, valeurs = {}) {
    return this.tables[table].filter((l) => Object.entries(valeurs).every(([k, v]) => l[k] === v));
  }
  ligne(table, valeurs = {}) { return this.lignes(table, valeurs)[0] ?? null; }
  ecrituresDe(table) { return this.ecritures.filter((e) => e.table === table); }

  // --- Commandes et téléphone ----------------------------------------------------
  /** Ajoute une commande déjà envoyée (ou exécutée) : les heures sont celles du serveur. */
  commande(type, { ilYaMs = 0, payload = {}, statut = "pending", resultat = null, appareil = this.tables.devices[0].id,
    expireDansMs, recu = null, relevee } = {}) {
    const creee = this.maintenant() - ilYaMs;
    const duree = payload.duration_minutes ? payload.duration_minutes * MIN : VALIDITE[type] ?? H;
    const ligne = {
      id: `cmd-${String(this.suivant++).padStart(4, "0")}`, family_id: this.tables.families[0].id,
      child_id: this.tables.children[0].id, device_id: appareil, type, payload, status: statut, result_code: resultat,
      created_at: new Date(creee).toISOString(),
      expires_at: new Date(expireDansMs == null ? creee + duree : this.maintenant() + expireDansMs).toISOString(),
      delivered_at: statut === "pending" || statut === "cancelled" ? null : new Date(relevee ?? creee).toISOString(),
      acked_at: statut === "acked" ? new Date(creee).toISOString() : null,
      command_receipts: recu,
    };
    this.tables.commands.push(ligne);
    return ligne;
  }
  /** Dernière commande de ce type, dans l'état où le serveur l'a. */
  derniere(type) { return this.lignes("commands", { type }).at(-1) ?? null; }
  /** Le téléphone relève la commande (heure du serveur), sans encore répondre. */
  releve(c) { Object.assign(c, { status: "delivered", delivered_at: this.heure() }); this.contact(c.device_id); return c; }
  /**
   * Le téléphone rend compte. `horloge` : écart de l'horloge du TÉLÉPHONE, qui date
   * `acked_at` ; la console ne doit jamais s'y fier.
   */
  repond(c, resultat, { statut = "acked", horloge = 0 } = {}) {
    if (!c.delivered_at) this.releve(c);
    Object.assign(c, { status: statut, result_code: resultat, acked_at: new Date(this.maintenant() + horloge).toISOString() });
    return c;
  }
  contact(appareil) {
    const d = this.ligne("devices", { id: appareil });
    if (d) d.last_seen_at = this.heure();
  }

  // --- PostgREST -------------------------------------------------------------------
  filtre(url) {
    const tests = [];
    for (const [cle, brut] of url.searchParams) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(cle)) continue;
      const lire = (l) => (cle.includes("->>") ? l[cle.split("->>")[0]]?.[cle.split("->>")[1]] : l[cle]);
      const [op, ...reste] = brut.split(".");
      const valeur = reste.join(".");
      if (op === "eq") tests.push((l) => lire(l) === undefined || String(lire(l)) === valeur);
      else if (op === "in") {
        const choix = valeur.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, ""));
        tests.push((l) => lire(l) === undefined || choix.includes(String(lire(l))));
      } else if (op === "gte") tests.push((l) => lire(l) === undefined || String(lire(l)) >= valeur);
      else if (op === "is" && valeur === "null") tests.push((l) => lire(l) == null);
    }
    return (l) => tests.every((t) => t(l));
  }

  lire(table, url) {
    this.lectures[table] = (this.lectures[table] ?? 0) + 1;
    let lignes = (this.tables[table] ?? []).filter(this.filtre(url));
    const [colonne, sens] = (url.searchParams.get("order") ?? "").split(".");
    if (table === "commands" && colonne) {
      lignes = [...lignes].sort((a, b) => (a[colonne] < b[colonne] ? -1 : 1) * (sens === "desc" ? -1 : 1));
    }
    const limite = Number(url.searchParams.get("limit"));
    return limite > 0 ? lignes.slice(0, limite) : lignes;
  }

  ecrire(methode, table, url, corps) {
    const lignes = (this.tables[table] ??= []);
    if (methode === "DELETE") {
      const partent = lignes.filter(this.filtre(url));
      this.tables[table] = lignes.filter((l) => !partent.includes(l));
      return partent;
    }
    if (methode === "PATCH") {
      const touchees = lignes.filter(this.filtre(url));
      touchees.forEach((l) => Object.assign(l, corps));
      return touchees;
    }
    const cles = url.searchParams.get("on_conflict")?.split(",");
    return [corps].flat().map((nouvelle) => {
      if (table === "commands") return this.commande(nouvelle.type, { payload: nouvelle.payload, appareil: nouvelle.device_id });
      const presente = cles && lignes.find((l) => cles.every((k) => l[k] === nouvelle[k]));
      if (presente) return Object.assign(presente, nouvelle);   // seulement les colonnes envoyées
      const ligne = { id: `${table}-${this.suivant++}`, created_at: this.heure(), ...nouvelle };
      lignes.push(ligne);
      return ligne;
    });
  }

  /**
   * Commande identique encore en attente et pas échue : refusée, comme
   * app.commands_before_insert() (0090). Pour un message, tous ceux en attente comptent.
   */
  doublon(table, methode, corps) {
    if (table !== "commands" || methode !== "POST") return null;
    const pareille = (c) => c?.status === "pending" && Date.parse(c.expires_at) > this.maintenant() && c.type === corps.type
      && JSON.stringify(c.payload) === JSON.stringify(corps.payload ?? {});
    const envoyees = this.lignes("commands", { device_id: corps.device_id });
    const groupe = GROUPES.find((g) => g.includes(corps.type));
    const refusee = corps.type === "message" ? envoyees.some(pareille)
      : groupe != null && pareille(envoyees.filter((c) => groupe.includes(c.type)).at(-1));
    return refusee ? { code: "23505", message: "command_already_pending" } : null;
  }

  /** public.time_limits_save (0108) : une seule limite à la fois, l'autre est mise de côté. */
  limites({ p_child, p_mode, p_daily = null, p_days = null }) {
    const politique = this.ligne("access_policies", { child_id: p_child });
    const autres = this.tables.screen_time_limits.filter((l) => l.child_id !== p_child);
    const jours = this.tables.screen_time_limits.filter((l) => l.child_id === p_child && l.day_of_week != null);
    const reserve = { ...(politique.limit_set_aside ?? {}) };
    if (p_mode === "daily") {
      if (jours.length) reserve.days = Object.fromEntries(jours.map((l) => [String(l.day_of_week), l.limit_minutes]));
      delete reserve.daily;
      this.tables.screen_time_limits = autres;
      politique.daily_limit_minutes = p_daily;
    } else {
      if (politique.daily_limit_minutes != null) reserve.daily = politique.daily_limit_minutes;
      delete reserve.days;
      this.tables.screen_time_limits = [...autres, ...Object.entries(p_days).map(([d, minutes]) => (
        { id: `lim-${d}`, family_id: politique.family_id, child_id: p_child, day_of_week: Number(d), limit_minutes: minutes }))];
      politique.daily_limit_minutes = null;
    }
    politique.limit_set_aside = Object.keys(reserve).length ? reserve : null;
  }

  // --- Branchement au navigateur -----------------------------------------------------
  /** À appeler avant d'installer l'horloge simulée. */
  async brancher(context, { base, supabase, session }) {
    await context.addInitScript(suivreLesRequetes);
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === new URL(base).origin) return route.continue();
      if (url.origin !== supabase) return route.abort();
      const entetes = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*",
        "access-control-expose-headers": "Content-Range" };
      const json = (corps, status = 200) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(corps), headers: entetes }).catch(() => {});
      const methode = req.method();
      if (methode === "OPTIONS") return json({});
      const chemin = url.pathname;
      const corps = (() => { try { return JSON.parse(req.postData() || "{}"); } catch { return {}; } })();
      if (chemin.startsWith("/auth/v1/user")) return json(USER);
      if (chemin.startsWith("/auth/v1/token")) return json(session());
      const table = chemin.split("/").pop();
      return this.repondre(route, { methode, table, url, corps }, { chemin, json, entetes });
    });
    await context.routeWebSocket(/\/realtime\/v1\//, () => {});
  }

  async repondre(route, requete, { chemin, json, entetes }) {
    const { methode, table, url, corps } = requete;
    const req = route.request();
    const attendre = this.retard(requete);
    if (attendre) await (typeof attendre === "number" ? new Promise((fin) => setTimeout(fin, attendre)) : attendre);

    if (chemin.startsWith("/rest/v1/rpc/")) {
      const refus = this.refus?.(requete);
      if (refus) return json({ details: null, hint: null, ...refus }, refus.statut ?? 400);
      if (table === "server_now" && !(table in this.rpc)) return json(this.heure());
      if (table === "time_limits_save") {
        this.ecritures.push({ methode, table, cible: "", corps });
        this.limites(corps);
        return json(null);
      }
      const repondre = this.rpc[table] ?? RPC[table];
      return json(repondre ? repondre(corps) : null);
    }
    if (!chemin.startsWith("/rest/v1/")) return json({});

    const refus = this.refus?.(requete) ?? this.doublon(table, methode, corps);
    if (refus) {
      if (methode !== "GET" && methode !== "HEAD") this.ecritures.push({ methode, table, cible: url.search, corps, refusee: true });
      return json({ details: null, hint: null, ...refus }, refus.statut ?? (refus.code === "23505" ? 409 : 400));
    }
    if (methode !== "GET" && methode !== "HEAD") {
      this.ecritures.push({ methode, table, cible: decodeURIComponent(url.search), corps });
      const touchees = this.ecrire(methode, table, url, corps);
      return (req.headers().prefer ?? "").includes("return=representation") ? json(touchees) : json([], methode === "POST" ? 201 : 200);
    }
    const lignes = this.lire(table, url);
    if (methode === "HEAD") {
      return route.fulfill({ status: 200, body: "", headers: { ...entetes, "content-range": `${lignes.length ? `0-${lignes.length - 1}` : "*"}/${lignes.length}` } });
    }
    if ((req.headers().accept ?? "").includes("vnd.pgrst.object")) {
      return lignes[0] ? json(lignes[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
    }
    return json(lignes);
  }

  /** La page n'a plus rien à envoyer, à lire ni à redessiner. */
  async calme(page) { await page.evaluate(() => window.calme()); }
}
