/* =============================================================================
   Lot A10 — Infobulles d'explication sur chaque bouton de l'application parent.
   Logique PURE de résolution : associe tout bouton (clé `data-help`, `data-testid`,
   libellé ou nom accessible) à une explication courte (1 ou 2 phrases : ce que
   fait le bouton et ce que voit l'enfant). Vérifié par scripts/check-button-help.mjs.
   ============================================================================= */

export type HelpKey =
  | "chat_record" | "chat_finish" | "chat_restart" | "chat_discard"
  | "chat_actions" | "chat_react" | "chat_reply" | "chat_cancel_reply" | "chat_quote"
  | "nav_overview" | "nav_alerts" | "nav_screen" | "nav_apps" | "nav_calls"
  | "nav_rules" | "nav_filter" | "nav_location" | "nav_security" | "nav_wellbeing"
  | "nav_requests" | "nav_messages" | "nav_family" | "nav_privacy" | "nav_settings"
  | "refresh" | "refresh_all" | "theme" | "bell" | "help" | "signout" | "menu" | "child_select" | "period_more"
  | "lock_now" | "block_phone" | "unblock_phone" | "pause" | "resume" | "ring" | "ring_stop"
  | "family_pause" | "family_resume"
  | "step_back" | "locate" | "period" | "send_message" | "message_mode" | "emoji"
  | "save" | "command_filter" | "rule_guide" | "rule_filter" | "validate_app" | "add_schedule" | "approve" | "deny" | "bonus"
  | "mark_read" | "mark_all_read" | "select_mode" | "delete" | "clear_all"
  | "export" | "open_page" | "show_more" | "retry" | "cancel" | "close" | "generic";

/** Correspondances exactes ou par mots-clés (français) pour les boutons sans `data-help`. */
const MATCHERS: readonly [RegExp, HelpKey][] = [
  [/^actualiser/i, "refresh"],
  [/^(clair|sombre|automatique|thème|apparence|mode )/i, "theme"],
  [/^alertes?( |$)/i, "bell"],
  [/aide|infobulle|^\?$/i, "help"],
  [/déconnexion|se déconnecter/i, "signout"],
  [/menu|ouvrir le menu|fermer le menu/i, "menu"],
  [/verrouiller l’écran|verrouiller/i, "lock_now"],
  [/débloquer le téléphone/i, "unblock_phone"],
  [/bloquer le téléphone/i, "block_phone"],
  [/mettre tout le monde en pause/i, "family_pause"],
  [/fin de la pause pour tous/i, "family_resume"],
  [/mettre en pause|^pause$/i, "pause"],
  [/^reprendre$/i, "resume"],
  [/arrêter la sonnerie/i, "ring_stop"],
  [/faire sonner/i, "ring"],
  [/demander la position/i, "locate"],
  [/^(récent|jour|semaine|mois|de… à…|\d+ jours|jour précédent|jour suivant|semaine précédente|semaine suivante|mois précédent|mois suivant)$/i, "period"],
  [/dans la conversation|à l’écran, tout de suite/i, "message_mode"],
  [/émoji|emoji/i, "emoji"],
  [/^envoyer$/i, "send_message"],
  [/^enregistrer/i, "save"],
  [/^valider/i, "validate_app"],
  [/ajouter un planning|ajouter un créneau/i, "add_schedule"],
  [/approuver|autoriser/i, "approve"],
  [/refuser/i, "deny"],
  [/accorder|bonus/i, "bonus"],
  [/tout marquer comme lu/i, "mark_all_read"],
  [/marquer comme lue?/i, "mark_read"],
  [/sélectionner/i, "select_mode"],
  [/tout effacer|effacer les plus de/i, "clear_all"],
  [/supprimer|effacer|retirer/i, "delete"],
  [/exporter|télécharger|sauvegarder/i, "export"],
  [/ouvrir la page|voir toutes|voir la liste|voir sur la carte|voir l’accord/i, "open_page"],
  [/afficher les|afficher moins|voir toutes les applications/i, "show_more"],
  [/réessayer/i, "retry"],
  [/annuler/i, "cancel"],
  [/fermer/i, "close"],
];

const NAV_LABELS: Record<string, HelpKey> = {
  "accueil": "nav_overview",
  "alertes": "nav_alerts",
  "temps d’écran": "nav_screen",
  "applications": "nav_apps",
  "appels": "nav_calls",
  "règles & pauses": "nav_rules",
  "internet & sites": "nav_filter",
  "position & trajets": "nav_location",
  "urgence sos": "nav_security",
  "bien-être": "nav_wellbeing",
  "demandes": "nav_requests",
  "messagerie": "nav_messages",
  "famille": "nav_family",
  "vie privée": "nav_privacy",
  "réglages": "nav_settings",
};

/** Clé d'explication d'un bouton : `data-help` d'abord, puis correspondance sur le nom lisible. */
export function helpKeyForButton(info: { dataHelp?: string | null; label: string }): HelpKey {
  const explicit = info.dataHelp?.trim();
  if (explicit) return explicit as HelpKey;
  const clean = info.label.replace(/\s+/g, " ").trim();
  const lower = clean.toLowerCase();
  if (NAV_LABELS[lower]) return NAV_LABELS[lower];
  for (const [re, key] of MATCHERS) {
    if (re.test(clean)) return key;
  }
  return "generic";
}
