import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes } from "../util";
import { Skeleton } from "../ui/skeleton";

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
          {kids.length > 0 ? renderNode(kids) : <ScreenSkeleton />}
        </div>
      );
    },
  });
}

function ScreenSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Building the screen">
      <Skeleton className="h-6 w-3/5" />
      <Skeleton className="h-3 w-11/12" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="mt-3 h-20 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}
