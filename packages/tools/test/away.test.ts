/**
 * While you were away: which breaks get a card, what its rows say and in what order, and that a
 * key in a command line or an agent's words never reaches the card.
 */
import { describe, expect, it } from "vitest";
import { AWAY_ROWS, awayCard, goneFor, tookFor, type AwayEvent } from "../src/away.ts";

const HOME = "/Users/sam";
const T = Date.parse("2026-12-19T15:00:00Z");
const min = (m: number) => T + m * 60_000;
const opts = { since: min(0), back: min(42), home: HOME };

const done = (m: number, command: string, extra: Partial<AwayEvent> = {}): AwayEvent => ({ kind: "done", at: min(m), session: "t1", entry: `e${m}`, command, took: 252_000, cwd: `${HOME}/code/api`, ...extra }) as AwayEvent;
const failed = (m: number, command: string, extra: Partial<AwayEvent> = {}): AwayEvent => ({ kind: "failed", at: min(m), session: "t2", entry: `f${m}`, command, took: 134_000, exit: 1, cwd: `${HOME}/code/shop`, ...extra }) as AwayEvent;

describe("awayCard", () => {
  it("shows nothing after a quiet break, or for one job that finished", () => {
    expect(awayCard([], opts)).toBeNull();
    expect(awayCard([done(5, "pnpm build")], opts)).toBeNull();
  });

  it("shows two finished jobs, newest first, and says nothing needs you", () => {
    const r = awayCard([done(5, "pnpm build"), done(30, "pnpm test", { took: 61_000 })], opts)!;
    expect(r.card.lede).toBe("Gone 42 min. Nothing needs you. 2 jobs finished.");
    expect(r.card.rows.map((x) => [x.title, x.detail, x.button])).toEqual([
      ["pnpm test finished", "~/code/api · 1m 1s", "go"],
      ["pnpm build finished", "~/code/api · 4m 12s", "go"],
    ]);
  });

  it("puts what needs you first: a waiting agent, a failure, an agent's changes, then what finished", () => {
    const r = awayCard(
      [
        done(3, "pnpm build"),
        failed(10, "pnpm test"),
        { kind: "changed", at: min(20), session: "t3", entry: "c20", who: "Codex", files: 6, worth: 2, cwd: `${HOME}/code/shop` },
        { kind: "asked", at: min(25), session: "t4", title: "Claude Code has a question", body: "Should I run the migration on the dev database?" },
      ],
      { ...opts, fixable: (e) => e === "f10" },
    )!;
    expect(r.card.lede).toBe("Gone 42 min. 3 things need you, and 1 job finished.");
    expect(r.card.rows.map((x) => x.kind)).toEqual(["asked", "failed", "changed", "done"]);
    expect(r.card.rows.map((x) => x.button)).toEqual(["answer", "fix", "changed", "go"]);
    expect(r.card.rows[1]).toMatchObject({ title: "pnpm test failed", detail: "~/code/shop · exit 1 after 2m 14s" });
    expect(r.card.rows[2]).toMatchObject({ title: "Codex changed 6 files", detail: "~/code/shop · 2 are worth a look" });
    expect(r.events.get(r.card.rows[0]!.id)).toMatchObject({ kind: "asked", session: "t4" });
  });

  it("one failure on its own is worth a card", () => {
    const r = awayCard([failed(10, "cargo build")], opts)!;
    expect(r.card.lede).toBe("Gone 42 min. One thing needs you.");
    // (wat did not catch it: the button only goes to its tab)
    expect(r.card.rows[0]!.button).toBe("go");
    // (one that failed at once says no "after 0s")
    expect(awayCard([failed(10, "cat config.json", { took: 40 })], opts)!.card.rows[0]!.detail).toBe("~/code/shop · exit 1");
  });

  it("keeps only what happened while you were gone", () => {
    expect(awayCard([failed(-1, "pnpm test"), done(43, "pnpm build"), done(44, "pnpm lint")], opts)).toBeNull();
  });

  it("an agent that ended with changes is one row, not two", () => {
    const r = awayCard([done(20, "claude", { entry: "c20" }), { kind: "changed", at: min(20), session: "t1", entry: "c20", who: "Claude Code", files: 1, worth: 1, cwd: `${HOME}/code/api` }], opts)!;
    expect(r.card.rows).toHaveLength(1);
    expect(r.card.rows[0]).toMatchObject({ title: "Claude Code changed 1 file", detail: "~/code/api · one is worth a look" });
  });

  it("a question already answered is no news; what each tab said last is", () => {
    const asked: AwayEvent = { kind: "asked", at: min(10), session: "t4", title: "Claude Code has a question", body: "Run it?" };
    expect(awayCard([asked], { ...opts, waiting: () => false })).toBeNull();
    const said: AwayEvent = { kind: "said", at: min(12), session: "t4", title: "Claude Code is done", body: "Added the coupon tests." };
    const r = awayCard([asked, said, done(30, "pnpm build")], opts)!;
    expect(r.card.rows.map((x) => x.title)).toEqual(["pnpm build finished", "Claude Code is done"]);
  });

  it("shows at most five rows and counts the rest", () => {
    const many = Array.from({ length: 8 }, (_, i) => done(i + 1, `job ${i + 1}`));
    const r = awayCard(many, opts)!;
    expect(r.card.rows).toHaveLength(AWAY_ROWS);
    expect(r.card.more).toBe(3);
    expect(r.card.rows[0]!.title).toBe("job 8 finished");
  });

  it("takes keys out of command lines and agents' words", () => {
    const key = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
    const r = awayCard([failed(5, `STRIPE_SECRET_KEY=${key} pnpm test`), { kind: "said", at: min(6), session: "t9", title: "Codex is done", body: `Set the key to ${key} in .env` }], opts)!;
    const text = JSON.stringify(r.card);
    expect(text).not.toContain(key);
    expect(text).toContain("pnpm test failed");
  });
});

describe("how long", () => {
  it("says it the way a person does", () => {
    expect(goneFor(20_000)).toBe("1 min");
    expect(goneFor(42 * 60_000)).toBe("42 min");
    expect(goneFor(60 * 60_000)).toBe("1 h");
    expect(goneFor(80 * 60_000)).toBe("1 h 20 min");
    expect(tookFor(8_000)).toBe("8s");
    expect(tookFor(72_000)).toBe("1m 12s");
    expect(tookFor(7_500_000)).toBe("2h 5m");
  });
});
