// Edge Function : invite-mail (0110) — e-mail d'invitation d'un adulte, envoyé par la
// boîte de l'application.
//
// Appelée UNIQUEMENT par la base (pg_net, app.invite_mail_post) ; chaque requête est
// signée (HMAC-SHA256) avec un secret partagé. La fonction n'a aucun accès à la
// base et n'utilise aucune clé Supabase. verify_jwt = false (supabase/config.toml) :
// l'authentification EST la signature — une requête non signée reçoit 401.
//
// Secrets d'environnement (jamais dans le dépôt — SETUP.md, « E-mail d'invitation
// automatique ») :
//   INVITE_HMAC_SECRET  = select hmac_secret from app.invite_mail_config ;
//   INVITE_SMTP_USER    adresse de la boîte d'envoi ;
//   INVITE_SMTP_PASS    mot de passe d'application de cette boîte ;
//   INVITE_SMTP_HOST    facultatif (smtp.gmail.com par défaut). Port 465, TLS.
// Sans INVITE_SMTP_USER / INVITE_SMTP_PASS, la fonction se déclare « pas encore
// configurée » : rien ne part, l'application parent garde ses boutons de secours.
// Rien n'est journalisé : ni le code, ni l'adresse, ni le mot de passe.
import { handle, type SmtpConnect } from "./core.ts";

const connect: SmtpConnect = (hostname, port) => Deno.connectTls({ hostname, port });

Deno.serve((req: Request) =>
  handle(req, {
    hmacSecret: Deno.env.get("INVITE_HMAC_SECRET"),
    smtpUser: Deno.env.get("INVITE_SMTP_USER"),
    smtpPass: Deno.env.get("INVITE_SMTP_PASS"),
    smtpHost: Deno.env.get("INVITE_SMTP_HOST"),
  }, connect));
