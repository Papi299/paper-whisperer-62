/**
 * What the browser takes for an answer, and what it does not. The valid ones are those the
 * service wrote itself (`examples.json`), and small whole ones for the kinds it has no
 * example of. Every fault is put into an answer that is read without it.
 */
import { describe, expect, it } from "vitest";
import {
  ASK_NOT_SENT,
  ASK_SENT,
  ASK_VERSION,
  messageRequest,
  createSession,
  readAskResponse,
  type AskCharge,
  type AskErrorCode,
  type AskFailure,
  type AskMessageRequest,
  type AskNotRun,
  type AskNotSearched,
  type AskOptionsRequest,
  type AskRequest,
  type AskRunRequest,
  type AskSelectionProblem,
  type AskStep,
} from "@/lib/askPaperLume";
import { modelContext, type SearchEdit } from "@/lib/librarySearch";
import file from "../__fixtures__/examples.json";
import { answered, NO_OFFER, offer, ran, said, statesAfter, topic, uuid, type Body } from "./answers";

interface Example {
  readonly name: string;
  readonly request: AskRequest;
  readonly response: Body;
}
const examples = structuredClone(file.examples) as unknown as readonly Example[];
const named = (name: string) => structuredClone([...examples, REFUSED_WITH_A_FILTER].find((example) => example.name === name)) as Example;

const isTaken = (request: AskRequest, response: unknown) => readAskResponse(request, structuredClone(response)).ok;
const UNREADABLE = { ok: false, reason: "unreadable" };
const OTHER_VERSION = { ok: false, reason: "other_version" };
const OTHER_ID = uuid(0xdead);
const keysOf = <T extends string>(members: Record<T, true>) => Object.keys(members) as T[];

const DEFAULT = { model: null, reasoning: null };
const ask = (steps: readonly AskStep[] = [], n = 1): AskMessageRequest => ({ ...messageRequest(createSession(), { requestId: uuid(n), text: "sleep", selection: DEFAULT, confirmation: null }), steps, base_revision: steps.length });
const run = (steps: readonly AskStep[], changes: Partial<AskRunRequest> = {}): AskRunRequest => ({ version: ASK_VERSION, action: "run", base_revision: steps.length, steps, page: { limit: 25, offset: 0 }, with_ids: false, ...changes });
const options = (selection: AskOptionsRequest["selection"] = DEFAULT): AskOptionsRequest => ({ version: ASK_VERSION, action: "options", selection });

/** No example has a picked filter and is refused for another reason. */
const REFUSED_WITH_A_FILTER: Example = {
  name: "refused-with-a-filter",
  request: run([{ kind: "set_filter", limit: { kind: "projects", include: [uuid(1)], match: "any", exclude: [] } }]),
  response: { version: ASK_VERSION, outcome: "not_run", base_revision: 1, reason: "too_large", names: [], filters: [] },
};

