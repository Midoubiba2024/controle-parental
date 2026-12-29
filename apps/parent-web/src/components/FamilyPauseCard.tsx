import { useId, useRef, useState } from "react";
import { Play, Utensils } from "lucide-react";
import { useI18n } from "../i18n";
import { FAMILY_MESSAGE_MAX, FAMILY_PAUSE_DEFAULT, FAMILY_PAUSE_MINUTES, familyAction, useFamilyPause, type FamilyDevice } from "../lib/familyPause";
import { useServerClockOffset } from "../lib/serverClock";
import type { Child } from "../lib/types";
import { EmojiField } from "./EmojiField";
import { ic } from "./icons";
import { CardHead } from "./Ui";

/** « À table ! » : une pause pour tous les enfants d'un coup, avec un message en grand. */
export function FamilyPauseCard({ familyId, children, inRules = false }: {
  familyId: string; children: readonly Child[]; inRules?: boolean;
}) {
  const { t, fmt } = useI18n();
  const offset = useServerClockOffset();
  const family = useFamilyPause(familyId, offset);
  const [minutes, setMinutes] = useState<number>(FAMILY_PAUSE_DEFAULT);
  const [message, setMessage] = useState(() => t("familyPause.defaultMessage"));
  const messageId = useId();
  /** Les émojis s'ouvrent SOUS la ligne : la durée et le bouton ne bougent pas. */
  const emojis = useRef<HTMLDivElement>(null);
  const { devices } = family;
  if (!devices || devices.length === 0) return null;   // aucun appareil : rien à mettre en pause

  const action = familyAction(devices);
  const busy = family.sending || family.waiting;
  const stateText = (d: FamilyDevice) => {
    if (d.waiting) return t("familyPause.waiting");
    if (d.late) return t("familyPause.late");
    if (d.pause.state !== "paused") return t("familyPause.running");
    return d.pause.until ? t("familyPause.pausedUntil", { time: fmt.time(d.pause.until) }) : t("familyPause.paused");
  };
  const childName = (id: string) => children.find((c) => c.id === id)?.display_name ?? "";

  return (
    <section className={inRules ? "panel stack-card family-pause-in-rules" : "card stack-card"} aria-labelledby="family-pause">
      <CardHead id="family-pause" icon={Utensils} tone="accent"
        title={t(inRules ? "familyPause.titleAllFamily" : "familyPause.title")}
        sub={t("familyPause.hint")} />
      <div className="inline family-pause-form">
        {action === "pause" && (
          <>
            <label className="fld">{t("familyPause.duration")}
              <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {FAMILY_PAUSE_MINUTES.map((m) => <option key={m} value={m}>{t("familyPause.minutes", { minutes: m })}</option>)}
              </select>
            </label>
            <div className="fld">
              <label htmlFor={messageId}>{t("familyPause.message")}</label>
              <EmojiField id={messageId} value={message} max={FAMILY_MESSAGE_MAX} onText={setMessage} panelIn={emojis} />
            </div>
          </>
        )}
        <button type="button" aria-busy={busy}
          onClick={() => void (!busy && (action === "resume" ? family.resume() : family.pause(minutes, message)))}>
          {action === "resume" ? <Play {...ic} size={18} /> : <Utensils {...ic} size={18} />}
          {t(action === "resume" ? "familyPause.resume" : "familyPause.start")}
        </button>
      </div>
      <div className="emoji-slot" ref={emojis} />
      {family.error && <p className="msg error" role="alert">{family.error}</p>}
      <ul className="muted small" role="status" style={{ margin: "10px 0 0", paddingInlineStart: 18 }}>
        {devices.map((d) => (
          <li key={d.id}>{t("familyPause.line", { child: childName(d.childId), device: d.name, state: stateText(d) })}</li>
        ))}
      </ul>
    </section>
  );
}
