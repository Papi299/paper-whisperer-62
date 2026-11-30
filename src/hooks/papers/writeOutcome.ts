/**
 * What a failed database write is known to have done
 * (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C).
 *
 * PostgREST runs every request in one transaction. When the statement itself
 * fails — a constraint, a permission, a cancelled statement, a raised
 * exception — the transaction rolls back and the answer carries the database's
 * SQLSTATE, or PostgREST's own code for a request it refused before running
 * anything. Those answers prove that nothing was stored: the write was
 * `"rejected"`.
 *
 * Any other failure may have come after the write committed, so its outcome is
 * `"uncertain"`:
 *   - no answer at all. postgrest-js reports a dropped connection, an abort or
 *     a timeout on the client with `code: ""` and `status: 0`;
 *   - an answer that is not PostgREST's: a gateway or proxy error;
 *   - a connection, resource or server failure, which can happen while the
 *     transaction commits, and PostgreSQL's own "statement completion unknown"
 *     (40003).
 *
 * The rule is deliberately narrow. Calling a rejected write "uncertain" costs
 * one refetch. Calling a committed write "rejected" would leave the client
 * believing a value the database no longer holds.
 */
export type WriteFailure = "rejected" | "uncertain";

/**
 * SQLSTATE classes raised by the statement itself, before anything could be
 * committed: data exception (22), integrity constraint violation (23), invalid
 * transaction state (25), invalid authorization (28), transaction rollback (40,
 * except 40003), syntax error or access rule violation (42, which includes
 * missing privileges), WITH CHECK OPTION violation (44), program limit exceeded
 * (54), object not in prerequisite state (55, which includes a lock not
 * available), and PL/pgSQL errors (P0).
 */
const STATEMENT_ERROR_CLASSES = new Set(["22", "23", "25", "28", "40", "42", "44", "54", "55", "P0"]);

export function classifyWriteFailure(error: { code?: unknown } | null | undefined): WriteFailure {
  const code = typeof error?.code === "string" ? error.code : "";
  // PostgREST's request (1xx), schema cache (2xx) and JWT (3xx) errors are
  // raised before the request reaches the database. Its connection errors
  // (0xx) are not on this list.
  if (/^PGRST[123]\d\d$/.test(code)) return "rejected";
  if (!/^[0-9A-Z]{5}$/.test(code)) return "uncertain";
  // query_canceled: a statement timeout or cancel request. The statement stopped and its transaction rolled back.
  if (code === "57014") return "rejected";
  // statement_completion_unknown: PostgreSQL itself cannot say.
  if (code === "40003") return "uncertain";
  return STATEMENT_ERROR_CLASSES.has(code.slice(0, 2)) ? "rejected" : "uncertain";
}
