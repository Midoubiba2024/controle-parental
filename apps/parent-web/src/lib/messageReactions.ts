/* =============================================================================
   Réactions aux messages de la conversation (docs/31-MESSAGERIE-ENFANT.md).
   Une réaction par personne et par message ; ni notification ni alerte.
   Chargées par lots de 40 en parallèle pour les messages affichés ; un clic sur
   une réaction ne relit ensuite que ce message.
   Serveur antérieur à 0121 (table absente) : « available » reste faux, sans
   message d'erreur ; une coupure réseau passagère est réessayée automatiquement.
   ============================================================================= */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";

/** Les cinq émojis du contrat (les mêmes que la contrainte de la migration 0121). */
export const REACTION_EMOJIS = ["❤️", "👍", "😂", "🤲", "😮"] as const;

const REACTIONS_CHUNK = 40;
const RETRY_DELAYS_MS = [400, 1500, 4000];

export interface MessageReaction {
  message_id: string;
  child_id: string;
  author_kind: "parent" | "child";
  user_id: string;
  emoji: string;
}

type TableState = "unknown" | "available" | "missing";

interface ReactionsStore {
  childId: string;
  status: TableState;
  rows: MessageReaction[];
}

const sameAuthor = (a: Pick<MessageReaction, "message_id" | "user_id">, b: Pick<MessageReaction, "message_id" | "user_id">) =>
  a.message_id === b.message_id && a.user_id === b.user_id;

function isMissingTable(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "PGRST205" || code === "42P01") return true;
  return /could not find the table|relation .* does not exist/i.test(error.message ?? "");
}

export function useMessageReactions(childId: string, messageIds: readonly string[]) {
  const [state, setState] = useState<ReactionsStore>({ childId, status: "unknown", rows: [] });
  const [refreshTick, setRefreshTick] = useState(0);
  const latest = useRef(0);
  const attempts = useRef(0);
  const current = useRef(childId);
  current.current = childId;

  const uniqueIds = useMemo(() => [...new Set(messageIds)], [messageIds]);
  const idsKey = useMemo(() => [...uniqueIds].sort().join(","), [uniqueIds]);
  const idsRef = useRef<readonly string[]>(uniqueIds);
  idsRef.current = uniqueIds;

  const fetchForIds = useCallback(async (ids: readonly string[]): Promise<"ok" | "missing" | "error" | "stale"> => {
    const turn = ++latest.current;
    if (ids.length === 0) {
      setState((cur) => (cur.childId === childId && cur.status === "available" ? { ...cur, rows: [] } : cur));
      return "ok";
    }
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += REACTIONS_CHUNK) chunks.push(ids.slice(i, i + REACTIONS_CHUNK));
    const results = await Promise.all(
      chunks.map((chunk) =>
        supabase.from("message_reactions").select("*").eq("child_id", childId).in("message_id", chunk)),
    );
    if (turn !== latest.current || current.current !== childId) return "stale";
    const collected: MessageReaction[] = [];
    for (const { data, error } of results) {
      if (error) {
        if (isMissingTable(error)) {
          setState({ childId, status: "missing", rows: [] });
          return "missing";
        }
        return "error";
      }
      collected.push(...((data ?? []) as MessageReaction[]));
    }
    setState({ childId, status: "available", rows: collected });
    return "ok";
  }, [childId]);

  useEffect(() => {
    attempts.current = 0;
  }, [childId, idsKey]);

  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onOnline = () => {
      if (!cancelled) setRefreshTick((n) => n + 1);
    };

    void fetchForIds(idsRef.current).then((outcome) => {
      if (cancelled || outcome !== "error") return;
      const delay = RETRY_DELAYS_MS[attempts.current];
      if (delay !== undefined) {
        attempts.current += 1;
        timer = setTimeout(() => {
          if (!cancelled) setRefreshTick((n) => n + 1);
        }, delay);
      }
      window.addEventListener("online", onOnline);
    });

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [childId, idsKey, refreshTick, fetchForIds]);

  const reload = useCallback(() => {
    attempts.current = 0;
    setRefreshTick((n) => n + 1);
  }, []);

  const available = state.childId === childId && state.status === "available";

  // Canal séparé, ouvert seulement si la table existe : sur un ancien serveur, un
  // abonnement à une table inconnue ferait échouer aussi celui des messages.
  useEffect(() => {
    if (!available) return;
    const change = (update: (rows: MessageReaction[]) => MessageReaction[]) =>
      setState((cur) => (cur.childId === childId && cur.status === "available"
        ? { ...cur, rows: update(cur.rows) } : cur));
    const put = (payload: { new: unknown }) => {
      const row = payload.new as MessageReaction;
      change((rows) => [...rows.filter((r) => !sameAuthor(r, row)), row]);
    };
    const filter = `child_id=eq.${childId}`;
    const channel = supabase
      .channel(`react:${childId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "message_reactions", filter }, put)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "message_reactions", filter }, put)
      // Une suppression n'est pas filtrable : elle ne porte que la clé (message, personne).
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "message_reactions" }, (payload) => {
        const old = payload.old as MessageReaction;
        change((rows) => rows.filter((r) => !sameAuthor(r, old)));
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [available, childId]);

  /** Pose, remplace ou (emoji = null) retire sa réaction, puis ne relit que ce message. */
  const react = useCallback(async (messageId: string, emoji: string | null) => {
    const { error } = await supabase.rpc("message_react", { p_message: messageId, p_emoji: emoji });
    if (!error) {
      const { data, error: readErr } = await supabase.from("message_reactions").select("*")
        .eq("child_id", childId).eq("message_id", messageId);
      if (!readErr && current.current === childId) {
        const fresh = (data ?? []) as MessageReaction[];
        setState((cur) => (cur.childId === childId && cur.status === "available"
          ? { ...cur, rows: [...cur.rows.filter((r) => r.message_id !== messageId), ...fresh] }
          : cur));
      }
    }
    return error;
  }, [childId]);

  return { available, rows: available ? state.rows : [], reload, react };
}
