/**
 * Structured library search — the conversation state and its edits
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B).
 *
 * Pure and dependency-free, like `contract.ts`. Every function returns a new,
 * deeply frozen state and never touches the one it was given, so keeping an
 * older state is enough to restore it.
 *
 * ## Why library values cannot leak into a prompt
 *
 * A state keeps two separate containers. `plan` holds what was proposed or
 * typed; `local` holds what was picked from the user's own library. An edit can
 * only write to `plan`, {@link setLocalLimit} can only write to `local`, and
 * {@link modelContext} is built from `plan` plus the *kinds* of the local
 * limits. No label says which values are private: there is simply no path from
 * one container to the other. All an edit can do to `local` is take a limit out,
 * by its kind or with a reset, and a warning says so.
 */
import {
  countCharacters,
  deepFreeze,
  jsonBytes,
  LIBRARY_SEARCH_LIMITS as L,
  LIBRARY_SEARCH_VERSION,
  parseLocalLimit,
  parseSearchEdit,
  termKey,
  type LibrarySearchRequest,
  type LocalLimit,
  type LocalLimitKind,
  type OpenLimit,
  type ProposedTerm,
  type SearchConcept,
  type SearchIssue,
  type SearchIssueCode,
  type SearchQuestion,
  type SearchScope,
  type SearchTerm,
  type UnsupportedRequest,
} from "./contract.ts";

/** Something the user asked for that this search does not apply. */
export interface NotAppliedCriterion extends UnsupportedRequest {
  readonly ref: string;
}

export interface SearchPlan {
  readonly concepts: readonly SearchConcept[];
  /** At most one limit of each kind. */
  readonly limits: readonly OpenLimit[];
  readonly not_applied: readonly NotAppliedCriterion[];
}

export interface SearchState {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  /** Grows by one with every accepted change, a restoration included. */
  readonly revision: number;
  /** References are never reused, so an old one cannot name a new item. */
  readonly next_ref: number;
  readonly plan: SearchPlan;
  /** Values picked in PaperLume, at most one limit of each kind. */
  readonly local: readonly LocalLimit[];
}

/** Something the user should be told about an edit that was applied. */
export interface SearchWarning {
  readonly code:
    /** A repeated term was left out. Nothing else is ever dropped. */
    | "duplicate_term"
    /** The edit took out a limit the user had picked, so the search may have become wider. */
    | "local_limit_removed";
  readonly path: string;
}

type Rejected = { readonly status: "rejected"; readonly issues: readonly SearchIssue[] };

export type EditOutcome =
  | { readonly status: "applied"; readonly state: SearchState; readonly warnings: readonly SearchWarning[] }
  /**
   * The proposer asks first. Nothing changed. If the user picks a filter as the
   * answer, apply the same edit without its `questions` and set the filter then;
   * the other way round the edit is stale. An edit that only asked has nothing left
   * to apply, so just set the filter. Any other answer needs a new edit.
   */
  | { readonly status: "clarification"; readonly questions: readonly SearchQuestion[]; readonly unsupported: readonly UnsupportedRequest[] }
  /**
   * Part of the wish has no stored field. Nothing changed. Apply the same edit
   * again with `acceptUnsupported` once the user agrees to search without it.
   */
  | { readonly status: "unsupported"; readonly unsupported: readonly UnsupportedRequest[] }
  | Rejected;

export type LocalOutcome = { readonly status: "applied"; readonly state: SearchState } | Rejected;

/** The largest number `contract.ts` and the database accept in a reference. */
const MAX_REF = 99_999;

const rejected = (path: string, code: SearchIssueCode): Rejected => deepFreeze({ status: "rejected", issues: [{ path, code }] });

/** A search with nothing in it. It cannot be run: see {@link toSearchRequest}. */
export function createSearch(): SearchState {
  return deepFreeze({
    version: LIBRARY_SEARCH_VERSION,
    revision: 0,
    next_ref: 1,
    plan: { concepts: [], limits: [], not_applied: [] },
    local: [],
  });
}

