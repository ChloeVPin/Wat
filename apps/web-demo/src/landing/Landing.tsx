import { HeroFilm } from "./HeroFilm";
import { LiveLogo } from "./LiveLogo";
import { Pill } from "./Pill";
import { ScrollDuck } from "./ScrollDuck";
import { useEntrance, useReducedMotion } from "./useEntrance";
import { RELEASE_0_1_2, RELEASE_0_1_3, RELEASE_0_1_4, RELEASE_0_1_5, RELEASE_0_1_6, RELEASE_0_1_7, RELEASE_0_1_8, SHOW_0_1_3, SHOW_0_1_4, SHOW_0_1_5, SHOW_0_1_6, SHOW_0_1_7, SHOW_0_1_8 } from "./release";

const REPO = "https://github.com/ChloeVPin/Wat";
// 0.1.2 on have builds for both Macs and for Linux: their links go to the release, where each one is named.
const RELEASE = `${REPO}/releases/tag/${RELEASE_0_1_8 ? "v0.1.8" : RELEASE_0_1_7 ? "v0.1.7" : RELEASE_0_1_6 ? "v0.1.6" : RELEASE_0_1_5 ? "v0.1.5" : RELEASE_0_1_4 ? "v0.1.4" : RELEASE_0_1_3 ? "v0.1.3" : "v0.1.2"}`;
const MAC_ARM = RELEASE_0_1_2 ? RELEASE : `${REPO}/releases/download/v0.1.1/wat-0.1.1-mac-arm64.dmg`;
const MAC_INTEL = RELEASE_0_1_2 ? RELEASE : `${REPO}/releases/download/v0.1.1/wat-0.1.1-mac-x64.dmg`;
// (a preview with ?next keeps it on the way to the demo)
const DEMO = (SHOW_0_1_8 && !RELEASE_0_1_8) || (SHOW_0_1_7 && !RELEASE_0_1_7) || (SHOW_0_1_6 && !RELEASE_0_1_6) || (SHOW_0_1_5 && !RELEASE_0_1_5) || (SHOW_0_1_4 && !RELEASE_0_1_4) || (SHOW_0_1_3 && !RELEASE_0_1_3) ? "/demo?next" : "/demo";
const VERSION = RELEASE_0_1_8 ? "v0.1.8" : RELEASE_0_1_7 ? "v0.1.7" : RELEASE_0_1_6 ? "v0.1.6" : RELEASE_0_1_5 ? "v0.1.5" : RELEASE_0_1_4 ? "v0.1.4" : RELEASE_0_1_3 ? "v0.1.3" : RELEASE_0_1_2 ? "v0.1.2" : "v0.1.1";

const NEW_0_1_8 = [
  <>Back from a break, one card beside the terminal says what happened there: the agent waiting on you, the command that failed with its fix, and what finished.</>,
  <>
    When a fix needs more than a button, <b>Hand to Claude Code</b> types the problem into the agent's input in its tab. It waits there for your
    Enter.
  </>,
  <>Click a dev server's name for its last lines, and a Restart that runs it again in its own tab. One that keeps restarting says so on its chip.</>,
  <>Every screen passes an accessibility check, and the command palette shows its commands in groups.</>,
  <>A folder that comes with its own <code>.git</code> can't start programs of its own when wat reads it.</>,
];

const NEW_0_1_7 = [
  <>
    Select lines in wat's terminal and press <code>⌘.</code> (<code>Ctrl+.</code> on Linux) to ask about only those lines.
    Your dev server keeps running while you ask.
  </>,
  <>Right-click for the system's own menu, with Ask wat about this at the top. With nothing selected, it asks about the line you clicked.</>,
  <>
    Find with <code>⌘F</code>. On a Mac, <code>⌘←</code> and <code>⌘→</code> jump to the ends of the line and <code>⌥←</code>{" "}
    and <code>⌥→</code> move a word, as in other Mac terminals.
  </>,
  <>Quit and open wat again, and each tab shows what it last showed. Keys are hidden before it's saved, and it stays on your machine for 7 days at most.</>,
  <>Every screen says each thing once, and Settings says what each switch does in one line.</>,
  <>Sitting idle, wat uses about a quarter of the CPU it did, and panels out of sight stop animating.</>,
  <>When a fix works, the duck hops once.</>,
];

const NEW_0_1_6 = [
  <>
    <code>wat what changed</code> draws what an agent changed in this folder, with a card for each change worth a look: a key
    written into a file, a test skipped, a change to CI, a new dependency.
  </>,
  <>Put this file back returns a file to how it was, after asking. Undo brings the agent's version back.</>,
  <>When Claude Code, Codex or another agent finishes in wat's terminal, the duck says how many of its changes are worth a look.</>,
  <>An agent in another tab that is waiting on you puts a small duck on that tab, and one notification says what it asked.</>,
  <>Split panes, and a palette that lists every command. A tab closed by mistake comes back where it was.</>,
  <>Drop a file or paste a screenshot and its path is typed at the prompt for your agent. Nothing runs until you press Enter.</>,
  <>Settings reads your iTerm2, kitty, Alacritty or WezTerm config when you click its button, and never writes to it.</>,
];

