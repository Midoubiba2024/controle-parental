import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { ConsoleVersionShort } from "./ConsoleVersion";

/** Seule la date se redessine à chaque minute, y compris au passage de minuit. */
export function HeaderDate() {
  const { t, fmt, locale } = useI18n();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(sync, 60_000 - (current.getTime() % 60_000));
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const long = fmt.date(now, { weekday: "long", day: "numeric", month: "long" });
  const short = fmt.date(now, { day: "2-digit", month: "2-digit" });
  const time = fmt.time(now, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (
    <p className="header-date">
      <ConsoleVersionShort className="header-version" />{" "}
      <time className="nowrap-date" dateTime={now.toISOString()} aria-live="off">
        <span className="date-courte">{t("dashboard.headerDate", { date: short, time })}</span>
        <span className="date-longue">{t("dashboard.headerDate", { date: long.charAt(0).toLocaleUpperCase(locale) + long.slice(1), time })}</span>
      </time>
    </p>
  );
}
