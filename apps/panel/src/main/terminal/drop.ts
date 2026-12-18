// A file dropped on wat's terminal, or a picture pasted into it (pastes.ts saves it), is typed as
// its path at the cursor, the way Terminal, iTerm2 and Ghostty do it: written so the shell reads it
// back as one word, followed by a space, and never with a newline in it, so nothing runs until you
// press Enter. The terminal's page uses this, so it reads no files.

/** What the shells (bash, zsh, fish) would read as something other than a letter of the path. */
const SPECIAL = /[\\ ()[\]{}<>"'`!#$&;|*?~^]/g;

/** One path as a shell word: backslashes before what the shell would read otherwise; `$'…'` when it holds a newline or another control character. */
export function shellWord(p: string): string {
  if (!/[\x00-\x1f\x7f]/.test(p)) return p.replace(SPECIAL, (c) => `\\${c}`);
  const esc = p.replace(/[\\']/g, (c) => `\\${c}`).replace(/[\x00-\x1f\x7f]/g, (c) => {
    const n = c.charCodeAt(0);
    return n === 10 ? "\\n" : n === 9 ? "\\t" : n === 13 ? "\\r" : `\\x${n.toString(16).padStart(2, "0")}`;
  });
  return `$'${esc}'`;
}

/** What is typed for these paths: each a shell word, a space after each; empty ones left out. */
export function typedPaths(paths: readonly string[]): string {
  return paths.filter((p) => p.length > 0).map((p) => `${shellWord(p)} `).join("");
}
