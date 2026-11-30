/**
 * Edit Paper never writes an abstract it does not know —
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B (Q3 finding F02).
 *
 * The paper list does not carry the abstract, so the dialog reads it on demand
 * (`useAbstract`, cached with `staleTime: Infinity`). The old Save sent
 * `abstract: draft || null` whatever that read's state, so a Notes-only Save
 * erased the abstract while it was still loading, after the read failed, or —
 * deterministically — after a duplicate merge had filled it while the cache
 * still held `null`.
 *
 * Everything here is real except the Supabase client: the dialog, `useAbstract`
 * on a real `QueryClient`, `useDeduplication`, Dashboard's save glue and
 * `usePaperMutations.updatePaper`. The client is the stateful fake in
 * `editPaperFakeStore`, which can hold, fail or answer each abstract read.
 */

import { useState } from "react";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { render, renderHook, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { PaperWithTags } from "@/types/database";
import type { ServerFilterParams, ServerSortParams } from "@/hooks/papers/types";
import type { StoredPaper } from "./editPaperFakeStore";

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));

vi.mock("@/integrations/supabase/client", async () => {
  const { editPaperStore } = await import("./editPaperFakeStore");
  return { supabase: editPaperStore.client };
});

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }), toast: mockToast }));

vi.mock("@/hooks/useAttachments", () => ({
  useAttachments: () => ({
    attachments: [],
    loading: false,
    uploading: false,
    uploadAttachments: vi.fn(),
    deleteAttachment: vi.fn(),
    refetch: vi.fn(),
  }),
}));

import { EditPaperDialog } from "../EditPaperDialog";
import { editPaperStore as store } from "./editPaperFakeStore";
import { usePaperMutations } from "@/hooks/papers/usePaperMutations";
import { useDeduplication } from "@/hooks/useDeduplication";
import { fetchAbstract } from "@/hooks/useAbstract";
import { prepareEditPaperUpdate } from "@/lib/editPaperDraft";
import { queryKeys } from "@/lib/queryKeys";

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture = () => false;
  proto.setPointerCapture = () => {};
  proto.releasePointerCapture = () => {};
  proto.scrollIntoView = () => {};
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

// ── Fixtures and harness ───────────────────────────────────────────────

const USER = "user-1";
const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: [], notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: "insert_order", sortAscending: false };
const STORED_ABSTRACT = "Stored abstract about resistance training.";

