/**
 * The terminal's switches: catch failures, draw ahead, check clones, look at what agents change,
 * tell me when it finishes,
 * and tell me when a new version is out.
 */
import { useEffect, useState } from "react";
import type { TerminalPrefs, SettingsBridge } from "./types";
import { MOD_KEY, msg, Switch, Seconds } from "./bits";

export function TerminalSwitches({ get, set }: { get: NonNullable<SettingsBridge["terminalPrefs"]>; set: NonNullable<SettingsBridge["setTerminalPrefs"]> }) {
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
      <h2 className="text-body font-semibold">wat's terminal</h2>
      <ul className="flex flex-col gap-3">
        {prefs.autoCatch !== undefined && (
          <Switch name="autoCatch" on={prefs.autoCatch} onChange={(on) => change({ autoCatch: on })} title="Catch failed commands">
            A duck stands beside a command that failed. Click it, or press <span className="font-mono text-note whitespace-nowrap">{MOD_KEY}.</span>, for the fix.
          </Switch>
        )}
        {prefs.drawAhead !== undefined && (
          <Switch name="drawAhead" on={!!prefs.autoCatch && prefs.drawAhead} onChange={(on) => change({ drawAhead: on })} title="Draw the fix ahead" disabled={!prefs.autoCatch}>
            The screen is drawn while you read the error, so it opens at once. Each caught failure asks your model once, with exactly what typing <code className="font-mono text-note">wat</code> would send. Off: nothing is asked until you open the duck.
          </Switch>
        )}
        {prefs.checkClones !== undefined && (
          <Switch name="checkClones" on={prefs.checkClones} onChange={(on) => change({ checkClones: on })} title="Look inside what you clone">
            After <code className="font-mono text-note">git clone</code> finishes here, the duck reads the new folder's files for anything that runs on its own, and stands beside the clone when it finds some. It squeaks when something starts as soon as you open the folder or start an agent in it. The read stays on this machine.
          </Switch>
        )}
        {prefs.checkAgents !== undefined && (
          <Switch name="checkAgents" on={prefs.checkAgents} onChange={(on) => change({ checkAgents: on })} title="Look at what agents change">
            When Claude Code, Codex, Gemini CLI or another coding agent you started here stops, the duck reads what changed in its folder since it started, and stands beside it when something deserves a look: a new script that runs on its own, a key in a file, tests skipped or deleted, CI edited. The read stays on this machine.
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
        {prefs.updateCheck !== undefined && (
          <Switch name="updateCheck" on={prefs.updateCheck} onChange={(on) => change({ updateCheck: on })} title="Tell me when a new version is out">
            Once a day wat asks api.github.com for the newest version number. Nothing about you or your machine is sent. When there is a newer one, a line at the top of
            the terminal links to its page. <span data-update-asked="">{lastAsked(prefs.updateAsked ?? null)}</span>
          </Switch>
        )}
      </ul>
      {problem && <p className="text-label text-pen" role="alert">{problem}</p>}
    </section>
  );
}

/** "Last asked: 10:02." today, "Last asked: Dec 16, 10:02." on another day, or "Not asked yet." */
function lastAsked(at: number | null, now = new Date()): string {
  if (!at) return "Not asked yet.";
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? `Last asked: ${time}.` : `Last asked: ${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}.`;
}
