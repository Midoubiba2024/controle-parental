import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../../i18n";
import { createChild } from "../../lib/family";
import {
  ageProfileFor, birthIssue, defaultSetup, setupPayload, suggestedScreenMinutes, type WizardSetup,
} from "../../lib/accountLogic";
import { CHILD_NOTICE_VERSION, LEGAL_VERSION, parentalAttestation } from "../../lib/legal";
import { ageProfileLabel } from "../../lib/labels";
import { useReturnFocus } from "../../lib/focus";
import { LegalText } from "../privacy/Legal";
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
const FIELDSET: React.CSSProperties = { border: 0, padding: 0, margin: 0, gap: 14, minWidth: 0 };
const LEGEND: React.CSSProperties = { padding: 0, margin: "0 0 4px", fontWeight: 700 };

/**
 * La notice à lire avec l'enfant, choisie d'après son âge (6-10 ans, 11 ans et
 * plus), lisible sur place : l'engagement « je l'ai informé » porte sur ce texte.
 */
export function NoticeToRead({ profile, name }: { profile: string | null; name: string }) {
  const { t } = useI18n();
  const doc = profile === "young_child" ? "child6" : "child11";
  return (
    <details>
      <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 44, display: "flex", alignItems: "center" }}>
        {t(doc === "child6" ? "views.family.attest.readChild6" : "views.family.attest.readChild11", { name: name || t("views.family.attest.theChild") })}
      </summary>
      <LegalText doc={doc} headingLevel={4} />
    </details>
  );
}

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
  // Focus (accessibilité) : titre de l'étape à chaque changement d'étape ; retour
  // au bouton « Ajouter un enfant » à l'annulation ou après la création.
  const opener = useReturnFocus<HTMLButtonElement>(open);
  const stepRef = useRef<HTMLLegendElement | null>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (!open) { firstStep.current = true; return; }
    if (firstStep.current) { firstStep.current = false; return; }   // étape 1 : focus sur le prénom
    stepRef.current?.focus();
  }, [step, open]);
  const versionDate = fmt.date(`${LEGAL_VERSION}T12:00:00`, { day: "numeric", month: "long", year: "numeric" });
  const childVersionDate = fmt.date(`${CHILD_NOTICE_VERSION}T12:00:00`, { day: "numeric", month: "long", year: "numeric" });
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
    else {
      // Pas de validation native (noValidate) : messages en français clair.
      const m = setup.screen_time_minutes;
      if (limit && (m == null || !Number.isFinite(m) || m < 15 || m > 720)) { setErr(t("views.family.wizard.minutesIssue")); return; }
      void create();
    }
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
      <div><button type="button" ref={opener} onClick={() => setOpen(true)} data-testid="add-child">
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
    <form onSubmit={next} noValidate className="panel stack add-child" style={{ gap: 14 }} aria-labelledby="add-child-title" data-testid="child-wizard">
      <div className="row between">
        <h3 id="add-child-title" style={{ margin: 0 }}>{t("views.family.addChild.title")}</h3>
        <span className="small muted" aria-live="polite">{t("views.family.wizard.step", { n: step, total: TOTAL })}</span>
      </div>

      {step === 1 && (
        <fieldset className="stack" style={FIELDSET}>
          <legend style={LEGEND}>{t("views.family.wizard.identityTitle")}</legend>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "14px 16px", alignItems: "start" }}>
            <label htmlFor="child-name">{t("views.family.addChild.nameLabel")}
              <input id="child-name" autoFocus placeholder={t("views.family.addChild.namePlaceholder")} value={name} required maxLength={80}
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
        </fieldset>
      )}

      {step === 2 && (
        <fieldset className="stack" style={FIELDSET}>
          <legend style={LEGEND} tabIndex={-1} ref={stepRef}>{t("views.family.wizard.attestTitle")}</legend>
          {check("wiz-authority", t("views.family.attest.authority"), t("views.family.attest.readTexts"), authority, setAuthority)}
          {check("wiz-informed", t("views.family.attest.informed"),
            t("views.family.attest.version", { version: versionDate, childVersion: childVersionDate }), informed, setInformed)}
          <NoticeToRead profile={profile} name={name.trim()} />
        </fieldset>
      )}

      {step === 3 && (
        <fieldset className="stack" style={FIELDSET}>
          <legend style={LEGEND} tabIndex={-1} ref={stepRef}>{t("views.family.wizard.choicesTitle", { name: name.trim() })}</legend>
          <p className="card-sub" style={{ margin: 0 }}>{t("views.family.wizard.choicesIntro")}</p>
          {check("wiz-screen", t("views.family.wizard.screenTimeLabel"),
            t("views.family.wizard.screenTimeHint", { minutes: suggestedScreenMinutes(profile) }), limit, setLimit)}
          {limit && (
            <label htmlFor="wiz-minutes" style={{ maxWidth: 220, marginInlineStart: 26 }}>{t("views.family.wizard.minutesLabel")}
              <input id="wiz-minutes" type="number" inputMode="numeric" min={15} max={720} value={setup.screen_time_minutes ?? ""} required
                onChange={(e) => setSetup((s) => ({ ...s, screen_time_minutes: e.target.value === "" ? null : Number(e.target.value) }))} />
            </label>
          )}
          {check("wiz-filter", t("views.family.wizard.filteringLabel"), t(`views.family.wizard.filteringHint.${profile}`),
            setup.filtering, (v) => setSetup((s) => ({ ...s, filtering: v })))}
          {check("wiz-location", t("views.family.wizard.locationLabel"), t("views.family.wizard.locationHint"),
            setup.location === "on_demand", (v) => setSetup((s) => ({ ...s, location: v ? "on_demand" : "off" })))}
          {check("wiz-zones", t("views.family.wizard.zonesLabel"), t("views.family.wizard.zonesHint"),
            setup.geofence_alerts, (v) => setSetup((s) => ({ ...s, geofence_alerts: v })))}
          <p className="note" style={{ margin: 0 }}>{t(profile === "young_child" ? "views.family.wizard.notHereYoung" : "views.family.wizard.notHere")}</p>
        </fieldset>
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
