// LOT 20 — Relais du SOS sur le banc : la VRAIE fonction `sos-relay`
// (supabase/functions/sos-relay/core.ts, exécutée par Node ≥ 22 qui lit le TypeScript),
// servie en HTTP sur la machine hôte pour que pg_net (dans le conteneur de la base locale)
// l'appelle, devant un PRESTATAIRE SIMULÉ : une fausse API Twilio qui enregistre chaque
// SMS / WhatsApp au lieu de l'envoyer. Aucune clé réelle, aucun message ne sort du banc.
// LOT 26 : aussi une FAUSSE API Free Mobile (smsapi.free-mobile.fr/sendmsg) : elle reçoit
// {user, pass, msg} et, comme la vraie, n'envoie qu'à la ligne titulaire de l'identifiant
// (table `lignesFree`, posée par le scénario ; identifiants FICTIFS).
import http from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { lancer } from "./outils.mjs";

// Identifiants FICTIFS au bon format (rien de réel).
const ENV_FICTIF = {
  provider: "twilio",
  twilioAccountSid: "AC" + "0".repeat(32), twilioAuthToken: "jeton-fictif-banc",
  twilioSmsFrom: "+33639980099", twilioWhatsappFrom: "+33639980098",
  twilioWaTemplateAlert: "HX" + "a".repeat(32), twilioWaTemplateCode: "HX" + "b".repeat(32),
};

/** Adresse de la machine hôte vue depuis les conteneurs du Supabase local. */
export async function adresseHoteDocker() {
  const reseaux = (await lancer("docker", ["network", "ls", "--format", "{{.Name}}"], { tolere: true })).sortie
    .split("\n").map((s) => s.trim()).filter((s) => /^supabase_network/.test(s));
  for (const r of reseaux) {
    const gw = (await lancer("docker", ["network", "inspect", r, "-f", "{{range .IPAM.Config}}{{.Gateway}} {{end}}"], { tolere: true })).sortie.trim().split(/\s+/)[0];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(gw)) return gw;
  }
  return "172.17.0.1";
}

export class RelaisSimule {
  /** Démarre la fonction (secret partagé lu dans la base) devant le prestataire simulé. */
  static async demarrer({ secret, dossier, journal = () => {} }) {
    const { handle } = await import("../../../supabase/functions/sos-relay/core.ts");
    const r = new RelaisSimule();
    r.messages = [];
    r.dossier = dossier;
    r.lignesFree = new Map();            // identifiant Free fictif → { pass, numero }
    const faussesApi = async (url, init) => {
      if (/^https:\/\/smsapi\.free-mobile\.fr\/sendmsg$/.test(String(url))) {
        let b = {};
        try { b = JSON.parse(String(init?.body ?? "{}")); } catch { /* corps illisible */ }
        const ligne = r.lignesFree.get(String(b.user ?? ""));
        if (!b.user || !b.pass || !b.msg) return new Response("", { status: 400 });
        if (!ligne || ligne.pass !== b.pass) return new Response("", { status: 403 });
        // Jamais la clé dans le journal ni dans le fichier des messages reçus.
        const m = { canal: "sms", route: "free", a: ligne.numero, texte: String(b.msg), recuLe: new Date().toISOString(), url: String(url) };
        r.messages.push(m);
        r.enregistrer();
        journal(`      ✉ Free simulé : sms vers ${m.a}`);
        return new Response("", { status: 200 });
      }
      const f = new URLSearchParams(String(init?.body ?? ""));
      const canal = (f.get("To") ?? "").startsWith("whatsapp:") ? "whatsapp" : "sms";
      const m = {
        canal, a: (f.get("To") ?? "").replace(/^whatsapp:/, ""), texte: f.get("Body"),
        modele: f.get("ContentSid"), variables: f.get("ContentVariables") ? JSON.parse(f.get("ContentVariables")) : null,
        recuLe: new Date().toISOString(), url: String(url).replace(/Accounts\/AC0+/, "Accounts/AC…"),
      };
      r.messages.push(m);
      r.enregistrer();
      journal(`      ✉ prestataire simulé : ${canal} vers ${m.a}`);
      return new Response(JSON.stringify({ sid: "SM" + String(r.messages.length).padStart(32, "0") }), { status: 201 });
    };
    r.serveur = http.createServer(async (req, res) => {
      const morceaux = [];
      for await (const c of req) morceaux.push(c);
      const requete = new Request(`http://banc${req.url}`, { method: req.method, body: req.method === "POST" ? Buffer.concat(morceaux) : undefined });
      const reponse = await handle(requete, { ...ENV_FICTIF, hmacSecret: secret }, faussesApi);
      res.writeHead(reponse.status, { "Content-Type": "application/json" });
      res.end(await reponse.text());
    });
    await new Promise((ok) => r.serveur.listen(0, "0.0.0.0", ok));
    r.port = r.serveur.address().port;
    return r;
  }

  enregistrer() {
    writeFileSync(join(this.dossier, "prestataire-simule.json"), JSON.stringify(this.messages, null, 2));
  }

  /** Messages reçus (canal, numéro) depuis un instant donné. */
  recus({ canal, a, depuis = 0 } = {}) {
    return this.messages.filter((m) => (!canal || m.canal === canal) && (!a || m.a === a) && Date.parse(m.recuLe) >= depuis);
  }

  /** Texte lisible d'un message (SMS : corps ; WhatsApp : variables du modèle). */
  static texte(m) { return m.texte ?? Object.values(m.variables ?? {}).join(" | "); }

  async arreter() { await new Promise((ok) => this.serveur.close(() => ok())); }
}
