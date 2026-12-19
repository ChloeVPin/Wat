/**
 * Setting up the agent guard: one row per agent, each change asked first and named.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { cn } from "../../cn";
import { AGENT_IDS } from "@wat/tools/agent-hooks";
import { InkBox, Tick, FINE } from "../../ink/ink";
import type { GuardScope, GuardAgent, GuardSetupPlan, SettingsBridge } from "./types";
import { msg, Btn, Link, More, Seconds, bringIntoView } from "./bits";

/* ---- Guard coding agents (the desktop app only) ---- */

/**
 * Puts wat's guard hook in a coding agent's own config file, or takes it out: one row per agent.
 * Nothing is written until that agent's file has been named and the exact JSON shown, and then
 * only on the button under it. Removing takes out what was added and nothing else.
 */
export function GuardSetup({ plan: getPlan, install, uninstall, prefs: getPrefs, setPrefs, only, brief }: {
  plan: NonNullable<SettingsBridge["guardPlan"]>;
  install: NonNullable<SettingsBridge["installGuard"]>;
  uninstall: NonNullable<SettingsBridge["uninstallGuard"]>;
  prefs?: SettingsBridge["terminalPrefs"];
  setPrefs?: SettingsBridge["setTerminalPrefs"];
  /** only these agents' rows (the first run's welcome: the agents found on this machine) */
  only?: readonly string[];
  /** the rows alone: no heading, no choice of files, no seconds (the welcome says the rest) */
  brief?: boolean;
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
  const shown = AGENT_IDS.filter((id) => plans?.[id] && (!only || only.includes(id)));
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
    <span className="flex items-center gap-2 text-label text-muted-foreground" role="group" aria-label="Which config files">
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
    <section className={cn("flex flex-col gap-3", !brief && "border-t border-dashed border-current/15 pt-4")} aria-label="Guard coding agents" data-guard-scope-now={scope}>
      {!brief && (
        <>
          <h2 className="text-body font-semibold">Guard coding agents</h2>
          <div className="flex flex-col gap-0.5">
            <p className="text-label leading-snug text-muted-foreground text-pretty">Before an agent runs something risky, wat shows what it would do and waits for you.</p>
            <More>
              Such as a force push, <code className="font-mono text-note">rm -rf</code> or a script piped into a shell. Everything else runs as it always did.
            </More>
          </div>
        </>
      )}
      {common ? (
        <p className="text-label leading-snug text-pen" role="alert" data-guard-problem="">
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
      {!brief && scopes}
      {!brief && wait !== null && setPrefs && (
        <div className="flex flex-col gap-0.5">
          <p className="text-label leading-snug text-muted-foreground text-pretty">
            No answer in{" "}
            <Seconds value={wait} min={5} max={300} name="guard" label="Seconds wat waits for your answer about a risky command" onChange={(n) => (setWait(n), void setPrefs({ guardTimeoutSec: n }).then((p) => setWait(p.guardTimeoutSec ?? n), () => {}))} />{" "}
            seconds and the agent's own prompt or rules decide. wat never allows a command by itself.
          </p>
          <More>
            Any other agent: <code className="font-mono text-note">wat guard -- &lt;command&gt;</code> exits 0 to go ahead, 2 for no.
          </More>
        </div>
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
  const file = <code className="font-mono text-label [overflow-wrap:anywhere]">{plan.shown || "the project's config file"}</code>;
  const who = <span className="font-semibold">{plan.name}</span>;
  const ready = plan.installed && !plan.stale;
  const [byHand, setByHand] = useState(false);
  return (
    <div ref={ref} className="flex flex-col gap-3" data-guard-agent={plan.agent} data-guard-setup={asking ?? (ready ? "on" : plan.stale ? "stale" : "off")}>
      {asking ? (
        <p className="text-body leading-snug">{who}</p>
      ) : plan.problem ? (
        <div className="flex flex-col gap-2">
          <p className="text-label leading-snug text-pen [overflow-wrap:anywhere]" role="alert" data-guard-problem="">
            {who}: {plan.problem}
          </p>
          {/* (a file wat won't rewrite: what would go in it, to add by hand) */}
          {plan.snippet && !plan.installed && (byHand ? (
            <InkBox dashed radius={8} weight={FINE} className="px-3 py-2">
              <pre className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-guard-by-hand="">{plan.snippet}</pre>
            </InkBox>
          ) : (
            <Link className="self-start" onClick={() => setByHand(true)}>Show what goes in it</Link>
          ))}
        </div>
      ) : ready ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <p className="flex min-w-0 items-start gap-2 text-body leading-snug">
              <Tick size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{who} asks wat first. The hook is in {file}.</span>
            </p>
            <Link onClick={() => onAsk("remove")} data-guard-remove="">Remove</Link>
          </div>
          {plan.after && <p className="pl-6 text-label leading-snug text-muted-foreground text-pretty">{plan.after}</p>}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-body leading-snug">{plan.stale ? <>{who}: the hook in {file} runs a wat that moved.</> : <>{who}: the hook isn't in {file} yet.</>}</p>
          <Btn onClick={() => onAsk("add")} className="min-h-10 shrink-0 px-4 text-body" data-guard-open="">
            {plan.stale ? "Update it" : "Set it up"}
          </Btn>
        </div>
      )}
      {asking === "add" ? (
        <div className="flex flex-col gap-3 outline-none" tabIndex={-1} data-guard-asking="add">
          <p className="text-body leading-snug">
            {plan.stale ? "This replaces the command in wat's hook in " : "This adds one hook to "}
            {file}
            {plan.stale ? ":" : plan.own && !plan.exists ? ", a new file with only wat's hook in it:" : plan.exists ? ", beside whatever is there:" : " (a new file):"}
          </p>
          <InkBox dashed radius={8} weight={FINE} className="px-3 py-2">
            <pre className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-guard-snippet="">{plan.snippet}</pre>
          </InkBox>
          {plan.after && <p className="text-label leading-snug text-muted-foreground text-pretty">{plan.after}</p>}
          {plan.problem && <p className="text-label text-pen" role="alert">{plan.problem}</p>}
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
          <p className="text-body leading-snug">{plan.own ? <>Remove {file}? Only wat's hook is in it.</> : <>Take wat's hook out of {file}? Nothing else in the file changes.</>}</p>
          <div className="flex items-center gap-4">
            <Btn keyHint={false} onClick={onGo} busy={busy} className="flex-1" data-guard-go="">
              {plan.own ? "Remove the file" : "Remove the hook"}
            </Btn>
            <Link onClick={onCancel} disabled={busy}>Cancel</Link>
          </div>
        </div>
      ) : null}
      {said && (
        <p className={cn("text-label", said.ok ? "text-muted-foreground" : "text-pen")} role={said.ok ? "status" : "alert"} data-guard-said="">
          {said.text}
        </p>
      )}
    </div>
  );
}
