/**
 * Who draws the screens: an agent the user is already signed into (ACP), or their own API key.
 * Everything goes through the host's bridge (Electron: window.wat, contract in
 * apps/panel/src/main/ai/README.md).
 *
 * Keys go in and never come back: the key field is an uncontrolled password input, its value is
 * read once when it is handed to setKey and cleared on success, and nothing here can ask for a
 * key. "Try it" is a dry run: it points wat at the choice, asks for one word, then puts back
 * whatever was there before, worked or not. Only "Use …" keeps a choice.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { cn } from "cn";
import { AGENT_IDS, type AgentId } from "@wat/tools/agent-hooks";
import { draw, InkBox, InkCheck, InkSkeleton, ReturnKey, Scribble, Sketch, Tick, Underline, INK, SOFT } from "../ink/ink";
import { Duck, Mascot } from "../ink/art";
import { Lede, Page, Title, setMood } from "../components/shared";
import { checkBaseUrl, normalizeBaseUrl, type ApiKind, type ModelInfo } from "../model";
import { TerminalLook, type TerminalLookBridge } from "./TerminalLook";

/* ---- The bridge (mirrors apps/panel/src/main/ai/providers.ts) ---- */

export type ProviderConfig =
  | { kind: "api"; preset: string; baseUrl?: string; api?: ApiKind; model: string }
  | { kind: "acp"; agent: string; model?: string };
export type KeyStorage = "keychain" | "file" | "unavailable";
export type ProviderState = {
  provider: ProviderConfig | null;
  active:
    | { kind: "api"; preset: string | null; label: string; baseUrl: string; api: ApiKind; model: string }
    | { kind: "acp"; agent: string; name: string; model: string | null }
    | null;
  source: "config" | "env" | "none";
  ready: boolean;
  problem: string | null;
  keySet: boolean;
  keySource: "stored" | "env" | "config-file" | null;
  keyStorage: KeyStorage;
};
export type PresetInfo = {
  id: string; label: string; baseUrl: string; api: ApiKind; needsKey: boolean; editableUrl: boolean;
  keyUrl: string | null; keyEnv: string[]; keySet: boolean; keySource: "stored" | "env" | null;
  /** The environment variable the key comes from, when it does. */
  keyVar?: string | null;
  /** A URL-editable preset: the server WAT_API_KEY is set for (WAT_BASE_URL), never the key. */
  envKeyUrl?: string | null;
};
export type Login = "signed-in" | "signed-out" | "unknown";
export type ModelsResult = { ok: true; models: ModelInfo[]; current?: string; login?: Login } | { ok: false; message: string; login?: Login };
export type DetectedAgent = { id: string; name: string; installed: boolean; path: string | null; login: Login; signIn: string; install: string };
export type ModelTarget = { preset: string; baseUrl?: string; api?: ApiKind } | { agent: string };
/** The installed app's `wat` command (mirrors apps/panel/src/main/command.ts). */
export type CommandShell = "zsh" | "bash" | "fish";
export type CommandPlan = {
  available: boolean;
  shell: CommandShell;
  link: { path: string; shown: string; to: string; state: "missing" | "ours" | "stale" | "theirs"; was: string | null; script: boolean };
  hook: { file: string; shown: string; exists: boolean; already: number | null; lines: string[] };
  /** Every rc file that has the hook, $SHELL's first. */
  hooks?: { shell: CommandShell; shown: string; line: number }[];
  /** The shells to offer, $SHELL's first. */
  shells?: CommandShell[];
  shadowed: string | null;
  done: boolean;
  token: string;
};
export type CommandResult = { ok: true; plan: CommandPlan; backup: string | null; did: string[] } | { ok: false; message: string; plan: CommandPlan; did: string[] };
/** The switches of wat's own terminal (the desktop app only); a host shows a row for each one it has. */
export type TerminalPrefs = { autoCatch?: boolean; drawAhead?: boolean; checkClones?: boolean; freshStart?: boolean; notify?: boolean; notifyAfterSec?: number; guardTimeoutSec?: number; shareAsk?: boolean };
/** Where the agent guard's hook goes: the agent's own config file for you, or the project's. */
export type GuardScope = "user" | "project";
/** The coding agents whose hook Settings can add, in the order it shows them. */
export type GuardAgent = AgentId;
/** What "Guard coding agents" would add, and to which file (the same shape as @wat/tools' GuardPlan). */
export type GuardSetupPlan = {
  agent: GuardAgent;
  /** the agent's name, as the row shows it */
  name: string;
  scope: GuardScope; file: string; shown: string; exists: boolean; installed: boolean; stale: boolean; snippet: string; problem: string | null; token: string;
  /** the file is wat's own: removing the hook removes it */
  own: boolean;
  /** what to do in the agent once the hook is in (Codex: trust it in /hooks) */
  after: string | null;
};
export type GuardSetupResult = { ok: true; did: string; plan: GuardSetupPlan } | { ok: false; message: string; plan: GuardSetupPlan };
export type SettingsBridge = TerminalLookBridge & {
  /** Only the desktop app has these: the settings of wat's own terminal. */
  terminalPrefs?(): Promise<TerminalPrefs>;
  setTerminalPrefs?(patch: TerminalPrefs): Promise<TerminalPrefs>;
  /** Only the installed desktop app has these: what putting `wat` in the terminal changes, and doing it. */
  /** Only the desktop app has these: the agent guard's hook in an agent's config file (Claude Code's when no agent is named). */
  guardPlan?(scope?: GuardScope, agent?: GuardAgent): Promise<GuardSetupPlan>;
  installGuard?(scope: GuardScope, token: string, agent?: GuardAgent): Promise<GuardSetupResult>;
  uninstallGuard?(scope: GuardScope, token: string, agent?: GuardAgent): Promise<GuardSetupResult>;
  commandPlan?(shell?: CommandShell): Promise<CommandPlan>;
  installCommand?(shell: CommandShell, token: string, parts: { link: boolean; hook: boolean }): Promise<CommandResult>;
  getProviderState(): Promise<ProviderState>;
  listPresets(): Promise<PresetInfo[]>;
  listModels(target?: ModelTarget): Promise<ModelsResult>;
  setProvider(p: ProviderConfig | null): Promise<{ ok: true; state: ProviderState } | { ok: false; message: string }>;
  setKey(target: { preset: string; baseUrl?: string }, key: string | null): Promise<{ ok: true; keySet: boolean; keyStorage: KeyStorage } | { ok: false; message: string }>;
  testProvider(): Promise<{ ok: boolean; ms: number; message: string }>;
  detectAgents(): Promise<DetectedAgent[]>;
};

export type SettingsProps = {
  bridge: SettingsBridge;
  /** The host can't change anything (the web demo): say why, and keep the saving controls off. */
  readOnly?: ReactNode;
  /** Copy text (an install command) to the clipboard. */
  copy?: (text: string) => Promise<unknown>;
  /** Saved: back to whatever was going on. */
  onDone: () => void;
  /** The done button's words ("Try again" when a screen was waiting for a model). */
  doneLabel?: string;
};

const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const secs = (ms: number) => (ms < 100 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
/** Agents most people have, suggested when none are installed. */
const SUGGESTED = ["claude", "codex", "gemini"];

function sameChoice(a: ProviderConfig | null, b: ProviderConfig | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind === "acp") return b.kind === "acp" && a.agent === b.agent && (a.model ?? "") === (b.model ?? "");
  return b.kind === "api" && a.preset === b.preset && a.model === b.model && (a.baseUrl ?? "") === (b.baseUrl ?? "") && (a.api ?? "") === (b.api ?? "");
}

/** Does what wat uses now match what config.json says? If not, WAT_PROVIDER/WAT_BASE_URL decide. */
function takes(p: ProviderConfig, s: ProviderState): boolean {
  const a = s.active;
  if (!a) return false;
  return p.kind === "acp" ? a.kind === "acp" && a.agent === p.agent : a.kind === "api" && a.preset === p.preset && a.model === p.model;
}
const ENV_WINS = "WAT_PROVIDER or WAT_BASE_URL is set where wat runs, and that wins over settings. Unset it and restart wat.";

/* ---- Drawn bits ---- */

function Doodle({ kind, className }: { kind: "agent" | "key"; className?: string }) {
  const shapes = useMemo(
    () =>
      kind === "agent"
        ? [
            draw.path("M3 6Q3 3 6 3H26Q29 3 29 6V21Q29 24 26 24H6Q3 24 3 21Z", { seed: 41, roughness: 0.6, strokeWidth: 1.6 }),
            draw.path("M8 10L12.5 13.5L8 17", { seed: 42, roughness: 0.4, strokeWidth: 1.8 }),
            draw.line(15, 18, 22, 18, { seed: 43, roughness: 0.4, strokeWidth: 1.8 }),
          ]
        : [
            draw.circle(9, 14, 11, { seed: 44, roughness: 0.6, strokeWidth: 1.6 }),
            draw.circle(8, 14, 2.4, { seed: 45, roughness: 0.2, strokeWidth: 1.2 }),
            draw.path("M14.5 14H29M24 14V19M28 14V18", { seed: 46, roughness: 0.5, strokeWidth: 1.7 }),
          ],
    [kind],
  );
  return (
    <svg viewBox="0 0 32 27" className={cn("h-6 w-7 shrink-0 overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A hand-drawn button. Primary is scribbled in with highlighter; Enter presses it. */
function Btn({ primary, busy, children, className, keyHint = primary, ...rest }: { primary?: boolean; busy?: boolean; keyHint?: boolean; children: ReactNode; className?: string } & React.ComponentProps<"button">) {
  return (
    <InkBox
      as="button"
      type="button"
      fill={primary ? "hatch" : "none"}
      weight={primary ? 2 : 1.5}
      radius={12}
      // (a long label wraps, balanced, in the room the key leaves it; the key sits on its last line)
      className={cn("flex min-h-12 flex-wrap content-center items-baseline-last justify-between gap-x-3 px-5 text-left text-[17px] font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-45", className)}
      data-wat-primary={primary ? "" : undefined}
      aria-busy={busy || undefined}
      {...rest}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 text-balance">
        {busy && <Scribble />}
        {children}
      </span>
      {keyHint && !busy && <span className="text-sm font-normal opacity-60" aria-hidden="true"><ReturnKey /></span>}
    </InkBox>
  );
}

/** Text that acts: small, underlined, pencil-coloured. */
function Link({ className, danger, ...rest }: React.ComponentProps<"button"> & { danger?: boolean }) {
  return <button type="button" className={cn("text-[14px] underline decoration-current/40 underline-offset-4 disabled:opacity-45", danger ? "text-pen" : "text-muted-foreground hover:text-foreground", className)} {...rest} />;
}

/** Arrow keys move between the buttons of a group; Tab enters and leaves it in one step. */
function onRoving(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step && e.key !== "Home" && e.key !== "End") return;
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-roving]:not(:disabled)")];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + step! + items.length) % items.length;
  items.forEach((b, j) => (b.tabIndex = j === next ? 0 : -1));
  items[next]!.focus();
  return items[next]!;
}

function Copy({ text, copy, label = "Copy", className }: { text: string; copy?: (t: string) => Promise<unknown>; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(t);
  }, [state]);
  if (!copy) return null;
  return (
    <InkBox
      as="button"
      type="button"
      radius={7}
      weight={1.2}
      stroke={state === "done" ? "var(--tick)" : undefined}
      className={cn("flex h-7 shrink-0 items-center gap-1 px-2 text-[13px] font-semibold", state === "done" && "text-ok", state === "error" && "text-pen", className)}
      onClick={() =>
        void copy(text).then(
          (r) => setState((r as { ok?: unknown } | undefined)?.ok === false ? "error" : "done"),
          () => setState("error"),
        )
      }
      aria-label={`${label}: ${text}`}
    >
      {state === "done" ? <><Tick size={13} />Copied</> : state === "error" ? "Couldn't copy" : label}
    </InkBox>
  );
}

/** A shell line to run, with a copy button. */
function CommandLine({ text, copy }: { text: string; copy?: (t: string) => Promise<unknown> }) {
  const runnable = !/^see /i.test(text);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 font-mono text-[12px] leading-snug [overflow-wrap:anywhere]">
        {runnable && <span className="select-none opacity-50" aria-hidden="true">$ </span>}
        {text}
      </code>
      {runnable && <Copy text={text} copy={copy} />}
    </div>
  );
}

