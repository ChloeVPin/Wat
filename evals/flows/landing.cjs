// The landing page: one version in every link, a film that waits to be asked, a panel that works,
// and a scroll duck that stays out of the way.
const fs = require("node:fs");
const path = require("node:path");
const { flow } = require("./harness.cjs");

const RELEASE = fs.readFileSync(path.join(__dirname, "../../apps/web-demo/src/landing/release.ts"), "utf8");
const VERSION = /VERSION = "([\d.]+)"/.exec(RELEASE)[1];
const LIVE = ".fix-panel[data-live] iframe";

/** The landing page in the check's own tab, which goes back to where it was after. */
async function onLanding(g, fn, size) {
  const { page } = g;
  const back = page.url();
  const was = page.viewportSize();
  const asked = [];
  const listen = (r) => asked.push(new URL(r.url()).pathname);
  page.on("request", listen);
  try {
    if (size) await page.setViewportSize(size);
    const origin = new URL(back).origin;
    await page.goto(`${origin}/landing.html`);
    await page.getByRole("heading", { name: "wat", exact: true }).waitFor();
    await fn(page, { origin, asked });
  } finally {
    page.off("request", listen);
    if (size) await page.setViewportSize(was);
    await page.goto(back);
    await page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
}
const live = async (page) => {
  await page.locator("#fix h2").scrollIntoViewIfNeeded();
  return page.waitForSelector(LIVE, { timeout: 15_000 }).then(() => true, () => false);
};

flow("landing: Download for Mac is the file itself, every version on the page is the one in release.ts, and the first open is explained", [], async (t, g) => {
  await onLanding(g, async (page) => {
    const hero = page.locator(".hero");
    const mac = hero.getByRole("link", { name: "Download for Mac" });
    t.eq(await mac.getAttribute("href"), `https://github.com/ChloeVPin/Wat/releases/download/v${VERSION}/wat-${VERSION}-mac-arm64.dmg`, "the button is the Apple silicon download");
    t.eq(await hero.getByRole("link", { name: "Intel Macs" }).getAttribute("href"), `https://github.com/ChloeVPin/Wat/releases/download/v${VERSION}/wat-${VERSION}-mac-x64.dmg`, "Intel Macs have theirs");
    t.eq(await hero.getByRole("link", { name: "Try it in your browser" }).getAttribute("href"), "/demo", "the demo is a click away");
    const versions = await page.evaluate(() => [...new Set((document.body.innerText + [...document.links].map((a) => a.href).join(" ")).match(/(?<![\d.])\d+\.\d+\.\d+(?![\d.]*\d)/g))]); // not 127.0.0.1
    t.eq(versions, [VERSION], "one version on the whole page");
    await mac.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
    await mac.click();
    t.ok(await hero.getByText("click Open Anyway").waitFor({ timeout: 2000 }).then(() => true, () => false), "a click on it says how to open wat the first time");
    t.ok(!/\b(?:safe|seamless)\b|\u2014/i.test(await page.locator("body").innerText()), "nothing on the page is called safe");
  });
});

flow("landing: the film is a picture until it is asked for, and nothing of it loads before", [], async (t, g) => {
  await onLanding(g, async (page, { origin, asked }) => {
    const film = /FILM = "([^"]+)"/.exec(RELEASE)[1];
    const still = /FILM_STILL = "([^"]+)"/.exec(RELEASE)[1];
    await page.waitForTimeout(800);
    t.eq([await page.locator("video").count(), asked.includes(film)], [0, false], "no video on the page, and none asked for");
    // The page server answers a missing file with the demo's page, so look at what came back.
    const mp4 = await (await page.request.get(origin + film)).body();
    t.ok(mp4.subarray(4, 8).toString() === "ftyp" && mp4.length > 1e6, `the site serves the film (${mp4.length} bytes)`);
    const jpg = await (await page.request.get(origin + still)).body();
    t.ok(jpg[0] === 0xff && jpg[1] === 0xd8, `and its picture (${jpg.length} bytes)`);
    await page.getByRole("button", { name: "Play the film" }).click();
    t.eq(await page.locator(".film video").evaluate((v) => [v.getAttribute("src"), v.controls, v.muted, document.activeElement === v]), [film, true, false, true], "a click brings the video, with controls, sound and the keys");
  });
});

flow("landing: the panel on the page works: it asks first, fixes the port, and leaves the keys and the scroll to the page until then", [], async (t, g) => {
  await onLanding(g, async (page, { asked }) => {
    t.eq(asked.includes("/demo"), false, "the panel isn't loaded at the top of the page");
    t.ok(await live(page), "near it, the live panel takes the picture's place");
    await page.waitForTimeout(600);
    t.eq(await page.evaluate(() => document.activeElement.tagName), "BODY", "without taking the keys");
    const panel = page.frameLocator(LIVE);
    await panel.getByRole("button", { name: /^Stop it and rerun/ }).click();
    const ask = panel.getByRole("button", { name: /^Stop old-landing\?/ });
    t.ok(await ask.waitFor({ timeout: 3000 }).then(() => true, () => false), "the yellow button asks first, naming what it stops");
    const y = await page.evaluate(() => scrollY);
    await page.waitForTimeout(450);
    await ask.click();
    t.ok(await panel.getByText("Running on :3000").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "and then fixes it");
    t.eq(await page.evaluate(() => scrollY), y, "the page stays where it was");
    t.eq(asked.filter((p) => p.startsWith("/api/")), [], "no model was asked");
  });
});

flow("landing: on a phone the demo comes first, nothing hangs past the side, and every target is a finger wide", [], async (t, g) => {
  await onLanding(
    g,
    async (page) => {
      t.eq(await page.locator(".hero .ink-btn").allInnerTexts(), ["Try it in your browser", "Download for Mac"], "the demo, then the download");
      t.ok(await live(page), "the live panel comes in");
      t.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
      const small = await page.locator(".ink-btn, footer nav a").evaluateAll((els) => els.map((e) => [e.textContent, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
      t.eq(small, [], "buttons and the footer's links are 44px high or more");
    },
    { width: 390, height: 844 },
  );
});

flow("landing: the scroll duck starts in the icon, has a stop at each part of the page and never takes a click", [], async (t, g) => {
  await onLanding(g, async (page) => {
    await page.waitForFunction(() => !!document.querySelector(".duck-layer")?.dataset.stops, null, { timeout: 5000 });
    const duck = await page.locator(".duck-layer").evaluate((n) => ({ stops: n.dataset.stops.split(" "), at: n.dataset.at, events: getComputedStyle(n).pointerEvents }));
    t.eq(duck.stops, ["home", "film", "fix", "safety", "closing", "footer"], "its stops, down the page");
    t.eq([duck.at, duck.events], ["home", "none"], "it sits in the icon at the top");
  });
});
