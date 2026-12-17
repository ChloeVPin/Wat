// The drawings. wat's cast: the duck is you (rubber-duck debugging), the ghost is whatever
// stale thing is in your way. Every failure FixCard knows has its own little scene, drawn in
// front of you, with a "before" and a "fixed" state that is drawn in when the fix works.
//
// Rules for everything in here:
// - Three pens (ink.tsx): PEN for outlines, FINE for details and strings, MARKER for red pen and ticks.
// - rough.js output is memoized on the inputs that change it, and seeds are fixed, so a
//   re-render (streaming, polling) never re-rolls or jitters a drawing.
// - Motion is CSS keyframes (styles.css), so reduced motion shows the end state at once.
//   Loops only run when the user has not asked for less motion.

export { DUCK_BODY, DUCK_BEAK, DUCK_MOUTH, WINGS, Duck, Ghost } from "./art/duck";
export type { DuckMood, DuckPose } from "./art/duck";
export { middleEllipsis, PortScene, SCENES, NodeVersionScene, MissingModuleScene, PermissionScene, PushRejectedScene, DockerScene, OtherScene } from "./art/scenes";
export type { SceneKind } from "./art/scenes";
export { Mascot, Eraser, TrashCan, ReadyScene, SweptScene } from "./art/mascot";
export type { MascotState } from "./art/mascot";
export { RowIcon, PencilMark } from "./art/icons";
export type { RowIconKind } from "./art/icons";
