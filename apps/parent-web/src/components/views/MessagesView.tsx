import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { errorMessage, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { clearSent, useErased } from "../../lib/pageActions";
import { latestMessages, latestReads } from "../../lib/pageLogic";
import { fmtDateTime } from "../../lib/format";
import { MessageCircle, Send } from "lucide-react";
import { EmptyState } from "../Ui";
import { ActionError } from "../ActionError";
import { EmojiField } from "../EmojiField";
import { firstGraphemes } from "../../lib/emoji";
import { ic } from "../icons";
import type { Child, Message } from "../../lib/types";
import { EraseBar, RowCheck } from "../EraseBar";
import { useEraseSelection } from "../../lib/historyErase";

/* =============================================================================
   LOT 5 — Messagerie INTERNE parent ↔ enfant (H2/H4). Messagerie propriétaire
   uniquement : jamais d'interception d'apps tierces. Visible des deux côtés.
   Le téléphone relève ses messages toutes les ~15 s (aucun réveil par push).
   ============================================================================= */

/** Le fil montre les messages les plus RÉCENTS, dans cette limite. */
const MESSAGES_MAX = 300;
/** Longueur maximale d'un message. DOIT rester égale à celle de messages.body (0011). */
const MESSAGE_BODY_MAX = 2000;

/** Message reçu en direct : ajouté, ou mis à jour s'il est affiché. */
function withRow(list: Message[], { row, added }: { row: Message; added: boolean }): Message[] {
  const rest = list.filter((m) => m.id !== row.id);
  return added || rest.length < list.length ? latestMessages([...rest, row]) : list;
}

export function MessagesView({ familyId, child }: { familyId: string; child: Child }) {
  const { t } = useI18n();
  const childId = child.id;
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);           // lecture
  const [sendErr, setSendErr] = useState<string | null>(null);   // envoi : gardé jusqu'au prochain
  const [reads] = useState(latestReads);
  const received = useRef<{ row: Message; added: boolean }[]>([]);   // en direct, depuis le début de la lecture
  const childRef = useRef<string>(childId);
  const [announce, setAnnounce] = useState("");
  const loadedRef = useRef(false);
  const sel = useEraseSelection(messages.map((m) => m.id));

  // Fusionne une ligne (INSERT/UPDATE) dans le fil, dédupliquée par id, triée.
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
      // Décroissant : en ordre croissant, la limite gardait les plus ANCIENS.
      .eq("child_id", childId).order("created_at", { ascending: false }).limit(MESSAGES_MAX),
    ({ data, error }) => {
      setErr(error ? errorMessage(error) : null);
      if (error) return false;
      const list = received.current.reduce(withRow, latestMessages((data ?? []) as Message[]));
      setMessages(list);
      loadedRef.current = true;
      // Accusé de lecture des messages DE L'ENFANT encore non lus (sens de l'accusé :
      // le parent n'acquitte que les messages reçus ; seul read_at est modifiable).
      const unread = list.filter((m) => m.sender === "child" && !m.read_at).map((m) => m.id);
      if (unread.length > 0) {
        void supabase.from("messages").update({ read_at: new Date().toISOString() }).in("id", unread).then();
      }
      return true;
    });
  }, [childId, reads]);
  const { erased, onErased, page, kept: thread } = useErased(load);

  useEffect(() => {
    childRef.current = childId; loadedRef.current = false; setAnnounce("");
    void load();
  }, [load, childId]);
  // Nouveau dernier message : le FIL seul défile jusqu'à lui, jamais la page.
  const lastId = messages[messages.length - 1]?.id;
  useLayoutEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [lastId, thread]);

  // Realtime (#6) : voit en direct les réponses de l'enfant et les accusés de
  // lecture, sans recharger. La RLS SELECT s'applique au flux.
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

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBusy(true); setSendErr(null);
    const { data, error } = await supabase.from("messages").insert({
      family_id: familyId, child_id: childId, sender: "parent", body: text,
    }).select();
    setBusy(false);
    if (error) { setSendErr(errorMessage(error)); return; }
    // Une suite a pu être tapée pendant l'envoi : elle reste dans le champ.
    clearSent(field.current, () => setBody((cur) => (cur === body ? "" : cur)));
    (data as Message[] | null)?.forEach((row) => mergeRow(row, true));   // visible même si la relecture échoue
    void load();
  }

  return (
    <div className="card" {...page} style={{ display: "flex", flexDirection: "column", maxWidth: 760 }}>
      <h2>{t("views.messages.title", { name: child.display_name })}</h2>
      <p className="muted small" style={{ marginTop: -8 }}>
        {t("views.messages.intro")}
      </p>

      {(messages.length > 0 || erased) && (
        <EraseBar kind="messages" familyId={familyId} child={child} sel={sel} onErased={onErased} />
      )}

      {/* Seuls les NOUVEAUX messages de l'enfant sont annoncés (pas tout l'historique). */}
      <p className="visually-hidden" aria-live="polite">{announce}</p>
      <div className="scroll thread" ref={thread}>
        {messages.length === 0 && !err && <EmptyState icon={MessageCircle} title={t("views.messages.emptyTitle")}
          hint={t("views.messages.emptyHint")} />}
        {messages.map((m) => {
          const mine = m.sender === "parent";
          return (
            <div key={m.id} className={`bubble-wrap ${mine ? "mine" : "theirs"}`}>
              <div className="bubble">{m.body}</div>
              <div className="bubble-meta">
                <RowCheck sel={sel} id={m.id} label={`${firstGraphemes(m.body, 40)} — ${fmtDateTime(m.created_at)}`} />{" "}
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
      <form onSubmit={send} style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--c-divider)" }}>
        <EmojiField ref={field} aria-label={t("views.messages.placeholder")} placeholder={t("views.messages.placeholder")}
          value={body} max={MESSAGE_BODY_MAX} onText={setBody}>
          <button type="submit" disabled={busy || !body.trim()}><Send {...ic} size={18} className="flip-rtl" />{busy ? t("common.busy") : t("views.messages.send")}</button>
        </EmojiField>
      </form>
    </div>
  );
}
