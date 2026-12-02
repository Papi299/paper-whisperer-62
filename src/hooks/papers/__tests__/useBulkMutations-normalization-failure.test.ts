import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

/**
 * A normalization failure in the real importers (NORMALIZATION-WORKER-LIFECYCLE-001A).
 *
 * `bulkImportPapers` and `bulkImportFromParsedData` run for real, with the real
 * `useNormalizationWorker` and the committed Worker module behind the bridge,
 * which scripts how each Worker it creates behaves: its script missing (as for
 * an asset a release deleted), silent, or answering one result short. Besides
 * the transport (the metadata Edge call and the Supabase RPCs), the toast hook,
 * the query client and the paper cache helpers are stubs.
 *
 * A failed or stalled normalization must end the run before any RPC (nothing
 * inserted, nothing assigned), with progress complete, every item failed and
 * the "Normalization failed" toast; and the same importers must import
 * normally on the next run, on a fresh Worker.
 */

const { mockRpc, mockFetchPaperMetadata, mockToast, mockInvalidateAndRefetch } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockFetchPaperMetadata: vi.fn(),
  mockToast: vi.fn(),
  mockInvalidateAndRefetch: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mockRpc, from: vi.fn() } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("../usePaperCacheHelpers", () => ({
  usePaperCacheHelpers: () => ({
    snapshotCache: vi.fn(() => ({})),
    rollbackCache: vi.fn(),
    cancelQueries: vi.fn(),
    updatePapersCache: vi.fn(),
    adjustCount: vi.fn(),
    adjustFilteredCount: vi.fn(),
    removeStaleListCaches: vi.fn(),
    invalidateAndRefetch: mockInvalidateAndRefetch,
    invalidateJunctionCaches: vi.fn(),
  }),
}));
vi.mock("@/lib/fetchPaperMetadataEdge", () => ({
  fetchPaperMetadata: (...args: unknown[]) => mockFetchPaperMetadata(...args),
}));

import { useBulkMutations, type BulkImportOptions } from "../useBulkMutations";
import { normalizationDeadlineMs } from "@/hooks/useNormalizationWorker";
import type { NormalizationConfig, RawPaperData } from "@/lib/normalizePaperData";
import type { PaperMetadata } from "@/types/database";
import type { BulkImportOutcome, ServerFilterParams, ServerSortParams } from "../types";
import { pubmedRecord } from "@/lib/__tests__/fixtures/edgeMetadataRecords";
import {
  installNormalizationWorkerBridge,
  type NormalizationWorkerBridge,
} from "@/hooks/__tests__/fixtures/normalizationWorkerBridge";

const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: null, sortAscending: null };
const CONFIG: NormalizationConfig = {
  synonymLookup: { "heart attack": "Myocardial Infarction" },
  poolStudyTypes: [],
  poolKeywords: ["Exercise", "Sleep"],
  synonymGroups: [],
};
/** Assignments requested for every run, so "nothing assigned" is not vacuous. */
const ASSIGN: BulkImportOptions = { targetProjectIds: ["project-1"], targetTagIds: ["tag-1"] };

const COULD_NOT_COMPLETE =
  "Paper normalization could not complete. You can try the import again; if it keeps failing, refresh the page.";
const NOT_IN_TIME =
  "Paper normalization did not finish in time. You can try the import again; if it keeps failing, refresh the page.";

let bridge: NormalizationWorkerBridge;
let nextPaper = 0;

beforeAll(async () => {
  bridge = await installNormalizationWorkerBridge();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  bridge.scriptWorkers();
  mockRpc.mockReset();
  mockFetchPaperMetadata.mockReset();
  mockToast.mockReset();
  mockInvalidateAndRefetch.mockReset();
  mockRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "safe_bulk_insert_papers") {
      const chunk = args.p_papers as unknown[];
      return { data: chunk.map((_, index) => ({ index, id: `paper-${nextPaper++}`, status: "inserted" })), error: null };
    }
    if (name === "bulk_set_paper_projects" || name === "bulk_set_paper_tags") return { data: null, error: null };
    throw new Error(`unexpected RPC ${name}`);
  });
});

