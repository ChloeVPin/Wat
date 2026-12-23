import { useState } from "react";
import { ARROW } from "./duck-ink";
import { Ink } from "./DuckInk";
import { FixPanel } from "./FixPanel";
import { HeroFilm } from "./HeroFilm";
import { InkLink } from "./InkButton";
import { LiveLogo } from "./LiveLogo";
import { LINUX, MAC_ARM, MAC_INTEL, RELEASE, REPO, VERSION } from "./release";
import { ScrollDuck } from "./ScrollDuck";
import { useEntrance, useMedia, useReducedMotion } from "./useEntrance";

/** What macOS asks the first time, said where the download is. */
const FIRST_OPEN = (
  <>
    wat isn't notarized by Apple. The first time, click Done, then open System Settings, Privacy &amp; Security, and click Open Anyway.
  </>
);

/** Each is a rule in docs/safety.md, which says where it is enforced. */
const SAFETY = [
  "Anything risky asks first, and names what it touches.",
  "Folders go to the Trash. A dropped commit leaves a backup.",
  "Your model sees the command, its last lines and a few facts, with secrets taken out. Never what's in your files.",
];

export function Landing() {
  useEntrance();
  const reduced = useReducedMotion();
  // A phone can't run it, so there the demo comes first.
  const phone = useMedia("(max-width: 560px)");
  const [downloaded, setDownloaded] = useState(false);

  const download = (
    <InkLink key="download" kind={phone ? "plain" : "go"} href={MAC_ARM} onClick={() => setDownloaded(true)}>
      Download for Mac
    </InkLink>
  );
  const demo = (
    <InkLink key="demo" kind={phone ? "go" : "plain"} href="/demo">
      Try it in your browser
    </InkLink>
  );

  return (
    <>
      <header className="hero" id="top">
        <LiveLogo withDuck={reduced} />
        <h1>wat</h1>
        <p className="lead">A terminal that explains what just failed, with buttons that fix it.</p>
        <div className="actions">{phone ? [demo, download] : [download, demo]}</div>
        <p className="small" role="status">
          {downloaded ? (
            FIRST_OPEN
          ) : (
            <>
              Also for <a href={MAC_INTEL}>Intel Macs</a> and <a href={LINUX}>Linux</a>. You bring the model: a key, or an agent you're signed in to.
            </>
          )}
        </p>
      </header>

      <main>
        <HeroFilm />

        <section className="split" id="fix">
          <div className="words">
            <h2 data-duck-stop="magnifier" data-duck-word="screen One">
              One screen, not&nbsp;a&nbsp;chat.
            </h2>
            <p>wat reads the error, looks at your machine and draws what it found. The fix is a button, with its command written under it.</p>
            <div className="nudge">
              <p>Go on, press the yellow one.</p>
              <svg className="duck-ink" viewBox="0 0 92 40" width="92" height="40" aria-hidden="true">
                <Ink paths={ARROW} />
              </svg>
            </div>
            <p className="small">It runs on a pretend machine. Nothing on yours changes.</p>
          </div>
          <FixPanel />
        </section>

        <section className="split" id="safety">
          <h2 data-duck-stop="hardhat" data-duck-word="changes Nothing">
            Nothing changes until you&nbsp;click.
          </h2>
          <div>
            <ul>
              {SAFETY.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <a className="more" href={`${REPO}/blob/main/docs/safety.md`}>
              Every rule, and where it's enforced
            </a>
          </div>
        </section>

        <section className="closing" aria-labelledby="closing-title">
          <h2 id="closing-title" data-duck-stop="partyhat" data-duck-mood="happy" data-duck-word="wat" data-duck-id="closing">
            When something breaks,
            <br />
            type wat.
          </h2>
          <InkLink kind="go" href={phone ? "/demo" : MAC_ARM}>
            {phone ? "Try it in your browser" : "Download for Mac"}
          </InkLink>
          {!phone && <p className="small">{FIRST_OPEN}</p>}
        </section>
      </main>

      <footer data-duck-stop="nightcap" data-duck-mood="asleep" data-duck-id="footer" data-duck-at="0.5 0.6" data-duck-inset="0">
        <nav aria-label="Footer">
          <a href="/demo">Demo</a>
          <a href={`${REPO}#documentation`}>Docs</a>
          <a href={RELEASE}>What's new in {VERSION}</a>
          <a href={REPO}>GitHub</a>
        </nav>
        <p>
          Made by <a href="https://x.com/chloevalesquez">Chloe V</a> for OpenUI's Burn The Chat. MIT.
        </p>
      </footer>

      {!reduced && <ScrollDuck />}
    </>
  );
}
