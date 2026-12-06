import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  InfiniteQueryObserver,
  QueryObserver,
  onlineManager,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
} from "@tanstack/react-query";

/**
 * PAPERLUME-PAPER-DELETION-RELIABILITY-001C — single and bulk deletion outcomes,
 * end to end through the real hooks.
 *
 * `usePaperMutations().deletePaper` and `useBulkMutations().bulkDeletePapers`
 * run unmodified over a real QueryClient. The library on screen is modelled by
 * real observers of the exact keys `usePapers` reads — the list, the total
 * count, the filtered count and the select-all ids — whose fetches read a small
 * in-memory database. The deletion RPC acts on that database the way the real
 * one does (all or nothing), and each test decides whether it commits and
 * whether its answer reaches the client.
 *
 * So "the library was refreshed" is checked against reads that really ran, and
 * "the paper is gone" against the stored rows — never against a spy on
 * `invalidateQueries`.
 *
 * Groups follow the brief: A confirmed, B rejected, C uncertain, D counts and
 * membership, E legacy compatibility, F the session guard; G checks that the
 * restore guard's cache watcher is removed, and H that the reconciliation's own
 * cache watch ends with it. The reconciliation helpers' own evidence tests are
 * in `paperDeletion.test.ts`.
 */

type Row = { id: string; user_id: string; title: string; study_type: string };
type RpcMode =
  /** Commit and answer, as the database does. */
  | "commit"
  /** Commit, then lose the answer (postgrest-js reports status 0, empty code). */
  | "commit-lost"
  /** Commit, then the request throws. */
  | "commit-thrown"
  /** Lose the request before anything commits. */
  | "lost"
  /** Commit only the first requested paper, then lose the answer. */
  | "commit-first-lost"
  /** Commit and answer with no rows. */
  | "commit-malformed"
  /** Refuse with `rpcError`. */
  | "reject";

const { db, mockRpc, mockFrom, mockGetSession, mockStorageRemove } = vi.hoisted(() => {
  const db = {
    rows: new Map<string, Row>(),
    rpcMode: "commit" as RpcMode,
    rpcError: null as unknown,
    /** Lets a test act while the deletion request is in flight. */
    beforeRpcAnswer: null as null | (() => void | Promise<void>),
    /** The exact-ID read (`select("id")…in("id", …)`) fails. */
    exactReadFails: false,
    /** When set, the exact-ID read answers only once this settles. */
    exactReadGate: null as null | Promise<void>,
    /** When set, the exact-ID read answers with these rows instead of the stored ones. */
    exactReadRows: null as null | (() => unknown[]),
    /** The library's list reads fail. */
    listReadFails: false,
    /** When set, each list read answers, with the rows stored when it began, only once this settles. */
    listReadGate: null as null | Promise<void>,
    /** How many list reads began (a read failed by `listReadFails` is not counted). */
    listReads: 0,
    /** Only the total-count read fails. */
    countReadFails: false,
    /** When set, each total-count read answers, with the total stored when it began, only once this settles. */
    countReadGate: null as null | Promise<void>,
    /** How many total-count reads began (a read failed by `listReadFails` or `countReadFails` is not counted). */
    countReads: 0,
    /** The pre-migration path: `paper_attachments` rows, and the DELETE's answer. */
    attachments: [] as { paper_id: string; file_path: string }[],
    attachmentsReadFails: false,
    legacyDeleteResult: { error: null as unknown },
    legacyDeleteCommits: true,
    legacyDeletes: 0,
    cleanupQueueFails: false,
    /** Lets a test act while the attachment cleanup queue is being drained. */
    duringCleanupDrain: null as null | (() => void),
    sessionUser: "user-1" as string | null,
  };

  const deleteIds = (ids: readonly string[]) => {
    for (const id of ids) db.rows.delete(id.toLowerCase());
  };

  const mockRpc = vi.fn(async (name: string, args: { p_paper_ids: string[] }) => {
    if (name !== "delete_papers_with_attachment_cleanup") return { data: [], error: null };
    await db.beforeRpcAnswer?.();
    const ids = [...new Set(args.p_paper_ids.map((id) => id.toLowerCase()))];
    switch (db.rpcMode) {
      case "commit":
        deleteIds(ids);
        return { data: [{ deleted_count: ids.length, queued_count: 0 }], error: null, status: 200 };
      case "commit-lost":
        deleteIds(ids);
        return { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 };
      case "commit-thrown":
        deleteIds(ids);
        throw new TypeError("Failed to fetch");
      case "lost":
        return { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 };
      case "commit-first-lost":
        deleteIds(ids.slice(0, 1));
        return { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 };
      case "commit-malformed":
        deleteIds(ids);
        return { data: [], error: null, status: 200 };
      case "reject":
        return { data: null, error: db.rpcError, status: 400 };
    }
  });

  /** `from("papers").select(cols).eq(…).in(…)` and the legacy `.delete().in().eq()`. */
  const papersTable = () => {
    const filters: { in?: string[] } = {};
    const read = {
      select: () => read,
      eq: () => read,
      in: (_column: string, values: string[]) => {
        filters.in = values;
        return read;
      },
      then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => {
        const answer = () =>
          db.exactReadFails
            ? { data: null, error: { code: "", message: "TypeError: Failed to fetch" } }
            : db.exactReadRows
            ? { data: db.exactReadRows(), error: null }
            : {
                data: [...db.rows.values()].filter((r) => filters.in?.includes(r.id)).map((r) => ({ id: r.id })),
                error: null,
              };
        return (db.exactReadGate ?? Promise.resolve()).then(answer).then(onOk, onErr);
      },
    };
    const legacyIds: string[] = [];
    const legacyDelete = {
      in: (_column: string, values: string[]) => {
        legacyIds.push(...values);
        return legacyDelete;
      },
      eq: () => legacyDelete,
      then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => {
        db.legacyDeletes += 1;
        if (db.legacyDeleteCommits) deleteIds(legacyIds);
        return Promise.resolve(db.legacyDeleteResult).then(onOk, onErr);
      },
    };
    return { ...read, delete: () => legacyDelete };
  };

  const mockFrom = vi.fn((table: string) => {
    if (table === "papers") return papersTable();
    if (table === "paper_attachments") {
      const chain = {
        select: () => chain,
        in: async (_column: string, ids: string[]) =>
          db.attachmentsReadFails
            ? { data: null, error: { message: "permission denied" } }
            : {
                data: db.attachments.filter((a) => ids.includes(a.paper_id)).map((a) => ({ file_path: a.file_path })),
                error: null,
              },
      };
      return chain;
    }
    if (table === "attachment_cleanup_queue") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => {
          db.duringCleanupDrain?.();
          return db.cleanupQueueFails ? { data: null, error: { message: "queue unavailable" } } : { data: [], error: null };
        },
        delete: () => chain,
        in: async () => ({ error: null }),
      };
      return chain;
    }
    throw new Error(`unexpected table: ${table}`);
  });

  return {
    db,
    mockRpc,
    mockFrom,
    mockGetSession: vi.fn(async () => ({
      data: { session: db.sessionUser ? { user: { id: db.sessionUser } } : null },
      error: null,
    })),
    mockStorageRemove: vi.fn(async () => ({ data: null, error: null })),
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mockRpc,
    from: mockFrom,
    auth: { getSession: mockGetSession },
    storage: { from: () => ({ remove: mockStorageRemove }) },
  },
}));