const rpcNames = () => mockRpc.mock.calls.map(([name]) => name as string);

function edgeRecords(count: number, from = 0): PaperMetadata[] {
  return Array.from({ length: count }, (_, i) =>
    pubmedRecord({
      pmid: String(39_000_100 + from + i),
      title: `Worker lifecycle paper ${from + i}`,
      abstract: "Exercise and sleep after a heart attack.",
      keywords: ["R&amp;amp;D", "heart attack"],
    }),
  );
}

function fileRecords(count: number): RawPaperData[] {
  return Array.from({ length: count }, (_, i) => ({
    title: `Worker lifecycle file paper ${i}`,
    authors: ["Ng, Q"],
    year: 2024,
    journal: "Journal of Fixtures",
    pmid: null,
    doi: `10.5555/w1a.file.${i}`,
    abstract: "Exercise and sleep.",
    keywords: ["heart attack"],
    mesh_terms: [],
    substances: [],
    study_type: null,
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
  }));
}

function renderImporters() {
  return renderHook(() => useBulkMutations("user-1", [], [], [], CONFIG, FILTERS, SORT)).result;
}

type Importers = ReturnType<typeof renderImporters>;
type IdProgress = [number, number, string[], string[], string[]];
type FileProgress = [number, number, number, number, number];

/** Start an Import IDs / PubMed / Consensus run; `done` settles when the importer returns. */
function startIdImport(result: Importers, records: PaperMetadata[]) {
  mockFetchPaperMetadata.mockResolvedValueOnce(structuredClone(records));
  const progress: IdProgress[] = [];
  const done = result.current.bulkImportPapers(
    records.map((record) => record.identifier),
    (...args) => {
      progress.push(structuredClone(args));
    },
    ASSIGN,
  );
  return { done, progress };
}

function startFileImport(result: Importers, papers: RawPaperData[]) {
  const progress: FileProgress[] = [];
  const done = result.current.bulkImportFromParsedData(
    papers,
    (...args) => {
      progress.push(args);
    },
    ASSIGN,
  );
  return { done, progress };
}

/** Wait for a run that should settle promptly; a run that hangs fails here rather than at the test timeout. */
async function finish<T>(done: Promise<T>): Promise<T> {
  let settled = false;
  let value: T;
  void done.then((result) => {
    settled = true;
    value = result;
  });
  await act(async () => {
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3_000))]);
  });
  expect(settled, "the import settled").toBe(true);
  return value!;
}

function expectFailedIdRun(outcome: BulkImportOutcome | undefined, progress: IdProgress[], records: PaperMetadata[]) {
  const identifiers = records.map((record) => record.identifier);
  expect(outcome!.items).toEqual(identifiers.map((identifier) => ({ identifier, status: "failed" })));
  expect(outcome!.inserted).toEqual({ projects: "not-requested", tags: "not-requested" });
  expect(progress.at(-1)).toEqual([identifiers.length, identifiers.length, [], [], identifiers]);
}

