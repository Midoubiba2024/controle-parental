/* =============================================================================
   Lot B3 — Pièces jointes de la conversation interne (côté application parent).
   Images (3 max, réduites + EXIF retirés), courte vidéo (1 max, ≤ 30 s et 20 Mo),
   message vocal (1 max, ≤ 60 s, fichier choisi ou voix du parent enregistrée
   sur son appareil après un geste explicite dans la conversation),
   document (1 max, ≤ 10 Mo : PDF, Word, Excel, PowerPoint, texte).
   L'application enfant passe par le dictaphone du téléphone sans demander le micro.
   Dans les deux applications, aucun enregistrement automatique, en arrière-plan
   ou à distance. Le vocal n'est envoyé qu'après validation.
   Stockage privé Supabase Storage « message-attachments » (conservation 30 jours,
   plafond familial 700 Mo, 20 pièces/jour/personne).
   ============================================================================= */
import { supabase } from "./supabase";
import { errorMessage, t } from "../i18n";
import { buildAttachmentUploadFile, chunkStoragePaths, normalizeAttachmentMime } from "./attachmentPurge";

export type AttachmentKind = "image" | "video" | "audio" | "document";

export interface MessageAttachment {
  id: string;
  family_id: string;
  child_id: string;
  message_id: string | null;
  sender_role: "parent" | "child";
  kind: AttachmentKind;
  mime_type: string;
  file_name: string;
  size_bytes: number;
  duration_sec: number | null;
  storage_path: string;
  created_at: string;
  expires_at: string;
  purged_at: string | null;
  /** URL signée temporaire (jamais persistée). */
  signedUrl?: string | null;
}

export interface PendingAttachment {
  key: string;
  kind: AttachmentKind;
  file: File;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  durationSec: number | null;
  previewUrl: string | null;
  recordedHere?: boolean;
}

const BUCKET = "message-attachments";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_SEC = 30;
export const MAX_AUDIO_SEC = 60;
const MAX_IMAGE_DIM = 1600;

export const ATTACHMENT_ACCEPT = [
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
  "video/mp4", "video/quicktime", "video/webm", "video/3gpp",
  "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/webm", "audio/wav", "audio/x-m4a",
  "application/pdf", "text/plain",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
].join(",");

const FORBIDDEN_EXT = /\.(apk|aab|exe|msi|bat|cmd|sh|js|vbs|scr|jar|com|pif|svg)$/i;

const ALLOWED_MIMES: Record<AttachmentKind, readonly string[]> = {
  image: ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"],
  video: ["video/mp4", "video/quicktime", "video/webm", "video/3gpp"],
  audio: ["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/webm", "audio/3gpp", "audio/amr", "audio/wav", "audio/x-m4a"],
  document: [
    "application/pdf", "text/plain", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
};

function inferMime(file: File): string {
  const m = normalizeAttachmentMime(file.type || "");
  if (m) return m;
  const n = file.name.toLowerCase();
  if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".mp4")) return "video/mp4";
  if (n.endsWith(".mov")) return "video/quicktime";
  if (n.endsWith(".mp3")) return "audio/mpeg";
  if (n.endsWith(".m4a")) return "audio/mp4";
  if (n.endsWith(".ogg")) return "audio/ogg";
  if (n.endsWith(".wav")) return "audio/wav";
  if (n.endsWith(".pdf")) return "application/pdf";
  if (n.endsWith(".txt")) return "text/plain";
  if (n.endsWith(".doc")) return "application/msword";
  if (n.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (n.endsWith(".xls")) return "application/vnd.ms-excel";
  if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (n.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
  if (n.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  return "";
}

export function classifyFile(file: File): { kind: AttachmentKind; mime: string } | null {
  if (FORBIDDEN_EXT.test(file.name)) return null;
  const mime = inferMime(file);
  for (const kind of ["image", "video", "audio", "document"] as const) {
    if (ALLOWED_MIMES[kind].includes(mime)) return { kind, mime };
  }
  return null;
}

/** Réduit une image sur canvas (max 1600 px, JPEG 82 %) pour retirer les métadonnées EXIF et alléger le fichier. */
async function compressImage(file: File): Promise<{ file: File; mime: string } | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) { bmp.close(); return null; }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) return null;
    const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
    const compressed = new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
    return { file: compressed, mime: "image/jpeg" };
  } catch {
    return null;
  }
}

