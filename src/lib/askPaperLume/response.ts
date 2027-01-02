/**
 * Reading an answer of the service (PAPERLUME-AI-RESEARCH-ASSISTANT-001C1). Pure.
 *
 * What comes over the network is unknown, whatever its type says. It can be cut off, come
 * from the hosting platform, belong to another request, or be written by another version
 * of the service. This is the one place where it becomes an answer. It is read against the
 * request it is for, and nothing else in the app may look at it before.
 *
 * Both sides work a search out from the same steps. So what the browser can work out
 * itself is compared and not believed: the search, what a change does to it, and the
 * notes. If they differ, one side is of another version, and nothing is shown.
 *
 * A field that is not known is no fault. One that is missing or has another form is.
 */
import { readSearchAnswer } from "../../../supabase/functions/_shared/librarySearch/answer.ts";
import { count, isObject, itself, list, oneOf, orNull, sameJson, shape, text, type Check } from "../../../supabase/functions/_shared/librarySearch/checks.ts";
import { deepFreeze, LIBRARY_SEARCH_LIMITS, LOCAL_LIMIT_KINDS, QUESTION_KINDS, UNSUPPORTED_KINDS, type SearchIssue, type SearchQuestion, type UnsupportedRequest } from "../../../supabase/functions/_shared/librarySearch/contract.ts";
import { modelContext, type SearchState, type SearchWarning } from "../../../supabase/functions/_shared/librarySearch/state.ts";
import {
  ASK_DISCLOSURE_VERSION,
  ASK_LIMITS,
  ASK_NOT_SENT,
  ASK_SENT,
  ASK_VERSION,
  readAskStep,
  type AskCharge,
  type AskDisclosure,
  type AskErrorCode,
  type AskFailure,
  type AskModelOption,
  type AskNotRun,
  type AskNotSearched,
  type AskOptions,
  type AskProvider,
  type AskRequest,
  type AskResponse,
  type AskRunRequest,
  type AskSelection,
  type AskSelectionProblem,
  type AskSignUnclear,
} from "../../../supabase/functions/_shared/askPaperLume/contract.ts";
import { applyStep, describeChange, notesFor, replaySteps } from "../../../supabase/functions/_shared/askPaperLume/conversation.ts";

export type ReadAskResponse =
  /** `next` is the search the answer leads to. Null when it changes nothing. */
  | { readonly ok: true; readonly response: AskResponse; readonly next: SearchState | null }
  | {
      readonly ok: false;
      readonly reason:
        /** It is no answer of the service to this request. What became of a message is not known. */
        | "unreadable"
        /** It was written for another version of this page, or explains what is sent in other words. The page has to be reloaded. */
        | "other_version";
    };

/** Every member of a union. One that is added to the contract and not here is a compile error. */
const all = <T extends string>(members: Readonly<Record<T, true>>): readonly string[] => Object.keys(members);

// ── What an answer is made of ──────────────────────────────────────────────

const L = LIBRARY_SEARCH_LIMITS;
/** A text that says something. */
const said = (most: number): Check => (value) => text(most)(value) && (value as string).trim() !== "";
const ifThere = (check: Check): Check => (value) => value === undefined || check(value);
/** Names of models, providers, levels and plans, and codes. */
const label = said(200);
/** Terms and names out of a message or a search, which are never longer. */
const words = said(ASK_LIMITS.maxMessageLength);

const charge = oneOf(all<AskCharge>({ none: true, counted: true, returned: true, return_failed: true, unknown: true }));
const problem = oneOf(all<AskSelectionProblem>({ choice_not_allowed: true, model_unavailable: true, reasoning_unavailable: true, default_unavailable: true }));
const provider = oneOf(all<AskProvider>({ google: true, anthropic: true, openai: true }));
const confirmation: Check = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

const disclosure = shape<AskDisclosure>({
  version: oneOf([ASK_DISCLOSURE_VERSION]),
  provider,
  provider_name: label,
  model: label,
  model_name: label,
  reasoning: shape<AskDisclosure["reasoning"]>({ source: oneOf(["automatic", "manual"]), level: label }),
  // The page has words for exactly these.
  sent: (value) => sameJson(ASK_SENT, value),
  not_sent: (value) => sameJson(ASK_NOT_SENT, value),
});

