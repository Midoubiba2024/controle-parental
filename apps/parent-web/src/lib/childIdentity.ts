import { supabase } from "./supabase";

// Clés communes avec Look et Avatar. Encres pour fond clair puis sombre.
export const identityColors = {
  AMANA: ["#924125", "#FFB89C"],
  PRINCESS: ["#942956", "#FFADD3"],
  OCEAN: ["#035B87", "#83D7FF"],
  FOREST: ["#226341", "#8FE3AC"],
  STARRY_NIGHT: ["#544398", "#C7BCFF"],
} as const;
export type IdentityColor = keyof typeof identityColors;
export type ChildAvatar = "UNICORN" | "DOLPHIN" | "FOX" | "MOON";
export interface ChildIdentity {
  child_id: string;
  color: IdentityColor;
  avatar: ChildAvatar;
  jpeg_base64: string | null;
  revision: string;
}

/** Centre relatif de l'image source (0..1), zoom entre 1 et 4. */
export interface ProfileCrop { x: number; y: number; zoom: number }

export async function cropProfilePhoto(file: Blob, crop: ProfileCrop = { x: .5, y: .5, zoom: 1 }) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 320;
    const side = Math.min(image.width, image.height) / Math.max(1, Math.min(4, crop.zoom));
    const start = (size: number, center: number) => Math.min(size - side, Math.max(0, center * size - side / 2));
    canvas.getContext("2d")!.drawImage(image, start(image.width, crop.x), start(image.height, crop.y),
      side, side, 0, 0, 320, 320);
    // Retirer aussi le profil ICC ajouté par certains navigateurs.
    const jpeg = atob(canvas.toDataURL("image/jpeg", .85).split(",")[1]);
    let clean = jpeg.slice(0, 2);
    for (let i = 2; i < jpeg.length;) {
      const marker = jpeg.charCodeAt(i + 1);
      if (marker === 0xda) return btoa(clean + jpeg.slice(i));
      const end = i + 2 + jpeg.charCodeAt(i + 2) * 256 + jpeg.charCodeAt(i + 3);
      if (marker < 0xe0) clean += jpeg.slice(i, end);
      i = end;
    }
    throw new TypeError();
  } finally { image.close(); }
}

export function getChildIdentity(childId: string) {
  return saveChildIdentity(childId, {});
}

/** photo absente = garder, null = effacer. Appeler après validation du cadrage. */
export async function saveChildIdentity(childId: string, change: {
  color?: IdentityColor; avatar?: ChildAvatar; photo?: Blob | null; crop?: ProfileCrop;
}): Promise<ChildIdentity> {
  const { data, error } = await supabase.rpc("child_identity", {
    p_child: childId, p_color: change.color, p_avatar: change.avatar,
    p_remove: change.photo === null,
    p_jpeg_base64: change.photo ? await cropProfilePhoto(change.photo, change.crop) : undefined,
  });
  if (error) throw error;
  return data as ChildIdentity;
}
