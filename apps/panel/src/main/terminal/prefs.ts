/**
 * The settings of wat's terminal, kept under `terminal` in ~/.wat/config.json beside the rest.
 * Read with every field checked, so a hand-edited file can't hand the app anything odd.
 */
export type TerminalPrefs = {
  /** a failed command gets a duck beside its prompt, and a key that opens its fix */
  autoCatch: boolean;
  /** and its fix screen is drawn at once, behind the terminal (one ask of the model per caught failure) */
  drawAhead: boolean;
  /** start with one new tab at home instead of the tabs that were open */
  freshStart: boolean;
  /** a long command that ends while wat is not in front sends a system notification */
  notify: boolean;
  /** how long a command has to have run for that, in seconds */
  notifyAfterSec: number;
};

/** The shortest and longest wait the notification setting takes, in seconds. */
export const NOTIFY_AFTER = { min: 1, max: 3600 } as const;

export const DEFAULT_PREFS: TerminalPrefs = { autoCatch: true, drawAhead: true, freshStart: false, notify: true, notifyAfterSec: 10 };

const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const seconds = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(NOTIFY_AFTER.max, Math.max(NOTIFY_AFTER.min, Math.round(v))) : fallback);

/** The terminal's settings out of the whole config (anything missing or of the wrong type is the default). */
export function terminalPrefs(config: unknown): TerminalPrefs {
  const t = config && typeof config === "object" ? (config as { terminal?: unknown }).terminal : null;
  const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
  return {
    autoCatch: bool(o.autoCatch, DEFAULT_PREFS.autoCatch),
    drawAhead: bool(o.drawAhead, DEFAULT_PREFS.drawAhead),
    freshStart: bool(o.freshStart, DEFAULT_PREFS.freshStart),
    notify: bool(o.notify, DEFAULT_PREFS.notify),
    notifyAfterSec: seconds(o.notifyAfterSec, DEFAULT_PREFS.notifyAfterSec),
  };
}

/** The config with these terminal settings changed; every other key of it is kept as it was. */
export function withTerminalPrefs<C extends object>(config: C, patch: unknown): C & { terminal: TerminalPrefs } {
  const now = terminalPrefs(config);
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const next = terminalPrefs({ terminal: { ...now, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => Object.prototype.hasOwnProperty.call(DEFAULT_PREFS, k) && typeof v === typeof DEFAULT_PREFS[k as keyof TerminalPrefs])) } });
  return { ...config, terminal: next };
}
