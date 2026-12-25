import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { errorMessage, useI18n } from "../i18n";
import { cadenceApplication, DIRECT_IDLE_MS, REPORT_MAX_MINUTES, REPORT_MIN_MINUTES, reportIntervalOf } from "../lib/reports";
import { useDeviceReportState } from "../lib/refreshReport";
import { CadencePicker, intervalShort } from "./CadencePicker";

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
  const [minutes, setMinutes] = useState<number | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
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

  useEffect(() => {
    let active = true;
    setMinutes(null); setMsg(null); setUnavailable(false);
    void (async () => {
      const { data, error } = await supabase.from("report_settings")
        .select("interval_min").eq("child_id", childId).maybeSingle();
      if (!active) return;
      // Table absente : migration 0057 pas encore appliquée (42P01 / PGRST205).
      if (error) { setUnavailable(true); setMinutes(reportIntervalOf(null)); return; }
      setMinutes(reportIntervalOf(data as { interval_min: number } | null));
    })();
    return () => { active = false; };
  }, [childId]);

  async function save(value: number) {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("set_report_interval", { p_child: childId, p_minutes: value });
    setBusy(false);
    if (error) {
      const missing = error.code === "PGRST202" || error.code === "42883";
      if (missing) setUnavailable(true);
      setMsg({ ok: false, text: missing ? t("views.family.reports.unavailable") : errorMessage(error) });
      return;
    }
    setMinutes(value);
    setMsg({ ok: true, text: t("views.family.reports.saved") });
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <h4 className="sub-title">{t("views.family.reports.title")}</h4>
      <p className="card-sub" style={{ margin: 0 }}>{t("views.family.reports.hint", { name: childName, minutes: DIRECT_IDLE_MS / 60_000 })}</p>
      {minutes != null && (
        <CadencePicker label={t("views.family.reports.label")} minutes={minutes}
          min={REPORT_MIN_MINUTES} max={REPORT_MAX_MINUTES} disabled={busy || unavailable} onSave={save} />
      )}
      {unavailable && !msg && <p className="muted small" style={{ margin: 0 }}>{t("views.family.reports.unavailable")}</p>}
      {msg && <p className={`msg ${msg.ok ? "ok" : "error"}`} role="status" style={{ margin: 0 }}>{msg.text}</p>}
      {!unavailable && minutes != null && application === "applied" && (
        <p className="msg ok" style={{ margin: 0 }}>{t("views.family.reports.applied", { interval: intervalShort(minutes) })}</p>
      )}
      {!unavailable && application === "pending" && (
        <p className="muted small" role="status" style={{ margin: 0 }}>{t("views.family.reports.pending")}</p>
      )}
    </div>
  );
}
