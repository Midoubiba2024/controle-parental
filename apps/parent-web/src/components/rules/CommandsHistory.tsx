// Commandes envoyées au téléphone (LOT 13d, LOT 19), effaçables (LOT 25). Retirées de « Pause &
// verrouillage » à la demande du parent (27/12/2026) : une partie repliée, tout en bas de la page,
// pour qu'elles restent effaçables.
import { useEffect, useRef } from "react";
import { History } from "lucide-react";
import { useI18n } from "../../i18n";
import { commandView, messageLevelOf, messageReadView, ringView, shownCommands } from "../../lib/commands";
import { fmtDateTime } from "../../lib/format";
import { useEraseSelection } from "../../lib/historyErase";
import type { Child, Command } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { useServerClockOffset } from "../../lib/serverClock";
import { PartieRegles } from "./PartieRegles";
import { commandName, readText, resultText, ringText, soundText, statusText } from "./commandText";

/** Seules les commandes closes s'effacent (exécutées, expirées, annulées…). */
const isClosed = (c: Command) => c.status !== "pending" && c.status !== "delivered";

export function CommandsHistory({ familyId, child, commands, fetchedAt, onErased }: {
  familyId: string;
  child: Child;
  commands: readonly Command[];
  /** Heure de lecture de la liste (horloge du navigateur). */
  fetchedAt: number | null;
  onErased: () => void;
}) {
  const { t } = useI18n();
  // Heure courante et heure de lecture de la liste, à l'heure du serveur.
  const offset = useServerClockOffset();
  const now = Date.now() + offset;
  const readAt = (fetchedAt ?? Date.now()) + offset;
  // Une commande cochée reste affichée, donc cochée, même quand de nouvelles arrivent.
  const checked = useRef<ReadonlySet<string>>(new Set());
  const sel = useEraseSelection(shownCommands(commands, checked.current).filter(isClosed).map((c) => c.id));
  useEffect(() => { checked.current = sel.selected; });

  // La ligne d'état compte ce qui est montré (les dernières), pas ce qui a été lu.
  const shown = shownCommands(commands, sel.selected);
  return (
    <PartieRegles id="history" groupe={t("views.rules.groups.tools")} titre={t("views.rules.history.title")} icone={History} tone="neutral"
      resume={shown.length === 0 ? t("views.rules.history.empty") : t("views.rules.history.resume", { count: shown.length })}>
      {shown.length > 0 && <EraseBar kind="commands" familyId={familyId} child={child} sel={sel} onErased={onErased} />}
      {shown.length === 0 && <p className="muted small" style={{ margin: 0 }}>{t("views.rules.history.empty")}</p>}
      <ul className="plain">
        {shown.map((c) => {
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
    </PartieRegles>
  );
}
