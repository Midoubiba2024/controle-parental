// LOT 15 — Mise en forme PURE des textes légaux (testée par npm run test:logic).
export type LegalBlock = { kind: "p"; text: string } | { kind: "ul"; items: string[] };

/** Découpe un corps de texte : paragraphes séparés par une ligne vide, « • » = puce. */
export function parseLegalBody(body: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  for (const chunk of body.split(/\n\s*\n/)) {
    const lines = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    let list: string[] = [];
    const flush = () => { if (list.length) { blocks.push({ kind: "ul", items: list }); list = []; } };
    for (const line of lines) {
      if (line.startsWith("•")) list.push(line.replace(/^•\s*/, ""));
      else { flush(); blocks.push({ kind: "p", text: line }); }
    }
    flush();
  }
  return blocks;
}
