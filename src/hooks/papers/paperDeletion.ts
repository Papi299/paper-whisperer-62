import type { Query, QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { queryKeys } from "@/lib/queryKeys";
import { isAttachmentCleanupSchemaMissing } from "@/lib/attachmentCleanupAvailability";
import { classifyWriteFailure } from "./writeOutcome";

/**
 * How a paper deletion request ended (PAPERLUME-PAPER-DELETION-RELIABILITY-001C).
 *
 * `delete_papers_with_attachment_cleanup` is all or nothing, and its answer is
 * one row, `(deleted_count, queued_count)`. Only that row, naming exactly the
 * papers asked for, proves the deletion committed:
 *
 *  - `committed`: the row came back and `deleted_count` equals the number of
 *    distinct ids sent.
 *  - `rejected`: the database or PostgREST refused the request
 *    (`classifyWriteFailure`), so this request deleted nothing. It does NOT
 *    prove the papers still exist: a paper another tab already deleted is
 *    refused with the same "do not exist" error.
 *  - `schema-missing`: a rejection that means the RPC predates this database,
 *    under the unchanged `isAttachmentCleanupSchemaMissing` gate.
 *  - `uncertain`: no answer (a dropped connection, an abort, a thrown error, a
 *    gateway error), or an answer that does not confirm the request. The
 *    deletion may or may not have committed; only a read can tell.
 */
export type DeletionRequestOutcome =
  | { kind: "committed"; deletedCount: number }
  | { kind: "rejected"; error: unknown }
  | { kind: "schema-missing"; error: unknown }
  | { kind: "uncertain"; reason: "no-answer" | "unconfirmed-answer" };

/** The distinct, lower-cased ids in a request, as the database counts them. */
export function distinctPaperIds(paperIds: readonly string[]): string[] {
  return [...new Set(paperIds.map((id) => id.toLowerCase()))];
}

/**
 * Send one deletion request and classify its answer. Never throws, and never
 * sends a second request: a retry after a lost answer would be refused as
 * "do not exist" if the first one committed, and that refusal reads as a
 * rejection.
 */
export async function requestPaperDeletion(paperIds: readonly string[]): Promise<DeletionRequestOutcome> {
  const expected = distinctPaperIds(paperIds).length;
  let response: { data: unknown; error: unknown };
  try {
    response = await supabase.rpc("delete_papers_with_attachment_cleanup", { p_paper_ids: [...paperIds] });
  } catch {
    return { kind: "uncertain", reason: "no-answer" };
  }

  const { data, error } = response;
  if (error) {
    if (classifyWriteFailure(error as { code?: unknown }) === "uncertain") {
      return { kind: "uncertain", reason: "no-answer" };
    }
    if (isAttachmentCleanupSchemaMissing(error)) return { kind: "schema-missing", error };
    return { kind: "rejected", error };
  }

  const row = Array.isArray(data) && data.length === 1 ? (data[0] as { deleted_count?: unknown } | null) : null;
  const deleted = row?.deleted_count;
  if (typeof deleted !== "number" || !Number.isInteger(deleted) || deleted !== expected) {
    // A malformed answer, or one that disagrees with the request (a concurrent
    // deletion of some of the same papers lowers `deleted_count`).
    return { kind: "uncertain", reason: "unconfirmed-answer" };
  }
  return { kind: "committed", deletedCount: deleted };
}

/** Ids per exact-ID read. Keeps the `in.(…)` filter well inside URL limits. */
export const STORED_ID_READ_BATCH = 100;

/** Which of the requested papers the database still holds, or `{ ok: false }` when that is unknown. */
export type StoredPaperIdsRead = { ok: true; present: ReadonlySet<string> } | { ok: false };

/**
 * Read which of `paperIds` the signed-in user still owns, directly from the
 * database and outside the query cache. Never throws.
 *
 * The session must still belong to `userId`, and its lookup must report no
 * error: a read made after sign-out returns no rows without an error, and
 * "no rows" must never be read as "deleted".
 *
 * Every row must name one of the papers that batch asked for. A row without a
 * string id, or with any other id, means the answer is not what was asked
 * for: the whole read is unknown. Skipping such a row would let a malformed
 * answer read as "not stored", which reports a paper as deleted.
 */
export async function readStoredPaperIds(userId: string, paperIds: readonly string[]): Promise<StoredPaperIdsRead> {
  const ids = distinctPaperIds(paperIds);
  const present = new Set<string>();
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || sessionData?.session?.user?.id !== userId) return { ok: false };

    for (let start = 0; start < ids.length; start += STORED_ID_READ_BATCH) {
      const batch = ids.slice(start, start + STORED_ID_READ_BATCH);
      const requested = new Set(batch);
      const { data, error } = await supabase.from("papers").select("id").eq("user_id", userId).in("id", batch);
      if (error || !Array.isArray(data)) return { ok: false };
      for (const row of data as unknown[]) {
        const id = (row as { id?: unknown } | null)?.id;
        if (typeof id !== "string" || !requested.has(id.toLowerCase())) return { ok: false };
        present.add(id.toLowerCase());
      }
    }
  } catch {
    return { ok: false };
  }
  return { ok: true, present };
}

/**
 * Whether every library query on screen was re-read from the server.
 *
 *  - `refreshed`: each query that was active when the refresh started got a
 *    fetched answer from a full read that began after it started, is idle,
 *    and is no longer invalidated. A cache write does not count: another
 *    operation may cancel the read and write the query itself, which reads
 *    nothing. Nor does loading another page of a list: it replaces the
 *    list's re-read but reads only the new page.
 *  - `failed`: at least one of them failed, or had its read cancelled with
 *    `cancelQueries` after a cache write landed during it (TanStack then
 *    keeps the cancellation as the query's error).
 *  - `incomplete`: none failed, but at least one did not finish (it is paused
 *    offline or still running, or its read was cancelled with nothing written
 *    during it, or replaced by loading another page), or nothing was on
 *    screen, or the caller's signal aborted before the refresh ended.
 *
 * `invalidateQueries` alone proves none of this: it resolves even when every
 * refetch fails, and at once for a paused one.
 */
