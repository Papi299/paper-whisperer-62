import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";

/**
 * ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001 — bulk paper deletion.
 *
 * Same rules as the single delete, and deliberately the same RPC: bulk passes
 * the whole selection, single passes a one-element array. What is specific to
 * this path is the count in the toast, which must stay truthful — the RPC
 * validates every id before mutating anything, so the operation is
 * all-or-nothing and `Deleted N paper(s)` is either right or never shown.
 *
 * PAPERLUME-PAPER-DELETION-RELIABILITY-001C: asserted on a real QueryClient's
 * rows and counts rather than on spies of the cache helpers (see the single
 * delete's suite for why).
 */

const { mockFrom, mockRpc, mockStorageRemove, state, resetSupabase } = vi.hoisted(() => {
  const state = {
    rpcResult: { data: [{ deleted_count: 3, queued_count: 0 }] as unknown, error: null as unknown },
    attachmentsResult: { data: [] as { file_path: string }[], error: null as unknown },
    legacyDeleteResult: { error: null as unknown },
    cleanupPages: [{ data: [] as unknown[], error: null as unknown }],
    cleanupCursor: 0,
    legacyDeleteIn: [] as [string, unknown][],
    legacyDeleteEq: [] as [string, unknown][],
  };

  const mockStorageRemove = vi.fn(async (_paths: string[]) => ({ data: null, error: null as unknown }));
  const mockRpc = vi.fn(async () => state.rpcResult);

  const mockFrom = vi.fn((table: string) => {
    if (table === "paper_attachments") {
      const chain = { select: () => chain, in: async () => state.attachmentsResult };
      return chain;
    }
    if (table === "attachment_cleanup_queue") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => {
          const page = state.cleanupPages[Math.min(state.cleanupCursor, state.cleanupPages.length - 1)];
          state.cleanupCursor += 1;
          return page;
        },
        delete: () => chain,
        in: async () => ({ error: null }),
      };
      return chain;
    }
    const deleteChain = {
      in: (column: string, values: unknown) => {
        state.legacyDeleteIn.push([column, values]);
        return deleteChain;
      },
      eq: (column: string, value: unknown) => {
        state.legacyDeleteEq.push([column, value]);
        return deleteChain;
      },
      then: (onF: (v: unknown) => unknown, onR?: (r: unknown) => unknown) =>
        Promise.resolve(state.legacyDeleteResult).then(onF, onR),
    };
    return { delete: () => deleteChain, select: () => ({ eq: vi.fn() }) };
  });

  return {
    mockFrom,
    mockRpc,
    mockStorageRemove,
    state,
    resetSupabase: () => {
      state.rpcResult = { data: [{ deleted_count: 3, queued_count: 0 }], error: null };
      state.attachmentsResult = { data: [], error: null };
      state.legacyDeleteResult = { error: null };
      state.cleanupPages = [{ data: [], error: null }];
      state.cleanupCursor = 0;
      state.legacyDeleteIn = [];
      state.legacyDeleteEq = [];
    },
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mockFrom, rpc: mockRpc, storage: { from: () => ({ remove: mockStorageRemove }) } },
}));

const mockToast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));

vi.mock("@/hooks/useNormalizationWorker", () => ({
  useNormalizationWorker: () => ({ normalize: vi.fn(async (p: unknown[]) => p) }),
}));

import { useBulkMutations } from "../useBulkMutations";
import { resetAttachmentCleanupAvailabilityForTests } from "@/lib/attachmentCleanupAvailability";
import { queryKeys } from "@/lib/queryKeys";
import type { PapersPage, RawPaperWithJunctions, ServerFilterParams, ServerSortParams } from "../types";

const USER = "11111111-1111-1111-1111-111111111111";
const IDS = ["paper-1", "paper-2", "paper-3"];
const PATH = `${USER}/paper-1/a.pdf`;

const filters: ServerFilterParams = {
  filterPaperIds: null,
  yearFrom: null,
  yearTo: null,
  studyTypes: [],
  notesPresence: "all",
};
const sort: ServerSortParams = { sortColumn: "year", sortAscending: true };

const missingRpcError = {
  code: "PGRST202",
  message:
    "Could not find the function public.delete_papers_with_attachment_cleanup(p_paper_ids) in the schema cache",
};

const LIST_KEY = queryKeys.papers.list(USER, filters, sort);
const COUNT_KEY = queryKeys.papers.count(USER);
const FILTERED_COUNT_KEY = queryKeys.papers.filteredCount(USER, filters);

function row(id: string): RawPaperWithJunctions {
  return { id, user_id: USER, title: id, tagIds: [], projectIds: [] } as unknown as RawPaperWithJunctions;
}

let queryClient: QueryClient;

/** The library on screen: the three selected papers and one more; 10 in all, 4 matching the filter. */
function seedCache() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData<InfiniteData<PapersPage>>(LIST_KEY, {
    pages: [{ papers: [...IDS, "paper-4"].map(row), hasMore: false }],
    pageParams: [0],
  });
  queryClient.setQueryData(COUNT_KEY, 10);
  queryClient.setQueryData(FILTERED_COUNT_KEY, 4);
}

function listedIds(): string[] {
  return (queryClient.getQueryData<InfiniteData<PapersPage>>(LIST_KEY)?.pages ?? []).flatMap((p) => p.papers.map((r) => r.id));
}

function counts() {
  return { total: queryClient.getQueryData<number>(COUNT_KEY), filtered: queryClient.getQueryData<number>(FILTERED_COUNT_KEY) };
}

