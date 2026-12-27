// Carte « Pause & verrouillage » de la page « Règles d'accès » (LOT 13d, 19 et 29).
//
// Chaque bouton dit juste dessous où en est sa commande, puis ce qui s'est VRAIMENT passé sur
// le téléphone. « Pause » / « Reprendre » et « Faire sonner » / « Arrêter la sonnerie » suivent
// l'état du téléphone, pas le dernier appui (calculs : lib/commands.ts, à l'heure du serveur).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BellOff, BellRing, Lock, Pause, Play, Send, Smartphone } from "lucide-react";
import { fmt, Trans, useI18n } from "../../i18n";
import {
  DEFAULT_MESSAGE_LEVEL, DEFAULT_MESSAGE_SOUND, DEVICES_REFRESH_MS, MESSAGE_LEVELS, MESSAGE_MAX, PAUSE_DURATIONS, PAUSE_MAX_MINUTES, customPauseMinutes,
  deviceSignal, isOpenCommand, lastCommandOf, messagePayload, pauseButton, pauseView, pausePayload, pickTarget,
  resultTimeMs, ringButton, ringView, samePendingMessage, signalAgeMs, type ButtonCommand, type CommandView, type MessageLevel,
} from "../../lib/commands";
import { activeDevicesNewestFirst } from "../../lib/devices";
import { cutText } from "../../lib/emoji";
import { fmtAgo, fmtDuration } from "../../lib/format";
import type { ObservationData } from "../../lib/observation";
import { useServerClockOffset } from "../../lib/serverClock";
import type { Child, Command, Device } from "../../lib/types";
import { EmojiField } from "../EmojiField";
import { ic } from "../icons";
import { EmptyState, useClockTick } from "../Ui";
import { commandName, readText, resultText, ringText, soundText, statusText } from "./commandText";
import { useEmptiedField } from "./SavedField";
import { SettingNotes } from "./SettingNotes";
import { useInstantCommands, usePauseReport, type InstantButton } from "./useInstantCommands";
import { useFocusBack } from "./useSettingsWriter";

/** Choix « Autre durée… » de la liste des durées de pause. */
const CUSTOM = "custom";

/** Un résultat plus ancien que ça à l'ouverture de la page n'est plus montré. */
const RECENT_RESULT_MS = 10 * 60_000;

/** Ligne sous un bouton ; `more` : phrases ajoutées au résultat ; `cancel` : commande annulable. */
interface Line { tone: CommandView["tone"]; text: string; more?: (string | null)[]; cancel?: Command }

