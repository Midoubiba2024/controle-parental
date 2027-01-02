import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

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

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Donne le focus au choix actif (ou au premier) dès l'ouverture du menu.
    const activeIdx = Math.max(0, secondary.indexOf(value));
    const raf = requestAnimationFrame(() => itemRefs.current[activeIdx]?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter((el): el is HTMLButtonElement => el !== null);
    if (!items.length) return;
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(cur + 1 + items.length) % items.length]?.focus({ preventScroll: true });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(cur - 1 + items.length) % items.length]?.focus({ preventScroll: true });
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus({ preventScroll: true });
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus({ preventScroll: true });
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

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
            ref={triggerRef}
            type="button"
            data-help="period_more"
            data-testid="period-more-btn"
            className={`period-more-btn${secondaryActive ? " on" : ""}`}
            aria-pressed={secondaryActive}
            aria-expanded={open}
            aria-haspopup="menu"
            aria-controls={menuId}
            onClick={() => setOpen((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); }
            }}
          >
            <span>{secondaryActive ? caption(value) : t("views.screenTime.periods.more")}</span>
            <ChevronDown {...icSm} size={15} className={`period-more-ic${open ? " open" : ""}`} />
          </button>
          {open && (
            <div
              id={menuId}
              className="period-more-menu"
              role="menu"
              data-testid="period-more-menu"
              onKeyDown={onMenuKeyDown}
            >
              {secondary.map((p, idx) => (
                <button
                  key={p}
                  ref={(el) => { itemRefs.current[idx] = el; }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={value === p}
                  data-help="period"
                  data-period={p}
                  className={`period-more-item${value === p ? " on" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    onChange(p);
                    triggerRef.current?.focus({ preventScroll: true });
                  }}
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
