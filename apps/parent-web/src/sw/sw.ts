/* =============================================================================
   LOT 14 — Service worker de la console parent : NOTIFICATIONS seulement.
   (Aucun cache hors ligne : la console se charge toujours depuis le réseau.)

   Construit à part par vite.config.ts (un seul fichier, /sw.js). Les textes
   viennent du catalogue i18n (section `push` de chaque langue), injectés à la
   construction dans __PUSH_MESSAGES__ : aucun texte en dur ici.

   Le message reçu est volontairement pauvre (type, prénom, identifiants) : la
   notification s'affiche sur un écran verrouillé — jamais de position ni de
   détail. Le détail se lit dans la console, après connexion.
   ============================================================================= */

interface PushMessages {
  fallbackName: string;
  title: Record<string, string>;
  body: string;
  sosBody: string;
  genericTitle: string;
  testTitle: string;
  testBody: string;
}
declare const __PUSH_MESSAGES__: Record<string, PushMessages>;
declare const __DEFAULT_LOCALE__: string;

// Typage minimal du contexte service worker (évite de mêler les bibliothèques
// « dom » et « webworker » dans le même projet TypeScript).
interface SwClient { url: string; focus(): Promise<SwClient>; postMessage(message: unknown): void }
interface SwEvent extends Event { waitUntil(p: Promise<unknown>): void }
interface SwPushEvent extends SwEvent { data: { json(): unknown; text(): string } | null }
interface SwNotificationEvent extends SwEvent { notification: Notification }
interface SwMessageEvent extends SwEvent { data: unknown }
interface SwScope {
  registration: ServiceWorkerRegistration;
  clients: {
    matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<SwClient[]>;
    openWindow(url: string): Promise<SwClient | null>;
    claim(): Promise<void>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", l: (e: SwEvent) => void): void;
  addEventListener(type: "push", l: (e: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", l: (e: SwNotificationEvent) => void): void;
  addEventListener(type: "message", l: (e: SwMessageEvent) => void): void;
}
const sw = self as unknown as SwScope;

const PREFS_CACHE = "cp-prefs-v1";
const LOCALE_KEY = "./__cp-locale";

sw.addEventListener("install", (e) => { e.waitUntil(sw.skipWaiting()); });
sw.addEventListener("activate", (e) => { e.waitUntil(sw.clients.claim()); });

// La console indique sa langue ; on la garde pour les notifications reçues
// quand aucune page n'est ouverte.
sw.addEventListener("message", (e) => {
  const d = e.data as { type?: string; locale?: string } | null;
  if (d?.type !== "cp-locale" || typeof d.locale !== "string" || !(d.locale in __PUSH_MESSAGES__)) return;
  e.waitUntil(caches.open(PREFS_CACHE).then((c) => c.put(LOCALE_KEY, new Response(d.locale))));
});

async function messages(): Promise<PushMessages> {
  let locale = __DEFAULT_LOCALE__;
  try {
    const hit = await (await caches.open(PREFS_CACHE)).match(LOCALE_KEY);
    const saved = hit ? await hit.text() : "";
    if (saved in __PUSH_MESSAGES__) locale = saved;
  } catch { /* stockage indisponible : langue par défaut */ }
  return __PUSH_MESSAGES__[locale] ?? __PUSH_MESSAGES__[__DEFAULT_LOCALE__];
}

interface AlertPayload {
  kind?: string; type?: string; severity?: string; episode?: string;
  alert_id?: string; family_id?: string; child_id?: string; child_name?: string;
}

const fill = (template: string, name: string): string => template.replace(/\{name\}/g, name);

async function show(payload: AlertPayload): Promise<void> {
  const m = await messages();
  const base = { icon: "./icon-192.png", badge: "./icon-192.png", lang: undefined as string | undefined };
  if (payload.kind === "test") {
    await sw.registration.showNotification(m.testTitle, { ...base, body: m.testBody, tag: "cp-test", data: { kind: "test" } });
    return;
  }
  const type = typeof payload.type === "string" ? payload.type : "";
  // Prénom borné et nettoyé (il s'affiche sur l'écran verrouillé).
  const raw = typeof payload.child_name === "string" ? payload.child_name.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const name = raw || m.fallbackName;
  const template = m.title[type];
  const sos = type === "sos";
  // Même épisode SOS : « SOS terminé » remplace la notification « SOS ».
  const episode = typeof payload.episode === "string" && /^[0-9a-f-]{36}$/.test(payload.episode) ? payload.episode : null;
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    ...base,
    body: sos ? m.sosBody : m.body,
    // Une reprise d'envoi remplace la notification de la même alerte.
    tag: episode ? `cp-sos-${episode}` : payload.alert_id ? `cp-alert-${payload.alert_id}` : `cp-${type || "alert"}`,
    // « SOS terminé » remplace la notification du SOS sans refaire sonner.
    renotify: type !== "sos_ended",
    requireInteraction: sos,
    data: {
      kind: "alert", type, alert_id: payload.alert_id ?? null,
      family_id: payload.family_id ?? null, child_id: payload.child_id ?? null,
    },
  };
  if (sos) options.vibrate = [300, 150, 300, 150, 600];
  await sw.registration.showNotification(template ? fill(template, name) : m.genericTitle, options);
}

// LOT 35 — Un message après l'autre, dans l'ordre d'arrivée. Traités ensemble (deux messages
// reçus au réveil du téléphone), « SOS » pouvait s'afficher après « SOS terminé » et rester.
let queue: Promise<void> = Promise.resolve();

sw.addEventListener("push", (e) => {
  let payload: AlertPayload = {};
  try { payload = (e.data?.json() ?? {}) as AlertPayload; } catch { payload = {}; }
  // Toujours afficher quelque chose : un push silencieux ferait retirer l'abonnement.
  const shown = queue.then(() => show(payload && typeof payload === "object" ? payload : {}));
  queue = shown.catch(() => undefined);      // un échec n'arrête pas les suivants
  e.waitUntil(shown);
});

sw.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const data = (e.notification.data ?? {}) as { kind?: string; type?: string; alert_id?: string | null; family_id?: string | null; child_id?: string | null };
  const scope = sw.registration.scope;
  e.waitUntil((async () => {
    const message = { type: "cp-open-alert", alertType: data.type ?? null, alertId: data.alert_id ?? null, familyId: data.family_id ?? null, childId: data.child_id ?? null };
    const open = (await sw.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .filter((c) => c.url.startsWith(scope));
    if (open.length > 0) {
      const client = await open[0].focus().catch(() => open[0]);
      if (data.kind === "alert") client.postMessage(message);
      return;
    }
    const url = new URL(scope);
    if (data.kind === "alert") {
      if (data.type) url.searchParams.set("alert", data.type);
      if (data.alert_id) url.searchParams.set("alert_id", data.alert_id);
      if (data.family_id) url.searchParams.set("family", data.family_id);
      if (data.child_id) url.searchParams.set("child", data.child_id);
    }
    await sw.clients.openWindow(url.toString());
  })());
});
