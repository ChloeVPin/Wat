# Progress

## Dec 9 (day 1): M0 groundwork

**Works**
- Tool contract (`packages/tools/src/specs.ts`): 25 typed tools, zod-validated at one choke point (`guard`).
- Real-machine tools (`packages/tools/src/node`): 192 tests passing on Linux. Redactor, path allowlist, undo log.
- CLI (`packages/cli`): `wat`, `wat <question>`, pipe mode, `wat run --`, `wat init zsh|bash`, status/doctor. 118 tests passing; zsh and bash hooks executed in real shells, tmux capture tested for real.
- OpenUI library (`packages/library`): all nine screens from the brief, prompt generated from the library with ToolSpecs, 10 example programs that parse with zero errors.
- Web demo (`apps/web-demo`): simulated machine behind the same tool contract; every hero flow clicked through in a browser (kill and rerun, undo + ignore .env, free 41.2 GB, delete branches, make GIF, stop a port). Live model route with rate limiting; falls back to labelled recordings.
- Electron panel (`apps/panel`): builds and runs; token-protected 127.0.0.1 bridge verified (401 without token, runtime.json mode 0600); CLI → panel ask verified.
- `scripts/demo-setup.sh` / `demo-reset.sh`: run for real against a temp dir.

**Not done / not verified**
- No live model call has been made yet (no API key). Model choice and the eval pass-rate are open.
- Electron end-to-end with real tools: the CLI reaches the panel, but the model fetch from the main process failed in this Linux sandbox when pointed at a local mock; not yet diagnosed.
- Nothing macOS-specific has been executed: vibrancy, window placement, global hotkey, iTerm2/Terminal.app AppleScript, Trash, pbcopy.
- Eval runner and 30 fixtures (M1), README, MediaPanel preview frame, real ⌘Z wiring in the web demo.

**Design**
- First pass (paper/ink/yellow, Bricolage Grotesque) was rejected as sloppy. Rebuilt as a native macOS utility: system fonts (SF Pro / SF Mono, Inter and JetBrains Mono only as non-Mac fallbacks), AppKit semantic grays, grouped inset lists, system-blue push buttons. Screenshots: `evals/screenshots/`.

**Open questions**
- `wat what's eating my disk` has an unclosed apostrophe in a real shell. The zsh hook can't fix quoting; the video must type `wat "what's eating my disk"` or `wat whats eating my disk`.
- Counter roll is 250 ms per the motion budget; may be too quick to read on video.
