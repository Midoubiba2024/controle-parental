import { createElement, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { Session } from "@supabase/supabase-js";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft, ArrowRight, Bell, Blocks, CalendarClock, ChevronDown, Clock3, Funnel, HelpCircle, House, Inbox, Gauge, Lock, LogOut, MapPin,
  Menu, MessageCircle, Monitor, Moon, Phone, Settings, ShieldAlert, ShieldCheck, Sun, TriangleAlert, UserPlus, UserRoundCheck, Users, X,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { NavigationContext, useDashboardSteps } from "../lib/navigationSteps";
import { useTheme } from "../lib/theme";
import { useMedia } from "../lib/media";
import { flushAppearance } from "../lib/appearanceSync";
import { FLASH_EVENT, type Flash } from "../lib/flash";
import { useShowSosCard } from "../lib/sosCard";
import { useStickyHeights } from "../lib/stickyHeights";
import { useObservation } from "../lib/observation";
import { useFamilyGlance } from "../lib/familyState";
import { useOpenSos } from "../lib/sosWatch";
import { useWatchBeat } from "../lib/watchBeat";
import { latestActiveDevice } from "../lib/devices";
import { statusAge } from "../lib/reports";
import { protectionState, type ProtectionKey } from "../lib/protection";
import { useDeviceReportState, useRefreshAllReports, useRefreshReport, useReportInterval, type AllRefreshState, type NamedRefreshTarget, type RefreshState } from "../lib/refreshReport";
import { RefreshReportButton, refreshAllMessage, refreshMessage, type RefreshHandle } from "./RefreshReport";
import { MessageZone, ZoneMessage } from "./MessageZone";
import { ReportPill } from "./ReportPill";
import { AlertSubjects } from "../lib/alertSubjects";
import { alertView, isAlertType, loadCapabilities, useAlerts } from "../lib/alerts";
import { receivingHere, registerServiceWorker, syncSubscription, unsubscribeThisDevice, usePushReminder } from "../lib/push";
import { SosAlarm } from "./SosAlarm";
import { ClockShiftNotice } from "./ClockShiftNotice";
import { errorMessage, Trans, useI18n } from "../i18n";
import { ViewErrorBoundary } from "./ErrorBoundary";
import { updateForMissingCode } from "../lib/appUpdate";
import { reportSensitiveView, resetSensitiveViews } from "../lib/family";
import { pickId, readOverviewAll, readSelection, rememberedChild, rememberOverviewAll, rememberSelection } from "../lib/selectionMemory";
import { useDraftScope } from "../lib/inputGuard";
import { ChildrenLoad } from "./ChildrenLoad";
import { pendingInvite } from "../lib/inviteLink";
import { JoinByCode } from "./family/Members";
import { ViewSkeleton } from "./Ui";
import { HeaderDate } from "./HeaderDate";
import { ConsoleVersionShort, useConsoleVersionLabel } from "./ConsoleVersion";
import { HelpTooltipLayer } from "./HelpTooltipLayer";
import { ChildBar, ChildContextBanner } from "./ChildAvatar";
import { defaultIdentityFor, useChildrenIdentities } from "../lib/childIdentityUi";
import { ic, Logo } from "./icons";
import { demanderPartie } from "./settings/parties";
import type { Child, Device, DeviceReportState, DeviceStatus, Family } from "../lib/types";
import { findLinkedSos } from "../lib/sosLink";

/* --- Vues chargées À LA DEMANDE (un chunk par vue) ------------------------ */
// Le premier écran ne télécharge que la coquille + la vue active ; Leaflet n'est
// chargé que par Localisation / Sécurité.
// Un chunk disparu (nouvelle version publiée) fait passer la console à cette version,
// si elle répond ; un échec réseau ponctuel est retenté une fois ; à défaut,
// ViewErrorBoundary propose « Réessayer » / « Recharger ».
// Chaque vue est un composant STABLE qui rend un React.lazy interne ; après un
// échec, `resetFailedViews()` (bouton « Réessayer ») recrée ce lazy — React.lazy
// mémorise sinon sa promesse rejetée et l'échec serait définitif.
const failedResets = new Set<() => void>();
export function resetFailedViews() {
  for (const reset of [...failedResets]) reset();
  failedResets.clear();
}
function named<K extends string, P extends object>(load: () => Promise<Record<K, ComponentType<P>>>, name: K) {
  const make = () => lazy(() => load().catch(() => updateForMissingCode().then(load))
    .then((m) => {
      const C: ComponentType<P> | undefined = (m as Partial<Record<K, ComponentType<P>>> | undefined)?.[name];
      if (!C) throw new Error(`Vue introuvable dans le module : ${name}`);
      return { default: C };
    })
    .catch((e: unknown) => { failedResets.add(reset); throw e; }));
  let Current = make();
  const reset = () => { Current = make(); };
  // Cast : createElement ne sait pas relier un P générique à ses attributs (ref, key).
  return function View(props: P) { return createElement(Current as unknown as ComponentType<P>, props); };
}
const OverviewView = named(() => import("./views/OverviewView"), "OverviewView");
const ScreenTimeView = named(() => import("./views/ScreenTimeView"), "ScreenTimeView");
const ApplicationsView = named(() => import("./views/ApplicationsView"), "ApplicationsView");
const CallsView = named(() => import("./views/CallsView"), "CallsView");
const FamilyView = named(() => import("./views/FamilyView"), "FamilyView");
const RulesView = named(() => import("./views/RulesView"), "RulesView");
const RequestsView = named(() => import("./views/RequestsView"), "RequestsView");
const MessagesView = named(() => import("./views/MessagesView"), "MessagesView");
const LocationView = named(() => import("./views/LocationView"), "LocationView");
const SecurityView = named(() => import("./views/SecurityView"), "SecurityView");
const FilteringView = named(() => import("./views/FilteringView"), "FilteringView");
const SafetyView = named(() => import("./views/SafetyView"), "SafetyView");
const PrivacyView = named(() => import("./views/PrivacyView"), "PrivacyView");
const SettingsView = named(() => import("./views/SettingsView"), "SettingsView");
const AlertsView = named(() => import("./views/AlertsView"), "AlertsView");

export type View =
  | "overview" | "screen" | "apps" | "calls" | "rules" | "filter"
  | "location" | "security" | "wellbeing" | "alerts" | "requests" | "messages" | "family" | "privacy" | "settings";

// Navigation en 4 sections titrées. Libellés : nav.<vue> ; sections :
// dashboard.navSections.<section> ; titres de page : dashboard.viewTitle.<vue>.
const NAV: { section: "follow" | "protect" | "exchange" | "account"; items: { key: View; icon: LucideIcon }[] }[] = [
  { section: "follow", items: [
    { key: "overview", icon: Gauge },
    { key: "alerts", icon: Bell },
    { key: "screen", icon: Clock3 },
    { key: "apps", icon: Blocks },
    { key: "calls", icon: Phone },
  ] },
  { section: "protect", items: [
    { key: "rules", icon: CalendarClock },
    { key: "filter", icon: Funnel },
    { key: "location", icon: MapPin },
    { key: "security", icon: ShieldAlert },
    { key: "wellbeing", icon: UserRoundCheck },
  ] },
  { section: "exchange", items: [
    { key: "requests", icon: Inbox },
    { key: "messages", icon: MessageCircle },
  ] },
  { section: "account", items: [
    { key: "family", icon: Users },
    { key: "privacy", icon: Lock },
    { key: "settings", icon: Settings },
  ] },
];
const VIEW_ICON = Object.fromEntries(NAV.flatMap((s) => s.items.map((i) => [i.key, i.icon]))) as Record<View, LucideIcon>;
const VIEW_SECTION = Object.fromEntries(NAV.flatMap((s) => s.items.map((i) => [i.key, s.section]))) as Record<View, "follow" | "protect" | "exchange" | "account">;
const ALL_VIEWS = NAV.flatMap((s) => s.items.map((i) => i.key));

// Même seuil que le tiroir dans styles.css (dont iPhone en paysage).
const MOBILE_QUERY = "(max-width: 900px), (max-height: 500px)";
// Assez de place pour la barre complète (famille, enfant, « Actualiser » et sa phrase). Même seuil dans styles.css (.wide).
const WIDE_BAR_QUERY = "(min-width: 1024px) and (min-height: 501px)";
const MINUTE = 60_000;
/** Même liste à chaque rendu tant que les enfants ne sont pas lus. */
const NO_CHILDREN: Child[] = [];

/** `onEnableMfa` : présent tant que la double authentification n'est pas activée (rappel discret). */
export function Dashboard({ session, onEnableMfa, notice, onNoticeShown }: {
  session: Session; onEnableMfa?: () => void;
  /** Message à afficher en haut de la console à l'arrivée (LOT 15). */
  notice?: Flash | null; onNoticeShown?: () => void;
}) {
  const { t, fmt } = useI18n();
  // LOT 24 — numéro et date d'édition de la console (pied du menu). Lu ici, avec les autres
  // crochets : jamais après un retour anticipé (« Chargement… », erreur, première famille).
  const consoleVersion = useConsoleVersionLabel();
  const [invited] = useState(() => pendingInvite() !== null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [familyId, setFamilyId] = useState<string | null>(null);
  // LOT 35 — enfants LUS, avec leur famille : tant que ceux de la famille affichée ne le
  // sont pas, la liste est vide mais on ne sait pas s'il y en a (≠ « aucun enfant »).
  const [childrenOf, setChildrenOf] = useState<{ family: string; list: Child[] } | null>(null);
  const [childrenFailure, setChildrenFailure] = useState<{ family: string; message: string } | null>(null);
  const childrenRead = childrenOf !== null && childrenOf.family === familyId;
  const children = childrenRead ? childrenOf.list : NO_CHILDREN;
  const [childId, setChildId] = useState<string | null>(null);
  // Accueil court sur « Tous » dès qu'il y a au moins 2 enfants (décision parent), mémorisé dans l'onglet.
  const [allOverview, setAllOverview] = useState<boolean>(() => readOverviewAll());
  // Focus clavier : Entrée sur une carte enfant → bandeau de contexte ; retour sur « Tous » → carte de cet enfant.
  const [focusBanner, setFocusBanner] = useState(false);
  const [focusCardId, setFocusCardId] = useState<string | null>(null);
  const lastCardChildRef = useRef<string | null>(null);
  const clearFocusBanner = useCallback(() => setFocusBanner(false), []);
  const clearFocusCard = useCallback(() => setFocusCardId(null), []);
  const identities = useChildrenIdentities(children);
  // Onglet mémorisé entre rafraîchissements (évite de « perdre » la vue Famille au
  // rechargement — les données ne sont jamais perdues, seul l'onglet actif change).
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem("cp.view") as View | null;
      return saved && ALL_VIEWS.includes(saved) ? saved : "overview";
    } catch { return "overview"; }
  });
  const steps = useDashboardSteps(view, familyId, childId, setView, setChildId);
  const [loading, setLoading] = useState(true);
  const [focusSos, setFocusSos] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [theme, cycleTheme] = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [helpMode, setHelpMode] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  // LOT 31 — bandeau du haut : sa hauteur (et celle de l'alerte SOS) cale ce qui est fixe.
  const [topbar, setTopbar] = useState<HTMLElement | null>(null);
  // Ordinateur : la barre du haut porte tout (famille, enfant, « Actualiser » et sa phrase), sur toutes les pages.
  const wide = useMedia(WIDE_BAR_QUERY);
  useStickyHeights(topbar);
  const [sosRequest, setSosRequest] = useState(0);
  useShowSosCard(sosRequest, topbar);
  // Horloge de la coquille : « relevé il y a X min » et fraîcheur restent justes.
  const [now, setNow] = useState(() => Date.now());
  const [pendingCount, setPendingCount] = useState(0);
  // Incrémenté par RequestsView après une réponse : le badge se met à jour aussitôt.
  const [requestsVersion, setRequestsVersion] = useState(0);
  // LOT 15 : notes d'âge non lues (18 ans, fin de supervision, allègement,
  // position conservée…) — pastille sur « Famille » et bandeau sur la vue
  // d'ensemble, sinon elles ne se voyaient que dans la page Famille.
  const [notices, setNotices] = useState<{ kind: string; child_id: string }[]>([]);
  const [noticesVersion, setNoticesVersion] = useState(0);
  const onNoticesChanged = useCallback(() => setNoticesVersion((v) => v + 1), []);
  const onRequestsChanged = useCallback(() => setRequestsVersion((v) => v + 1), []);

  // LOT 15 : l'écran « Chargement… » ne remplace la console qu'au PREMIER
  // chargement ; une relecture (famille rejointe, quittée) garde la page affichée
  // et ses messages. `select` : famille à afficher ensuite (celle qu'on rejoint).
  const familiesLoaded = useRef(false);
  const loadFamilies = useCallback(async (select?: string) => {
    if (!familiesLoaded.current) setLoading(true);
    // On ne retombe sur une liste vide (→ écran « Créer une famille ») QUE sur un
    // succès. Une erreur (réseau/RLS) ne doit pas masquer les familles existantes.
    const { data, error } = await supabase.from("families").select("id,name,created_at").order("created_at");
    if (error) { setError(errorMessage(error)); setLoading(false); return; }
    const list = (data ?? []) as Family[];
    familiesLoaded.current = true;
    setFamilies(list);
    // Famille demandée (famille rejointe) si elle existe ; sinon la courante si elle
    // existe encore ; sinon (adresse d'une notification, famille quittée) celle affichée
    // avant un rechargement (LOT 35), ou la première.
    const asked = select && list.some((f) => f.id === select) ? select : null;
    const kept = readSelection()?.family;
    setFamilyId((cur) => asked ?? pickId(cur, kept, list));
    setError(null);
    setLoading(false);
  }, []);
  // Messages éphémères en haut de la console (famille rejointe, mot de passe changé, effacement…).
  // Une réussite remplace la précédente, jamais une erreur encore ouverte ; le même texte redit est
  // un message NOUVEAU (`id`) : annoncé, et affiché 8 s de plus.
  const [notes, setNotes] = useState<(Flash & { id: number })[]>([]);
  const lastNote = useRef(0);
  const showMessage = useCallback((m: Flash) => {
    const id = ++lastNote.current;
    setNotes((cur) => [...cur.filter((x) => x.tone !== "ok" && x.text !== m.text), { ...m, id }]);
  }, []);
  useEffect(() => { if (notice) { showMessage(notice); onNoticeShown?.(); } }, [notice, onNoticeShown, showMessage]);
  useEffect(() => {
    const on = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === "string" && text) showMessage({ tone: "ok", text });
    };
    window.addEventListener(FLASH_EVENT, on);
    return () => window.removeEventListener(FLASH_EVENT, on);
  }, [showMessage]);
  const onJoined = useCallback((id: string, name: string) => {
    showMessage({ tone: "ok", text: t("views.family.join.done", { name }) });
    void loadFamilies(id);
  }, [loadFamilies, showMessage, t]);
  const refreshFamilies = useCallback(() => { void loadFamilies(); }, [loadFamilies]);

  const childrenOfRef = useRef(childrenOf);
  childrenOfRef.current = childrenOf;
  const childrenRequest = useRef(0);
  const loadChildren = useCallback(async () => {
    const request = ++childrenRequest.current;
    if (!familyId) return;
    const { data, error } = await supabase.from("children").select("*").eq("family_id", familyId).order("created_at");
    // Famille changée ou relecture plus récente entre-temps : cette réponse ne vaut plus.
    if (request !== childrenRequest.current) return;
    if (error) {
      // Enfants déjà lus : la page reste affichée, avec un message ; sinon l'échec prend sa place.
      const known = childrenOfRef.current;
      if (known?.family !== familyId) { setChildrenFailure({ family: familyId, message: errorMessage(error) }); return; }
      setChildId((cur) => pickId(cur, null, known.list));
      setError(errorMessage(error));
      return;
    }
    const list = (data ?? []) as Child[];
    setChildrenOf({ family: familyId, list });
    setChildrenFailure(null);
    // Enfant choisi ou désigné par une notification ; sinon celui affiché avant un
    // rechargement (LOT 35) ; sinon le premier. Toujours un enfant de CETTE liste.
    const kept = rememberedChild(familyId);
    setChildId((cur) => pickId(cur, kept, list));
    setError(null);
  }, [familyId]);
  const retryChildren = () => { setChildrenFailure(null); void loadChildren(); };

  // --- LOT 14 : alertes de la famille (cloche + page), service worker ---------
  const alerts = useAlerts(familyId, drawerOpen);
  const openNotification = alerts.setTarget;
  // Rappel discret : notifications autorisées, mais cet appareil ne reçoit pas les
  // alertes de ce compte (aucun abonnement créé sans geste ; règles dans lib/push).
  const pushHint = usePushReminder(session.user.id, view);
  const offerPushHint = pushHint.offer;
  const familiesRef = useRef<Family[]>([]);
  familiesRef.current = families;
  const loadFamiliesRef = useRef(loadFamilies);
  loadFamiliesRef.current = loadFamilies;
  const openTarget = useCallback((v: View, targetFamily: string | null, targetChild: string | null) => {
    // Famille sélectionnée puis VÉRIFIÉE par loadFamilies (famille rejointe après le
    // chargement : elle est rechargée ; famille inconnue ou quittée : la première).
    const known = familiesRef.current;
    if (targetFamily) {
      setFamilyId(targetFamily);
      if (known.length > 0 && !known.some((f) => f.id === targetFamily)) void loadFamiliesRef.current();
    }
    if (targetChild) { setChildId(targetChild); setAllOverview(false); }
    setView(v);
    // Comme go(). Pour un SOS, sa fiche passe en premier : la page descend jusqu'à elle si elle ne se voit pas.
    window.scrollTo(0, 0);
    if (v === "security") setSosRequest((n) => n + 1);
  }, []);
  useEffect(() => {
    void registerServiceWorker()
      .then(() => loadCapabilities())
      .then(async (caps) => offerPushHint(await syncSubscription(caps.vapid_public_key), caps.push_ready));
    // Clic sur une notification : la console ouverte va à la page concernée.
    const open = (type: unknown, family: unknown, child: unknown, id?: unknown) => {
      if (typeof id === "string" && typeof family === "string") {
        openNotification({ kind: "notification", id, family, child: typeof child === "string" ? child : null });
      }
      openTarget(isAlertType(type) ? alertView(type) : "alerts",
        typeof family === "string" ? family : null, typeof child === "string" ? child : null);
    };
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; alertType?: unknown; alertId?: unknown; familyId?: unknown; childId?: unknown } | null;
      if (d?.type === "cp-open-alert") open(d.alertType, d.familyId, d.childId, d.alertId);
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    // Console ouverte PAR la notification : cible passée dans l'adresse, puis retirée.
    const params = new URLSearchParams(window.location.search);
    if (params.has("alert")) {
      // LOT 20 — lien d'un SMS / WhatsApp de SOS : la fiche de CE SOS s'ouvre.
      const sos = params.get("sos");
      if (sos) {
        setFocusSos(sos);
        const family = params.get("family");
        const child = params.get("child");
        if (family && child) openNotification({ kind: "detail", family, child, table: "sos_events", id: sos });
      }
      open(params.get("alert"), params.get("family"), params.get("child"), params.get("alert_id"));
      // Lien court : la page SOS est déjà ouverte ; le SOS retrouvé, c'est celle de SON enfant.
      if (sos && !params.get("child")) {
        void findLinkedSos(sos).then((found) => {
          if (!found) return;
          setFocusSos(found.id);
          openNotification({ kind: "detail", family: found.family_id, child: found.child_id, table: "sos_events", id: found.id });
          open("sos", found.family_id, found.child_id);
        });
      }
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
    return () => navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, [openTarget, offerPushHint, openNotification]);

  useEffect(() => { void loadFamilies(); }, [loadFamilies]);
  // LOT 15 : la famille courante a disparu (départ, suppression) → retour à la première.
  useEffect(() => {
    if (familyId && families.length > 0 && !families.some((f) => f.id === familyId)) setFamilyId(families[0].id);
    if (families.length === 0 && familyId && !loading) setFamilyId(null);
  }, [families, familyId, loading]);
  // LOT 15 (K3) : l'ouverture d'une page sensible est inscrite au journal (serveur
  // limité à une entrée par 30 min). Carte, historique des sites, alertes ado, appels.
  // Pas d'entrée « alertes de bien-être » pour un jeune enfant : la page n'en montre pas.
  const viewerId = session.user.id;
  useEffect(() => {
    const young = children.find((c) => c.id === childId)?.age_profile === "young_child";
    if (view === "wellbeing" && young) return;
    reportSensitiveView(view, childId, viewerId);
  }, [view, childId, viewerId, children]);
  useEffect(() => () => resetSensitiveViews(), [viewerId]);
  useEffect(() => { void loadChildren(); }, [loadChildren]);
  // Enfant demandé absent de la liste déjà lue (ajouté depuis par l'autre parent, ou
  // retiré) : elle est relue, puis loadChildren choisit un enfant qui y figure.
  const unknownChild = childrenRead && childId !== null && !children.some((c) => c.id === childId);
  useEffect(() => { if (unknownChild) void loadChildren(); }, [unknownChild, loadChildren]);
  useEffect(() => { try { localStorage.setItem("cp.view", view); } catch { /* ignore */ } }, [view]);
  // LOT 35 — gardés d'un rechargement à l'autre de cet onglet (mise à jour automatique) :
  // la famille et l'enfant affichés, et un texte non envoyé, rendu à cet enfant seulement.
  useEffect(() => { rememberSelection(familyId, childId); }, [familyId, childId]);
  useEffect(() => { rememberOverviewAll(allOverview); }, [allOverview]);
  useDraftScope(view, familyId, childId);
  // Changer de vue relance aussi les vues paresseuses en échec (nouvel import).
  useEffect(() => { resetFailedViews(); }, [view]);

  // --- Demandes en attente (badge de navigation) : simple comptage, même table
  // et même RLS que RequestsView. Relu au changement de vue, chaque minute et
  // après chaque réponse donnée dans la vue Demandes.
  useEffect(() => {
    let active = true;
    if (!familyId) { setPendingCount(0); return; }
    void (async () => {
      const { count, error } = await supabase.from("requests").select("id", { count: "exact", head: true })
        .eq("family_id", familyId).eq("status", "pending");
      if (active && !error) setPendingCount(count ?? 0);
    })();
    return () => { active = false; };
  }, [familyId, view, now, requestsVersion]);
  useEffect(() => {
    let active = true;
    if (!familyId) { setNotices([]); return; }
    void (async () => {
      const { data, error } = await supabase.from("child_notices").select("kind,child_id")
        .eq("family_id", familyId).is("dismissed_at", null);
      if (active && !error) setNotices((data ?? []) as { kind: string; child_id: string }[]);
    })();
    return () => { active = false; };
  }, [familyId, view, noticesVersion]);
  const urgentNotices = notices.filter((n) => ["location_review", "majority_soon", "majority_reached", "settings_reconciled"].includes(n.kind));

  // --- Tiroir mobile : Échap / voile ferment, focus piégé puis rendu ---------
  const closeDrawer = useCallback(() => {
    // Lever `inert` AVANT de rendre le focus : un élément inerte ne le reçoit pas.
    mainRef.current?.removeAttribute("inert");
    setDrawerOpen(false);
    // Bouton du bandeau fixe, donc toujours à l'écran : lui rendre le focus ne fait rien défiler.
    menuBtnRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!drawerOpen) return;
    const panel = sidebarRef.current;
    const focusables = () => Array.from(panel?.querySelectorAll<HTMLElement>(
      "button:not([disabled]), a[href], select, input, [tabindex]:not([tabindex='-1'])") ?? []);
    // Le contenu derrière le tiroir devient inerte (ni focus, ni lecteur d'écran),
    // puis le focus va au premier élément du tiroir.
    const main = mainRef.current;
    main?.setAttribute("inert", "");
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeDrawer(); return; }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      const inside = panel?.contains(document.activeElement);
      if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Repasser en grand écran ferme le tiroir (sinon le défilement resterait bloqué).
    const mq = window.matchMedia(MOBILE_QUERY);
    const onMq = () => { if (!mq.matches) setDrawerOpen(false); };
    mq.addEventListener("change", onMq);
    return () => {
      main?.removeAttribute("inert");
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      mq.removeEventListener("change", onMq);
    };
  }, [drawerOpen, closeDrawer]);

  const obs = useObservation(childId);
  // Veille des SOS : une seule lecture, pour le bandeau et pour l'accueil.
  const sosWatch = useOpenSos();
  // Accueil : état d'un coup d'œil et enfants côte à côte.
  const glance = useFamilyGlance({ enabled: view === "overview" && childrenRead, familyId, children, childId, obs, alerts, sos: sosWatch, pending: pendingCount });
  // LOT 30 — application ouverte : relevé du téléphone chaque minute, données relues à chaque relevé.
  // Parent actif, sur n'importe quelle page : le téléphone relève aussi ses commandes toutes les 3 s.
  const direct = useWatchBeat(childId, view === "rules", obs);
  const reloadObs = obs.reload;
  // LOT 17 — fréquence des relevés de l'enfant (relue à chaque relecture) et
  // « Actualiser maintenant » (appareil actif le plus récent de l'enfant affiché).
  const reportInterval = useReportInterval(childId, obs.fetchedAt);
  const reportStates = useDeviceReportState(childId, obs.fetchedAt);
  const refreshDevice = obs.loading ? null : latestActiveDevice(obs.devices);
  const refreshTarget = useMemo(
    () => (familyId && childId && refreshDevice && refreshDevice.child_id === childId
      ? { familyId, childId, deviceId: refreshDevice.id } : null),
    [familyId, childId, refreshDevice],
  );
  const refresh = useRefreshReport(refreshTarget, reloadObs);
  const reloadGlance = glance.reload;
  const reloadAll = useCallback(() => { reloadObs(); reloadGlance(); }, [reloadObs, reloadGlance]);
  const allRefreshTargets = useMemo<NamedRefreshTarget[]>(() => {
    if (!familyId) return [];
    return children
      .map((c) => {
        const dev = latestActiveDevice(glance.devices.filter((d) => d.child_id === c.id));
        return dev ? { familyId, childId: c.id, childName: c.display_name, deviceId: dev.id } : null;
      })
      .filter((x): x is NamedRefreshTarget => x !== null);
  }, [familyId, children, glance.devices]);
  const refreshAll = useRefreshAllReports(allRefreshTargets, reloadAll);
  // Réponse d'« Actualiser » fermée, ou réussite effacée : l'état change à chaque étape, la
  // suivante s'affiche donc.
  const [closedRefresh, setClosedRefresh] = useState<RefreshState | null>(null);
  const [closedRefreshAll, setClosedRefreshAll] = useState<AllRefreshState | null>(null);

  // LOT 31 — `obs.error` s'efface au début de CHAQUE relecture : affiché tel quel, le message
  // clignoterait. Il reste donc jusqu'à une lecture réussie, et un échec déjà fermé par le parent
  // ne revient pas à la relecture suivante. Un autre enfant repart de zéro.
  const [readError, setReadError] = useState<{ text: string; closed: boolean } | null>(null);
  useEffect(() => { setReadError(null); }, [childId]);
  useEffect(() => {
    const text = obs.error;
    if (text) setReadError((cur) => (cur?.text === text ? cur : { text, closed: false }));
    else if (!obs.loading && !obs.refreshing) setReadError(null);
  }, [obs.error, obs.loading, obs.refreshing]);
  // Réseau coupé : la famille et l'enfant échouent souvent avec le même texte, dit une seule fois.
  const failures = [...new Set([error, readError?.closed ? null : readError?.text])].filter((e): e is string => !!e);
  const closeFailure = (text: string) => {
    setError((cur) => (cur === text ? null : cur));
    setReadError((cur) => (cur?.text === text ? { ...cur, closed: true } : cur));
  };

  // Tic d'une minute : l'heure seulement (« il y a X min »). Retour au premier plan
  // (iPhone : onglet repris, page restaurée depuis le cache) : l'heure ET les données,
  // relecture complète. Entre les deux, les données sont relues à chaque nouveau relevé
  // du téléphone (lib/watchBeat.ts).
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), MINUTE);
    // Relecture EN ARRIÈRE-PLAN (obs.refreshing) : aucune vue n'est démontée,
    // la saisie et le défilement en cours sont conservés.
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      reloadObs();
    };
    // pageshow : seulement une page restaurée du cache (bfcache) ; au premier
    // affichage, les données viennent d'être lues.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) wake(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [reloadObs]);

  if (loading) return <div className="center muted">{t("app.loading")}</div>;
  // En cas d'erreur de chargement sans aucune famille connue, afficher l'erreur
  // (et proposer de réessayer) plutôt que l'écran « Créer une famille » à tort.
  if (error && families.length === 0) {
    return (
      <div className="center">
        <div className="card" style={{ width: "min(420px, 100%)" }}>
          <h2>{t("dashboard.loadFailed")}</h2>
          <p className="msg error" style={{ marginBottom: 8 }}>{error}</p>
          <p className="muted small" style={{ margin: "0 0 16px" }}>{t("dashboard.offlineReassure")}</p>
          <button onClick={() => { setError(null); familiesLoaded.current = false; void loadFamilies(); }}>{t("dashboard.retry")}</button>
        </div>
      </div>
    );
  }
  if (families.length === 0) {
    return (
      <div className="center" style={{ padding: "24px 16px" }}>
        <div className="stack" style={{ gap: 20, width: "min(420px, 100%)" }}>
          {/* LOT 15 : un second parent invité rejoint une famille existante. Venu par un lien
              d'invitation : en premier, pour ne pas créer une autre famille par erreur. */}
          {invited && <div className="card"><JoinByCode onJoined={onJoined} /></div>}
          <CreateFamily onCreated={refreshFamilies} />
          {!invited && <div className="card"><JoinByCode onJoined={onJoined} /></div>}
        </div>
      </div>
    );
  }

  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeTitle = t(`dashboard.theme.${theme}`);
  const PageIcon = VIEW_ICON[view];
  const currentChild = children.find((c) => c.id === childId) ?? null;
  const currentChildIndex = currentChild ? children.findIndex((c) => c.id === currentChild.id) : 0;
  const currentIdentity = currentChild
    ? (identities.get(currentChild.id) ?? defaultIdentityFor(currentChild, currentChildIndex))
    : null;
  const currentFamily = families.find((f) => f.id === familyId) ?? null;
  const hasMultipleChildren = children.length >= 2;
  const inAllOverview = view === "overview" && hasMultipleChildren && allOverview;
  // Vues sans enfant sélectionné : Famille, Demandes (toute la famille), Réglages, Alertes.
  const familyWide = view === "family" || view === "requests" || view === "settings" || view === "alerts";
  // Sur Famille, la page concerne toute la famille : la barre d'enfants est masquée sur ordinateur comme sur téléphone.
  const showChildPicker = children.length > 0 && view !== "family" && (wide || !familyWide);
  const showChildBanner = !!currentChild && !!currentIdentity && !familyWide && !inAllOverview;
  const unreadFailure = !childrenRead && childrenFailure?.family === familyId ? childrenFailure.message : null;

  const youngChild = currentChild?.age_profile === "young_child";
  const refreshNote = refreshMessage(refresh.state, { t, fmt });
  const refreshAllNote = refreshAllMessage(refreshAll.state, { t, fmt });

  const selectAllChildren = () => {
    const returnTo = lastCardChildRef.current ?? childId;
    setAllOverview(true);
    if (returnTo) setFocusCardId(returnTo);
    if (view !== "overview") {
      steps.root("overview", childId);
      setView("overview");
    }
    if (drawerOpen) closeDrawer();
    window.scrollTo(0, 0);
  };
  const selectOneChild = (id: string, fromCard = false) => {
    if (fromCard) {
      lastCardChildRef.current = id;
      setFocusBanner(true);
    } else {
      lastCardChildRef.current = id;
    }
    setAllOverview(false);
    setChildId(id);
  };

  // Famille dans la barre fixe sur ordinateur ; barre « Tous » + enfants en pleine largeur dessous
  // pour n'en couper aucun (2, 3, 4+ enfants ou prénoms longs).
  const familyControl = families.length > 1 ? (
    <div className="picker">
      <label htmlFor="family-picker">{t("dashboard.familyLabel")}</label>
      <select id="family-picker" value={familyId ?? ""}
        onChange={(e) => { setFamilyId(e.target.value); setChildId(null); setAllOverview(true); }}>
        {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
    </div>
  ) : currentFamily && (
    <span className="family-tag" title={t("dashboard.familyBadgeTitle")}>
      <span className="ic" aria-hidden="true"><House {...ic} size={18} strokeWidth={2} /></span>
      <span className="visually-hidden">{t("dashboard.familyBadgeTitle")} : </span>
      <span className="name">{currentFamily.name}</span>
    </span>
  );
  const childBar = showChildPicker && (
    <ChildBar
      children={children}
      identities={identities}
      childId={childId}
      allActive={inAllOverview}
      showAll={hasMultipleChildren}
      onSelectAll={selectAllChildren}
      onSelectChild={(id) => selectOneChild(id)}
    />
  );
  // La ligne du prochain relevé, juste sous « Actualiser » (masquée en mode « Tous » où chaque carte affiche son relevé).
  const reportLine = currentChild && !inAllOverview && (
    <div className="report-line">
      <ReportPill child={currentChild} obs={obs} reportInterval={reportInterval} reportStates={reportStates} direct={direct}
        position={view === "location"} now={now} />
    </div>
  );

  /**
   * Déconnexion volontaire (en-tête ET menu latéral : une seule logique). Cet appareil
   * reçoit les alertes de ce compte (ou on ne sait pas) : confirmation ; apparence
   * enregistrée ; cet appareil ne reçoit plus les alertes ; puis fin de session.
   */
  async function signOutHere() {
    window.dispatchEvent(new Event("cp:signout"));
    if ((await receivingHere()) !== false
      && !window.confirm(t("views.settings.notifications.signOutConfirm"))) return;
    await flushAppearance();
    await unsubscribeThisDevice(session.user.id).catch(() => undefined);
    await supabase.auth.signOut();
  }

  /**
   * Ouvre une page, TOUJOURS par le haut : sans cela, un lien touché en bas d'une page ouvrait la
   * suivante au même niveau de défilement. Ici et dans openTarget, pas dans un effet sur `view` :
   * redemander la page affichée ramène aussi en haut, et rien ne bouge sans geste du parent.
   */
  function go(v: View, forChild?: string) {
    steps.root(v, forChild ?? childId);
    if (forChild) {
      setChildId(forChild);
      setAllOverview(false);
    } else if (v === "overview" && children.length >= 2) {
      setAllOverview(true);
    }
    setView(v);
    if (drawerOpen) closeDrawer();
    window.scrollTo(0, 0);
  }

  return (
    <div className={`shell${drawerOpen ? " drawer-open" : ""}`}>
      <aside className="sidebar" id="sidebar" ref={sidebarRef}
        {...(drawerOpen ? { role: "dialog", "aria-modal": true, "aria-label": t("dashboard.navLabel") } : {})}>
        <div className="row between sidebar-head" style={{ flexWrap: "nowrap", gap: 8 }}>
          <div className="brand">
            <span className="brand-logo"><Logo /></span>
            <span className="brand-text">
              <span className="brand-name">{t("dashboard.brand")}</span>
              <span className="brand-sub">{t("dashboard.brandSub")}</span>
              <ConsoleVersionShort released className="brand-version" />
            </span>
          </div>
          {drawerOpen && (
            <button type="button" className="icon-btn mobile-only" onClick={closeDrawer}
              aria-label={t("dashboard.closeMenu")}
              style={{ background: "transparent", color: "var(--c-side-ink)", borderColor: "var(--c-side-line)" }}>
              <X {...ic} />
            </button>
          )}
        </div>

        {/* Sur téléphone : Clair/Sombre et Aide « ? » rangés en haut du tiroir (en-tête mobile allégé). */}
        {!wide && (
          <div className="sidebar-tools" data-testid="sidebar-tools">
            <button type="button" className="sidebar-tool-btn" data-testid="theme-sidebar" data-help="theme" onClick={cycleTheme}>
              <ThemeIcon {...ic} size={18} />
              <span>{themeTitle}</span>
            </button>
            <button type="button" className={`sidebar-tool-btn${helpMode ? " active" : ""}`}
              data-testid="help-sidebar" data-help="help" aria-pressed={helpMode}
              onClick={() => { setHelpMode((v) => !v); if (drawerOpen) closeDrawer(); }}>
              <HelpCircle {...ic} size={18} />
              <span>{t("buttonHelp.toggleLabel")}</span>
            </button>
          </div>
        )}

        <nav className="nav" aria-label={t("dashboard.navLabel")}>
          {NAV.map((s) => (
            <div className="nav-section" key={s.section} data-group={s.section}>
              <p className="nav-title" id={`nav-${s.section}`}>{t(`dashboard.navSections.${s.section}`)}</p>
              <ul className="nav-section-list" aria-labelledby={`nav-${s.section}`} style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {s.items.map(({ key, icon: Icon }) => (
                  <li key={key}>
                    <button type="button" className="nav-item" data-help={`nav_${key}`} onClick={() => go(key)}
                      aria-current={view === key ? "page" : undefined}>
                      <Icon {...ic} className="nav-ic" />
                      <span className="nav-label">{t(`nav.${key}`)}</span>
                      {key === "wellbeing" && youngChild && <span className="nav-tag">{t("dashboard.teenOnly")}</span>}
                      {key === "alerts" && alerts.unread > 0 && (
                        <span className="nav-count">
                          <span aria-hidden="true">{fmt.number(alerts.unread)}</span>
                          <span className="visually-hidden">{t("dashboard.bell.unread", { count: alerts.unread })}</span>
                        </span>
                      )}
                      {key === "requests" && pendingCount > 0 && (
                        <span className="nav-count">
                          <span aria-hidden="true">{fmt.number(pendingCount)}</span>
                          <span className="visually-hidden">{t("dashboard.pendingRequests", { count: pendingCount })}</span>
                        </span>
                      )}
                      {key === "family" && notices.length > 0 && (
                        <span className="nav-count" data-testid="family-notices-count">
                          <span aria-hidden="true">{fmt.number(notices.length)}</span>
                          <span className="visually-hidden">{t("dashboard.familyNotices", { count: notices.length })}</span>
                        </span>
                      )}
                      {view === key && key !== "requests" && key !== "alerts" && !(key === "family" && notices.length > 0) && !(key === "wellbeing" && youngChild) && <span className="nav-dot" aria-hidden="true" />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <p className="sidebar-email">{session.user.email}</p>
          {/* Même déconnexion que l'en-tête (une seule fonction). */}
          <button type="button" className="sidebar-signout" data-testid="signout-sidebar" onClick={() => { void signOutHere(); }}>
            <LogOut {...ic} size={16} className="flip-rtl" />{t("auth.signOut")}
          </button>
          <p className="sidebar-note">{t("dashboard.footerNote")}</p>
          {/* LOT 24 — numéro de la console, visible en permanence (dépannage). */}
          <p className="sidebar-version" data-testid="console-version">{consoleVersion}</p>
        </div>
      </aside>
      <div className="scrim" aria-hidden="true" onClick={closeDrawer} />

      <main className="main" id="main" ref={mainRef}>
        {/* LOT 31 — bandeau du haut, FIXE sur toutes les pages, sur UNE ligne : le menu, la version et
            la date, puis « Actualiser » et les autres boutons ; et le nom de la page. Tout ce qui est ici reste à l'écran. Sur
            ordinateur (`wide`), il porte aussi la famille, l'enfant et la ligne du relevé (parent, 25/12/2026). L'alerte SOS vient juste après, EN DEHORS du bandeau (plan 5, posée sous lui) ;
            ailleurs, les choix de famille et d'enfant défilent avec la page. */}
        <div className="topbar" ref={setTopbar}>
          <div className={wide ? "header-top wide" : "header-top"}>
            <button type="button" ref={menuBtnRef} className="icon-btn menu-btn"
              aria-label={pendingCount > 0 ? t("dashboard.openMenuPending", { count: pendingCount }) : t("dashboard.openMenu")}
              aria-expanded={drawerOpen} aria-controls="sidebar"
              onClick={() => setDrawerOpen(true)}>
              <Menu {...ic} />
              {pendingCount > 0 && <span className="menu-count" aria-hidden="true">{fmt.number(pendingCount)}</span>}
            </button>
            {wide && <div className="header-ctl">{familyControl}</div>}
            <div className="header-where">
              {/* Lot A9 : le nom de la page reprend la couleur de son groupe (PC et mobile). */}
              {steps.canGoBack && (
                <button type="button" className="icon-btn step-back" data-help="step_back"
                  title={t("dashboard.back")} aria-label={t("dashboard.back")} onClick={() => history.back()}>
                  <ArrowLeft {...ic} className="flip-rtl" />
                </button>
              )}
              <h1><span key={view} className="page-name-pill" data-group={VIEW_SECTION[view]}><PageIcon {...ic} /><span>{t(`dashboard.viewTitle.${view}`)}</span></span></h1>
              <HeaderDate />
            </div>
            {/* Ordre du DOM = ordre visuel. Sur mobile : en-tête allégé (Menu, Titre + Date/Heure, Actualiser, Alertes) ;
                Clair/Sombre, Aide et Déconnexion restent accessibles dans le menu. */}
            <div className="header-actions">
              {/* En premier : quand il manque (aucun téléphone relié), les autres ne bougent pas. */}
              {inAllOverview ? (
                (allRefreshTargets.length > 0 || glance.state === "loading") && (
                  <RefreshReportButton refresh={refreshAll} allMode ready={allRefreshTargets.length > 0 && glance.state !== "loading"} />
                )
              ) : currentChild && (refreshTarget || obs.loading) && (
                <RefreshReportButton refresh={refresh} child={currentChild.display_name} ready={refreshTarget !== null} />
              )}
              {wide && (
                <button type="button" className="icon-btn" title={themeTitle} aria-label={themeTitle} data-help="theme" onClick={cycleTheme}>
                  <ThemeIcon {...ic} />
                </button>
              )}
              {wide && (
                <button type="button" className={`icon-btn help-btn${helpMode ? " active" : ""}`}
                  data-testid="help-mode-btn" data-help="help"
                  aria-pressed={helpMode}
                  title={t("buttonHelp.toggleLabel")} aria-label={t("buttonHelp.toggleLabel")}
                  onClick={() => setHelpMode((v) => !v)}>
                  <HelpCircle {...ic} />
                </button>
              )}
              <button type="button" className="icon-btn bell-btn" onClick={() => go("alerts")} data-help="bell"
                aria-current={view === "alerts" ? "page" : undefined}
                title={t("dashboard.bell.label")}
                aria-label={alerts.unread > 0 ? t("dashboard.bell.unread", { count: alerts.unread }) : t("dashboard.bell.label")}>
                <Bell {...ic} />
                {alerts.unread > 0 && <span className="menu-count" aria-hidden="true">{fmt.number(alerts.unread)}</span>}
              </button>
              {wide && (
                <button type="button" className="ghost signout-btn" data-testid="signout-header"
                  onClick={() => { void signOutHere(); }}
                  aria-label={t("dashboard.signOut")}>
                  <LogOut {...ic} size={18} className="flip-rtl" />
                  <span className="signout-label">{t("dashboard.signOut")}</span>
                </button>
              )}
            </div>
            {wide && reportLine}
          </div>
        </div>
        <SosAlarm watch={sosWatch} userId={session.user.id} obscured={drawerOpen}
          onOpen={(s) => {
            openNotification({ kind: "detail", family: s.family_id, child: s.child_id, table: "sos_events", id: s.id });
            openTarget("security", s.family_id, s.child_id);
          }} />
        <MessageZone>
          {notes.map((m) => (
            <ZoneMessage key={m.id} tone={m.tone} text={m.text} onClose={() => setNotes((cur) => cur.filter((x) => x.id !== m.id))} />
          ))}
          {failures.map((text) => <ZoneMessage key={text} tone="error" text={text} onClose={() => closeFailure(text)} />)}
          {refreshNote && !inAllOverview && refresh.state !== closedRefresh && (
            <ZoneMessage key={`one-${refresh.state.phase}`} tone={refreshNote.tone} text={refreshNote.text}
              onClose={() => setClosedRefresh(refresh.state)} />
          )}
          {refreshAllNote && inAllOverview && refreshAll.state !== closedRefreshAll && (
            <ZoneMessage key={`all-${refreshAll.state.phase}`} tone={refreshAllNote.tone} text={refreshAllNote.text}
              onClose={() => setClosedRefreshAll(refreshAll.state)} />
          )}
        </MessageZone>

        {/* Ordinateur : barre « Tous » + enfants en pleine largeur sous le bandeau fixe (jamais coupée).
            Mobile / tablette : famille, relevé et enfants juste sous le bandeau. */}
        {wide
          ? (childBar && <div className="child-strip">{childBar}</div>)
          : <header className="header"><div className="header-ctl">{familyControl}{childBar}{reportLine}</div></header>}

        {/* Bandeau « Vous réglez le téléphone de … » teinté de la couleur de l'enfant (2b). */}
        {showChildBanner && currentChild && currentIdentity && (
          <ChildContextBanner
            child={currentChild}
            identity={currentIdentity}
            showBackToAll={hasMultipleChildren && view === "overview"}
            onBackToAll={selectAllChildren}
            focusOnShow={focusBanner}
            onFocused={clearFocusBanner}
          />
        )}

        {pushHint.show && view !== "settings" && (
          <p className="note push-hint" style={{ display: "block", margin: 0 }}>
            {t("views.settings.notifications.reminder")}{" "}
            <button type="button" className="link" onClick={() => { demanderPartie("notifications"); go("settings"); }}>{t("views.settings.notifications.reminderOpen")}</button>
            {" · "}
            <button type="button" className="link" onClick={pushHint.later}>{t("views.settings.notifications.reminderLater")}</button>
          </p>
        )}
        <ProtectionBanner childId={childId} status={obs.status} devices={obs.devices}
          readAtMs={obs.fetchedAt} refresh={refreshTarget ? refresh : null} serverStates={reportStates} />
        <ClockShiftNotice status={obs.status} devices={obs.devices} />
        {view === "overview" && urgentNotices.length > 0 && (
          <div className="banner info" role="note" data-testid="notices-banner">
            <div className="row between" style={{ flex: "1 1 auto", gap: 12 }}>
              <span>{t("dashboard.noticesBanner", { count: urgentNotices.length })}</span>
              <button type="button" className="ghost" onClick={() => go("family")}>{t("dashboard.noticesBannerAction")}</button>
            </div>
          </div>
        )}
        {onEnableMfa && (
          <details className="account-reminder" data-testid="mfa-reminder">
            <summary className="account-reminder-summary">
              <ShieldCheck {...ic} size={18} />
              <span className="account-reminder-short">{t("dashboard.mfaShortSummary")}</span>
              <ChevronDown {...ic} size={16} className="account-reminder-chev" />
            </summary>
            <div className="account-reminder-body">
              <span>{t("auth.banner.text")}</span>
              <button type="button" className="link" onClick={onEnableMfa}>
                {t("auth.banner.action")}<ArrowRight {...ic} size={16} className="flip-rtl" />
              </button>
            </div>
          </details>
        )}

        {/* LOT 35 : noms des enfants non lus. Demandes et Alertes restent utilisables. */}
        {unreadFailure && (view === "requests" || view === "alerts") && (
          <div className="card"><ChildrenLoad failure={unreadFailure} onRetry={retryChildren} /></div>
        )}
        {/* Clé = vue ET enfant : changer d'enfant remonte la vue (état neuf). Jamais
            les données (commandes, règles, validations) de l'enfant précédent.
            Page Famille seule exceptée (elle a sa propre clé, la famille) : y créer le
            premier enfant ou retirer l'enfant sélectionné change childId et ne doit
            pas la remonter (ticket d'invitation, focus). Réglages et Alertes ne dépendent
            d'aucun enfant : leur clé est la famille, l'arrivée de la liste des enfants ne les
            remonte plus (saisie et focus perdus, tout relu deux fois). Demandes garde
            l'enfant dans la clé : remontée au changement de famille et au premier
            chargement des enfants (bonus manuel jamais adressé à un enfant périmé). */}
        <ViewErrorBoundary key={`${view}:${view === "family" ? "" : view === "settings" || view === "alerts" ? familyId ?? "" : childId ?? ""}`} onRetry={resetFailedViews}>
        <AlertSubjects.Provider value={alerts.subjects}>
        <NavigationContext.Provider value={steps.navigation}>
        <Suspense fallback={<ViewSkeleton />}>
          {view === "family" ? (
            <FamilyView key={familyId} familyId={familyId!} familyName={currentFamily?.name ?? null}
              identities={identities} onChildrenChanged={loadChildren}
              onFamiliesChanged={refreshFamilies} onJoined={onJoined} onNavigate={go} onNoticesChanged={onNoticesChanged} />
          ) : view === "settings" ? (
            <SettingsView userId={session.user.id} familyId={familyId} familyName={currentFamily?.name ?? null} luLe={obs.fetchedAt} />
          ) : view === "alerts" ? (
            <AlertsView data={alerts} children={children} familyId={familyId!}
              onNavigate={(v, c, source) => {
                steps.enter(v, c ?? childId, source);
                if (v === "security") setSosRequest((n) => n + 1);
              }} />
          ) : view === "requests" ? (
            <RequestsView familyId={familyId!} children={children} onChanged={onRequestsChanged} />
          ) : !currentChild && (children.length > 0 || !childrenRead) ? (
            <div className="card"><ChildrenLoad failure={unreadFailure} onRetry={retryChildren} /></div>
          ) : !currentChild ? (
            <div className="card">
              <div className="empty">
                <span className="empty-ic"><UserPlus {...ic} size={22} /></span>
                <p className="empty-title"><Trans k="dashboard.noChild" tags={{ b: (c) => <b>{c}</b> }} /></p>
                <button type="button" style={{ marginTop: 12 }} onClick={() => go("family")}>
                  <UserPlus {...ic} size={18} />{t("dashboard.addChildAction")}
                </button>
              </div>
            </div>
          ) : view === "rules" ? (
            <RulesView familyId={familyId!} child={currentChild} children={children} obs={obs} />
          ) : view === "messages" ? (
            <MessagesView familyId={familyId!} child={currentChild} viewerId={viewerId} obs={obs} />
          ) : view === "filter" ? (
            <FilteringView familyId={familyId!} child={currentChild} />
          ) : view === "location" ? (
            <LocationView familyId={familyId!} child={currentChild} children={children} identities={identities} viewerId={session.user.id}
              onOpenChild={(id) => steps.enter("location", id)} />
          ) : view === "security" ? (
            <SecurityView familyId={familyId!} child={currentChild} focusSos={focusSos} />
          ) : view === "wellbeing" ? (
            <SafetyView familyId={familyId!} child={currentChild} onNavigate={go} />
          ) : view === "privacy" ? (
            <PrivacyView family={currentFamily!} child={currentChild}
              onChanged={() => { void loadFamilies(); void loadChildren(); }} />
          ) : obs.loading ? (
            <ViewSkeleton />
          ) : view === "overview" ? <OverviewView obs={obs} child={currentChild} children={children} identities={identities}
            allMode={inAllOverview} focusCardId={focusCardId} onCardFocused={clearFocusCard}
            viewerId={session.user.id} glance={glance}
            onNavigate={(v) => steps.enter(v, childId)}
            onOpen={(v, c) => {
              if (v === "overview" && c) {
                lastCardChildRef.current = c;
                setFocusBanner(true);
                go(v, c);
              } else if (v === "overview") {
                go(v);
              } else {
                steps.enter(v, c ?? childId);
              }
            }}
            onOpenSos={(id) => {
              const s = sosWatch.open.find((x) => x.id === id);
              if (!s) return;
              openNotification({ kind: "detail", family: s.family_id, child: s.child_id, table: "sos_events", id: s.id });
              openTarget("security", s.family_id, s.child_id);
            }} />
            : view === "screen" ? <ScreenTimeView obs={obs} />
            : view === "apps" ? <ApplicationsView obs={obs} childId={currentChild?.id ?? null} />
            : <CallsView obs={obs} familyId={familyId!} child={currentChild} />}
        </Suspense>
        </NavigationContext.Provider>
        </AlertSubjects.Provider>
        </ViewErrorBoundary>
      </main>
      <HelpTooltipLayer helpMode={helpMode} onExitHelpMode={() => setHelpMode(false)} />
    </div>
  );
}

// LOT 8b — bannière TRANSPARENTE : signale au parent qu'une protection ATTENDUE a
// été désactivée sur l'appareil. Jamais de contenu, seulement l'état.
//
// Les booléens device_status.perm_* reflètent l'état OS COURANT (accordée/non), pas
// une transition. Pour éviter la fausse alerte permanente (fatigue d'alerte → le
// parent ignore la bannière et rate une vraie révocation), on ne signale une
// permission que si la fonction associée est RÉELLEMENT attendue pour cet enfant :
//   - usage / notifications : supervision cœur + transparence → toujours attendues ;
//   - localisation : seulement si le partage est activé (location_settings) ;
//   - superposition (overlay) : seulement en mode Standard (en Renforcé le blocage
//     passe par Device Policy Manager, l'overlay est légitimement absent).
// On ignore aussi les appareils RÉVOQUÉS (cohérent avec les autres vues).
// LOT 13d : « supervision_stopped » — le service de supervision ne tourne plus sur
// l'appareil (arrêté par Android, démarrage refusé) : limites de temps et partage
// suspendus jusqu'à ce que l'enfant rouvre l'application.
// Tour 1 (S4) : « perm_device_admin » — administrateur de l'appareil RETIRÉ (il était
// actif, il ne l'est plus : device_admin_removed, lib/commands.ts). Jamais d'alerte
// pour un administrateur qui n'a jamais été activé.
function ProtectionBanner({ childId, status, devices, readAtMs, refresh, serverStates }: {
  childId: string | null;
  status: DeviceStatus[];
  devices: Device[];
  /** LOT 17 : heure de lecture de l'état (son âge est affiché). */
  readAtMs: number | null;
  /** LOT 17 : « Actualiser maintenant » (null : aucun appareil actif). */
  refresh: RefreshHandle | null;
  /** LOT 17 (revue B2) : autorisations déjà accordées, tenues par le serveur. */
  serverStates: DeviceReportState[] | null;
}) {
  const { t, fmt } = useI18n();
  // La localisation n'est « attendue » que si le partage est activé pour l'enfant.
  const [locationExpected, setLocationExpected] = useState(false);
  useEffect(() => {
    let active = true;
    if (!childId) { setLocationExpected(false); return; }
    void (async () => {
      const { data } = await supabase.from("location_settings")
        .select("enabled,mode").eq("child_id", childId).maybeSingle();
      if (active) setLocationExpected(!!data && data.enabled === true && data.mode !== "off");
    })();
    return () => { active = false; };
  }, [childId]);

  const { removed, pending, signalAt } = protectionState(status, devices, locationExpected, serverStates);
  if (removed.size === 0 && pending.size === 0) return null;
  const label = (keys: Set<ProtectionKey>) => [...keys].map((k) => t(`enums.protection.${k}`)).join(t("dashboard.protection.separator"));
  // LOT 17 : l'état affiché peut dater — son âge est dit, avec « Actualiser ».
  const age = statusAge(signalAt, readAtMs);
  const staleLine = age.stale && age.ageMs != null && (
    <p className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <span>{t("dashboard.protection.stale", { age: fmt.durationShort(age.ageMs) })}</span>
      {refresh && <RefreshReportButton refresh={refresh} />}
    </p>
  );
  return (
    <>
      {removed.size > 0 && (
        <div className="banner danger" role="alert">
          <span className="banner-ic"><TriangleAlert {...ic} /></span>
          <div>
            <strong>{t("dashboard.protection.title")}</strong>
            <p><Trans k="dashboard.protection.body" params={{ labels: label(removed) }} tags={{ b: (c) => <b>{c}</b> }} /></p>
            {staleLine}
          </div>
        </div>
      )}
      {pending.size > 0 && (
        <div className="banner info" role="status">
          <span className="banner-ic"><TriangleAlert {...ic} /></span>
          <div>
            <strong>{t("dashboard.protection.pendingTitle")}</strong>
            <p><Trans k="dashboard.protection.pendingBody" params={{ count: pending.size, labels: label(pending) }}
              tags={{ b: (c) => <b>{c}</b> }} /></p>
            {removed.size === 0 && staleLine}
          </div>
        </div>
      )}
    </>
  );
}

function CreateFamily({ onCreated }: { onCreated: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    // RPC SECURITY DEFINER (migration 0027) : remplace l'Edge Function create-family,
    // qui échouait faute de clé service_role fiable côté Edge Functions.
    const { error } = await supabase.rpc("create_family", { p_name: name });
    setBusy(false);
    if (error) { setErr(errorMessage(error)); return; }
    setName("");
    onCreated();
  }

  return (
    <form onSubmit={create} className="card" style={{ width: "100%" }}>
      <div className="brand" style={{ padding: 0, color: "var(--c-ink)" }}>
        <span className="brand-logo"><Logo /></span>
        <h1 style={{ fontSize: 26 }}>{t("dashboard.createFamily.title")}</h1>
      </div>
      <input aria-label={t("dashboard.createFamily.namePlaceholder")} placeholder={t("dashboard.createFamily.namePlaceholder")}
        value={name} required onChange={(e) => setName(e.target.value)} />
      <button disabled={busy || !name.trim()} type="submit">{busy ? t("common.busy") : t("dashboard.createFamily.submit")}</button>
      {err && <span className="msg error">{err}</span>}
    </form>
  );
}