describe("an answer of the service", () => {
  it.each(examples.map(({ name }) => name))("is read as it was sent: %s", (name) => {
    const { request, response } = named(name);
    const read = readAskResponse(request, structuredClone(response));
    expect(read).toMatchObject({ ok: true, response });
    if (!read.ok) return;
    // The search it leads to is the one it names, and only a search that ran leads to one.
    const changes = response.outcome === "answered" || response.outcome === "ran";
    expect(read.next === null ? null : modelContext(read.next)).toEqual(changes ? response.search : null);
    expect(Object.isFrozen(read.response)).toBe(true);
  });

  it("may find nothing", () => {
    const { request, response } = named("zero");
    expect([(response.answer as Body).total, (response.answer as Body).papers]).toEqual([0, []]);
    expect(isTaken(request, response)).toBe(true);
    for (const empty of [ran(run([topic(0, "sleep")]), 0), answered(ask(), topic(0, "sleep"), 0)]) expect(isTaken("step" in empty ? ask() : run([topic(0, "sleep")]), empty)).toBe(true);
  });

  it("may have a field that this page does not know", () => {
    for (const { name, request, response } of examples) {
      expect([name, isTaken(request, { ...response, later: { anything: [1] } })]).toEqual([name, true]);
    }
    const { request, response } = named("clarification");
    expect(isTaken(request, { ...response, questions: (response.questions as Body[]).map((question) => ({ ...question, later: 1 })) })).toBe(true);
  });

  it("may say what a proposal leaves undone", () => {
    for (const name of ["sign-lost", "direction-unclear", "scope-unclear", "clarification", "unsupported"]) {
      const { request, response } = named(name);
      expect([name, readAskResponse(request, { ...response, missing: ["since 2020", "case reports"] })]).toEqual([name, expect.objectContaining({ ok: true, response: expect.objectContaining({ missing: ["since 2020", "case reports"] }) })]);
    }
  });

  it("is not read without one of its fields", () => {
    // What an error may leave out: a code, and the request it is about if it can come before that is known.
    const optional: Record<string, readonly string[]> = { "model-failed": ["code"], "quota-exceeded": ["code"], "charge-unknown": ["request_id", "base_revision"] };
    for (const { name, request, response } of examples) {
      for (const field of Object.keys(response)) {
        const { [field]: _, ...rest } = response;
        expect([name, field, readAskResponse(request, rest)]).toEqual([name, field, optional[name]?.includes(field) ? expect.objectContaining({ ok: true }) : UNREADABLE]);
      }
    }
  });

  it("is not read for another request", () => {
    let pairs = 0;
    for (const { name, request } of examples) {
      for (const { name: other, request: of, response } of examples) {
        if (JSON.stringify(of) === JSON.stringify(request) || response.error === "not_enabled") continue;
        pairs += 1;
        expect([name, other, isTaken(request, response)]).toEqual([name, other, false]);
      }
    }
    expect(pairs).toBeGreaterThan(900);
  });

  it("is not taken from a page of another version, or by one", () => {
    for (const { name, request, response } of examples) {
      for (const version of [0, ASK_VERSION - 1, ASK_VERSION + 1, 999]) expect([name, readAskResponse(request, { ...response, version })]).toEqual([name, OTHER_VERSION]);
      for (const version of [String(ASK_VERSION), null, undefined, [ASK_VERSION]]) expect([name, readAskResponse(request, { ...response, version })]).toEqual([name, UNREADABLE]);
    }
    // The disclosure has a number of its own, for the words the page has for it.
    for (const name of ["options-tester", "options-chosen", "confirmation-needed"]) {
      const { request, response } = named(name);
      const disclosed = (version: unknown) => readAskResponse(request, { ...response, disclosure: { ...(response.disclosure as Body), version } });
      expect([name, disclosed(1), disclosed(3), disclosed("2")]).toEqual([name, OTHER_VERSION, OTHER_VERSION, UNREADABLE]);
    }
  });
});

describe("what is no answer", () => {
  const deep = () => {
    let value: unknown = 1;
    for (let n = 0; n < 200_000; n += 1) value = [value];
    return value;
  };
  it.each<[name: string, value: () => unknown]>([
    ["nothing", () => null],
    ["no value", () => undefined],
    ["an empty text", () => ""],
    ["a page", () => "<html>502 Bad Gateway</html>"],
    ["a number", () => 0],
    ["a list", () => [named("first-search").response]],
    ["an empty object", () => ({})],
    ["an error of the hosting platform", () => ({ code: 546, message: "WORKER_LIMIT" })],
    ["another error of it", () => ({ message: "Internal Server Error" })],
    ["an answer and an error in one", () => ({ ...named("first-search").response, error: "internal_error", message: "Something went wrong." })],
    ["neither of them", () => ({ version: ASK_VERSION, charge: "none" })],
    ["a field that cannot be looked at", () => ({ ...named("first-search").response, later: deep() })],
    ["a field that throws", () => Object.defineProperty({ ...named("first-search").response }, "answer", { enumerable: true, get: () => { throw new Error("no"); } })],
  ])("does not throw: %s", (_, value) => {
    for (const { request } of [named("first-search"), named("next-page"), named("options-tester")]) expect(readAskResponse(request, value())).toEqual(UNREADABLE);
  });
});

/** An example, and what is done to it. */
type Fault = readonly [name: string, example: string, change: (response: Body) => Body];
const into = (path: string, value: unknown) => (response: Body): Body => {
  const [first, ...rest] = path.split(".");
  return { ...response, [first]: rest.length === 0 ? value : Array.isArray(response[first]) ? (response[first] as Body[]).map((entry, n) => (String(n) === rest[0] ? (rest.length === 1 ? value : into(rest.slice(1).join("."), value)(entry)) : entry)) : into(rest.join("."), value)(response[first] as Body) };
};
const step = (operations: readonly unknown[], changes: Body = {}) => ({ kind: "edit", edit: { version: 1, base_revision: 0, operations, unsupported: [], questions: [], ...changes }, without_unsupported: false });

