import { useEffect, useState } from "react";
import { Siren, Volume2, VolumeX } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import { markSosSeen, useOpenSos, useSosSound, useSosTabTitle } from "../lib/sosWatch";
import type { SosEvent } from "../lib/types";
import { ic } from "./icons";

/* =============================================================================
   LOT 14 — Bandeau SOS PERSISTANT, sur toutes les pages, tant qu'un SOS est
   ouvert (actif ou « aide en route »). Il sonne tant qu'aucun parent n'a
   répondu, et remplace le titre de l'onglet. Afficher le bandeau dans un onglet
   VISIBLE marque le SOS « vu » (l'enfant le lit sur son téléphone).
   ============================================================================= */

export function SosAlarm({ names, onOpen }: {
  names: ReadonlyMap<string, string>;
  onOpen: (sos: SosEvent) => void;
}) {
  const { t } = useI18n();
  const { open } = useOpenSos();
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [, setTick] = useState(0);

  const unanswered = open.filter((s) => s.status === "active");
  const ringing = unanswered.some((s) => !muted.has(s.id));
  const { blocked, unlock } = useSosSound(ringing);
  const nameOf = (s: SosEvent) => names.get(s.child_id) ?? t("sosAlarm.unknownChild");
  useSosTabTitle(open.length > 0 ? t("sosAlarm.tabTitle", { name: nameOf(open[0]) }) : null);

  // « Déclenché il y a … » reste juste.
  useEffect(() => {
    if (open.length === 0) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 30_000);
    return () => window.clearInterval(id);
  }, [open.length]);

  // « Vu » : seulement si le bandeau est réellement à l'écran (onglet visible).
  const unseen = open.filter((s) => !s.seen_at).map((s) => s.id).join(",");
  useEffect(() => {
    if (!unseen) return;
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      unseen.split(",").forEach((id) => { void markSosSeen(id); });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [unseen]);

  if (open.length === 0) return null;
  return (
    <div className="sos-alarm" role="alert">
      {open.map((s) => {
        const isMuted = muted.has(s.id);
        return (
          <div key={s.id} className="sos-alarm-row">
            <span className="sos-alarm-ic" aria-hidden="true"><Siren {...ic} /></span>
            <div className="sos-alarm-text">
              <strong>{t("sosAlarm.title", { name: nameOf(s) })}</strong>
              <span>
                {t("sosAlarm.triggered", { ago: fmtAgo(s.started_at) })}
                {s.status === "acked" && <> {t("sosAlarm.acked")}</>}
              </span>
            </div>
            <div className="sos-alarm-actions">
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
    </div>
  );
}
