#!/usr/bin/env node
/* =============================================================================
   Observation n° 14 — « Réseaux sociaux et vidéo » (npm run test:logic).
     * la liste UNIQUE des services connus (src/lib/knownServices.ts) : noms de
       sites et noms d'applications Android, sans doublon ni ambiguïté, en phase
       avec la liste « réseaux sociaux » du téléphone ;
     * le tableau par jour de la page Applications (src/lib/socialVideoApps.ts) :
       durée, ouvertures, dernière utilisation — rien d'autre ;
     * les liens vers les outils officiels (src/lib/officialTools.ts) : pages
       publiques de Google, sans rien de la famille dedans ;
     * les textes : l'encadré dit ce qui ne se voit pas, sans rien promettre.
   La vue du journal (socialVideoUsed, src/lib/filterJournal.ts) est vérifiée par
   scripts/check-filter.mjs, lancé avant chaque build.
   Données fictives.
   ============================================================================= */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "logic-reseaux-video-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const lire = (rel) => readFileSync(join(root, rel), "utf8");

/**
 * Transpile des modules .ts PURS et les importe. Seuls imports d'exécution permis : un
 * autre module de la même liste (`./nom`), déjà transpilé — donc cité avant.
 */
async function charger(...rels) {
  const prets = new Set();
  let dernier;
  for (const rel of rels) {
    const nom = basename(rel).replace(/\.ts$/, "");
    const sortie = ts.transpileModule(lire(rel), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
      .replace(/^(import \{[^}]*\} from )"\.\/([A-Za-z]+)";/gm, (ligne, debut, cible) => (prets.has(cible) ? `${debut}"./${cible}.mjs";` : ligne));
    const restants = [...sortie.matchAll(/^\s*import\s.*$/gm)].map((m) => m[0]).filter((l) => !/from "\.\/[A-Za-z]+\.mjs";$/.test(l));
    if (restants.length) throw new Error(`${rel} n'est pas pur : ${restants.join(" | ")}`);
    writeFileSync(join(work, `${nom}.mjs`), sortie);
    prets.add(nom);
    dernier = await import(pathToFileURL(join(work, `${nom}.mjs`)).href);
  }
  return dernier;
}

const fr = (await charger("src/i18n/locales/fr.ts")).default;
const { SOCIAL_VIDEO_SERVICES: SERVICES, KNOWN_SERVICES_REVISED, serviceOfHost, serviceOfPackage } = await charger("src/lib/knownServices.ts");

const cle = (hote) => serviceOfHost(hote)?.key ?? null;
const SITE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const PAQUET = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const couvre = (site, hote) => hote === site || hote.endsWith(`.${site}`);

/* --------------------------- La liste des services connus ------------------- */
test("liste : un fichier de données sans import, daté", () => {
  assert.ok(!/^\s*import\s/m.test(lire("src/lib/knownServices.ts")), "knownServices.ts ne doit rien importer");
  assert.match(KNOWN_SERVICES_REVISED, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!Number.isNaN(Date.parse(`${KNOWN_SERVICES_REVISED}T00:00:00Z`)), "date de relecture illisible");
  assert.ok(SERVICES.length >= 25, "liste anormalement courte");
});

test("liste : chaque service a un nom, un type, au moins un site et une application", () => {
  const cles = new Set();
  for (const s of SERVICES) {
    assert.match(s.key, /^[a-z0-9]+$/, `clé « ${s.key} »`);
    assert.ok(!cles.has(s.key), `clé en double : ${s.key}`);
    cles.add(s.key);
    assert.ok(s.label.trim().length > 0 && s.label === s.label.trim(), `${s.key} : nom`);
    assert.ok(s.kinds.length >= 1 && s.kinds.length === new Set(s.kinds).size, `${s.key} : types`);
    for (const k of s.kinds) assert.ok(k === "social" || k === "video", `${s.key} : type « ${k} » inconnu`);
    assert.ok(s.sites.length >= 1, `${s.key} : aucun site`);
    assert.ok(s.packages.length >= 1, `${s.key} : aucune application`);
  }
});

