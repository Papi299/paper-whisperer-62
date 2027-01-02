/**
 * Ask PaperLume — what the browser and the `ask-paperlume` Edge Function send each
 * other (PAPERLUME-AI-RESEARCH-ASSISTANT-001C).
 *
 * Pure and dependency-free, like the search modules it builds on. The function
 * refuses anything it does not know; the browser imports the same file.
 *
 * ## No conversation is stored
 *
 * The browser keeps the conversation as a list of steps. Every request carries the
 * list, and the function works the search out again from an empty one
 * (`conversation.ts`). A browser can therefore never hand in a finished search, only
 * steps, and each has to pass the rules of the search again. Whether a proposal fits the
 * message it was made for is judged once, when it is new.
 *
 * ## Two kinds of answer
 *
 * A 2xx response has an `outcome`: something the conversation can go on from. Any
 * other response has an `error` and a `message`, and nothing changed.
 */
import {
  isUuid,
  LIBRARY_SEARCH_LIMITS,
  LOCAL_LIMIT_KINDS,
  type ConceptRole,
  type LocalLimit,
  type LocalLimitKind,
  type OpenLimitKind,
  type SearchEdit,
  type SearchIssue,
  type SearchIssueCode,
  type SearchQuestion,
  type SearchTerm,
  type UnsupportedRequest,
} from "../librarySearch/contract.ts";
import type { ModelContext, SearchWarning } from "../librarySearch/state.ts";
import type { FoundPapers } from "../librarySearch/answer.ts";

/** Raised whenever an older browser and a newer function could misread each other. */
export const ASK_VERSION = 2 as const;

export const ASK_LIMITS = Object.freeze({
  /** The whole request: 60 steps of ordinary size, or a few with the largest lists a filter may have. */
  maxRequestBytes: 262_144,
  /** Characters of one message. A longer text is a document, not a search. */
  maxMessageLength: 1_000,
  /** Accepted changes in one conversation. Then a new search has to be started. */
  maxSteps: 60,
  /** Papers on the first page an answer brings. */
  firstPageSize: 25,
  /**
   * Names with a number and a minus, such as HER2-, in one search. Each takes the database about 0.3 s in a library of
   * 10,000 papers whose abstracts are full of them, and the statement of a signed-in user ends after 8 s (§11 of
   * docs/ask-paperlume-search.md). Forty searchable terms with eight such names took 6 s there.
   */
  maxMinusNames: 8,
});

// ── Requests ───────────────────────────────────────────────────────────────

/**
 * One accepted change. Each raises the revision by one, so the revision of a
 * conversation is the number of its steps.
 */
export type AskStep =
  /**
   * A proposal of an earlier answer, or a change the panel makes itself, such as taking out a topic or the years.
   * `without_unsupported` says that the user agreed to search without the parts that cannot be applied.
   */
  | { readonly kind: "edit"; readonly edit: SearchEdit; readonly without_unsupported: boolean }
  /** Values picked in PaperLume. They never reach a model. */
  | { readonly kind: "set_filter"; readonly limit: LocalLimit }
  | { readonly kind: "clear_filter"; readonly filter: LocalLimitKind }
  /** Undo: back to what the search was at an earlier revision. */
  | { readonly kind: "restore"; readonly revision: number };

/** Null is PaperLume's default model, and Automatic reasoning. A level needs a model of its own. */
export interface AskSelection {
  readonly model: string | null;
  readonly reasoning: string | null;
}

/** Which models the caller may use, and what the chosen one would be sent. Free. */
export interface AskOptionsRequest {
  readonly version: typeof ASK_VERSION;
  readonly action: "options";
  readonly selection: AskSelection;
}

/** A message in the user's words. The only request that can call a model, and at most once. */
export interface AskMessageRequest {
  readonly version: typeof ASK_VERSION;
  readonly action: "ask";
  /** A new random UUID for every message, and the same one when this request is sent again. */
  readonly request_id: string;
  readonly message: string;
  /** The revision the user was looking at. */
  readonly base_revision: number;
  readonly steps: readonly AskStep[];
  readonly selection: AskSelection;
  /** From the disclosure the user confirmed, or null. Without it nothing is sent to a model, and the answer brings the disclosure. */
  readonly confirmation: string | null;
}

