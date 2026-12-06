import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { InfiniteQueryObserver, QueryClient, QueryObserver, onlineManager, type InfiniteData } from "@tanstack/react-query";

/**
 * PAPERLUME-PAPER-DELETION-RELIABILITY-001C — the deletion helpers on their own.
 *
 *  - `requestPaperDeletion`: only the RPC's own one-row answer, naming every
 *    requested paper, counts as a confirmed deletion. A refusal is a rejection;
 *    anything else (no answer, a thrown request, a gateway error, a malformed or
 *    contradictory answer) is uncertain.
 *  - `readStoredPaperIds`: an exact-ID read, outside the cache, that fails
 *    closed — a failed, foreign-session or malformed read is "unknown", never
 *    "no rows".
 *  - `refreshLibraryQueries`: tells a refetch that ran and succeeded apart from
 *    one that was merely scheduled, failed, or never finished. Its tests use a
 *    real QueryClient with real observers, because a spy on
 *    `invalidateQueries` proves only that an invalidation was requested.
 *  - `reconcilePaperDeletion`: both reads, under one deadline.
 */

const { mockRpc, mockFrom, mockGetSession, reads } = vi.hoisted(() => {
  const reads = {
    calls: [] as { eq: [string, unknown][]; in: [string, unknown][] }[],
    result: null as null | ((ids: string[]) => { data: unknown; error: unknown }),
    throwError: null as Error | null,
    hang: false,
  };
  const mockFrom = vi.fn((table: string) => {
    if (table !== "papers") throw new Error(`unexpected table: ${table}`);
    const call = { eq: [] as [string, unknown][], in: [] as [string, unknown][] };
    reads.calls.push(call);
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        call.eq.push([column, value]);
        return chain;
      },
      in: async (column: string, values: string[]) => {
        call.in.push([column, values]);
        if (reads.hang) return new Promise(() => {});
        if (reads.throwError) throw reads.throwError;
        return reads.result ? reads.result(values) : { data: values.map((id) => ({ id })), error: null };
      },
    };
    return chain;
  });
  return {
    mockRpc: vi.fn(),
    mockFrom,
    mockGetSession: vi.fn(),
    reads,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: mockRpc, from: mockFrom, auth: { getSession: mockGetSession } },
}));

import {
  distinctPaperIds,
  readStoredPaperIds,
  reconcilePaperDeletion,
  refreshLibraryQueries,
  requestPaperDeletion,
  STORED_ID_READ_BATCH,
  watchFetchedAnswers,
} from "../paperDeletion";
import {
  noteAttachmentCleanupObjectPresent,
  resetAttachmentCleanupAvailabilityForTests,
} from "@/lib/attachmentCleanupAvailability";
import { queryKeys } from "@/lib/queryKeys";

const USER = "11111111-1111-1111-1111-111111111111";
const A = "aaaaaaaa-0000-0000-0000-000000000001";
const B = "bbbbbbbb-0000-0000-0000-000000000002";

function signedInAs(userId: string | null) {
  mockGetSession.mockResolvedValue({ data: { session: userId ? { user: { id: userId } } : null }, error: null });
}

/**
 * Count the QueryCache subscriptions opened from now on, and how many are
 * still open. Each unsubscribe is counted once, however often it is called.
 */
