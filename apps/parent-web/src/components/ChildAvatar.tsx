import { useEffect, useRef, type CSSProperties } from "react";
import { useI18n } from "../i18n";
import {
  childColorVars,
  type ChildAvatar,
  type ChildIdentity,
  type IdentityColor,
} from "../lib/childIdentityUi";
import type { AgeProfile, Child } from "../lib/types";

/** Dessin vectoriel de l'enfant (sans photo dans le lot 1), dans un cadre teinté de sa couleur. */
export function ChildAvatarBadge({
  avatar,
  color,
  ageProfile,
  size = 32,
}: {
  avatar: ChildAvatar;
  color: IdentityColor;
  ageProfile?: AgeProfile;
  size?: number;
}) {
  const shape = ageProfile === "young_child" ? "round" : "squircle";
  const style: CSSProperties = {
    ...childColorVars(color),
    width: size,
    height: size,
  };
  return (
    <span className={`child-avatar-badge is-${shape}`} style={style} aria-hidden="true">
      <AvatarDrawing avatar={avatar} />
    </span>
  );
}

function AvatarDrawing({ avatar }: { avatar: ChildAvatar }) {
  switch (avatar) {
    case "UNICORN":
      return (
        <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false">
          <path d="M39 35 L18 6 L26 42 Z" fill="#F2AA34" />
          <circle cx="60" cy="33" r="15" fill="#B3437B" />
          <circle cx="66" cy="47" r="15" fill="#F184A4" />
          <circle cx="72" cy="61" r="15" fill="#B3437B" />
          <circle cx="78" cy="75" r="14" fill="#F184A4" />
          <path d="M27 42 Q31 27 47 27 L56 10 Q66 18 62 37 C79 51 61 66 78 88 L36 88 Q46 78 43 61 L25 72 C13 76 5 60 16 53 Z" fill="#FFEBEF" stroke="#B3437B" strokeWidth="3" />
          <circle cx="20" cy="61" r="3" fill="#DF87A2" />
          <circle cx="39" cy="44" r="4" fill="#22343E" />
          <circle cx="40" cy="43" r="1.4" fill="#FFFFFF" />
        </svg>
      );
    case "FOX":
      return (
        <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false">
          <path d="M10 14 L36 31 L64 31 L90 14 L85 65 L50 88 L15 65 Z" fill="#C65D30" />
          <path d="M14 59 Q37 53 50 71 Q63 53 86 59 L50 87 Z" fill="#FFDEB6" />
          <circle cx="32" cy="51" r="4.2" fill="#22343E" />
          <circle cx="33" cy="50" r="1.4" fill="#FFFFFF" />
          <circle cx="68" cy="51" r="4.2" fill="#22343E" />
          <circle cx="69" cy="50" r="1.4" fill="#FFFFFF" />
          <circle cx="50" cy="73" r="5.5" fill="#22343E" />
        </svg>
      );
    case "DOLPHIN":
      return (
        <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false">
          <path d="M9 49 L21 41 Q30 22 48 25 Q59 10 75 17 L65 29 Q90 40 77 76 Q91 74 95 86 L74 82 Q58 94 53 84 L70 74 Q69 56 53 53 Q39 66 30 64 L36 53 Q12 59 9 49 Z" fill="#187EAC" />
          <path d="M14 51 Q58 30 71 70 Q54 46 26 54 Z" fill="#9AE3EA" />
          <circle cx="33" cy="39" r="4" fill="#22343E" />
          <circle cx="34" cy="38" r="1.3" fill="#FFFFFF" />
          <circle cx="16" cy="26" r="4" fill="#58BBD9" />
          <circle cx="23" cy="16" r="3" fill="#58BBD9" />
        </svg>
      );
    case "MOON":
      return (
        <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false">
          <path d="M53 11 C-9 16 7 108 70 83 Q85 77 89 58 C53 76 28 41 53 11 Z" fill="#22343E" />
          <line x1="70" y1="17" x2="70" y2="45" stroke="#F2AA34" strokeWidth="6" strokeLinecap="round" />
          <line x1="60" y1="31" x2="80" y2="31" stroke="#F2AA34" strokeWidth="6" strokeLinecap="round" />
          <circle cx="86" cy="14" r="4" fill="#F2AA34" />
        </svg>
      );
  }
}

/**
 * Barre de sélection « Tous » + un bouton par enfant (2b / 2e).
 * Chaque bouton mesure au moins 44 px et porte la couleur + le dessin de l'enfant.
 */
export function ChildBar({
  children,
  identities,
  childId,
  allActive,
  showAll,
  onSelectAll,
  onSelectChild,
}: {
  children: readonly Child[];
  identities: ReadonlyMap<string, ChildIdentity>;
  childId: string | null;
  allActive: boolean;
  showAll: boolean;
  onSelectAll: () => void;
  onSelectChild: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="child-bar" role="group" aria-label={t("dashboard.childBarLabel")} data-testid="child-bar">
      {showAll && (
        <button
          type="button"
          className={`child-pill child-pill-all${allActive ? " on" : ""}`}
          data-testid="child-pill-all"
          data-help="child_select"
          aria-pressed={allActive}
          onClick={onSelectAll}
        >
          {t("dashboard.allChildren")}
        </button>
      )}
      {children.map((c) => {
        const idn = identities.get(c.id);
        const color: IdentityColor = idn?.color ?? "AMANA";
        const avatar: ChildAvatar = idn?.avatar ?? "UNICORN";
        const active = !allActive && childId === c.id;
        return (
          <button
            key={c.id}
            type="button"
            className={`child-pill${active ? " on" : ""}`}
            style={childColorVars(color)}
            data-child-id={c.id}
            data-testid={`child-pill-${c.id}`}
            data-help="child_select"
            aria-pressed={active}
            onClick={() => onSelectChild(c.id)}
          >
            <ChildAvatarBadge avatar={avatar} color={color} ageProfile={c.age_profile} size={26} />
            <span className="child-pill-name">{c.display_name}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Bandeau teinté de la couleur de l'enfant affiché sur ses pages :
 * « Vous réglez le téléphone de Léa » (maquette 2b).
 */
export function ChildContextBanner({
  child,
  identity,
  showBackToAll,
  onBackToAll,
  focusOnShow = false,
  onFocused,
}: {
  child: Child;
  identity: ChildIdentity;
  showBackToAll: boolean;
  onBackToAll?: () => void;
  focusOnShow?: boolean;
  onFocused?: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusOnShow) return;
    ref.current?.focus({ preventScroll: true });
    onFocused?.();
  }, [focusOnShow, child.id, onFocused]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="child-context-banner"
      style={childColorVars(identity.color)}
      role="status"
      data-testid="child-context-banner"
    >
      <ChildAvatarBadge avatar={identity.avatar} color={identity.color} ageProfile={child.age_profile} size={32} />
      <span className="child-context-text">
        {t("dashboard.childContextBanner", { name: child.display_name })}
      </span>
      {showBackToAll && onBackToAll && (
        <button type="button" className="ghost child-context-all" onClick={onBackToAll}>
          {t("dashboard.backToAll")}
        </button>
      )}
    </div>
  );
}
