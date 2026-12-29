/* =============================================================================
   Observation n° 14 — Services de RÉSEAUX SOCIAUX et de VIDÉO connus.

   SEULE liste de l'application parent : noms de sites (journal du filtrage) et
   noms d'applications Android (temps passé par application). Fichier de données
   PUR, sans aucun import : vérifié par scripts/test-logic-reseaux-video.mjs
   (npm run test:logic) et chargé par scripts/check-filter.mjs.

   LIGNE ROUGE : la liste sert à RANGER ce qui est déjà relevé (un nom de site et
   une heure, une durée par application). Elle ne dit jamais quelle page ou quelle
   vidéo a été vue : le téléphone ne le sait pas et ne lit ni l'écran ni le contenu.

   Les sites de réseaux sociaux reprennent la liste « social » du téléphone
   (apps/child-android/listes-sites/base/social.txt) : l'essai échoue si un site de
   cette liste n'est pas reconnu ici. Les messageries (WhatsApp…) n'y sont pas, comme
   sur le téléphone.

   À revoir quand un service change d'adresse ou d'application, puis changer la date.
   ============================================================================= */

/** Dernière relecture de la liste (affichée au parent). */
export const KNOWN_SERVICES_REVISED = "2026-12-28";

export type ServiceKind = "social" | "video";

export interface MessagingService {
  key: string;
  /** Nom de marque (ou libellé générique pour les SMS du téléphone). */
  label: string;
  /** Noms des applications Android (identifiants de paquet exacts). */
  packages: readonly string[];
}

/**
 * Lot A6 — Applications de MESSAGERIE connues (hors réseaux sociaux).
 * Ce classement passe AVANT le type déclaré par Android sur le téléphone :
 * les applications de SMS et de messagerie se déclarent souvent « social »,
 * ce qui les faisait apparaître à tort dans « Réseaux sociaux et vidéo ».
 */
