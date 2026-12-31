import { createContext, useContext, useLayoutEffect, useMemo, useRef } from "react";
import type { Subject } from "./alertRead";

type Reader = (subject: Subject) => void;
type Watch = (subject: Subject) => (node: Element | null) => void;
export const AlertSubjects = createContext<{ watch: Watch; open: Reader }>({
  watch: () => () => {}, open: () => {},
});
export const useAlertSubjects = () => useContext(AlertSubjects);

const ANSWERED = "cp-request-answered";
export function requestAnswered(child: string, id: string) {
  window.dispatchEvent(new CustomEvent<Subject>(ANSWERED, { detail: { kind: "answered", child, id } }));
}

/** Un seul observateur, y compris pour le défilement interne de la conversation.
 * Les références React retirent les lignes filtrées, repliées ou démontées. */
export function useSubjectObserver(read: Reader, obscured: boolean) {
  const latest = useRef(read);
  const items = useMemo(() => new Map<Element, Subject>(), []);
  const observer = useRef<IntersectionObserver>();
  const api = useMemo(() => ({
    open: (subject: Subject) => latest.current(subject),
    watch: (subject: Subject) => {
      let previous: Element | null = null;
      return (node: Element | null) => {
        if (previous) {
          observer.current?.unobserve(previous);
          items.delete(previous);
        }
        previous = node;
        if (node) {
          items.set(node, subject);
          observer.current?.observe(node);
        }
      };
    },
  }), [items]);

  useLayoutEffect(() => {
    latest.current = read;
    const answered = (event: Event) => read((event as CustomEvent<Subject>).detail);
    window.addEventListener(ANSWERED, answered);
    const refresh = () => {
      observer.current?.disconnect();
      observer.current = undefined;
      if (obscured || document.visibilityState !== "visible" || !window.IntersectionObserver) return;
      const io = new IntersectionObserver(entries => {
        if (observer.current !== io) return;
        for (const entry of entries) {
          const item = items.get(entry.target);
          if (item && entry.target.isConnected && entry.isIntersecting && entry.intersectionRatio > 0) read(item);
        }
      });
      observer.current = io;
      items.forEach((_, node) => io.observe(node));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      observer.current?.disconnect();
      observer.current = undefined;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(ANSWERED, answered);
    };
  }, [items, read, obscured]);
  return api;
}
