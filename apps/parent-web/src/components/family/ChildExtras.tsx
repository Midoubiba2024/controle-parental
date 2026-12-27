import { useState } from "react";
import { CalendarClock, Pencil } from "lucide-react";
import { useI18n } from "../../i18n";
import { attestChild, dismissNotice, updateChildProfile } from "../../lib/family";
import { birthIssue, majorityDate } from "../../lib/accountLogic";
import { CHILD_NOTICE_VERSION, LEGAL_VERSION, parentalAttestation } from "../../lib/legal";
import { ageProfileLabel } from "../../lib/labels";
import type { Child, ChildNotice } from "../../lib/types";
import { ic } from "../icons";
import { NoticeToRead } from "./ChildWizard";

const DAY = { day: "numeric", month: "long", year: "numeric" } as const;

/** Rectification du prénom et de la date de naissance (la tranche d'âge suit, côté serveur). */
export function ChildEdit({ child, onSaved }: { child: Child; onSaved: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(child.display_name);
  const [birth, setBirth] = useState(child.birth_date ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (birth) {
      const issue = birthIssue(birth);
      if (issue) { setErr(t(`views.family.wizard.birthIssue.${issue}`)); return; }
    }
    setBusy(true);
    const error = await updateChildProfile(child.id, name.trim(), birth || null);
    setBusy(false);
    if (error) { setErr(error); return; }
    setOpen(false);
    onSaved();
  }

  if (!open) {
    return (
      <button type="button" className="ghost" aria-label={t("views.family.edit.buttonLabel", { name: child.display_name })}
        onClick={() => { setName(child.display_name); setBirth(child.birth_date ?? ""); setOpen(true); setErr(null); }}>
        <Pencil {...ic} size={16} />{t("views.family.edit.button")}
      </button>
    );
  }
  return (
    <form onSubmit={save} className="panel stack" style={{ gap: 12, flex: "1 1 100%" }} aria-label={t("views.family.edit.title")} data-testid="child-edit">
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "14px 16px", alignItems: "start" }}>
        <label htmlFor={`edit-name-${child.id}`}>{t("views.family.addChild.nameLabel")}
          <input id={`edit-name-${child.id}`} value={name} required maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </label>
        <label htmlFor={`edit-birth-${child.id}`}>{t("views.family.addChild.birthLabel")}
          <input id={`edit-birth-${child.id}`} type="date" value={birth} onChange={(e) => setBirth(e.target.value)} />
        </label>
      </div>
      <p className="card-sub" style={{ margin: 0 }}>{t("views.family.edit.hint")}</p>
      {err && <p className="msg error" role="alert">{err}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" disabled={busy || !name.trim()}>{busy ? t("common.busy") : t("views.family.edit.save")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("views.family.edit.cancel")}</button>
      </div>
    </form>
  );
}

/** Rappels liés à l'âge sous le nom de l'enfant : date manquante, date des 18 ans, supervision terminée. */
export function ChildAgeNote({ child }: { child: Child }) {
  const { t, fmt } = useI18n();
  if (child.supervision_ended_at) {
    const purge = new Date(new Date(child.supervision_ended_at).getTime() + 90 * 864e5);
    return <p className="note" style={{ margin: 0 }}>{t("views.family.edit.ended", { date: fmt.date(child.supervision_ended_at, DAY), purge: fmt.date(purge, DAY) })}</p>;
  }
  if (!child.birth_date) return <p className="note" style={{ margin: 0 }}>{t("views.family.edit.birthMissing", { name: child.display_name })}</p>;
  const m = majorityDate(child.birth_date);
  return m ? <p className="small muted" style={{ margin: 0 }}>{t("views.family.edit.majority", { date: fmt.date(`${m}T12:00:00`, DAY) })}</p> : null;
}

/** Attestation du parent pour un enfant créé avant le LOT 15 (exigée avant tout appairage). */
export function AttestBox({ child, onDone, refresh = false }: { child: Child; onDone: () => void; refresh?: boolean }) {
  const { t, fmt } = useI18n();
  const [authority, setAuthority] = useState(false);
  const [informed, setInformed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const error = await attestChild(child.id, await parentalAttestation());
    setBusy(false);
    if (error) { setErr(error); return; }
    onDone();
  }
  return (
    <form onSubmit={submit} className="panel stack" style={{ gap: 10, borderInlineStart: "4px solid var(--c-accent)" }}
      data-testid={refresh ? "attest-refresh" : "attest-box"}>
      <p style={{ margin: 0, fontWeight: 700 }}>{t(refresh ? "views.family.attest.updated" : "views.family.attest.needed", { name: child.display_name })}</p>
      {refresh && <p className="small" style={{ margin: 0 }}>{t("views.family.attest.updatedHint")}</p>}
      <label className="row" style={{ gap: 10, alignItems: "flex-start", flexWrap: "nowrap", fontWeight: 500 }}>
        <input type="checkbox" checked={authority} style={{ width: "auto", marginTop: 3 }} onChange={(e) => setAuthority(e.target.checked)} />
        <span>{t("views.family.attest.authority")}</span>
      </label>
      <label className="row" style={{ gap: 10, alignItems: "flex-start", flexWrap: "nowrap", fontWeight: 500 }}>
        <input type="checkbox" checked={informed} style={{ width: "auto", marginTop: 3 }} onChange={(e) => setInformed(e.target.checked)} />
        <span>{t("views.family.attest.informed")}</span>
      </label>
      <p className="small muted" style={{ margin: 0 }}>
        {t("views.family.attest.readTexts")} {t("views.family.attest.version", {
          version: fmt.date(`${LEGAL_VERSION}T12:00:00`, DAY), childVersion: fmt.date(`${CHILD_NOTICE_VERSION}T12:00:00`, DAY),
        })}
      </p>
      <NoticeToRead profile={child.age_profile} name={child.display_name} />
      {err && <p className="msg error" role="alert">{err}</p>}
      <div><button type="submit" disabled={busy || !(authority && informed)}>{busy ? t("common.busy") : t("views.family.attest.submit")}</button></div>
    </form>
  );
}

