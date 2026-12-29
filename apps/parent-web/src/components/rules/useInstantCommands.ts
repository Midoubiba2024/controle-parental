// LOT 29 — Envoi et suivi des commandes immédiates (« Pause & verrouillage »).
//
// La liste n'est vraie qu'à l'heure où elle a été LUE. Tant qu'une réponse du téléphone est
// attendue, elle est relue : toutes les 2 s pendant les 2 minutes où un bouton attend, puis
// toutes les 10 s, et juste après chaque date limite ; page visible seulement, et au retour
// au premier plan. Chaque bouton a son propre envoi : aucun réglage de la page ne le bloque.
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, useI18n } from "../../i18n";
import {
  COMMAND_POLL_FAST_MS, COMMAND_POLL_SLOW_MS, COMMAND_WAIT_MS, commandPollDelay, receiptPollDelay,
} from "../../lib/commands";
import { useOnReturn } from "../../lib/onReturn";
import { cancelCommand, lastPauseReport, sendCommand } from "../../lib/rules";
import type { Command } from "../../lib/types";
import { useCardNotes } from "./useSettingsWriter";

export type InstantButton = "lock" | "block" | "pause" | "ring" | "message";

/** Envoi en cours : pas encore accepté par le serveur (`sentAt` null), ou pas encore relu. */
export interface Flight { id: number; deviceId: string; startedAt: number; sentAt: number | null }

