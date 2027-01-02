// Protections ATTENDUES qui manquent sur les téléphones d'un enfant. Un seul calcul, pour la bannière
// du tableau de bord et pour le résumé de l'accueil.
import { grantedEver, lastReportAt, permissionLoss, type PermissionKey } from "./reports";
import type { Device, DeviceReportState, DeviceStatus } from "./types";

export type ProtectionKey = PermissionKey | "perm_device_admin" | "supervision_stopped";

export function protectionState(
  status: readonly DeviceStatus[], devices: readonly Device[],
  /** La localisation n'est attendue que si le partage est activé pour l'enfant. */
  locationExpected: boolean,
  serverStates: readonly DeviceReportState[] | null,
) {
  // Appareils ACTIFS (non révoqués) uniquement — un appareil retiré ne doit pas
  // maintenir la bannière rouge jusqu'à la purge de rétention.
  const liveDevices = new Map(devices.filter((d) => !d.revoked_at).map((d) => [d.id, d]));

  // LOT 17 (#37) : « retirée » (accordée puis retirée) ≠ « pas encore accordée »
  // (installation en cours) — le parent ne croit plus à tort qu'une protection a
  // été retirée juste après l'appairage.
  const removed = new Set<ProtectionKey>();
  const pending = new Set<ProtectionKey>();
  let signalAt: string | null = null;
  for (const s of status) {
    const dev = liveDevices.get(s.device_id);
    if (!dev) continue;                       // appareil révoqué / inconnu → ignoré
    const state = serverStates?.find((r) => r.device_id === s.device_id);
    const ever = grantedEver(s.perm_ever_granted, state);
    const mark = (k: PermissionKey) =>
      (permissionLoss(k, ever) === "removed" ? removed : pending).add(k);
    if (s.perm_usage_access === false) mark("perm_usage_access");
    if (s.perm_notifications === false) mark("perm_notifications");
    if (s.perm_location === false && locationExpected) mark("perm_location");
    // Renforcé demandé mais non actif (l'app n'est pas propriétaire de l'appareil) :
    // le blocage repasse par l'écran de pause, la superposition est donc attendue.
    const pauseScreenNeeded = dev.mode === "standard" || s.is_device_owner === false;
    if (s.perm_overlay === false && pauseScreenNeeded) mark("perm_overlay");
    if (s.device_admin_removed) removed.add("perm_device_admin");
    if (s.supervision_state != null && s.supervision_state !== "active") removed.add("supervision_stopped");
    // LOT 30 : un relevé réussi sans changement ne crée aucune ligne d'état, il confirme la dernière.
    signalAt = lastReportAt(signalAt, lastReportAt(s.signal_at ?? s.captured_at, state?.last_report_at));
  }
  return { removed, pending, signalAt };
}
