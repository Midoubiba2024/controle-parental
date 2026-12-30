import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import {
  familyParts, megabytes, parseDatabaseUsage, usageBar, usageLevel, usagePercent,
  type DatabaseLevel, type DatabaseUsage, type PartSize,
} from "../../lib/databaseUsage";
import { etatBase, type Ligne, type Ton } from "../../lib/reglagesEtat";
import { supabase } from "../../lib/supabase";
import { LigneEtat } from "./PartieReglages";
import { useDonnerEtat } from "./parties";

/** undefined : pas encore lue ; « absent » : ce serveur n'a pas de jauge ; « unread » : lecture en échec. */
type Lecture = DatabaseUsage | "absent" | "unread" | undefined;

const TON: Record<DatabaseLevel, Ton> = { ok: "actif", attention: "attention", alert: "alerte" };

/** La fonction n'existe pas encore sur ce serveur, ou n'est pas ouverte à ce compte : pas de jauge, sans erreur. */
const SANS_JAUGE = new Set(["PGRST202", "42883", "42501"]);

/**
 * Jauge de la base (0111) — « Place utilisée sur le serveur : 82 Mo sur 500 Mo », dans
 * « À propos ». Attention à 70 % de la limite, alerte à 85 % (lib/databaseUsage.ts) :
 * l'état se dit en toutes lettres et remonte dans l'en-tête de la partie.
 * Lecture seule, réservée aux adultes de la famille. Sur un serveur qui n'a pas encore la
 * fonction, rien ne s'affiche.
 */
export function ServerSpace({ familyId, tour, onEtat }: {
  familyId: string;
  /** Change quand le parent actualise (cf. useRelecture) : la jauge se relit. */
  tour: number;
  onEtat: (lignes: Ligne[]) => void;
}) {
  const { t } = useI18n();
  const [lecture, setLecture] = useState<Lecture>(undefined);

  useEffect(() => {
    let courante = true;
    /** Lecture en échec : la dernière mesure reste affichée, sinon « pas lue ». */
    const echec = () => setLecture((avant) => (typeof avant === "object" ? avant : "unread"));
    void (async () => {
      try {
        // Lot B6 : storage_usage inclut les pièces jointes et les données vivantes ;
        // repli automatique vers database_usage (0111) si le serveur n'a pas encore 0113.
        let res = await supabase.rpc("storage_usage", { p_family: familyId });
        if ((res.error && SANS_JAUGE.has(res.error.code)) || (!res.error && !parseDatabaseUsage(res.data))) {
          res = await supabase.rpc("database_usage", { p_family: familyId });
        }
        if (!courante) return;
        if (!res.error) setLecture(parseDatabaseUsage(res.data) ?? "absent");
        else if (SANS_JAUGE.has(res.error.code)) setLecture("absent");
        else echec();
      } catch {
        if (courante) echec();
      }
    })();
    return () => { courante = false; };
  }, [familyId, tour]);

  const usage = typeof lecture === "object" ? lecture : null;
  const niveau = usage ? usageLevel(usage) : null;
  const pourcent = usage ? usagePercent(usage) : 0;
  useDonnerEtat(etatBase(niveau, pourcent), onEtat);

  if (lecture === undefined || lecture === "absent") return null;
  const taille = (size: PartSize) => (size.kind === "size" ? t("views.settings.database.partSize", { size: size.megabytes })
    : t(size.kind === "under" ? "views.settings.database.partUnder" : "views.settings.database.partNone"));
  const parts = usage ? familyParts(usage) : [];

  return (
    <section className="server-space" aria-labelledby="settings-database" data-testid="server-space">
      <h3 id="settings-database">{t("views.settings.database.title")}</h3>
      {!usage || !niveau ? <p className="msg" data-testid="server-space-unread">{t("views.settings.database.unread")}</p> : (
        <>
          <p className="server-space-line" data-testid="server-space-line">
            {t("views.settings.database.line", { used: megabytes(usage.usedBytes), limit: megabytes(usage.limitBytes) })}
          </p>
          {/* La phrase dit tout : la barre n'est qu'une image, et jamais la couleur seule. */}
          <div className={`server-space-bar level-${niveau}`} data-testid="server-space-bar" aria-hidden="true">
            <span style={{ inlineSize: `${usageBar(usage)}%` }} />
          </div>
          <LigneEtat ton={TON[niveau]} testid={`server-space-${niveau}`}>
            {t(`views.settings.database.level.${niveau === "alert" && pourcent >= 100 ? "full" : niveau}`, { percent: pourcent })}
          </LigneEtat>
          {usage.attachmentsBytes !== undefined && usage.attachmentsLimitBytes !== undefined && (
            <p className="muted small" data-testid="server-space-attachments-cap" style={{ margin: "6px 0 0" }}>
              {t("views.settings.database.attachmentsCap", {
                used: megabytes(usage.attachmentsBytes),
                limit: megabytes(usage.attachmentsLimitBytes),
              })}
            </p>
          )}
          {niveau !== "ok" && <p className="msg" data-testid="server-space-advice">{t("views.settings.database.advice")}</p>}
          {parts.length > 0 && (
            <>
              <h4 className="settings-h4" id="settings-database-parts">{t("views.settings.database.partsTitle")}</h4>
              <ul className="server-space-parts" aria-labelledby="settings-database-parts">
                {parts.map(({ part, size }) => (
                  <li key={part} data-testid={`server-space-${part}`}>
                    <span>{t(`views.settings.database.parts.${part}`)}</span>
                    <span>{taille(size)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="settings-hint">{t("views.settings.database.note", { limit: megabytes(usage.limitBytes) })}</p>
        </>
      )}
    </section>
  );
}