const options = shape<Omit<AskOptions, "version" | "outcome">>({
  can_choose: oneOf([true, false]),
  models: list(shape<AskModelOption>({ id: label, name: label, provider, provider_name: label, automatic: label, levels: list(label, 0, 20, itself) }), 0, 200, ({ id }: AskModelOption) => id),
  disclosure: orNull(disclosure),
  confirmation: orNull(confirmation),
  problem: orNull(problem),
});

const questions = list(shape<SearchQuestion>({ kind: oneOf(QUESTION_KINDS), words: said(L.maxWordsLength) }), 1, L.maxQuestions);
const wishes = (least: number) => list(shape<UnsupportedRequest>({ kind: oneOf(UNSUPPORTED_KINDS), words: said(L.maxWordsLength) }), least, L.maxNotApplied);
const warnings = list(shape<SearchWarning>({ code: oneOf(all<SearchWarning["code"]>({ duplicate_term: true, local_limit_removed: true })), path: label }), 0, ASK_LIMITS.maxMessageLength);

const signUnclear = shape<Pick<AskSignUnclear, "signs" | "readings">>({
  signs: list(shape<AskSignUnclear["signs"][number]>({ name: words, sign: oneOf(["+", "-"]) }), 1, ASK_LIMITS.maxMessageLength),
  // A reading can be longer than the message: "and" in the place of a plus.
  readings: list(shape<AskSignUnclear["readings"][number]>({ meaning: oneOf(["sign", "punctuation"]), message: said(5 * ASK_LIMITS.maxMessageLength) }), 1, 2, ({ meaning }: AskSignUnclear["readings"][number]) => meaning),
});

/** Why nothing was searched, and what it is about. */
const because = (reasons: readonly string[]) =>
  shape<Pick<AskNotRun, "reason" | "names" | "filters">>({ reason: oneOf(reasons), names: list(words, 0, ASK_LIMITS.maxMessageLength), filters: list(oneOf(LOCAL_LIMIT_KINDS), 0, LOCAL_LIMIT_KINDS.length, itself) });
/** With these, the change may come along for the user to look at. */
const TO_REVIEW: readonly unknown[] = ["sign_changed", "direction_unclear", "scope_unclear"] satisfies AskNotSearched["reason"][];
const notRun = because(all<AskNotRun["reason"]>({ term_unclear: true, too_many_minus_names: true, cannot_be_searched: true, too_large: true, nothing_left: true, filter_unavailable: true }));
const notSearched = because(
  all<AskNotSearched["reason"]>({
    sign_changed: true,
    direction_unclear: true,
    scope_unclear: true,
    term_unclear: true,
    too_many_minus_names: true,
    cannot_be_searched: true,
    too_large: true,
    nothing_left: true,
    conversation_full: true,
    filter_unavailable: true,
  }),
);

/** The requests an error can answer. `any` ones can come before the service has read the request, and then they do not name it. */
const ERRORS: Readonly<Record<AskErrorCode, "any" | readonly AskRequest["action"][]>> = {
  method_not_allowed: "any",
  too_large: "any",
  invalid_request: "any",
  unauthenticated: "any",
  not_enabled: "any",
  temporarily_unavailable: "any",
  internal_error: "any",
  stale_revision: ["ask", "run"],
  search_timed_out: ["ask", "run"],
  search_failed: ["ask", "run"],
  selection_refused: ["ask"],
  confirmation_needed: ["ask"],
  quota_exceeded: ["ask"],
  request_in_progress: ["ask"],
  request_ended: ["ask"],
  request_conflict: ["ask"],
  another_request_running: ["ask"],
  model_failed: ["ask"],
};
const isError = oneOf(Object.keys(ERRORS));
/** Without these fields an error does not say what the user can do. */
const NEEDED: Partial<Record<AskErrorCode, readonly (keyof AskFailure)[]>> = {
  selection_refused: ["problem"],
  confirmation_needed: ["disclosure", "confirmation"],
  quota_exceeded: ["details"],
  request_ended: ["ended", "ended_charge"],
};
const failure = shape<Omit<AskFailure, "version" | "error" | "request_id" | "base_revision" | "proposal" | "change">>({
  message: words,
  charge,
  issues: ifThere(list(shape<SearchIssue>({ path: label, code: label }), 0, 1_000)),
  problem: ifThere(problem),
  disclosure: ifThere(disclosure),
  confirmation: ifThere(confirmation),
  details: ifThere(shape<NonNullable<AskFailure["details"]>>({ plan: orNull(label), period_type: orNull(label), used: count, quota: count, remaining: count, reset_at: orNull(label) })),
  ended: ifThere(oneOf(all<NonNullable<AskFailure["ended"]>>({ answered: true, unanswered: true, interrupted: true, cancelled: true }))),
  ended_charge: ifThere(charge),
  retry_after_seconds: ifThere(count),
  code: ifThere(label),
});

