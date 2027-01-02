import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { t } from "../../i18n";

/* =============================================================================
   Carte Leaflet + tuiles OpenStreetMap (MIT, sans clé API — meilleur choix archi
   vs Google Maps : respectueux de la vie privée, pas de dépendance propriétaire).
   Wrapper IMPÉRATIF (pas de react-leaflet) pour rester léger et maîtrisé.

   On n'utilise QUE des circleMarker / circle / polyline (SVG) : aucun asset
   d'icône PNG à bundler (évite le bug classique des marqueurs Leaflet cassés
   sous Vite). L'identité des marqueurs ne repose jamais sur la couleur seule
   (popup + libellé). Les tuiles reçoivent un filtre en thème sombre.

   CADRAGE : le recadrage automatique est DÉCOUPLÉ du redraw. On ne recadre que
   lorsque l'ensemble des points change réellement (signature), et plus du tout
   dès que l'utilisateur a déplacé/zoomé la carte — sinon le suivi SOS live et la
   navigation manuelle seraient cassés à chaque rendu React.
   ============================================================================= */

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  color: string;        // token CSS ("var(--series-1)") ou couleur littérale
  /** Liseré optionnel du marqueur (ex. halo clair en mode sombre). */
  ringColor?: string;
  /** Texte BRUT du popup (jamais du HTML : peut contenir une saisie utilisateur). */
  label: string;
  /** stop : arrêt d'un trajet ; current : position actuelle hors du tracé affiché ; focus : anneau autour du lieu désigné. */
  kind?: "dot" | "position" | "current" | "sos" | "stop" | "focus";
  radiusPx?: number;
  /** Position ancienne : point creux en pointillés, mais toujours cadré. */
  stale?: boolean;
  /** Nom écrit en permanence à côté du point (texte BRUT). */
  tooltip?: string;
  tooltipSide?: "top" | "bottom";
}

export interface MapPoint { lat: number; lng: number }
/** Lieu à montrer (un point, ou tout un trajet) ; `key` change à chaque demande. */
export interface MapFocus { key: string; points: MapPoint[] }

export interface MapCircle {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
  color: string;
  /** Texte BRUT du popup (jamais du HTML : peut contenir une saisie utilisateur). */
  label?: string;
  dashed?: boolean;
}

/**
 * Résout un token CSS (« var(--series-1) ») en couleur calculée : Leaflet pose
 * `color` comme attribut SVG `stroke`, qui n'interprète PAS les variables CSS.
 * On lit donc la valeur effective sur :root. Les couleurs littérales passent tel
 * quel. Un changement de thème/palette redessine les couches (useThemeVersion).
 */
function resolveColor(c: string): string {
  const m = c.match(/^var\((--[\w-]+)\)$/);
  if (!m) return c;
  const v = getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim();
  return v || "currentColor";
}

/**
 * Version du thème : change quand data-theme / data-palette changent sur <html>
 * ou quand le thème système bascule — les couleurs résolues doivent être relues.
 */
function useThemeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const obs = new MutationObserver(bump);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", bump);
    return () => { obs.disconnect(); mq.removeEventListener("change", bump); };
  }, []);
  return version;
}

/** Niveau de zoom « rue » utilisé pour centrer sur une position précise. */
const STREET_ZOOM = 16;

export type MapFraming = "fitAll" | "followPosition" | "fitTrack";

