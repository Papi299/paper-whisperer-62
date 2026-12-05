import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { QueryClient, QueryObserver, onlineManager } from "@tanstack/react-query";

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
  ])("fails closed on %s — never 'no rows'", async (_label, result) => {
    reads.result = result;

    await expect(readStoredPaperIds(USER, [A])).resolves.toEqual({ ok: false });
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

  it("ignores other users' queries", async () => {
    await observe(queryKeys.papers.count("someone-else"), async () => 1);

    await expect(refreshLibraryQueries(client, USER)).resolves.toBe("incomplete");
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
});
