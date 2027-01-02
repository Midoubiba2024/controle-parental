import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "../i18n";
import { PERIODS, type PeriodChoice } from "../lib/periods";
import { icSm } from "./icons";

const PRIMARY_ORDER: readonly PeriodChoice[] = ["today", "7d", "month"];

export function PeriodPicker<P extends PeriodChoice>({ value, onChange, options, label }: {
  value: P; onChange: (choice: P) => void; options: readonly P[]; label?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const caption = (p: PeriodChoice, short = false) =>
    p === "7d" || p === "15d" || p === "30d" ? t("views.screenTime.periodDays", { count: parseInt(p, 10) })
      : p === "month" && short ? t("views.screenTime.periods.monthShort")
        : t(`views.screenTime.periods.${p}`);

  const primary = options.length <= 4
    ? options
    : PRIMARY_ORDER.filter((p): p is P => options.includes(p as P));
  const secondary = options.length <= 4
    ? []
    : options.filter((p) => !primary.includes(p));
  const secondaryActive = secondary.includes(value);

  return (
    <div
      ref={wrapRef}
      className="seg screen-periods period-picker-compact"
      role="group"
      aria-label={label ?? t("views.screenTime.periods.label")}
    >
      {primary.map((p) => (
        <button
          key={p}
          type="button"
          data-help="period"
          data-period={p}
          className={value === p ? "on" : ""}
          aria-pressed={value === p}
          onClick={() => { setOpen(false); onChange(p); }}
        >
          {caption(p, true)}
        </button>
      ))}
      {secondary.length > 0 && (
        <div className="period-more-wrap">
          <button
            type="button"
            data-help="period_more"
            data-testid="period-more-btn"
            className={`period-more-btn${secondaryActive ? " on" : ""}`}
            aria-pressed={secondaryActive}
            aria-expanded={open}
            aria-haspopup="menu"
            aria-controls={menuId}
            onClick={() => setOpen((v) => !v)}
          >
            <span>{secondaryActive ? caption(value) : t("views.screenTime.periods.more")}</span>
            <ChevronDown {...icSm} size={15} className={`period-more-ic${open ? " open" : ""}`} />
          </button>
          {open && (
            <div id={menuId} className="period-more-menu" role="menu" data-testid="period-more-menu">
              {secondary.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="menuitemradio"
                  aria-checked={value === p}
                  data-help="period"
                  data-period={p}
                  className={`period-more-item${value === p ? " on" : ""}`}
                  onClick={() => { setOpen(false); onChange(p); }}
                >
                  {caption(p)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const WITH_CUSTOM = [...PERIODS, "custom"] as const;
export const WITH_ALL = [...PERIODS, "all"] as const;
