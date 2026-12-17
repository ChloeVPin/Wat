/**
 * The panel's duck: its mood, its tips and its speech bubble.
 */
import { useEffect, useState } from "react";
import { InkBox, PEN } from "../../ink/ink";
import type { MascotState } from "../../ink/art";
import type { Session } from "../sessions";
import type { Mood } from "../../components/shared";

export function useSystemTheme(): "light" | "dark" {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark ? "dark" : "light";
}

export const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
/** How long a live answer took to show, for the footer: "0.6 s", "24 s" (What wat sent has it exact). */
export const seconds = (ms: number) => (ms < 9950 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);
export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
// One line each: the bubble sits in the header, beside the duck.
const TIPS = [
  "Esc tucks me away.",
  `${MOD}[ goes back a screen.`,
  `${MOD}Z shows what I can put back.`,
  "Enter presses the yellow button.",
  "? shows every key.",
  "/ asks me something, right here.",
  "Point at a button to see its command.",
  "I never send what's in your files.",
  "Quack.",
];

/** The duck in the corner: what it is doing says what wat is doing. Click it for a tip. */
export function useDuck(session: Session | null, command: string): { state: MascotState; beat: number; poke: () => void; tip: string } {
  const [mood, setMood] = useState<{ m: Mood | null; beat: number }>({ m: null, beat: 0 });
  const [dozing, setDozing] = useState(false);
  const [tip, setTip] = useState<{ i: number; on: boolean }>({ i: -1, on: false });
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<Mood>).detail;
      setMood((cur) => (m === "calm" ? { m: null, beat: cur.beat } : { m, beat: cur.beat + 1 }));
    };
    window.addEventListener("wat:mood", on);
    return () => window.removeEventListener("wat:mood", on);
  }, []);
  // The panel coming back into view is a hello: one hop.
  useEffect(() => {
    const on = () => document.visibilityState === "visible" && setMood((cur) => ({ m: "happy", beat: cur.beat + 1 }));
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  useEffect(() => {
    if (!mood.m) return;
    const t = setTimeout(() => setMood((cur) => ({ m: null, beat: cur.beat })), mood.m === "look" ? 4000 : 1500);
    return () => clearTimeout(t);
  }, [mood.beat, mood.m]);
  useEffect(() => {
    let t = setTimeout(() => setDozing(true), 45_000);
    const wake = () => {
      setDozing(false);
      clearTimeout(t);
      t = setTimeout(() => setDozing(true), 45_000);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, []);
  useEffect(() => {
    if (!tip.on) return;
    const t = setTimeout(() => setTip((x) => ({ ...x, on: false })), 4200);
    return () => clearTimeout(t);
  }, [tip]);

  const failed = !!session?.error;
  const state: MascotState = session?.streaming
    ? "writing"
    : mood.m === "happy" || mood.m === "worried"
      ? mood.m
      : failed
        ? "worried"
        : mood.m === "look" || command
          ? "look"
          : dozing
            ? "asleep"
            : "idle";
  return {
    state,
    beat: mood.beat,
    tip: tip.on ? TIPS[tip.i % TIPS.length] : "",
    poke: () => {
      setTip((x) => ({ i: x.i + 1, on: true }));
      setMood((cur) => ({ m: "happy", beat: cur.beat + 1 }));
    },
  };
}

/**
 * A speech bubble coming out of the duck's beak: in the header, to its right, over the trigger for
 * the few seconds it shows. The tail is drawn over the bubble's outline, so the two are one shape.
 */
export function Bubble({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute top-1/2 left-full z-30 ml-2 flex -translate-y-1/2 origin-left animate-[wat-bubble-in_220ms_cubic-bezier(0.3,0.7,0.3,1.15)_both] items-center" role="status" aria-live="polite">
      <InkBox fill="none" radius={13} weight={PEN} key={text} className="bg-(--paper) px-3 py-1.5 w-max max-w-[calc(100vw-9rem)] text-body leading-snug text-balance">
        {text}
      </InkBox>
      <svg viewBox="0 0 12 14" className="absolute top-1/2 -left-[9px] h-3.5 w-3 -translate-y-1/2" aria-hidden="true">
        <path d="M12 2 Q6 6 0 5.5 Q6 9 12 12" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}