test("liste : des noms de sites nus, en minuscules, jamais une adresse complète", () => {
  for (const s of SERVICES) {
    for (const site of [...s.sites, ...(s.hosts ?? [])]) {
      assert.match(site, SITE, `${s.key} : « ${site} » n'est pas un nom de site`);
      assert.ok(!site.startsWith("www."), `${s.key} : « ${site} » — sans « www. »`);
    }
  }
});

test("liste : aucun site ni aucune application ne désigne deux services", () => {
  const sites = SERVICES.flatMap((s) => s.sites.map((site) => ({ s: s.key, site })));
  for (const a of sites) {
    for (const b of sites) {
      if (a === b) continue;
      // Deux lignes du même service peuvent se recouvrir sans dommage ; deux services, jamais.
      if (a.s === b.s) { assert.notEqual(a.site, b.site, `${a.s} : « ${a.site} » en double`); continue; }
      assert.ok(!couvre(b.site, a.site), `« ${a.site} » (${a.s}) est couvert par « ${b.site} » (${b.s})`);
    }
  }
  for (const s of SERVICES) {
    for (const h of s.hosts ?? []) {
      const autres = sites.filter((x) => x.s !== s.key && couvre(x.site, h));
      assert.deepEqual(autres, [], `adresse exacte « ${h} » (${s.key}) couverte par un autre service`);
    }
  }
  const paquets = SERVICES.flatMap((s) => s.packages);
  for (const p of paquets) assert.match(p, PAQUET, `« ${p} » n'est pas un nom d'application Android`);
  assert.equal(new Set(paquets).size, paquets.length, "une application figure deux fois");
});

test("liste : les domaines partagés ne désignent aucun service", () => {
  // Vignettes de YouTube (affichées par les moteurs de recherche), images communes à Facebook,
  // Instagram et WhatsApp, services Google du téléphone : les compter serait trompeur.
  for (const h of ["i.ytimg.com", "ytimg.com", "scontent.fbcdn.net", "fonts.googleapis.com", "googleapis.com",
    "www.google.com", "play.google.com", "mtalk.google.com", "gstatic.com", "exemple.fr", ""]) {
    assert.equal(cle(h), null, h);
  }
});

test("un nom de site relevé est rangé sous son service : sous-domaines, majuscules, point final", () => {
  assert.equal(cle("www.youtube.com"), "youtube");
  assert.equal(cle("rr4---sn-exemple.googlevideo.com"), "youtube");
  assert.equal(cle("youtubei.googleapis.com"), "youtube", "adresse exacte de l'application YouTube");
  assert.equal(cle("autre.youtubei.googleapis.com"), null, "une adresse exacte ne couvre pas ses sous-domaines");
  assert.equal(cle("WWW.Instagram.COM."), "instagram");
  assert.equal(cle("  scontent.cdninstagram.com "), "instagram");
  assert.equal(cle("v16-webapp.tiktokcdn-eu.com"), "tiktok");
  assert.equal(cle("api.x.com"), "x");
  assert.equal(cle("pbs.twimg.com"), "x");
  assert.equal(cle("www.youtubekids.com"), "youtubekids");
  assert.equal(cle("www.france.tv"), "francetv");
});

test("un homonyme n'est pas le service", () => {
  for (const h of ["monyoutube.com", "youtube.com.exemple.fr", "notx.com", "x.com.br", "faux-tiktok.com", "instagram.com.exemple.net",
    "exemple-snapchat.com", "netflix.exemple.fr"]) {
    assert.equal(cle(h), null, h);
  }
});

test("une application est reconnue par son nom exact, jamais par ressemblance", () => {
  assert.equal(serviceOfPackage("com.google.android.youtube")?.key, "youtube");
  assert.equal(serviceOfPackage("com.google.android.apps.youtube.kids")?.key, "youtubekids");
  assert.equal(serviceOfPackage(" com.zhiliaoapp.musically ")?.key, "tiktok");
  assert.equal(serviceOfPackage("com.instagram.android")?.key, "instagram");
  assert.equal(serviceOfPackage("com.snapchat.android")?.key, "snapchat");
  // YouTube Music est de la musique ; un nom qui ressemble n'est pas l'application.
  for (const p of ["com.google.android.apps.youtube.music", "com.exemple.youtube", "com.instagram", "com.exemple.messagerie", ""]) {
    assert.equal(serviceOfPackage(p), null, p);
  }
});

