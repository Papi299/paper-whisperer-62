/**
 * ask-paperlume — what a model's answer is worth
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure.
 *
 * A provider only proposes. Here its answer becomes a change to the search, a question,
 * a list of what cannot be applied, or nothing. Every proposal that leaves this module
 * was applied to the current search first. Only a `change` is run by itself, and it has
 * passed every check: its terms can be read in one way, the signs the user typed are kept
 * (`signs.ts`), and it goes the way the message does, as far and no further (`scope.ts`). One
 * that fails these last two checks may still be what the user wants, in words the checks do
 * not know. It goes back to be looked at, with the parts of the message that it does not do,
 * and only the user can have it run.
 */
import { parseSearchEdit, type ProposedTerm, type SearchEdit, type SearchIssue, type SearchQuestion, type UnsupportedRequest } from "../_shared/librarySearch/contract.ts";
import { applySearchEdit, toSearchRequest, type SearchState, type SearchWarning } from "../_shared/librarySearch/state.ts";
import { ASK_LIMITS, type AskNotSearched, type AskStep } from "../_shared/askPaperLume/contract.ts";
import { readProposal } from "./proposal.ts";
import { againstTheMessage, unasked, unclearTerms, unfulfilled } from "./scope.ts";
import { lostSigns, slowNamesIn } from "./signs.ts";
import { animalIn, animalsIn, asksAboutAnimalWords, asksForPeopleOnly, asksToLeaveOutAnimals, standForPeople, standsForAnimals } from "./wishes.ts";

/** A change that the user has to look at first, or none, and what the message asks for and the change does not do. */
interface Offered {
  readonly proposal: AskStep | null;
  readonly missing: readonly string[];
}
export type Judgement =
  /** No usable answer. `detail` is a code for the log and holds nothing the model wrote. */
  | { readonly kind: "unusable"; readonly detail: string }
  /** `proposal` is a change that the user may have meant all the same, and has to look at first. */
  | ({ readonly kind: "refused"; readonly reason: AskNotSearched["reason"]; readonly names: readonly string[] } & Offered)
  | ({ readonly kind: "questions"; readonly questions: readonly SearchQuestion[]; readonly unsupported: readonly UnsupportedRequest[] } & Offered)
  | ({ readonly kind: "unsupported"; readonly unsupported: readonly UnsupportedRequest[] } & Offered)
  | { readonly kind: "change"; readonly step: AskStep; readonly state: SearchState; readonly warnings: readonly SearchWarning[] };

/** The text an issue is about, from its path: `edit.operations[0].limit.names[1]`. */
function textAt(edit: SearchEdit, path: string): string[] {
  const steps = path.match(/[A-Za-z_]+|\d+/g)?.slice(1) ?? [];
  const found = steps.reduce<unknown>((value, step) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>)[step] : undefined), edit);
  const text = typeof found === "object" && found !== null ? (found as { text?: unknown }).text : found;
  return typeof text === "string" ? [text] : [];
}

const NO_OFFER: Offered = { proposal: null, missing: [] };

function refusal(edit: SearchEdit, issues: readonly SearchIssue[]): Judgement {
  const unsearchable = issues.filter(({ code }) => code === "unsearchable_term");
  if (unsearchable.length > 0) return { kind: "refused", reason: "cannot_be_searched", names: unsearchable.flatMap(({ path }) => textAt(edit, path)), ...NO_OFFER };
  // Too many questions, or one that is too long, say nothing about the size of the search.
  const ofTheSearch = ({ path }: SearchIssue) => !/^edit\.(?:unsupported|questions)\b/.test(path);
  if (issues.some((issue) => ofTheSearch(issue) && (issue.code === "too_many" || issue.code === "too_long" || issue.code === "too_large"))) return { kind: "refused", reason: "too_large", names: [], ...NO_OFFER };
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

/** Judge what a model answered to `message`, for the search `state`, in the year it was told. */
export function judgeAnswer(message: string, state: SearchState, answer: string, thisYear: number): Judgement {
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
  if (!changes && unsupported.length === 0) return questions.length > 0 ? { kind: "questions", questions, unsupported, ...NO_OFFER } : { kind: "unusable", detail: "no_change" };

  // The search the proposal leads to once the user has agreed to everything it asks.
  const outcome = applySearchEdit(state, edit, { acceptUnsupported: true });
  if (outcome.status === "rejected") return refusal(edit, outcome.issues);
  if (outcome.status !== "applied") return { kind: "unusable", detail: "not_applied" };
  const step: AskStep = { kind: "edit", edit, without_unsupported: unsupported.length > 0 };
  // A model that only asks has proposed nothing, and a wish it cannot apply would be all that is kept of the message.
  if (questions.length > 0 && !changes) return { kind: "questions", questions, unsupported, ...NO_OFFER };
  const slow = slowNamesIn(outcome.state);
  const request = toSearchRequest(outcome.state);
  const isWhole = questions.length === 0 && unsupported.length === 0;
  const told = [...unsupported, ...questions].map(({ words }) => words);
  // The change shows what it does. What it does not do has to be said beside it.
  const offered = (proposal: AskStep | null): Offered => (proposal ? { proposal, missing: unfulfilled(message, state, outcome.state, thisYear, told) } : NO_OFFER);
  const refused = (reason: AskNotSearched["reason"], names: readonly string[] = [], proposal: AskStep | null = null): Judgement => ({ kind: "refused", reason, names, ...offered(proposal) });
  // If nothing else stands in the way of the change, the user can look at it and have it all the same.
  const toReview = isWhole && slow.length <= ASK_LIMITS.maxMinusNames && request.status === "ready" ? step : null;

  // A change that is not sound is refused also beside a question. Whoever answers that would not see what became of the rest.
  const unclear = unclearTerms(outcome.state);
  if (unclear.length > 0) return refused("term_unclear", unclear);
  const lost = lostSigns(message, state, outcome.state, told);
  if (lost.length > 0) return refused("sign_changed", lost.map(({ name, sign }) => name + sign), toReview);
  const against = againstTheMessage(message, state, outcome.state, thisYear, isWhole);
  if (against) return refused("direction_unclear", against, toReview);
  const more = unasked(message, state, outcome.state, thisYear);
  // If nothing at all would be left, that says more.
  if (more && (request.status !== "empty" || questions.length > 0)) return refused("scope_unclear", more, toReview);

  if (slow.length > ASK_LIMITS.maxMinusNames) return refused("too_many_minus_names", slow);
  if (request.status === "rejected") return refused("too_large");
  if (questions.length > 0) return { kind: "questions", questions, unsupported, ...offered(step) };
  if (unsupported.length > 0) return { kind: "unsupported", unsupported, ...offered(request.status === "ready" ? step : null) };
  if (request.status === "empty") return refused("nothing_left");
  // A change that does a part of the message is not run as if it were all of it.
  if (offered(step).missing.length > 0) return refused("direction_unclear", [], step);
  return { kind: "change", step, state: outcome.state, warnings: outcome.warnings };
}