const mockToast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));

vi.mock("@/hooks/useNormalizationWorker", () => ({
  useNormalizationWorker: () => ({ normalize: vi.fn(async (p: unknown[]) => p) }),
}));

import { usePaperMutations } from "../usePaperMutations";
import { useBulkMutations } from "../useBulkMutations";
import { usePaperDeletion, type PaperDeletionCopy, type PaperDeletionOutcome } from "../usePaperDeletion";
import { resetAttachmentCleanupAvailabilityForTests } from "@/lib/attachmentCleanupAvailability";
import { queryKeys } from "@/lib/queryKeys";
import type { PapersPage, RawPaperWithJunctions, ServerFilterParams, ServerSortParams } from "../types";

const USER = "user-1";
// The library: three RCTs inside the active filter and one cohort study outside it.
const P1 = "aaaaaaaa-0000-0000-0000-000000000001";
const P2 = "aaaaaaaa-0000-0000-0000-000000000002";
const P3 = "aaaaaaaa-0000-0000-0000-000000000003"; // cohort: outside the filter
const P4 = "aaaaaaaa-0000-0000-0000-000000000004";

const FILTER: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: ["RCT"], notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: "title", sortAscending: true };
const LIST_KEY = queryKeys.papers.list(USER, FILTER, SORT);
const COUNT_KEY = queryKeys.papers.count(USER);
const FILTERED_COUNT_KEY = queryKeys.papers.filteredCount(USER, FILTER);
const FILTERED_IDS_KEY = queryKeys.papers.filteredIds(USER, FILTER);
const AUTHOR_IDENTITIES_KEY = queryKeys.authorIdentities.all(USER);

const DELETE_RPC = "delete_papers_with_attachment_cleanup";
const missingRpcError = {
  code: "PGRST202",
  message: "Could not find the function public.delete_papers_with_attachment_cleanup(p_paper_ids) in the schema cache",
};
const heldError = {
  code: "23503",
  message: 'update or delete on table "papers" violates foreign key constraint "evidence_study_reports_paper_fkey" on table "evidence_study_reports"',
};

/** How many rows a list page holds, so a test can leave selected papers unloaded. */
let pageSize = 50;

function seedDatabase() {
  db.rows = new Map(
    [
      { id: P1, title: "One", study_type: "RCT" },
      { id: P2, title: "Two", study_type: "RCT" },
      { id: P3, title: "Three", study_type: "Cohort" },
      { id: P4, title: "Four", study_type: "RCT" },
    ].map((r) => [r.id, { ...r, user_id: USER }]),
  );
}

const inFilter = (filter: ServerFilterParams) => (r: Row) => !filter.studyTypes || filter.studyTypes.includes(r.study_type);
const sorted = () => [...db.rows.values()].sort((a, b) => a.title.localeCompare(b.title));

/** The library on screen: real observers of the keys `usePapers` reads, fed by the in-memory database. */
function useLibrary(filter: ServerFilterParams, userId: string) {
  const resolved = filter.filterPaperIds === undefined ? FILTER : filter;
  useInfiniteQuery<PapersPage>({
    queryKey: queryKeys.papers.list(userId, resolved, SORT),
    queryFn: async () => {
      if (db.listReadFails) throw new Error("list read failed");
      db.listReads += 1;
      const rows = sorted().filter(inFilter(resolved));
      if (db.listReadGate) await db.listReadGate;
      return {
        papers: rows.slice(0, pageSize).map((r) => ({ ...r, tagIds: [], projectIds: [] }) as unknown as RawPaperWithJunctions),
        hasMore: rows.length > pageSize,
      };
    },
    initialPageParam: 0,
    getNextPageParam: () => undefined,
  });
  useQuery({
    queryKey: queryKeys.papers.count(userId),
    queryFn: async () => {
      if (db.listReadFails || db.countReadFails) throw new Error("count read failed");
      db.countReads += 1;
      const total = db.rows.size;
      if (db.countReadGate) await db.countReadGate;
      return total;
    },
  });
  useQuery({
    queryKey: queryKeys.papers.filteredCount(userId, resolved),
    queryFn: async () => {
      if (db.listReadFails) throw new Error("filtered count read failed");
      return sorted().filter(inFilter(resolved)).length;
    },
  });
  useQuery({
    queryKey: queryKeys.papers.filteredIds(userId, resolved),
    queryFn: async () => {
      if (db.listReadFails) throw new Error("filtered ids read failed");
      return sorted().filter(inFilter(resolved)).map((r) => r.id);
    },
  });
}

let client: QueryClient;

function renderLibrary(initial: { filter?: ServerFilterParams; userId?: string } = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(
    ({ filter, userId }: { filter: ServerFilterParams; userId: string }) => {
      useLibrary(filter, userId);
      return {
        single: usePaperMutations(userId, [], [], [], undefined, filter, SORT),
        bulk: useBulkMutations(userId, [], [], [], undefined, filter, SORT),
      };
    },
    { wrapper, initialProps: { filter: initial.filter ?? FILTER, userId: initial.userId ?? USER } },
  );
}

async function renderLoadedLibrary(initial: { filter?: ServerFilterParams; userId?: string } = {}) {
  const view = renderLibrary(initial);
  await waitFor(() => {
    for (const key of [LIST_KEY, COUNT_KEY, FILTERED_COUNT_KEY, FILTERED_IDS_KEY]) {
      expect(client.getQueryState(key)?.status).toBe("success");
    }
  });
  return view;
}

function listedIds(): string[] {
  return (client.getQueryData<InfiniteData<PapersPage>>(LIST_KEY)?.pages ?? []).flatMap((p) => p.papers.map((r) => r.id));
}

function counts() {
  return { total: client.getQueryData<number>(COUNT_KEY), filtered: client.getQueryData<number>(FILTERED_COUNT_KEY) };
}

function stored(): string[] {
  return [...db.rows.keys()].sort();
}

/**
 * Reads of a select-all set, held until `releaseAll()`. Each answers with the
 * ids stored when it started; with `later`, every read after the first answers
 * with that instead.
 */
