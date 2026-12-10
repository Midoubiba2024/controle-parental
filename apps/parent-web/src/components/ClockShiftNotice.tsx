import { Clock } from "lucide-react";
import { useI18n } from "../i18n";
import { ic } from "./icons";
import type { Device, DeviceStatus } from "../lib/types";

/**
 * LOT 21 (défaut S19.1) — l'heure du téléphone de l'enfant a été fortement changée depuis
 * l'appairage (device_status.clock_shift_minutes, migration 0080). Android re-date alors
 * tout l'historique d'usage : l'appli exclut par prudence le temps d'écran qui pourrait
 * venir d'avant l'appairage ou d'une coupure. Le parent le sait (rien n'est caché), sans
 * aucun contenu : seulement le décalage NET (il disparaît quand l'heure est remise).
 */
export function clockShiftOf(status: readonly DeviceStatus[], devices: readonly Device[]): number | null {
  const live = new Set(devices.filter((d) => !d.revoked_at).map((d) => d.id));
  let worst: number | null = null;
  for (const s of status) {
    const m = s.clock_shift_minutes;
    if (!live.has(s.device_id) || m == null || m === 0) continue;
    if (worst === null || Math.abs(m) > Math.abs(worst)) worst = m;
  }
  return worst;
}

export function ClockShiftNotice({ status, devices }: { status: DeviceStatus[]; devices: Device[] }) {
  const { t } = useI18n();
  const minutes = clockShiftOf(status, devices);
  if (minutes === null) return null;
  const abs = Math.abs(minutes);
  const duration = abs >= 2 * 1440
    ? t("dashboard.clockShift.days", { count: Math.round(abs / 1440) })
    : abs >= 120
      ? t("dashboard.clockShift.hours", { count: Math.round(abs / 60) })
      : t("dashboard.clockShift.minutes", { count: abs });
  return (
    <div className="banner info" role="note" data-testid="clock-shift-notice">
      <span className="banner-ic"><Clock {...ic} /></span>
      <div>
        <strong>{t("dashboard.clockShift.title")}</strong>
        <p>{t(minutes > 0 ? "dashboard.clockShift.ahead" : "dashboard.clockShift.behind", { duration })}</p>
      </div>
    </div>
  );
}
