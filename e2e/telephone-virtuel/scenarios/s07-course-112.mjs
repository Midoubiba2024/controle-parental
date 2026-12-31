import { jusqua, resteAbsent, NonVerifiable } from "../lib/outils.mjs";
import { exiger } from "./commun.mjs";

const estComposeur = (paquet) => /dialer|incallui|telecom|phone/.test(paquet);
const q = (valeur) => `'${String(valeur).replace(/'/g, `'\\''`)}'`;

function scriptDeCourse() {
  return `base="$1"
composeur="$2"
fifo="$base.fifo"
rm -f "$fifo"
mkfifo "$fifo" || exit 1
logcat -T 1 -v time -b main -b system > "$fifo" &
journal_pid=$!
nettoyer() {
  kill "$journal_pid" 2>/dev/null
  rm -f "$fifo"
}
trap 'nettoyer' EXIT
trap 'exit 143' TERM INT
printf 'PRET\n' > "$base.pret"
while IFS= read -r ligne; do
  case "$ligne" in
    *"START u0 {act=android.intent.action.DIAL dat=tel:"*)
      pid="$(pidof "$composeur")"
      if [ -n "$pid" ] && kill -9 $pid; then
        printf 'TUE %s %s\n' "$pid" "$ligne" > "$base.preuve"
      else
        printf 'ECHEC %s\n' "$ligne" > "$base.preuve"
      fi
      exit 0
      ;;
  esac