function heldIdReads(later?: () => Promise<string[]>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reads = 0;
  return {
    read: (): Promise<string[]> => {
      reads += 1;
      if (reads > 1 && later) return later();
      const atStart = stored();
      return gate.then(() => atStart);
    },
    /** Release every held read and let all their answers land. */
    async releaseAll() {
      release();
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    reads: () => reads,
  };
}

function deleteRequests(): unknown[] {
  return mockRpc.mock.calls.filter(([name]) => name === DELETE_RPC).map(([, args]) => args);
}

/** Every notification shown, in order. */
function toasts(): { title: string; description?: string; variant?: string }[] {
  return mockToast.mock.calls.map(([t]) => t);
}

/** Everything that may never happen after an unconfirmed answer. */
function expectNoSecondDeletion() {
  expect(deleteRequests()).toHaveLength(1);
  expect(db.legacyDeletes).toBe(0);
  expect(mockFrom).not.toHaveBeenCalledWith("paper_attachments");
  expect(mockStorageRemove).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAttachmentCleanupAvailabilityForTests();
  seedDatabase();
  db.rpcMode = "commit";
  db.rpcError = null;
  db.beforeRpcAnswer = null;
  db.exactReadFails = false;
  db.exactReadGate = null;
  db.exactReadRows = null;
  db.listReadFails = false;
  db.listReadGate = null;
  db.listReads = 0;
  db.countReadFails = false;
  db.countReadGate = null;
  db.countReads = 0;
  db.attachments = [];
  db.attachmentsReadFails = false;
  db.legacyDeleteResult = { error: null };
  db.legacyDeleteCommits = true;
  db.legacyDeletes = 0;
  db.cleanupQueueFails = false;
  db.duringCleanupDrain = null;
  db.sessionUser = USER;
  pageSize = 50;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(AUTHOR_IDENTITIES_KEY, { identities: [] });
});

afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

// ── A. Confirmed ──────────────────────────────────────────────────────────

describe("A. a confirmed deletion", () => {
  it("single: removes the row, lowers both counts by the confirmed number, and reports plain success", async () => {
    const { result } = await renderLoadedLibrary();
    expect(counts()).toEqual({ total: 4, filtered: 3 });

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(client.getQueryData(FILTERED_IDS_KEY)).toEqual([P4, P2]);
    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
    expect(deleteRequests()).toEqual([{ p_paper_ids: [P1] }]);
    expect(client.getQueryState(AUTHOR_IDENTITIES_KEY)?.isInvalidated).toBe(true);
  });

  it("bulk: the same, with the existing count toast, and author identities invalidated too", async () => {
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(stored()).toEqual([P3, P4]);
    expect(listedIds()).toEqual([P4]);
    expect(counts()).toEqual({ total: 2, filtered: 1 });
    expect(toasts()).toEqual([{ title: "Deleted 2 paper(s)" }]);
    // The asymmetry this task closes: bulk delete used to leave the identity
    // links of the deleted papers cached.
    expect(client.getQueryState(AUTHOR_IDENTITIES_KEY)?.isInvalidated).toBe(true);
  });

  it("keeps a committed deletion when cleanup cannot finish, and says the files are pending", async () => {
    db.cleanupQueueFails = true;
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(toasts()).toEqual([{ title: "Paper deleted", description: "Attachment file cleanup is pending and will retry automatically." }]);
  });

  it("lowers nothing while the request is in flight: rows go at once, counts wait for the answer", async () => {
    const { result } = await renderLoadedLibrary();
    let inFlight: { rows: string[]; counts: ReturnType<typeof counts> } | null = null;
    db.beforeRpcAnswer = () => {
      inFlight = { rows: listedIds(), counts: counts() };
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(inFlight).toEqual({ rows: [P4, P2], counts: { total: 4, filtered: 3 } });
  });
});

// ── B. Rejected ───────────────────────────────────────────────────────────

describe("B. a refused deletion", () => {
  it("restores the row and leaves both counts as they were — the filtered count was never lowered", async () => {
    db.rpcMode = "reject";
    db.rpcError = { code: "P0001", message: "One or more papers do not exist or do not belong to the caller" };
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P1, P2, P3, P4]);
    await waitFor(() => expect(listedIds()).toEqual([P4, P1, P2]));
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(toasts()).toEqual([
      { title: "Error deleting paper", description: "The paper could not be deleted. Please try again.", variant: "destructive" },
    ]);
    // No retry, no fallback, no direct DELETE.
    expectNoSecondDeletion();
  });

  it("bulk: explains a study record, restores every row, and deletes nothing", async () => {
    db.rpcMode = "reject";
    db.rpcError = heldError;
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(stored()).toEqual([P1, P2, P3, P4]);
    await waitFor(() => expect(listedIds()).toEqual([P4, P1, P2]));
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(toasts()).toEqual([{ title: "Papers not deleted", description: expect.stringMatching(/nothing was deleted/i), variant: "destructive" }]);
    expectNoSecondDeletion();
  });

  it("re-reads the library after a refusal, so a paper deleted elsewhere is not restored for good", async () => {
    // Another tab deleted P1; this request is refused as "does not exist".
    db.rpcMode = "reject";
    db.rpcError = { code: "P0001", message: "One or more papers do not exist or do not belong to the caller" };
    db.beforeRpcAnswer = () => {
      db.rows.delete(P1);
    };
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    await waitFor(() => expect(listedIds()).toEqual([P4, P2]));
    await waitFor(() => expect(counts()).toEqual({ total: 3, filtered: 2 }));
  });

  it("does not overwrite a list someone else wrote while the request ran", async () => {
    db.rpcMode = "reject";
    db.rpcError = { code: "42501", message: "permission denied" };
    const { result } = await renderLoadedLibrary();
    const newer: InfiniteData<PapersPage> = { pages: [{ papers: [], hasMore: false }], pageParams: [0] };
    db.beforeRpcAnswer = () => {
      client.setQueryData(LIST_KEY, newer);
    };
    let restoredFromSnapshot = false;
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query.queryKey[2] === "list" && event.action.type === "success" && event.action.manual) {
        const ids = (event.query.state.data as InfiniteData<PapersPage>).pages.flatMap((p) => p.papers.map((r) => r.id));
        if (ids.includes(P1) && db.rpcMode === "reject") restoredFromSnapshot = true;
      }
    });

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    unsubscribe();

    // No snapshot write over the newer list (the re-read that follows is a fetch, not a manual write).
    expect(restoredFromSnapshot).toBe(false);
  });

  it("still restores the row after a cache write that changed nothing while the request ran", async () => {
    db.rpcMode = "reject";
    db.rpcError = { code: "42501", message: "permission denied" };
    const { result } = await renderLoadedLibrary();
    const listQuery = client.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!;
    let premise: { sameObject: boolean; counterRose: boolean } | null = null;
    db.beforeRpcAnswer = () => {
      const removalData = listQuery.state.data;
      const writesBefore = listQuery.state.dataUpdateCount;
      // A write that leaves every row as it was, as a tag rename elsewhere can:
      // structural sharing keeps the data object, but the write counter rises.
      client.setQueryData<InfiniteData<PapersPage>>(LIST_KEY, (old) => old && { ...old, pages: old.pages.map((page) => ({ ...page })) });
      premise = {
        sameObject: listQuery.state.data === removalData,
        counterRose: listQuery.state.dataUpdateCount > writesBefore,
      };
      // The re-read after the refusal fails, so only the restore can bring the row back.
      db.listReadFails = true;
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    await waitFor(() => expect(listQuery.state.fetchStatus).toBe("idle"));

    expect(premise).toEqual({ sameObject: true, counterRose: true });
    expect(stored()).toEqual([P1, P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P1, P2]);
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(toasts()).toEqual([
      { title: "Error deleting paper", description: "The paper could not be deleted. Please try again.", variant: "destructive" },
    ]);
    // The re-read after the refusal failed, so the row above came from the restore.
    expect(listQuery.state.errorUpdateCount).toBeGreaterThan(0);
    expectNoSecondDeletion();
  });
});

