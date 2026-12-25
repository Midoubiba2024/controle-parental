import { Trans, useI18n } from "../i18n";
import { deviceReportBadge } from "../lib/commands";
import { fmtAgo } from "../lib/format";
import type { ObservationData } from "../lib/observation";
import { cadenceApplication, lastReportAt, pillState, type DirectState } from "../lib/reports";
import type { Child, DeviceReportState } from "../lib/types";
import { intervalShort } from "./CadencePicker";

/**
 * Pastille d'état de l'en-tête (LOT 17). Rien si l'appareil de l'enfant affiché n'a jamais
 * rien envoyé. TOUJOURS deux lignes, sans retour à la ligne : son texte change tout seul, et
 * la page ne doit pas bouger sous le doigt (alerte SOS, « Verrouiller »).
 *  1. « Appareil de Léa · relevé il y a 2 min » : un prénom long est coupé, jamais l'âge ;
 *  2. le prochain relevé, son retard, ou l'état du direct (LOT 30) : seulement ce que l'on
 *     sait, sans cause supposée (lib/reports.ts, pillState).
 */
export function ReportPill({ child, obs, reportInterval, reportStates, direct, position = false, now }: {
  /** Enfant affiché (jamais le précédent pendant un chargement). */
  child: Child;
  obs: ObservationData;
  /** Fréquence des relevés demandée par le parent, en minutes. */
  reportInterval: number;
  /** Accusés de réglage des appareils de l'enfant ; `null` tant qu'ils ne sont pas lus. */
  reportStates: readonly DeviceReportState[] | null;
  /** Mode direct de la console pour cet enfant (lib/watchBeat.ts). */
  direct: DirectState;
  /** Page « Localisation » : la position garde son propre rythme, la pastille ne laisse pas croire le contraire. */
  position?: boolean;
  now: number;
}) {
  const { t, fmt } = useI18n();
  // Uniquement si un relevé RÉEL existe pour un appareil actif DE L'ENFANT AFFICHÉ.
  const liveIds = new Set(obs.devices.filter((d) => !d.revoked_at).map((d) => d.id));
  const st = obs.loading ? null
    : obs.status.find((s) => liveIds.has(s.device_id) && (s.child_id == null || s.child_id === child.id)) ?? null;
  // Date d'un RELEVÉ COMPLET (jamais d'une ligne réduite) ; sans relevé complet :
  // « aucun relevé, dernier signal … », jamais en vert (lib/commands.ts).
  const badge = st ? deviceReportBadge(st, now) : null;
  if (!st || !badge) return null;
  // Revue N2 : dernier relevé RÉUSSI (même sans nouvelle ligne d'état) et retard jugé sur la
  // fréquence APPLIQUÉE par le téléphone (accusé), jamais sur celle demandée.
  const devState = reportStates?.find((r) => r.device_id === st.device_id) ?? null;
  const interval = reportStates == null ? reportInterval
    : cadenceApplication(reportInterval, devState?.applied_interval_min).effective;
  // Aucun relevé complet : le direct ne change rien à ce que l'on peut dire.
  const pill = badge.kind === "report"
    ? pillState(direct, st.device_id, lastReportAt(st.captured_at, devState?.last_report_at) ?? badge.at, interval, obs.fetchedAt ?? now, now) : null;
  const line = !pill ? t("dashboard.deviceSignal", { ago: fmtAgo(badge.at) })
    : pill.line === "live" ? t(position ? "dashboard.deviceFreshnessPosition" : "dashboard.deviceFreshnessLive")
      : pill.line === "waiting" ? t("dashboard.deviceFreshnessWaiting")
        : pill.line === "silent" ? t("dashboard.deviceFreshnessSilent")
          : pill.line === "too_old" ? t("dashboard.deviceFreshnessTooOld")
            : pill.line === "paused" ? t("dashboard.deviceFreshnessPaused")
              : pill.line === "late" ? t("dashboard.deviceFreshnessLate", { interval: intervalShort(interval) })
                : pill.nextAtMs != null ? t("dashboard.deviceFreshnessNext", { time: fmt.time(pill.nextAtMs) })
                  : t("dashboard.deviceFreshnessSoon");
  return (
    <div className={`status-pill${pill?.fresh ? "" : " stale"}`}>
      <span className="dot" aria-hidden="true" />
      <span className="txt">
        <span className="report">
          <Trans k={pill ? "dashboard.deviceFreshness" : "dashboard.deviceSignalOnly"}
            params={{ name: child.display_name, ago: fmtAgo(pill ? new Date(pill.reportAtMs) : badge.at) }}
            tags={{ who: (c) => <span className="who">{c}</span>, age: (c) => <span className="age">{c}</span> }} />
        </span>
        <span className="next">{line}</span>
      </span>
    </div>
  );
}
