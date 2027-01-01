/**
 * The conversation as the browser keeps it. Pure: it sends, stores and renders nothing.
 *
 * It holds the accepted steps and the last search that worked. A message that failed,
 * was cancelled or was answered too late changes neither, and a change that was only
 * proposed is no part of it.
 */
import { deepFreeze, LIBRARY_SEARCH_VERSION, type SearchOperation } from "../../../supabase/functions/_shared/librarySearch/contract.ts";
import { createSearch, modelContext, type SearchState } from "../../../supabase/functions/_shared/librarySearch/state.ts";
import { ASK_LIMITS, ASK_VERSION, type AskMessageRequest, type AskResponse, type AskResult, type AskRunRequest, type AskSelection, type AskStep } from "../../../supabase/functions/_shared/askPaperLume/contract.ts";
import { replaySteps } from "../../../supabase/functions/_shared/askPaperLume/conversation.ts";

export interface AskSession {
  /** The accepted changes. The revision is their number. */
  readonly steps: readonly AskStep[];
  /** What they lead to, for the filters of the panel and for `explainAsPreset`. */
  readonly state: SearchState;
  /** The last search that worked, for exactly these steps. Null before the first. */
  readonly last: AskResult | null;
  /** The one request whose answer counts. */
  readonly pending: { readonly key: string; readonly steps: readonly AskStep[] } | null;
}

export const createSession = (): AskSession => deepFreeze({ steps: [], state: createSearch(), last: null, pending: null });

/** A message about the current search. `requestId` is a new random UUID, and the same one only to send this very request again. */
export function messageRequest(session: AskSession, message: { readonly requestId: string; readonly text: string; readonly selection: AskSelection; readonly confirmation: string | null }): AskMessageRequest {
  return {
    version: ASK_VERSION,
    action: "ask",
    request_id: message.requestId,
    message: message.text,
    base_revision: session.steps.length,
    steps: session.steps,
    selection: message.selection,
    confirmation: message.confirmation,
  };
}

/** The current search again, for another page or after further steps: a proposal the user agreed to, a filter, an undo. */
export function runRequest(session: AskSession, options: { readonly add?: readonly AskStep[]; readonly limit?: number; readonly offset?: number; readonly withIds?: boolean } = {}): AskRunRequest {
  const { add = [], limit = ASK_LIMITS.firstPageSize, offset = 0, withIds = false } = options;
  const steps = [...session.steps, ...add];
  return { version: ASK_VERSION, action: "run", base_revision: steps.length, steps, page: { limit, offset }, with_ids: withIds };
}

/**
 * A change the panel makes itself, such as taking out a topic or the years, to be passed to `runRequest` as a step. One may hold
 * several operations. `before` are the steps that go with it in the same request and stand before it, such as a proposal.
 */
export const editStep = (session: AskSession, operations: readonly SearchOperation[], before: readonly AskStep[] = []): AskStep => ({
  kind: "edit",
  edit: { version: LIBRARY_SEARCH_VERSION, base_revision: session.steps.length + before.length, operations, unsupported: [], questions: [] },
  without_unsupported: false,
});

/**
 * Remember which request is under way. An earlier one that is still open no longer counts, and what a message has cost stays
 * paid, so begin nothing else while `pending` is set. `key` names the request: for a message its `request_id`, for a search
 * any new value.
 */
export const begin = (session: AskSession, key: string, request: AskMessageRequest | AskRunRequest): AskSession => deepFreeze({ ...session, pending: { key, steps: request.steps } });

/** The user stops waiting, or no usable answer came. The last search stays. The service finishes the request on its own. */
export const cancel = (session: AskSession): AskSession => deepFreeze({ ...session, pending: null });

/**
 * Take in an answer. `taken` is false for one that must not be shown: it belongs to a
 * request that no longer counts, it does not fit the request, or the request was written
 * for another search than this one. Then a question is about something else, and a
 * proposal cannot be applied. An error without a proposal says the same in any case.
 * What has neither an `outcome` nor an `error` does not come from the service.
 */
export function receive(session: AskSession, key: string, response: AskResponse): { readonly session: AskSession; readonly taken: boolean } {
  const { pending } = session;
  if (pending?.key !== key) return { session, taken: false };
  const waiting = cancel(session);
  if (typeof response !== "object" || response === null || !("error" in response || "outcome" in response)) return { session: waiting, taken: false };
  const isError = "error" in response;
  // A message is about exactly this search. A `run` may bring further steps.
  const mayBringSteps = !isError && (response.outcome === "ran" || response.outcome === "not_run");
  const isAboutThis = (mayBringSteps || pending.steps.length === session.steps.length) && session.steps.every((step, index) => sameJson(step, pending.steps[index]));
  if (!isAboutThis && !(isError && !response.proposal)) return { session: waiting, taken: false };
  if (isError || (response.outcome !== "answered" && response.outcome !== "ran")) return { session: waiting, taken: true };
  if (response.outcome === "answered" && response.request_id !== key) return { session: waiting, taken: false };
  const steps = response.outcome === "answered" ? [...pending.steps, response.step] : pending.steps;
  const replay = replaySteps(steps);
  // Both sides work the search out from the same steps. If they differ, one of them is of another version.
  if (response.base_revision !== pending.steps.length || !replay.ok || !sameJson(modelContext(replay.current), response.search)) return { session: waiting, taken: false };
  const { search, answer, notes } = response;
  return { session: deepFreeze({ steps, state: replay.current, last: { search, answer, notes }, pending: null }), taken: true };
}

/** Whether two values are the same JSON, whatever the order of their fields. */
function sameJson(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  const names = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && names.length === Object.keys(b).length && names.every((name) => name in b && sameJson((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]));
}
