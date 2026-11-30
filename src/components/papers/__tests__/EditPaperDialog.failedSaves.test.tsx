/**
 * What Edit Paper writes after a Save FAILS —
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B and 001C.
 *
 * `updatePaper` makes up to three separate writes: the `papers` UPDATE, then
 * `set_paper_tags`, then `set_paper_projects`. A later one can fail after an
 * earlier one committed, and the client then rolls back its CACHE, not the
 * database. So after a failed Save the dialog cannot know which of its values
 * are stored, and its baseline may describe a row the database no longer has.
 * The rules under test:
 *
 *   - whatever a failed Save tried to write is unconfirmed, and the next Save
 *     writes it again from what the form shows, including when the session was
 *     opened on the optimistic row of a Save that later failed (001B);
 *   - an author list the user restored to its opening text is written back as
 *     the array it was stored as, and only if the stored row no longer holds
 *     it. The stored authors are read before that decision. The provenance is
 *     rebuilt whenever the names change, and nothing is written if the read
 *     fails (001C, R01);
 *   - after a failure, the cache shows what is known to be stored, and every
 *     cache a committed or possibly committed write affected is refreshed:
 *     the list, the paper's abstract, the author identities, the membership
 *     caches (001C, R02);
 *   - a keyword list written back after a failure is the stored array exactly,
 *     not a synonym-mapped version of it (001C, section 7).
 *
 * The harness reads the paper list from the query cache, as Dashboard does, so
 * reopening a paper while its Save is in flight really does hand the dialog
 * the optimistic row. Everything else is real (dialog, `useAbstract`,
 * `prepareEditPaperUpdate`, `updatePaper`, the cache helpers); the Supabase
 * client is the stateful fake. A write the fake answers with no SQLSTATE
 * (`NO_RESPONSE`) is one whose outcome the client cannot know; with
 * `{ commit: true }` it was applied before the answer was lost.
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
import { junctionQueryKey } from "@/lib/filterSets";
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
const ABSTRACT_KEY = queryKeys.papers.abstract("paper-k");
const IDENTITIES_KEY = queryKeys.authorIdentities.all(USER);
const TAG_A = { id: "tag-a", user_id: USER, name: "Tag A", color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Tag;
const TAG_B = { id: "tag-b", user_id: USER, name: "Tag B", color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Tag;
const PROJECT_A = { id: "proj-a", user_id: USER, name: "Project A", description: null, color: "#123456", created_at: "2026-01-01T00:00:00Z" } as Project;
const TAGS = [TAG_A, TAG_B];
const PROJECTS = [PROJECT_A];
/** A Tag and a Project filter's membership caches, as the sidebar filters build them. */
const TAG_JUNCTION_KEY = junctionQueryKey("paper_tags", "any", [TAG_A.id]);
const PROJECT_JUNCTION_KEY = junctionQueryKey("paper_projects", "any", [PROJECT_A.id]);
/** A list cached for other filters, which a committed write's membership change makes stale. */
const STALE_LIST_KEY = queryKeys.papers.list(USER, { ...FILTERS, yearFrom: 2000 }, SORT);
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
/** "Last, First" names from a file import, structured like an NBIB record with an ORCID. */
const FILE_AUTHORS = ["Müller, Jan", "O'Brien, Kate"];
const FILE_PROVENANCE: AuthorProvenance[] = [
  makeAuthorProvenance({
    source: "nbib",
    source_field: "FAU",
    kind: "personal",
    source_name: "Müller, Jan",
    given_name: "Jan",
    family_name: "Müller",
    identifiers: [{ scheme: "ORCID", value: ORCID }],
  }),
  makeAuthorProvenance({
    source: "nbib",
    source_field: "FAU",
    kind: "personal",
    source_name: "O'Brien, Kate",
    given_name: "Kate",
    family_name: "O'Brien",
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
/** Dashboard's synonym pool, as `handleSavePaper` hands it to `prepareEditPaperUpdate`. */
let synonyms: Record<string, string> = {};

function hydrate(raw: PapersPage["papers"][number]): PaperWithTags {
  return {
    ...raw,
    tags: raw.tagIds.map((id) => TAGS.find((tag) => tag.id === id)).filter((tag): tag is Tag => !!tag),
    projects: raw.projectIds.map((id) => PROJECTS.find((project) => project.id === id)).filter((p): p is Project => !!p),
  } as unknown as PaperWithTags;
}

/** A stored row as the list query returns it: no abstract, no provenance, its assignments as id lists. */
function listed(stored: StoredPaper, tagIds: string[], projectIds: string[]): PapersPage["papers"][number] {
  const { abstract, author_provenance: _provenance, ...columns } = stored;
  return { ...columns, has_abstract: abstract !== null, tagIds, projectIds } as unknown as PapersPage["papers"][number];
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
        editingPaper ? updatePaper(editingPaper.id, prepareEditPaperUpdate(changes, synonyms)) : false
      }
      userId={USER}
      aiQuotaStatus={null}
      onAiQuotaRefresh={() => {}}
    />
  );
}

/**
 * Seed the store and the caches with one paper (one Tag, one Project, one
 * identity link), and open it. The identity dataset and two membership caches
 * are seeded too, with no observer, so a test can see whether a write
 * invalidated them.
 */
async function openOn(stored: StoredPaper) {
  store.seed(stored, { tagIds: [TAG_A.id], projectIds: [PROJECT_A.id], identityLinks: ["link-1"] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.tags.all(USER), TAGS);
  client.setQueryData(queryKeys.projects.all(USER), PROJECTS);
  client.setQueryData(IDENTITIES_KEY, { links: [{ paper_id: stored.id, identity_id: "identity-1", author_index: 0 }] });
  client.setQueryData(TAG_JUNCTION_KEY, [stored.id]);
  client.setQueryData(PROJECT_JUNCTION_KEY, [stored.id]);
  client.setQueryData(LIST_KEY, {
    pages: [{ papers: [listed(stored, [TAG_A.id], [PROJECT_A.id])], hasMore: false }],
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

/** What the invalidated list refetch brings back: the paper as the store holds it now. */
function refetchList(client: QueryClient, id = "paper-k") {
  act(() => {
    client.setQueryData(LIST_KEY, {
      pages: [{ papers: [listed(store.paper(id)!, store.tagsOf(id), store.projectsOf(id))], hasMore: false }],
      pageParams: [0],
    });
  });
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
const setField = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const AUTHORS = "Authors (comma-separated)";
const KEYWORDS = "Keywords (comma-separated)";
const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
const save = () => fireEvent.click(saveButton());
const cancel = () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
const closed = () => waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
const removeTagA = () => fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
const patches = () => store.updates().map((update) => update.patch);
const toastTitles = () => mockToast.mock.calls.map(([arg]) => (arg as { title: string }).title);
const errorToasts = () =>
  mockToast.mock.calls.map(([arg]) => arg as { title: string; variant?: string }).filter((t) => t.variant === "destructive").map((t) => t.title);
const invalidated = (client: QueryClient, key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated === true;
/** The database refused the statement: nothing was stored. */
const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };
/** No response at all, as postgrest-js reports a dropped request: the write may or may not have committed. */
const NO_RESPONSE = { code: "", message: "TypeError: Failed to fetch" };

/** The stored provenance is honest manual entries for exactly these names: nothing carried over. */
function expectManualProvenanceFor(provenance: unknown, names: string[]) {
  const entries = provenance as AuthorProvenance[];
  expect(entries.map((entry) => entry.source_name)).toEqual(names);
  for (const entry of entries) {
    expect(entry).toMatchObject({ source: "manual", kind: "unknown", orcid: null, identifiers: [], collective_name: null });
  }
}

beforeEach(() => {
  store.reset();
  vi.clearAllMocks();
  synonyms = {};
});

// ── Restoring fields after a partly committed Save ─────────────────────

describe("after a partly committed Save, the next Save makes the database match the form", () => {
  it("a field restored to its opening value is written back, not skipped", async () => {
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Notes", "Partial");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    // The UPDATE committed before the setter failed.
    expect(store.paper("paper-k")!.notes).toBe("Partial");

    setField("Notes", "Original");
    save();
    await closed();

    expect(patches()).toEqual([{ notes: "Partial" }, { notes: "Original" }]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], []]);
    expect(store.paper("paper-k")!.notes).toBe("Original");
    expect(store.tagsOf("paper-k")).toEqual([]);
  });

  it("undoing every edit still writes — it does not close as if the Save had worked", async () => {
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Notes", "Partial");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));

    // Undo both edits.
    setField("Notes", "Original");
    fireEvent.click(screen.getByRole("button", { name: /Select tags/ }));
    fireEvent.click(await screen.findByRole("option", { name: TAG_A.name }));
    fireEvent.keyDown(screen.getByLabelText("Search tags"), { key: "Escape" });
    await screen.findByRole("button", { name: /1 tag selected/ });
    save();
    await closed();

    expect(patches()).toEqual([{ notes: "Partial" }, { notes: "Original" }]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], [TAG_A.id]]);
    expect(store.paper("paper-k")!.notes).toBe("Original");
    expect(store.tagsOf("paper-k")).toEqual([TAG_A.id]);
  });
});

// ── R01: an author list restored after a failed Save (001C) ────────────

describe("R01: an author list restored to its opening text after a failed Save is reconciled, never silently skipped", () => {
  it("A. the UPDATE committed, set_paper_tags failed: the exact opening list goes back with manual provenance, and only then does the dialog close", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField(AUTHORS, "Jan Müller, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    // The failed Save's authors are stored, and the trigger cleared the link.
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(store.linksOf("paper-k")).toEqual([]);
    // The list shows what is stored, not the rolled-back opening list.
    expect(listRow().authors).toEqual(["Jan Müller", "Lee K"]);

    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    save();
    await closed();

    // What is stored once the dialog closed: the opening array itself, not the text re-split (the
    // collective's comma stays inside it), with truthful provenance aligned to it and no ORCID or
    // collective claim recovered from anywhere. The link the failed Save's change cleared stays cleared.
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(PUBMED_AUTHORS);
    expectManualProvenanceFor(after.author_provenance, PUBMED_AUTHORS);
    expect(store.linksOf("paper-k")).toEqual([]);
    expect(store.tagsOf("paper-k")).toEqual([]);

    // What was sent: the stored authors were read, through the user's own filter, before anything was
    // written; then the names and their provenance went in one UPDATE.
    expect(store.authorReads().map((read) => read.eq)).toEqual([
      [
        ["id", "paper-k"],
        ["user_id", USER],
      ],
    ]);
    const retry = patches()[1];
    expect(retry.authors).toEqual(PUBMED_AUTHORS);
    expectManualProvenanceFor(retry.author_provenance, PUBMED_AUTHORS);
    expect(invalidated(client, IDENTITIES_KEY)).toBe(true);
    expect(toastTitles()).toEqual(["Error updating tags", "Paper updated"]);
  });

  it("B. the UPDATE was refused: restoring the opening text writes no authors, so the ORCID provenance and the identity link stay", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextUpdate(TIMEOUT);

    setField(AUTHORS, "Jan Müller, Lee K");
    setField("Notes", "Edited");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));
    expect(store.paper("paper-k")).toMatchObject({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE, notes: "Original" });

    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    save();
    await closed();

    // What is stored: the opening list with its PubMed provenance, ORCID included, and the link.
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(PUBMED_AUTHORS);
    expect(after.author_provenance).toEqual(PUBMED_PROVENANCE);
    expect((after.author_provenance as AuthorProvenance[])[0].orcid).toBe(ORCID);
    expect(store.linksOf("paper-k")).toEqual(["link-1"]);
    expect(after.notes).toBe("Edited");
    // Checked against the stored row, which still holds the opening list: no author write at all.
    expect(store.authorReads()).toHaveLength(1);
    expect(patches()[1]).toEqual({ notes: "Edited" });
    // Nothing reached the database that could have cleared a link.
    expect(invalidated(client, IDENTITIES_KEY)).toBe(false);
  });

  it("C. no response, but the UPDATE committed: the stored row shows it, and the opening list is written back", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextUpdate(NO_RESPONSE, { commit: true });

    setField(AUTHORS, "Jan Müller, Lee K");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K"]);
    // Uncertain, so the caches it may have affected are refreshed: the trigger may have cleared links.
    expect(invalidated(client, IDENTITIES_KEY)).toBe(true);
    expect(invalidated(client, LIST_KEY)).toBe(true);

    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    save();
    await closed();

    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(PUBMED_AUTHORS);
    expectManualProvenanceFor(after.author_provenance, PUBMED_AUTHORS);
    expect(store.linksOf("paper-k")).toEqual([]);
    expect(store.authorReads()).toHaveLength(1);
  });

  it("C. no response, and the UPDATE never committed: the stored row still holds the opening list, so no author is written", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextUpdate(NO_RESPONSE);

    setField(AUTHORS, "Jan Müller, Lee K");
    setField("Notes", "Edited");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));
    expect(store.paper("paper-k")!.authors).toEqual(PUBMED_AUTHORS);

    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    save();
    await closed();

    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(PUBMED_AUTHORS);
    expect(after.author_provenance).toEqual(PUBMED_PROVENANCE);
    expect(store.linksOf("paper-k")).toEqual(["link-1"]);
    expect(store.authorReads()).toHaveLength(1);
    expect(patches()[1]).toEqual({ notes: "Edited" });
  });

  it("C. when the stored authors cannot be read, nothing is written and the dialog stays open with every edit; a later Save completes", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextUpdate(NO_RESPONSE, { commit: true });
    setField(AUTHORS, "Jan Müller, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));

    store.setAuthorReads("fail");
    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    setField("Notes", "Kept note");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper", "Couldn't save the authors"]));
    expect(saveButton()).toBeEnabled();
    // Fail closed: this Save carried authors, Notes and the Tag change, and wrote none of them.
    expect(patches()).toHaveLength(1);
    expect(store.rpcs()).toEqual([]);
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false);
    // Nothing typed is lost.
    expect(field(AUTHORS)).toHaveValue(PUBMED_AUTHORS.join(", "));
    expect(field("Notes")).toHaveValue("Kept note");
    expect(screen.getByRole("button", { name: /Select tags/ })).toBeInTheDocument();
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(store.tagsOf("paper-k")).toEqual([TAG_A.id]);

    store.setAuthorReads("answer");
    save();
    await closed();
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(PUBMED_AUTHORS);
    expectManualProvenanceFor(after.author_provenance, PUBMED_AUTHORS);
    expect(after.notes).toBe("Kept note");
    expect(store.tagsOf("paper-k")).toEqual([]);
    expect(store.authorReads()).toHaveLength(2);
  });

  it("D. comma names after a Project failure: the exact stored array goes back, never the split text, with no ORCID claimed and no link recovered", async () => {
    await openOn(row({ authors: FILE_AUTHORS, author_provenance: FILE_PROVENANCE }));
    store.failNextRpc("set_paper_projects", TIMEOUT);

    // A genuine edit is still split at every comma (the editor is unchanged): five names.
    setField(AUTHORS, "Müller, Jan, O'Brien, Kate, Lee K");
    fireEvent.click(screen.getByRole("button", { name: `Remove project "${PROJECT_A.name}"` }));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating projects"]));
    expect(store.paper("paper-k")!.authors).toEqual(["Müller", "Jan", "O'Brien", "Kate", "Lee K"]);
    expect(store.linksOf("paper-k")).toEqual([]);

    setField(AUTHORS, FILE_AUTHORS.join(", "));
    save();
    await closed();

    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(FILE_AUTHORS);
    expectManualProvenanceFor(after.author_provenance, FILE_AUTHORS);
    expect(store.linksOf("paper-k")).toEqual([]);
    expect(store.projectsOf("paper-k")).toEqual([]);
    expect(patches()[1].authors).toEqual(FILE_AUTHORS);
  });
});

