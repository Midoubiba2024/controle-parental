import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorMessage, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { clearSent, useErased } from "../../lib/pageActions";
import { latestMessages, latestReads } from "../../lib/pageLogic";
import { appLabelOf, dayKey, fmtDateTime, fmtDuration, localDayKey, shiftDay } from "../../lib/format";
import { FileText, Film, MessageCircle, Mic, Paperclip, Send, Smartphone, X } from "lucide-react";
import {
  ATTACHMENT_ACCEPT, fmtFileSize, loadAttachmentsByMessage, preparePendingFiles,
  purgeExpiredAttachments, uploadAttachmentsForMessage,
  type MessageAttachment, type PendingAttachment,
} from "../../lib/attachments";
import { CardHead, EmptyState, useShowMore } from "../Ui";
import { ActionError } from "../ActionError";
import { EmojiField } from "../EmojiField";
import { cutText, firstGraphemes } from "../../lib/emoji";
import { ic } from "../icons";
import type { Child, Command, Message } from "../../lib/types";
import type { ObservationData } from "../../lib/observation";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";
import {
  DEFAULT_MESSAGE_LEVEL, DEFAULT_MESSAGE_SOUND, MESSAGE_LEVELS, MESSAGE_MAX,
  isOpenCommand, lastCommandOf, messagePayload, pickTarget, samePendingMessage, type MessageLevel,
} from "../../lib/commands";
import { activeDevicesNewestFirst } from "../../lib/devices";
import { useRules } from "../../lib/rules";
import { useServerClockOffset } from "../../lib/serverClock";
import { useInstantCommands } from "../rules/useInstantCommands";
import { readText, resultText, soundText, statusText } from "../rules/commandText";
import { SettingNotes } from "../rules/SettingNotes";
import { messagingDays, type MessagingDay } from "../../lib/socialVideoApps";

/* =============================================================================
   LOT 5 & Lot A6 — Onglet « Messagerie » :
     1. Conversation interne parent ↔ enfant + composeur UNIQUE :
        - « Dans la conversation » (l'enfant lit et peut répondre) ;
        - « À l'écran, tout de suite » (En grand / En petit, Avec son / Sans son),
          déplacé depuis « Règles d'accès › Pause & verrouillage ».
     2. « Applications de messagerie » (SMS, WhatsApp, Telegram, Signal, Messenger…),
        par jour : durée, ouvertures et dernière utilisation — jamais le contenu.
   ============================================================================= */

/** Le fil montre les messages les plus RÉCENTS, dans cette limite. */
const MESSAGES_MAX = 300;
/** Longueur maximale d'un message. DOIT rester égale à celle de messages.body (0011). */
const MESSAGE_BODY_MAX = 2000;

type SendMode = "conversation" | "screen";
type MsgHistoryPeriod = "all" | "today" | "yesterday" | "days7" | "month" | "sinceMonth";
const MSG_HISTORY_PERIODS: readonly MsgHistoryPeriod[] = ["all", "today", "yesterday", "days7", "month", "sinceMonth"];
type AppsPeriod = "today" | "yesterday" | "days7" | "days15" | "month" | "sinceMonth";
const APPS_PERIODS: readonly AppsPeriod[] = ["today", "yesterday", "days7", "days15", "month", "sinceMonth"];

/** Message reçu en direct : ajouté, ou mis à jour s'il est affiché. */
function withRow(list: Message[], { row, added }: { row: Message; added: boolean }): Message[] {
  const rest = list.filter((m) => m.id !== row.id);
  return added || rest.length < list.length ? latestMessages([...rest, row]) : list;
}

