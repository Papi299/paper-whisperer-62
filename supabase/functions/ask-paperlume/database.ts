/**
 * ask-paperlume — every call to the database
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure: the shell passes in what it needs.
 *
 * Two clients, never mixed:
 *
 *  * the CALLER's, with the token of the request. Access, the catalog, every search, and
 *    the claim and the start of a paid message go through it, so the database decides
 *    what this account may do.
 *  * the server's, for one single function: `settle_assistant_request`. A browser that
 *    could end its own requests could take its units back (C47).
 *
 * Every call has a time bound, and what comes back from a failed one is a code. The
 * message of a database error can quote a value, so nobody gets to see it.
 */
import type { LibrarySearchRequest } from "../_shared/librarySearch/contract.ts";
import { selectEdgeSecretKey } from "../_shared/edgeSecretKey.ts";

/** For a search. Longer than the 8 seconds PostgreSQL gives a statement of a signed-in user, so its own answer comes first. */
export const DATABASE_TIMEOUT_MS = 10_000;
/**
 * For everything else: access, the catalog, the check of the filters, and the three steps
 * of a paid message. With the provider's 90 seconds at most, a whole message then takes at
 * most 145, and Supabase ends a request that has no answer after 150.
 */
export const LOOKUP_TIMEOUT_MS = 5_000;

export interface DatabaseQuery extends PromiseLike<{ data: unknown; error: unknown }> {
  abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: unknown }>;
}

interface CatalogQuery extends DatabaseQuery {
  order(column: string, options: { readonly ascending: boolean }): CatalogQuery;
  limit(count: number): CatalogQuery;
}

export interface CallerClient {
  readonly auth: { getUser(): Promise<{ data: { user: { id?: unknown } | null } | null; error: unknown }> };
  rpc(fn: "can_use_assistant_pilot" | "get_current_user_access"): DatabaseQuery;
  rpc(fn: "claim_assistant_request", args: { readonly p_request_id: string; readonly p_attempt_id: string; readonly p_fingerprint: string }): DatabaseQuery;
  rpc(fn: "start_assistant_request", args: { readonly p_request_id: string; readonly p_attempt_id: string }): DatabaseQuery;
  rpc(fn: "search_library_structured", args: { readonly p_request: LibrarySearchRequest }): DatabaseQuery;
  from(table: "ai_model_catalog"): { select(columns: string): CatalogQuery };
}

/** One function and nothing else. */
export interface SettlementClient {
  rpc(
    fn: "settle_assistant_request",
    args: { readonly p_user_id: string; readonly p_request_id: string; readonly p_attempt_id: string; readonly p_fingerprint: string; readonly p_outcome: "answered" | "unanswered" },
  ): DatabaseQuery;
}

export type DatabaseResult =
  | { readonly ok: true; readonly data: unknown }
  | {
      readonly ok: false;
      /** An SQLSTATE or a code of the Data API: the call was not carried out. Null when nobody knows that. */
      readonly code: string | null;
      /** PostgreSQL ended the statement (57014), or the time bound ended the call. */
      readonly timedOut: boolean;
    };

/** An SQLSTATE has a digit. A network error such as EPIPE has none. */
const CODE = /^(?:(?=.*[0-9])[0-9A-Z]{5}|PGRST[0-9A-Z]{3})$/;
/** The connection to PostgreSQL broke under the call. It may have been carried out before that. */
const CONNECTION_LOST = /^(?:08|57P|PGRST001$)/;

/**
 * Wait for one call, at most `ms`. Never throws. The client library repeats a failed GET
 * by itself, within that time; here only the catalog is read with one. A function is
 * called with a POST, and that is sent once.
 */
export async function callDatabase(query: DatabaseQuery, createTimeoutSignal: (ms: number) => AbortSignal, ms = DATABASE_TIMEOUT_MS): Promise<DatabaseResult> {
  let signal: AbortSignal | undefined;
  try {
    signal = createTimeoutSignal(ms);
    const { data, error } = await query.abortSignal(signal);
    if (!error) return { ok: true, data };
    const written = (error as { code?: unknown }).code;
    const code = typeof written === "string" && CODE.test(written) && !CONNECTION_LOST.test(written) ? written : null;
    return { ok: false, code, timedOut: code === "57014" || (code === null && signal.aborted) };
  } catch {
    return { ok: false, code: null, timedOut: signal?.aborted === true };
  }
}

/** The single row of a function that returns a table. */
export function firstRow(data: unknown): Record<string, unknown> | null {
  const row = Array.isArray(data) ? data[0] : data;
  return typeof row === "object" && row !== null && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
}

type Fetch = (resource: string | URL | Request, init?: RequestInit) => Promise<Response>;
export interface ClientOptions {
  readonly auth: { readonly persistSession: false; readonly autoRefreshToken: false; readonly detectSessionInUrl: false };
  readonly global: { readonly headers?: { readonly Authorization: string }; readonly fetch: Fetch };
}

/** Options for a client of this function: no session of its own, and no request without a time bound. */
export function clientOptions(ms: number, authorization?: string, fetchImpl: Fetch = (resource, init) => fetch(resource, init), createTimeoutSignal: (ms: number) => AbortSignal = (bound) => AbortSignal.timeout(bound)): ClientOptions {
  return {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(authorization === undefined ? {} : { headers: { Authorization: authorization } }),
      fetch: (resource, init) => fetchImpl(resource, { ...init, signal: init?.signal ?? createTimeoutSignal(ms) }),
    },
  };
}

type ReadEnv = (name: string) => string | undefined | null;
const serverKey = (readEnv: ReadEnv) => selectEdgeSecretKey(readEnv("SUPABASE_SECRET_KEYS"), readEnv("SUPABASE_SERVICE_ROLE_KEY"));

/** The server's client, or null without a server key. It carries nothing of the caller. */
export function createSettlementClient(readEnv: ReadEnv, createClient: (key: string, options: ClientOptions) => unknown): SettlementClient | null {
  const key = serverKey(readEnv);
  return key === null ? null : (createClient(key, clientOptions(LOOKUP_TIMEOUT_MS)) as SettlementClient);
}

/**
 * A keyed hash, or null without a server key. The key is derived from the one the
 * platform provides, so a row of `assistant_requests` cannot confirm a guess of what
 * somebody asked, not even to a reader of the database.
 */
export async function fingerprint(readEnv: ReadEnv, text: string): Promise<string | null> {
  const key = serverKey(readEnv);
  if (key === null) return null;
  const encoder = new TextEncoder();
  const sign = async (secret: BufferSource, value: string) =>
    crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), encoder.encode(value));
  const derived = await sign(encoder.encode(key), "ask-paperlume/request-fingerprint/v1");
  return hex(await sign(derived, text));
}

export const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