/** Bounds that only the finished state can be checked against. */
function checkBounds(state: SearchState): Rejected | null {
  const { concepts, limits, not_applied } = state.plan;
  if (concepts.length > L.maxConcepts) return rejected("plan.concepts", "too_many");
  for (const { ref, alternatives } of concepts) {
    // Dropping the emptied concept would widen the search, so that takes its own operation.
    if (alternatives.length === 0) return rejected(`plan.concepts.${ref}`, "too_few");
    if (alternatives.length > L.maxAlternatives) return rejected(`plan.concepts.${ref}`, "too_many");
  }
  // Nothing can be found when every term that would do is also excluded.
  const excluded = new Set(concepts.flatMap((concept) => (concept.role === "exclude" ? concept.alternatives.map(termKey) : [])));
  const contradiction = concepts.find((concept) => concept.role === "require" && concept.alternatives.every((term) => excluded.has(termKey(term))));
  if (contradiction) return rejected(`plan.concepts.${contradiction.ref}`, "conflicting_edit");
  const terms = concepts.flatMap((concept) => concept.alternatives);
  if (terms.length > L.maxAlternativesTotal) return rejected("plan.concepts", "too_many");
  const names = limits.flatMap((limit) => ("names" in limit ? limit.names : []));
  const characters = countCharacters([...terms, ...names.map((text) => ({ text }))]);
  if (characters.total > L.maxCharactersTotal || characters.different > L.maxDifferentCharacters) return rejected("plan.concepts", "too_large");
  if (limits.length + state.local.length > L.maxLimits) return rejected("plan.limits", "too_many");
  if (not_applied.length > L.maxNotApplied) return rejected("plan.not_applied", "too_many");
  return state.next_ref > MAX_REF + 1 ? rejected("plan", "too_large") : null;
}

/**
 * Apply one proposed change.
 *
 * All operations refer to the revision the edit names, so their order does not
 * matter: `reset` comes first when present, and no two operations may decide the
 * same thing. Whatever the edit does not mention stays exactly as it was. One
 * faulty operation refuses the whole edit.
 */
