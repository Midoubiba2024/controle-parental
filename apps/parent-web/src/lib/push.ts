import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { getLocale, t } from "../i18n";

/* =============================================================================
   LOT 14 — Notifications Web Push de la console (standard W3C, clés VAPID) :
   aucune application supplémentaire, aucun compte externe. Le service worker
   (src/sw/sw.ts → /sw.js) affiche la notification ; ce module gère
   l'abonnement de CE navigateur et le dialogue avec les RPC public.push_*.

   L'état « abonné » est celui du NAVIGATEUR (pushManager.getSubscription) :
   aucune copie locale qui pourrait mentir.

   Cycle de vie (revue du LOT 14) : une adresse désactivée par le service de
   push (404 / 410, réponse « gone » du serveur) est MORTE — la réenregistrer ne
   servirait à rien. Le navigateur en fournit alors une NOUVELLE (unsubscribe
   puis subscribe), enregistrée à sa place : une seule tentative par action,
   jamais de boucle. Les opérations sur l'abonnement passent une par une, y
   compris entre onglets (Web Locks), car le démarrage et les Réglages peuvent
   se croiser. Seule note locale : le compte propriétaire de l'abonnement
   (empreinte de l'adresse → compte), pour décider hors ligne à la déconnexion.
   ============================================================================= */

export type PushSupport =
  | "ok"                 // peut s'abonner
  | "ios-needs-install"  // iPhone / iPad : ajouter d'abord la console à l'écran d'accueil
  | "unsupported";       // navigateur sans Web Push

const hasPushApis = (): boolean =>
  typeof navigator !== "undefined" && "serviceWorker" in navigator
  && typeof window !== "undefined" && "PushManager" in window && "Notification" in window;

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS se présente comme un Mac : on le reconnaît à son écran tactile.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupport(): PushSupport {
  // Sur iOS, Web Push n'existe QUE pour une console installée sur l'écran d'accueil.
  if (isIos() && !isStandalone()) return "ios-needs-install";
  return hasPushApis() ? "ok" : "unsupported";
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/**
 * Enregistre le service worker (une fois). Chemin RELATIF : GitHub Pages sert sous
 * /controle-parental/. LOT 18 : `updateViaCache: "none"` — la nouvelle version de
 * sw.js est toujours relue sur le réseau (jamais dans le cache HTTP de 10 min).
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  registration ??= navigator.serviceWorker
    .register(new URL("./sw.js", document.baseURI), { scope: "./", updateViaCache: "none" })
    .then((reg) => { void sendLocaleToWorker(); return reg; })
    .catch((e: unknown) => { console.error("Service worker non enregistré", e); registration = null; return null; });
  return registration;
}

/**
 * `navigator.serviceWorker.ready` ne se résout jamais si le service worker ne
 * s'active pas (bloqué, erreur) : jamais d'attente sans borne dans l'interface.
 */
function workerReady(ms = 10_000): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  return Promise.race([
    navigator.serviceWorker.ready.catch(() => null),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ms)),
  ]);
}

/** Le service worker affiche les notifications dans la langue de la console. */
export async function sendLocaleToWorker(): Promise<void> {
  const reg = await workerReady();
  reg?.active?.postMessage({ type: "cp-locale", locale: getLocale() });
}

function urlBase64ToBytes(value: string): Uint8Array {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const toB64Url = (buf: ArrayBuffer | null): string => {
  if (!buf) return "";
  let bin = "";
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Nom lisible de CET appareil (« iPhone · Console installée »), dans la langue courante. */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const kind = /iPhone|iPod/.test(ua) ? "iphone"
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ipad"
    : /Android/.test(ua) ? "android"
    : /Macintosh/.test(ua) ? "mac"
    : /Windows/.test(ua) ? "windows"
    : /Linux/.test(ua) ? "linux" : "other";
  const browser = isStandalone() ? "app"
    : /Edg\//.test(ua) ? "edge"
    : /SamsungBrowser/.test(ua) ? "samsung"
    : /Firefox|FxiOS/.test(ua) ? "firefox"
    : /Chrome|CriOS/.test(ua) ? "chrome"
    : /Safari/.test(ua) ? "safari" : "other";
  return t("views.settings.notifications.deviceLabel", {
    device: t(`views.settings.notifications.deviceKinds.${kind}`),
    browser: t(`views.settings.notifications.browsers.${browser}`),
  });
}

/** Abonnement push actuel de ce navigateur (null = pas abonné). */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!hasPushApis()) return null;
  const reg = await registerServiceWorker();
  if (!reg) return null;
  return reg.pushManager.getSubscription().catch(() => null);
}

/** Clé du serveur (VAPID publique) avec laquelle cet abonnement a été créé. */
export function subscriptionKey(sub: PushSubscription): string {
  return toB64Url(sub.options.applicationServerKey);
}