// ── C. Uncertain ──────────────────────────────────────────────────────────

describe("C. an unconfirmed deletion", () => {
  it("single, committed, answer lost: re-reads, shows the paper gone, and says so — once", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(client.getQueryData(FILTERED_IDS_KEY)).toEqual([P4, P2]);
    expect(toasts()).toEqual([
      { title: "Deletion could not be confirmed", description: "Your library has been refreshed, and this paper is no longer in it." },
    ]);
    expectNoSecondDeletion();
  });

  it("single, nothing committed, answer lost: re-reads and shows the paper still there", async () => {
    db.rpcMode = "lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P1, P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P1, P2]);
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library has been refreshed and still contains this paper.",
        variant: "destructive",
      },
    ]);
    expectNoSecondDeletion();
  });

  it.each([
    ["the request throws", "commit-thrown" as const],
    ["the answer has no rows", "commit-malformed" as const],
  ])("treats a committed deletion whose %s as unconfirmed, not as success or failure", async (_label, mode) => {
    db.rpcMode = mode;
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([
      { title: "Deletion could not be confirmed", description: "Your library has been refreshed, and this paper is no longer in it." },
    ]);
    expectNoSecondDeletion();
  });

  it("treats a representative uncertain database error (connection failure) the same way", async () => {
    db.rpcMode = "reject";
    db.rpcError = { code: "08006", message: "connection failure" };
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library has been refreshed and still contains this paper.",
        variant: "destructive",
      },
    ]);
    expectNoSecondDeletion();
  });

  it("bulk, committed, answer lost: the requested set is gone, and the toast says so", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(stored()).toEqual([P3, P4]);
    expect(listedIds()).toEqual([P4]);
    expect(counts()).toEqual({ total: 2, filtered: 1 });
    expect(toasts()).toEqual([
      { title: "Deletion could not be confirmed", description: "Your library has been refreshed, and the selected papers are no longer in it." },
    ]);
    expect(client.getQueryState(AUTHOR_IDENTITIES_KEY)?.isInvalidated).toBe(true);
    expectNoSecondDeletion();
  });

  it("bulk, nothing committed: every selected paper is still shown", async () => {
    db.rpcMode = "lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(listedIds()).toEqual([P4, P1, P2]);
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library has been refreshed and still contains the selected papers.",
        variant: "destructive",
      },
    ]);
    expectNoSecondDeletion();
  });

  it("bulk, part of the set gone: reports what was observed, without claiming either outcome", async () => {
    db.rpcMode = "commit-first-lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library has been refreshed: 1 of the 2 selected papers are no longer in it.",
        variant: "destructive",
      },
    ]);
  });

  /** Negative control 2 targets this: a failed read must never be reported as a refreshed library. */
  it("failed reconciliation: says the library could not be checked, and claims no refresh", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();
    db.beforeRpcAnswer = () => {
      db.exactReadFails = true;
      db.listReadFails = true;
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be checked. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    expect(JSON.stringify(toasts())).not.toMatch(/has been refreshed/);
    // Nothing is known, so the last state the server confirmed is shown — with
    // counts it really reported, never a lowered or invented one — and every
    // library query is left marked stale for the next read.
    expect(listedIds()).toEqual([P4, P1, P2]);
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(client.getQueryState(LIST_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(COUNT_KEY)?.isInvalidated).toBe(true);
    expectNoSecondDeletion();
  });

  it.each([
    ["a row with no id", () => [{}]],
    ["a row naming a paper that was not requested", () => [{ id: P2 }]],
  ])("a read-back with %s: says the library could not be checked, never that the paper is gone", async (_label, rows) => {
    // Nothing committed: the paper is still stored.
    db.rpcMode = "lost";
    const { result } = await renderLoadedLibrary();
    db.exactReadRows = rows;

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P1, P2, P3, P4]);
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be checked. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    expect(JSON.stringify(toasts())).not.toMatch(/no longer in it/);
    // The library re-read shows the paper.
    expect(listedIds()).toEqual([P4, P1, P2]);
    expectNoSecondDeletion();
  });

  it("exact-id read fails after the library re-read landed: the re-read is newer, so the snapshot is not put back", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();
    const listQuery = client.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!;
    let releaseRead!: () => void;
    db.exactReadGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let premise: { writes: number; sameObject: boolean } | null = null;
    db.beforeRpcAnswer = () => {
      db.exactReadFails = true;
      // The optimistic removal is written by now. Answer the exact-ID read only
      // once the library re-read has landed: it returns the very rows the
      // removal left, so structural sharing keeps the same data object.
      const writesSoFar = listQuery.state.dataUpdateCount;
      const removalData = listQuery.state.data;
      const unsubscribe = client.getQueryCache().subscribe(() => {
        if (listQuery.state.dataUpdateCount > writesSoFar && listQuery.state.fetchStatus === "idle") {
          unsubscribe();
          premise = { writes: listQuery.state.dataUpdateCount - writesSoFar, sameObject: listQuery.state.data === removalData };
          releaseRead();
        }
      });
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    // The premise, as it stood when the re-read landed and the exact-ID read
    // was released: exactly one write since the removal (the re-read), which
    // kept the same data object.
    expect(premise).toEqual({ writes: 1, sameObject: true });
    // The re-read saw P1 gone; the last confirmed view must not be written
    // back over it, although the data object is unchanged.
    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be checked. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    expectNoSecondDeletion();
  });

  /** Negative control 1 targets this: a paper the read saw deleted must not be restored from the snapshot. */
  it("read succeeds, library re-read fails: keeps a deleted paper out and claims no refresh", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();
    db.beforeRpcAnswer = () => {
      db.listReadFails = true;
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be refreshed. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    // Counts stay the last ones the server reported; the failed re-read left
    // them marked stale rather than lowered on a guess.
    expect(counts()).toEqual({ total: 4, filtered: 3 });
    expect(client.getQueryState(COUNT_KEY)?.isInvalidated).toBe(true);
    expectNoSecondDeletion();
  });

  it("read succeeds, library re-read fails, nothing committed: the paper comes back", async () => {
    db.rpcMode = "lost";
    const { result } = await renderLoadedLibrary();
    db.beforeRpcAnswer = () => {
      db.listReadFails = true;
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(listedIds()).toEqual([P4, P1, P2]);
    expect(toasts()[0]).toEqual(expect.objectContaining({ description: "Your library could not be refreshed. Reload the page before you try again." }));
  });

  it("offline: the re-read pauses, so the outcome is reported as not refreshed", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();
    db.beforeRpcAnswer = () => {
      onlineManager.setOnline(false);
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be refreshed. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    expectNoSecondDeletion();
  });
});

// ── D. Counts and membership ──────────────────────────────────────────────

