import { useEffect, useState } from "react";
import { Bell, Check, Info, Monitor, Moon, Palette as PaletteIcon, Send, ShieldCheck, Siren, Sun } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { SUPPORTED_LOCALES, useI18n } from "../../i18n";
import {
  DEFAULT_PALETTE, loadPaletteFonts, PALETTE_IDS, THEMES, useAppearance, type Palette, type Theme,
} from "../../lib/theme";
import { LanguageSwitcher } from "../LanguageSwitcher";
import { NotificationSettings } from "../NotificationSettings";
import { SosRelaySettings } from "../SosRelaySettings";
import { TelegramSettings } from "../TelegramSettings";
import { ic } from "../icons";
import type { Tone } from "../Ui";
import { APP_BUILD, APP_BUILT_AT, APP_VERSION, shortVersion } from "../../lib/appUpdate";
import { useConsoleVersionLabel } from "../ConsoleVersion";
import { fmtDateTime } from "../../lib/format";
import type { Ligne } from "../../lib/reglagesEtat";
import { AccountSection } from "../settings/AccountSection";
import { garderEnPlace } from "../settings/garderEnPlace";
import { LignesEtat, PartieReglages } from "../settings/PartieReglages";
import { ServerSpace } from "../settings/ServerSpace";
import { usePartieOuverte, useRelecture, type IdPartie } from "../settings/parties";

/* =============================================================================
   LOT 32 — Réglages de la console, en six parties de même niveau, une seule ouverte à
   la fois (contrat C11) :
   - une par moyen d'être prévenu : « Alertes et notifications », « Être prévenu d'un
     SOS » (SMS et WhatsApp), « Telegram » (un bot PAR FAMILLE, LOT 28) ;
   - « Apparence » (« Apparence et langue » dès qu'une 2ᵉ langue est active) ;
   - « Mon compte et sécurité » (LOT 15) ;
   - « À propos » : version de la console, et place utilisée sur le serveur (jauge de la
     base, 0111 ; rien sur un serveur qui n'a pas encore la fonction).
   L'en-tête d'une partie montre l'état de ce qu'elle contient et toute ALERTE : rien
   d'important n'est caché. Son contenu reste monté (il lit le serveur, et une saisie
   en cours n'est pas perdue).

   Apparence (LOT 11) : identité visuelle (Cocon, Clarté, Jardin) et mode (clair,
   sombre, automatique), deux groupes de VRAIS boutons radio (flèches du clavier,
   lecteurs d'écran) ; le choix s'applique immédiatement, est mémorisé localement et
   synchronisé avec le compte (lib/appearanceSync.ts). Les vignettes sont rendues avec
   les VRAIS jetons de chaque palette (.palette-scope[data-palette], cf.
   src/themes/*.css), dans le mode courant.
   ============================================================================= */

const MODE_ICONS: Record<Theme, LucideIcon> = { light: Sun, dark: Moon, system: Monitor };

