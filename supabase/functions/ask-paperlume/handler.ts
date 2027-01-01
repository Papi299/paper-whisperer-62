/**
 * ask-paperlume — what happens with a request
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure: the shell passes in every client,
 * secret and clock, so the tests run exactly this code.
 *
 * Every action: a signed-in user, then the pilot gate with the user's own token, then
 * the request itself. Whoever is not in the pilot learns nothing more than that.
 *
 *  * `options` reads which models the account may use and what the chosen one would be
 *    sent.
 *  * `run` searches as the steps say. No model, no quota.
 *  * `ask` sends one message to one model, at most once, and only after everything that
 *    can be refused for nothing has been checked. In this order:
 *
 *      1. the steps lead to the revision the user was looking at;
 *      2. questions about presets, signs that are not clear and searches that would
 *         take too long are answered without a model;
 *      3. the model and level can be used, and the user has confirmed exactly this
 *         disclosure;
 *      4. the filters picked in PaperLume still exist;
 *      5. the database lets this one instance have the request and takes one unit of
 *         the AI quota for it, in one transaction, after checking the pilot again;
 *      6. the model and level are read again. If anything changed, nothing is sent.
 *
 *    One provider call follows, without a retry and without another model in its place.
 *    Its answer is judged (`judge.ts`), and only a complete, checked change that goes the
 *    way the message does reaches the search. Any other goes back unsearched. Whatever
 *    happens, the request is ended in the database, and the unit goes back unless the user
 *    got an answer.
 *
 * Nothing here logs a message, a proposal, a result, a count of papers or an id.
 */
import { boundedErrorName } from "../_shared/boundedLogging.ts";
import { classifyProviderError } from "../_shared/providerError.ts";
import { generateWithRegisteredAiProvider, type RegisteredAiProvider } from "../_shared/aiProviderRegistry.ts";
import { recordAiProviderUsage, type AiUsageEventInsertClient } from "../_shared/aiUsageTelemetry.ts";
import type { AiProviderModel, AiProviderResult } from "../_shared/aiProvider.ts";
import { isUuid, LIBRARY_SEARCH_LIMITS, type LocalLimitKind, type SearchIssue } from "../_shared/librarySearch/contract.ts";
import { createSearch, modelContext, setLocalLimit, toSearchRequest, type SearchState } from "../_shared/librarySearch/state.ts";
import { readSearchAnswer } from "../_shared/librarySearch/answer.ts";
import { applyStep, describeChange, notesFor, replaySteps } from "../_shared/askPaperLume/conversation.ts";
import {
  ASK_LIMITS,
  ASK_VERSION,
  readAskRequest,
  type AskCharge,
  type AskErrorCode,
  type AskFailure,
  type AskMessageRequest,
  type AskNotRun,
  type AskNotSearched,
  type AskOptionsRequest,
  type AskOutcome,
  type AskResult,
  type AskRunRequest,
  type AskSelectionProblem,
  type AskStep,
} from "../_shared/askPaperLume/contract.ts";
import { callDatabase, DATABASE_TIMEOUT_MS, firstRow, LOOKUP_TIMEOUT_MS, type CallerClient, type SettlementClient } from "./database.ts";
import { buildGenerationRequest } from "./instruction.ts";
import { judgeAnswer, type Judgement } from "./judge.ts";
import { modelOptions, readCatalog, resolveRoute, type Route } from "./routing.ts";
import { unclearTerms } from "./scope.ts";
import { slowNamesIn, slowNamesInMessage, unclearSigns } from "./signs.ts";
import { asksAboutPresets } from "./wishes.ts";

const LABEL = "ask-paperlume";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface AskDeps {
  /** A client with the token of this request, and nothing else. */
  createCallerClient(authorization: string): CallerClient;
  /** The server's client for `settle_assistant_request`. Null without a server key. */
  createSettlementClient(): SettlementClient | null;
  createUsageEventClient(): AiUsageEventInsertClient | null;
  /** A keyed hash. Null without a server key. */
  fingerprint(text: string): Promise<string | null>;
  /** Reads the one variable it is asked for. */
  getProviderCredential(envName: string): string | null;
  getSystemDefaultModel(): AiProviderModel<RegisteredAiProvider>;
  fetchImpl(url: string, init: RequestInit): Promise<Response>;
  sleep(ms: number): Promise<void>;
  createTimeoutSignal?(ms: number): AbortSignal;
  logger?: { log(message: string): void; warn(message: string): void; error(message: string): void };
}