describe("D. counts and membership", () => {
  it("bulk with selected papers outside the loaded page: the filtered count uses the select-all set", async () => {
    pageSize = 1; // only P4 is loaded; P1 and P2 are reachable only through select-all
    const { result } = await renderLoadedLibrary();
    expect(listedIds()).toEqual([P4]);

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(counts()).toEqual({ total: 2, filtered: 1 });
    expect(client.getQueryData(FILTERED_IDS_KEY)).toEqual([P4]);
  });

  it("bulk including a paper outside the active filter lowers the filtered count only by those inside it", async () => {
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P3]);
    });

    expect(counts()).toEqual({ total: 2, filtered: 2 });
  });

  it("removes deleted ids from every cached select-all set, and marks other filters' counts stale", async () => {
    const otherFilter: ServerFilterParams = { ...FILTER, studyTypes: null };
    client.setQueryData(queryKeys.papers.filteredIds(USER, otherFilter), [P1, P2, P3, P4]);
    client.setQueryData(queryKeys.papers.filteredCount(USER, otherFilter), 4);
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(client.getQueryData(queryKeys.papers.filteredIds(USER, otherFilter))).toEqual([P2, P3, P4]);
    expect(client.getQueryState(queryKeys.papers.filteredCount(USER, otherFilter))?.isInvalidated).toBe(true);
  });

  it("a select-all set being read off screen loses the deleted id at once, and that read's answer never lands", async () => {
    const otherIdsKey = queryKeys.papers.filteredIds(USER, { ...FILTER, studyTypes: null });
    client.setQueryData(otherIdsKey, [P1, P2, P3, P4]);
    const { result } = await renderLoadedLibrary();
    // A read of another filter's select-all set, with nothing showing it.
    const held = heldIdReads();
    void client.fetchQuery({ queryKey: otherIdsKey, queryFn: held.read, staleTime: 0 }).catch(() => {});
    const otherQuery = client.getQueryCache().find({ queryKey: otherIdsKey, exact: true })!;
    expect({ observers: otherQuery.getObserversCount(), fetchStatus: otherQuery.state.fetchStatus, reads: held.reads() }).toEqual({
      observers: 0,
      fetchStatus: "fetching",
      reads: 1,
    });

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    expect(client.getQueryData(otherIdsKey)).toEqual([P2, P3, P4]);

    // The held read's answer was taken before the deletion and holds P1.
    await act(async () => {
      await held.releaseAll();
    });
    expect(client.getQueryData(otherIdsKey)).toEqual([P2, P3, P4]);
    // That read was cancelled, and the set, which nothing shows, is marked
    // stale rather than read again.
    expect({ fetchStatus: otherQuery.state.fetchStatus, stale: otherQuery.state.isInvalidated, reads: held.reads() }).toEqual({
      fetchStatus: "idle",
      stale: true,
      reads: 1,
    });
  });

  it("a select-all set on its first read on screen is read again, so a read that predates the deletion cannot bring the deleted id in", async () => {
    const otherIdsKey = queryKeys.papers.filteredIds(USER, { ...FILTER, studyTypes: null });
    const { result } = await renderLoadedLibrary();
    // Another filter's select-all set, on screen and on its first read.
    const held = heldIdReads();
    const observer = new QueryObserver<string[]>(client, { queryKey: otherIdsKey, queryFn: held.read });
    const shown: (string[] | undefined)[] = [];
    const unsubscribe = observer.subscribe((update) => shown.push(update.data));
    try {
      const otherQuery = client.getQueryCache().find({ queryKey: otherIdsKey, exact: true })!;
      expect({ observers: otherQuery.getObserversCount(), ids: otherQuery.state.data, fetchStatus: otherQuery.state.fetchStatus, reads: held.reads() }).toEqual({
        observers: 1,
        ids: undefined,
        fetchStatus: "fetching",
        reads: 1,
      });

      await act(async () => {
        await result.current.single.deletePaper(P1);
      });
      await act(async () => {
        await held.releaseAll();
      });
      await waitFor(() => expect(otherQuery.state.fetchStatus).toBe("idle"));

      expect(client.getQueryData(otherIdsKey)).toEqual([P2, P3, P4]);
      expect(shown.some((ids) => ids?.includes(P1))).toBe(false);
      // The first read was replaced by one that started after the deletion.
      expect(held.reads()).toBe(2);
    } finally {
      unsubscribe();
    }
  });

  it("a select-all set being read on screen keeps the deleted id out even when its new read fails", async () => {
    const otherIdsKey = queryKeys.papers.filteredIds(USER, { ...FILTER, studyTypes: null });
    client.setQueryData(otherIdsKey, [P1, P2, P3, P4]);
    const { result } = await renderLoadedLibrary();
    const held = heldIdReads(() => Promise.reject(new Error("select-all read failed")));
    const observer = new QueryObserver<string[]>(client, { queryKey: otherIdsKey, queryFn: held.read, staleTime: 0 });
    const unsubscribe = observer.subscribe(() => {});
    try {
      const otherQuery = client.getQueryCache().find({ queryKey: otherIdsKey, exact: true })!;
      expect({ observers: otherQuery.getObserversCount(), fetchStatus: otherQuery.state.fetchStatus, reads: held.reads() }).toEqual({
        observers: 1,
        fetchStatus: "fetching",
        reads: 1,
      });

      await act(async () => {
        await result.current.single.deletePaper(P1);
      });
      await act(async () => {
        await held.releaseAll();
      });
      await waitFor(() => expect(otherQuery.state.fetchStatus).toBe("idle"));

      expect({ ids: client.getQueryData(otherIdsKey), status: otherQuery.state.status }).toEqual({ ids: [P2, P3, P4], status: "error" });
      expect(held.reads()).toBe(2);
    } finally {
      unsubscribe();
    }
  });

  it("a total count still on its first read is read again after a confirmed deletion, so a read that predates the deletion cannot show the old total", async () => {
    let release!: () => void;
    db.countReadGate = new Promise<void>((resolve) => (release = resolve));
    const { result } = renderLibrary();
    await waitFor(() => expect(client.getQueryState(LIST_KEY)?.status).toBe("success"));
    const countQuery = client.getQueryCache().find({ queryKey: COUNT_KEY, exact: true })!;
    expect({ total: countQuery.state.data, fetchStatus: countQuery.state.fetchStatus, reads: db.countReads }).toEqual({
      total: undefined,
      fetchStatus: "fetching",
      reads: 1,
    });
    const totalsWritten: (number | undefined)[] = [];
    const stopWatching = client.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query === countQuery) totalsWritten.push(countQuery.state.data as number | undefined);
    });
    try {
      await act(async () => {
        await result.current.single.deletePaper(P1);
      });
      // The first read began with 4 papers stored; release it and the new one.
      await act(async () => {
        release();
        await db.countReadGate;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => expect(countQuery.state.fetchStatus).toBe("idle"));

      expect(counts().total).toBe(3);
      expect(totalsWritten.includes(4)).toBe(false);
      // The first read was replaced by one that began after the deletion.
      expect(db.countReads).toBe(2);
    } finally {
      stopWatching();
    }
  });

  it("another filter's count being read off screen stays marked stale after a confirmed deletion, and that read's answer never lands", async () => {
    const otherCountKey = queryKeys.papers.filteredCount(USER, { ...FILTER, studyTypes: null });
    client.setQueryData(otherCountKey, 4);
    const { result } = await renderLoadedLibrary();
    // A read of another filter's count, with nothing showing it.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    const read = () => {
      reads += 1;
      const atStart = db.rows.size;
      return gate.then(() => atStart);
    };
    void client.fetchQuery({ queryKey: otherCountKey, queryFn: read, staleTime: 0 }).catch(() => {});
    const otherQuery = client.getQueryCache().find({ queryKey: otherCountKey, exact: true })!;
    expect({ observers: otherQuery.getObserversCount(), fetchStatus: otherQuery.state.fetchStatus, reads }).toEqual({
      observers: 0,
      fetchStatus: "fetching",
      reads: 1,
    });

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    // The held read's answer, 4, was taken before the deletion.
    await act(async () => {
      release();
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // That read was cancelled, so its answer did not clear the stale mark: the
    // next screen to show this count reads it again.
    expect({ fetchStatus: otherQuery.state.fetchStatus, stale: otherQuery.state.isInvalidated, reads }).toEqual({
      fetchStatus: "idle",
      stale: true,
      reads: 1,
    });
  });

  it("a filter shown while the request ran keeps no deleted paper: its running list read is replaced, its count read again, its select-all set pruned", async () => {
    const otherFilter: ServerFilterParams = { ...FILTER, studyTypes: null };
    const otherListKey = queryKeys.papers.list(USER, otherFilter, SORT);
    const otherCountKey = queryKeys.papers.filteredCount(USER, otherFilter);
    const otherIdsKey = queryKeys.papers.filteredIds(USER, otherFilter);
    const { result } = await renderLoadedLibrary();
    let releaseList!: () => void;
    const listGate = new Promise<void>((resolve) => (releaseList = resolve));
    let listReads = 0;
    const listsShown: string[][] = [];
    const unsubscribes: (() => void)[] = [];
    let beforeCommit: unknown;
    // While the request is in flight, before the database commits, the user
    // switches to a filter that includes P1. Its count and select-all set are
    // read at once; its list read is still running when the answer arrives.
    db.beforeRpcAnswer = async () => {
      const list = new InfiniteQueryObserver<PapersPage>(client, {
        queryKey: otherListKey,
        queryFn: () => {
          listReads += 1;
          const rows = sorted().filter(inFilter(otherFilter));
          return listGate.then(() => ({
            papers: rows.map((r) => ({ ...r, tagIds: [], projectIds: [] }) as unknown as RawPaperWithJunctions),
            hasMore: false,
          }));
        },
        initialPageParam: 0,
        getNextPageParam: () => undefined,
      });
      unsubscribes.push(list.subscribe((update) => listsShown.push((update.data?.pages ?? []).flatMap((page) => page.papers.map((row) => row.id)))));
      const count = new QueryObserver<number>(client, { queryKey: otherCountKey, queryFn: async () => sorted().filter(inFilter(otherFilter)).length });
      unsubscribes.push(count.subscribe(() => {}));
      const ids = new QueryObserver<string[]>(client, {
        queryKey: otherIdsKey,
        queryFn: async () => sorted().filter(inFilter(otherFilter)).map((r) => r.id),
      });
      unsubscribes.push(ids.subscribe(() => {}));
      await new Promise((resolve) => setTimeout(resolve, 0));
      beforeCommit = {
        count: client.getQueryData(otherCountKey),
        ids: client.getQueryData(otherIdsKey),
        list: client.getQueryState(otherListKey)?.fetchStatus,
      };
    };
    try {
      await act(async () => {
        await result.current.single.deletePaper(P1);
      });
      expect(beforeCommit).toEqual({ count: 4, ids: [P4, P1, P3, P2], list: "fetching" });
      // The held list read began with P1 stored.
      await act(async () => {
        releaseList();
        await listGate;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => {
        expect(client.getQueryState(otherListKey)?.fetchStatus).toBe("idle");
        expect(client.getQueryState(otherCountKey)?.fetchStatus).toBe("idle");
      });

      expect(listsShown.some((ids) => ids.includes(P1))).toBe(false);
      expect((client.getQueryData<InfiniteData<PapersPage>>(otherListKey)?.pages ?? []).flatMap((page) => page.papers.map((row) => row.id))).toEqual([P4, P3, P2]);
      // The first list read was replaced by one that began after the deletion.
      expect(listReads).toBe(2);
      expect(client.getQueryData(otherCountKey)).toBe(3);
      expect(client.getQueryData(otherIdsKey)).toEqual([P4, P3, P2]);
    } finally {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    }
  });

  it("the list on screen, read again while the request ran, loses the deleted row once the deletion is confirmed", async () => {
    const { result } = await renderLoadedLibrary();
    let listedBeforeCommit: string[] = [];
    // Another write's refresh reads the list again before the database
    // commits, which puts P1 back on screen.
    db.beforeRpcAnswer = async () => {
      await client.refetchQueries({ queryKey: LIST_KEY, exact: true });
      listedBeforeCommit = listedIds();
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(listedBeforeCommit).toEqual([P4, P1, P2]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
  });

  it("the list refresh a deletion put off is requested once, not again over the re-read that replaced a read started while the request ran", async () => {
    const { result } = await renderLoadedLibrary();
    const listQuery = client.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!;
    db.listReads = 0;
    let release!: () => void;
    db.listReadGate = new Promise<void>((resolve) => (release = resolve));
    // A refresh of the list is running when the deletion starts: the deletion
    // cancels it, and so owes the list a refresh.
    void client.refetchQueries({ queryKey: LIST_KEY, exact: true });
    // Another write reads the list again while the request runs.
    db.beforeRpcAnswer = () => {
      void client.refetchQueries({ queryKey: LIST_KEY, exact: true });
    };
    const shown: string[][] = [];
    const stopWatching = client.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query === listQuery) shown.push(listedIds());
    });
    try {
      await act(async () => {
        await result.current.single.deletePaper(P1);
      });
      await act(async () => {
        release();
        await db.listReadGate;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => expect(listQuery.state.fetchStatus).toBe("idle"));

      // The refresh before the deletion, the read during the request, and one
      // re-read after the confirmed answer: the owed refresh is that re-read.
      expect(db.listReads).toBe(3);
      expect(listedIds()).toEqual([P4, P2]);
      const removedAt = shown.findIndex((ids) => !ids.includes(P1));
      expect(removedAt).toBeGreaterThanOrEqual(0);
      expect(shown.slice(removedAt).some((ids) => ids.includes(P1))).toBe(false);
      expect(toasts()).toEqual([{ title: "Paper deleted" }]);
    } finally {
      stopWatching();
    }
  });

  it("the list refresh a deletion put off is still requested when the read the pruning replaced was another list's", async () => {
    const { result } = await renderLoadedLibrary();
    const listQuery = client.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!;
    // Another write marked the list on screen stale without reading it; the
    // deletion's removal clears that mark, and so owes the list a refresh.
    await client.invalidateQueries({ queryKey: LIST_KEY, exact: true, refetchType: "none" });
    db.listReads = 0;
    // While the request runs, another filter's list is read, with nothing
    // showing it; that read is still running when the answer arrives.
    const otherListKey = queryKeys.papers.list(USER, { ...FILTER, studyTypes: null }, SORT);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    db.beforeRpcAnswer = () => {
      void client
        .fetchInfiniteQuery<PapersPage>({
          queryKey: otherListKey,
          queryFn: () => gate.then(() => ({ papers: [], hasMore: false })),
          initialPageParam: 0,
        })
        .catch(() => {});
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    await act(async () => {
      release();
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(listQuery.state.fetchStatus).toBe("idle"));

    // The pruning cancelled the other list's read; the list on screen is
    // still read once, for the refresh the deletion owed it.
    expect(db.listReads).toBe(1);
    expect(listQuery.state).toMatchObject({ status: "success", isInvalidated: false });
    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
  });

  it("an unknown total count stays unknown after a confirmed deletion", async () => {
    db.countReadFails = true;
    const { result } = renderLibrary();
    await waitFor(() => expect(client.getQueryState(COUNT_KEY)?.status).toBe("error"));
    await waitFor(() => expect(client.getQueryState(LIST_KEY)?.status).toBe("success"));

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    // The library size was never observed, so a delta has nothing to apply to:
    // no number is written, and no zero can be mistaken for an empty library.
    expect(client.getQueryData(COUNT_KEY)).toBeUndefined();
    expect(client.getQueryState(COUNT_KEY)?.dataUpdateCount).toBe(0);
    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
  });

  it("a count that changed while the request ran is re-read, not lowered twice", async () => {
    const { result } = await renderLoadedLibrary();
    db.beforeRpcAnswer = async () => {
      // A refetch lands mid-request, already showing the deletion.
      db.rows.delete(P1);
      await client.refetchQueries({ queryKey: COUNT_KEY, exact: true });
      db.rows.set(P1, { id: P1, user_id: USER, title: "One", study_type: "RCT" });
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    await waitFor(() => expect(counts().total).toBe(3));
  });

  it("aims at the list on screen while a filter change is still resolving", async () => {
    const view = await renderLoadedLibrary();
    // The new filter's ids are still loading: usePapers keeps the previous key.
    const resolving: ServerFilterParams = { ...FILTER, filterPaperIds: undefined, yearFrom: 2020 };
    view.rerender({ filter: resolving, userId: USER });
    // The row leaves the list on screen before the database answers; at the
    // end, every cached list loses it anyway, so only this moment shows which
    // list the deletion aimed at.
    let listedBeforeAnswer: string[] = [];
    db.beforeRpcAnswer = () => {
      listedBeforeAnswer = listedIds();
    };

    await act(async () => {
      await view.result.current.single.deletePaper(P1);
    });

    expect(listedBeforeAnswer).toEqual([P4, P2]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(client.getQueryData(FILTERED_IDS_KEY)).toEqual([P4, P2]);
  });
});

// ── E. Legacy compatibility ───────────────────────────────────────────────

describe("E. the pre-migration path", () => {
  beforeEach(() => {
    db.rpcMode = "reject";
    db.rpcError = missingRpcError;
  });

  it("still deletes on a genuinely missing schema, and re-reads the counts it cannot confirm", async () => {
    db.attachments = [{ paper_id: P1, file_path: `${USER}/${P1}/a.pdf` }];
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    expect(mockStorageRemove).toHaveBeenCalledWith([`${USER}/${P1}/a.pdf`]);
    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
    await waitFor(() => expect(counts()).toEqual({ total: 3, filtered: 2 }));
  });

  it("an attachment read that fails sends no DELETE and restores the row", async () => {
    db.attachmentsReadFails = true;
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(db.legacyDeletes).toBe(0);
    expect(stored()).toEqual([P1, P2, P3, P4]);
    await waitFor(() => expect(listedIds()).toEqual([P4, P1, P2]));
    expect(toasts()).toEqual([{ title: "Error deleting paper", description: "permission denied", variant: "destructive" }]);
  });

  it("a refused DELETE restores the row and touches no file", async () => {
    db.attachments = [{ paper_id: P1, file_path: `${USER}/${P1}/a.pdf` }];
    db.legacyDeleteCommits = false;
    db.legacyDeleteResult = { error: { code: "42501", message: "permission denied for table papers" } };
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(db.legacyDeletes).toBe(1);
    expect(mockStorageRemove).not.toHaveBeenCalled();
    await waitFor(() => expect(listedIds()).toEqual([P4, P1, P2]));
    expect(toasts()[0]).toEqual(expect.objectContaining({ title: "Error deleting paper", variant: "destructive" }));
  });

  it("an unconfirmed DELETE is reconciled, sends nothing again, and never removes files", async () => {
    db.attachments = [{ paper_id: P1, file_path: `${USER}/${P1}/a.pdf` }];
    db.legacyDeleteResult = { error: { code: "", message: "TypeError: Failed to fetch" } };
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(stored()).toEqual([P2, P3, P4]);
    expect(db.legacyDeletes).toBe(1);
    expect(deleteRequests()).toHaveLength(1);
    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(listedIds()).toEqual([P4, P2]);
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description:
          "Your library has been refreshed, and this paper is no longer in it. Its attachment files may not have been removed.",
      },
    ]);
  });

  it("a lost bulk answer never falls back to the legacy DELETE or reads attachments", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderLoadedLibrary();

    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P1, P2]);
    });

    expect(db.legacyDeletes).toBe(0);
    expect(mockFrom).not.toHaveBeenCalledWith("paper_attachments");
  });
});

