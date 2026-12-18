import assert from "node:assert/strict";
import { test } from "node:test";
import { withTerminalPrefs } from "../prefs";
import { lookPatch } from "./found";
import { defaultProfile, familyOf, iterm2Color, iterm2Found, readITerm2 } from "./iterm2";
import { parsePlist } from "./plist";

const HOME = "/Users/ana";
const FILE = `${HOME}/Library/Preferences/com.googlecode.iterm2.plist`;

const colour = (r: number, g: number, b: number, extra = "") => `<dict>
\t\t\t\t<key>Alpha Component</key>
\t\t\t\t<real>1</real>
\t\t\t\t<key>Blue Component</key>
\t\t\t\t<real>${b}</real>
\t\t\t\t<key>Color Space</key>
\t\t\t\t<string>sRGB</string>
\t\t\t\t<key>Green Component</key>
\t\t\t\t<real>${g}</real>
\t\t\t\t<key>Red Component</key>
\t\t\t\t<real>${r}</real>${extra}
\t\t\t</dict>`;

// What `plutil -convert xml1 -o - com.googlecode.iterm2.plist` prints, cut down to two profiles.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>AlternateMouseScroll</key>
\t<true/>
\t<key>Default Bookmark Guid</key>
\t<string>2B9E6F4A-4B27-4C1B-9E0B-1C3A2F0D5E77</string>
\t<key>NSWindow Frame SharedPreferences</key>
\t<string>1124 424 606 469 0 0 2560 1415 </string>
\t<key>NoSyncLastUpdate</key>
\t<date>2026-11-02T09:14:22Z</date>
\t<key>NoSyncTipsDisabled</key>
\t<false/>
\t<key>New Bookmarks</key>
\t<array>
\t\t<dict>
\t\t\t<key>Guid</key>
\t\t\t<string>0F4A11C2-AAAA-4000-8000-000000000001</string>
\t\t\t<key>Name</key>
\t\t\t<string>Old one</string>
\t\t\t<key>Normal Font</key>
\t\t\t<string>Monaco 12</string>
\t\t</dict>
\t\t<dict>
\t\t\t<key>Ansi 0 Color</key>
\t\t\t${colour(0.0784, 0.0824, 0.1176)}
\t\t\t<key>Ansi 1 Color</key>
\t\t\t${colour(0.9686, 0.4627, 0.5569)}
\t\t\t<key>Ansi 9 Color</key>
\t\t\t${colour(1, 0.5, 0)}
\t\t\t<key>Background Color</key>
\t\t\t${colour(0.102, 0.1059, 0.149)}
\t\t\t<key>Background Image Location</key>
\t\t\t<string></string>
\t\t\t<key>Blinking Cursor</key>
\t\t\t<true/>
\t\t\t<key>Blur</key>
\t\t\t<true/>
\t\t\t<key>Blur Radius</key>
\t\t\t<real>8.5</real>
\t\t\t<key>Columns</key>
\t\t\t<integer>120</integer>
\t\t\t<key>Cursor Color</key>
\t\t\t${colour(0.7529, 0.7922, 0.9608)}
\t\t\t<key>Cursor Type</key>
\t\t\t<integer>1</integer>
\t\t\t<key>Foreground Color</key>
\t\t\t${colour(0.7529, 0.7922, 0.9608)}
\t\t\t<key>Guid</key>
\t\t\t<string>2B9E6F4A-4B27-4C1B-9E0B-1C3A2F0D5E77</string>
\t\t\t<key>Icon</key>
\t\t\t<data>
\t\t\tiVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk
\t\t\t</data>
\t\t\t<key>Keyboard Map</key>
\t\t\t<dict/>
\t\t\t<key>Name</key>
\t\t\t<string>Tokyo &amp; Night</string>
\t\t\t<key>Normal Font</key>
\t\t\t<string>JetBrainsMono-Regular 13.5</string>
\t\t\t<key>Selection Color</key>
\t\t\t${colour(0.1569, 0.2039, 0.3412)}
\t\t\t<key>Tags</key>
\t\t\t<array/>
\t\t\t<key>Transparency</key>
\t\t\t<real>0.15</real>
\t\t</dict>
\t</array>
</dict>
</plist>
`;

test("an XML plist: dict, array, string, real, integer, true, false; data and date passed over", () => {
  const root = parsePlist(XML);
  assert.ok(root instanceof Map);
  assert.equal(root.get("AlternateMouseScroll"), true);
  assert.equal(root.get("NoSyncTipsDisabled"), false);
  assert.equal(root.get("NoSyncLastUpdate"), null);
  const list = root.get("New Bookmarks");
  assert.ok(Array.isArray(list) && list.length === 2);
  const p = list[1] as Map<string, unknown>;
  assert.equal(p.get("Columns"), 120);
  assert.equal(p.get("Name"), "Tokyo & Night");
  assert.equal(p.get("Background Image Location"), "");
  assert.equal(p.get("Icon"), null);
  assert.deepEqual(p.get("Tags"), []);
  assert.deepEqual(p.get("Keyboard Map"), new Map());
  assert.deepEqual(parsePlist('<plist version="1.0"><array><string>a &lt;b&gt; &#233;&#x1F986;</string><integer>-3</integer><string/></array></plist>'), ["a <b> é🦆", -3, ""]);
});

test("a plist that isn't one, or is cut off, is unreadable as a whole; it never throws", () => {
  for (const bad of ["", "bplist00\u0000\u0001", "<plist><dict><key>a</key></dict></plist>", "<plist><dict><key>a</key><string>x</dict></plist>", "<plist><real>abc</real></plist>", "<plist><dict>", "<plist><frob/></plist>", "<plist><string>a < b</string></plist>", "<plist>" + "<array>".repeat(500) + "</array>".repeat(500) + "</plist>"]) {
    assert.equal(parsePlist(bad), undefined, bad.slice(0, 40));
  }
  assert.doesNotThrow(() => parsePlist("<".repeat(10000)));
});

test("colours from their components; a font family from its PostScript name", () => {
  assert.equal(iterm2Color(new Map([["Red Component", 1], ["Green Component", 0.5], ["Blue Component", 0]])), "#ff8000");
  assert.equal(iterm2Color(new Map([["Red Component", 2], ["Green Component", -1], ["Blue Component", 0]])), "#ff0000");
  assert.equal(iterm2Color(new Map([["Red Component", 1]])), null);
  assert.equal(iterm2Color("red"), null);
  for (const [ps, family] of [
    ["JetBrainsMono-Regular", "JetBrains Mono"],
    ["SFMono-Regular", "SF Mono"],
    ["Menlo-Regular", "Menlo"],
    ["Monaco", "Monaco"],
    ["FiraCode-Retina", "Fira Code"],
    ["SourceCodePro-SemiBoldItalic", "Source Code Pro"],
    ["MesloLGSNF-Regular", "MesloLGS NF"],
    ["HackNerdFontMono-Regular", "Hack Nerd Font Mono"],
    ["IBMPlexMono", "IBM Plex Mono"],
    ["DejaVuSansMono-Bold", "DejaVu Sans Mono"],
    ["CourierNewPSMT", "Courier New"],
    ["PTMono-Regular", "PT Mono"],
  ]) {
    assert.equal(familyOf(ps!), family, ps);
  }
});

test("the default profile: the one whose Guid the file names; else the first", () => {
  const root = parsePlist(XML)!;
  assert.equal(defaultProfile(root)?.get("Name"), "Tokyo & Night");
  const noGuid = parsePlist(XML.replace("<key>Default Bookmark Guid</key>", "<key>Other</key>"))!;
  assert.equal(defaultProfile(noGuid)?.get("Name"), "Old one");
  assert.equal(defaultProfile(new Map()), null);
  assert.equal(defaultProfile(undefined), null);
});

test("what a profile sets: colours, palette, font and size, opacity, blur, cursor, blink; nothing else", () => {
  const f = iterm2Found(parsePlist(XML), "~/Library/Preferences/com.googlecode.iterm2.plist");
  assert.equal(f.from, "iterm2");
  assert.equal(f.profile, "Tokyo & Night");
  assert.equal(f.background, "#1a1b26");
  assert.equal(f.foreground, "#c0caf5");
  assert.equal(f.cursor, "#c0caf5");
  assert.equal(f.selection, "#283457");
  assert.deepEqual(f.palette, { 0: "#14151e", 1: "#f7768e", 9: "#ff8000" });
  assert.equal(f.fontFamily, "JetBrains Mono");
  assert.equal(f.fontSize, 13.5);
  assert.equal(f.opacity, 85);
  assert.equal(f.blur, true);
  assert.equal(f.cursorStyle, "bar");
  assert.equal(f.cursorBlink, true);
  assert.deepEqual(f.skipped, []);
  assert.deepEqual(Object.keys(f).sort(), ["background", "blur", "cursor", "cursorBlink", "cursorStyle", "files", "fontFamily", "fontSize", "foreground", "from", "opacity", "palette", "profile", "selection", "skipped", "theme"].sort());
  const saved = withTerminalPrefs({}, lookPatch(f)).terminal;
  assert.equal(saved.colors?.from, "iterm2");
  assert.equal(saved.fontFamily, "JetBrains Mono");
  assert.equal(saved.opacity, 85);
});

test("what wat can't use is said: a bad colour, an odd font, a cursor type it lacks; an unreadable file", () => {
  const xml = `<plist><dict><key>New Bookmarks</key><array><dict>
    <key>Background Color</key><string>black</string>
    <key>Ansi 3 Color</key><dict><key>Red Component</key><real>1</real></dict>
    <key>Normal Font</key><string>Weird;Font{} 12</string>
    <key>Cursor Type</key><integer>3</integer>
    <key>Transparency</key><real>0.9</real>
  </dict></array></dict></plist>`;
  const f = iterm2Found(parsePlist(xml), "x.plist");
  assert.equal(f.background, undefined);
  assert.equal(f.fontSize, 12);
  assert.equal(f.fontFamily, undefined);
  assert.equal(f.opacity, 10);
  assert.equal(lookPatch(f).opacity, 30);
  assert.deepEqual(f.skipped, ['"Background Color" = … (not a colour)', '"Ansi 3 Color" = … (not a colour)', '"Normal Font" = Weird;Font{} 12 (a name wat can\'t use)', '"Cursor Type" = 3 (not a cursor wat has)']);
  assert.deepEqual(iterm2Found(undefined, "/p/com.googlecode.iterm2.plist").skipped, ["com.googlecode.iterm2.plist (not a plist wat could read)"]);
  assert.deepEqual(iterm2Found(new Map(), "/p/a.plist").skipped, ["a.plist (no profile in it)"]);
});

test("macOS only, through the injected plutil: never asked elsewhere, and nothing when the file isn't there", async () => {
  const asked: string[] = [];
  const plist = async (f: string) => (asked.push(f), f === FILE ? XML : null);
  const base = { home: HOME, env: {}, read: () => null, plist };
  assert.equal(await readITerm2({ ...base, platform: "linux" }), null);
  assert.equal(await readITerm2({ ...base, platform: "darwin", plist: undefined }), null);
  assert.deepEqual(asked, []);
  const f = await readITerm2({ ...base, platform: "darwin" });
  assert.deepEqual(asked, [FILE]);
  assert.deepEqual(f?.files, ["~/Library/Preferences/com.googlecode.iterm2.plist"]);
  assert.equal(f?.profile, "Tokyo & Night");
  assert.equal(await readITerm2({ ...base, home: "/Users/nobody", platform: "darwin" }), null);
});
