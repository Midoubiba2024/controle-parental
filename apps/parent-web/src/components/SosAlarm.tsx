import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Siren, Volume2, VolumeX } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import { markSosSeen, useOpenSos, useSosSound, useSosTabTitle, type OpenSos } from "../lib/sosWatch";
import { ic } from "./icons";

/* =============================================================================
   LOT 14 — Bandeau SOS PERSISTANT, sur toutes les pages, tant qu'un SOS est
   ouvert (actif ou « aide en route »). Il sonne tant qu'aucun parent n'a
   répondu, et remplace le titre de l'onglet.

   « Vu » (lu par l'enfant : « Tes parents ont vu ton SOS ») n'est posé qu'après
   un GESTE HUMAIN pendant que le bandeau est affiché et que la page a le focus
   (toucher, clic, touche du clavier, « Voir le SOS », bouton du son) — jamais au
   simple affichage : une console restée ouverte sans personne devant ne doit pas
   faire croire à l'enfant qu'un parent l'a vu.

   Accessibilité : le bandeau est une région nommée, sans zone vivante (il se met
   à jour chaque minute) ; une zone `role="alert"` séparée, placée HORS du
   contenu principal (qui devient inerte quand le tiroir est ouvert), n'annonce
   QUE l'arrivée d'un SOS, un changement d'état ou la fin d'un SOS — vidée puis
   remplie à chaque annonce, pour qu'un texte identique soit relu.
   ============================================================================= */

export function SosAlarm({ userId, obscured, onOpen }: {
  userId: string;
  /** Bandeau masqué (tiroir mobile ouvert) : un geste ne vaut pas « vu ». */
  obscured: boolean;
  onOpen: (sos: OpenSos) => void;
}) {
  const { t } = useI18n();
  const { open, reload } = useOpenSos();
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [, setTick] = useState(0);
  const [announce, setAnnounce] = useState("");
  const announced = useRef(new Map<string, string>());

  const unanswered = open.filter((s) => s.status === "active");
  const ringing = unanswered.some((s) => !muted.has(s.id));
  const { blocked, unlock } = useSosSound(ringing);
  const nameOf = (s: OpenSos) => s.children?.display_name ?? t("sosAlarm.unknownChild");
  useSosTabTitle(open.length > 0 ? t("sosAlarm.tabTitle", { name: nameOf(open[0]) }) : null);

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

  // « Vu » : au premier geste humain sur la page, bandeau affiché et non masqué.
  const unseen = open.filter((s) => !s.seen_at).map((s) => s.id).join(",");
  const markAll = useRef<() => void>(() => undefined);
  markAll.current = () => {
    if (!unseen || obscured || document.visibilityState !== "visible" || !document.hasFocus()) return;
    unseen.split(",").forEach((id) => { void markSosSeen(id).then(reload); });
  };
  useEffect(() => {
    if (!unseen) return;
    const onGesture = () => markAll.current();
    document.addEventListener("pointerdown", onGesture, true);
    document.addEventListener("keydown", onGesture, true);
    return () => {
      document.removeEventListener("pointerdown", onGesture, true);
      document.removeEventListener("keydown", onGesture, true);
    };
  }, [unseen]);

  const live = createPortal(<div className="visually-hidden" role="alert">{announce}</div>, document.body);
  if (open.length === 0) return live;
  return (
    <>
      {live}
      <section className="sos-alarm" aria-label={t("sosAlarm.regionLabel")}>
        {open.map((s) => {
          const isMuted = muted.has(s.id);
          return (
            <div key={s.id} className="sos-alarm-row">
              <span className="sos-alarm-ic" aria-hidden="true"><Siren {...ic} /></span>
              <div className="sos-alarm-text">
                <strong>{t("sosAlarm.title", { name: nameOf(s) })}</strong>
                <span>
                  {t("sosAlarm.triggered", { ago: fmtAgo(s.started_at) })}
                  {s.status === "acked" && <> {t(s.acked_by === userId ? "sosAlarm.acked" : "sosAlarm.ackedByOther")}</>}
                </span>
              </div>
              <div className="sos-alarm-actions">
                <button type="button" onClick={() => { markAll.current(); onOpen(s); }}>{t("sosAlarm.open")}</button>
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
