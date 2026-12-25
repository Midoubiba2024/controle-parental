// Dernières commandes envoyées au téléphone (LOT 13d, LOT 19), effaçables (LOT 25).
import { useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { commandView, messageLevelOf, messageReadView, ringView, shownCommands } from "../../lib/commands";
import { fmtDateTime } from "../../lib/format";
import { useEraseSelection } from "../../lib/historyErase";
import type { Child, Command } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { commandName, readText, resultText, ringText, soundText, statusText } from "./commandText";

/** Seules les commandes closes s'effacent (exécutées, expirées, annulées…). */
const isClosed = (c: Command) => c.status !== "pending" && c.status !== "delivered";

export function RecentCommands({ familyId, child, commands, now, readAt, onErased }: {
  familyId: string;
  child: Child;
  commands: readonly Command[];
  /** Heure courante et heure de lecture de la liste, à l'heure du serveur. */
  now: number; readAt: number;
  onErased: () => void;
}) {
  const { t } = useI18n();
  // Une commande cochée reste affichée, donc cochée, même quand de nouvelles arrivent.
  const checked = useRef<ReadonlySet<string>>(new Set());
  const sel = useEraseSelection(shownCommands(commands, checked.current).filter(isClosed).map((c) => c.id));
  useEffect(() => { checked.current = sel.selected; });

  if (commands.length === 0) return null;
  return (
    <>
      <h3 style={{ marginTop: 16 }}>{t("views.rules.instantControl.recentCommands")}</h3>
      <EraseBar kind="commands" familyId={familyId} child={child} sel={sel} onErased={onErased} />
      <ul className="plain">
        {shownCommands(commands, sel.selected).map((c) => {
          // Statut AFFICHÉ, calculé à l'heure de LECTURE de la liste : « expirée » seulement si
          // la date limite était déjà passée à cette lecture ; passée depuis → « en attente de
          // confirmation du téléphone » (relecture en cours).
          const view = commandView(c, now, readAt);
          const name = commandName(c);
          const level = messageLevelOf(c);
          // Sonnerie lancée : son état suffit (« Le téléphone a sonné » contredirait « sonne… »).
          const ring = ringText(c, now);
          const result = ring ? null : resultText(c, view.reason);
          const sound = soundText(c);
          const read = readText(c);
          return (
            <li key={c.id} style={{ fontSize: 14, paddingBlock: 4 }}>
              <div className="row" style={{ gap: 8 }}>
                <RowCheck sel={sel} id={c.id} label={`${name} — ${fmtDateTime(c.created_at)}`}
                  protectedReason={isClosed(c) ? null : t("erase.protectedCommand")} />
                <span style={{ fontWeight: 600 }}>
                  {name}{level && <> · {t(`views.rules.instantControl.messageLevels.${level}`)}</>}
                </span>
                <span className="badge">{statusText(view.status)}</span>
                <span className="muted small" style={{ marginInlineStart: "auto" }}>{fmtDateTime(c.created_at)}</span>
              </div>
              {result && <div className={view.tone === "warn" ? "small" : "muted small"}>{result}</div>}
              {ring && <div className={ringView(c, now)?.state === "ringing" ? "small" : "muted small"}>{ring}</div>}
              {sound && <div className="muted small">{sound}</div>}
              {read && <div className={messageReadView(c)?.state === "read" ? "small" : "muted small"}>{read}</div>}
              {view.status === "awaiting_report" && (
                <div className="muted small">{t("views.rules.instantControl.awaitingReportHint")}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
