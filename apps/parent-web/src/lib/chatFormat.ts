/* =============================================================================
   P21 — Logique PURE de présentation de la conversation (aucun import d'exécution).
   - Détection d'un message fait uniquement d'émojis (1 à 6 émojis → affichage en grand) ;
   - Regroupement par jour local et par auteur consécutif (≤ 5 min) ;
   - Recherche tolérante à la casse et aux accents ;
   - Thèmes de conversation (jetons CSS du thème uniquement).
   Testé par scripts/test-logic-chat.mjs (npm run test:logic).
   ============================================================================= */

export const CHAT_THEMES = ["classic", "warm", "forest", "plum"] as const;
export type ChatTheme = typeof CHAT_THEMES[number];

export function isChatTheme(value: unknown): value is ChatTheme {
  return typeof value === "string" && (CHAT_THEMES as readonly string[]).includes(value);
}

/** Au-delà, on reste en taille normale pour éviter qu'une longue suite d'émojis déborde. */
const EMOJI_ONLY_MAX = 6;
/** Deux messages du même auteur à 5 minutes ou moins le même jour sont regroupés visuellement. */
const GROUP_WINDOW_MS = 5 * 60_000;

interface GraphemeSegmenter { segment(input: string): Iterable<{ segment: string }> }
const IntlSeg = (typeof Intl !== "undefined" ? (Intl as unknown as { Segmenter?: new (loc?: string, opts?: { granularity: string }) => GraphemeSegmenter }).Segmenter : undefined);
const segmenter: GraphemeSegmenter | null = IntlSeg ? new IntlSeg(undefined, { granularity: "grapheme" }) : null;

function graphemes(text: string): string[] {
  if (segmenter) return [...segmenter.segment(text)].map((s) => s.segment);
  return [...text];
}

const HAS_EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
// Un graphème purement émoji ne contient ni lettre, ni chiffre (hors keycap #\uFE0F?\u20E3), ni ponctuation ordinaire.
const EMOJI_GRAPHEME = /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)[\uFE0E\uFE0F\u200D\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*)+$/u;

/** Vrai si le message ne contient que 1 à 6 émojis (et éventuellement des espaces). */
export function isEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const parts = graphemes(trimmed).filter((g) => !/^\s+$/.test(g));
  if (parts.length === 0 || parts.length > EMOJI_ONLY_MAX) return false;
  return parts.every((g) => HAS_EMOJI.test(g) && EMOJI_GRAPHEME.test(g));
}

function localDayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface DecoratedMessage<M> {
  msg: M;
  day: string;
  /** Jour affiché en séparateur au-dessus de cette bulle, sinon null. */
  daySeparator: string | null;
  groupedWithPrev: boolean;
  groupedWithNext: boolean;
  emojiOnly: boolean;
}

/** Prépare les séparateurs de jour, le regroupement par auteur et l'indicateur émoji seul. */
export function decorateMessages<M extends { id: string; sender: string; body: string; created_at: string }>(
  messages: readonly M[],
): DecoratedMessage<M>[] {
  const days = messages.map((m) => localDayOf(m.created_at));
  const times = messages.map((m) => Date.parse(m.created_at));
  return messages.map((msg, i) => {
    const day = days[i];
    const prevSame = i > 0
      && days[i - 1] === day
      && messages[i - 1].sender === msg.sender
      && Math.abs(times[i] - times[i - 1]) <= GROUP_WINDOW_MS;
    const nextSame = i + 1 < messages.length
      && days[i + 1] === day
      && messages[i + 1].sender === msg.sender
      && Math.abs(times[i + 1] - times[i]) <= GROUP_WINDOW_MS;
    return {
      msg,
      day,
      daySeparator: i === 0 || days[i - 1] !== day ? day : null,
      groupedWithPrev: prevSame,
      groupedWithNext: nextSame,
      emojiOnly: isEmojiOnlyMessage(msg.body),
    };
  });
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Recherche insensible à la casse et aux accents dans le texte d'un message. */
export function matchesChatQuery(body: string, query: string): boolean {
  const q = fold(query.trim());
  return !q || fold(body).includes(q);
}