/** What every step of one request needs. */
interface Visit {
  readonly deps: AskDeps;
  readonly client: CallerClient;
  readonly userId: string;
  readonly timeout: (ms: number) => AbortSignal;
  readonly logger: NonNullable<AskDeps["logger"]>;
}

// ── Answers ────────────────────────────────────────────────────────────────

const json = (status: number, body: AskOutcome | AskFailure) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** The status and the words of each error. None of them quotes anything. */
const ERRORS: Readonly<Record<AskErrorCode, readonly [status: number, message: string]>> = {
  method_not_allowed: [405, "This endpoint accepts POST only."],
  too_large: [413, "The request is too large. Start a new search."],
  invalid_request: [400, "The request is not valid."],
  unauthenticated: [401, "You must be signed in to use Ask PaperLume."],
  not_enabled: [403, "Ask PaperLume is not enabled for your account."],
  stale_revision: [409, "The search has changed since this message was written. Look at the current search and send it again."],
  selection_refused: [409, "This model or reasoning level cannot be used. Choose another one."],
  confirmation_needed: [409, "Please confirm what is sent, and to whom, before your message is sent."],
  quota_exceeded: [402, "You have used all of your AI requests."],
  request_in_progress: [409, "This message is already being worked on."],
  request_ended: [409, "This message was already dealt with, and its answer was not kept. Send it again as a new message if you still need it."],
  request_conflict: [409, "This request id was already used for something else."],
  another_request_running: [409, "Another message of yours is still being worked on. Wait for its answer first."],
  model_failed: [503, "The model gave no usable answer. Your search has not changed. Please try again."],
  search_timed_out: [504, "The search took too long and was stopped. Your search has not changed. Use fewer terms, or fewer names with a plus or a minus such as HER2+."],
  search_failed: [502, "The search could not be completed. Your search has not changed. Please try again."],
  temporarily_unavailable: [503, "Ask PaperLume is temporarily unavailable. Please try again later."],
  internal_error: [500, "Something went wrong. Please try again."],
};

type Extra = Partial<Omit<AskFailure, "version" | "error" | "message">>;
function fail(error: AskErrorCode, extra: Extra = {}, [status, message] = ERRORS[error]): Response {
  return json(status, { version: ASK_VERSION, error, message, charge: "none", ...extra });
}

/** Two problems that another choice does not solve have words of their own. */
const SELECTION: Partial<Record<AskSelectionProblem, readonly [status: number, message: string]>> = {
  choice_not_allowed: [403, "Your account cannot choose a model or a reasoning level. Ask PaperLume uses the default model for it."],
  default_unavailable: [503, "PaperLume's default model is not available. Please try again later."],
};
const refuseSelection = (problem: AskSelectionProblem, extra: Extra = {}) => fail("selection_refused", { ...extra, problem }, SELECTION[problem]);

// ── Reading a request ──────────────────────────────────────────────────────

/** The JSON of a body, read no further than it may be long. */
async function readBody(req: Request): Promise<{ readonly value: unknown } | "too_large" | "not_json"> {
  if (Number(req.headers.get("Content-Length") ?? 0) > ASK_LIMITS.maxRequestBytes) return "too_large";
  const reader = req.body?.getReader();
  if (!reader) return "not_json";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      bytes += part.value.byteLength;
      if (bytes > ASK_LIMITS.maxRequestBytes) {
        await reader.cancel();
        return "too_large";
      }
      text += decoder.decode(part.value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) };
  } catch {
    // The message of a JSON error quotes the text.
    return "not_json";
  }
}

