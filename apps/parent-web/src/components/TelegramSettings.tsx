import { useCallback, useEffect, useRef, useState } from "react";
import { BadgeCheck, ExternalLink, KeyRound, Link2, RefreshCw, Send, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import { etatTelegram, type Ligne } from "../lib/reglagesEtat";
import { useReloadHold } from "../lib/reloadHold";
import {
  checkTelegramLink, clearTelegramBot, isTelegramLinkUrl, isTelegramToken, loadTelegramOverview, sendTelegramTest,
  setTelegramToken, startTelegramLink, unlinkTelegram,
  type LinkCheckResult, type TelegramOverview, type TelegramTestResult,
} from "../lib/telegram";
import { ic } from "./icons";
import { MoyenTete } from "./settings/PartieReglages";
import { useDonnerEtat } from "./settings/parties";

/* =============================================================================
   LOT 28 — Réglages → SOS : carte « Telegram » (Bot API officielle, gratuite).
   1. Le bot de la famille : créé par un parent avec @BotFather (étapes guidées pour
      un parent non technique) ; jeton saisi UNE fois, en ÉCRITURE SEULE — la console
      montre seulement « jeton enregistré le … », « Remplacer », « Retirer ».
   2. Mon compte Telegram : lien t.me à usage unique (10 min), « Démarrer » dans
      Telegram, puis « Vérifier » ici ; état lié / non lié ; message d'essai ; « Retirer ».
   Le message ne contient que le prénom, l'heure et le lien vers la console.
   LOT 32 — le lien t.me est affiché UNE seule fois (le serveur n'en garde que
   l'empreinte) : tant qu'il est à l'écran, la console ne se recharge pas toute seule.
   À son expiration il est retiré, sinon la mise à jour attendrait pour toujours.
   ============================================================================= */

type Notice = { tone: "ok" | "error"; text: string } | null;

const TOKEN_ERRORS = ["invalid_token", "terms_required", "rate_limited", "forbidden"] as const;
const LINK_ERRORS = ["bot_not_ready", "not_configured", "terms_required", "forbidden"] as const;
const pick = <T extends string>(list: readonly T[], code: string | undefined): T | "failed" =>
  (list as readonly string[]).includes(code ?? "") ? (code as T) : "failed";

/** Durée de vie d'un lien (0087) : borne du calcul fait avec l'horloge de l'appareil. */
const LIEN_MAX_MS = 10 * 60_000;
function finDuLien(expiresAt: string): number {
  const reste = Date.parse(expiresAt) - Date.now();
  // Horloge du téléphone fausse : on compte la durée entière à partir de maintenant.
  return Date.now() + (reste > 0 && reste <= LIEN_MAX_MS ? reste : LIEN_MAX_MS);
}

export function TelegramSettings({ familyId, familyName, ouverte, onEtat }: {
  familyId: string | null; familyName?: string | null; ouverte: boolean; onEtat: (lignes: Ligne[]) => void;
}) {
  const { t, fmt } = useI18n();
  const [o, setO] = useState<TelegramOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [link, setLink] = useState<{ url: string; expires_at: string } | null>(null);
  const polls = useRef(0);

  // Relectures concurrentes (action, lecture du nom du bot) : seule la plus récente s'affiche.
  const refreshSeq = useRef(0);
  const refresh = useCallback(async () => {
    if (!familyId) return;
    const n = ++refreshSeq.current;
    const r = await loadTelegramOverview(familyId);
    if (n !== refreshSeq.current) return;
    if (r.error !== null) { setLoadError(r.error); return; }
    if (r.data.error) { setLoadError(t("views.settings.telegram.forbidden")); return; }
    setLoadError(null);
    setO(r.data);
    if (r.data.link || !r.data.bot) setLink(null);   // compte relié, ou bot retiré ailleurs : le lien ne sert plus
  }, [familyId, t]);
  useEffect(() => { setO(null); setLink(null); setNotice(null); void refresh(); }, [refresh]);

  useReloadHold(link !== null);
  useEffect(() => {
    if (!link) return;
    const fin = finDuLien(link.expires_at);
    // Une vérification par seconde : exacte aussi au retour de Telegram (page mise en pause).
    const id = setInterval(() => {
      if (Date.now() < fin) return;
      setLink(null);
      setNotice({ tone: "error", text: t("views.settings.telegram.check.code_expired") });
    }, 1000);
    return () => clearInterval(id);
  }, [link, t]);

  const lignes = familyId ? etatTelegram(loadError === null ? o : null) : [];
  useDonnerEtat(lignes, onEtat);

  // Nom du bot en cours de lecture (getMe) : relire quelques fois.
  useEffect(() => {
    if (!o?.bot?.checking || polls.current >= 10) return;
    const id = setTimeout(() => { polls.current += 1; void refresh(); }, 2000);
    return () => clearTimeout(id);
  }, [o, refresh]);

  if (!familyId) return null;
  const date = (iso: string) => fmt.date(iso, { day: "numeric", month: "long", year: "numeric" });
  const bot = o?.bot ?? null;
  const botReady = !!bot?.username && !bot.auth_failed_at;
  const termsOk = o?.terms_ok !== false;
  // Tout est réglé : les titres ne se lisent plus comme des étapes à suivre.
  const termine = botReady && !!o?.link;

  async function saveToken() {
    if (!familyId) return;
    setBusy("token"); setNotice(null);
    const r = await setTelegramToken(familyId, token);
    setToken("");
    setBusy(null);
    if (r.error !== null || !r.data.ok) {
      setNotice({ tone: "error", text: r.error ?? t(`views.settings.telegram.errors.${pick(TOKEN_ERRORS, r.data?.error)}`) });
      return;
    }
    setEditing(false); setLink(null); polls.current = 0;
    setNotice({ tone: "ok", text: t(r.data.links_cleared ? "views.settings.telegram.bot.savedOtherBot" : "views.settings.telegram.bot.saved") });
    await refresh();
  }
  async function clearBot() {
    if (!familyId) return;
    setBusy("clear"); setNotice(null);
    const r = await clearTelegramBot(familyId);
    setBusy(null); setConfirmClear(false); setLink(null);
    setNotice(r.error !== null ? { tone: "error", text: r.error } : { tone: "ok", text: t("views.settings.telegram.bot.removed") });
    await refresh();
  }
  async function getLink() {
    if (!familyId) return;
    setBusy("link"); setNotice(null);
    const r = await startTelegramLink(familyId);
    setBusy(null);
    if (r.error !== null) { setNotice({ tone: "error", text: r.error }); return; }
    if (!isTelegramLinkUrl(r.data.url) || !r.data.expires_at) {
      setNotice({ tone: "error", text: t(`views.settings.telegram.errors.${pick(LINK_ERRORS, r.data.error)}`) });
      return;
    }
    setLink({ url: r.data.url, expires_at: r.data.expires_at });
  }
  async function verify() {
    if (!familyId) return;
    setBusy("verify"); setNotice(null);
    const r = await checkTelegramLink(familyId);
    setBusy(null);
    if (r.result === "linked" || r.result === "code_expired") setLink(null);
    setNotice({ tone: r.result === "linked" ? "ok" : "error", text: r.error ?? t(`views.settings.telegram.check.${r.result satisfies LinkCheckResult}`) });
    await refresh();
  }
  async function unlink() {
    if (!familyId) return;
    setBusy("unlink"); setNotice(null);
    const r = await unlinkTelegram(familyId);
    setBusy(null);
    setNotice(r.error !== null ? { tone: "error", text: r.error } : { tone: "ok", text: t("views.settings.telegram.account.removed") });
    await refresh();
  }
  async function test() {
    if (!familyId) return;
    setBusy("test"); setNotice(null);
    const r = await sendTelegramTest(familyId);
    setBusy(null);
    setNotice({ tone: r.result === "sent" || r.result === "pending" ? "ok" : "error",
      text: t(`views.settings.telegram.test.${r.result satisfies TelegramTestResult}`) });
    await refresh();
  }

  const tokenFields = (
    <>
      <details className="free-help" data-testid="tg-help" open={!bot}>
        <summary>{t("views.settings.telegram.bot.helpTitle")}</summary>
        <ol>
          <li>{t("views.settings.telegram.bot.step1")}</li>
          <li>{t("views.settings.telegram.bot.step2")}</li>
          <li>{t("views.settings.telegram.bot.step3")}</li>
          <li>{t("views.settings.telegram.bot.step4")}</li>
          <li>{t("views.settings.telegram.bot.step5")}</li>
          <li>{t("views.settings.telegram.bot.step6")}</li>
        </ol>
        <p className="pref-hint">{t("views.settings.telegram.bot.secretHint")}</p>
      </details>
      <div className="row free-fields">
        <label className="fld">
          {t("views.settings.telegram.bot.tokenLabel")}
          <input type="password" autoComplete="new-password" spellCheck={false} maxLength={90} value={token}
            data-testid="tg-token" placeholder={t("views.settings.telegram.bot.tokenPlaceholder")}
            onChange={(e) => setToken(e.target.value)} />
        </label>
      </div>
      <p className="pref-hint">{t("views.settings.telegram.bot.writeOnly")}</p>
      {token.trim() !== "" && !isTelegramToken(token) && (
        <p className="pref-hint" role="status" data-testid="tg-token-format">{t("views.settings.telegram.errors.invalid_token")}</p>
      )}
      <div className="row free-actions">
        <button type="button" disabled={busy !== null || !termsOk || !isTelegramToken(token)} onClick={() => { void saveToken(); }}
          data-testid="tg-token-save">
          <KeyRound {...ic} size={16} />{t("views.settings.telegram.bot.save")}
        </button>
        {editing && (
          <button type="button" className="ghost" disabled={busy !== null} onClick={() => { setEditing(false); setToken(""); }}>
            {t("views.settings.telegram.cancel")}
          </button>
        )}
      </div>
    </>
  );

  return (
    <section className="reglages-moyen" aria-labelledby="settings-telegram" data-testid="telegram-settings">
      <MoyenTete id="settings-telegram" titre={t("views.settings.telegram.title")} icone={Send} tone="sage"
        lignes={ouverte ? lignes : null}>
        {t("views.settings.telegram.sub")}
        {familyName ? <>{" "}{t("views.settings.telegram.forFamily", { name: familyName })}</> : null}
      </MoyenTete>

      {loadError && <p className="msg error" role="status">{loadError}</p>}
      <p className="note" role="note" data-testid="tg-content">{t("views.settings.telegram.content")}</p>
      {o && !o.available && <p className="pref-hint" role="status">{t("views.settings.telegram.unavailable")}</p>}
      {o && !termsOk && <p className="note warn" role="status" data-testid="tg-terms">{t("views.settings.telegram.termsRequired")}</p>}

      {/* --- 1. Le bot de la famille (rien tant que l'état n'est pas lu) ---------------- */}
      {o && <div className="settings-group">
        <h4 className="settings-h3">{t(termine ? "views.settings.telegram.bot.titleDone" : "views.settings.telegram.bot.title")}</h4>
        {!bot && !o.can_manage && <p className="pref-hint">{t("views.settings.telegram.bot.askManager")}</p>}
        {!bot && o.can_manage && (
          <div className="free-block" data-testid="tg-bot-new">
            <p className="pref-hint">{t("views.settings.telegram.bot.intro")}</p>
            {tokenFields}
          </div>
        )}
        {bot && (
          <div className="free-block" data-testid="tg-bot">
            <p className="pref-hint" data-testid="tg-bot-state">
              <KeyRound {...ic} size={14} />{" "}
              {bot.username
                ? t("views.settings.telegram.bot.named", { name: `@${bot.username}`, date: date(bot.stored_at) })
                : t("views.settings.telegram.bot.stored", { date: date(bot.stored_at) })}{" "}
              {bot.auth_failed_at
                ? <span className="badge warn">{t("views.settings.telegram.bot.refusedBadge")}</span>
                : bot.checking || !bot.username
                  ? <span className="badge warn">{t("views.settings.telegram.bot.checking")}</span>
                  : <span className="badge good">{t("views.settings.telegram.bot.confirmed")}</span>}
            </p>
            {bot.auth_failed_at && (
              <p className="pref-hint" role="status" data-testid="tg-bot-refused">
                {t("views.settings.telegram.bot.refused", { date: date(bot.auth_failed_at) })}
              </p>
            )}
            {o.can_manage && !editing && !confirmClear && (
              <div className="row free-actions">
                <button type="button" className="link" disabled={busy !== null} onClick={() => setEditing(true)} data-testid="tg-token-replace">
                  <RefreshCw {...ic} size={16} />{t("views.settings.telegram.bot.replace")}
                </button>
                <button type="button" className="link" disabled={busy !== null} onClick={() => setConfirmClear(true)} data-testid="tg-bot-remove">
                  <Trash2 {...ic} size={16} />{t("views.settings.telegram.bot.remove")}
                </button>
              </div>
            )}
            {confirmClear && (
              <div className="row free-actions" role="group">
                <span className="pref-hint">{t("views.settings.telegram.bot.removeConfirm")}</span>
                <button type="button" disabled={busy !== null} onClick={() => { void clearBot(); }} data-testid="tg-bot-remove-confirm">
                  <Trash2 {...ic} size={16} />{t("views.settings.telegram.bot.remove")}
                </button>
                <button type="button" className="ghost" disabled={busy !== null} onClick={() => setConfirmClear(false)}>{t("views.settings.telegram.cancel")}</button>
              </div>
            )}
            {editing && (
              <>
                <p className="pref-hint">{t("views.settings.telegram.bot.replaceHint")}</p>
                {tokenFields}
              </>
            )}
          </div>
        )}
      </div>}

      {/* --- 2. Mon compte Telegram ---------------------------------------------------- */}
      {bot && (
        <div className="settings-group">
          <h4 className="settings-h3">{t(termine ? "views.settings.telegram.account.titleDone" : "views.settings.telegram.account.title")}</h4>
          {!botReady && <p className="pref-hint">{t("views.settings.telegram.account.waitBot")}</p>}
          {botReady && o?.link && (
            <div className="free-block" data-testid="tg-linked">
              <p className="pref-hint">
                <BadgeCheck {...ic} size={14} /> {t("views.settings.telegram.account.linked", { date: date(o.link.linked_at) })}{" "}
                {o.link.blocked_at
                  ? <span className="badge warn">{t("views.settings.telegram.account.blockedBadge")}</span>
                  : <span className="badge good">{t("views.settings.telegram.account.active")}</span>}
              </p>
              {o.link.blocked_at && (
                <p className="pref-hint" role="status" data-testid="tg-blocked">
                  {t("views.settings.telegram.account.blocked", { date: date(o.link.blocked_at) })}
                </p>
              )}
              <div className="row free-actions">
                <button type="button" className="ghost" disabled={busy !== null || !o.available || !termsOk} onClick={() => { void test(); }} data-testid="tg-test">
                  <Send {...ic} size={16} />{busy === "test" ? t("views.settings.sosRelay.testSending") : t("views.settings.telegram.account.test")}
                </button>
                <button type="button" className="link" disabled={busy !== null} onClick={() => { void unlink(); }} data-testid="tg-unlink">
                  <Trash2 {...ic} size={16} />{t("views.settings.telegram.account.remove")}
                </button>
              </div>
            </div>
          )}
          {botReady && o && !o.link && (
            <div className="free-block" data-testid="tg-link">
              <span className="badge warn" data-testid="tg-not-linked">{t("views.settings.telegram.account.notLinked")}</span>
              <ol className="tg-steps">
                <li>{t("views.settings.telegram.account.step1")}</li>
                <li>{t("views.settings.telegram.account.step2", { name: `@${bot.username}` })}</li>
                <li>{t("views.settings.telegram.account.step3")}</li>
              </ol>
              <div className="row free-actions">
                {link ? (
                  <a className="btn" href={link.url} target="_blank" rel="noopener noreferrer" data-testid="tg-open">
                    <ExternalLink {...ic} size={16} />{t("views.settings.telegram.account.open")}
                  </a>
                ) : (
                  <button type="button" disabled={busy !== null || !o.available || !termsOk} onClick={() => { void getLink(); }} data-testid="tg-get-link">
                    <Link2 {...ic} size={16} />{t("views.settings.telegram.account.getLink")}
                  </button>
                )}
                <button type="button" className="ghost" disabled={busy !== null || (!link && !o.code_expires_at)} onClick={() => { void verify(); }}
                  data-testid="tg-verify">
                  <BadgeCheck {...ic} size={16} />{busy === "verify" ? t("views.settings.telegram.account.verifying") : t("views.settings.telegram.account.verify")}
                </button>
              </div>
              {link && (
                <p className="pref-hint" data-testid="tg-link-expiry">
                  {t("views.settings.telegram.account.linkExpiry", { time: fmt.time(link.expires_at) })}
                </p>
              )}
            </div>
          )}
          {o && o.linked_adults > 0 && (
            <p className="settings-hint" data-testid="tg-linked-adults">
              {t("views.settings.telegram.account.linkedAdults", { count: o.linked_adults })}
              {o.month_sent > 0 && <>{" "}{t("views.settings.telegram.account.monthSent", { count: o.month_sent })}</>}
            </p>
          )}
        </div>
      )}

      {notice && <p className={`msg ${notice.tone}`} role="status" style={{ marginTop: 12 }} data-testid="tg-notice">{notice.text}</p>}
    </section>
  );
}
