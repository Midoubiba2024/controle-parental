import { useEffect, useState } from "react";

/**
 * L'heure d'expiration d'un code est-elle passée ? Calculé à chaque affichage, donc juste
 * dès le premier ; relu au plus toutes les 30 secondes, car un minuteur s'arrête pendant
 * la veille de l'appareil.
 */
export function useExpired(expiresAt: string): boolean {
  const [, reread] = useState(0);
  const left = new Date(expiresAt).getTime() - Date.now();
  const expired = !(left > 0);
  useEffect(() => {
    if (expired) return;
    const id = window.setTimeout(() => reread((n) => n + 1), Math.min(left, 30_000));
    return () => window.clearTimeout(id);
  });
  return expired;
}
