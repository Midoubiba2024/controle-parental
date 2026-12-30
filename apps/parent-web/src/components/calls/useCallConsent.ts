import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../i18n";
import { summarizeCallConsent, type CallConsentState, type CallConsentSummary } from "../../lib/callConsent";
import { LEGAL_FULL_CALLS_VERSION } from "../../lib/legal";
import { supabase } from "../../lib/supabase";
import type { Child } from "../../lib/types";

/** Une réponse de l'enfant, ou l'autorisation Android, peut arriver d'un instant à l'autre. */
const WAITING_MS = 15_000;

type ParentAction = "calls_consent_request" | "calls_consent_stop";

export interface CallConsent {
  state: CallConsentState | null;
  summary: CallConsentSummary | null;
  /** Rien à demander : serveur plus ancien que la console, ou supervision terminée. */
  absent: boolean;
  pendingFullNumber: boolean;
  readError: string | null;
  actionError: string | null;
  busy: boolean;
  refresh: () => Promise<void>;
  /** Demander ou arrêter ; vrai si le serveur l'a fait. */
  act: (fn: ParentAction) => Promise<boolean>;
}

/**
 * LOT 38 — Accord de l'enfant pour ses appels : lu une fois pour toute la page « Appels » (la carte
 * d'accord, et la raison d'une liste vide). `refreshKey` change à chaque relecture de la page.
 */
export function useCallConsent(child: Child, refreshKey: number | null): CallConsent {
  const [answer, setAnswer] = useState<{ childId: string; state: CallConsentState | null } | null>(null);
  const state = answer?.childId === child.id ? answer.state : null;
  const [absent, setAbsent] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Seule la dernière lecture lancée écrit l'état ; aucune ne part pendant une action.
  const last = useRef(0);
  const acting = useRef(false);

  const call = useCallback(async (fn: ParentAction | "calls_consent_view") => {
    const mine = ++last.current;
    const { data, error: e } = await supabase.rpc(fn, { p_child_id: child.id });
    if (mine !== last.current) return null;
    if (e) return e;
    setAnswer({ childId: child.id, state: data as CallConsentState | null });
    // Pas de réponse utile : serveur plus ancien que la console, la page reste comme avant.
    setAbsent(data === null);
    return null;
  }, [child.id]);

  const refresh = useCallback(async () => {
    if (acting.current) return;
    const e = await call("calls_consent_view");
    if (!e) return;
    if (e.code === "PGRST202" || e.code === "42883") setAbsent(true);
    else setReadError(errorMessage(e));
  }, [call]);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);

  async function act(fn: ParentAction) {
    acting.current = true;
    setBusy(true); setActionError(null);
    const e = await call(fn);
    acting.current = false;
    setBusy(false);
    if (!e) return true;
    // Refusé : l'autre parent ou l'enfant a pu agir entre-temps, l'état est relu.
    setActionError(errorMessage(e));
    void refresh();
    return false;
  }

  // terms_version dans la réponse RPC indique le seuil du serveur, pas le texte
  // accepté. Seule call_sharing donne cette version, par téléphone (0097, 0114).
  // Conserver la dernière version connue pendant une relecture, même si elle
  // échoue. L'identité de l'objet renvoyé par la RPC change à chaque réponse.
  const [oldAgreement, setOldAgreement] = useState<{ childId: string; devices: string[] } | null>(null);
  useEffect(() => {
    const active = state?.phones.filter((p) => p.sharing === "on" && p.decision === "accepted");
    if (!active?.length || absent || child.supervision_ended_at) {
      setOldAgreement(null);
      return;
    }
    let cancelled = false;
    void supabase.from("call_sharing").select("device_id,text_version")
      .eq("child_id", child.id).eq("active", true).eq("decision", "accepted")
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const devices = data.filter((row) => active.some((p) => p.device_id === row.device_id)
          && /^\d{4}-\d{2}-\d{2}$/.test(row.text_version) && row.text_version < LEGAL_FULL_CALLS_VERSION)
          .map((row) => row.device_id);
        setOldAgreement({ childId: child.id, devices });
      });
    return () => { cancelled = true; };
  }, [state, child.id, child.supervision_ended_at, absent]);
  const pendingFullNumber = !absent && !child.supervision_ended_at && oldAgreement?.childId === child.id
    && !!state?.phones.some((p) => p.sharing === "on" && p.decision === "accepted" && oldAgreement.devices.includes(p.device_id));
  const summary = state && summarizeCallConsent(state);
  const waiting = summary !== null && (summary.pending !== null || summary.badge === "waiting");
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, WAITING_MS);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);

  return { state, summary, pendingFullNumber, absent: absent || !!child.supervision_ended_at, readError, actionError, busy, refresh, act };
}