describe("R01: session safety around a failed Save", () => {
  it("reopening after a partly committed Save shows what is stored, and its Save writes only what it edits", async () => {
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField("Title", "Edited title");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));

    cancel();
    await closed();
    act(() => openPaper(listRow()));
    // The new session's baseline is the stored title, so nothing about it is unconfirmed.
    expect(field("Title")).toHaveValue("Edited title");
    expect(screen.getByRole("button", { name: /1 tag selected/ })).toBeInTheDocument();

    setField("Notes", "Later");
    save();
    await waitFor(() => expect(onOpenChangeSpy.mock.calls.filter(([open]) => open === false)).toHaveLength(2));
    expect(patches()).toEqual([{ title: "Edited title" }, { notes: "Later" }]);
    expect(store.rpcs("set_paper_tags")).toHaveLength(1);
    expect(store.paper("paper-k")).toMatchObject({ title: "Edited title", notes: "Later" });
  });

  it("a session opened on the optimistic row of a Save whose response was lost after it committed writes nothing it does not need to", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.holdUpdates(true);
    setField(AUTHORS, "Jan Müller, Lee K");
    save();
    await waitFor(() => expect(store.updates()).toHaveLength(1));
    act(() => openPaper(null));
    act(() => openPaper(listRow()));
    expect(field(AUTHORS)).toHaveValue("Jan Müller, Lee K");

    store.failNextUpdate(NO_RESPONSE, { commit: true });
    await act(async () => {
      store.holdUpdates(false);
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());

    save();
    await closed();
    // The list the reopened form shows is what the lost write stored: checked, and not rewritten.
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(["Jan Müller", "Lee K"]);
    expectManualProvenanceFor(after.author_provenance, ["Jan Müller", "Lee K"]);
    expect(listRow().authors).toEqual(["Jan Müller", "Lee K"]);
    expect(store.authorReads()).toHaveLength(1);
    expect(patches()).toHaveLength(1);
  });

  it("a session reopened while the author check is out opens on this Save's row, so it never writes the failed attempt's list back", async () => {
    await openOn(row({ authors: FILE_AUTHORS, author_provenance: FILE_PROVENANCE }));
    // The failed attempt: five split names committed, set_paper_tags failed.
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(AUTHORS, "Müller, Jan, O'Brien, Kate, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));

    // The restoration: its author check is held, and the user closes and reopens the paper meanwhile.
    store.setAuthorReads("hold");
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(AUTHORS, FILE_AUTHORS.join(", "));
    save();
    await waitFor(() => expect(store.heldAuthorReadCount()).toBe(1));
    act(() => openPaper(null));
    act(() => openPaper(listRow()));
    expect(field(AUTHORS)).toHaveValue(FILE_AUTHORS.join(", "));

    // The check finds the split names, so the restoration is written; its Tag write fails again.
    store.setAuthorReads("answer");
    await act(async () => store.releaseAuthorReads());
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags", "Error updating tags"]));
    expect(store.paper("paper-k")!.authors).toEqual(FILE_AUTHORS);

    // The reopened session retries what failed. Its authors are the restored list, which is stored.
    await waitFor(() => expect(saveButton()).toBeEnabled());
    save();
    await closed();
    const after = store.paper("paper-k")!;
    expect(after.authors).toEqual(FILE_AUTHORS);
    expectManualProvenanceFor(after.author_provenance, FILE_AUTHORS);
    expect(store.tagsOf("paper-k")).toEqual([]);
  });

  it("a write refused after the author check leaves the list on the stored authors, not on the ones it showed before", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextUpdate(NO_RESPONSE, { commit: true });
    setField(AUTHORS, "Jan Müller, Lee K");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));
    // Uncertain, so the list went back to the opening names, though the change is stored.
    expect(listRow().authors).toEqual(PUBMED_AUTHORS);

    store.failNextUpdate(TIMEOUT);
    setField(AUTHORS, PUBMED_AUTHORS.join(", "));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper", "Error updating paper"]));
    // The check read the stored names; the refused restoration leaves the list on them.
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K"]);
    expect(listRow().authors).toEqual(["Jan Müller", "Lee K"]);
    expect(store.authorReads()).toHaveLength(1);
  });
});

