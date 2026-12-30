import { useEffect, useState, type ReactNode } from "react";
import type { useLocation } from "../../lib/location";
import { LOCATION_BATTERY_WARN_SEC, LOCATION_DEFAULT_SEC, LOCATION_MAX_SEC, LOCATION_MIN_SEC, locationCadenceApplication, minutesToSec, secToMinutes } from "../../lib/reports";
import { useDeviceReportState } from "../../lib/refreshReport";
import type { Child, LocationMode, LocationSettings } from "../../lib/types";
import { useI18n } from "../../i18n";
import { positionsKept, VOLUME_WARN } from "../../lib/trajets";
import { ActionError } from "../ActionError";
import { CadencePicker } from "../CadencePicker";

/** Partage de position : réglé dans « Localisation » (demande du parent du 27/12/2026). */
export function PositionSharingCard({ child, loc }: { child: Child; loc: ReturnType<typeof useLocation> }) {
  const { t, fmt } = useI18n();
  const s = loc.settings;
  // LOT 15 (W2) : sans réglage, la position est désactivée (défaut serveur, 0052).
  const mode: LocationMode = s?.mode ?? "off";
  // Repère par âge : jeune enfant → périodique OK ; (pré)ado → privilégier le
  // check-in à la demande (CNIL : autonomie croissante, moins intrusif).
  const suggestPeriodic = child.age_profile === "young_child";
  // Revue N5 : « appliqué » seulement sur accusé de chaque téléphone actif (0061).
  const requestedSec = s?.periodic_interval_sec ?? LOCATION_DEFAULT_SEC;
  const [tick, setTick] = useState(0);
  const states = useDeviceReportState(mode === "periodic" ? child.id : null, `${tick}:${requestedSec}`);
  const application = mode !== "periodic" ? null
    : locationCadenceApplication(requestedSec, loc.devices.filter((d) => !d.revoked_at).map((d) => d.id), states);
  // En attente : relecture toutes les 5 s pendant une minute.
  useEffect(() => {
    if (application !== "pending") return;
    let n = 0;
    const id = window.setInterval(() => { n += 1; setTick((x) => x + 1); if (n >= 12) window.clearInterval(id); }, 5_000);
    return () => window.clearInterval(id);
  }, [application, requestedSec]);
  // Positions gardées, environ : fréquence serrée × longue conservation = beaucoup de lignes.
  const retentionDays = s?.retention_days ?? 90;
  const kept = mode === "periodic" ? positionsKept(retentionDays, requestedSec) : 0;

  return (
    <div className="card">
      <h2>{t("views.security.settings.title")} <span className="muted small">{t("views.security.settings.titleHint")}</span></h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {suggestPeriodic
          ? t("views.security.settings.youngChildAdvice")
          : t("views.security.settings.teenAdvice")}
      </p>
      <div className="row settings-row" style={{ gap: 18, flexWrap: "wrap" }}>
        <SettingSelect loc={loc} column="mode" id="location-mode" label={t("views.security.settings.modeLabel")} value={mode}
          patch={(v) => ({ mode: v as LocationMode })}>
          <option value="off">{t("views.security.settings.modeOff")}</option>
          <option value="on_demand">{t(!suggestPeriodic ? "views.security.settings.modeOnDemandRecommended" : "views.security.settings.modeOnDemand")}</option>
          <option value="periodic">{t(suggestPeriodic ? "views.security.settings.modePeriodicRecommended" : "views.security.settings.modePeriodic")}</option>
        </SettingSelect>

        {mode === "periodic" && (
          // LOT 17 : mêmes choix que les relevés (1 à 60 min, personnalisé jusqu'à 6 h) ;
          // plancher serveur 60 s (0057), avertissement batterie sous 5 min.
          <div className="stack" id="location-frequency" style={{ gap: 8 }}>
            <CadencePicker label={t("views.security.settings.frequencyLabel")}
              minutes={secToMinutes(s?.periodic_interval_sec ?? LOCATION_DEFAULT_SEC)}
              min={secToMinutes(LOCATION_MIN_SEC)} max={secToMinutes(LOCATION_MAX_SEC)}
              batteryWarnBelow={secToMinutes(LOCATION_BATTERY_WARN_SEC)}
              busy={loc.busy("periodic_interval_sec")}
              onSave={(m, field) => loc.save("periodic_interval_sec", { periodic_interval_sec: minutesToSec(m) }, field)} />
            <ActionError text={loc.errorOf("periodic_interval_sec")} />
          </div>
        )}
        {application === "applied" && (
          <p className="msg ok" style={{ margin: 0, alignSelf: "center" }}>{t("views.security.settings.frequencyApplied")}</p>
        )}
        {application === "pending" && (
          <p className="muted small" role="status" style={{ margin: 0, alignSelf: "center" }}>{t("views.security.settings.frequencyPending")}</p>
        )}

        <SettingSelect loc={loc} column="retention_days" id="location-retention" label={t("views.security.settings.retentionLabel")} value={retentionDays}
          patch={(v) => ({ retention_days: Number(v) })}>
          <option value={7}>{t("views.security.settings.retentionDays", { days: 7 })}</option>
          <option value={30}>{t("views.security.settings.retentionDays", { days: 30 })}</option>
          <option value={90}>{t("views.security.settings.retentionDays", { days: 90 })}</option>
        </SettingSelect>

        <SettingSelect loc={loc} column="high_accuracy" label={t("views.security.settings.accuracyLabel")} value={s?.high_accuracy ? "high" : "balanced"}
          patch={(v) => ({ high_accuracy: v === "high" })}>
          <option value="balanced">{t("views.security.settings.accuracyBalanced")}</option>
          <option value="high">{t("views.security.settings.accuracyHigh")}</option>
        </SettingSelect>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>{t("views.security.settings.retentionHint")}</p>
      {kept >= VOLUME_WARN && (
        <p className="muted small" data-testid="volume-hint" style={{ marginBottom: 0 }}>
          {t("views.security.settings.volumeHint", { days: retentionDays, count: fmt.number(kept) })}
        </p>
      )}
    </div>
  );
}

/** Liste d'un réglage de position : change tout de suite, s'enregistre seule, échec juste dessous. */
function SettingSelect({ loc, column, id, label, value, patch, children }: {
  loc: ReturnType<typeof useLocation>;
  column: keyof LocationSettings;
  /** Pour y mener depuis un autre endroit de la page. */
  id?: string;
  label: string;
  value: string | number;
  patch: (value: string) => Partial<LocationSettings>;
  children: ReactNode;
}) {
  return (
    <div className="fld">
      <label className="fld">
        {label}
        <select id={id} value={value} aria-busy={loc.busy(column)} onChange={(e) => loc.save(column, patch(e.target.value), e.target)}>
          {children}
        </select>
      </label>
      <ActionError text={loc.errorOf(column)} />
    </div>
  );
}
