import { useI18n } from "../i18n";
import { deviceReportBadge } from "../lib/commands";
import { fmtAgo } from "../lib/format";
import type { ObservationData } from "../lib/observation";
import { cadenceApplication, DIRECT_IDLE_MS, directView, lastReportAt, reportTiming, type DirectState } from "../lib/reports";
import type { Child, DeviceReportState } from "../lib/types";
import { intervalShort } from "./CadencePicker";

/**
 * Pastille d'état de l'en-tête (LOT 17) : « relevé il y a 2 min · prochain vers 14:35 »,
 * « en retard », ou « aucun relevé, dernier signal … ». Rien si l'appareil de l'enfant
 * affiché n'a jamais rien envoyé.
 *
 * LOT 30 — console ouverte : « en direct » seulement quand des relevés arrivent vraiment.
 * Sinon une ligne dit ce que l'on sait, sans cause supposée : pas encore de réponse du
 * téléphone, appli enfant trop ancienne (déclarée par elle, jamais devinée), direct en pause.
 */
export function ReportPill({ child, obs, reportInterval, reportStates, direct, now }: {
  /** Enfant affiché (jamais le précédent pendant un chargement). */
  child: Child;
  obs: ObservationData;
  /** Fréquence des relevés demandée par le parent, en minutes. */
  reportInterval: number;
  /** Accusés de réglage des appareils de l'enfant ; `null` tant qu'ils ne sont pas lus. */
  reportStates: readonly DeviceReportState[] | null;
  /** Mode direct de la console pour cet enfant (lib/watchBeat.ts). */
  direct: DirectState;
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
  // Aucun relevé complet : le direct ne change rien à ce que l'on peut dire.
  const view = badge.kind === "report" ? directView(direct, st.device_id) : "none";
  const fresh = view === "live" || (timing ? !timing.late : badge.fresh);
  const name = child.display_name;
  const ago = fmtAgo(timing?.lastAt ?? badge.at);
  const note = view === "waiting" ? t("dashboard.deviceFreshnessWaiting")
    : view === "too_old" ? t("dashboard.deviceFreshnessTooOld")
      : view === "paused" ? t("dashboard.deviceFreshnessPaused", { minutes: DIRECT_IDLE_MS / 60_000 }) : null;
  return (
    <div className={`status-pill${fresh ? "" : " stale"}`}>
      <span className="dot" aria-hidden="true" />
      <span className="txt">
        {badge.kind !== "report"
          ? t("dashboard.deviceSignalOnly", { name, ago: fmtAgo(badge.at) })
          : view === "live"
            ? t("dashboard.deviceFreshnessLive", { name, ago })
            : timing?.late
              ? t("dashboard.deviceFreshnessLate", { name, ago, interval: intervalShort(effectiveInterval) })
              // Direct demandé : le prochain relevé peut arriver à tout moment, pas d'heure à annoncer.
              : timing?.nextAtMs != null && view !== "waiting"
                ? t("dashboard.deviceFreshnessNext", { name, ago, time: fmt.time(timing.nextAtMs) })
                : t("dashboard.deviceFreshness", { name, ago })}
        {note && <span className="direct">{note}</span>}
      </span>
    </div>
  );
}