/** The search as the steps leave it: another page, an undo, a picked filter, a proposal the user agreed to. Free. */
export interface AskRunRequest {
  readonly version: typeof ASK_VERSION;
  readonly action: "run";
  readonly base_revision: number;
  readonly steps: readonly AskStep[];
  readonly page: { readonly limit: number; readonly offset: number };
  /** Also return the ids of up to 500 papers found, to search within them (`selectionFrom`). */
  readonly with_ids: boolean;
}

export type AskRequest = AskOptionsRequest | AskMessageRequest | AskRunRequest;

// ── What leaves PaperLume ──────────────────────────────────────────────────

/** Raised with every change to what is sent, or to the words for it. A page that was built with another number has to be reloaded before its user can confirm. */
export const ASK_DISCLOSURE_VERSION = 2 as const;

/** Everything a model receives. */
export const ASK_SENT = Object.freeze(["instructions", "message", "current_search", "active_filter_kinds"] as const);
export type AskSent = (typeof ASK_SENT)[number];

/** What it never receives, unless the user types it. */
export const ASK_NOT_SENT = Object.freeze(["papers", "results", "notes", "filter_values", "presets", "earlier_messages", "account"] as const);
export type AskNotSent = (typeof ASK_NOT_SENT)[number];

/** The words for the entries above, for the panel to show. */
export const ASK_DISCLOSURE_TEXT: Readonly<Record<AskSent | AskNotSent, string>> = Object.freeze({
  instructions: "Instructions that explain how a search is written. They are the same for everyone and include the current year (UTC).",
  message: "The message you are sending, exactly as you typed it. If it names a person, a Project or anything private, that is sent too. Do not type personal, confidential or unpublished information.",
  current_search: "The search so far: its topics, years, study design, age, author and journal names, whether you want papers with or without a private note (never the note itself), and the parts that could not be applied.",
  active_filter_kinds: "Which kinds of PaperLume filters are on (for example Projects), but not which ones you picked.",
  papers: "Your papers, their titles, abstracts and other details.",
  results: "What a search found, and how many.",
  notes: "Your private notes.",
  filter_values: "The Projects, Tags, keywords, study-type groups and papers you picked as filters.",
  presets: "Your saved presets.",
  earlier_messages: "Your earlier messages. What they changed is part of the search so far.",
  account: "Your name, email address, account number and plan.",
});

export type AskProvider = "google" | "anthropic" | "openai";

/** Who receives what, for one choice of model and reasoning. The user confirms this before anything is sent. */
export interface AskDisclosure {
  readonly version: typeof ASK_DISCLOSURE_VERSION;
  readonly provider: AskProvider;
  readonly provider_name: string;
  readonly model: string;
  readonly model_name: string;
  /** `automatic` when PaperLume chose the level. */
  readonly reasoning: { readonly source: "automatic" | "manual"; readonly level: string };
  readonly sent: readonly AskSent[];
  readonly not_sent: readonly AskNotSent[];
}

export interface AskModelOption {
  readonly id: string;
  readonly name: string;
  readonly provider: AskProvider;
  readonly provider_name: string;
  /** What Automatic means for this model. */
  readonly automatic: string;
  /** Levels the user may pick. Empty when the model offers none. */
  readonly levels: readonly string[];
}

/** Why a choice of model and reasoning cannot be used. Nothing is chosen in its place. */
export type AskSelectionProblem =
  | "choice_not_allowed"
  | "model_unavailable"
  | "reasoning_unavailable"
  | "default_unavailable";

// ── Answers ────────────────────────────────────────────────────────────────

/** What became of the unit of the AI quota that this very request could use. */
export type AskCharge =
  /** This delivery used no unit and called no model. An earlier one of the same request may have: see `request_ended`, and `receive` in the browser. */
  | "none"
  | "counted"
  | "returned"
  /** The unit should have gone back, and that failed. */
  | "return_failed"
  /**
   * The database could not be asked what became of it. The same request, sent again with its `request_id` once the service is back, tells:
   * `request_in_progress` while it is not decided, which takes 3 minutes at most, and then `request_ended`. It is never paid for twice.
   */
  | "unknown";

/** The search as applied. The values of the PaperLume filters are not repeated: the browser has them. */
export type AppliedSearch = ModelContext;

/** A part of the search that a change took out, put in or altered. */
export interface ChangedPart {
  readonly kind: "concept" | OpenLimitKind | LocalLimitKind | "not_applied";
  /** For a concept or a criterion that is not applied. */
  readonly ref?: string;
  /** For a concept: whether papers must have one of the terms, or must not have any. Of a part that was altered, what it is now. */
  readonly role?: ConceptRole;
  /** For a concept: the terms concerned. */
  readonly terms?: readonly SearchTerm[];
}

