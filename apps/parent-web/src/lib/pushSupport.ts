/* =============================================================================
   Détection de ce que l'appareil sait faire pour les notifications (module PUR,
   testé par scripts/test-logic.mjs ; lib/push.ts lui passe l'environnement réel).

   LOT 25 — « Mode Isolement » (Lockdown Mode) de l'iPhone / iPad : depuis
   Safari 16.4, il DÉSACTIVE les service workers (webkit.org/blog/13966). Une
   console installée sur l'écran d'accueil disait alors « Ce navigateur ne sait
   pas recevoir de notifications » : faux, et sans issue pour le parent. Sur iOS
   16.4 et plus (ou une console installée), l'absence de service worker signale
   presque sûrement ce mode : message dédié, avec le réglage à changer.
   ============================================================================= */

export type PushSupport =
  | "ok"                  // peut s'abonner
  | "ios-needs-install"   // iPhone / iPad : ajouter d'abord la console à l'écran d'accueil
  | "lockdown_suspected"  // iPhone / iPad : Mode Isolement probable (service workers coupés)
  | "unsupported";        // navigateur sans Web Push

export interface PushEnv {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
}

export function isIosUa(ua: string, maxTouchPoints: number): boolean {
  // iPadOS se présente comme un Mac : on le reconnaît à son écran tactile.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

/** Version d'iOS / iPadOS lue dans l'agent (« OS 17_5 », sinon « Version/17.5 ») ; null si absente. */
export function iosVersion(ua: string): [number, number] | null {
  const m = /OS (\d+)[_.](\d+)/.exec(ua) ?? /Version\/(\d+)\.(\d+)/.exec(ua);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function detectPushSupport(env: PushEnv): PushSupport {
  const ios = isIosUa(env.userAgent, env.maxTouchPoints);
  if (ios && !env.hasServiceWorker) {
    const v = iosVersion(env.userAgent);
    const recent = v !== null && (v[0] > 16 || (v[0] === 16 && v[1] >= 4));
    if (recent || env.standalone) return "lockdown_suspected";
  }
  // Sur iOS, Web Push n'existe QUE pour une console installée sur l'écran d'accueil.
  if (ios && !env.standalone) return "ios-needs-install";
  return env.hasServiceWorker && env.hasPushManager && env.hasNotification ? "ok" : "unsupported";
}