export const MESSAGING_SERVICES: readonly MessagingService[] = [
  {
    key: "sms", label: "SMS",
    packages: [
      "com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.mms",
      "com.android.messaging", "com.miui.mms", "com.oneplus.mms", "com.sonyericsson.conversations",
      "com.motorola.messaging", "com.huawei.message",
    ],
  },
  { key: "whatsapp", label: "WhatsApp", packages: ["com.whatsapp", "com.whatsapp.w4b"] },
  {
    key: "telegram", label: "Telegram",
    packages: ["org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "org.thunderdog.challegram"],
  },
  { key: "signal", label: "Signal", packages: ["org.thoughtcrime.securesms"] },
  { key: "messenger", label: "Messenger", packages: ["com.facebook.orca", "com.facebook.mlite"] },
  { key: "viber", label: "Viber", packages: ["com.viber.voip"] },
  { key: "skype", label: "Skype", packages: ["com.skype.raider", "com.skype.m2"] },
];

export interface SocialVideoService {
  key: string;
  /** Nom de marque : jamais traduit. */
  label: string;
  /** Le premier type est celui qu'on affiche ; TikTok est un réseau social ET de la vidéo. */
  kinds: readonly ServiceKind[];
  /** Noms de sites : chacun vaut pour lui-même et pour ses sous-domaines. */
  sites: readonly string[];
  /** Adresses EXACTES d'un domaine partagé avec d'autres services (googleapis.com). */
  hosts?: readonly string[];
  /** Noms des applications Android (identifiants de paquet). */
  packages: readonly string[];
}

// ytimg.com (vignettes de YouTube) est volontairement ABSENT : les résultats d'un
// moteur de recherche en affichent sans qu'aucune vidéo ne soit ouverte.
// fbcdn.net (images de Facebook, d'Instagram et de WhatsApp à la fois) aussi.
export const SOCIAL_VIDEO_SERVICES: readonly SocialVideoService[] = [
  // --- Vidéo -------------------------------------------------------------------
  { key: "youtube", label: "YouTube", kinds: ["video"],
    sites: ["youtube.com", "youtu.be", "googlevideo.com", "youtube-nocookie.com"],
    hosts: ["youtubei.googleapis.com", "youtube.googleapis.com"],
    packages: ["com.google.android.youtube", "com.google.android.youtube.tv"] },
  { key: "youtubekids", label: "YouTube Kids", kinds: ["video"],
    sites: ["youtubekids.com"], packages: ["com.google.android.apps.youtube.kids"] },
  { key: "twitch", label: "Twitch", kinds: ["video"],
    sites: ["twitch.tv", "ttvnw.net"], packages: ["tv.twitch.android.app"] },
  { key: "netflix", label: "Netflix", kinds: ["video"],
    sites: ["netflix.com", "nflxvideo.net"], packages: ["com.netflix.mediaclient"] },
  { key: "disney", label: "Disney+", kinds: ["video"],
    sites: ["disneyplus.com"], packages: ["com.disney.disneyplus"] },
  { key: "primevideo", label: "Prime Video", kinds: ["video"],
    sites: ["primevideo.com"], packages: ["com.amazon.avod.thirdpartyclient"] },
  { key: "dailymotion", label: "Dailymotion", kinds: ["video"],
    sites: ["dailymotion.com"], packages: ["com.dailymotion.dailymotion"] },
  { key: "vimeo", label: "Vimeo", kinds: ["video"],
    sites: ["vimeo.com"], packages: ["com.vimeo.android.videoapp"] },
  { key: "francetv", label: "france.tv", kinds: ["video"],
    sites: ["france.tv"], packages: ["fr.francetv.pluzz"] },
  { key: "arte", label: "Arte", kinds: ["video"],
    sites: ["arte.tv"], packages: ["tv.arte.plus7"] },
  { key: "tf1", label: "TF1+", kinds: ["video"],
    sites: ["tf1.fr"], packages: ["fr.tf1.mytf1"] },
  { key: "m6", label: "M6+", kinds: ["video"],
    sites: ["6play.fr", "m6.fr"], packages: ["fr.m6.m6replay"] },
  { key: "canal", label: "Canal+", kinds: ["video"],
    sites: ["canalplus.com", "mycanal.fr"], packages: ["com.canal.android.canal"] },
  { key: "molotov", label: "Molotov", kinds: ["video"],
    sites: ["molotov.tv"], packages: ["tv.molotov.app"] },

  // --- Réseaux sociaux (mêmes sites que la liste « social » du téléphone) ---------
  { key: "tiktok", label: "TikTok", kinds: ["social", "video"],
    sites: ["tiktok.com", "tiktokv.com", "tiktokv.eu", "tiktokv.us", "tiktokcdn.com", "tiktokcdn-eu.com",
      "tiktokcdn-us.com", "ttwstatic.com", "musical.ly"],
    packages: ["com.zhiliaoapp.musically", "com.zhiliaoapp.musically.go", "com.ss.android.ugc.trill"] },
  { key: "instagram", label: "Instagram", kinds: ["social"],
    sites: ["instagram.com", "cdninstagram.com"], packages: ["com.instagram.android", "com.instagram.lite"] },
  { key: "threads", label: "Threads", kinds: ["social"],
    sites: ["threads.net", "threads.com"], packages: ["com.instagram.barcelona"] },
  { key: "facebook", label: "Facebook", kinds: ["social"],
    sites: ["facebook.com", "fb.com"], packages: ["com.facebook.katana", "com.facebook.lite"] },
  { key: "snapchat", label: "Snapchat", kinds: ["social"],
    sites: ["snapchat.com", "sc-cdn.net"], packages: ["com.snapchat.android"] },
  { key: "x", label: "X (Twitter)", kinds: ["social"],
    sites: ["x.com", "twitter.com", "twimg.com"], packages: ["com.twitter.android", "com.twitter.android.lite"] },
  { key: "reddit", label: "Reddit", kinds: ["social"],
    sites: ["reddit.com", "redd.it", "redditmedia.com", "redditstatic.com"], packages: ["com.reddit.frontpage"] },
  { key: "discord", label: "Discord", kinds: ["social"],
    sites: ["discord.com", "discord.gg", "discordapp.com", "discordapp.net"], packages: ["com.discord"] },
  { key: "pinterest", label: "Pinterest", kinds: ["social"],
    sites: ["pinterest.com", "pinterest.fr", "pinimg.com"], packages: ["com.pinterest", "com.pinterest.twa"] },
  { key: "tumblr", label: "Tumblr", kinds: ["social"],
    sites: ["tumblr.com"], packages: ["com.tumblr"] },
  { key: "bluesky", label: "Bluesky", kinds: ["social"],
    sites: ["bsky.app", "bsky.social"], packages: ["xyz.blueskyweb.app"] },
  { key: "mastodon", label: "Mastodon", kinds: ["social"],
    sites: ["mastodon.social"], packages: ["org.joinmastodon.android"] },
  { key: "bereal", label: "BeReal", kinds: ["social"],
    sites: ["bereal.com", "bere.al"], packages: ["com.bereal.ft"] },
  { key: "vk", label: "VK", kinds: ["social"],
    sites: ["vk.com"], packages: ["com.vkontakte.android"] },
  { key: "ok", label: "OK.ru", kinds: ["social"],
    sites: ["ok.ru"], packages: ["ru.ok.android"] },
  { key: "weibo", label: "Weibo", kinds: ["social"],
    sites: ["weibo.com"], packages: ["com.sina.weibo"] },
];

const cleanName = (name: string) => name.trim().toLowerCase().replace(/\.$/, "");

/**
 * Service de réseaux sociaux ou de vidéo auquel appartient un nom de site relevé
 * par le filtrage (le site lui-même ou l'un de ses sous-domaines) ; null sinon.
 */
export function serviceOfHost(host: string): SocialVideoService | null {
  const h = cleanName(host);
  if (!h) return null;
  return SOCIAL_VIDEO_SERVICES.find((s) => (s.hosts ?? []).includes(h)
    || s.sites.some((site) => h === site || h.endsWith(`.${site}`))) ?? null;
}

/** Service auquel appartient une application Android (nom de paquet exact) ; null sinon. */
export function serviceOfPackage(packageName: string): SocialVideoService | null {
  const p = packageName.trim();
  return SOCIAL_VIDEO_SERVICES.find((s) => s.packages.includes(p)) ?? null;
}

/** Service de messagerie auquel appartient une application Android (paquet exact) ; null sinon. */
export function messagingServiceOfPackage(packageName: string): MessagingService | null {
  const p = packageName.trim();
  return MESSAGING_SERVICES.find((s) => s.packages.includes(p)) ?? null;
}

/** Vrai si le paquet est une application de messagerie (SMS, WhatsApp, Telegram, Signal, Messenger…). */
export function isMessagingPackage(packageName: string): boolean {
  return messagingServiceOfPackage(packageName) != null;
}