/**
 * What a change does to the search. Beside a `proposal` it says what that would do, and has to be shown before the user can
 * agree: which terms papers would have to have, which ones they must not have, and everything that would leave the search.
 */
export interface SearchChange {
  readonly added: readonly ChangedPart[];
  readonly removed: readonly ChangedPart[];
  readonly altered: readonly ChangedPart[];
}

/** Something a reader could otherwise take the answer for. `papers` counts the papers concerned. */
export interface AnswerNote {
  readonly code:
    /** Found although their record has no age heading. That says nothing about the participants, and it is no proof that they were adults. */
    | "age_not_recorded"
    /** Left out because their record has no age heading. */
    | "age_not_recorded_left_out"
    /** Found although only a text or an assigned type mentions the study design. */
    | "design_not_confirmed"
    /** Left out, but a text or an assigned type mentions the study design. */
    | "design_not_confirmed_left_out"
    /** Left out because their record says nothing about the study design. */
    | "design_not_recorded_left_out"
    /** Left out because no year is recorded. */
    | "year_not_recorded_left_out"
    /** An exclusion takes out papers that mention a term, not papers about a subject. */
    | "exclusion_reads_words"
    /** The search does not apply everything that was asked for: see `not_applied`. */
    | "criteria_not_applied";
  readonly papers: number | null;
}

export interface AskResult {
  readonly search: AppliedSearch;
  readonly answer: FoundPapers;
  readonly notes: readonly AnswerNote[];
}

interface AnswerToMessage {
  readonly version: typeof ASK_VERSION;
  readonly request_id: string;
  /** The revision the message was written against. An answer to an older one must not replace a newer search. */
  readonly base_revision: number;
  readonly charge: AskCharge;
}

/** A change that is not applied yet, and what it would and would not do. */
interface Offer {
  readonly proposal: AskStep | null;
  /** What `proposal` would do. Null exactly when there is none. */
  readonly change: SearchChange | null;
  /**
   * Parts of the message that `proposal` does not do, in the user's words, such as "since 2020" or "case reports". `change` cannot show them.
   * They have to stand beside it, or the proposal looks like all that was asked for. Empty when nothing is known to be missing, which is
   * no promise that nothing is, and when there is no proposal.
   */
  readonly missing: readonly string[];
}

export interface AskAnswered extends AnswerToMessage, AskResult {
  readonly outcome: "answered";
  /** Append this. The new revision is `search.revision`. */
  readonly step: AskStep;
  readonly change: SearchChange;
  readonly warnings: readonly SearchWarning[];
}

/** The model asks before it changes anything. It will see neither its question nor this message again. */
export interface AskClarification extends AnswerToMessage, Offer {
  readonly outcome: "clarification";
  readonly questions: readonly SearchQuestion[];
  /** Parts of the wish that have no stored field, to be named together with the question. A `proposal` sets them aside. */
  readonly unsupported: readonly UnsupportedRequest[];
  /**
   * The rest of the wish. If a PaperLume filter is the answer, append this and then `set_filter`, and `run`. If the user answers in
   * words, `run` it first and then send the answer. Null when nothing else would change: then nothing of the message has been
   * applied, and the user's own words have to go again together with the answer.
   */
  readonly proposal: AskStep | null;
}

/** Part of the wish has no stored field. Nothing changed. */
export interface AskUnsupported extends AnswerToMessage, Offer {
  readonly outcome: "unsupported";
  readonly unsupported: readonly UnsupportedRequest[];
  /**
   * The rest of the wish. If the user agrees to search without the parts above, append this and `run`: they then stand in the
   * search as not applied, also when nothing else changes. Null when there would be nothing to search for.
   */
  readonly proposal: AskStep | null;
}

/**
 * A plus or a minus with a blank before it, or a hyphen in a list such as "ER- and HER2-positive": a sign of the name, or not?
 * Free, and nothing was sent.
 */
export interface AskSignUnclear extends AnswerToMessage {
  readonly outcome: "sign_unclear";
  readonly signs: readonly { readonly name: string; readonly sign: "+" | "-" }[];
  /** The message again, once for each reading. The user picks one, or writes a new one. */
  readonly readings: readonly { readonly meaning: "sign" | "punctuation"; readonly message: string }[];
}