/** Mesure la durée d'une vidéo ou d'un fichier audio côté navigateur (null si illisible). */
function readMediaDuration(file: File, tag: "video" | "audio"): Promise<number | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(tag);
    el.preload = "metadata";
    const done = (val: number | null) => {
      URL.revokeObjectURL(url);
      resolve(val);
    };
    const timer = window.setTimeout(() => done(null), 4_000);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done(Number.isFinite(el.duration) ? Math.ceil(el.duration) : null);
    };
    el.onerror = () => { window.clearTimeout(timer); done(null); };
    el.src = url;
  });
}

/** Valide et prépare des fichiers choisis par le parent avant l'envoi. */
export async function preparePendingFiles(
  picked: FileList | File[],
  existing: readonly PendingAttachment[],
  recording?: { file: File; seconds: number },
): Promise<{ items: PendingAttachment[]; error: string | null }> {
  const files = Array.from(picked);
  if (files.length === 0) return { items: [...existing], error: null };

  const out: PendingAttachment[] = [...existing];
  for (const raw of files) {
    const cls = classifyFile(raw);
    if (!cls) return { items: out, error: t("views.messages.attachments.errors.typeForbidden") };

    if (cls.kind === "image") {
      if (out.some((x) => x.kind !== "image")) {
        return { items: out, error: t("views.messages.attachments.errors.mixNotAllowed") };
      }
      if (out.length >= 3) {
        return { items: out, error: t("views.messages.attachments.errors.maxImages") };
      }
      const compressed = await compressImage(raw);
      if (!compressed) return { items: out, error: t("views.messages.attachments.errors.imageProcessing") };
      const { file, mime } = compressed;
      if (file.size > MAX_IMAGE_BYTES) {
        return { items: out, error: t("views.messages.attachments.errors.tooLarge", { max: 5 }) };
      }
      out.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: "image",
        file,
        mimeType: mime,
        fileName: file.name,
        sizeBytes: file.size,
        durationSec: null,
        previewUrl: typeof URL !== "undefined" ? URL.createObjectURL(file) : null,
      });
      continue;
    }

    if (out.length > 0) {
      return { items: out, error: t("views.messages.attachments.errors.singleNonImage") };
    }

    if (cls.kind === "video") {
      if (raw.size > MAX_VIDEO_BYTES) {
        return { items: out, error: t("views.messages.attachments.errors.tooLarge", { max: 20 }) };
      }
      const dur = await readMediaDuration(raw, "video");
      if (dur == null) return { items: out, error: t("views.messages.attachments.errors.durationUnknown") };
      if (dur > MAX_VIDEO_SEC) {
        return { items: out, error: t("views.messages.attachments.errors.videoTooLong", { max: MAX_VIDEO_SEC }) };
      }
      out.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: "video",
        file: raw,
        mimeType: cls.mime,
        fileName: raw.name,
        sizeBytes: raw.size,
        durationSec: dur,
        previewUrl: null,
      });
    } else if (cls.kind === "audio") {
      if (raw.size > MAX_AUDIO_BYTES) {
        return { items: out, error: t("views.messages.attachments.errors.tooLarge", { max: 10 }) };
      }
      // Le WebM de MediaRecorder peut annoncer une durée infinie dans <audio>.
      const dur = recording?.file === raw ? recording.seconds : await readMediaDuration(raw, "audio");
      if (dur == null) return { items: out, error: t("views.messages.attachments.errors.durationUnknown") };
      if (dur > MAX_AUDIO_SEC) {
        return { items: out, error: t("views.messages.attachments.errors.audioTooLong", { max: MAX_AUDIO_SEC }) };
      }
      out.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: "audio",
        file: raw,
        mimeType: cls.mime,
        fileName: raw.name,
        sizeBytes: raw.size,
        durationSec: dur,
        previewUrl: null,
        recordedHere: recording?.file === raw,
      });
    } else {
      if (raw.size > MAX_DOC_BYTES) {
        return { items: out, error: t("views.messages.attachments.errors.tooLarge", { max: 10 }) };
      }
      out.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: "document",
        file: raw,
        mimeType: cls.mime,
        fileName: raw.name,
        sizeBytes: raw.size,
        durationSec: null,
        previewUrl: null,
      });
    }
  }
  return { items: out, error: null };
}

