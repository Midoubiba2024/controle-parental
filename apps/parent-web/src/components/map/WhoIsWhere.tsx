import { useEffect, useMemo, useState } from "react";
import { MapPinOff, Maximize2, TriangleAlert } from "lucide-react";
import { useI18n } from "../../i18n";
import { fmtAgo, fmtDateTime } from "../../lib/format";
import { reportSensitiveView } from "../../lib/family";
import { useWhereabouts, type Whereabout } from "../../lib/whereabouts";
import { defaultIdentityFor, identityColors, type ChildIdentity } from "../../lib/childIdentityUi";
import type { Child } from "../../lib/types";
import { ChildAvatarBadge } from "../ChildAvatar";
import { MapCanvas, type MapFocus, type MapMarker } from "./MapCanvas";
import { ViewSkeleton } from "../Ui";
import { ic, icSm } from "../icons";

const COLORS = ["var(--series-2)", "var(--series-5)", "var(--series-3)", "var(--series-1)"];
/** En dessous de cette distance, deux points se recouvrent : un seul nom pour les deux. */
const TOGETHER_M = 40;

type Placed = Extract<Whereabout, { why: null }>;

const metres = (a: Placed, b: Placed) => Math.hypot(
  (a.fix.latitude - b.fix.latitude) * 111_000,
  (a.fix.longitude - b.fix.longitude) * 111_000 * Math.cos((a.fix.latitude * Math.PI) / 180),
);

const readIsDark = () => {
  const th = document.documentElement.dataset.theme;
  if (th === "dark") return true;
  if (th === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
};

function useIsDarkTheme(): boolean {
  const [dark, setDark] = useState(readIsDark);
  useEffect(() => {
    const sync = () => setDark(readIsDark());
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);
    return () => { obs.disconnect(); mq.removeEventListener("change", sync); };
  }, []);
  return dark;
}

/** n° 29 — tous les enfants sur une seule carte, avec l'heure, la précision et la batterie. */
export function WhoIsWhere({ children, viewerId, identities, onOpenChild }: {
  children: Child[];
  viewerId: string;
  identities?: ReadonlyMap<string, ChildIdentity>;
  /** Ouvre la position d'un seul enfant (réglage du partage, trajets). */
  onOpenChild: (childId: string) => void;
}) {
  const { t, fmt } = useI18n();
  const { places, failed, retry } = useWhereabouts(children);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [fitAll, setFitAll] = useState(0);
  const dark = useIsDarkTheme();
  // La position de CHAQUE enfant est consultée : chacune est inscrite au journal.
  useEffect(() => { for (const c of children) reportSensitiveView("location", c.id, viewerId); }, [children, viewerId]);

  const colorOf = (child: Child, fallbackIdx: number) => {
    const idn = identities?.get(child.id) ?? defaultIdentityFor(child, fallbackIdx);
    return identityColors[idn.color][dark ? 1 : 0];
  };

  const markers: MapMarker[] = useMemo(() => {
    const groups: Placed[][] = [];
    for (const p of places ?? []) {
      if (p.why !== null) continue;
      const near = groups.find((g) => metres(g[0], p) < TOGETHER_M);
      if (near) near.push(p); else groups.push([p]);
    }
    return groups.map((g, i) => {
      const [first] = g;
      const idx = Math.max(0, children.findIndex((c) => c.id === first.child.id));
      const names = g.map((p) => p.child.display_name).join(t("views.location.who.and"));
      return {
        id: `who-${first.child.id}`, lat: first.fix.latitude, lng: first.fix.longitude,
        color: colorOf(first.child, idx) || COLORS[idx % COLORS.length],
        ringColor: dark ? "#FFFDF9" : undefined,
        kind: "position", stale: g.every((p) => p.old),
        label: g.map((p) => t("views.location.who.point", { name: p.child.display_name, date: fmtDateTime(p.fix.captured_at) })).join(" · "),
        tooltip: g.some((p) => p.old) ? t("views.location.who.oldName", { name: names }) : names,
        tooltipSide: i % 2 ? "bottom" : "top",
      } satisfies MapMarker;
    });
  }, [places, children, identities, dark, t]);

  if (failed) {
    return (
      <div className="card" data-testid="who-failed">
        <p className="msg error" role="alert">{t("views.location.who.failed")}</p>
        <button type="button" onClick={retry}>{t("common.retry")}</button>
      </div>
    );
  }
  if (!places) return <ViewSkeleton compact />;

  return (
    <section className="card who" aria-labelledby="who-title" data-testid="who-is-where">
      <div className="card-head">
        <div>
          <h2 id="who-title">{t("views.location.who.title")}</h2>
          <p className="card-sub">{t("views.location.who.subtitle")}</p>
        </div>
        {markers.length > 1 && (
          <button type="button" className="ghost" data-help="map_fit_all" onClick={() => { setFocus(null); setFitAll((n) => n + 1); }}>
            <Maximize2 {...icSm} />{t("views.location.map.fitAll")}
          </button>
        )}
      </div>
      <div className="who-layout">
        {markers.length > 0 ? (
          <div className="map-frame"><MapCanvas markers={markers} focus={focus} fitAllTrigger={fitAll} height={420} /></div>
        ) : (
          <p className="note who-nomap"><MapPinOff {...ic} />{t("views.location.who.noPoint")}</p>
        )}
        <ul className="who-list">
          {places.map((p, i) => {
            const idn = identities?.get(p.child.id) ?? defaultIdentityFor(p.child, i);
            return (
            <li key={p.child.id} data-testid="who-child">
              <h3>
                <ChildAvatarBadge avatar={idn.avatar} color={idn.color} ageProfile={p.child.age_profile} size={28} />
                <span>{p.child.display_name}</span>
              </h3>
              {p.why !== null ? (
                <>
                  <p className="who-why">{t(`views.location.who.why.${p.why}`)}</p>
                  {p.why !== "noDevice" && (
                    <button type="button" className="link" onClick={() => onOpenChild(p.child.id)}>
                      {t("views.location.who.openChild", { name: p.child.display_name })}
                    </button>
                  )}
                </>
              ) : (
                <>
                  {p.old && (
                    <p className="who-old"><TriangleAlert {...icSm} />{t("views.location.who.old", { name: p.child.display_name })}</p>
                  )}
                  <dl>
                    <div><dt>{t("views.location.who.time")}</dt><dd>{fmtAgo(p.fix.captured_at)} <span className="muted">({fmtDateTime(p.fix.captured_at)})</span></dd></div>
                    <div><dt>{t("views.location.tiles.accuracy")}</dt><dd>{p.fix.accuracy_m != null
                      ? t("views.location.tiles.accuracyValue", { accuracy: Math.round(p.fix.accuracy_m) }) : t("common.none")}</dd></div>
                    <div><dt>{t("views.overview.tiles.battery")}</dt><dd>{p.battery != null
                      ? t("views.overview.tiles.batteryValue", { level: fmt.percent(p.battery) }) : t("common.none")}</dd></div>
                  </dl>
                  <button type="button" className="soft" onClick={() => setFocus({
                    key: `${p.child.id}-${Date.now()}`, points: [{ lat: p.fix.latitude, lng: p.fix.longitude }],
                  })}>{t("views.location.who.show", { name: p.child.display_name })}</button>
                </>
              )}
            </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
