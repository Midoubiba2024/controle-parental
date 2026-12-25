/* =============================================================================
   LOT 34 — Logique commune des pages, sans React ni réseau.
   Essais : scripts/test-logic-defauts-pages.mjs (aucun import à l'exécution ici).
   ============================================================================= */

/* ----------------------------- Écrire ------------------------------------- */

/** Une écriture à la fois, dans l'ordre des gestes. Un échec n'arrête pas les suivantes. */
export function oneByOne(): <T>(write: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (write) => {
    const mine = last.then(write, write);
    last = mine;
    return mine;
  };
}

/**
 * Attend au plus `ms`, puis rend `late` (le client Supabase, lui, n'a aucun délai maximal).
 * N'annule rien : l'envoi peut encore aboutir, l'appelant doit alors relire.
 */
export function atMost<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<L>((done) => { timer = setTimeout(() => done(late), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * Identifiant d'une nouvelle ligne, choisi AVANT l'envoi : refait après une réponse perdue,
 * l'envoi ne crée pas un doublon. (`crypto.randomUUID` manque aux Safari d'avant 15.4.)
 */
export function newId(): string {
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));
}

/* ----------------------------- Relire ------------------------------------- */

export interface Reads {
  /** Nombre de lectures commencées. */
  readonly started: number;
  /**
   * Lit, puis appelle `apply` seulement si aucune autre lecture n'a commencé entre-temps
   * (`apply` rend faux si la réponse est une erreur). La promesse dit si la page est à
   * jour depuis cet appel : une lecture dépassée attend la plus récente.
   */
  run: <T>(read: () => Promise<T>, apply: (answer: T, n: number) => boolean) => Promise<boolean>;
}

/** Lectures d'une même page : la dernière COMMENCÉE est la seule affichée. */
export function latestReads(): Reads {
  let started = 0;
  let latest: Promise<boolean> = Promise.resolve(false);
  return {
    get started() { return started; },
    run(read, apply) {
      const n = ++started;
      latest = read().then((answer) => (n === started ? apply(answer, n) : latest));
      return latest;
    },
  };
}

/* ----------------------------- Réglages ----------------------------------- */

export interface ChosenColumns<Row extends object> {
  /** Ce qu'il faut afficher : la dernière lecture (sans ligne : `defaults`), recouverte par les choix. */
  over: (read: Row | null, defaults: Partial<Row>) => Row | null;
  /** Choix fait à l'écran, à envoyer ; rend son numéro. */
  choose: (patch: Partial<Row>) => number;
  /** Enregistré. `reads` : nombre de lectures déjà commencées (elles ont pu partir avant). */
  saved: (patch: Partial<Row>, choice: number, reads: number) => void;
  /** Refusé : retour à la valeur du serveur. Faux si un choix plus récent l'a déjà remplacé. */
  refused: (patch: Partial<Row>, choice: number) => boolean;
  /** La lecture n° `n` est affichée : elle fait foi pour ce qui était enregistré avant elle. */
  read: (n: number) => void;
}

/**
 * Colonnes touchées à l'écran, affichées sans attendre par-dessus la dernière lecture.
 * Une relecture partie avant un choix ne peut donc pas le défaire à l'écran.
 */
export function chosenColumns<Row extends object>(): ChosenColumns<Row> {
  const wanted = new Map<string, { value: unknown; choice: number }>();   // pas encore enregistré
  const saved = new Map<string, { value: unknown; reads: number }>();     // enregistré, pas encore relu
  let choices = 0;
  return {
    over(read, defaults) {
      if (wanted.size + saved.size === 0) return read;
      const shown: Record<string, unknown> = { ...(read ?? defaults) };
      for (const [column, { value }] of [...saved, ...wanted]) shown[column] = value;
      return shown as Row;
    },
    choose(patch) {
      choices += 1;
      for (const [column, value] of Object.entries(patch)) wanted.set(column, { value, choice: choices });
      return choices;
    },
    saved(patch, choice, reads) {
      for (const [column, value] of Object.entries(patch)) {
        saved.set(column, { value, reads });
        if (wanted.get(column)?.choice === choice) wanted.delete(column);
      }
    },
    refused(patch, choice) {
      const mine = Object.keys(patch).filter((column) => wanted.get(column)?.choice === choice);
      mine.forEach((column) => wanted.delete(column));
      return mine.length > 0;
    },
    read(n) {
      for (const [column, { reads }] of saved) if (n > reads) saved.delete(column);
    },
  };
}

/* ----------------------------- Listes ------------------------------------- */

/**
 * Lit page après page, à la suite de `rows`, jusqu'à `target()` lignes : la cible est
 * relue à chaque page, « charger plus » pendant une relecture l'allonge. Rend null si
 * `current()` devient faux (une autre lecture a commencé).
 */
export async function readPages<T, E>({ rows, target, readPage, merge, current }: {
  rows: T[];
  target: () => number;
  /** Page qui suit la ligne `after` ; `more` : il reste des lignes plus anciennes. */
  readPage: (after: T | null) => Promise<{ page: T[]; more: boolean; error: E | null }>;
  merge: (rows: T[], page: T[]) => T[];
  current: () => boolean;
}): Promise<{ rows: T[]; more: boolean; error: E | null } | null> {
  let all = rows;
  for (;;) {
    const { page, more, error } = await readPage(all[all.length - 1] ?? null);
    if (!current()) return null;
    if (error !== null) return { rows: all, more, error };
    all = merge(all, page);
    if (!more || all.length >= target()) return { rows: all, more, error: null };
  }
}

/** Messages du plus ancien au plus récent : les `limit` derniers. */
export function latestMessages<T extends { id: string; created_at: string }>(rows: readonly T[], limit = Infinity): T[] {
  return [...rows]
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .slice(-limit);
}

/**
 * Ordre d'une liste relue pendant que le parent la lit : figé tant que `wanted` (recherche,
 * période…) ne change pas. Une ligne nouvelle va à la fin, une ligne revenue reprend sa place.
 */
export function steadyOrder() {
  let last: string | null = null;
  let rank = new Map<string, number>();
  return <T>(wanted: string, sorted: readonly T[], idOf: (row: T) => string): T[] => {
    if (wanted !== last) { last = wanted; rank = new Map(); }
    for (const row of sorted) if (!rank.has(idOf(row))) rank.set(idOf(row), rank.size);
    const place = (row: T) => rank.get(idOf(row)) ?? rank.size;
    return [...sorted].sort((a, b) => place(a) - place(b));
  };
}

/** Jour choisi sur la carte, ou null (« Récent ») quand il n'a plus de position. */
export function dayStillThere(chosen: string | null, days: readonly string[]): string | null {
  return chosen !== null && days.includes(chosen) ? chosen : null;
}

const SOS_STEP = { active: 0, acked: 1, resolved: 2 } as const;

/**
 * SOS connus + SOS lus. Un SOS ne revient jamais en arrière (le serveur le refuse) : une
 * réponse partie avant « Aide en route » ne fait pas réapparaître « Actif ».
 */
export function mergeSos<T extends { id: string; status: keyof typeof SOS_STEP; started_at: string }>(
  known: readonly T[], read: readonly T[],
): T[] {
  const byId = new Map(known.map((s) => [s.id, s]));
  for (const s of read) {
    const before = byId.get(s.id);
    if (!before || SOS_STEP[s.status] >= SOS_STEP[before.status]) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
}
