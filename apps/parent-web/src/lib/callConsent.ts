/* =============================================================================
   LOT 38 — Accord de l'enfant pour le détail de ses appels : ce que la console en
   dit (docs/26-APPELS-ACCORD.md §4). Toutes les décisions viennent du serveur
   (calls_consent_view, 0097) ; ici, on choisit seulement les phrases et les boutons.
   PUR (aucun import à l'exécution) : essayé par scripts/test-logic-appels-accord.mjs.
   ============================================================================= */

/** Un téléphone appairé de l'enfant. */
export interface CallPhone {
  device_id: string;
  /** Son application sait lire une demande (elle s'est déjà signalée au serveur). */
  supported: boolean;
  /** « age » et « terms » : l'ancien accord ne compte plus, l'enfant doit choisir de nouveau. */
  sharing: "on" | "off" | "age" | "terms";
  since: string | null;
  /** Autorisation Android donnée ; null = pas encore dit par le téléphone. */
  can_read: boolean | null;
  decision: "accepted" | "refused" | "withdrawn" | "stopped" | null;
  decided_at: string | null;
}

export interface CallRequest {
  id: string;
  status: "pending" | "accepted" | "refused" | "cancelled";
  requested_at: string;
  /** Première lecture par un téléphone de l'enfant. */
  received_at: string | null;
  answered_at: string | null;
}

/** Réponse de calls_consent_view, calls_consent_request et calls_consent_stop. */
export interface CallConsentState {
  terms_ok: boolean;
  phones: CallPhone[];
  /** Dernière demande, quelle que soit sa suite. */
  request: CallRequest | null;
  /** Après un refus ou un retrait : date de la prochaine demande possible. */
  next_request_at: string | null;
}

export const CALL_CONSENT_STATUSES = [
  "noPhone", "shared", "partial", "noPermission", "pending", "age", "terms", "refused", "withdrawn", "stopped", "off",
] as const;
export type CallConsentStatus = (typeof CALL_CONSENT_STATUSES)[number];

export interface CallConsentSummary {
  /** Où en est l'accord : une phrase par valeur (views.calls.consent.status.*). */
  status: CallConsentStatus;
  /** Date de cette phrase. */
  at: string | null;
  /** Demande qui attend une réponse. */
  pending: CallRequest | null;
  /** Aucun téléphone n'a encore dit qu'il sait lire une demande : ne rien promettre au parent. */
  unreachable: boolean;
  /** « Demander l'accord » : possible, après les nouveaux textes, plus tard, ou sans objet. */
  ask: "now" | "terms" | "later" | "none";
  /** Ce que le parent peut arrêter : le partage (et la demande avec), ou la demande seule. */
  stop: "sharing" | "request" | null;
  /** L'enfant peut activer le partage lui-même, sans demande : le parent doit le savoir. */
  childCanEnable: boolean;
  /** Pastille de la carte. « waiting » : une réponse ou l'autorisation Android est attendue. */
  badge: "on" | "waiting" | "off";
  /** Téléphones qui partagent, sur ceux qui savent répondre. */
  on: number;
  total: number;
}

export function summarizeCallConsent(s: CallConsentState): CallConsentSummary {
  const able = s.phones.filter((p) => p.supported);
  const on = able.filter((p) => p.sharing === "on");
  const pending = s.request?.status === "pending" ? s.request : null;
  let status: CallConsentStatus = "off";
  let at: string | null = null;
  const last = able.filter((p) => p.decision !== null && p.decided_at !== null)
    .sort((a, b) => Date.parse(b.decided_at!) - Date.parse(a.decided_at!))[0];
  if (s.phones.length === 0) status = "noPhone";
  else if (on.length > 0) {
    status = on.every((p) => p.can_read === false) ? "noPermission" : on.length < able.length ? "partial" : "shared";
    at = on[0].since;
  } else if (pending) status = "pending";
  else if (able.some((p) => p.sharing === "age")) status = "age";
  else if (able.some((p) => p.sharing === "terms")) status = "terms";
  else if (last && last.decision !== "accepted") { status = last.decision!; at = last.decided_at; }

  // Même ordre que calls_consent_request (0097) : le bouton ne propose rien que le serveur refuserait.
  const everywhere = on.length > 0 && on.length === able.length;
  const ask = s.phones.length === 0 || everywhere || pending ? "none"
    : !s.terms_ok ? "terms" : s.next_request_at ? "later" : "now";
  return {
    status, at, pending, ask, on: on.length, total: able.length,
    unreachable: s.phones.length > 0 && able.length === 0,
    stop: on.length > 0 ? "sharing" : pending ? "request" : null,
    childCanEnable: able.length > 0 && on.length === 0 && !pending && s.terms_ok,
    badge: status === "noPermission" || status === "pending" ? "waiting" : on.length > 0 ? "on" : "off",
  };
}
