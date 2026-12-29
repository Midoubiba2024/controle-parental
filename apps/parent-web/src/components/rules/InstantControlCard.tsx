// Carte « Pause & verrouillage » de la page « Règles d'accès » (LOT 13d, 19, 29 & Lot A2/A3).
//
// Quatre actions sur le téléphone de l'enfant (le bloc « Message à afficher » vit désormais
// dans l'onglet « Messagerie », Lot A6) :
//   1. « Verrouiller l'écran maintenant » (lock_now) ;
//   2. « Bloquer le téléphone » ↔ « Débloquer le téléphone » (pause sans durée ↔ resume) ;
//   3. « Mettre en pause » ↔ « Reprendre » (pause avec durée ↔ resume) ;
//   4. « Faire sonner » ↔ « Arrêter la sonnerie ».
// Plus, en bas dans un bloc distinct, « À table ! » qui agit sur tous les appareils de la famille (A3).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BellOff, BellRing, Lock, Pause, Play, ShieldBan, ShieldCheck, Smartphone } from "lucide-react";
import { fmt, Trans, useI18n } from "../../i18n";
import {
  DEVICES_REFRESH_MS, PAUSE_DURATIONS, PAUSE_MAX_MINUTES, customPauseMinutes,
  deviceSignal, isOpenCommand, lastCommandOf, pauseButton, pauseView, pausePayload, pickTarget,
  resultTimeMs, ringButton, ringView, signalAgeMs, type ButtonCommand, type CommandView,
} from "../../lib/commands";
import { activeDevicesNewestFirst } from "../../lib/devices";
import { fmtAgo, fmtDuration } from "../../lib/format";
import type { ObservationData } from "../../lib/observation";
import { useServerClockOffset } from "../../lib/serverClock";
import type { Child, Command, Device } from "../../lib/types";
import { FamilyPauseCard } from "../FamilyPauseCard";
import { ic } from "../icons";
import { EmptyState, useClockTick } from "../Ui";
import { commandName, resultText, ringText, statusText } from "./commandText";
import { PartieRegles } from "./PartieRegles";
import { SettingNotes } from "./SettingNotes";
import { useInstantCommands, usePauseReport, type InstantButton } from "./useInstantCommands";
import { useFocusBack } from "./useSettingsWriter";

/** Choix « Autre durée… » de la liste des durées de pause. */
const CUSTOM = "custom";
/** Durées finies proposées pour « Mettre en pause » (la pause sans durée est portée par « Bloquer le téléphone »). */
const TIMED_PAUSE_DURATIONS = PAUSE_DURATIONS.filter((m): m is number => m != null);

/** Un résultat plus ancien que ça à l'ouverture de la page n'est plus montré. */
const RECENT_RESULT_MS = 10 * 60_000;

/** Ligne sous un bouton ; `more` : phrases ajoutées au résultat ; `cancel` : commande annulable. */
interface Line { tone: CommandView["tone"]; text: string; more?: (string | null)[]; cancel?: Command }

