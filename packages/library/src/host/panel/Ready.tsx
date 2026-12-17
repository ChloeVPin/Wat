/**
 * The panel before anything is asked: what wat can do, and how to call it.
 */
import { cn } from "../../cn";
import { InkBox, ReturnKey, FINE, MARKER } from "../../ink/ink";
import { ReadyScene } from "../../ink/art";
import { Lede, Page, Title } from "../../components/shared";
import { useKeyboardInUse } from "../keys";
import { MOD } from "./duck";

/** Header buttons share one look: 32px to hit, soft until pointed at. */
/**
 * The panel's own big buttons wrap a long label the way RunButton's do: balanced, in the room the
 * key leaves it, with the key on its last line (a narrow panel, 200% zoom, a long agent name).
 */
export const BIG_KEYED = "flex min-h-12 flex-wrap content-center items-baseline-last justify-between gap-x-3 px-5 py-2.5 text-left text-body font-semibold";
export const BIG_LABEL = "min-w-0 flex-1 text-balance";
export const BIG_KEY = "shrink-0 text-label font-normal whitespace-nowrap opacity-60";
export const BIG_SHORT = "min-h-12 max-w-full self-start px-5 py-2.5 text-left text-body font-semibold text-balance";

const HOTKEY = MOD === "⌘" ? "⌥Space" : "Alt+Space";

/**
 * What the panel shows before anything has been asked: three ways in, the duck at its notebook,
 * and where the keys are. Until a model is chosen, picking one comes first.
 */
export function Ready({ onPickModel, onRunThis, onAgents }: { onPickModel?: () => void; onRunThis?: () => void; onAgents?: () => void } = {}) {
  // Once the keyboard is in use the footer says where the keys are; one hint is enough.
  const keys = useKeyboardInUse();
  const rows: [string, string][] = [
    ["wat", "after something breaks"],
    // No apostrophe: typed into zsh or bash as shown, "what's" would leave an open quote.
    ["wat why is my disk full", "or just ask"],
    [HOTKEY, "or press, anywhere"],
  ];
  return (
    <Page>
      {onPickModel ? (
        <>
          <Title>One thing first.</Title>
          <Lede className="-mt-2">wat needs a model to draw with: an agent you're signed into, or your own key.</Lede>
          <InkBox as="button" type="button" fill="hatch" weight={MARKER} radius={12} className={BIG_KEYED} onClick={onPickModel} data-wat-primary="" data-wat-act="">
            <span className={BIG_LABEL}>Pick a model</span>
            <span className={BIG_KEY} aria-hidden="true"><ReturnKey /></span>
          </InkBox>
        </>
      ) : (
        <Title>Ready when you are.</Title>
      )}
      <ul className={cn("flex flex-col gap-3", onPickModel && "pt-3 opacity-60")}>
        {rows.map(([cmd, hint], i) => (
          <li key={cmd} className="flex items-center gap-3">
            <InkBox radius={8} weight={FINE} className="shrink-0 px-2.5 py-1 font-mono text-label" seed={40 + i}>
              {i < 2 && <span className="text-muted-foreground select-none">$ </span>}
              {cmd}
            </InkBox>
            <span className="text-body text-muted-foreground">{hint}</span>
          </li>
        ))}
        {onRunThis && (
          <li className="flex items-center gap-3">
            <InkBox as="button" type="button" radius={8} weight={FINE} className="shrink-0 px-2.5 py-1 font-mono text-label" seed={43} onClick={onRunThis} data-wat-act="" data-wat-runthis-row="">
              <span className="text-muted-foreground select-none">$ </span>
              wat run this
            </InkBox>
            <span className="text-body text-muted-foreground">in a project's folder: what it takes to start it</span>
          </li>
        )}
        {onAgents && (
          <li className="flex items-center gap-3">
            <InkBox as="button" type="button" radius={8} weight={FINE} className="shrink-0 px-2.5 py-1 font-mono text-label" seed={44} onClick={onAgents} data-wat-act="" data-wat-agents-row="">
              <span className="text-muted-foreground select-none">$ </span>
              wat show me my agents
            </InkBox>
            <span className="text-body text-muted-foreground">your agents at work</span>
          </li>
        )}
      </ul>
      <ReadyScene className="mt-4" />
      <p className={cn("flex items-center gap-1.5 text-label text-muted-foreground", keys && "invisible")}>
        <InkBox as="span" radius={4} weight={FINE} seed={78} stroke="var(--ink-soft)" className="px-1.5 font-mono text-note leading-[18px]"><kbd>?</kbd></InkBox>
        for keys
      </p>
    </Page>
  );
}
