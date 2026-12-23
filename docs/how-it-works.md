# How wat works

1. `wat` sends the model what failed: the command, its exit code, the last lines of output and a few
   facts, secrets redacted. Never file contents.
2. The model writes one screen in [OpenUI Lang](https://www.npmjs.com/package/@openuidev/react-lang),
   from wat's library of hand-drawn components, and it renders while it streams.
3. `Query(...)` reads the machine; `Mutation(...)` names a typed tool, and only a button's action can
   run one. The model never gets a shell.
4. A guard checks every statement as it streams and the whole program at the end
   ([`guard.ts`](../packages/library/src/guard.ts), shared by the app, the hosted demo and the evals).
   A failing screen gets one repair round, then a plain fallback screen.
5. Anything that changes your machine takes a second click that names what it touches ("Stop
   old-landing? node · pid 48211"). **What wat sent**, in the footer, shows exactly what the model saw,
   and **How wat knows**, beside it, shows where each part of the screen came from.

<details>
<summary>The port fix, as the model writes it</summary>

```
root = Screen([card])
owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})
card = FixCard("Port 3000 is taken", "Another process is already listening on port 3000, so next dev could not start.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [who], [fix])
who = PortOwner(3000, owner)
fix = ActionButton("Stop it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(owner), @Run(rerun)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped and rerunning")
```

</details>

## Any model, or an agent you already use

Explaining a failed command, and any question wat has no fixed screen for, needs one of these. Pick it in Settings.

- **Your own API key**: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Together, Mistral, DeepSeek, xAI,
  Ollama, LM Studio, or any OpenAI-compatible server. Or `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`.
- **An agent you're already signed into**, over ACP: Claude Code, Codex, Gemini CLI, OpenCode, goose,
  Qwen Code, Copilot, Cursor and more. It gets no files, no terminal, an empty private directory and
  every permission request refused; its own tools are switched off where the agent allows it.

Both go through the same guard and harness. Details: [the models and agents contract](../apps/panel/src/main/ai/README.md).

**Without a model** these still work, because wat draws them from what it reads on your machine:

- [the terminal](terminal.md), with its services strip, and a click on a port or a pid;
- [`wat run this`](commands.md#run-this), [`wat what runs here`](commands.md#what-runs-here) and
  [`wat what changed`](commands.md#what-changed);
- [`wat if`](commands.md#wat-if) for a git command it can play through, or a line it knows is risky;
- [`wat show me my agents`](coding-agents.md#your-agents) and [the agent guard](coding-agents.md#guard-coding-agents);
- [your field guide](install.md#try-it).

## How wat knows

Press `w`, or **How wat knows** in the panel's footer, and every part of the screen says where it
came from.

- Point at a number, a name or a button and it is outlined. Click it and a receipt opens under it,
  with an ink arrow up to the part: the read that found it, as the screen's program names it
  (`owner = port_owner(port: 3000)`), what that tool reads, when it ran on your machine and how long
  it took, and what came back. **Read again** reads it again.
- A part worked out from a read shows the program's line for it, like
  `command: "kill " + owner.pid + " && npm run dev"`.
- Words nothing was read for say who wrote them: the model, from what wat sent it, or wat itself on
  a screen it drew without a model.
- Under the screen is a list of every read it made.
- While it is on, nothing on the screen can be pressed. Esc puts the receipt away, then the mode.

It runs on OpenUI's own provenance: `useDataSources()` says which reads each component and each
prop use, and `readSourceTarget()` finds the part under the pointer.

## Screens that change by themselves

Some screens read again every few seconds. Stop the server on port 3000 in another tab and the port
fix redraws with no click: the drawing goes to free, the title says "Port 3000 is free now", and the
one button left is the rerun. wat doesn't claim it stopped anything.

Only quick reads repeat (who holds a port, your dev servers, the top processes, one process,
`git status`, your agents), and never more often than every 2 seconds. The guard turns down anything
else, so a disk scan never runs on a timer.