function watchCacheSubscriptions(client: QueryClient) {
  const cache = client.getQueryCache();
  const subscribe = cache.subscribe.bind(cache);
  let opened = 0;
  let closed = 0;
  vi.spyOn(cache, "subscribe").mockImplementation((listener) => {
    opened += 1;
    const unsubscribe = subscribe(listener);
    let done = false;
    return () => {
      if (!done) closed += 1;
      done = true;
      unsubscribe();
    };
  });
  return { opened: () => opened, open: () => opened - closed };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAttachmentCleanupAvailabilityForTests();
  reads.calls = [];
  reads.result = null;
  reads.throwError = null;
  reads.hang = false;
  signedInAs(USER);
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("requestPaperDeletion", () => {
  it("is confirmed only by one row whose deleted_count names every distinct id", async () => {
    mockRpc.mockResolvedValue({ data: [{ deleted_count: 2, queued_count: 1 }], error: null, status: 200 });

    await expect(requestPaperDeletion([A, B])).resolves.toEqual({ kind: "committed", deletedCount: 2 });
    // One request, carrying the ids exactly as given.
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("delete_papers_with_attachment_cleanup", { p_paper_ids: [A, B] });
  });

  it("counts ids the way the database does: distinct, case-insensitively", async () => {
    mockRpc.mockResolvedValue({ data: [{ deleted_count: 1, queued_count: 0 }], error: null });

    await expect(requestPaperDeletion([A, A.toUpperCase()])).resolves.toEqual({ kind: "committed", deletedCount: 1 });
    expect(distinctPaperIds([A, A.toUpperCase(), B])).toEqual([A, B]);
  });

  it.each([
    ["no rows", []],
    ["two rows", [{ deleted_count: 1, queued_count: 0 }, { deleted_count: 1, queued_count: 0 }]],
    ["null data", null],
    ["an object instead of rows", { deleted_count: 2, queued_count: 0 }],
    ["a lower deleted_count (a concurrent deletion)", [{ deleted_count: 1, queued_count: 0 }]],
    ["a higher deleted_count", [{ deleted_count: 3, queued_count: 0 }]],
    ["a string deleted_count", [{ deleted_count: "2", queued_count: 0 }]],
    ["a fractional deleted_count", [{ deleted_count: 1.5, queued_count: 0 }]],
  ])("treats an answer with %s as unconfirmed, not as success", async (_label, data) => {
    mockRpc.mockResolvedValue({ data, error: null });

    await expect(requestPaperDeletion([A, B])).resolves.toEqual({ kind: "uncertain", reason: "unconfirmed-answer" });
  });

  it.each([
    ["no answer (postgrest-js: empty code, status 0)", { code: "", message: "TypeError: Failed to fetch" }],
    ["an abort", { code: "20", message: "AbortError: The operation was aborted." }],
    ["a gateway error", { code: "PGRST002", message: "Could not query the database for the schema cache" }],
    ["an error without a code", { message: "Bad Gateway" }],
    ["statement completion unknown", { code: "40003", message: "statement completion unknown" }],
    ["a connection failure", { code: "08006", message: "connection failure" }],
  ])("treats %s as uncertain", async (_label, error) => {
    mockRpc.mockResolvedValue({ data: null, error, status: 0 });

    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "uncertain", reason: "no-answer" });
  });

  it("treats a thrown request as uncertain, and never throws itself", async () => {
    mockRpc.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "uncertain", reason: "no-answer" });
  });

  it.each([
    ["a raised exception (unknown or foreign id)", { code: "P0001", message: "One or more papers do not exist or do not belong to the caller" }],
    ["a study record (23503)", { code: "23503", message: 'violates foreign key constraint "evidence_study_reports_paper_fkey"' }],
    ["a missing privilege", { code: "42501", message: "permission denied" }],
    ["a PostgREST request error", { code: "PGRST116", message: "JSON object requested" }],
  ])("treats %s as rejected, keeping the error for the caller", async (_label, error) => {
    mockRpc.mockResolvedValue({ data: null, error });

    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "rejected", error });
  });

  it("reports the missing-schema case only under the unchanged gate", async () => {
    const missing = {
      code: "PGRST202",
      message: "Could not find the function public.delete_papers_with_attachment_cleanup(p_paper_ids) in the schema cache",
    };
    mockRpc.mockResolvedValue({ data: null, error: missing });
    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "schema-missing", error: missing });

    // Once a cleanup object has answered in this session, the same error is a
    // broken install, not an old one: it must not downgrade to the legacy path.
    noteAttachmentCleanupObjectPresent("delete_papers_with_attachment_cleanup");
    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "rejected", error: missing });
  });

  it("never reads an uncertain answer as the missing schema, whatever its text says", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "", message: "Could not find the function public.delete_papers_with_attachment_cleanup" },
    });

    await expect(requestPaperDeletion([A])).resolves.toEqual({ kind: "uncertain", reason: "no-answer" });
  });
});

