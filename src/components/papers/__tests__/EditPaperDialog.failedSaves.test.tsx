/**
 * What Edit Paper writes after a Save FAILS —
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B.
 *
 * `updatePaper` makes up to three separate writes: the `papers` UPDATE, then
 * `set_paper_tags`, then `set_paper_projects`. A later one can fail after an
 * earlier one committed, and the client then rolls back its CACHE, not the
 * database. So after a failed Save the dialog cannot know which of its values
 * are stored, and its baseline may describe a row the database no longer has.
 * The rule under test: whatever a failed Save tried to write is unconfirmed,
 * and the next Save writes it again from what the form shows — including when
 * the session was opened on the optimistic row of a Save that later failed.
 *
 * The harness reads the paper list from the query cache, as Dashboard does, so
 * reopening a paper while its Save is in flight really does hand the dialog
 * the optimistic row. Everything else is real (dialog, `useAbstract`,
 * `updatePaper`, the cache helpers); the Supabase client is the stateful fake.
 */

import { useState } from "react";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { PaperWithTags, Project, Tag } from "@/types/database";
import type { PapersPage, ServerFilterParams, ServerSortParams } from "@/hooks/papers/types";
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
import { makeAuthorProvenance, type AuthorProvenance } from "@/lib/authorProvenance";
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

// ── Fixtures and a list-backed harness ─────────────────────────────────

