import { RefreshCw } from "lucide-react";
import { useI18n } from "../i18n";
import type { Flash } from "../lib/flash";
import type { AllRefreshState, RefreshState, useRefreshAllReports, useRefreshReport } from "../lib/refreshReport";
import { ic } from "./icons";

export type RefreshHandle = ReturnType<typeof useRefreshReport>;
export type RefreshAllHandle = ReturnType<typeof useRefreshAllReports>;

/**
 * LOT 17 — Bouton « Actualiser maintenant » : demande au téléphone un relevé
 * complet immédiat (commande refresh_report : relevée en 3 s environ tant que le parent est
 * actif dans l'application, sinon en 15 s au plus ; téléphone en veille : à son réveil).
 * `child` : dans le bandeau fixe, présent sur toutes les pages, il dit de quel enfant il s'agit.
 * `allMode` : sur la vue « Tous », interroge tous les téléphones reliés de la famille.
 * `ready` : faux tant que le téléphone n'est pas connu (lecture en cours).
 */
export function RefreshReportButton({ refresh, child, allMode = false, ready = true }: {
  refresh: Pick<RefreshHandle, "busy" | "start">;
  child?: string;
  allMode?: boolean;
  ready?: boolean;
}) {
  const { t } = useI18n();
  const label = allMode ? t("dashboard.refresh.buttonAll")
    : child ? t("dashboard.refresh.buttonFor", { child }) : t("dashboard.refresh.button");
  return (
    // Même libellé pendant l'attente (la zone des messages dit où elle en est) : un « … » plus court
    // ferait bouger les boutons voisins sous le doigt.
    <button type="button" className="ghost refresh-btn" data-help={allMode ? "refresh_all" : "refresh"}
      disabled={refresh.busy || !ready} aria-busy={refresh.busy}
      onClick={() => { void refresh.start(); }} title={label} aria-label={label}>
      <RefreshCw {...ic} size={18} />
      <span>{t("dashboard.refresh.buttonShort")}</span>
    </button>
  );
}

/** Compte rendu de « Actualiser » sur « Tous » : nomme chaque enfant, sans masquer une réussite par un échec. */
export function refreshAllMessage(state: AllRefreshState, { t, fmt }: Pick<ReturnType<typeof useI18n>, "t" | "fmt">): Flash | null {
  switch (state.phase) {
    case "idle": return null;
    case "sending": return { tone: "info", text: t("dashboard.refresh.allSending") };
    case "waiting": return { tone: "info", text: t("dashboard.refresh.allWaiting") };
    case "done": {
      const parts = state.entries.map((e) => {
        if (e.outcome.status === "ok") {
          return t("dashboard.refresh.allChildOk", { name: e.childName, time: fmt.time(e.outcome.at) });
        }
        if (e.outcome.status === "timeout") {
          return t("dashboard.refresh.allChildTimeout", { name: e.childName });
        }
        return t("dashboard.refresh.allChildFailed", { name: e.childName });
      });
      const okCount = state.entries.filter((e) => e.outcome.status === "ok").length;
      const failCount = state.entries.filter((e) => e.outcome.status === "failed").length;
      const tone: Flash["tone"] = okCount === state.entries.length ? "ok"
        : okCount === 0 && failCount === state.entries.length ? "error"
          : "info";
      return { tone, text: `${parts.join(t("dashboard.refresh.allSeparator"))}.` };
    }
  }
}

/**
 * Où en est la dernière demande d'actualisation : message de la zone fixe (null : rien à dire).
 * Envoyée : ce qui va se passer, sans promettre l'instant. Compte rendu arrivé : son heure.
 */
export function refreshMessage(state: RefreshState, { t, fmt }: Pick<ReturnType<typeof useI18n>, "t" | "fmt">): Flash | null {
  switch (state.phase) {
    case "idle": return null;
    case "sending": return { tone: "info", text: t("dashboard.refresh.sending") };
    case "waiting": return { tone: "info", text: t("dashboard.refresh.waiting") };
    default:
      if (state.ok) return { tone: "ok", text: t("dashboard.refresh.done", { time: fmt.time(state.at) }) };
      // Téléphone éteint ou sans réseau : pas une panne, le relevé arrivera plus tard.
      if (state.reason === "timeout") return { tone: "info", text: t("dashboard.refresh.timeout") };
      if (state.reason === "send_failed") return { tone: "error", text: t("dashboard.refresh.sendFailed") };
      if (state.reason === "supervision_not_visible" || state.reason === "supervision_stopped") {
        return { tone: "error", text: t(`dashboard.refresh.${state.reason}`) };
      }
      if (state.reason) return { tone: "error", text: t(`views.rules.instantControl.result.${state.reason}`) };
      return { tone: "error", text: t("dashboard.refresh.failed") };
  }
}