describe("readStoredPaperIds", () => {
  it("reads exactly the requested ids, scoped to the user, lower-cased", async () => {
    reads.result = () => ({ data: [{ id: A.toUpperCase() }], error: null });

    const result = await readStoredPaperIds(USER, [A, B]);

    expect(result).toEqual({ ok: true, present: new Set([A]) });
    expect(reads.calls).toEqual([{ eq: [["user_id", USER]], in: [["id", [A, B]]] }]);
  });

  it("reads in batches", async () => {
    const ids = Array.from({ length: STORED_ID_READ_BATCH * 2 + 5 }, (_, i) => `${String(i).padStart(8, "0")}-0000-0000-0000-000000000000`);

    const result = await readStoredPaperIds(USER, ids);

    expect(result.ok).toBe(true);
    expect(reads.calls.map((c) => (c.in[0][1] as string[]).length)).toEqual([STORED_ID_READ_BATCH, STORED_ID_READ_BATCH, 5]);
  });

  it.each([
    ["an error", () => ({ data: null, error: { code: "", message: "TypeError: Failed to fetch" } })],
    ["no array", () => ({ data: null, error: null })],
    ["an expired session (an auth error)", () => ({ data: null, error: { code: "PGRST303", message: "JWT expired" } })],
    ["an auth error alongside an empty answer", () => ({ data: [], error: { code: "42501", message: "permission denied" } })],
  ])("fails closed on %s — never 'no rows'", async (_label, result) => {
    reads.result = result;

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
  });

  it("takes a genuine empty answer as 'none of them is stored'", async () => {
    reads.result = () => ({ data: [], error: null });

    await expect(readStoredPaperIds(USER, [A, B])).resolves.toEqual({ ok: true, present: new Set() });
  });

  it("takes a row naming a requested paper as that paper stored", async () => {
    reads.result = () => ({ data: [{ id: B }], error: null });

    await expect(readStoredPaperIds(USER, [A, B])).resolves.toEqual({ ok: true, present: new Set([B]) });
  });

  it("matches ids case-insensitively, whichever side is upper-case", async () => {
    reads.result = () => ({ data: [{ id: A }], error: null });

    await expect(readStoredPaperIds(USER, [A.toUpperCase()])).resolves.toEqual({ ok: true, present: new Set([A]) });
    // The read asks for the lower-cased id.
    expect(reads.calls[0].in).toEqual([["id", [A]]]);
  });

  // A row that names no requested paper is not an answer to this read.
  // Skipping it would turn a malformed answer into "not stored", which the
  // deletion reports as "no longer in your library".
  it.each([
    ["a row with no id", [{}]],
    ["a null row", [null]],
    ["a row whose id is a number", [{ id: 123 }]],
    ["a row whose id is null", [{ id: null }]],
    ["a bare string instead of a row", [A]],
    ["a row naming a paper that was not requested", [{ id: B }]],
    ["a valid row beside a row with no id", [{ id: A }, {}]],
    ["a valid row beside a row naming another paper", [{ id: A }, { id: B }]],
  ])("fails closed on %s — never 'not stored'", async (_label, data) => {
    reads.result = () => ({ data, error: null });

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
  });

  it("fails closed when a later batch is malformed, even if an earlier one answered", async () => {
    const ids = Array.from({ length: STORED_ID_READ_BATCH + 1 }, (_, i) => `${String(i).padStart(8, "0")}-0000-0000-0000-000000000000`);
    let call = 0;
    reads.result = (values) => (call++ === 0 ? { data: values.map((id) => ({ id })), error: null } : { data: [{}], error: null });

    await expect(readStoredPaperIds(USER, ids)).resolves.toEqual({ ok: false });
    expect(reads.calls).toHaveLength(2);
  });

  it("fails closed when a row names a paper from another batch", async () => {
    const ids = Array.from({ length: STORED_ID_READ_BATCH + 1 }, (_, i) => `${String(i).padStart(8, "0")}-0000-0000-0000-000000000000`);
    let call = 0;
    // The second batch asks for the last id only; its answer names the first.
    reads.result = (values) => (call++ === 0 ? { data: [], error: null } : { data: [{ id: ids[0] }], error: null });

    await expect(readStoredPaperIds(USER, ids)).resolves.toEqual({ ok: false });
  });

  it("fails closed when the read throws", async () => {
    reads.throwError = new TypeError("Failed to fetch");

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
  });

  it("fails closed when a later batch fails, even if an earlier one answered", async () => {
    const ids = Array.from({ length: STORED_ID_READ_BATCH + 1 }, (_, i) => `${String(i).padStart(8, "0")}-0000-0000-0000-000000000000`);
    let call = 0;
    reads.result = (values) => (call++ === 0 ? { data: values.map((id) => ({ id })), error: null } : { data: null, error: { message: "x" } });

    await expect(readStoredPaperIds(USER, ids)).resolves.toEqual({ ok: false });
  });

  it.each([
    ["signed out", null],
    ["another user", "22222222-2222-2222-2222-222222222222"],
  ])("does not read at all when the session is %s", async (_label, sessionUser) => {
    signedInAs(sessionUser);

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
    // Without a session, RLS answers "no rows" — which would read as "deleted".
    expect(reads.calls).toEqual([]);
  });

  it("does not read at all when the session lookup reports an error, whatever session it returns", async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: USER } } }, error: { message: "session refresh failed" } });

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
    expect(reads.calls).toEqual([]);
  });
});

