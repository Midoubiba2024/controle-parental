import { useEffect, useState } from "react";
import { ArrowRight, MapPin } from "lucide-react";
import { useI18n } from "../i18n";
import { locateAvailability } from "../lib/commands";
import { latestActiveDevice } from "../lib/devices";
import { reportSensitiveView } from "../lib/family";
import { COARSE_ACCURACY_M, locateSentence, readLocateAnswer, readSharing, useLocateRequest } from "../lib/locateRequest";
import type { ZoneRef } from "../lib/trajets";
import type { Child, Device, LocationFix, LocationSettings } from "../lib/types";
import { ic } from "./icons";
import { LocateStatus } from "./map/LocateStatus";
import { CardHead } from "./Ui";

// Le téléphone répond, puis envoie sa position : relue toutes les 3 s, 10 fois au plus.
const ANSWER_RETRY_MS = 3_000;
const ANSWER_RETRIES = 10;

type Sharing = Pick<LocationSettings, "enabled" | "mode" | "high_accuracy">;

/**
 * Vue d'ensemble — « Demander la position » sans changer de page (observation n° 15).
 * Rien n'est lu sur les positions à l'ouverture : seul le réglage de partage, pour savoir
 * si la demande peut aboutir. La réponse à la demande est lue quand le téléphone a
 * répondu, et cette consultation est notée au journal comme celle de la carte.
 */
export function LocateCard({ child, devices, viewerId, onOpenMap }: {
  child: Child;
  devices: readonly Device[];
  viewerId: string;
  onOpenMap: () => void;
}) {
  const { t } = useI18n();
  const device = latestActiveDevice(devices);
  // undefined : pas encore lu.
  const [sharing, setSharing] = useState<{ childId: string; value: Sharing | null } | undefined>();
  useEffect(() => {
    let stale = false;
    void readSharing(child.id).then((value) => { if (!stale) setSharing({ childId: child.id, value }); });
    return () => { stale = true; };
  }, [child.id]);
  const known = sharing?.childId === child.id;
  const allowed = known && locateAvailability(sharing!.value) === "ok";

  const locate = useLocateRequest(child.family_id, child.id, device?.id ?? null, allowed);
  const status = locate.view?.status ?? null;
  const [answer, setAnswer] = useState<{ requestedAt: string; fix: LocationFix; zones: ZoneRef[] } | null>(null);
  const { requestedAt } = locate;
  useEffect(() => {
    if (status !== "acked" || !requestedAt) return;
    let stale = false;
    let n = 0;
    let timer = 0;
    const read = () => {
      void readLocateAnswer(child.id, requestedAt).then((found) => {
        if (stale) return;
        if (found) {
          setAnswer({ requestedAt, ...found });
          // Le parent lit une position : même trace au journal que l'ouverture de la carte.
          reportSensitiveView("location", child.id, viewerId);
          return;
        }
        n += 1;
        if (n < ANSWER_RETRIES) timer = window.setTimeout(read, ANSWER_RETRY_MS);
      });
    };
    read();
    return () => { stale = true; window.clearTimeout(timer); };
  }, [status, requestedAt, child.id, viewerId]);

  if (!device) return null;   // aucun téléphone à qui demander
  const mine = answer && answer.requestedAt === requestedAt ? answer : null;
  const sentence = mine ? locateSentence(child.display_name, mine.fix, mine.zones) : null;
  const coarse = mine != null && (mine.fix.accuracy_m ?? 0) > COARSE_ACCURACY_M && sharing?.value?.high_accuracy !== true;

  return (
    <section className="card stack-card" aria-labelledby="ov-locate">
      <CardHead id="ov-locate" icon={MapPin} tone="sage" title={t("views.overview.locate.title", { name: child.display_name })}
        sub={t("views.overview.locate.hint", { name: child.display_name })} />
      {known && !allowed ? (
        <p className="card-sub" style={{ marginTop: 0 }}>{t("views.overview.locate.sharingOff", { name: child.display_name })}</p>
      ) : (
        <div className="inline">
          {/* Jamais « disabled » pendant sa propre demande : il garde sa place et le focus. */}
          <button type="button" disabled={!known} aria-busy={locate.busy} onClick={() => void locate.request()}>
            <MapPin {...ic} size={18} />{t("views.location.map.requestCheckIn")}
          </button>
        </div>
      )}
      <LocateStatus locate={locate} answer={sentence} />
      {coarse && <p className="card-sub" style={{ marginTop: 0 }}>{t("views.overview.locate.coarse")}</p>}
      <button type="button" className="link" onClick={onOpenMap}>
        {t(mine ? "views.overview.locate.openMap" : "views.overview.locate.openLocation")}
        <ArrowRight {...ic} size={16} className="flip-rtl" />
      </button>
    </section>
  );
}
