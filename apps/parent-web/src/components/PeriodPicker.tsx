import { useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import { PERIODS, type PeriodChoice } from "../lib/periods";

export function PeriodPicker<P extends PeriodChoice>({ value, onChange, options, label }: {
  value: P; onChange: (choice: P) => void; options: readonly P[]; label?: string;
}) {
  const { t } = useI18n();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const reveal = () => {
      const active = el.querySelector<HTMLElement>("[aria-pressed=true]");
      if (!active) return;
      const a = active.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const delta = a.left < b.left ? a.left - b.left : a.right > b.right ? a.right - b.right : 0;
      if (delta) el.scrollBy({ left: delta, behavior: "smooth" });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value]);
  const caption = (p: PeriodChoice) =>
    p === "7d" || p === "15d" || p === "30d" ? t("views.screenTime.periodDays", { count: parseInt(p, 10) })
      : t(`views.screenTime.periods.${p}`);
  return (
    <div ref={list} className="seg screen-periods period-picker-scroll" role="group" aria-label={label ?? t("views.screenTime.periods.label")}>
      {options.map((p) => (
        <button key={p} type="button" data-help="period" className={value === p ? "on" : ""} aria-pressed={value === p}
          onClick={() => onChange(p)}>
          {caption(p)}
        </button>
      ))}
    </div>
  );
}

export const WITH_CUSTOM = [...PERIODS, "custom"] as const;
export const WITH_ALL = [...PERIODS, "all"] as const;
