import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Clock3, Copy, KeyRound, Smartphone, Users } from "lucide-react";
import { Trans, errorMessage, t as tr, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { pairingDisplay, pairingGroups, type PairingStartResult } from "../../lib/pairing";
import { deviceModeState } from "../../lib/commands";
import { appVersionSummary, deviceUpdateView, type AppUpdateStatus } from "../../lib/deviceUpdate";
import { deviceRows, revokeWarning, type DeviceRow } from "../../lib/deviceList";
import { sendCommand } from "../../lib/rules";
import { fmtAgo, fmtDateTime } from "../../lib/format";
import type { Child, ChildNotice, Device, FamilyMember } from "../../lib/types";
import { ageProfileLabel } from "../../lib/labels";
import { attestedChildIds, listNotices, type AttestationStatus } from "../../lib/family";
import { ChildrenLoad } from "../ChildrenLoad";
import { CardHead, EmptyState } from "../Ui";
import { ic, icSm } from "../icons";
import { JoinByCode, MembersCard } from "../family/Members";
import { ChildWizard } from "../family/ChildWizard";
import { AttestBox, ChildAgeNote, ChildEdit, NoticesCard } from "../family/ChildExtras";
import { Journal } from "../family/Journal";
import { useExpired } from "../family/useExpired";
import { ConfirmBox } from "../ConfirmBox";
import { useReturnFocus } from "../../lib/focus";
import { useReloadHold } from "../../lib/reloadHold";
import { ReportCadenceCard } from "../ReportCadenceCard";

function deviceModeLabel(mode: string, isDeviceOwner: boolean | null): string {
  const state = deviceModeState(mode, isDeviceOwner);
  return tr(`views.family.deviceMode.${state}`);
}

/** Âge révolu à partir de la date de naissance (null si absente/invalide). */
function ageYears(birth: string | null): number | null {
  if (!birth) return null;
  const b = new Date(birth + "T00:00:00");
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let y = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) y--;
  return y >= 0 ? y : null;
}

const NO_CHILDREN: Child[] = [];