// ── R02: caches after a partly committed or uncertain Save (001C) ──────

describe("R02: after a partly committed or uncertain Save, the caches it affected are reconciled", () => {
  it("E. abstract replaced, then a Tag failure: the paper's abstract is re-read, so the old cached text is not kept", async () => {
    const client = await openOn(row());
    expect(client.getQueryData(ABSTRACT_KEY)).toBe("Stored abstract");
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Abstract", "Edited abstract");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    expect(store.paper("paper-k")!.abstract).toBe("Edited abstract");
    // The read refreshes the cache. It is not the draft's to change: the form keeps what the user typed.
    await waitFor(() => expect(client.getQueryData(ABSTRACT_KEY)).toBe("Edited abstract"));
    expect(field("Abstract")).toHaveValue("Edited abstract");

    // Reopened once the list has refetched: the row carries no abstract, so the dialog uses the cache.
    cancel();
    await closed();
    refetchList(client);
    act(() => openPaper(listRow()));
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("Edited abstract");
  });

  it("E. no abstract, then text, then a Tag failure: reopening shows the stored text", async () => {
    const client = await openOn(row({ abstract: null }));
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Abstract", "Now written");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    await waitFor(() => expect(client.getQueryData(ABSTRACT_KEY)).toBe("Now written"));

    cancel();
    await closed();
    refetchList(client);
    act(() => openPaper(listRow()));
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("Now written");
  });

  it("E. text cleared, then a Tag failure: reopening before the list refetches shows no abstract, not the old text", async () => {
    const client = await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField("Abstract", "");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    expect(store.paper("paper-k")!.abstract).toBeNull();
    await waitFor(() => expect(client.getQueryData(ABSTRACT_KEY)).toBeNull());

    // The list row still says has_abstract: true, and the old text was cached as consistent with it.
    cancel();
    await closed();
    act(() => openPaper(listRow()));
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("");
  });

  it("E. while the abstract re-read is pending, the field waits, an unrelated edit made meanwhile survives, and the read fills in what is stored", async () => {
    const client = await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);
    store.setAbstractReads("hold");

    setField("Abstract", "Edited abstract");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    await waitFor(() => expect(store.heldAbstractReads()).toEqual(["paper-k"]));

    cancel();
    await closed();
    refetchList(client);
    act(() => openPaper(listRow()));
    expect(field("Abstract")).toBeDisabled();
    expect(field("Abstract")).toHaveAttribute("placeholder", "Loading abstract…");

    setField("Notes", "Typed during the read");
    await act(async () => store.releaseAbstractReads());
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("Edited abstract");
    expect(field("Notes")).toHaveValue("Typed during the read");

    save();
    await waitFor(() => expect(onOpenChangeSpy.mock.calls.filter(([open]) => open === false)).toHaveLength(2));
    expect(patches()).toEqual([{ abstract: "Edited abstract" }, { notes: "Typed during the read" }]);
  });

  it("E. when the abstract re-read fails, the field says so, a Save leaves the abstract alone, and Retry loads what is stored", async () => {
    const client = await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);
    store.setAbstractReads("fail");

    setField("Abstract", "Edited abstract");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    await waitFor(() => expect(client.getQueryState(ABSTRACT_KEY)?.status).toBe("error"));

    cancel();
    await closed();
    refetchList(client);
    act(() => openPaper(listRow()));
    await screen.findByText("Couldn't load the abstract. Saving leaves it unchanged.");
    expect(field("Abstract")).toBeDisabled();
    // The cached "Stored abstract" is never shown: it is known to be out of date.
    expect(field("Abstract")).toHaveValue("");

    store.setAbstractReads("answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("Edited abstract");
  });

  it("E. a Save while the re-read failed writes the other fields and leaves the abstract as stored", async () => {
    const client = await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);
    store.setAbstractReads("fail");
    setField("Abstract", "Edited abstract");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    await waitFor(() => expect(client.getQueryState(ABSTRACT_KEY)?.status).toBe("error"));

    cancel();
    await closed();
    refetchList(client);
    act(() => openPaper(listRow()));
    await screen.findByText("Couldn't load the abstract. Saving leaves it unchanged.");
    setField("Notes", "Later");
    save();
    await waitFor(() => expect(onOpenChangeSpy.mock.calls.filter(([open]) => open === false)).toHaveLength(2));
    expect(patches()).toEqual([{ abstract: "Edited abstract" }, { notes: "Later" }]);
    expect(store.paper("paper-k")!.abstract).toBe("Edited abstract");
  });

  it("E. after an uncertain UPDATE of the abstract, the row no longer vouches for an older one: reopening reads what is stored", async () => {
    const client = await openOn(row());
    // A first Save leaves the row carrying an abstract: its UPDATE committed, its Tag write failed.
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField("Abstract", "First edit");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    expect(listRow().abstract).toBe("First edit");

    // The next Save changes the abstract again; its UPDATE commits, but the answer is lost.
    store.failNextUpdate(NO_RESPONSE, { commit: true });
    setField("Abstract", "Second edit");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags", "Error updating paper"]));
    expect(store.paper("paper-k")!.abstract).toBe("Second edit");
    expect(listRow().abstract).toBeUndefined();
    await waitFor(() => expect(client.getQueryData(ABSTRACT_KEY)).toBe("Second edit"));

    // Reopened before the list refetches: the dialog reads the abstract instead of trusting the row.
    cancel();
    await closed();
    act(() => openPaper(listRow()));
    await waitFor(() => expect(field("Abstract")).toBeEnabled());
    expect(field("Abstract")).toHaveValue("Second edit");
  });

  it("E. after an uncertain UPDATE that did not commit, the list keeps the stored values, the abstract is re-read as stored, and the form keeps what was typed", async () => {
    const client = await openOn(row());
    const reads = store.abstractReadCount();
    store.failNextUpdate(NO_RESPONSE);
    setField("Title", "Typed title");
    setField("Abstract", "Typed abstract");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));

    // Nothing is known to be stored, so nothing is put back on the row.
    expect(listRow().title).toBe("Original title");
    // The abstract may have changed, so it is read again: it did not.
    await waitFor(() => expect(store.abstractReadCount()).toBe(reads + 1));
    await waitFor(() => expect(client.getQueryData(ABSTRACT_KEY)).toBe("Stored abstract"));
    // A read is never the draft's to change.
    expect(field("Abstract")).toHaveValue("Typed abstract");
    expect(field("Title")).toHaveValue("Typed title");
  });

  it("a write refused after an uncertain one re-issues the list refresh it cancelled, instead of dropping it", async () => {
    const client = await openOn(row());
    store.failNextUpdate(NO_RESPONSE, { commit: true });
    setField("Title", "Edited title");
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));
    expect(invalidated(client, LIST_KEY)).toBe(true);
    expect(listRow().title).toBe("Original title");

    // Saved again before that refresh landed, and refused: this write reached nothing.
    store.failNextUpdate(TIMEOUT);
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper", "Error updating paper"]));
    expect(store.paper("paper-k")!.title).toBe("Edited title");
    expect(listRow().title).toBe("Original title");
    expect(invalidated(client, LIST_KEY)).toBe(true);
  });

  it("F. an author change committed before a Tag failure refreshes the author-identity cache, though the Save failed", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextRpc("set_paper_tags", TIMEOUT);

    setField(AUTHORS, "Jan Müller, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));

    // The trigger cleared the link in the same transaction as the committed UPDATE.
    expect(store.linksOf("paper-k")).toEqual([]);
    expect(invalidated(client, IDENTITIES_KEY)).toBe(true);
    expect(invalidated(client, LIST_KEY)).toBe(true);
    // The Tag set did not change, so its membership caches are not refreshed for it.
    expect(invalidated(client, TAG_JUNCTION_KEY)).toBe(false);
  });

  it("G. Tags committed, Projects refused: the cache keeps the stored Tags, membership caches are refreshed, the draft survives, and the retry writes both sets", async () => {
    const client = await openOn(row());
    client.setQueryData(STALE_LIST_KEY, { pages: [{ papers: [], hasMore: false }], pageParams: [0] });
    store.failNextRpc("set_paper_projects", TIMEOUT);

    fireEvent.click(screen.getByRole("button", { name: /1 tag selected/ }));
    fireEvent.click(await screen.findByRole("option", { name: TAG_B.name }));
    fireEvent.keyDown(screen.getByLabelText("Search tags"), { key: "Escape" });
    await screen.findByRole("button", { name: /2 tags selected/ });
    fireEvent.click(screen.getByRole("button", { name: `Remove project "${PROJECT_A.name}"` }));
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating projects"]));

    expect(store.tagsOf("paper-k")).toEqual([TAG_A.id, TAG_B.id]);
    expect(store.projectsOf("paper-k")).toEqual([PROJECT_A.id]);
    expect(listRow().tags.map((t) => t.id)).toEqual([TAG_A.id, TAG_B.id]);
    expect(listRow().projects.map((p) => p.id)).toEqual([PROJECT_A.id]);
    expect(invalidated(client, TAG_JUNCTION_KEY)).toBe(true);
    expect(invalidated(client, PROJECT_JUNCTION_KEY)).toBe(true);
    expect(invalidated(client, LIST_KEY)).toBe(true);
    // A list cached for other filters may hold the old membership: it is dropped, as after a success.
    expect(client.getQueryData(STALE_LIST_KEY)).toBeUndefined();
    // No paper column was written, so neither the abstract nor the identities are touched.
    expect(invalidated(client, IDENTITIES_KEY)).toBe(false);

    expect(screen.getByRole("button", { name: /2 tags selected/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Select projects/ })).toBeInTheDocument();

    save();
    await closed();
    expect(patches()).toEqual([]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([
      [TAG_A.id, TAG_B.id],
      [TAG_A.id, TAG_B.id],
    ]);
    expect(store.rpcs("set_paper_projects").map((r) => r.args.p_project_ids)).toEqual([[], []]);
    expect(store.tagsOf("paper-k")).toEqual([TAG_A.id, TAG_B.id]);
    expect(store.projectsOf("paper-k")).toEqual([]);
  });

  it("G. a Tag setter with no response may have committed: the membership caches and the list are refreshed", async () => {
    const client = await openOn(row());
    store.failNextRpc("set_paper_tags", NO_RESPONSE, { commit: true });

    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    expect(store.tagsOf("paper-k")).toEqual([]);
    expect(invalidated(client, TAG_JUNCTION_KEY)).toBe(true);
    expect(invalidated(client, LIST_KEY)).toBe(true);
  });

  it("a refused first write reached nothing: the rollback is exact, and no cache is refreshed", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    client.setQueryData(STALE_LIST_KEY, { pages: [{ papers: [], hasMore: false }], pageParams: [0] });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const reads = store.abstractReadCount();
    store.failNextUpdate(TIMEOUT);

    setField(AUTHORS, "Jan Müller, Lee K");
    setField("Abstract", "Edited abstract");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating paper"]));

    expect(listRow().authors).toEqual(PUBMED_AUTHORS);
    expect(listRow().tags.map((t) => t.id)).toEqual([TAG_A.id]);
    expect(invalidate).not.toHaveBeenCalled();
    expect(client.getQueryData(STALE_LIST_KEY)).toBeDefined();
    expect(invalidated(client, LIST_KEY)).toBe(false);
    expect(invalidated(client, IDENTITIES_KEY)).toBe(false);
    expect(invalidated(client, TAG_JUNCTION_KEY)).toBe(false);
    expect(store.abstractReadCount()).toBe(reads);
  });
});

