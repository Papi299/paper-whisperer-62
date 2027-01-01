/**
 * The conversation as the browser keeps it. Pure: it sends, stores and renders nothing.
 *
 * It holds the accepted steps and the last search that worked. A message that failed,
 * was cancelled or was answered too late changes neither, and a change that was only
 * proposed is no part of it.
 */
import { deepFreeze, LIBRARY_SEARCH_VERSION, type SearchOperation } from "../../../supabase/functions/_shared/librarySearch/contract.ts";
import { createSearch, type SearchState } from "../../../supabase/functions/_shared/librarySearch/state.ts";
import { sameJson } from "../../../supabase/functions/_shared/librarySearch/checks.ts";
import { ASK_LIMITS, ASK_VERSION, type AskErrorCode, type AskMessageRequest, type AskOptions, type AskResponse, type AskResult, type AskRunRequest, type AskSelection, type AskStep } from "../../../supabase/functions/_shared/askPaperLume/contract.ts";
import { readAskResponse, type ReadAskResponse } from "./response.ts";

export interface AskSession {
  /** The accepted changes. The revision is their number. */
  readonly steps: readonly AskStep[];
  /** What they lead to, for the filters of the panel and for `explainAsPreset`. */
  readonly state: SearchState;
  /** The last search that worked, for exactly these steps. Null before the first. */
  readonly last: AskResult | null;
  /** The one request whose answer counts. Its answer is read against it. */
  readonly pending: { readonly key: string; readonly request: AskMessageRequest | AskRunRequest } | null;
  /** The messages, by `request_id`, that may have used a unit, and no answer has said yet what became of it. */
  readonly unsettled: readonly string[];
}

export const createSession = (): AskSession => deepFreeze({ steps: [], state: createSearch(), last: null, pending: null, unsettled: [] });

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

/** Once nobody waits for it any more, a message that is under way is one of them. */
const unsettledIn = ({ pending, unsettled }: AskSession): readonly string[] =>
  pending?.request.action === "ask" && !unsettled.includes(pending.request.request_id) ? [...unsettled, pending.request.request_id] : unsettled;

/**
 * Remember which request is under way. An earlier one that is still open no longer counts, and what a message has cost stays
 * paid, so begin nothing else while `pending` is set. `key` names the request: for a message its `request_id`, for a search
 * any new value.
 */
export const begin = (session: AskSession, key: string, request: AskMessageRequest | AskRunRequest): AskSession => deepFreeze({ ...session, pending: { key, request }, unsettled: unsettledIn(session) });

/** The user stops waiting, or no usable answer came. The last search stays. The service finishes the request on its own. */
export const cancel = (session: AskSession): AskSession => deepFreeze({ ...session, pending: null, unsettled: unsettledIn(session) });

/** Why an answer was not taken in, and must not be shown. */
export type NotTaken =
  /** Its request no longer counts: the user stopped waiting, or began another one. The newer one goes on. */
  | "overtaken"
  /** It fits the request, but the request was written for another search than this one. */
  | "other_search"
  | Extract<ReadAskResponse, { readonly ok: false }>["reason"];

type Taken = Exclude<AskResponse, AskOptions>;
export type Received =
  /** `response` has been read and may be shown. */
  | { readonly session: AskSession; readonly taken: true; readonly response: Taken }
  | { readonly session: AskSession; readonly taken: false; readonly reason: NotTaken };

/** They tell what became of a message that was sent before, or that it has no unit. */
const SETTLE: readonly AskErrorCode[] = ["request_ended", "request_conflict", "quota_exceeded"];
/**
 * With any other error, `charge: "none"` says that this delivery used no unit. An earlier one may have used it, and then
 * it is `unknown` what became of it, for as long as no answer tells.
 */
const ofEveryDelivery = (response: Taken, isUnsettled: boolean): Taken =>
  isUnsettled && "error" in response && response.charge === "none" && !SETTLE.includes(response.error) ? { ...response, charge: "unknown" } : response;
const isSettled = (response: Taken): boolean => !(("charge" in response && response.charge === "unknown") || ("error" in response && response.error === "request_in_progress"));

/**
 * Take in what came back for the request that was begun with `key`: the JSON of the body,
 * or null if nothing came. It is unknown until it has been read (`readAskResponse`).
 *
 * Whatever comes for the pending request ends the waiting. An answer that is not taken
 * changes nothing else, and nothing is sent again.
 */
export function receive(session: AskSession, key: string, response: unknown): Received {
  const { pending } = session;
  if (pending?.key !== key) return { session, taken: false, reason: "overtaken" };
  const { request } = pending;
  const unread = cancel(session);
  const read = readAskResponse(request, response);
  if (!read.ok) return { session: unread, taken: false, reason: read.reason };
  const id = request.action === "ask" ? request.request_id : null;
  const taken = ofEveryDelivery(read.response as Taken, id !== null && session.unsettled.includes(id));
  const waiting = isSettled(taken) ? deepFreeze({ ...unread, unsettled: unread.unsettled.filter((other) => other !== id) }) : unread;
  // A message is about exactly this search. A `run` may bring further steps. An error without a proposal says the same in any case.
  const isAboutThis = (request.action === "run" || request.steps.length === session.steps.length) && session.steps.every((step, index) => sameJson(step, request.steps[index]));
  if (!isAboutThis && !("error" in taken && !taken.proposal)) return { session: waiting, taken: false, reason: "other_search" };
  if (read.next === null || "error" in taken || (taken.outcome !== "answered" && taken.outcome !== "ran")) return { session: waiting, taken: true, response: taken };
  const { search, answer, notes } = taken;
  const steps = taken.outcome === "answered" ? [...request.steps, taken.step] : request.steps;
  return { session: deepFreeze({ ...waiting, steps, state: read.next, last: { search, answer, notes } }), taken: true, response: taken };
}
