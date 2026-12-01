import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, LogOut, Mail, ShieldCheck, ShieldOff, UserPlus, UserRound, Users } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  acceptInvitation, createInvitation, listInvitations, listMembers, removeMember, revokeInvitation,
  setMemberRole, setMyName, type InviteResult,
} from "../../lib/family";
import { isCode, normalizeCode } from "../../lib/accountLogic";
import { roleLabel } from "../../lib/labels";
import type { FamilyInvitation, FamilyMember } from "../../lib/types";
import { CardHead } from "../Ui";
import { ConfirmBox } from "../ConfirmBox";
import { useReturnFocus } from "../../lib/focus";
import { ic } from "../icons";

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

  const refresh = useCallback(async () => {
    const [m, inv] = await Promise.all([listMembers(familyId), listInvitations(familyId)]);
    if (m.error) setErr(m.error); else { setMembers(m.data ?? []); onMembers?.(m.data ?? []); setErr(null); }
    setInvitations(inv);
  }, [familyId, onMembers]);
  useEffect(() => { void refresh(); }, [refresh]);

  const me = members.find((m) => m.is_self) ?? null;
  const isOwner = me?.role === "owner";
  const nameOf = (m: FamilyMember) => m.display_name || m.email || roleLabel(m.role);

  async function changeRole(m: FamilyMember, role: string) {
    setBusy(true);
    const error = await setMemberRole(familyId, m.user_id, role);
    setBusy(false);
    setErr(error);
    void refresh();
  }
  async function remove(m: FamilyMember) {
    setBusy(true);
    const error = await removeMember(familyId, m.user_id);
    setBusy(false);
    if (error) { setErr(error); return; }
    setConfirming(null);
    if (m.is_self) onLeft?.(); else void refresh();
  }

  return (
    <section className="card stack" style={{ gap: 18 }} aria-labelledby="fam-members" data-testid="members-card">
      <CardHead id="fam-members" icon={Users} title={t("views.family.members.title")} sub={t("views.family.members.sub")} />
      <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 10 }}>
        {members.map((m) => (
          <MemberRow key={m.user_id} m={m} name={nameOf(m)} isOwner={isOwner} busy={busy}
            canRemove={m.is_self ? members.length > 1 : isOwner}
            confirming={confirming === m.user_id}
            onConfirm={(open) => { setConfirming(open ? m.user_id : null); setErr(null); }}
            onRemove={() => void remove(m)} onRole={(r) => void changeRole(m, r)} />
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>
        {t("views.family.members.roleHelp")}{!isOwner && me ? ` ${t("views.family.members.ownerOnly")}` : ""}
      </p>
      {err && <p className="msg error" role="alert">{err}</p>}
      {me && <MyName familyId={familyId} current={me.display_name ?? ""} onSaved={refresh} />}
      {isOwner && <InviteForm familyId={familyId} invitations={invitations} onChanged={refresh} />}
    </section>
  );
}

/** Un adulte : identité, rôle (propriétaire : liste + bouton « Changer le rôle »), retrait. */
function MemberRow({ m, name, isOwner, busy, canRemove, confirming, onConfirm, onRemove, onRole }: {
  m: FamilyMember; name: string; isOwner: boolean; busy: boolean; canRemove: boolean; confirming: boolean;
  onConfirm: (open: boolean) => void; onRemove: () => void; onRole: (role: string) => void;
}) {
  const { t } = useI18n();
  // Le rôle n'est appliqué qu'au bouton : parcourir la liste au clavier ne doit
  // pas changer le rôle à chaque flèche.
  const [role, setRole] = useState<string>(m.role);
  useEffect(() => { setRole(m.role); }, [m.role]);
  const opener = useReturnFocus<HTMLButtonElement>(confirming);
  const roleId = `role-${m.user_id}`;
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
              <select id={roleId} aria-label={t("views.family.members.roleLabel", { name })} value={role} disabled={busy}
                onChange={(e) => setRole(e.target.value)}>
                {ADULT_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
              {role !== m.role && (
                <button type="button" disabled={busy} onClick={() => onRole(role)}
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
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const error = await setMyName(familyId, name);
    setBusy(false);
    setMsg(error ? { text: error, error: true } : { text: t("views.family.members.nameSaved"), error: false });
    if (!error) onSaved();
  }
  return (
    <form onSubmit={save} className="panel stack" style={{ gap: 10 }}>
      <div className="fld">
        <label htmlFor="member-name">{t("views.family.members.nameLabel")}</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="member-name" value={name} maxLength={60} placeholder={t("views.family.members.namePlaceholder")}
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

function InviteForm({ familyId, invitations, onChanged }: {
  familyId: string; invitations: FamilyInvitation[]; onChanged: () => void;
}) {
  const { t, fmt } = useI18n();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"parent" | "guardian">("parent");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);
  // Le code créé n'est affiché qu'une fois : le ticket reçoit le focus (annoncé par
  // un lecteur d'écran) ; la zone « Copié » est annoncée poliment.
  const ticketRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (created) ticketRef.current?.focus(); }, [created]);
  const when = (iso: string) => fmt.date(iso, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null); setCreated(null);
    const r = await createInvitation(familyId, email.trim(), role);
    setBusy(false);
    if (r.error || !r.data) { setErr(r.error ?? t("errors.generic")); return; }
    setCreated(r.data); setEmail("");
    onChanged();
  }
  async function copy() {
    if (!created) return;
    try { await navigator.clipboard.writeText(created.code_display); setCopied(true); window.setTimeout(() => setCopied(false), 2200); }
    catch { /* le code reste sélectionnable */ }
  }
  async function revoke(id: string) {
    const error = await revokeInvitation(id);
    setErr(error);
    if (created?.invitation_id === id) setCreated(null);
    onChanged();
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <form onSubmit={submit} className="panel stack" style={{ gap: 12 }} aria-labelledby="invite-title">
        <h3 id="invite-title" style={{ margin: 0 }}>{t("views.family.invite.title")}</h3>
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
          <button type="submit" disabled={busy || !email.trim()}><UserPlus {...ic} size={18} />{busy ? t("common.busy") : t("views.family.invite.submit")}</button>
        </div>
        {err && <p className="msg error" role="alert">{err}</p>}
      </form>
      {created && (
        <div className="ticket" data-testid="invite-ticket" tabIndex={-1} ref={ticketRef}
          role="group" aria-label={t("views.family.invite.ticketLabel", { email: created.email })}>
          <div style={{ minWidth: 0 }}>
            <p className="kicker" style={{ overflowWrap: "anywhere" }}>{t("views.family.invite.kicker", { email: created.email })}</p>
            <p className="digits" translate="no" style={{ fontSize: 26, whiteSpace: "nowrap" }}>{created.code_display}</p>
            <p className="exp">{t("views.family.invite.howTo")}</p>
            <p className="exp">{t("views.family.invite.expiresAt", { date: when(created.expires_at) })}</p>
          </div>
          <button type="button" className={`copy${copied ? " done" : ""}`} onClick={copy}>
            {copied ? <Check {...ic} /> : <Copy {...ic} />}
            <span aria-live="polite">{copied ? t("views.family.invite.copied") : t("views.family.invite.copy")}</span>
          </button>
        </div>
      )}
      {invitations.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <h4 className="sub-title">{t("views.family.invite.pendingTitle")}</h4>
          {invitations.map((i) => (
            <div key={i.id} className="device-item" style={{ flexWrap: "wrap" }}>
              <span className="ic"><Mail {...ic} /></span>
              <span style={{ flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}>
                {t("views.family.invite.pendingItem", { email: i.email, role: roleLabel(i.role), date: when(i.expires_at) })}
              </span>
              <button type="button" className="ghost" aria-label={t("views.family.invite.revokeLabel", { email: i.email })}
                onClick={() => void revoke(i.id)}>{t("views.family.invite.revoke")}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Saisie d'un code d'invitation reçu (écran sans famille, et page Famille). */
export function JoinByCode({ onJoined }: { onJoined: (familyId: string, familyName: string) => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await acceptInvitation(normalizeCode(code));
    setBusy(false);
    if (r.error || !r.data) { setMsg({ text: r.error ?? t("errors.generic"), error: true }); return; }
    setCode("");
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
