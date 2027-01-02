/* =============================================================================
   Message cité par une réponse (messages.reply_to). Le serveur vide reply_to
   quand le message cité est effacé : la citation vue pendant cette visite est
   retenue, pour afficher « Message effacé » au lieu de la faire disparaître.
   Un message cité plus ancien que le fil chargé est lu à part.
   ============================================================================= */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { Message } from "./types";

export function useCitedMessages(childId: string, messages: readonly Message[]) {
  const seen = useRef(new Map<string, string>());
  // Messages lus à part ; « null » : effacé.
  const [others, setOthers] = useState<ReadonlyMap<string, Message | null>>(new Map());
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  for (const m of messages) if (m.reply_to) seen.current.set(m.id, m.reply_to);

  const missing = messages
    .map((m) => m.reply_to ?? seen.current.get(m.id))
    .filter((id): id is string => !!id && !byId.has(id) && !others.has(id));
  const wanted = [...new Set(missing)].sort().join(",");

  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    const ids = wanted.split(",");
    void supabase.from("messages").select("*").eq("child_id", childId).in("id", ids).then(({ data, error }) => {
      if (stale || error) return;
      const found = new Map(((data ?? []) as Message[]).map((m) => [m.id, m]));
      setOthers((cur) => {
        const next = new Map(cur);
        for (const id of ids) next.set(id, found.get(id) ?? null);
        return next;
      });
    });
    return () => { stale = true; };
  }, [wanted, childId]);

  /** Après une relecture du fil : ce qui a été lu à part est redemandé. */
  const forget = useCallback(() => setOthers(new Map()), []);
  const citedIdOf = (m: Message): string | null => m.reply_to ?? seen.current.get(m.id) ?? null;
  /** undefined : pas encore connu ; null : effacé. */
  const cited = (id: string): Message | null | undefined => byId.get(id) ?? others.get(id);
  return { cited, citedIdOf, forget };
}