/** The search the steps lead to, or the refusal. */
function currentSearch(request: AskMessageRequest | AskRunRequest): { readonly state: SearchState } | { readonly refusal: Response } {
  const replay = replaySteps(request.steps);
  const about = { base_revision: request.base_revision, ...(request.action === "ask" ? { request_id: request.request_id } : {}) };
  if (!replay.ok) return { refusal: fail("invalid_request", { ...about, issues: replay.issues.map(({ path, code }) => ({ path: `request.steps[${replay.step}].${path}`, code })) }) };
  if (replay.current.revision !== request.base_revision) return { refusal: fail("stale_revision", about) };
  return { state: replay.current };
}

// ── Searching ──────────────────────────────────────────────────────────────

type Searched =
  | { readonly kind: "found"; readonly result: AskResult }
  | { readonly kind: "not_searched"; readonly reason: AskNotRun["reason"]; readonly names: readonly string[]; readonly filters: readonly LocalLimitKind[] }
  | { readonly kind: "failed"; readonly error: "search_timed_out" | "search_failed" | "not_enabled" };

const UNAVAILABLE = [["projects", "projects"], ["tags", "tags"], ["papers", "selection"]] as const;

/** Run one search with the caller's own token. A failed search is never an empty result. */
async function search({ client, timeout }: Visit, state: SearchState, page: { readonly limit: number; readonly offset?: number; readonly orderedIds?: number }, ms = DATABASE_TIMEOUT_MS): Promise<Searched> {
  const notSearched = (reason: AskNotRun["reason"], names: readonly string[] = [], filters: readonly LocalLimitKind[] = []): Searched => ({ kind: "not_searched", reason, names, filters });
  // Whoever wrote the term, nobody can say what it would find.
  const unclear = unclearTerms(state);
  if (unclear.length > 0) return notSearched("term_unclear", unclear);
  const slow = slowNamesIn(state);
  if (slow.length > ASK_LIMITS.maxMinusNames) return notSearched("too_many_minus_names", slow);
  const ready = toSearchRequest(state, page);
  if (ready.status === "empty") return notSearched("nothing_left");
  if (ready.status === "rejected") return notSearched("too_large");
  const called = await callDatabase(client.rpc("search_library_structured", { p_request: ready.request }), timeout, ms);
  if (!called.ok) return { kind: "failed", error: called.timedOut ? "search_timed_out" : called.code === "42501" ? "not_enabled" : "search_failed" };
  const answer = readSearchAnswer(called.data);
  switch (answer?.status) {
    case "ok":
      return { kind: "found", result: { search: modelContext(state), answer, notes: notesFor(state, answer) } };
    case "unsearchable_terms": {
      const terms = state.plan.concepts.flatMap(({ alternatives }) => alternatives);
      return notSearched("cannot_be_searched", answer.terms.flatMap((ref) => terms.find((term) => term.ref === ref)?.text ?? []));
    }
    case "unavailable_reference":
      return notSearched("filter_unavailable", [], UNAVAILABLE.flatMap(([key, kind]) => (answer.unavailable[key]?.length ? [kind] : [])));
    default:
      return { kind: "failed", error: "search_failed" };
  }
}

/** Whether everything picked in PaperLume still exists, asked with those filters alone. */
async function checkFilters(visit: Visit, state: SearchState): Promise<Searched | null> {
  if (state.local.length === 0) return null;
  let filters = createSearch();
  for (const limit of state.local) {
    const set = setLocalLimit(filters, filters.revision, limit);
    if (set.status === "applied") filters = set.state;
  }
  const searched = await search(visit, filters, { limit: 1 }, LOOKUP_TIMEOUT_MS);
  return searched.kind === "found" ? null : searched;
}

// ── The actions ────────────────────────────────────────────────────────────

/** A change for the user to agree to, and what it would do. */
const offer = (state: SearchState, proposal: AskStep | null) => ({ proposal, change: proposal && describeChange(state, applyStep([state], proposal) as SearchState) });

const catalogOf = ({ client, timeout, deps }: Visit) => readCatalog(client, timeout, deps.getSystemDefaultModel(), (name) => deps.getProviderCredential(name));

async function options(visit: Visit, { selection }: AskOptionsRequest): Promise<Response> {
  const catalog = await catalogOf(visit);
  if (!catalog) return fail("temporarily_unavailable");
  const resolved = await resolveRoute(catalog, selection);
  return json(200, {
    version: ASK_VERSION,
    outcome: "options",
    can_choose: catalog.canChoose,
    models: modelOptions(catalog),
    disclosure: resolved.ok ? resolved.route.disclosure : null,
    confirmation: resolved.ok ? resolved.route.confirmation : null,
    problem: resolved.ok ? null : resolved.problem,
  });
}

