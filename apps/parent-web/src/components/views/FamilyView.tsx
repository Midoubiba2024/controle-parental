import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Clock3, Copy, KeyRound, Smartphone, Users } from "lucide-react";
import { Trans, errorMessage, t as tr, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { pairingDisplay, pairingGroups, type PairingStartResult } from "../../lib/pairing";
import { deviceModeState } from "../../lib/commands";
import { appVersionSummary, deviceUpdateView, type AppUpdateStatus } from "../../lib/deviceUpdate";
import { deviceFilterState, type DeviceFilterState } from "../../lib/filterJournal";
import {
  deviceFilterNeedsAttention, deviceNeedsAttention, deviceRows, deviceSignalState,
  deviceWakeState, revokeWarning, sortDevicesAttentionFirst,
  type DeviceRow, type DeviceSignalState, type DeviceWakeInfo, type WakeState,
} from "../../lib/deviceList";
import { sendCommand } from "../../lib/rules";
import { fmtAgo, fmtDateTime } from "../../lib/format";
import { useMedia } from "../../lib/media";
import { pendingInvite } from "../../lib/inviteLink";
import { reportIntervalOf } from "../../lib/reports";
import { childColorVars, defaultIdentityFor, type ChildIdentity } from "../../lib/childIdentityUi";
import type { Child, ChildNotice, Device, FamilyMember } from "../../lib/types";
import { ageProfileLabel } from "../../lib/labels";
import { attestedChildIds, listNotices, type AttestationStatus } from "../../lib/family";
import { ChildrenLoad } from "../ChildrenLoad";
import { ChildAvatarBadge } from "../ChildAvatar";
import { EmptyState } from "../Ui";
import { intervalShort } from "../CadencePicker";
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
const NO_DEVICES: Device[] = [];
const NO_MEMBERS: FamilyMember[] = [];
const DESKTOP_QUERY = "(min-width: 768px)";

interface DeviceStatusBrief {
  is_device_owner: boolean | null;
  battery_level: number | null;
  is_charging: boolean | null;
  perm_notifications: boolean | null;
  created_at: string | null;
}

interface FilterStatusBrief {
  device_id: string;
  vpn_active: boolean;
  bypass_reason: string | null;
  updated_at: string;
}

interface EnrichedDevice {
  child: Child;
  childOrder: number;
  identity: ChildIdentity;
  row: DeviceRow;
  siblingRows: DeviceRow[];
  status: DeviceStatusBrief | null;
  update: AppUpdateStatus | null;
  signalState: DeviceSignalState;
  filterState: DeviceFilterState | null;
  wakeToken: DeviceWakeInfo | null;
  wakeState: WakeState;
  attention: boolean;
}

type MobileTab = "devices" | "children" | "adults";
type DeviceFilter = "all" | "attention" | string;

export function FamilyView({
  familyId,
  familyName,
  identities: providedIdentities,
  onChildrenChanged,
  onFamiliesChanged,
  onJoined,
  onNavigate,
  onNoticesChanged,
}: {
  familyId: string;
  familyName?: string | null;
  identities?: ReadonlyMap<string, ChildIdentity>;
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
  const isDesktop = useMedia(DESKTOP_QUERY);
  const [hasPendingInvite] = useState(() => pendingInvite() !== null);
  const [mobileTab, setMobileTab] = useState<MobileTab>("devices");
  const [deviceFilter, setDeviceFilter] = useState<DeviceFilter>("all");
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Codes d'appairage gardés au niveau de FamilyView : redimensionner l'écran sous 768 px
  // (zoom 200 %, rotation tablette) ne détruit jamais un code affiché une seule fois et
  // maintient la retenue de mise à jour (useReloadHold, LOT 35).
  const [pairingCodes, setPairingCodes] = useState<Record<string, PairingStartResult>>({});
  const [pairingBusy, setPairingBusy] = useState<Record<string, boolean>>({});
  const [pairingErr, setPairingErr] = useState<Record<string, string | null>>({});
  useReloadHold(Object.values(pairingBusy).some(Boolean));

  const startPairing = useCallback(async (child: Child) => {
    setPairingBusy((cur) => ({ ...cur, [child.id]: true }));
    setPairingErr((cur) => ({ ...cur, [child.id]: null }));
    const { data, error } = await supabase.rpc("pairing_start", {
      p_family_id: child.family_id, p_child_id: child.id, p_mode: "standard",
    });
    setPairingBusy((cur) => ({ ...cur, [child.id]: false }));
    if (error) {
      setPairingErr((cur) => ({ ...cur, [child.id]: errorMessage(error) }));
      return;
    }
    setPairingCodes((cur) => ({ ...cur, [child.id]: data as PairingStartResult }));
  }, []);

  // null : pas encore lus (jamais de « 0 » ou « Aucun appareil » pendant la lecture ou en échec).
  const [known, setKnown] = useState<Child[] | null>(null);
  const children = known ?? NO_CHILDREN;
  const [devicesKnown, setDevicesKnown] = useState<Device[] | null>(null);
  const [devicesErr, setDevicesErr] = useState<string | null>(null);
  const devices = devicesKnown ?? NO_DEVICES;
  const [notices, setNotices] = useState<ChildNotice[]>([]);
  // null : inconnu (lecture en échec) → on ne demande pas l'attestation à tort.
  const [attested, setAttested] = useState<AttestationStatus | null>(null);
  const [membersKnown, setMembersKnown] = useState<FamilyMember[] | null>(null);
  const members = membersKnown ?? NO_MEMBERS;
  // Dernier relevé device_status par appareil (mode Renforcé + batterie).
  const [statuses, setStatuses] = useState<ReadonlyMap<string, DeviceStatusBrief>>(new Map());
  // LOT 18 — état des mises à jour automatiques, une ligne par appareil.
  const [updates, setUpdates] = useState<ReadonlyMap<string, AppUpdateStatus>>(new Map());
  // État du filtre Internet par appareil et politique par enfant (même règle que Internet & sites).
  const [filterStatuses, setFilterStatuses] = useState<ReadonlyMap<string, FilterStatusBrief>>(new Map());
  const [filterEnabled, setFilterEnabled] = useState<ReadonlyMap<string, boolean>>(new Map());
  // Lot B1 — jetons de réveil instantané (device_push_tokens, 0116), sans jamais lire endpoint ni token.
  const [wakeTokens, setWakeTokens] = useState<ReadonlyMap<string, DeviceWakeInfo>>(new Map());
  // LOT 17 — fréquence des relevés par enfant (pour le sous-titre des fiches et le seuil de silence).
  const [cadences, setCadences] = useState<ReadonlyMap<string, number>>(new Map());
  const [version, setVersion] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [c, d, n, a, u, r, fs, fp, wt] = await Promise.all([
      supabase.from("children").select("*").eq("family_id", familyId).order("created_at"),
      supabase.from("devices").select("*").eq("family_id", familyId).order("created_at"),
      listNotices(familyId),
      attestedChildIds(familyId),
      supabase.from("app_update_status").select("*").eq("family_id", familyId),
      supabase.from("report_settings").select("child_id,interval_min").eq("family_id", familyId),
      supabase.from("filter_status").select("device_id,vpn_active,bypass_reason,updated_at"),
      supabase.from("filter_policy").select("child_id,enabled").eq("family_id", familyId),
      supabase.from("device_push_tokens")
        .select("device_id,provider,updated_at,last_wake_at")
        .or("and(provider.eq.webpush,endpoint.not.is.null),and(provider.neq.webpush,token.not.is.null)"),
    ]);
    if (!u.error && u.data) setUpdates(new Map((u.data as AppUpdateStatus[]).map((row) => [row.device_id, row])));
    if (!r.error && r.data) {
      setCadences(new Map((r.data as { child_id: string; interval_min: number }[]).map((row) => [row.child_id, row.interval_min])));
    }
    const devList = (!d.error && d.data ? d.data : []) as Device[];
    const devIds = new Set(devList.map((x) => x.id));
    if (!d.error) {
      if (!fs.error && fs.data) {
        const fm = new Map<string, FilterStatusBrief>();
        for (const row of fs.data as FilterStatusBrief[]) {
          if (devIds.has(row.device_id) && typeof row.vpn_active === "boolean") fm.set(row.device_id, row);
        }
        setFilterStatuses(fm);
      }
      if (!wt.error && wt.data) {
        const wm = new Map<string, DeviceWakeInfo>();
        for (const row of wt.data as DeviceWakeInfo[]) {
          if (!devIds.has(row.device_id)) continue;
          const prev = wm.get(row.device_id);
          if (!prev || row.provider === "webpush") wm.set(row.device_id, row);
        }
        setWakeTokens(wm);
      }
    }
    if (!fp.error && fp.data) {
      const pm = new Map<string, boolean>();
      for (const row of fp.data as { child_id: string; enabled: boolean }[]) {
        if (typeof row.enabled === "boolean") pm.set(row.child_id, row.enabled);
      }
      setFilterEnabled(pm);
    }
    if (c.error) setErr(errorMessage(c.error)); else { setKnown(c.data as Child[]); setErr(null); onChildrenChanged?.(); }
    if (d.error) {
      // Échec des appareils : le dire avec « Réessayer », garder la dernière liste lue, jamais « Aucun appareil ».
      setDevicesErr(errorMessage(d.error));
    } else {
      setDevicesKnown(devList);
      setDevicesErr(null);
    }
    setNotices(n);
    onNoticesChanged?.();
    setAttested(a);

    if (!d.error) {
      // Une limite par appareil, même si les autres ont envoyé des centaines de relevés.
      const nextStatuses = new Map<string, DeviceStatusBrief>();
      await Promise.all(devList.map(async (device) => {
        const { data } = await supabase.from("device_status")
          .select("device_id,is_device_owner,battery_level,is_charging,perm_notifications,created_at")
          .eq("device_id", device.id).order("created_at", { ascending: false }).limit(1);
        const row = data?.[0];
        if (row?.device_id === device.id) {
          nextStatuses.set(device.id, {
            is_device_owner: typeof row.is_device_owner === "boolean" ? row.is_device_owner : null,
            battery_level: typeof row.battery_level === "number" ? row.battery_level : null,
            is_charging: typeof row.is_charging === "boolean" ? row.is_charging : null,
            perm_notifications: typeof row.perm_notifications === "boolean" ? row.perm_notifications : null,
            created_at: typeof row.created_at === "string" ? row.created_at : null,
          });
        }
      }));
      setStatuses(nextStatuses);
    }
    setVersion((v) => v + 1);
  }, [familyId, onChildrenChanged, onNoticesChanged]);

  useEffect(() => { void refresh(); }, [refresh]);

  const identities = useMemo(() => {
    const map = new Map<string, ChildIdentity>();
    children.forEach((ch, idx) => {
      map.set(ch.id, providedIdentities?.get(ch.id) ?? defaultIdentityFor(ch, idx));
    });
    return map;
  }, [children, providedIdentities]);

  const now = Date.now();
  const reportedMap = useMemo(() => new Map([...updates].map(([id, u]) => [id, u.reported_at])), [updates]);

  const enrichedByChild = useMemo(() => {
    const map = new Map<string, EnrichedDevice[]>();
    children.forEach((ch, childOrder) => {
      const childDevs = devices.filter((d) => d.child_id === ch.id);
      const rows = deviceRows(childDevs, reportedMap, now, deviceName);
      const idn = identities.get(ch.id) ?? defaultIdentityFor(ch, 0);
      const cadenceMin = cadences.get(ch.id) ?? null;
      const policyEnabled = filterEnabled.get(ch.id) ?? true;
      const items: EnrichedDevice[] = rows.map((row) => {
        const status = statuses.get(row.device.id) ?? null;
        const update = updates.get(row.device.id) ?? null;
        const fsRow = filterStatuses.get(row.device.id) ?? null;
        const supervisionLost = !!fsRow && status?.perm_notifications === false
          && !!status.created_at && Date.parse(status.created_at) > Date.parse(fsRow.updated_at);
        const filterState: DeviceFilterState | null = fsRow
          ? (supervisionLost && policyEnabled ? "stale" : deviceFilterState(fsRow, now, policyEnabled))
          : (policyEnabled ? null : "paused");
        const signalState = deviceSignalState(row, now, cadenceMin);
        const wakeToken = wakeTokens.get(row.device.id) ?? null;
        const wakeState = deviceWakeState(row.presence, wakeToken);
        const uv = update ? deviceUpdateView(update, now) : null;
        const attention = deviceNeedsAttention(row, uv, filterState, now, cadenceMin);
        return { child: ch, childOrder, identity: idn, row, siblingRows: rows, status, update, signalState, filterState, wakeToken, wakeState, attention };
      });
      map.set(ch.id, sortDevicesAttentionFirst(items));
    });
    return map;
  }, [children, devices, reportedMap, now, identities, cadences, filterEnabled, statuses, updates, filterStatuses, wakeTokens]);

  const allEnriched = useMemo(() => {
    const flat: EnrichedDevice[] = [];
    for (const ch of children) {
      const list = enrichedByChild.get(ch.id);
      if (list) flat.push(...list);
    }
    return sortDevicesAttentionFirst(flat);
  }, [children, enrichedByChild]);

  // Enfants avec un appareil à vérifier placés en premier sur ordinateur (ordre stable sinon).
  const orderedChildren = useMemo(() => {
    return [...children].sort((a, b) => {
      const aAtt = (enrichedByChild.get(a.id) ?? []).some((x) => x.attention) ? 0 : 1;
      const bAtt = (enrichedByChild.get(b.id) ?? []).some((x) => x.attention) ? 0 : 1;
      return aAtt - bAtt;
    });
  }, [children, enrichedByChild]);

  const activeItems = allEnriched.filter((x) => !x.row.device.revoked_at);
  const attentionItems = activeItems.filter((x) => x.attention);
  const healthyItems = activeItems.filter((x) => !x.attention);
  const onlineCount = activeItems.filter((x) => x.row.presence === "active").length;
  const reinforcedCount = activeItems.filter((x) => deviceModeState(x.row.device.mode, x.status?.is_device_owner ?? null) === "reinforced").length;

  // Si le filtre « À vérifier » était sélectionné mais qu'il n'y a plus d'anomalie, revenir à « Tous ».
  const activeFilter: DeviceFilter = deviceFilter === "attention" && attentionItems.length === 0 ? "all" : deviceFilter;
  const visibleMobileDevices = useMemo(() => {
    if (activeFilter === "all") return allEnriched;
    if (activeFilter === "attention") return allEnriched.filter((x) => x.attention);
    return allEnriched.filter((x) => x.child.id === activeFilter);
  }, [allEnriched, activeFilter]);

  const selfId = members.find((m) => m.is_self)?.user_id ?? null;

  const openRevokeFor = useCallback((deviceId: string | null) => {
    setConfirmId(deviceId);
    if (deviceId) setOpenDetailsId(deviceId);
  }, []);

  const childrenFailed = known === null && err !== null;
  const devicesReady = devicesKnown !== null;
  const dataReady = known !== null && devicesReady;

  const heroTitle = (() => {
    if (!dataReady) return t("app.loading");
    if (activeItems.length === 0) return t("views.family.hero.emptyTitle");
    if (attentionItems.length === 0) return t("views.family.hero.allHealthy", { count: healthyItems.length });
    if (healthyItems.length === 0) return t("views.family.hero.onlyAttention", { count: attentionItems.length });
    return t("views.family.hero.mixed", {
      healthy: t("views.family.hero.allHealthy", { count: healthyItems.length }),
      attention: attentionItems.length,
    });
  })();

  const heroSub = (() => {
    if (!dataReady) return "";
    if (activeItems.length === 0) return t("views.family.hero.emptySub");
    if (attentionItems.length === 0) return t("views.family.hero.allHealthySub");
    const names = attentionItems.slice(0, 3).map((x) => deviceName(x.row.device)).join(", ");
    return t("views.family.hero.attentionSub", { count: attentionItems.length, names });
  })();

  const showChildrenCol = isDesktop || mobileTab === "children";
  const showAdultsCol = isDesktop || mobileTab === "adults";
  const showMobileDevices = !isDesktop && mobileTab === "devices";

  const adultsAndDrawers = (
    <div className="stack" style={{ gap: 16 }} hidden={!showAdultsCol} data-testid={!isDesktop && showAdultsCol ? "family-mobile-adults" : undefined}>
      <MembersCard familyId={familyId} onMembers={setMembersKnown} onLeft={onFamiliesChanged} />
      <details className="card family-drawer" open={hasPendingInvite} data-testid="join-drawer">
        <summary className="family-drawer-summary">
          <div style={{ minWidth: 0 }}>
            <strong>{t("views.family.drawers.joinTitle")}</strong>
            <span className="small muted">{t("views.family.drawers.joinSub")}</span>
          </div>
          <ChevronRight {...ic} className="family-drawer-chev" />
        </summary>
        <div className="family-drawer-body">
          <JoinByCode onJoined={(id, name) => (onJoined ? onJoined(id, name) : onFamiliesChanged?.())} />
        </div>
      </details>
      <details className="card family-drawer" data-testid="journal-drawer">
        <summary className="family-drawer-summary">
          <div style={{ minWidth: 0 }}>
            <strong>{t("views.family.drawers.historyTitle")}</strong>
            <span className="small muted">{t("views.family.drawers.historySub")}</span>
          </div>
          <ChevronRight {...ic} className="family-drawer-chev" />
        </summary>
        <div className="family-drawer-body">
          <Journal familyId={familyId} children={children} selfId={selfId} version={version} />
        </div>
      </details>
    </div>
  );

  return (
    <div className="stack family-page" style={{ gap: 18 }}>
      <NoticesCard notices={notices} children={children} onChanged={refresh} onOpen={onNavigate} />

      {/* Téléphone (< 768 px) — 3 onglets de navigation */}
      {!isDesktop && (
        <>
          {/* Tout code d'appairage actif reste affiché (et garde sa retenue de mise à jour) même hors onglet Enfants. */}
          {mobileTab !== "children" && Object.entries(pairingCodes).map(([cid, ticket]) => (
            !pairingBusy[cid] ? <PairingTicket key={cid} code={pairingDisplay(ticket)} expiresAt={ticket.expires_at} /> : null
          ))}
          <div className="family-mobile-tabs" role="tablist" aria-label={t("views.family.tabs.label")} data-testid="family-mobile-tabs">
            {(["devices", "children", "adults"] as const).map((tab) => {
              const tabReady = tab === "devices" ? dataReady : tab === "children" ? known !== null : membersKnown !== null;
              const count = tab === "devices" ? activeItems.length : tab === "children" ? children.length : members.length;
              const active = mobileTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`family-tab-${tab}`}
                  className={`family-tab-btn${active ? " on" : ""}`}
                  onClick={() => setMobileTab(tab)}
                >
                  {tabReady ? t(`views.family.tabs.${tab}`, { count }) : t(`views.family.tabs.${tab}NoCount`)}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Assistant « Ajouter un enfant » monté UNE seule fois : ne perd jamais sa saisie si l'écran passe 768 px.
          Masqué tant que la lecture des enfants est en échec. */}
      <div className={isDesktop ? "family-wizard-bar" : "card"} hidden={!showChildrenCol || childrenFailed}>
        <ChildWizard familyId={familyId} onCreated={refresh} />
      </div>

      {/* Synthèse d'état des appareils (maquette 2a ordinateur) — jamais affichée en échec des enfants,
          jamais de chiffre ni « Aucun appareil » pendant la lecture ou en échec des appareils. */}
      {isDesktop && !childrenFailed && (
        !dataReady && devicesErr ? (
          <ChildrenLoad failure={devicesErr} onRetry={() => { setDevicesErr(null); void refresh(); }} />
        ) : (
          <section className="family-hero" aria-labelledby="family-hero-title" data-testid="family-hero">
            <div className="family-hero-top">
              <div style={{ minWidth: 0 }}>
                <p className="family-hero-kicker">
                  {familyName ? t("views.family.hero.kickerNamed", { name: familyName }) : t("views.family.hero.kicker")}
                </p>
                <h2 id="family-hero-title" className="family-hero-title">{heroTitle}</h2>
                {heroSub && <p className="family-hero-sub">{heroSub}</p>}
              </div>
            </div>
            {dataReady && activeItems.length > 0 && (
              <div className="family-hero-pills">
                <span className="family-hero-pill is-online">
                  <span className="family-dot ok" aria-hidden="true" />
                  {t("views.family.hero.pillOnline", { online: onlineCount, total: activeItems.length })}
                </span>
                {reinforcedCount > 0 && (
                  <span className="family-hero-pill">
                    {t("views.family.hero.pillReinforced", { count: reinforcedCount })}
                  </span>
                )}
                {attentionItems.length > 0 && (
                  <span className="family-hero-pill is-warn">
                    <span className="family-dot warn" aria-hidden="true" />
                    {t("views.family.hero.pillAttention", { count: attentionItems.length })}
                  </span>
                )}
              </div>
            )}
            {dataReady && devicesErr && (
              <div className="row between" style={{ gap: 10, marginTop: 10 }} role="alert">
                <span className="msg error" style={{ margin: 0 }}>{devicesErr}</span>
                <button type="button" className="ghost" onClick={() => { setDevicesErr(null); void refresh(); }}>
                  {t("common.retry")}
                </button>
              </div>
            )}
          </section>
        )
      )}

      {/* Téléphone (< 768 px), onglet « Appareils » : petites cartes par appareil, à vérifier en premier */}
      {showMobileDevices && (
        <div className="stack" style={{ gap: 12 }} data-testid="family-mobile-devices">
          {!known ? (
            <ChildrenLoad failure={err} onRetry={() => { setErr(null); void refresh(); }} />
          ) : !devicesReady ? (
            <ChildrenLoad failure={devicesErr} onRetry={() => { setDevicesErr(null); void refresh(); }} />
          ) : (
            <>
              {err && <p className="msg error">{err}</p>}
              {devicesErr && (
                <div className="card row between" style={{ gap: 10 }} role="alert">
                  <span className="msg error" style={{ margin: 0 }}>{devicesErr}</span>
                  <button type="button" className="ghost" onClick={() => { setDevicesErr(null); void refresh(); }}>
                    {t("common.retry")}
                  </button>
                </div>
              )}
              {allEnriched.length > 0 && (
                <div className="family-filter-row" role="group" aria-label={t("views.family.filters.label")} data-testid="family-device-filters">
                  <button type="button" className={`family-filter-pill${activeFilter === "all" ? " on" : ""}`}
                    aria-pressed={activeFilter === "all"} onClick={() => setDeviceFilter("all")}>
                    {t("views.family.filters.all", { count: activeItems.length })}
                  </button>
                  {attentionItems.length > 0 && (
                    <button type="button" className={`family-filter-pill is-warn${activeFilter === "attention" ? " on" : ""}`}
                      aria-pressed={activeFilter === "attention"} data-testid="filter-attention"
                      onClick={() => setDeviceFilter("attention")}>
                      {t("views.family.filters.attention", { count: attentionItems.length })}
                    </button>
                  )}
                  {children.map((ch) => {
                    const idn = identities.get(ch.id) ?? defaultIdentityFor(ch, 0);
                    const on = activeFilter === ch.id;
                    return (
                      <button key={ch.id} type="button"
                        className={`family-filter-pill is-child${on ? " on" : ""}`}
                        style={childColorVars(idn.color)}
                        aria-pressed={on}
                        onClick={() => setDeviceFilter(ch.id)}>
                        {ch.display_name}
                      </button>
                    );
                  })}
                </div>
              )}

              {visibleMobileDevices.length === 0 && !devicesErr ? (
                <div className="card stack" style={{ gap: 12 }}>
                  <EmptyState icon={Smartphone} title={t("views.family.noDeviceTitle")}
                    hint={t("views.family.deviceCard.noDeviceMobileHint")} />
                  <div>
                    <button type="button" className="primary" onClick={() => setMobileTab("children")}>
                      {t("views.family.deviceCard.goChildrenTab")}
                    </button>
                  </div>
                </div>
              ) : (
                visibleMobileDevices.map((item) => (
                  <MobileDeviceCard
                    key={item.row.device.id}
                    item={item}
                    now={now}
                    detailsOpen={openDetailsId === item.row.device.id}
                    onToggleDetails={() => setOpenDetailsId((cur) => (cur === item.row.device.id ? null : item.row.device.id))}
                    confirming={confirmId === item.row.device.id}
                    onConfirm={openRevokeFor}
                    onRevoked={refresh}
                  />
                ))
              )}
            </>
          )}
        </div>
      )}

      {/* Grille principale : Enfants (gauche, ancre #fam-children) + Adultes & tiroirs (droite) — toujours montés pour ne jamais perdre une saisie. */}
      <div className={isDesktop ? "grid dash-wide top" : "stack"} style={isDesktop ? undefined : { gap: 16 }}
        hidden={!showChildrenCol && !showAdultsCol}>
        <section id="fam-children" className="stack" style={{ gap: 18 }} aria-label={t("views.family.childrenTitle")}
          data-testid={isDesktop ? "family-children" : "family-mobile-children"} hidden={!showChildrenCol}>
          {!known ? <ChildrenLoad failure={err} onRetry={() => { setErr(null); void refresh(); }} />
            : err && <p className="msg error">{err}</p>}
          {known?.length === 0 && (
            <div className="card">
              <EmptyState icon={Users} title={t("views.family.noChildTitle")} hint={t("views.family.noChildHint")} />
            </div>
          )}
          {orderedChildren.map((ch) => (
            <ChildCard
              key={ch.id}
              child={ch}
              identity={identities.get(ch.id) ?? defaultIdentityFor(ch, 0)}
              items={enrichedByChild.get(ch.id) ?? []}
              devicesReady={devicesReady}
              devicesErr={devicesErr}
              cadenceMin={cadences.get(ch.id) ?? null}
              needsAttestation={attested !== null && !attested.valid.has(ch.id)}
              textsUpdated={attested !== null && attested.valid.has(ch.id) && !attested.current.has(ch.id)}
              now={now}
              devicesVisible={showChildrenCol}
              pairingCode={pairingCodes[ch.id] ?? null}
              pairingBusy={!!pairingBusy[ch.id]}
              pairingErr={pairingErr[ch.id] ?? null}
              onStartPairing={() => void startPairing(ch)}
              openDetailsId={openDetailsId}
              onToggleDetails={(id) => setOpenDetailsId((cur) => (cur === id ? null : id))}
              confirmId={confirmId}
              onConfirm={openRevokeFor}
              onChanged={refresh}
            />
          ))}
        </section>
        {adultsAndDrawers}
      </div>
    </div>
  );
}

function ChildCard({
  child,
  identity,
  items,
  devicesReady,
  devicesErr,
  cadenceMin,
  needsAttestation,
  textsUpdated,
  now,
  devicesVisible,
  pairingCode: code,
  pairingBusy: busy,
  pairingErr: err,
  onStartPairing: genCode,
  openDetailsId,
  onToggleDetails,
  confirmId,
  onConfirm,
  onChanged,
}: {
  child: Child;
  identity: ChildIdentity;
  items: EnrichedDevice[];
  devicesReady: boolean;
  devicesErr: string | null;
  cadenceMin: number | null;
  needsAttestation: boolean;
  textsUpdated: boolean;
  now: number;
  devicesVisible: boolean;
  pairingCode: PairingStartResult | null;
  pairingBusy: boolean;
  pairingErr: string | null;
  onStartPairing: () => void;
  openDetailsId: string | null;
  onToggleDetails: (id: string) => void;
  confirmId: string | null;
  onConfirm: (id: string | null) => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const age = ageYears(child.birth_date);
  const headId = `child-${child.id}`;
  const ended = !!child.supervision_ended_at;
  const activeItems = items.filter((x) => !x.row.device.revoked_at);
  const currentModes = [...new Set(activeItems.map((x) => deviceModeLabel(x.row.device.mode, x.status?.is_device_owner ?? null)))];
  const canPair = !ended && !!child.birth_date && !needsAttestation;
  const intervalLabel = intervalShort(reportIntervalOf(cadenceMin != null ? { interval_min: cadenceMin } : null));
  const devicesCountLabel = !devicesReady ? null
    : activeItems.length > 0
      ? t("views.family.childMeta.deviceCount", { count: activeItems.length })
      : t("views.family.childMeta.noDevice");

  return (
    <article className="card child-card child-card-tinted" style={childColorVars(identity.color)} aria-labelledby={headId}>
      <div className="child-card-head">
        <div className="child-id">
          <ChildAvatarBadge avatar={identity.avatar} color={identity.color} ageProfile={child.age_profile} size={46} />
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <h3 id={headId} className="child-name">{child.display_name}</h3>
              <span className="child-profile-pill">
                {age != null ? `${t("views.family.age", { count: age })} · ` : ""}{ageProfileLabel(child.age_profile)}
              </span>
              {ended && <span className="badge sand">{t("views.family.edit.endedBadge")}</span>}
            </div>
            {devicesCountLabel && (
              <p className="small muted" style={{ margin: "4px 0 0" }}>
                {activeItems.length > 0
                  ? t("views.family.childMeta.devicesAndCadence", { devices: devicesCountLabel, interval: intervalLabel })
                  : t("views.family.childMeta.devicesOnly", { devices: devicesCountLabel })}
              </p>
            )}
            {!ended && currentModes.length === 1 && (
              <p className="small" style={{ margin: "2px 0 0" }} data-testid="current-mode">
                <Trans k="views.family.pairing.currentMode" params={{ mode: currentModes[0] }} tags={{ b: (c) => <b>{c}</b> }} />
              </p>
            )}
          </div>
        </div>
        <div className="child-card-actions">
          {canPair && (
            <button type="button" className={devicesReady && activeItems.length === 0 ? "primary" : "ghost"} disabled={busy} onClick={genCode} data-testid="pair-device">
              <KeyRound {...ic} size={17} />{busy ? t("common.busy") : t("views.family.pairAction")}
            </button>
          )}
          {!ended && <ChildEdit child={child} onSaved={onChanged} />}
        </div>
      </div>

      {!ended && !child.birth_date && (
        <p className="note" style={{ margin: 0 }} data-testid="birth-needed">{t("views.family.birthNeeded", { name: child.display_name })}</p>
      )}
      {!ended && !!child.birth_date && needsAttestation && <AttestBox child={child} onDone={onChanged} />}
      {!ended && !!child.birth_date && !needsAttestation && textsUpdated && <AttestBox child={child} onDone={onChanged} refresh />}

      {code && !busy && (
        <div className="stack" style={{ gap: 8 }}>
          <p className="small muted" style={{ margin: 0 }}>{t("views.family.pairing.hint")}</p>
          <PairingTicket code={pairingDisplay(code)} expiresAt={code.expires_at} />
        </div>
      )}
      {err && <p className="msg error">{err}</p>}

      {ended && items.length === 0 ? null : !devicesReady ? (
        !devicesErr ? <p className="small muted" style={{ margin: 0 }}>{t("app.loading")}</p> : null
      ) : items.length === 0 ? (
        !devicesErr ? (
          <div className="note">
            <Smartphone {...ic} />
            <div>
              <p style={{ margin: 0, fontWeight: 700, color: "var(--c-ink)" }}>{t("views.family.noDeviceTitle")}</p>
              <p style={{ margin: "4px 0 0" }}>{t("views.family.noDeviceHint", { name: child.display_name })}</p>
            </div>
          </div>
        ) : null
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {items.map((item) => (
            <DesktopDeviceCard
              key={item.row.device.id}
              item={item}
              now={now}
              visible={devicesVisible}
              detailsOpen={openDetailsId === item.row.device.id}
              onToggleDetails={() => onToggleDetails(item.row.device.id)}
              confirming={confirmId === item.row.device.id}
              onConfirm={onConfirm}
              onRevoked={onChanged}
            />
          ))}
        </div>
      )}

      {!ended && (
        <details className="family-child-settings" data-testid="child-settings-drawer">
          <summary>
            <span>
              {t("views.family.childMeta.settingsTitle")}
              <span className="muted" style={{ fontWeight: 400 }}>
                {" · "}{t("views.family.childMeta.settingsSummary", { interval: intervalLabel })}
              </span>
            </span>
            <ChevronDown {...icSm} className="family-drawer-chev" />
          </summary>
          <div className="family-child-settings-body">
            <ChildAgeNote child={child} />
            <ReportCadenceCard childId={child.id} childName={child.display_name}
              deviceIds={activeItems.map((x) => x.row.device.id)} />
          </div>
        </details>
      )}
    </article>
  );
}

function deviceName(d: Device): string { return d.label ?? d.model ?? d.platform; }

function formatEnrolled(iso: string | null, t: ReturnType<typeof useI18n>["t"], fmt: ReturnType<typeof useI18n>["fmt"]): string {
  return iso
    ? t("views.family.device.dateAt", {
      date: fmt.date(iso, { day: "2-digit", month: "2-digit" }),
      time: fmt.time(iso, { hour: "2-digit", minute: "2-digit" }),
    })
    : t("common.none");
}

function wakeBadgeClass(state: WakeState): string {
  return state === "active" ? "sage" : state === "in_progress" ? "wake-progress" : "sand";
}

function DesktopDeviceCard({
  item,
  now,
  visible,
  detailsOpen,
  onToggleDetails,
  confirming,
  onConfirm,
  onRevoked,
}: {
  item: EnrichedDevice;
  now: number;
  visible: boolean;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  confirming: boolean;
  onConfirm: (id: string | null) => void;
  onRevoked: () => void;
}) {
  const { t, fmt } = useI18n();
  const { row, status, update, signalState, filterState, wakeState, attention } = item;
  const d = row.device;
  const enrolled = formatEnrolled(d.enrolled_at, t, fmt);
  const name = row.sameName ? t("views.family.device.nameWithDate", { name: deviceName(d), date: enrolled }) : deviceName(d);
  const seen = row.lastSign ? fmtAgo(row.lastSign) : t("common.none");
  const modeState = deviceModeState(d.mode, status?.is_device_owner ?? null);
  const modeLabel = deviceModeLabel(d.mode, status?.is_device_owner ?? null);
  const summary = update ? appVersionSummary(update) : null;
  const filterIssue = deviceFilterNeedsAttention(filterState);

  const batteryText = status?.battery_level != null
    ? status.is_charging
      ? t("views.family.deviceCard.batteryCharging", { pct: status.battery_level })
      : t("views.family.deviceCard.batteryPct", { pct: status.battery_level })
    : t("common.none");

  const appText = !summary ? t("common.none")
    : summary.status === "up_to_date" ? t("views.family.deviceCard.appUpToDateShort", { code: summary.installed })
    : summary.status === "behind" ? t("views.family.deviceCard.appBehindShort", { code: summary.installed })
    : t("views.family.deviceCard.appOnlyCode", { code: summary.installed });

  const protectionText = filterState === "active" || filterState === "quiet"
    ? t("views.family.deviceCard.filterActive")
    : filterState === "paused"
      ? t("views.family.deviceCard.filterPaused")
      : filterState === "stale"
        ? t("views.family.deviceCard.filterStale")
        : filterIssue
          ? t("views.family.deviceCard.filterOff")
          : t("views.family.deviceCard.lastReportFallback", { ago: seen });

  const signalDot = signalState === "online" ? "ok" : signalState === "silent" ? "warn" : "idle";
  const signalText = signalState === "online"
    ? t("views.family.deviceCard.onlineAgo", { ago: seen })
    : signalState === "idle"
      ? t("views.family.deviceCard.idleAgo", { ago: seen })
      : t("views.family.deviceCard.silentAgo", { ago: seen });

  const wakeLabel = t(`views.family.deviceCard.wake.${wakeState}`);

  return (
    <div className={`device-card${attention ? " is-attention" : ""}${d.revoked_at ? " is-revoked" : ""}`} data-testid={visible ? "device-card" : undefined}>
      <div className="device-card-head">
        <div style={{ minWidth: 0 }}>
          <p className="device-card-name" style={{ unicodeBidi: "isolate" }}>{name}</p>
          <p className="small muted device-card-meta" data-testid="device-meta">
            {d.revoked_at ? (
              <span>{t("views.family.deviceCard.revoked")}</span>
            ) : (
              <>
                <span className={`family-dot ${signalDot}`} aria-hidden="true" />
                <span data-testid="device-presence" className={signalState === "silent" ? "tone-warn" : undefined}>
                  {signalText}
                </span>
                <span className="visually-hidden">
                  {" · "}{t("views.family.device.enrolledOn", { date: enrolled })}
                  {" · "}{t("views.family.device.lastSign", { ago: seen })}
                </span>
              </>
            )}
          </p>
        </div>
        <span className={`badge ${attention ? "sand" : modeState === "reinforced" ? "sage" : "neutral"}`}>
          {attention
            ? t("views.family.deviceCard.attentionWithMode", { mode: modeLabel })
            : t("views.family.deviceCard.modeBadge", { mode: modeLabel })}
        </span>
      </div>

      {!d.revoked_at && (
        <div className="device-metrics">
          <div className="device-metric">
            <span className="device-metric-k">{t("views.family.deviceCard.metricBattery")}</span>
            <span className="device-metric-v">{batteryText}</span>
          </div>
          <div className="device-metric" data-testid="device-app-version">
            <span className="device-metric-k">{t("views.family.deviceCard.metricApp")}</span>
            <span className={`device-metric-v${summary?.status === "behind" ? " tone-warn" : ""}`}>{appText}</span>
          </div>
          <div className="device-metric">
            <span className="device-metric-k">{t("views.family.deviceCard.metricProtection")}</span>
            <span className={`device-metric-v${filterIssue ? " tone-warn" : ""}`}>{protectionText}</span>
          </div>
          <div className="device-metric" data-testid="device-wake">
            <span className="device-metric-k">{t("views.family.deviceCard.metricWake")}</span>
            <span className={`badge ${wakeBadgeClass(wakeState)}`}>{wakeLabel}</span>
          </div>
        </div>
      )}

      {row.suggestRemoval && !confirming && (
        <p className="device-callout" data-testid="device-silent-suggest">
          {t("views.family.deviceCard.silentCallout", { ago: seen })}
        </p>
      )}

      <div className="device-card-foot">
        <span className="small muted">{t("views.family.device.enrolledOn", { date: enrolled })}</span>
        <button type="button" className="ghost device-details-btn" data-testid="device-details-toggle"
          aria-expanded={detailsOpen} aria-label={t("views.family.deviceCard.detailsLabel", { name })}
          onClick={onToggleDetails}>
          {detailsOpen ? t("views.family.deviceCard.detailsClose") : t("views.family.deviceCard.detailsOpen")}
          <ChevronDown {...icSm} className={`period-more-ic${detailsOpen ? " open" : ""}`} />
        </button>
      </div>

      {detailsOpen && (
        <DeviceDetailsPanel item={item} name={name} enrolled={enrolled} seen={seen} now={now}
          confirming={confirming} onConfirm={onConfirm} onRevoked={onRevoked} />
      )}
    </div>
  );
}

function MobileDeviceCard({
  item,
  now,
  detailsOpen,
  onToggleDetails,
  confirming,
  onConfirm,
  onRevoked,
}: {
  item: EnrichedDevice;
  now: number;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  confirming: boolean;
  onConfirm: (id: string | null) => void;
  onRevoked: () => void;
}) {
  const { t, fmt } = useI18n();
  const { child, identity, row, status, update, signalState, filterState, wakeState, attention } = item;
  const d = row.device;
  const enrolled = formatEnrolled(d.enrolled_at, t, fmt);
  const name = row.sameName ? t("views.family.device.nameWithDate", { name: deviceName(d), date: enrolled }) : deviceName(d);
  const seen = row.lastSign ? fmtAgo(row.lastSign) : t("common.none");
  const modeState = deviceModeState(d.mode, status?.is_device_owner ?? null);
  const modeLabel = deviceModeLabel(d.mode, status?.is_device_owner ?? null);
  const summary = update ? appVersionSummary(update) : null;
  const wakeLabel = t(`views.family.deviceCard.wake.${wakeState}`);
  const filterIssue = deviceFilterNeedsAttention(filterState);
  const signalDot = signalState === "online" ? "ok" : signalState === "silent" ? "warn" : "idle";
  const signalText = signalState === "online"
    ? t("views.family.deviceCard.onlineAgo", { ago: seen })
    : signalState === "idle"
      ? t("views.family.deviceCard.idleAgo", { ago: seen })
      : t("views.family.deviceCard.silentAgo", { ago: seen });

  const versionChip = !summary ? null
    : summary.status === "behind" && summary.available
      ? t("views.family.deviceCard.appBehindArrow", { code: summary.installed, available: summary.available })
      : summary.status === "up_to_date"
        ? t("views.family.deviceCard.appUpToDateShort", { code: summary.installed })
        : t("views.family.deviceCard.appOnlyCode", { code: summary.installed });

  const mobileFilterLabel = filterState === "active" || filterState === "quiet"
    ? t("views.family.deviceCard.filterActiveShort")
    : filterState === "paused"
      ? t("views.family.deviceCard.filterPaused")
      : filterState === "stale"
        ? t("views.family.deviceCard.filterStale")
        : filterIssue
          ? t("views.family.deviceCard.filterOff")
          : null;

  return (
    <article
      className={`card mobile-device-card${attention ? " is-attention" : ""}${d.revoked_at ? " is-revoked" : ""}`}
      style={childColorVars(identity.color)}
      data-testid="device-card"
    >
      <div className="mobile-device-head">
        <ChildAvatarBadge avatar={identity.avatar} color={identity.color} ageProfile={child.age_profile} size={42} />
        <div style={{ minWidth: 0, flex: "1 1 auto" }}>
          <p className="device-card-name" style={{ unicodeBidi: "isolate" }}>{name}</p>
          <p className="small muted device-card-meta" data-testid="device-meta">
            {d.revoked_at ? (
              <span>{t("views.family.deviceCard.revoked")}</span>
            ) : (
              <>
                <span className={`family-dot ${signalDot}`} aria-hidden="true" />
                <span data-testid="device-presence" className={signalState === "silent" ? "tone-warn" : undefined}>
                  {signalText}
                </span>
                <span className="visually-hidden">
                  {" · "}{t("views.family.device.enrolledOn", { date: enrolled })}
                  {" · "}{t("views.family.device.lastSign", { ago: seen })}
                </span>
              </>
            )}
          </p>
        </div>
        {attention ? (
          <span className="badge sand">{t("views.family.deviceCard.attentionBadge")}</span>
        ) : status?.battery_level != null ? (
          <span className="badge sage">{t("views.family.deviceCard.batteryPct", { pct: status.battery_level })}</span>
        ) : null}
      </div>

      {!d.revoked_at && (
        <div className="mobile-device-chips">
          <span className={`badge ${modeState === "reinforced" ? "sage" : "neutral"}`}>
            {t("views.family.deviceCard.modeBadge", { mode: modeLabel })}
          </span>
          {attention && status?.battery_level != null && (
            <span className="badge sand">
              {t("views.family.deviceCard.metricBattery")} {t("views.family.deviceCard.batteryPct", { pct: status.battery_level })}
            </span>
          )}
          {versionChip && (
            <span className={`badge ${summary?.status === "behind" ? "sand" : "neutral"}`} data-testid="device-app-version">
              {versionChip}
            </span>
          )}
          {mobileFilterLabel && (
            <span className={`badge ${filterIssue ? "sand" : "neutral"}`}>
              {mobileFilterLabel}
            </span>
          )}
          <span className={`badge ${wakeBadgeClass(wakeState)}`} data-testid="device-wake">
            {t("views.family.deviceCard.wakeChip", { state: wakeLabel })}
          </span>
        </div>
      )}

      {row.suggestRemoval && !confirming && (
        <p className="visually-hidden" data-testid="device-silent-suggest">
          {t("views.family.deviceCard.silentCallout", { ago: seen })}
        </p>
      )}

      <button
        type="button"
        className={attention ? "primary mobile-details-cta" : "ghost mobile-details-cta"}
        data-testid="device-details-toggle"
        aria-expanded={detailsOpen}
        aria-label={t("views.family.deviceCard.detailsLabel", { name })}
        onClick={onToggleDetails}
      >
        {detailsOpen
          ? t("views.family.deviceCard.detailsClose")
          : attention
            ? t("views.family.deviceCard.detailsOpenAttention")
            : t("views.family.deviceCard.detailsOpen")}
      </button>

      {detailsOpen && (
        <DeviceDetailsPanel item={item} name={name} enrolled={enrolled} seen={seen} now={now}
          confirming={confirming} onConfirm={onConfirm} onRevoked={onRevoked} />
      )}
    </article>
  );
}

function DeviceDetailsPanel({
  item,
  name,
  enrolled,
  seen,
  now,
  confirming,
  onConfirm,
  onRevoked,
}: {
  item: EnrichedDevice;
  name: string;
  enrolled: string;
  seen: string;
  now: number;
  confirming: boolean;
  onConfirm: (id: string | null) => void;
  onRevoked: () => void;
}) {
  const { t, fmt } = useI18n();
  const { child, row, siblingRows, status, update, wakeToken, wakeState } = item;
  const d = row.device;
  const isDeviceOwner = status?.is_device_owner ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const seenPhrase = row.presence === "active"
    ? t("views.family.device.seenActive", { ago: seen })
    : t("views.family.device.seenSilent", { ago: seen });
  const other = confirming ? revokeWarning(row, siblingRows, now) : null;
  const opener = useReturnFocus<HTMLButtonElement>(confirming);
  const leavesReinforced = isDeviceOwner === true;

  async function revoke() {
    setBusy(true); setErr(null);
    const { error } = await supabase.from("devices")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", d.id).is("revoked_at", null);
    setBusy(false);
    if (error) { setErr(errorMessage(error)); return; }
    onConfirm(null);
    onRevoked();
  }

  return (
    <div className="device-details-panel stack" style={{ gap: 12 }} data-testid="device-details">
      <p className="small muted" style={{ margin: 0 }}>
        {t("views.family.device.enrolledOn", { date: enrolled })}
        {" · "}{t("views.family.device.lastSign", { ago: seen })}
      </p>

      {/* État du réveil instantané (Actif / En cours / En attente) */}
      <div className="device-detail-box">
        <p style={{ margin: 0 }}>
          {t(`views.family.deviceCard.wakeDetail.${wakeState}`)}
        </p>
        {wakeToken?.last_wake_at && (
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            {t("views.family.deviceCard.wakeLastAt", { ago: fmtAgo(wakeToken.last_wake_at) })}
          </p>
        )}
      </div>

      {/* Mode Renforcé / guide USB */}
      {!d.revoked_at && d.platform === "android" && (
        isDeviceOwner === true
          ? <p className="note" role="status" style={{ margin: 0 }}>{t("views.family.usb.active")}</p>
          : <UsbGuide deviceId={d.id} onConfirmed={onRevoked} />
      )}

      {/* Mises à jour automatiques de l'application enfant */}
      {!d.revoked_at && <DeviceUpdateInfo device={d} name={name} update={update} onSent={onRevoked} />}

      {/* Retrait protégé dans Détails (Audit #5 + 2a) */}
      {!d.revoked_at && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row">
            <button type="button" className="btn-danger" ref={opener} aria-expanded={confirming}
              aria-label={t("views.family.deviceRevokeLabel", { name })}
              onClick={() => { onConfirm(confirming ? null : d.id); setErr(null); }}>
              {t("views.family.deviceRevokeConfirmButton")}
            </button>
          </div>
          {confirming && other && (
            <p className="note warn" role="alert" data-testid="device-revoke-warning" style={{ margin: 0 }}>
              {t("views.family.device.revokeWarnInService", {
                other: deviceName(other.device),
                date: formatEnrolled(other.device.enrolled_at, t, fmt),
                ago: other.lastSign ? fmtAgo(other.lastSign) : t("common.none"),
              })}{" "}
              <button type="button" className="ghost" onClick={() => onConfirm(other.device.id)}>
                {t("views.family.device.revokeOtherInstead")}
              </button>
            </p>
          )}
          {confirming && (
            <ConfirmBox question={t(leavesReinforced ? "views.family.device.revokeConfirmReinforced" : "views.family.device.revokeConfirm",
              { name: deviceName(d), date: enrolled, seen: seenPhrase, child: child.display_name })} actions={<>
              <button type="button" className="btn-danger solid" disabled={busy} onClick={revoke}>
                {busy ? t("common.busy") : t("views.family.deviceRevokeConfirmButton")}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => onConfirm(null)}>
                {t("views.family.deviceRevokeCancel")}
              </button>
            </>} />
          )}
          {err && <p className="msg error">{err}</p>}
        </div>
      )}
    </div>
  );
}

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

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div>
        <button className="ghost" type="button" ref={opener} aria-expanded={open}
          onClick={() => setStep(open ? 0 : 1)}>{t(open ? "views.family.usb.close" : "views.family.usb.start")}</button>
      </div>
      {open && (
        <div className="note stack" style={{ gap: 10 }}>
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
        </div>
      )}
    </div>
  );
}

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
    onSent();
  }

  return (
    <div className="update-info">
      <p>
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

function PairingTicket({ code, expiresAt }: { code: string; expiresAt: string }) {
  const { t, fmt } = useI18n();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const expired = useExpired(expiresAt);
  useReloadHold(!expired);
  const digitsRef = useRef<HTMLParagraphElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const groups = pairingGroups(code);

  async function copy() {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(code); ok = true; }
    } catch { /* API refusée : repli ci-dessous */ }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = code; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch { ok = false; }
    }
    if (!ok && digitsRef.current) {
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
      <span className="visually-hidden" aria-live="polite">
        {state === "copied" ? t("views.family.pairing.copiedAnnounce")
          : state === "failed" ? t("views.family.pairing.copyFallback")
          : expired ? t("views.family.pairing.expired") : ""}
      </span>
    </div>
  );
}