const USER = "user-1";
const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: [], notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: "insert_order", sortAscending: false };
const LIST_KEY = queryKeys.papers.list(USER, FILTERS, SORT);
const TAG_A = { id: "tag-a", user_id: USER, name: "Tag A", color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Tag;
const TAG_B = { id: "tag-b", user_id: USER, name: "Tag B", color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Tag;
const PROJECT_A = { id: "proj-a", user_id: USER, name: "Project A", description: null, color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Project;
const TAGS = [TAG_A, TAG_B];
const PROJECTS = [PROJECT_A];
const ORCID = "0000-0002-1825-0097";
const PUBMED_AUTHORS = ["Jan Müller", "ABC Consortium, Writing Group"];
const PUBMED_PROVENANCE: AuthorProvenance[] = [
  makeAuthorProvenance({
    source: "pubmed_api",
    source_field: "Author",
    kind: "personal",
    source_name: "Jan Müller",
    given_name: "Jan",
    family_name: "Müller",
    identifiers: [{ scheme: "ORCID", value: ORCID }],
  }),
  makeAuthorProvenance({
    source: "pubmed_api",
    source_field: "CollectiveName",
    kind: "collective",
    source_name: "ABC Consortium, Writing Group",
    collective_name: "ABC Consortium, Writing Group",
  }),
];

function row(over: Partial<StoredPaper> = {}): StoredPaper {
  return {
    id: "paper-k",
    user_id: USER,
    title: "Original title",
    authors: ["Müller, Jan", "O'Brien, Kate"],
    author_provenance: null,
    year: 2021,
    journal: "J Test",
    pmid: null,
    doi: null,
    abstract: "Stored abstract",
    study_type: null,
    raw_study_type: null,
    statistical_methods: null,
    keywords: ["Neoplasms, Experimental"],
    raw_keywords: ["Neoplasms, Experimental"],
    mesh_terms: [],
    substances: [],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    tldr: null,
    notes: "Original",
    insert_order: 1,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

const onOpenChangeSpy = vi.fn();
let openPaper: (paper: PaperWithTags | null) => void = () => {};
/** The paper as the list shows it NOW (optimistic or rolled back), as Dashboard's Edit button would pass it. */
let listRow: () => PaperWithTags = () => {
  throw new Error("harness not rendered");
};

function hydrate(raw: PapersPage["papers"][number]): PaperWithTags {
  return {
    ...raw,
    tags: raw.tagIds.map((id) => TAGS.find((tag) => tag.id === id)).filter((tag): tag is Tag => !!tag),
    projects: raw.projectIds.map((id) => PROJECTS.find((project) => project.id === id)).filter((p): p is Project => !!p),
  } as unknown as PaperWithTags;
}

function Harness() {
  const client = useQueryClient();
  // Subscribed like Dashboard's `usePapers`: an optimistic update and its
  // rollback both re-render this, so `updatePaper` always sees the list as the
  // cache holds it — which its provenance guard compares against.
  const { data } = useQuery<InfiniteData<PapersPage>>({
    queryKey: LIST_KEY,
    queryFn: () => client.getQueryData<InfiniteData<PapersPage>>(LIST_KEY)!,
    enabled: false,
    staleTime: Infinity,
  });
  const papers = (data?.pages ?? []).flatMap((page) => page.papers).map(hydrate);
  listRow = () => (client.getQueryData<InfiniteData<PapersPage>>(LIST_KEY)?.pages ?? []).flatMap((page) => page.papers).map(hydrate)[0];
  const [editingPaper, setEditingPaper] = useState<PaperWithTags | null>(() => papers[0] ?? null);
  openPaper = setEditingPaper;
  const { updatePaper } = usePaperMutations(USER, papers, PROJECTS, TAGS, undefined, FILTERS, SORT);
  return (
    <EditPaperDialog
      paper={editingPaper}
      projects={PROJECTS}
      tags={TAGS}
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

/** Seed the store and the list cache with one paper (one Tag, one Project), and open it. */
async function openOn(stored: StoredPaper) {
  store.seed(stored, { tagIds: [TAG_A.id], projectIds: [PROJECT_A.id], identityLinks: ["link-1"] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { abstract, author_provenance: _provenance, ...columns } = stored;
  client.setQueryData(queryKeys.tags.all(USER), TAGS);
  client.setQueryData(queryKeys.projects.all(USER), PROJECTS);
  client.setQueryData(LIST_KEY, {
    pages: [{ papers: [{ ...columns, has_abstract: abstract !== null, tagIds: [TAG_A.id], projectIds: [PROJECT_A.id] }], hasMore: false }],
    pageParams: [0],
  });
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(field("Abstract")).toBeEnabled());
  return client;
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
const setField = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
const save = () => fireEvent.click(saveButton());
const patches = () => store.updates().map((update) => update.patch);
const errorToasts = () =>
  mockToast.mock.calls.map(([arg]) => arg as { title: string; variant?: string }).filter((t) => t.variant === "destructive").map((t) => t.title);
const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };

beforeEach(() => {
  store.reset();
  vi.clearAllMocks();
});

// ── Restoring fields after a partly committed Save ─────────────────────

describe("after a partly committed Save, the next Save makes the database match the form", () => {
  it("a field restored to its opening value is written back, not skipped", async () => {
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Notes", "Partial");
    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    // The UPDATE committed before the setter failed.
    expect(store.paper("paper-k")!.notes).toBe("Partial");

    setField("Notes", "Original");
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));

    expect(patches()).toEqual([{ notes: "Partial" }, { notes: "Original" }]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], []]);
    expect(store.paper("paper-k")!.notes).toBe("Original");
    expect(store.tagsOf("paper-k")).toEqual([]);
  });

  it("undoing every edit still writes — it does not close as if the Save had worked", async () => {
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Notes", "Partial");
    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));

    // Undo both edits.
    setField("Notes", "Original");
    fireEvent.click(screen.getByRole("button", { name: /Select tags/ }));
    fireEvent.click(await screen.findByRole("option", { name: TAG_A.name }));
    fireEvent.keyDown(screen.getByLabelText("Search tags"), { key: "Escape" });
    await screen.findByRole("button", { name: /1 tag selected/ });
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));

    expect(patches()).toEqual([{ notes: "Partial" }, { notes: "Original" }]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], [TAG_A.id]]);
    expect(store.paper("paper-k")!.notes).toBe("Original");
    expect(store.tagsOf("paper-k")).toEqual([TAG_A.id]);
  });

  it("an author list restored to its opening text is left as the failed attempt stored it, its provenance still aligned (retained limitation)", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Authors (comma-separated)", "Jan Müller, Lee K");
    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(store.linksOf("paper-k")).toEqual([]);

    setField("Authors (comma-separated)", PUBMED_AUTHORS.join(", "));
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));

    // The restore is not written: writing it would pair the restored names with
    // the manual provenance the failed attempt stored, which the dialog cannot see.
    expect(patches()).toHaveLength(1);
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(["Jan Müller", "Lee K"]);
    expect((after.author_provenance as AuthorProvenance[]).map((p) => p.source_name)).toEqual(after.authors);
    expect(store.tagsOf("paper-k")).toEqual([]);
  });
});