function renderBulk() {
  return renderHook(() => useBulkMutations(USER, [], [], [], undefined, filters, sort), {
    wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children),
  });
}

function deleteToast() {
  const call = mockToast.mock.calls.find(
    (c) => typeof (c[0] as { title?: string })?.title === "string"
      && /^(Deleted \d+ paper\(s\)|Error deleting papers)$/.test((c[0] as { title: string }).title),
  );
  return call?.[0] as { title: string; description?: string; variant?: string } | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetSupabase();
  resetAttachmentCleanupAvailabilityForTests();
  mockStorageRemove.mockResolvedValue({ data: null, error: null });
  seedCache();
});

describe("bulkDeletePapers — the durable path", () => {
  it("hands the whole selection to the same RPC the single delete uses", async () => {
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(mockRpc).toHaveBeenCalledWith("delete_papers_with_attachment_cleanup", {
      p_paper_ids: IDS,
    });
    expect(state.legacyDeleteIn).toEqual([]);
    expect(deleteToast()).toEqual({ title: "Deleted 3 paper(s)" });
    expect(listedIds()).toEqual(["paper-4"]);
    expect(counts()).toEqual({ total: 7, filtered: 1 });
  });

  it("keeps the count truthful and does not restore papers when cleanup fails", async () => {
    state.cleanupPages = [{ data: [{ id: "job-1", file_path: PATH }], error: null }];
    mockStorageRemove.mockResolvedValue({ data: null, error: { message: "storage unavailable" } });
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(listedIds()).toEqual(["paper-4"]);
    expect(counts()).toEqual({ total: 7, filtered: 1 });
    const toast = deleteToast();
    expect(toast?.title).toBe("Deleted 3 paper(s)");
    expect(toast?.description).toMatch(/cleanup is pending and will retry automatically/i);
    expect(toast?.variant).toBeUndefined();
  });

  it("rolls back and reports failure when the RPC rejects the selection", async () => {
    // One foreign id among owned ids rejects the whole call server-side, which
    // is why the count above can be trusted: there is no partial outcome.
    state.rpcResult = { data: null, error: { code: "P0001", message: "do not belong to the caller" } };
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(listedIds()).toEqual([...IDS, "paper-4"]);
    expect(counts()).toEqual({ total: 10, filtered: 4 });
    expect(deleteToast()).toEqual(
      expect.objectContaining({ title: "Error deleting papers", variant: "destructive" }),
    );
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("does nothing at all for an empty selection", async () => {
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers([]);
    });

    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe("bulkDeletePapers — the pre-migration path", () => {
  beforeEach(() => {
    state.rpcResult = { data: null, error: missingRpcError };
  });

  it("falls back and still reports the count", async () => {
    state.attachmentsResult = { data: [{ file_path: PATH }], error: null };
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(state.legacyDeleteIn).toEqual([["id", IDS]]);
    expect(state.legacyDeleteEq).toEqual([["user_id", USER]]);
    expect(mockStorageRemove).toHaveBeenCalledWith([PATH]);
    expect(deleteToast()).toEqual({ title: "Deleted 3 paper(s)" });
  });

  it("observes a RETURNED Storage error rather than swallowing it", async () => {
    state.attachmentsResult = { data: [{ file_path: PATH }], error: null };
    mockStorageRemove.mockResolvedValue({ data: null, error: { message: "storage unavailable" } });
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(listedIds()).toEqual(["paper-4"]);
    expect(deleteToast()?.description).toMatch(/could not be removed/i);
  });

  it("rolls back when the database refuses the fallback delete", async () => {
    state.legacyDeleteResult = { error: { code: "42501", message: "permission denied" } };
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(listedIds()).toEqual([...IDS, "paper-4"]);
    expect(counts()).toEqual({ total: 10, filtered: 4 });
    expect(deleteToast()?.variant).toBe("destructive");
  });
});

/**
 * EVIDENCE-RECORDS-001C1 — a selected paper has a study record (a link made
 * after the confirmation's check). The key refuses the whole call: nothing was
 * deleted, and the refusal is explained by the constraint's name only.
 */
describe("bulkDeletePapers — a study record holds a selected paper", () => {
  const heldError = {
    code: "23503",
    message:
      'update or delete on table "papers" violates foreign key constraint "evidence_study_reports_paper_fkey" on table "evidence_study_reports"',
  };

  function studyToast() {
    const call = mockToast.mock.calls.find((c) => (c[0] as { title?: string })?.title === "Papers not deleted");
    return call?.[0] as { title: string; description?: string; variant?: string } | undefined;
  }

  it("rolls back every paper and says nothing was deleted", async () => {
    state.rpcResult = { data: null, error: heldError };
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(listedIds()).toEqual([...IDS, "paper-4"]);
    expect(counts()).toEqual({ total: 10, filtered: 4 });
    expect(studyToast()).toEqual({
      title: "Papers not deleted",
      description: expect.stringMatching(/nothing was deleted/i),
      variant: "destructive",
    });
    expect(deleteToast()).toBeUndefined();
    expect(state.legacyDeleteIn).toEqual([]);
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("keeps the existing handling for an unrelated foreign-key violation", async () => {
    state.rpcResult = {
      data: null,
      error: { code: "23503", message: 'violates foreign key constraint "paper_projects_paper_id_fkey" on table "paper_projects"' },
    };
    const { result } = renderBulk();

    await act(async () => {
      await result.current.bulkDeletePapers(IDS);
    });

    expect(studyToast()).toBeUndefined();
    expect(deleteToast()).toEqual(expect.objectContaining({ title: "Error deleting papers", variant: "destructive" }));
  });
});