export function SettingsView({ userId, familyId = null, familyName = null, luLe = null }: {
  userId: string; familyId?: string | null; familyName?: string | null;
  /** Dernière lecture des données de la console (« Actualiser », retour sur l'onglet) : Réglages suit. */
  luLe?: number | null;
}) {
  const { t } = useI18n();
  const consoleVersion = useConsoleVersionLabel();
  const { palette, theme, setPalette, setTheme } = useAppearance();
  const [ouverte, ouvrir] = usePartieOuverte();
  const tour = useRelecture(luLe);
  // État de chaque moyen d'alerte et du compte, calculé par sa carte (lib/reglagesEtat.ts).
  const [notifications, setNotifications] = useState<Ligne[]>([]);
  const [relais, setRelais] = useState<Ligne[]>([]);
  const [telegram, setTelegram] = useState<Ligne[]>([]);
  const [compte, setCompte] = useState<Ligne[]>([]);
  /** Place sur le serveur : une ligne à partir de 70 % de la limite, sinon rien. */
  const [base, setBase] = useState<Ligne[]>([]);

  // Vignettes : la police de TITRE de chaque identité (seule utilisée par « Aa »).
  useEffect(() => { PALETTE_IDS.forEach((p) => { void loadPaletteFonts(p); }); }, []);

  const langues = SUPPORTED_LOCALES.length > 1;
  const partie = (id: IdPartie, titre: string, icone: LucideIcon, tone: Tone) =>
    ({ id, titre, icone, tone, ouverte: ouverte === id, onOuverte: ouvrir });

  /** La vignette touchée ne bouge pas à l'écran, même quand la nouvelle police arrive. */
  function choisirPalette(id: Palette, vignette: HTMLElement | null) {
    if (vignette) garderEnPlace(vignette, () => setPalette(id), () => loadPaletteFonts(id));
    else setPalette(id);
  }

  return (
    <div className="stack settings">
      <PartieReglages {...partie("notifications", t("views.settings.notifications.title"), Bell, "plum")}
        resume={<LignesEtat lignes={notifications} />}>
        <NotificationSettings userId={userId} tour={tour} onEtat={setNotifications} />
      </PartieReglages>

      <PartieReglages {...partie("sos", t("views.settings.sosRelay.title"), Siren, "accent")} resume={<LignesEtat lignes={relais} />}>
        <SosRelaySettings tour={tour} onEtat={setRelais} />
      </PartieReglages>

      {familyId && (
        <PartieReglages {...partie("telegram", t("views.settings.telegram.title"), Send, "sage")} resume={<LignesEtat lignes={telegram} />}>
          <TelegramSettings familyId={familyId} familyName={familyName} tour={tour} onEtat={setTelegram} />
        </PartieReglages>
      )}

      <PartieReglages {...partie("apparence", t(langues ? "views.settings.parties.apparenceLangue" : "views.settings.appearance.title"), PaletteIcon, "plum")}
        resume={<span className="reglages-resume">{t(`views.settings.palettes.${palette}.name`)}{" · "}{t(`views.settings.mode.${theme}`)}</span>}>
        <p className="card-sub">{t("views.settings.appearance.sub")}</p>
        <fieldset className="settings-group">
          <legend>{t("views.settings.palette.legend")}</legend>
          <div className="palette-grid">
            {PALETTE_IDS.map((id) => {
              const checked = palette === id;
              return (
                <label key={id} className={`palette-option${checked ? " on" : ""}`}>
                  <input type="radio" name="palette" value={id} className="visually-hidden"
                    checked={checked} onChange={(e) => choisirPalette(id, e.currentTarget.closest("label"))}
                    aria-labelledby={`palette-name-${id}`} aria-describedby={`palette-desc-${id}`} />
                  <PaletteThumb id={id} sample={t("views.settings.palette.sample")} />
                  <span className="palette-text">
                    <span className="palette-name" id={`palette-name-${id}`}>
                      {t(`views.settings.palettes.${id}.name`)}
                      {id === DEFAULT_PALETTE && <span className="badge">{t("views.settings.palette.default")}</span>}
                    </span>
                    <span className="palette-desc" id={`palette-desc-${id}`}>{t(`views.settings.palettes.${id}.desc`)}</span>
                  </span>
                  {checked && (
                    <span className="palette-check" aria-hidden="true">
                      <Check {...ic} size={16} strokeWidth={2.5} />
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="settings-group">
          <legend>{t("views.settings.mode.legend")}</legend>
          <div className="mode-options">
            {THEMES.map((m) => {
              const Icon = MODE_ICONS[m];
              return (
                <label key={m} className={`mode-option${theme === m ? " on" : ""}`}>
                  <input type="radio" name="mode" value={m} className="visually-hidden"
                    checked={theme === m} onChange={() => setTheme(m)} />
                  <Icon {...ic} size={18} aria-hidden="true" />
                  <span>{t(`views.settings.mode.${m}`)}</span>
                </label>
              );
            })}
          </div>
          <p className="settings-hint">
            {theme === "system" && <>{t("views.settings.mode.systemHint")} </>}
            {t("views.settings.mode.shortcut")}
          </p>
        </fieldset>

        {langues && (
          <div className="settings-group">
            <h3 className="settings-h3">{t("views.settings.language.title")}</h3>
            <p className="card-sub" style={{ marginBottom: 14 }}>{t("views.settings.language.sub")}</p>
            <LanguageSwitcher />
          </div>
        )}
      </PartieReglages>

      {/* LOT 15 — compte et sécurité (double authentification, mot de passe, suppression). */}
      <PartieReglages {...partie("compte", t("views.settings.account.title"), ShieldCheck, "sage")} resume={<LignesEtat lignes={compte} />}>
        <AccountSection tour={tour} onEtat={setCompte} />
      </PartieReglages>

      {/* Ouverte, la version est dans le contenu : pas deux fois à l'écran. Une place qui
          vient à manquer sur le serveur se voit toujours, partie ouverte ou fermée. */}
      <PartieReglages {...partie("a-propos", t("views.settings.parties.aPropos"), Info, "sand")}
        resume={<>
          {ouverte !== "a-propos" && <span className="reglages-resume">{consoleVersion}</span>}
          {base.length > 0 && <LignesEtat lignes={base} />}
        </>}>
        <section aria-labelledby="settings-version">
          <h3 id="settings-version">{t("views.settings.version.title")}</h3>
          <p className="card-sub" style={{ marginBottom: 8 }} data-testid="settings-console-version">
            {APP_BUILD ? consoleVersion
              : APP_VERSION === "dev" ? t("views.settings.version.dev")
              : APP_BUILT_AT ? t("views.settings.version.built", { version: shortVersion(APP_VERSION), date: fmtDateTime(APP_BUILT_AT) })
              : t("views.settings.version.value", { version: shortVersion(APP_VERSION) })}
          </p>
          {APP_BUILD && APP_VERSION !== "dev" && (
            <p className="muted" style={{ marginTop: 0 }}>{t("views.settings.version.commit", { commit: shortVersion(APP_VERSION) })}</p>
          )}
          <p className="msg">{t("views.settings.version.auto")}</p>
        </section>
        {familyId && <ServerSpace key={familyId} familyId={familyId} tour={tour} onEtat={setBase} />}
      </PartieReglages>

      <p className="note settings-note">{t("views.settings.note")}</p>
    </div>
  );
}

/** Mini-console décorative aux couleurs RÉELLES de la palette (mode courant). */
function PaletteThumb({ id, sample }: { id: string; sample: string }) {
  return (
    <span className="palette-thumb palette-scope" data-palette={id} aria-hidden="true">
      <span className="pt-side">
        <span className="pt-logo" />
        <span className="pt-nav on" />
        <span className="pt-nav" />
        <span className="pt-nav" />
      </span>
      <span className="pt-main">
        <span className="pt-aa">{sample}</span>
        <span className="pt-card">
          <span className="pt-line" />
          <span className="pt-line short" />
          <span className="pt-btn" />
        </span>
      </span>
    </span>
  );
}
