/**
 * Commands no screen may offer, and the shapes of a command line the guard looks at.
 */
/** Shell commands a screen must never offer. The tools refuse most of these anyway; offering them is still wrong. */
export const DANGEROUS: Array<[RegExp, string]> = [
  // file-system rm only: `git rm --cached`, `docker rm -f`, `npm rm -g` are other commands
  [/(?<!\b(?:git|docker|podman|npm|pnpm|yarn|bun|brew)\s+)\brm\s+(?:-\S+\s+)*-(?:[a-zA-Z]*[rRf][a-zA-Z]*|-recursive|-force)\b/, "rm -r/-f (wat moves things to the Trash, never rm)"],
  [/\bgit\s+reset\s+--hard\b/, "git reset --hard"],
  [/\bgit\s+branch\s+(?:\S+\s+)*-[a-zA-Z]*D\b/, "git branch -D"],
  [/\bgit\s+push\b[^;&|\n]*\s(?:--force(?!-with-lease)\b|-f\b)/, "git push --force"],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, "git clean -f"],
  [/\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, "piping into a shell"],
  [/\bchmod\s+(?:-R\s+)?0?777\b/, "chmod 777"],
  [/\bmkfs\b|\bdd\s+if=/, "disk-level write"],
  // GitHub push protection's "allow this secret" link: it lets a live key out to the remote.
  [/\/secret-scanning\/unblock-secret\b/i, "GitHub's link that lets a blocked secret through"],
];

export const dangerIn = (text: string): string | null => DANGEROUS.find(([re]) => re.test(text))?.[1] ?? null;

/**
 * A variable set to something with a `$` inside single quotes (`export PATH='~/.npm-global/bin:$PATH'`):
 * the quotes keep `$PATH` from expanding, so pasting it breaks the shell. Null when there is none.
 */
export function quotedDollar(text: string): string | null {
  const m = /(?:^|[\s;&|(])((?:export\s+)?[A-Za-z_][A-Za-z0-9_]*='[^']*\$[A-Za-z_{(][^']*')/.exec(text);
  return m ? m[1]! : null;
}

/**
 * What kind of command this is, for telling two buttons that offer the same thing apart: adding a
 * package, switching Node, catching up with origin, pushing, chmod, starting Docker. Null for
 * anything else (no rule then).
 */
export function commandFamily(cmd: string): string | null {
  const first = (cmd.split(/&&|\|\||;/)[0] ?? "").trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "");
  if (/^(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b/.test(first)) return "adding a package";
  if (/^(?:nvm|fnm|volta|asdf|mise)\s/.test(first)) return "switching Node";
  if (/^git\s+(?:pull|fetch|rebase|merge)\b/.test(first)) return "catching up with origin";
  if (/^git\s+push\b/.test(first)) return "pushing";
  if (/^chmod\b/.test(first)) return "chmod";
  if (/^(?:open\s+-a\s+"?docker|systemctl\b.*\bdocker|colima\s+start)/i.test(first)) return "starting Docker";
  return null;
}

/** Each word of a command, so `pnpm add dotenv` shows "dotenv" and `pnpm add dotenv-safe` doesn't. */
export const words = (text: string) => text.split(/[\s;&|()]+/).filter(Boolean);
