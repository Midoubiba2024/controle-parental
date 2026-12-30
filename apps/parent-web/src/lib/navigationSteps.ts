import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { newId } from "./pageLogic";
import type { View } from "../components/Dashboard";

type Mode = "detail" | "dialog" | "filter";

export interface AlertSource { table: string | null; id: string | null }

interface Step {
  source?: AlertSource;
  dialog?: boolean;
  key: string;
  view: View;
  child: string | null;
  values: Record<string, unknown>;
  token?: string;
  focus?: HTMLElement;
}
interface Navigation {
  current: Step;
  change: (key: string, value: unknown, close: boolean, mode: Mode) => void;
}

export const NavigationContext = createContext<Navigation | null>(null);

/** Le navigateur ne reçoit que le numéro et un identifiant aléatoire du parcours. Les valeurs et l'enfant restent en mémoire. */
export function useDashboardSteps(view: View, family: string | null, child: string | null,
  setView: (v: View) => void, setChild: (id: string | null) => void) {
  const stack = useRef<Step[]>([]);
  const index = useRef(0);
  const scope = useRef(family);
  const [, render] = useState(0);
  const update = () => render((n) => n + 1);
  const root = useCallback((next: View, id: string | null) => {
    stack.current = [{ key: "", view: next, child: id, values: {} }];
    index.current = 0;
    update();
  }, []);
  const saved = stack.current[index.current];
  const sameScope = scope.current === family && saved?.view === view && saved.child === child;
  const current: Step = sameScope ? saved : { key: "", view, child, values: {} };
  useEffect(() => {
    if (!sameScope) root(view, child);
    scope.current = family;
  }, [family, view, child, sameScope, root]);

  useEffect(() => {
    const pop = (event: PopStateEvent) => {
      const i = event.state?.consoleStep;
      const frame = stack.current[i];
      if (!Number.isInteger(i) || !frame || frame.token !== event.state?.consoleToken) return;
      const restore = i < index.current ? frame.focus : null;
      index.current = i;
      setView(frame.view);
      setChild(frame.child);
      update();
      if (restore) requestAnimationFrame(() => { if (restore.isConnected) restore.focus({ preventScroll: true }); });
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [setView, setChild]);

  function push(next: Step) {
    const i = index.current;
    const token = current.token ?? newId();
    stack.current[i] = { ...current, token, focus: document.activeElement instanceof HTMLElement ? document.activeElement : undefined };
    history.scrollRestoration = next.dialog ? "manual" : "auto";
    history.replaceState({ ...history.state, consoleStep: i, consoleToken: token }, "");
    stack.current.splice(i + 1, Infinity, { ...next, token, focus: undefined });
    history.pushState({ consoleStep: i + 1, consoleToken: token }, "");
    index.current = i + 1;
    update();
  }
  function change(key: string, value: unknown, close: boolean, mode: Mode) {
    if (mode !== "filter" && close && current.key === key) {
      // Un <details> contrôlé doit se fermer dès le clic, avant le popstate asynchrone.
      // Plusieurs observateurs de taille peuvent demander simultanément la fermeture.
      if (stack.current[index.current] !== current || index.current === 0) return;
      index.current--;
      update();
      history.back();
      return;
    }
    const values = { ...current.values, [key]: value };
    if (mode !== "filter" && !close && current.key !== key) push({ ...current, key, values, dialog: mode === "dialog" });
    else {
      stack.current[index.current] = { ...current, values };
      update();
    }
  }
  function enter(next: View, id: string | null, source?: AlertSource) {
    push({ view: next, child: id, values: {}, key: "page", source });
    setView(next);
    setChild(id);
    window.scrollTo(0, 0);
  }
  return { navigation: { current, change }, canGoBack: sameScope && index.current > 0 && !current.dialog, root, enter };
}

/** L'ouverture d'un détail crée une étape. Changer de choix au même niveau la remplace.
 * Les filtres (mode filter) sont restaurés au retour, sans ajouter d'étape. */
export function useStepValue<T>(key: string, initial: T, mode: Mode = "detail"): [T, (next: T) => void] {
  const navigation = useContext(NavigationContext);
  const [local, setLocal] = useState(initial);
  if (!navigation) return [local, setLocal];
  const values = navigation.current.values;
  const value = Object.prototype.hasOwnProperty.call(values, key) ? values[key] as T : initial;
  return [value, (next) => {
    if (!Object.is(value, next)) navigation.change(key, next, Object.is(next, initial), mode);
  }];
}

/** La vue charge la source si nécessaire. Au montage de la ligne, la montrer une seule fois. */
export function useAlertSource(table: "requests" | "app_inventory") {
  const source = useContext(NavigationContext)?.current.source;
  const id = source?.table === table ? source.id : null;
  const shown = useRef(false);
  const reveal = useCallback((node: HTMLElement | null) => {
    if (!node || shown.current) return;
    shown.current = true;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest" });
  }, []);
  return { id, reveal };
}
