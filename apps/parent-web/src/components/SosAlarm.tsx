import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Siren, Volume2, VolumeX } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import {
  markSosSeen, SOS_FOLLOW_MAX_MS, sosNoLongerFollowed, useSosSound, useSosTabTitle, type OpenSos, type SosWatch,
} from "../lib/sosWatch";
import { ic } from "./icons";
import { setSosShown } from "../lib/appUpdate";

/* =============================================================================
   LOT 14 — Bandeau SOS PERSISTANT, sur toutes les pages, tant qu'un SOS est
   ouvert (actif ou « aide en route »). Il sonne tant qu'aucun parent n'a
   répondu, et remplace le titre de l'onglet. Il dit aussi si « Aide en route »
   est apparu chez l'enfant (écran allumé), sinon conseille d'appeler.

   « Vu » (lu par l'enfant : « Tes parents ont vu ton SOS ») n'est posé qu'après
   un GESTE HUMAIN ABOUTI — toucher ou clic relâché (pointerup, click), touche du
   clavier ; jamais un simple appui (pointerdown), qui peut être le début d'un
   défilement — COMMENCÉ au moins SEEN_AFTER_MS après l'apparition du bandeau
   (page au premier plan, visible et active, bandeau non masqué). Seuls comptent
   les événements RÉELS (isTrusted : pas un a.click() du code) et une touche
   nouvellement enfoncée (pas la répétition d'une touche maintenue). Un
   relâchement compte à l'heure de SON appui : un appui commencé avant
   l'apparition ne vaut rien, même relâché bien après. Jamais au simple
   affichage : une console restée ouverte sans personne devant ne doit pas faire
   croire à l'enfant qu'un parent l'a vu.

   Accessibilité : le bandeau est une région nommée, sans zone vivante (il se met
   à jour chaque minute) ; une zone `role="alert"` séparée, placée HORS du
   contenu principal (qui devient inerte quand le tiroir est ouvert), n'annonce
   QUE l'arrivée d'un SOS, un changement d'état ou la fin d'un SOS — vidée puis
   remplie à chaque annonce, pour qu'un texte identique soit relu.
   ============================================================================= */

/** Affichage du bandeau (page au premier plan, non masqué) avant le DÉBUT d'un geste qui vaut « vu ». */
const SEEN_AFTER_MS = 2_000;

