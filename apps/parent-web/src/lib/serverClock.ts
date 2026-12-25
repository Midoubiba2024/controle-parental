// LOT 29 — Heure du SERVEUR. L'horloge de l'ordinateur ou du téléphone du parent peut être
// fausse, comme celle du téléphone de l'enfant : une commande paraîtrait expirée, ou une
// sonnerie finie, à tort. Seul le serveur écrit les heures auxquelles on compare « maintenant ».
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { clockOffsetMs } from "./commands";
import { useOnReturn } from "./onReturn";

/**
 * Écart (ms) à ajouter à Date.now() pour obtenir l'heure du serveur, mesuré à l'ouverture
 * de la page et à chaque retour au premier plan. 0 tant qu'il est inconnu ; une mesure
 * impossible (hors ligne, serveur sans public.server_now()) garde l'écart précédent, sans
 * rien afficher.
 */
export function useServerClockOffset(): number {
  const [offset, setOffset] = useState(0);
  const measure = useCallback(async () => {
    const sentAt = Date.now();
    const { data, error } = await supabase.rpc("server_now");
    const measured = error ? null : clockOffsetMs(sentAt, Date.now(), data);
    if (measured != null) setOffset(measured);
  }, []);
  useEffect(() => { void measure(); }, [measure]);
  useOnReturn(() => { void measure(); });
  return offset;
}