/** Traduit les erreurs RPC de pièces jointes en français simple. */
function attachmentRpcError(err: { message?: string } | null): string {
  const m = err?.message ?? "";
  if (m.includes("daily_limit_reached")) return t("views.messages.attachments.errors.dailyLimit");
  if (m.includes("family_storage_full")) return t("views.messages.attachments.errors.familyFull");
  if (m.includes("attachment_type_forbidden")) return t("views.messages.attachments.errors.typeForbidden");
  if (m.includes("attachment_too_large")) return t("views.messages.attachments.errors.tooLarge", { max: 20 });
  if (m.includes("attachment_too_long")) return t("views.messages.attachments.errors.videoTooLong", { max: 30 });
  return errorMessage(err);
}

/** Téléverse les pièces jointes préparées et les rattache à un message existant. */
export async function uploadAttachmentsForMessage(
  childId: string,
  messageId: string,
  items: readonly PendingAttachment[],
): Promise<{ error: string | null }> {
  if (items.length === 0) return { error: null };
  const ids: string[] = [];
  for (const item of items) {
    const prep = await supabase.rpc("attachment_prepare_upload", {
      p_child_id: childId,
      p_kind: item.kind,
      p_mime_type: item.mimeType,
      p_file_name: item.fileName,
      p_size_bytes: item.sizeBytes,
      p_duration_sec: item.durationSec,
      p_message_id: null,
    });
    if (prep.error || !prep.data) return { error: attachmentRpcError(prep.error) };
    const { id, storage_path } = prep.data as { id: string; storage_path: string };
    const uploadFile = buildAttachmentUploadFile(item.file, item.fileName, item.mimeType);
    const up = await supabase.storage.from(BUCKET).upload(storage_path, uploadFile, {
      contentType: uploadFile.type || item.mimeType,
      upsert: false,
    });
    if (up.error) return { error: errorMessage(up.error) };
    ids.push(id);
  }
  const link = await supabase.rpc("attachment_attach_message", {
    p_attachment_ids: ids,
    p_message_id: messageId,
  });
  if (link.error) return { error: attachmentRpcError(link.error) };
  return { error: null };
}

/** Charge les pièces jointes des messages de l'enfant avec liens signés temporaires (5 min). */
export async function loadAttachmentsByMessage(
  childId: string,
): Promise<Map<string, MessageAttachment[]>> {
  const out = new Map<string, MessageAttachment[]>();
  const { data, error } = await supabase
    .from("message_attachments")
    .select("*")
    .eq("child_id", childId)
    .not("message_id", "is", null)
    .order("created_at", { ascending: true })
    .limit(300);
  if (error || !Array.isArray(data)) return out;

  const rows = data as MessageAttachment[];
  const now = Date.now();
  const active = rows.filter((r) => !r.purged_at && Date.parse(r.expires_at) > now);
  const urls = new Map<string, string>();
  if (active.length > 0) {
    const signed = await supabase.storage.from(BUCKET).createSignedUrls(
      active.map((r) => r.storage_path),
      300,
    );
    if (Array.isArray(signed.data)) {
      for (const s of signed.data) {
        if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
      }
    }
  }

  for (const r of rows) {
    if (!r.message_id) continue;
    const list = out.get(r.message_id) ?? [];
    list.push({ ...r, signedUrl: urls.get(r.storage_path) ?? null });
    out.set(r.message_id, list);
  }
  return out;
}