export function SosAlarm({ watch, userId, obscured, onOpen }: {
  /** Veille des SOS ouverts, lue par la console (l'accueil s'en sert aussi). */
  watch: SosWatch;
  userId: string;
  /** Bandeau masqué (tiroir mobile ouvert) : un geste ne vaut pas « vu ». */
  obscured: boolean;
  onOpen: (sos: OpenSos) => void;
}) {
  const { t, fmt } = useI18n();
  const { open, reload } = watch;
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [, setTick] = useState(0);
  const [announce, setAnnounce] = useState("");
  const announced = useRef(new Map<string, string>());

  const unanswered = open.filter((s) => s.status === "active");
  const ringing = unanswered.some((s) => !muted.has(s.id));
  const { blocked, unlock } = useSosSound(ringing);
  const nameOf = (s: OpenSos) => s.children?.display_name ?? t("sosAlarm.unknownChild");
  useSosTabTitle(open.length > 0 ? t("sosAlarm.tabTitle", { name: nameOf(open[0]) }) : null);

  // LOT 18, LOT 35 : un SOS sans réponse retient TOUJOURS la mise à jour automatique (un
  // rechargement couperait la sonnerie jusqu'au prochain geste). Pris en charge, il ne la
  // retient plus quand le téléphone de l'enfant ne le suit plus (relu par le tic ci-dessous).
  const holdsUpdate = open.some((s) => s.status === "active" || !sosNoLongerFollowed(s.started_at));
  const onScreen = open.length > 0;
  useEffect(() => { setSosShown(holdsUpdate, onScreen); }, [holdsUpdate, onScreen]);
  useEffect(() => () => setSosShown(false), []);

  // « Déclenché il y a … » reste juste.
  useEffect(() => {
    if (open.length === 0) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 30_000);
    return () => window.clearInterval(id);
  }, [open.length]);

  // Annonce aux lecteurs d'écran : seulement un SOS nouveau ou qui change d'état.
  const names = useRef(new Map<string, string>());
  useEffect(() => {
    const seen = announced.current;
    const lines: string[] = [];
    for (const s of open) {
      const name = nameOf(s);
      names.current.set(s.id, name);
      const before = seen.get(s.id);
      if (before === s.status) continue;
      seen.set(s.id, s.status);
      if (before === undefined && s.status === "active") lines.push(t("sosAlarm.title", { name }));
      else if (s.status === "acked") {
        lines.push(t(s.acked_by === userId ? "sosAlarm.ackedAnnounce" : "sosAlarm.ackedByOtherAnnounce", { name }));
      } else lines.push(t("sosAlarm.title", { name }));
    }
    for (const id of [...seen.keys()]) {
      if (!open.some((s) => s.id === id)) {
        seen.delete(id);
        lines.push(t("sosAlarm.endedAnnounce", { name: names.current.get(id) ?? t("sosAlarm.unknownChild") }));
        names.current.delete(id);
      }
    }
    if (lines.length === 0) return;
    // Vider puis remplir : un texte identique au précédent est quand même annoncé.
    setAnnounce("");
    const id = window.setTimeout(() => setAnnounce(lines.join(" ")), 60);
    return () => window.clearTimeout(id);
  }, [open]); // nameOf, t et userId dérivent du même rendu

  // « Vu » : geste réel abouti, commencé SEEN_AFTER_MS après l'apparition, page au premier plan.
  const unseen = open.filter((s) => !s.seen_at).map((s) => s.id).join(",");
  // Depuis quand chaque SOS non vu est RÉELLEMENT à l'écran (horloge monotone) ;
  // remis à zéro quand la page passe en arrière-plan ou que le bandeau est masqué.
  const shownSince = useRef(new Map<string, number>());
  const marking = useRef(new Set<string>());
  useEffect(() => {
    const ids = unseen ? unseen.split(",") : [];
    const sync = () => {
      const shown = !obscured && document.visibilityState === "visible";
      const now = performance.now();
      for (const id of [...shownSince.current.keys()]) {
        if (!shown || !ids.includes(id)) shownSince.current.delete(id);
      }
      if (shown) ids.forEach((id) => { if (!shownSince.current.has(id)) shownSince.current.set(id, now); });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [unseen, obscured]);
  /** Geste abouti dont l'appui a commencé à `start` (horloge de performance.now()). */
  const markAll = useRef<(start: number) => void>(() => undefined);
  markAll.current = (start) => {
    if (!unseen || obscured || document.visibilityState !== "visible" || !document.hasFocus()) return;
    unseen.split(",").forEach((id) => {
      const since = shownSince.current.get(id);
      if (since === undefined || start - since < SEEN_AFTER_MS || marking.current.has(id)) return;
      marking.current.add(id);   // relâchement + clic du même geste : un seul envoi
      void markSosSeen(id).finally(() => { marking.current.delete(id); reload(); });
    });
  };
  // Écoute PERMANENTE du début des gestes réels : un appui commencé avant
  // l'apparition du bandeau est connu, et son relâchement ne compte pas.
  useEffect(() => {
    let start: number | null = null;
    const onDown = (e: PointerEvent) => { if (e.isTrusted) start = performance.now(); };
    const onCancel = () => { start = null; };          // défilement : le geste n'aboutit pas
    const onEnd = (e: Event) => { if (e.isTrusted && start !== null) markAll.current(start); };
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.repeat) return;              // répétition d'une touche maintenue : ignorée
      start = performance.now();                         // une touche compte à sa propre heure
      markAll.current(start);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("pointerup", onEnd, true);
    document.addEventListener("click", onEnd, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("pointerup", onEnd, true);
      document.removeEventListener("click", onEnd, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  // « Aide en route » chez l'enfant : confirmé (écran allumé), en attente, ou plus suivi.
  const followText = (s: OpenSos): string | null => {
    const name = nameOf(s);
    if (s.status === "acked" && s.ack_shown_at) return t("sosAlarm.ackShown", { name, time: fmt.time(s.ack_shown_at) });
    if (sosNoLongerFollowed(s.started_at)) return t("sosAlarm.notFollowed", { name, duration: fmt.duration(SOS_FOLLOW_MAX_MS) });
    return s.status === "acked" ? t("sosAlarm.ackPending", { name }) : null;
  };

  const live = createPortal(<div className="visually-hidden" role="alert">{announce}</div>, document.body);
  if (open.length === 0) return live;
  return (
    <>
      {live}
      <section className="sos-alarm" aria-label={t("sosAlarm.regionLabel")}>
        {open.map((s) => {
          const isMuted = muted.has(s.id);
          const follow = followText(s);
          return (
            <div key={s.id} className="sos-alarm-row">
              <span className="sos-alarm-ic" aria-hidden="true"><Siren {...ic} /></span>
              <div className="sos-alarm-text">
                <strong>{t("sosAlarm.title", { name: nameOf(s) })}</strong>
                <span>
                  {t("sosAlarm.triggered", { ago: fmtAgo(s.started_at) })}
                  {s.status === "acked" && <> {t(s.acked_by === userId ? "sosAlarm.acked" : "sosAlarm.ackedByOther")}</>}
                  {follow && <> {follow}</>}
                </span>
              </div>
              <div className="sos-alarm-actions">
                {/* Le clic passe par les écouteurs de geste ci-dessus (« vu » après SEEN_AFTER_MS). */}
                <button type="button" onClick={() => onOpen(s)}>{t("sosAlarm.open")}</button>
                {s.status === "active" && (
                  <button type="button" className="icon-btn" aria-pressed={isMuted}
                    aria-label={isMuted ? t("sosAlarm.unmute") : t("sosAlarm.mute")}
                    title={isMuted ? t("sosAlarm.unmute") : t("sosAlarm.mute")}
                    onClick={() => setMuted((cur) => {
                      const next = new Set(cur);
                      if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                      return next;
                    })}>
                    {isMuted ? <VolumeX {...ic} /> : <Volume2 {...ic} />}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {ringing && blocked && (
          <p className="sos-alarm-sound">
            {t("sosAlarm.soundBlocked")}{" "}
            <button type="button" className="link" onClick={unlock}>{t("sosAlarm.enableSound")}</button>
          </p>
        )}
      </section>
    </>
  );
}
