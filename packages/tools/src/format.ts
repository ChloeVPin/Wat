/** Formatting shared by every screen. Pure, browser-safe. */

export function formatBytes(n: number, digits = 1): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1000)));
  const v = n / 1000 ** i;
  return `${i === 0 ? Math.round(v) : v >= 100 ? Math.round(v) : v.toFixed(digits)} ${units[i]}`;
}

export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 && h < 10 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d} days`;
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const d = Math.round(s / 86400);
  if (d === 1) return "yesterday";
  if (d < 60) return `${d} days ago`;
  if (d < 365) return `${Math.round(d / 30)} months ago`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, "")} years ago`;
}


/** How to get something back from the Trash by hand, in the words of the file manager. */
export function trashPutBackHowTo(many: boolean, mac: boolean): string {
  const it = many ? "them" : "it";
  return mac
    ? `Open the Trash in Finder, select ${it} and choose File → Put Back.`
    : `Open Files, go to Trash, select ${it} and click Restore.`;
}

/** ~/code/app instead of /Users/me/code/app */
export function tildify(p: string, home?: string): string {
  if (!p) return "";
  const h = home ?? "";
  if (h && (p === h || p.startsWith(h + "/"))) return "~" + p.slice(h.length);
  return p.replace(/^\/(Users|home)\/[^/]+/, "~");
}

/** Stable hue per project name so a project looks the same on every screen. */
export function projectHue(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
}