/** Nettoie discrètement les fichiers expirés (> 30 jours) ou mis en file dans Supabase Storage (sans service_role). */
export async function purgeExpiredAttachments(familyId: string, childId: string | null = null): Promise<void> {
  const { data, error } = await supabase.rpc("attachments_expired_paths", {
    p_family_id: familyId,
    p_child_id: childId,
  });
  if (error || !Array.isArray(data) || data.length === 0) return;
  const rows = data as { id: string; storage_path: string }[];
  const rm = await supabase.storage.from(BUCKET).remove(rows.map((r) => r.storage_path));
  if (!rm.error) {
    // La garde serveur (attachments_mark_purged) vérifie storage.objects et ne marque
    // que les lignes dont le fichier n'existe plus (y compris orphelins ou après coupure).
    await supabase.rpc("attachments_mark_purged", { p_ids: rows.map((r) => r.id) });
  }
}

const RPC_MISSING = new Set(["PGRST202", "42883"]);

/**
 * Point B : efface tous les fichiers joints d'un enfant (ou de toute la famille)
 * dans Supabase Storage AVANT rgpd_delete_child / rgpd_delete_family / delete_my_account,
 * tant que le parent dispose encore des droits RLS sur ces objets.
 * Réessaie une fois si des fichiers restent, puis renvoie le nombre de fichiers restants
 * (jamais d'échec silencieux).
 */
export async function purgeAllAttachmentsBeforeDelete(
  familyId: string,
  childId: string | null = null,
): Promise<{ remaining: number; error: string | null }> {
  let lastError: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const prep = await supabase.rpc("attachments_prepare_erasure", {
      p_family_id: familyId,
      p_child_id: childId,
    });
    if (prep.error) {
      // Serveur antérieur à 0115 : aucune table de pièces jointes, rien à purger.
      if (RPC_MISSING.has(prep.error.code ?? "")) return { remaining: 0, error: null };
      lastError = errorMessage(prep.error);
      continue;
    }
    const rows = Array.isArray(prep.data) ? (prep.data as { id: string; storage_path: string }[]) : [];
    if (rows.length === 0) return { remaining: 0, error: null };

    const byPath = new Map(rows.map((r) => [r.storage_path, r.id]));
    const idsToMark: string[] = [];
    for (const batch of chunkStoragePaths(rows.map((r) => r.storage_path), 50)) {
      const rm = await supabase.storage.from(BUCKET).remove(batch);
      if (rm.error) {
        lastError = errorMessage(rm.error);
        continue;
      }
      for (const p of batch) {
        const id = byPath.get(p);
        if (id) idsToMark.push(id);
      }
    }
    if (idsToMark.length > 0) {
      const mk = await supabase.rpc("attachments_mark_purged", { p_ids: idsToMark });
      if (mk.error) lastError = errorMessage(mk.error);
    }

    const check = await supabase.rpc("attachments_expired_paths", {
      p_family_id: familyId,
      p_child_id: childId,
    });
    if (!check.error && Array.isArray(check.data) && check.data.length === 0) {
      return { remaining: 0, error: null };
    }
    const remaining = Array.isArray(check.data) ? check.data.length : rows.length;
    if (attempt === 1) {
      return { remaining, error: lastError ?? t("views.privacy.attachmentsPurgeFailed") };
    }
  }
  return { remaining: 1, error: lastError ?? t("views.privacy.attachmentsPurgeFailed") };
}

export function fmtFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}