export function InstantControlCard({ familyId, child, obs, commands, commandsFetchedAt, refreshCommands }: {
  familyId: string;
  child: Child;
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

  // Appareils (« dernier signal ») et commandes relus chaque minute, page visible : l'âge
  // affiché ne dérive pas, et les boutons suivent ce que l'autre parent a pu demander.
  const { refreshDevices } = obs;
  const { read } = cmd;
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") { void refreshDevices(); void read(); } };
    const id = window.setInterval(tick, DEVICES_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refreshDevices, read]);

  // Toutes les heures comparées sont celles du serveur.
  const [openedAt] = useState(() => Date.now());
  const now = Date.now() + offset;
  const readAt = (commandsFetchedAt ?? Date.now()) + offset;
  const devicesAt = obs.fetchedAt == null ? null : obs.fetchedAt + offset;

  // Téléphone visé : recalculé à chaque affichage, puis gardé tant qu'il reste actif.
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
  const lastMessage = target == null ? null : lastCommandOf(commands, target, ["message"], now, readAt);

  const flights = {
    lock: cmd.flightOf("lock", target), pause: cmd.flightOf("pause", target),
    ring: cmd.flightOf("ring", ring.device), message: cmd.flightOf("message", target),
  };
  const ringing = ring.action === "stop" || commands.some((c) => ringView(c, now)?.state === "ringing");
  const awaited = Object.values(flights).some(Boolean) || [lock, pause.last, ring.last, lastMessage].some((l) => l?.waiting);
  const timedPause = pause.pause.state === "paused" && pause.pause.until != null;
  useClockTick(awaited || ringing ? 1_000 : 5_000, awaited || ringing || timedPause);

  // Commandes vues en attente sous leur bouton : leur résultat s'y affichera, si anciennes soient-elles.
  const seenOpen = useRef(new Set<string>());
  useEffect(() => {
    for (const last of [lock, pause.last, ring.last, lastMessage]) {
      if (last && isOpenCommand(last.view.status)) seenOpen.current.add(last.command.id);
    }
  });

  // --- Message ----------------------------------------------------------------
  const [text, setText] = useState("");
  const [level, setLevel] = useState<MessageLevel>(DEFAULT_MESSAGE_LEVEL);
  const [sound, setSound] = useState(DEFAULT_MESSAGE_SOUND);
  const field = useEmptiedField();
  // Le champ tient déjà la limite ; cutText garantit qu'aucun émoji ne partirait coupé en deux.
  const message = messagePayload(cutText(text.trim(), MESSAGE_MAX), level, sound);
  const sameWaits = target != null && samePendingMessage(commands, target, message, now, readAt) != null;

  async function sendMessage(deviceId: string) {
    if (!message) {
      cmd.say("message", t("views.rules.instantControl.emptyMessage"));
      field.props.ref.current?.focus();
      return;
    }
    const accepted = await cmd.send("message", deviceId, "message", {
      payload: message, refusal: (error) => t("views.rules.instantControl.messageNotSent", { error }),
    });
    if (!accepted) return;
    // Le parent a pu écrire autre chose pendant l'envoi : il le garde.
    setText((written) => (written === text ? "" : written));
    field.markEmptied();
  }

  /** Commande de ce bouton que le téléphone n'a toujours pas reçue : le nouvel appui la remplace. */
  const unreceived = (last: ButtonCommand<Command> | null) => (last?.view.status === "pending" ? last.command.id : undefined);

  /** « Pause » et « Verrouiller » : un message déjà écrit part juste après, dans sa propre commande. */
  async function sendWithMessage(
    button: InstantButton, type: "pause" | "lock_now", options: { payload?: Record<string, unknown>; replaces?: string },
  ) {
    if (target != null && await cmd.send(button, target, type, options) && message) await sendMessage(target);
  }

  const [minutes, setMinutes] = useState("");
  const [customText, setCustomText] = useState("");
  const custom = customPauseMinutes(customText);
  const pressLock = () => void sendWithMessage("lock", "lock_now", { replaces: unreceived(lock) });
  const pressResume = () => {
    if (target != null) void cmd.send("pause", target, "resume", { replaces: unreceived(pause.last) });
  };
  const pressPause = () => {
    if (pause.action === "resume") return pressResume();
    // « Autre durée » illisible ou vide : rien ne part, surtout pas une pause sans fin.
    if (minutes === CUSTOM && custom == null) {
      cmd.say("pause", t("views.rules.instantControl.pauseCustomInvalid", { max: PAUSE_MAX_MINUTES }));
      return;
    }
    const chosen = minutes === CUSTOM ? custom : minutes ? Number(minutes) : null;
    void sendWithMessage("pause", "pause", { payload: pausePayload(chosen), replaces: unreceived(pause.last) });
  };
  const pressRing = () => {
    if (ring.device == null) return;
    void cmd.send("ring", ring.device, ring.action === "stop" ? "ring_stop" : "ring", { replaces: unreceived(ring.last) });
  };

  // --- Ce que chaque bouton affiche ---------------------------------------------
  /** Heure d'un résultat : celle où le serveur a remis la commande au téléphone. */
  const when = (c: Command) => fmt.at(c.delivered_at ?? c.created_at);
  const plain = (c: Command, view: CommandView): Line =>
    ({ tone: view.tone, text: resultText(c, view.reason) ?? statusText(view.status) });

  function lineOf(button: InstantButton, last: ButtonCommand<Command> | null, done: (c: Command, view: CommandView) => Line): Line | null {
    const flight = flights[button];
    if (flight) return { tone: "wait", text: t(`views.rules.instantControl.state.${flight.sentAt == null ? "sending" : "waiting"}`) };
    if (!last) return null;
    const { command: c, view, overdue } = last;
    if (view.status === "pending") {
      if (overdue) return { tone: "warn", text: t("views.rules.instantControl.state.noAnswer", { expiry: fmt.at(c.expires_at) }), cancel: c };
      if (isSilent(c.device_id)) return { tone: "warn", text: t("views.rules.instantControl.state.silent"), cancel: c };
      // Une sonnerie demandée par erreur (enfant en classe…) s'annule sans attendre.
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

  const lines: Record<InstantButton, Line | null> = {
    // On ne sait pas si l'écran était déjà éteint, et on ne le demande pas : la phrase est fixe.
    lock: lineOf("lock", lock, (c, view) => (view.reason === "screen_locked"
      ? { tone: "ok", text: t("views.rules.instantControl.state.locked", { when: when(c) }), more: [t("views.rules.instantControl.lockNote")] }
      : plain(c, view))),
    pause: lineOf("pause", pause.last, (c, view) => {
      if (view.reason === "resumed") return { tone: "ok", text: t("views.rules.instantControl.state.resumed", { when: when(c) }) };
      if (view.reason !== "paused") return plain(c, view);
      return pause.pause.state === "running"
        ? { tone: "muted", text: t("views.rules.instantControl.state.pauseEnded", { when: fmt.at(c.expires_at) }) }
        : { tone: "ok", text: t("views.rules.instantControl.state.paused", { when: when(c) }) };
    }),
    ring: lineOf("ring", ring.last, (c, view) => {
      // Après un arrêt : la fin rapportée par le téléphone en dit plus que « Sonnerie arrêtée ».
      const rung = c.type === "ring" ? c : lastCommandOf(commands, c.device_id, ["ring"], now, readAt)?.command;
      const state = rung && ringView(rung, now)?.state;
      return rung && (c.type === "ring" || state === "stopped") && view.status === "acked" && state
        ? { tone: state === "ringing" ? "ok" : "muted", text: ringText(rung, now) ?? "" } : plain(c, view);
    }),
    message: lineOf("message", lastMessage, (c, view) => ({ ...plain(c, view), more: [soundText(c), readText(c)] })),
  };

  const busy = (button: InstantButton, last: ButtonCommand<Command> | null) => flights[button] != null || last?.waiting === true;
  const status = obs.status.find((s) => s.device_id === target) ?? null;
  const supervisionStopped = status?.supervision_state != null && status.supervision_state !== "active";
  // Sans « administrateur de l'appareil », « Verrouiller » n'affiche que l'écran de
  // pause — et rien du tout si la supervision est arrêtée (lock_supervision_stopped).
  const lockIsPauseOnly = status?.perm_device_admin === false;
  const signal = deviceSignal(device?.last_seen_at ?? null, devicesAt);
  // « il y a … » mesuré à l'heure de LECTURE (tour 3, T1), relue chaque minute.
  const signalAge = signalAgeMs(device?.last_seen_at ?? null, devicesAt);
  const ago = signalAge == null ? "" : fmtAgo(new Date(Date.now() - signalAge));
  const ringingElsewhere = ring.action === "stop" && ring.device !== target
    ? active.find((d) => d.id === ring.device) ?? null : null;

  const slot = (button: InstantButton) => ({
    line: lines[button],
    cancelling: cmd.cancelling,
    onCancel: (c: Command) => void cmd.cancel(button, c.id),
    notes: <SettingNotes w={cmd.notes} spot={`instant:${button}`} />,
  });

  return (
    <div className="card">
      <h2>{t("views.rules.instantControl.title")}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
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
          {/* État du téléphone visé : dit AVANT d'agir ce qui va réellement se passer. */}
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

          <div className="instant-grid">
            <Slot {...slot("lock")} wide
              button={<CommandButton disabled={target == null || busy("lock", lock)} icon={<Lock {...ic} size={18} />}
                onPress={pressLock}>{t("views.rules.instantControl.lock")}</CommandButton>}>
              {lockIsPauseOnly && (
                <p className="card-sub">{t(supervisionStopped
                  ? "views.rules.instantControl.lockNothingNow" : "views.rules.instantControl.lockNeedsAdmin")}</p>
              )}
            </Slot>

            <Slot {...slot("pause")}
              button={<CommandButton className="ghost" disabled={target == null || busy("pause", pause.last)}
                icon={pause.action === "resume" ? <Play {...ic} size={18} /> : <Pause {...ic} size={18} />}
                onPress={pressPause}>{t(`views.rules.instantControl.${pause.action}`)}</CommandButton>}>
              {pause.pause.state === "paused" ? (
                <p className="card-sub">{pause.pause.until == null ? t("views.rules.instantControl.pausedUntilResume")
                  : t("views.rules.instantControl.pausedUntil", { time: fmt.time(pause.pause.until) })}</p>
              ) : (
                <>
                <label className="instant-duration">
                  <span className="small">{t("views.rules.instantControl.pauseDuration")}</span>
                  <select value={minutes} disabled={target == null || busy("pause", pause.last)} onChange={(e) => setMinutes(e.target.value)}>
                    {PAUSE_DURATIONS.map((m) => (
                      <option key={m ?? "none"} value={m ?? ""}>
                        {m == null ? t("views.rules.instantControl.pauseUntilResume")
                          : t("views.rules.instantControl.pauseMinutes", { count: m })}
                      </option>
                    ))}
                    <option value={CUSTOM}>{t("views.rules.instantControl.pauseCustom")}</option>
                  </select>
                </label>
                {minutes === CUSTOM && (
                  <label className="instant-duration">
                    <span className="small">{t("views.rules.instantControl.pauseCustomLabel")}</span>
                    <input type="number" inputMode="numeric" min={1} max={PAUSE_MAX_MINUTES} name={`pause-duree-${childId}`} value={customText}
                      disabled={target == null || busy("pause", pause.last)} style={{ width: 96 }}
                      onChange={(e) => {
                        setCustomText(e.target.value);
                        if (cmd.notes.failed("instant:pause")) cmd.say("pause", null);
                      }} />
                    <span className="small muted">{custom != null && custom >= 60 ? t("views.rules.instantControl.pauseCustomEquals", { duration: fmtDuration(custom * 60_000) }) : ""}</span>
                  </label>
                )}
                </>
              )}
              {/* État inconnu : un téléphone en pause doit toujours pouvoir être libéré. */}
              {target != null && pause.resumeLink && report != null && flights.pause == null && (
                <p className="card-sub instant-resume">
                  {t("views.rules.instantControl.maybePaused")}{" "}
                  <button type="button" className="link" onClick={pressResume}>
                    {t("views.rules.instantControl.resume")}
                  </button>
                </p>
              )}
            </Slot>

            <Slot {...slot("ring")}
              button={<CommandButton className="ghost" disabled={ring.device == null || busy("ring", ring.last)}
                icon={ring.action === "stop" ? <BellOff {...ic} size={18} /> : <BellRing {...ic} size={18} />}
                onPress={pressRing}>{t(ring.action === "stop"
                  ? "views.rules.instantControl.ringStop" : "views.rules.instantControl.ring")}</CommandButton>}>
              {ringingElsewhere && (
                <p className="card-sub">{t("views.rules.instantControl.ringingDevice", { device: deviceName(ringingElsewhere) })}</p>
              )}
            </Slot>

            <div className="instant-message">
              <EmojiField key={field.key} {...field.props} name={`message-${childId}`} max={MESSAGE_MAX} value={text}
                aria-label={t("views.rules.instantControl.messagePlaceholder")} aria-describedby="lock-msg-hint"
                placeholder={t("views.rules.instantControl.messagePlaceholder")}
                onText={(written) => {
                  setText(written);
                  if (cmd.notes.failed("instant:message")) cmd.say("message", null);
                }} />
              <div className="instant-choices">
                <fieldset>
                  <legend className="small">{t("views.rules.instantControl.messageLevel")}</legend>
                  {MESSAGE_LEVELS.map((value) => (
                    <label key={value} className="check">
                      <input type="radio" name={`msg-level-${childId}`} value={value} checked={level === value}
                        onChange={() => setLevel(value)} />
                      <span>{t(`views.rules.instantControl.messageLevels.${value}`)}</span>
                    </label>
                  ))}
                </fieldset>
                <fieldset>
                  <legend className="small">{t("views.rules.instantControl.messageSound")}</legend>
                  {([true, false] as const).map((value) => (
                    <label key={String(value)} className="check">
                      <input type="radio" name={`msg-sound-${childId}`} value={value ? "on" : "off"} checked={sound === value}
                        onChange={() => setSound(value)} />
                      <span>{t(`views.rules.instantControl.messageSounds.${value ? "on" : "off"}`)}</span>
                    </label>
                  ))}
                </fieldset>
              </div>
              {/* Un autre message peut partir sans attendre : seul le MÊME serait refusé. « Pause » et
                  « Verrouiller » emportent le message tapé : pas de second envoi pendant le leur. */}
              <Slot {...slot("message")}
                button={<CommandButton className="ghost" disabled={target == null || flights.message != null || flights.pause != null || flights.lock != null || sameWaits}
                  icon={<Send {...ic} size={18} className="flip-rtl" />}
                  onPress={() => { if (target != null) void sendMessage(target); }}>{t("views.rules.instantControl.send")}</CommandButton>}>
                {sameWaits && flights.message == null && (
                  <p className="card-sub">{t("views.rules.instantControl.sameMessagePending")}</p>
                )}
              </Slot>
            </div>
          </div>

          <details className="instant-help">
            <summary>{t("views.rules.instantControl.moreInfo")}</summary>
            {!lockIsPauseOnly && <p>{t("views.rules.instantControl.lockHint")}</p>}
            <p>{t("views.rules.instantControl.pauseDurationHint")}</p>
            <p>{t("views.rules.instantControl.ringHint")}</p>
            {MESSAGE_LEVELS.map((value) => <p key={value}>{t(`views.rules.instantControl.messageLevelHints.${value}`)}</p>)}
            <p>{t("views.rules.instantControl.messageSoundHint")}</p>
            <p id="lock-msg-hint">{t("views.rules.instantControl.messageHint")}</p>
          </details>
        </>
      )}
    </div>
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
function Slot({ button, children, line, cancelling, onCancel, notes, wide = false }: {
  button: ReactNode; children?: ReactNode; line: Line | null; cancelling: string | null;
  onCancel: (c: Command) => void; notes: ReactNode; wide?: boolean;
}) {
  const { t } = useI18n();
  const cancel = line?.cancel;
  return (
    <div className={wide ? "instant-slot wide" : "instant-slot"}>
      {button}
      {children}
      {/* Toujours présent : une zone ajoutée avec son texte ne serait pas annoncée. */}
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
