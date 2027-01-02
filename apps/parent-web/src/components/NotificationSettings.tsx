import { useCallback, useEffect, useRef, useState } from "react";
import { BellOff, BellRing, Send, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import {
  ALERT_TYPES, LOCKED_TYPES, loadAlertPreferences, loadCapabilities, saveAlertPreference,
  type AlertCapabilities, type AlertPreference, type AlertType,
} from "../lib/alerts";
import {
  currentSubscription, listSubscribedDevices, onSubscriptionChange, pushSupport, removeSubscribedDevice,
  sendTestNotification, sha256Hex, subscribeThisDevice, subscriptionKey, syncSubscription, unsubscribeThisDevice,
  type SubscribedDevice, type TestResult,
} from "../lib/push";
import { etatNotifications, type Ligne } from "../lib/reglagesEtat";
import { ic } from "./icons";
import { Repli } from "./settings/PartieReglages";
import { useDonnerEtat } from "./settings/parties";

/* =============================================================================
   LOT 14 — Réglages « Alertes et notifications » du parent connecté :
   - abonner / désabonner CET appareil (Web Push), notification d'essai ;
   - liste des appareils abonnés, retrait d'un abonnement ;
   - notification par type d'alerte (le SOS ne se coupe pas) ;
   - e-mail en cas de SOS : proposé seulement si le serveur sait l'envoyer.
   L'interface n'affiche QUE ce que le serveur sait faire (alerts_capabilities).
   LOT 32 — contenu de la partie « Alertes et notifications » (son état est dans
   l'en-tête de la partie) ; les types d'alerte sont repliés, leur compte reste visible.
   ============================================================================= */

type Notice = { tone: "ok" | "error"; text: string } | null;

/** Refus enregistré dans le navigateur : aucun abonnement n'est possible avant qu'il soit levé. */
const refusees = () => "Notification" in window && Notification.permission === "denied";

const TYPES = ALERT_TYPES.filter((type) => type !== "sos_ended");

export function NotificationSettings({ userId, tour, onEtat }: {
  userId: string; tour: number; onEtat: (lignes: Ligne[]) => void;
}) {
  const { t, fmt } = useI18n();
  const support = pushSupport();
  const [caps, setCaps] = useState<AlertCapabilities | null>(null);
  // undefined = lecture en cours ; null = lecture en échec.
  const [devices, setDevices] = useState<SubscribedDevice[] | null | undefined>(undefined);
  const [hereHash, setHereHash] = useState<string | null>(null);
  // Clé du serveur avec laquelle CE navigateur est abonné (rotation VAPID : un
  // abonnement fait avec l'ancienne clé ne reçoit plus rien → « non activé »).
  const [hereKey, setHereKey] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<AlertPreference[]>([]);
  const [prefsLues, setPrefsLues] = useState(false);
  const [busy, setBusy] = useState<"subscribe" | "test" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [prefError, setPrefError] = useState<string | null>(null);

  // Relectures concurrentes (démarrage, action) : seule la plus récente s'affiche.
  const refreshSeq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++refreshSeq.current;
    const [list, sub] = await Promise.all([listSubscribedDevices(), currentSubscription()]);
    const hash = sub ? await sha256Hex(sub.endpoint) : null;
    if (n !== refreshSeq.current) return;
    setDevices(list);
    setHereHash(hash);
    setHereKey(sub ? subscriptionKey(sub) : null);
  }, []);

  // Un choix fait (ou enregistré) pendant une lecture des préférences : elle ne l'a pas vu,
  // on relit, au lieu de faire sauter la case.
  const choixFaits = useRef(0);
  // Choix pas encore confirmés par le serveur : ils passent devant toute lecture. Le numéro dit
  // lequel est le dernier, quand la même case est touchée deux fois de suite.
  const enAttente = useRef(new Map<AlertType, { n: number; choix: AlertPreference }>());
  // Dernier état confirmé par le serveur : c'est lui qui revient si l'enregistrement échoue.
  const confirmees = useRef(new Map<AlertType, AlertPreference>());
  // Un enregistrement à la fois : deux envois croisés pourraient laisser l'ancien choix au serveur.
  const envois = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let active = true;
    void loadCapabilities().then((c) => { if (active) setCaps(c); });
    void (async () => {
      let p: Awaited<ReturnType<typeof loadAlertPreferences>>;
      let avant: number;
      do {
        avant = choixFaits.current;
        p = await loadAlertPreferences(userId);
        if (!active) return;
      } while (avant !== choixFaits.current);
      setPrefError(p.error);
      if (p.error === null) {
        confirmees.current = new Map(p.data.map((x) => [x.alert_type, x]));
        const affichees = new Map(confirmees.current);
        for (const [type, { choix }] of enAttente.current) affichees.set(type, choix);
        setPrefs([...affichees.values()]);
        setPrefsLues(true);
      }
    })();
    void refresh();
    return () => { active = false; };
  }, [userId, refresh, tour]);
  // Abonnement remplacé ou retiré au démarrage (lib/push) : liste relue.
  useEffect(() => onSubscriptionChange(() => { void refresh(); }), [refresh]);

  const here = (caps?.vapid_public_key && hereKey === caps.vapid_public_key)
    ? devices?.find((d) => d.endpoint_hash === hereHash && !d.disabled_at) ?? null
    : null;
  // L'adresse de CET appareil est « expirée » dans la liste : à remplacer, pas à réenregistrer.
  const hereExpired = hereHash !== null && !!devices?.some((d) => d.endpoint_hash === hereHash && !!d.disabled_at);
  // Abonnement fait avec une ancienne clé du serveur : il ne reçoit plus rien non plus.
  const cleChangee = !!caps?.vapid_public_key && hereKey !== null && hereKey !== caps.vapid_public_key
    && !!devices?.some((d) => d.endpoint_hash === hereHash);
  const locked = (type: AlertType) => LOCKED_TYPES.includes(type);
  const pushOn = (type: AlertType) => locked(type) || (prefs.find((p) => p.alert_type === type)?.push_enabled ?? true);
  const failing = (d: SubscribedDevice) => !!d.last_failure_at && (!d.last_success_at || d.last_failure_at > d.last_success_at);
  const sosEmail = prefs.find((p) => p.alert_type === "sos")?.email_enabled ?? false;

  const lignes = etatNotifications({
    support, serveur: caps && !caps.failed ? caps.push_ready : null, lu: !!devices,
    ici: here !== null, enEchec: here !== null && failing(here), expire: hereExpired || cleChangee, refusees: refusees(),
  });
  useDonnerEtat(lignes, onEtat);

  async function enable() {
    if (!caps?.vapid_public_key) return;
    setBusy("subscribe"); setNotice(null);
    const res = await subscribeThisDevice(caps.vapid_public_key, hereExpired ? hereHash : null);
    setBusy(null);
    if (!res.ok) setNotice({ tone: "error", text: t(`views.settings.notifications.${res.reason === "failed" ? "subscribeFailed" : res.reason}`) });
    await refresh();
  }

  async function disable() {
    setNotice(null);
    await unsubscribeThisDevice(userId);
    await refresh();
  }

  async function test() {
    if (!here) return;
    setBusy("test"); setNotice(null);
    const res: TestResult = await sendTestNotification(here.id);
    // Abonnement expiré : une nouvelle adresse est demandée tout de suite (une seule
    // fois), au lieu de renvoyer le parent vers un bouton qui réactiverait l'adresse morte.
    const renewed = res === "gone" && (await syncSubscription(caps?.vapid_public_key ?? null)) === "receiving";
    // Liste relue AVANT de rendre le bouton : sinon un second essai rapide partait vers l'ancienne adresse.
    if (renewed) await refresh();
    setBusy(null);
    const text: Record<TestResult, string> = {
      sent: t("views.settings.notifications.testSent"),
      pending: t("views.settings.notifications.testPending"),
      failed: t("views.settings.notifications.testFailed"),
      gone: t(renewed ? "views.settings.notifications.testRenewed" : "views.settings.notifications.testGone"),
      not_configured: t("views.settings.notifications.serverNotReady"),
      rate_limited: t("errors.rateLimited"),
    };
    setNotice({ tone: res === "sent" || renewed ? "ok" : "error", text: text[res] });
    if (!renewed) await refresh();
  }

  async function setPref(type: AlertType, patch: { push_enabled?: boolean; email_enabled?: boolean }) {
    const defaut: AlertPreference = { alert_type: type, push_enabled: true, email_enabled: false };
    const next = { ...(prefs.find((p) => p.alert_type === type) ?? defaut), ...patch };
    const afficher = (choix: AlertPreference) => setPrefs((cur) => [...cur.filter((p) => p.alert_type !== type), choix]);
    const n = ++choixFaits.current;
    enAttente.current.set(type, { n, choix: next });
    afficher(next);   // retour immédiat
    const envoi = envois.current.then(() =>
      saveAlertPreference(userId, type, { push_enabled: next.push_enabled, email_enabled: next.email_enabled }));
    envois.current = envoi.catch(() => undefined);
    const { error } = await envoi;
    choixFaits.current += 1;
    if (!error) confirmees.current.set(type, next);
    // Case touchée de nouveau entre-temps : c'est l'enregistrement suivant qui conclura.
    if (enAttente.current.get(type)?.n !== n) return;
    enAttente.current.delete(type);
    setPrefError(error ? t("views.settings.notifications.saveFailed") : null);
    if (error) afficher(confirmees.current.get(type) ?? defaut);
  }

  return (
    <>
      {/* --- Cet appareil ---------------------------------------------------- */}
      <div className="settings-group">
        <h3 className="settings-h3">{t("views.settings.notifications.deviceTitle")}</h3>
        {caps === null ? (
          <p className="settings-hint">{t("common.busy")}</p>
        ) : support === "ios-needs-install" ? (
          <div className="note" style={{ display: "block" }}>
            <strong>{t("views.settings.notifications.iosInstallTitle")}</strong>
            <p style={{ whiteSpace: "pre-line", margin: "6px 0 0" }}>{t("views.settings.notifications.iosInstall")}</p>
          </div>
        ) : support === "lockdown_suspected" ? (
          <div className="note" style={{ display: "block" }} data-testid="push-lockdown">
            <strong>{t("views.settings.notifications.lockdownTitle")}</strong>
            <p style={{ whiteSpace: "pre-line", margin: "6px 0 0" }}>{t("views.settings.notifications.lockdown")}</p>
          </div>
        ) : support === "unsupported" ? (
          <p className="note">{t("views.settings.notifications.unsupported")}</p>
        ) : caps.failed ? (
          <p className="note">{t("views.settings.notifications.capsUnread")}</p>
        ) : !caps.push_ready ? (
          <p className="note">{t("views.settings.notifications.serverNotReady")}</p>
        ) : (
          <>
            {here ? (
              <>
                <p className="msg ok" style={{ marginBottom: 12 }}>{t("views.settings.notifications.enabledHere")}</p>
                <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                  <button type="button" disabled={busy !== null} onClick={() => { void test(); }}>
                    <Send {...ic} size={18} />
                    {busy === "test" ? t("views.settings.notifications.testSending") : t("views.settings.notifications.test")}
                  </button>
                  <button type="button" className="ghost" disabled={busy !== null} onClick={() => { void disable(); }}>
                    <BellOff {...ic} size={18} />{t("views.settings.notifications.disable")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="settings-hint" style={{ marginTop: 0 }}>{t("views.settings.notifications.explain")}</p>
                <button type="button" disabled={busy !== null} onClick={() => { void enable(); }}>
                  <BellRing {...ic} size={18} />
                  {busy === "subscribe" ? t("views.settings.notifications.enabling") : t("views.settings.notifications.enable")}
                </button>
              </>
            )}
          </>
        )}
        {notice && <p className={`msg ${notice.tone}`} role="status" style={{ marginTop: 12 }}>{notice.text}</p>}
      </div>

      {/* --- Appareils abonnés ----------------------------------------------- */}
      <div className="settings-group">
        <h3 className="settings-h3">{t("views.settings.notifications.devicesTitle")}</h3>
        {!devices ? (
          <p className="settings-hint" style={{ marginTop: 0 }}>
            {devices === null ? t("views.settings.notifications.devicesUnread") : t("common.busy")}
          </p>
        ) : devices.length === 0 ? (
          <p className="settings-hint" style={{ marginTop: 0 }}>{t("views.settings.notifications.devicesEmpty")}</p>
        ) : (
          <ul className="device-list">
            {devices.map((d) => {
              const label = d.label ?? t("views.settings.notifications.unnamedDevice");
              return (
                <li key={d.id}>
                  <div>
                    <strong>{label}</strong>
                    {d.endpoint_hash === hereHash && <span className="badge accent">{t("views.settings.notifications.thisDevice")}</span>}
                    <p className="settings-hint" style={{ margin: "2px 0 0" }}>
                      {d.disabled_at
                        ? t("views.settings.notifications.expired")
                        : <>
                            {t("views.settings.notifications.subscribedOn", { date: fmt.date(d.created_at) })}
                            {" · "}
                            {failing(d)
                              ? t("views.settings.notifications.lastFailed")
                              : d.last_success_at
                                ? t("views.settings.notifications.lastSuccess", { ago: fmtAgo(d.last_success_at) })
                                : t("views.settings.notifications.neverSent")}
                          </>}
                    </p>
                  </div>
                  <button type="button" className="ghost"
                    aria-label={t("views.settings.notifications.removeLabel", { label })}
                    onClick={() => {
                      void (async () => {
                        if (d.endpoint_hash === hereHash) await unsubscribeThisDevice(userId); else await removeSubscribedDevice(d.id);
                        await refresh();
                      })();
                    }}>
                    <Trash2 {...ic} size={18} />{t("views.settings.notifications.remove")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* --- Par type d'alerte ------------------------------------------------ */}
      <div className="settings-group">
        {/* Le compte n'est dit qu'une fois les choix lus. */}
        <Repli data-testid="types-alerte" titre={prefsLues
          ? t("views.settings.notifications.typesCount", { count: TYPES.filter(pushOn).length, total: TYPES.length })
          : t("views.settings.notifications.typesTitle")}>
          <fieldset className="settings-group" aria-label={t("views.settings.notifications.typesTitle")}>
            <p className="settings-hint" style={{ marginTop: 0 }}>{t("views.settings.notifications.typesHint")}</p>
            <ul className="pref-list reglages-colonnes">
              {TYPES.map((type) => (
                <li key={type}>
                  <label className="pref-row">
                    <input type="checkbox" checked={pushOn(type)} disabled={locked(type)}
                      onChange={(e) => { void setPref(type, { push_enabled: e.target.checked }); }} />
                    <span>
                      <span className="pref-name">
                        {t(`enums.alertType.${type}`)}
                        {type === "sos" && <span className="badge">{t("views.settings.notifications.sosLocked")}</span>}
                      </span>
                      <span className="pref-hint">{t(`views.settings.notifications.typeHints.${type}`)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        </Repli>
        {prefError && <p className="msg error" role="status">{prefError}</p>}
      </div>

      {/* --- E-mail du SOS : la rubrique n'existe que si le serveur sait l'envoyer ------ */}
      {caps?.email_available && (
        <div className="settings-group">
          <h3 className="settings-h3">{t("views.settings.notifications.emailTitle")}</h3>
          <label className="pref-row">
            <input type="checkbox" checked={sosEmail}
              onChange={(e) => { void setPref("sos", { push_enabled: true, email_enabled: e.target.checked }); }} />
            <span><span className="pref-name">{t("views.settings.notifications.emailToggle")}</span></span>
          </label>
        </div>
      )}
    </>
  );
}