describe("refreshLibraryQueries — a refetch that ran and succeeded, and nothing less", () => {
  let client: QueryClient;
  const unsubscribes: (() => void)[] = [];

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  });

  afterEach(() => {
    unsubscribes.splice(0).forEach((u) => u());
    client.clear();
  });

  /** An observed query (what a mounted component holds), already loaded once. */
  async function observe(key: readonly unknown[], queryFn: () => Promise<unknown>) {
    const observer = new QueryObserver(client, { queryKey: key, queryFn });
    unsubscribes.push(observer.subscribe(() => {}));
    await vi.waitFor(() => expect(client.getQueryState(key)?.status).toBe("success"));
  }

  it("is 'refreshed' when every active library query re-read successfully", async () => {
    let total = 5;
    await observe(queryKeys.papers.count(USER), async () => total);
    total = 4;

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("refreshed");
    expect(client.getQueryData(queryKeys.papers.count(USER))).toBe(4);
  });

  it("is 'failed' when a refetch fails — even though invalidateQueries itself resolves", async () => {
    let fail = false;
    await observe(queryKeys.papers.count(USER), async () => {
      if (fail) throw new Error("count failed");
      return 5;
    });
    fail = true;

    // The trap this helper exists for: TanStack resolves the invalidation
    // promise after a failed refetch and keeps the old data.
    await expect(client.invalidateQueries({ queryKey: queryKeys.papers.all(USER) })).resolves.toBeUndefined();
    expect(client.getQueryData(queryKeys.papers.count(USER))).toBe(5);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("failed");
  });

  it("is 'failed' when one of several active queries fails", async () => {
    let fail = false;
    await observe(queryKeys.papers.count(USER), async () => 5);
    await observe(queryKeys.papers.filteredIds(USER, { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" }), async () => {
      if (fail) throw new Error("ids failed");
      return [A];
    });
    fail = true;

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("failed");
  });

  it("is 'incomplete' when nothing on screen was re-read (only an invalidation was scheduled)", async () => {
    // Cached but unobserved: invalidation marks it and fetches nothing.
    client.setQueryData(queryKeys.papers.count(USER), 5);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("incomplete");
    expect(client.getQueryState(queryKeys.papers.count(USER))?.isInvalidated).toBe(true);
  });

  it("is 'incomplete' while offline: the refetch pauses and invalidateQueries resolves at once", async () => {
    await observe(queryKeys.papers.count(USER), async () => 5);
    onlineManager.setOnline(false);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("incomplete");
    expect(client.getQueryState(queryKeys.papers.count(USER))?.fetchStatus).toBe("paused");
  });

  it("restarts a query still on its first read, so a read that began earlier cannot count as the re-read", async () => {
    const key = queryKeys.papers.count(USER);
    let total = 5;
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    // Each read answers, once released, with the total stored when it began.
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => {
        reads += 1;
        const atStart = total;
        return held.then(() => atStart);
      },
    });
    unsubscribes.push(observer.subscribe(() => {}));
    expect({ data: client.getQueryData(key), fetchStatus: client.getQueryState(key)?.fetchStatus, reads }).toEqual({
      data: undefined,
      fetchStatus: "fetching",
      reads: 1,
    });
    // The database changes after that first read began.
    total = 4;

    const refreshing = refreshLibraryQueries(client, USER);
    release();
    await expect(refreshing).resolves.toBe("refreshed");
    expect(client.getQueryData(key)).toBe(4);
    expect(reads).toBe(2);
  });

  it("does not count a write as a re-read: another operation may cancel the read and write the query itself", async () => {
    const idsKey = queryKeys.papers.filteredIds(USER, { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" });
    const countKey = queryKeys.papers.count(USER);
    let releaseReads!: () => void;
    let held = Promise.resolve();
    await observe(idsKey, () => held.then(() => [A, "P2"]));
    await observe(countKey, () => held.then(() => 2));
    // From here on, every read waits until released.
    held = new Promise<void>((resolve) => (releaseReads = resolve));

    const refreshing = refreshLibraryQueries(client, USER);
    expect(client.getQueryState(idsKey)?.fetchStatus).toBe("fetching");
    // Another operation cancels the query's read and writes the query itself,
    // as a second deletion's optimistic removal or a tag rename does to the
    // list on screen (it cancels the list's reads, then writes the list, with
    // no re-read): the query ends idle, fresh and with new data, yet nothing
    // read it. A select-all set stands in for that query here.
    await client.cancelQueries({ queryKey: idsKey, exact: true });
    client.setQueryData(idsKey, ["P2"]);
    releaseReads();

    await expect(refreshing).resolves.toBe("incomplete");
    expect(client.getQueryState(idsKey)).toMatchObject({ status: "success", fetchStatus: "idle", isInvalidated: false });
    expect(client.getQueryData(idsKey)).toEqual(["P2"]);
    expect(client.getQueryData(countKey)).toBe(2);
  });

  it("does not count another page as a re-read: loading it cancels the list's re-read, and the page shown keeps its old rows", async () => {
    const listKey = queryKeys.papers.list(
      USER,
      { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" },
      { sortColumn: "title", sortAscending: true },
    );
    const countKey = queryKeys.papers.count(USER);
    type Page = { ids: string[]; next: number | null };
    let listHeld = Promise.resolve();
    let countHeld = Promise.resolve();
    const pageReads: unknown[] = [];
    let firstPage = [A, "P2"];
    const list = new InfiniteQueryObserver<Page, Error, InfiniteData<Page>, readonly unknown[], number>(client, {
      queryKey: listKey,
      queryFn: ({ pageParam }) => {
        pageReads.push(pageParam);
        const page: Page = pageParam === 0 ? { ids: firstPage, next: 1 } : { ids: ["P9"], next: null };
        return listHeld.then(() => page);
      },
      initialPageParam: 0,
      getNextPageParam: (last) => last.next ?? undefined,
    });
    unsubscribes.push(list.subscribe(() => {}));
    await vi.waitFor(() => expect(client.getQueryState(listKey)?.status).toBe("success"));
    await observe(countKey, () => countHeld.then(() => 2));
    // From here on, every read waits until released.
    let releaseList!: () => void;
    let releaseCount!: () => void;
    listHeld = new Promise<void>((resolve) => (releaseList = resolve));
    countHeld = new Promise<void>((resolve) => (releaseCount = resolve));
    // P2 has since gone from the database: a re-read of the first page would
    // drop it.
    firstPage = [A];

    const refreshing = refreshLibraryQueries(client, USER);
    expect(client.getQueryState(listKey)?.fetchStatus).toBe("fetching");
    // The user scrolls to the end of the list while the check runs: the next
    // page is loaded, which cancels the re-read of the page already shown.
    const nextPage = list.fetchNextPage();
    releaseList();
    await nextPage;
    // The next page has landed, a fetched answer on the list; the count's
    // re-read, still running, keeps the check waiting until now.
    releaseCount();

    await expect(refreshing).resolves.toBe("incomplete");
    // The first page was requested again, but that read was cancelled before
    // it answered: the page shown still lists P2.
    expect(pageReads).toEqual([0, 0, 1]);
    expect(client.getQueryState(listKey)).toMatchObject({ status: "success", fetchStatus: "idle", isInvalidated: false });
    expect(client.getQueryData<InfiniteData<Page>>(listKey)?.pages.map((page) => page.ids)).toEqual([[A, "P2"], ["P9"]]);
    expect(client.getQueryData(countKey)).toBe(2);
  });

  it("ignores other users' queries", async () => {
    await observe(queryKeys.papers.count("someone-else"), async () => 1);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("incomplete");
  });

  it.each([
    ["succeeds", false, "refreshed"],
    ["fails", true, "failed"],
  ] as const)("ends its cache watch when the re-read %s", async (_label, failNext, expected) => {
    let fail = false;
    await observe(queryKeys.papers.count(USER), async () => {
      if (fail) throw new Error("count failed");
      return 5;
    });
    fail = failNext;
    const subscriptions = watchCacheSubscriptions(client);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe(expected);
    expect(subscriptions.opened()).toBe(1);
    expect(subscriptions.open()).toBe(0);
  });

  it("ends its cache watch as soon as its signal aborts, though the re-read it awaits has not answered, and then claims no refresh", async () => {
    const key = queryKeys.papers.count(USER);
    let held = Promise.resolve();
    let release!: () => void;
    await observe(key, () => held.then(() => 5));
    held = new Promise<void>((resolve) => (release = resolve));
    const subscriptions = watchCacheSubscriptions(client);
    const owner = new AbortController();

    const refreshing = refreshLibraryQueries(client, USER, owner.signal);
    expect(subscriptions.open()).toBe(1);
    owner.abort();

    expect(subscriptions.open()).toBe(0);
    expect(client.getQueryCache().hasListeners()).toBe(false);
    expect(client.getQueryState(key)?.fetchStatus).toBe("fetching");
    // The re-read answers later and lands in its query, but the watch that
    // ended cannot record it, so the refresh claims nothing.
    release();
    await expect(refreshing).resolves.toBe("incomplete");
    expect(client.getQueryState(key)).toMatchObject({ status: "success", fetchStatus: "idle", dataUpdateCount: 2 });
    expect(subscriptions.opened()).toBe(1);
    expect(subscriptions.open()).toBe(0);
  });

  it("claims no refresh once its signal has aborted, even if every answer landed before the refresh ended", async () => {
    const key = queryKeys.papers.count(USER);
    await observe(key, async () => 5);
    const owner = new AbortController();

    const refreshing = refreshLibraryQueries(client, USER, owner.signal);
    // Subscribed after the refresh's own watch, so the watch notes the answer
    // first; the owner then gives up before the refresh has ended.
    unsubscribes.push(
      client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success" && !event.action.manual) owner.abort();
      }),
    );

    await expect(refreshing).resolves.toBe("incomplete");
    expect(owner.signal.aborted).toBe(true);
    expect(client.getQueryState(key)).toMatchObject({ status: "success", fetchStatus: "idle", dataUpdateCount: 2 });
  });

  it("reads nothing and watches nothing when its signal has already aborted", async () => {
    const key = queryKeys.papers.count(USER);
    let reads = 0;
    await observe(key, async () => {
      reads += 1;
      return 5;
    });
    const subscriptions = watchCacheSubscriptions(client);
    const owner = new AbortController();
    owner.abort();

    await expect(refreshLibraryQueries(client, USER, owner.signal)).resolves.toBe("incomplete");
    expect(reads).toBe(1);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(subscriptions.opened()).toBe(0);
  });
});

