/* Vacances scolaires (métropole), pour remplir le mode vacances en un appui.
   Source : service-public.gouv.fr, fiche F31952 (vérifiée le 02/09/2026).
   `until` = veille de la reprise des cours. À compléter chaque année ; une liste épuisée
   n'affiche simplement plus aucun bouton (les dates se saisissent toujours à la main). */
export const SCHOOL_ZONES = ["A", "B", "C"] as const;
export type SchoolZone = (typeof SCHOOL_ZONES)[number];
export type HolidayName = "autumn" | "christmas" | "winter" | "spring" | "summer";
export interface SchoolHoliday { name: HolidayName; from: string; until: string }

type Dates = readonly [from: string, until: string];
const same = (d: Dates): Record<SchoolZone, Dates> => ({ A: d, B: d, C: d });

const CALENDAR: readonly { name: HolidayName; dates: Record<SchoolZone, Dates> }[] = [
  { name: "christmas", dates: same(["2026-12-19", "2027-01-03"]) },
  { name: "winter", dates: { A: ["2027-02-13", "2027-02-28"], B: ["2027-02-20", "2027-03-07"], C: ["2027-02-06", "2027-02-21"] } },
  { name: "spring", dates: { A: ["2027-04-10", "2027-04-25"], B: ["2027-04-17", "2027-05-02"], C: ["2027-04-03", "2027-04-18"] } },
  { name: "summer", dates: same(["2027-07-03", "2027-09-01"]) },
  { name: "autumn", dates: same(["2027-10-23", "2027-11-07"]) },
  { name: "christmas", dates: same(["2027-12-18", "2028-01-02"]) },
  { name: "winter", dates: { A: ["2028-02-19", "2028-03-05"], B: ["2028-02-05", "2028-02-20"], C: ["2028-02-12", "2028-02-27"] } },
  { name: "spring", dates: { A: ["2028-04-22", "2028-05-08"], B: ["2028-04-08", "2028-04-23"], C: ["2028-04-15", "2028-05-01"] } },
];

/** Les [count] prochaines vacances de la zone, en cours comprises. `today` : AAAA-MM-JJ. */
export function nextHolidays(zone: SchoolZone, today: string, count = 3): SchoolHoliday[] {
  return CALENDAR.map(({ name, dates }) => ({ name, from: dates[zone][0], until: dates[zone][1] }))
    .filter((h) => h.until >= today).slice(0, count);
}

const KEY = "cp.zone-scolaire";
/** Zone choisie sur cet appareil (simple confort : rien n'est enregistré sur le serveur). */
export function readZone(): SchoolZone | "" {
  try { const z = localStorage.getItem(KEY); return SCHOOL_ZONES.find((x) => x === z) ?? ""; } catch { return ""; }
}
export function keepZone(zone: SchoolZone | "") {
  try { if (zone) localStorage.setItem(KEY, zone); else localStorage.removeItem(KEY); } catch { /* stockage refusé */ }
}