async function run(visit: Visit, request: AskRunRequest): Promise<Response> {
  const current = currentSearch(request);
  if ("refusal" in current) return current.refusal;
  const about = { version: ASK_VERSION, base_revision: request.base_revision };
  const searched = await search(visit, current.state, { ...request.page, orderedIds: request.with_ids ? LIBRARY_SEARCH_LIMITS.maxOrderedIds : 0 });
  if (searched.kind === "failed") return fail(searched.error, { base_revision: request.base_revision });
  if (searched.kind === "found") return json(200, { ...about, outcome: "ran", ...searched.result });
  return json(200, { ...about, outcome: "not_run", reason: searched.reason, names: searched.names, filters: searched.filters });
}

async function ask(visit: Visit, request: AskMessageRequest): Promise<Response> {
  const { deps, client, userId, timeout, logger } = visit;
  const { message, request_id, base_revision } = request;
  const about = { request_id, base_revision };
  const head = (charge: AskCharge) => ({ version: ASK_VERSION, ...about, charge });

  // 1. and 2. — for nothing.
  const current = currentSearch(request);
  if ("refusal" in current) return current.refusal;
  const { state } = current;
  const notSearched = (charge: AskCharge, reason: AskNotSearched["reason"], names: readonly string[] = [], filters: readonly LocalLimitKind[] = [], proposal: AskStep | null = null) =>
    json(200, { ...head(charge), outcome: "not_searched", reason, names, filters, ...offer(state, proposal) });
  if (asksAboutPresets(message)) return json(200, { ...head("none"), outcome: "preset_question", search: modelContext(state) });
  if (request.steps.length >= ASK_LIMITS.maxSteps) return notSearched("none", "conversation_full");
  const unclear = unclearSigns(message);
  if (unclear) return json(200, { ...head("none"), outcome: "sign_unclear", ...unclear });
  const slow = slowNamesInMessage(message);
  if (slow.length > ASK_LIMITS.maxMinusNames) return notSearched("none", "too_many_minus_names", slow);

  // 3. — which model, and does the user know?
  const catalog = await catalogOf(visit);
  if (!catalog) return fail("temporarily_unavailable", about);
  const resolved = await resolveRoute(catalog, request.selection);
  if (!resolved.ok) return refuseSelection(resolved.problem, about);
  const confirm = ({ disclosure, confirmation }: Route, charge: AskCharge) => fail("confirmation_needed", { ...about, charge, disclosure, confirmation });
  if (request.confirmation !== resolved.route.confirmation) return confirm(resolved.route, "none");

  // 4. — a filter that names something deleted would make any search fail.
  const broken = await checkFilters(visit, state);
  if (broken?.kind === "failed") return fail(broken.error, about);
  if (broken?.kind === "not_searched") return notSearched("none", broken.reason, broken.names, broken.filters);

  // 5. — without a way to end the request, it is not begun.
  const print = await deps.fingerprint(JSON.stringify([ASK_VERSION, message, base_revision, request.steps, request.selection, request.confirmation]));
  const settlement = deps.createSettlementClient();
  if (print === null || settlement === null) {
    logger.error(`${LABEL} no_server_key=1`);
    return fail("temporarily_unavailable", about);
  }
  /** End the request in the database, and learn what became of the unit. Repeating it changes nothing there. */
  const settle = async (outcome: "answered" | "unanswered"): Promise<AskCharge> => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const settled = await callDatabase(settlement.rpc("settle_assistant_request", { p_user_id: userId, p_request_id: request_id, p_outcome: outcome }), timeout, LOOKUP_TIMEOUT_MS);
      const row = settled.ok ? firstRow(settled.data) : null;
      if (row?.status === "unknown") return "none";
      if (row) return row.unit_returned === true ? "returned" : row.status === "unanswered" ? "return_failed" : "counted";
    }
    logger.error(`${LABEL} settle_failed outcome=${outcome}`);
    return outcome === "answered" ? "counted" : "return_failed";
  };

  const claimed = await callDatabase(client.rpc("claim_assistant_request", { p_request_id: request_id, p_fingerprint: print }), timeout, LOOKUP_TIMEOUT_MS);
  if (!claimed.ok) {
    if (claimed.code === "42501") return fail("not_enabled", about);
    // Without a code nobody knows whether the claim was carried out.
    return fail("temporarily_unavailable", { ...about, charge: claimed.code === null ? await settle("unanswered") : "none" });
  }
  const claim = firstRow(claimed.data);
  const wait = typeof claim?.retry_after_seconds === "number" ? { retry_after_seconds: claim.retry_after_seconds } : {};
  switch (claim?.outcome) {
    case "claimed":
      break;
    case "in_progress":
      return fail("request_in_progress", { ...about, ...wait });
    case "busy":
      return fail("another_request_running", { ...about, ...wait });
    case "conflict":
      return fail("request_conflict", about);
    case "answered":
    case "unanswered":
    case "interrupted":
      return fail("request_ended", { ...about, ended: claim.outcome });
    case "quota_denied": {
      const number = (value: unknown) => (typeof value === "number" ? value : 0);
      const text = (value: unknown) => (typeof value === "string" ? value : null);
      const { plan, period_type, used, quota, remaining, reset_at } = claim;
      return fail("quota_exceeded", {
        ...about,
        code: text(claim.reason) ?? "quota_exceeded",
        details: { plan: text(plan), period_type: text(period_type), used: number(used), quota: number(quota), remaining: number(remaining), reset_at: text(reset_at) },
      });
    }
    default:
      return fail("temporarily_unavailable", { ...about, charge: await settle("unanswered") });
  }

  // From here on the unit is used, and every way out goes through `settle`.
  let charge: AskCharge | null = null;
  const end = async (outcome: "answered" | "unanswered") => (charge = await settle(outcome));
  try {
    // 6. — still the same model, level and terms?
    const latest = await catalogOf(visit);
    const routed = latest ? await resolveRoute(latest, request.selection) : null;
    if (!routed) return fail("temporarily_unavailable", { ...about, charge: await end("unanswered") });
    if (!routed.ok) return refuseSelection(routed.problem, { ...about, charge: await end("unanswered") });
    const { route } = routed;
    if (route.confirmation !== request.confirmation) return confirm(route, await end("unanswered"));

    const call = await generateWithRegisteredAiProvider(route.model, buildGenerationRequest(message, state), route.policy, {
      apiKey: route.apiKey,
      label: LABEL,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
      createTimeoutSignal: deps.createTimeoutSignal,
      logger,
    });
    const judgement: Judgement = call.ok ? judgeAnswer(message, state, call.text) : { kind: "unusable", detail: call.kind };
    const searched = judgement.kind === "change" ? await search(visit, judgement.state, { limit: ASK_LIMITS.firstPageSize }) : null;

    // The user got an answer: a result, also an empty one, a question, or what cannot be applied.
    const answered = judgement.kind === "questions" || judgement.kind === "unsupported" || searched?.kind === "found";
    const [paid] = await Promise.all([end(answered ? "answered" : "unanswered"), record(visit, route, call, answered)]);
    const [result, detail] = summary(judgement, searched);
    logger.log(`${LABEL} action=ask result=${result} detail=${detail} charge=${paid} provider=${route.model.provider} model=${route.model.providerModel} attempts=${call.attempts}`);

    switch (judgement.kind) {
      case "unusable":
        return fail("model_failed", { ...about, charge: paid, code: classOf(call) });
      case "questions":
        return json(200, { ...head(paid), outcome: "clarification", questions: judgement.questions, unsupported: judgement.unsupported, ...offer(state, judgement.proposal) });
      case "unsupported":
        return json(200, { ...head(paid), outcome: "unsupported", unsupported: judgement.unsupported, ...offer(state, judgement.proposal) });
      case "refused":
        return notSearched(paid, judgement.reason, judgement.names, [], judgement.proposal);
      case "change":
        if (searched?.kind === "found") return json(200, { ...head(paid), outcome: "answered", step: judgement.step, change: describeChange(state, judgement.state), warnings: judgement.warnings, ...searched.result });
        if (searched?.kind === "not_searched") return notSearched(paid, searched.reason, searched.names, searched.filters);
        // The proposal goes back with a failed search, so that trying again needs no model.
        return fail(searched?.error ?? "internal_error", { ...about, charge: paid, ...(searched?.error === "not_enabled" ? {} : { proposal: judgement.step, change: describeChange(state, judgement.state) }) });
    }
  } catch (error) {
    logger.error(`${LABEL} action=ask error=${boundedErrorName(error)}`);
    return fail("internal_error", { ...about, charge: charge ?? (await end("unanswered")) });
  }
}

