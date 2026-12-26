import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Phone, Plus, Send, ShieldCheck, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import { markSaved } from "../lib/pageActions";
import { alertesNumero, dernierEnvoiEnEchec, etatNumero, etatRelais, type Ligne } from "../lib/reglagesEtat";
import {
  addPhone, deletePhone, formatPhone, normalizePhone, phoneChannelReady, RELAY_CHANNELS, relayReady, resendCode,
  sendRelayTest, setFreeCredentials, updatePhone, verifyPhone, type Carrier, type ParentPhone, type RelayChannel, type RelayOverview,
} from "../lib/sosRelay";
import { ic } from "./icons";
import { afficher, avancement, type Champ } from "./settings/choixNumero";
import { Depliant, LigneEtat, Repli } from "./settings/PartieReglages";
import { useDonnerEtat } from "./settings/parties";
import { useRelaisSos, type Avis } from "./settings/useRelaisSos";
import { CallMeBotBlock, CarrierSelect, essaiGratuit, FreeCredentialsFields, FreeHelp, PhoneCarrier, testNotice } from "./SosRelayCarrier";

/* =============================================================================
   LOT 20 — Réglages → « Être prévenu d'un SOS » (parent connecté) :
   - numéros au format international, VÉRIFIÉS par un code reçu dessus avant tout
     SMS / WhatsApp (une faute de frappe enverrait le SOS à un inconnu) ;
   - canaux par numéro (SMS, WhatsApp), « montrer à l'enfant » (bouton « Appeler ») ;
   - message d'essai, état de chaque canal (configuré, actif, dernière livraison,
     échec), plafonds et coût indicatif.
   La notification sur cet appareil (Web Push) est réglée dans la partie du dessus
   (NotificationSettings). L'interface n'affiche que ce que le serveur sait faire.

   LOT 32 — un numéro = une ligne (nom, opérateur, ce qu'il reçoit vraiment, alertes) qui
   se déplie pour ses réglages. Une seule à la fois ; elle s'ouvre d'elle-même quand une
   action du parent est attendue. Un choix se voit tout de suite (settings/useRelaisSos.ts)
   et le message d'une action s'affiche sous le numéro touché ; un service PAYANT qui n'est
   pas prêt n'est pas montré ; les explications sont repliées à la fin.
   ============================================================================= */

type Notice = { tone: "ok" | "error"; text: string } | null;

// Codes d'erreur des RPC du relais (0071) ; tout autre code : « Échec, réessayez ».
const ERRORS = [
  "failed", "invalid_phone", "invalid_label", "too_many", "duplicate", "not_configured", "rate_limited",
  "already_verified", "not_found", "expired", "too_many_attempts", "wrong_code", "not_verified", "forbidden",
  "country_not_allowed", "terms_required", "invalid_carrier",
] as const;
type ErrorCode = (typeof ERRORS)[number];
const errorCode = (code: string | undefined): ErrorCode =>
  (ERRORS as readonly string[]).includes(code ?? "") ? (code as ErrorCode) : "failed";

const MAX_NUMEROS = 3;

