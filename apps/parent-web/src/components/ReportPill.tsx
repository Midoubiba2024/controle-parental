import { useI18n } from "../i18n";
import { deviceReportBadge } from "../lib/commands";
import { fmtAgo } from "../lib/format";
import type { ObservationData } from "../lib/observation";
import { cadenceApplication, lastReportAt, reportTiming } from "../lib/reports";
import type { Child, DeviceReportState } from "../lib/types";
import { intervalShort } from "./CadencePicker";

/**
 * Pastille d'état de l'en-tête (LOT 17) : « relevé il y a 2 min · prochain vers 14:35 »,
 * « en retard », ou « aucun relevé, dernier signal … ». Rien si l'appareil de l'enfant
 * affiché n'a jamais rien envoyé.
 */
export function ReportPill({ child, obs, reportInterval, reportStates, now }: {
  /** Enfant affiché (jamais le précédent pendant un chargement). */
  child: Child;
  obs: ObservationData;
  /** Fréquence des relevés demandée par le parent, en minutes. */
  reportInterval: number;
  /** Accusés de réglage des appareils de l'enfant ; `null` tant qu'ils ne sont pas lus. */
  reportStates: readonly DeviceReportState[] | null;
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
  // Mesuré à l'heure de LECTURE des données. Revue N2 : dernier relevé RÉUSSI (même sans
  // nouvelle ligne d'état) et retard jugé sur la fréquence APPLIQUÉE par le téléphone
  // (accusé), jamais sur celle demandée.
  const devState = reportStates?.find((r) => r.device_id === st.device_id) ?? null;
  const lastAt = badge.kind === "report" ? lastReportAt(st.captured_at, devState?.last_report_at) : null;
  const effectiveInterval = reportStates == null ? reportInterval
    : cadenceApplication(reportInterval, devState?.applied_interval_min).effective;
  const timing = lastAt ? reportTiming(lastAt, effectiveInterval, obs.fetchedAt ?? now) : null;
  const fresh = timing ? !timing.late : badge.fresh;
  const name = child.display_name;
  return (
    <div className={`status-pill${fresh ? "" : " stale"}`}>
      <span className="dot" aria-hidden="true" />
      {badge.kind !== "report"
        ? t("dashboard.deviceSignalOnly", { name, ago: fmtAgo(badge.at) })
        : timing?.nextAtMs != null
          ? t("dashboard.deviceFreshnessNext", { name, ago: fmtAgo(timing.lastAt ?? badge.at), time: fmt.time(timing.nextAtMs) })
          : timing?.late
            ? t("dashboard.deviceFreshnessLate", { name, ago: fmtAgo(timing.lastAt ?? badge.at), interval: intervalShort(effectiveInterval) })
            : t("dashboard.deviceFreshness", { name, ago: fmtAgo(badge.at) })}
    </div>
  );
}