// ── F. The session guard ──────────────────────────────────────────────────

describe("F. after sign-out or a change of user", () => {
  it("an answer arriving after the Dashboard unmounted shows nothing and writes nothing", async () => {
    db.rpcMode = "commit-lost";
    const view = await renderLoadedLibrary();
    db.beforeRpcAnswer = () => {
      db.sessionUser = null;
      view.unmount();
    };

    await act(async () => {
      await view.result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([]);
    // No reconciliation reads under the signed-out session.
    expect(mockGetSession).not.toHaveBeenCalled();
    // The old user's caches are only marked stale.
    expect(client.getQueryState(LIST_KEY)?.isInvalidated).toBe(true);
    expectNoSecondDeletion();
  });

  it("a change of user mid-request abandons the operation", async () => {
    db.rpcMode = "commit-lost";
    const view = await renderLoadedLibrary();
    let answer!: () => void;
    db.beforeRpcAnswer = () => new Promise<void>((resolve) => (answer = resolve));

    let pending!: Promise<void>;
    act(() => {
      pending = view.result.current.single.deletePaper(P1);
    });
    await waitFor(() => expect(deleteRequests()).toHaveLength(1));
    // Another account takes over the hook while the request is in flight.
    act(() => {
      view.rerender({ filter: FILTER, userId: "user-2" });
    });
    await act(async () => {
      answer();
      await pending;
    });

    expect(toasts()).toEqual([]);
    expect(mockGetSession).not.toHaveBeenCalled();
    expectNoSecondDeletion();
  });

  it("a sign-out during a confirmed deletion's cleanup drain skips only the toast: its cache writes were already made", async () => {
    const view = await renderLoadedLibrary();
    let drains = 0;
    db.duringCleanupDrain = () => {
      drains += 1;
      db.sessionUser = null;
      view.unmount();
    };

    await act(async () => {
      await view.result.current.single.deletePaper(P1);
    });

    expect(drains).toBe(1);
    expect(toasts()).toEqual([]);
    expect(stored()).toEqual([P2, P3, P4]);
    expect(listedIds()).toEqual([P4, P2]);
    expect(counts()).toEqual({ total: 3, filtered: 2 });
    expect(client.getQueryData(FILTERED_IDS_KEY)).toEqual([P4, P2]);
    // Nothing was marked stale on the way out, as an abandoned deletion would.
    expect([LIST_KEY, COUNT_KEY, FILTERED_COUNT_KEY, FILTERED_IDS_KEY].map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

// ── G. The restore guard's cache watcher ──────────────────────────────────

/** Count the QueryCache subscriptions opened from now on, and which are still open. */
function watchSubscriptions() {
  const cache = client.getQueryCache();
  const subscribe = cache.subscribe.bind(cache);
  const opened: { closed: boolean }[] = [];
  vi.spyOn(cache, "subscribe").mockImplementation((listener) => {
    const entry = { closed: false };
    opened.push(entry);
    const unsubscribe = subscribe(listener);
    return () => {
      entry.closed = true;
      unsubscribe();
    };
  });
  return { opened: () => opened.length, open: () => opened.filter((entry) => !entry.closed).length };
}

describe("G. the restore guard's cache watcher", () => {
  it("is open while each request runs and removed after confirmed, refused and unconfirmed deletions", async () => {
    const { result } = await renderLoadedLibrary();
    const subscriptions = watchSubscriptions();
    const openWhileRequestRan: number[] = [];
    db.beforeRpcAnswer = () => {
      openWhileRequestRan.push(subscriptions.open());
    };

    // Confirmed.
    await act(async () => {
      await result.current.single.deletePaper(P1);
    });
    // Refused.
    db.rpcMode = "reject";
    db.rpcError = { code: "42501", message: "permission denied" };
    await act(async () => {
      await result.current.single.deletePaper(P2);
    });
    // Unconfirmed, and the exact-ID read fails.
    db.rpcMode = "commit-lost";
    db.exactReadFails = true;
    await act(async () => {
      await result.current.bulk.bulkDeletePapers([P4]);
    });
    // Unconfirmed, and both reads succeed.
    db.exactReadFails = false;
    await act(async () => {
      await result.current.single.deletePaper(P2);
    });

    expect(toasts().map((t) => t.title)).toEqual([
      "Paper deleted",
      "Error deleting paper",
      "Deletion could not be confirmed",
      "Deletion could not be confirmed",
    ]);
    expect(stored()).toEqual([P3]);
    // One watcher was open while each request ran, and none outlives its deletion.
    expect(openWhileRequestRan).toEqual([1, 1, 1, 1]);
    expect(subscriptions.open()).toBe(0);
  });

  it("is removed after a deletion on the pre-migration path", async () => {
    db.rpcMode = "reject";
    db.rpcError = missingRpcError;
    const { result } = await renderLoadedLibrary();
    const subscriptions = watchSubscriptions();
    let openWhileRequestRan = -1;
    db.beforeRpcAnswer = () => {
      openWhileRequestRan = subscriptions.open();
    };

    await act(async () => {
      await result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([{ title: "Paper deleted" }]);
    expect(db.legacyDeletes).toBe(1);
    expect(openWhileRequestRan).toBe(1);
    expect(subscriptions.open()).toBe(0);
  });

  it("is removed when the operation is abandoned after the Dashboard unmounts", async () => {
    db.rpcMode = "commit-lost";
    const view = await renderLoadedLibrary();
    const subscriptions = watchSubscriptions();
    let openWhileRequestRan = -1;
    db.beforeRpcAnswer = () => {
      openWhileRequestRan = subscriptions.open();
      db.sessionUser = null;
      view.unmount();
    };

    await act(async () => {
      await view.result.current.single.deletePaper(P1);
    });

    expect(toasts()).toEqual([]);
    expect(openWhileRequestRan).toBe(1);
    expect(subscriptions.open()).toBe(0);
  });
});

// ── H. The reconciliation's own cache watch ───────────────────────────────

describe("H. the reconciliation's own cache watch", () => {
  /** Copy for the hook alone; every toast checked here uses the shared copy. */
  const COPY: PaperDeletionCopy = {
    deletedTitle: "deleted",
    failedTitle: "failed",
    failedDescription: "failed",
    heldTitle: "held",
    heldDescription: "held",
    reconciledAbsent: "absent",
    reconciledPresent: "present",
    reconciledPartial: () => "partial",
    attachmentsMayRemain: "attachments",
  };

  /** The library on screen and the deletion hook itself, with a short reconciliation deadline. */
  async function renderDeletion(reconciliationTimeoutMs: number) {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
    const view = renderHook(
      () => {
        useLibrary(FILTER, USER);
        return usePaperDeletion(USER, FILTER, SORT, { reconciliationTimeoutMs });
      },
      { wrapper },
    );
    await waitFor(() => {
      for (const key of [LIST_KEY, COUNT_KEY, FILTERED_COUNT_KEY, FILTERED_IDS_KEY]) {
        expect(client.getQueryState(key)?.status).toBe("success");
      }
    });
    return view;
  }

  it("ends at the deadline while the library re-read still runs; its late answer adds no toast or request", async () => {
    db.rpcMode = "commit-lost";
    const { result } = await renderDeletion(250);
    const subscriptions = watchSubscriptions();
    let releaseCount!: () => void;
    db.beforeRpcAnswer = () => {
      // From here on, the total count's reads answer only when released.
      db.countReadGate = new Promise<void>((resolve) => (releaseCount = resolve));
    };

    let outcome: PaperDeletionOutcome | undefined;
    await act(async () => {
      outcome = await result.current.deletePapers([P1], COPY);
    });

    expect(outcome).toBe("unreconciled");
    expect(toasts()).toEqual([
      {
        title: "Deletion could not be confirmed",
        description: "Your library could not be refreshed. Reload the page before you try again.",
        variant: "destructive",
      },
    ]);
    // The count's re-read still runs, yet both watches have ended: the restore
    // guard's and the reconciliation's.
    expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("fetching");
    expect(subscriptions.opened()).toBe(2);
    expect(subscriptions.open()).toBe(0);

    // The late answer lands in its own query, and changes nothing else.
    await act(async () => {
      releaseCount();
    });
    await waitFor(() => expect(client.getQueryState(COUNT_KEY)?.fetchStatus).toBe("idle"));
    expect(counts().total).toBe(3);
    expect(toasts()).toHaveLength(1);
    expect(subscriptions.opened()).toBe(2);
    expect(subscriptions.open()).toBe(0);
    expectNoSecondDeletion();
  });
});
