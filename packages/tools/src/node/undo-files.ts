/**
 * Undo of a change to one file (undo.ts): a run bit taken off, a file's text put back, a file put
 * back from wat's backups, a file made again taken away. Each checks the file is still as wat left
 * it first, and otherwise says how to do it by hand.
 */
import path from "node:path";
import { restoreText } from "./agents.ts";
import { putAsideBack } from "./autoruns.ts";
import { takeMadeAway } from "./changed.ts";
import { octal, restoreMode, tilde } from "./fixes.ts";
import type { Inverse } from "./inverse.ts";
import { how, sh, type Check } from "./undo-check.ts";

export async function checkMode(inv: Extract<Inverse, { kind: "file-mode" }>, home: string, line: string): Promise<Check> {
  const dry = await restoreMode(inv, home, true);
  if (!dry.ok) return how(line, "How to undo it by hand", [{ text: dry.message }, ...(typeof inv.path === "string" ? [{ text: "To take the bit off yourself:", cmd: `chmod u-x ${sh(tilde(inv.path, home))}` }] : [])]);
  const base = path.basename(inv.path);
  return {
    ok: true,
    line: `Take the run bit off ${base}`,
    title: `Take the run bit off ${base}?`,
    items: [`${tilde(inv.path, home)}  ${octal(inv.to)} → ${octal(inv.from)}`],
    note: "It goes back to the mode it had.",
    button: "Take it off",
    apply: async () => {
      const r = await restoreMode(inv, home);
      return r.ok ? { ok: true, title: `${base} is back to ${octal(inv.from)}`, items: [tilde(inv.path, home)], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

export async function checkFileText(inv: Extract<Inverse, { kind: "file-text" }>, home: string, line: string, tool = ""): Promise<Check> {
  const dry = await restoreText(inv, home, true);
  const name = typeof inv.path === "string" ? tilde(inv.path, home) : "the file";
  if (!dry.ok) {
    // the file changed since: a plain copy back would undo that too, so compare first
    const copy = typeof inv.backup === "string" ? sh(tilde(inv.backup, home)) : null;
    return how(line, "How to undo it by hand", [
      { text: dry.message },
      ...(copy
        ? [
            { text: "Compare wat's copy of the file as it was with the file now:", cmd: `diff -u ${copy} ${sh(name)}` },
            { text: `Copying it back puts ${tool === "autorun_off" ? "what wat turned off" : tool === "file_put_back" ? "the changed file" : "the approval"} back, and undoes everything that changed since:`, cmd: `cp ${copy} ${sh(name)}` },
          ]
        : []),
    ]);
  }
  const base = path.basename(inv.path);
  // (undoing a put-back brings the changed file back: said that way, so "as it was" means one thing)
  if (tool === "file_put_back") {
    return {
      ok: true,
      line: `Bring back the changed ${base}`,
      title: `Bring back the changed ${base}?`,
      items: [name],
      note: "The file goes back to how the agent left it.",
      button: "Bring it back",
      apply: async () => {
        const r = await restoreText(inv, home);
        return r.ok ? { ok: true, title: `${base} is as the agent left it`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
      },
    };
  }
  return {
    ok: true,
    line: `Put ${base} back`,
    title: `Put ${base} back as it was?`,
    items: [name],
    note: tool === "autorun_off" ? "What wat turned off goes back into the file, and runs again." : "The saved approval, key and all, goes back into the file.",
    button: "Put it back",
    apply: async () => {
      const r = await restoreText(inv, home);
      return r.ok ? { ok: true, title: `${base} is as it was`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

export async function checkAside(inv: Extract<Inverse, { kind: "file-aside" }>, home: string, line: string, tool = ""): Promise<Check> {
  const dry = await putAsideBack(inv, home, true);
  const name = typeof inv.path === "string" ? tilde(inv.path, home) : "the file";
  if (!dry.ok) {
    const copy = typeof inv.backup === "string" ? sh(tilde(inv.backup, home)) : null;
    return how(line, "How to undo it by hand", [{ text: dry.message }, ...(copy ? [{ text: "wat's copy of the file as it was:", cmd: `cp ${copy} ${sh(name)}` }] : [])]);
  }
  return {
    ok: true,
    line: `Put ${path.basename(inv.path)} back`,
    title: `Put ${path.basename(inv.path)} back?`,
    items: [name],
    note: tool === "file_put_back" ? "It goes back where it was." : "It goes back where it was, and runs again.",
    button: "Put it back",
    apply: async () => {
      const r = await putAsideBack(inv, home);
      return r.ok ? { ok: true, title: `${path.basename(inv.path)} is back`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

export async function checkMade(inv: Extract<Inverse, { kind: "file-made" }>, home: string, line: string): Promise<Check> {
  const dry = await takeMadeAway(inv, home, true);
  const name = typeof inv.path === "string" ? tilde(inv.path, home) : "the file";
  if (!dry.ok) return how(line, "How to undo it by hand", [{ text: dry.message }]);
  return {
    ok: true,
    line: `Take ${path.basename(inv.path)} away again`,
    title: `Take ${path.basename(inv.path)} away again?`,
    items: [name],
    note: "It goes into wat's backups, so the folder is as the agent left it.",
    button: "Take it away",
    apply: async () => {
      const r = await takeMadeAway(inv, home);
      return r.ok ? { ok: true, title: `${path.basename(inv.path)} is gone again`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}
