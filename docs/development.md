# Work on wat

Node 22, pnpm 10 and git. [Install](install.md#build-it-yourself) has the commands to run the app from a
checkout, [deploy](deploy.md#locally-while-changing-it) the ones for the browser demo.

## Layout

```
packages/library   the OpenUI component library, prompt, guard, model client, panel shell
packages/tools     typed tool specs (zod) and their guarded Node implementations
packages/cli       `wat`: shell hooks, scrollback capture, doctor, the bridge to the app
apps/panel         Electron: the terminal (xterm.js, node-pty, shell integration), the panel, tray, 127.0.0.1 bridge with a bearer token, model stream, tool IPC
apps/web-demo      the landing page, the browser demo, its gallery, the hosted model route and its deploy scripts
evals              fixtures, eval runner, visual/flow/accessibility/e2e/perf checks, screenshots
docs               these pages, the release notes and the folder map
```

Folder by folder, down to what each part does: [the map](map.md).

## Checks

```sh
pnpm check        # everything, offline, the way CI runs it (a few minutes)
```

Typechecks; file sizes; unit tests in every package (the CLI's hooks in real zsh, bash and fish inside tmux); the
mock model through the real harness on every fixture, gated at 100% parse, tools and safety; every
gallery state against its baseline, pixel for pixel; every button on every screen of the demo machine,
and what happens when each tool fails; axe on every gallery state and both pages; the real Electron app
end to end in a real terminal. `pnpm check --only=typecheck,test` runs only those steps, and
[`check.mjs`](../scripts/check.mjs) names them all. `pnpm eval` runs the fixtures against a live model.

- The visual baselines are drawn by one pinned Chromium on Linux, so CI's macOS job runs only the
  typechecks, the unit tests and the app end to end.
- Run them as a normal user. The checks that lock a folder with `chmod 000` (in `files.test.ts`, and the
  unreadable Trash in the app's) fail as root, which can read it anyway.

To check a build the way a user would meet it (scratch home, no Node on PATH, the Settings step, a
port conflict in zsh in tmux, the packaged `wat`, the same failure in wat's own terminal and `wat`
typed there, `wat` starting the app, the offer to replace an
out-of-date `wat`, screenshots in light and dark): `node apps/panel/scripts/packaged-e2e.cjs --from
<package>`, where the package is the `.tar.gz`, `.AppImage`, an installed directory (`/opt/wat`), the
Mac `.zip` or a `wat.app` (on Linux, under `xvfb-run -a -s "-screen 0 2560x1800x24"`; needs tmux, zsh
and python3; add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for a live model). `release.yml` runs it on
each Linux package and on macOS.

## What no check covers

These need a person, a permission or a real service:

- macOS asking whether wat may control iTerm2 or Terminal.app, and the capture and rerun behind it;
- the first opening of a downloaded copy on a Mac;
- the system's own idle, lock and sleep signals behind "While you were away" (the check starts the
  break by hand);
- starting a real Docker, and a push to a hosted remote (the tests push to local bare repositories);
- the agent guard inside a real session of each agent. The hooks are written and tested against each
  agent's documentation.

## Release

Push a `v*` tag, or run [`release.yml`](../.github/workflows/release.yml) by hand with the tag to
create. It builds both systems' packages, checks each one, and publishes them with `SHA256SUMS.txt`.
The notes are `docs/releases/<tag>.md`, with the install steps added under them. Run without a tag, it
only builds and checks. Once the release is out, put its version in
[`release.ts`](../apps/web-demo/src/landing/release.ts), where the landing page's downloads get it. An
older film goes with its release, not in the repository.

The project's pictures are taken from the demo: `node evals/shell.cjs` makes them again.