export function FamilyView({ familyId, onChildrenChanged, onFamiliesChanged, onJoined, onNavigate, onNoticesChanged }: {
  familyId: string;
  onChildrenChanged?: () => void;
  /** L'utilisateur a rejoint ou quitté une famille : recharger la liste des familles. */
  onFamiliesChanged?: () => void;
  /** Famille rejointe par code : la console l'affiche avec un message. */
  onJoined?: (familyId: string, familyName: string) => void;
  /** Ouvre une page de la console pour un enfant donné (notes d'âge). */
  onNavigate?: (view: "rules" | "location", childId?: string) => void;
  /** Notes d'âge relues (une a pu être marquée comme lue) : la console met à jour sa pastille. */
  onNoticesChanged?: () => void;
}) {
  const { t } = useI18n();
  // null : pas encore lus. La page est propre à une famille (sa clé, dans Dashboard).
  const [known, setKnown] = useState<Child[] | null>(null);
  const children = known ?? NO_CHILDREN;
  const [devices, setDevices] = useState<Device[]>([]);
  const [notices, setNotices] = useState<ChildNotice[]>([]);
  // null : inconnu (lecture en échec) → on ne demande pas l'attestation à tort.
  const [attested, setAttested] = useState<AttestationStatus | null>(null);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  // Dernier relevé de device_status.is_device_owner par appareil (LOT 13d).
  const [owners, setOwners] = useState<ReadonlyMap<string, boolean>>(new Map());
  // LOT 18 — état des mises à jour automatiques, une ligne par appareil.
  const [updates, setUpdates] = useState<ReadonlyMap<string, AppUpdateStatus>>(new Map());
  const [version, setVersion] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [c, d, n, a, u] = await Promise.all([
      supabase.from("children").select("*").eq("family_id", familyId).order("created_at"),
      supabase.from("devices").select("*").eq("family_id", familyId).order("created_at"),
      listNotices(familyId),
      attestedChildIds(familyId),
      // Table de la migration 0062 : absente (serveur pas encore à jour) → ignorée.
      supabase.from("app_update_status").select("*").eq("family_id", familyId),
    ]);
    if (!u.error) setUpdates(new Map((u.data as AppUpdateStatus[]).map((r) => [r.device_id, r])));
    if (c.error) setErr(errorMessage(c.error)); else { setKnown(c.data as Child[]); setErr(null); onChildrenChanged?.(); }
    if (!d.error) setDevices(d.data as Device[]);
    setNotices(n);
    onNoticesChanged?.();
    setAttested(a);
    // Une limite par appareil, même si les autres ont envoyé des centaines de relevés.
    const modes = new Map<string, boolean>();
    await Promise.all(((d.data ?? []) as Device[]).map(async (device) => {
      const { data } = await supabase.from("device_status").select("device_id,is_device_owner")
        .eq("device_id", device.id).order("created_at", { ascending: false }).limit(1);
      const row = data?.[0];
      if (row?.device_id === device.id && typeof row.is_device_owner === "boolean")
        modes.set(device.id, row.is_device_owner);
    }));
    setOwners(modes);
    setVersion((v) => v + 1);
  }, [familyId, onChildrenChanged, onNoticesChanged]);

  useEffect(() => { void refresh(); }, [refresh]);

  const paired = devices.filter((d) => !d.revoked_at).length;
  const selfId = members.find((m) => m.is_self)?.user_id ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <NoticesCard notices={notices} children={children} onChanged={refresh} onOpen={onNavigate} />
      <div className="grid dash-wide top">
        <section className="card stack" style={{ gap: 20 }} aria-labelledby="fam-children">
          <CardHead id="fam-children" title={t("views.family.childrenTitle")}
            sub={known && t("views.family.summary", {
              children: t("views.family.childrenCount", { count: children.length }),
              devices: paired > 0 ? t("views.family.devicesCount", { count: paired }) : t("views.family.noDevicePaired"),
            })} />
          <ChildWizard familyId={familyId} onCreated={refresh} />
          {!known ? <ChildrenLoad failure={err} onRetry={() => { setErr(null); void refresh(); }} />
            : err && <p className="msg error">{err}</p>}
          {known?.length === 0 && <EmptyState icon={Users} title={t("views.family.noChildTitle")}
            hint={t("views.family.noChildHint")} />}
          {children.map((ch) => (
            <ChildCard key={ch.id} child={ch} devices={devices.filter((d) => d.child_id === ch.id)}
              needsAttestation={attested !== null && !attested.valid.has(ch.id)}
              textsUpdated={attested !== null && attested.valid.has(ch.id) && !attested.current.has(ch.id)}
              owners={owners} updates={updates} onChanged={refresh} />
          ))}
        </section>

        <div className="stack" style={{ gap: 20 }}>
          <MembersCard familyId={familyId} onMembers={setMembers} onLeft={onFamiliesChanged} />
          <section className="card"><JoinByCode onJoined={(id, name) => (onJoined ? onJoined(id, name) : onFamiliesChanged?.())} /></section>
        </div>
      </div>
      <Journal familyId={familyId} children={children} selfId={selfId} version={version} />
    </div>
  );
}

