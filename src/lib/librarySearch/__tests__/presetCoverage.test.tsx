/**
 * A preset can hold a keyword exactly and still list other papers than the search did.
 * The dashboard asks for the ids of a keyword's papers once, and the Data API answers
 * with at most `max_rows` of them (1,000 here and in the hosted project). These tests
 * run the dashboard's own hook against a stand-in with that limit. That the database
 * itself returns every row is in suite 041.
 *
 * What the dashboard then lists is not simulated: the years are applied to the ids
 * here, and a request that names 1,000 of them may be too long to be answered at all
 * (docs/ask-paperlume-search.md, section 9).
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MAX_ROWS = 1000;
const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from } }));

import { useFilterState } from "@/hooks/useFilterState";
import { buildPapersQuery } from "@/lib/buildPapersQuery";
import { applySearchEdit, createSearch, projectToPreset, setLocalLimit } from "@/lib/librarySearch";

/** 1,203 papers with one keyword. Every tenth is of 2024: 120 papers, the last 20 of them behind the limit. */
const PAPERS = Array.from({ length: 1203 }, (_, i) => ({ paper_id: `paper-${i + 1}`, year: (i + 1) % 10 === 0 ? 2024 : 2015 }));

/** An answer of the Data API: never more than `MAX_ROWS` rows, and no sign that some are missing. A caller that pages gets them all. */
const answer = (rows: readonly { paper_id: string }[]) => {
  const page = (first: number, last: number) => ({ data: rows.slice(first, Math.min(last + 1, first + MAX_ROWS)).map(({ paper_id }) => ({ paper_id })), error: null });
  return Object.assign(Promise.resolve(page(0, rows.length - 1)), { range: (first: number, last: number) => Promise.resolve(page(first, last)) });
};

/** The search for papers with this keyword, saved as a preset and opened in the dashboard. */
async function openAsPreset(from: number | null) {
  let state = createSearch();
  if (from !== null) {
    const edited = applySearchEdit(state, { version: 1, base_revision: 0, operations: [{ op: "add_limit", limit: { kind: "years", from, to: null } }], unsupported: [], questions: [] });
    if (edited.status !== "applied") throw new Error(edited.status);
    state = edited.state;
  }
  const picked = setLocalLimit(state, state.revision, { kind: "keywords", include: ["exercise"], match: "any", exclude: [] });
  if (picked.status !== "applied") throw new Error(picked.status);
  const projection = projectToPreset(picked.state, []);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useFilterState({ poolStudyTypes: [], userId: "user-1" }), { wrapper });
  act(() => {
    projection.payload.selectedKeywords.forEach((keyword) => result.current.handleKeywordToggle(keyword));
    result.current.setYearFrom(projection.payload.yearFrom);
  });
  await waitFor(() => expect(result.current.serverFilterParams.filterPaperIds).toBeInstanceOf(Array));
  const { filterPaperIds, yearFrom } = result.current.serverFilterParams;
  const ids = new Set(filterPaperIds);
  /** The papers that the list can still hold: it is limited to these ids and years. */
  const left = PAPERS.filter(({ paper_id, year }) => ids.has(paper_id) && year >= (yearFrom ?? 0));
  return { projection, ids, left };
}

describe("a keyword preset and the Data API's row limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rpc.mockImplementation(() => answer(PAPERS));
  });

  it("leaves 1,000 of 1,203 papers for a keyword alone, so the preset is not equivalent", async () => {
    const { projection, ids, left } = await openAsPreset(null);
    // One call, and nothing pages it. If the dashboard ever reads every row, this fails and the projection can promise more.
    expect(rpc.mock.calls).toEqual([["filter_papers_by_keywords", { p_user_id: "user-1", p_keywords: ["exercise"] }]]);
    expect([ids.size, left.length]).toEqual([1000, 1000]);
    expect(projection.criteria).toEqual([{ source: "keywords", fidelity: "exact", reasons: [] }]);
    expect([projection.coverage, projection.equivalent]).toEqual(["not_guaranteed", false]);
    expect(projection.caveats).toContain("reads_at_most_1000_papers");
  });

  it("loses papers even where a year leaves only 120, because the limit comes first", async () => {
    const { projection, left } = await openAsPreset(2024);
    const wanted = PAPERS.filter(({ year }) => year >= 2024);
    expect([wanted.length, left.length]).toEqual([120, 100]);
    expect(wanted.filter((paper) => !left.includes(paper)).map(({ paper_id }) => paper_id)).toEqual(Array.from({ length: 20 }, (_, i) => `paper-${1010 + i * 10}`));
    // A count far below 1,000 is no proof that nothing is missing.
    expect(projection.criteria.map(({ fidelity }) => fidelity)).toEqual(["exact", "exact"]);
    expect([projection.coverage, projection.equivalent]).toEqual(["not_guaranteed", false]);
  });

  it("would get them all if the dashboard paged that call", async () => {
    // Control for the stand-in: with paging, the same answer is complete.
    const { fetchAllPages } = await import("@/lib/fetchAllPages");
    expect(await fetchAllPages(() => rpc("filter_papers_by_keywords"))).toHaveLength(1203);
  });
});

describe("a preset without a list of ids and the order of the dashboard's list", () => {
  const orderOf = (sortColumn: string | null) => {
    const order = vi.fn();
    const query = { select: () => query, eq: () => query, order: (...by: unknown[]) => (order(...by), query) };
    from.mockReturnValue(query);
    buildPapersQuery("user-1", { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" }, { sortColumn, sortAscending: sortColumn === null ? null : true }, "id");
    return order.mock.calls;
  };

  it("is only sure to be complete by date added, because a column has ties and nothing breaks them", () => {
    expect(orderOf(null)).toEqual([["insert_order", { ascending: false }]]);
    // Each page is a query of its own. With a second, unique column here, `sorted_list_may_skip_papers` can go.
    expect(orderOf("year")).toEqual([["year", { ascending: true }]]);
    expect(projectToPreset(createSearch(), []).caveats).toContain("sorted_list_may_skip_papers");
  });
});
