// Edge Function : push-send (LOT 14) — envoi des notifications Web Push aux parents.
//
// Appelée UNIQUEMENT par la base (pg_net, app.push_dispatch) ; chaque requête est
// signée (HMAC-SHA256) avec un secret partagé. La fonction n'a aucun accès à la
// base et n'utilise aucune clé Supabase. verify_jwt = false (supabase/config.toml) :
// l'authentification EST la signature — une requête non signée reçoit 401.
//
// Secrets d'environnement (jamais dans le dépôt — docs/17-ALERTES-PARENT.md) :
//   PUSH_HMAC_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
//   option e-mail du SOS : EMAIL_PROVIDER=resend, EMAIL_API_KEY, EMAIL_FROM, CONSOLE_URL, EMERGENCY_NUMBER
import { handle } from "./core.ts";

Deno.serve((req: Request) =>
  handle(req, {
    hmacSecret: Deno.env.get("PUSH_HMAC_SECRET"),
    vapidPublicKey: Deno.env.get("VAPID_PUBLIC_KEY"),
    vapidPrivateKey: Deno.env.get("VAPID_PRIVATE_KEY"),
    vapidSubject: Deno.env.get("VAPID_SUBJECT"),
    emailProvider: Deno.env.get("EMAIL_PROVIDER"),
    emailApiKey: Deno.env.get("EMAIL_API_KEY"),
    emailFrom: Deno.env.get("EMAIL_FROM"),
    consoleUrl: Deno.env.get("CONSOLE_URL"),
    emergencyNumber: Deno.env.get("EMERGENCY_NUMBER"),
  }));