function ChildCard({ child, devices, needsAttestation, textsUpdated, owners, updates, onChanged }: {
  child: Child; devices: Device[]; needsAttestation: boolean; textsUpdated: boolean; owners: ReadonlyMap<string, boolean>;
  updates: ReadonlyMap<string, AppUpdateStatus>; onChanged: () => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState<PairingStartResult | null>(null);
  const [busy, setBusy] = useState(false);
  // LOT 35 : code affiché une seule fois → aucune mise à jour de la console entre sa
  // création et son affichage (PairingTicket prend le relais).
  useReloadHold(busy);
  const [err, setErr] = useState<string | null>(null);
  const age = ageYears(child.birth_date);
  const headId = `child-${child.id}`;
  // LOT 24 — appareils distinguables (appairage, dernières nouvelles, homonymes), muets en bas.
  const now = Date.now();
  const rows = deviceRows(devices, new Map([...updates].map(([id, u]) => [id, u.reported_at])), now, deviceName);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const ended = !!child.supervision_ended_at;
  const active = devices.filter((d) => !d.revoked_at);
  const currentModes = [...new Set(active.map((d) => deviceModeLabel(d.mode, owners.get(d.id) ?? null)))];

  async function genCode() {
    setBusy(true); setErr(null);
    // RPC SECURITY DEFINER (0028, redéfinie par 0031) : remplace l'Edge Function
    // pairing-start, qui échouait faute de clé service_role fiable côté Edge Functions.
    // LOT 12 : code de 10 caractères base32 Crockford, `code_display` = « 7KQ2M-X9D4F ».
    const { data, error } = await supabase.rpc("pairing_start", {
      p_family_id: child.family_id, p_child_id: child.id, p_mode: "standard",
    });
    setBusy(false);
    if (error) { setErr(errorMessage(error)); return; }
    setCode(data as PairingStartResult);
  }

  return (
    <article className="child-card" aria-labelledby={headId}>
      <div className="row between" style={{ gap: 16 }}>
        <div className="child-id">
          <span className="avatar lg" aria-hidden="true">{child.display_name.trim().charAt(0).toLocaleUpperCase()}</span>
          <div style={{ minWidth: 0 }}>
            <h3 id={headId} className="child-name">{child.display_name}</h3>
            <div className="row" style={{ gap: 8, marginTop: 4 }}>
              <span className="badge sage">{ageProfileLabel(child.age_profile)}</span>
              {age != null && <span className="small muted">{t("views.family.age", { count: age })}</span>}
              {ended && <span className="badge sand">{t("views.family.edit.endedBadge")}</span>}
            </div>
          </div>
        </div>
        {!ended && currentModes.length === 1 && (
          <p className="small" style={{ margin: 0 }} data-testid="current-mode">
            <Trans k="views.family.pairing.currentMode" params={{ mode: currentModes[0] }} tags={{ b: (c) => <b>{c}</b> }} />
          </p>
        )}
        {!ended && <ChildEdit child={child} onSaved={onChanged} />}
      </div>
      <ChildAgeNote child={child} />

      {!ended && <hr className="divider" />}

      {/* Sans date de naissance (enfant créé avant le LOT 15) : ni attestation ni
          appairage possibles côté serveur (birth_date_required) — on la demande d'abord. */}
      {!ended && !child.birth_date && (
        <p className="note" style={{ margin: 0 }} data-testid="birth-needed">{t("views.family.birthNeeded", { name: child.display_name })}</p>
      )}

      {/* Attestation du parent exigée avant tout appairage (0048). */}
      {!ended && !!child.birth_date && needsAttestation && <AttestBox child={child} onDone={onChanged} />}
      {/* LOT 26 — textes mis à jour : relecture proposée, RIEN n'est bloqué (seule
          l'activation du WhatsApp gratuit CallMeBot attend cette attestation). */}
      {!ended && !!child.birth_date && !needsAttestation && textsUpdated && <AttestBox child={child} onDone={onChanged} refresh />}

      {!ended && !!child.birth_date && !needsAttestation && (
        <div className="stack" style={{ gap: 10 }}>
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 14.5 }}>{t("views.family.pairing.title")}</p>
            <p className="card-sub" style={{ marginTop: 2 }}>{t("views.family.pairing.hint")}</p>
          </div>
          <div className="inline">
            <button type="button" className="ghost" disabled={busy} onClick={genCode}>
              <KeyRound {...ic} size={18} />{busy ? t("common.busy") : t("views.family.pairing.generate")}
            </button>
          </div>
        </div>
      )}

      {/* Un nouveau code annule le précédent (0031) : l'ancien n'est plus affiché dès la
          demande, pour ne pas être copié. Il revient si la création échoue. */}
      {code && !busy && <PairingTicket code={pairingDisplay(code)} expiresAt={code.expires_at} />}
      {err && <p className="msg error">{err}</p>}

      <hr className="divider" />
      <ReportCadenceCard childId={child.id} childName={child.display_name}
        deviceIds={devices.filter((d) => !d.revoked_at).map((d) => d.id)} />
      <hr className="divider" />

      {ended && devices.length === 0 ? null : devices.length === 0 ? (
        <div className="note">
          <Smartphone {...ic} />
          <div>
            <p style={{ margin: 0, fontWeight: 700, color: "var(--c-ink)" }}>{t("views.family.noDeviceTitle")}</p>
            <p style={{ margin: "4px 0 0" }}>{t("views.family.noDeviceHint", { name: child.display_name })}</p>
          </div>
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <h4 className="sub-title">{t("views.family.devicesTitle")}</h4>
          {rows.map((r) => (
            <DeviceItem key={r.device.id} row={r} rows={rows} now={now} childName={child.display_name}
              isDeviceOwner={owners.get(r.device.id) ?? null} update={updates.get(r.device.id) ?? null}
              confirming={confirmId === r.device.id} onConfirm={setConfirmId} onRevoked={onChanged} />
          ))}
        </div>
      )}
    </article>
  );
}