export function applySearchEdit(
  state: SearchState,
  input: unknown,
  options: { readonly acceptUnsupported?: boolean } = {},
): EditOutcome {
  const parsed = parseSearchEdit(input);
  if (!parsed.ok) return { status: "rejected", issues: parsed.issues };
  const edit = parsed.value;
  if (edit.base_revision !== state.revision) return rejected("edit.base_revision", "stale_revision");

  const resets = edit.operations[0]?.op === "reset";
  let concepts: SearchConcept[] = resets ? [] : [...state.plan.concepts];
  let limits: OpenLimit[] = resets ? [] : [...state.plan.limits];
  let local: LocalLimit[] = resets ? [] : [...state.local];
  let notApplied: NotAppliedCriterion[] = resets ? [] : [...state.plan.not_applied];
  let nextRef = state.next_ref;
  // What the references of this edit can name. Not what the edit itself adds.
  const named = [...concepts];
  const warnings: SearchWarning[] = [];
  const decided = new Set<string>();

  /** Give new terms their references, leaving out any that `present` already covers. */
  const admit = (terms: readonly ProposedTerm[], present: readonly SearchTerm[], path: string): SearchTerm[] => {
    const keys = new Set(present.map(termKey));
    const admitted: SearchTerm[] = [];
    terms.forEach((term, index) => {
      if (keys.has(termKey(term))) {
        warnings.push({ code: "duplicate_term", path: `${path}[${index}]` });
        return;
      }
      keys.add(termKey(term));
      admitted.push({ ref: `a${nextRef++}`, ...term });
    });
    return admitted;
  };

  for (const [index, operation] of edit.operations.entries()) {
    const path = `edit.operations[${index}]`;
    if (operation.op === "reset") {
      if (index > 0) return rejected(path, "conflicting_edit");
      continue;
    }

    // What this operation decides, and whether another one already did.
    const target =
      operation.op === "add_concept" ? null
      : operation.op === "add_limit" || operation.op === "replace_limit" ? operation.limit.kind
      : operation.op === "remove_limit" ? operation.kind
      : operation.ref;
    const addsTerms = operation.op === "add_alternatives";
    const removesTerms = operation.op === "remove_alternatives";
    if (target !== null) {
      const parts = addsTerms ? ["+"] : removesTerms ? ["-"] : ["+", "-"];
      if (parts.some((part) => decided.has(part + target))) return rejected(path, "conflicting_edit");
      for (const part of parts) decided.add(part + target);
    }

    switch (operation.op) {
      case "add_concept": {
        const ref = `c${nextRef++}`;
        const alternatives = admit(operation.concept.alternatives, [], `${path}.concept.alternatives`);
        concepts.push({ ref, role: operation.concept.role, alternatives });
        break;
      }
      case "replace_concept":
      case "remove_concept":
      case "add_alternatives":
      case "remove_alternatives": {
        const before = named.find((concept) => concept.ref === operation.ref);
        if (!before) return rejected(`${path}.ref`, "unknown_reference");
        const at = concepts.findIndex((concept) => concept.ref === operation.ref);
        const concept = concepts[at];
        if (operation.op === "remove_concept") {
          concepts = concepts.filter((_, position) => position !== at);
          break;
        }
        let next: SearchConcept;
        if (operation.op === "replace_concept") {
          next = { ref: concept.ref, role: operation.concept.role, alternatives: admit(operation.concept.alternatives, [], `${path}.concept.alternatives`) };
        } else if (operation.op === "add_alternatives") {
          // Compared with the terms that stay, so an edit may remove and re-add one.
          const removed = edit.operations.flatMap((other) => (other.op === "remove_alternatives" && other.ref === concept.ref ? other.alternatives : []));
          const staying = concept.alternatives.filter((term) => !removed.includes(term.ref));
          next = { ...concept, alternatives: [...concept.alternatives, ...admit(operation.alternatives, staying, `${path}.alternatives`)] };
        } else {
          const known = before.alternatives.map((term) => term.ref);
          if (operation.alternatives.some((ref) => !known.includes(ref))) return rejected(`${path}.alternatives`, "unknown_reference");
          next = { ...concept, alternatives: concept.alternatives.filter((term) => !operation.alternatives.includes(term.ref)) };
        }
        concepts = concepts.map((existing, position) => (position === at ? next : existing));
        break;
      }
      case "add_limit":
        if (limits.some((limit) => limit.kind === operation.limit.kind)) return rejected(`${path}.limit`, "already_set");
        limits.push(operation.limit);
        break;
      case "replace_limit":
        if (!limits.some((limit) => limit.kind === operation.limit.kind)) return rejected(`${path}.limit`, "unknown_reference");
        limits = limits.map((limit) => (limit.kind === operation.limit.kind ? operation.limit : limit));
        break;
      case "remove_limit":
        if (![...limits, ...local].some((limit) => limit.kind === operation.kind)) return rejected(`${path}.kind`, "unknown_reference");
        limits = limits.filter((limit) => limit.kind !== operation.kind);
        local = local.filter((limit) => limit.kind !== operation.kind);
        break;
      case "dismiss_not_applied":
        if (!notApplied.some((criterion) => criterion.ref === operation.ref)) return rejected(`${path}.ref`, "unknown_reference");
        notApplied = notApplied.filter((criterion) => criterion.ref !== operation.ref);
        break;
    }
  }

  for (const { kind } of state.local) {
    if (!local.some((limit) => limit.kind === kind)) warnings.push({ code: "local_limit_removed", path: `local.${kind}` });
  }
  notApplied.push(...edit.unsupported.map((criterion) => ({ ref: `n${nextRef++}`, ...criterion })));
  const next: SearchState = {
    version: LIBRARY_SEARCH_VERSION,
    revision: state.revision + 1,
    next_ref: nextRef,
    plan: { concepts, limits, not_applied: notApplied },
    local,
  };
  // Bounds come first: a question about an edit that can never apply is no help.
  const failure = checkBounds(next);
  if (failure) return failure;
  if (edit.questions.length > 0) return { status: "clarification", questions: edit.questions, unsupported: edit.unsupported };
  if (edit.unsupported.length > 0 && !options.acceptUnsupported) return { status: "unsupported", unsupported: edit.unsupported };
  return deepFreeze({ status: "applied", state: next, warnings });
}

