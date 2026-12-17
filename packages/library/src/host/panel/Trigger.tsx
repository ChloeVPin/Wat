/**
 * What the panel heard: the words or the command that opened it.
 */
import { SOFT, Strike } from "../../ink/ink";
import type { Session } from "../sessions";

/** `fixed`: a fix on the screen worked, so the exit code is history, struck through in pencil. */
export function Trigger({ session, fixed }: { session: Session | null; fixed: boolean }) {
  const last = session?.context?.last ?? session?.facts?.last;
  const failed = !session?.question && !!last?.cmd && !!last.exit;
  const text = session?.question ?? (failed ? last!.cmd : "");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-note" title={(failed ? last!.cmd : text ? `wat ${text}` : undefined) ?? undefined}>
      <span className="text-muted-foreground select-none">{failed ? "$" : "wat"}</span>
      <span className="truncate">{text}</span>
      {failed &&
        (fixed ? (
          <span className="shrink-0 font-sans text-label font-semibold text-muted-foreground" data-wat-exit="fixed">
            <Strike color={SOFT}>exit {last!.exit}</Strike>
            <span className="sr-only">, fixed since</span>
          </span>
        ) : (
          <span className="shrink-0 font-sans text-label font-semibold text-pen" data-wat-exit="">exit {last!.exit}</span>
        ))}
    </span>
  );
}

/** The panel's heading for a screen reader while the screen has none: what was asked, or what failed. */
export function srTitle(session: Session | null): string {
  const last = session?.context?.last ?? session?.facts?.last;
  if (session?.question) return `wat ${session.question}`;
  if (last?.cmd && last.exit) return `${last.cmd} failed, exit ${last.exit}`;
  return "wat";
}