/**
 * Appareil appairé + action « Retirer » (révocation). LOT 12 : la révocation
 * (devices.revoked_at) coupe IMMÉDIATEMENT l'accès de l'appareil côté base
 * (current_child_id, appartenance supprimée par trigger, audit device.revoked) et
 * elle est définitive. Sans cette action, un téléphone réinitialisé puis
 * ré-appairé laissait un appareil fantôme actif, impossible à purger.
 */
/** Nom affiché d'un appareil (libellé, modèle, sinon plateforme). */
function UsbGuide({ deviceId, onConfirmed }: { deviceId: string; onConfirmed: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const open = step > 0;
  const opener = useReturnFocus<HTMLButtonElement>(open);
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: number;
    async function check() {
      const { data } = await supabase.from("device_status").select("device_id,is_device_owner")
        .eq("device_id", deviceId).order("created_at", { ascending: false }).limit(1);
      if (stopped) return;
      if (data?.[0]?.device_id === deviceId && data[0].is_device_owner === true) onConfirmed();
      timer = window.setTimeout(check, 5000);
    }
    void check();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [open, deviceId, onConfirmed]);

  return <div className="stack" style={{ gap: 8 }}>
    <button className="ghost" type="button" ref={opener} aria-expanded={open}
      onClick={() => setStep(open ? 0 : 1)}>{t(open ? "views.family.usb.close" : "views.family.usb.start")}</button>
    {open && <div className="note stack" style={{ gap: 10 }}>
      <div aria-live="polite">
        <strong>{t("views.family.usb.progress", { step })}</strong>
        <p>{t(step === 1 ? "views.family.usb.effects" : step === 2 ? "views.family.usb.prepare"
          : step === 3 ? "views.family.usb.cable" : "views.family.usb.run")}</p>
        {step === 4 && <>
          <a href="./mode-renforce.zip" download>{t("views.family.usb.download")}</a>
          <p>{t("views.family.usb.wait")}</p>
        </>}
      </div>
      <div className="inline">
        {step > 1 && <button className="ghost" type="button" onClick={() => setStep(step - 1)}>{t("views.family.usb.previous")}</button>}
        {step < 4 && <button className="primary" type="button" onClick={() => setStep(step + 1)}>{t("views.family.usb.next")}</button>}
      </div>
    </div>}
  </div>;
}

function deviceName(d: Device): string { return d.label ?? d.model ?? d.platform; }

