/**
 * The first time wat opens, beside its terminal: a few short steps, before Settings. How the
 * terminal looks; the settings of the terminal you use now (only when one's config is here); the
 * agent guard for the coding agents found here (only when there is one). Each step is in Settings
 * too, and "Next" or "Skip" leaves it as it was: only a click on a colour, a "Use my … settings"
 * or the guard's "Add the hook" (under the JSON it writes) changes anything.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "../cn";
import { AGENT_IDS } from "@wat/tools/agent-hooks";
import { Lede, Page, Title } from "../components/shared";
import { FromTerminals, Swatch, type LookHere, type LookPrefs, type TerminalLookInfo } from "./TerminalLook";
import { GuardSetup } from "./settings/GuardSetup";
import { TerminalSetup } from "./settings/TerminalSetup";
import { Btn, Link } from "./settings/bits";
import type { SettingsBridge, TerminalPrefs } from "./settings/types";

type Step = "look" | "bring" | "guard";
const NAMES: Record<Step, string> = { look: "Look", bring: "Your settings", guard: "Agent guard" };

/** "Ghostty", "Ghostty and kitty", "Ghostty, kitty and WezTerm" (or "Claude Code or Codex"). */
const listed = (names: string[], and = "and") => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`);

export function Welcome({ bridge, onDone }: { bridge: SettingsBridge; onDone: () => void }) {
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [at, setAt] = useState(0);
  const [prefs, setPrefs] = useState<LookPrefs | null>(null);
  const [info, setInfo] = useState<TerminalLookInfo | null>(null);
  const [here, setHere] = useState<LookHere[]>([]);
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);
  // (the guard's rows are asked again once wat is in the terminal: its hook runs that command)
  const [asked, setAsked] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let live = true;
    const none = <T,>(): Promise<T | null> => Promise.resolve(null);
    void Promise.all([
      (bridge.terminalPrefs?.() ?? none<TerminalPrefs>()).catch(() => null),
      (bridge.terminalLook?.() ?? none<TerminalLookInfo>()).catch(() => null),
      (bridge.terminalLooks?.() ?? none<LookHere[]>()).catch(() => null),
      // (the agents that have run here: each one's own folder is in your home)
      bridge.guardPlan ? Promise.all(AGENT_IDS.map((id) => bridge.guardPlan!("user", id).catch(() => null))) : Promise.resolve([]),
    ]).then(([p, i, h, plans]) => {
      if (!live) return;
      const guarded = plans.filter((g) => !!g?.here).map((g) => ({ id: g!.agent, name: g!.name }));
      const can = !!bridge.setTerminalPrefs;
      const list: Step[] = [];
      if (can && p && i) list.push("look");
      if (can && bridge.terminalLookFrom && h?.length) list.push("bring");
      if (bridge.guardPlan && bridge.installGuard && bridge.uninstallGuard && guarded.length) list.push("guard");
      setPrefs(p as LookPrefs | null);
      setInfo(i);
      setHere(h ?? []);
      setAgents(guarded);
      if (!list.length) return done.current();
      setSteps(list);
    });
    return () => void (live = false);
  }, [bridge]);
  // Each step starts at its title, for a screen reader as for the eye.
  useEffect(() => title.current?.focus({ preventScroll: true }), [at, steps]);

  if (!steps) return null;
  const step = steps[at]!;
  const last = at === steps.length - 1;
  const set = (patch: LookPrefs) => bridge.setTerminalPrefs!(patch as TerminalPrefs).then((p) => setPrefs(p as LookPrefs));

  return (
    <Page className="pt-2 pb-2" data-welcome={step}>
      <div className="flex flex-col gap-2">
        <p className="text-label text-muted-foreground">Welcome to wat</p>
        <Title ref={title} tabIndex={-1} className="outline-none">
          {step === "look" ? "How should your terminal look?" : step === "bring" ? "Bring your settings over?" : "Guard your coding agents?"}
        </Title>
        {steps.length > 1 && (
          <ol className="flex flex-wrap gap-x-3 gap-y-1 text-label text-muted-foreground" aria-label="Steps">
            {steps.map((s, i) => (
              <li key={s} aria-current={i === at ? "step" : undefined} className={cn(i === at && "font-semibold text-foreground underline decoration-[var(--hl)] decoration-2 underline-offset-4")}>
                {i + 1}. {NAMES[s]}
              </li>
            ))}
          </ol>
        )}
      </div>

      {step === "look" && prefs && info && (
        <div className="flex flex-col gap-3">
          <Lede>The terminal changes as you pick. Settings has the rest: the background, the font and the cursor.</Lede>
          <div role="group" aria-label="Colours" className="flex flex-wrap gap-1.5">
            {(info.custom ? [...info.presets, info.custom] : info.presets).map((t) => (
              <Swatch key={t.id} preset={t} on={prefs.theme === t.id} onClick={() => void set({ theme: t.id })} />
            ))}
          </div>
        </div>
      )}
      {step === "bring" && prefs && (
        <div className="flex flex-col gap-3">
          <Lede>
            {listed(here.map((h) => h.name))} {here.length > 1 ? "each have" : "has"} a config on this machine. A click reads that one file and never writes to it. The font and size, the colours, the background and the cursor come over; your key bindings stay as they are.
          </Lede>
          <FromTerminals here={bridge.terminalLooks!} read={bridge.terminalLookFrom!} prefs={prefs} apply={set} />
        </div>
      )}
      {step === "guard" && (
        <div className="flex flex-col gap-3">
          <Lede>
            Before {listed(agents.map((a) => a.name), "or")} runs something risky (a force push, <code className="font-mono text-note">rm -rf</code>, a script piped into a shell), wat shows what it would do and waits for your answer. Each hook goes in the file named here, and only on your click.
          </Lede>
          {bridge.commandPlan && bridge.installCommand && <TerminalSetup plan={bridge.commandPlan} install={bridge.installCommand} onlyIfNeeded onDone={() => setAsked((n) => n + 1)} />}
          <GuardSetup key={asked} plan={bridge.guardPlan!} install={bridge.installGuard!} uninstall={bridge.uninstallGuard!} only={agents.map((a) => a.id)} brief />
        </div>
      )}

      <div className="flex items-center gap-4 pt-1">
        <Btn primary onClick={() => (last ? onDone() : setAt(at + 1))} className="flex-1" data-welcome-next="">
          Next
        </Btn>
        {!last && (
          <Link onClick={onDone} data-welcome-skip="">
            Skip the rest
          </Link>
        )}
      </div>
    </Page>
  );
}
