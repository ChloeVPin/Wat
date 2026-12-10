import { useLayoutEffect, useRef } from "react";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes } from "../util";
import { InkPlaceholder, InkSkeleton } from "../ink/ink";
import { WORDS_EVENT, type WordsDetail } from "../host/sessions";

/** Filled in by library.ts once every screen component exists (avoids an import cycle). */
export const screenChildren: z.ZodType[] = [];

export function makeScreen(children: z.ZodType) {
  return defineComponent({
    name: "Screen",
    description: "The root. Holds exactly one screen component: the right screen for this moment. Never a transcript.",
    props: z.object({
      children: z.array(children).optional(),
    }),
    component: ({ props, renderNode }) => {
      const streaming = useIsStreaming();
      const kids = nodes(props.children);
      const root = useRef<HTMLDivElement>(null);
      useFirstWords(root);
      return (
        <div ref={root} data-streaming={streaming || undefined}>
          {kids.length > 0 ? renderNode(kids) : streaming ? <ScreenSkeleton /> : null}
        </div>
      );
    },
  });
}

/** Text that isn't the screen's own words: read only to screen readers, hidden, or drawn (a picture's labels). */
const NOT_WORDS = '.sr-only, [aria-hidden="true"], [aria-busy="true"], [hidden], svg';

/**
 * Whether real words of the screen are drawn in `el`: a word of two letters or more, outside loading
 * lines, labels for screen readers and drawings. Judged inside the screen only: the panel hiding it
 * for a moment (settings on top) doesn't change what the screen has drawn.
 */
export function wordsShown(el: Element): boolean {
  const walk = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!/\p{L}{2}/u.test(n.nodeValue ?? "")) continue;
    const not = n.parentElement?.closest(NOT_WORDS);
    if (!not || !el.contains(not)) return true;
  }
  return false;
}

/**
 * Says once, from the screen's root element, when its first real words are on show (sessions.ts
 * times first paint by it). Watched as the screen draws, before the frame is painted; a screen that
 * already has words when it mounts says so at once.
 */
function useFirstWords(root: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof MutationObserver === "undefined") return;
    let said = false;
    const check = () => {
      if (said || !wordsShown(el)) return;
      said = true;
      mo.disconnect();
      const detail: WordsDetail = { screen: el.closest("[data-screen]")?.getAttribute("data-screen") ?? null };
      el.dispatchEvent(new CustomEvent(WORDS_EVENT, { bubbles: true, detail }));
    };
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "aria-busy", "class"] });
    check();
    return () => mo.disconnect();
  }, [root]);
}

/**
 * The loading lines of a screen on its way. Fixed seeds: the panel draws this while it waits and
 * the screen draws its own copy once its program starts, and the two must be the same drawing for
 * the hand-over between them to be invisible.
 */
export function ScreenSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Building the screen">
      <InkSkeleton w="62%" h={24} seed={611} />
      <InkSkeleton w="88%" h={10} seed={612} />
      <InkPlaceholder className="mt-2 h-28 w-full" seed={613} />
      <InkPlaceholder className="h-12 w-full" seed={614} />
    </div>
  );
}
