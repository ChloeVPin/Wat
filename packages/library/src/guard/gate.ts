/**
 * The streaming gate: a program checked one statement at a time while it streams in.
 */
import { parseExpression, split, tokenize, type ASTNode } from "@openuidev/lang-core";
import { cleanLang } from "../model";
import { nodesOf } from "./values";
import { HOLD } from "./rules";
import { s } from "./fallback";

// ───────────────────────── streaming gate ─────────────────────────

/** What to send the renderer: more text, or (rarely) a whole new text that replaces what it has. */
export type GateOut = { append: string } | { replace: string };

export type Gate = {
  /** Feed the next model delta. Returns what the renderer should get, or null for nothing yet. */
  push(delta: string): GateOut | null;
  /** The stream ended: settle the last statement. */
  end(): GateOut | null;
  /** everything the model wrote */
  readonly raw: string;
  /** the program text the renderer has */
  readonly sent: string;
  /** statements kept from the renderer, and why */
  readonly withheld: ReadonlyArray<{ id: string; problems: string[] }>;
  /** true once the renderer has a screen component to draw */
  readonly painted: boolean;
};

/**
 * Passes a streaming program through one statement at a time. A statement is checked when it is
 * complete (the next one has started, or the stream ended); one that fails is withheld. The
 * statement still being written is shown as it streams only while it cannot do or offer anything
 * (no Query, Mutation, button, Notice command, Choice or link yet); otherwise it waits until it
 * is complete. Queries don't run and buttons stay disabled until the stream ends anyway, so this
 * is about what the user can see and what will be live, and nothing unsafe is ever either.
 */
export class StreamGate implements Gate {
  raw = "";
  sent = "";
  painted = false;
  withheld: Array<{ id: string; problems: string[] }> = [];
  /** verdicts for complete statements, by source text */
  private verdicts = new Map<string, string[]>();

  constructor(
    private readonly problemsOf: (id: string, ast: ASTNode) => string[],
    private readonly screens: Set<string>,
  ) {}

  push(delta: string): GateOut | null {
    this.raw += delta;
    return this.flush(false);
  }

  end(): GateOut | null {
    return this.flush(true);
  }

  private verdict(id: string, src: string, tokens: Parameters<typeof parseExpression>[0]): string[] {
    const key = `${id}\u0000${src}`;
    let v = this.verdicts.get(key);
    if (!v) {
      try {
        v = this.problemsOf(id, parseExpression(tokens));
      } catch {
        // Unparseable, or too deep to check: never shown unchecked (the whole-program check fails it too).
        v = [`${id} could not be checked`];
      }
      this.verdicts.set(key, v);
    }
    return v;
  }

  private flush(ended: boolean): GateOut | null {
    const text = cleanLang(this.raw);
    let stmts: ReturnType<typeof split>;
    try {
      stmts = split(tokenize(text));
    } catch {
      return null; // a half-written token; the next delta settles it
    }
    const kept: string[] = [];
    const withheld: Array<{ id: string; problems: string[] }> = [];
    let painted = false;
    stmts.forEach((s, i) => {
      if (s.start == null || s.end == null) return;
      const src = text.slice(s.start, s.end).trimEnd();
      const complete = ended || i < stmts.length - 1 || s.end < text.length;
      if (complete) {
        const problems = this.verdict(s.id, src, s.tokens);
        if (problems.length) return void withheld.push({ id: s.id, problems });
        kept.push(src + "\n");
      } else {
        // Still streaming: show it only while it holds nothing that acts or offers a command.
        let ast: ASTNode;
        try {
          ast = parseExpression(s.tokens);
        } catch {
          return;
        }
        if (ast.k !== "Comp" || ast.fn) return;
        try {
          for (const n of nodesOf(ast)) if (n.k === "Comp" && (n.fn || HOLD.has(n.name))) return;
        } catch {
          return; // too deep to look through: wait until it is complete and checked
        }
        kept.push(src);
      }
      try {
        const ast = parseExpression(s.tokens);
        if (ast.k === "Comp" && this.screens.has(ast.name)) painted = true;
      } catch {
        /* not drawable yet */
      }
    });
    this.withheld = withheld;
    const safe = kept.join("");
    this.painted ||= painted;
    if (safe === this.sent) return null;
    if (safe.startsWith(this.sent)) {
      const append = safe.slice(this.sent.length);
      this.sent = safe;
      return { append };
    }
    // The renderer has the start of a statement that is now held back until it is complete: leave it.
    if (!ended && this.sent.startsWith(safe)) return null;
    this.sent = safe;
    return { replace: safe };
  }
}
