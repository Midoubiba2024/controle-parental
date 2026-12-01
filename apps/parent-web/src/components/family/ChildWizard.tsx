import { useState } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../../i18n";
import { createChild } from "../../lib/family";
import {
  ageProfileFor, birthIssue, defaultSetup, setupPayload, suggestedScreenMinutes, type WizardSetup,
} from "../../lib/accountLogic";
import { LEGAL_VERSION, parentalAttestation } from "../../lib/legal";
import { ageProfileLabel } from "../../lib/labels";
import { ic } from "../icons";

/* =============================================================================
   LOT 15 — Assistant de création d'un enfant, en 3 étapes :
     1. prénom + date de naissance (la tranche d'âge affichée est un APERÇU : le
        serveur la calcule) ;
     2. engagement du parent (autorité parentale, enfant informé) — enregistré,
        daté, lié à la version des textes ;
     3. ce que le parent souhaite activer, selon l'âge. RIEN d'intrusif n'est
        coché d'avance (position et zones éteintes).
   Une seule écriture, à la fin : RPC public.child_create (0048).
   ============================================================================= */
const TOTAL = 3;

export function ChildWizard({ familyId, onCreated }: { familyId: string; onCreated: () => void }) {
  const { t, fmt } = useI18n();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [birth, setBirth] = useState("");
  const [authority, setAuthority] = useState(false);
  const [informed, setInformed] = useState(false);
  const [setup, setSetup] = useState<WizardSetup>(defaultSetup);
  const [limit, setLimit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const profile = ageProfileFor(birth || null);
  const reset = () => {
    setOpen(false); setStep(1); setName(""); setBirth(""); setAuthority(false); setInformed(false);
    setSetup(defaultSetup()); setLimit(false); setErr(null);
  };

  function next(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (step === 1) {
      const issue = birthIssue(birth);
      if (issue) { setErr(t(`views.family.wizard.birthIssue.${issue}`)); return; }
      setSetup((s) => ({ ...s, screen_time_minutes: suggestedScreenMinutes(ageProfileFor(birth)) }));
      setStep(2);
    } else if (step === 2) setStep(3);
    else void create();
  }

  async function create() {
    setBusy(true);
    const error = await createChild(familyId, name.trim(), birth, await parentalAttestation(),
      setupPayload({ ...setup, screen_time_minutes: limit ? setup.screen_time_minutes : null }));
    setBusy(false);
    if (error) { setErr(error); return; }
    reset();
    onCreated();
  }

  if (!open) {
    return (
      <div><button type="button" onClick={() => setOpen(true)} data-testid="add-child">
        <Plus {...ic} size={18} strokeWidth={2} />{t("views.family.addChild.title")}
      </button></div>
    );
  }
  const check = (id: string, label: string, hint: string, checked: boolean, on: (v: boolean) => void) => (
    <div className="fld">
      <label htmlFor={id} className="row" style={{ gap: 10, alignItems: "flex-start", flexWrap: "nowrap" }}>
        <input id={id} type="checkbox" checked={checked} aria-describedby={`${id}-hint`} style={{ width: "auto", marginTop: 3 }}
          onChange={(e) => on(e.target.checked)} />
        <span>{label}</span>
      </label>
      <p id={`${id}-hint`} className="card-sub" style={{ margin: "0 0 0 26px", fontWeight: 400 }}>{hint}</p>
    </div>
  );

  return (
    <form onSubmit={next} className="panel stack add-child" style={{ gap: 14 }} aria-labelledby="add-child-title" data-testid="child-wizard">
      <div className="row between">
        <h3 id="add-child-title" style={{ margin: 0 }}>{t("views.family.addChild.title")}</h3>
        <span className="small muted" aria-live="polite">{t("views.family.wizard.step", { n: step, total: TOTAL })}</span>
      </div>

      {step === 1 && (
        <>
          <p style={{ margin: 0, fontWeight: 700 }}>{t("views.family.wizard.identityTitle")}</p>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "14px 16px", alignItems: "start" }}>
            <label htmlFor="child-name">{t("views.family.addChild.nameLabel")}
              <input id="child-name" placeholder={t("views.family.addChild.namePlaceholder")} value={name} required maxLength={80}
                autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="fld">
              <label htmlFor="child-birth">{t("views.family.addChild.birthLabel")}</label>
              <input id="child-birth" type="date" value={birth} required aria-describedby="child-birth-hint"
                onChange={(e) => setBirth(e.target.value)} />
              <p id="child-birth-hint" className="card-sub" style={{ margin: 0, fontWeight: 400 }}>{t("views.family.wizard.birthRequired")}</p>
            </div>
          </div>
          {birth && !birthIssue(birth) && (
            <p className="small" style={{ margin: 0 }}><span className="badge sage">{t("views.family.wizard.profilePreview", { profile: ageProfileLabel(profile) })}</span></p>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <p style={{ margin: 0, fontWeight: 700 }}>{t("views.family.wizard.attestTitle")}</p>
          {check("wiz-authority", t("views.family.attest.authority"), t("views.family.attest.readTexts"), authority, setAuthority)}
          {check("wiz-informed", t("views.family.attest.informed"),
            t("views.family.attest.version", { version: fmt.date(LEGAL_VERSION, { day: "numeric", month: "long", year: "numeric" }) }), informed, setInformed)}
        </>
      )}

      {step === 3 && (
        <>
          <p style={{ margin: 0, fontWeight: 700 }}>{t("views.family.wizard.choicesTitle", { name: name.trim() })}</p>
          <p className="card-sub" style={{ margin: 0 }}>{t("views.family.wizard.choicesIntro")}</p>
          {check("wiz-screen", t("views.family.wizard.screenTimeLabel"),
            t("views.family.wizard.screenTimeHint", { minutes: suggestedScreenMinutes(profile) }), limit, setLimit)}
          {limit && (
            <label htmlFor="wiz-minutes" style={{ maxWidth: 220, marginInlineStart: 26 }}>{t("views.family.wizard.minutesLabel")}
              <input id="wiz-minutes" type="number" min={15} max={720} step={15} value={setup.screen_time_minutes ?? ""} required
                onChange={(e) => setSetup((s) => ({ ...s, screen_time_minutes: e.target.value === "" ? null : Number(e.target.value) }))} />
            </label>
          )}
          {check("wiz-filter", t("views.family.wizard.filteringLabel"), t("views.family.wizard.filteringHint"),
            setup.filtering, (v) => setSetup((s) => ({ ...s, filtering: v })))}
          {check("wiz-location", t("views.family.wizard.locationLabel"), t("views.family.wizard.locationHint"),
            setup.location === "on_demand", (v) => setSetup((s) => ({ ...s, location: v ? "on_demand" : "off" })))}
          {check("wiz-zones", t("views.family.wizard.zonesLabel"), t("views.family.wizard.zonesHint"),
            setup.geofence_alerts, (v) => setSetup((s) => ({ ...s, geofence_alerts: v })))}
          <p className="note" style={{ margin: 0 }}>{t("views.family.wizard.notHere")}</p>
        </>
      )}

      {err && <p className="msg error" role="alert">{err}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" disabled={busy || (step === 1 && !name.trim()) || (step === 2 && !(authority && informed))}>
          {busy ? t("common.busy") : step === TOTAL ? t("views.family.wizard.create") : t("views.family.wizard.next")}
        </button>
        {step > 1 && <button type="button" className="ghost" disabled={busy} onClick={() => { setStep(step - 1); setErr(null); }}>{t("views.family.wizard.back")}</button>}
        <button type="button" className="ghost" disabled={busy} onClick={reset}>{t("views.family.wizard.cancel")}</button>
      </div>
    </form>
  );
}
