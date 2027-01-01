/**
 * Ask PaperLume — a conversation as a list of steps
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure; used by the Edge Function and by the
 * browser, so both always hold the same search for the same steps.
 */
import { deepFreeze, type SearchConcept, type SearchIssue, type SearchTerm } from "../librarySearch/contract.ts";
import { AGE_RULE_FINDS, type FoundPapers } from "../librarySearch/answer.ts";
import { applySearchEdit, clearLocalLimit, createSearch, restoreSearch, setLocalLimit, type SearchState } from "../librarySearch/state.ts";
import type { AnswerNote, AskStep, ChangedPart, SearchChange } from "./contract.ts";

export type Replay =
  /** `states[n]` is the search at revision `n`. The last one is the current search. */
  | { readonly ok: true; readonly states: readonly SearchState[]; readonly current: SearchState }
  /** The step that does not apply, and why. */
  | { readonly ok: false; readonly step: number; readonly issues: readonly SearchIssue[] };

/** Apply one step. `states` are the searches so far, the empty one first. */
export function applyStep(states: readonly SearchState[], step: AskStep): SearchState | readonly SearchIssue[] {
  const current = states[states.length - 1];
  switch (step.kind) {
    case "edit": {
      const outcome = applySearchEdit(current, step.edit, { acceptUnsupported: step.without_unsupported });
      if (outcome.status === "applied") return outcome.state;
      if (outcome.status === "rejected") return outcome.issues;
      // A question was never answered, or a part that cannot be applied was never set aside. Neither is a change.
      return [{ path: outcome.status === "clarification" ? "edit.questions" : "without_unsupported", code: "invalid_value" }];
    }
    case "set_filter":
    case "clear_filter": {
      const outcome = step.kind === "set_filter" ? setLocalLimit(current, current.revision, step.limit) : clearLocalLimit(current, current.revision, step.filter);
      return outcome.status === "applied" ? outcome.state : outcome.issues;
    }
    case "restore":
      return states[step.revision] && step.revision < current.revision ? restoreSearch(current, states[step.revision]) : [{ path: "revision", code: "unknown_reference" }];
  }
}

/** Work a conversation out from the beginning. */
export function replaySteps(steps: readonly AskStep[]): Replay {
  const states: SearchState[] = [createSearch()];
  for (const [index, step] of steps.entries()) {
    const next = applyStep(states, step);
    if (Array.isArray(next)) return { ok: false, step: index, issues: next as readonly SearchIssue[] };
    states.push(next as SearchState);
  }
  return { ok: true, states, current: states[states.length - 1] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What one search has that the other has not. Everything that leaves a search can make it wider, so nothing leaves it unnamed.
 * A term is the same if it finds the same: a concept that is replaced gives its terms new references.
 */
export function describeChange(before: SearchState, after: SearchState): SearchChange {
  const added: ChangedPart[] = [];
  const removed: ChangedPart[] = [];
  const altered: ChangedPart[] = [];
  const concept = ({ ref, role }: SearchConcept, terms: readonly SearchTerm[]): ChangedPart => ({ kind: "concept", ref, role, terms });
  const without = (terms: readonly SearchTerm[], others: readonly SearchTerm[]) => terms.filter(({ text, match }) => !others.some((other) => other.text === text && other.match === match));

  for (const old of before.plan.concepts) {
    const now = after.plan.concepts.find(({ ref }) => ref === old.ref);
    if (!now) removed.push(concept(old, old.alternatives));
    else {
      const [gone, came] = [without(old.alternatives, now.alternatives), without(now.alternatives, old.alternatives)];
      if (gone.length > 0) removed.push(concept(old, gone));
      if (came.length > 0) added.push(concept(now, came));
      if (old.role !== now.role) altered.push(concept(now, now.alternatives));
    }
  }
  for (const now of after.plan.concepts) if (!before.plan.concepts.some(({ ref }) => ref === now.ref)) added.push(concept(now, now.alternatives));

  const limits = (state: SearchState) => [...state.plan.limits, ...state.local];
  for (const old of limits(before)) {
    const now = limits(after).find(({ kind }) => kind === old.kind);
    if (!now) removed.push({ kind: old.kind });
    else if (!same(old, now)) altered.push({ kind: old.kind });
  }
  for (const now of limits(after)) if (!limits(before).some(({ kind }) => kind === now.kind)) added.push({ kind: now.kind });

  for (const { ref } of before.plan.not_applied) if (!after.plan.not_applied.some((other) => other.ref === ref)) removed.push({ kind: "not_applied", ref });
  for (const { ref } of after.plan.not_applied) if (!before.plan.not_applied.some((other) => other.ref === ref)) added.push({ kind: "not_applied", ref });
  return deepFreeze({ added, removed, altered });
}

/** What has to stand beside an answer so that nobody reads more into it than it says. */
export function notesFor(state: SearchState, answer: FoundPapers): readonly AnswerNote[] {
  const notes: AnswerNote[] = [];
  const note = (code: AnswerNote["code"], papers: number | null) => {
    if (papers !== 0) notes.push({ code, papers });
  };
  for (const limit of state.plan.limits) {
    if (limit.kind === "indexed_age" && answer.indexed_age) {
      const finds: readonly string[] = AGE_RULE_FINDS[limit.rule];
      const unknown = answer.indexed_age.no_age_heading + answer.indexed_age.no_headings;
      note(finds.includes("no_headings") ? "age_not_recorded" : "age_not_recorded_left_out", unknown);
    }
    if (limit.kind === "study_design" && answer.study_design) {
      note(limit.include_unconfirmed ? "design_not_confirmed" : "design_not_confirmed_left_out", answer.study_design.unconfirmed);
      note("design_not_recorded_left_out", answer.study_design.not_recorded);
    }
    if (limit.kind === "years") note("year_not_recorded_left_out", answer.constraints.find(({ kind }) => kind === "years")?.unrecorded ?? 0);
  }
  if (state.plan.concepts.some(({ role }) => role === "exclude")) note("exclusion_reads_words", null);
  if (state.plan.not_applied.length > 0) note("criteria_not_applied", null);
  return deepFreeze(notes);
}
