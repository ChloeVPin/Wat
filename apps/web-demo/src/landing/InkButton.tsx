import type { MouseEventHandler } from "react";
import { BUTTON, BUTTONS } from "./duck-ink";
import { Ink } from "./DuckInk";

/** The panel's buttons, inked once at one size. A hover shows the same button drawn again. */
function Drawn({ kind }: { kind: keyof typeof BUTTONS }) {
  const [first, again] = BUTTONS[kind];
  return (
    <svg className="ink-btn-ink duck-ink" viewBox={`0 0 ${BUTTON.w} ${BUTTON.h}`} aria-hidden="true">
      <g className="ink-first">
        <Ink paths={first} />
      </g>
      <g className="ink-again">
        <Ink paths={again} />
      </g>
    </svg>
  );
}

/** `go` is the yellow one: one to a screen. */
export function InkLink({ kind = "plain", href, onClick, children }: { kind?: keyof typeof BUTTONS; href: string; onClick?: MouseEventHandler; children: string }) {
  return (
    <a className="ink-btn" href={href} onClick={onClick}>
      <Drawn kind={kind} />
      {children}
    </a>
  );
}

export function InkButton({ kind = "plain", onClick, children }: { kind?: keyof typeof BUTTONS; onClick: MouseEventHandler; children: string }) {
  return (
    <button type="button" className="ink-btn" onClick={onClick}>
      <Drawn kind={kind} />
      {children}
    </button>
  );
}
