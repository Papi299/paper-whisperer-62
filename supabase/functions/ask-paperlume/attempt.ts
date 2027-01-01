/**
 * ask-paperlume — one attempt to have a message answered
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C1). Pure: the shell passes in both clients.
 *
 * Every run of the function is an attempt with an id of its own, which no browser gets to
 * see. In the database it takes three steps, each in one transaction
 * (`20261231193500_add_assistant_requests.sql`):
 *
 *  1. `reserve` takes the request for 30 seconds, for nothing.
 *  2. `start` uses one unit of the AI quota. It is the permission to call the model, and
 *     a request gets it once.
 *  3. `end` says whether the user got an answer. If not, the unit goes back.
 *
 * An answer of the database can get lost, and a call can arrive after this attempt has
 * given up on it. So nothing is assumed that was not heard:
 *
 *  * Without an answer to `reserve` or `start` nothing is sent to a model. The attempt ends
 *    itself, and the database then refuses what is still on its way.
 *  * The request of another attempt is not for this one to end. It only learns how that
 *    one stands.
 *  * If the database cannot be heard at all, a unit that may be used is `unknown`. The same
 *    request, sent again later, tells how it ended, and is never paid for twice.
 */
import type { AskCharge, AskErrorCode, AskFailure } from "../_shared/askPaperLume/contract.ts";
import { callDatabase, firstRow, LOOKUP_TIMEOUT_MS, type CallerClient, type DatabaseQuery, type SettlementClient } from "./database.ts";

/** Why an attempt cannot go on, and what the browser is told beside it. */
export type Stopped = { readonly error: AskErrorCode } & Partial<Pick<AskFailure, "charge" | "code" | "details" | "ended" | "ended_charge" | "retry_after_seconds">>;

export interface Attempt {
  /** Take the request. Null when this attempt has it. */
  reserve(): Promise<Stopped | null>;
  /** Use one unit. Null is the permission to call the model. */
  start(): Promise<Stopped | null>;
  /** End it, whatever its state, and learn what became of the unit. Repeating it changes nothing. */
  end(outcome: "answered" | "unanswered"): Promise<AskCharge>;
}

export interface AttemptDeps {
  /** The caller's own token: the database decides what the account may do. */
  readonly client: CallerClient;
  /** The server's client. A browser that could end its requests could take its units back (C47). */
  readonly settlement: SettlementClient;
  readonly userId: string;
  readonly requestId: string;
  readonly fingerprint: string;
  readonly timeout: (ms: number) => AbortSignal;
  readonly log: (line: string) => void;
}

type Row = Readonly<Record<string, unknown>>;

/** What became of the unit of a request that has ended. */
const chargeOf = ({ outcome, unit_returned }: Row): AskCharge =>
  outcome === "cancelled" ? "none" : outcome !== "unanswered" ? "counted" : unit_returned === true ? "returned" : "return_failed";

/** What is said about a request that this attempt does not have. Null when the row says nothing of the kind. */
function heldByAnother(row: Row | null): Stopped | null {
  const wait = typeof row?.retry_after_seconds === "number" ? { retry_after_seconds: row.retry_after_seconds } : {};
  switch (row?.outcome) {
    case "in_progress":
      return { error: "request_in_progress", ...wait };
    case "busy":
      return { error: "another_request_running", ...wait };
    case "conflict":
      return { error: "request_conflict" };
    case "answered":
    case "unanswered":
    case "interrupted":
    case "cancelled":
      return { error: "request_ended", ended: row.outcome, ended_charge: chargeOf(row) };
    default:
      return null;
  }
}

function quotaDenied({ reason, plan, period_type, used, quota, remaining, reset_at }: Row): Stopped {
  const number = (value: unknown) => (typeof value === "number" ? value : 0);
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    error: "quota_exceeded",
    code: text(reason) ?? "quota_exceeded",
    details: { plan: text(plan), period_type: text(period_type), used: number(used), quota: number(quota), remaining: number(remaining), reset_at: text(reset_at) },
  };
}

export function createAttempt({ client, settlement, userId, requestId, fingerprint, timeout, log }: AttemptDeps): Attempt {
  const attemptId = crypto.randomUUID();
  const call = (query: DatabaseQuery) => callDatabase(query, timeout, LOOKUP_TIMEOUT_MS);
  /** Whether this attempt used a unit. `maybe` while `start` was sent and not heard of. */
  let used: "no" | "maybe" | "yes" = "no";

  /** Tell the database, twice if need be. Instead of its answer: whether it refused, or may have done it unheard. */
  async function settle(outcome: "answered" | "unanswered"): Promise<Row | "refused" | "unheard"> {
    let unheard = false;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const settled = await call(
        settlement.rpc("settle_assistant_request", { p_user_id: userId, p_request_id: requestId, p_attempt_id: attemptId, p_fingerprint: fingerprint, p_outcome: outcome }),
      );
      const row = settled.ok ? firstRow(settled.data) : null;
      if (typeof row?.outcome === "string") return row;
      unheard ||= settled.ok || settled.code === null;
    }
    log(`settle_failed outcome=${outcome} because=${unheard ? "unheard" : "refused"}`);
    return unheard ? "unheard" : "refused";
  }

  async function end(outcome: "answered" | "unanswered"): Promise<AskCharge> {
    const settled = await settle(outcome);
    if (typeof settled !== "string") return settled.owned === true ? chargeOf(settled) : used === "yes" ? "unknown" : "none";
    // What was never started was never charged, and only an answer that is withheld gives a unit back.
    if (used === "no") return "none";
    if (outcome === "answered") return "counted";
    return settled === "refused" && used === "yes" ? "return_failed" : "unknown";
  }

  return {
    async reserve() {
      const claimed = await call(client.rpc("claim_assistant_request", { p_request_id: requestId, p_attempt_id: attemptId, p_fingerprint: fingerprint }));
      const row = claimed.ok ? firstRow(claimed.data) : null;
      if (row?.outcome === "claimed") return null;
      const another = heldByAnother(row);
      if (another) return another;
      if (!claimed.ok && claimed.code !== null) return { error: claimed.code === "42501" ? "not_enabled" : "temporarily_unavailable" };
      // Nobody heard whether the claim was carried out, or whether it still will be. After this it cannot be.
      const settled = await settle("unanswered");
      return (typeof settled !== "string" && settled.owned !== true && heldByAnother(settled)) || { error: "temporarily_unavailable" };
    },

    async start() {
      used = "maybe";
      const started = await call(client.rpc("start_assistant_request", { p_request_id: requestId, p_attempt_id: attemptId }));
      const row = started.ok ? firstRow(started.data) : null;
      if (row?.outcome === "started") {
        used = "yes";
        return null;
      }
      // The reservation is gone with the refusal of the quota.
      if (row?.outcome === "quota_denied") return quotaDenied(row);
      const refused = !started.ok && started.code !== null;
      if (refused) used = "no";
      return { error: refused && started.code === "42501" ? "not_enabled" : "temporarily_unavailable", charge: await end("unanswered") };
    },

    end,
  };
}
