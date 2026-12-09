import { useState } from "react";
import { Printer, ScrollText } from "lucide-react";
import { useI18n } from "../../i18n";
import { legalSections, legalVersionOf, legalTitle, type LegalDocId } from "../../lib/legal";
import { escapeHtml } from "../../lib/exportHtml";
import { CardHead } from "../Ui";
import { ic } from "../icons";

const DOCS: { id: LegalDocId; tab: "tabPolicy" | "tabChild6" | "tabChild11" }[] = [
  { id: "policy", tab: "tabPolicy" }, { id: "child6", tab: "tabChild6" }, { id: "child11", tab: "tabChild11" },
];

/**
 * Politique de confidentialité et notices destinées à l'enfant (6-10 ans,
 * 11 ans et plus). Les textes vivent dans le catalogue (clé `legal`) et sont
 * versionnés : les accords enregistrés renvoient à LEGAL_VERSION.
 */
/** Texte d'un document (titres de section + paragraphes et listes), lisible tel quel. */
export function LegalText({ doc, headingLevel = 3 }: { doc: LegalDocId; headingLevel?: 3 | 4 }) {
  const H = headingLevel === 3 ? "h3" : "h4";
  return (
    <div className="stack" style={{ gap: 4, marginTop: 10, maxWidth: 760 }}>
      {legalSections(doc).map((s) => (
        <div key={s.title}>
          <H style={{ margin: "12px 0 4px", fontSize: 15 }}>{s.title}</H>
          {s.blocks.map((b, i) => b.kind === "p"
            ? <p key={i} style={{ margin: "4px 0" }}>{b.text}</p>
            : <ul key={i} style={{ margin: "4px 0", paddingInlineStart: 20 }}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>)}
        </div>
      ))}
    </div>
  );
}

export function LegalCard() {
  const { t, fmt, locale } = useI18n();
  const [doc, setDoc] = useState<LegalDocId>("policy");
  const sections = legalSections(doc);
  // Midi local : une date seule (« 2026-12-01 ») serait lue en UTC et pourrait
  // s'afficher la veille selon le fuseau.
  const version = t("views.privacy.legalCard.version", { version: fmt.date(`${legalVersionOf(doc)}T12:00:00`, { day: "numeric", month: "long", year: "numeric" }) });

  function print() {
    const body = sections.map((s) => `<h2>${escapeHtml(s.title)}</h2>${s.blocks.map((b) => b.kind === "p"
      ? `<p>${escapeHtml(b.text)}</p>` : `<ul>${b.items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>`).join("")}`).join("");
    const html = `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><title>${escapeHtml(legalTitle(doc))}</title>`
      + `<style>body{font-family:system-ui,sans-serif;line-height:1.5;margin:24px;max-width:760px}h1{font-size:22px}h2{font-size:16px;margin-top:22px}</style></head>`
      + `<body><h1>${escapeHtml(legalTitle(doc))}</h1><p>${escapeHtml(version)}</p>${body}</body></html>`;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(html); w.document.close(); w.focus(); w.print();
  }

  return (
    <section className="card stack" style={{ gap: 14 }} aria-labelledby="legal-title" data-testid="legal-card">
      <CardHead id="legal-title" icon={ScrollText} title={t("views.privacy.legalCard.title")} sub={t("views.privacy.legalCard.intro")} />
      <div className="row between" style={{ gap: 12, flexWrap: "wrap" }}>
        <label className="row" htmlFor="legal-doc" style={{ gap: 8, fontWeight: 600, fontSize: 13, flex: "1 1 260px", flexWrap: "wrap" }}>
          {t("views.privacy.legalCard.tabsLabel")}
          <select id="legal-doc" value={doc} style={{ flex: "1 1 200px", maxWidth: "100%" }} onChange={(e) => setDoc(e.target.value as LegalDocId)}>
            {DOCS.map((d) => <option key={d.id} value={d.id}>{t(`views.privacy.legalCard.${d.tab}`)}</option>)}
          </select>
        </label>
        <span className="badge sand">{version}</span>
      </div>
      <details open={doc !== "policy"} key={doc}>
        <summary style={{ cursor: "pointer", fontWeight: 700, minHeight: 44, display: "flex", alignItems: "center" }}>{legalTitle(doc)}</summary>
        <LegalText doc={doc} />
      </details>
      <div><button type="button" className="ghost" onClick={print}><Printer {...ic} size={18} />{t("views.privacy.legalCard.print")}</button></div>
    </section>
  );
}