export function useInstantCommands({ familyId, childId, commands, commandsFetchedAt, refreshCommands, offset, onAnswered }: {
  familyId: string;
  childId: string;
  commands: readonly Command[];
  /** Heure (horloge du parent) de la dernière lecture réussie, null si aucune. */
  commandsFetchedAt: number | null;
  refreshCommands: () => Promise<boolean>;
  /** Écart avec l'heure du serveur (lib/serverClock). */
  offset: number;
  /** Le téléphone a répondu à une commande : son dernier signal est à relire. */
  onAnswered: () => void;
}) {
  const { t } = useI18n();
  const notes = useCardNotes();
  const { begin, written } = notes;
  const [flights, setFlights] = useState<Partial<Record<InstantButton, Flight>>>({});
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState({ count: 0, failed: false });

  const read = useCallback(async () => {
    const ok = await refreshCommands();
    setLastRead((r) => ({ count: r.count + 1, failed: !ok }));
  }, [refreshCommands]);

  // Heures de la même horloge (celle du parent) : aucune correction ici.
  const notRead = (f: Flight | undefined) => f?.sentAt != null && (commandsFetchedAt == null || commandsFetchedAt < f.sentAt);
  const awaitsRead = Object.values(flights).some(notRead);

  useEffect(() => {
    const now = Date.now() + offset;
    const delays = [
      commandsFetchedAt == null ? COMMAND_POLL_SLOW_MS : commandPollDelay(commands, now, commandsFetchedAt + offset),
      receiptPollDelay(commands, now),
      awaitsRead ? COMMAND_POLL_FAST_MS : null,
    ].filter((d): d is number => d != null);
    if (delays.length === 0) return;
    // Lecture en échec (hors ligne) : on n'insiste pas toutes les 2 secondes.
    const delay = Math.max(Math.min(...delays), lastRead.failed ? COMMAND_POLL_SLOW_MS : 0);
    const id = window.setTimeout(() => { if (document.visibilityState === "visible") void read(); }, delay);
    return () => window.clearTimeout(id);
  }, [commands, commandsFetchedAt, offset, awaitsRead, lastRead, read]);
  useOnReturn(() => { void read(); });

  // Une commande a changé de statut depuis la lecture précédente : le téléphone vient de
  // relever les siennes, son dernier signal a bougé. (Une annulation vient du parent.)
  const seen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(commands.map((c) => [c.id, c.status]));
    const answered = commands.some((c) => {
      const old = before?.get(c.id);
      return old != null && old !== c.status && c.status !== "cancelled";
    });
    if (answered) onAnswered();
  }, [commands, onAnswered]);

  /** Envoi de ce bouton à ce téléphone, tant que la liste relue ne le montre pas encore. */
  function flightOf(button: InstantButton, deviceId: string | null): Flight | null {
    const f = flights[button];
    if (!f || f.deviceId !== deviceId || Math.abs(Date.now() - f.startedAt) >= COMMAND_WAIT_MS) return null;
    return f.sentAt == null || notRead(f) ? f : null;
  }

  /** Phrase à afficher sous un bouton, sans rien envoyer. */
  const say = useCallback((button: InstantButton, message: string | null) => {
    written(begin(`instant:${button}`, `instant:${button}`), message);
  }, [begin, written]);

  /**
   * Rend `true` si le serveur a accepté la commande ; sinon le refus s'affiche sous le bouton.
   *
   * `replaces` : commande de ce bouton que le téléphone n'a toujours pas reçue. Elle est annulée
   * d'abord, car le serveur refuserait une commande identique (0090), et une pause de 30 minutes
   * doit durer 30 minutes à partir de CET appui. Si l'annulation n'aboutit pas (le téléphone
   * vient de la recevoir), la nouvelle part quand même : le serveur décide.
   */
  async function send(
    button: InstantButton, deviceId: string, type: Command["type"],
    { payload, replaces, refusal = (error) => error }: {
      payload?: Record<string, unknown>; replaces?: string; refusal?: (error: string) => string;
    } = {},
  ): Promise<boolean> {
    const gesture = begin(`instant:${button}`, `instant:${button}`);
    const flight: Flight = { id: gesture.start, deviceId, startedAt: Date.now(), sentAt: null };
    setFlights((all) => ({ ...all, [button]: flight }));
    if (replaces) await cancelCommand(replaces).catch(() => null);
    const { error } = await sendCommand({ familyId, childId, deviceId, type, payload })
      .catch((e: unknown) => ({ error: errorMessage(e) }));
    const sentAt = Date.now();   // avant la relecture ci-dessous : elle montre donc cette commande
    written(gesture, error == null ? null : refusal(error));
    setFlights((all) => (all[button]?.id !== flight.id ? all
      : { ...all, [button]: error == null ? { ...flight, sentAt } : undefined }));
    // Même refusée : la même commande attend peut-être déjà, envoyée d'un autre appareil.
    void read();
    return error == null;
  }

  /** Annule une commande que le téléphone n'a pas encore reçue. */
  async function cancel(button: InstantButton, id: string) {
    const gesture = begin(`instant:${button}`, `instant:${button}`);
    setCancelling(id);
    const { error, tooLate } = await cancelCommand(id)
      .catch((e: unknown) => ({ error: errorMessage(e), tooLate: false }));
    written(gesture, error ?? (tooLate ? t("views.rules.instantControl.cancelTooLate") : null));
    await read();
    setCancelling(null);
  }

  return { notes, flightOf, send, say, cancel, cancelling, read };
}

/**
 * Dernier compte rendu de pause du téléphone visé, lu à part quand les commandes récentes ne
 * disent pas s'il est en pause (posée il y a longtemps). null tant que le serveur n'a pas
 * répondu ; une lecture en échec compte comme une réponse : « Reprendre » reste accessible.
 */
export function usePauseReport(childId: string, deviceId: string | null, needed: boolean): { command: Command | null } | null {
  const [report, setReport] = useState<{ deviceId: string; command: Command | null } | null>(null);
  const [returns, setReturns] = useState(0);
  useOnReturn(() => setReturns((n) => n + 1));
  useEffect(() => {
    if (!needed || deviceId == null) return;
    let current = true;
    void lastPauseReport(childId, deviceId).then(({ command, error }) => {
      if (current) setReport((old) => (error && old?.deviceId === deviceId ? old : { deviceId, command }));
    });
    return () => { current = false; };
  }, [childId, deviceId, needed, returns]);
  return report?.deviceId === deviceId ? report : null;
}
