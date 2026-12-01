import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

/**
 * Manual entry and the canonical pre-enrichment keywords (Q3-PR2, F03).
 *
 * The real `addPaperManually`, the real `useNormalizationWorker` (one record,
 * so the main thread) and the real `normalizePaperData`; only Supabase is
 * replaced. The captured insert, after a JSON round trip, is the stored row.
 */

const { mockFrom, mockInsert, mockMaybeSingle } = vi.hoisted(() => {
  const mockMaybeSingle = vi.fn(async () => ({ data: null, error: null }));
  const preflight = { eq: () => preflight, limit: () => ({ maybeSingle: mockMaybeSingle }) };
  const mockInsert = vi.fn((_row: Record<string, unknown>) => ({
    select: () => ({ single: async () => ({ data: { id: "manual-1" }, error: null }) }),
  }));
  const mockFrom = vi.fn(() => ({ insert: mockInsert, select: () => preflight }));
  return { mockFrom, mockInsert, mockMaybeSingle };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mockFrom, rpc: vi.fn() } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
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
    invalidateAndRefetch: vi.fn(),
  }),
}));

import { usePaperMutations } from "../usePaperMutations";
import { computeEnrichedKeywords, type NormalizationConfig } from "@/lib/normalizePaperData";
import type { ServerFilterParams, ServerSortParams } from "../types";

const C = (...codePoints: number[]) => String.fromCodePoint(...codePoints);
const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: null, sortAscending: null };
const CONFIG: NormalizationConfig = {
  synonymLookup: { "heart attack": "Myocardial Infarction", "r&d": "Research and Development" },
  poolStudyTypes: [],
  poolKeywords: ["Exercise"],
  synonymGroups: [],
};

/** Every key the insert carries; anything else would reach PostgREST. */
const INSERT_KEYS = [
  "abstract", "author_provenance", "authors", "doi", "drive_url", "journal", "journal_url", "keywords", "mesh_terms",
  "pmid", "pubmed_url", "raw_keywords", "raw_study_type", "study_type", "substances", "title", "user_id", "year",
];

const FORM = {
  title: "  A &amp; B.  ",
  authors: "Ng &amp; Co, Smith",
  year: "2024",
  journal: "J &amp; J",
  pmid: "",
  doi: " https://doi.org/10.5555/Q3PR2.MANUAL ",
  abstract: "Exercise &amp; diet.",
  keywords: "R&amp;D, Heart Attack, heart attack, Heart Attack, &alpha;-synuclein, P&#xe9;rez, ",
  driveUrl: "",
};
const TYPED = ["R&D", "Heart Attack", "heart attack", "Heart Attack", "&alpha;-synuclein", `P${C(0xe9)}rez`];

async function addManually(config: NormalizationConfig | null) {
  const { result } = renderHook(() => usePaperMutations("user-1", [], [], [], config ?? undefined, FILTERS, SORT));
  mockInsert.mockClear();
  await act(async () => {
    expect(await result.current.addPaperManually({ ...FORM })).toBe(true);
  });
  expect(mockInsert).toHaveBeenCalledTimes(1);
  const sent = mockInsert.mock.calls[0][0];
  expect(Object.keys(sent).sort()).toEqual(INSERT_KEYS);
  expect(sent).not.toHaveProperty("acquisition");
  return JSON.parse(JSON.stringify(sent)) as Record<string, unknown> & { keywords: string[]; raw_keywords: string[]; title: string; abstract: string | null };
}

beforeEach(() => {
  mockMaybeSingle.mockClear();
});

describe("manual entry", () => {
  it("stores raw_keywords as the typed elements decoded once, exactly the array enrichment received", async () => {
    const row = await addManually(CONFIG);
    expect(row.raw_keywords).toEqual(TYPED);
    expect(row.keywords).toEqual(computeEnrichedKeywords(TYPED, row.title, row.abstract, CONFIG));
    expect(row.keywords).toEqual(["Research and Development", "Myocardial Infarction", "&alpha;-synuclein", `P${C(0xe9)}rez`, "Exercise"]);
    // The manual policy is unchanged: typed text is decoded once on create.
    expect([row.title, row.authors, row.journal, row.doi]).toEqual(["A & B", ["Ng & Co", "Smith"], "J & J", "10.5555/q3pr2.manual"]);
  });

  it("re-evaluation with the same configuration reproduces the stored keywords", async () => {
    const row = await addManually(CONFIG);
    expect(computeEnrichedKeywords(row.raw_keywords, row.title, row.abstract, CONFIG)).toEqual(row.keywords);
  });

  it("without a configuration: the same raw_keywords, unenriched keywords, and every other field as typed", async () => {
    const row = await addManually(null);
    expect(row.raw_keywords).toEqual(TYPED);
    expect(row.keywords).toEqual(TYPED);
    expect([row.title, row.authors, row.journal, row.doi, row.abstract]).toEqual([
      "A &amp; B.",
      ["Ng &amp; Co", "Smith"],
      "J &amp; J",
      "https://doi.org/10.5555/Q3PR2.MANUAL",
      "Exercise &amp; diet.",
    ]);
    expect(row.author_provenance).toEqual(expect.arrayContaining([expect.objectContaining({ source: "manual", kind: "unknown" })]));
  });
});