/** Notes du serveur sur l'âge : changement de tranche, 15 ans, approche et jour des 18 ans. */
export function NoticesCard({ notices, children, onChanged, onOpen }: {
  notices: ChildNotice[]; children: Child[]; onChanged: () => void;
  /** Ouvre la page indiquée POUR l'enfant de la note. */
  onOpen?: (view: "rules" | "location", childId: string) => void;
}) {
  const { t, fmt } = useI18n();
  const [err, setErr] = useState<string | null>(null);
  if (notices.length === 0) return null;
  const nameOf = (id: string) => children.find((c) => c.id === id)?.display_name ?? t("common.none");
  const str = (v: unknown) => (typeof v === "string" ? v : "");

  type Link = { view: "rules" | "location"; label: string } | null;
  function text(n: ChildNotice): { title: string; hint: string; link: Link } {
    const name = nameOf(n.child_id);
    const rules: Link = { view: "rules", label: t("views.family.notices.seeRules") };
    if (n.kind === "location_review") {
      return {
        title: t("views.family.notices.locationReview", { name }),
        hint: t("views.family.notices.locationReviewHint", { name }),
        // Le « Partage de position » se règle dans la page Localisation (depuis le 27/12/2026).
        link: { view: "location", label: t("views.family.notices.seeLocation") },
      };
    }
    if (n.kind === "profile_changed") {
      const to = str(n.payload.to);
      return {
        title: t("views.family.notices.profileChanged", { name, profile: ageProfileLabel(to) }),
        hint: to === "teen" ? t("views.family.notices.hintTeen") : to === "preteen" ? t("views.family.notices.hintPreteen") : t("views.family.notices.hintYoung"),
        link: to !== "young_child" ? rules : null,
      };
    }
    if (n.kind === "age_15") return { title: t("views.family.notices.age15", { name }), hint: t("views.family.notices.age15Hint"), link: rules };
    if (n.kind === "majority_soon") {
      const date = str(n.payload.date);
      const left = date ? Math.max(1, Math.round((new Date(`${date}T12:00:00`).getTime() - Date.now()) / 864e5)) : Number(n.payload.days_left) || 1;
      return {
        title: t("views.family.notices.majoritySoon", { name, count: left, date: date ? fmt.date(`${date}T12:00:00`, DAY) : "" }),
        hint: t("views.family.notices.majoritySoonHint"), link: null,
      };
    }
    if (n.kind === "settings_reconciled") {
      return { title: t("views.family.notices.settingsReconciled", { name }), hint: t("views.family.notices.settingsReconciledHint", { name }), link: null };
    }
    if (n.kind === "majority_reached") {
      return { title: t("views.family.notices.majorityReached", { name }), hint: t("views.family.notices.majorityReachedHint"), link: null };
    }
    // Type de note inconnu (serveur plus récent que la console) : jamais un texte faux.
    return { title: t("views.family.notices.other", { name }), hint: "", link: null };
  }

  async function dismiss(id: string) {
    const error = await dismissNotice(id);
    setErr(error);
    onChanged();
  }
  return (
    <section className="banner info" aria-labelledby="fam-notices" data-testid="age-notices" style={{ alignItems: "flex-start" }}>
      <span className="banner-ic"><CalendarClock {...ic} /></span>
      <div className="stack" style={{ gap: 12, flex: "1 1 auto", minWidth: 0 }}>
        <strong id="fam-notices">{t("views.family.notices.title")}</strong>
        {notices.map((n) => {
          const x = text(n);
          return (
            <div key={n.id} className="stack" style={{ gap: 6 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{x.title}</p>
              {x.hint && <p style={{ margin: 0 }}>{x.hint}</p>}
              <div className="row" style={{ gap: 8 }}>
                {x.link && onOpen && <button type="button" className="ghost" onClick={() => onOpen(x.link!.view, n.child_id)}>{x.link.label}</button>}
                <button type="button" className="ghost" onClick={() => void dismiss(n.id)}>{t("views.family.notices.dismiss")}</button>
              </div>
            </div>
          );
        })}
        {err && <p className="msg error" role="alert">{err}</p>}
      </div>
    </section>
  );
}