const NEW_0_1_5 = [
  <>A redesign. The window has no title bar, and the terminal can be see-through while the panel stays paper.</>,
  <>
    Your terminal's look: themes like Dracula, Nord and Catppuccin, or your own colours, with font, size and cursor. "Use my
    Ghostty settings" reads your Ghostty config and never writes it.
  </>,
  <>Screens draw in the order you read them, and red marks only what you could lose.</>,
  <>
    <code>wat what runs here</code> shows what a folder runs on its own: agent hooks, install scripts, git hooks, VS Code tasks
    and <code>.envrc</code>. Each card says when it runs.
  </>,
  <>Clone a repo in wat and the duck reads it before you open it. If something in it starts on its own, the duck says how many.</>,
  <>Each card's Turn this off button asks first and names the file. Undo puts it back.</>,
];

const NEW_0_1_4 = [
  <>
    <code>wat show me my agents</code> draws every coding agent running on your machine: its folder and branch, the files it
    changed, what isn't committed yet, its memory and the ports it serves.
  </>,
  <>A red line joins two agents changing the same file, in one folder or in two worktrees of the same project.</>,
  <>When the agent guard asked you about one of an agent's commands today, that agent's card says which one and how it ended.</>,
  <>A key an agent saved in its settings gets a card of its own, saying whether that file is only on your machine or in a pushed commit.</>,
  <>
    Every button asks first. Save an agent's uncommitted work to a branch while it keeps working, stop it, or take the key out of
    the file. Undo puts the file back.
  </>,
  <>It finds Claude Code, Codex, Copilot CLI, Gemini CLI, Antigravity CLI, Cursor's agent and Grok Build.</>,
];

const NEW_0_1_3 = [
  <>
    Your git, drawn. <code>wat show me my git</code> draws your commits and origin's on either side of where they split. Point at a
    button and the drawing shows what it would do.
  </>,
  <>
    <code>wat if &lt;command&gt;</code> reads what a command would do here before it runs, with wat's version of the line to copy.
  </>,
  <>A risky command from Codex, Copilot CLI, Gemini CLI or Cursor asks you first, as Claude Code's does.</>,
  <>How wat knows. Click any part of a screen to see which read on your machine found it, and when.</>,
  <>Screens that update themselves. Stop a server in another tab and its card changes to say so.</>,
];

const NEW = [
  <>wat is a terminal now. Your shell runs in wat's own window.</>,
  <>It catches failures. A duck stands by the command that failed; click it and the fix is drawn.</>,
  <>It guards coding agents. A risky command from Claude Code asks you first.</>,
  <>It shows your services. Dev servers sit along the bottom, with Open, Stop and Restart.</>,
  <>
    <code>wat run this</code> lists the steps to run a project. One click each.
  </>,
  <>Share cards. A hand-drawn picture of a fix, to keep or send.</>,
];

const SAFETY = [
  "Only a click changes anything.",
  "Risky steps confirm and name exactly what they touch.",
  "Nothing is deleted for good: the Trash, backup refs, one undo.",
  "It never sends what's inside your files; the \u201cWhat wat sent\u201d footer shows everything it sent your model.",
  "Your API key never leaves the app's main process.",
];

const STEPS = [
  <>
    <code>wat</code> after a failure, or <code>wat &lt;question&gt;</code>.
  </>,
  <>It reads the error and your machine: ports, git, disk, Trash, folders.</>,
  <>One screen; you click the fix, and anything risky asks first.</>,
];

function DownloadIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M5 19.5h14" />
    </svg>
  );
}

function BrowserIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M3 9h18" />
      <path d="M6.5 6.8h.01M9.5 6.8h.01" />
    </svg>
  );
}