function DeviceItem({ row, rows, now, childName, isDeviceOwner, update, confirming, onConfirm, onRevoked }: {
  row: DeviceRow; rows: DeviceRow[]; now: number; childName: string; isDeviceOwner: boolean | null;
  update: AppUpdateStatus | null; confirming: boolean; onConfirm: (id: string | null) => void; onRevoked: () => void;
}) {
  const { t, fmt } = useI18n();
  const d = row.device;
  const setConfirming = (v: boolean) => onConfirm(v ? d.id : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Toujours le jour ET l'heure (« 10/12 à 20:24 »), même pour un appairage du jour.
  const dayAt = (iso: string | null) => iso
    ? t("views.family.device.dateAt", { date: fmt.date(iso, { day: "2-digit", month: "2-digit" }), time: fmt.time(iso, { hour: "2-digit", minute: "2-digit" }) })
    : t("common.none");
  const enrolled = dayAt(d.enrolled_at);
  // LOT 24 — deux appareils du même nom : la date d'appairage les distingue.
  const name = row.sameName ? t("views.family.device.nameWithDate", { name: deviceName(d), date: enrolled }) : deviceName(d);
  const seen = row.lastSign ? fmtAgo(row.lastSign) : t("common.none");
  const seenPhrase = row.presence === "active"
    ? t("views.family.device.seenActive", { ago: seen }) : t("views.family.device.seenSilent", { ago: seen });
  const other = confirming ? revokeWarning(row, rows, now) : null;
  const opener = useReturnFocus<HTMLButtonElement>(confirming);
  const leavesReinforced = isDeviceOwner === true;

  async function revoke() {
    setBusy(true); setErr(null);
    const { error } = await supabase.from("devices")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", d.id).is("revoked_at", null);
    setBusy(false);
    if (error) { setErr(errorMessage(error)); return; }
    setConfirming(false);
    onRevoked();
  }

  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="device-item" style={{ opacity: d.revoked_at ? 0.65 : 1 }}>
        <span className="ic"><Smartphone {...ic} /></span>
        {/* isolate : un libellé fourni par l'appareil ne peut pas retourner le texte voisin. */}
        <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere", flex: "1 1 auto", unicodeBidi: "isolate" }}>
          {t(d.revoked_at ? "views.family.deviceBadgeRevoked" : "views.family.deviceBadge", {
            name, mode: deviceModeLabel(d.mode, isDeviceOwner),
          })}
        </span>
        {!d.revoked_at && (
          <button type="button" className="ghost" ref={opener} aria-expanded={confirming}
            aria-label={t("views.family.deviceRevokeLabel", { name })}
            onClick={() => { setConfirming(!confirming); setErr(null); }}>
            {t("views.family.deviceRevoke")}
          </button>
        )}
      </div>
      {/* LOT 24 — appairage, dernières nouvelles et présence : de quoi distinguer deux téléphones. */}
      <p className="small muted" data-testid="device-meta" style={{ margin: 0 }}>
        {t("views.family.device.enrolledOn", { date: enrolled })}
        {" · "}{t("views.family.device.lastSign", { ago: seen })}
        {!d.revoked_at && (
          <>{" "}<span className={`badge ${row.presence === "active" ? "sage" : "sand"}`} data-testid="device-presence">
            {row.presence === "active" ? t("views.family.device.badgeActive") : t("views.family.device.badgeSilent", { ago: seen })}
          </span></>
        )}
      </p>
      {!d.revoked_at && !confirming && d.platform === "android" && (
        isDeviceOwner === true
          ? <p className="note" role="status">{t("views.family.usb.active")}</p>
          : <UsbGuide deviceId={d.id} onConfirmed={onRevoked} />
      )}
      {row.suggestRemoval && !confirming && (
        <p className="note" data-testid="device-silent-suggest" style={{ margin: 0 }}>
          {t("views.family.device.silentSuggest", { ago: seen })}{" "}
          <button type="button" className="ghost" onClick={() => setConfirming(true)}>{t("views.family.device.silentSuggestButton")}</button>
        </p>
      )}
      {!d.revoked_at && <DeviceUpdateInfo device={d} name={name} update={update} onSent={onRevoked} />}
      {confirming && !d.revoked_at && other && (
        <p className="note warn" role="alert" data-testid="device-revoke-warning" style={{ margin: 0 }}>
          {t("views.family.device.revokeWarnInService", {
            other: deviceName(other.device),
            date: dayAt(other.device.enrolled_at),
            ago: other.lastSign ? fmtAgo(other.lastSign) : t("common.none"),
          })}{" "}
          <button type="button" className="ghost" onClick={() => onConfirm(other.device.id)}>
            {t("views.family.device.revokeOtherInstead")}
          </button>
        </p>
      )}
      {confirming && !d.revoked_at && (
        <ConfirmBox question={t(leavesReinforced ? "views.family.device.revokeConfirmReinforced" : "views.family.device.revokeConfirm",
          { name: deviceName(d), date: enrolled, seen: seenPhrase, child: childName })} actions={<>
          <button type="button" className="btn-danger solid" disabled={busy} onClick={revoke}>
            {busy ? t("common.busy") : t("views.family.deviceRevokeConfirmButton")}
          </button>
          <button type="button" className="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            {t("views.family.deviceRevokeCancel")}
          </button>
        </>} />
      )}
      {err && <p className="msg error">{err}</p>}
    </div>
  );
}