export function MapCanvas({
  markers = [], circles = [], path, paths, focus, resetKey, height = 420, onClick, className, refit = 0,
  framing = "fitAll", followPoint = null, onUserMove, recenterTrigger = 0, fitAllTrigger = 0,
}: {
  markers?: MapMarker[];
  circles?: MapCircle[];
  path?: MapPoint[];
  /** Plusieurs traits SÉPARÉS : deux suites de positions ne sont jamais reliées entre elles. */
  paths?: MapPoint[][];
  /** Lieu désigné par l'utilisateur : la carte s'y place, et y reste. */
  focus?: MapFocus | null;
  /** Change quand ce qui est affiché change de nature (autre période) : la carte se recadre. */
  resetKey?: string;
  height?: number;
  onClick?: (lat: number, lng: number) => void;
  className?: string;
  /** Change de valeur quand la vue DOIT se recadrer, même si le parent a déplacé la carte (adresse validée). */
  refit?: number;
  /** Cadrage automatique : tout cadrer (défaut), centrer sur la dernière position (rue), ou cadrer sur le trajet. */
  framing?: MapFraming;
  /** Position ciblée par « followPosition » et par le bouton « Recentrer ». */
  followPoint?: MapPoint | null;
  /** Appelé quand le parent déplace/zoome manuellement (true) ou qu'un recadrage auto reprend la main (false). */
  onUserMove?: (moved: boolean) => void;
  /** Incrémenter pour recentrer sur `followPoint` au niveau de la rue. */
  recenterTrigger?: number;
  /** Incrémenter pour tout afficher (position, trajet et zones). */
  fitAllTrigger?: number;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const onUserMoveRef = useRef(onUserMove);
  onUserMoveRef.current = onUserMove;

  // Suivi du cadrage : interaction utilisateur + mouvement programmatique + dernière
  // signature de points cadrée.
  const userInteractedRef = useRef(false);
  const programmaticRef = useRef(false);
  const lastFitSigRef = useRef<string | null>(null);
  const refitRef = useRef(refit);
  const recenterRef = useRef(recenterTrigger);
  const fitAllRef = useRef(fitAllTrigger);
  const allPtsRef = useRef<L.LatLng[]>([]);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const themeVersion = useThemeVersion();

  const syncAttrs = () => {
    const map = mapRef.current;
    const el = elRef.current;
    if (!map || !el) return;
    const c = map.getCenter();
    el.dataset.mapCenter = `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`;
    el.dataset.mapZoom = String(map.getZoom());
  };

  const runProgrammatic = (fn: () => void) => {
    programmaticRef.current = true;
    try {
      fn();
    } finally {
      syncAttrs();
      setTimeout(() => { programmaticRef.current = false; }, 0);
    }
  };

  // Création unique de la carte.
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, {
      center: [48.8566, 2.3522],     // Paris par défaut (repli si aucune donnée)
      zoom: 12,
      zoomControl: true,
      attributionControl: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: t("views.map.attribution"),   // lu au montage de la carte
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      onClickRef.current?.(e.latlng.lat, e.latlng.lng);
    });
    // Dès que l'utilisateur déplace/zoome LUI-MÊME (pas un recadrage programmatique),
    // on cesse tout recadrage automatique.
    map.on("movestart zoomstart", () => {
      if (!programmaticRef.current) {
        userInteractedRef.current = true;
        onUserMoveRef.current?.(true);
      }
    });
    map.on("moveend zoomend", syncAttrs);
    mapRef.current = map;
    syncAttrs();
    // La taille réelle du conteneur n'est parfois connue qu'après le layout.
    resizeTimerRef.current = setTimeout(() => runProgrammatic(() => map.invalidateSize()), 0);
    return () => {
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // Autre période : le cadrage choisi pour la précédente ne vaut plus.
  useEffect(() => {
    userInteractedRef.current = false;
    lastFitSigRef.current = null;
    onUserMoveRef.current?.(false);
  }, [resetKey]);

  // Redessine les couches à chaque changement de données (SANS recadrer ici).
  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // Points qui définissent le cadre complet (incluent le RAYON des cercles via getBounds()).
    const allPts: L.LatLng[] = [];
    // Points du trajet seul (hors cercles des zones).
    const trackPts: L.LatLng[] = [];

    for (const c of circles) {
      const col = resolveColor(c.color);
      const circle = L.circle([c.lat, c.lng], {
        radius: c.radiusM,
        color: col,
        weight: 2,
        opacity: 0.9,
        fillColor: col,
        fillOpacity: 0.12,
        dashArray: c.dashed ? "6 6" : undefined,
      }).addTo(group);
      if (c.label) circle.bindPopup(textContent(c.label));
      const b = circle.getBounds();
      allPts.push(b.getSouthWest(), b.getNorthEast());
    }

    const lines = [...(path ? [path] : []), ...(paths ?? [])];
    for (const line of lines) {
      if (line.length > 1) {
        L.polyline(line.map((p) => [p.lat, p.lng] as [number, number]), {
          color: resolveColor("var(--primary)"), weight: 3, opacity: 0.6,
        }).addTo(group);
      }
      for (const p of line) {
        const ll = L.latLng(p.lat, p.lng);
        allPts.push(ll);
        trackPts.push(ll);
      }
    }

    for (const m of markers) {
      const r = m.radiusPx ?? MARKER_RADIUS[m.kind ?? "dot"];
      const ring = m.kind === "focus";
      const isCurrent = m.kind === "current";
      const hollow = isCurrent || !!m.stale;
      const mark = L.circleMarker([m.lat, m.lng], {
        radius: r,
        color: resolveColor(ring || hollow ? m.color : (m.ringColor ?? "var(--c-map-marker-ring)")),
        weight: m.kind === "sos" || ring || hollow ? 3 : 2.5,
        dashArray: hollow ? "4 3" : undefined,
        fillColor: resolveColor(hollow ? "var(--c-surface)" : m.color),
        fillOpacity: ring ? 0.15 : hollow ? 0.92 : m.kind === "dot" ? 0.7 : 1,
        className: isCurrent ? "map-marker-current" : undefined,
        // L'anneau entoure un lieu déjà marqué : il ne prend ni son clic ni son popup.
        interactive: !ring,
      }).addTo(group);
      if (ring) continue;   // ni popup, ni cadrage : c'est un repère, pas une donnée
      mark.bindPopup(textContent(m.label));
      if (m.tooltip) {
        mark.bindTooltip(textContent(m.tooltip), {
          permanent: true, direction: m.tooltipSide ?? "top", className: "map-name",
          offset: [0, m.tooltipSide === "bottom" ? r : -r],
        });
      }
      const ll = L.latLng(m.lat, m.lng);
      allPts.push(ll);
      if (!isCurrent) trackPts.push(ll);
    }

    if (followPoint) allPts.push(L.latLng(followPoint.lat, followPoint.lng));
    allPtsRef.current = allPts;

    // Recadrage DÉCOUPLÉ : seulement si l'utilisateur n'a pas pris la main ET si
    // l'ensemble ciblé a changé.
    if (refit !== refitRef.current) {          // recadrage demandé : la main est rendue à la carte
      refitRef.current = refit;
      userInteractedRef.current = false;
      lastFitSigRef.current = null;
      onUserMoveRef.current?.(false);
    }
    if (userInteractedRef.current || allPts.length === 0) return;

    if (framing === "followPosition" && followPoint) {
      const sig = `follow:${round(followPoint.lat)},${round(followPoint.lng)}`;
      if (sig === lastFitSigRef.current) return;
      lastFitSigRef.current = sig;
      runProgrammatic(() => {
        map.setView([followPoint.lat, followPoint.lng], STREET_ZOOM, { animate: false });
      });
      return;
    }

    const framed = markers.filter((m) => m.kind !== "focus" && m.kind !== "current");
    const linePoints = lines.flat();
    if (framing === "fitTrack" && trackPts.length > 0) {
      const sig = JSON.stringify({
        mode: "track",
        m: framed.map((m) => [round(m.lat), round(m.lng)]),
        p: lines.map((line) => line.map((p) => [round(p.lat), round(p.lng)])),
      });
      if (sig === lastFitSigRef.current) return;
      lastFitSigRef.current = sig;
      runProgrammatic(() => {
        if (trackPts.length === 1) {
          map.setView([trackPts[0].lat, trackPts[0].lng], STREET_ZOOM, { animate: false });
        } else {
          map.fitBounds(L.latLngBounds(trackPts).pad(0.2), { maxZoom: 17, animate: false });
        }
      });
      return;
    }

    const sig = JSON.stringify({
      mode: "all",
      m: framed.map((m) => [round(m.lat), round(m.lng)]),
      c: circles.map((c) => [round(c.lat), round(c.lng)]),
      p: lines.map((line) => line.map((p) => [round(p.lat), round(p.lng)])),
    });
    if (sig === lastFitSigRef.current) return;
    lastFitSigRef.current = sig;

    const onlyOnePoint = framed.length + linePoints.length === 1 && circles.length === 0;
    runProgrammatic(() => {
      if (onlyOnePoint) {
        map.setView([framed[0]?.lat ?? linePoints[0].lat, framed[0]?.lng ?? linePoints[0].lng], STREET_ZOOM, { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(allPts).pad(0.2), { maxZoom: 17, animate: false });
      }
    });
  }, [markers, circles, path, paths, themeVersion, refit, framing, followPoint?.lat, followPoint?.lng]);

  // Bouton « Recentrer » / « Recentrer sur la position actuelle ».
  useEffect(() => {
    if (recenterTrigger === recenterRef.current) return;
    recenterRef.current = recenterTrigger;
    const map = mapRef.current;
    if (!map || !followPoint) return;
    if (framing === "followPosition") {
      userInteractedRef.current = false;
      lastFitSigRef.current = `follow:${round(followPoint.lat)},${round(followPoint.lng)}`;
      onUserMoveRef.current?.(false);
    } else {
      userInteractedRef.current = true;
      onUserMoveRef.current?.(true);
    }
    runProgrammatic(() => {
      map.setView([followPoint.lat, followPoint.lng], STREET_ZOOM, { animate: false });
    });
  }, [recenterTrigger, framing, followPoint?.lat, followPoint?.lng]);

  // Bouton « Tout voir » : cadre la position, le trajet et toutes les zones.
  useEffect(() => {
    if (fitAllTrigger === fitAllRef.current) return;
    fitAllRef.current = fitAllTrigger;
    const map = mapRef.current;
    const pts = allPtsRef.current;
    if (!map || pts.length === 0) return;
    userInteractedRef.current = true;
    onUserMoveRef.current?.(true);
    runProgrammatic(() => {
      if (pts.length === 1) {
        map.setView([pts[0].lat, pts[0].lng], STREET_ZOOM, { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 17, animate: false });
      }
    });
  }, [fitAllTrigger]);

  // Lieu désigné dans une liste : la carte s'y place. C'est un choix de l'utilisateur :
  // elle ne se recadre plus toute seule ensuite (jusqu'au prochain `resetKey`).
  const focusKey = focus?.key ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus || focus.points.length === 0) return;
    userInteractedRef.current = true;
    onUserMoveRef.current?.(true);
    runProgrammatic(() => {
      if (focus.points.length === 1) {
        map.setView([focus.points[0].lat, focus.points[0].lng], Math.max(map.getZoom(), STREET_ZOOM), { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(focus.points.map((p) => L.latLng(p.lat, p.lng))).pad(0.25), { maxZoom: 17, animate: false });
      }
    });
  }, [focusKey]);

  return (
    <div
      ref={elRef}
      className={className}
      style={{ height, width: "100%", borderRadius: "var(--radius-sm)", overflow: "hidden", zIndex: 0 }}
    />
  );
}

/**
 * Contenu de popup SÛR : Leaflet injecte une chaîne via innerHTML, or les libellés
 * peuvent contenir une saisie libre (nom de zone…) → XSS stockée. On passe donc
 * toujours un nœud DOM dont le texte est posé via textContent (jamais interprété).
 */
function textContent(label: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = label;
  return el;
}

function round(v: number): number { return Math.round(v * 1e5) / 1e5; }

/** Rayon en pixels de chaque sorte de marqueur (l'identité ne repose jamais sur la couleur seule : libellé du popup). */
const MARKER_RADIUS: Record<NonNullable<MapMarker["kind"]>, number> = { dot: 5, stop: 8, position: 9, current: 10, sos: 11, focus: 15 };