export function SosRelaySettings({ tour, onEtat }: { tour: number; onEtat: (lignes: Ligne[]) => void }) {
  const { t } = useI18n();
  const { o, loadError, avis, setAvis, calque, choisir, refresh } = useRelaisSos(tour);
  const [newPhone, setNewPhone] = useState("");
  const [newLabel, setNewLabel] = useState("");
  // LOT 26 — opérateur du nouveau numéro ; Free : identifiants (clé en écriture seule).
  const [newCarrier, setNewCarrier] = useState<Carrier>("other");
  const [newFreeUser, setNewFreeUser] = useState("");
  const [newFreeKey, setNewFreeKey] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [deplie, setDeplie] = useState<string | null>(null);
  // Formulaire d'ajout : tant que le parent n'a rien choisi, ouvert s'il n'y a aucun numéro.
  const [ajout, setAjout] = useState<boolean | null>(null);

  // Relecture en échec : ce qui est à l'écran n'est peut-être plus vrai, l'état le dit.
  const lu = loadError === null;
  useDonnerEtat(etatRelais(lu ? o : null), onEtat);

  const phones = o?.phones ?? [];
  // Action attendue sur un numéro : il se déplie, UNE fois par motif. Refermé par le parent,
  // il le reste ; et il ne referme jamais celui que le parent est en train de régler.
  const motifs = o && lu ? phones.flatMap((p) => alertesNumero(o, p).map((a) => `${p.id}/${a}`)).join(" ") : null;
  const motifsVus = useRef<string[]>([]);
  useLayoutEffect(() => {
    if (motifs === null) return;
    const presents = motifs.split(" ").filter(Boolean);
    const nouveau = presents.find((m) => !motifsVus.current.includes(m));
    motifsVus.current = presents;
    if (nouveau) setDeplie((d) => (phones.some((p) => p.id === d) ? d : nouveau.split("/")[0]));   // un numéro retiré ne compte plus
  }, [motifs]);

  const codeNotice = (res: { error?: string; channel?: RelayChannel; code_sent?: boolean }): Notice =>
    res.code_sent
      ? { tone: "ok", text: t("views.settings.sosRelay.codeSent", { channel: t(`views.settings.sosRelay.channel.${res.channel ?? "sms"}`) }) }
      : { tone: "error", text: t(`views.settings.sosRelay.errors.${errorCode(res.error)}`) };

  /** Numéro Free ajouté : identifiants d'abord (s'ils sont saisis), puis le code, gratuit, par Free. */
  async function finishFree(id: string): Promise<Notice> {
    const user = newFreeUser.trim();
    const key = newFreeKey.trim();
    setNewFreeKey(""); setNewFreeUser("");
    if (!user || !key) return { tone: "ok", text: t("views.settings.sosRelay.free.addedWithoutKey") };
    const s = await setFreeCredentials(id, user, key);
    if (s.error !== null || !s.data.ok) {
      return { tone: "error", text: s.error ?? t(`views.settings.sosRelay.free.errors.${s.data?.error === "invalid_free_user" || s.data?.error === "invalid_free_key" ? s.data.error : "failed"}`) };
    }
    const c = await resendCode(id);
    if (c.error !== null) return { tone: "error", text: c.error };
    if (c.data.code_sent) return { tone: "ok", text: t("views.settings.sosRelay.free.savedCodeSent") };
    return c.data.error === "not_configured" ? { tone: "ok", text: t("views.settings.sosRelay.free.savedNotYet") } : codeNotice(c.data);
  }

  async function add() {
    const phone = normalizePhone(newPhone);
    if (!phone) { setAvis({ tone: "error", text: t("views.settings.sosRelay.invalidPhone") }); return; }
    if (!newLabel.trim()) { setAvis({ tone: "error", text: t("views.settings.sosRelay.errors.invalid_label") }); return; }
    setBusy("add"); setAvis(null);
    const r = await addPhone(phone, newLabel.trim(), newCarrier);
    if (r.error !== null) { setBusy(null); setAvis({ tone: "error", text: r.error }); return; }
    const id = r.data.id;
    if (id) { setNewPhone(""); setNewLabel(""); setNewCarrier("other"); }
    const notice = id && r.data.code_deferred ? await finishFree(id)
      : id && r.data.error === "not_configured" ? { tone: "ok" as const, text: t("views.settings.sosRelay.addedNotVerifiable") }
      : codeNotice(r.data);
    // Relire AVANT d'afficher le message : il se place dans la carte du nouveau numéro.
    await refresh();
    setBusy(null);
    if (id) { setAjout(null); setDeplie(id); }   // la suite (code à saisir) est sur ce numéro
    setAvis(notice && { ...notice, ...(id ? { numero: id } : {}) });
  }

  const peutAjouter = phones.length < MAX_NUMEROS;
  const avisDuNumero = avis?.numero !== undefined && phones.some((p) => p.id === avis.numero);

  return (
    <div data-testid="sos-relay-settings" aria-busy={o === null && lu}>
      {loadError && <p className="msg error" role="status">{loadError}</p>}
      {o?.terms_ok === false && (
        <p className="note warn" role="status" data-testid="relay-terms-required">{t("views.settings.sosRelay.termsRequired")}</p>
      )}

      {/* --- Mes numéros ------------------------------------------------------------- */}
      <div className="settings-group">
        <h3 className="settings-h3">{t("views.settings.sosRelay.phonesTitle")}</h3>
        {o && phones.length === 0 && <p className="settings-hint" style={{ marginTop: 0 }}>{t("views.settings.sosRelay.phonesEmpty")}</p>}
        {o && phones.length > 0 && (
          <ul className="relay-phones">
            {phones.map((p) => (
              <PhoneCard key={p.id} serveur={p} p={afficher(p, calque)} o={o} lu={lu} busy={busy} setBusy={setBusy} refresh={refresh}
                deplie={deplie === p.id} onDeplie={(ouvert) => setDeplie((d) => (ouvert ? p.id : d === p.id ? null : d))}
                codeNotice={codeNotice} avis={avis?.numero === p.id ? avis : null}
                setNotice={(n) => setAvis(n && { ...n, numero: p.id })}
                enCours={(champ) => avancement(calque, p.id, champ) !== "a-jour"} choisir={(...choix) => choisir(p, ...choix)} />
            ))}
          </ul>
        )}
        {peutAjouter && (
          <Depliant className="relay-new" data-testid="relay-new" ouvert={ajout ?? (o !== null && phones.length === 0)} onOuvert={setAjout}
            tete={<strong className="relay-new-titre"><Plus {...ic} size={18} /> {t("views.settings.sosRelay.addTitle")}</strong>}>
            <div className="row relay-new-fields">
              <label className="fld">
                {t("views.settings.sosRelay.phoneLabel")}
                <input type="tel" inputMode="tel" autoComplete="tel" value={newPhone} data-testid="relay-new-phone"
                  onChange={(e) => setNewPhone(e.target.value)} placeholder={t("views.settings.sosRelay.phonePlaceholder")} />
              </label>
              <label className="fld">
                {t("views.settings.sosRelay.nameLabel")}
                <input type="text" maxLength={30} value={newLabel} data-testid="relay-new-label"
                  onChange={(e) => setNewLabel(e.target.value)} placeholder={t("views.settings.sosRelay.namePlaceholder")} />
              </label>
              <CarrierSelect value={newCarrier} onChange={setNewCarrier} disabled={busy !== null} testId="relay-new-carrier" />
              <button type="button" disabled={busy !== null} onClick={() => { void add(); }} data-testid="relay-add">
                <Plus {...ic} size={18} />{t("views.settings.sosRelay.add")}
              </button>
            </div>
            {newCarrier === "free" && (
              <div className="free-block" data-testid="relay-new-free">
                <h4 className="settings-h4">{t("views.settings.sosRelay.free.title")}</h4>
                <p className="pref-hint">{t("views.settings.sosRelay.free.intro")}</p>
                <FreeHelp />
                <FreeCredentialsFields user={newFreeUser} setUser={setNewFreeUser} secret={newFreeKey} setSecret={setNewFreeKey} idPrefix="relay-new" />
                <p className="pref-hint">{t("views.settings.sosRelay.free.writeOnly")}</p>
              </div>
            )}
            {newCarrier !== "free" && newCarrier !== "other" && (
              <p className="pref-hint" data-testid="relay-new-carrier-hint">
                {t("views.settings.sosRelay.carrier.noFreeGateway", { carrier: t(`views.settings.sosRelay.carrier.names.${newCarrier}`) })}{" "}
                {o?.sms_ready ? t("views.settings.sosRelay.carrier.paidReady") : t("views.settings.sosRelay.carrier.paidNotReady")}
              </p>
            )}
          </Depliant>
        )}
        {avis && !avisDuNumero && <RelayNotice avis={avis} />}
      </div>

      {/* --- Comment ça marche : moyens disponibles, plafonds, contenu des messages ---- */}
      <Repli titre={t("views.settings.howTitle")}>
        <p className="card-sub">{t("views.settings.sosRelay.sub")}</p>
        <h3 className="settings-h3">{t("views.settings.sosRelay.channelsTitle")}</h3>
        <ul className="pref-list reglages-colonnes">
          <li><span className="pref-name">{t("views.settings.sosRelay.channel.push")}</span>{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.pushHint")}</span></li>
          {/* LOT 26 : SMS gratuits Free (libre-service, aucun réglage serveur) et WhatsApp par
              CallMeBot ; les services payants (prestataire) seulement s'ils sont prêts. */}
          <li data-testid="relay-channel-free">
            <span className="pref-name">{t("views.settings.sosRelay.channel.smsFree")}</span>{" "}
            {o && <DispoGratuit ok={o.free_available} />}{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.smsFreeHint")}</span>
          </li>
          <li data-testid="relay-channel-callmebot">
            <span className="pref-name">{t("views.settings.sosRelay.channel.whatsappFree")}</span>{" "}
            {o && <DispoGratuit ok={o.callmebot_available} />}{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.whatsappFreeHint")}</span>
          </li>
          {RELAY_CHANNELS.filter((ch) => relayReady(o, ch)).map((ch) => (
            <li key={ch} data-testid={`relay-channel-${ch}`}>
              <span className="pref-name">{t(`views.settings.sosRelay.channel.${ch === "sms" ? "smsPaid" : "whatsappPaid"}`)}</span>{" "}
              <span className="badge good">{t("views.settings.sosRelay.configured")}</span>
            </li>
          ))}
          <li><span className="pref-name">{t("views.settings.sosRelay.channel.call")}</span>{" "}
            <span className="pref-hint">{t("views.settings.sosRelay.callHint")}</span></li>
        </ul>
        {o && <RelayLimits o={o} />}
        <p className="settings-hint">{t("views.settings.sosRelay.contentHint")}</p>
      </Repli>
    </div>
  );
}

/** « Disponible » ou « Non configuré » ; rien tant que l'état n'est pas lu : la ligne d'état le dit. */
function DispoGratuit({ ok }: { ok?: boolean }) {
  const { t } = useI18n();
  return <span className={`badge ${ok ? "good" : "warn"}`}>{t(`views.settings.sosRelay.${ok ? "available" : "notConfigured"}`)}</span>;
}

/**
 * Plafonds et total gratuit (toujours) ; coût indicatif d'un canal PAYANT seulement s'il
 * est prêt, et total payant du mois seulement s'il est prêt ou s'il a servi ce mois-ci.
 */
function RelayLimits({ o }: { o: RelayOverview }) {
  const { t, fmt } = useI18n();
  const euros = (cents: number) => fmt.number(cents / 100, { style: "currency", currency: "EUR" });
  const cout = { sms: euros(o.sms_cost_cents), whatsapp: euros(o.whatsapp_cost_cents) };
  const pret = { sms: relayReady(o, "sms"), whatsapp: relayReady(o, "whatsapp") };
  const mois = { sms: pret.sms || o.month_sms > 0, whatsapp: pret.whatsapp || o.month_whatsapp > 0 };
  const total = euros(o.month_sms * o.sms_cost_cents + o.month_whatsapp * o.whatsapp_cost_cents);
  const gratuits = o.month_sms_free ?? 0;
  const phrases = [
    t("views.settings.sosRelay.caps", { episode: o.episode_cap, daily: o.daily_cap }),
    pret.sms && pret.whatsapp ? t("views.settings.sosRelay.cost", cout)
      : pret.sms ? t("views.settings.sosRelay.costSms", { sms: cout.sms })
      : pret.whatsapp ? t("views.settings.sosRelay.costWhatsapp", { whatsapp: cout.whatsapp }) : null,
    mois.sms && mois.whatsapp ? t("views.settings.sosRelay.month", { sms: o.month_sms, whatsapp: o.month_whatsapp, total })
      : mois.sms ? t("views.settings.sosRelay.monthSms", { count: o.month_sms, total })
      : mois.whatsapp ? t("views.settings.sosRelay.monthWhatsapp", { count: o.month_whatsapp, total }) : null,
    gratuits > 0
      ? t(`views.settings.sosRelay.${mois.sms || mois.whatsapp ? "monthFree" : "monthFreeOnly"}`, { count: gratuits })
      : null,
  ];
  return <p className="settings-hint" data-testid="relay-limits">{phrases.filter(Boolean).join(" ")}</p>;
}

/** Le message d'une action (un seul dans la page). S'il est hors de l'écran, il y vient. */
function RelayNotice({ avis }: { avis: Avis }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); }, [avis]);
  return <p ref={ref} className={`msg relay-notice ${avis.tone}`} role="status" data-testid="relay-notice">{avis.text}</p>;
}

