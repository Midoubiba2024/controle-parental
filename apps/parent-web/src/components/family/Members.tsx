import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, LogOut, Mail, MessageCircle, ShieldCheck, ShieldOff, UserPlus, UserRound, Users } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  acceptInvitation, createInvitation, inviteMailStatus, listInvitations, listMembers, removeMember, revokeInvitation,
  setMemberRole, setMyName, type InviteResult,
} from "../../lib/family";
import {
  canResendMail, MAIL_ANSWER_TIMEOUT_MS, MAIL_POLL_DELAYS_MS, mailPollDelay, mailViewAfterCreate, mailViewAfterStatus,
  type InviteMailView,
} from "../../lib/inviteMail";
import { appBaseUrl, formatCode, inviteUrl, isCode, normalizeCode } from "../../lib/accountLogic";
import { clearPendingInvite, pendingInvite } from "../../lib/inviteLink";
import { roleLabel } from "../../lib/labels";
import type { FamilyInvitation, FamilyMember } from "../../lib/types";
import { CardHead } from "../Ui";
import { ConfirmBox } from "../ConfirmBox";
import { useFocusOnMount, useReturnFocus } from "../../lib/focus";
import { inputSaved } from "../../lib/inputGuard";
import { useReloadHold } from "../../lib/reloadHold";
import { ic } from "../icons";
import { useExpired } from "./useExpired";

/* =============================================================================
   LOT 15 — Adultes de la famille (fonction J3) : liste et rôles, invitation par
   code à usage unique lié à l'adresse e-mail, retrait, départ volontaire.
   Toutes les règles (propriétaire seulement, jamais le dernier propriétaire,
   jamais un compte d'appareil) sont appliquées par le serveur (0046).
   ============================================================================= */
const ADULT_ROLES = ["owner", "parent", "guardian"] as const;

