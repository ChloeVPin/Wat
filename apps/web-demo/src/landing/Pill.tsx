import type { ReactNode } from "react";

/** A link in mecua's copy-pill shape: a round icon well, then the label. */
export function Pill({
  href,
  icon,
  label,
  note,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  note?: string;
}) {
  return (
    <a className="pill" href={href}>
      <span className="pill-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="pill-label">
        {label}
        {note ? <span className="pill-note">{note}</span> : null}
      </span>
    </a>
  );
}
