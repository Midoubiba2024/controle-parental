// Commandes envoyées au téléphone (LOT 13d, LOT 19), effaçables (LOT 25). Retirées de « Pause &
// verrouillage » à la demande du parent (27/12/2026) : une partie repliée, tout en bas de la page,
// pour qu'elles restent effaçables.
import { useEffect, useRef, useState } from "react";
import { HistoryDays } from "../HistoryDays";
import { History, Lock, Pause, Play, Bell, BellOff, MessageCircle, MapPin, RefreshCw, Download } from "lucide-react";
import { useI18n } from "../../i18n";
import { commandView, messageLevelOf, messageReadView, ringView, shownCommands } from "../../lib/commands";
import { fmtDateTime } from "../../lib/format";
import { useEraseSelection } from "../../lib/historyErase";
import type { Child, Command, CommandType } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { useServerClockOffset } from "../../lib/serverClock";
import { PartieRegles } from "./PartieRegles";
import { commandName, readText, resultText, ringText, soundText, statusText } from "./commandText";

const icons = { lock_now: Lock, pause: Pause, resume: Play, ring: Bell, ring_stop: BellOff, message: MessageCircle,
  locate: MapPin, refresh_report: RefreshCw, update_app: Download };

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
  const { t, fmt } = useI18n();
  const [selecting, setSelecting] = useState(false);
  const [filter, setFilter] = useState<CommandType | "all">("all");
  const types = [...new Set(commands.map((c) => c.type))];
  const filtered = filter === "all" ? commands : commands.filter((c) => c.type === filter);
  // Heure courante et heure de lecture de la liste, à l'heure du serveur.
  const offset = useServerClockOffset();
  const now = Date.now() + offset;
  const readAt = (fetchedAt ?? Date.now()) + offset;
  // Une commande cochée reste affichée, donc cochée, même quand de nouvelles arrivent.
  const checked = useRef<ReadonlySet<string>>(new Set());
  const sel = useEraseSelection(shownCommands(filtered, checked.current).filter(isClosed).map((c) => c.id));
  useEffect(() => { checked.current = sel.selected; });

  // La ligne d'état compte ce qui est montré (les dernières), pas ce qui a été lu.
  const shown = shownCommands(filtered, sel.selected);
  const count = shownCommands(commands, sel.selected).length;
  return (
    <PartieRegles id="history" groupe={t("views.rules.groups.tools")} titre={t("views.rules.history.title")} icone={History} tone="neutral"
      resume={count === 0 ? t("views.rules.history.empty") : t("views.rules.history.resume", { count })}>
      {count > 0 && <>
        <div className="seg rule-filters" role="group" aria-label={t("views.rules.history.filter")}>
          {(["all", ...types] as const).map((type) => (
            <button type="button" key={type} className={type === filter ? "on" : ""} aria-pressed={type === filter}
              data-help="command_filter" onClick={() => { sel.clear(); setFilter(type); }}>
              {type === "all" ? t("views.rules.history.all") : commandName({ type })}
            </button>
          ))}
        </div>
        <button type="button" className="soft" aria-expanded={selecting} aria-controls="commands-tools" data-help="select_mode"
          onClick={() => { sel.clear(); setSelecting(!selecting); }}>
          {t(selecting ? "erase.stopSelecting" : "erase.selectMode")}
        </button>
        <div id="commands-tools" hidden={!selecting}>
          <EraseBar kind="commands" familyId={familyId} child={child} sel={sel} filtered={filter !== "all"} onErased={onErased} />
        </div>
      </>}
      {shown.length === 0 && <p className="muted small">{t("views.rules.history.empty")}</p>}
      <HistoryDays items={shown} date={(c) => c.created_at} render={(c) => {
          const Icon = icons[c.type] ?? History;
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
            <li key={c.id} className="alert-item">
              {selecting && <RowCheck sel={sel} id={c.id} label={`${name} — ${fmtDateTime(c.created_at)}`}
                  protectedReason={isClosed(c) ? null : t("erase.protectedCommand")} />}
              <span className="tile-ic tone-plum"><Icon size={18} aria-hidden="true" /></span>
              <div className="alert-body">
              <div className="alert-head">
                <span style={{ fontWeight: 600 }}>
                  {name}{level && <> · {t(`views.rules.instantControl.messageLevels.${level}`)}</>}
                </span>
                <span className={`badge ${view.tone === "ok" ? "sage" : view.tone === "warn" ? "warn" : ""}`}>{statusText(view.status)}</span>
                <time className="alert-time" dateTime={c.created_at}>{fmt.time(c.created_at)}</time>
              </div>
              <div className="command-detail">
              {result && <div className={view.tone === "warn" ? "small" : "muted small"}>{result}</div>}
              {ring && <div className={ringView(c, now)?.state === "ringing" ? "small" : "muted small"}>{ring}</div>}
              {sound && <div className="muted small">{sound}</div>}
              {read && <div className={messageReadView(c)?.state === "read" ? "small" : "muted small"}>{read}</div>}
              {view.status === "awaiting_report" && (
                <div className="muted small">{t("views.rules.instantControl.awaitingReportHint")}</div>
              )}
              </div>
              </div>
            </li>
          );
        }} />
    </PartieRegles>
  );
}
