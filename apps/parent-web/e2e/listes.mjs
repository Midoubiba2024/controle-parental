#!/usr/bin/env node
// Contraste des listes ouvertes dans l'en-tête, sur les couleurs opaques réellement rendues.
import assert from "node:assert/strict";
import { creerServeur, demarrer } from "./lib/console-simulee.mjs";

function luminance(couleur) {
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(couleur);
  assert.ok(rgb, `Couleur opaque attendue, reçu ${couleur}`);
  const [r, v, b] = rgb.slice(1).map((canal) => {
    const c = canal / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * v + 0.0722 * b;
}

async function verifierListe(page, id, largeur, cas) {
  const liste = page.locator(id);
  const bouton = await liste.evaluate((select) => ({
    hauteur: select.offsetHeight,
    chevron: getComputedStyle(select).backgroundImage,
    icone: getComputedStyle(select, "::picker-icon").display,
  }));
  assert.ok(bouton.hauteur >= 44, `${cas} : hauteur ${bouton.hauteur} < 44`);
  assert.match(bouton.chevron, /linear-gradient/, cas);
  await liste.click();
  const mesure = await liste.evaluate((select) => {
    const choix = select.selectedOptions[0];
    const style = getComputedStyle(choix);
    const rect = choix.getBoundingClientRect();
    return { ouvert: select.matches(":open"), texte: style.color, fond: style.backgroundColor,
      hauteur: rect.height, gauche: rect.left, droite: rect.right };
  });
  await page.keyboard.press("Escape");
  assert.ok(mesure.ouvert, `${cas} : liste fermée`);
  const [min, max] = [mesure.texte, mesure.fond].map(luminance).sort((a, b) => a - b);
  const contraste = (max + 0.05) / (min + 0.05);
  assert.ok(contraste >= 4.5, `${cas} : contraste ${contraste} (${mesure.texte} sur ${mesure.fond})`);
  assert.ok(mesure.hauteur >= 44 && mesure.gauche >= 0 && mesure.droite <= largeur,
    `${cas} : option trop petite ou hors écran ${JSON.stringify(mesure)}`);
  assert.equal(bouton.icone, "none", cas);
  console.log(`  ✓ ${cas} : contraste ${contraste.toFixed(2)}:1`);
}

async function verifierBoutonsEnfants(page, largeur, cas) {
  const boutons = await page.locator('[data-testid="child-bar"] .child-pill').evaluateAll((els) => {
    const toile = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    const pixel = (couleurs) => {
      toile.clearRect(0, 0, 1, 1);
      for (const c of couleurs) { toile.fillStyle = c; toile.fillRect(0, 0, 1, 1); }
      return [...toile.getImageData(0, 0, 1, 1).data];
    };
    const clarte = ([r, v, b]) => {
      const [x, y, z] = [r, v, b].map((n) => n / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    return els.map((b) => {
      const fonds = [];
      for (let p = b; p; p = p.parentElement) fonds.unshift(getComputedStyle(p).backgroundColor);
      const [min, max] = [pixel(["white", ...fonds]), pixel(["white", ...fonds, getComputedStyle(b).color])].map(clarte).sort((a, c) => a - c);
      return { texte: b.textContent.trim(), hauteur: b.getBoundingClientRect().height, contraste: (max + 0.05) / (min + 0.05) };
    });
  });
  assert.ok(boutons.length >= 3, `${cas} : Tous + enfants attendus (${boutons.length})`);
  for (const b of boutons) {
    assert.ok(b.hauteur >= 44, `${cas} (${b.texte}) : hauteur ${b.hauteur} < 44`);
    assert.ok(b.contraste >= 4.5, `${cas} (${b.texte}) : contraste ${b.contraste.toFixed(2)} < 4.5`);
  }
  const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(deborde, 0, `${cas} (${largeur}px) : débordement ${deborde}px`);
  console.log(`  ✓ ${cas} : ${boutons.length} boutons ≥ 44 px, contraste ≥ 4.5:1`);
}

const consoleParent = await demarrer({ nom: "listes", port: 4217 });
try {
  const serveur = creerServeur(({ families, children }) => {
    families.push({ ...families[0], id: "f0a1b2c3-0000-4000-8000-000000000009", name: "DURAND-MARTIN" });
    children.push({ ...children[0], id: "c0a1b2c3-0000-4000-8000-000000000012", display_name: "Hugo" });
  });
  const { page } = await consoleParent.ouvrir(serveur, "overview");
  for (const taille of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(taille);
    for (const palette of ["clarte", "cocon", "jardin"]) {
      for (const theme of ["light", "dark"]) {
        for (const dir of ["ltr", "rtl"]) {
          await page.evaluate(({ palette, theme, dir }) => {
            Object.assign(document.documentElement.dataset, { palette, theme });
            document.documentElement.dir = dir;
          }, { palette, theme, dir });
          await verifierListe(page, "#family-picker", taille.width, `#family-picker ${palette} ${theme} ${taille.width}px ${dir}`);
          await verifierBoutonsEnfants(page, taille.width, `child-bar ${palette} ${theme} ${taille.width}px ${dir}`);
        }
      }
    }
  }
} finally {
  await consoleParent.arreter();
}