/**
 * LOT 18 (#41) — Mises à jour automatiques de l'application de l'enfant : version
 * installée (et date de la dernière mise à jour), état, raison, retard. Le bouton
 * « Mettre à jour maintenant », proposé seulement après un échec, lève l'attente qui
 * suit cet échec ; le téléphone démarre ensuite dans la demi-heure (délai aléatoire,
 * docs/22) et installe sans action de personne.
 */
function DeviceUpdateInfo({ device: d, name, update, onSent }: {
  device: Device; name: string; update: AppUpdateStatus | null; onSent: () => void;
}) {
  const { t, fmt } = useI18n();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!update) return <div className="update-info"><p>{t("views.family.update.unknownVersion")}</p></div>;
  const v = deviceUpdateView(update, Date.now());
  const version = update.version_name ?? String(update.version_code);
  const summary = appVersionSummary(update);

  async function retry() {
    setBusy(true); setErr(null); setSent(false);
    const res = await sendCommand({ familyId: d.family_id, childId: d.child_id, deviceId: d.id, type: "update_app" });
    setBusy(false);
    if (res.error) { setErr(res.error); return; }
    setSent(true);
    // Pas de relecture rapprochée : le téléphone démarre après un délai aléatoire (≤ 30 min)
    // et l'état se met à jour de lui-même (comptes rendus réguliers).
    onSent();
  }

  return (
    <div className="update-info">
      {/* LOT 24 — un seul numéro lisible, comparé à la dernière version publiée. */}
      <p data-testid="device-app-version">
        <strong>{summary.installedDate
          ? t("views.family.update.appVersionDated", { code: summary.installed,
            date: fmt.date(summary.installedDate + "T12:00:00Z", { day: "2-digit", month: "2-digit", year: "numeric" }) })
          : t("views.family.update.appVersion", { code: summary.installed })}</strong>
        {" · "}
        <span className={summary.status === "behind" ? "tone-warn" : undefined}>
          {summary.status === "up_to_date" ? t("views.family.update.appUpToDate")
            : summary.status === "behind" ? t("views.family.update.appBehind", { code: summary.available ?? 0 })
            : t("views.family.update.appLatestUnknown")}
        </span>
      </p>
      <p className="muted">{update.installed_at
        ? t("views.family.update.installedOn", { version, date: fmtDateTime(update.installed_at) })
        : t("views.family.update.installed", { version })}</p>
      <p className={`tone-${v.tone}`}>
        {t("views.family.update.stateLabel", { state: t(`views.family.update.state.${v.state}`) })}
      </p>
      {v.reason && <p>{t(`views.family.update.reason.${v.reason}`)}</p>}
      {v.state === "needs_permission" && v.reason !== "update_notifications_off" && <p>{t("views.family.update.needsPermissionHelp")}</p>}
      {v.late && update.available_since && (
        <p className="tone-warn">{t("views.family.update.late", { since: fmtAgo(update.available_since) })}</p>
      )}
      <p className="muted">{t("views.family.update.reportedAt", { when: fmtAgo(update.reported_at) })}</p>
      {v.canRetry && (
        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          <button type="button" className="ghost" disabled={busy} aria-label={t("views.family.update.retryLabel", { name })}
            onClick={() => { void retry(); }}>
            {busy ? t("common.busy") : t("views.family.update.retry")}
          </button>
        </div>
      )}
      {sent && <p className="msg ok">{t("views.family.update.retrySent")}</p>}
      {err && <p className="msg error">{err}</p>}
    </div>
  );
}

