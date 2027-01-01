/**
 * ask-paperlume — what a model's answer is worth
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure.
 *
 * A provider only proposes. Here its answer becomes a change to the search, a question,
 * a list of what cannot be applied, or nothing. Every proposal that leaves this module
 * was applied to the current search first and passed all checks, also when the user has
 * to agree to it before it is run.
 */
import { parseSearchEdit, type ProposedTerm, type SearchEdit, type SearchIssue, type SearchQuestion, type UnsupportedRequest } from "../_shared/librarySearch/contract.ts";
import { applySearchEdit, toSearchRequest, type SearchState, type SearchWarning } from "../_shared/librarySearch/state.ts";
import { ASK_LIMITS, type AskNotSearched, type AskStep } from "../_shared/askPaperLume/contract.ts";
import { readProposal } from "./proposal.ts";
import { lostSigns, slowNamesIn } from "./signs.ts";
import { animalIn, animalsIn, asksAboutAnimalWords, asksForPeopleOnly, asksToLeaveOutAnimals, standForPeople, standsForAnimals } from "./wishes.ts";

export type Judgement =
  /** No usable answer. `detail` is a code for the log and holds nothing the model wrote. */
  | { readonly kind: "unusable"; readonly detail: string }
  /** `proposal` is a change that is sound but for a sign of the user's words. */
  | { readonly kind: "refused"; readonly reason: AskNotSearched["reason"]; readonly names: readonly string[]; readonly proposal: AskStep | null }
  | { readonly kind: "questions"; readonly questions: readonly SearchQuestion[]; readonly unsupported: readonly UnsupportedRequest[]; readonly proposal: AskStep | null }
  | { readonly kind: "unsupported"; readonly unsupported: readonly UnsupportedRequest[]; readonly proposal: AskStep | null }
  | { readonly kind: "change"; readonly step: AskStep; readonly state: SearchState; readonly warnings: readonly SearchWarning[] };

/** The text an issue is about, from its path: `edit.operations[0].limit.names[1]`. */
function textAt(edit: SearchEdit, path: string): string[] {
  const steps = path.match(/[A-Za-z_]+|\d+/g)?.slice(1) ?? [];
  const found = steps.reduce<unknown>((value, step) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>)[step] : undefined), edit);
  const text = typeof found === "object" && found !== null ? (found as { text?: unknown }).text : found;
  return typeof text === "string" ? [text] : [];
}

function refusal(edit: SearchEdit, issues: readonly SearchIssue[]): Judgement {
  const unsearchable = issues.filter(({ code }) => code === "unsearchable_term");
  if (unsearchable.length > 0) return { kind: "refused", reason: "cannot_be_searched", names: unsearchable.flatMap(({ path }) => textAt(edit, path)), proposal: null };
  // Too many questions, or one that is too long, say nothing about the size of the search.
  const ofTheSearch = ({ path }: SearchIssue) => !/^edit\.(?:unsupported|questions)\b/.test(path);
  if (issues.some((issue) => ofTheSearch(issue) && (issue.code === "too_many" || issue.code === "too_long" || issue.code === "too_large"))) return { kind: "refused", reason: "too_large", names: [], proposal: null };
  return { kind: "unusable", detail: `edit_${issues[0]?.code ?? "rejected"}` };
}

/** The terms an operation brings into the search. */
const termsOf = (operation: SearchEdit["operations"][number]): readonly ProposedTerm[] => ("concept" in operation ? operation.concept.alternatives : operation.op === "add_alternatives" ? operation.alternatives : []);

/**
 * The search has no filter for species (`wishes.ts`), so a wish to leave out animals
 * is reported, whatever the model made of it. An exclusion of animal words in its place
 * would lose human studies that mention mice, and keep animal studies that do not. It
 * stands only where the user asks for the words: "exclude papers that mention mice".
 * For the same reason no paper has to have the word "humans". And if a message names
 * animals in any other way, they have to be somewhere in the search.
 */