/** `p` = ce qui s'affiche (choix en cours compris) ; `serveur` = ce que le serveur a dit. */
function PhoneCard({ p, serveur, o, lu, deplie, onDeplie, busy, setBusy, avis, setNotice, refresh, codeNotice, enCours, choisir }: {
  p: ParentPhone; serveur: ParentPhone; o: RelayOverview; lu: boolean; busy: string | null;
  deplie: boolean; onDeplie: (ouvert: boolean) => void;
  setBusy: (b: string | null) => void; avis: Avis | null; setNotice: (n: Notice) => void; refresh: () => Promise<void>;
  codeNotice: (r: { error?: string; channel?: RelayChannel; code_sent?: boolean }) => Notice;
  enCours: (champ: Champ) => boolean;
  choisir: (champ: Champ, valeur: boolean | string, envoyer: () => Promise<string | null>) => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  // Vide tant que rien n'est tapé : le champ suit alors le nom du serveur.
  const [saisi, setSaisi] = useState<string | null>(null);
  const nom = saisi ?? p.label;
  const champNom = useRef<HTMLInputElement>(null);
  const etat = lu ? etatNumero(o, serveur) : { code: "unread" as const, ton: "inconnu" as const };
  // Ce qui attend une action ; « à vérifier » est déjà dit par la pastille.
  const alertes = lu ? alertesNumero(o, serveur).filter((a) => a !== "phones_unverified") : [];

  async function verify() {
    setBusy(`verify-${p.id}`); setNotice(null);
    const r = await verifyPhone(p.id, code.trim());
    setBusy(null);
    if (r.error !== null) { setNotice({ tone: "error", text: r.error }); return; }
    setNotice(r.data.verified
      ? { tone: "ok", text: t("views.settings.sosRelay.verified") }
      : { tone: "error", text: t(`views.settings.sosRelay.errors.${errorCode(r.data.error)}`) });
    setCode("");
    await refresh();
  }
  async function resend() {
    const r = await resendCode(p.id);
    setNotice(r.error !== null ? { tone: "error", text: r.error } : codeNotice(r.data));
    await refresh();
  }
  async function test(ch: RelayChannel) {
    setBusy(`test-${p.id}-${ch}`); setNotice(null);
    const r = await sendRelayTest(p.id, ch);
    setBusy(null);
    setNotice(testNotice(t, r.result, t(`views.settings.sosRelay.channel.${ch}`)));
    await refresh();
  }
  /** Nom vu par l'enfant, modifiable à tout moment (demande du parent, 25/12/2026). */
  async function rename() {
    const voulu = nom.trim();
    setBusy(`name-${p.id}`); setNotice(null);
    const r = await updatePhone(p.id, { label: voulu });
    setBusy(null);
    if (r.error !== null || r.data.error) {
      setNotice({ tone: "error", text: t("views.settings.sosRelay.saveFailed") });
      return;
    }
    if (champNom.current) markSaved(champNom.current, champNom.current.value);
    setSaisi(null);
    setNotice({ tone: "ok", text: t("views.settings.sosRelay.renamed", { label: voulu }) });
    await refresh();
  }
  async function remove() {
    const r = await deletePhone(p.id);
    if (r.error !== null) setNotice({ tone: "error", text: r.error });
    await refresh();
  }
  /** Case cochée ou décochée : visible tout de suite, puis enregistrée. */
  function toggle(champ: Exclude<Champ, "carrier">, valeur: boolean) {
    const patch = { sms_enabled: { sms: valeur }, whatsapp_enabled: { whatsapp: valeur }, show_to_child: { show_to_child: valeur } }[champ];
    choisir(champ, valeur, async () => {
      const r = await updatePhone(p.id, patch);
      if (r.error === null && !r.data.error) return null;
      // Textes en vigueur non acceptés : le dire précisément (sinon « échec »).
      return r.error === null && r.data.error === "terms_required"
        ? t("views.settings.sosRelay.errors.terms_required") : t("views.settings.sosRelay.saveFailed");
    });
  }

  const champDe = (ch: RelayChannel) => (ch === "sms" ? "sms_enabled" : "whatsapp_enabled");
  /** Ce qui se passe vraiment sur ce canal, d'après le serveur ; un choix en route n'est pas encore un fait. */
  function phrase(ch: RelayChannel): string {
    const s = serveur.channels?.[ch];
    if (!lu) return t("views.settings.sosRelay.unread");
    if (enCours(champDe(ch))) return t("views.settings.sosRelay.saving");
    if (!phoneChannelReady(o, serveur, ch)) return t("views.settings.sosRelay.notConfigured");
    if (!serveur.verified) return t("views.settings.sosRelay.needsVerification");
    if (!serveur[champDe(ch)]) return t("views.settings.sosRelay.off");
    if (s?.last_failed_at && dernierEnvoiEnEchec(serveur, ch)) {
      return t("views.settings.sosRelay.lastFailed", { ago: fmtAgo(s.last_failed_at), error: s.last_error ?? "" });
    }
    return s?.last_sent_at ? t("views.settings.sosRelay.lastSent", { ago: fmtAgo(s.last_sent_at) }) : t("views.settings.sosRelay.active");
  }

  const tete = (
    <span className="relay-phone-tete">
      <span className="relay-phone-line">
        <strong className="relay-phone-name"><Phone {...ic} size={16} /> {p.label}</strong>
        {p.carrier && p.carrier !== "other" && <span className="muted">{t(`views.settings.sosRelay.carrier.names.${p.carrier}`)}</span>}
      </span>
      {/* Le numéro n'est JAMAIS coupé (seule la pastille passe à la ligne) ; isolé et de
          gauche à droite en RTL. */}
      <span className="relay-phone-line">
        <bdi dir="ltr" className="relay-phone-number muted" data-testid="relay-phone-number">{formatPhone(p.phone)}</bdi>
        {p.verified
          ? <span className="badge good"><ShieldCheck {...ic} size={14} /> {t("views.settings.sosRelay.verifiedBadge")}</span>
          : <span className="badge warn">{t("views.settings.sosRelay.unverifiedBadge")}</span>}
      </span>
      {etat.code !== "unverified" && etat.code !== "failed" && (
        <span className={`relay-phone-state ton-${etat.ton}`} data-testid="relay-phone-state">{t(`views.settings.sosRelay.numero.${etat.code}`)}</span>
      )}
      {alertes.map((a) => (
        <LigneEtat key={a} ton="alerte" testid={`numero-${a}`}>{t(`views.settings.sosRelay.numero.alertes.${a}`)}</LigneEtat>
      ))}
    </span>
  );

  return (
    <li data-testid="relay-phone" className="relay-phone">
      <Depliant ouvert={deplie} onOuvert={onDeplie} tete={tete}>
        <div className="relay-phone-corps">
          <div>
            {!p.verified && (
              <div className="row relay-phone-code">
                <label className="fld">
                  {t("views.settings.sosRelay.codeLabel")}
                  {/* Code à usage unique : proposé par le téléphone, jamais traduit ni gardé en brouillon. */}
                  <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="one-time-code" translate="no"
                    value={code} data-testid="relay-code" onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
                </label>
                <button type="button" disabled={busy !== null || code.length !== 6} onClick={() => { void verify(); }} data-testid="relay-verify">
                  {t("views.settings.sosRelay.verify")}
                </button>
                <button type="button" className="ghost" disabled={busy !== null} onClick={() => { void resend(); }}>
                  {t("views.settings.sosRelay.resend")}
                </button>
              </div>
            )}
            <form className="row relay-phone-nom" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
              <label className="fld">
                {t("views.settings.sosRelay.nameLabel")}
                <input type="text" ref={champNom} maxLength={30} value={nom} data-testid="relay-name" autoComplete="off"
                  onChange={(e) => setSaisi(e.target.value)} />
              </label>
              <button type="submit" className="ghost" data-testid="relay-rename"
                disabled={busy !== null || !nom.trim() || nom.trim() === p.label}>
                {busy === `name-${p.id}` ? t("views.settings.sosRelay.saving") : t("views.settings.sosRelay.rename")}
              </button>
            </form>
            <PhoneCarrier p={p} o={o} busy={busy} setBusy={setBusy} setNotice={setNotice} refresh={refresh}
              enCours={enCours("carrier")} choisir={choisir} />
          </div>

          <ul className="pref-list">
            {RELAY_CHANNELS.map((ch) => (
              <li key={ch}>
                <label className="pref-row">
                  <input type="checkbox" checked={p[champDe(ch)]} data-testid={`relay-toggle-${ch}`}
                    onChange={(e) => toggle(champDe(ch), e.target.checked)} />
                  <span>
                    <span className="pref-name">{t(`views.settings.sosRelay.channel.${ch}`)}</span>
                    <span className="pref-hint">
                      {phrase(ch)}
                      {ch === "sms" && serveur.sms_route === "free" && <>{" "}{t("views.settings.sosRelay.viaFree")}</>}
                      {ch === "whatsapp" && serveur.whatsapp_route === "callmebot" && <>{" "}{t("views.settings.sosRelay.viaCallMeBot")}</>}
                    </span>
                  </span>
                </label>
                {/* Un seul essai par canal : la voie gratuite a le sien, à côté de sa clé. */}
                {p.verified && phoneChannelReady(o, serveur, ch) && !essaiGratuit(serveur, ch) && (
                  <button type="button" className="ghost" disabled={busy !== null} onClick={() => { void test(ch); }}
                    data-testid={`relay-test-${ch}`}>
                    <Send {...ic} size={16} />{busy === `test-${p.id}-${ch}` ? t("views.settings.sosRelay.testSending")
                      : t(`views.settings.sosRelay.${ch === "sms" ? "free" : "callmebot"}.test`)}
                  </button>
                )}
              </li>
            ))}
            <li>
              <CallMeBotBlock p={p} o={o} busy={busy} setBusy={setBusy} setNotice={setNotice} refresh={refresh} />
            </li>
            <li>
              <label className="pref-row">
                <input type="checkbox" checked={p.show_to_child} data-testid="relay-toggle-child"
                  onChange={(e) => toggle("show_to_child", e.target.checked)} />
                <span>
                  <span className="pref-name">{t("views.settings.sosRelay.showToChild")}</span>
                  <span className="pref-hint">{t("views.settings.sosRelay.showToChildHint", { label: p.label })}</span>
                </span>
              </label>
            </li>
          </ul>

          <button type="button" className="link relay-remove" aria-label={t("views.settings.sosRelay.removeLabel", { label: p.label })}
            onClick={() => { void remove(); }}>
            <Trash2 {...ic} size={18} />{t("views.settings.sosRelay.remove")}
          </button>
        </div>
      </Depliant>
      {/* Hors du repli : la réponse à une action se lit même si le numéro est refermé. */}
      {avis && <RelayNotice avis={avis} />}
    </li>
  );
}
