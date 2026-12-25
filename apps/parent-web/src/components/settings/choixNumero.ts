import type { ParentPhone } from "../../lib/sosRelay";

/* =============================================================================
   LOT 32 — choix en cours sur les numéros (cases SMS, WhatsApp, « Montrer à
   l'enfant », opérateur). Module PUR, essais : scripts/test-logic-reglages.mjs.

   Un choix s'affiche TOUT DE SUITE, puis part au serveur. On garde donc, par
   numéro et par champ, ce que le parent vient de choisir, posé PAR-DESSUS ce que
   le serveur a dit en dernier :
     - refusé  : le champ revient à la valeur d'avant ;
     - accepté : la valeur reste, jusqu'à la relecture du serveur ;
     - relu    : le serveur fait foi, le choix est retiré.
   Deux choix rapides sur le même champ : seul le DERNIER geste décide de ce qui
   s'affiche. S'il est refusé, on revient au dernier choix accepté, pas plus loin.
   ============================================================================= */

export type Champ = "sms_enabled" | "whatsapp_enabled" | "show_to_child" | "carrier";
export type Valeur = boolean | string;

export interface Choix {
  valeur: Valeur;
  /** Numéro du geste qui a posé cette valeur. */
  geste: number;
  /** true = la réponse du serveur n'est pas arrivée. */
  envoi: boolean;
  /** Dernière valeur acceptée par le serveur, mais pas encore relue. */
  accepte?: Valeur;
}
export type Calque = Readonly<Record<string, Partial<Record<Champ, Choix>>>>;
export const CALQUE_VIDE: Calque = {};

function avec(calque: Calque, id: string, champ: Champ, choix: Choix | null): Calque {
  const duNumero = { ...calque[id] };
  if (choix) duNumero[champ] = choix; else delete duNumero[champ];
  const { [id]: _ancien, ...autres } = calque;
  return Object.keys(duNumero).length > 0 ? { ...autres, [id]: duNumero } : autres;
}

/** Le parent vient de choisir : la valeur s'affiche, l'envoi commence. */
export function poser(calque: Calque, id: string, champ: Champ, valeur: Valeur, geste: number): Calque {
  const avant = calque[id]?.[champ];
  const accepte = avant && !avant.envoi ? avant.valeur : avant?.accepte;
  return avec(calque, id, champ, { valeur, geste, envoi: true, ...(accepte === undefined ? {} : { accepte }) });
}

/** Le serveur a accepté ce geste. */
export function accepter(calque: Calque, id: string, champ: Champ, valeur: Valeur, geste: number): Calque {
  const choix = calque[id]?.[champ];
  if (!choix) return calque;
  return avec(calque, id, champ, choix.geste === geste ? { valeur, geste, envoi: false } : { ...choix, accepte: valeur });
}

/** Le serveur a refusé ce geste (ou il n'est pas parti) : retour à la valeur d'avant. */
export function refuser(calque: Calque, id: string, champ: Champ, geste: number): Calque {
  const choix = calque[id]?.[champ];
  if (!choix || choix.geste !== geste) return calque;   // un choix plus récent est affiché
  return avec(calque, id, champ, choix.accepte === undefined ? null : { valeur: choix.accepte, geste, envoi: false });
}

/** Le serveur vient d'être relu : il fait foi, sauf pour les choix encore en route. */
export function relu(calque: Calque): Calque {
  let suite = calque;
  for (const [id, champs] of Object.entries(calque)) {
    for (const [champ, choix] of Object.entries(champs) as [Champ, Choix][]) {
      if (!choix.envoi) suite = avec(suite, id, champ, null);
      else if (choix.accepte !== undefined) suite = avec(suite, id, champ, { valeur: choix.valeur, geste: choix.geste, envoi: true });
    }
  }
  return suite;
}

/** Le numéro tel qu'il s'affiche : la réponse du serveur, choix du parent posés dessus. */
export function afficher(p: ParentPhone, calque: Calque): ParentPhone {
  const champs = calque[p.id];
  if (!champs) return p;
  const choisis = Object.fromEntries((Object.entries(champs) as [Champ, Choix][]).map(([champ, c]) => [champ, c.valeur]));
  return { ...p, ...choisis };
}

/** Où en est ce champ : à jour, en cours d'envoi, ou accepté mais pas encore relu. */
export type Avancement = "a-jour" | "envoi" | "a-relire";
export function avancement(calque: Calque, id: string, champ: Champ): Avancement {
  const choix = calque[id]?.[champ];
  return !choix ? "a-jour" : choix.envoi ? "envoi" : "a-relire";
}