/** "Run `claude` in a terminal and sign in" → its command, for a copy button. */
const quoted = (s: string) => /`([^`]+)`/.exec(s)?.[1] ?? null;
/** The agent's own sign-in command, when a failed try says it isn't signed in (and names that command). */
const signInCmd = (message: string, agent: DetectedAgent | null) => {
  const cmd = agent && quoted(agent.signIn);
  return cmd && message.includes(`\`${cmd}\``) ? cmd : null;
};

/** A message with `code` spans, drawn as code rather than with its backticks. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return <>{parts.map((p, i) => (i % 2 ? <code key={i} className="font-mono text-[0.9em]">{p}</code> : p))}</>;
}

/**
 * Not signed in: the agent's own sign-in command is the thing to do next, so it is the big button
 * (it copies the command; wat never runs it), and trying again is the small one.
 */
function SignInStep({ cmd, copy, retry, trying }: { cmd: string; copy?: (t: string) => Promise<unknown>; retry: () => void; trying: boolean }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  const doCopy = () =>
    void (copy ?? ((t: string) => navigator.clipboard.writeText(t)))(cmd).then(
      (r) => setState((r as { ok?: unknown } | undefined)?.ok === false ? "error" : "done"),
      () => setState("error"),
    );
  return (
    <div className="flex flex-col gap-2" data-sign-in={cmd}>
      <div className="flex items-center gap-4">
        <Btn primary onClick={doCopy} className="min-w-0 flex-1" aria-label={`Copy ${cmd}`}>
          {state === "done" ? (
            <span className="flex items-center gap-1.5">
              <Tick size={15} /> Copied
            </span>
          ) : (
            <span className="min-w-0 truncate">
              Copy <code className="font-mono text-[0.9em]">{cmd}</code>
            </span>
          )}
        </Btn>
        <Link onClick={retry} disabled={trying}>
          {trying ? "Trying…" : "Try again"}
        </Link>
      </div>
      {/* What to do is already said, once, above; only a copy that failed needs more words. */}
      <p className="text-[13px] text-pen empty:hidden" aria-live="polite">
        {state === "error" && (
          <>
            Couldn't copy. Run <code className="font-mono text-[12px]">{cmd}</code> in a terminal yourself.
          </>
        )}
      </p>
    </div>
  );
}

/* ---- Picking a model ---- */

type Models = { status: "loading" } | { status: "ok"; models: ModelInfo[]; current?: string; login?: Login } | { status: "error"; message: string; login?: Login };
type Row = { id: string | null; label?: string; free?: boolean };

/**
 * A search box over the provider's model list. Arrow keys move, Enter picks; anything typed that
 * isn't in the list can still be used as is (lists are sometimes partial).
 */
function ModelPicker({ state, value, onPick, defaultRow, loadingText, disabled }: { state: Models | undefined; value: string | null; onPick: (id: string | null) => void; defaultRow?: string; loadingText: string; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const models = state?.status === "ok" ? state.models : [];
  const needle = q.trim().toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const hits = needle ? models.filter((m) => m.id.toLowerCase().includes(needle) || m.label?.toLowerCase().includes(needle)) : models;
    const out: Row[] = [];
    if (defaultRow && !needle) out.push({ id: null, label: defaultRow });
    out.push(...hits.slice(0, 200));
    if (needle && !models.some((m) => m.id === q.trim())) out.push({ id: q.trim(), free: true });
    // The saved model stays pickable even when the list doesn't have it.
    if (!needle && value && !models.some((m) => m.id === value)) out.splice(defaultRow ? 1 : 0, 0, { id: value });
    return out;
  }, [models, needle, q, defaultRow, value]);
  const more = needle ? 0 : Math.max(0, models.length - 200);
  useEffect(() => setActive(0), [needle]);
  // Show the chosen model when the list arrives.
  const loaded = state?.status === "ok";
  useLayoutEffect(() => {
    if (!loaded) return;
    const i = rows.findIndex((r) => r.id === value);
    if (i >= 0) listRef.current?.querySelectorAll("[role=option]")[i]?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const move = (to: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, to));
    setActive(n);
    listRef.current?.querySelectorAll("[role=option]")[n]?.scrollIntoView({ block: "nearest" });
  };
  // After a pick the search is cleared (no "Use …" left over for what was typed), and the
  // whole list shows with the picked model in view.
  const picked = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (picked.current === undefined) return;
    const i = rows.findIndex((r) => r.id === picked.current);
    picked.current = undefined;
    if (i >= 0) listRef.current?.querySelectorAll("[role=option]")[i]?.scrollIntoView({ block: "nearest" });
  }, [rows]);
  const pick = (r: Row | undefined) => {
    if (!r) return;
    onPick(r.id);
    picked.current = r.id;
    setQ("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") (e.preventDefault(), move(active + 1));
    else if (e.key === "ArrowUp") (e.preventDefault(), move(active - 1));
    else if (e.key === "PageDown") (e.preventDefault(), move(active + 6));
    else if (e.key === "PageUp") (e.preventDefault(), move(active - 6));
    else if (e.key === "Enter") {
      e.preventDefault();
      pick(rows[active]);
    } else if (e.key === "Escape" && q) {
      // Esc clears the search first; the next one goes back.
      e.preventDefault();
      e.stopPropagation();
      setQ("");
    }
  };
  const optionId = (i: number) => `${listId}-${i}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="text-[15px] font-semibold">Model</label>
        {value && <span className="truncate font-mono text-[12px] text-muted-foreground" title={value}>{value}</span>}
      </div>
      {state?.status === "error" && <p className="text-[14px] leading-snug text-pen" role="alert">{state.message}</p>}
      <InkBox radius={10} weight={1.4} className="flex flex-col overflow-hidden" animate={false}>
        <input
          id={inputId}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          disabled={disabled}
          placeholder={state?.status === "error" ? "Type a model name" : models.length > 8 ? `Search ${models.length} models` : "Search, or type a name"}
          autoComplete="off"
          spellCheck={false}
          className="h-10 w-full border-b border-dashed border-ink-soft/40 bg-transparent px-3 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-[14px] placeholder:text-muted-foreground/80"
        />
        <ul id={listId} role="listbox" aria-label="Models" ref={listRef} className="max-h-[188px] overflow-y-auto py-1">
          {state?.status === "loading" && (
            <li className="flex items-center gap-2 px-3 py-2 text-[14px] text-muted-foreground" aria-live="polite">
              <Scribble size={14} color={SOFT} />
              {loadingText}
            </li>
          )}
          {rows.map((r, i) => {
            const chosen = !r.free && r.id === value;
            return (
              <li
                key={`${r.id}-${i}`}
                id={optionId(i)}
                role="option"
                aria-selected={chosen}
                onMouseMove={() => active !== i && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className={cn(
                  "mx-1 flex min-h-8 items-center gap-2 rounded-md px-2 text-[13px]",
                  i === active && "bg-muted",
                  chosen && "bg-(--hl-wash) font-semibold",
                  disabled && "pointer-events-none opacity-60",
                )}
              >
                <span className="w-4 shrink-0">{chosen && <Tick size={14} />}</span>
                {r.free ? (
                  <span className="min-w-0 truncate">
                    Use <span className="font-mono">“{r.id}”</span>
                  </span>
                ) : r.id === null ? (
                  <span className="min-w-0 truncate font-sans text-[14px]">
                    {r.label}
                    {state?.status === "ok" && state.current && <span className="ml-2 font-mono text-[12px] text-muted-foreground">{state.current}</span>}
                  </span>
                ) : (
                  <>
                    <span className="min-w-0 truncate font-mono">{r.id}</span>
                    {r.label && <span className="ml-auto shrink-0 truncate pl-2 font-sans text-[12px] text-muted-foreground">{r.label}</span>}
                  </>
                )}
              </li>
            );
          })}
          {state?.status === "ok" && !rows.length && <li className="px-3 py-2 text-[14px] text-muted-foreground">It didn't list any.</li>}
          {more > 0 && <li className="px-3 py-1.5 text-[13px] text-muted-foreground">{more} more. Type to narrow down.</li>}
        </ul>
      </InkBox>
    </div>
  );
}

/* ---- The key ---- */

const STORAGE: Record<KeyStorage, string> = {
  keychain: "Kept in the system keychain. It never comes back to this screen.",
  file: "No keyring on this machine, so it's kept in ~/.wat/secrets.json, readable only by you.",
  unavailable: "This machine can't store keys.",
};

function KeyField({ preset, keySet, keySource, keyVar, storage, readOnly, copy, onSave }: {
  preset: PresetInfo; keySet: boolean; keySource: "stored" | "env" | null; keyVar?: string | null; storage: KeyStorage; readOnly: boolean;
  copy?: (t: string) => Promise<unknown>;
  /** null forgets; resolves to an error message, or "" when it worked */
  onSave: (key: string | null) => Promise<string>;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const noteId = useId();
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [forgetArmed, setForgetArmed] = useState(false);
  const [optionalOpen, setOptionalOpen] = useState(false);
  useEffect(() => {
    setReplacing(false);
    setForgetArmed(false);
    setError("");
    setOptionalOpen(false);
  }, [preset.id]);
  useEffect(() => {
    if (!forgetArmed) return;
    const t = setTimeout(() => setForgetArmed(false), 4000);
    return () => clearTimeout(t);
  }, [forgetArmed]);

  const save = async () => {
    const el = ref.current;
    const key = el?.value.trim() ?? "";
    if (!key || busy) return;
    setBusy(true);
    setError("");
    const e = await onSave(key);
    setBusy(false);
    if (e) return setError(e);
    // Handed over: the field forgets it at once.
    if (el) el.value = "";
    setFilled(false);
    setReplacing(false);
  };
  const forget = async () => {
    if (!forgetArmed) return setForgetArmed(true);
    setBusy(true);
    const e = await onSave(null);
    setBusy(false);
    setForgetArmed(false);
    if (e) setError(e);
  };

  // the variable the key comes from now, else the one to set
  const env = (keySource === "env" && keyVar) || preset.keyEnv[0];
  const optional = !preset.needsKey;
  const editing = !keySet || replacing;
  // A local server usually needs no key: the field waits behind a link.
  if (optional && preset.id !== "custom" && !keySet && !optionalOpen)
    return (
      <div>
        <Link onClick={() => setOptionalOpen(true)} disabled={readOnly}>Add a key, if your server wants one</Link>
      </div>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="text-[15px] font-semibold">
          {optional ? "Key, if it needs one" : "API key"}
        </label>
        {preset.keyUrl && editing && (
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="truncate">get one at {hostOf(preset.keyUrl).replace(/^www\./, "")}</span>
            <Copy text={preset.keyUrl} copy={copy} label="Copy link" className="h-6 px-1.5 text-[12px]" />
          </span>
        )}
      </div>
      {editing ? (
        <div className="flex items-stretch gap-2">
          <InkBox radius={10} weight={1.4} className="flex min-w-0 flex-1 items-center" animate={false}>
            <input
              ref={ref}
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              data-1p-ignore=""
              data-lpignore="true"
              aria-describedby={noteId}
              aria-invalid={!!error || undefined}
              disabled={readOnly || busy || storage === "unavailable"}
              placeholder={readOnly ? "Not on the demo machine" : keySource === "env" ? "Paste a different key" : "Paste your key"}
              onChange={(e) => setFilled(!!e.target.value.trim())}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.preventDefault(), void save());
                if (e.key === "Escape" && replacing) (e.preventDefault(), e.stopPropagation(), setReplacing(false));
              }}
              className="h-10 w-full min-w-0 bg-transparent px-3 font-mono text-[14px] tracking-wider outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-muted-foreground/80"
            />
          </InkBox>
          <InkBox as="button" type="button" radius={10} weight={1.5} fill={filled ? "wash" : "none"} tone="var(--hl-wash)" className="flex shrink-0 items-center gap-1.5 px-3.5 text-[15px] font-semibold disabled:opacity-45" onClick={() => void save()} disabled={!filled || busy || readOnly}>
            {busy && <Scribble size={14} />}
            Save
          </InkBox>
        </div>
      ) : (
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1.5 text-[15px] font-semibold text-ok">
            <Tick size={16} />
            {keySource === "env" && env ? <span>From <span className="font-mono text-[13px]">${env}</span></span> : "Key saved"}
          </span>
          <span className="flex-1" />
          <Link onClick={() => (setReplacing(true), setTimeout(() => ref.current?.focus(), 0))} disabled={readOnly || busy}>
            {keySource === "env" ? "Use another" : "Replace"}
          </Link>
          {keySource === "stored" && (
            <Link danger={forgetArmed} onClick={() => void forget()} disabled={readOnly || busy}>
              {forgetArmed ? "Forget it for good?" : "Forget"}
            </Link>
          )}
        </div>
      )}
      <p id={noteId} className={cn("text-[13px] leading-snug", error ? "text-pen" : "text-muted-foreground")} role={error ? "alert" : undefined}>
        {error || (storage === "unavailable" && env ? `This machine can't store keys. Set ${env} instead.` : keySource === "env" && !editing ? `Set where wat runs. A saved key would win over it.` : STORAGE[storage])}
      </p>
    </div>
  );
}