/** A question about saving the search or about presets. Free: the browser answers it (`explainAsPreset`). */
export interface AskPresetQuestion extends AnswerToMessage {
  readonly outcome: "preset_question";
  readonly search: AppliedSearch;
}

/**
 * The change was not applied, and nothing was searched. With the first three reasons the proposal may not be what the user asked
 * for, or only a part of it, or even the opposite. Nobody can be sure from the words alone, so the user has to look at it and decide.
 */
export interface AskNotSearched extends AnswerToMessage, Offer {
  readonly outcome: "not_searched";
  readonly reason:
    /** The proposal lost or changed a sign the user typed, listed in `names`. */
    | "sign_changed"
    /**
     * It requires the terms in `names` although the message leaves them out, or the reverse, or the words of the message do not show
     * which of the two is meant. Without names: a limit has other years than the message, or goes the other way, as up to 2018 for "nothing
     * before 2018", or the proposal does only a part of what the message asks for (`missing`).
     */
    | "direction_unclear"
    /**
     * It does more than the message speaks of. It puts in, takes out, replaces or widens a part of the search, or it picks out a group, as
     * "ER+ breast cancer" does for "breast cancer". `names` has the terms concerned. Without names it is a limit or a criterion.
     */
    | "scope_unclear"
    /** The terms in `names` have a sign that can be read in two ways, such as "ER + breast cancer". They are not searched and not offered either: they have to be written again. */
    | "term_unclear"
    /** More than `ASK_LIMITS.maxMinusNames` names with a number and a minus, listed in `names`. The search would take too long. */
    | "too_many_minus_names"
    /** The terms or names in `names` cannot be searched as they are written. */
    | "cannot_be_searched"
    /** The search would have more parts or terms than it may have. */
    | "too_large"
    /** Nothing would be left to search for. */
    | "nothing_left"
    /** The conversation has as many changes as it may have. A new search has to be started. Free. */
    | "conversation_full"
    /** A picked Project, Tag or paper no longer exists. Its filter has to be changed: see `filters`. */
    | "filter_unavailable";
  readonly names: readonly string[];
  readonly filters: readonly LocalLimitKind[];
  /**
   * With the first three reasons, the change as the model proposed it, unless something else stands in its way as well. Show `change`
   * and `missing` first. A user who wants just that can have it: append it and `run`, which is free. Null for every other reason.
   */
  readonly proposal: AskStep | null;
}

export interface AskRan extends AskResult {
  readonly version: typeof ASK_VERSION;
  readonly outcome: "ran";
  readonly base_revision: number;
}

/** The same as {@link AskNotSearched}, for a search without a message. */
export interface AskNotRun {
  readonly version: typeof ASK_VERSION;
  readonly outcome: "not_run";
  readonly base_revision: number;
  readonly reason: "term_unclear" | "too_many_minus_names" | "cannot_be_searched" | "too_large" | "nothing_left" | "filter_unavailable";
  readonly names: readonly string[];
  readonly filters: readonly LocalLimitKind[];
}

export interface AskOptions {
  readonly version: typeof ASK_VERSION;
  readonly outcome: "options";
  /** Whether the account may choose a model and a level. Otherwise only the default is open to it, and `models` is empty. */
  readonly can_choose: boolean;
  readonly models: readonly AskModelOption[];
  /** For the selection asked about. Null when it cannot be used, and then `problem` says why. */
  readonly disclosure: AskDisclosure | null;
  /** Send it back with a message once the user has confirmed the disclosure. */
  readonly confirmation: string | null;
  readonly problem: AskSelectionProblem | null;
}

export type AskMessageOutcome = AskAnswered | AskClarification | AskUnsupported | AskSignUnclear | AskPresetQuestion | AskNotSearched;
export type AskOutcome = AskOptions | AskMessageOutcome | AskRan | AskNotRun;