// ── Whether it fits the request ────────────────────────────────────────────

type Body = Readonly<Record<string, unknown>>;
/** False for an answer that is not to be taken. Otherwise the search it leads to, or null when it changes nothing. */
type Verdict = SearchState | null | false;
const unless = (fault: boolean): Verdict => (fault ? false : null);

/** A disclosure speaks of the model and the level that were asked about. */
const isAbout = ({ model, reasoning }: AskSelection, shown: AskDisclosure) =>
  (model === null || shown.model === model) && shown.reasoning.source === (reasoning === null ? "automatic" : "manual") && (reasoning === null || shown.reasoning.level === reasoning);
/** And a problem is one that this choice can have. */
const canHave = ({ model, reasoning }: AskSelection, why: AskSelectionProblem) => (why === "default_unavailable" ? model === null : why === "reasoning_unavailable" ? reasoning !== null : model !== null);

function readOptions(selection: AskSelection, body: Body): Verdict {
  if (body.outcome !== "options" || !options(body)) return false;
  const { can_choose, models, disclosure: shown, confirmation: sign, problem: why } = body as unknown as AskOptions;
  if (!can_choose && models.length > 0) return false;
  if (shown === null || sign === null) return unless(shown !== null || sign !== null || why === null || !canHave(selection, why));
  // The same model has the same names and levels in the list. Only the default may be missing there.
  const listed = models.find(({ id }) => id === shown.model);
  const isListed = listed
    ? listed.provider === shown.provider && listed.provider_name === shown.provider_name && listed.name === shown.model_name && (shown.reasoning.source === "automatic" ? [listed.automatic] : listed.levels).includes(shown.reasoning.level)
    : selection.model === null;
  return unless(why !== null || !isAbout(selection, shown) || !isListed);
}

/** The search a change leads to, if it applies here and does exactly what is said beside it. What it sets aside are these wishes. */
function changed(states: readonly SearchState[], step: unknown, change: unknown, unsupported: unknown = []): SearchState | null {
  const read = readAskStep(step);
  if (read?.kind !== "edit" || !sameJson(read.edit.unsupported, unsupported)) return null;
  const next = applyStep(states, read);
  if (Array.isArray(next)) return null;
  return sameJson(describeChange(states[states.length - 1], next as SearchState), change) ? (next as SearchState) : null;
}
const isNoOffer = ({ proposal, change, missing }: Body) => proposal === null && change === null && list(words, 0, 0)(missing);
/** A change the user is asked about, with what it would not do, or none. */
const isOffer = (states: readonly SearchState[], body: Body) =>
  isNoOffer(body) || (list(words, 0, ASK_LIMITS.maxMessageLength)(body.missing) && changed(states, body.proposal, body.change, body.unsupported) !== null);

/** Filters are named if and only if they are the reason, and only those that this search has. */
const namesFiltersOf = ({ local }: SearchState, body: Body) => {
  const { reason, filters } = body as unknown as AskNotRun;
  return (filters.length > 0) === (reason === "filter_unavailable") && filters.every((kind) => local.some((limit) => limit.kind === kind));
};

/** Whether it is this page of this search. */
function isResult({ search, answer, notes }: Body, state: SearchState, page: AskRunRequest["page"], withIds: boolean): boolean {
  const found = readSearchAnswer(answer);
  if (found?.status !== "ok" || !sameJson(modelContext(state), search) || !sameJson(notesFor(state, found), notes)) return false;
  // The database counts for every part of the search. Picked papers are no part of it but its scope.
  const parts = (of: readonly { readonly kind?: string; readonly ref?: string; readonly role?: string }[]) => of.map(({ kind, ref, role }) => (ref === undefined ? kind : ref + role)).sort().join();
  const { concepts, limits } = state.plan;
  const picked = state.local.filter(({ kind }) => kind !== "selection");
  return (
    parts(found.constraints) === parts([...concepts, ...limits, ...picked]) &&
    found.scope.kind === (picked.length === state.local.length ? "library" : "selection") &&
    found.page.limit === page.limit &&
    found.page.offset === page.offset &&
    (found.ordered_ids !== null) === withIds
  );
}

