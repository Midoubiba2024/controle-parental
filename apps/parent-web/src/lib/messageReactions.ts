/* =============================================================================
   Réactions aux messages de la conversation (docs/31-MESSAGERIE-ENFANT.md).
   Une réaction par personne et par message ; ni notification ni alerte.
   Serveur antérieur à 0121 (table absente) : « available » reste faux, sans
   message d'erreur, et la page fonctionne comme avant.
   ============================================================================= */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";

/** Les cinq émojis du contrat (les mêmes que la contrainte de la migration 0121). */
export const REACTION_EMOJIS = ["❤️", "👍", "😂", "🤲", "😮"] as const;

export interface MessageReaction {
  message_id: string;
  child_id: string;
  author_kind: "parent" | "child";
  user_id: string;
  emoji: string;
}

const sameAuthor = (a: Pick<MessageReaction, "message_id" | "user_id">, b: Pick<MessageReaction, "message_id" | "user_id">) =>
  a.message_id === b.message_id && a.user_id === b.user_id;

export function useMessageReactions(childId: string) {
  const [state, setState] = useState<{ childId: string; rows: MessageReaction[] } | null>(null);
  const latest = useRef(0);
  const current = useRef(childId);
  current.current = childId;

  const reload = useCallback(async () => {
    const turn = ++latest.current;
    const { data, error } = await supabase.from("message_reactions").select("*")
      .eq("child_id", childId).order("created_at", { ascending: false }).limit(1000);
    if (turn !== latest.current || current.current !== childId) return;
    if (!error) setState({ childId, rows: (data ?? []) as MessageReaction[] });
  }, [childId]);

  const available = state?.childId === childId;

  // Canal séparé, ouvert seulement si la table existe : sur un ancien serveur, un
  // abonnement à une table inconnue ferait échouer aussi celui des messages.
  useEffect(() => {
    if (!available) return;
    const change = (update: (rows: MessageReaction[]) => MessageReaction[]) =>
      setState((cur) => (cur && cur.childId === childId ? { childId, rows: update(cur.rows) } : cur));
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

  /** Pose, remplace ou (emoji = null) retire sa réaction. */
  const react = useCallback(async (messageId: string, emoji: string | null) => {
    const { error } = await supabase.rpc("message_react", { p_message: messageId, p_emoji: emoji });
    if (!error) await reload();
    return error;
  }, [reload]);

  return { available, rows: available ? state.rows : [], reload, react };
}