const classOf = (call: AiProviderResult) =>
  call.ok || call.kind === "unreadable_response" || call.kind === "incomplete_response" ? classifyProviderError({ kind: "parse" })
  : call.kind === "http" ? classifyProviderError({ kind: "http", status: call.status })
  : classifyProviderError({ kind: call.kind });

/** How a paid message ended, in codes for the log. */
function summary(judgement: Judgement, searched: Searched | null): readonly [result: string, detail: string] {
  if (judgement.kind === "unusable") return ["unusable", judgement.detail];
  if (judgement.kind === "refused") return ["refused", judgement.reason];
  if (searched?.kind === "failed") return ["failed", searched.error];
  if (searched?.kind === "not_searched") return ["not_searched", searched.reason];
  return [searched?.kind ?? judgement.kind, "none"];
}

/** One row of provider usage without any content, as for Analyze and Suggest (C42). It cannot change the answer. */
function record({ deps, userId, logger }: Visit, route: Route, call: AiProviderResult, answered: boolean): Promise<unknown> {
  return recordAiProviderUsage(
    {
      userId,
      operation: "ask",
      selection: { provider: route.model.provider, providerModel: route.model.providerModel, source: route.source },
      reasoning: { policy: route.policy, source: route.disclosure.reasoning.source },
      call,
      operationOutcome: answered ? "succeeded" : "failed",
    },
    { label: LABEL, logger, createClient: () => deps.createUsageEventClient() },
  );
}

