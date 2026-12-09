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
    outputSource: "pipe" | "run" | "tmux" | "iterm" | "terminal" | "none";
    secondsAgo: number | null;
  };
  project: {
    name: string | null;
    scripts: Record<string, string> | null;
    enginesNode: string | null;
    nodeVersion: string | null;
    packageManager: string | null;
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
  return d.toISOString().slice(0, 10);
}
