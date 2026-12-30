// LOT 35 — Contrôle d'après publication (scripts/verifier-publication.mjs), lancé comme
// dans le workflow, contre un petit site local : bon cas et mauvais cas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./verifier-publication.mjs", import.meta.url));
const ANCIENNE = "a".repeat(40), NOUVELLE = "b".repeat(40);

const json = (version) => JSON.stringify({ version, build: "313", builtAt: null });
const page = (version) => `<!doctype html><script type="module" crossorigin src="./assets/index-${version[0]}.js"></script><div id="root"></div>`;

/** Lance le contrôle contre un site dont `servir(chemin, n)` rend le corps, un code HTTP, ou rien (muet). */
async function controler(servir, { delai = 1, pause = 0.2, env = {} } = {}) {
  const lectures = [];
  const serveur = createServer((req, res) => {
    const url = new URL(req.url, "http://local");
    lectures.push(req.url);
    const corps = servir(url.pathname.replace("/console/", ""), lectures.length);
    if (corps === undefined) return;
    if (typeof corps === "number") { res.writeHead(corps).end(); return; }
    res.writeHead(200, { "cache-control": "max-age=600", age: "42", "x-cache": "HIT" }).end(corps);
  });
  await new Promise((r) => serveur.listen(0, "127.0.0.1", r));
  const adresse = `http://127.0.0.1:${serveur.address().port}/console`;
  const enfant = spawn(process.execPath, [SCRIPT, adresse, NOUVELLE, String(delai), String(pause)], { windowsHide: true, env: { ...process.env, GITHUB_ACTIONS: "", ...env } });
  let sortie = "";
  enfant.stdout.on("data", (d) => { sortie += d; });
  enfant.stderr.on("data", (d) => { sortie += d; });
  const code = await new Promise((r) => enfant.on("close", r));
  serveur.closeAllConnections();
  await new Promise((r) => serveur.close(r));
  return { code, sortie, lectures };
}
/** Site complet dans une version. */
const site = (version) => (chemin) => (chemin === "version.json" ? json(version) : chemin === "" ? page(version)
  : chemin === `assets/index-${version[0]}.js` ? `const v="${version}"` : 404);

test("bonne version : succès au premier essai, en-têtes de cache notés, adresses uniques", async () => {
  const r = await controler(site(NOUVELLE));
  assert.equal(r.code, 0, r.sortie);
  assert.match(r.sortie, /version\.json : HTTP 200 — cache-control: max-age=600 ; age: 42 ; x-cache: HIT/);
  assert.match(r.sortie, /OK : http.*\/console\/ sert la version b{40}/);
  assert.match(r.lectures[0], /^\/console\/version\.json\?t=\d+-1$/);
});

test("vieux cache qui se vide : recommence, puis réussit", async () => {
  const r = await controler((chemin, n) => site(n < 3 ? ANCIENNE : NOUVELLE)(chemin), { delai: 5 });
  assert.equal(r.code, 0, r.sortie);
  assert.match(r.sortie, /version\.json annonce encore a{40}/);
  assert.match(r.sortie, /Essai 3/);
});

test("ancienne version toujours servie : échec clair au bout du délai", async () => {
  const r = await controler(site(ANCIENNE));
  assert.equal(r.code, 1);
  assert.match(r.sortie, /ÉCHEC : La version b{40} n'est pas en ligne .* après 1 s : version\.json annonce encore a{40}/);
});

test("version.json à jour mais vieille page, ou code d'entrée absent : échec", async () => {
  const vieillePage = await controler((chemin) => (chemin === "version.json" ? json(NOUVELLE) : site(ANCIENNE)(chemin)));
  assert.equal(vieillePage.code, 1);
  assert.match(vieillePage.sortie, /la page appelle encore le code d'une autre version/);
  const sansCode = await controler((chemin) => (chemin.startsWith("assets/") ? 404 : site(NOUVELLE)(chemin)));
  assert.equal(sansCode.code, 1);
  assert.match(sansCode.sortie, /assets\/index-b\.js : HTTP 404/);
});

test("site absent ou illisible : échec, jamais une réussite sur un doute", async () => {
  const absent = await controler(() => 404);
  assert.equal(absent.code, 1);
  assert.match(absent.sortie, /version\.json : HTTP 404/);
  const illisible = await controler((chemin) => (chemin === "version.json" ? "<h1>404</h1>" : page(NOUVELLE)));
  assert.equal(illisible.code, 1);
  assert.match(illisible.sortie, /version\.json est illisible/);
});

test("dans GitHub Actions, l'échec est annoncé en tête de l'exécution", async () => {
  const r = await controler(site(ANCIENNE), { delai: 0, env: { GITHUB_ACTIONS: "true" } });
  assert.equal(r.code, 1);
  assert.match(r.sortie, /^::error title=Publication non vérifiée::La version b{40}/m);
});
