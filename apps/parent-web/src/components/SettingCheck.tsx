import type { CSSProperties, ReactNode } from "react";
import type { Saving } from "../lib/pageActions";
import { ActionError } from "./ActionError";

/** LOT 34 — Case d'un réglage : change tout de suite, s'enregistre seule, échec juste dessous. */
export function SettingCheck<Row extends object>({ saving, column, checked, disabled, describedBy, style, children }: {
  saving: Saving<Row>;
  column: keyof Row & string;
  checked: boolean;
  /** Réglage indisponible, jamais « envoi en cours ». */
  disabled?: boolean;
  /** Identifiant du texte d'aide. */
  describedBy?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <>
      <label className="check" style={style}>
        <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={describedBy} aria-busy={saving.busy(column)}
          onChange={(e) => saving.save(column, { [column]: e.target.checked } as Partial<Row>)} />
        <span>{children}</span>
      </label>
      <ActionError text={saving.errorOf(column)} />
    </>
  );
}