function readOutcome(request: AskRequest, body: Body): Verdict {
  if (request.action === "options") return readOptions(request.selection, body);
  const replay = replaySteps(request.steps);
  // The service answers no request whose steps do not lead to its revision.
  if (!replay.ok || replay.current.revision !== request.base_revision) return false;
  const { states, current } = replay;
  if (request.action === "run") {
    if (body.outcome === "not_run") return unless(!notRun(body) || !namesFiltersOf(current, body));
    return body.outcome === "ran" && isResult(body, current, request.page, request.with_ids) && current;
  }
  if (!charge(body.charge)) return false;
  switch (body.outcome) {
    case "answered": {
      const next = changed(states, body.step, body.change);
      return next !== null && warnings(body.warnings) && isResult(body, next, { limit: ASK_LIMITS.firstPageSize, offset: 0 }, false) && next;
    }
    case "clarification":
      return unless(!questions(body.questions) || !wishes(0)(body.unsupported) || !isOffer(states, body));
    case "unsupported":
      return unless(!wishes(1)(body.unsupported) || !isOffer(states, body));
    case "not_searched":
      return unless(!notSearched(body) || !namesFiltersOf(current, body) || !(TO_REVIEW.includes(body.reason) ? isOffer(states, body) : isNoOffer(body)));
    case "sign_unclear":
      return unless(!signUnclear(body));
    case "preset_question":
      return unless(!sameJson(modelContext(current), body.search));
    default:
      return false;
  }
}

function readFailure(request: AskRequest, body: Body): Verdict {
  if (!isError(body.error) || !failure(body)) return false;
  const error = body.error as AskErrorCode;
  const of = ERRORS[error];
  if (of !== "any" && !of.includes(request.action)) return false;
  if (NEEDED[error]?.some((name) => body[name] === undefined)) return false;
  if (request.action === "ask") {
    if (error === "confirmation_needed" && !isAbout(request.selection, body.disclosure as AskDisclosure)) return false;
    if (error === "selection_refused" && !canHave(request.selection, body.problem as AskSelectionProblem)) return false;
  }
  if (body.proposal === undefined && body.change === undefined) return null;
  // Only a search that failed behind the model brings its change along.
  if (request.action !== "ask" || (error !== "search_timed_out" && error !== "search_failed")) return false;
  const replay = replaySteps(request.steps);
  return unless(!replay.ok || changed(replay.states, body.proposal, body.change) === null);
}

/** Whether the answer names this request. An error that came too early to name one may leave it out. */
function isFor(request: AskRequest, { error, request_id, base_revision }: Body): boolean {
  const id = request.action === "ask" ? request.request_id.toLowerCase() : undefined;
  const revision = request.action === "options" ? undefined : request.base_revision;
  const mayBeSilent = isError(error) && ERRORS[error as AskErrorCode] === "any";
  return (request_id === id || (mayBeSilent && request_id === undefined)) && (base_revision === revision || (mayBeSilent && base_revision === undefined));
}

const isOtherVersion = (value: unknown, version: number) => isObject(value) && typeof value.version === "number" && value.version !== version;

/**
 * Read what came as the answer to a request: the JSON of the body, or anything else if
 * there was none. It never throws, and it says nothing of what it did not take: that may
 * hold private text.
 */
export function readAskResponse(request: AskRequest, value: unknown): ReadAskResponse {
  try {
    if (isObject(value) && (isOtherVersion(value, ASK_VERSION) || isOtherVersion(value.disclosure, ASK_DISCLOSURE_VERSION))) return { ok: false, reason: "other_version" };
    if (!isObject(value) || value.version !== ASK_VERSION || ("error" in value) === ("outcome" in value) || !isFor(request, value)) return { ok: false, reason: "unreadable" };
    const next = "error" in value ? readFailure(request, value) : readOutcome(request, value);
    return next === false ? { ok: false, reason: "unreadable" } : deepFreeze({ ok: true, response: value as unknown as AskResponse, next });
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
