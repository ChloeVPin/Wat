/**
 * Which of a screen's actions change something, per screen language.
 */
import { actionInfo, mutationTools, type ActionJudge } from "../../components/shared";

export const NO_KEY = /no api key/i;

/** For each program, what its buttons' actions run (a RunButton asks before it changes the machine from a key). */
const judged = new Map<string, ActionJudge>();
export function judgeFor(lang: string): ActionJudge {
  let j = judged.get(lang);
  if (!j) {
    let tools: Map<string, string> | null = null;
    const of = () => (tools ??= mutationTools(lang));
    j = Object.assign((action: unknown) => actionInfo(action, of()), { tool: (id: string) => of().get(id) });
    judged.set(lang, j);
    if (judged.size > 12) judged.delete(judged.keys().next().value!);
  }
  return j;
}
