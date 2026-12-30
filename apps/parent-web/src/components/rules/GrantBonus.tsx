import { useEffect, useRef, useState } from "react";
import { errorMessage, useI18n } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { appLabelOf, categoryLabel, dayKey, fmtDuration } from "../../lib/format";
import { uniqueActiveApps } from "../../lib/newApps";
import { markSaved, useActions } from "../../lib/pageActions";
import { newId } from "../../lib/pageLogic";
import type { AppInventory, Child, Device, UsageDaily } from "../../lib/types";
import { ActionError } from "../ActionError";

type Scope = "all" | "category" | "apps";
type Target = { pkg: string; category: string; name: string; ms: number };

/** Inventaire actif de l’enfant choisi, y compris si Demandes affiche plusieurs enfants. */
async function targets(child: string, day: string) {
  const [inventory, devices, usage] = await Promise.all([
    supabase.from("app_inventory").select("device_id,package_name,app_label,category,removed_at,last_seen_at").eq("child_id", child),
    supabase.from("devices").select("id,revoked_at").eq("child_id", child),
    supabase.from("usage_daily").select("package_name,total_foreground_ms").eq("child_id", child).eq("day", day),
  ]);
  if (inventory.error || devices.error || usage.error) throw inventory.error || devices.error || usage.error;
  const times = new Map<string, number>();
  for (const u of usage.data as UsageDaily[]) times.set(u.package_name, (times.get(u.package_name) ?? 0) + u.total_foreground_ms);
  return uniqueActiveApps(inventory.data as AppInventory[], devices.data as Device[]).map((a) => ({
    pkg: a.package_name, category: a.category || "other", name: appLabelOf(a.app_label, a.package_name),
    ms: times.get(a.package_name) ?? 0,
  })).sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name));
}

export function GrantBonus({ familyId, children, onDone }: {
  familyId: string; children: Child[]; onDone: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState("");
  const child = children.find((c) => c.id === selected) ?? children[0];
  if (!child) return null;
  return <>
    {children.length > 1 && <select aria-label={t("views.requests.grantBonus.childLabel")} value={child.id}
      onChange={(e) => setSelected(e.target.value)}>
      {children.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
    </select>}
    <BonusForm key={child.id} familyId={familyId} child={child} onDone={onDone} />
  </>;
}

function BonusForm({ familyId, child, onDone }: {
  familyId: string; child: Child; onDone: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [scope, setScope] = useState<Scope>("all");
  const [category, setCategory] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [apps, setApps] = useState<Target[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [minutes, setMinutes] = useState("15");
  const giving = useActions();
  const [done, setDone] = useState<string | null>(null);
  const day = dayKey();
  const targeted = scope !== "all";
  useEffect(() => {
    if (!targeted) return;
    let active = true;
    setError(null);
    setApps([]);
    void targets(child.id, day).then((rows) => { if (active) setApps(rows); },
      (err) => { if (active) setError(errorMessage(err)); });
    return () => { active = false; };
  }, [targeted, child.id, day]);

  const selected = apps.filter((a) => scope === "category" ? a.category === category : checked.includes(a.pkg));
  const packages = targeted ? selected.map((a) => a.pkg).sort() : [null];
  const recipients = scope === "all" ? t("views.requests.grantBonus.all")
    : selected.map((a) => a.name).join(t("views.alerts.listSeparator"));
  // time_grants exige un entier non négatif. Un bonus utile tient dans une journée.
  const valid = Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 1440 && packages.length > 0;
  // Une insertion groupée est atomique. Conserver les mêmes identifiants si la réponse se perd.
  const pending = useRef<{ key: string; ids: string[] } | null>(null);
  function grant(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!valid || giving.busy("bonus")) return;
    const field = e.currentTarget.querySelector<HTMLInputElement>("input[type=number]")!;
    const date = dayKey();
    const key = JSON.stringify([date, minutes, packages]);
    if (pending.current?.key !== key) pending.current = { key, ids: packages.map(() => newId()) };
    const attempt = pending.current;
    const rows = packages.map((scope_package, i) => ({
      id: attempt.ids[i], family_id: familyId, child_id: child.id, grant_date: date, source: "manual",
      bonus_minutes: Number(minutes), scope_package,
    }));
    void giving.run("bonus", async () => {
      setDone(null);
      const { error } = await supabase.from("time_grants").insert(rows);
      if (error && error.code !== "23505") return { error: errorMessage(error) };
      if (pending.current === attempt) pending.current = null;
      setDone(t("views.requests.grantBonus.done", { count: Number(minutes), name: child.display_name }));
      markSaved(field, minutes);
      return { error: null };
    }, onDone);
  }

  return (
    <form className="bonus-form" onSubmit={grant} onChange={() => setDone(null)}>
      <div className="inline bonus-fields">
        <label className="unit-field">
          <span>{t("views.requests.grantBonus.duration")}</span>
          <input aria-label={t("views.requests.grantBonus.duration")} type="number" inputMode="numeric" min={1} max={1440} required value={minutes}
            onChange={(e) => setMinutes(e.target.value)} />
          <span aria-hidden="true">{t("views.requests.grantBonus.unit")}</span>
        </label>
        <label><span>{t("views.requests.grantBonus.for")}</span>
          <select aria-label={t("views.requests.grantBonus.for")} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            {(["all", "category", "apps"] as const).map((s) => <option key={s} value={s}>{t(`views.requests.grantBonus.${s}`)}</option>)}
          </select>
        </label>
      </div>
      <p className="small muted">{t(scope === "all" ? "views.requests.grantBonus.hint"
        : scope === "category" ? "views.requests.grantBonus.categoryHint" : "views.requests.grantBonus.appsHint")}</p>
      {targeted && <ActionError text={error} />}
      {scope === "category" && (
        <select aria-label={t("views.rules.categoryRules.colCategory")} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">{t("views.requests.grantBonus.choose")}</option>
          {[...new Set(apps.map((a) => a.category))].map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
        </select>
      )}
      {scope === "apps" && <>
        <input type="search" aria-label={t("views.rules.appRules.searchPlaceholder")} placeholder={t("views.rules.appRules.searchPlaceholder")}
          value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="bonus-targets">
          {apps.filter((a) => (a.name + " " + a.pkg).toLowerCase().includes(query.trim().toLowerCase())).map((a) =>
            <label key={a.pkg} className="check">
              <input type="checkbox" checked={checked.includes(a.pkg)}
                onChange={(e) => setChecked(e.target.checked ? [...checked, a.pkg] : checked.filter((p) => p !== a.pkg))} />
              <span>{a.name}</span><span className="small muted">{fmtDuration(a.ms)}</span>
            </label>)}
        </div>
      </>}
      {valid && <strong aria-live="polite">{scope === "all"
        ? t("views.requests.grantBonus.reviewAll", { minutes: Number(minutes) })
        : t("views.requests.grantBonus.review", { minutes: Number(minutes), recipients })}</strong>}
      <button data-help="bonus" aria-busy={giving.busy("bonus")} disabled={!valid} type="submit">{t("views.requests.grantBonus.submit")}</button>
      <ActionError text={giving.errorOf("bonus")} />
      {done && <p className="msg ok" role="status">{done}</p>}
    </form>
  );
}
