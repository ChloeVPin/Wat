/**
 * The demo machine's kitty config, and what wat's own reader makes of it: the first run's welcome
 * shows "Use my kitty settings" on the demo (demo-settings.ts). The browser can't run the reader
 * (apps/panel/src/main/terminal/looks/ is Node), so its answer is written out here, and
 * apps/panel/src/main/terminal/looks/demo.test.ts checks it against the reader. (No DOM and no
 * Node here: that test loads this file.)
 */
import type { LookResult } from "@wat/library/host";

export const DEMO_HOME = "/Users/sam";
export const KITTY_FILE = `${DEMO_HOME}/.config/kitty/kitty.conf`;
export const KITTY_CONF = `# kitty.conf
font_family      JetBrains Mono
font_size        14.0
background_opacity 0.94
cursor_shape     beam
cursor_blink_interval 0
background       #1d1f21
foreground       #c5c8c6
cursor           #f0c674
selection_background #373b41
color0  #282a2e
color1  #cc6666
color2  #b5bd68
color3  #f0c674
color4  #81a2be
color5  #b294bb
color6  #8abeb7
color7  #c5c8c6
color8  #5c5f66
color9  #d54e53
color10 #b9ca4a
color11 #e7c547
color12 #7aa6da
color13 #c397d8
color14 #70c0b1
color15 #eaeaea
map ctrl+shift+enter new_window
`;

const PALETTE = ["#282a2e", "#cc6666", "#b5bd68", "#f0c674", "#81a2be", "#b294bb", "#8abeb7", "#c5c8c6", "#5c5f66", "#d54e53", "#b9ca4a", "#e7c547", "#7aa6da", "#c397d8", "#70c0b1", "#eaeaea"];

/** What the reader found in KITTY_CONF, and what "Use my kitty settings" changes for it (every colour is set, so the same whatever the terminal's colours are now). */
export const KITTY_LOOK: LookResult = {
  id: "kitty",
  name: "kitty",
  found: {
    from: "kitty",
    files: ["~/.config/kitty/kitty.conf"],
    theme: null,
    palette: Object.fromEntries(PALETTE.map((c, i) => [String(i), c])),
    skipped: [],
    fontSize: 14,
    opacity: 94,
    cursorStyle: "bar",
    cursorBlink: false,
    background: "#1d1f21",
    foreground: "#c5c8c6",
    cursor: "#f0c674",
    selection: "#373b41",
    fontFamily: "JetBrains Mono",
  },
  patch: {
    colors: { background: "#1d1f21", foreground: "#c5c8c6", cursor: "#f0c674", selection: "#373b41", palette: PALETTE, from: "kitty" },
    theme: "custom",
    fontFamily: "JetBrains Mono",
    fontSize: 14,
    opacity: 94,
    cursorStyle: "bar",
    cursorBlink: false,
  },
};