export type AskErrorCode =
  | "method_not_allowed"
  | "too_large"
  /** 400. `issues` says where. */
  | "invalid_request"
  | "unauthenticated"
  /** 403. The account is not in the pilot, or no longer. */
  | "not_enabled"
  /** 409. `base_revision` is not where the steps lead. */
  | "stale_revision"
  /** 403, 409 or 503. `problem` says why. */
  | "selection_refused"
  /** 409. What would be sent, or to whom, is not what was confirmed. `disclosure` and `confirmation` are the current ones. */
  | "confirmation_needed"
  | "quota_exceeded"
  /** 409. This very request is being worked on. Its answer goes to the first caller. */
  | "request_in_progress"
  /** 409. This request has ended (`ended`, `ended_charge`). Its answer was not kept. A new attempt needs a new `request_id`. */
  | "request_ended"
  /** 409. The `request_id` was used for something else. */
  | "request_conflict"
  /** 409. The account has another message under way. */
  | "another_request_running"
  /** 503. The model gave no usable answer (`code`). */
  | "model_failed"
  /** 504. The proposal is sound, but the search did not end in time. */
  | "search_timed_out"
  /** 502. The proposal is sound, but the search failed. */
  | "search_failed"
  /** 503. Something that decides about access, quota or models could not be asked. */
  | "temporarily_unavailable"
  | "internal_error";

export interface AskFailure {
  readonly version: typeof ASK_VERSION;
  readonly error: AskErrorCode;
  readonly message: string;
  readonly charge: AskCharge;
  readonly request_id?: string;
  readonly base_revision?: number;
  readonly issues?: readonly SearchIssue[];
  readonly problem?: AskSelectionProblem;
  readonly disclosure?: AskDisclosure;
  readonly confirmation?: string;
  readonly details?: {
    readonly plan: string | null;
    readonly period_type: string | null;
    readonly used: number;
    readonly quota: number;
    readonly remaining: number;
    readonly reset_at: string | null;
  };
  /** With `request_ended`. `cancelled`: it was never sent to a model. `interrupted`: nothing was heard of it any more. */
  readonly ended?: "answered" | "unanswered" | "interrupted" | "cancelled";
  /** With `request_ended`: what became of the unit of that request. `charge` is about this one, which used none. */
  readonly ended_charge?: AskCharge;
  readonly retry_after_seconds?: number;
  readonly code?: string;
  /** After a failed search: append this and `run` to try the search again. No model is called. */
  readonly proposal?: AskStep;
  /** What `proposal` would do, always beside it. */
  readonly change?: SearchChange;
}

export type AskResponse = AskOutcome | AskFailure;

// ── Reading a request ──────────────────────────────────────────────────────

export type ReadAskRequest =
  | { readonly ok: true; readonly request: AskRequest }
  | { readonly ok: false; readonly issues: readonly SearchIssue[] };

const L = LIBRARY_SEARCH_LIMITS;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
/** Control characters other than line breaks and tabs, and halves of a surrogate pair. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const NOT_TYPED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cs}]/u;
const MODEL_ID = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i;
const LEVEL = /^[a-z][a-z_-]{0,31}$/;
const CONFIRMATION = /^[0-9a-f]{64}$/;

class Refused extends Error {
  readonly issue: SearchIssue;
  constructor(issue: SearchIssue) {
    super("refused");
    this.issue = issue;
  }
}

const refuse = (path: string, code: SearchIssueCode): never => {
  throw new Refused({ path, code });
};

/** An object with exactly these fields. */
function fieldsOf(value: unknown, path: string, names: readonly string[]): Record<string, unknown> {
  if (!isObject(value)) return refuse(path, "not_an_object");
  for (const name of names) if (!Object.prototype.hasOwnProperty.call(value, name)) refuse(`${path}.${name}`, "missing_field");
  for (const name of Object.keys(value)) if (!names.includes(name)) refuse(path, "unknown_field");
  return value;
}

function readStep(value: unknown, path: string): AskStep {
  if (!isObject(value)) return refuse(path, "not_an_object");
  switch (value.kind) {
    case "edit": {
      const step = fieldsOf(value, path, ["kind", "edit", "without_unsupported"]);
      if (!isObject(step.edit)) return refuse(`${path}.edit`, "not_an_object");
      if (typeof step.without_unsupported !== "boolean") return refuse(`${path}.without_unsupported`, "invalid_value");
      // What is inside is read when the step is applied: `replaySteps`.
      return { kind: "edit", edit: step.edit as unknown as SearchEdit, without_unsupported: step.without_unsupported };
    }
    case "set_filter": {
      const step = fieldsOf(value, path, ["kind", "limit"]);
      if (!isObject(step.limit)) return refuse(`${path}.limit`, "not_an_object");
      return { kind: "set_filter", limit: step.limit as unknown as LocalLimit };
    }
    case "clear_filter": {
      const step = fieldsOf(value, path, ["kind", "filter"]);
      const filter = LOCAL_LIMIT_KINDS.find((kind) => kind === step.filter);
      return filter ? { kind: "clear_filter", filter } : refuse(`${path}.filter`, "invalid_value");
    }
    case "restore": {
      const step = fieldsOf(value, path, ["kind", "revision"]);
      return isCount(step.revision, 0, ASK_LIMITS.maxSteps) ? { kind: "restore", revision: step.revision } : refuse(`${path}.revision`, "invalid_value");
    }
    default:
      return refuse(`${path}.kind`, "invalid_value");
  }
}