// ── A session opened on the optimistic row of a Save that then fails ───

describe("a session opened while its paper's Save is in flight", () => {
  /** Session 1 saves `edit`, the user closes it and reopens the paper from the list while the write is held. */
  async function reopenDuringSave(edit: () => void) {
    store.holdUpdates(true);
    edit();
    save();
    await waitFor(() => expect(store.updates()).toHaveLength(1));
    act(() => openPaper(null));
    act(() => openPaper(listRow()));
  }

  it("writes what it shows if that Save fails: the optimistic values are not taken as stored", async () => {
    await openOn(row());
    await reopenDuringSave(() => {
      setField("Title", "Edited title");
      setField("Notes", "Edited note");
    });
    // The reopened session shows the optimistic row, and is held until the old Save settles.
    expect(field("Title")).toHaveValue("Edited title");
    expect(saveButton()).toBeDisabled();

    store.failNextUpdate(TIMEOUT);
    await act(async () => {
      store.holdUpdates(false);
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(errorToasts()).toEqual(["Error updating paper"]);
    // The list is rolled back; the reopened form still shows the values it opened with.
    expect(listRow().title).toBe("Original title");
    expect(field("Title")).toHaveValue("Edited title");

    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
    expect(patches()).toEqual([
      { title: "Edited title", notes: "Edited note" },
      { title: "Edited title", notes: "Edited note" },
    ]);
    expect(store.paper("paper-k")).toMatchObject({ title: "Edited title", notes: "Edited note" });
  });

  it("writes a reopened author list and abstract too, with the provenance rebuilt to match", async () => {
    await openOn(row({ authors: ["Jan Müller"], author_provenance: [PUBMED_PROVENANCE[0]] }));
    await reopenDuringSave(() => {
      setField("Authors (comma-separated)", "Jan Müller, Lee K");
      setField("Abstract", "Edited abstract");
    });
    expect(field("Abstract")).toHaveValue("Edited abstract");

    store.failNextUpdate(TIMEOUT);
    await act(async () => {
      store.holdUpdates(false);
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());

    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
    const retry = patches()[1];
    expect(retry.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(retry.abstract).toBe("Edited abstract");
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(after.abstract).toBe("Edited abstract");
    expect((after.author_provenance as AuthorProvenance[]).map((p) => [p.source, p.source_name])).toEqual([
      ["manual", "Jan Müller"],
      ["manual", "Lee K"],
    ]);
  });

  it("writes nothing extra if that Save succeeds: the optimistic row is then what is stored", async () => {
    await openOn(row());
    await reopenDuringSave(() => setField("Title", "Edited title"));

    await act(async () => {
      store.holdUpdates(false);
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(store.paper("paper-k")!.title).toBe("Edited title");

    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
    expect(patches()).toEqual([{ title: "Edited title" }]);
  });

  it("a session on another paper is not touched by that Save's failure", async () => {
    const client = await openOn(row());
    store.seed(row({ id: "paper-b", title: "Paper B" }));
    client.setQueryData<InfiniteData<PapersPage>>(LIST_KEY, (old) =>
      old && {
        ...old,
        pages: [
          {
            ...old.pages[0],
            papers: [
              ...old.pages[0].papers,
              { ...old.pages[0].papers[0], id: "paper-b", title: "Paper B", tagIds: [], projectIds: [] },
            ],
          },
        ],
      },
    );
    store.holdUpdates(true);
    setField("Notes", "On K");
    save();
    await waitFor(() => expect(store.updates()).toHaveLength(1));
    act(() => openPaper(null));
    act(() => openPaper(hydrate(client.getQueryData<InfiniteData<PapersPage>>(LIST_KEY)!.pages[0].papers[1])));

    store.failNextUpdate(TIMEOUT);
    await act(async () => {
      store.holdUpdates(false);
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());

    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
    // Paper B's Save is a no-op: K's unconfirmed write is K's, not B's.
    expect(patches()).toEqual([{ notes: "On K" }]);
  });
});
