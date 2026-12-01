import { supabase } from "./supabase";
import { getLocale, t } from "../i18n";

/* =============================================================================
   LOT 14 — Notifications Web Push de la console (standard W3C, clés VAPID) :
   aucune application supplémentaire, aucun compte externe. Le service worker
   (src/sw/sw.ts → /sw.js) affiche la notification ; ce module gère
   l'abonnement de CE navigateur et le dialogue avec les RPC public.push_*.

   L'état « abonné » est celui du NAVIGATEUR (pushManager.getSubscription) :
   aucune copie locale qui pourrait mentir.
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

/** Enregistre le service worker (une fois). Chemin RELATIF : GitHub Pages sert sous /controle-parental/. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  registration ??= navigator.serviceWorker
    .register(new URL("./sw.js", document.baseURI), { scope: "./" })
    .then((reg) => { void sendLocaleToWorker(); return reg; })
    .catch((e: unknown) => { console.error("Service worker non enregistré", e); registration = null; return null; });
  return registration;
}

/** Le service worker affiche les notifications dans la langue de la console. */
export async function sendLocaleToWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready.catch(() => null);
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

async function saveSubscription(sub: PushSubscription): Promise<string | null> {
  const { data, error } = await supabase.rpc("push_subscribe", {
    p_endpoint: sub.endpoint,
    p_p256dh: toB64Url(sub.getKey("p256dh")),
    p_auth: toB64Url(sub.getKey("auth")),
    p_label: deviceLabel(),
  });
  const res = (data ?? {}) as { id?: string; error?: string };
  if (error || !res.id) return null;
  return res.id;
}

export type SubscribeResult =
  | { ok: true; id: string }
  | { ok: false; reason: "denied" | "dismissed" | "failed" };

/** À appeler depuis un GESTE de l'utilisateur (exigé par Safari et Firefox). */
export async function subscribeThisDevice(vapidPublicKey: string): Promise<SubscribeResult> {
  const reg = await registerServiceWorker();
  if (!reg) return { ok: false, reason: "failed" };
  const permission = await Notification.requestPermission();
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission !== "granted") return { ok: false, reason: "dismissed" };
  try {
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // Clé du serveur changée depuis l'abonnement : on repart d'un abonnement neuf.
    if (sub && toB64Url(sub.options.applicationServerKey) !== vapidPublicKey) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToBytes(vapidPublicKey) as BufferSource,
    });
    const id = await saveSubscription(sub);
    if (!id) return { ok: false, reason: "failed" };
    void sendLocaleToWorker();
    return { ok: true, id };
  } catch (e) {
    console.error("Abonnement push impossible", e);
    return { ok: false, reason: "failed" };
  }
}

/** Retire l'abonnement de CE navigateur, côté serveur puis côté navigateur. */
export async function unsubscribeThisDevice(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await supabase.rpc("push_unsubscribe", { p_endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => false);
}

/**
 * Au démarrage : si ce navigateur est abonné, on rafraîchit l'abonnement côté
 * serveur (clés renouvelées par le navigateur, abonnement désactivé à tort).
 */
export async function syncSubscription(): Promise<void> {
  if (!hasPushApis() || Notification.permission !== "granted") return;
  const sub = await currentSubscription();
  if (sub) await saveSubscription(sub);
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
