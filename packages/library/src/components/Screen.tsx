import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes } from "../util";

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
        <div className="wat-screen" data-streaming={streaming || undefined}>
          {kids.length > 0 ? renderNode(kids) : <ScreenSkeleton />}
        </div>
      );
    },
  });
}

function ScreenSkeleton() {
  return (
    <div className="wat-fix" aria-busy="true" aria-label="Building the screen">
      <span className="wat-skel" style={{ width: "58%", height: 22 }} />
      <span className="wat-skel" style={{ width: "92%", height: 12 }} />
      <span className="wat-skel" style={{ width: "70%", height: 12 }} />
    </div>
  );
}
