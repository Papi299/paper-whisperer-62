import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, render, waitFor, screen, act, fireEvent } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";

const { mockFrom, mockRpc } = vi.hoisted(() => ({ mockFrom: vi.fn(), mockRpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}));

import { usePapers } from "../usePapers";
import { PaperList } from "@/components/papers/PaperList";
import type { ServerFilterParams, ServerSortParams } from "../papers/types";

/**
 * Regression for the unresolved-total-count race (PFA-C06 correction).
 *
 * The unfiltered count is a *separate* query from the filtered papers list, and
 * `usePapers` returns `totalCount ?? papers.length`. When a filter matches
 * nothing, the papers query short-circuits to `[]` at once while the count is
 * still in flight — so the fallback turns an *unknown* count into an
 * authoritative-looking `0`, and the consumer renders first-run onboarding to a
 * user who owns 120 papers.
 *
 * These tests drive the real `usePapers` against a mocked Supabase where the
 * count query is a deferred promise the test resolves by hand, so "count
 * pending" is a genuine query state rather than a hand-written prop.
 * `filterPaperIds: []` is the real short-circuit path a zero-match filter takes:
 * the papers list, filtered count, filtered IDs and keyword options all return
 * without touching Supabase, leaving the unfiltered count as the one thing still
 * in flight.
 *
 * The same fabricated zero is reachable when the count query *fails* rather than
 * stays pending, so the suite covers both endings of the unknown state: still in
 * flight, and definitively errored. Neither may be classified as an empty
 * library.
 *
 * The assertions deliberately do **not** gate on `papers.length === 0` — that is
 * true both before and after the list resolves, so gating on it would assert
 * `loading === true` for the trivial reason that nothing had loaded yet and
 * would pass with or without the fix. Instead each test waits on the real query
 * states in the cache: list/projects/tags `success`, count still `pending`.
 */

const USER_ID = "user-1";

const FILTERS_MATCHING_NOTHING: ServerFilterParams = {
  filterPaperIds: [], // resolved, zero matches → the other papers queries short-circuit
  yearFrom: null,
  yearTo: null,
  studyTypes: null,
  notesPresence: "all",
};

const SORT: ServerSortParams = { sortColumn: null, sortAscending: null };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // Inert handler so the error-path tests' rejection is never reported as an
  // unhandled rejection when the query under test is the only real awaiter.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

/** Controls when the unfiltered count query settles. */
let countGate: ReturnType<typeof deferred<{ count: number | null; error: null }>>;
let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  countGate = deferred<{ count: number | null; error: null }>();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  // `projects` / `tags`: read in pages, `.select().eq().order().order().range()`;
  // the first (empty) page resolves immediately.
  const listStub = () => {
    const stub = {
      select: vi.fn(() => stub),
      eq: vi.fn(() => stub),
      order: vi.fn(() => stub),
      range: vi.fn(async () => ({ data: [], error: null })),
    };
    return stub;
  };

  // `papers`: under `filterPaperIds: []` the count is the query whose readiness
  // is under test. It is awaited directly off the builder, so the builder itself
  // is the thenable held open until the test resolves `countGate`.
  const papersStub: Record<string, unknown> = {
    select: vi.fn(() => papersStub),
    eq: vi.fn(() => papersStub),
    then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
      countGate.promise.then(onOk, onErr),
  };

  mockFrom.mockImplementation((table: string) => {
    if (table === "papers") return papersStub;
    if (table === "projects" || table === "tags") return listStub();
    throw new Error(`unexpected table read: ${table}`);
  });
  // Every RPC answers with no rows, except paper deletion, which answers the
  // way the database does: one row confirming how many papers it deleted
  // (PAPERLUME-PAPER-DELETION-RELIABILITY-001C treats any other answer as
  // unconfirmed).
  mockRpc.mockImplementation(async (name: string, args?: { p_paper_ids?: string[] }) =>
    name === "delete_papers_with_attachment_cleanup"
      ? { data: [{ deleted_count: args?.p_paper_ids?.length ?? 0, queued_count: 0 }], error: null }
      : { data: [], error: null },
  );
});

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Status of the first cached query whose key starts with `prefix`. */
function statusOf(prefix: QueryKey): string | undefined {
  const match = client
    .getQueryCache()
    .getAll()
    .find((q) => prefix.every((part, i) => Object.is(q.queryKey[i], part)));
  return match?.state.status;
}

