import { useId, useState } from "react";
import { Check, X } from "lucide-react";
import { useI18n } from "../i18n";
import { ANSWER_NOTE_MAX, answerMinuteChoices, answerScope, type RequestAnswerChoice } from "../lib/requestAnswer";
import type { AccessRequest } from "../lib/types";
import { EmojiField } from "./EmojiField";
import { ic } from "./icons";

/**
 * Réponse à une demande de l'enfant (Demandes et Filtrage) : combien de minutes,
 * pour aujourd'hui ou pour toujours, et une raison que l'enfant lira.
 * [canApprove] = false : adresse protégée, seul un refus est possible.
 */
export function RequestAnswer({ req, busy, canApprove = true, disabled = false, onAnswer }: {
  req: AccessRequest; busy: boolean | undefined; canApprove?: boolean; disabled?: boolean;
  onAnswer: (choice: RequestAnswerChoice) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const scope = answerScope(req);
  const choices = answerMinuteChoices(req.payload?.minutes);
  const [minutes, setMinutes] = useState(choices.asked);
  const [note, setNote] = useState("");
  const answer = (choice: Omit<RequestAnswerChoice, "note">) => onAnswer({ ...choice, note: note.trim() });

  return (
    <div className="stack" style={{ gap: 8, marginTop: 8 }}>
      <div className="fld">
        <label htmlFor={id}>{t("requestAnswer.noteLabel")}</label>
        <EmojiField id={id} value={note} max={ANSWER_NOTE_MAX} placeholder={t("requestAnswer.notePlaceholder")} onText={setNote} />
      </div>
      <div className="row" style={{ gap: 8 }}>
        {canApprove && scope === "minutes" && (
          <>
            <select aria-label={t("requestAnswer.minutesLabel")} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {choices.values.map((m) => <option key={m} value={m}>{t("requestAnswer.minutes", { minutes: m })}</option>)}
            </select>
            <button type="button" disabled={disabled} aria-busy={busy} onClick={() => answer({ approve: true, minutes })}>
              <Check {...ic} size={18} />{t("requestAnswer.approve")}
            </button>
          </>
        )}
        {canApprove && scope === "once" && (
          <button type="button" disabled={disabled} aria-busy={busy} onClick={() => answer({ approve: true })}>
            <Check {...ic} size={18} />{t("requestAnswer.approve")}
          </button>
        )}
        {canApprove && scope === "duration" && (
          <>
            <button type="button" disabled={disabled} aria-busy={busy} onClick={() => answer({ approve: true, today: true })}>
              <Check {...ic} size={18} />{t("requestAnswer.allowToday")}
            </button>
            <button type="button" className="ghost" disabled={disabled} aria-busy={busy} onClick={() => answer({ approve: true, today: false })}>
              {t("requestAnswer.allowAlways")}
            </button>
          </>
        )}
        <button type="button" className="ghost" aria-busy={busy} onClick={() => answer({ approve: false })}>
          <X {...ic} size={18} />{t("requestAnswer.deny")}
        </button>
      </div>
    </div>
  );
}