type Saved = { id: string | null; error: string | null };

/* Propriétaire de l'abonnement de ce navigateur, noté à chaque enregistrement
   réussi (le stockage local est commun à tous les comptes de ce navigateur) :
   sert seulement quand le serveur est injoignable à la déconnexion. */
const OWNER_KEY = "cp.push.owner";
type OwnerNote = { hash: string; user: string };
function readOwner(): OwnerNote | null {
  try {
    const v = JSON.parse(localStorage.getItem(OWNER_KEY) ?? "null") as Partial<OwnerNote> | null;
    return v && typeof v.hash === "string" && typeof v.user === "string" ? { hash: v.hash, user: v.user } : null;
  } catch { return null; }
}
function writeOwner(note: OwnerNote | null): void {
  try {
    if (note) localStorage.setItem(OWNER_KEY, JSON.stringify(note)); else localStorage.removeItem(OWNER_KEY);
  } catch { /* stockage indisponible : propriétaire inconnu */ }
}
async function noteOwner(sub: PushSubscription): Promise<void> {
  const user = (await supabase.auth.getSession().catch(() => null))?.data.session?.user.id;
  if (user) writeOwner({ hash: await sha256Hex(sub.endpoint), user });
}

async function saveSubscription(sub: PushSubscription, refreshOnly = false): Promise<Saved> {
  const { data, error } = await supabase.rpc("push_subscribe", {
    p_endpoint: sub.endpoint,
    p_p256dh: toB64Url(sub.getKey("p256dh")),
    p_auth: toB64Url(sub.getKey("auth")),
    p_label: deviceLabel(),
    p_refresh_only: refreshOnly,
  });
  const res = (data ?? {}) as { id?: string; error?: string; disabled?: boolean };
  if (error) return { id: null, error: "network" };
  // Adresse désactivée par le service de push (404 / 410) : « gone », ou ligne
  // rafraîchie mais marquée désactivée (serveur antérieur) — même traitement.
  if (res.error === "gone" || res.disabled === true) return { id: null, error: "gone" };
  if (res.id && !res.error) await noteOwner(sub);
  return { id: res.id ?? null, error: res.error ?? (res.id ? null : "unknown") };
}

export type SubscribeResult =
  | { ok: true; id: string }
  | { ok: false; reason: "denied" | "dismissed" | "failed" | "in_use" };

/**
 * CET appareil vis-à-vis du compte connecté, après synchronisation.
 * "other_owner" : l'abonnement du navigateur est celui d'un AUTRE parent.
 */
export type PushHere = "receiving" | "not_receiving" | "other_owner" | "unknown";

// Une opération à la fois sur l'abonnement de ce navigateur, entre onglets aussi
// (Web Locks) ; à défaut, file propre à cet onglet.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator && navigator.locks) {
    return navigator.locks.request("cp-push-subscription", fn) as Promise<T>;
  }
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// Abonnement remplacé ou retiré en arrière-plan (démarrage) : les Réglages ouverts se relisent.
const changes = new EventTarget();
const notifyChange = () => { changes.dispatchEvent(new Event("change")); };
export function onSubscriptionChange(fn: () => void): () => void {
  changes.addEventListener("change", fn);
  return () => changes.removeEventListener("change", fn);
}

const subscribeOptions = (vapidPublicKey: string): PushSubscriptionOptionsInit => ({
  userVisibleOnly: true,
  applicationServerKey: urlBase64ToBytes(vapidPublicKey) as BufferSource,
});

