import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { mockFrom, mockRpc } = vi.hoisted(() => ({ mockFrom: vi.fn(), mockRpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}));

import { usePapers } from "../usePapers";
import type { ServerFilterParams, ServerSortParams } from "../papers/types";

/**
 * AI-ORGANIZATION-LIMITS-001A — the Project and Tag lists are read in full.
 *
 * Suggestions may now name any of up to 2,000 Tags and 500 Projects. The
 * frontend resolves a suggested id against the cached `tags`/`projects` list,
 * so a list that stopped at the Data API's 1,000-row `max_rows` (Supabase's
 * default) would show a valid
 * suggestion as "No longer in your library" and leave it unselectable.
 *
 * The fake below behaves like PostgREST: it applies the owner filter and the
 * requested order, and answers `range(from, to)` with at most `maxRows` rows. A
 * single unpaged `select()` against it returns 1,000 rows, exactly as a
 * Supabase-configured server does at its default.
 */

const USER_ID = "user-1";

const FILTERS: ServerFilterParams = {
  filterPaperIds: [], // zero matches: the papers list never touches the client
  yearFrom: null,
  yearTo: null,
  studyTypes: null,
  notesPresence: "all",
};
const SORT: ServerSortParams = { sortColumn: null, sortAscending: null };

interface Row {
  id: string;
  name: string;
  user_id: string;
}

interface TaxonomyRequest {
  table: string;
  filters: Array<[string, unknown]>;
  orders: string[];
  range: [number, number] | null;
  returned: number;
}

