# Install wat

wat runs on macOS 13 or newer (Apple silicon and Intel) and on Linux (x64). Version 0.1.8 and earlier
use an older Electron that still supports macOS 12. There is no Windows build.

Most fixes need a model: your own API key, or a coding agent you are already signed into. Which ones
work, and what wat does without one: [how it works](how-it-works.md#any-model-or-an-agent-you-already-use).

## Download

**[The latest release](https://github.com/ChloeVPin/Wat/releases/latest)**, built and checked by
[`release.yml`](../.github/workflows/release.yml):

- **macOS** (`arm64` for Apple silicon, `x64` for Intel): open the `.dmg` and drag wat to
  Applications. It is signed ad hoc, not with an Apple Developer ID, and not notarized, so the first
  launch says macOS can't verify it: click Done, then in System Settings → Privacy & Security click
  **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/wat.app` once).
- **Linux** (x64): the `.deb` (`sudo apt install ./wat-*.deb`), the `.AppImage` (`chmod +x`, then run it;
  Ubuntu 24.04 needs `sudo apt install libfuse2t64` for any AppImage), or the `.tar.gz` (run `wat-app`
  inside). Ubuntu 24.04 and later keep apps without an AppArmor rule from Chromium's sandbox: the `.deb`
  installs one and the AppImage's launcher copes, but for the `.tar.gz` make its sandbox helper setuid
  once: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

wat says when a new version is out, and never downloads or installs one by itself.

## The first time you open it

A short welcome comes first, beside the terminal: pick how the
terminal looks, bring your settings over from Ghostty, iTerm2, kitty, Alacritty or WezTerm (a button
for each one whose config is on this machine; a click reads that file and never writes to it), and
set up the agent guard for the coding agents that have run here. Every step can be skipped, and all
of it is in Settings too.

Then Settings offers **wat in your terminal**, for using `wat` in other terminals. It shows exactly what it
would do (`~/.local/bin/wat`, a link to the app's own `wat` command, and the lines it adds to
`~/.zshrc`, `~/.bashrc` (`~/.bash_profile` on macOS) or fish's config, with a backup), and changes
nothing until you click. No Node needed: the command runs on the app's own runtime. What that costs:
[safety](safety.md#the-wat-command-in-the-app).

## Try it

Break something and type `wat` (in wat's terminal, or in your own once `wat setup` has run), or ask:
`wat why is my disk full`. `wat doctor` checks the whole setup and says what to fix.

Each fix wat runs draws a line in your field guide (`g` in the panel, or `wat open my field guide`).
**Your turn**: under a fix that worked, `t` says you'll type that one yourself next
time: then the panel waits, shows the command as a drawing with its parts left blank, and reads
what you type from the shell hook's record (it runs nothing); typed with exit 0, it's stamped in
your guide. `wat forget` empties it.

[`scripts/demo-setup.sh`](../scripts/demo-setup.sh) builds a throwaway playground (a port squatter, a
committed `.env`, stale build folders, merged branches);
[`scripts/demo-reset.sh`](../scripts/demo-reset.sh) removes it.

## Build it yourself

From a checkout (Node 22, pnpm 10 with `corepack enable`, git):

```sh
git clone --depth 1 https://github.com/ChloeVPin/Wat && cd Wat
pnpm install
pnpm package                      # Linux: AppImage, .deb, .tar.gz in apps/panel/dist/
pnpm --filter @wat/panel package:mac   # on a Mac: .dmg and .zip
```

Or run it straight from the checkout, no packaging:

```sh
pnpm install
pnpm --filter @wat/cli build && npm install -g ./packages/cli   # puts `wat` on your PATH
wat setup                         # adds the shell hook (zsh, bash or fish): shows the diff, asks first
pnpm --filter @wat/panel start    # wat's terminal opens; the duck is in the menu bar / tray; Alt+Space shows or hides it
```

If Electron exits at start because its sandbox can't run (as root, or some Linux setups), start it
with `pnpm --filter @wat/panel start --no-sandbox`.
