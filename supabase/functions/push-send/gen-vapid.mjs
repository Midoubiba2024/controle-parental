#!/usr/bin/env node
// Génère une paire de clés VAPID (P-256) pour Web Push. Sans dépendance.
//   node supabase/functions/push-send/gen-vapid.mjs
// La clé PUBLIQUE est publique (app.push_configure + secret VAPID_PUBLIC_KEY).
// La clé PRIVÉE ne va QUE dans le secret VAPID_PRIVATE_KEY de la fonction :
// jamais dans le dépôt, un ticket, un journal ou une conversation.
import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
void publicKey;
console.log(`VAPID_PUBLIC_KEY=${pub.toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
