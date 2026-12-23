<img src="apps/panel/build/icons/128x128.png" alt="wat's duck" width="64">

# wat

A terminal helper that explains what just failed and offers a fix.

It is a terminal of its own, for macOS 13 or newer and Linux. When a command fails, type `wat` and a panel opens beside it with the reason and buttons for a fix. Nothing changes until you click one.

**You need a model for that**: your own API key, or a coding agent you are already signed into, such as Claude Code or Codex. [Some screens work without one](docs/how-it-works.md#any-model-or-an-agent-you-already-use), such as `wat run this` and `wat what changed`.

## Install

[Download the latest release](https://github.com/ChloeVPin/Wat/releases/latest). On a Mac, open the `.dmg` and drag wat to Applications.

wat is not notarized, so macOS blocks it the first time. Click Done, then open System Settings → Privacy & Security and click **Open Anyway**.

[Linux packages and building it yourself](docs/install.md). Or [try the demo](https://ohwat.vercel.app/demo) in your browser first.

## Usage

```
$ npm run dev
Error: listen EADDRINUSE: address already in use :::3000
$ wat
wat → panel
```

<img src="evals/visual-baseline/demo.fix.desk.light.png" alt="The web demo of wat. On the left a terminal with two tabs, where npm run dev failed because port 3000 is taken. On the right the panel: old-landing has been asleep on the port for 3 days, with buttons to stop it and rerun, use port 3001 instead, or open what is on 3000." width="720">

## Documentation

[Terminal](docs/terminal.md) · [Commands](docs/commands.md) · [Agents](docs/agents.md) · [How it works](docs/how-it-works.md) · [Safety](docs/safety.md) · [Host the demo](docs/deploy.md) · [Development](docs/development.md) · [Security](SECURITY.md) · [Site](https://ohwat.vercel.app)

## License

[MIT](LICENSE)