/**
 * Code d'appairage en « ticket » : 2 groupes de 5 caractères (« 7KQ2M-X9D4F »),
 * expiration, bouton Copier. `code` est la forme GROUPÉE : c'est elle qui est
 * affichée et copiée (l'appli enfant accepte tiret, espaces et minuscules).
 */
function PairingTicket({ code, expiresAt }: { code: string; expiresAt: string }) {
  const { t, fmt } = useI18n();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  // Le code est à usage unique et expire : passé l'heure, chiffres grisés, Copier
  // désactivé et invitation à en générer un nouveau. Tant qu'il peut servir, la
  // console ne se met pas à jour (LOT 35) : il disparaîtrait pour de bon.
  const expired = useExpired(expiresAt);
  useReloadHold(!expired);
  const digitsRef = useRef<HTMLParagraphElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Groupes de 5 séparés par un tiret (« 7KQ2M-X9D4F ») ; le code copié est la
  // même forme groupée, exactement comme affichée.
  const groups = pairingGroups(code);

  async function copy() {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(code); ok = true; }
    } catch { /* API refusée : repli ci-dessous */ }
    if (!ok) {
      // Repli : zone de texte temporaire + execCommand (anciens navigateurs, contexte non sécurisé).
      try {
        const ta = document.createElement("textarea");
        ta.value = code; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch { ok = false; }
    }
    if (!ok && digitsRef.current) {
      // Dernier recours : sélectionner le code pour une copie manuelle.
      const range = document.createRange();
      range.selectNodeContents(digitsRef.current);
      const sel = window.getSelection();
      sel?.removeAllRanges(); sel?.addRange(range);
    }
    setState(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    if (ok) timer.current = setTimeout(() => setState("idle"), 2200);
  }

  return (
    <div className={`ticket${expired ? " expired" : ""}`}>
      <div style={{ minWidth: 0 }}>
        <p className="kicker">{t("views.family.pairing.kicker")}</p>
        <p className="digits" ref={digitsRef} translate="no">
          {groups.map((g, i) => (
            <span key={i}>
              {i > 0 && <span className="sep" aria-hidden="true">-</span>}
              <span className="grp">{g}</span>
            </span>
          ))}
        </p>
        <p className="exp">{t("views.family.pairing.inputHelp")}</p>
        <p className="exp">
          <Clock3 {...icSm} size={15} />
          {expired ? t("views.family.pairing.expired")
            : t("views.family.pairing.expiresAt", { time: fmt.time(expiresAt, { hour: "2-digit", minute: "2-digit" }) })}
        </p>
        {state === "failed" && <p className="exp">{t("views.family.pairing.copyFallback")}</p>}
      </div>
      <button type="button" className={`copy${state === "copied" ? " done" : ""}`} onClick={copy} disabled={expired}
        aria-label={t("views.family.pairing.copyAria")}>
        {state === "copied" ? <Check {...ic} /> : <Copy {...ic} />}
        <span aria-hidden="true">{state === "copied" ? t("views.family.pairing.copied") : t("views.family.pairing.copy")}</span>
      </button>
      {/* Région d'annonce PERMANENTE (montée dès le départ) : copie, échec, expiration. */}
      <span className="visually-hidden" aria-live="polite">
        {state === "copied" ? t("views.family.pairing.copiedAnnounce")
          : state === "failed" ? t("views.family.pairing.copyFallback")
          : expired ? t("views.family.pairing.expired") : ""}
      </span>
    </div>
  );
}
