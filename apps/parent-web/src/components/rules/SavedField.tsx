// LOT 29 — Champ enregistré à la sortie (nombre ou date), et outils des champs de la page.
//
// Le navigateur garde la saisie (champ « non contrôlé »). Le champ suit le serveur en se
// RECRÉANT, seul, quand sa valeur a été enregistrée ou a changé sur le serveur. Jamais
// pendant qu'il a le focus, ni tant qu'il montre un texte que le serveur n'a pas (refusé, ou
// tapé pendant l'enregistrement précédent) : ni la saisie ni le champ touché ensuite ne sautent.
import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type MutableRefObject } from "react";
import { useI18n } from "../../i18n";
import { decideField, settleInput, type FieldRules } from "../../lib/settingsForm";
import type { SettingsWriter, WriteResult } from "./useSettingsWriter";

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>,
  "name" | "type" | "value" | "defaultValue" | "max" | "min" | "onInput" | "onBlur" | "onKeyDown">;

export function SavedField({ w, spot, name, saved, rules, write, onRestored, submit, read, onText, className, ...input }: InputProps & {
  w: SettingsWriter;
  /** Endroit de la carte où s'affiche un échec (« carte:endroit »). */
  spot: string;
  /** Propre à l'enfant ET au réglage : la garde de saisie range les brouillons par nom. */
  name: string;
  /** Valeur enregistrée sur le serveur ("" = aucune). */
  saved: string;
  rules: FieldRules;
  /** Enregistre le texte ("" = plus de valeur). */
  write?: (text: string) => Promise<WriteResult>;
  /** Le parent a remis lui-même la valeur enregistrée : une saisie refusée est abandonnée. */
  onRestored?: () => void;
  /**
   * Champ enregistré par un bouton, et non à la sortie : le composant y pose la fonction
   * que ce bouton appelle.
   */
  submit?: MutableRefObject<(() => void) | null>;
  /** Plusieurs champs pour UN bouton : le composant y pose la fonction qui rend son texte, une fois vérifié. */
  read?: MutableRefObject<(() => string) | null>;
  /** Texte montré par le champ, à chaque changement (pour savoir s'il reste quelque chose à enregistrer). */
  onText?: (text: string) => void;
}) {
  const byButton = submit != null || read != null;
  const { t } = useI18n();
  const el = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const [version, setVersion] = useState(0);
  const [, rerender] = useState(0);
  const round = w.round(spot.split(":")[0]);
  const memory = useRef({
    /** Valeur que le serveur a, d'après ce champ : une sortie s'y compare. */
    base: saved,
    /** Dernière valeur du serveur, et dernière remise à zéro, déjà montrées. */
    seen: saved, round,
    /** Enregistrements en cours, rang du dernier, texte qu'il envoie, et rang de celui que `base` montre. */
    sending: 0, turn: 0, sent: null as string | null, baseTurn: 0,
    /** À recréer dès que possible (enregistré : nouveau départ pour la garde de saisie). */
    renew: false,
  });

  const { forget } = w;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; forget(name); };
  }, [forget, name]);

  // Après chaque affichage, avant que l'écran ne soit peint : le champ a-t-il pris du retard ?
  useLayoutEffect(() => {
    const m = memory.current;
    const text = el.current?.value;
    if (m.sending > 0 || document.activeElement === el.current) return;
    // Remise à zéro de la carte : seul un champ qui montre autre chose est à recréer.
    const reset = round !== m.round && text !== saved;
    const behind = reset || saved !== m.seen;
    const unsaved = text !== m.base && text !== saved;
    m.round = round;
    if (behind) { m.base = saved; m.seen = saved; }
    if (unsaved && !reset) return;           // ce texte n'est nulle part ailleurs : il reste au parent
    if (!behind && !m.renew) return;
    if (behind) forget(name);
    m.renew = false;
    setVersion((v) => v + 1);
  });

  // Le champ a pu être recréé ou corrigé : la page sait toujours ce qu'il montre.
  useEffect(() => { onText?.(el.current?.value ?? ""); });

  async function send(text: string, quiet: boolean) {
    if (!write) return;
    const input = el.current;
    const m = memory.current;
    const turn = ++m.turn;
    m.sent = text;
    m.sending += 1;
    const outcome = await w.save({ spot, control: name, field: true, quiet }, () => write(text));
    m.sending -= 1;
    if (turn === m.turn) m.sent = null;
    if (!mounted.current) return;
    if (outcome === "gone") {
      if (input?.value === text) input.value = m.base;   // plus rien à enregistrer
      m.renew = true;
    } else if (outcome !== "failed") {
      // Deux saisies de suite : la fin de la première peut être connue après celle de la seconde.
      if (turn > m.baseTurn) { m.base = text; m.baseTurn = turn; }
      m.renew = true;
      if (input?.isConnected && input.value === text) settleInput(input);
    }
    rerender((n) => n + 1);
  }

  /** Sortie du champ, ou touche Entrée. */
  function leave() {
    const input = el.current;
    const m = memory.current;
    if (!input) return;
    const current = m.sent ?? m.base;
    const decision = decideField(input.value, input.validity.badInput, current, rules);
    if (decision.kind === "save") {
      input.value = decision.text;
      void send(decision.text, true);
      return;
    }
    if (decision.kind === "restore") input.value = current;
    if (m.sending === 0) forget(name);
    onRestored?.();
    rerender((n) => n + 1);                  // quitté : il peut maintenant suivre le serveur
  }

  /**
   * Texte arrivé sans que le parent soit dans le champ : la garde de saisie l'a remis après un
   * rechargement de la page. Rien n'est parti : le dire, sinon il passerait pour enregistré.
   */
  function recovered() {
    const input = el.current;
    if (!input || document.activeElement === input || input.value === memory.current.base) return;
    const field = input.getAttribute("aria-label") ?? input.labels?.[0]?.textContent?.trim() ?? "";
    w.unsaved(spot, name, t(byButton ? "views.rules.recoveredButton" : "views.rules.recovered", { field }));
  }

  /** Champ enregistré par un bouton : le quitter n'écrit rien. */
  function quit() {
    if (el.current?.value === memory.current.base) forget(name);
    rerender((n) => n + 1);
  }

  /** Texte à enregistrer ; une saisie illisible redevient la valeur enregistrée. */
  function checked(): string {
    const input = el.current;
    const m = memory.current;
    const current = m.sent ?? m.base;
    if (!input) return current;
    const decision = decideField(input.value, input.validity.badInput, current, rules);
    const text = decision.kind === "save" ? decision.text : current;
    input.value = text;
    return text;
  }
  /** Bouton « Enregistrer » : enregistre toujours, même un texte inchangé. */
  useEffect(() => {
    if (submit) submit.current = () => { void send(checked(), false); };
    if (read) read.current = checked;
  });

  return (
    <input {...input} key={version} ref={el} name={name} type={rules.type} defaultValue={memory.current.base}
      min={rules.type === "number" ? 0 : undefined} max={rules.max}
      className={["saved-field", className].filter(Boolean).join(" ")}
      aria-invalid={w.failed(name) || undefined}
      onInput={(e) => { onText?.(e.currentTarget.value); recovered(); }}
      onBlur={byButton ? quit : leave}
      onKeyDown={byButton ? undefined : (e) => { if (e.key === "Enter") leave(); }} />
  );
}

/**
 * Champ VIDÉ une fois son contenu parti (nom d'un planning, message). Il est recréé après
 * coup : son brouillon est oublié, il ne reviendra pas après un rechargement de la page.
 * Jamais pendant qu'il a le focus, ni si autre chose y a été tapé entre-temps.
 */
export function useEmptiedField() {
  const ref = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(0);
  const [emptied, setEmptied] = useState(0);
  const due = useRef(false);
  const renew = () => {
    const input = ref.current;
    if (!due.current || !input) return;
    if (input.value !== "") { due.current = false; return; }
    if (document.activeElement === input) return;
    due.current = false;
    setVersion((v) => v + 1);
  };
  // Après l'affichage du champ vide : c'est cette valeur que la garde de saisie retient.
  useEffect(() => {
    if (emptied === 0 || ref.current?.value !== "") return;
    settleInput(ref.current);
    due.current = true;
    renew();
  }, [emptied]);
  return {
    /** À poser sur le champ : <input key={field.key} {...field.props} …>. */
    key: version, props: { ref, onBlur: renew },
    /** À appeler avec la mise à vide. */
    markEmptied: () => setEmptied((n) => n + 1),
  };
}