describe("watchFetchedAnswers — the refresh's cache watch", () => {
  let client: QueryClient;
  const unsubscribes: (() => void)[] = [];

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  });

  afterEach(() => {
    unsubscribes.splice(0).forEach((u) => u());
    client.clear();
  });

  async function observe(key: readonly unknown[], queryFn: () => Promise<unknown>) {
    const observer = new QueryObserver(client, { queryKey: key, queryFn });
    unsubscribes.push(observer.subscribe(() => {}));
    await vi.waitFor(() => expect(client.getQueryState(key)?.status).toBe("success"));
    return client.getQueryCache().find({ queryKey: key, exact: true })!;
  }

  it("notes the fetched answers of the queries it watches, and keeps nothing about any other query", async () => {
    const mine = queryKeys.papers.count(USER);
    const anotherUsers = queryKeys.papers.count("someone-else");
    const notTheLibrary = ["unrelated", USER] as const;
    const watched = await observe(mine, async () => 1);
    await observe(anotherUsers, async () => 1);
    await observe(notTheLibrary, async () => 1);
    const watcher = watchFetchedAnswers(client, [watched]);

    await Promise.all([mine, anotherUsers, notTheLibrary].map((queryKey) => client.refetchQueries({ queryKey, exact: true })));

    // All three answered, but only the watched query was noted.
    for (const queryKey of [mine, anotherUsers, notTheLibrary]) expect(client.getQueryState(queryKey)?.dataUpdateCount).toBe(2);
    expect([...watcher.fetched]).toEqual([watched]);
    watcher.stop();
  });

  it("stops for good: stopping twice is safe, and a later answer is neither watched nor noted", async () => {
    const key = queryKeys.papers.count(USER);
    const watched = await observe(key, async () => 1);
    const subscriptions = watchCacheSubscriptions(client);
    const watcher = watchFetchedAnswers(client, [watched]);
    expect(subscriptions.open()).toBe(1);

    watcher.stop();
    watcher.stop();
    expect(subscriptions.open()).toBe(0);
    expect(client.getQueryCache().hasListeners()).toBe(false);

    await client.refetchQueries({ queryKey: key, exact: true });
    expect(client.getQueryState(key)?.dataUpdateCount).toBe(2);
    expect(watcher.fetched.size).toBe(0);
    expect(subscriptions.opened()).toBe(1);
  });
});