// Real key shapes: ["papers", userId, "list", filters, sort] / ["papers", userId, "count"].
const LIST_KEY = ["papers", USER_ID, "list"] as const;
const COUNT_KEY = ["papers", USER_ID, "count"] as const;
const PROJECTS_KEY = ["projects", USER_ID] as const;
const TAGS_KEY = ["tags", USER_ID] as const;

/**
 * Block until everything that *can* settle has settled while the count query is
 * still in flight. This is the precise "papers resolved empty, count unknown"
 * moment the race occurs in — before the fix, `loading` is already false here.
 */
async function waitForListResolvedCountPending() {
  await waitFor(() => {
    expect(statusOf(LIST_KEY)).toBe("success");
    expect(statusOf(PROJECTS_KEY)).toBe("success");
    expect(statusOf(TAGS_KEY)).toBe("success");
  });
  // The count must still be genuinely unresolved, or these tests prove nothing.
  expect(statusOf(COUNT_KEY)).toBe("pending");
}

describe("usePapers — unfiltered count readiness", () => {
  it("stays loading once the list has resolved empty but the authoritative count is still pending", async () => {
    const { result } = renderHook(() => usePapers(USER_ID, FILTERS_MATCHING_NOTHING, SORT), {
      wrapper,
    });

    await waitForListResolvedCountPending();
    expect(result.current.papers).toEqual([]);

    // The library-empty question is still unanswered, so the hook must not
    // present itself as ready. This is the assertion that fails on the pre-fix
    // head, where `loading` omitted the count query.
    expect(result.current.loading).toBe(true);
  });

  it("unknown → nonzero: reports the real count and is only then ready", async () => {
    const { result } = renderHook(() => usePapers(USER_ID, FILTERS_MATCHING_NOTHING, SORT), {
      wrapper,
    });

    await waitForListResolvedCountPending();
    expect(result.current.loading).toBe(true);

    await act(async () => {
      countGate.resolve({ count: 120, error: null });
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.totalCount).toBe(120);
  });

  it("unknown → zero: a genuinely empty library reports zero only after resolution", async () => {
    const { result } = renderHook(() => usePapers(USER_ID, FILTERS_MATCHING_NOTHING, SORT), {
      wrapper,
    });

    await waitForListResolvedCountPending();
    expect(result.current.loading).toBe(true);

    await act(async () => {
      countGate.resolve({ count: 0, error: null });
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.totalCount).toBe(0);
  });
});

/**
 * The readiness signal only matters if it survives the trip through Dashboard's
 * gate, so this harness composes the real `usePapers`, the real
 * `loading && papers.length === 0` gate Dashboard applies, and the real
 * `PaperList` empty branch — same wiring, driven by the same live query states.
 */
function Harness() {
  const { papers, loading, totalCount, isTotalCountAuthoritative } = usePapers(
    USER_ID,
    FILTERS_MATCHING_NOTHING,
    SORT,
  );
  const [addOpen, setAddOpen] = useState(false);

  if (loading && papers.length === 0) return <div>loading-spinner</div>;

  return (
    <>
      <span>dialog-open:{String(addOpen)}</span>
      <PaperList
        papers={papers}
        userId={USER_ID}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        findMatchingKeywords={() => []}
        visibleColumns={["title"]}
        columnWidths={{ title: 200 }}
        onColumnResize={vi.fn()}
        normalizeKeyword={(k) => k}
        excludedKeywords={new Set()}
        excludedStudyTypes={new Set()}
        onExcludeStudyType={vi.fn(async () => true)}
        onExcludeKeyword={vi.fn(async () => true)}
        onUpdateDriveUrl={vi.fn(async () => {})}
        selectedPaperIds={new Set()}
        onToggleSelect={vi.fn()}
        onToggleSelectAll={vi.fn()}
        totalCount={totalCount}
        isTotalCountAuthoritative={isTotalCountAuthoritative}
        hasActiveFilters={true}
        onAddPapers={() => setAddOpen(true)}
        onClearFilters={vi.fn()}
      />
    </>
  );
}

describe("count readiness through Dashboard's gate", () => {
  it("classifies nothing at all while the count is pending", async () => {
    render(<Harness />, { wrapper });
    await waitForListResolvedCountPending();

    // The defect this guards: a user who owns 120 papers being told they have
    // none, because the unresolved count read as an authoritative zero.
    expect(screen.queryByText(/build your research library/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add your first papers/i })).toBeNull();
    // No premature no-results verdict either — the question is still unanswered.
    expect(screen.queryByText(/no papers match your current filters/i)).toBeNull();
    expect(screen.queryByText(/no papers to display/i)).toBeNull();
    // What should be on screen instead: the existing loading boundary.
    expect(screen.getByText("loading-spinner")).toBeInTheDocument();
  });

  it("pending → nonzero renders filtered no-results, never first-run onboarding", async () => {
    render(<Harness />, { wrapper });
    await waitForListResolvedCountPending();

    await act(async () => {
      countGate.resolve({ count: 120, error: null });
    });

    expect(
      await screen.findByRole("heading", { name: /no papers match your current filters/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/build your research library/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add your first papers/i })).toBeNull();
  });

  it("pending → zero renders first-run onboarding, only after resolution", async () => {
    render(<Harness />, { wrapper });
    await waitForListResolvedCountPending();

    await act(async () => {
      countGate.resolve({ count: 0, error: null });
    });

    expect(
      await screen.findByRole("heading", { name: /build your research library/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add your first papers/i })).toBeInTheDocument();
    expect(screen.queryByText(/no papers match your current filters/i)).toBeNull();
  });
});

/**
 * The count query can also *fail*, which the pending-race fix alone does not
 * cover: on a definitive error React Query clears `isLoading`, so `loading` goes
 * false with `data` still undefined and the `totalCount ?? papers.length`
 * fallback yields a fabricated `0`. A failed authoritative query means the
 * library size is unknown, never that the library is empty.
 *
 * The failure is driven through the real query — the deferred count promise is
 * rejected — so this is a genuine React Query error state rather than a
 * hand-written prop.
 */
describe("a failed unfiltered count is never treated as an empty library", () => {
  it("releases the loading gate but reports the count as non-authoritative", async () => {
    const { result } = renderHook(() => usePapers(USER_ID, FILTERS_MATCHING_NOTHING, SORT), {
      wrapper,
    });

    await waitForListResolvedCountPending();

    await act(async () => {
      countGate.reject(new Error("count request failed"));
    });

    // Definitive failure, not an unresolved state: the hook must let go of the
    // loading boundary rather than spin forever behind a question that now has
    // no answer coming.
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(statusOf(COUNT_KEY)).toBe("error");

    // ...and must not let the `?? papers.length` fallback pass itself off as the
    // answer. This is the assertion that fails on the pre-correction head, where
    // no authority signal existed at all.
    expect(result.current.isTotalCountAuthoritative).toBe(false);
  });

  it("renders the neutral fallback rather than first-run onboarding", async () => {
    render(<Harness />, { wrapper });
    await waitForListResolvedCountPending();

    await act(async () => {
      countGate.reject(new Error("count request failed"));
    });

    // Something must render — hanging on the initial spinner forever is not an
    // acceptable answer to a definitively failed query either.
    expect(
      await screen.findByRole("heading", { name: /no papers to display/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("loading-spinner")).toBeNull();

    // The defect: the failed count fell through to a fabricated `0` and told a
    // user who owns papers to start building their library.
    expect(screen.queryByText(/build your research library/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add your first papers/i })).toBeNull();

    // Nor may it blame the filters — that asserts the library is non-empty,
    // which is precisely what is unknown here.
    expect(screen.queryByText(/no papers match your current filters/i)).toBeNull();
  });
});

const ROW = {
  id: "p1",
  user_id: USER_ID,
  title: "An already-loaded paper",
  authors: null,
  year: 2020,
  journal: null,
  pmid: null,
  doi: null,
  has_abstract: false,
  study_type: null,
  raw_study_type: null,
  statistical_methods: null,
  keywords: null,
  raw_keywords: null,
  mesh_terms: null,
  substances: null,
  pubmed_url: null,
  journal_url: null,
  drive_url: null,
  tldr: null,
  notes: null,
  insert_order: 1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  paper_attachments: [],
};

/** Filter params under which the list query really runs (no zero-match short-circuit). */
const NO_ID_FILTER: ServerFilterParams = { ...FILTERS_MATCHING_NOTHING, filterPaperIds: null };

/**
 * Supabase stubs for "the list resolves with one row while the count stays
 * gated". One `papers` stub serves every reader and branches on the `head: true`
 * count option: the count is awaited off the builder (so it hangs on
 * `countGate`), while `.range()` resolves immediately with the row. `.delete()`
 * returns its own chain so the real delete mutation is not gated on the count.
 */
function installPopulatedStubs() {
  const papersStub: Record<string, unknown> = {
    select: vi.fn((_cols: string, opts?: { head?: boolean }) => {
      (papersStub as { _head?: boolean })._head = !!opts?.head;
      return papersStub;
    }),
    eq: vi.fn(() => papersStub),
    in: vi.fn(() => papersStub),
    gte: vi.fn(() => papersStub),
    lte: vi.fn(() => papersStub),
    not: vi.fn(() => papersStub),
    filter: vi.fn(() => papersStub),
    or: vi.fn(() => papersStub),
    order: vi.fn(() => papersStub),
    range: vi.fn(async () => ({ data: [ROW], error: null })),
    delete: vi.fn(() => {
      const chain: Record<string, unknown> = {
        eq: vi.fn(() => chain),
        then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
          Promise.resolve({ error: null }).then(onOk, onErr),
      };
      return chain;
    }),
    then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
      countGate.promise.then(onOk, onErr),
  };
  const junctionStub = () => {
    const stub = {
      select: vi.fn(() => stub),
      in: vi.fn(async () => ({ data: [], error: null })),
    };
    return stub;
  };
  const listStub = () => {
    const stub = {
      select: vi.fn(() => stub),
      eq: vi.fn(() => stub),
      order: vi.fn(() => stub),
      range: vi.fn(async () => ({ data: [], error: null })),
    };
    return stub;
  };
  // `deletePaper` reads attachment paths before deleting; none here, so the
  // storage cleanup branch is never entered.
  const attachmentsStub = () => {
    const stub: Record<string, unknown> = {
      select: vi.fn(() => stub),
      eq: vi.fn(async () => ({ data: [], error: null })),
    };
    return stub;
  };
  mockFrom.mockImplementation((table: string) => {
    if (table === "papers") return papersStub;
    if (table === "paper_tags" || table === "paper_projects") return junctionStub();
    if (table === "projects" || table === "tags") return listStub();
    if (table === "paper_attachments") return attachmentsStub();
    throw new Error(`unexpected table read: ${table}`);
  });
}

/**
 * Guards the other side of the fix: folding the count into `loading` must not
 * make a *populated* library wait on it. Dashboard's gate also requires
 * `papers.length === 0`, so rows that have already arrived must render even
 * while the count is still in flight.
 */
describe("a populated library is not blocked by a pending count", () => {
  beforeEach(installPopulatedStubs);

  it("renders the loaded rows while the unfiltered count is still pending", async () => {
    const noIdFilter = NO_ID_FILTER;

    function PopulatedHarness() {
      const { papers, loading } = usePapers(USER_ID, noIdFilter, SORT);
      if (loading && papers.length === 0) return <div>loading-spinner</div>;
      return <div>rows:{papers.length}</div>;
    }

    render(<PopulatedHarness />, { wrapper });

    // The row is on screen even though the count has never resolved.
    expect(await screen.findByText("rows:1")).toBeInTheDocument();
    expect(statusOf(COUNT_KEY)).toBe("pending");
    expect(screen.queryByText("loading-spinner")).toBeNull();
  });

  it("keeps the loaded rows after the unfiltered count has failed", async () => {
    const noIdFilter = NO_ID_FILTER;

    function PopulatedHarness() {
      const { papers, loading } = usePapers(USER_ID, noIdFilter, SORT);
      if (loading && papers.length === 0) return <div>loading-spinner</div>;
      return <div>rows:{papers.length}</div>;
    }

    render(<PopulatedHarness />, { wrapper });
    expect(await screen.findByText("rows:1")).toBeInTheDocument();

    await act(async () => {
      countGate.reject(new Error("count request failed"));
    });

    // An unknown library size is only ever used to classify the *empty* view.
    // Rows that already arrived stay on screen.
    await waitFor(() => expect(statusOf(COUNT_KEY)).toBe("error"));
    expect(screen.getByText("rows:1")).toBeInTheDocument();
    expect(screen.queryByText("loading-spinner")).toBeNull();
  });
});

/**
 * The two states above compose into the remaining PFA-C06 hole: rows visible
 * *and* the library size unknown is a reachable, deliberately-supported state,
 * and deleting from it empties the view.
 *
 * `deletePaper` optimistically applies a `-1` delta to the total-count cache.
 * While that cache is undefined the delta has no base to apply to — but the
 * pre-correction helper seeded one from zero, writing a number into the cache
 * where no count query had ever succeeded. `usePapers` reads a cached number as
 * proof of a real answer, so `isTotalCountAuthoritative` flipped true against a
 * fabricated `0` and the empty view rendered first-run onboarding to a user
 * whose other papers simply sat outside the active filter.
 *
 * This drives the real `deletePaper` through the real cache helpers into the
 * real `PaperList`, so the assertion is on what the user actually sees.
 */
describe("deleting the last visible paper while the library size is unknown", () => {
  beforeEach(installPopulatedStubs);

  function DeleteHarness() {
    const { papers, loading, totalCount, isTotalCountAuthoritative, deletePaper } = usePapers(
      USER_ID,
      NO_ID_FILTER,
      SORT,
    );
    const [addOpen, setAddOpen] = useState(false);

    if (loading && papers.length === 0) return <div>loading-spinner</div>;

    return (
      <>
        <span>dialog-open:{String(addOpen)}</span>
        <button onClick={() => void deletePaper("p1")}>delete-the-row</button>
        <PaperList
          papers={papers}
          userId={USER_ID}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          findMatchingKeywords={() => []}
          visibleColumns={["title"]}
          columnWidths={{ title: 200 }}
          onColumnResize={vi.fn()}
          normalizeKeyword={(k) => k}
          excludedKeywords={new Set()}
          excludedStudyTypes={new Set()}
          onExcludeStudyType={vi.fn(async () => true)}
          onExcludeKeyword={vi.fn(async () => true)}
          onUpdateDriveUrl={vi.fn(async () => {})}
          selectedPaperIds={new Set()}
          onToggleSelect={vi.fn()}
          onToggleSelectAll={vi.fn()}
          totalCount={totalCount}
          isTotalCountAuthoritative={isTotalCountAuthoritative}
          hasActiveFilters={true}
          onAddPapers={() => setAddOpen(true)}
          onClearFilters={vi.fn()}
        />
      </>
    );
  }

  /** Render, wait for the row, then delete it through the real mutation. */
  async function renderAndDeleteTheOnlyRow() {
    render(<DeleteHarness />, { wrapper });
    const deleteButton = await screen.findByRole("button", { name: "delete-the-row" });
    await act(async () => {
      fireEvent.click(deleteButton);
    });
  }

  it("does not fabricate an empty library after a failed count", async () => {
    render(<DeleteHarness />, { wrapper });
    await screen.findByRole("button", { name: "delete-the-row" });

    await act(async () => {
      countGate.reject(new Error("count request failed"));
    });
    await waitFor(() => expect(statusOf(COUNT_KEY)).toBe("error"));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "delete-the-row" }));
    });

    // The view is empty and the library size is still genuinely unknown, so the
    // neutral state is the only honest answer.
    expect(
      await screen.findByRole("heading", { name: /no papers to display/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/build your research library/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add your first papers/i })).toBeNull();
    expect(screen.queryByText(/no papers match your current filters/i)).toBeNull();
  });

  it("leaves the count cache unwritten, so no later reader inherits a fake zero", async () => {
    await renderAndDeleteTheOnlyRow();

    // The count query is still legitimately pending — the optimistic delete must
    // not have answered it on the query's behalf.
    expect(statusOf(COUNT_KEY)).toBe("pending");
    expect(client.getQueryData(COUNT_KEY)).toBeUndefined();
  });

  it("keeps the loading boundary rather than onboarding while the count is pending", async () => {
    await renderAndDeleteTheOnlyRow();

    // Unknown count + empty view while the answer is still coming: the existing
    // boundary, exactly as in the round-1 pending case. Never onboarding.
    expect(await screen.findByText("loading-spinner")).toBeInTheDocument();
    expect(screen.queryByText(/build your research library/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /add your first papers/i })).toBeNull();
  });

  it("still shows genuine onboarding when the count really did resolve to zero", async () => {
    render(<DeleteHarness />, { wrapper });
    await screen.findByRole("button", { name: "delete-the-row" });

    // A real count of 1 — the row on screen is genuinely the whole library.
    await act(async () => {
      countGate.resolve({ count: 1, error: null });
    });
    await waitFor(() => expect(statusOf(COUNT_KEY)).toBe("success"));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "delete-the-row" }));
    });

    // Deleting it leaves a known-empty library, so first-run guidance is correct
    // here. The correction suppresses invented zeros, not derived ones.
    expect(
      await screen.findByRole("heading", { name: /build your research library/i }),
    ).toBeInTheDocument();
    expect(client.getQueryData(COUNT_KEY)).toBe(0);
  });

  /**
   * PAPERLUME-PAPER-DELETION-RELIABILITY-001C. The same last paper, but the
   * deletion's answer is lost and the check that follows cannot read the paper
   * back (this stub has no session to read with). Nothing may treat the
   * unconfirmed deletion as an empty library: the count is never lowered on a
   * guess, onboarding never appears, and the paper is shown again.
   */
  it("never shows onboarding or a zero count for an unconfirmed delete whose check fails", async () => {
    render(<DeleteHarness />, { wrapper });
    await screen.findByRole("button", { name: "delete-the-row" });
    await act(async () => {
      countGate.resolve({ count: 1, error: null });
    });
    await waitFor(() => expect(statusOf(COUNT_KEY)).toBe("success"));

    mockRpc.mockImplementation(async (name: string) =>
      name === "delete_papers_with_attachment_cleanup"
        ? { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }
        : { data: [], error: null },
    );
    const countsSeen: unknown[] = [];
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[2] === "count") countsSeen.push(event.query.state.data);
    });
    let onboardingSeen = false;
    const observer = new MutationObserver(() => {
      if (document.body.textContent?.match(/build your research library/i)) onboardingSeen = true;
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "delete-the-row" }));
    });
    await waitFor(() => expect(mockRpc.mock.calls.filter(([name]) => name === "delete_papers_with_attachment_cleanup")).toHaveLength(1));
    // The paper is back in the list (the table rows are virtualized out of
    // jsdom, so the cache and the absent empty state say so).
    await waitFor(() => {
      const list = client.getQueryCache().findAll({ queryKey: LIST_KEY })[0]?.state.data as
        | { pages: { papers: { id: string }[] }[] }
        | undefined;
      expect(list?.pages.flatMap((p) => p.papers.map((r) => r.id))).toEqual(["p1"]);
    });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Select all" })).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: /no papers/i })).toBeNull();

    observer.disconnect();
    unsubscribe();
    expect(onboardingSeen).toBe(false);
    expect(countsSeen).not.toContain(0);
    expect(client.getQueryData(COUNT_KEY)).toBe(1);
  });
});
