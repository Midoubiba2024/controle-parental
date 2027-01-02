import { useAlertSubjects } from "../../lib/alertSubjects";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { errorMessage, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { useErased } from "../../lib/pageActions";
import { latestMessages, latestReads } from "../../lib/pageLogic";
import { appLabelOf, dayKey, fmtDateTime, fmtDuration, localDayKey, shiftDay } from "../../lib/format";
import {
  ArrowDown, Check, CheckCheck, FileText, Film, MessageCircle, Mic, Palette, Paperclip,
  Search, Send, Smartphone, Volume2, VolumeX, X,
} from "lucide-react";
import { BubbleMenu, BubbleMenuButton, BubbleQuote, BubbleReactions } from "../messages/BubbleActions";
import { useMessageReactions } from "../../lib/messageReactions";
import { useCitedMessages } from "../../lib/citedMessages";
import {
  ATTACHMENT_ACCEPT, MAX_AUDIO_SEC, fmtFileSize, loadAttachmentsByMessage, preparePendingFiles,
  purgeExpiredAttachments, uploadAttachmentsForMessage,
  type MessageAttachment, type PendingAttachment,
} from "../../lib/attachments";
import { CardHead, EmptyState, useShowMore } from "../Ui";
import { ActionError } from "../ActionError";
import { ChatComposerField } from "../messages/ChatComposerField";
import { useVoiceRecorder } from "../messages/useVoiceRecorder";
import { PeriodPicker, WITH_ALL } from "../PeriodPicker";
import { PERIODS, periodRange, type Period as SharedPeriod, type PeriodChoice } from "../../lib/periods";
import { useStepValue } from "../../lib/navigationSteps";
import {
  CHAT_THEMES, decorateMessages, isChatTheme, matchesChatQuery, type ChatTheme,
} from "../../lib/chatFormat";
import { cutText, firstGraphemes } from "../../lib/emoji";
import { ic, icSm } from "../icons";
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
   LOT 5, Lot A6, Lot B3 & Lot D (P21) — Onglet « Messagerie » :
     1. Conversation interne parent ↔ enfant, agréable et confortable :
        - séparateurs de jour, bulles regroupées par auteur, émojis seuls en grand,
          coches envoyé / lu, 4 thèmes sur les jetons du thème, recherche, son discret
          après premier geste, pastille « nouveaux messages » quand on est remonté,
          Entrée envoie / Maj+Entrée va à la ligne, sélecteur d'émojis, pièces jointes
          (Lot B), bouton « À l'écran, tout de suite » à côté d'« Envoyer », compteurs
          dans « Plus », période « Aujourd'hui » par défaut (modèle partagé) ;
     2. « Applications de messagerie » (SMS, WhatsApp, Telegram, Signal, Messenger…),
        par jour : durée, ouvertures et dernière utilisation — jamais le contenu.
   ============================================================================= */

/** Le fil montre les messages les plus RÉCENTS, dans cette limite. */
const MESSAGES_MAX = 300;
/** Longueur maximale d'un message. DOIT rester égale à celle de messages.body (0011). */
const MESSAGE_BODY_MAX = 2000;
const CHAT_THEME_KEY = "cp.chat.theme";
const CHAT_SOUND_KEY = "cp.chat.sound";

type SendMode = "conversation" | "screen";

/** Vide le champ envoyé puis le signale à la garde-brouillon (comme clearSent, pour textarea). */
function clearSentTextarea(el: HTMLTextAreaElement | null, clear: () => void): void {
  flushSync(clear);
  if (el && el.value === "") el.dispatchEvent(new Event("cp:saisie-enregistree", { bubbles: true }));
}

/** Message reçu en direct : ajouté, ou mis à jour s'il est affiché. */
function withRow(list: Message[], { row, added }: { row: Message; added: boolean }): Message[] {
  const rest = list.filter((m) => m.id !== row.id);
  return added || rest.length < list.length ? latestMessages([...rest, row]) : list;
}

function readStoredTheme(): ChatTheme {
  try {
    const v = window.localStorage.getItem(CHAT_THEME_KEY);
    return isChatTheme(v) ? v : "classic";
  } catch { return "classic"; }
}

function readStoredSound(): boolean {
  try { return window.localStorage.getItem(CHAT_SOUND_KEY) !== "off"; } catch { return true; }
}

/** Son discret synthétisé sur l'appareil (aucun fichier ni réseau), appelé seulement après un geste utilisateur. */
function playDiscreetChime(ctxRef: { current: AudioContext | null }): void {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!ctxRef.current) ctxRef.current = new Ctor();
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  } catch { /* audio non disponible (mode silencieux ou navigateur sans AudioContext) */ }
}