export function Landing() {
  useEntrance();
  const reduced = useReducedMotion();

  return (
    <>
      <header className="hero" id="top">
        <div className="icon-band">
          <LiveLogo withDuck={reduced} />
        </div>

        <div className="hero-headline-wrap">
          <h1 className="hero-headline">wat</h1>
        </div>

        <p className="hero-desc">
          Something broke in your terminal. Type wat. One screen shows what
          happened, with buttons that fix it. Nothing changes until you click.
        </p>
      </header>

      <section className="stage-wrap" aria-label="Launch film">
        <HeroFilm />
      </section>

      <section className="intro" aria-label="What wat is">
        wat isn't a chat. You never write a prompt or read a wall of text. It
        reads the failure, checks your machine with typed read-only tools, and
        draws one hand-drawn screen. The buttons on that screen are the fix.
      </section>

      <section className="download-section" id="download" aria-label="Download">
        <div className="pill-row" data-duck-stop="" data-duck-kind="pills" data-duck-id="download">
          <Pill href={MAC_ARM} icon={<DownloadIcon />} label="Download for Mac" />
          <a className="intel-link" href={MAC_INTEL}>
            {RELEASE_0_1_2 ? "Intel Mac and Linux" : "Intel Mac"}
          </a>
          <Pill
            href={DEMO}
            icon={<BrowserIcon />}
            label="Try it in your browser"
          />
        </div>
        <p className="download-note">
          Not notarized yet. First open: System Settings → Privacy &amp;
          Security → Open Anyway.
        </p>
      </section>

      <main className="col">
        {SHOW_0_1_8 && (
          <section className="how-section" id="new-0-1-8">
            <h2 className="statement-heading" data-duck-stop="magnifier" data-duck-word="New">
              New in 0.1.8
            </h2>
            <ol className="how-steps">
              {NEW_0_1_8.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {SHOW_0_1_7 && (
          <section className="how-section" id="new-0-1-7">
            <h2 className="statement-heading" data-duck-stop={SHOW_0_1_8 ? "" : "magnifier"} data-duck-word={SHOW_0_1_8 ? "0.1.7" : "New"}>
              New in 0.1.7
            </h2>
            <ol className="how-steps">
              {NEW_0_1_7.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {SHOW_0_1_6 && (
          <section className="how-section" id="new-0-1-6">
            <h2 className="statement-heading" data-duck-stop={SHOW_0_1_7 ? "" : "magnifier"} data-duck-word={SHOW_0_1_7 ? "0.1.6" : "New"}>
              New in 0.1.6
            </h2>
            <ol className="how-steps">
              {NEW_0_1_6.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {SHOW_0_1_5 && (
          <section className="how-section" id="new-0-1-5">
            <h2 className="statement-heading" data-duck-stop="" data-duck-word="0.1.5">
              New in 0.1.5
            </h2>
            <ol className="how-steps">
              {NEW_0_1_5.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {SHOW_0_1_4 && (
          <section className="how-section" id="new-0-1-4">
            <h2 className="statement-heading" data-duck-stop="" data-duck-word="0.1.4">
              New in 0.1.4
            </h2>
            <ol className="how-steps">
              {NEW_0_1_4.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {SHOW_0_1_3 && (
          <section className="how-section" id="new-0-1-3">
            <h2 className="statement-heading" data-duck-stop="pencil" data-duck-word="0.1.3">
              New in 0.1.3
            </h2>
            <ol className="how-steps">
              {NEW_0_1_3.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {RELEASE_0_1_2 && (
          <section className="how-section" id="new">
            <h2 className="statement-heading" data-duck-stop="" data-duck-word="New">
              New in 0.1.2
            </h2>
            <ol className="how-steps">
              {NEW.map((line, i) => (
                <li className="how-step" key={i}>
                  <span className="how-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        <section className="how-section" id="how">
          <h2 className="statement-heading" data-duck-stop="glasses" data-duck-word="works">
            How it works
          </h2>
          <ol className="how-steps">
            {STEPS.map((step, i) => (
              <li className="how-step" key={i}>
                <span className="how-step-num" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="safety-section" id="safety">
          <h2 className="statement-heading" data-duck-stop="hardhat" data-duck-word="Safety">
            Safety by default
          </h2>
          <div className="safety-list">
            {SAFETY.map((line) => (
              <article className="safety-row" key={line}>
                <div className="safety-rule" aria-hidden="true" />
                <p className="safety-title">{line}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <section className="closing-section" aria-labelledby="closing-title">
        <h2 className="statement-heading" id="closing-title" data-duck-stop="partyhat" data-duck-mood="happy" data-duck-word="wat" data-duck-id="closing">
          When something breaks,
          <br />
          type wat.
        </h2>
        <div className="closing-pill-wrap">
          <Pill href={MAC_ARM} icon={<DownloadIcon />} label="Download for Mac" />
        </div>
      </section>

      <footer className="col site-footer" id="footer-links">
        <div className="footer-links-col" data-duck-stop="nightcap" data-duck-mood="asleep" data-duck-id="footer" data-duck-at="0.86 0.6" data-duck-inset="0">
          <p className="footer-label">Explore</p>
          <nav className="footer-nav" aria-label="Footer links">
            <a href="#download">Download</a>
            <a href="/demo">Demo</a>
            <a href="#safety">Safety</a>
            <a href={REPO} target="_blank" rel="noopener noreferrer">
              GitHub <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>

        <div className="footer-legal-col">
          <p className="footer-credit">
            Made by{" "}
            <a
              href="https://x.com/chloevalesquez"
              target="_blank"
              rel="noopener noreferrer"
            >
              Chloe V
            </a>
          </p>
          <p className="footer-copyright">{`© 2026 wat · MIT License · ${VERSION}`}</p>
          <p className="footer-disclaimer">Built for OpenUI's Burn The Chat.</p>
        </div>
      </footer>

      {!reduced && <ScrollDuck />}
    </>
  );
}
