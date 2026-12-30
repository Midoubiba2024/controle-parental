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
    const restant = () => Math.max(1, 5_000 - (Date.now() - debut));
    const preuve = await jusqua(async () => (await tel.shell(`su 0 cat ${q(`${base}.preuve`)} 2>/dev/null`, { tolere: true })).trim() || null,
      { delai: restant(), pas: 100, quoi: "le START avec numéro et la mort du composeur" }).catch(() => null);
    if (!preuve) throw new NonVerifiable("Aucun START ACTION_DIAL avec numéro n'a été suivi du tuage root en cinq secondes.");
    const tue = /^TUE ([0-9]+) .*START u0 \{act=android\.intent\.action\.DIAL dat=tel:/.exec(preuve);
    if (!tue) throw new NonVerifiable(`Le composeur n'a pas pu être tué juste après son ouverture : ${preuve.slice(0, 220)}`);
    const pid = tue[1];

    const numero = await jusqua(async () => (await tel.lireEcran()).find((e) => estComposeur(e.paquet) && e.texte.replace(/\D/g, "") === "112"),
      { delai: restant(), pas: 200, quoi: "le 112 après la course du composeur" }).catch(() => null);
    exiger(numero, `Après tuage du composeur (PID ${pid}), le 112 n'est pas affiché en moins de cinq secondes. Textes : ${tel.textesAffiches().slice(0, 12).join(" | ")}`);
    const afficheEn = Date.now() - debut;
    exiger(afficheEn < 5_000, `Le 112 est apparu trop tard (${afficheEn} ms après l'appui).`);
    exiger(!(await tel.appelEnCours()), "Un appel a été lancé automatiquement.");
    const libre = await resteAbsent(async () => (await tel.ecranPause()) || (await tel.fenetrePausePosee()), { duree: 2_000, pas: 200 });
    exiger(libre, "L'écran de pause a recouvert le composeur après sa mort et sa reprise.");
    await tel.capture(capture, "Le composeur a été tué au START : le 112 est revenu en moins de cinq secondes, sans appel ni écran de pause");

    const mort = await tel.shell(
      `logcat -d -v time -b main,system | grep -i -E 'process ${composeur}.*pid ${pid}.*(died|dead)|${pid}.*(died|dead)|Force removing.*app died' | tail -8`,
      { tolere: true, delai: 30_000 },
    );
    if (!mort.trim()) throw new NonVerifiable(`Le tuage du PID ${pid} est consigné par le script, mais Android n'a pas confirmé sa mort dans logcat.`);
    ctx.journal(`      ${id} — preuve de la course : ${preuve.slice(0, 300)}\n        ${mort.trim().replace(/\n/g, "\n        ")}`);
    return `Composeur ${composeur} tué au START (PID ${pid}) : 112 affiché en ${afficheEn} ms, sans appel ni écran de pause ; mort confirmée dans le journal.`;
  } finally {
    await nettoyer(tel, base);
    if (composeur) await tel.shell(`am force-stop ${composeur}`, { tolere: true });
    await tel.accueil();
  }
}