describe("reconcilePaperDeletion", () => {
  let client: QueryClient;
  let unsubscribe: () => void = () => {};

  beforeEach(async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  });

  afterEach(() => {
    unsubscribe();
    client.clear();
  });

  async function observeCount(queryFn: () => Promise<number>) {
    const observer = new QueryObserver(client, { queryKey: queryKeys.papers.count(USER), queryFn });
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(client.getQueryState(queryKeys.papers.count(USER))?.status).toBe("success"));
  }

  it("reports what the read observed once both reads succeed", async () => {
    await observeCount(async () => 3);
    reads.result = () => ({ data: [{ id: B }], error: null });

    await expect(reconcilePaperDeletion(client, USER, [A, B])).resolves.toEqual({ status: "refreshed", present: new Set([B]) });
  });

  it("is 'unrefreshed' when the read succeeds but the library re-read fails", async () => {
    let fail = false;
    await observeCount(async () => {
      if (fail) throw new Error("count failed");
      return 3;
    });
    fail = true;
    reads.result = () => ({ data: [], error: null });

    await expect(reconcilePaperDeletion(client, USER, [A])).resolves.toEqual({ status: "unrefreshed", present: new Set() });
  });

  it("is 'unknown' when the exact-ID read fails, even if the library re-read succeeded", async () => {
    await observeCount(async () => 3);
    reads.result = () => ({ data: null, error: { message: "read failed" } });

    await expect(reconcilePaperDeletion(client, USER, [A])).resolves.toEqual({ status: "unknown" });
  });

  it("settles as 'unknown' at the deadline when the read never answers", async () => {
    await observeCount(async () => 3);
    reads.hang = true;

    const started = Date.now();
    await expect(reconcilePaperDeletion(client, USER, [A], 50)).resolves.toEqual({ status: "unknown" });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("settles as 'unrefreshed' at the deadline when only the library re-read never finishes", async () => {
    let hang = false;
    await observeCount(() => (hang ? new Promise<number>(() => {}) : Promise.resolve(3)));
    hang = true;
    reads.result = () => ({ data: [], error: null });

    await expect(reconcilePaperDeletion(client, USER, [A], 50)).resolves.toEqual({ status: "unrefreshed", present: new Set() });
  });

  it("is 'unknown' when the read-back is malformed, never 'refreshed' with the paper absent", async () => {
    await observeCount(async () => 3);
    reads.result = () => ({ data: [{}], error: null });

    await expect(reconcilePaperDeletion(client, USER, [A])).resolves.toEqual({ status: "unknown" });
  });
});

