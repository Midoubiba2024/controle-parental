/* =============================================================================
   Observation n° 14 — Outils OFFICIELS vers lesquels l'application parent renvoie
   pour ce qu'elle ne relève pas : l'historique YouTube du compte de l'enfant et le
   temps passé par application compté par le téléphone lui-même.

   Fichier de données PUR, sans import (vérifié par
   scripts/test-logic-reseaux-video.mjs) : uniquement des pages publiques de Google,
   en https, sans paramètre — rien de la famille ni de l'enfant ne part dans le lien.
   Ces pages s'ouvrent dans un nouvel onglet, sans indiquer d'où l'on vient
   (rel="noopener noreferrer"). Elles se lisent sur le téléphone ou avec le compte
   de l'enfant, avec lui : l'application parent ne s'y connecte jamais.

   Les écrans de Google changent : relire ces liens et le guide (fr.ts,
   views.filtering.socialVideoHelp) quand la liste des services connus est revue.
   ============================================================================= */

export const OFFICIAL_TOOLS = {
  /** « Mon activité » de Google, déjà sur l'historique YouTube (à ouvrir avec le compte de l'enfant). */
  youtubeHistory: "https://myactivity.google.com/product/youtube",
  /** Aide de YouTube : contrôle parental d'un compte d'enfant supervisé (consulter l'historique). */
  youtubeParentHelp: "https://support.google.com/youtube/answer/13877231",
  /** Aide d'Android : « Bien-être numérique » (temps passé par application). */
  digitalWellbeingHelp: "https://support.google.com/android/answer/9346420",
  /** Aide de Google : « Bien-être numérique » quand le compte de l'enfant est géré par Family Link. */
  familyLinkWellbeingHelp: "https://support.google.com/families/answer/15701527",
} as const;

export type OfficialTool = keyof typeof OFFICIAL_TOOLS;