/* ---- Trying a choice ---- */

type Trial = { key: string; phase: "testing"; started: number } | { key: string; phase: "ok"; ms: number } | { key: string; phase: "failed"; message: string };

function useTicker(on: boolean, ms = 100): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

/** The duck with a stopwatch: writing while it waits, a hop and the time when it answers. */
function TrialNote({ trial }: { trial: Trial }) {
  const now = useTicker(trial.phase === "testing");
  const state = trial.phase === "testing" ? "writing" : trial.phase === "ok" ? "happy" : "worried";
  return (
    <div className="flex items-center gap-3 animate-[wat-row-open_260ms_both]" role="status" aria-live="polite" data-trial={trial.phase}>
      <div className="flex w-16 shrink-0 justify-center pt-2">
        <Mascot state={state} size={56} />
      </div>
      {trial.phase === "failed" ? (
        <p className="min-w-0 flex-1 text-[14px] leading-snug text-pen [overflow-wrap:anywhere]">
          <Rich text={trial.message} />
        </p>
      ) : (
        <div className="flex min-w-0 flex-col">
          <span className="text-[28px] leading-none font-extrabold tabular-nums">
            {trial.phase === "ok" ? <Underline>{secs(trial.ms)}</Underline> : secs(Math.max(0, now - trial.started))}
          </span>
          <span className="mt-1 text-[14px] text-muted-foreground">
            {trial.phase === "testing" ? "waiting for its first word" : trial.ms > 6000 ? "to its first word. It thinks a while." : "to its first word"}
          </span>
        </div>
      )}
    </div>
  );
}

/* ---- The screen ---- */

type Done = { name: string; model: string | null; ms: number | null };

