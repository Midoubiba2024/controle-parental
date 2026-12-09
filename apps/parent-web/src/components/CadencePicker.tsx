import { useEffect, useId, useState } from "react";
import { t as tr, useI18n } from "../i18n";
import { CADENCE_CHOICES, consumptionOf, parseCustomMinutes } from "../lib/reports";

/**
 * LOT 17 — Choix d'une fréquence : 1, 5, 15, 30, 45, 60 min ou Personnalisé
 * (bornes [min]..[max] minutes), avec l'indication de consommation de chaque
 * choix. Utilisé pour les relevés et pour la position périodique.
 */
export function CadencePicker({ label, minutes, min, max, disabled, onSave, batteryWarnBelow }: {
  label: string;
  /** Valeur enregistrée (minutes). */
  minutes: number;
  min: number;
  max: number;
  disabled?: boolean;
  onSave: (minutes: number) => void;
  /** Avertissement batterie sous ce nombre de minutes (position). */
  batteryWarnBelow?: number;
}) {
  const { t } = useI18n();
  const id = useId();
  const preset = CADENCE_CHOICES.includes(minutes);
  const [custom, setCustom] = useState(!preset);
  const [draft, setDraft] = useState(String(minutes));
  // Valeur relue (autre onglet, enregistrement) : la saisie suit.
  useEffect(() => { setCustom(!CADENCE_CHOICES.includes(minutes)); setDraft(String(minutes)); }, [minutes]);

  const parsed = parseCustomMinutes(draft, min, max);
  const shown = custom ? (parsed ?? minutes) : minutes;
  const level = consumptionOf(shown);

  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="fld" htmlFor={`${id}-select`}>
        {label}
        <select id={`${id}-select`} disabled={disabled} value={custom ? "custom" : String(minutes)}
          onChange={(e) => {
            if (e.target.value === "custom") { setCustom(true); return; }
            setCustom(false);
            onSave(Number(e.target.value));
          }}>
          {CADENCE_CHOICES.map((m) => (
            <option key={m} value={m}>
              {t("cadence.option", { every: everyLabel(m), level: t(`cadence.consumption.${consumptionOf(m)}`) })}
            </option>
          ))}
          <option value="custom">{t("cadence.custom")}</option>
        </select>
      </label>
      {custom && (
        <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="fld" htmlFor={`${id}-custom`}>
            {t("cadence.customLabel", { min, max })}
            <input id={`${id}-custom`} inputMode="numeric" value={draft} disabled={disabled}
              aria-invalid={parsed == null} onChange={(e) => setDraft(e.target.value)} style={{ maxWidth: 120 }} />
          </label>
          <button type="button" disabled={disabled || parsed == null || parsed === minutes}
            onClick={() => { if (parsed != null) onSave(parsed); }}>
            {t("cadence.apply")}
          </button>
        </div>
      )}
      {custom && parsed == null && <span className="msg error">{t("cadence.invalid", { min, max })}</span>}
      {custom && parsed != null && (
        <p className="muted small" style={{ margin: 0 }}>
          {t("cadence.summary", { every: everyLabel(shown), level: t(`cadence.consumption.${level}`) })}
        </p>
      )}
      {batteryWarnBelow != null && shown < batteryWarnBelow && (
        <p className="msg error" role="note" style={{ margin: 0 }}>{t("cadence.batteryWarning")}</p>
      )}
    </div>
  );
}

/** « Toutes les 5 min », « Toutes les heures », « Toutes les 4 h ». */
export function everyLabel(minutes: number): string {
  return minutes % 60 === 0
    ? tr("cadence.everyHours", { count: minutes / 60 })
    : tr("cadence.everyMinutes", { count: minutes });
}

/** Forme courte d'un intervalle : « 15 min », « 2 h ». */
export function intervalShort(minutes: number): string {
  return minutes % 60 === 0
    ? tr("cadence.short.hours", { count: minutes / 60 })
    : tr("cadence.short.minutes", { count: minutes });
}