export function MembersCard({ familyId, onMembers, onLeft }: {
  familyId: string;
  onMembers?: (members: FamilyMember[]) => void;
  /** L'utilisateur a quitté la famille : la console doit recharger ses familles. */
  onLeft?: () => void;
}) {
  const { t } = useI18n();
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [invitations, setInvitations] = useState<FamilyInvitation[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [m, inv] = await Promise.all([listMembers(familyId), listInvitations(familyId)]);
    if (m.error) setErr(m.error); else { setMembers(m.data ?? []); onMembers?.(m.data ?? []); setErr(null); }
    setInvitations(inv);
  }, [familyId, onMembers]);
  useEffect(() => { void refresh(); }, [refresh]);

  const me = members.find((m) => m.is_self) ?? null;
  const isOwner = me?.role === "owner";
  const nameOf = (m: FamilyMember) => m.display_name || m.email || roleLabel(m.role);

  async function remove(m: FamilyMember) {
    setBusy(true);
    const error = await removeMember(familyId, m.user_id);
    setBusy(false);
    if (error) { setErr(error); return; }
    setConfirming(null);
    if (m.is_self) onLeft?.(); else void refresh();
  }

  return (
    <section className="card stack" style={{ gap: 16 }} aria-labelledby="fam-members" data-testid="members-card">
      <CardHead id="fam-members" icon={Users} title={t("views.family.members.title")} sub={t("views.family.members.sub")}
        action={isOwner ? (
          <button type="button" className={inviteOpen ? "ghost" : "primary"} data-testid="open-invite"
            aria-expanded={inviteOpen} onClick={() => setInviteOpen((v) => !v)}>
            {inviteOpen ? t("views.family.invite.closeButton") : t("views.family.invite.openButton")}
          </button>
        ) : undefined} />
      <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 10 }}>
        {members.map((m) => (
          <MemberRow key={m.user_id} familyId={familyId} m={m} name={nameOf(m)} isOwner={isOwner} busy={busy}
            canRemove={m.is_self ? members.length > 1 : isOwner}
            confirming={confirming === m.user_id}
            onConfirm={(open) => { setConfirming(open ? m.user_id : null); setErr(null); }}
            onRemove={() => void remove(m)} onChanged={refresh} />
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>
        {t("views.family.members.roleHelp")}{!isOwner && me ? ` ${t("views.family.members.ownerOnly")}` : ""}
      </p>
      {err && <p className="msg error" role="alert">{err}</p>}
      {isOwner && <InviteForm familyId={familyId} invitations={invitations} formOpen={inviteOpen} onChanged={refresh} />}
      {me && (
        <details className="family-sub-drawer">
          <summary>{t("views.family.drawers.myNameToggle")}</summary>
          <div style={{ marginTop: 10 }}>
            <MyName familyId={familyId} current={me.display_name ?? ""} onSaved={refresh} />
          </div>
        </details>
      )}
    </section>
  );
}

/** Un adulte : identité, rôle (propriétaire : liste + bouton « Changer le rôle »), retrait. */
function MemberRow({ familyId, m, name, isOwner, busy, canRemove, confirming, onConfirm, onRemove, onChanged }: {
  familyId: string; m: FamilyMember; name: string; isOwner: boolean; busy: boolean; canRemove: boolean; confirming: boolean;
  onConfirm: (open: boolean) => void; onRemove: () => void; onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  // Le rôle n'est appliqué qu'au bouton : parcourir la liste au clavier ne doit
  // pas changer le rôle à chaque flèche.
  const [role, setRole] = useState<string>(m.role);
  useEffect(() => { setRole(m.role); }, [m.role]);
  // LOT 35 — la liste reste utilisable pendant l'enregistrement (gelée, elle perdait le
  // focus) ; refusé, elle revient au rôle réel et le motif reste affiché à côté.
  const [saving, setSaving] = useState(false);
  const [roleErr, setRoleErr] = useState<string | null>(null);
  const roleList = useRef<HTMLSelectElement | null>(null);
  const opener = useReturnFocus<HTMLButtonElement>(confirming);
  const roleId = `role-${m.user_id}`;

  async function applyRole() {
    setSaving(true); setRoleErr(null);
    roleList.current?.focus();                 // le bouton cliqué disparaît
    const error = await setMemberRole(familyId, m.user_id, role);
    if (error) { setRole(m.role); setRoleErr(error); } else inputSaved(roleList.current);
    await onChanged();
    setSaving(false);
  }

  return (
    <li className="stack" style={{ gap: 6 }}>
      {/* Passe à la ligne dans une colonne étroite : identité d'abord, actions dessous. */}
      <div className="device-item" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <span className="ic"><UserRound {...ic} /></span>
        <span style={{ flex: "1 1 160px", minWidth: 0 }}>
          <span style={{ fontWeight: 600, overflowWrap: "anywhere", unicodeBidi: "isolate" }}>
            {name}{m.is_self && <span className="muted"> {t("views.family.members.youSuffix")}</span>}
          </span>
          {m.display_name && m.email && <span className="small muted" style={{ display: "block", overflowWrap: "anywhere" }}>{m.email}</span>}
          <span className="small muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {m.mfa_enabled ? <ShieldCheck {...ic} size={14} /> : <ShieldOff {...ic} size={14} />}
            {m.mfa_enabled ? t("views.family.members.mfaOn") : t("views.family.members.mfaOff")}
          </span>
        </span>
        <span className="row" style={{ gap: 8, flex: "1 1 100%", justifyContent: "flex-end", flexWrap: "wrap" }}>
          {isOwner ? (
            <>
              <select id={roleId} ref={roleList} aria-label={t("views.family.members.roleLabel", { name })} value={role} aria-busy={saving}
                onChange={(e) => { setRole(e.target.value); setRoleErr(null); }}>
                {ADULT_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
              {role !== m.role && !saving && (
                <button type="button" disabled={busy} onClick={() => void applyRole()}
                  aria-label={t("views.family.members.applyRoleLabel", { name, role: roleLabel(role) })}>
                  {t("views.family.members.applyRole")}
                </button>
              )}
            </>
          ) : <span className="badge sand">{roleLabel(m.role)}</span>}
          {canRemove && (
            <button type="button" className="ghost" ref={opener} aria-expanded={confirming}
              aria-label={m.is_self ? undefined : t("views.family.members.removeLabel", { name })}
              onClick={() => onConfirm(!confirming)}>
              {m.is_self ? <><LogOut {...ic} size={16} className="flip-rtl" />{t("views.family.members.leave")}</> : t("views.family.members.remove")}
            </button>
          )}
        </span>
      </div>
      {roleErr && <p className="msg error" role="alert">{roleErr}</p>}
      {confirming && (
        <ConfirmBox question={m.is_self ? t("views.family.members.leaveConfirm") : t("views.family.members.removeConfirm", { name })}
          actions={<>
            <button type="button" className="btn-danger solid" disabled={busy} onClick={onRemove}>
              {busy ? t("common.busy") : m.is_self ? t("views.family.members.leaveButton") : t("views.family.members.removeButton")}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => onConfirm(false)}>{t("views.family.members.cancel")}</button>
          </>} />
      )}
    </li>
  );
}

function MyName({ familyId, current, onSaved }: { familyId: string; current: string; onSaved: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(current);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(current); }, [current]);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    const error = await setMyName(familyId, name);
    setBusy(false);
    setMsg(error ? { text: error, error: true } : { text: t("views.family.members.nameSaved"), error: false });
    if (error) return;
    inputSaved(form);
    onSaved();
  }
  return (
    <form onSubmit={save} className="panel stack" style={{ gap: 10 }}>
      <div className="fld">
        <label htmlFor="member-name">{t("views.family.members.nameLabel")}</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="member-name" value={name} readOnly={busy} maxLength={60} placeholder={t("views.family.members.namePlaceholder")}
            aria-describedby="member-name-hint" autoComplete="off" style={{ flex: "1 1 200px" }}
            onChange={(e) => { setName(e.target.value); setMsg(null); }} />
          <button type="submit" className="ghost" disabled={busy || name.trim() === current}>{busy ? t("common.busy") : t("views.family.members.nameSave")}</button>
        </div>
        <p id="member-name-hint" className="card-sub" style={{ margin: 0, fontWeight: 400 }}>{t("views.family.members.nameHint")}</p>
      </div>
      {msg && <p className={`msg${msg.error ? " error" : ""}`} role={msg.error ? "alert" : "status"}>{msg.text}</p>}
    </form>
  );
}

