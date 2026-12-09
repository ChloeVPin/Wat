import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes } from "../util";
import { InkPlaceholder, InkSkeleton } from "../ink/ink";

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
      return (
        <div data-streaming={streaming || undefined}>
          {kids.length > 0 ? renderNode(kids) : streaming ? <ScreenSkeleton /> : null}
        </div>
      );
    },
  });
}

export function ScreenSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Building the screen">
      <InkSkeleton w="62%" h={24} />
      <InkSkeleton w="88%" h={10} />
      <InkPlaceholder className="mt-2 h-28 w-full" />
      <InkPlaceholder className="h-12 w-full" />
    </div>
  );
}