export function MessagesView({ familyId, child, viewerId, obs }: {
  familyId: string; child: Child; viewerId: string; obs?: ObservationData;
}) {
  const { t, fmt } = useI18n();
  const childId = child.id;
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [preparing, setPreparing] = useState(false);
  const voice = useVoiceRecorder(childId, setPendingFiles, setSendErr);
  const audio = pendingFiles.find((p) => p.kind === "audio");
  const preview = useRef<HTMLAudioElement>(null);
  const recordButton = useRef<HTMLButtonElement>(null);
  const wasRecording = useRef(false);
  const [mode, setMode] = useState<SendMode>("conversation");
  useLayoutEffect(() => {
    if (!audio || !preview.current) return;
    const url = URL.createObjectURL(audio.file);
    preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [audio, mode]);
  useLayoutEffect(() => {
    if (wasRecording.current && !voice.active) (preview.current ?? recordButton.current)?.focus();
    wasRecording.current = voice.active;
  }, [voice.active]);
  const [attachmentsByMsg, setAttachmentsByMsg] = useState<Map<string, MessageAttachment[]>>(new Map());
  const fileInput = useRef<HTMLInputElement>(null);
  const [reads] = useState(latestReads);
  const received = useRef<{ row: Message; added: boolean }[]>([]);
  const childRef = useRef<string>(childId);
  const [announce, setAnnounce] = useState("");
  const loadedRef = useRef(false);
  const [selecting, setSelecting] = useState(false);
  // Répondre et réagir (0121). Sur un serveur plus ancien, aucune de ces actions n'apparaît.
  const messageIds = useMemo(() => messages.map((m) => m.id), [messages]);
  const { available: canReact, rows: reactionRows, reload: reloadReactions, react } = useMessageReactions(childId, messageIds);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  // P21 — Période « Aujourd'hui » par défaut (modèle partagé), recherche (retour d'étape), thème et son discret.
  const { watch } = useAlertSubjects();
  const [historyPeriod, setHistoryPeriod] = useStepValue<PeriodChoice>("messages.period", "today", "filter");
  const [searchOpen, setSearchOpen] = useStepValue<boolean>("messages.search", false);
  const [searchQuery, setSearchQuery] = useState("");
  const [chatTheme, setChatTheme] = useState<ChatTheme>(readStoredTheme);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(readStoredSound);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const userGesturedRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const markGesture = () => { userGesturedRef.current = true; };
    window.addEventListener("pointerdown", markGesture, { passive: true });
    window.addEventListener("keydown", markGesture, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", markGesture);
      window.removeEventListener("keydown", markGesture);
    };
  }, []);

  useEffect(() => {
    if (!searchOpen) setSearchQuery("");
  }, [searchOpen]);

  const changeChatTheme = (next: ChatTheme) => {
    setChatTheme(next);
    try { window.localStorage.setItem(CHAT_THEME_KEY, next); } catch { /* stockage indisponible */ }
  };
  const toggleChatSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try { window.localStorage.setItem(CHAT_SOUND_KEY, next ? "on" : "off"); } catch { /* stockage indisponible */ }
      return next;
    });
  };

  const [loaded, setLoaded] = useState(false);
  const markingReadRef = useRef<Set<string>>(new Set());
  const pendingScrollToIdRef = useRef<string | null>(null);
  const today = dayKey(0);
  const yesterday = shiftDay(today, -1);

  const periodMessages = useMemo(() => {
    if (historyPeriod === "all") return messages;
    const { from, to } = periodRange(historyPeriod, today);
    return messages.filter((m) => {
      const d = localDayKey(m.created_at);
      return d >= from && d <= to;
    });
  }, [messages, historyPeriod, today]);

  const olderHiddenCount = historyPeriod === "all" ? 0 : Math.max(0, messages.length - periodMessages.length);

  const visibleMessages = useMemo(() => {
    const q = searchOpen ? searchQuery.trim() : "";
    return q ? periodMessages.filter((m) => matchesChatQuery(m.body, q)) : periodMessages;
  }, [periodMessages, searchOpen, searchQuery]);

  const visibleIds = useMemo(() => new Set(visibleMessages.map((m) => m.id)), [visibleMessages]);
  const hiddenUnread = useMemo(
    () => messages.filter((m) => m.sender === "child" && !m.read_at && !visibleIds.has(m.id)),
    [messages, visibleIds],
  );
  const totalUnread = useMemo(
    () => messages.filter((m) => m.sender === "child" && !m.read_at).length,
    [messages],
  );

  const decorated = useMemo(() => decorateMessages(visibleMessages), [visibleMessages]);
  const dayGroups = useMemo(() => {
    const groups: { day: string; items: typeof decorated }[] = [];
    for (const item of decorated) {
      if (item.daySeparator || groups.length === 0) {
        groups.push({ day: item.daySeparator ?? localDayKey(item.msg.created_at), items: [item] });
      } else {
        groups[groups.length - 1].items.push(item);
      }
    }
    return groups;
  }, [decorated]);
  const sentCount = useMemo(() => visibleMessages.filter((m) => m.sender === "parent").length, [visibleMessages]);
  const receivedCount = visibleMessages.length - sentCount;
  const sel = useEraseSelection(useMemo(() => visibleMessages.map((m) => m.id), [visibleMessages]));

  // Lot A6 / P21 — Composeur unique : « Dans la conversation » ou « À l'écran, tout de suite ».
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

  const { cited, forget: forgetCited } = useCitedMessages(childId, messages);
  const canReply = useMemo(() => messages.some((m) => m.reply_to !== undefined), [messages]);
  const reactionsByMsg = useMemo(() => {
    const map = new Map<string, typeof reactionRows>();
    for (const r of reactionRows) map.set(r.message_id, [...(map.get(r.message_id) ?? []), r]);
    return map;
  }, [reactionRows]);
  const authorName = (m: Message) => (m.sender === "child" ? child.display_name
    : t(m.created_by === viewerId ? "views.messages.reply.you" : "views.messages.reply.parent"));

  const mergeRow = useCallback((row: Message, added: boolean) => {
    received.current.push({ row, added });
    setMessages((cur) => {
      if (added && loadedRef.current && row.sender === "child" && !cur.some((m) => m.id === row.id)) {
        setAnnounce(t("views.messages.newFromChild", { name: child.display_name, body: row.body }));
        if (userGesturedRef.current && soundEnabledRef.current) playDiscreetChime(audioCtxRef);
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
      forgetCited();
      reloadReactions();
      loadedRef.current = true;
      setLoaded(true);
      void loadAttachmentsByMessage(childId).then((m) => {
        if (childRef.current === childId) setAttachmentsByMsg(m);
      });
      return true;
    });
  }, [childId, reads, reloadReactions, forgetCited]);
  const { erased, onErased: onMessagesErased, page, kept: thread } = useErased(load);
  const onErased = useCallback(() => {
    onMessagesErased();
    void purgeExpiredAttachments(familyId, childId);
  }, [onMessagesErased, familyId, childId]);

  useEffect(() => {
    childRef.current = childId; loadedRef.current = false; setLoaded(false); setAnnounce("");
    markingReadRef.current.clear();
    pendingScrollToIdRef.current = null;
    setReplyTo(null); setMenuFor(null); setFlashId(null);
    setPendingFiles((prev) => { prev.forEach((p) => { if (p.previewUrl) URL.revokeObjectURL(p.previewUrl); }); return []; });
    void load();
    void purgeExpiredAttachments(familyId, childId);
  }, [load, childId, familyId]);

  // D04 — Ne marquer lus que les messages de l'enfant réellement affichés (chargement, direct, filtre levé).
  useEffect(() => {
    if (!loaded) return;
    if (document.visibilityState !== "visible") {
      const wake = () => { if (document.visibilityState === "visible") void load(); };
      document.addEventListener("visibilitychange", wake);
      return () => document.removeEventListener("visibilitychange", wake);
    }
    const toMark = visibleMessages
      .filter((m) => m.sender === "child" && !m.read_at && !markingReadRef.current.has(m.id))
      .map((m) => m.id);
    if (toMark.length === 0) return;
    for (const id of toMark) markingReadRef.current.add(id);
    const readAt = new Date().toISOString();
    const forChild = childId;
    void supabase.from("messages").update({ read_at: readAt }).in("id", toMark).then(({ error }) => {
      if (childRef.current !== forChild) return;
      if (error) {
        for (const id of toMark) markingReadRef.current.delete(id);
        return;
      }
      const marked = new Set(toMark);
      setMessages((cur) => cur.map((m) => (marked.has(m.id) && !m.read_at ? { ...m, read_at: readAt } : m)));
    });
  }, [loaded, childId, visibleMessages, load]);

  // Défilement automatique vers le dernier message + pastille « nouveaux messages » si le parent est remonté.
  const atBottomRef = useRef(true);
  const justSentRef = useRef(false);
  const prevScrollScopeRef = useRef<string>("");
  const prevLastIdRef = useRef<string | undefined>(undefined);
  const prevCountRef = useRef(0);
  const [newBelow, setNewBelow] = useState(0);

  const lastVisibleId = visibleMessages[visibleMessages.length - 1]?.id;
  const scrollScope = `${childId}|${historyPeriod}`;

  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    const targetId = pendingScrollToIdRef.current;
    if (targetId && visibleIds.has(targetId)) {
      pendingScrollToIdRef.current = null;
      prevScrollScopeRef.current = scrollScope;
      prevLastIdRef.current = lastVisibleId;
      prevCountRef.current = visibleMessages.length;
      if (scrollToMessage(targetId)) {
        setNewBelow(0);
        return;
      }
    }
    const scopeChanged = prevScrollScopeRef.current !== scrollScope;
    const firstItems = prevLastIdRef.current === undefined && visibleMessages.length > 0;
    if (scopeChanged || firstItems) {
      prevScrollScopeRef.current = scrollScope;
      prevLastIdRef.current = lastVisibleId;
      prevCountRef.current = visibleMessages.length;
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
      setNewBelow(0);
      return;
    }
    const appended = lastVisibleId !== prevLastIdRef.current && visibleMessages.length > prevCountRef.current;
    if (appended) {
      if (justSentRef.current || atBottomRef.current) {
        el.scrollTop = el.scrollHeight;
        justSentRef.current = false;
        atBottomRef.current = true;
        setNewBelow(0);
      } else {
        setNewBelow((n) => n + Math.max(1, visibleMessages.length - prevCountRef.current));
      }
    }
    prevLastIdRef.current = lastVisibleId;
    prevCountRef.current = visibleMessages.length;
  }, [lastVisibleId, visibleMessages.length, visibleIds, scrollScope, thread]);

  const onThreadScroll = () => {
    const el = thread.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
    atBottomRef.current = nearBottom;
    if (nearBottom && newBelow > 0) setNewBelow(0);
  };

  const scrollToMessage = (id: string) => {
    const el = thread.current;
    const node = el?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!el || !node) return false;
    const top = node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 48;
    el.scrollTop = Math.max(0, top);
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
    return true;
  };

  // Citation touchée : au message cité, même s'il faut élargir la période ou quitter la recherche.
  const jumpTo = (id: string) => {
    setFlashId(id);
    if (visibleIds.has(id)) { scrollToMessage(id); return; }
    pendingScrollToIdRef.current = id;
    setHistoryPeriod("all");
    if (searchOpen) { setSearchQuery(""); setSearchOpen(false); }
  };

  useEffect(() => {
    if (!flashId || !visibleIds.has(flashId)) return;
    thread.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(flashId)}"]`)?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setFlashId(null), 2500);
    return () => window.clearTimeout(timer);
  }, [flashId, visibleIds, thread]);

  // Un message effacé entre-temps n'est plus proposé à la réponse.
  useEffect(() => {
    if (replyTo && loaded && !messages.some((m) => m.id === replyTo.id)) setReplyTo(null);
  }, [messages, loaded, replyTo]);

  const focusTrigger = (id: string) =>
    document.querySelector<HTMLElement>(`[data-menu-for="${CSS.escape(`bubble-menu-${id}`)}"]`)?.focus({ preventScroll: true });
  const closeMenu = (back: boolean) => {
    if (back && menuFor) focusTrigger(menuFor);
    setMenuFor(null);
  };

  const startReply = (m: Message) => {
    setMenuFor(null);
    setReplyTo(m);
    setMode("conversation");
    field.current?.focus();
  };

  const sendReaction = async (id: string, emoji: string | null) => {
    focusTrigger(id);
    setMenuFor(null);
    setSendErr(null);
    const error = await react(id, emoji);
    if (error && childRef.current === childId) setSendErr(errorMessage(error));
  };

  const scrollToBottom = () => {
    const el = thread.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setNewBelow(0);
  };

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
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!picked.length || preparing || voice.active || busy) return;
    setSendErr(null);
    setPreparing(true);
    try {
      const { items, error } = await preparePendingFiles(picked, pendingFiles);
      setPendingFiles(items);
      if (error) setSendErr(error);
    } finally { setPreparing(false); }
  }

  function removePending(key: string) {
    setPendingFiles((prev) => {
      const targetItem = prev.find((p) => p.key === key);
      if (targetItem?.previewUrl) URL.revokeObjectURL(targetItem.previewUrl);
      return prev.filter((p) => p.key !== key);
    });
  }

  async function submitMessage() {
    if (busy || screenFlight || voice.active || preparing) return;
    const text = body.trim();
    if (!text && (mode === "screen" || pendingFiles.length === 0)) return;

    if (mode === "screen") {
      if (!target || !screenPayload || sameWaits) return;
      const accepted = await cmd.send("message", target, "message", {
        payload: screenPayload,
        refusal: (error) => t("views.rules.instantControl.messageNotSent", { error }),
      });
      if (!accepted) return;
      clearSentTextarea(field.current, () => setBody((cur) => (cur === body ? "" : cur)));
      return;
    }

    setBusy(true); setSendErr(null);
    justSentRef.current = true;
    const caption = text || t("views.messages.attachments.defaultCaption");
    const answered = replyTo;
    const { data, error } = await supabase.from("messages").insert({
      family_id: familyId, child_id: childId, sender: "parent", body: caption,
      ...(answered ? { reply_to: answered.id } : {}),
    }).select();
    if (error) {
      setBusy(false); justSentRef.current = false;
      if (error.message === "invalid_reply_to") {
        setReplyTo(null);
        setSendErr(t("views.messages.reply.goneOnSend"));
        void load();
      } else setSendErr(errorMessage(error));
      return;
    }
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
    setReplyTo((cur) => (cur === answered ? null : cur));
    clearSentTextarea(field.current, () => setBody((cur) => (cur === body ? "" : cur)));
    (data as Message[] | null)?.forEach((row) => mergeRow(row, true));
    void load();
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    void submitMessage();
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

  const daySepLabel = (d: string) => (
    d === today ? t("views.alerts.dayToday")
      : d === yesterday ? t("views.alerts.dayYesterday")
        : fmt.dayFull(d)
  );

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="card stack-card conversation chat-shell" data-chat-theme={chatTheme} {...page}>
        {(messages.length > 0 || erased) ? (
          <EraseBar compact kind="messages" familyId={familyId} child={child} sel={sel} onErased={onErased}
            filtered={historyPeriod !== "all" || (searchOpen && searchQuery.trim() !== "")} selecting={selecting} onSelectingChange={setSelecting}
            extraMenuItems={() => (
              <div className="chat-menu-stats" data-testid="chat-menu-stats">
                {t("views.messages.historyStats", { total: visibleMessages.length, sent: sentCount, received: receivedCount })}
                {totalUnread > 0 && ` · ${t("views.messages.historyStatsUnread", { count: totalUnread })}`}
              </div>
            )}
            heading={
              <CardHead icon={MessageCircle} tone="plum"
                title={t("views.messages.title", { name: child.display_name })} sub={t("views.messages.intro")} />
            } />
        ) : (
          <CardHead icon={MessageCircle} tone="plum"
            title={t("views.messages.title", { name: child.display_name })} sub={t("views.messages.intro")} />
        )}

        <div className="chat-toolbar">
          {(messages.length > 0 || erased) && (
            <PeriodPicker value={historyPeriod} options={WITH_ALL} onChange={setHistoryPeriod}
              label={t("views.messages.historyPeriodLabel")} />
          )}
          <div className="chat-tools-right">
            <button type="button" className={`ghost chat-tool-btn${searchOpen ? " on" : ""}`}
              data-testid="chat-search-toggle" data-help="chat_search"
              aria-expanded={searchOpen} aria-controls={searchOpen ? "chat-search-bar" : undefined}
              onClick={() => setSearchOpen(!searchOpen)}>
              <Search {...ic} size={17} />
              <span>{t("views.messages.searchButton")}</span>
            </button>
            <button type="button" className={`ghost chat-tool-btn${soundEnabled ? " on" : ""}`}
              data-testid="chat-sound-toggle" data-help="chat_sound"
              aria-pressed={soundEnabled}
              aria-label={t(soundEnabled ? "views.messages.soundOn" : "views.messages.soundOff")}
              title={t(soundEnabled ? "views.messages.soundOn" : "views.messages.soundOff")}
              onClick={toggleChatSound}>
              {soundEnabled ? <Volume2 {...ic} size={17} /> : <VolumeX {...ic} size={17} />}
              <span className="chat-tool-label">{t(soundEnabled ? "views.messages.soundShortOn" : "views.messages.soundShortOff")}</span>
            </button>
            <div className="chat-themes" role="group" data-testid="chat-theme-picker"
              aria-label={t("views.messages.themes.label")}>
              <Palette {...icSm} size={15} className="chat-themes-ic" aria-hidden="true" />
              {CHAT_THEMES.map((theme) => (
                <button key={theme} type="button"
                  className={`chat-theme-chip theme-${theme}${chatTheme === theme ? " on" : ""}`}
                  data-help="chat_theme" aria-pressed={chatTheme === theme}
                  onClick={() => changeChatTheme(theme)}>
                  {t(`views.messages.themes.${theme}`)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {searchOpen && (
          <div id="chat-search-bar" className="chat-search-bar">
            <Search {...icSm} size={16} aria-hidden="true" />
            <input type="search" autoFocus value={searchQuery}
              aria-label={t("views.messages.searchLabel")}
              placeholder={t("views.messages.searchPlaceholder")}
              onChange={(e) => setSearchQuery(e.target.value)} />
            {searchQuery.trim() && (
              <span className="muted small" role="status">
                {t("views.messages.searchResults", { count: visibleMessages.length })}
              </span>
            )}
            <button type="button" className="icon-btn sm" data-help="close"
              aria-label={t("views.messages.searchClose")}
              onClick={() => { setSearchQuery(""); setSearchOpen(false); }}>
              <X {...ic} size={16} />
            </button>
          </div>
        )}

        <p className="visually-hidden" aria-live="polite">{announce}</p>
        <div className="thread-shell">
          <div className="scroll thread chat-thread" ref={thread} onScroll={onThreadScroll}>
            {hiddenUnread.length > 0 && (
              <div className="chat-unread-banner" data-testid="chat-unread-banner" role="status">
                <span>{t("views.messages.hiddenUnread", { count: hiddenUnread.length })}</span>
                <button type="button" className="soft chat-unread-btn" data-help="chat_show_unread"
                  onClick={() => {
                    pendingScrollToIdRef.current = hiddenUnread[0].id;
                    setHistoryPeriod("all");
                    if (searchOpen) { setSearchQuery(""); setSearchOpen(false); }
                  }}>
                  {t("views.messages.showHiddenUnread")}
                </button>
              </div>
            )}
            {olderHiddenCount > 0 && (
              <div className="chat-older-wrap">
                <button type="button" className="ghost chat-older-btn" data-testid="chat-show-older" data-help="period"
                  onClick={() => setHistoryPeriod("all")}>
                  {t("views.messages.showOlder", { count: olderHiddenCount })}
                </button>
              </div>
            )}

            {messages.length === 0 && !err && <EmptyState icon={MessageCircle} title={t("views.messages.emptyTitle")}
              hint={t("views.messages.emptyHint")} />}
            {messages.length > 0 && visibleMessages.length === 0 && !err && (
              <EmptyState icon={MessageCircle}
                title={searchOpen && searchQuery.trim() ? t("views.messages.searchEmpty") : t("views.messages.emptyPeriod")} />
            )}

            {dayGroups.map((group) => (
              <div key={group.day} className="chat-day-group">
                <div className="chat-day-sep" role="separator">
                  <span>{daySepLabel(group.day)}</span>
                </div>
                {group.items.map(({ msg: m, groupedWithPrev, groupedWithNext, emojiOnly }, idx) => {
                  const mine = m.sender === "parent";
                  const atts = attachmentsByMsg.get(m.id) ?? [];
                  const citedId = m.reply_to ?? null;
                  const quoted = citedId ? cited(citedId) : undefined;
                  const bigEmoji = emojiOnly && atts.length === 0 && !citedId;
                  const reactions = reactionsByMsg.get(m.id) ?? [];
                  const myReaction = reactions.find((r) => r.user_id === viewerId)?.emoji ?? null;
                  const menuId = `bubble-menu-${m.id}`;
                  const nextMsg = group.items[idx + 1]?.msg;
                  const receiptDiffers = mine && groupedWithNext && Boolean(m.read_at) !== Boolean(nextMsg?.read_at);
                  return (
                    <div key={m.id} ref={loaded && !mine && childId === m.child_id ? watch({ kind: "message", child: m.child_id, id: m.id, at: m.created_at }) : undefined} data-msg-id={m.id} tabIndex={-1} className={`bubble-wrap ${mine ? "mine" : "theirs"}${groupedWithPrev ? " is-grouped-prev" : ""}${groupedWithNext ? " is-grouped-next" : ""}${flashId === m.id ? " is-cited-target" : ""}`}>
                      <div className="bubble-row">
                        <div className={`bubble${bigEmoji ? " is-emoji-only" : ""}`}>
                          {citedId && quoted !== undefined && (
                            <BubbleQuote author={quoted ? authorName(quoted) : null}
                              text={quoted ? firstGraphemes(quoted.body, 120) : null}
                              onJump={quoted && messages.some((x) => x.id === quoted.id) ? () => jumpTo(quoted.id) : null} />
                          )}
                          {m.body}
                          {atts.length > 0 && <MessageAttachmentsList items={atts} />}
                        </div>
                        {(canReact || canReply) && (
                          <BubbleMenuButton menuId={menuId} open={menuFor === m.id}
                            label={t("views.messages.actions.open", { text: firstGraphemes(m.body, 40) })}
                            onToggle={() => setMenuFor((cur) => (cur === m.id ? null : m.id))} />
                        )}
                      </div>
                      {canReact && (
                        <BubbleReactions reactions={reactions} viewerId={viewerId} childName={child.display_name}
                          onRemove={() => void sendReaction(m.id, null)} />
                      )}
                      {(!groupedWithNext || selecting || m.source_command_id || receiptDiffers) && (
                        <div className="bubble-meta">
                          {selecting && (
                            <RowCheck sel={sel} id={m.id} label={`${firstGraphemes(m.body, 40)} — ${fmtDateTime(m.created_at)}`} />
                          )}
                          {m.source_command_id && (
                            <span className="badge" style={{ marginInlineEnd: 6 }}>{t("views.messages.screenMirrorBadge")}</span>
                          )}
                          <span>{fmt.time(m.created_at)}</span>
                          {mine && (
                            m.read_at ? (
                              <span className="chat-receipt is-read" data-receipt="read"
                                title={t("views.messages.receiptRead")} aria-label={t("views.messages.receiptRead")}>
                                <CheckCheck {...icSm} size={15} />
                              </span>
                            ) : (
                              <span className="chat-receipt" data-receipt="sent"
                                title={t("views.messages.receiptSent")} aria-label={t("views.messages.receiptSent")}>
                                <Check {...icSm} size={15} />
                              </span>
                            )
                          )}
                        </div>
                      )}
                      {menuFor === m.id && (
                        <BubbleMenu id={menuId} mine={myReaction} onClose={closeMenu}
                          onReact={canReact ? (emoji) => void sendReaction(m.id, emoji) : null}
                          onReply={canReply ? () => startReply(m) : null} />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {newBelow > 0 && (
            <button type="button" className="chat-new-pill" data-testid="chat-new-pill" data-help="chat_scroll_bottom"
              onClick={scrollToBottom}>
              <ArrowDown {...ic} size={16} />
              <span>{t("views.messages.newMessagesPill", { count: newBelow })}</span>
            </button>
          )}
        </div>

        {err && <p className="msg error">{err}</p>}
        <ActionError text={sendErr} />

        {/* Lot A6 / Lot B / P21 : composeur confortable (Entrée envoie, Maj+Entrée va à la ligne, émojis, pièces jointes, bouton mode à côté d'Envoyer). */}
        <form onSubmit={send} className="unified-composer">
          {mode === "screen" && (
            <div className="composer-screen-opts" data-testid="composer-screen-options">
              <p className="small" style={{ margin: 0, fontWeight: 600 }}>{t("views.messages.modeScreenActive")}</p>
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

          {mode === "conversation" && voice.active && (
            <div className="composer-voice is-recording">
              <strong role="status">
                <Mic {...ic} size={19} aria-hidden="true" />
                {t(voice.phase === "waiting" ? "views.messages.voice.waiting" : "views.messages.voice.active")}
              </strong>
              {voice.phase !== "waiting" && <>
                <span role="timer">{t("views.messages.voice.time", { seconds: voice.seconds, max: MAX_AUDIO_SEC })}</span>
                <button type="button" data-help="chat_finish" autoFocus disabled={voice.phase === "finishing"}
                  onClick={voice.finish}>{t("views.messages.voice.finish")}</button>
              </>}
              <button type="button" className="ghost" data-help="chat_discard" autoFocus={voice.phase === "waiting"}
                onClick={voice.cancel}>{t("views.messages.voice.cancel")}</button>
            </div>
          )}
          {mode === "conversation" && !voice.active && !audio && (
            <div className="composer-attach-row">
              <input ref={fileInput} type="file" multiple accept={ATTACHMENT_ACCEPT}
                disabled={busy || preparing} tabIndex={-1}
                className="visually-hidden" aria-label={t("views.messages.attachments.pickAria")}
                onChange={(e) => void onPickFiles(e)} />
              <button type="button" className="ghost composer-attach-btn" data-help="chat_attach"
                disabled={busy || preparing}
                onClick={() => fileInput.current?.click()}>
                <Paperclip {...ic} size={17} />
                <span>{t("views.messages.attachments.button")}</span>
              </button>
              <button ref={recordButton} type="button" className="soft composer-attach-btn" data-help="chat_record"
                disabled={busy || preparing || pendingFiles.length > 0} onClick={() => void voice.start()}>
                <Mic {...ic} size={17} aria-hidden="true" />
                {t("views.messages.voice.start")}
              </button>
              <span className="muted small">{t("views.messages.attachments.limitsHint")}</span>
            </div>
          )}

          {mode === "conversation" && audio && (
            <div className="composer-voice" data-testid="pending-attachments">
              <strong role="status">{t("views.messages.voice.ready", { seconds: audio.durationSec ?? 0 })}</strong>
              {!audio.recordedHere && <span className="composer-pending-name">{audio.fileName}</span>}
              <audio ref={preview} controls aria-label={t("views.messages.voice.listen")} />
              {audio.recordedHere && (
                <button type="button" className="soft" data-help="chat_restart" disabled={busy}
                  onClick={() => { removePending(audio.key); void voice.start(); }}>
                  {t("views.messages.voice.restart")}
                </button>
              )}
              <button type="button" className="ghost" data-help="chat_discard" disabled={busy}
                onClick={() => { removePending(audio.key); requestAnimationFrame(() => recordButton.current?.focus()); }}>
                {t("views.messages.voice.remove")}
              </button>
            </div>
          )}
          {mode === "conversation" && !audio && pendingFiles.length > 0 && (
            <ul className="composer-pending-list" data-testid="pending-attachments">
              {pendingFiles.map((p) => (
                <li key={p.key} className="composer-pending-item">
                  {p.previewUrl ? (
                    <img src={p.previewUrl} alt={p.fileName} className="composer-pending-thumb" />
                  ) : (
                    <span className="composer-pending-ic" aria-hidden="true">
                      {p.kind === "video" ? <Film {...ic} size={18} /> : <FileText {...ic} size={18} />}
                    </span>
                  )}
                  <span className="composer-pending-meta">
                    <span className="composer-pending-name">{p.fileName}</span>
                    <span className="muted small">
                      {fmtFileSize(p.sizeBytes)}
                      {p.durationSec != null ? ` · ${p.durationSec} s` : ""}
                    </span>
                  </span>
                  <button type="button" className="icon-btn sm" disabled={busy || preparing} aria-label={t("views.messages.attachments.remove", { name: p.fileName })}
                    onClick={() => removePending(p.key)}>
                    <X {...ic} size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {mode === "conversation" && replyTo && (
            <div className="composer-reply" data-testid="composer-reply">
              <span className="composer-reply-text" role="status">
                <strong>{replyTo.sender === "parent" && replyTo.created_by === viewerId
                  ? t("views.messages.reply.toMine") : t("views.messages.reply.to", { name: authorName(replyTo) })}</strong>
                <span className="bubble-quote-text">{firstGraphemes(replyTo.body, 120)}</span>
              </span>
              <button type="button" className="icon-btn sm" data-help="chat_cancel_reply" disabled={busy}
                aria-label={t("views.messages.reply.cancel")}
                onClick={() => { setReplyTo(null); field.current?.focus(); }}>
                <X {...ic} size={16} />
              </button>
            </div>
          )}

          <ChatComposerField ref={field} aria-label={t("views.messages.placeholder")} placeholder={t("views.messages.placeholder")}
            value={body} max={mode === "screen" ? MESSAGE_MAX : MESSAGE_BODY_MAX}
            onText={setBody} onSubmitKey={() => void submitMessage()}>
            <div className="chat-composer-actions">
              <button type="button"
                className={`composer-mode-btn${mode === "screen" ? " on" : " ghost"}`}
                data-testid="composer-mode-toggle" data-help="message_mode" disabled={voice.active || preparing}
                aria-pressed={mode === "screen"}
                aria-label={t("views.messages.modeScreen")}
                title={t(mode === "screen" ? "views.messages.modeScreen" : "views.messages.modeConversation")}
                onClick={() => setMode((m) => (m === "screen" ? "conversation" : "screen"))}>
                <Smartphone {...ic} size={18} />
                <span className="composer-mode-label">{t("views.messages.modeScreenShort")}</span>
              </button>
              <button type="submit" className="composer-send-btn"
                aria-label={t("views.messages.send")}
                disabled={voice.active || preparing || (!body.trim() && (mode === "screen" || pendingFiles.length === 0)) || (mode === "screen" && (target == null || sameWaits))}
                aria-busy={busy || screenFlight != null}>
                <Send {...ic} size={18} className="flip-rtl" />
                <span className="send-label">{busy || screenFlight ? t("common.busy") : t("views.messages.send")}</span>
              </button>
            </div>
          </ChatComposerField>
          <p className="muted small chat-compose-hint">{t("views.messages.composeHint")}</p>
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
  const [period, setPeriod] = useStepValue<SharedPeriod>("messages.appsPeriod", "today", "filter");
  const { from, to } = useMemo(() => periodRange(period, obs.anchorDay), [obs.anchorDay, period]);
  const days = useMemo(() => messagingDays(obs.usage, from, to), [obs.usage, from, to]);
  const [picked, setPicked] = useStepValue<string | null>("messages.appsDay", null);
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

  return (
    <section className="card stack-card" data-testid="messaging-apps-card" aria-labelledby="messaging-apps-title">
      <CardHead id="messaging-apps-title" icon={Smartphone} tone="sand"
        title={t("views.messages.appsCard.title")}
        sub={t("views.messages.appsCard.sub")} />

      <PeriodPicker value={period} options={PERIODS} onChange={(next) => { setPeriod(next); }}
        label={t("views.messages.appsCard.periodLabel")} />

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
                  aria-pressed={on} onClick={() => setPicked(picked === d.day ? null : d.day)}>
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
