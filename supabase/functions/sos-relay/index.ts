// Edge Function : sos-relay (LOT 20) — relais du SOS vers le téléphone du parent
// (SMS, WhatsApp officiel).
//
// Appelée UNIQUEMENT par la base (pg_net, app.relay_post) ; chaque requête est
// signée (HMAC-SHA256) avec un secret partagé. La fonction n'a aucun accès à la
// base et n'utilise aucune clé Supabase. verify_jwt = false (supabase/config.toml) :
// l'authentification EST la signature — une requête non signée reçoit 401.
//
// Secrets d'environnement (jamais dans le dépôt — SETUP.md, « Relais du SOS ») :
//   RELAY_HMAC_SECRET, RELAY_PROVIDER=twilio, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
//   TWILIO_SMS_FROM ; WhatsApp : TWILIO_WHATSAPP_FROM, TWILIO_WA_TEMPLATE_ALERT,
//   TWILIO_WA_TEMPLATE_CODE (facultatif) ; EMERGENCY_NUMBER (112 par défaut).
// Sans ces secrets, chaque canal se déclare « pas encore configuré » : rien ne part.
// LOT 26 — route « free » (Free Mobile, SMS gratuits) : AUCUN secret ici ; les
// identifiants du parent arrivent dans la requête signée (v2) et ne sont jamais journalisés.
// LOT 28 — route « telegram » (Bot API officielle) : AUCUN secret ici non plus ; le jeton
// du bot de la famille et la conversation du parent arrivent dans la requête signée (v2).
// Le jeton est dans l'URL de l'API : aucune URL n'est jamais journalisée ni renvoyée.
// Liaison du compte Telegram SANS webhook (getUpdates) : aucune route publique de plus.
import { handle } from "./core.ts";

Deno.serve((req: Request) =>
  handle(req, {
    hmacSecret: Deno.env.get("RELAY_HMAC_SECRET"),
    provider: Deno.env.get("RELAY_PROVIDER"),
    twilioAccountSid: Deno.env.get("TWILIO_ACCOUNT_SID"),
    twilioAuthToken: Deno.env.get("TWILIO_AUTH_TOKEN"),
    twilioSmsFrom: Deno.env.get("TWILIO_SMS_FROM"),
    twilioWhatsappFrom: Deno.env.get("TWILIO_WHATSAPP_FROM"),
    twilioWaTemplateAlert: Deno.env.get("TWILIO_WA_TEMPLATE_ALERT"),
    twilioWaTemplateCode: Deno.env.get("TWILIO_WA_TEMPLATE_CODE"),
    emergencyNumber: Deno.env.get("EMERGENCY_NUMBER"),
  }));
