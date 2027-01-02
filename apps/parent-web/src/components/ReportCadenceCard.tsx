import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { errorMessage, useI18n } from "../i18n";
import { cadenceApplication, DIRECT_IDLE_MS, REPORT_MAX_MINUTES, REPORT_MIN_MINUTES, reportIntervalOf } from "../lib/reports";
import { useDeviceReportState } from "../lib/refreshReport";
import { useSaving } from "../lib/pageActions";
import { chosenColumns, latestReads } from "../lib/pageLogic";
import { ActionError } from "./ActionError";
import { CadencePicker, intervalShort } from "./CadencePicker";

interface ReportSettings { interval_min: number }

/**
 * LOT 17 — Réglage « Fréquence des relevés » d'un enfant (fiche de l'enfant).
 * Enregistré par la RPC set_report_interval (bornes 1..240 min revérifiées par le
 * serveur), transmis au téléphone en moins de 15 s (device_sync_hint).
 */
export function ReportCadenceCard({ childId, childName, deviceIds }: {
  childId: string; childName: string;
  /** Appareils ACTIFS de l'enfant (accusé attendu de chacun). */
  deviceIds: readonly string[];
}) {
  const { t } = useI18n();
  // undefined : pas encore lue ; null : aucun réglage enregistré.
  const [row, setRow] = useState<ReportSettings | null | undefined | "unavailable">(undefined);
  const unavailable = row === "unavailable";
  const [saved, setSaved] = useState(false);
  const [reads] = useState(latestReads);
  const [chosen] = useState(() => chosenColumns<ReportSettings>());

  const load = useCallback(() => reads.run(async () => supabase.from("report_settings")
    .select("interval_min").eq("child_id", childId).maybeSingle(),
  ({ data, error }, n) => {
    // Table absente : migration 0057 pas encore appliquée (42P01 / PGRST205).
    if (error) { setRow((cur) => (cur === undefined ? "unavailable" : cur)); return false; }
    setRow(data as ReportSettings | null); chosen.read(n);
    return true;
  }), [childId, reads, chosen]);
  useEffect(() => { void load(); }, [load]);

  const write = useCallback(async ({ interval_min }: Partial<ReportSettings>) => {
    setSaved(false);
    const { error } = await supabase.rpc("set_report_interval", { p_child: childId, p_minutes: interval_min });
    const missing = error?.code === "PGRST202" || error?.code === "42883";
    if (missing) setRow("unavailable");
    setSaved(!error);
    return { error: missing ? t("views.family.reports.unavailable") : error ? errorMessage(error) : null };
  }, [childId, t]);
  const saving = useSaving(chosen, reads, write, load);
  const minutes = row === undefined ? null : reportIntervalOf(chosen.over(unavailable ? null : row, {}));

  // Revue N2 : « appliqué » seulement sur accusé du téléphone (device_report_ack, 0060).
  const [tick, setTick] = useState(0);
  const states = useDeviceReportState(childId, tick);
  const application = minutes == null || states == null || deviceIds.length === 0 ? null
    : deviceIds.every((id) => cadenceApplication(minutes, states.find((r) => r.device_id === id)?.applied_interval_min).state === "applied")
      ? "applied" : "pending";
  // En attente : relecture toutes les 5 s pendant une minute.
  useEffect(() => {
    if (application !== "pending") return;
    let n = 0;
    const id = window.setInterval(() => { n += 1; setTick((x) => x + 1); if (n >= 12) window.clearInterval(id); }, 5_000);
    return () => window.clearInterval(id);
  }, [application, minutes]);

  return (
    <div className="stack report-cadence-compact" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <h4 className="sub-title" style={{ margin: 0 }}>{t("views.family.reports.title")}</h4>
        {minutes != null && (
          <CadencePicker label={t("views.family.reports.label")} minutes={minutes}
            min={REPORT_MIN_MINUTES} max={REPORT_MAX_MINUTES} disabled={unavailable}
            busy={saving.busy("interval_min")} onSave={(m, field) => saving.save("interval_min", { interval_min: m }, field)} />
        )}
      </div>
      <ActionError text={saving.errorOf("interval_min")} />
      {unavailable && !saving.errorOf("interval_min") && <p className="muted small" style={{ margin: 0 }}>{t("views.family.reports.unavailable")}</p>}
      {saved && <p className="msg ok" role="status" style={{ margin: 0 }}>{t("views.family.reports.saved")}</p>}
      {!unavailable && minutes != null && application === "applied" && (
        <p className="msg ok" style={{ margin: 0 }}>{t("views.family.reports.applied", { interval: intervalShort(minutes) })}</p>
      )}
      {!unavailable && application === "pending" && (
        <p className="muted small" role="status" style={{ margin: 0 }}>{t("views.family.reports.pending")}</p>
      )}
      <details className="family-more-note">
        <summary>{t("views.family.reports.moreInfo")}</summary>
        <p className="card-sub" style={{ margin: "6px 0 0" }}>{t("views.family.reports.hint", { name: childName, minutes: DIRECT_IDLE_MS / 60_000 })}</p>
      </details>
    </div>
  );
}