describe("a fault in an answer", () => {
  it.each<Fault>([
    // Which request, and which kind of answer.
    ["an error that is an answer too", "model-failed", into("outcome", "answered")],
    ["an answer that is an error too", "first-search", into("error", "internal_error")],
    ["the question of another message", "clarification", into("request_id", OTHER_ID)],
    ["a refused change of another message", "sign-lost", into("request_id", OTHER_ID)],
    ["the failed search of another message", "search-timed-out", into("request_id", OTHER_ID)],
    ["an early error of another message", "charge-unknown", into("request_id", OTHER_ID)],
    ["a page with the id of a message", "next-page", into("request_id", OTHER_ID)],
    ["models with the id of a message", "options-tester", into("request_id", OTHER_ID)],
    ["an answer to another revision", "refinement", into("base_revision", 0)],
    ["a page of another revision", "next-page", into("base_revision", 2)],
    ["an early error about another revision", "charge-unknown", into("base_revision", 1)],
    ["an outcome nobody knows", "clarification", into("outcome", "surprise")],
    ["an outcome that is the name of a method", "clarification", into("outcome", "constructor")],
    ["a page for a message", "first-search", into("outcome", "ran")],
    ["the answer to a message for a page", "next-page", into("outcome", "answered")],
    ["the refusal of a page for a message", "sign-lost", into("outcome", "not_run")],
    ["the refusal of a message for a page", "filter-unavailable", into("outcome", "not_searched")],
    ["a charge nobody knows", "clarification", into("charge", "free")],
    // The search and what was found.
    ["no answer", "refinement", into("answer", null)],
    ["an answer that contradicts itself", "refinement", into("answer.total", 999)],
    ["a search that could not be run", "refinement", into("answer", { version: 1, status: "unsearchable_terms", terms: ["a2"] })],
    ["an answer of another version", "refinement", into("answer.version", 2)],
    ["the search as it was before", "refinement", (response) => ({ ...response, search: named("first-search").response.search })],
    ["what another search has found", "refinement", (response) => ({ ...response, answer: named("first-search").response.answer })],
    ["an exclusion counted as a topic", "refinement", into("answer.constraints.0.role", "exclude")],
    ["another page", "refinement", into("answer.page.limit", 50)],
    ["a later page", "next-page", into("answer.page.offset", 0)],
    ["ids nobody asked for", "refinement", into("answer.ordered_ids", { ids: [uuid(1), uuid(2)], omitted: 0 })],
    ["picked papers instead of the library", "refinement", into("answer.scope.kind", "selection")],
    ["no caveats", "refinement", into("notes", [])],
    ["a caveat with another number", "refinement", into("notes.0.papers", 77)],
    ["a warning nobody knows", "refinement", into("warnings", [{ code: "surprise", path: "edit" }])],
    ["warnings that are no list", "refinement", into("warnings", {})],
    // The step, and every change that the user is asked about.
    ["no step", "refinement", into("step", null)],
    ["an undo in place of a change", "refinement", into("step", { kind: "restore", revision: 0 })],
    ["a picked filter in place of a change", "first-search", into("step", { kind: "set_filter", limit: { kind: "projects", include: [uuid(1)], match: "any", exclude: [] } })],
    ["a step without its edit", "refinement", into("step", { kind: "edit", without_unsupported: false })],
    ["a step with a field it must not have", "refinement", into("step.later", 1)],
    ["a step for another revision", "refinement", into("step.edit.base_revision", 0)],
    ["a step of an unknown kind", "first-search", into("step.edit.operations.0.op", "delete_papers")],
    ["a step that takes out something else", "refinement", into("step", step([{ op: "remove_concept", ref: "c9" }], { base_revision: 1 }))],
    ["a step that leads elsewhere", "first-search", into("step", step([{ op: "add_concept", concept: { role: "exclude", alternatives: [{ text: "semaglutide", match: "words", relation: "literal" }] } }]))],
    ["a change that is not told", "refinement", into("change", { added: [], removed: [], altered: [] })],
    ["a change without its list", "refinement", into("change", null)],
    ["a proposal that is none", "clarification", into("proposal", { kind: "edit" })],
    ["a proposal that is a text", "clarification", into("proposal", "yes")],
    ["a proposal that asks back itself", "clarification", into("proposal.edit.questions", [{ kind: "meaning", words: "Which?" }])],
    ["a proposal without what it would do", "clarification", into("change", null)],
    ["what a proposal would do, without it", "clarification", into("proposal", null)],
    ["a proposal that would do something else", "sign-lost", into("change.added.0.role", "exclude")],
    ["a proposal that hides what leaves the search", "scope-unclear", into("change.removed", [])],
    ["a proposal that sets aside another wish", "unsupported", into("unsupported.0.words", "Only large trials")],
    ["a failed search without what its proposal would do", "search-timed-out", (response) => ({ ...response, change: undefined })],
    ["a failed search with a proposal that is none", "search-timed-out", into("proposal", null)],
    ["a proposal beside an error that has none", "model-failed", (response) => ({ ...response, ...offer([], topic(0, "sleep")) })],
    ["a proposal for a term that has to be written again", "term-unclear", (response) => ({ ...response, ...offer([], topic(0, "breast cancer")) })],
    // What a proposal does not do of what was asked for.
    ["a proposal that does not say what it leaves undone", "sign-lost", (response) => ({ ...response, missing: undefined })],
    ["a proposal beside a question that does not say it", "clarification", (response) => ({ ...response, missing: undefined })],
    ["a proposal without a wish that does not say it", "unsupported", (response) => ({ ...response, missing: undefined })],
    ["what it leaves undone as a text", "scope-unclear", into("missing", "since 2020")],
    ["what it leaves undone without words", "scope-unclear", into("missing", ["since 2020", " "])],
    ["what it leaves undone as a number", "scope-unclear", into("missing", [2020])],
    ["what no proposal leaves undone", "term-unclear", into("missing", ["since 2020"])],
    ["what no proposal leaves undone, with another reason", "too-many-minus-names", into("missing", ["since 2020"])],
    ["no list of it, without a proposal", "term-unclear", (response) => ({ ...response, missing: undefined })],
    // Questions, wishes and reasons.
    ["a question without words", "clarification", into("questions.0.words", " ")],
    ["a question that is too long", "clarification", into("questions.0.words", "a".repeat(201))],
    ["a question of an unknown kind", "clarification", into("questions.0.kind", "surprise")],
    ["no question at all", "clarification", into("questions", [])],
    ["four questions", "clarification", (response) => ({ ...response, questions: Array.from({ length: 4 }, () => (response.questions as unknown[])[0]) })],
    ["a wish of an unknown kind", "unsupported", into("unsupported.0.kind", "surprise")],
    ["no wish that cannot be applied", "unsupported", into("unsupported", [])],
    ["a reason nobody knows", "sign-lost", into("reason", "surprise")],
    ["names that are no list", "sign-lost", into("names", "ER+")],
    ["a name that is no text", "sign-lost", into("names", [1])],
    ["a filter nobody knows", "filter-unavailable", into("filters", ["surprise"])],
    ["a filter that is gone, and not which", "filter-unavailable", into("filters", [])],
    ["a filter that the search does not have", "filter-unavailable", into("filters", ["tags", "projects"])],
    ["a filter beside another reason", "refused-with-a-filter", into("filters", ["projects"])],
    ["a sign that is none", "sign-unclear", into("signs.0.sign", "*")],
    ["no sign", "sign-unclear", into("signs", [])],
    ["no reading", "sign-unclear", into("readings", [])],
    ["a reading without a text", "sign-unclear", into("readings.0.message", "")],
    ["a reading of an unknown kind", "sign-unclear", into("readings.0.meaning", "surprise")],
    ["one reading twice", "sign-unclear", into("readings.0.meaning", "sign")],
    ["a question about presets for another search", "preset-question", (response) => ({ ...response, search: named("first-search").response.search })],
    // What is sent, to whom, and with which model.
    ["a disclosure without its confirmation", "options-tester", into("confirmation", null)],
    ["a confirmation without its disclosure", "options-tester", into("disclosure", null)],
    ["a confirmation that is none", "options-tester", into("confirmation", "yes")],
    ["neither a disclosure nor a problem", "choice-refused", into("problem", null)],
    ["a disclosure beside a problem", "options-tester", into("problem", "model_unavailable")],
    ["a problem nobody knows", "choice-refused", into("problem", "surprise")],
    ["a problem the default model cannot have", "options-tester", (response) => ({ ...response, disclosure: null, confirmation: null, problem: "model_unavailable" })],
    ["models for an account that may not choose", "options-owner", into("can_choose", false)],
    ["a model twice", "options-owner", (response) => ({ ...response, models: [...(response.models as unknown[]), (response.models as unknown[])[0]] })],
    ["a model without its levels", "options-owner", into("models.0.levels", null)],
    ["a provider nobody knows", "options-tester", into("disclosure.provider", "surprise")],
    ["the disclosure of another model", "options-chosen", into("disclosure.model", "openai/gpt-6.2-sol")],
    ["another provider than the model's own", "options-chosen", into("disclosure.provider", "google")],
    ["the name of another provider", "options-chosen", into("disclosure.provider_name", "Google")],
    ["the name of another model", "options-chosen", into("disclosure.model_name", "Gemini Hydrogen")],
    ["another level than the chosen one", "options-chosen", into("disclosure.reasoning.level", "max")],
    ["an automatic level in place of the chosen one", "options-chosen", into("disclosure.reasoning.source", "automatic")],
    ["a chosen level in place of the automatic one", "options-owner", into("disclosure.reasoning.source", "manual")],
    ["an automatic level the model does not have", "options-owner", into("disclosure.reasoning.level", "max")],
    ["a chosen model that is not in the list", "options-chosen", (response) => ({ ...response, models: (response.models as Body[]).filter(({ id }) => id !== "anthropic/claude-opus-5-6") })],
    ["less than what is sent", "options-tester", into("disclosure.sent", ASK_SENT.slice(1))],
    ["more than what is not sent", "options-tester", into("disclosure.not_sent", [...ASK_NOT_SENT, "message"])],
    ["nothing to confirm", "confirmation-needed", (response) => ({ ...response, disclosure: undefined })],
    ["a model that was not chosen, to confirm", "confirmation-needed", into("disclosure.reasoning.source", "manual")],
    // Errors.
    ["an error nobody knows", "model-failed", into("error", "surprise")],
    ["an error that is the name of a method", "model-failed", into("error", "constructor")],
    ["an error without words", "model-failed", into("message", "")],
    ["words that are no text", "model-failed", into("message", { text: "no" })],
    ["a code that is no text", "model-failed", into("code", 503)],
    ["a time to wait that is none", "model-failed", into("retry_after_seconds", -1)],
    ["issues that are no list", "stale-revision", into("issues", "request.steps")],
    ["an issue without its place", "stale-revision", into("issues", [{ code: "invalid_value" }])],
    ["a quota without its numbers", "quota-exceeded", into("details.used", null)],
    ["an end nobody knows", "request-ended", into("ended", "surprise")],
    ["what an earlier message cost, in other words", "request-ended", into("ended_charge", "free")],
  ])("is found: %s", (_, example, change) => {
    const { request, response } = named(example);
    expect(isTaken(request, response)).toBe(true);
    expect(readAskResponse(request, change(response))).toEqual(UNREADABLE);
  });

  it("is found in the numbers of a page that was asked for with its ids", () => {
    const steps = [topic(0, "sleep"), { kind: "set_filter", limit: { kind: "selection", paper_ids: [1, 2, 3].map(uuid), complete: true } }] as readonly AskStep[];
    const request = run(steps, { with_ids: true, page: { limit: 2, offset: 2 } });
    const right = ran(request, 3);
    expect(readAskResponse(request, structuredClone(right))).toMatchObject({ ok: true, next: { revision: 2 } });
    for (const change of [into("answer.ordered_ids", null), into("answer.scope.kind", "library"), into("answer.constraints", [])]) expect(readAskResponse(request, change(right))).toEqual(UNREADABLE);
    expect(isTaken(run(steps, { page: request.page }), right)).toBe(false);
  });

  it("is an answer to steps that the service refuses", () => {
    for (const request of [{ ...run([topic(0, "sleep")]), base_revision: 2 }, run([topic(1, "sleep")])]) {
      const response = { ...ran(run([topic(0, "sleep")])), base_revision: request.base_revision };
      expect(readAskResponse(request, response)).toEqual(UNREADABLE);
      expect(isTaken(request, { version: ASK_VERSION, error: "invalid_request", message: "The request is not valid.", charge: "none", base_revision: request.base_revision, issues: [{ path: "request.steps[0]", code: "stale_revision" }] })).toBe(true);
    }
  });
});