async function freshSubscription(reg: ServiceWorkerRegistration, vapidPublicKey: string): Promise<PushSubscription> {
  let sub = await reg.pushManager.getSubscription();
  // Clé du serveur changée depuis l'abonnement : on repart d'un abonnement neuf.
  if (sub && subscriptionKey(sub) !== vapidPublicKey) {
    await supabase.rpc("push_unsubscribe", { p_endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe(subscribeOptions(vapidPublicKey));
}

/**
 * Adresse morte (404 / 410) : nouvelle adresse demandée au navigateur, puis
 * enregistrée. UNE tentative : si elle est refusée à son tour, on s'arrête.
 * La ligne morte est retirée de la liste — le serveur ne retire que celles du
 * compte connecté ; `ownOnly` : sans geste du parent (démarrage), on ne
 * remplace QUE son propre abonnement (jamais celui d'un autre parent sur un
 * navigateur partagé, jamais d'abonnement créé sans son accord).
 */
async function replaceSubscription(reg: ServiceWorkerRegistration, dead: PushSubscription, vapidPublicKey: string, ownOnly: boolean): Promise<Saved> {
  const removed = await Promise.resolve(supabase.rpc("push_unsubscribe", { p_endpoint: dead.endpoint }))
    .then((r) => (r.error ? null : r.data === true), () => null);
  if (ownOnly && removed !== true) return { id: null, error: "not_own" };
  await dead.unsubscribe().catch(() => false);
  try {
    const fresh = await reg.pushManager.subscribe(subscribeOptions(vapidPublicKey));
    const saved: Saved = fresh.endpoint === dead.endpoint ? { id: null, error: "gone" } : await saveSubscription(fresh);
    // Refusée à son tour : pas d'abonnement du navigateur que personne n'utilise.
    if (!saved.id) await fresh.unsubscribe().catch(() => false);
    return saved;
  } catch (e) {
    console.error("Nouvelle adresse de notification impossible", e);
    return { id: null, error: "failed" };
  }
}

/**
 * À appeler depuis un GESTE de l'utilisateur : la permission est demandée EN
 * PREMIER, sans attente préalable (Safari exige une activation utilisateur).
 * `expiredHash` : empreinte de l'adresse que la liste montre « expirée » pour
 * CET appareil — elle est remplacée sans être réenregistrée.
 */
export async function subscribeThisDevice(vapidPublicKey: string, expiredHash: string | null = null): Promise<SubscribeResult> {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission !== "granted") return { ok: false, reason: "dismissed" };
  const reg = await registerServiceWorker();
  if (!reg || !(await workerReady())) return { ok: false, reason: "failed" };
  return exclusive(async (): Promise<SubscribeResult> => {
    try {
      const sub = await freshSubscription(reg, vapidPublicKey);
      const dead = expiredHash !== null && (await sha256Hex(sub.endpoint)) === expiredHash;
      let saved: Saved = dead ? { id: null, error: "gone" } : await saveSubscription(sub);
      if (saved.error === "gone") saved = await replaceSubscription(reg, sub, vapidPublicKey, false);
      if (saved.error === "endpoint_in_use") return { ok: false, reason: "in_use" };
      if (!saved.id) return { ok: false, reason: "failed" };
      void sendLocaleToWorker();
      notifyChange();
      return { ok: true, id: saved.id };
    } catch (e) {
      console.error("Abonnement push impossible", e);
      return { ok: false, reason: "failed" };
    }
  });
}

/**
 * Retire l'abonnement de CE navigateur, côté serveur puis côté navigateur.
 * Le serveur ne retire que ceux du compte connecté : « false » = abonnement d'un
 * AUTRE parent sur ce navigateur partagé (ou déjà retiré) → le navigateur le
 * garde. Serveur injoignable (hors ligne, session expirée…) : le propriétaire
 * noté localement décide — un autre compte → le navigateur le garde ; le compte
 * `userId` ou inconnu → désabonné (après une déconnexion, cet appareil ne doit
 * plus recevoir ses alertes ; la ligne serveur expirera en 404 / 410).
 */
export async function unsubscribeThisDevice(userId: string): Promise<void> {
  return exclusive(async () => {
    const sub = await currentSubscription();
    if (!sub) return;
    const res = await Promise.resolve(supabase.rpc("push_unsubscribe", { p_endpoint: sub.endpoint })).catch(() => null);
    if (res && !res.error) {
      if (res.data === false) return;
      writeOwner(null);
    } else {
      const owner = readOwner();
      if (owner && owner.user !== userId && owner.hash === (await sha256Hex(sub.endpoint))) return;
    }
    await sub.unsubscribe().catch(() => false);
  });
}

/**
 * Au démarrage : RAFRAÎCHIT l'abonnement de ce navigateur côté serveur (clés
 * renouvelées par le navigateur) sans jamais en créer un pour un appareil qui
 * n'en a pas :
 * - retiré depuis un autre appareil (ligne absente) → désabonné localement ;
 * - adresse désactivée par le service de push (« gone », ou ligne marquée
 *   désactivée — celle que la liste des Réglages montre « expirée ») → remplacée
 *   par une nouvelle adresse, une fois, si l'abonnement est bien celui du compte ;
 * - clé du serveur changée (rotation VAPID) → réabonné avec la nouvelle clé
 *   (la permission est déjà accordée : aucun geste n'est nécessaire).
 * Aussi appelée par « Envoyer une notification d'essai » quand l'essai révèle
 * un abonnement expiré.
 */
export async function syncSubscription(vapidPublicKey: string | null): Promise<PushHere> {
  if (!hasPushApis() || Notification.permission !== "granted") return "unknown";
  return exclusive(async (): Promise<PushHere> => {
    const sub = await currentSubscription();
    if (!sub) return "not_receiving";
    const saved = await saveSubscription(sub, true);
    // Retiré depuis un autre appareil : on désabonne CE navigateur. Abonnement d'un
    // autre parent (navigateur partagé, « other_owner ») : on n'y touche pas.
    if (saved.error === "not_found") { await sub.unsubscribe().catch(() => false); notifyChange(); return "not_receiving"; }
    if (saved.error === "other_owner") return "other_owner";
    if (saved.error !== null && saved.error !== "gone") return "unknown";
    if (!vapidPublicKey) return "unknown";
    if (saved.error === null && subscriptionKey(sub) === vapidPublicKey) return "receiving";
    try {
      const reg = await registerServiceWorker();
      if (!reg) return "unknown";
      const res = saved.error === "gone"
        ? await replaceSubscription(reg, sub, vapidPublicKey, true)
        : await saveSubscription(await freshSubscription(reg, vapidPublicKey));
      notifyChange();
      return res.id ? "receiving" : "not_receiving";
    } catch (e) {
      console.error("Réabonnement impossible", e);
      return "unknown";
    }
  });
}

/**
 * CET appareil reçoit-il les alertes du compte connecté ? (abonnement du
 * navigateur présent et actif dans la liste de ce compte) — null : inconnu.
 */
export async function receivingHere(): Promise<boolean | null> {
  const sub = await currentSubscription();
  if (!sub) return false;
  const { data, error } = await supabase.rpc("push_subscriptions_list");
  if (error) return null;
  const hash = await sha256Hex(sub.endpoint);
  return ((data ?? []) as SubscribedDevice[]).some((d) => d.endpoint_hash === hash && !d.disabled_at);
}

/* --------------------------- Rappel après la connexion --------------------------- */
// « Plus tard » est mémorisé PAR COMPTE sur ce navigateur pendant 30 jours.
const LATER_MS = 30 * 24 * 60 * 60_000;
const laterKey = (userId: string) => `cp.pushHint.later.${userId}`;
function laterActive(userId: string): boolean {
  try {
    const at = Number(localStorage.getItem(laterKey(userId)));
    return at > 0 && Date.now() - at < LATER_MS;
  } catch { return false; }
}

/**
 * Rappel discret : notifications autorisées, mais cet appareil ne reçoit pas les
 * alertes de ce compte. Jamais d'abonnement automatique. Pas de rappel :
 * - quand l'abonnement du navigateur est celui d'un AUTRE parent (« Recevoir les
 *   alertes » le lui retirerait sans le prévenir) ;
 * - pour un résultat arrivé pendant que Réglages est ouvert, ni après un
 *   abonnement (ou tout changement d'abonnement) ;
 * - pendant 30 jours après « Plus tard ».
 */
export function usePushReminder(userId: string, view: string): {
  show: boolean; offer: (here: PushHere, pushReady: boolean) => void; later: () => void;
} {
  const [show, setShow] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => { if (view === "settings") setShow(false); }, [view]);
  useEffect(() => onSubscriptionChange(() => setShow(false)), []);
  const offer = useCallback((here: PushHere, pushReady: boolean) => {
    setShow(pushReady && here === "not_receiving" && viewRef.current !== "settings" && !laterActive(userId));
  }, [userId]);
  const later = useCallback(() => {
    try { localStorage.setItem(laterKey(userId), String(Date.now())); } catch { /* rappel masqué pour cette visite */ }
    setShow(false);
  }, [userId]);
  return { show, offer, later };
}

export interface SubscribedDevice {
  id: string;
  label: string | null;
  created_at: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string | null;
  disabled_at: string | null;
  endpoint_hash: string;
}

export async function listSubscribedDevices(): Promise<SubscribedDevice[]> {
  const { data, error } = await supabase.rpc("push_subscriptions_list");
  return error ? [] : ((data ?? []) as SubscribedDevice[]);
}

export async function removeSubscribedDevice(id: string): Promise<void> {
  await supabase.rpc("push_unsubscribe", { p_id: id });
}

export type TestResult = "sent" | "pending" | "failed" | "gone" | "not_configured" | "rate_limited";

/** Envoie une notification d'essai puis suit son état réel pendant ~12 s. */
export async function sendTestNotification(subscriptionId: string): Promise<TestResult> {
  const { data, error } = await supabase.rpc("push_send_test", { p_subscription: subscriptionId });
  const res = (data ?? {}) as { id?: string; error?: string };
  if (error) return "failed";
  if (res.error === "not_configured") return "not_configured";
  if (res.error === "rate_limited") return "rate_limited";
  if (res.error === "subscription_not_found") return "gone";
  if (!res.id) return "failed";
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => window.setTimeout(r, 1500));
    const st = await supabase.rpc("push_test_status", { p_id: res.id });
    const status = ((st.data ?? {}) as { status?: string }).status;
    if (status === "sent") return "sent";
    if (status === "gone") return "gone";
    if (status === "failed" || status === "expired") return "failed";
  }
  return "pending";
}