const uuid = (prefix: string, i: number) =>
  `${prefix}-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;

/** Names that sort in index order, so "row N by name" is unambiguous. */
const rows = (prefix: string, kind: string, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: uuid(prefix, i),
    name: `${kind} ${String(i).padStart(5, "0")}`,
    user_id: USER_ID,
  }));

let tables: Record<"projects" | "tags", Row[]>;
let requests: TaxonomyRequest[];
let maxRows: number;
/** Optional per-request override: (table, 0-based request index) → answer. */
let pageOverride: ((table: string, index: number, honest: Row[]) => { data: unknown; error: unknown } | undefined) | null;
let client: QueryClient;

function taxonomyStub(table: "projects" | "tags") {
  const record: TaxonomyRequest = { table, filters: [], orders: [], range: null, returned: 0 };
  const answer = (from: number, to: number) => {
    const index = requests.filter((r) => r.table === table).length;
    requests.push(record);
    const owned = tables[table].filter((row) =>
      record.filters.every(([column, value]) => row[column as keyof Row] === value),
    );
    const sorted = [...owned].sort((a, b) => {
      for (const column of record.orders) {
        const left = a[column as keyof Row];
        const right = b[column as keyof Row];
        if (left !== right) return left < right ? -1 : 1;
      }
      return 0;
    });
    const honest = sorted.slice(from, Math.min(to + 1, from + maxRows));
    const result = pageOverride?.(table, index, honest) ?? { data: honest, error: null };
    record.returned = Array.isArray(result.data) ? result.data.length : -1;
    return result;
  };
  const stub = {
    // An unpaged `select()` awaited directly: PostgREST answers with at most
    // `max_rows` rows and no sign that it stopped early.
    then: (onOk: (value: unknown) => unknown, onErr?: (error: unknown) => unknown) =>
      Promise.resolve()
        .then(() => answer(0, Number.MAX_SAFE_INTEGER - 1))
        .then(onOk, onErr),
    select: vi.fn(() => stub),
    eq: vi.fn((column: string, value: unknown) => {
      record.filters.push([column, value]);
      return stub;
    }),
    order: vi.fn((column: string) => {
      record.orders.push(column);
      return stub;
    }),
    range: vi.fn((from: number, to: number) => {
      record.range = [from, to];
      // `.range()` returns a fresh thenable, as the real builder does.
      return { then: (onOk: (value: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
        Promise.resolve().then(() => answer(from, to)).then(onOk, onErr) };
    }),
  };
  return stub;
}

beforeEach(() => {
  vi.clearAllMocks();
  tables = { projects: [], tags: [] };
  requests = [];
  maxRows = 1000;
  pageOverride = null;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  // The unfiltered paper count: awaited directly off the builder.
  const papersStub: Record<string, unknown> = {
    select: vi.fn(() => papersStub),
    eq: vi.fn(() => papersStub),
    then: (onOk: (v: unknown) => unknown) => Promise.resolve({ count: 0, error: null }).then(onOk),
  };
  mockFrom.mockImplementation((table: string) => {
    if (table === "papers") return papersStub;
    if (table === "projects" || table === "tags") return taxonomyStub(table);
    throw new Error(`unexpected table read: ${table}`);
  });
  mockRpc.mockImplementation(async () => ({ data: [], error: null }));
});

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function renderSettled() {
  const hook = renderHook(() => usePapers(USER_ID, FILTERS, SORT), { wrapper });
  await waitFor(() => {
    const states = ["projects", "tags"].map(
      (key) => client.getQueryCache().find({ queryKey: [key, USER_ID] })?.state.status,
    );
    expect(states.every((status) => status === "success" || status === "error")).toBe(true);
  });
  return hook;
}

const requestsFor = (table: string) => requests.filter((r) => r.table === table);

describe("usePapers — the Project and Tag lists are read past the Data API's 1,000-row ceiling", () => {
  it("returns all 2,345 Tags and 1,001 Projects, in name order", async () => {
    tables.tags = rows("7a600000", "Tag", 2_345);
    tables.projects = rows("9e000000", "Project", 1_001);
    const { result } = await renderSettled();

    expect(result.current.tags.map((t) => t.id)).toEqual(tables.tags.map((t) => t.id));
    expect(result.current.projects.map((p) => p.id)).toEqual(tables.projects.map((p) => p.id));
    expect(result.current.tagsError).toBe(false);
    expect(result.current.projectsError).toBe(false);

    expect(requestsFor("tags").map((r) => [r.range, r.returned])).toEqual([
      [[0, 999], 1_000],
      [[1_000, 1_999], 1_000],
      [[2_000, 2_999], 345],
    ]);
    expect(requestsFor("projects").map((r) => [r.range, r.returned])).toEqual([
      [[0, 999], 1_000],
      [[1_000, 1_999], 1],
    ]);
  });

  it("scopes every page to the signed-in user and orders it by name, then id", async () => {
    tables.tags = [
      ...rows("7a600000", "Tag", 1_200),
      { id: uuid("deadbeef", 1), name: "Tag 00001", user_id: "someone-else" },
    ];
    const { result } = await renderSettled();

    expect(result.current.tags).toHaveLength(1_200);
    expect(result.current.tags.some((t) => t.id === uuid("deadbeef", 1))).toBe(false);
    for (const request of requests) {
      expect(request.filters).toEqual([["user_id", USER_ID]]);
      expect(request.orders).toEqual(["name", "id"]);
    }
  });

  it("keeps a Tag that sorts after row 1,000 — the case suggestions now reach", async () => {
    tables.tags = rows("7a600000", "Tag", 2_000);
    const { result } = await renderSettled();
    const beyond = tables.tags[1_500];
    const last = tables.tags[1_999];

    expect(result.current.tags.find((t) => t.id === beyond.id)?.name).toBe(beyond.name);
    expect(result.current.tags.find((t) => t.id === last.id)?.name).toBe(last.name);
    // Exactly 2,000 rows: the empty third page is what ends the read.
    expect(requestsFor("tags").map((r) => r.returned)).toEqual([1_000, 1_000, 0]);
  });

  it("reports an error, not a partial list, when a later page fails", async () => {
    tables.tags = rows("7a600000", "Tag", 2_000);
    pageOverride = (table, index) =>
      table === "tags" && index === 1 ? { data: null, error: new Error("connection reset") } : undefined;
    const { result } = await renderSettled();

    expect(result.current.tagsError).toBe(true);
    expect(result.current.tags).toEqual([]);
  });

  it("keeps a row once, and loses none present throughout, when a concurrent insert shifts a page boundary", async () => {
    tables.tags = rows("7a600000", "Tag", 1_500);
    // Between page 1 and page 2 a Tag sorting before row 1,000 is created, so
    // every later row moves down one: the second page (offset 1,000) now
    // starts with the old row 999 — a second time — and still ends with the
    // old row 1,499. The new Tag itself sits inside the range page 1 already
    // read, so this read misses it; that is the documented limitation.
    pageOverride = (table, index, honest) => {
      if (table !== "tags" || index !== 1) return undefined;
      return { data: [tables.tags[999], ...honest], error: null };
    };
    const { result } = await renderSettled();

    const ids = result.current.tags.map((t) => t.id);
    expect(requestsFor("tags").map((r) => r.returned)).toEqual([1_000, 501]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id === tables.tags[999].id)).toHaveLength(1);
    // Every Tag that existed for the whole read is there, once, in order.
    expect(ids).toEqual(tables.tags.map((t) => t.id));
  });
});