describe("a Worker whose script does not load", () => {
  it("provider import: no RPC at all, every identifier failed once, progress complete; the next import succeeds on a fresh Worker", async () => {
    const result = renderImporters();
    const created = bridge.workersCreated();
    const terminated = bridge.workersTerminated();
    const records = edgeRecords(11);

    bridge.scriptWorkers("missing-script");
    const failed = startIdImport(result, records);
    expectFailedIdRun(await finish(failed.done), failed.progress, records);
    expect(rpcNames()).toEqual([]);
    expect(mockInvalidateAndRefetch).not.toHaveBeenCalled();
    expect(mockToast.mock.calls).toEqual([[{ title: "Normalization failed", description: COULD_NOT_COMPLETE, variant: "destructive" }]]);
    expect(bridge.workersCreated() - created).toBe(1);
    expect(bridge.workersTerminated() - terminated).toBe(1);

    mockToast.mockClear();
    const retried = startIdImport(result, records);
    const outcome = await finish(retried.done);
    expect(bridge.workersCreated() - created).toBe(2);
    expect(rpcNames()).toEqual(["safe_bulk_insert_papers", "bulk_set_paper_projects", "bulk_set_paper_tags"]);
    expect(outcome!.items.map((item) => item.status)).toEqual(Array(11).fill("inserted"));
    expect(outcome!.inserted).toEqual({ projects: "applied", tags: "applied" });
    const [, args] = mockRpc.mock.calls[0] as [string, { p_papers: { title: string; raw_keywords: string[] }[] }];
    expect(args.p_papers.map((row) => row.title)).toEqual(records.map((record) => record.title));
    expect(args.p_papers[0].raw_keywords).toEqual(["R&amp;D", "heart attack"]);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Bulk import complete" }));
  });

  it("file import: no RPC at all, every record failed, progress complete; the next import succeeds on a fresh Worker", async () => {
    const result = renderImporters();
    const created = bridge.workersCreated();
    const papers = fileRecords(12);

    bridge.scriptWorkers("missing-script");
    const failed = startFileImport(result, papers);
    expect(await finish(failed.done)).toBeUndefined();
    expect(failed.progress).toEqual([[0, 12, 0, 0, 0], [12, 12, 0, 0, 12]]);
    expect(rpcNames()).toEqual([]);
    expect(mockInvalidateAndRefetch).not.toHaveBeenCalled();
    expect(mockToast.mock.calls).toEqual([[{ title: "Normalization failed", description: COULD_NOT_COMPLETE, variant: "destructive" }]]);

    mockToast.mockClear();
    const retried = startFileImport(result, papers);
    await finish(retried.done);
    expect(bridge.workersCreated() - created).toBe(2);
    expect(rpcNames()).toEqual(["safe_bulk_insert_papers", "bulk_set_paper_projects", "bulk_set_paper_tags"]);
    expect(retried.progress.at(-1)).toEqual([12, 12, 12, 0, 0]);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "File import complete" }));
  });

  it("a second failure settles too: two failed runs on the same importers, then a successful one", async () => {
    const result = renderImporters();
    const created = bridge.workersCreated();
    const records = edgeRecords(11, 100);

    bridge.scriptWorkers("missing-script", "missing-script");
    for (let run = 0; run < 2; run++) {
      const failed = startIdImport(result, records);
      expectFailedIdRun(await finish(failed.done), failed.progress, records);
    }
    expect(rpcNames()).toEqual([]);
    expect(mockToast).toHaveBeenCalledTimes(2);

    const retried = startIdImport(result, records);
    const outcome = await finish(retried.done);
    expect(outcome!.items.every((item) => item.status === "inserted")).toBe(true);
    expect(bridge.workersCreated() - created).toBe(3);
  });
});

describe("a Worker that never answers", () => {
  it("the import waits for the deadline, then fails the same way, writing nothing", async () => {
    vi.useFakeTimers();
    try {
      const result = renderImporters();
      const records = edgeRecords(11, 200);
      const requests = bridge.requests.length;
      bridge.scriptWorkers("silent");
      const run = startIdImport(result, records);
      let settled = false;
      void run.done.then(() => {
        settled = true;
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(normalizationDeadlineMs(11) - 1);
      });
      expect(bridge.requests.length - requests).toBe(1);
      expect(settled).toBe(false);
      expect(run.progress.at(-1)).toEqual([7, 11, [], [], []]);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(settled).toBe(true);
      expectFailedIdRun(await run.done, run.progress, records);
      expect(rpcNames()).toEqual([]);
      expect(mockToast.mock.calls).toEqual([[{ title: "Normalization failed", description: NOT_IN_TIME, variant: "destructive" }]]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a reply with the wrong number of results", () => {
  it("is never inserted: the run fails before any RPC", async () => {
    const result = renderImporters();
    const records = edgeRecords(11, 300);
    bridge.scriptWorkers("short-reply");
    const run = startIdImport(result, records);
    expectFailedIdRun(await finish(run.done), run.progress, records);
    expect(rpcNames()).toEqual([]);
    expect(mockToast.mock.calls).toEqual([[{ title: "Normalization failed", description: COULD_NOT_COMPLETE, variant: "destructive" }]]);
  });
});