function withLocal(state: SearchState, baseRevision: number, local: readonly LocalLimit[]): LocalOutcome {
  if (baseRevision !== state.revision) return rejected("base_revision", "stale_revision");
  const next: SearchState = { ...state, revision: state.revision + 1, local };
  return checkBounds(next) ?? deepFreeze({ status: "applied", state: next });
}

/**
 * Set or replace a limit whose values come from the user's library. A selection
 * that is only part of what the user meant is refused: following up on it would
 * present the answer for a first page as the answer for the whole set.
 */
export function setLocalLimit(state: SearchState, baseRevision: number, input: unknown): LocalOutcome {
  const parsed = parseLocalLimit(input);
  if (!parsed.ok) return { status: "rejected", issues: parsed.issues };
  const limit = parsed.value;
  if (limit.kind === "selection" && !limit.complete) return rejected("limit.complete", "incomplete_selection");
  return withLocal(state, baseRevision, [...state.local.filter((existing) => existing.kind !== limit.kind), limit]);
}

export function clearLocalLimit(state: SearchState, baseRevision: number, kind: LocalLimitKind): LocalOutcome {
  if (!state.local.some((limit) => limit.kind === kind)) return rejected("kind", "unknown_reference");
  return withLocal(state, baseRevision, state.local.filter((limit) => limit.kind !== kind));
}

/** Bring back an earlier state as a new revision, so edits written in between stay stale. */
export function restoreSearch(current: SearchState, earlier: SearchState): SearchState {
  return deepFreeze({
    ...earlier,
    revision: current.revision + 1,
    next_ref: Math.max(current.next_ref, earlier.next_ref),
  });
}

/** What a model may be told about the current search. */
export interface ModelContext {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly revision: number;
  readonly concepts: readonly SearchConcept[];
  readonly limits: readonly OpenLimit[];
  readonly not_applied: readonly NotAppliedCriterion[];
  /** Which library filters are active. Never their ids, names, values or sizes. */
  readonly local_limits: readonly LocalLimitKind[];
}

export function modelContext(state: SearchState): ModelContext {
  return deepFreeze({
    version: state.version,
    revision: state.revision,
    ...state.plan,
    local_limits: state.local.map((limit) => limit.kind),
  });
}

export type RequestOutcome =
  | { readonly status: "ready"; readonly request: LibrarySearchRequest }
  /** No concept and no limit. The whole library is never the answer to nothing. */
  | { readonly status: "empty" }
  | Rejected;

/** Build the request the database executes. The only place where both containers meet. */
export function toSearchRequest(
  state: SearchState,
  options: { readonly limit?: number; readonly offset?: number; readonly facets?: boolean; readonly orderedIds?: number } = {},
): RequestOutcome {
  const { limit = 25, offset = 0, facets = false, orderedIds = 0 } = options;
  const within = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (!within(limit, 1, L.maxPageSize)) return rejected("page.limit", "invalid_value");
  if (!within(offset, 0, L.maxPageOffset)) return rejected("page.offset", "invalid_value");
  if (!within(orderedIds, 0, L.maxOrderedIds)) return rejected("include.ordered_ids", "invalid_value");
  if (state.plan.concepts.length + state.plan.limits.length + state.local.length === 0) return { status: "empty" };

  let scope: SearchScope = { kind: "library" };
  const limits: Record<string, unknown> = {};
  for (const item of [...state.plan.limits, ...state.local]) {
    if (item.kind === "selection") scope = { kind: "selection", paper_ids: item.paper_ids };
    else if (item.kind === "assigned_study_types") limits.assigned_study_types = { values: item.values };
    else {
      const { kind, ...value } = item;
      limits[kind] = value;
    }
  }
  const request: LibrarySearchRequest = {
    version: LIBRARY_SEARCH_VERSION,
    scope,
    concepts: state.plan.concepts,
    limits: limits as LibrarySearchRequest["limits"],
    page: { limit, offset },
    include: { facets, ordered_ids: orderedIds },
  };
  // PostgreSQL measures its own rendering, which adds blanks. Indented JSON is never shorter than that.
  if (jsonBytes(request, 1) > L.maxRequestBytes) return rejected("request", "too_large");
  return deepFreeze({ status: "ready", request });
}