/** The step in an answer, read like one in a request. Null when it is none. */
export function readAskStep(value: unknown): AskStep | null {
  try {
    return readStep(value, "step");
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
}

function readSteps(value: unknown): readonly AskStep[] {
  if (!Array.isArray(value)) return refuse("request.steps", "not_a_list");
  if (value.length > ASK_LIMITS.maxSteps) return refuse("request.steps", "too_many");
  return value.map((step, index) => readStep(step, `request.steps[${index}]`));
}

function readSelection(value: unknown): AskSelection {
  const { model, reasoning } = fieldsOf(value, "request.selection", ["model", "reasoning"]);
  if (model !== null && !(typeof model === "string" && MODEL_ID.test(model))) return refuse("request.selection.model", "invalid_value");
  if (reasoning !== null && !(typeof reasoning === "string" && LEVEL.test(reasoning))) return refuse("request.selection.reasoning", "invalid_value");
  // PaperLume's default model comes with its own level (C41).
  if (model === null && reasoning !== null) return refuse("request.selection.reasoning", "conflicting_edit");
  return { model, reasoning };
}

function readRevision(value: unknown): number {
  return isCount(value, 0, ASK_LIMITS.maxSteps) ? value : refuse("request.base_revision", "invalid_value");
}

/** Read a request. Unknown fields and versions are refused, and an issue never repeats a value. */
export function readAskRequest(value: unknown): ReadAskRequest {
  try {
    if (!isObject(value)) return refuse("request", "not_an_object");
    if (value.version !== ASK_VERSION) return refuse("request.version", "unsupported_version");
    switch (value.action) {
      case "options": {
        const { selection } = fieldsOf(value, "request", ["version", "action", "selection"]);
        return { ok: true, request: { version: ASK_VERSION, action: "options", selection: readSelection(selection) } };
      }
      case "ask": {
        const fields = fieldsOf(value, "request", ["version", "action", "request_id", "message", "base_revision", "steps", "selection", "confirmation"]);
        if (!isUuid(fields.request_id)) return refuse("request.request_id", "invalid_value");
        const { confirmation } = fields;
        if (typeof fields.message !== "string" || NOT_TYPED.test(fields.message)) return refuse("request.message", "invalid_value");
        const message = fields.message.trim();
        if (!/[\p{L}\p{N}]/u.test(message)) return refuse("request.message", "too_few");
        if (Array.from(message).length > ASK_LIMITS.maxMessageLength) return refuse("request.message", "too_long");
        if (confirmation !== null && !(typeof confirmation === "string" && CONFIRMATION.test(confirmation))) return refuse("request.confirmation", "invalid_value");
        return {
          ok: true,
          request: {
            version: ASK_VERSION,
            action: "ask",
            request_id: fields.request_id.toLowerCase(),
            message,
            base_revision: readRevision(fields.base_revision),
            steps: readSteps(fields.steps),
            selection: readSelection(fields.selection),
            confirmation,
          },
        };
      }
      case "run": {
        const fields = fieldsOf(value, "request", ["version", "action", "base_revision", "steps", "page", "with_ids"]);
        const { limit, offset } = fieldsOf(fields.page, "request.page", ["limit", "offset"]);
        if (!isCount(limit, 1, L.maxPageSize)) return refuse("request.page.limit", "invalid_value");
        if (!isCount(offset, 0, L.maxPageOffset)) return refuse("request.page.offset", "invalid_value");
        if (typeof fields.with_ids !== "boolean") return refuse("request.with_ids", "invalid_value");
        return {
          ok: true,
          request: {
            version: ASK_VERSION,
            action: "run",
            base_revision: readRevision(fields.base_revision),
            steps: readSteps(fields.steps),
            page: { limit, offset },
            with_ids: fields.with_ids,
          },
        };
      }
      default:
        return refuse("request.action", "invalid_value");
    }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, issues: [error.issue] };
    throw error;
  }
}
