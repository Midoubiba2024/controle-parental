import { supabase } from "./supabase";

export type EveningChoice = { child_id: string; window_id: string } & (
  | { delay_minutes: number }
  | { until_minute: number }
  | { lift: true }
);
export interface EveningException {
  child_id: string;
  window_id: string;
  assignment_id: string;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  note: string | null;
}

export async function getEvenings(familyId: string): Promise<EveningException[]> {
  const { data, error } = await supabase.from("evening_exceptions").select("*").eq("family_id", familyId);
  if (error) throw error;
  return data;
}

export async function setEvening(familyId: string, targets: EveningChoice[], note?: string) {
  const { error } = await supabase.rpc("set_evening", { p_family: familyId, p_targets: targets, p_note: note });
  if (error) throw error;
}

export async function cancelEvening(familyId: string, children: string[]) {
  const { error } = await supabase.rpc("cancel_evening", { p_family: familyId, p_children: children });
  if (error) throw error;
}

export async function getFamilyTimeZone(familyId: string): Promise<string> {
  const { data, error } = await supabase.from("families").select("time_zone").eq("id", familyId).single();
  if (error) throw error;
  return data.time_zone;
}

export async function setFamilyTimeZone(familyId: string, timeZone: string) {
  const { error } = await supabase.from("families").update({ time_zone: timeZone }).eq("id", familyId).select("id").single();
  if (error) throw error;
}
