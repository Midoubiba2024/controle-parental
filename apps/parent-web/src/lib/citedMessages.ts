/* =============================================================================
   Message cité par une réponse (messages.reply_to). S'il est plus ancien que le
   fil chargé, il est lu à part par lots de 40 en parallèle ; s'il n'existe plus,
   on écrit « Message effacé ». Une panne passagère est réessayée automatiquement.
   ============================================================================= */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { Message } from "./types";

const CITED_CHUNK = 40;
const RETRY_DELAYS_MS = [400, 1500, 4000];

export function useCitedMessages(childId: string, messages: readonly Message[]) {
  // Messages lus à part, rattachés à childId ; « null » : effacé.
  const [cache, setCache] = useState<{ childId: string; map: ReadonlyMap<string, Message | null> }>(() => ({
    childId,
    map: new Map(),
  }));
  const [retryTick, setRetryTick] = useState(0);
  const attempts = useRef(0);
  const others = useMemo(
    () => (cache.childId === childId ? cache.map : new Map<string, Message | null>()),
    [cache, childId],
  );
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  const missing = messages
    .map((m) => m.reply_to)
    .filter((id): id is string => !!id && !byId.has(id) && !others.has(id));
  const wanted = [...new Set(missing)].sort().join(",");

  useEffect(() => {
    attempts.current = 0;
  }, [childId, wanted]);

  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ids = wanted.split(",");
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += CITED_CHUNK) chunks.push(ids.slice(i, i + CITED_CHUNK));
    const onOnline = () => {
      if (!stale) setRetryTick((n) => n + 1);
    };

    void Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await supabase.from("messages").select("*").eq("child_id", childId).in("id", chunk);
        return { chunk, data, error };
      }),
    ).then((results) => {
      if (stale) return;
      let failed = false;
      const updates: [string, Message | null][] = [];
      for (const { chunk, data, error } of results) {
        if (error) {
          failed = true;
          continue;
        }
        const found = new Map(((data ?? []) as Message[]).map((m) => [m.id, m]));
        for (const id of chunk) updates.push([id, found.get(id) ?? null]);
      }
      if (updates.length > 0) {
        setCache((cur) => {
          const next = new Map(cur.childId === childId ? cur.map : undefined);
          for (const [id, msg] of updates) next.set(id, msg);
          return { childId, map: next };
        });
      }
      if (!failed) return;
      const delay = RETRY_DELAYS_MS[attempts.current];
      if (delay !== undefined) {
        attempts.current += 1;
        timer = setTimeout(() => {
          if (!stale) setRetryTick((n) => n + 1);
        }, delay);
      }
      window.addEventListener("online", onOnline);
    });

    return () => {
      stale = true;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [wanted, childId, retryTick]);

  /** Après une relecture du fil : ce qui a été lu à part est redemandé. */
  const forget = useCallback(() => {
    attempts.current = 0;
    setCache({ childId, map: new Map() });
  }, [childId]);

  /** undefined : pas encore connu ; null : effacé. */
  const cited = (id: string): Message | null | undefined => byId.get(id) ?? others.get(id);
  return { cited, forget };
}
