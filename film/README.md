# The 0.1.8 launch film

A 61 s film of wat 0.1.8 at 1080p60, made from the real web demo. Every shot is the demo page itself, filmed
frame by frame on a virtual clock under a CSS camera. Nothing on screen is mocked up: every word is the app's own.

`reference/` holds the finished cut (720p copy, `wat-0.1.8-film-720p.mp4`) and the three thumbnails with their
160 px test.

## What's here

| Path | What it does |
| --- | --- |
| `rig/rig.cjs` | Films one shot: opens the demo in Chromium with begin-frame control, steps the film clock, sends real keys and clicks, writes `work/shots/<name>.mp4` and `.json` (sound cues) |
| `rig/layer.js`, `rig/film.css` | The camera, pointer, captions and marks drawn over the page (a pure function of the shot's time) |
| `rig/clock.js` | The virtual clock: timers, animation frames and Web Animations all follow it |
| `shots/*.cjs` | One file per shot: page, length, pre-roll, camera keys, captions, marks, pointer path, input cues |
| `cards/cards.html` | The title and end cards. `cards/frame45.html` is the 4:5 frame (`out/frame-4x5.png`) |
| `render_all.sh` | Renders all 18 shots, three at a time, three tries each (about 25 minutes) |
| `edit.py` | Cuts the shots to the music's bar grid, mixes the music and the sounds, loudnorms to -14 LUFS and writes the master, a 720p Discord copy under 20 MB and the 4:5 version |
| `thumbs/make.cjs` | The three 1280x720 thumbnails and their 160x90 test |
| `tools_*.py`, `tools_probe.cjs` | Contact sheets, probing the page, and building the sound bank |

## What you need

- Node 22, pnpm, ffmpeg, Python 3 with numpy and Pillow, and Playwright with its Chromium (`require("playwright")`).
- The sounds, which aren't in the repo because of their licences:
  - Music: Mixkit track 834 (Mixkit free licence), saved as `music/834.mp3`.
  - Sound effects: Mixkit previews by ID in `sfx/raw/<id>.mp3`, using IDs 1119, 1125, 1492, 2531, 2532, 2539, 2623,
    3011 and 3194. Then run `python3 tools_sfxbank.py` to build `sfx/bank/`. The squeak is wat's own
    (`sfx/squeak.wav`, the terminal's two chirps rendered offline).

## Making it

From the repo root, build the demo and serve it with no `WAT_*` variables set (the page then replays its
recorded screens):

```bash
pnpm install && pnpm demo:build
```

```bash
env -u WAT_API_KEY -u WAT_BASE_URL -u WAT_MODEL PORT=4199 node apps/web-demo/scripts/serve.mjs
```

In `film/`, serve the cards:

```bash
python3 -m http.server 4200
```

Preview one shot (1x, every 6th frame, with a contact sheet in `work/preview/`):

```bash
node rig/rig.cjs shots/knows.cjs --preview
```

Render everything, then cut and mix:

```bash
bash render_all.sh && python3 edit.py all
```

## The cut

Music: 110 a minute, one bar is 2.18183 s, bar n starts at 2.4544 + n x 2.18183 s, and the drop is bar 14 (33.0 s).

| Time (s) | Shot | On screen |
| --- | --- | --- |
| 0.000 | cold | `npm run dev` fails in wat's terminal: port 3000 is taken |
| 2.454 | title | "wat" drawn on a sheet of grid paper |
| 4.636 | magic | `wat` typed; "A model writes the screen." |
| 11.182 | knows | How wat knows: the read (`port_owner`) and what came back (`pid: 48211`) marked; "Every part shows where it came from." |
| 15.545 | ask | Stop it and rerun becomes "Stop old-landing?"; "Nothing runs until you click." |
| 17.727 | live | The ghost leaves, the box says free, "Port 3000 is free now"; "The screen updates itself." |
| 22.091 | sent | A key in a question, and What wat sent with `[redacted:stripe-key]`; "Secrets are taken out first." |
| 24.273 | agents | 3 agents at work; "Your coding agents, watched." |
| 27.000 | changed | What Claude Code changed, Put this file back |
| 29.727 | handoff | Hand to Claude Code types the problem into the agent's tab; "Handed to Claude Code." |
| 33.000 | away | The drop: While you were away; "What did I miss?" |
| 41.727 | m-git, m-disk, m-whatif, m-palette, m-split, m-peek | Montage, one cut every three or four beats |
| 52.636 | end | The duck lands, "wat", ohwat.vercel.app, Built with OpenUI |

## Rules learned

- The camera's scale transform breaks anything the app places with getBoundingClientRect (the How wat knows
  card): pin it with shot CSS measured at scale 1 (`cfg.css`).
- On the drop, the new shot's subject must be on screen in the first frame or two.
- Title and end cards cut in at full opacity; a short fade over the slate reads as a gray box.
- When a click sends something elsewhere, show cause and effect in one wide frame, then frame the whole block
  where it landed. A push into the empty space under it reads as "a blank screen".
- Measure the finished mix for the build: momentary loudness every 0.5 s
  (`ffmpeg -v verbose -i X -af ebur128=framelog=verbose -f null -`). Every montage cut lands on a kick, within 1 to 14 ms.
- 128k AAC overshoots a -1 dBTP master: the Discord copy goes through a limiter.
