import { useEffect, useRef } from "react";
import { BatteryMedium, ChevronRight, CircleCheck, CircleHelp, Siren, TriangleAlert } from "lucide-react";
import { useI18n } from "../../i18n";
import { dayKey, fmtAgo, fmtDuration } from "../../lib/format";
import type { Glance, GlanceCard } from "../../lib/familyState";
import { childColorVars, defaultIdentityFor, type ChildIdentity } from "../../lib/childIdentityUi";
import type { View } from "../Dashboard";
import { ChildAvatarBadge } from "../ChildAvatar";
import { Meter } from "../Ui";
import { ic, icSm } from "../icons";

/**
 * Haut de l'accueil : « Tout va bien » ou la liste des choses à regarder, chacune avec son lien.
 * Un SOS en cours passe avant tout. Lecture pas finie ou en échec : l'état n'est pas connu.
 */
export function GlanceState({ glance, onOpen, onOpenSos }: {
  glance: Glance;
  onOpen: (view: View, childId: string | null) => void;
  onOpenSos: (sosId: string) => void;
}) {
  const { t } = useI18n();
  const { state, sos, things } = glance;
  const count = things.length + sos.length;
  const calm = state === "ok" && count === 0;
  const tone = sos.length ? "danger" : calm ? "ok" : state !== "ok" ? "unknown" : "warn";
  const Icon = sos.length ? Siren : calm ? CircleCheck : state !== "ok" ? CircleHelp : TriangleAlert;
  const hint = sos.length ? (state === "ok" ? "sosHint" : "partial")
    : state === "loading" ? "checkingHint" : state === "failed" ? "unknownHint" : calm ? "allGoodHint" : "toCheckHint";
  const title = sos.length
    ? t("views.overview.state.sosTitle", { names: sos.map((s) => s.children?.display_name ?? t("sosAlarm.unknownChild")).join(t("dashboard.protection.separator")) })
    : state === "loading" ? t("views.overview.state.checking")
      : state === "failed" ? t("views.overview.state.unknown")
        : calm ? t("views.overview.state.allGood") : t("views.overview.state.toCheck", { count });
  return (
    <section className={`card glance ${tone}`} aria-labelledby="glance-title" data-testid="glance">
      <div className="glance-head">
        <span className="glance-ic" aria-hidden="true"><Icon {...ic} size={24} /></span>
        {/* Toujours un titre et UNE courte phrase : une lecture qui échoue change les mots sans
            rien déplacer dans la page. */}
        <div role="status">
          <h2 id="glance-title">{title}</h2>
          <p className="card-sub">{t(`views.overview.state.${hint}`)}</p>
        </div>
      </div>
      {count > 0 && (
        <ul className="glance-list">
          {sos.map((s) => (
            <li key={s.id} className="danger">
              <button type="button" onClick={() => onOpenSos(s.id)}>
                <span className="dot" aria-hidden="true" />
                <span className="txt">{t("views.overview.state.sos", {
                  name: s.children?.display_name ?? t("sosAlarm.unknownChild"), ago: fmtAgo(s.started_at),
                })}</span>
                <ChevronRight {...icSm} className="flip-rtl" />
              </button>
            </li>
          ))}
          {things.map((x) => (
            <li key={x.key} className={x.tone}>
              <button type="button" onClick={() => onOpen(x.view, x.childId)}>
                <span className="dot" aria-hidden="true" />
                <span className="txt">{x.text}</span>
                <ChevronRight {...icSm} className="flip-rtl" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Enfant choisi depuis sa carte : le focus y revient quand la page de cet enfant s'affiche. */
let focusNext: string | null = null;

/** n° 28 — les enfants côte à côte (à partir de deux). Un appui choisit l'enfant. */
export function KidCards({ glance, childId, identities, onChoose }: {
  glance: Glance;
  childId: string | null;
  identities?: ReadonlyMap<string, ChildIdentity>;
  onChoose: (childId: string) => void;
}) {
  const { t } = useI18n();
  if (glance.cards.length === 0) return null;
  return (
    <section className="kid-cards" aria-label={t("views.overview.kids.label")}>
      {glance.cards.map((c, idx) => {
        const identity = identities?.get(c.child.id) ?? defaultIdentityFor(c.child, idx);
        return (
          <KidCard key={c.child.id} card={c} identity={identity} selected={c.child.id === childId} known={glance.state === "ok"}
            onChoose={() => { focusNext = c.child.id; onChoose(c.child.id); }} />
        );
      })}
    </section>
  );
}

function KidCard({ card: { child, data, things }, identity, selected, known, onChoose }: {
  card: GlanceCard; identity: ChildIdentity; selected: boolean; known: boolean; onChoose: () => void;
}) {
  const { t, fmt } = useI18n();
  const ref = useRef<HTMLButtonElement>(null);
  // Une fois les chiffres de cet enfant affichés (avant, la page va encore être redessinée).
  const filled = data !== null;
  useEffect(() => {
    if (focusNext !== child.id || !selected || !filled) return;
    focusNext = null;
    ref.current?.focus({ preventScroll: true });
  }, [selected, filled, child.id]);
  const unknown = t("views.overview.kids.unknown");
  const daily = data?.daily;
  const report = data?.report;
  // Un enfant sans limite : « 40 min aujourd’hui », sans barre ni « / ».
  const timeText = !daily ? unknown
    : daily.limit == null
      ? (data.anchorDay === dayKey()
        ? `${fmtDuration(daily.counted)} ${t("views.overview.donutToday")}`
        : fmtDuration(daily.counted))
      : daily.label;
  return (
    <button type="button" ref={ref} className="card kid-card kid-card-tinted"
      style={childColorVars(identity.color)}
      aria-current={selected ? "true" : undefined}
      data-testid="kid-card" onClick={onChoose}>
      <span className="kid-head">
        <ChildAvatarBadge avatar={identity.avatar} color={identity.color} ageProfile={child.age_profile} size={40} />
        <span className="kid-name">{child.display_name}</span>
        {selected ? (
          <span className="badge accent">{t("views.overview.kids.shown")}</span>
        ) : (
          <span className="kid-open-ic" aria-hidden="true"><ChevronRight {...icSm} className="flip-rtl" /></span>
        )}
      </span>
      <span className="kid-row">
        <span className="k">{data && data.anchorDay !== dayKey()
          ? t("views.overview.kids.screenTimeDate", { date: fmt.dayFull(data.anchorDay) }) : t("views.overview.kids.screenTime")}</span>
        <span className="v">{timeText}</span>
        {daily?.limit != null && <Meter value={daily.counted / 60000} max={daily.limit}
          color={daily.exceeded ? "var(--c-danger)" : "var(--child-ink)"} />}
      </span>
      <span className="kid-row">
        <span className="k">{t("views.overview.kids.lastReport")}</span>
        <span className="v">{!data ? unknown : !data.hasDevice ? t("views.overview.kids.noDevice")
          : !report ? t("views.overview.kids.noReport")
            : report.kind === "report" ? fmtAgo(report.at) : t("views.overview.kids.signalOnly", { ago: fmtAgo(report.at) })}</span>
      </span>
      <span className="kid-row">
        <span className="k"><BatteryMedium {...icSm} />{t("views.overview.tiles.battery")}</span>
        <span className="v">{data?.battery == null ? unknown
          : `${t("views.overview.tiles.batteryValue", { level: fmt.percent(data.battery) })}${data.charging ? ` · ${t("views.overview.tiles.charging")}` : ""}`}</span>
      </span>
      <span className={`kid-todo${things ? " warn" : known ? " ok" : ""}`}>
        {things ? t("views.overview.state.toCheck", { count: things })
          : known ? t("views.overview.kids.nothing") : t("views.overview.kids.notKnown")}
      </span>
    </button>
  );
}
