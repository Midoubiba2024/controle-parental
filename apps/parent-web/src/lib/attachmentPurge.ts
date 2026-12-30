/* =============================================================================
   Lot B3 (Points B & D) — Utilitaires purs pour la purge par lots et la
   normalisation/envoi des pièces jointes dans Supabase Storage.
   Module PUR (aucun import à l'exécution) testé par scripts/test-logic.mjs.
   ============================================================================= */

const MIME_ALIASES: Readonly<Record<string, string>> = {
  "audio/x-wav": "audio/wav",
  "audio/m4a": "audio/mp4",
  "audio/mp4a-latm": "audio/mp4",
  "application/ogg": "audio/ogg",
};

/** Ramène les variantes MIME rencontrées sur mobile/PC au type officiel du compartiment. */
export function normalizeAttachmentMime(mime: string): string {
  const clean = (mime || "").toLowerCase().trim();
  return MIME_ALIASES[clean] ?? clean;
}

/**
 * Construit le File effectivement transmis à storage-js : storage-js@2.117.2
 * construit un FormData à partir de `file.type` et ignore l'option `contentType`.
 * Sans ce wrapper, un `.m4a` ou `.docx` dont `file.type === ""` part en
 * `application/octet-stream` et est refusé par `allowed_mime_types`.
 */
export function buildAttachmentUploadFile(file: File, fileName: string, mimeType: string): File {
  const normalized = normalizeAttachmentMime(mimeType);
  if (file.type === normalized && file.name === fileName) return file;
  return new File([file], fileName, { type: normalized });
}

/** Découpe une liste de chemins Storage en lots de taille bornée (ex. 50) pour `remove()`. */
export function chunkStoragePaths(paths: readonly string[], size = 50): string[][] {
  if (paths.length === 0 || size <= 0) return [];
  const out: string[][] = [];
  for (let i = 0; i < paths.length; i += size) {
    out.push(paths.slice(i, i + size));
  }
  return out;
}