function InviteForm({ familyId, invitations, formOpen, onChanged }: {
  familyId: string; invitations: FamilyInvitation[]; formOpen: boolean; onChanged: () => void;
}) {
  const { t } = useI18n();
  const when = useExpiryLabel();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"parent" | "guardian">("parent");
  /** Adresse dont l'invitation est en cours de création (null : aucune). */
  const [inviting, setInviting] = useState<string | null>(null);
  const busy = inviting !== null;
  // LOT 35 : aucune mise à jour de la console entre la création d'un code et son affichage
  // (InviteTicket prend le relais).
  useReloadHold(busy);
  const [err, setErr] = useState<string | null>(null);
  // Codes créés ici, affichés UNE seule fois : chacun reste à l'écran jusqu'à « J'ai noté le
  // code » ou l'annulation de l'invitation, même si une autre est créée entre-temps.
  const [tickets, setTickets] = useState<InviteResult[]>([]);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  /** Une création à la fois (les boutons restent actifs : un second appui est ignoré). */
  const creating = useRef(false);
  /** Crée l'invitation d'une adresse, ou la recrée (« Renvoyer ») : nouveau code, et nouvel
      e-mail si le serveur l'envoie lui-même (0110). Vrai si elle est créée. */
  async function invite(address: string, asRole: string): Promise<boolean> {
    if (creating.current) return false;
    creating.current = true;
    setInviting(address.trim().toLowerCase()); setErr(null);
    const r = await createInvitation(familyId, address.trim(), asRole);
    creating.current = false;
    setInviting(null);
    const created = r.data;
    if (r.error || !created) { setErr(r.error ?? t("errors.generic")); return false; }
    // Une seule invitation par adresse : le serveur vient d'annuler la précédente.
    setTickets((list) => [...list.filter((i) => i.email !== created.email), created]);
    onChanged();
    return true;
  }
  /** Le formulaire est-il à l'origine de la création en cours ? (« Renvoyer » ne l'occupe pas.) */
  const [submitting, setSubmitting] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setSubmitting(true);
    const created = await invite(email, role);
    setSubmitting(false);
    if (!created) return;
    setEmail("");
    inputSaved(form);
  }
  async function revoke(id: string) {
    const error = await revokeInvitation(id);
    setErr(error);
    if (!error) setTickets((list) => list.filter((i) => i.invitation_id !== id));
    onChanged();
  }

  const visibleTickets = tickets.filter((i) => i.email !== inviting);
  if (!formOpen && visibleTickets.length === 0 && invitations.length === 0) return null;

  return (
    <div className="stack" style={{ gap: 12 }}>
      {formOpen && (
        <form onSubmit={submit} className="panel stack" style={{ gap: 12 }} aria-labelledby="invite-title">
          <h3 id="invite-title" style={{ margin: 0 }} tabIndex={-1} ref={titleRef}>{t("views.family.invite.title")}</h3>
          <p className="card-sub" style={{ margin: 0 }}>{t("views.family.invite.intro")}</p>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "14px 16px", alignItems: "end" }}>
            <label htmlFor="invite-email">{t("views.family.invite.emailLabel")}
              <input id="invite-email" type="email" value={email} required inputMode="email" autoCapitalize="none"
                autoCorrect="off" spellCheck={false} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label htmlFor="invite-role">{t("views.family.invite.roleLabel")}
              <select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as "parent" | "guardian")}>
                <option value="parent">{roleLabel("parent")}</option>
                <option value="guardian">{roleLabel("guardian")}</option>
              </select>
            </label>
            <button type="submit" disabled={!email.trim()} aria-busy={submitting}><UserPlus {...ic} size={18} />{submitting ? t("common.busy") : t("views.family.invite.submit")}</button>
          </div>
          {err && <p className="msg error" role="alert">{err}</p>}
        </form>
      )}
      {!formOpen && err && <p className="msg error" role="alert">{err}</p>}
      {/* Même adresse invitée de nouveau : son ancien code, que le serveur annule, n'est plus
          affiché dès la demande. Il revient si la création échoue. */}
      {visibleTickets.map((i) => (
        <InviteTicket key={i.invitation_id} invite={i} onResend={() => void invite(i.email, i.role)} onNoted={() => {
          setTickets((list) => list.filter((x) => x !== i));
          titleRef.current?.focus();           // le bouton cliqué disparaît
        }} />
      ))}
      {invitations.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <h4 className="sub-title">{t("views.family.invite.pendingTitle")}</h4>
          {invitations.map((i) => (
            <div key={i.id} className="device-item" style={{ flexWrap: "wrap" }}>
              <span className="ic"><Mail {...ic} /></span>
              <span style={{ flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>
                {t("views.family.invite.pendingItem", { email: i.email, role: roleLabel(i.role), date: when(i.expires_at) })}
              </span>
              {/* Nouveau code pour la même adresse (l'ancien est annulé par le serveur). */}
              <button type="button" className="ghost" aria-busy={inviting === i.email} data-testid="invite-resend"
                aria-label={t("views.family.invite.resendLabel", { email: i.email })}
                onClick={() => void invite(i.email, i.role)}>{t("views.family.invite.resend")}</button>
              <button type="button" className="ghost" aria-label={t("views.family.invite.revokeLabel", { email: i.email })}
                onClick={() => void revoke(i.id)}>{t("views.family.invite.revoke")}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function useExpiryLabel(): (iso: string) => string {
  const { fmt } = useI18n();
  return (iso) => fmt.date(iso, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/**
 * Code d'une invitation. Tant qu'il peut servir, la console ne se met pas à jour (LOT 35).
 * 0110 — si le serveur envoie l'e-mail lui-même, le ticket le dit (« E-mail envoyé à … ») ;
 * sinon, ou si l'envoi ne se confirme pas, il garde ses boutons de secours, sans message
 * d'erreur : l'invitation, elle, est toujours valable.
 */
function InviteTicket({ invite, onNoted, onResend }: { invite: InviteResult; onNoted: () => void; onResend: () => void }) {
  const { t } = useI18n();
  const when = useExpiryLabel();
  const [copied, setCopied] = useState(false);
  const expired = useExpired(invite.expires_at);
  useReloadHold(!expired);
  const [view, setView] = useState<InviteMailView>(() => mailViewAfterCreate(invite.mail));
  /** « L’envoyer moi-même » : les boutons de secours, à la demande, quand l'e-mail est parti. */
  const [myself, setMyself] = useState(false);
  const manual = view === "manual" || view === "missed" || myself;
  const message = t("views.family.invite.message", {
    url: inviteUrl(appBaseUrl(window.location), { code: invite.code, email: invite.email }),
    email: invite.email, code: invite.code_display, date: when(invite.expires_at),
  });
  const mail = `mailto:${encodeURIComponent(invite.email).replace("%40", "@")}?subject=${encodeURIComponent(t("views.family.invite.subject"))}&body=${encodeURIComponent(message.replace(/\n/g, "\r\n"))}`;
  // Le ticket reçoit le focus (annoncé par un lecteur d'écran) ; « Copié » est annoncé poliment.
  const ref = useFocusOnMount<HTMLDivElement>();

  // L'e-mail est-il parti ? Quelques questions au serveur, puis les boutons de secours.
  useEffect(() => {
    if (view !== "checking") return;
    let stopped = false;
    let timer = 0;
    let call: AbortController | null = null;
    const ask = (n: number, waited: number) => {
      timer = window.setTimeout(async () => {
        // Réseau qui ne répond plus (ni réponse ni erreur) : la question est abandonnée, pour
        // que les boutons de secours arrivent quand même.
        const asked = Date.now();
        const current = new AbortController();
        call = current;
        const limit = window.setTimeout(() => current.abort(), MAIL_ANSWER_TIMEOUT_MS);
        const status = await inviteMailStatus(invite.invitation_id, current.signal);
        window.clearTimeout(limit);
        if (stopped) return;
        const next = mailViewAfterStatus(status, n >= MAIL_POLL_DELAYS_MS.length - 1);
        if (next === "checking") ask(n + 1, Date.now() - asked); else setView(next);
      }, mailPollDelay(n, waited));
    };
    ask(0, 0);
    return () => { stopped = true; window.clearTimeout(timer); call?.abort(); };
  }, [view, invite.invitation_id]);

  async function copy() {
    try { await navigator.clipboard.writeText(message); setCopied(true); window.setTimeout(() => setCopied(false), 2200); }
    catch { /* le code reste sélectionnable */ }
  }
  return (
    <div className={`ticket${expired ? " expired" : ""}`} data-testid="invite-ticket" tabIndex={-1} ref={ref}
      role="group" aria-label={t("views.family.invite.ticketLabel", { email: invite.email })}>
      <div style={{ minWidth: 0 }}>
        <p className="kicker" style={{ overflowWrap: "anywhere" }}>{t("views.family.invite.kicker", { email: invite.email })}</p>
        <p className="digits" translate="no" style={{ fontSize: 26, whiteSpace: "nowrap" }}>{invite.code_display}</p>
        {/* Une seule ligne d'état, annoncée poliment quand elle change. */}
        <p className="exp" style={{ display: "block", overflowWrap: "anywhere" }} role="status" data-testid="invite-mail-state" data-state={view}>
          {view === "checking" ? t("views.family.invite.mailChecking", { email: invite.email })
            : view === "sent" ? <><b>{t("views.family.invite.mailSent", { email: invite.email })}</b> {t("views.family.invite.mailSentHint")}</>
            : <><b>{t(view === "missed" ? "views.family.invite.mailMissed" : "views.family.invite.noMail")}</b> {t("views.family.invite.howTo")}</>}
        </p>
        <p className="exp">{expired ? t("views.family.pairing.expired") : t("views.family.invite.expiresAt", { date: when(invite.expires_at) })}</p>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {!expired && manual && (
          <>
            <a className="copy" href={mail} data-testid="invite-mail"><Mail {...ic} />{t("views.family.invite.byMail")}</a>
            <a className="copy" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"
              data-testid="invite-whatsapp"><MessageCircle {...ic} />{t("views.family.invite.byWhatsapp")}</a>
          </>
        )}
        {manual && (
          <button type="button" className={`copy${copied ? " done" : ""}`} onClick={copy} disabled={expired}>
            {copied ? <Check {...ic} /> : <Copy {...ic} />}
            <span aria-live="polite">{copied ? t("views.family.invite.copied") : t("views.family.invite.copy")}</span>
          </button>
        )}
        {!expired && canResendMail(view) && (
          <button type="button" className="copy" onClick={onResend} data-testid="invite-resend-mail">{t("views.family.invite.resend")}</button>
        )}
        {!expired && view === "sent" && !myself && (
          // Ce bouton disparaît au clic : le focus passe au ticket (sinon il retombe en haut de
          // la page), et Tab mène aux boutons de secours. La page ne bouge pas.
          <button type="button" className="copy" onClick={() => { setMyself(true); ref.current?.focus({ preventScroll: true }); }}>
            {t("views.family.invite.sendMyself")}
          </button>
        )}
        <button type="button" className="copy" onClick={onNoted}>{manual ? t("views.family.invite.noted") : t("views.family.invite.close")}</button>
      </div>
    </div>
  );
}

/** Saisie d'un code d'invitation reçu (écran sans famille, et page Famille). */
export function JoinByCode({ onJoined }: { onJoined: (familyId: string, familyName: string) => void }) {
  const { t } = useI18n();
  // Venu par un lien d'invitation : le code est déjà rempli.
  const [code, setCode] = useState(() => formatCode(pendingInvite()?.code ?? ""));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await acceptInvitation(normalizeCode(code));
    setBusy(false);
    if (r.error || !r.data) { setMsg({ text: r.error ?? t("errors.generic"), error: true }); return; }
    setCode(""); clearPendingInvite();
    // Le message est affiché par la console (en haut de page) : la page change de
    // famille et ce formulaire disparaît.
    onJoined(r.data.family_id, r.data.family_name);
  }
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 10 }} aria-labelledby="join-title" data-testid="join-form">
      <h3 id="join-title" style={{ margin: 0 }}>{t("views.family.join.title")}</h3>
      <p className="card-sub" style={{ margin: 0 }}>{t("views.family.join.intro")}</p>
      <label htmlFor="join-code">{t("views.family.join.codeLabel")}
        <input id="join-code" value={code} required autoComplete="off" autoCapitalize="characters" autoCorrect="off"
          spellCheck={false} translate="no" placeholder={t("auth.recovery.placeholder")} maxLength={24} onChange={(e) => setCode(e.target.value)} />
      </label>
      <div><button type="submit" className="ghost" disabled={busy || !isCode(normalizeCode(code))}>{busy ? t("common.busy") : t("views.family.join.submit")}</button></div>
      {msg && <p className={`msg${msg.error ? " error" : ""}`} role={msg.error ? "alert" : "status"}>{msg.text}</p>}
    </form>
  );
}