export type LibraryRefresh = "refreshed" | "failed" | "incomplete";

/**
 * Note which of `queries` get a fetched answer of a full read, until `stop` is
 * called (calling it again does nothing). An answer to any other query is
 * neither noted nor kept.
 *
 * A write with setQueryData is a "success" too, but a manual one. A next or
 * previous page (fetchNextPage, which cancels a running refetch) is a fetched
 * answer too, but it keeps the pages already loaded as they were: its fetch
 * carries `fetchMore`, still in `fetchMeta` when it succeeds.
 */
export function watchFetchedAnswers(
  queryClient: QueryClient,
  queries: readonly Query[],
): { fetched: ReadonlySet<Query>; stop: () => void } {
  const watched = new Set(queries);
  const fetched = new Set<Query>();
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === "updated" &&
      watched.has(event.query) &&
      event.action.type === "success" &&
      !event.action.manual &&
      !event.query.state.fetchMeta?.fetchMore
    ) {
      fetched.add(event.query);
    }
  });
  let stopped = false;
  return {
    fetched,
    stop: () => {
      if (stopped) return;
      stopped = true;
      unsubscribe();
      watched.clear();
    },
  };
}

/**
 * Re-read every library query on screen, and report whether each one was
 * re-read (see `LibraryRefresh`).
 *
 * `signal` belongs to the caller. When it aborts, the watch on the cache ends
 * at once, though the refetches may still be running (they may never settle),
 * and the refresh is reported as `incomplete`: answers after that point are
 * not noted. Refetches already started run on and update their own queries as
 * usual. With a signal that has already aborted, nothing is read or watched.
 */
export async function refreshLibraryQueries(
  queryClient: QueryClient,
  userId: string,
  signal?: AbortSignal,
): Promise<LibraryRefresh> {
  if (signal?.aborted) return "incomplete";
  const prefix = queryKeys.papers.all(userId);
  const active = queryClient.getQueryCache().findAll({ queryKey: prefix, type: "active" });
  // The refetch below restarts a read already running only if its query
  // holds data; a first read is joined, and it may have begun before the
  // deletion committed. Cancel those first, so every read counted below
  // begins after this point.
  for (const query of active) {
    if (query.state.data === undefined && query.state.fetchStatus !== "idle") {
      void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
    }
  }
  const errorsBefore = new Map(active.map((query) => [query, query.state.errorUpdateCount]));

  // Note each fetched answer of those queries while the refresh runs, until
  // it ends or the caller's signal aborts, whichever comes first.
  const watch = watchFetchedAnswers(queryClient, active);
  signal?.addEventListener("abort", watch.stop, { once: true });
  try {
    await queryClient.invalidateQueries({ queryKey: prefix });
  } catch {
    return "failed";
  } finally {
    watch.stop();
    signal?.removeEventListener("abort", watch.stop);
  }
  // The watch ended early, so answers after that point went unnoted.
  if (signal?.aborted) return "incomplete";
  if (errorsBefore.size === 0) return "incomplete";

  let failed = false;
  let incomplete = false;
  for (const [query, errors] of errorsBefore) {
    const state = query.state;
    if (state.errorUpdateCount > errors) {
      failed = true;
    } else if (!watch.fetched.has(query) || state.status !== "success" || state.fetchStatus !== "idle" || state.isInvalidated) {
      incomplete = true;
    }
  }
  if (failed) return "failed";
  return incomplete ? "incomplete" : "refreshed";
}

/** How long reconciliation may take before it is reported as incomplete. */
export const DELETION_RECONCILIATION_TIMEOUT_MS = 15_000;

/**
 * What the database was observed to hold after an uncertain deletion.
 *
 *  - `refreshed`: both the exact-ID read and the library refresh succeeded.
 *    `present` lists the requested papers that still exist.
 *  - `unrefreshed`: the exact-ID read succeeded, but the library on screen was
 *    not re-read.
 *  - `unknown`: the exact-ID read failed (a malformed answer included) or did
 *    not finish in time.
 */
export type DeletionReconciliation =
  | { status: "refreshed"; present: ReadonlySet<string> }
  | { status: "unrefreshed"; present: ReadonlySet<string> }
  | { status: "unknown" };

const TIMED_OUT = Symbol("timed out");

/**
 * Reconcile an uncertain deletion through reads only, in bounded time. Never
 * throws and never writes.
 *
 * It may stop waiting for the library refresh (at the deadline, or when the
 * exact-ID read fails first), and that refresh may never settle. So it owns
 * the refresh's watch on the cache, and ends it however it returns.
 */
export async function reconcilePaperDeletion(
  queryClient: QueryClient,
  userId: string,
  paperIds: readonly string[],
  timeoutMs: number = DELETION_RECONCILIATION_TIMEOUT_MS,
): Promise<DeletionReconciliation> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  const ended = new AbortController();
  try {
    // Both reads start now and share one deadline.
    const reading = readStoredPaperIds(userId, paperIds);
    const refreshing = refreshLibraryQueries(queryClient, userId, ended.signal);
    const read = await Promise.race([reading, deadline]);
    if (read === TIMED_OUT || !read.ok) return { status: "unknown" };
    const refresh = await Promise.race([refreshing, deadline]);
    return refresh === "refreshed"
      ? { status: "refreshed", present: read.present }
      : { status: "unrefreshed", present: read.present };
  } catch {
    return { status: "unknown" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    ended.abort();
  }
}
