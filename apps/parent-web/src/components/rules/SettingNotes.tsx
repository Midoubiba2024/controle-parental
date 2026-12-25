import { useEffect, useRef } from "react";
import type { SettingsWriter } from "./useSettingsWriter";

/** Hauteur, en px, sous le bord de l'écran où le réglage touché est encore visible. */
const NEAR_EDGE_PX = 80;

/**
 * Messages d'un enregistrement, juste sous le réglage touché : l'écran ne remonte plus,
 * un message en tête de page ne serait pas vu.
 */
export function SettingNotes({ w, spot }: { w: Pick<SettingsWriter, "messagesAt">; spot: string }) {
  return <>{w.messagesAt(spot).map((text) => <SettingNote key={text} text={text} />)}</>;
}

export function SettingNote({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // Réglage touché tout en bas de l'écran : le message apparaîtrait juste dessous. La page
  // avance alors du strict nécessaire ; ailleurs (le parent est déjà plus loin), elle ne bouge pas.
  useEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const hidden = box.bottom - window.innerHeight;
    if (hidden > 0 && box.top - window.innerHeight < NEAR_EDGE_PX) ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return <p ref={ref} className="msg error setting-note" role="alert">{text}</p>;
}
