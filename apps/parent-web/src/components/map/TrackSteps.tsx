import { useState } from "react";
import { CircleOff, LocateFixed, MapPin, Route } from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtDuration, localDayKey } from "../../lib/format";
import type { Step } from "../../lib/trajets";
import { ic } from "../icons";
import type { MapPoint } from "./MapCanvas";

/** Nombre d'étapes affichées d'emblée ; le reste à la demande. */
const FIRST_STEPS = 60;

const startOf = (s: Step) => (s.kind === "point" ? s.at : s.from);

/** Ce qu'il faut montrer sur la carte pour une étape : un lieu, ou tout le trajet. */
export function stepPoints(s: Step): MapPoint[] {
  if (s.kind === "move") return s.path;
  if (s.kind === "gap") return [];
  return [{ lat: s.lat, lng: s.lng }];
}

/** Les mots d'une étape : les mêmes dans la liste et sur la carte. */
export function useStepTexts() {
  const { t, fmt } = useI18n();
  /** « de 07:00 à 08:00 », ou « de 21:10 au mardi 22 décembre à 07:40 » si l'étape passe minuit. */
  const span = (from: string, to: string, key: "span" | "gap") => {
    const later = localDayKey(from) !== localDayKey(to);
    return later
      ? t(`views.location.steps.${key}Later`, { from: fmt.time(from), to: fmt.time(to), date: fmt.date(to, { weekday: "long", day: "numeric", month: "long" }) })
      : t(`views.location.steps.${key}`, { from: fmt.time(from), to: fmt.time(to) });
  };
  const inZone = (what: string, zone: { name: string } | null) => (zone ? t("views.location.steps.inZone", { what, zone: zone.name }) : what);
  /** Ce que c'est : « Arrêt — Maison », « Trajet », « Aucune position de 12:10 à 13:30 ». */
  const what = (s: Step): string => (s.kind === "stop" ? inZone(t("views.location.steps.halt"), s.zone)
    : s.kind === "move" ? t("views.location.steps.move")
      : s.kind === "point" ? inZone(t(`views.location.steps.point.${s.src}`), s.zone)
        : span(s.from, s.to, "gap"));
  /** Quand, et combien de temps. */
  const when = (s: Step): string => (s.kind === "point"
    ? s.to && s.to !== s.at
      ? span(s.at, s.to, "span")
      : [t("views.location.steps.at", { time: fmt.time(s.at) }),
        s.acc != null ? t("views.location.tiles.accuracyValue", { accuracy: Math.round(s.acc) }) : null].filter(Boolean).join(" · ")
    : s.kind === "gap" ? fmtDuration(s.ms)
      : `${span(s.from, s.to, "span")} · ${fmtDuration(s.ms)}`);
  return { what, when, label: (s: Step) => `${what(s)} · ${when(s)}` };
}

/**
 * Arrêts, trajets et trous d'une période, dans l'ordre du temps. Un arrêt ou un trajet
 * est un bouton : la carte se place dessus. Un trou est écrit, sans bouton : il n'y a
 * rien à montrer, et la carte ne relie pas les deux positions qui l'entourent.
 */
export function TrackSteps({ steps, dayHeadings, shownKey, onShow }: {
  steps: readonly Step[];
  /** Période de plusieurs jours : le jour est rappelé en tête de ses étapes. */
  dayHeadings: boolean;
  shownKey: string | null;
  onShow: (step: Step) => void;
}) {
  const { t, fmt } = useI18n();
  const texts = useStepTexts();
  // Autre période : la liste repart de son début (la page lui donne alors une autre `key`). Une
  // position qui arrive dans la période affichée ne la referme pas.
  const [all, setAll] = useState(false);
  const visible = all ? steps : steps.slice(0, FIRST_STEPS);

  let day = "";
  return (
    <>
      <ol className="trip-steps">
        {visible.map((s) => {
          const stepDay = localDayKey(startOf(s));
          const heading = dayHeadings && stepDay !== day;
          day = stepDay;
          const Icon = s.kind === "stop" ? MapPin : s.kind === "move" ? Route : s.kind === "gap" ? CircleOff : LocateFixed;
          const body = (
            <>
              <span className="trip-ic" aria-hidden="true"><Icon {...ic} size={18} /></span>
              <span className="trip-text">
                <span className="trip-what">{texts.what(s)}</span>
                <span className="trip-when">{texts.when(s)}</span>
              </span>
            </>
          );
          return (
            <li key={s.key} className={`trip-step ${s.kind}`}>
              {heading && <p className="trip-day">{fmt.dayFull(stepDay)}</p>}
              {s.kind === "gap"
                ? <p className="trip-row">{body}</p>
                : (
                  <button type="button" className="trip-row" aria-pressed={shownKey === s.key} onClick={() => onShow(s)}>
                    {body}
                    <span className="visually-hidden">{t("views.location.steps.show")}</span>
                  </button>
                )}
            </li>
          );
        })}
      </ol>
      {steps.length > FIRST_STEPS && (
        <button type="button" className="link" onClick={() => setAll((v) => !v)}>
          {all ? t("common.showLess") : t("common.showMore", { count: steps.length - FIRST_STEPS })}
        </button>
      )}
    </>
  );
}