// ── Keywords written back after a failed Save (001C, section 7) ────────

describe("a keyword list restored after a failed Save is the stored array exactly", () => {
  async function failThenRestore(stored: string[], edit: string) {
    await openOn(row({ keywords: stored, raw_keywords: stored }));
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(KEYWORDS, edit);
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    setField(KEYWORDS, stored.join(", "));
    save();
    await closed();
    return patches()[1].keywords;
  }

  it("keeps keywords with commas in them whole", async () => {
    const stored = ["Neoplasms, Experimental", "Clinical Trial, Phase II"];
    expect(await failThenRestore(stored, "sleep")).toEqual(stored);
    expect(store.paper("paper-k")!.keywords).toEqual(stored);
  });

  it("does not map a stored keyword through the synonym pool", async () => {
    synonyms = { "heart attack": "Myocardial Infarction" };
    const stored = ["Heart Attack", "Sleep"];
    expect(await failThenRestore(stored, "Sleep")).toEqual(stored);
    expect(store.paper("paper-k")!.keywords).toEqual(stored);
  });

  it("does not merge stored spellings that canonicalization would treat as one", async () => {
    const stored = ["COVID-19", "covid-19", "Covid, Long"];
    expect(await failThenRestore(stored, "x")).toEqual(stored);
    expect(store.paper("paper-k")!.keywords).toEqual(stored);
  });

  it("still canonicalizes a genuine edit: synonyms mapped, case repeats dropped", async () => {
    synonyms = { "heart attack": "Myocardial Infarction" };
    await openOn(row());
    setField(KEYWORDS, "heart attack, Sleep, sleep");
    save();
    await closed();
    expect(patches()).toEqual([{ keywords: ["Myocardial Infarction", "Sleep"] }]);
  });

  it("canonicalizes a genuine edit again when a failed Save is simply retried", async () => {
    synonyms = { "heart attack": "Myocardial Infarction" };
    await openOn(row());
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(KEYWORDS, "heart attack");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    save();
    await closed();
    expect(patches().map((patch) => patch.keywords)).toEqual([["Myocardial Infarction"], ["Myocardial Infarction"]]);
    expect(store.paper("paper-k")!.keywords).toEqual(["Myocardial Infarction"]);
  });
});