// ── The way in ─────────────────────────────────────────────────────────────

/** The user behind the token, asked of the Auth server. Null when it cannot be asked. */
async function signedIn(client: CallerClient): Promise<{ readonly userId: string | null } | null> {
  const { data, error } = await client.auth.getUser();
  const userId = data?.user?.id;
  if (!error && isUuid(userId)) return { userId };
  const status = (error as { status?: unknown } | null)?.status;
  const refused = !error || (typeof status === "number" && status >= 400 && status < 500 && status !== 429);
  return refused ? { userId: null } : null;
}

export async function handleAskRequest(req: Request, deps: AskDeps): Promise<Response> {
  const logger = deps.logger ?? console;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("method_not_allowed");
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return fail("unauthenticated");
    const timeout = deps.createTimeoutSignal?.bind(deps) ?? ((ms: number) => AbortSignal.timeout(ms));
    const client = deps.createCallerClient(authorization);
    const caller = await signedIn(client);
    if (!caller) return fail("temporarily_unavailable");
    if (!caller.userId) return fail("unauthenticated");
    const gate = await callDatabase(client.rpc("can_use_assistant_pilot"), timeout, LOOKUP_TIMEOUT_MS);
    if (!gate.ok) return fail("temporarily_unavailable");
    if (gate.data !== true) return fail("not_enabled");

    const body = await readBody(req);
    if (body === "too_large") return fail("too_large");
    const invalid = (issues: readonly SearchIssue[]) => fail("invalid_request", { issues });
    if (body === "not_json") return invalid([{ path: "request", code: "not_an_object" }]);
    const read = readAskRequest(body.value);
    if (!read.ok) return invalid(read.issues);

    const visit: Visit = { deps, client, userId: caller.userId, timeout, logger };
    switch (read.request.action) {
      case "options":
        return await options(visit, read.request);
      case "run":
        return await run(visit, read.request);
      case "ask":
        return await ask(visit, read.request);
    }
  } catch (error) {
    logger.error(`${LABEL} error=${boundedErrorName(error)}`);
    return fail("internal_error");
  }
}