function row(id: string, over: Partial<StoredPaper> = {}): StoredPaper {
  return {
    id,
    user_id: USER,
    title: `Paper ${id}`,
    authors: ["Müller, Jan"],
    author_provenance: null,
    year: 2021,
    journal: "J Test",
    pmid: null,
    doi: null,
    abstract: STORED_ABSTRACT,
    study_type: null,
    raw_study_type: null,
    statistical_methods: null,
    keywords: ["sarcopenia"],
    raw_keywords: ["sarcopenia"],
    mesh_terms: [],
    substances: [],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    tldr: null,
    notes: null,
    insert_order: 1,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

/** The list row the dialog receives: no abstract, `has_abstract` from the generated column unless overridden. */
function listed(stored: StoredPaper, over: Partial<PaperWithTags> = {}): PaperWithTags {
  const { abstract, author_provenance: _provenance, ...columns } = stored;
  return { ...columns, has_abstract: abstract !== null, tags: [], projects: [], ...over } as unknown as PaperWithTags;
}

const onOpenChangeSpy = vi.fn();
let openPaper: (paper: PaperWithTags | null) => void = () => {};

function Harness({ initial, papers }: { initial: PaperWithTags | null; papers: PaperWithTags[] }) {
  const [editingPaper, setEditingPaper] = useState<PaperWithTags | null>(initial);
  openPaper = setEditingPaper;
  const { updatePaper } = usePaperMutations(USER, papers, [], [], undefined, FILTERS, SORT);
  return (
    <EditPaperDialog
      paper={editingPaper}
      projects={[]}
      tags={[]}
      open={!!editingPaper}
      onOpenChange={(open) => {
        onOpenChangeSpy(open);
        if (!open) setEditingPaper(null);
      }}
      onSave={async (changes) =>
        editingPaper ? updatePaper(editingPaper.id, prepareEditPaperUpdate(changes, {})) : false
      }
      userId={USER}
      aiQuotaStatus={null}
      onAiQuotaRefresh={() => {}}
    />
  );
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function renderDialog(initial: PaperWithTags | null, client: QueryClient = newClient(), papers: PaperWithTags[] = initial ? [initial] : []) {
  render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} papers={papers} />
    </QueryClientProvider>,
  );
  return client;
}

const abstractField = () => screen.getByLabelText("Abstract") as HTMLTextAreaElement;
const setField = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
const closed = () => waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
const patches = () => store.updates().map((update) => update.patch);
/**
 * TanStack hands a settled read to its observers on a `setTimeout(0)` tick
 * (`notifyManager`'s default scheduler), so a test asserting that something
 * did NOT change after a read must first let that tick run — or it would pass
 * before the component ever saw the new value.
 */
const flushQueryUpdates = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const loadedWith = (text: string) =>
  waitFor(() => {
    expect(abstractField()).toBeEnabled();
    expect(abstractField()).toHaveValue(text);
  });

beforeEach(() => {
  store.reset();
  vi.clearAllMocks();
});

// ── C. Abstract states ─────────────────────────────────────────────────

describe("C. what an unrelated Save does with the abstract in each state", () => {
  it("pending first read: the field is locked and a Notes-only Save omits the abstract", async () => {
    const k = row("paper-k");
    store.seed(k);
    store.setAbstractReads("hold");
    renderDialog(listed(k));

    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-k"]));
    expect(abstractField()).toBeDisabled();
    expect(abstractField()).toHaveAttribute("placeholder", "Loading abstract…");

    setField("Notes", "While loading");
    save();
    await closed();

    expect(patches()).toEqual([{ notes: "While loading" }]);
    expect(store.paper("paper-k")!.abstract).toBe(STORED_ABSTRACT);
  });

  it("failed read: the field stays locked with a Retry, and a Notes-only Save omits the abstract", async () => {
    const k = row("paper-k");
    store.seed(k);
    store.setAbstractReads("fail");
    renderDialog(listed(k));

    expect(await screen.findByText("Couldn't load the abstract. Saving leaves it unchanged.")).toBeInTheDocument();
    expect(abstractField()).toBeDisabled();
    expect(abstractField()).toHaveAttribute("aria-describedby", "abstract-unavailable");

    setField("Notes", "After failure");
    save();
    await closed();

    expect(patches()).toEqual([{ notes: "After failure" }]);
    expect(store.paper("paper-k")!.abstract).toBe(STORED_ABSTRACT);
  });

  it("failed read: Retry loads the abstract, and only then can it be edited and written", async () => {
    const k = row("paper-k");
    store.seed(k);
    store.setAbstractReads("fail");
    renderDialog(listed(k));
    await screen.findByText("Couldn't load the abstract. Saving leaves it unchanged.");

    store.setAbstractReads("answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await loadedWith(STORED_ABSTRACT);
    expect(screen.queryByText("Couldn't load the abstract. Saving leaves it unchanged.")).not.toBeInTheDocument();

    setField("Abstract", "Edited after retry");
    save();
    await closed();
    expect(patches()).toEqual([{ abstract: "Edited after retry" }]);
  });

  it("successful null: the field is editable and empty, and a Notes-only Save omits it", async () => {
    const k = row("paper-k", { abstract: null });
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith("");

    setField("Notes", "No abstract here");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "No abstract here" }]);
  });

  it("successful null: an abstract can be added to a paper confirmed to have none", async () => {
    const k = row("paper-k", { abstract: null });
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith("");

    setField("Abstract", "A first abstract");
    save();
    await closed();
    expect(patches()).toEqual([{ abstract: "A first abstract" }]);
    expect(store.paper("paper-k")!.abstract).toBe("A first abstract");
  });

  it("loaded and unchanged: a Notes-only Save omits it", async () => {
    const k = row("paper-k");
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);

    setField("Notes", "Unrelated");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Unrelated" }]);
  });

  it("loaded and edited: the edit is written", async () => {
    const k = row("paper-k");
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);

    setField("Abstract", "Edited abstract");
    save();
    await closed();
    expect(patches()).toEqual([{ abstract: "Edited abstract" }]);
  });

  it("loaded and deliberately cleared: null is written", async () => {
    const k = row("paper-k");
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);

    setField("Abstract", "");
    save();
    await closed();
    expect(patches()).toEqual([{ abstract: null }]);
    expect(store.paper("paper-k")!.abstract).toBeNull();
  });

  it("late hydration fills the field without counting as an edit, and keeps the user's other edits", async () => {
    const k = row("paper-k");
    store.seed(k);
    store.setAbstractReads("hold");
    renderDialog(listed(k));
    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-k"]));

    setField("Notes", "Typed before the abstract arrived");
    await act(async () => store.releaseAbstractReads());
    await loadedWith(STORED_ABSTRACT);
    expect(screen.getByLabelText("Notes")).toHaveValue("Typed before the abstract arrived");

    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Typed before the abstract arrived" }]);
  });

  it("a background refetch never overwrites an abstract the user is editing", async () => {
    const k = row("paper-k");
    store.seed(k);
    const client = renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);

    setField("Abstract", "Mine, in progress");
    store.writeDirect("paper-k", { abstract: "Newer, written elsewhere" });
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.papers.abstract("paper-k") });
    });
    await flushQueryUpdates();
    expect(store.abstractReadCount()).toBe(2);
    expect(client.getQueryData(queryKeys.papers.abstract("paper-k"))).toBe("Newer, written elsewhere");

    expect(abstractField()).toHaveValue("Mine, in progress");
    expect(abstractField()).toBeEnabled();
    save();
    await closed();
    expect(patches()).toEqual([{ abstract: "Mine, in progress" }]);
  });

  it("a background refetch of an unedited abstract does not turn into a write", async () => {
    const k = row("paper-k");
    store.seed(k);
    const client = renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);

    store.writeDirect("paper-k", { abstract: "Newer, written elsewhere" });
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.papers.abstract("paper-k") });
    });
    await flushQueryUpdates();
    expect(store.abstractReadCount()).toBe(2);
    // The baseline was set once; the field keeps what the session loaded.
    expect(abstractField()).toHaveValue(STORED_ABSTRACT);

    setField("Notes", "Unrelated");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Unrelated" }]);
    expect(store.paper("paper-k")!.abstract).toBe("Newer, written elsewhere");
  });

  it("switching papers before the read completes: the first paper's late answer never reaches the second", async () => {
    const a = row("paper-a", { abstract: "Abstract of A" });
    const b = row("paper-b", { abstract: "Abstract of B" });
    store.seed(a);
    store.seed(b);
    store.setAbstractReads("hold");
    renderDialog(listed(a), newClient(), [listed(a), listed(b)]);
    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-a"]));

    act(() => openPaper(null));
    act(() => openPaper(listed(b)));
    await waitFor(() => expect(store.heldAbstractReads()).toContain("paper-b"));

    await act(async () => store.releaseAbstractReads("paper-a"));
    await flushQueryUpdates();
    expect(abstractField()).toBeDisabled();
    expect(abstractField()).toHaveValue("");

    await act(async () => store.releaseAbstractReads("paper-b"));
    await loadedWith("Abstract of B");

    setField("Notes", "On B");
    save();
    await closed();
    expect(store.updates().map((u) => [u.patch, u.eq[0]])).toEqual([[{ notes: "On B" }, ["id", "paper-b"]]]);
  });

  it("a cached null that contradicts has_abstract is re-read, not trusted, and holds AI suggestions meanwhile", async () => {
    const k = row("paper-k", { abstract: "Recovered abstract" });
    store.seed(k);
    const client = newClient();
    client.setQueryData(queryKeys.papers.abstract("paper-k"), null);
    store.setAbstractReads("hold");
    renderDialog(listed(k), client);

    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-k"]));
    expect(abstractField()).toBeDisabled();
    expect(screen.getByTestId("ai-organization-hydrating")).toBeInTheDocument();

    await act(async () => store.releaseAbstractReads());
    await loadedWith("Recovered abstract");
    expect(screen.queryByTestId("ai-organization-hydrating")).not.toBeInTheDocument();

    setField("Notes", "Unrelated");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Unrelated" }]);
    expect(store.paper("paper-k")!.abstract).toBe("Recovered abstract");
  });

  it("a Notes-only Save while a contradicting cached null is still being re-read omits the abstract", async () => {
    const k = row("paper-k", { abstract: "Recovered abstract" });
    store.seed(k);
    const client = newClient();
    client.setQueryData(queryKeys.papers.abstract("paper-k"), null);
    store.setAbstractReads("hold");
    renderDialog(listed(k), client);
    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-k"]));

    setField("Notes", "Before the re-read landed");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Before the re-read landed" }]);
    expect(store.paper("paper-k")!.abstract).toBe("Recovered abstract");
  });

  it("a re-read whose retry is paused in a hidden tab is waited for, not fired again in a loop", async () => {
    const k = row("paper-k", { abstract: "Recovered abstract" });
    store.seed(k);
    // The app's own retry policy (`retry: 1`), without the delay.
    const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
    client.setQueryData(queryKeys.papers.abstract("paper-k"), null);
    store.setAbstractReads("fail");
    focusManager.setFocused(false);
    try {
      renderDialog(listed(k), client);
      await waitFor(() => expect(store.abstractReadCount()).toBe(1));
      // The failed attempt's retry is now paused until the tab is visible again.
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(store.abstractReadCount()).toBe(1);
      expect(abstractField()).toBeDisabled();
      expect(abstractField()).toHaveAttribute("placeholder", "Loading abstract…");

      store.setAbstractReads("answer");
      await act(async () => focusManager.setFocused(true));
      await loadedWith("Recovered abstract");
      expect(store.abstractReadCount()).toBe(2);
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("re-reads a contradicting cached null even when it was cached in the same millisecond the dialog opened", async () => {
    // "Read during this session" is counted in query updates, not taken from a
    // clock: with time frozen, a value cached just before opening still has to
    // be re-read. A millisecond comparison trusted it.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
      const k = row("paper-k", { abstract: "Recovered abstract" });
      store.seed(k);
      const client = newClient();
      client.setQueryData(queryKeys.papers.abstract("paper-k"), null);
      renderDialog(listed(k), client);

      await loadedWith("Recovered abstract");
      expect(store.abstractReadCount()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a cached text that contradicts has_abstract: false is re-read too, and the newer read wins", async () => {
    const k = row("paper-k", { abstract: null });
    store.seed(k);
    const client = newClient();
    client.setQueryData(queryKeys.papers.abstract("paper-k"), "Text cached before it was cleared elsewhere");
    renderDialog(listed(k), client);

    await loadedWith("");
    expect(store.abstractReadCount()).toBe(1);
  });

  it("reopening the same paper reuses the consistent cached value and starts a fresh draft", async () => {
    const k = row("paper-k");
    store.seed(k);
    renderDialog(listed(k));
    await loadedWith(STORED_ABSTRACT);
    setField("Abstract", "Not saved");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await closed();

    act(() => openPaper(listed(k)));
    await loadedWith(STORED_ABSTRACT);
    expect(store.abstractReadCount()).toBe(1);
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenCalledTimes(2));
    expect(store.updates()).toEqual([]);
  });
});

// ── D. Duplicate merge ─────────────────────────────────────────────────

describe("D. a duplicate merge refreshes the kept paper's cached abstract", () => {
  const KEEP = "11111111-1111-4111-8111-000000000001";
  const DISCARD = "11111111-1111-4111-8111-000000000002";
  const MERGED = "Abstract recovered from the discarded duplicate.";
  const info = (stored: StoredPaper) => ({
    id: stored.id,
    title: stored.title,
    authors: stored.authors,
    year: stored.year,
    journal: stored.journal,
    pmid: "424242",
    doi: null,
    abstract: stored.abstract,
    study_type: null,
    keywords: [],
    created_at: stored.created_at,
  });
  const group = (keep: StoredPaper, discard: StoredPaper) => ({ match_type: "pmid", match_value: "424242", papers: [info(keep), info(discard)] });
  const wrapper = (client: QueryClient) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  /** Cache the kept paper's abstract as `null` the way an earlier Edit Paper open did, then merge. */
  async function mergeAfterCachingNull(client: QueryClient) {
    const keep = row(KEEP, { abstract: null, pmid: "424242" });
    const discard = row(DISCARD, { abstract: MERGED, pmid: "424242", created_at: "2026-11-02T00:00:00Z" });
    store.seed(keep);
    store.seed(discard);
    store.setDuplicateGroups([group(keep, discard)]);
    expect(await fetchAbstract(KEEP, USER, client)).toBeNull();
    expect(await fetchAbstract(DISCARD, USER, client)).toBe(MERGED);

    const hook = renderHook(() => useDeduplication(USER), { wrapper: wrapper(client) });
    await act(async () => {
      await hook.result.current.scanForDuplicates();
    });
    await act(async () => {
      await hook.result.current.mergeAllGroups(new Map([[0, KEEP]]));
    });
    expect(store.paper(KEEP)!.abstract).toBe(MERGED);
    return { keep, hook };
  }

  it("invalidates exactly the kept paper's abstract key, so the next read returns the merged text", async () => {
    const client = newClient();
    await mergeAfterCachingNull(client);

    expect(client.getQueryState(queryKeys.papers.abstract(KEEP))?.isInvalidated).toBe(true);
    // The discarded paper no longer exists; its entry is left to gcTime, as a deleted paper's is.
    expect(client.getQueryState(queryKeys.papers.abstract(DISCARD))?.isInvalidated).toBe(false);
    expect(await fetchAbstract(KEEP, USER, client)).toBe(MERGED);
  });

  it("the audit's stale-null sequence: a Notes-only Save after the merge keeps the recovered abstract", async () => {
    const client = newClient();
    const { keep } = await mergeAfterCachingNull(client);

    // The list row as it was before the merge's list refetch landed: has_abstract still false.
    renderDialog(listed(keep, { has_abstract: false }), client);
    await loadedWith(MERGED);

    setField("Notes", "After the merge");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "After the merge" }]);
    expect(store.paper(KEEP)!.abstract).toBe(MERGED);
  });

  it("a Notes-only Save made while the post-merge re-read is still in flight omits the abstract", async () => {
    const client = newClient();
    const { keep } = await mergeAfterCachingNull(client);
    store.setAbstractReads("hold");

    renderDialog(listed(keep, { has_abstract: false }), client);
    await waitFor(() => expect(store.heldAbstractReads()).toEqual([KEEP]));
    expect(abstractField()).toBeDisabled();

    setField("Notes", "Quick note");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Quick note" }]);
    expect(store.paper(KEEP)!.abstract).toBe(MERGED);
  });

  it("offline, the post-merge re-read waits instead of using the invalidated null", async () => {
    const client = newClient();
    const { keep } = await mergeAfterCachingNull(client);
    onlineManager.setOnline(false);
    try {
      renderDialog(listed(keep, { has_abstract: false }), client);
      await flushQueryUpdates();
      // Paused, not loaded: the invalidated null must not become an editable empty field.
      expect(abstractField()).toBeDisabled();
      expect(abstractField()).toHaveAttribute("placeholder", "Loading abstract…");
      expect(store.abstractReadCount()).toBe(2);

      await act(async () => onlineManager.setOnline(true));
      await loadedWith(MERGED);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("holds the AI suggestions while the post-merge re-read runs, even for a row still saying has_abstract: false", async () => {
    const client = newClient();
    const { keep } = await mergeAfterCachingNull(client);
    store.setAbstractReads("hold");

    renderDialog(listed(keep, { has_abstract: false }), client);
    await waitFor(() => expect(store.heldAbstractReads()).toEqual([KEEP]));
    expect(screen.getByTestId("ai-organization-hydrating")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Suggest Projects & Tags/ })).toBeDisabled();

    await act(async () => store.releaseAbstractReads());
    await loadedWith(MERGED);
    expect(screen.queryByTestId("ai-organization-hydrating")).not.toBeInTheDocument();
  });

  it("merge-all: each merged group refreshes its own kept paper; a failed group changes no cache entry", async () => {
    const client = newClient();
    const keep1 = row(KEEP, { abstract: null });
    const discard1 = row(DISCARD, { abstract: MERGED });
    const keep2 = row("11111111-1111-4111-8111-000000000003", { abstract: null });
    const discard2 = row("11111111-1111-4111-8111-000000000004", { abstract: "Other abstract" });
    for (const stored of [keep1, discard1, keep2, discard2]) store.seed(stored);
    store.setDuplicateGroups([
      group(keep1, discard1),
      { match_type: "doi", match_value: "10.1/x", papers: [info(keep2), info(discard2)] },
    ]);
    await fetchAbstract(keep1.id, USER, client);
    await fetchAbstract(keep2.id, USER, client);

    const hook = renderHook(() => useDeduplication(USER), { wrapper: wrapper(client) });
    await act(async () => {
      await hook.result.current.scanForDuplicates();
    });
    store.failNextRpc("merge_exact_duplicates", { code: "40001", message: "could not serialize access" });
    await act(async () => {
      await hook.result.current.mergeAllGroups(new Map([[0, keep1.id], [1, keep2.id]]));
    });

    // The first merge call failed, the second succeeded.
    expect(store.rpcs("merge_exact_duplicates").map((r) => r.args.p_keep_id)).toEqual([keep1.id, keep2.id]);
    expect(client.getQueryState(queryKeys.papers.abstract(keep1.id))?.isInvalidated).toBe(false);
    expect(client.getQueryState(queryKeys.papers.abstract(keep2.id))?.isInvalidated).toBe(true);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Merge partially failed" }));
  });

  it("a failed single-group merge leaves the cached abstract exactly as it was", async () => {
    const client = newClient();
    const keep = row(KEEP, { abstract: null });
    const discard = row(DISCARD, { abstract: MERGED });
    store.seed(keep);
    store.seed(discard);
    store.setDuplicateGroups([group(keep, discard)]);
    await fetchAbstract(KEEP, USER, client);

    const hook = renderHook(() => useDeduplication(USER), { wrapper: wrapper(client) });
    await act(async () => {
      await hook.result.current.scanForDuplicates();
    });
    store.failNextRpc("merge_exact_duplicates", { code: "40001", message: "could not serialize access" });
    await act(async () => {
      await hook.result.current.mergeAllGroups(new Map([[0, KEEP]]));
    });

    expect(client.getQueryState(queryKeys.papers.abstract(KEEP))?.isInvalidated).toBe(false);
    expect(client.getQueryData(queryKeys.papers.abstract(KEEP))).toBeNull();
    expect(store.paper(KEEP)!.abstract).toBeNull();
  });
});