// ── J: the ordinary path is unchanged ──────────────────────────────────

describe("J. the ordinary Save path is unchanged by 001C", () => {
  it("a Notes-only Save writes Notes alone: no author read, no provenance, no assignment RPC, no identity refresh", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    setField("Notes", "Only this");
    save();
    await closed();
    expect(store.requests.filter((r) => r.kind !== "select" || r.columns !== "abstract")).toEqual([
      { kind: "update", table: "papers", patch: { notes: "Only this" }, eq: [["id", "paper-k"], ["user_id", USER]] },
    ]);
    expect(store.paper("paper-k")!.author_provenance).toEqual(PUBMED_PROVENANCE);
    expect(store.linksOf("paper-k")).toEqual(["link-1"]);
    expect(invalidated(client, IDENTITIES_KEY)).toBe(false);
  });

  it("a Notes-only Save on a paper whose author write failed reads no authors and writes Notes alone", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(AUTHORS, "Jan Müller, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    cancel();
    await closed();

    act(() => openPaper(listRow()));
    const before = store.requests.length;
    setField("Notes", "Only notes");
    save();
    await waitFor(() => expect(onOpenChangeSpy.mock.calls.filter(([open]) => open === false)).toHaveLength(2));
    expect(store.authorReads()).toEqual([]);
    expect(store.requests.slice(before)).toEqual([
      { kind: "update", table: "papers", patch: { notes: "Only notes" }, eq: [["id", "paper-k"], ["user_id", USER]] },
    ]);
  });

  it("a Save with nothing changed makes no request", async () => {
    await openOn(row());
    const before = store.requests.length;
    save();
    await closed();
    expect(store.requests.length).toBe(before);
  });

  it("a genuine author edit with no failed Save behind it is decided from the list: no read, provenance and links replaced in one UPDATE", async () => {
    const client = await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    setField(AUTHORS, "Jan Müller, Lee K");
    save();
    await closed();
    expect(store.authorReads()).toEqual([]);
    expect(patches()).toHaveLength(1);
    expectManualProvenanceFor(patches()[0].author_provenance, ["Jan Müller", "Lee K"]);
    expect(store.linksOf("paper-k")).toEqual([]);
    expect(invalidated(client, IDENTITIES_KEY)).toBe(true);
  });

  it("once an author Save succeeds after a failure, the next author edit is decided from the list again", async () => {
    await openOn(row({ authors: PUBMED_AUTHORS, author_provenance: PUBMED_PROVENANCE }));
    store.failNextRpc("set_paper_tags", TIMEOUT);
    setField(AUTHORS, "Jan Müller, Lee K");
    removeTagA();
    save();
    await waitFor(() => expect(errorToasts()).toEqual(["Error updating tags"]));
    save();
    await closed();
    expect(store.authorReads()).toHaveLength(1);

    act(() => openPaper(listRow()));
    setField(AUTHORS, "Jan Müller, Lee K, Third Author");
    save();
    await waitFor(() => expect(onOpenChangeSpy.mock.calls.filter(([open]) => open === false)).toHaveLength(2));
    expect(store.authorReads()).toHaveLength(1);
    expect(store.paper("paper-k")!.authors).toEqual(["Jan Müller", "Lee K", "Third Author"]);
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
    await closed();
    expect(patches()).toEqual([
      { title: "Edited title", notes: "Edited note" },
      { title: "Edited title", notes: "Edited note" },
    ]);
    expect(store.paper("paper-k")).toMatchObject({ title: "Edited title", notes: "Edited note" });
  });

  it("writes a reopened author list and abstract too, with the provenance rebuilt to match", async () => {
    await openOn(row({ authors: ["Jan Müller"], author_provenance: [PUBMED_PROVENANCE[0]] }));
    await reopenDuringSave(() => {
      setField(AUTHORS, "Jan Müller, Lee K");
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
    await closed();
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
    await closed();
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
    await closed();
    // Paper B's Save is a no-op: K's unconfirmed write is K's, not B's.
    expect(patches()).toEqual([{ notes: "On K" }]);
  });
});
