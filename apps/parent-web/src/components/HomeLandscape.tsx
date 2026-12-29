import { useId } from "react";

/** Décor de la connexion. Les couleurs suivent la palette, même hors connexion. */
export function HomeLandscape() {
  const tree = useId();
  return (
    <svg className="home-landscape" viewBox="0 0 600 218" aria-hidden="true" focusable="false">
      <defs>
        <g id={tree}>
          <path d="M0 0c-22-5-13-67 0-87C13-67 22-5 0 0Z" fill="currentColor" />
          <path d="M0 9v-68m0 40-7-10m7-7 6-9" fill="none" stroke="var(--c-side)" strokeWidth="2" />
        </g>
      </defs>
      <g fill="var(--c-auth-point-ink)">
        <circle cx="337" cy="111" r="104" opacity=".05" />
        <circle cx="337" cy="111" r="88" opacity=".09" />
        <circle cx="337" cy="111" r="70" fill="var(--house)" />
        <path d="m161 32 2 9 8 2-8 2-2 9-2-9-8-2 8-2Zm284 13 2 8 7 2-7 2-2 8-2-8-7-2 7-2ZM86 92l1 5 5 1-5 1-1 5-1-5-5-1 5-1Zm432-70 1 5 5 1-5 1-1 5-1-5-5-1 5-1Z" />
        <circle cx="205" cy="74" r="2" /><circle cx="472" cy="84" r="2" />
        <circle cx="106" cy="25" r="1.5" /><circle cx="265" cy="18" r="1.5" />
        <circle cx="410" cy="12" r="1.5" /><circle cx="552" cy="70" r="1.5" />
      </g>
      <g fill="none" stroke="var(--c-side)" strokeWidth="2.4" strokeLinecap="round">
        <path d="M314 68q7-1 12 5 3-7 11-9m9 17q5-1 9 4 2-6 8-7" />
      </g>
      <path fill="var(--hill-far)" d="M0 104Q62 65 153 97T310 127Q368 129 437 98T600 90V218H0Z" />
      <path fill="var(--hill-mid)" d="M0 146Q80 125 142 144C255 183 308 119 410 126Q531 145 600 115V218H0Z" />
      <g color="var(--hill-near)">
        <use href={`#${tree}`} transform="translate(446 144) scale(.62)" />
        <use href={`#${tree}`} transform="translate(462 148) scale(.42)" />
        <use href={`#${tree}`} transform="translate(145 156) scale(.75)" />
        <use href={`#${tree}`} transform="translate(164 157) scale(.5)" />
      </g>
      <path fill="var(--hill-near)" d="M0 118C126 111 173 182 332 151S524 108 600 148V218H0Z" />
      <g transform="translate(226 88)">
        <path fill="var(--house)" d="M0 37 34 6l34 31v36H0Z" />
        <path fill="var(--hill-light)" d="M68 36h55v37H68Z" />
        <path fill="var(--c-brand-logo-bg)" d="m-9 39 40-37h66l37 37H65L33 10 2 39Z" />
        <path fill="var(--c-brand-logo-bg)" d="M83 11V-3h11v18Z" />
        <path fill="var(--c-side)" d="M25 73V55a9 9 0 0 1 18 0v18ZM29 27h10v11H29Zm51 21h11v13H80Zm20 0h11v13h-11Z" />
        <path d="M85 49v11m20-11v11" stroke="var(--c-auth-point-ink)" />
      </g>
      <use href={`#${tree}`} transform="translate(205 157) scale(.91)" color="var(--hill-mid)" />
      <path fill="var(--hill-mid)" d="M0 197Q177 134 342 168T600 159V218H0Z" />
      <path fill="var(--hill-light)" d="M259 159c-93 25 142 28 81 59h-65c94-31-112-32-11-59Z" />
      <g color="var(--c-side)">
        <use href={`#${tree}`} transform="translate(516 177) scale(1.38)" />
        <use href={`#${tree}`} transform="translate(548 175) scale(.95)" />
        <use href={`#${tree}`} transform="translate(66 177) scale(.9)" />
        <path fill="currentColor" d="M0 153q63 24 136 22t136 43H0Zm600-15c-41 19-64 44-131 46q-65 4-111 34h242Z" />
      </g>
    </svg>
  );
}
