import { useI18n } from "../i18n";

export type ReadStatus = "all" | "unread";

/** Choix « Toutes | Non lues », le même partout où une liste distingue le lu du non lu. */
export function ReadFilter({ value, onChange, all, unread }: {
  value: ReadStatus; onChange: (next: ReadStatus) => void; all: string; unread: string;
}) {
  const { t } = useI18n();
  return (
    <div className="seg alerts-seg" role="group" aria-label={t("views.alerts.filterStatus")}>
      <button type="button" className={value === "all" ? "on" : ""} aria-pressed={value === "all"}
        onClick={() => onChange("all")}>{all}</button>
      <button type="button" className={value === "unread" ? "on" : ""} aria-pressed={value === "unread"}
        onClick={() => onChange("unread")}>{unread}</button>
    </div>
  );
}