export function MessagesView({ familyId, child, obs }: { familyId: string; child: Child; obs?: ObservationData }) {
  const { t } = useI18n();
  const childId = child.id;
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [attachmentsByMsg, setAttachmentsByMsg] = useState<Map<string, MessageAttachment[]>>(new Map());
  const fileInput = useRef<HTMLInputElement>(null);
  const [reads] = useState(latestReads);
  const received = useRef<{ row: Message; added: boolean }[]>([]);
  const childRef = useRef<string>(childId);
  const [announce, setAnnounce] = useState("");
  const loadedRef = useRef(false);
  const [selecting, setSelecting] = useState(false);
  const [historyPeriod, setHistoryPeriod] = useState<MsgHistoryPeriod>("all");
  const today = dayKey(0);
  const visibleMessages = useMemo(() => {
    if (historyPeriod === "all") return messages;
    const yesterday = shiftDay(today, -1);
    const from = historyPeriod === "today" ? today
      : historyPeriod === "yesterday" ? yesterday
        : historyPeriod === "days7" ? shiftDay(today, -6)
          : historyPeriod === "month" ? `${today.slice(0, 8)}01`
            : shiftDay(today, -29);
    const to = historyPeriod === "yesterday" ? yesterday : today;
    return messages.filter((m) => {
      const d = localDayKey(m.created_at);
      return d >= from && d <= to;
    });
  }, [messages, historyPeriod, today]);
  const sentCount = useMemo(() => visibleMessages.filter((m) => m.sender === "parent").length, [visibleMessages]);
  const receivedCount = visibleMessages.length - sentCount;
  const sel = useEraseSelection(useMemo(() => visibleMessages.map((m) => m.id), [visibleMessages]));

  // Lot A6 — Composeur unique : « Dans la conversation » ou « À l'écran, tout de suite ».
  const [mode, setMode] = useState<SendMode>("conversation");
  const [level, setLevel] = useState<MessageLevel>(DEFAULT_MESSAGE_LEVEL);
  const [sound, setSound] = useState(DEFAULT_MESSAGE_SOUND);
  const offset = useServerClockOffset();
  const r = useRules(familyId, childId);
  const cmd = useInstantCommands({
    familyId, childId, commands: r.commands, commandsFetchedAt: r.commandsFetchedAt,
    refreshCommands: r.refreshCommands, offset, onAnswered: () => { void obs?.reload(); },
  });
  const activeDevices = activeDevicesNewestFirst(obs?.devices ?? []);
  const target = pickTarget(activeDevices.map((d) => d.id), null);
  const now = Date.now() + offset;
  const readAt = (r.commandsFetchedAt ?? Date.now()) + offset;
  const lastScreenMsg = target == null ? null : lastCommandOf(r.commands, target, ["message"], now, readAt);
  const screenFlight = cmd.flightOf("message", target);
  const screenPayload = messagePayload(cutText(body.trim(), MESSAGE_MAX), level, sound);
  const sameWaits = target != null && samePendingMessage(r.commands, target, screenPayload, now, readAt) != null;

  const mergeRow = useCallback((row: Message, added: boolean) => {
    received.current.push({ row, added });
    setMessages((cur) => {
      if (added && loadedRef.current && row.sender === "child" && !cur.some((m) => m.id === row.id)) {
        setAnnounce(t("views.messages.newFromChild", { name: child.display_name, body: row.body }));
      }
      return withRow(cur, { row, added });
    });
  }, [t, child.display_name]);

  const load = useCallback(() => {
    received.current = [];
    return reads.run(async () => supabase.from("messages").select("*")
      .eq("child_id", childId).order("created_at", { ascending: false }).limit(MESSAGES_MAX),
    ({ data, error }) => {
      setErr(error ? errorMessage(error) : null);
      if (error) return false;
      const list = received.current.reduce(withRow, latestMessages((data ?? []) as Message[]));
      setMessages(list);
      loadedRef.current = true;
      void loadAttachmentsByMessage(childId).then((m) => {
        if (childRef.current === childId) setAttachmentsByMsg(m);
      });
      const unread = list.filter((m) => m.sender === "child" && !m.read_at).map((m) => m.id);
      if (unread.length > 0) {
        void supabase.from("messages").update({ read_at: new Date().toISOString() }).in("id", unread).then();
      }
      return true;
    });
  }, [childId, reads]);
  const { erased, onErased: onMessagesErased, page, kept: thread } = useErased(load);
  const onErased = useCallback(() => {
    onMessagesErased();
    void purgeExpiredAttachments(familyId, childId);
  }, [onMessagesErased, familyId, childId]);

  useEffect(() => {
    childRef.current = childId; loadedRef.current = false; setAnnounce("");
    setPendingFiles((prev) => { prev.forEach((p) => { if (p.previewUrl) URL.revokeObjectURL(p.previewUrl); }); return []; });
    void load();
    void purgeExpiredAttachments(familyId, childId);
  }, [load, childId, familyId]);
  const lastId = messages[messages.length - 1]?.id;
  useLayoutEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [lastId, thread]);

  useEffect(() => {
    const channel = supabase
      .channel(`msg:${childId}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `child_id=eq.${childId}` },
        (payload) => { if (childRef.current === childId) mergeRow(payload.new as Message, true); })
      .on("postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `child_id=eq.${childId}` },
        (payload) => { if (childRef.current === childId) mergeRow(payload.new as Message, false); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [childId, mergeRow]);

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files;
    e.target.value = "";
    if (!picked || picked.length === 0) return;
    setSendErr(null);
    const { items, error } = await preparePendingFiles(picked, pendingFiles);
    setPendingFiles(items);
    if (error) setSendErr(error);
  }

  function removePending(key: string) {
    setPendingFiles((prev) => {
      const targetItem = prev.find((p) => p.key === key);
      if (targetItem?.previewUrl) URL.revokeObjectURL(targetItem.previewUrl);
      return prev.filter((p) => p.key !== key);
    });
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy || screenFlight) return;
    const text = body.trim();
    if (!text && (mode === "screen" || pendingFiles.length === 0)) return;

    if (mode === "screen") {
      if (!target || !screenPayload || sameWaits) return;
      const accepted = await cmd.send("message", target, "message", {
        payload: screenPayload,
        refusal: (error) => t("views.rules.instantControl.messageNotSent", { error }),
      });
      if (!accepted) return;
      clearSent(field.current, () => setBody((cur) => (cur === body ? "" : cur)));
      return;
    }

    setBusy(true); setSendErr(null);
    const caption = text || t("views.messages.attachments.defaultCaption");
    const { data, error } = await supabase.from("messages").insert({
      family_id: familyId, child_id: childId, sender: "parent", body: caption,
    }).select();
    if (error) { setBusy(false); setSendErr(errorMessage(error)); return; }
    const created = (data as Message[] | null)?.[0];
    if (created && pendingFiles.length > 0) {
      const up = await uploadAttachmentsForMessage(childId, created.id, pendingFiles);
      if (up.error) {
        setBusy(false);
        setSendErr(up.error);
        void load();
        return;
      }
      pendingFiles.forEach((p) => { if (p.previewUrl) URL.revokeObjectURL(p.previewUrl); });
      setPendingFiles([]);
    }
    setBusy(false);
    clearSent(field.current, () => setBody((cur) => (cur === body ? "" : cur)));
    (data as Message[] | null)?.forEach((row) => mergeRow(row, true));
    void load();
  }

  const screenStatus = (c: Command | null) => {
    if (screenFlight) return t(`views.rules.instantControl.state.${screenFlight.sentAt == null ? "sending" : "waiting"}`);
    if (!c || !lastScreenMsg) return null;
    if (lastScreenMsg.view.status === "pending") return t("views.rules.instantControl.state.waiting");
    if (isOpenCommand(lastScreenMsg.view.status)) return statusText(lastScreenMsg.view.status);
    return resultText(c, lastScreenMsg.view.reason) ?? statusText(lastScreenMsg.view.status);
  };
  const lastScreenStatus = screenStatus(lastScreenMsg?.command ?? null);
  const lastScreenSound = lastScreenMsg?.command && !isOpenCommand(lastScreenMsg.view.status) ? soundText(lastScreenMsg.command) : null;
  const lastScreenRead = lastScreenMsg?.command && !isOpenCommand(lastScreenMsg.view.status) ? readText(lastScreenMsg.command) : null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="card stack-card conversation" {...page}>
        {(messages.length > 0 || erased) ? (
          <EraseBar compact kind="messages" familyId={familyId} child={child} sel={sel} onErased={onErased}
            filtered={historyPeriod !== "all"} selecting={selecting} onSelectingChange={setSelecting}
            heading={
              <CardHead icon={MessageCircle} tone="plum"
                title={t("views.messages.title", { name: child.display_name })} sub={t("views.messages.intro")} />
            } />
        ) : (
          <CardHead icon={MessageCircle} tone="plum"
            title={t("views.messages.title", { name: child.display_name })} sub={t("views.messages.intro")} />
        )}

        {(messages.length > 0 || erased) && (
          <div className="msg-history-bar">
            <div className="seg screen-periods" role="group" aria-label={t("views.messages.historyPeriodLabel")}>
              {MSG_HISTORY_PERIODS.map((p) => (
                <button key={p} type="button" className={historyPeriod === p ? "on" : ""} aria-pressed={historyPeriod === p}
                  onClick={() => setHistoryPeriod(p)}>{t(`views.calls.periods.${p}`)}</button>
              ))}
            </div>
            <span className="muted small">
              {t("views.messages.historyStats", { total: visibleMessages.length, sent: sentCount, received: receivedCount })}
            </span>
          </div>
        )}

        <p className="visually-hidden" aria-live="polite">{announce}</p>
        <div className="scroll thread" ref={thread}>
          {messages.length === 0 && !err && <EmptyState icon={MessageCircle} title={t("views.messages.emptyTitle")}
            hint={t("views.messages.emptyHint")} />}
          {messages.length > 0 && visibleMessages.length === 0 && !err && (
            <EmptyState icon={MessageCircle} title={t("views.messages.emptyPeriod")} />
          )}
          {visibleMessages.map((m) => {
            const mine = m.sender === "parent";
            const atts = attachmentsByMsg.get(m.id) ?? [];
            return (
              <div key={m.id} className={`bubble-wrap ${mine ? "mine" : "theirs"}`}>
                <div className="bubble">
                  {m.body}
                  {atts.length > 0 && <MessageAttachmentsList items={atts} />}
                </div>
                <div className="bubble-meta">
                  {selecting && (
                    <RowCheck sel={sel} id={m.id} label={`${firstGraphemes(m.body, 40)} — ${fmtDateTime(m.created_at)}`} />
                  )}
                  {m.source_command_id && (
                    <span className="badge" style={{ marginInlineEnd: 6 }}>{t("views.messages.screenMirrorBadge")}</span>
                  )}
                  {mine && m.read_at
                    ? t("views.messages.sentAtRead", { date: fmtDateTime(m.created_at) })
                    : fmtDateTime(m.created_at)}
                </div>
              </div>
            );
          })}
        </div>

        {err && <p className="msg error">{err}</p>}
        <ActionError text={sendErr} />

        {/* Lot A6 : composeur unique — choisir où afficher le message (conversation ou écran immédiat). */}
        <form onSubmit={send} className="unified-composer">
          <div className="composer-mode" role="group" aria-label={t("views.messages.displayModeLabel")}>
            <span className="small muted">{t("views.messages.displayModeLabel")}</span>
            <div className="seg">
              <button type="button" className={mode === "conversation" ? "on" : ""} aria-pressed={mode === "conversation"}
                onClick={() => setMode("conversation")}>{t("views.messages.modeConversation")}</button>
              <button type="button" className={mode === "screen" ? "on" : ""} aria-pressed={mode === "screen"}
                onClick={() => setMode("screen")}>{t("views.messages.modeScreen")}</button>
            </div>
          </div>

          {mode === "screen" && (
            <div className="composer-screen-opts" data-testid="composer-screen-options">
              {target == null ? (
                <p className="muted small" style={{ margin: 0 }}>{t("views.rules.instantControl.noDeviceTitle")}</p>
              ) : (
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
              )}
              {sameWaits && !screenFlight && (
                <p className="card-sub" style={{ margin: 0 }}>{t("views.rules.instantControl.sameMessagePending")}</p>
              )}
              {lastScreenStatus && (
                <div className="instant-state" role="status" data-testid="composer-screen-status">
                  <p>{lastScreenStatus}</p>
                  {lastScreenSound && <p className="muted">{lastScreenSound}</p>}
                  {lastScreenRead && <p className="muted">{lastScreenRead}</p>}
                </div>
              )}
              <SettingNotes w={cmd.notes} spot="instant:message" />
            </div>
          )}

          {mode === "conversation" && (
            <div className="composer-attach-row">
              <input ref={fileInput} type="file" multiple accept={ATTACHMENT_ACCEPT}
                className="visually-hidden" aria-label={t("views.messages.attachments.pickAria")}
                onChange={(e) => void onPickFiles(e)} />
              <button type="button" className="ghost composer-attach-btn"
                onClick={() => fileInput.current?.click()}>
                <Paperclip {...ic} size={17} />
                <span>{t("views.messages.attachments.button")}</span>
              </button>
              <span className="muted small">{t("views.messages.attachments.limitsHint")}</span>
            </div>
          )}

          {mode === "conversation" && pendingFiles.length > 0 && (
            <ul className="composer-pending-list" data-testid="pending-attachments">
              {pendingFiles.map((p) => (
                <li key={p.key} className="composer-pending-item">
                  {p.previewUrl ? (
                    <img src={p.previewUrl} alt={p.fileName} className="composer-pending-thumb" />
                  ) : (
                    <span className="composer-pending-ic" aria-hidden="true">
                      {p.kind === "video" ? <Film {...ic} size={18} />
                        : p.kind === "audio" ? <Mic {...ic} size={18} />
                          : <FileText {...ic} size={18} />}
                    </span>
                  )}
                  <span className="composer-pending-meta">
                    <span className="composer-pending-name">{p.fileName}</span>
                    <span className="muted small">
                      {fmtFileSize(p.sizeBytes)}
                      {p.durationSec != null ? ` · ${p.durationSec} s` : ""}
                    </span>
                  </span>
                  <button type="button" className="icon-btn sm" aria-label={t("views.messages.attachments.remove", { name: p.fileName })}
                    onClick={() => removePending(p.key)}>
                    <X {...ic} size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <EmojiField ref={field} aria-label={t("views.messages.placeholder")} placeholder={t("views.messages.placeholder")}
            value={body} max={mode === "screen" ? MESSAGE_MAX : MESSAGE_BODY_MAX} onText={setBody}>
            <button type="submit" className="composer-send-btn"
              disabled={(!body.trim() && (mode === "screen" || pendingFiles.length === 0)) || (mode === "screen" && (target == null || sameWaits))}
              aria-busy={busy || screenFlight != null}>
              <Send {...ic} size={18} className="flip-rtl" />
              <span className="send-label">{busy || screenFlight ? t("common.busy") : t("views.messages.send")}</span>
            </button>
          </EmojiField>
        </form>
      </div>

      {/* Lot A6 : Applications de messagerie utilisées (durée, ouvertures, dernière utilisation — jamais le contenu). */}
      {obs && <MessagingAppsCard obs={obs} />}
    </div>
  );
}

function MessageAttachmentsList({ items }: { items: readonly MessageAttachment[] }) {
  const { t } = useI18n();
  return (
    <div className="msg-attachments" data-testid="message-attachments">
      {items.map((a) => {
        if (!a.signedUrl) {
          return (
            <div key={a.id} className="msg-attachment-expired">
              {t("views.messages.attachments.expired", { name: a.file_name })}
            </div>
          );
        }
        if (a.kind === "image") {
          return (
            <a key={a.id} href={a.signedUrl} target="_blank" rel="noreferrer" className="msg-att-img-link">
              <img src={a.signedUrl} alt={a.file_name} className="msg-att-img" loading="lazy" />
            </a>
          );
        }
        if (a.kind === "video") {
          return (
            <video key={a.id} src={a.signedUrl} controls playsInline preload="metadata" className="msg-att-video" />
          );
        }
        if (a.kind === "audio") {
          return (
            <audio key={a.id} src={a.signedUrl} controls preload="metadata" className="msg-att-audio" />
          );
        }
        return (
          <a key={a.id} href={a.signedUrl} target="_blank" rel="noreferrer" className="msg-att-doc"
            aria-label={t("views.messages.attachments.openDocument", { name: a.file_name })}>
            <FileText {...ic} size={18} />
            <span>{a.file_name}</span>
            <span className="muted small">{fmtFileSize(a.size_bytes)}</span>
          </a>
        );
      })}
    </div>
  );
}

function fmtAppDur(ms: number, t: ReturnType<typeof useI18n>["t"]): string {
  if (ms <= 0) return t("common.none");
  if (ms < 60_000) return t("views.applications.socialVideo.lessThanMinute");
  return fmtDuration(ms);
}

function MessagingAppsCard({ obs }: { obs: ObservationData }) {
  const { t, fmt } = useI18n();
  const [period, setPeriod] = useState<AppsPeriod>("days7");
  const { from, to } = useMemo(() => {
    const a = obs.anchorDay;
    switch (period) {
      case "today": return { from: a, to: a };
      case "yesterday": { const y = shiftDay(a, -1); return { from: y, to: y }; }
      case "days7": return { from: shiftDay(a, -6), to: a };
      case "days15": return { from: shiftDay(a, -14), to: a };
      case "month": return { from: `${a.slice(0, 8)}01`, to: a };
      case "sinceMonth": return { from: shiftDay(a, -29), to: a };
    }
  }, [obs.anchorDay, period]);
  const days = useMemo(() => messagingDays(obs.usage, from, to), [obs.usage, from, to]);
  const [picked, setPicked] = useState<string | null>(null);
  const activeDay: MessagingDay | null = (picked && days.find((d) => d.day === picked)) || days[0] || null;
  const more = useShowMore(days, 7);

  const periodTotalMs = useMemo(() => days.reduce((s, d) => s + d.ms, 0), [days]);
  const periodLaunches = useMemo(() => days.reduce((s, d) => s + d.launches, 0), [days]);
  const periodAppNames = useMemo(() => {
    const seen = new Set<string>();
    for (const d of days) for (const a of d.apps) seen.add(appLabelOf(a.label, a.packageName));
    return [...seen];
  }, [days]);
  const activeDayMax = Math.max(1, ...(activeDay?.apps.map((a) => a.ms) ?? [1]));

  const periodLabel = (p: AppsPeriod) => p === "days15"
    ? t("views.screenTime.periodDays", { count: 15 })
    : t(`views.calls.periods.${p}`);

  return (
    <section className="card stack-card" data-testid="messaging-apps-card" aria-labelledby="messaging-apps-title">
      <CardHead id="messaging-apps-title" icon={Smartphone} tone="sand"
        title={t("views.messages.appsCard.title")}
        sub={t("views.messages.appsCard.sub")} />

      <div className="seg screen-periods" role="group" aria-label={t("views.messages.appsCard.periodLabel")}>
        {APPS_PERIODS.map((p) => (
          <button key={p} type="button" className={period === p ? "on" : ""} aria-pressed={period === p}
            onClick={() => setPeriod(p)}>{periodLabel(p)}</button>
        ))}
      </div>

      {days.length === 0 ? (
        <EmptyState icon={Smartphone} title={t("views.messages.appsCard.empty")} />
      ) : (
        <>
          <div className="msg-apps-summary">
            <div className="msg-apps-kpi">
              <span className="muted small">{t("views.messages.appsCard.totalOnPeriod")}</span>
              <strong>{fmtAppDur(periodTotalMs, t)}</strong>
            </div>
            <div className="msg-apps-kpi">
              <span className="muted small">{t("views.messages.appsCard.launchesOnPeriod")}</span>
              <strong>{fmt.number(periodLaunches)}</strong>
            </div>
            <div className="msg-apps-kpi">
              <span className="muted small">{t("views.messages.appsCard.appsUsed")}</span>
              <strong>{periodAppNames.slice(0, 3).join(", ") || t("common.none")}</strong>
            </div>
          </div>

          <p className="muted small" style={{ margin: 0 }}>{t("views.messages.appsCard.dayDetailHint")}</p>
          <div className="msg-day-list" role="group" aria-label={t("views.messages.appsCard.title")}>
            {more.visible.map((d) => {
              const on = activeDay?.day === d.day;
              return (
                <button key={d.day} type="button" className={`msg-day-btn${on ? " on" : ""}`}
                  aria-pressed={on} onClick={() => setPicked(d.day)}>
                  <span className="msg-day-name">{fmt.dayFull(d.day)}</span>
                  <span className="msg-day-dur">{fmtAppDur(d.ms, t)}</span>
                </button>
              );
            })}
          </div>
          {more.button}

          {activeDay && (
            <div className="sv-detail msg-day-detail">
              <div className="alerts-day-row" style={{ marginBottom: 10 }}>
                <h3 className="alerts-day-head">{fmt.dayFull(activeDay.day)}</h3>
                <span className="alerts-day-count">{fmtAppDur(activeDay.ms, t)}</span>
                <span className="alerts-day-rule" aria-hidden="true" />
              </div>
              <ul className="sv-app-list">
                {activeDay.apps.map((a) => (
                  <li key={a.packageName} className="sv-app-row msg-app-detail-row">
                    <div className="msg-app-detail-top">
                      <span className="sv-app-main">
                        <span className="sw" style={{ background: "var(--c-plum)" }} aria-hidden="true" />
                        <span className="sv-app-name">{appLabelOf(a.label, a.packageName)}</span>
                      </span>
                      <strong className="sv-app-dur">{fmtAppDur(a.ms, t)}</strong>
                    </div>
                    <div className="msg-app-bar" aria-hidden="true">
                      <span style={{ width: `${Math.max(4, Math.round((a.ms / activeDayMax) * 100))}%` }} />
                    </div>
                    <div className="msg-app-detail-meta">
                      {a.launches > 0 && (
                        <span className="muted small">{t("views.applications.socialVideo.launches", { count: a.launches })}</span>
                      )}
                      {a.lastUsedAt && (
                        <span className="muted small">{t("views.applications.socialVideo.lastUsedShort", { when: fmt.time(a.lastUsedAt) })}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