export function InstantControlCard({ familyId, child, children = [], obs, commands, commandsFetchedAt, refreshCommands }: {
  familyId: string;
  child: Child;
  children?: readonly Child[];
  obs: ObservationData;
  commands: Command[];
  commandsFetchedAt: number | null;
  refreshCommands: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const childId = child.id;
  const offset = useServerClockOffset();
  const cmd = useInstantCommands({
    familyId, childId, commands, commandsFetchedAt, refreshCommands, offset, onAnswered: obs.reload,
  });

  // Appareils (« dernier signal ») et commandes relus chaque minute, page visible.
  const { refreshDevices } = obs;
  const { read } = cmd;
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") { void refreshDevices(); void read(); } };
    const id = window.setInterval(tick, DEVICES_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refreshDevices, read]);

  const [openedAt] = useState(() => Date.now());
  const now = Date.now() + offset;
  const readAt = (commandsFetchedAt ?? Date.now()) + offset;
  const devicesAt = obs.fetchedAt == null ? null : obs.fetchedAt + offset;

  const active = activeDevicesNewestFirst(obs.devices);
  const [kept, setKept] = useState<string | null>(null);
  const target = pickTarget(active.map((d) => d.id), kept);
  if (target != null && target !== kept) setKept(target);
  const device = active.find((d) => d.id === target) ?? null;
  const isSilent = (id: string) =>
    deviceSignal(active.find((d) => d.id === id)?.last_seen_at ?? null, devicesAt) === "silent";

  const report = usePauseReport(childId, target,
    commandsFetchedAt != null && target != null && pauseView(commands, target, now).state === "unknown");
  const known = report?.command && !commands.some((c) => c.id === report.command?.id)
    ? [...commands, report.command] : commands;
  const lock = target == null ? null : lastCommandOf(commands, target, ["lock_now"], now, readAt);
  const pause = pauseButton(known, target, now, readAt);
  const ring = ringButton(commands, target, now, readAt);

  // Distinction entre « Bloquer le téléphone » (pause sans durée) et « Mettre en pause » (pause avec durée).
  const pauseUntil = pause.pause.state === "paused" ? pause.pause.until : null;
  const isBlocked = pause.pause.state === "paused" && pauseUntil == null;
  const isTimedPaused = pause.pause.state === "paused" && pauseUntil != null;
  const lastPauseWasIndefinite = pause.last?.command.type === "pause" && pause.last.command.payload?.duration_minutes == null;

  const flights = {
    lock: cmd.flightOf("lock", target),
    block: cmd.flightOf("block", target),
    pause: cmd.flightOf("pause", target),
    ring: cmd.flightOf("ring", ring.device),
  };
  const ringing = ring.action === "stop" || commands.some((c) => ringView(c, now)?.state === "ringing");
  const awaited = Object.values(flights).some(Boolean) || [lock, pause.last, ring.last].some((l) => l?.waiting);
  useClockTick(awaited || ringing ? 1_000 : 5_000, awaited || ringing || isTimedPaused);

  const seenOpen = useRef(new Set<string>());
  useEffect(() => {
    for (const last of [lock, pause.last, ring.last]) {
      if (last && isOpenCommand(last.view.status)) seenOpen.current.add(last.command.id);
    }
  });

  const unreceived = (last: ButtonCommand<Command> | null) => (last?.view.status === "pending" ? last.command.id : undefined);

  const [minutes, setMinutes] = useState("30");
  const [customText, setCustomText] = useState("");
  const custom = customPauseMinutes(customText);

  const pressLock = () => {
    if (target != null) void cmd.send("lock", target, "lock_now", { replaces: unreceived(lock) });
  };
  const pressResume = (slotBtn: "block" | "pause" = "pause") => {
    if (target != null) void cmd.send(slotBtn, target, "resume", { replaces: unreceived(pause.last) });
  };
  const pressBlock = () => {
    if (target == null) return;
    if (isBlocked) return pressResume("block");
    void cmd.send("block", target, "pause", { payload: pausePayload(null), replaces: unreceived(pause.last) });
  };
  const pressPause = () => {
    if (target == null) return;
    if (isTimedPaused) return pressResume("pause");
    if (minutes === CUSTOM && custom == null) {
      cmd.say("pause", t("views.rules.instantControl.pauseCustomInvalid", { max: PAUSE_MAX_MINUTES }));
      return;
    }
    const chosen = minutes === CUSTOM ? custom : Number(minutes);
    void cmd.send("pause", target, "pause", { payload: pausePayload(chosen), replaces: unreceived(pause.last) });
  };
  const pressRing = () => {
    if (ring.device == null) return;
    void cmd.send("ring", ring.device, ring.action === "stop" ? "ring_stop" : "ring", { replaces: unreceived(ring.last) });
  };

  const when = (c: Command) => fmt.at(c.delivered_at ?? c.created_at);
  const plain = (c: Command, view: CommandView): Line =>
    ({ tone: view.tone, text: resultText(c, view.reason) ?? statusText(view.status) });

  function lineOf(button: InstantButton, last: ButtonCommand<Command> | null, done: (c: Command, view: CommandView) => Line): Line | null {
    const flight = flights[button as keyof typeof flights];
    if (flight) return { tone: "wait", text: t(`views.rules.instantControl.state.${flight.sentAt == null ? "sending" : "waiting"}`) };
    if (!last) return null;
    const { command: c, view, overdue } = last;
    if (view.status === "pending") {
      if (overdue) return { tone: "warn", text: t("views.rules.instantControl.state.noAnswer", { expiry: fmt.at(c.expires_at) }), cancel: c };
      if (isSilent(c.device_id)) return { tone: "warn", text: t("views.rules.instantControl.state.silent"), cancel: c };
      return { tone: "wait", text: t("views.rules.instantControl.state.waiting"), cancel: c.type === "ring" ? c : undefined };
    }
    if (view.status === "delivered") {
      return { tone: "wait", text: t(`views.rules.instantControl.state.${overdue ? "noReport" : "received"}`) };
    }
    if (isOpenCommand(view.status)) return { tone: "wait", text: statusText(view.status) };
    if (!seenOpen.current.has(c.id) && resultTimeMs(c, view) < openedAt + offset - RECENT_RESULT_MS) return null;
    return view.status === "cancelled"
      ? { tone: "muted", text: t("views.rules.instantControl.state.cancelled") } : done(c, view);
  }

  const lines = {
    lock: lineOf("lock", lock, (c, view) => (view.reason === "screen_locked"
      ? { tone: "ok", text: t("views.rules.instantControl.state.locked", { when: when(c) }), more: [t("views.rules.instantControl.lockNote")] }
      : plain(c, view))),
    block: lineOf("block", lastPauseWasIndefinite || pause.last?.command.type === "resume" ? pause.last : null, (c, view) => {
      if (view.reason === "resumed") return { tone: "ok", text: t("views.rules.instantControl.state.unblocked", { when: when(c) }) };
      if (view.reason !== "paused") return plain(c, view);
      return { tone: "ok", text: t("views.rules.instantControl.state.blocked", { when: when(c) }) };
    }),
    pause: lineOf("pause", !lastPauseWasIndefinite ? pause.last : null, (c, view) => {
      if (view.reason === "resumed") return { tone: "ok", text: t("views.rules.instantControl.state.resumed", { when: when(c) }) };
      if (view.reason !== "paused") return plain(c, view);
      return pause.pause.state === "running"
        ? { tone: "muted", text: t("views.rules.instantControl.state.pauseEnded", { when: fmt.at(c.expires_at) }) }
        : { tone: "ok", text: t("views.rules.instantControl.state.paused", { when: when(c) }) };
    }),
    ring: lineOf("ring", ring.last, (c, view) => {
      const rung = c.type === "ring" ? c : lastCommandOf(commands, c.device_id, ["ring"], now, readAt)?.command;
      const state = rung && ringView(rung, now)?.state;
      return rung && (c.type === "ring" || state === "stopped") && view.status === "acked" && state
        ? { tone: state === "ringing" ? "ok" : "muted", text: ringText(rung, now) ?? "" } : plain(c, view);
    }),
  };

  const pauseBusy = flights.pause != null || flights.block != null || pause.last?.waiting === true;
  const status = obs.status.find((s) => s.device_id === target) ?? null;
  const supervisionStopped = status?.supervision_state != null && status.supervision_state !== "active";
  const lockIsPauseOnly = status?.perm_device_admin === false;
  const signal = deviceSignal(device?.last_seen_at ?? null, devicesAt);
  const signalAge = signalAgeMs(device?.last_seen_at ?? null, devicesAt);
  const ago = signalAge == null ? "" : fmtAgo(new Date(Date.now() - signalAge));
  const ringingElsewhere = ring.action === "stop" && ring.device !== target
    ? active.find((d) => d.id === ring.device) ?? null : null;

  const slot = (button: "lock" | "block" | "pause" | "ring") => ({
    line: lines[button],
    cancelling: cmd.cancelling,
    onCancel: (c: Command) => void cmd.cancel(button, c.id),
    notes: <SettingNotes w={cmd.notes} spot={`instant:${button}`} />,
  });

  // Résumé de l'en-tête replié (Lot A2c) : état réel du téléphone en une ligne.
  const resume = isBlocked
    ? t("views.rules.instantControl.resumeBlocked")
    : isTimedPaused && pauseUntil != null
      ? t("views.rules.instantControl.resumePausedUntil", { time: fmt.time(pauseUntil) })
      : ringing
        ? t("views.rules.instantControl.resumeRinging")
        : t("views.rules.instantControl.resumeIdle");

  const pausedSince = pause.last?.command.type === "pause" ? fmt.time(pause.last.command.delivered_at ?? pause.last.command.created_at) : null;

  return (
    <PartieRegles id="instant" groupe={t("views.rules.groups.now")} titre={t("views.rules.instantControl.title")}
      icone={Lock} tone="accent" resume={resume} aVerifier={isBlocked || isTimedPaused || ringing}>
      <p className="muted small" style={{ marginTop: 0 }}>
        <Trans k="views.rules.instantControl.intro" tags={{ b: (c) => <b>{c}</b> }} />
      </p>
      {devicesAt != null && active.length === 0 ? (
        <EmptyState icon={Smartphone} title={t("views.rules.instantControl.noDeviceTitle")}
          hint={t("views.rules.instantControl.noDeviceHint")} />
      ) : (
        <>
          {active.length > 1 && (
            <select aria-label={t("views.rules.instantControl.deviceChoice")} value={target ?? ""}
              onChange={(e) => setKept(e.target.value)} style={{ marginBottom: 10 }}>
              {active.map((d) => <option key={d.id} value={d.id}>{deviceName(d)}</option>)}
            </select>
          )}
          {target == null && (
            <p className={obs.loading ? "muted small" : "msg error"} role="status">
              {t(obs.loading ? "views.rules.instantControl.readingDevices" : "views.rules.instantControl.devicesUnread")}
            </p>
          )}
          {supervisionStopped && (
            <p className="msg error" role="status">{t("views.rules.instantControl.supervisionStopped")}</p>
          )}
          {signal === "silent" && <p className="msg error" role="status">{t("views.rules.instantControl.deviceSilent", { ago })}</p>}
          {signal === "recent" && <p className="muted small">{t("views.rules.instantControl.lastSignal", { ago })}</p>}

          <div className="instant-grid instant-grid-4">
            <Slot {...slot("lock")}
              button={<CommandButton disabled={target == null || flights.lock != null || lock?.waiting === true}
                icon={<Lock {...ic} size={18} />} onPress={pressLock}>
                {t("views.rules.instantControl.lockNow")}
              </CommandButton>}>
              {lockIsPauseOnly && (
                <p className="card-sub">{t(supervisionStopped
                  ? "views.rules.instantControl.lockNothingNow" : "views.rules.instantControl.lockNeedsAdmin")}</p>
              )}
            </Slot>

            <Slot {...slot("block")}
              button={<CommandButton className={isBlocked ? "" : "ghost"} disabled={target == null || pauseBusy}
                icon={isBlocked ? <ShieldCheck {...ic} size={18} /> : <ShieldBan {...ic} size={18} />}
                onPress={pressBlock}>
                {t(isBlocked ? "views.rules.instantControl.unblockPhone" : "views.rules.instantControl.blockPhone")}
              </CommandButton>}>
              {isBlocked && (
                <p className="card-sub">
                  {pausedSince ? t("views.rules.instantControl.blockedSince", { time: pausedSince }) : t("views.rules.instantControl.pausedUntilResume")}
                </p>
              )}
            </Slot>

            <Slot {...slot("pause")}
              button={<CommandButton className={isTimedPaused ? "" : "ghost"} disabled={target == null || pauseBusy}
                icon={isTimedPaused ? <Play {...ic} size={18} /> : <Pause {...ic} size={18} />}
                onPress={pressPause}>
                {t(isTimedPaused ? "views.rules.instantControl.resume" : "views.rules.instantControl.startPause")}
              </CommandButton>}>
              {isTimedPaused ? (
                <p className="card-sub">
                  {pauseUntil != null
                    ? t("views.rules.instantControl.pausedUntil", { time: fmt.time(pauseUntil) })
                    : pausedSince
                      ? t("views.rules.instantControl.pausedSince", { time: pausedSince })
                      : t("views.rules.instantControl.pausedUntilResume")}
                </p>
              ) : (
                <>
                  <label className="instant-duration">
                    <span className="small">{t("views.rules.instantControl.pauseDuration")}</span>
                    <select value={minutes} disabled={target == null || pauseBusy} onChange={(e) => setMinutes(e.target.value)}>
                      {TIMED_PAUSE_DURATIONS.map((m) => (
                        <option key={m} value={String(m)}>
                          {t("views.rules.instantControl.pauseMinutes", { count: m })}
                        </option>
                      ))}
                      <option value={CUSTOM}>{t("views.rules.instantControl.pauseCustom")}</option>
                    </select>
                  </label>
                  {minutes === CUSTOM && (
                    <label className="instant-duration">
                      <span className="small">{t("views.rules.instantControl.pauseCustomLabel")}</span>
                      <input type="number" inputMode="numeric" min={1} max={PAUSE_MAX_MINUTES} name={`pause-duree-${childId}`} value={customText}
                        disabled={target == null || pauseBusy} style={{ width: 96 }}
                        onChange={(e) => {
                          setCustomText(e.target.value);
                          if (cmd.notes.failed("instant:pause")) cmd.say("pause", null);
                        }} />
                      <span className="small muted">{custom != null && custom >= 60 ? t("views.rules.instantControl.pauseCustomEquals", { duration: fmtDuration(custom * 60_000) }) : ""}</span>
                    </label>
                  )}
                </>
              )}
              {target != null && pause.resumeLink && report != null && !pauseBusy && (
                <p className="card-sub instant-resume">
                  {t("views.rules.instantControl.maybePaused")}{" "}
                  <button type="button" className="link" onClick={() => pressResume("pause")}>
                    {t("views.rules.instantControl.resume")}
                  </button>
                </p>
              )}
            </Slot>

            <Slot {...slot("ring")}
              button={<CommandButton className="ghost" disabled={ring.device == null || flights.ring != null || ring.last?.waiting === true}
                icon={ring.action === "stop" ? <BellOff {...ic} size={18} /> : <BellRing {...ic} size={18} />}
                onPress={pressRing}>{t(ring.action === "stop"
                  ? "views.rules.instantControl.ringStop" : "views.rules.instantControl.ring")}</CommandButton>}>
              {ringingElsewhere && (
                <p className="card-sub">{t("views.rules.instantControl.ringingDevice", { device: deviceName(ringingElsewhere) })}</p>
              )}
            </Slot>
          </div>

          <details className="instant-help">
            <summary>{t("views.rules.instantControl.moreInfo")}</summary>
            {!lockIsPauseOnly && <p>{t("views.rules.instantControl.lockHint")}</p>}
            <p>{t("views.rules.instantControl.blockHint")}</p>
            <p>{t("views.rules.instantControl.pauseDurationHint")}</p>
            <p>{t("views.rules.instantControl.ringHint")}</p>
          </details>
        </>
      )}

      {/* Lot A3 : « À table ! » déplacé depuis Vue d'ensemble, dans un bloc à part pour toute la famille. */}
      <FamilyPauseCard familyId={familyId} children={children} inRules />
    </PartieRegles>
  );
}