export function Settings({ bridge, readOnly, copy, onDone, doneLabel = "Back to it" }: SettingsProps) {
  const [ps, setPs] = useState<ProviderState | null>(null);
  const [presets, setPresets] = useState<PresetInfo[] | null>(null);
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [loadError, setLoadError] = useState("");
  // Read-only (the demo) picks nothing: what draws there is the note's to say, and the tabs are
  // only the choices the app would offer.
  const browsing = !!readOnly;
  const [tab, setTab] = useState<"acp" | "api" | null>(browsing ? null : "acp");

  // agent side
  const [agent, setAgent] = useState<string | null>(null);
  const [agentModel, setAgentModel] = useState<string | null>(null);
  const [showInstall, setShowInstall] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [looking, setLooking] = useState(false);

  // key side
  const [presetId, setPresetId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [urlDraft, setUrlDraft] = useState("");
  const [api, setApi] = useState<ApiKind>("chat");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [keys, setKeys] = useState<Record<string, { set: boolean; source: "stored" | "env" | null; keyVar?: string | null }>>({});

  const [models, setModels] = useState<Record<string, Models>>({});
  const [trial, setTrial] = useState<Trial | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const tabsRef = useRef<HTMLDivElement>(null);

  // Load once: what wat uses now, the providers it knows, the agents on this machine.
  useEffect(() => {
    let live = true;
    Promise.all([bridge.getProviderState(), bridge.listPresets(), bridge.detectAgents()]).then(
      ([s, p, a]) => {
        if (!live) return;
        setPs(s);
        setPresets(p);
        setAgents(a);
        setKeys(
          Object.fromEntries([
            ...p.map((x) => [keyRef(x.id, x.editableUrl ? x.baseUrl : ""), { set: x.keySet, source: x.keySource, keyVar: x.keyVar ?? null }] as const),
            // WAT_API_KEY, for the server WAT_BASE_URL names (a Custom URL, say)
            ...p.filter((x) => x.editableUrl && x.envKeyUrl).map((x) => [keyRef(x.id, x.envKeyUrl!), { set: true, source: "env" as const, keyVar: "WAT_API_KEY" }] as const),
          ]),
        );
        if (browsing) return;
        const prov = s.provider;
        if (prov?.kind === "acp") {
          setTab("acp");
          setAgent(prov.agent);
          setAgentModel(prov.model ?? null);
        } else if (prov?.kind === "api" || (s.active?.kind === "api" && (s.active.preset || s.active.baseUrl))) {
          setTab("api");
          const id = prov?.kind === "api" ? prov.preset : s.active?.kind === "api" ? (s.active.preset ?? "custom") : "custom";
          const pi = p.find((x) => x.id === id);
          const url = prov?.kind === "api" ? (prov.baseUrl ?? pi?.baseUrl ?? "") : s.active?.kind === "api" ? s.active.baseUrl : "";
          setPresetId(id);
          if (pi?.editableUrl) {
            setUrls((u) => ({ ...u, [id]: url }));
            setUrlDraft(url);
          }
          const model = prov?.kind === "api" ? prov.model : s.active?.kind === "api" ? s.active.model : "";
          if (model) setChosen((c) => ({ ...c, [id]: model }));
          if (prov?.kind === "api" && prov.api) setApi(prov.api);
          if (prov?.kind === "api") setKeys((k) => ({ ...k, [keyRef(id, pi?.editableUrl ? url : "")]: { set: s.keySet, source: s.keySource === "config-file" ? null : s.keySource } }));
        } else setTab(a.some((x) => x.installed) ? "acp" : "api");
      },
      (e) => live && setLoadError(msg(e)),
    );
    return () => void (live = false);
  }, [bridge, browsing]);

  // Focus lands on the chosen tab, so Tab and arrows go on from there.
  const loaded = !!ps && !!presets && !!agents;
  useEffect(() => {
    const tabs = tabsRef.current;
    if (loaded) (tabs?.querySelector<HTMLButtonElement>("[aria-selected=true]") ?? tabs?.querySelector<HTMLButtonElement>("[role=tab]"))?.focus({ preventScroll: true });
  }, [loaded]);

  const loadModels = useCallback(
    async (ref: string, target: ModelTarget) => {
      setModels((m) => ({ ...m, [ref]: { status: "loading" } }));
      let r: ModelsResult;
      try {
        r = await bridge.listModels(target);
      } catch (e) {
        r = { ok: false, message: msg(e) };
      }
      setModels((m) => ({ ...m, [ref]: r.ok ? { status: "ok", models: r.models, current: r.current, login: r.login } : { status: "error", message: r.message, login: r.login } }));
    },
    [bridge],
  );

  const preset = presets?.find((p) => p.id === presetId) ?? null;
  const url = preset?.editableUrl ? normalizeBaseUrl(urls[preset.id] ?? preset.baseUrl) : (preset?.baseUrl ?? "");
  const urlProblem = preset?.editableUrl ? (url ? checkBaseUrl(url) : "Add the server's URL, like https://host/v1.") : null;
  type KeyInfo = { set: boolean; source: "stored" | "env" | null; keyVar?: string | null };
  const keyInfo: KeyInfo = preset ? (keys[keyRef(preset.id, preset.editableUrl ? url : "")] ?? { set: false, source: null }) : { set: false, source: null };
  const apiTarget: ModelTarget | null = preset ? { preset: preset.id, ...(preset.editableUrl ? { baseUrl: url } : {}), ...(preset.id === "custom" ? { api } : {}) } : null;
  const apiRef = apiTarget ? `api:${JSON.stringify(apiTarget)}` : "";
  const canList = !!preset && !urlProblem && (!preset.needsKey || keyInfo.set);
  useEffect(() => {
    if (tab === "api" && canList && apiTarget && !models[apiRef]) void loadModels(apiRef, apiTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, canList, apiRef]);

  const agentInfo = agents?.find((a) => a.id === agent) ?? null;
  const agentRef = agent ? `acp:${agent}` : "";
  const pickAgent = (id: string) => {
    setAgent(id);
    if (id !== agent) setAgentModel(ps?.provider?.kind === "acp" && ps.provider.agent === id ? (ps.provider.model ?? null) : null);
    // Listing an agent's models starts it for a moment (no prompt), so only when it's picked.
    if (!models[`acp:${id}`] || models[`acp:${id}`]!.status === "error") void loadModels(`acp:${id}`, { agent: id });
  };

  const apiModel = preset ? (chosen[preset.id] ?? null) : null;
  const candidate: ProviderConfig | null =
    tab === "acp"
      ? agentInfo?.installed
        ? { kind: "acp", agent: agentInfo.id, ...(agentModel ? { model: agentModel } : {}) }
        : null
      : preset && apiModel && !urlProblem && (keyInfo.set || !preset.needsKey)
        ? { kind: "api", preset: preset.id, model: apiModel, ...(preset.editableUrl && url !== preset.baseUrl ? { baseUrl: url } : {}), ...(preset.id === "custom" ? { api } : {}) }
        : null;
  const candidateKey = candidate ? JSON.stringify(candidate) : "";
  const hint =
    tab === "acp"
      ? !agent ? "Pick an agent." : !agentInfo?.installed ? "Install it first." : ""
      : !preset ? "Pick a provider." : urlProblem ? (urlDraft.trim() ? "" : "Add the server's URL.") : preset.needsKey && !keyInfo.set ? "Add a key first." : !apiModel ? "Pick a model." : "";
  const nameOf = (p: ProviderConfig) =>
    p.kind === "acp" ? (agents?.find((a) => a.id === p.agent)?.name ?? p.agent) : p.preset === "custom" ? hostOf(p.baseUrl ?? url) : (presets?.find((x) => x.id === p.preset)?.label ?? p.preset);
  const current = trial && trial.key === candidateKey ? trial : null;
  // A failed try that says the agent isn't signed in, naming its own sign-in command.
  const signIn = current?.phase === "failed" && candidate?.kind === "acp" ? signInCmd(current.message, agentInfo) : null;
  useEffect(() => setSaveError(""), [candidateKey]);
  // The trial's answer (and the button that keeps it) comes into view, however far down it is.
  const actionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!current) return;
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    actionsRef.current?.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
  }, [current?.phase, current?.key]);

  // One trial at a time: each one points wat at its choice and puts the old one back.
  const trying = trial?.phase === "testing";
  const tryIt = async () => {
    if (!candidate || readOnly || trying) return;
    const key = candidateKey;
    const prev = ps?.provider ?? null;
    setTrial({ key, phase: "testing", started: Date.now() });
    const put = await bridge.setProvider(candidate).catch((e) => ({ ok: false as const, message: msg(e) }));
    if (!put.ok) return setTrial({ key, phase: "failed", message: put.message });
    let result: { ok: boolean; ms: number; message: string };
    if (!takes(candidate, put.state)) result = { ok: false, ms: 0, message: put.state.ready ? ENV_WINS : (put.state.problem ?? "That didn't take.") };
    else {
      try {
        result = await bridge.testProvider();
      } catch (e) {
        result = { ok: false, ms: 0, message: msg(e) };
      }
    }
    // A dry run: whatever was chosen before comes back.
    if (!sameChoice(prev, candidate)) await bridge.setProvider(prev).catch(() => {});
    setTrial(result.ok ? { key, phase: "ok", ms: result.ms } : { key, phase: "failed", message: result.message });
    setMood(result.ok ? "happy" : "worried");
  };

  const use = async () => {
    if (!candidate || readOnly || saving) return;
    setSaving(true);
    setSaveError("");
    const r = await bridge.setProvider(candidate).catch((e) => ({ ok: false as const, message: msg(e) }));
    setSaving(false);
    if (!r.ok) return setSaveError(r.message);
    setPs(r.state);
    setDone({ name: nameOf(candidate), model: candidate.model ?? null, ms: current?.phase === "ok" ? current.ms : null });
    setMood("happy");
  };

  const saveKey = async (key: string | null): Promise<string> => {
    if (!preset) return "Pick a provider first.";
    const target = { preset: preset.id, ...(preset.editableUrl ? { baseUrl: url } : {}) };
    const r = await bridge.setKey(target, key).catch((e) => ({ ok: false as const, message: msg(e) }));
    if (!r.ok) return r.message;
    // With no saved key, the environment's is used again, if there is one for this server.
    const info = presets?.find((p) => p.id === preset.id);
    let envUrl = false;
    try {
      envUrl = !!preset.editableUrl && !!info?.envKeyUrl && normalizeBaseUrl(url) === info.envKeyUrl;
    } catch {
      envUrl = false;
    }
    const fallback = envUrl ? "WAT_API_KEY" : info?.keySource === "env" && !preset.editableUrl ? (info.keyVar ?? null) : undefined;
    setKeys((k) => ({ ...k, [keyRef(preset.id, preset.editableUrl ? url : "")]: r.keySet ? { set: true, source: "stored" } : fallback !== undefined ? { set: true, source: "env", keyVar: fallback } : { set: false, source: null } }));
    // A new key may see a different list (or any list at all).
    // (The first list for a provider that needed the key loads by itself once the key is set.)
    if (apiTarget && models[apiRef] && (r.keySet || !preset.needsKey)) void loadModels(apiRef, apiTarget);
    if (ps) setPs({ ...ps, keyStorage: r.keyStorage });
    // What wat uses now may have changed with the key (the provider in use, or a problem it had).
    void bridge.getProviderState().then(setPs, () => {});
    return "";
  };

  /* ---- Saved ---- */
  if (done)
    return (
      <Page className="pt-2" data-settings="saved">
        <header className="flex items-end justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Tick size={30} className="-mb-1" />
            <Title>Saved.</Title>
          </div>
          <svg viewBox="-40 -60 90 64" className="h-14 w-20 shrink-0" aria-hidden="true">
            <Duck mood="happy" seed={21} />
          </svg>
        </header>
        <InkBox radius={12} weight={1.6} className="flex flex-col gap-1 px-4 py-3.5">
          <span className="text-[14px] text-muted-foreground">wat draws with</span>
          <span className="text-[22px] leading-tight font-bold">{done.name}</span>
          {done.model && <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{done.model}</span>}
        </InkBox>
        {done.ms != null && (
          <p className="flex items-center gap-2 text-[15px]">
            <Tick size={16} />
            First word in <b className="tabular-nums">{secs(done.ms)}</b>
          </p>
        )}
        <div className="flex items-center gap-4">
          <Btn primary onClick={onDone} className="flex-1" autoFocus>
            {doneLabel}
          </Btn>
          <Link onClick={() => (setDone(null), setTrial(null))}>Change</Link>
        </div>
        {!readOnly && bridge.commandPlan && bridge.installCommand && <TerminalSetup plan={bridge.commandPlan} install={bridge.installCommand} onlyIfNeeded />}
      </Page>
    );

  if (loadError)
    return (
      <Page className="pt-2" role="alert">
        <Title>Settings didn't load.</Title>
        <Lede>{loadError}</Lede>
      </Page>
    );

  const envDecides = !!ps?.provider && !!ps.active && !takes(ps.provider, ps);
  const installed = (agents ?? []).filter((a) => a.installed).sort((a, b) => Number(b.login === "signed-in") - Number(a.login === "signed-in"));
  const missing = (agents ?? []).filter((a) => !a.installed);
  const suggested = installed.length ? [] : missing.filter((a) => SUGGESTED.includes(a.id));
  const others = missing.filter((a) => !suggested.includes(a));
  const am = agentRef ? models[agentRef] : undefined;
  const tabId = (t: string) => `wat-settings-${t}`;

  return (
    <Page className="pt-2 pb-2" data-settings={tab ?? "none"}>
      <div className="flex flex-col gap-1.5">
        <Title>Who draws your screens?</Title>
        <Now ps={ps} pending={candidate && !readOnly ? nameOf(candidate) : null} />
      </div>

      {readOnly && (
        <InkBox dashed radius={10} weight={1.3} className="px-3.5 py-2.5 text-[14px] leading-snug" role="note">
          {readOnly}
        </InkBox>
      )}
      {envDecides && !readOnly && <p className="text-[14px] leading-snug text-pen" role="note">{ENV_WINS}</p>}

      {/* The two ways in. */}
      <div role="tablist" aria-label="Where the model comes from" className="grid grid-cols-2 gap-3" ref={tabsRef} onKeyDown={(e) => onRoving(e)?.click()}>
        {(
          [
            ["acp", "agent", "An agent you're signed into"],
            ["api", "key", "Your own API key"],
          ] as const
        ).map(([t, doodle, label]) => {
          const on = tab === t;
          return (
            <InkBox
              key={t}
              as="button"
              type="button"
              role="tab"
              id={tabId(t)}
              aria-selected={on}
              aria-controls={`${tabId(t)}-panel`}
              tabIndex={on || (!tab && t === "acp") ? 0 : -1}
              data-roving=""
              fill={on ? "hatch" : "none"}
              weight={on ? 2 : 1.3}
              stroke={on ? INK : "color-mix(in srgb, var(--ink-soft) 70%, transparent)"}
              radius={14}
              className={cn("flex min-h-[84px] flex-col items-start justify-between gap-2 px-3.5 py-3 text-left transition-transform duration-100 active:translate-y-px", !on && "text-muted-foreground hover:text-foreground")}
              onClick={() => {
                if (t !== tab) setTab(t);
              }}
            >
              <Doodle kind={doodle} />
              <span className="text-[16px] leading-tight font-semibold">{label}</span>
            </InkBox>
          );
        })}
      </div>

      {!loaded ? (
        <div className="flex flex-col gap-3" aria-hidden="true">
          <InkSkeleton w="70%" h={16} />
          <InkSkeleton w="45%" h={16} />
          <InkSkeleton w="60%" h={16} />
        </div>
      ) : tab === "acp" ? (
        <section id={`${tabId("acp")}-panel`} role="tabpanel" aria-labelledby={tabId("acp")} className="flex flex-col gap-4">
          {installed.length ? (
            <div role="group" aria-label="Agents on this machine" className="grid grid-cols-2 gap-2.5" onKeyDown={onRoving}>
              {installed.map((a, i) => {
                const on = a.id === agent;
                // What the agent itself said about its login, and only that: "installed" when it didn't say.
                const said = (models[`acp:${a.id}`] as { login?: Login } | undefined)?.login;
                const ready = a.login === "signed-in" || (models[`acp:${a.id}`]?.status === "ok" && said === "signed-in");
                const triedOut = current?.phase === "failed" && candidate?.kind === "acp" && candidate.agent === a.id && !!signInCmd(current.message, a);
                const out = !ready && (said === "signed-out" || triedOut);
                return (
                  <InkBox
                    key={a.id}
                    as="button"
                    type="button"
                    aria-pressed={on}
                    tabIndex={on || (!agent && i === 0) ? 0 : -1}
                    data-roving=""
                    fill={on ? "hatch" : "none"}
                    weight={on ? 2 : 1.4}
                    radius={12}
                    className="flex min-h-14 items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-transform duration-100 active:translate-y-px"
                    onClick={() => pickAgent(a.id)}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[16px] leading-tight font-semibold">{a.name}</span>
                      <span className={cn("text-[13px]", on ? "text-foreground/75" : "text-muted-foreground")}>{ready ? "signed in" : out ? "not signed in" : "installed"}</span>
                    </span>
                    {ready && <Tick size={18} />}
                  </InkBox>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <svg viewBox="-40 -58 90 62" className="h-12 w-[70px] shrink-0" aria-hidden="true">
                <Duck mood="wat" seed={31} />
              </svg>
              <p className="text-[16px] leading-snug">No agents on this machine yet. Install one and sign in, or use a key.</p>
            </div>
          )}

          {agentInfo?.installed && (
            <AgentDetail
              agent={agentInfo}
              state={am}
              value={agentModel}
              onPick={setAgentModel}
              copy={copy}
              tried={current?.phase === "failed" && candidate?.kind === "acp"}
              retry={() => void loadModels(agentRef, { agent: agentInfo.id })}
              fetch={() => void loadModels(agentRef, { agent: agentInfo.id })}
            />
          )}

          {suggested.length > 0 && (
            <ul className="flex flex-col gap-2.5">
              {suggested.map((a) => (
                <InkBox as="li" key={a.id} dashed radius={12} weight={1.3} className="flex flex-col gap-1.5 px-3.5 py-2.5">
                  <span className="text-[16px] font-semibold">{a.name}</span>
                  <CommandLine text={a.install} copy={copy} />
                </InkBox>
              ))}
            </ul>
          )}

          {others.length > 0 && installed.length > 0 && !showOthers && (
            <div>
              <Link onClick={() => setShowOthers(true)} aria-expanded={false}>
                {others.length} more agents wat can use
              </Link>
            </div>
          )}
          {others.length > 0 && (!installed.length || showOthers) && (
            <div className="flex flex-col gap-2">
              <span className="text-[13px] text-muted-foreground">{installed.length ? "Others wat can use" : "More agents"}</span>
              <div role="group" aria-label="Agents to install" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
                {others.map((a, i) => (
                  <InkBox
                    key={a.id}
                    as="button"
                    type="button"
                    dashed
                    radius={8}
                    weight={1.1}
                    stroke="color-mix(in srgb, var(--ink-soft) 75%, transparent)"
                    fill={showInstall === a.id ? "wash" : "none"}
                    tone="var(--muted)"
                    aria-expanded={showInstall === a.id}
                    tabIndex={i === 0 ? 0 : -1}
                    data-roving=""
                    className="px-2.5 py-1 text-[13px] text-muted-foreground hover:text-foreground"
                    onClick={() => setShowInstall((s) => (s === a.id ? null : a.id))}
                  >
                    {a.name}
                  </InkBox>
                ))}
              </div>
              {showInstall && (
                <div className="animate-[wat-row-open_200ms_both] px-1">
                  <CommandLine text={missing.find((a) => a.id === showInstall)?.install ?? ""} copy={copy} />
                </div>
              )}
            </div>
          )}

          {!installed.length && (
            <div className="flex items-center gap-4">
              <Link
                disabled={looking}
                onClick={async () => {
                  setLooking(true);
                  const a = await bridge.detectAgents().catch(() => agents ?? []);
                  setAgents(a);
                  setLooking(false);
                }}
              >
                {looking ? "Looking…" : "Look again"}
              </Link>
              <Link onClick={() => setTab("api")}>Use a key instead</Link>
            </div>
          )}
        </section>
      ) : tab === "api" ? (
        <section id={`${tabId("api")}-panel`} role="tabpanel" aria-labelledby={tabId("api")} className="flex flex-col gap-4">
          <div role="group" aria-label="Providers" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
            {(presets ?? []).map((p, i) => {
              const on = p.id === presetId;
              const has = keys[keyRef(p.id, p.editableUrl ? p.baseUrl : "")]?.set;
              return (
                <InkBox
                  key={p.id}
                  as="button"
                  type="button"
                  aria-pressed={on}
                  tabIndex={on || (!presetId && i === 0) ? 0 : -1}
                  data-roving=""
                  fill={on ? "hatch" : "none"}
                  weight={on ? 1.8 : 1.15}
                  stroke={on ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
                  radius={8}
                  className="flex min-h-8 items-center gap-1 px-2.5 py-0.5 text-[14px] transition-transform duration-100 active:translate-y-px"
                  onClick={() => {
                    if (on) return;
                    setPresetId(p.id);
                    if (p.editableUrl) setUrlDraft(urls[p.id] ?? p.baseUrl);
                  }}
                  title={has ? `${p.label}: key saved` : p.label}
                >
                  {p.label}
                  {has && <Tick size={12} />}
                </InkBox>
              );
            })}
          </div>

          {preset && (
            <div className="flex flex-col gap-4" key={preset.id}>
              {preset.editableUrl && (
                <UrlField
                  value={urlDraft}
                  onChange={setUrlDraft}
                  onCommit={() => setUrls((u) => ({ ...u, [preset.id]: normalizeBaseUrl(urlDraft) }))}
                  problem={urlDraft && normalizeBaseUrl(urlDraft) === url ? urlProblem : null}
                  placeholder={preset.baseUrl || "https://host/v1"}
                  disabled={!!readOnly}
                />
              )}
              {preset.id === "custom" && (
                <div className="flex flex-col gap-2">
                  <span className="text-[15px] font-semibold" id="wat-api-kind">It speaks</span>
                  <div role="group" aria-labelledby="wat-api-kind" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
                    {(
                      [
                        ["chat", "/chat/completions", "OpenAI chat completions"],
                        ["responses", "/responses", "OpenAI responses"],
                        ["anthropic", "/messages", "Anthropic messages"],
                      ] as const
                    ).map(([k, path, label]) => (
                      <InkBox
                        key={k}
                        as="button"
                        type="button"
                        aria-pressed={api === k}
                        aria-label={label}
                        title={label}
                        tabIndex={api === k ? 0 : -1}
                        data-roving=""
                        fill={api === k ? "hatch" : "none"}
                        weight={api === k ? 1.8 : 1.15}
                        stroke={api === k ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
                        radius={8}
                        className="min-h-8 px-2.5 py-0.5 font-mono text-[12px]"
                        onClick={() => setApi(k)}
                      >
                        {path}
                      </InkBox>
                    ))}
                  </div>
                </div>
              )}
              <KeyField preset={preset} keySet={keyInfo.set} keySource={keyInfo.source} keyVar={keyInfo.keyVar} storage={ps?.keyStorage ?? "unavailable"} readOnly={!!readOnly} copy={copy} onSave={saveKey} />
              {canList || apiModel ? (
                <ModelPicker
                  state={canList ? models[apiRef] : undefined}
                  value={apiModel}
                  onPick={(id) => id && setChosen((c) => ({ ...c, [preset.id]: id }))}
                  loadingText={`Asking ${preset.id === "custom" ? hostOf(url) : preset.label} for its models…`}
                />
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {/* Try it, then keep it. */}
      {loaded && (
        <div className="flex scroll-mb-4 flex-col gap-3 pt-1" ref={actionsRef}>
          {current && <TrialNote trial={current} />}
          {readOnly ? null : signIn ? (
            <SignInStep cmd={signIn} copy={copy} retry={() => void tryIt()} trying={trying} />
          ) : current?.phase === "ok" ? (
            <div className="flex items-center gap-4">
              <Btn primary onClick={() => void use()} busy={saving} disabled={saving} className="flex-1">
                Use {candidate ? nameOf(candidate) : ""}
              </Btn>
              <Link onClick={() => void tryIt()} disabled={trying}>Try again</Link>
            </div>
          ) : !candidate ? null : (
            <div className="flex items-center gap-4">
              <Btn primary onClick={() => void tryIt()} disabled={trying} busy={trying} className="flex-1">
                {trying ? "Trying…" : current?.phase === "failed" ? "Try again" : "Try it"}
              </Btn>
              {current?.phase === "failed" && (
                <Link onClick={() => void use()} disabled={saving}>
                  Save anyway
                </Link>
              )}
            </div>
          )}
          {!candidate && hint && !readOnly && !(tab === "acp" && !installed.length) && <p className="text-[14px] text-muted-foreground">{hint}</p>}
          {saveError && <p className="text-[14px] text-pen" role="alert">{saveError}</p>}
        </div>
      )}

      {!readOnly && bridge.commandPlan && bridge.installCommand && <TerminalSetup plan={bridge.commandPlan} install={bridge.installCommand} />}
      {!readOnly && bridge.terminalPrefs && bridge.setTerminalPrefs && <TerminalSwitches get={bridge.terminalPrefs} set={bridge.setTerminalPrefs} />}
      {!readOnly && bridge.terminalPrefs && bridge.setTerminalPrefs && bridge.terminalLook && (
        <TerminalLook get={bridge.terminalPrefs} set={(p) => bridge.setTerminalPrefs!(p as TerminalPrefs)} info={bridge.terminalLook} ghostty={bridge.ghosttyLook} />
      )}
      {!readOnly && bridge.guardPlan && bridge.installGuard && bridge.uninstallGuard && (
        <GuardSetup plan={bridge.guardPlan} install={bridge.installGuard} uninstall={bridge.uninstallGuard} prefs={bridge.terminalPrefs} setPrefs={bridge.setTerminalPrefs} />
      )}
    </Page>
  );
}

/* ---- wat's terminal: its own switches (the desktop app only) ---- */

/** One switch: a box to tick, what it is, and a line on what it does. Saved the moment it changes. */
function Switch({ name, on, onChange, title, children, disabled }: { name: string; on: boolean; onChange: (on: boolean) => void; title: string; children: ReactNode; disabled?: boolean }) {
  return (
    <li className={cn("flex items-start gap-2.5", disabled && "opacity-50")} data-terminal-pref={name} data-on={on}>
      <InkCheck checked={on} onChange={() => onChange(!on)} label={title} disabled={disabled} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[15px] leading-snug font-medium">{title}</span>
        <span className="text-[13px] leading-snug text-muted-foreground text-pretty">{children}</span>
      </div>
    </li>
  );
}

/** A small box for a whole number of seconds, written in the line that explains it. Saved on leaving it, or Enter. */
function Seconds({ value, onChange, disabled, min = 1, max = 3600, label = "Seconds a command runs before wat tells you it finished", name = "notify" }: { value: number; onChange: (n: number) => void; disabled?: boolean; min?: number; max?: number; label?: string; name?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => {
    const n = Math.round(Number(text));
    const next = Math.min(max, Math.max(min, n));
    if (text.trim() && Number.isFinite(n) && next !== value) onChange(next);
    else setText(String(value));
  };
  return (
    <input
      value={text}
      inputMode="numeric"
      aria-label={label}
      data-terminal-seconds={name === "notify" ? "" : name}
      disabled={disabled}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())}
      className="mx-0.5 inline-block h-[22px] w-[44px] rounded-[5px] border border-dashed border-ink-soft/60 bg-transparent text-center font-mono text-[12px] text-foreground outline-none focus:border-solid focus:border-ink"
    />
  );
}

function TerminalSwitches({ get, set }: { get: NonNullable<SettingsBridge["terminalPrefs"]>; set: NonNullable<SettingsBridge["setTerminalPrefs"]> }) {
  const [prefs, setPrefs] = useState<TerminalPrefs | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => void get().then(setPrefs, () => setPrefs(null)), [get]);
  if (!prefs) return null;
  const change = (patch: TerminalPrefs) => {
    setPrefs((p) => ({ ...p, ...patch }));
    setProblem(null);
    set(patch).then(setPrefs, (e) => (setProblem(msg(e)), void get().then(setPrefs, () => {})));
  };
  return (
    <section className="flex flex-col gap-3 border-t border-dashed border-current/15 pt-4" aria-label="wat's terminal" data-terminal-prefs="">
      <h2 className="text-[17px] font-semibold">wat's terminal</h2>
      <ul className="flex flex-col gap-3">
        {prefs.autoCatch !== undefined && (
          <Switch name="autoCatch" on={prefs.autoCatch} onChange={(on) => change({ autoCatch: on })} title="Catch failed commands">
            A duck stands beside a command that failed. Click it, or press <span className="font-mono text-[12px] whitespace-nowrap">{MOD_KEY}.</span>, for the fix.
          </Switch>
        )}
        {prefs.drawAhead !== undefined && (
          <Switch name="drawAhead" on={!!prefs.autoCatch && prefs.drawAhead} onChange={(on) => change({ drawAhead: on })} title="Draw the fix ahead" disabled={!prefs.autoCatch}>
            The screen is drawn while you read the error, so it opens at once. Each caught failure asks your model once, with exactly what typing <code className="font-mono text-[12px]">wat</code> would send. Off: nothing is asked until you open the duck.
          </Switch>
        )}
        {prefs.checkClones !== undefined && (
          <Switch name="checkClones" on={prefs.checkClones} onChange={(on) => change({ checkClones: on })} title="Look inside what you clone">
            After <code className="font-mono text-[12px]">git clone</code> finishes here, the duck reads the new folder's files for anything that runs on its own, and stands beside the clone when it finds some. It squeaks when something starts as soon as you open the folder or start an agent in it. The read stays on this machine.
          </Switch>
        )}
        {prefs.notify !== undefined && (
          <Switch name="notify" on={prefs.notify} onChange={(on) => change({ notify: on })} title="Tell me when a long command finishes">
            A notification when a command that ran for{" "}
            <Seconds value={prefs.notifyAfterSec ?? 10} disabled={!prefs.notify} onChange={(n) => change({ notifyAfterSec: n })} />{" "}
            seconds or more ends while you are somewhere else: another window, or another tab. Not for editors, pagers or ssh.
          </Switch>
        )}
        {prefs.freshStart !== undefined && (
          <Switch name="freshStart" on={prefs.freshStart} onChange={(on) => change({ freshStart: on })} title="Fresh start">
            Open with one new tab at home, instead of the tabs you had open and their folders.
          </Switch>
        )}
        {prefs.shareAsk !== undefined && (
          <Switch name="shareAsk" on={prefs.shareAsk} onChange={(on) => change({ shareAsk: on })} title="Ask where to save share cards">
            A share card (the picture of a fix, from "share card" under it) is saved to your Downloads folder and copied. On: wat asks where each time.
          </Switch>
        )}
      </ul>
      {problem && <p className="text-[14px] text-pen" role="alert">{problem}</p>}
    </section>
  );
}

/* ---- Guard coding agents (the desktop app only) ---- */

/**
 * Puts wat's guard hook in a coding agent's own config file, or takes it out: one row per agent.
 * Nothing is written until that agent's file has been named and the exact JSON shown, and then
 * only on the button under it. Removing takes out what was added and nothing else.
 */
function GuardSetup({ plan: getPlan, install, uninstall, prefs: getPrefs, setPrefs }: {
  plan: NonNullable<SettingsBridge["guardPlan"]>;
  install: NonNullable<SettingsBridge["installGuard"]>;
  uninstall: NonNullable<SettingsBridge["uninstallGuard"]>;
  prefs?: SettingsBridge["terminalPrefs"];
  setPrefs?: SettingsBridge["setTerminalPrefs"];
}) {
  const [scope, setScope] = useState<GuardScope>("user");
  const [plans, setPlans] = useState<Partial<Record<GuardAgent, GuardSetupPlan>> | null>(null);
  const [asking, setAsking] = useState<{ agent: GuardAgent; what: "add" | "remove" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ agent: GuardAgent; ok: boolean; text: string } | null>(null);
  const [wait, setWait] = useState<number | null>(null);
  const rows = useRef<Partial<Record<GuardAgent, HTMLElement | null>>>({});
  // (a scope switched while plans load: only the last one asked for is shown)
  const asked = useRef(0);
  const loadAll = useCallback(
    (sc: GuardScope) => {
      const n = ++asked.current;
      return Promise.all(AGENT_IDS.map((id) => getPlan(sc, id).then((p) => [id, p] as const, () => null))).then((got) => {
        if (n === asked.current) setPlans(Object.fromEntries(got.filter((g) => g !== null)));
      });
    },
    [getPlan],
  );
  const loadOne = (agent: GuardAgent) => getPlan(scope, agent).then((p) => setPlans((ps) => ({ ...ps, [agent]: p })), () => {});
  useEffect(() => void loadAll("user"), [loadAll]);
  const going = useRef(false);
  // The button that was pressed goes as the question opens or closes. Focus moves to the question,
  // or back to the row's own button, so Settings stays where it is (focus that drops is picked up
  // at the top of the page).
  const last = useRef(asking);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = asking;
    if (was?.agent === asking?.agent && was?.what === asking?.what) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = rows.current[(asking ?? was)!.agent];
    if (asking) row?.querySelector<HTMLElement>("[data-guard-asking]")?.focus({ preventScroll: true });
    else row?.querySelector<HTMLElement>("[data-guard-remove],[data-guard-open]")?.focus();
  }, [asking]);
  useEffect(() => void getPrefs?.().then((p) => setWait(p.guardTimeoutSec ?? null), () => {}), [getPrefs]);
  const shown = AGENT_IDS.filter((id) => plans?.[id]);
  if (!plans || !shown.length) return null;

  const go = async () => {
    const now = asking && plans[asking.agent];
    if (!asking || !now || going.current) return;
    going.current = true;
    setBusy(true);
    try {
      const r = await (asking.what === "add" ? install : uninstall)(now.scope, now.token, asking.agent);
      setPlans((ps) => ({ ...ps, [asking.agent]: r.plan }));
      setSaid(r.ok ? { agent: asking.agent, ok: true, text: r.did } : { agent: asking.agent, ok: false, text: r.message });
      if (r.ok) setAsking(null);
    } catch (e) {
      setSaid({ agent: asking.agent, ok: false, text: msg(e) });
    } finally {
      going.current = false;
      setBusy(false);
    }
  };
  const ask = (agent: GuardAgent, what: "add" | "remove") => {
    setSaid(null);
    setAsking({ agent, what });
    // (read again: the file may have changed since Settings opened; the JSON shown is what gets written)
    void loadOne(agent).then(() => {
      const row = rows.current[agent];
      if (row) bringIntoView(row);
    });
  };
  // Nothing to set up anywhere, for the same reason (no wat command yet, no project tab): said once.
  const problems = shown.map((id) => plans[id]!.problem);
  const common = problems.every((p) => p && p === problems[0]) ? problems[0]! : null;
  const scopes = (
    <span className="flex items-center gap-2 text-[13px] text-muted-foreground" role="group" aria-label="Which config files">
      {(["user", "project"] as const).map((sc) => (
        <button
          key={sc}
          type="button"
          aria-pressed={sc === scope}
          data-guard-scope={sc}
          className={cn("rounded px-1 underline-offset-4", sc === scope ? "font-semibold text-foreground underline decoration-[var(--hl)] decoration-2" : "hover:text-foreground")}
          onClick={() => sc !== scope && (setSaid(null), setAsking(null), setScope(sc), void loadAll(sc))}
        >
          {sc === "user" ? "For you, everywhere" : "This project only"}
        </button>
      ))}
    </span>
  );
  return (
    <section className="flex flex-col gap-3 border-t border-dashed border-current/15 pt-4" aria-label="Guard coding agents" data-guard-scope-now={scope}>
      <h2 className="text-[17px] font-semibold">Guard coding agents</h2>
      <p className="text-[14px] leading-snug text-muted-foreground text-pretty">
        Before a coding agent runs something risky (a force push, <code className="font-mono text-[12px]">rm -rf</code>, a script piped into a shell), wat shows what it would do and waits for your answer. Everything else runs as it always did.
      </p>
      {common ? (
        <p className="text-[14px] leading-snug text-pen" role="alert" data-guard-problem="">
          {common}
        </p>
      ) : (
        <div className="flex flex-col gap-3.5">
          {shown.map((id) => (
            <GuardRow
              key={id}
              ref={(el) => void (rows.current[id] = el)}
              plan={plans[id]!}
              asking={asking?.agent === id ? asking.what : null}
              busy={busy}
              said={said?.agent === id ? said : null}
              onAsk={(what) => ask(id, what)}
              onGo={() => void go()}
              onCancel={() => setAsking(null)}
            />
          ))}
        </div>
      )}
      {scopes}
      {wait !== null && setPrefs && (
        <p className="text-[14px] leading-snug text-muted-foreground text-pretty">
          No answer in{" "}
          <Seconds value={wait} min={5} max={300} name="guard" label="Seconds wat waits for your answer about a risky command" onChange={(n) => (setWait(n), void setPrefs({ guardTimeoutSec: n }).then((p) => setWait(p.guardTimeoutSec ?? n), () => {}))} />{" "}
          seconds and the agent goes on as it would without wat: its own prompt or rules decide. wat never allows a command by itself. Any other agent: <code className="font-mono text-[12px]">wat guard -- &lt;command&gt;</code> exits 0 to go ahead, 2 for no.
        </p>
      )}
    </section>
  );
}

/** One agent: whether its hook is in, the file it goes in, and the add or remove that was asked for. */
function GuardRow({ plan, asking, busy, said, onAsk, onGo, onCancel, ref }: {
  plan: GuardSetupPlan;
  asking: "add" | "remove" | null;
  busy: boolean;
  said: { ok: boolean; text: string } | null;
  onAsk: (what: "add" | "remove") => void;
  onGo: () => void;
  onCancel: () => void;
  ref?: Ref<HTMLDivElement>;
}) {
  const file = <code className="font-mono text-[13px] [overflow-wrap:anywhere]">{plan.shown || "the project's config file"}</code>;
  const who = <span className="font-semibold">{plan.name}</span>;
  const ready = plan.installed && !plan.stale;
  const [byHand, setByHand] = useState(false);
  return (
    <div ref={ref} className="flex flex-col gap-3" data-guard-agent={plan.agent} data-guard-setup={asking ?? (ready ? "on" : plan.stale ? "stale" : "off")}>
      {asking ? (
        <p className="text-[15px] leading-snug">{who}</p>
      ) : plan.problem ? (
        <div className="flex flex-col gap-2">
          <p className="text-[14px] leading-snug text-pen [overflow-wrap:anywhere]" role="alert" data-guard-problem="">
            {who}: {plan.problem}
          </p>
          {/* (a file wat won't rewrite: what would go in it, to add by hand) */}
          {plan.snippet && !plan.installed && (byHand ? (
            <InkBox dashed radius={8} weight={1.2} className="px-3 py-2">
              <pre className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-guard-by-hand="">{plan.snippet}</pre>
            </InkBox>
          ) : (
            <Link className="self-start" onClick={() => setByHand(true)}>Show what goes in it</Link>
          ))}
        </div>
      ) : ready ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <p className="flex min-w-0 items-start gap-2 text-[15px] leading-snug">
              <Tick size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{who} asks wat first. The hook is in {file}.</span>
            </p>
            <Link onClick={() => onAsk("remove")} data-guard-remove="">Remove</Link>
          </div>
          {plan.after && <p className="pl-6 text-[13px] leading-snug text-muted-foreground text-pretty">{plan.after}</p>}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[15px] leading-snug">{plan.stale ? <>{who}: the hook in {file} runs a wat that moved.</> : <>{who}: the hook isn't in {file} yet.</>}</p>
          <Btn onClick={() => onAsk("add")} className="min-h-10 shrink-0 px-4 text-[15px]" data-guard-open="">
            {plan.stale ? "Update it" : "Set it up"}
          </Btn>
        </div>
      )}
      {asking === "add" ? (
        <div className="flex flex-col gap-3 outline-none" tabIndex={-1} data-guard-asking="add">
          <p className="text-[15px] leading-snug">
            {plan.stale ? "This replaces the command in wat's hook in " : "This adds one hook to "}
            {file}
            {plan.stale ? ":" : plan.own && !plan.exists ? ", a new file with only wat's hook in it:" : plan.exists ? ", beside whatever is there:" : " (a new file):"}
          </p>
          <InkBox dashed radius={8} weight={1.2} className="px-3 py-2">
            <pre className="font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-guard-snippet="">{plan.snippet}</pre>
          </InkBox>
          {plan.after && <p className="text-[14px] leading-snug text-muted-foreground text-pretty">{plan.after}</p>}
          {plan.problem && <p className="text-[14px] text-pen" role="alert">{plan.problem}</p>}
          <div className="flex items-center gap-4">
            {/* (yellow, but not the screen's Enter: this one is only ever a click) */}
            {/* (busy, it stays enabled: a button that turns disabled drops focus, and Settings would jump to its top) */}
            <Btn primary keyHint={false} data-wat-primary={undefined} onClick={onGo} busy={busy} disabled={!!plan.problem} className="flex-1" data-guard-go="">
              {plan.stale ? "Update the hook" : "Add the hook"}
            </Btn>
            <Link onClick={onCancel} disabled={busy}>Cancel</Link>
          </div>
        </div>
      ) : asking === "remove" ? (
        <div className="flex flex-col gap-3 outline-none" tabIndex={-1} data-guard-asking="remove">
          <p className="text-[15px] leading-snug">{plan.own ? <>Remove {file}? Only wat's hook is in it.</> : <>Take wat's hook out of {file}? Nothing else in the file changes.</>}</p>
          <div className="flex items-center gap-4">
            <Btn keyHint={false} onClick={onGo} busy={busy} className="flex-1" data-guard-go="">
              {plan.own ? "Remove the file" : "Remove the hook"}
            </Btn>
            <Link onClick={onCancel} disabled={busy}>Cancel</Link>
          </div>
        </div>
      ) : null}
      {said && (
        <p className={cn("text-[13px]", said.ok ? "text-muted-foreground" : "text-pen")} role={said.ok ? "status" : "alert"} data-guard-said="">
          {said.text}
        </p>
      )}
    </div>
  );
}

/* ---- wat in your terminal (the installed app only) ---- */

/**
 * Scrolls `el` into view and keeps it there while the page above it settles (a model list that
 * loads late pushes it down), until the person scrolls, types or clicks, or 2 s have passed.
 */
function bringIntoView(el: HTMLElement) {
  const show = () => el.scrollIntoView({ block: "end" });
  show();
  const page = el.parentElement;
  if (!page || typeof ResizeObserver === "undefined") return;
  const watch = new ResizeObserver(show);
  watch.observe(page);
  const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
  const stop = () => {
    watch.disconnect();
    for (const t of events) window.removeEventListener(t, stop, true);
  };
  for (const t of events) window.addEventListener(t, stop, true);
  setTimeout(stop, 2000);
}

/**
 * Puts the app's own `wat` command on PATH and the shell hook in the rc file. It says exactly what
 * it will touch before anything happens, each part can be left out, and only "Make these changes"
 * changes anything. Already done: one line that says so.
 */
function TerminalSetup({ plan: getPlan, install, onlyIfNeeded }: { plan: NonNullable<SettingsBridge["commandPlan"]>; install: NonNullable<SettingsBridge["installCommand"]>; onlyIfNeeded?: boolean }) {
  const [plan, setPlan] = useState<CommandPlan | null>(null);
  const [open, setOpen] = useState(false);
  const [want, setWant] = useState({ link: true, hook: true });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CommandResult | null>(null);
  const load = useCallback((shell?: CommandShell) => getPlan(shell).then(setPlan, () => setPlan(null)), [getPlan]);
  useEffect(() => void load(), [load]);
  // Done before it was shown: nothing to offer (where onlyIfNeeded). Done here: it says so.
  const doneAtFirst = useRef<boolean | null>(null);
  if (plan && doneAtFirst.current === null) doneAtFirst.current = plan.done;
  const shownStale = useRef(false);
  const section = useRef<HTMLElement | null>(null);
  if (!plan?.available || (onlyIfNeeded && doneAtFirst.current)) return null;

  const { link, hook, shell } = plan;
  // Out of date (an AppImage replaced in place, a moved app): the app opens Settings on it, so bring it into view, once.
  const stale = link.state === "stale" && !open && !result && !shownStale.current;
  const canLink = link.state === "missing" || link.state === "stale";
  const canHook = hook.already === null;
  const missing =
    link.state === "stale" ? (
      <>
        Your <code className="font-mono text-[13px]">{link.shown}</code> is from an older copy of wat.
      </>
    ) : canLink && canHook ? (
      <>
        <code className="font-mono text-[13px]">wat</code> isn't in your terminal yet.
      </>
    ) : canHook ? (
      <>
        The hook isn't in <code className="font-mono text-[13px]">{hook.shown}</code> yet.
      </>
    ) : (
      <>
        <code className="font-mono text-[13px]">wat</code> isn't on your PATH yet.
      </>
    );
  const doLink = canLink && want.link;
  const doHook = canHook && want.hook;
  const make = async () => {
    setBusy(true);
    try {
      const r = await install(shell, plan.token, { link: doLink, hook: doHook });
      setResult(r);
      setPlan(r.plan);
      if (r.ok) setOpen(false);
    } catch (e) {
      setResult({ ok: false, message: msg(e), plan, did: [] });
    } finally {
      setBusy(false);
    }
  };

  const heading = <h2 className="text-[17px] font-semibold">wat in your terminal</h2>;
  const done = result?.ok ? result : null;
  // Where the hook is now, file by file: only files that have it, so none is ever said to lack it unasked.
  const hooksNow = plan.hooks ?? (hook.already ? [{ shell, shown: hook.shown, line: hook.already }] : []);
  const hookList = hooksNow.length > 0 && (
    <ul className="flex flex-col gap-0.5 text-[13px] text-muted-foreground" aria-label="Where the hook is">
      {hooksNow.map((h) => (
        <li key={h.shown} className="flex items-center gap-1.5">
          <Tick size={13} />
          <span>
            Hook in <code className="font-mono text-[12px]">{h.shown}</code>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <section
      ref={(el) => {
        section.current = el;
        if (el && stale) {
          shownStale.current = true;
          bringIntoView(el);
        }
      }}
      className="flex flex-col gap-3 border-t border-dashed border-current/15 pt-4"
      aria-label="wat in your terminal"
      data-terminal-setup={plan.done ? "done" : open ? "asking" : "offer"}
    >
      {heading}
      {plan.done && !open ? (
        <div className="flex flex-col gap-1">
          <p className="flex items-center gap-2 text-[15px]">
            <Tick size={16} />
            <span>
              Type <code className="font-mono text-[13px]">wat</code> in a new {shell} terminal.
            </span>
          </p>
          {hookList}
          {done && (
            <p className="text-[13px] text-muted-foreground">
              {done.did.length ? `Done: ${done.did.join(", ")}.` : "Nothing needed changing."}
              {done.backup && <> Backup: <code className="font-mono text-[12px]">{done.backup}</code></>}
            </p>
          )}
        </div>
      ) : !open ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-[15px] leading-snug">{missing}</p>
            {hookList}
          </div>
          <Btn
            onClick={() => {
              setOpen(true);
              setResult(null);
              // What it would change opens below, likely under the fold: keep it, and its button, in view.
              void load(shell).then(() => section.current && bringIntoView(section.current));
            }}
            className="min-h-10 shrink-0 px-4 text-[15px]"
          >
            {link.state === "stale" ? "Replace it" : "Set it up"}
          </Btn>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-3">
            <li className="flex items-start gap-2.5">
              {canLink ? (
                <InkCheck checked={want.link} onChange={() => setWant((w) => ({ ...w, link: !w.link }))} label={`Link ${link.shown}`} />
              ) : (
                <span className="flex size-5 shrink-0 items-center justify-center">{link.state === "ours" ? <Tick size={16} /> : null}</span>
              )}
              <span className="min-w-0 text-[15px] leading-snug">
                {link.state === "theirs" ? (
                  <>
                    <code className="font-mono text-[13px]">{link.shown}</code> is already there, not from this app. wat leaves it alone.
                  </>
                ) : link.state === "ours" ? (
                  <>
                    <code className="font-mono text-[13px]">{link.shown}</code> is this app's.
                  </>
                ) : (
                  <>
                    {link.state === "stale" ? "Replace" : link.script ? "Write" : "Link"} <code className="font-mono text-[13px]">{link.shown}</code>
                    {link.script ? " (runs wat from this AppImage)" : " to this app's wat"}
                    {link.state === "stale" && (
                      <span className="block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{link.was && link.was !== link.to ? `It points at ${link.was}.` : "An older wat wrote it."}</span>
                    )}
                  </>
                )}
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              {canHook ? (
                <InkCheck checked={want.hook} onChange={() => setWant((w) => ({ ...w, hook: !w.hook }))} label={`Add ${hook.lines.length} lines to ${hook.shown}`} />
              ) : (
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <Tick size={16} />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2 text-[15px] leading-snug">
                {canHook ? (
                  <span>
                    Add {hook.lines.length} lines to <code className="font-mono text-[13px]">{hook.shown}</code>
                    {hook.exists ? ", keeping a backup" : " (a new file)"}
                  </span>
                ) : (
                  <span>
                    <code className="font-mono text-[13px]">{hook.shown}</code> already has the hook (line {hook.already}).
                  </span>
                )}
                {canHook && (
                  <InkBox dashed radius={8} weight={1.2} className={cn("px-3 py-2", !want.hook && "opacity-45")}>
                    <pre className="font-mono text-[12px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{hook.lines.join("\n")}</pre>
                  </InkBox>
                )}
                <span className="flex items-center gap-2 text-[13px] text-muted-foreground" role="group" aria-label="Your shell">
                  {(plan.shells ?? (["zsh", "bash", "fish"] as const)).map((sh) => (
                    <button
                      key={sh}
                      type="button"
                      aria-pressed={sh === shell}
                      className={cn("rounded px-1 underline-offset-4", sh === shell ? "font-semibold text-foreground underline decoration-[var(--hl)] decoration-2" : "hover:text-foreground")}
                      onClick={() => sh !== shell && (setResult(null), void load(sh))}
                    >
                      {sh}
                    </button>
                  ))}
                </span>
              </div>
            </li>
          </ul>
          {plan.shadowed && (
            <p className="text-[13px] text-muted-foreground">
              Another <code className="font-mono text-[12px]">wat</code> comes first on your PATH: <code className="font-mono text-[12px] [overflow-wrap:anywhere]">{plan.shadowed}</code>
            </p>
          )}
          <div className="flex items-center gap-4">
            <Btn onClick={() => void make()} disabled={busy || (!doLink && !doHook)} busy={busy} className="flex-1">
              {busy ? "Changing…" : "Make these changes"}
            </Btn>
            <Link onClick={() => (setOpen(false), setResult(null))} disabled={busy}>
              Not now
            </Link>
          </div>
        </div>
      )}
      {result && !result.ok && (
        <p className="text-[14px] leading-snug text-pen" role="alert">
          {result.message}
          {result.did.length > 0 && ` (Done before that: ${result.did.join(", ")}.)`}
        </p>
      )}
    </section>
  );
}

const keyRef = (preset: string, url: string) => {
  let origin = "";
  try {
    origin = url ? new URL(normalizeBaseUrl(url)).origin : "";
  } catch {
    origin = url;
  }
  return `${preset}|${origin}`;
};

/** What wat uses right now, in one line; with nobody yet, the one picked below (not used until Try it, then Use). */
function Now({ ps, pending }: { ps: ProviderState | null; pending?: string | null }) {
  if (!ps) return <InkSkeleton w="55%" h={14} />;
  const a = ps.active;
  if (!ps.ready || !a) {
    const nobody = !ps.provider && (!ps.problem || /no api key yet/i.test(ps.problem));
    if (!nobody) return <p className="text-[15px] leading-snug text-pen">{ps.problem}</p>;
    return (
      <p className="text-[15px] leading-snug text-muted-foreground" data-now="nobody">
        {pending ? (
          <>
            Nobody yet. <span className="text-foreground">{pending}</span> is picked: try it, then use it.
          </>
        ) : (
          "Nobody yet."
        )}
      </p>
    );
  }
  const name = a.kind === "acp" ? a.name : a.label;
  return (
    <p className="flex min-w-0 items-center gap-2 text-[15px]">
      <Tick size={16} />
      <span className="shrink-0 font-semibold">{name}</span>
      {a.model && <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{a.model}</span>}
    </p>
  );
}

function UrlField({ value, onChange, onCommit, problem, placeholder, disabled }: { value: string; onChange: (v: string) => void; onCommit: () => void; problem: string | null; placeholder: string; disabled: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[15px] font-semibold">Server URL</label>
      <InkBox radius={10} weight={1.4} className="flex items-center" animate={false}>
        <input
          id={id}
          type="url"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), onCommit())}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          aria-invalid={!!problem || undefined}
          className="h-10 w-full min-w-0 bg-transparent px-3 font-mono text-[13px] outline-none placeholder:text-muted-foreground/70"
        />
      </InkBox>
      {problem && <p className="text-[13px] text-pen" role="alert">{problem}</p>}
    </div>
  );
}

/** A picked agent: its models (it starts for a moment to list them), or how to sign in. */
function AgentDetail({ agent, state, value, onPick, copy, retry, fetch, tried }: { agent: DetectedAgent; state: Models | undefined; value: string | null; onPick: (id: string | null) => void; copy?: (t: string) => Promise<unknown>; retry: () => void; fetch: () => void; tried?: boolean }) {
  if (state?.status === "error") {
    // After a failed try, what went wrong is said once, below, with what to do.
    if (tried) return null;
    const cmd = state.login === "signed-out" ? quoted(agent.signIn) : null;
    return (
      <div className="flex flex-col gap-2" role="alert">
        <p className="text-[14px] leading-snug text-pen">
          <Rich text={state.message} />
        </p>
        {cmd && <CommandLine text={cmd} copy={copy} />}
        <div>
          <Link onClick={retry}>Check again</Link>
        </div>
      </div>
    );
  }
  if (!state)
    return (
      <div className="flex items-center justify-between gap-3 text-[15px]">
        <span className="min-w-0 truncate">
          Model: <span className={cn(value ? "font-mono text-[13px]" : "text-muted-foreground")}>{value ?? "its default"}</span>
        </span>
        <Link onClick={fetch}>See its models</Link>
      </div>
    );
  if (state.status === "ok" && !state.models.length)
    return <p className="text-[14px] text-muted-foreground">It picks its own model.</p>;
  return <ModelPicker state={state} value={value} onPick={onPick} defaultRow="Its default" loadingText={`Starting ${agent.name} to ask…`} />;
}
