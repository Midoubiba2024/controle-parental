import { supabase } from "./supabase";

/** SOS désigné par le lien d'un message (SMS, WhatsApp, Telegram). */
export interface LinkedSos { id: string; family_id: string; child_id: string }

/**
 * Le lien d'un message ne porte que le DÉBUT de l'identifiant du SOS (« sos=1a2b3c4d ») : le SMS
 * reste court, et ne contient ni la famille ni l'enfant. La RLS borne la recherche aux SOS du
 * parent connecté. null : SOS effacé, ou lecture impossible (la page SOS s'ouvre quand même).
 */
export async function findLinkedSos(start: string): Promise<LinkedSos | null> {
  if (!/^[0-9a-f]{8}$/.test(start)) return null;
  const { data, error } = await supabase.from("sos_events").select("id, family_id, child_id")
    .gte("id", `${start}-0000-0000-0000-000000000000`).lte("id", `${start}-ffff-ffff-ffff-ffffffffffff`)
    .order("started_at", { ascending: false }).limit(1);
  return error ? null : ((data?.[0] as LinkedSos | undefined) ?? null);
}