const deviceName = (d: Device) => d.label ?? d.model ?? d.platform;

/** Bouton d'une commande, désactivé tant qu'elle attend le téléphone ; il retrouve alors le focus. */
function CommandButton({ disabled, onPress, className, icon, children }: {
  disabled: boolean; onPress: () => void; className?: string; icon: ReactNode; children: ReactNode;
}) {
  const rememberFocus = useFocusBack(disabled);
  return (
    <button type="button" className={className} disabled={disabled}
      onClick={() => { rememberFocus(); onPress(); }}>{icon}{children}</button>
  );
}

/** Un bouton, son réglage ou son explication, puis l'état de sa commande (lu par les lecteurs d'écran). */
function Slot({ button, children, line, cancelling, onCancel, notes }: {
  button: ReactNode; children?: ReactNode; line: Line | null; cancelling: string | null;
  onCancel: (c: Command) => void; notes: ReactNode;
}) {
  const { t } = useI18n();
  const cancel = line?.cancel;
  return (
    <div className="instant-slot">
      {button}
      {children}
      <div className={`instant-state ${line?.tone ?? ""}`} role="status">
        {line && <p>{line.text}</p>}
        {line?.more?.map((text) => text && <p key={text} className="muted">{text}</p>)}
      </div>
      {cancel && (
        <button type="button" className="link" disabled={cancelling === cancel.id}
          aria-label={t("views.rules.instantControl.cancelAria", { command: commandName(cancel) })}
          onClick={() => onCancel(cancel)}>{t("views.rules.instantControl.cancel")}</button>
      )}
      {notes}
    </div>
  );
}
