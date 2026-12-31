import { useRef, useState } from "react";
import { Download, RotateCcw, Upload } from "lucide-react";
import { useI18n } from "../../i18n";
import { useReturnFocus } from "../../lib/focus";
import {
  parseSettingsFile, readSettings, restoreSettings, saveSettingsFile, strictSiteCount, SETTINGS_FILE_MAX, type Settings, type SettingsFile,
} from "../../lib/settingsFile";
import type { Child } from "../../lib/types";
import { ActionError } from "../ActionError";
import { StrictConfirm } from "../StrictWhitelist";
import { ConfirmBox } from "../ConfirmBox";
import { ic } from "../icons";
import { PartieRegles } from "./PartieRegles";

type Action = "save" | "restore" | "undo";

/** Enregistrer les réglages de l'enfant dans un fichier, les remettre, et revenir en arrière. */
export function SettingsFileCard({ child, reload }: { child: Child; reload: () => Promise<string | null> }) {
  const { t, fmt } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [file, setFile] = useState<SettingsFile | null>(null);
  /** Réglages d'avant la dernière remise : gardés tant que la page est ouverte. */
  const [before, setBefore] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const opener = useReturnFocus<HTMLButtonElement>(file !== null);
  const name = child.display_name;
  const [strict, setStrict] = useState<number | null>(null);
  const strictOpener = useReturnFocus<HTMLButtonElement>(strict !== null);

  function confirmStrict(settings: Settings, apply: () => void) {
    const count = strictSiteCount(settings);
    if (count === null) apply();
    else setStrict(count);
  }

  async function run(action: Action, work: () => Promise<string | null>, message: string) {
    if (busy) return;
    setBusy(action); setError(null); setDone(null);
    const failure = await work();
    setBusy(null);
    if (failure) setError(failure); else setDone(message);
  }

  async function choose(chosen: File | undefined) {
    if (input.current) input.current.value = "";   // le même fichier peut être choisi de nouveau
    if (!chosen) return;
    setError(null); setDone(null);
    const read = chosen.size > SETTINGS_FILE_MAX ? null : parseSettingsFile(await chosen.text().catch(() => ""));
    setStrict(null);
    setFile(read);
    if (!read) setError(t("settingsFile.unreadable"));
  }

  const restore = (chosen: SettingsFile) => run("restore", async () => {
    const now = await readSettings(child.id);   // sans copie de l'état actuel, pas de retour possible : on ne change rien
    if (!now.settings) return now.error;
    const failure = await restoreSettings(child.id, chosen.settings);
    if (failure) return failure;
    setBefore(now.settings); setFile(null);
    return reload();
  }, t("settingsFile.restored", { name }));

  const undo = (settings: Settings) => run("undo", async () => {
    const failure = await restoreSettings(child.id, settings);
    if (failure) return failure;
    setBefore(null);
    return reload();
  }, t("settingsFile.undone"));

  return (
    <PartieRegles id="file" groupe={t("views.rules.groups.tools")} titre={t("settingsFile.title")} icone={Download} tone="neutral" resume={t("settingsFile.resume")}>
      <p className="card-sub">{t("settingsFile.sub", { name })}</p>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" aria-busy={busy === "save"} onClick={() => void run("save", () => saveSettingsFile(child), t("settingsFile.saved"))}>
          <Download {...ic} size={18} />{t("settingsFile.save")}
        </button>
        <button type="button" className="ghost" ref={opener} aria-expanded={file !== null} onClick={() => input.current?.click()}>
          <Upload {...ic} size={18} />{t("settingsFile.choose")}
        </button>
        <input ref={input} type="file" accept=".json,application/json" hidden aria-label={t("settingsFile.choose")}
          onChange={(e) => void choose(e.target.files?.[0])} />
      </div>
      {file && (
        <ConfirmBox style={{ marginTop: 12 }}
          question={file.savedAt
            ? t("settingsFile.question", { name, from: file.child || name, date: fmt.date(file.savedAt) })
            : t("settingsFile.questionNoDate", { name, from: file.child || name })}
          actions={<>
            <button type="button" ref={strictOpener} aria-expanded={strict !== null} aria-busy={busy === "restore"}
              onClick={() => confirmStrict(file.settings, () => void restore(file))}>{t("settingsFile.restore")}</button>
            <button type="button" className="ghost" onClick={() => { if (!busy) { setStrict(null); setFile(null); } }}>{t("settingsFile.cancel")}</button>
          </>}>
          <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
            <li>{t("settingsFile.apps", { count: file.counts.apps })}</li>
            <li>{t("settingsFile.schedules", { count: file.counts.schedules })}</li>
            <li>{t("settingsFile.sites", { count: file.counts.sites })}</li>
            <li>{t("settingsFile.places", { count: file.counts.places })}</li>
          </ul>
          <p className="small" style={{ margin: 0 }}>{t("settingsFile.replaces", { name })}</p>
        </ConfirmBox>
      )}
      <ActionError text={error} />
      {done && <p className="msg ok" role="status">{done}</p>}
      {before && !file && (
        <button type="button" className="ghost" ref={strictOpener} aria-expanded={strict !== null} aria-busy={busy === "undo"}
          onClick={() => confirmStrict(before, () => void undo(before))}>
          <RotateCcw {...ic} size={18} />{t("settingsFile.undo")}
        </button>
      )}
      {strict !== null && (
        <StrictConfirm name={name} count={strict} onCancel={() => setStrict(null)} onApply={() => {
          setStrict(null);
          if (file) void restore(file);
          else if (before) void undo(before);
        }} />
      )}
      <p className="muted small" style={{ margin: "10px 0 0" }}>{t("settingsFile.notIncluded")}</p>
    </PartieRegles>
  );
}
