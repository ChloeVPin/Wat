/** The compact, already-redacted context the model sees. Nothing else leaves the machine. */
export type WatContext = {
  question: string | null;
  last: {
    historyId: string | null;
    cmd: string | null;
    exit: number | null;
    cwd: string;
    /** redacted output tail; null when nothing could be captured */
    output: string | null;
    /** "selection": lines the user selected in wat's terminal and asked about; output is exactly those lines */
    outputSource: "pipe" | "selection" | "run" | "tmux" | "zellij" | "kitty" | "wezterm" | "iterm" | "terminal" | "none";
    secondsAgo: number | null;
  };
  project: {
    name: string | null;
    scripts: Record<string, string> | null;
    enginesNode: string | null;
    nodeVersion: string | null;
    packageManager: string | null;
    /** Node version managers installed on this machine (nvm, fnm, volta, asdf); null: unknown */
    versionManagers?: string[] | null;
    /** whether the dev server takes its port from PORT (worked out locally from the script); null: unknown */
    portFromEnv?: boolean | null;
  } | null;
  git: {
    repo: string;
    branch: string;
    upstream: string | null;
    ahead: number;
    behind: number;
    lastCommit: { subject: string; pushed: boolean; secretFiles: string[] } | null;
  } | null;
  /** files in cwd that look like media, for "make demo.mov a gif" style asks */
  mediaFiles: string[];
  os: string;
  home: string;
  today: string;
  /** ISO date of the last workday before today (Friday when today is Monday) */
  lastWorkday: string;
};

export function userMessage(ctx: WatContext): string {
  return JSON.stringify(ctx);
}

export function lastWorkday(now = new Date()): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  do d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  // The local calendar date. toISOString would shift it to UTC: east of Greenwich, local
  // midnight is still the previous day in UTC.
  return localDate(d);
}

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