/**
 * The library refresh watches the QueryCache for its answers. That watch
 * belongs to the reconciliation, which may stop waiting for the refresh (at
 * the deadline, or when the exact-ID read fails first), so it must end when
 * the reconciliation does, whether or not the refresh ever settles. These
 * tests count real QueryCache subscriptions; the hook's restore guard has a
 * watcher of its own, covered by group G of `paperDeletionOutcomes.test.tsx`.
 */
describe("reconcilePaperDeletion — the library refresh's cache watch ends with it", () => {
  const COUNT_KEY = queryKeys.papers.count(USER);
  let client: QueryClient;
  let unsubscribe: () => void = () => {};
  let releaseCount: () => void = () => {};

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    releaseCount = () => {};
  });

  afterEach(() => {
    releaseCount();
    unsubscribe();
    client.clear();
  });

  /**
   * The total count on screen, loaded once. After `hold(next)`, the database
   * holds `next`, and each read answers, with the total stored when it began,
   * only once `releaseCount` is called.
   */
  async function observeHeldCount() {
    let total = 3;
    let gate: Promise<void> | null = null;
    const observer = new QueryObserver(client, {
      queryKey: COUNT_KEY,
      queryFn: async () => {
        const atStart = total;
        if (gate) await gate;
        return atStart;
      },
    });
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(client.getQueryState(COUNT_KEY)?.status).toBe("success"));
    return {
      hold(next: number) {
        total = next;
        gate = new Promise<void>((resolve) => (releaseCount = resolve));
      },
    };
  }

  function expectWatchEnded(subscriptions: ReturnType<typeof watchCacheSubscriptions>) {
    expect(subscriptions.opened()).toBe(1);
    expect(subscriptions.open()).toBe(0);
    expect(client.getQueryCache().hasListeners()).toBe(false);
  }

  it("at the deadline, with the library re-read still running: settles as before, and the watch has ended", async () => {
    const count = await observeHeldCount();
    const subscriptions = watchCacheSubscriptions(client);
    count.hold(2);
    reads.result = () => ({ data: [], error: null });

    await expect(reconcilePaperDeletion(client, USER, [A], 50)).resolves.toEqual({ status: "unrefreshed", present: new Set() });

    // Only the watch ended: the re-read it was waiting for still runs.
    expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("fetching");
    expectWatchEnded(subscriptions);
  });

  it("a late answer after the deadline lands in its own query and nowhere else: the watch does not come back", async () => {
    const count = await observeHeldCount();
    const subscriptions = watchCacheSubscriptions(client);
    count.hold(2);
    reads.result = () => ({ data: [], error: null });
    const outcome = await reconcilePaperDeletion(client, USER, [A], 50);
    expectWatchEnded(subscriptions);

    releaseCount();
    await vi.waitFor(() => expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("idle"));

    // A useful late result still reaches its own cache...
    expect(client.getQueryData(COUNT_KEY)).toBe(2);
    // ...but no watch is opened again, and the settled outcome stands.
    expectWatchEnded(subscriptions);
    expect(outcome).toEqual({ status: "unrefreshed", present: new Set() });
  });

  it("an exact-ID read that fails at once ends the watch, though the library re-read still runs", async () => {
    const count = await observeHeldCount();
    const subscriptions = watchCacheSubscriptions(client);
    count.hold(2);
    reads.result = () => ({ data: null, error: { code: "", message: "TypeError: Failed to fetch" } });

    // Long before the deadline: a failed read ends the reconciliation at once.
    await expect(reconcilePaperDeletion(client, USER, [A], 60_000)).resolves.toEqual({ status: "unknown" });

    expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("fetching");
    expectWatchEnded(subscriptions);
  });

  it("an exact-ID read that never answers ends the watch at the deadline, though the library re-read still runs", async () => {
    const count = await observeHeldCount();
    const subscriptions = watchCacheSubscriptions(client);
    count.hold(2);
    reads.hang = true;

    await expect(reconcilePaperDeletion(client, USER, [A], 50)).resolves.toEqual({ status: "unknown" });

    expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("fetching");
    expectWatchEnded(subscriptions);
  });

  it("an unexpected failure inside the reconciliation ends the watch too", async () => {
    const count = await observeHeldCount();
    const subscriptions = watchCacheSubscriptions(client);
    count.hold(2);

    // An id that is not a string makes the exact-ID read throw before it is
    // sent. No step reports that by value, so the reconciliation leaves
    // through its catch.
    await expect(reconcilePaperDeletion(client, USER, [A, null as unknown as string], 60_000)).resolves.toEqual({ status: "unknown" });

    expect(reads.calls).toEqual([]);
    expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("fetching");
    expectWatchEnded(subscriptions);
  });

  it.each([
    ["both reads succeed", "refresh", { status: "refreshed", present: new Set() }],
    ["the library re-read fails", "fail", { status: "unrefreshed", present: new Set() }],
    ["the library re-read pauses offline", "offline", { status: "unrefreshed", present: new Set() }],
    ["the exact-ID read fails while the library re-read succeeds", "read-fails", { status: "unknown" }],
  ] as const)("ends the watch when it settles normally: %s", async (_label, mode, expected) => {
    let fail = false;
    const observer = new QueryObserver(client, {
      queryKey: COUNT_KEY,
      queryFn: async () => {
        if (fail) throw new Error("count failed");
        return 3;
      },
    });
    unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(client.getQueryState(COUNT_KEY)?.status).toBe("success"));
    const subscriptions = watchCacheSubscriptions(client);
    reads.result = () => ({ data: [], error: null });
    if (mode === "fail") fail = true;
    if (mode === "offline") onlineManager.setOnline(false);
    if (mode === "read-fails") reads.result = () => ({ data: null, error: { message: "read failed" } });

    await expect(reconcilePaperDeletion(client, USER, [A], 5_000)).resolves.toEqual(expected);

    expectWatchEnded(subscriptions);
  });
});