done < "$fifo"
printf 'ECHEC journal termine sans START\n' > "$base.preuve"
`;
}

async function armer(tel, base, composeur) {
  const script = `${base}.sh`;
  const encoded = Buffer.from(scriptDeCourse(), "utf8").toString("base64");
  const commande = `rm -f ${base}.*; echo ${encoded} | base64 -d > ${q(script)}; chmod 700 ${q(script)}; ${q(script)} ${q(base)} ${q(composeur)} > ${q(`${base}.log`)} 2>&1 < /dev/null &`;
  await tel.shell(`su 0 sh -c ${q(commande)}`, { delai: 10_000 });
  const pret = await jusqua(async () => (await tel.shell(`su 0 cat ${q(`${base}.pret`)} 2>/dev/null`, { tolere: true })).trim() === "PRET" || null,
    { delai: 5_000, pas: 100, quoi: "l'armement de la course du composeur" }).catch(() => null);
  if (!pret) throw new NonVerifiable("L'image n'a pas pu armer sous su 0 l'écoute du START du composeur.");
}

async function nettoyer(tel, base) {
  const motif = scriptMotif(base);
  await tel.shell(`su 0 sh -c ${q(`pkill -f ${motif} 2>/dev/null || true; rm -f ${base}.*`)}`, { tolere: true });
}

function scriptMotif(base) {
  return `[/]${base.slice(1)}.sh`;
}

export async function eprouverCourse112(ctx, id, { preparer, appui, capture }) {
  const { tel } = ctx;
  const base = `/data/local/tmp/lot-x-${id}`;
  let composeur;
  try {
    await tel.shell("am start -a android.intent.action.DIAL");
    composeur = await jusqua(async () => { const p = await tel.premierPlan(); return estComposeur(p) ? p : null; },
      { delai: 15_000, quoi: "le composeur ouvert sans numéro" });
    await tel.accueil();
    await armer(tel, base, composeur);
    await preparer();

    const debut = Date.now();
    await appui();
    const preuve = await jusqua(async () => (await tel.shell(`su 0 cat ${q(`${base}.preuve`)} 2>/dev/null`, { tolere: true })).trim() || null,
      { delai: 5_000, pas: 100, quoi: "le START avec numéro et la mort du composeur" }).catch(() => null);
    if (!preuve) throw new NonVerifiable("Aucun START ACTION_DIAL avec numéro n'a été suivi du tuage root en cinq secondes.");
    const tue = /^TUE ([0-9]+) .*START u0 \{act=android\.intent\.action\.DIAL dat=tel:/.exec(preuve);
    if (!tue) throw new NonVerifiable(`Le composeur n'a pas pu être tué juste après son ouverture : ${preuve.slice(0, 220)}`);
    const pid = tue[1];

    const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
      { delai: 10_000, pas: 200, quoi: "le 112 après la course du composeur" }).catch(() => null);
    exiger(numero, `Après tuage du composeur (PID ${pid}), le 112 n'est pas affiché. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
    const afficheEn = Date.now() - debut;

    const journal = await tel.shell("logcat -d -v time -b main,system", { tolere: true, delai: 30_000 });
    const lignes = journal.split(/\r?\n/);
    const ligneStart = preuve.replace(/^TUE [0-9]+ /, "");
    const indiceStart = lignes.findIndex((ligne) => ligne.includes(ligneStart));
    if (indiceStart < 0) throw new NonVerifiable("La ligne START consignée par le script n'a pas été retrouvée dans logcat.");
    const apresStart = lignes.slice(indiceStart);
    const starts = apresStart.filter((ligne) => /START u0 \{act=android\.intent\.action\.DIAL dat=tel:/.test(ligne));
    exiger(starts.length === 1, `Un appui doit produire exactement un START avec numéro ; ${starts.length} trouvés.`);

    const displayed = apresStart.find((ligne) => /Displayed .*dialer.*MainActivity/.test(ligne));
    if (!displayed) throw new NonVerifiable("Aucune ligne Displayed du composeur ne suit le START dans logcat.");
    const duree = /\+(?:(\d+)s)?(\d+)ms\b/.exec(displayed);
    if (!duree) throw new NonVerifiable(`La ligne Displayed ne contient pas de délai exploitable : ${displayed}`);
    const delaiAndroid = Number(duree[1] || 0) * 1_000 + Number(duree[2]);
    exiger(delaiAndroid < 5_000, `Le composeur a été affiché trop tard : ${delaiAndroid} ms entre START et Displayed.`);

    exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement.");
    const libre = await resteAbsent(async () => (await tel.ecranPause()) || (await tel.fenetrePausePosee()), { duree: 2_000, pas: 200 });
    exiger(libre, "L'écran de pause a recouvert le composeur après sa mort.");

    const paquetEchappe = composeur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const motifsMort = [
      new RegExp(`Process ${paquetEchappe}.*\\b${pid}\\b.*(?:died|dead)`, "i"),
      /Force removing.*dialer.*app died/i,
      new RegExp(`Process ${paquetEchappe} restarted`, "i"),
    ];
    const preuvesMort = apresStart.filter((ligne) => motifsMort.some((motif) => motif.test(ligne)));
    const pidActuel = (await tel.shell(`pidof ${q(composeur)}`, { tolere: true })).trim();
    if (pidActuel && pidActuel.split(/\s+/).every((candidat) => candidat !== pid)) {
      preuvesMort.push(`Nouveau PID ${pidActuel} après tuage du PID ${pid}`);
    }
    if (!preuvesMort.length) throw new NonVerifiable(`Le tuage du PID ${pid} est consigné par le script, mais ni sa mort ni son redémarrage ne sont confirmés après le START.`);
    await tel.capture(capture, `Composeur tué au START : Displayed en ${delaiAndroid} ms, 112 lu après ${afficheEn} ms, un seul START, sans appel ni écran de pause`);
    ctx.journal(`      ${id} — preuve de la course : ${preuve.slice(0, 300)}\n        ${displayed}\n        ${preuvesMort.join("\n        ")}`);
    return `Composeur ${composeur} tué au START (PID ${pid}) : délai logcat START→Displayed ${delaiAndroid} ms, 112 lu à l'écran après ${afficheEn} ms, un seul START, sans appel ni écran de pause ; mort confirmée.`;
  } finally {
    await nettoyer(tel, base);
    if (composeur) await tel.shell(`am force-stop ${composeur}`, { tolere: true });
    await tel.accueil();
  }
}