describe("every member of the closed lists", () => {
  const message = ask();
  const CHARGES: Record<AskCharge, true> = { none: true, counted: true, returned: true, return_failed: true, unknown: true };
  const empty = { names: [], filters: [], ...NO_OFFER };

  it("has the charges", () => {
    for (const charge of keysOf(CHARGES)) {
      expect([charge, isTaken(message, { ...answered(message, topic(0, "sleep")), charge })]).toEqual([charge, true]);
      expect([charge, isTaken(message, said(message, { error: "model_failed", charge }))]).toEqual([charge, true]);
      expect([charge, isTaken(message, said(message, { error: "request_ended", ended: "unanswered", ended_charge: charge }))]).toEqual([charge, true]);
    }
  });

  it("has the reasons why nothing was searched, and only three of them bring the change along", () => {
    const reasons: Record<AskNotSearched["reason"], "to review" | "no more"> = {
      sign_changed: "to review",
      direction_unclear: "to review",
      scope_unclear: "to review",
      term_unclear: "no more",
      too_many_minus_names: "no more",
      cannot_be_searched: "no more",
      too_large: "no more",
      nothing_left: "no more",
      conversation_full: "no more",
      filter_unavailable: "no more",
    };
    const inARun: Record<AskNotRun["reason"], true> = { term_unclear: true, too_many_minus_names: true, cannot_be_searched: true, too_large: true, nothing_left: true, filter_unavailable: true };
    const filtered = (["projects", "tags"] as const).map((kind): AskStep => ({ kind: "set_filter", limit: { kind, include: [uuid(1)], match: "any", exclude: [] } }));
    const about = ask(filtered);
    for (const [reason, more] of Object.entries(reasons)) {
      const filters = reason === "filter_unavailable" ? ["tags", "projects"] : [];
      const refused = said(about, { outcome: "not_searched", reason, ...empty, filters });
      expect([reason, isTaken(about, refused), isTaken(about, { ...refused, ...offer(filtered, topic(2, "sleep")) })]).toEqual([reason, true, more === "to review"]);
      expect([reason, isTaken(run(filtered), { version: ASK_VERSION, outcome: "not_run", base_revision: 2, reason, names: [], filters })]).toEqual([reason, reason in inARun]);
    }
  });

  it("has the ends and the problems", () => {
    for (const ended of keysOf<NonNullable<AskFailure["ended"]>>({ answered: true, unanswered: true, interrupted: true, cancelled: true })) expect([ended, isTaken(message, said(message, { error: "request_ended", ended, ended_charge: "none" }))]).toEqual([ended, true]);
    const chosen = { model: "anthropic/claude-opus-5-6", reasoning: "high" };
    const problems: Record<AskSelectionProblem, AskOptionsRequest["selection"]> = { choice_not_allowed: chosen, model_unavailable: chosen, reasoning_unavailable: chosen, default_unavailable: DEFAULT };
    for (const [problem, selection] of Object.entries(problems)) {
      expect([problem, isTaken(options(selection), { version: ASK_VERSION, outcome: "options", can_choose: false, models: [], disclosure: null, confirmation: null, problem })]).toEqual([problem, true]);
      const other = selection === DEFAULT ? chosen : DEFAULT;
      for (const choice of [selection, other]) expect([problem, isTaken({ ...message, selection: choice }, said(message, { error: "selection_refused", problem }))]).toEqual([problem, choice === selection]);
    }
  });

  it("has the errors: which requests they answer, whether they have to name the request, and what they need", () => {
    const shown = named("confirmation-needed").response;
    const everywhere = { in: ["ask", "run", "options"], early: true } as const;
    const errors: Record<AskErrorCode, { readonly in: readonly string[]; readonly early?: true; readonly needs?: Body }> = {
      method_not_allowed: everywhere,
      too_large: everywhere,
      invalid_request: everywhere,
      unauthenticated: everywhere,
      not_enabled: everywhere,
      temporarily_unavailable: everywhere,
      internal_error: everywhere,
      stale_revision: { in: ["ask", "run"] },
      search_timed_out: { in: ["ask", "run"] },
      search_failed: { in: ["ask", "run"] },
      selection_refused: { in: ["ask"], needs: { problem: "default_unavailable" } },
      confirmation_needed: { in: ["ask"], needs: { disclosure: shown.disclosure, confirmation: shown.confirmation } },
      quota_exceeded: { in: ["ask"], needs: { details: { plan: null, period_type: null, used: 0, quota: 0, remaining: 0, reset_at: null } } },
      request_in_progress: { in: ["ask"] },
      request_ended: { in: ["ask"], needs: { ended: "answered", ended_charge: "counted" } },
      request_conflict: { in: ["ask"] },
      another_request_running: { in: ["ask"] },
      model_failed: { in: ["ask"] },
    };
    const requests = [message, run([topic(0, "sleep")]), options()];
    for (const [error, rule] of Object.entries(errors)) {
      const early = { version: ASK_VERSION, error, message: "It did not work.", charge: "none", ...rule.needs };
      for (const request of requests) {
        const about = request.action === "ask" ? { request_id: request.request_id, base_revision: 0 } : request.action === "run" ? { base_revision: 1 } : {};
        const named = request.action !== "options";
        expect([error, request.action, isTaken(request, { ...early, ...about })]).toEqual([error, request.action, rule.in.includes(request.action)]);
        // Without its request it is an early one.
        if (named) expect([error, request.action, isTaken(request, early)]).toEqual([error, request.action, rule.early === true]);
      }
      for (const field of Object.keys(rule.needs ?? {})) expect([error, field, isTaken(message, { ...early, request_id: message.request_id, base_revision: 0, [field]: undefined })]).toEqual([error, field, false]);
      const brings = isTaken(message, { ...early, request_id: message.request_id, base_revision: 0, ...offer([], topic(0, "sleep")) });
      expect([error, brings]).toEqual([error, error === "search_timed_out" || error === "search_failed"]);
    }
    // A search without a message has nothing to propose.
    expect(isTaken(requests[1], { version: ASK_VERSION, error: "search_failed", message: "It did not work.", charge: "none", base_revision: 1, ...offer([topic(0, "sleep")], topic(1, "naps")) })).toBe(false);
  });

  it("has the kinds of questions and wishes, with a proposal or without", () => {
    for (const kind of ["projects", "tags", "keywords", "assigned_study_types", "selection", "meaning", "dates"]) {
      expect([kind, isTaken(message, said(message, { outcome: "clarification", questions: [{ kind, words: "Which?" }], unsupported: [], ...NO_OFFER }))]).toEqual([kind, true]);
    }
    for (const kind of ["participant_condition", "sample_size", "study_duration", "finding_or_effect", "evidence_summary", "date_precision", "full_text", "other"]) {
      const wish = { kind, words: "at least 100 people" };
      expect([kind, isTaken(message, said(message, { outcome: "unsupported", unsupported: [wish], ...NO_OFFER }))]).toEqual([kind, true]);
      const aside = { ...topic(0, "sleep"), without_unsupported: true, edit: { ...(topic(0, "sleep") as { edit: SearchEdit }).edit, unsupported: [wish] } } as AskStep;
      const asked = said(message, { outcome: "clarification", questions: [{ kind: "meaning", words: "Which?" }], unsupported: [wish], ...offer([], aside) });
      expect([kind, isTaken(message, asked), isTaken(message, { ...asked, unsupported: [] })]).toEqual([kind, true, false]);
    }
  });

  it("has the warnings", () => {
    const steps = [topic(0, "sleep")];
    for (const code of ["duplicate_term", "local_limit_removed"]) expect([code, isTaken(ask(steps), { ...answered(ask(steps), topic(1, "naps")), warnings: [{ code, path: "edit.operations[0]" }] })]).toEqual([code, true]);
  });
});

it("takes the id of a message in capitals for the same id", () => {
  const request = { ...ask(), request_id: "0000ABCD-0000-4000-8000-00000000000A" };
  expect(request.request_id).not.toBe(request.request_id.toLowerCase());
  expect(isTaken(request, answered({ ...request, request_id: request.request_id.toLowerCase() }, topic(0, "sleep")))).toBe(true);
});

it("works out the search on its own, so the search of an answer is never taken over", () => {
  const request = ask([topic(0, "sleep")]);
  const read = readAskResponse(request, answered(request, topic(1, "naps")));
  const states = statesAfter([...request.steps, topic(1, "naps")]);
  expect(read.ok && read.next).toEqual(states[2]);
});