test("les services de vidéo déjà reconnus avant ce lot le sont toujours, par les mêmes adresses", () => {
  const avant = {
    youtube: ["youtube.com", "youtu.be", "googlevideo.com", "youtube-nocookie.com", "youtubei.googleapis.com", "youtube.googleapis.com"],
    tiktok: ["tiktok.com", "tiktokcdn.com", "tiktokv.com"], twitch: ["twitch.tv", "ttvnw.net"], netflix: ["netflix.com", "nflxvideo.net"],
    disney: ["disneyplus.com"], primevideo: ["primevideo.com"], dailymotion: ["dailymotion.com"], vimeo: ["vimeo.com"],
    francetv: ["france.tv"], arte: ["arte.tv"], tf1: ["tf1.fr"], m6: ["6play.fr", "m6.fr"], canal: ["canalplus.com", "mycanal.fr"],
    molotov: ["molotov.tv"],
  };
  for (const [service, sites] of Object.entries(avant)) {
    for (const site of sites) {
      const s = serviceOfHost(site);
      assert.equal(s?.key, service, site);
      assert.ok(s.kinds.includes("video"), `${service} doit rester un service de vidéo`);
    }
  }
});

test("réseaux sociaux : exactement les sites de la liste « réseaux sociaux » du téléphone", () => {
  const telephone = lire("../child-android/listes-sites/base/social.txt").split("\n")
    .map((l) => l.replace(/#.*$/m, "").trim().toLowerCase()).filter(Boolean);
  assert.ok(telephone.length >= 30, "liste du téléphone illisible");
  // Tout site que la catégorie « Réseaux sociaux » bloque sur le téléphone est montré comme réseau social…
  for (const site of telephone) {
    const s = serviceOfHost(site);
    assert.ok(s, `« ${site} » est bloqué comme réseau social sur le téléphone, mais inconnu de l'application parent`);
    assert.ok(s.kinds.includes("social"), `« ${site} » (${s.key}) doit être un réseau social`);
  }
  // … et l'application parent n'appelle « réseau social » aucun site que cette catégorie ne bloque pas.
  const ici = SERVICES.filter((s) => s.kinds.includes("social")).flatMap((s) => s.sites);
  assert.deepEqual([...ici].sort(), [...new Set(telephone)].sort());
  // Les messageries n'en font pas partie, comme sur le téléphone.
  for (const h of ["web.whatsapp.com", "whatsapp.net", "signal.org", "telegram.org"]) assert.equal(cle(h), null, h);
});

/* --------------------------- Vue du journal : textes ------------------------- */
test("textes : la vue « Vidéo » est devenue « Réseaux sociaux et vidéo »", () => {
  const J = fr.views.filtering.journal;
  assert.deepEqual(Object.keys(J.view), ["sites", "search", "socialVideo"]);
  assert.equal(J.view.socialVideo, "Réseaux sociaux et vidéo");
  assert.deepEqual(Object.keys(J.kind).sort(), ["social", "video"]);
  // La phrase de prudence reste : un nom de service contacté ne prouve pas une visite.
  assert.match(J.socialVideoIntro, /ne prouve pas/);
  assert.match(J.partialHintYoung, /jeune enfant/);
});

/* --------------------------- Applications, jour par jour --------------------- */
const { socialVideoKind, socialVideoDays, socialVideoSummary, messagingDays } = await charger("src/lib/knownServices.ts", "src/lib/socialVideoApps.ts");
const LEA = "c0a1b2c3-0000-4000-8000-000000000002";
let numero = 0;
/** Une ligne de temps d'écran fictive (table usage_daily). */
const ligne = (day, pkg, minutes, ouvertures, heure, plus = {}) => ({
  id: `u-${++numero}`, child_id: LEA, device_id: "tablette", day, package_name: pkg, app_label: plus.nom ?? null,
  category: plus.type ?? null, total_foreground_ms: minutes * 60_000, launch_count: ouvertures,
  last_used_at: heure ? `${day}T${heure}:00.000Z` : null, ...(plus.appareil ? { device_id: plus.appareil } : {}),
});

test("type d'une application : la liste passe avant ce que l'application déclare sur le téléphone", () => {
  // Connue de la liste, quel que soit le type déclaré (souvent absent ou inexact).
  assert.deepEqual(socialVideoKind("com.zhiliaoapp.musically", null), { kind: "social", listed: true });
  assert.deepEqual(socialVideoKind("com.zhiliaoapp.musically", "game"), { kind: "social", listed: true });
  assert.deepEqual(socialVideoKind("com.google.android.youtube", "other"), { kind: "video", listed: true });
  // Inconnue de la liste : le type déclaré, s'il est « réseaux sociaux » ou « vidéo ».
  assert.deepEqual(socialVideoKind("com.exemple.films", "video"), { kind: "video", listed: false });
  assert.deepEqual(socialVideoKind("com.exemple.reseau", "social"), { kind: "social", listed: false });
  // Lot A6 : SMS, WhatsApp, Telegram, Signal, Messenger, Viber, Skype sont des MESSAGERIES — jamais réseaux sociaux.
  for (const pkg of ["com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.mms",
    "com.whatsapp", "org.telegram.messenger", "org.thoughtcrime.securesms", "com.facebook.orca", "com.viber.voip", "com.skype.raider"]) {
    assert.equal(socialVideoKind(pkg, "social"), null, `${pkg} ne doit jamais être compté comme réseau social`);
  }
  for (const type of ["game", "audio", "productivity", "maps", "news", "image", "messaging", "other", "", null]) {
    assert.equal(socialVideoKind("com.exemple.dessin", type), null, String(type));
  }
});

test("lot A5 & A6 : bilan de la période et applications de messagerie par jour", () => {
  const usage = [
    ligne("2026-12-26", "com.google.android.youtube", 40, 2, "17:20", { nom: "YouTube", type: "video" }),
    ligne("2026-12-26", "com.instagram.android", 12, 3, "18:05", { nom: "Instagram", type: "social" }),
    ligne("2026-12-26", "com.google.android.apps.messaging", 15, 6, "19:00", { nom: "Messages", type: "social" }),
    ligne("2026-12-26", "com.whatsapp", 20, 8, "19:15", { nom: "WhatsApp", type: "social" }),
    ligne("2026-12-25", "com.google.android.youtube", 10, 1, "10:00", { nom: "YouTube", type: "video" }),
  ];
  const sv = socialVideoDays(usage, "2026-12-20", "2026-12-26");
  const bilan = socialVideoSummary(sv);
  assert.equal(bilan.socialMs, 12 * 60_000);
  assert.equal(bilan.videoMs, 50 * 60_000);
  assert.deepEqual(bilan.busiestDay, { day: "2026-12-26", ms: 52 * 60_000 });
  const msg = messagingDays(usage, "2026-12-20", "2026-12-26");
  assert.equal(msg.length, 1);
  assert.deepEqual(msg[0].apps.map((a) => [a.packageName, a.ms]), [
    ["com.whatsapp", 20 * 60_000], ["com.google.android.apps.messaging", 15 * 60_000],
  ]);
});

test("tableau par jour : seulement les réseaux sociaux et la vidéo, du jour le plus récent au plus ancien", () => {
  const jours = socialVideoDays([
    ligne("2026-12-25", "com.google.android.youtube", 40, 3, "17:24", { nom: "YouTube", type: "video" }),
    ligne("2026-12-25", "com.exemple.dessin", 90, 5, "18:00", { nom: "Dessin", type: "image" }),
    ligne("2026-12-26", "com.exemple.films", 25, 1, "20:10", { nom: "Films", type: "video" }),
    ligne("2026-12-26", "com.zhiliaoapp.musically", 55, 9, "21:40", { nom: "TikTok" }),
    ligne("2026-12-26", "com.exemple.calcul", 10, 1, "09:00", { nom: "Calcul", type: "productivity" }),
  ], "2026-12-20", "2026-12-26");
  assert.deepEqual(jours.map((j) => j.day), ["2026-12-26", "2026-12-25"]);
  assert.deepEqual(jours[0].apps.map((a) => [a.label, a.kind, a.listed]), [["TikTok", "social", true], ["Films", "video", false]], "la plus longue d'abord");
  assert.deepEqual(jours[1].apps.map((a) => a.label), ["YouTube"]);
  assert.deepEqual(jours[1].apps[0], {
    packageName: "com.google.android.youtube", label: "YouTube", kind: "video", listed: true,
    ms: 40 * 60_000, launches: 3, lastUsedAt: "2026-12-25T17:24:00.000Z",
  }, "durée, ouvertures, dernière utilisation — rien d'autre");
});

test("tableau par jour : le total d'un jour est la somme de ses lignes", () => {
  const [jour] = socialVideoDays([
    ligne("2026-12-26", "com.snapchat.android", 12, 4, "08:00"), ligne("2026-12-26", "com.netflix.mediaclient", 48, 1, "19:00"),
    ligne("2026-12-26", "com.exemple.dessin", 500, 50, "10:00", { type: "image" }),
  ], "2026-12-26", "2026-12-26");
  assert.equal(jour.ms, 60 * 60_000);
  assert.equal(jour.launches, 5);
  assert.equal(jour.ms, jour.apps.reduce((s, a) => s + a.ms, 0));
});

test("tableau par jour : deux appareils s'additionnent, la dernière utilisation est la plus tardive", () => {
  const [jour] = socialVideoDays([
    ligne("2026-12-26", "com.google.android.youtube", 10, 1, "09:15", { appareil: "tablette" }),
    ligne("2026-12-26", "com.google.android.youtube", 20, 2, "18:45", { appareil: "telephone", nom: "YouTube" }),
    ligne("2026-12-26", "com.google.android.youtube", 5, 1, null, { appareil: "ancien" }),
  ], "2026-12-26", "2026-12-26");
  assert.equal(jour.apps.length, 1);
  assert.deepEqual({ ms: jour.apps[0].ms, launches: jour.apps[0].launches, lastUsedAt: jour.apps[0].lastUsedAt, label: jour.apps[0].label },
    { ms: 35 * 60_000, launches: 4, lastUsedAt: "2026-12-26T18:45:00.000Z", label: "YouTube" });
});

test("tableau par jour : la période est respectée, bornes comprises", () => {
  const usage = ["2026-12-19", "2026-12-20", "2026-12-23", "2026-12-26", "2026-12-27"]
    .map((d) => ligne(d, "com.instagram.android", 5, 1, "12:00"));
  assert.deepEqual(socialVideoDays(usage, "2026-12-20", "2026-12-26").map((j) => j.day), ["2026-12-26", "2026-12-23", "2026-12-20"]);
  assert.deepEqual(socialVideoDays(usage, "2026-12-21", "2026-12-22"), []);
  assert.deepEqual(socialVideoDays([], "2026-12-20", "2026-12-26"), []);
});

test("tableau par jour : ni ligne ni jour pour une application ni ouverte ni utilisée", () => {
  const jours = socialVideoDays([
    ligne("2026-12-26", "com.google.android.youtube", 0, 0, null),
    ligne("2026-12-25", "com.google.android.youtube", 0, 2, "07:30"),   // ouverte sans durée mesurée : montrée
    ligne("2026-12-24", "com.google.android.youtube", -3, -1, null),    // relevé incohérent : jamais de durée négative
  ], "2026-12-20", "2026-12-26");
  assert.deepEqual(jours.map((j) => [j.day, j.apps[0].ms, j.apps[0].launches]), [["2026-12-25", 0, 2]]);
});

test("tableau par jour : à durée égale, la plus ouverte, puis un ordre qui ne change pas d'un affichage à l'autre", () => {
  const a = ligne("2026-12-26", "com.exemple.video.a", 10, 1, "10:00", { type: "video" });
  const b = ligne("2026-12-26", "com.exemple.video.b", 10, 1, "11:00", { type: "video" });
  const c = ligne("2026-12-26", "com.exemple.video.c", 10, 6, "12:00", { type: "video" });
  for (const usage of [[a, b, c], [c, b, a], [b, a, c]]) {
    assert.deepEqual(socialVideoDays(usage, "2026-12-26", "2026-12-26")[0].apps.map((x) => x.packageName),
      ["com.exemple.video.c", "com.exemple.video.a", "com.exemple.video.b"]);
  }
});

test("tableau par jour : les relevés reçus ne sont pas modifiés", () => {
  const usage = [ligne("2026-12-26", "com.google.android.youtube", 10, 1, "09:15"), ligne("2026-12-26", "com.google.android.youtube", 20, 2, "18:45")];
  const copie = JSON.parse(JSON.stringify(usage));
  socialVideoDays(usage, "2026-12-26", "2026-12-26");
  assert.deepEqual(usage, copie);
});

/* --------------------------- Outils officiels -------------------------------- */
const outils = await charger("src/lib/officialTools.ts");

test("outils officiels : des pages publiques de Google, en https, sans rien dans le lien", () => {
  assert.ok(!/^\s*import\s/m.test(lire("src/lib/officialTools.ts")), "officialTools.ts ne doit rien importer");
  const liens = Object.entries(outils.OFFICIAL_TOOLS);
  assert.deepEqual(liens.map(([nom]) => nom).sort(), ["digitalWellbeingHelp", "familyLinkWellbeingHelp", "youtubeHistory", "youtubeParentHelp"]);
  for (const [nom, lien] of liens) {
    const url = new URL(lien);
    assert.equal(url.protocol, "https:", nom);
    assert.ok(["myactivity.google.com", "support.google.com"].includes(url.host), `${nom} : ${url.host} n'est pas une page officielle attendue`);
    // Ni paramètre, ni ancre, ni identifiant : rien de la famille ne peut partir dans le lien.
    assert.deepEqual([url.search, url.hash, url.username, url.password], ["", "", "", ""], nom);
    assert.equal(url.href, lien, `${nom} : adresse à écrire sous sa forme exacte`);
  }
  assert.equal(new Set(liens.map(([, lien]) => lien)).size, liens.length, "deux liens identiques");
});

test("outils officiels : l'application parent n'y renvoie que par ces liens, dans un nouvel onglet, sans dire d'où l'on vient", () => {
  const source = lire("src/components/SocialVideoHelp.tsx");
  assert.ok(!/https?:\/\//.test(source), "aucune adresse en dur dans le composant : elles vivent dans officialTools.ts");
  for (const nom of Object.keys(outils.OFFICIAL_TOOLS)) assert.ok(source.includes(`tool="${nom}"`), `lien « ${nom} » jamais proposé`);
  const balises = source.match(/<a\s[^>]*>/g) ?? [];
  assert.equal(balises.length, 1, "un seul gabarit de lien");
  assert.match(balises[0], /target="_blank"/);
  assert.match(balises[0], /rel="noopener noreferrer"/);
  // Le composant ne lit et n'envoie rien : ni serveur, ni stockage, ni requête.
  assert.ok(!/supabase|fetch\(|localStorage|sessionStorage|navigator\./.test(source), "le composant ne doit rien lire ni envoyer");
});

/* --------------------------- Encadré et guide : textes ----------------------- */
/** Toutes les chaînes d'une branche du catalogue. */
const chaines = (noeud) => (typeof noeud === "string" ? [noeud] : Object.values(noeud).flatMap(chaines));

test("textes : l'encadré dit ce qui ne se voit pas et pourquoi, le guide dit où et avec qui regarder", () => {
  const H = fr.views.filtering.socialVideoHelp;
  assert.equal(H.unseen.title, "Ce qui ne se voit pas, et pourquoi");
  assert.match(H.unseen.hidden, /pages ouvertes/);
  assert.match(H.unseen.hidden, /vidéos regardées/);
  assert.match(H.unseen.why, /ne lit ni l’écran ni le contenu/);
  // C'est l'application qui ne voit que le nom du site : le téléphone, lui, affiche bien les pages.
  assert.match(H.unseen.why, /elle n’en voit que le nom du site/);
  // Les outils officiels se lisent sur le téléphone ou le compte de l'enfant, avec lui.
  assert.match(H.official.intro, /sur le téléphone de votre enfant ou avec son compte/);
  assert.match(H.official.intro, /avec votre enfant/);
  assert.match(H.official.intro, /ne vous demande jamais son mot de passe/);
  for (const guide of [H.official.youtube, H.official.time]) {
    const etapes = Object.keys(guide).filter((k) => /^step\d+$/.test(k));
    assert.ok(etapes.length >= 3, "un guide pas à pas a au moins trois étapes");
    assert.match(guide.step1, /téléphone de votre enfant/);
    assert.match(guide.step1, /en sa présence/);
  }
  assert.match(H.official.youtube.limits, /incomplet/);
});

test("guide YouTube : l'adresse se tape sur le téléphone de l'enfant ; le bouton dit qu'il ouvre la page sur l'appareil du parent", () => {
  const Y = fr.views.filtering.socialVideoHelp.official.youtube;
  // Le bouton est dans l'application parent : touché sur l'appareil du parent, il montre l'historique
  // du compte Google du parent. Aucune étape ne doit donc y renvoyer.
  for (const etape of [Y.step1, Y.step2, Y.step3, Y.step4]) assert.ok(!/bouton/i.test(etape), `une étape renvoie au bouton : ${etape}`);
  assert.match(Y.step2, /^Sur ce téléphone/);
  assert.match(Y.step2, /tapez l’adresse \{address\}/);
  assert.match(Y.step3, /« Historique YouTube », puis « Gérer l’historique »/);
  // L'adresse à taper est celle de la page officielle, prise dans la liste des liens.
  assert.equal(new URL(outils.OFFICIAL_TOOLS.youtubeHistory).host, "myactivity.google.com");
  const source = lire("src/components/SocialVideoHelp.tsx");
  assert.match(source, /youtube\.step2", \{ address: new URL\(OFFICIAL_TOOLS\.youtubeHistory\)\.host \}/);
  // Le bouton dit où il ouvre la page, et ce qu'on y verrait ; c'est écrit AVANT le bouton.
  assert.match(Y.here, /sur l’appareil que vous utilisez en ce moment/);
  assert.match(Y.here, /si ce n’est pas le téléphone de votre enfant, vous verrez votre propre historique, pas le sien/);
  assert.match(Y.open, /sur cet appareil$/);
  const [avertissement, bouton] = [source.indexOf("official.youtube.here"), source.indexOf('tool="youtubeHistory"')];
  assert.ok(avertissement > 0 && avertissement < bouton, "l'avertissement doit précéder le bouton");
});

test("textes : des phrases pour un parent — « application parent », jamais « console »", () => {
  const nouveaux = [...chaines(fr.views.filtering.socialVideoHelp), ...chaines(fr.views.applications.socialVideo),
    fr.views.filtering.journal.socialVideoIntro, fr.views.filtering.journal.socialVideoEmpty, fr.views.filtering.journal.partialHintYoung];
  assert.ok(nouveaux.length >= 30);
  for (const texte of nouveaux) {
    assert.ok(!/console/i.test(texte), `« console » dans : ${texte}`);
    assert.ok(!/DNS|VPN|paquet|package|API/.test(texte), `mot technique dans : ${texte}`);
  }
  assert.match(fr.views.applications.socialVideo.listNote, /application parent/);
  assert.match(fr.views.applications.socialVideo.sub.other, /Jamais ce qui a été regardé/);
});