function reportAnimals(message: string, state: SearchState, edit: SearchEdit): SearchEdit {
  const asked = asksToLeaveOutAnimals(message);
  const people = asksForPeopleOnly(message) !== null;
  const wantsTheWords = asked === null && asksAboutAnimalWords(message);
  const named = (ref: string) => state.plan.concepts.find((concept) => concept.ref === ref);
  const taken: string[] = [];
  const others = (terms: readonly ProposedTerm[]) => {
    taken.push(...terms.map(({ text }) => text).filter(standsForAnimals));
    return terms.filter(({ text }) => !standsForAnimals(text));
  };
  const operations = edit.operations.flatMap((operation): SearchEdit["operations"] => {
    if (people && (operation.op === "add_concept" || operation.op === "replace_concept") && operation.concept.role === "require" && standForPeople(operation.concept.alternatives.map(({ text }) => text)))
      return operation.op === "add_concept" ? [] : [{ op: "remove_concept", ref: operation.ref }];
    if (wantsTheWords) return [operation];
    if ((operation.op === "add_concept" || operation.op === "replace_concept") && operation.concept.role === "exclude") {
      const alternatives = others(operation.concept.alternatives);
      return alternatives.length === 0 ? [] : [{ ...operation, concept: { ...operation.concept, alternatives } }];
    }
    if (operation.op === "add_alternatives" && named(operation.ref)?.role === "exclude") {
      const alternatives = others(operation.alternatives);
      return alternatives.length === 0 ? [] : [{ ...operation, alternatives }];
    }
    return [operation];
  });
  const isSearched = [...state.plan.concepts.flatMap(({ alternatives }) => alternatives), ...operations.flatMap(termsOf)].some(({ text }) => animalIn(text) !== null);
  // A model that only asks has not come to the animals yet.
  const onlyAsks = edit.operations.length === 0 && edit.questions.length > 0;
  // The wish may be written in a way that only the model understood, or in another language.
  const words = asked ?? (taken.length > 0 ? (animalsIn(message) ?? taken[0]) : isSearched || onlyAsks ? null : animalsIn(message));
  if (words === null) return edit;

  const isTheWish = (entry: { readonly words: string }) => animalIn(entry.words) !== null || (people && /human|people/i.test(entry.words));
  // Or nothing is left to report: animals were a topic and go, or the user takes the wish back.
  const settled = operations.some((operation) => {
    if (operation.op === "dismiss_not_applied") return state.plan.not_applied.some((wish) => wish.ref === operation.ref && (animalIn(wish.words) ?? asksForPeopleOnly(wish.words)) !== null);
    // "Now the same in humans" takes the mice out, and the wish stays.
    if (people || (operation.op !== "remove_concept" && operation.op !== "replace_concept" && operation.op !== "remove_alternatives")) return false;
    const topic = named(operation.ref);
    return topic?.role === "require" && topic.alternatives.some(({ text }) => animalIn(text) !== null);
  });
  const told = [...edit.unsupported, ...edit.questions].some(isTheWish) || (settled && taken.length === 0);
  return { ...edit, operations, unsupported: told ? edit.unsupported : [...edit.unsupported, { kind: "other", words }] };
}

/** Judge what a model answered to `message`, for the search `state`. */
export function judgeAnswer(message: string, state: SearchState, answer: string): Judgement {
  const read = readProposal(answer, state);
  if (!read.ok) return { kind: "unusable", detail: read.detail };
  const parsed = parseSearchEdit(read.edit);
  if (!parsed.ok) return refusal(read.edit, parsed.issues);
  const { questions, ...rest } = reportAnimals(message, state, parsed.value);
  const edit: SearchEdit = { ...rest, questions: [] };
  const { unsupported } = edit;
  // To clear an empty search is no change. Beside a question it would hide that nothing of the message was applied.
  const isEmpty = state.plan.concepts.length + state.plan.limits.length + state.plan.not_applied.length + state.local.length === 0;
  const changes = edit.operations.length > 0 && !(questions.length > 0 && isEmpty && edit.operations.every(({ op }) => op === "reset"));
  if (!changes && unsupported.length === 0) return questions.length > 0 ? { kind: "questions", questions, unsupported, proposal: null } : { kind: "unusable", detail: "no_change" };

  // The search the proposal leads to once the user has agreed to everything it asks.
  const outcome = applySearchEdit(state, edit, { acceptUnsupported: true });
  if (outcome.status === "rejected") return refusal(edit, outcome.issues);
  if (outcome.status !== "applied") return { kind: "unusable", detail: "not_applied" };
  const step: AskStep = { kind: "edit", edit, without_unsupported: unsupported.length > 0 };
  // A model that only asks has proposed nothing, and a wish it cannot apply would be all that is kept of the message.
  if (questions.length > 0 && !changes) return { kind: "questions", questions, unsupported, proposal: null };
  const lost = lostSigns(message, state, outcome.state, [...unsupported, ...questions].map(({ words }) => words));
  const slow = slowNamesIn(outcome.state);
  const request = toSearchRequest(outcome.state);

  // A change that is not sound is refused also beside a question. Whoever answers that would not see what became of the rest.
  if (lost.length > 0) {
    // It may have been right in other words than the check knows. So the user sees it, and decides, if nothing else stands in the way.
    const isWhole = questions.length === 0 && unsupported.length === 0 && slow.length <= ASK_LIMITS.maxMinusNames && request.status === "ready";
    return { kind: "refused", reason: "sign_changed", names: lost.map(({ name, sign }) => name + sign), proposal: isWhole ? step : null };
  }
  if (slow.length > ASK_LIMITS.maxMinusNames) return { kind: "refused", reason: "too_many_minus_names", names: slow, proposal: null };
  if (request.status === "rejected") return { kind: "refused", reason: "too_large", names: [], proposal: null };
  if (questions.length > 0) return { kind: "questions", questions, unsupported, proposal: step };
  if (unsupported.length > 0) return { kind: "unsupported", unsupported, proposal: request.status === "ready" ? step : null };
  if (request.status === "empty") return { kind: "refused", reason: "nothing_left", names: [], proposal: null };
  return { kind: "change", step, state: outcome.state, warnings: outcome.warnings };
}
