/**
 * Edit Paper writes only what the user changed —
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B (Q3 findings F01 and F16,
 * plus the Tag/Project assignment writes).
 *
 * Nothing between the click and the database boundary is mocked: the real
 * `EditPaperDialog`, the real `useAbstract` read, `prepareEditPaperUpdate`
 * (what Dashboard's `handleSavePaper` hands `updatePaper`; the harness below
 * repeats that one line, and `Dashboard.editPaperSave.test.ts` pins it in
 * Dashboard) and the real `usePaperMutations.updatePaper`. Only the Supabase
 * client is replaced, by a
 * stateful fake (`editPaperFakeStore`) that also reproduces the provenance
 * CHECK and the identity-link trigger, so each test asserts both what was SENT
 * and what is STORED afterwards.
 *
 * The papers under test come from the real import paths: each fixture is the
 * output of the committed CSV, BibTeX, RIS, NBIB or EndNote parser (or a
 * PubMed-shaped provider record), normalized by `normalizePaperData` and shaped
 * the way the bulk insert stores it.
 */

import { useState } from "react";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaperWithTags, Project, Tag } from "@/types/database";
import type { AiQuotaStatus } from "@/hooks/useAiQuota";
import type { OrganizationSuggestions } from "@/lib/suggestPaperOrganizationEdge";
import type { ServerFilterParams, ServerSortParams } from "@/hooks/papers/types";
import type { StoredPaper } from "./editPaperFakeStore";

const { mockToast, mockSuggest } = vi.hoisted(() => ({ mockToast: vi.fn(), mockSuggest: vi.fn() }));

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

vi.mock("@/lib/suggestPaperOrganizationEdge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/suggestPaperOrganizationEdge")>();
  return { ...actual, suggestPaperOrganization: mockSuggest };
});

import { EditPaperDialog } from "../EditPaperDialog";
import { editPaperStore as store } from "./editPaperFakeStore";
import { usePaperMutations } from "@/hooks/papers/usePaperMutations";
import { parseBibTeX, parseCSV, parseEndNoteTagged, parseNBIB, parseRIS } from "@/lib/importParsers";
import { normalizePaperData, type NormalizationConfig, type RawPaperData } from "@/lib/normalizePaperData";
import { makeAuthorProvenance, normalizeAuthorProvenanceForStorage, type AuthorProvenance } from "@/lib/authorProvenance";
import { parseCommaList, prepareEditPaperUpdate } from "@/lib/editPaperDraft";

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

// ── Fixtures from the real import paths ────────────────────────────────

const USER = "user-1";
const NL = String.fromCharCode(10);
const ORCID = "0000-0002-1825-0097";
const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: [], notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: "insert_order", sortAscending: false };
const NO_POOLS: NormalizationConfig = { synonymLookup: {}, poolStudyTypes: [], poolKeywords: [], synonymGroups: [] };
const SYNONYMS: Record<string, string> = { cancer: "Neoplasms", neoplasms: "Neoplasms" };

const taxonomy = (kind: "tag" | "proj", suffix: string) => ({
  id: `${kind}-${suffix}`,
  user_id: USER,
  name: `${kind === "tag" ? "Tag" : "Project"} ${suffix.toUpperCase()}`,
  color: "#123456",
  created_at: "2026-01-01T00:00:00Z",
});
const TAG_A = taxonomy("tag", "a") as Tag;
const TAG_B = taxonomy("tag", "b") as Tag;
const PROJECT_A = { ...taxonomy("proj", "a"), description: null } as Project;
const PROJECT_B = { ...taxonomy("proj", "b"), description: null } as Project;
const TAGS = [TAG_A, TAG_B];
const PROJECTS = [PROJECT_A, PROJECT_B];

const FILE_AUTHORS = ["Müller, Jan", "O'Brien, Kate", "ABC Consortium, Writing Group"];

interface Fixture {
  /** The row as stored: abstract and provenance included. */
  stored: StoredPaper;
  /** The row as the paper list hands it to the dialog: no abstract, no provenance. */
  listed: PaperWithTags;
}

/** Store one parsed record the way the bulk insert does, and list it the way the paper list does. */
function stored(id: string, raw: RawPaperData, over: Record<string, unknown> = {}): Fixture {
  const n = normalizePaperData(raw, NO_POOLS);
  const row: StoredPaper = {
    id,
    user_id: USER,
    title: n.title,
    authors: n.authors,
    author_provenance: normalizeAuthorProvenanceForStorage(n.author_provenance, n.authors),
    year: n.year,
    journal: n.journal,
    pmid: n.pmid,
    doi: n.doi,
    abstract: n.abstract,
    study_type: n.study_type,
    raw_study_type: raw.study_type || null,
    statistical_methods: null,
    keywords: n.keywords,
    raw_keywords: raw.keywords || [],
    mesh_terms: n.mesh_terms,
    substances: n.substances,
    pubmed_url: n.pubmed_url,
    journal_url: n.journal_url,
    drive_url: n.drive_url,
    tldr: null,
    notes: null,
    insert_order: 1,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
  const { abstract: _abstract, author_provenance: _provenance, ...listColumns } = row;
  const listed = {
    ...listColumns,
    has_abstract: row.abstract !== null,
    tags: [TAG_A],
    projects: [PROJECT_A],
  } as unknown as PaperWithTags;
  return { stored: row, listed };
}

const only = (result: { papers: RawPaperData[]; warnings: string[] }): RawPaperData => {
  expect(result.warnings).toEqual([]);
  expect(result.papers).toHaveLength(1);
  return result.papers[0];
};

const IMPORTS: Array<[string, () => Fixture]> = [
  [
    "CSV",
    () =>
      stored(
        "paper-csv",
        only(
          parseCSV(
            "Title,Authors,Year,Journal,Abstract,Keywords" + NL +
              '"CSV import","Müller, Jan; O\'Brien, Kate; ABC Consortium, Writing Group",2021,J Test,Abstract text,"Neoplasms, Experimental; Clinical Trial, Phase II"' + NL,
          ),
        ),
      ),
  ],
  [
    "BibTeX",
    () =>
      stored(
        "paper-bib",
        only(
          parseBibTeX(
            [
              "@article{k1,",
              " title={BibTeX import},",
              " author={Müller, Jan and O'Brien, Kate and {ABC Consortium, Writing Group}},",
              " year={2021},",
              " journal={J Test},",
              " abstract={Abstract text},",
              " keywords={Neoplasms, Experimental; Clinical Trial, Phase II}",
              "}",
              "",
            ].join(NL),
          ),
        ),
      ),
  ],
  [
    "RIS",
    () =>
      stored(
        "paper-ris",
        only(
          parseRIS(
            [
              "TY  - JOUR",
              "TI  - RIS import",
              "AU  - Müller, Jan",
              "AU  - O'Brien, Kate",
              "AU  - ABC Consortium, Writing Group",
              "PY  - 2021",
              "JO  - J Test",
              "AB  - Abstract text",
              "KW  - Neoplasms, Experimental",
              "KW  - Clinical Trial, Phase II",
              "ER  - ",
              "",
            ].join(NL),
          ),
        ),
      ),
  ],
  [
    "NBIB",
    () =>
      stored(
        "paper-nbib",
        only(
          parseNBIB(
            [
              "PMID- 99999901",
              "TI  - NBIB import.",
              "FAU - Müller, Jan",
              "AU  - Müller J",
              `AUID- ORCID: ${ORCID}`,
              "FAU - O'Brien, Kate",
              "AU  - O'Brien K",
              "CN  - ABC Consortium, Writing Group",
              "DP  - 2021",
              "JT  - J Test",
              "AB  - Abstract text",
              "OT  - Neoplasms, Experimental",
              "OT  - Clinical Trial, Phase II",
              "",
              "",
            ].join(NL),
          ),
        ),
      ),
  ],
  [
    "EndNote",
    () =>
      stored(
        "paper-enw",
        only(
          parseEndNoteTagged(
            [
              "%0 Journal Article",
              "%T EndNote import",
              "%A Müller, Jan",
              "%A O'Brien, Kate",
              "%A ABC Consortium, Writing Group",
              "%D 2021",
              "%J J Test",
              "%X Abstract text",
              "%K Neoplasms, Experimental",
              "%K Clinical Trial, Phase II",
              "",
              "",
            ].join(NL),
          ),
        ),
      ),
  ],
  [
    "PubMed (provider-shaped)",
    () =>
      stored("paper-pubmed", {
        title: "PubMed import",
        authors: ["Jan Müller", "ABC Consortium, Writing Group"],
        author_provenance: [
          makeAuthorProvenance({
            source: "pubmed_api",
            source_field: "Author",
            kind: "personal",
            source_name: "Jan Müller",
            given_name: "Jan",
            family_name: "Müller",
            initials: "J",
            affiliations: ["Department of Testing, Example University"],
            identifiers: [{ scheme: "ORCID", value: ORCID }],
          }),
          makeAuthorProvenance({
            source: "pubmed_api",
            source_field: "CollectiveName",
            kind: "collective",
            source_name: "ABC Consortium, Writing Group",
            collective_name: "ABC Consortium, Writing Group",
          }),
        ],
        year: 2021,
        journal: "J Test",
        pmid: "99999902",
        doi: "10.1000/edit-integrity",
        abstract: "Abstract text",
        keywords: ["Neoplasms, Experimental", "Clinical Trial, Phase II"],
        mesh_terms: [],
        substances: [],
        study_type: null,
        pubmed_url: "https://pubmed.ncbi.nlm.nih.gov/99999902/",
        journal_url: null,
        drive_url: null,
      }),
  ],
];

const pubmed = () => IMPORTS[5][1]();

// ── The harness: Dashboard's wiring, minus Dashboard ───────────────────

const QUOTA: AiQuotaStatus = {
  allowed: true,
  reason: "ok",
  plan: "free",
  planStatus: "active",
  periodType: "lifetime",
  used: 1,
  quota: 15,
  remaining: 14,
  resetAt: null,
  isExempt: false,
};

const onOpenChangeSpy = vi.fn();
const createTag = vi.fn<(name: string) => Promise<Tag | null>>();
const createProject = vi.fn<(name: string, description?: string | null) => Promise<Project | null>>();
let openPaper: (paper: PaperWithTags | null) => void = () => {};

function Harness({ initial, papers }: { initial: PaperWithTags; papers: PaperWithTags[] }) {
  const [editingPaper, setEditingPaper] = useState<PaperWithTags | null>(initial);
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
      // Dashboard.handleSavePaper: the same guard and the same keyword handling.
      onSave={async (changes) =>
        editingPaper ? updatePaper(editingPaper.id, prepareEditPaperUpdate(changes, SYNONYMS)) : false
      }
      userId={USER}
      aiQuotaStatus={QUOTA}
      onAiQuotaRefresh={() => {}}
      onCreateProject={createProject}
      onCreateTag={createTag}
    />
  );
}

function renderHarness(initial: PaperWithTags, papers: PaperWithTags[] = [initial]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} papers={papers} />
    </QueryClientProvider>,
  );
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
const setField = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save Changes" });
const save = () => fireEvent.click(saveButton());
const abstractLoaded = () => waitFor(() => expect(field("Abstract")).toBeEnabled());
const closed = () => waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
const patches = () => store.updates().map((update) => update.patch);
/** Close an open selector popover the way a keyboard user does; only the topmost layer handles Escape. */
async function closeSelector(searchLabel: string) {
  fireEvent.keyDown(screen.getByLabelText(searchLabel), { key: "Escape" });
  await waitFor(() => expect(screen.queryByLabelText(searchLabel)).not.toBeInTheDocument());
}
const destructiveToasts = () =>
  mockToast.mock.calls.map(([arg]) => arg as { title: string; variant?: string }).filter((t) => t.variant === "destructive");

/** Open a fixture: seed it with one Tag, one Project and two identity links, and wait for the abstract. */
async function openFixture(fixture: Fixture, papers?: PaperWithTags[]) {
  store.seed(fixture.stored, { tagIds: [TAG_A.id], projectIds: [PROJECT_A.id], identityLinks: ["link-1", "link-2"] });
  renderHarness(fixture.listed, papers);
  await abstractLoaded();
}

beforeEach(() => {
  store.reset();
  vi.clearAllMocks();
  mockSuggest.mockResolvedValue({ existingProjects: [], existingTags: [], newProjects: [], newTags: [] });
});

// ── A. Unchanged list fields ───────────────────────────────────────────

describe("A. an unrelated edit leaves imported authors, keywords and provenance exactly as stored", () => {
  it.each(IMPORTS)("%s: the fixture is one the old comma round trip would have damaged", (_label, build) => {
    const { stored: row, listed } = build();
    const authors = row.authors as string[];
    expect(authors.some((name) => name.includes(","))).toBe(true);
    expect(parseCommaList(listed.authors.join(", "))).not.toEqual(authors);
    expect((row.author_provenance as AuthorProvenance[]).length).toBe(authors.length);
  });

  it("covers the brief's exact shapes: 'Last, First' names, comma keywords, a comma collective, an ORCID", () => {
    expect(IMPORTS[0][1]().stored.authors).toEqual(FILE_AUTHORS);
    expect(IMPORTS[2][1]().stored.keywords).toEqual(["Neoplasms, Experimental", "Clinical Trial, Phase II"]);
    const nbib = IMPORTS[3][1]().stored.author_provenance as AuthorProvenance[];
    expect(nbib.map((p) => [p.kind, p.orcid])).toEqual([["personal", ORCID], ["personal", null], ["collective", null]]);
    const provider = pubmed().stored.author_provenance as AuthorProvenance[];
    expect(provider.map((p) => [p.kind, p.orcid, p.source_name])).toEqual([
      ["personal", ORCID, "Jan Müller"],
      ["collective", null, "ABC Consortium, Writing Group"],
    ]);
  });

  it.each(IMPORTS)("%s: a Notes-only Save writes Notes and nothing else", async (_label, build) => {
    const fixture = build();
    await openFixture(fixture);
    const before = store.paper(fixture.stored.id)!;

    setField("Notes", "Discussed at journal club");
    save();
    await closed();

    // What was sent: one UPDATE, Notes only, and no assignment RPC.
    expect(patches()).toEqual([{ notes: "Discussed at journal club" }]);
    for (const key of ["authors", "author_provenance", "keywords", "raw_keywords", "abstract", "id"]) {
      expect(patches()[0]).not.toHaveProperty(key);
    }
    expect(store.rpcs()).toEqual([]);

    // What is stored: everything but Notes, byte for byte, and the links survive.
    const after = store.paper(fixture.stored.id)!;
    expect(after).toEqual({ ...before, notes: "Discussed at journal club" });
    expect(after.authors).toEqual(fixture.stored.authors);
    expect(after.author_provenance).toEqual(fixture.stored.author_provenance);
    expect(after.keywords).toEqual(fixture.stored.keywords);
    expect(after.raw_keywords).toEqual(fixture.stored.raw_keywords);
    expect(after.abstract).toBe("Abstract text");
    expect(store.linksOf(fixture.stored.id)).toEqual(["link-1", "link-2"]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([TAG_A.id]);
    expect(store.projectsOf(fixture.stored.id)).toEqual([PROJECT_A.id]);
  });

  it("keeps Unicode, entity-looking text and order exactly as stored", async () => {
    const fixture = stored("paper-literal", {
      ...only(parseRIS(["TY  - JOUR", "TI  - Literal text", "AU  - Zoë, Ångström", "AU  - R&amp;D Group, The", "ER  - ", ""].join(NL))),
      keywords: ["R&amp;D, policy", "&lt;b&gt;, tags", "Ünïcödé, first"],
    });
    // Stored as given, in this order: the edit path must not decode, reorder or split any of it.
    fixture.stored.keywords = ["R&amp;D, policy", "&lt;b&gt;, tags", "Ünïcödé, first"];
    fixture.listed.keywords = ["R&amp;D, policy", "&lt;b&gt;, tags", "Ünïcödé, first"];
    await openFixture(fixture);

    setField("Year", "2020");
    save();
    await closed();

    expect(patches()).toEqual([{ year: 2020 }]);
    expect(store.paper(fixture.stored.id)!.authors).toEqual(fixture.stored.authors);
    expect(store.paper(fixture.stored.id)!.keywords).toEqual(["R&amp;D, policy", "&lt;b&gt;, tags", "Ünïcödé, first"]);
  });
});

// ── B. Intentional field changes ───────────────────────────────────────

describe("B. a genuine edit is still written, converted as before", () => {
  it("rewrites authors and replaces provenance in the SAME update; the trigger clears the identity links", async () => {
    const fixture = pubmed();
    await openFixture(fixture);

    // A genuine edit is still split at every comma — the retained editor limitation.
    setField("Authors (comma-separated)", "Jan Müller, ABC Consortium, Writing Group, Lee K");
    save();
    await closed();

    expect(patches()).toHaveLength(1);
    const [patch] = patches();
    expect(Object.keys(patch).sort()).toEqual(["author_provenance", "authors"]);
    expect(patch.authors).toEqual(["Jan Müller", "ABC Consortium", "Writing Group", "Lee K"]);
    const provenance = patch.author_provenance as AuthorProvenance[];
    expect(provenance).toHaveLength(4);
    expect(provenance.every((p) => p.source === "manual" && p.kind === "unknown" && p.orcid === null)).toBe(true);
    expect(store.paper(fixture.stored.id)!.author_provenance).toEqual(provenance);
    expect(store.linksOf(fixture.stored.id)).toEqual([]);
    expect(store.rpcs()).toEqual([]);
  });

  it("writes an appended author exactly when no stored name holds a comma", async () => {
    const fixture = stored("paper-plain", { ...pubmedRaw(), authors: ["Jan Müller", "Kate O'Brien"], author_provenance: null });
    await openFixture(fixture);

    setField("Authors (comma-separated)", "Jan Müller, Kate O'Brien, Lee K");
    save();
    await closed();

    expect(patches()[0].authors).toEqual(["Jan Müller", "Kate O'Brien", "Lee K"]);
  });

  it("canonicalizes edited keywords through the synonym pool and drops repeats, as Dashboard always did", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    setField("Keywords (comma-separated)", "cancer, Neoplasms, Sleep");
    save();
    await closed();

    expect(patches()).toEqual([{ keywords: ["Neoplasms", "Sleep"] }]);
    // raw_keywords is not this dialog's to write.
    expect(store.paper(fixture.stored.id)!.raw_keywords).toEqual(fixture.stored.raw_keywords);
  });

  it("writes the title and ordinary metadata it was given, and only those", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);

    setField("Title", "Edited title");
    setField("Year", "2019");
    setField("Journal", "Other Journal");
    setField("PMID", "31415926");
    setField("DOI", "10.1000/edited");
    setField("Study Type", "Cohort");
    setField("Statistical Methods", "ANOVA");
    setField("PubMed URL", "https://pubmed.ncbi.nlm.nih.gov/31415926/");
    setField("Cloud Storage URL", "https://drive.example/file");
    setField("TL;DR", "Short summary");
    save();
    await closed();

    expect(patches()).toEqual([
      {
        title: "Edited title",
        year: 2019,
        journal: "Other Journal",
        pmid: "31415926",
        doi: "10.1000/edited",
        study_type: "Cohort",
        statistical_methods: "ANOVA",
        drive_url: "https://drive.example/file",
        pubmed_url: "https://pubmed.ncbi.nlm.nih.gov/31415926/",
        tldr: "Short summary",
      },
    ]);
  });

  it("writes a deliberate clear as null, and an emptied keyword list as []", async () => {
    const fixture = stored("paper-clear", pubmedRaw(), { notes: "Old note" });
    await openFixture(fixture);

    setField("Journal", "");
    setField("Year", "");
    setField("Keywords (comma-separated)", "");
    setField("Notes", "");
    save();
    await closed();

    expect(patches()).toEqual([{ year: null, journal: null, keywords: [], notes: null }]);
  });

  it("writes nothing for a field edited and then restored", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    setField("Title", "Something else");
    setField("Authors (comma-separated)", "Somebody");
    setField("Title", fixture.listed.title);
    setField("Authors (comma-separated)", fixture.listed.authors.join(", "));
    save();
    await closed();

    expect(store.requests.filter((r) => r.kind !== "select")).toEqual([]);
    expect(store.linksOf(fixture.stored.id)).toEqual(["link-1", "link-2"]);
  });
});

function pubmedRaw(): RawPaperData {
  return {
    title: "Plain names",
    authors: ["Jan Müller", "Kate O'Brien"],
    year: 2021,
    journal: "J Test",
    pmid: null,
    doi: null,
    abstract: "Abstract text",
    keywords: ["sleep"],
    mesh_terms: [],
    substances: [],
    study_type: null,
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
  };
}

// ── E. Tag and Project assignments ─────────────────────────────────────

describe("E. a Tag or Project set is written only when it changed", () => {
  it("a Tag-only change calls set_paper_tags alone: no UPDATE, no set_paper_projects", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([["set_paper_tags", { p_paper_id: fixture.stored.id, p_tag_ids: [] }]]);
    expect(store.updates()).toEqual([]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([]);
    expect(store.projectsOf(fixture.stored.id)).toEqual([PROJECT_A.id]);
  });

  it("a Project-only change calls set_paper_projects alone: no UPDATE, no set_paper_tags", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: `Remove project "${PROJECT_A.name}"` }));
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([
      ["set_paper_projects", { p_paper_id: fixture.stored.id, p_project_ids: [] }],
    ]);
    expect(store.updates()).toEqual([]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([TAG_A.id]);
  });

  it("adds a Tag from the selector and sends the whole intended set", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: /1 tag selected/ }));
    fireEvent.click(await screen.findByRole("option", { name: TAG_B.name }));
    await closeSelector("Search tags");
    await screen.findByRole("button", { name: /2 tags selected/ });
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([
      ["set_paper_tags", { p_paper_id: fixture.stored.id, p_tag_ids: [TAG_A.id, TAG_B.id] }],
    ]);
  });

  it("removing a Tag and adding it back writes nothing: the set is unchanged", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    fireEvent.click(screen.getByRole("button", { name: /Select tags/ }));
    fireEvent.click(await screen.findByRole("option", { name: TAG_A.name }));
    await closeSelector("Search tags");
    await screen.findByRole("button", { name: /1 tag selected/ });
    save();
    await closed();

    expect(store.requests.filter((r) => r.kind !== "select")).toEqual([]);
  });

  it("Create & select assigns the new Tag through set_paper_tags, and nothing else", async () => {
    mockSuggest.mockResolvedValue({
      existingProjects: [],
      existingTags: [],
      newProjects: [],
      newTags: [{ name: "older-adults", reason: "The cohort is 65+." }],
    } satisfies OrganizationSuggestions);
    createTag.mockResolvedValue({ ...TAG_B, id: "tag-new", name: "older-adults" });
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: /Suggest Projects & Tags/ }));
    fireEvent.click(await screen.findByRole("button", { name: 'Create tag "older-adults" and select it for this paper' }));
    await screen.findByRole("button", { name: /2 tags selected/ });
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([
      ["set_paper_tags", { p_paper_id: fixture.stored.id, p_tag_ids: [TAG_A.id, "tag-new"] }],
    ]);
    expect(store.updates()).toEqual([]);
  });

  it("an accepted AI Project suggestion is written through set_paper_projects alone", async () => {
    mockSuggest.mockResolvedValue({
      existingProjects: [{ id: PROJECT_B.id, name: PROJECT_B.name, reason: "Matches." }],
      existingTags: [],
      newProjects: [],
      newTags: [],
    } satisfies OrganizationSuggestions);
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: /Suggest Projects & Tags/ }));
    fireEvent.click(await screen.findByRole("button", { name: `Select project "${PROJECT_B.name}" for this paper` }));
    await screen.findByRole("button", { name: /2 projects selected/ });
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([
      ["set_paper_projects", { p_paper_id: fixture.stored.id, p_project_ids: [PROJECT_A.id, PROJECT_B.id] }],
    ]);
    expect(store.updates()).toEqual([]);
  });

  it("a failed set_paper_tags keeps the dialog and the draft; the retry writes the same set", async () => {
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);
    store.failNextRpc("set_paper_tags", { code: "57014", message: "canceling statement due to statement timeout" });

    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await waitFor(() => expect(destructiveToasts().map((t) => t.title)).toEqual(["Error updating tags"]));
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: /Select tags/ })).toBeInTheDocument();
    expect(store.tagsOf(fixture.stored.id)).toEqual([TAG_A.id]);

    save();
    await closed();
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], []]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([]);
    expect(store.updates()).toEqual([]);
  });
});

// ── F. Concurrent unrelated updates ────────────────────────────────────

describe("F. a newer value written elsewhere survives a Save that did not edit it", () => {
  it("an unrelated column changed after the dialog opened stays as the other operation wrote it", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);

    // Another operation (another tab, a background analysis) writes while the dialog is open.
    store.writeDirect(fixture.stored.id, { drive_url: "https://drive.example/newer", tldr: "Newer summary" });

    setField("Notes", "Mine");
    save();
    await closed();

    expect(patches()).toEqual([{ notes: "Mine" }]);
    expect(store.paper(fixture.stored.id)).toMatchObject({
      drive_url: "https://drive.example/newer",
      tldr: "Newer summary",
      notes: "Mine",
    });
  });

  it("Tags changed elsewhere after the dialog opened are not replaced by a Notes-only Save", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);

    store.setAssignmentsDirect(fixture.stored.id, { tagIds: [TAG_A.id, TAG_B.id], projectIds: [PROJECT_B.id] });

    setField("Notes", "Mine");
    save();
    await closed();

    expect(store.rpcs()).toEqual([]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([TAG_A.id, TAG_B.id]);
    expect(store.projectsOf(fixture.stored.id)).toEqual([PROJECT_B.id]);
  });

  it("does NOT detect a conflict on the same field: the edited value is written over a newer one (retained limitation)", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);

    store.writeDirect(fixture.stored.id, { notes: "Theirs" });
    setField("Notes", "Mine");
    save();
    await closed();

    expect(store.paper(fixture.stored.id)!.notes).toBe("Mine");
  });
});

// ── G. Failure and lifecycle ───────────────────────────────────────────

describe("G. failure and lifecycle", () => {
  it("a Save with no changes makes no request and just closes", async () => {
    const fixture = pubmed();
    await openFixture(fixture);
    const reads = store.abstractReadCount();

    save();
    await closed();

    expect(store.requests.length).toBe(reads);
    expect(store.requests.every((r) => r.kind === "select")).toBe(true);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("a failed UPDATE keeps the dialog and the draft; the retry sends the same changes", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);
    store.failNextUpdate({ code: "57014", message: "canceling statement due to statement timeout" });

    setField("Notes", "Retry me");
    setField("Title", "Retry title");
    save();
    await waitFor(() => expect(destructiveToasts().map((t) => t.title)).toEqual(["Error updating paper"]));
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false);
    expect(field("Notes")).toHaveValue("Retry me");
    expect(field("Title")).toHaveValue("Retry title");
    expect(store.paper(fixture.stored.id)!.notes).toBeNull();

    save();
    await closed();
    expect(patches()).toEqual([
      { title: "Retry title", notes: "Retry me" },
      { title: "Retry title", notes: "Retry me" },
    ]);
    expect(store.paper(fixture.stored.id)).toMatchObject({ title: "Retry title", notes: "Retry me" });
  });

  it("a partial write — UPDATE committed, set_paper_tags failed — is retried whole, and the retry completes it", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);
    store.failNextRpc("set_paper_tags", { code: "57014", message: "canceling statement due to statement timeout" });

    setField("Notes", "Partial");
    fireEvent.click(screen.getByRole("button", { name: `Remove tag "${TAG_A.name}"` }));
    save();
    await waitFor(() => expect(destructiveToasts().map((t) => t.title)).toEqual(["Error updating tags"]));

    // The UPDATE before the failure stays committed: the client rolls back its CACHE, not the database.
    expect(store.paper(fixture.stored.id)!.notes).toBe("Partial");
    expect(store.tagsOf(fixture.stored.id)).toEqual([TAG_A.id]);
    expect(field("Notes")).toHaveValue("Partial");

    save();
    await closed();
    expect(patches()).toEqual([{ notes: "Partial" }, { notes: "Partial" }]);
    expect(store.rpcs("set_paper_tags").map((r) => r.args.p_tag_ids)).toEqual([[], []]);
    expect(store.tagsOf(fixture.stored.id)).toEqual([]);
  });

  it("reopening the same paper starts a fresh session: the cancelled edit is gone, and nothing is written", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);

    setField("Title", "Cancelled edit");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await closed();

    act(() => openPaper(fixture.listed));
    await abstractLoaded();
    expect(field("Title")).toHaveValue(fixture.listed.title);
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenCalledTimes(2));
    expect(store.requests.filter((r) => r.kind !== "select")).toEqual([]);
  });

  it("switching to another paper takes that paper's baseline: the Save targets it with its own changes only", async () => {
    const a = IMPORTS[0][1]();
    // B differs from A in more than its title, so a baseline left over from A
    // would show up as extra keys or an assignment call.
    const b = stored("paper-b", pubmedRaw(), { notes: "B's own note", journal: "Journal B", year: 2019 });
    b.listed.tags = [TAG_B];
    store.seed(b.stored, { tagIds: [TAG_B.id], projectIds: [PROJECT_A.id] });
    await openFixture(a, [a.listed, b.listed]);

    setField("Notes", "For A, abandoned");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await closed();

    act(() => openPaper(b.listed));
    await abstractLoaded();
    expect(field("Notes")).toHaveValue("B's own note");
    setField("Title", "B edited");
    save();
    await closed();

    expect(store.updates().map((update) => [update.patch, update.eq])).toEqual([
      [{ title: "B edited" }, [["id", b.stored.id], ["user_id", USER]]],
    ]);
    expect(store.rpcs()).toEqual([]);
    expect(store.paper(a.stored.id)!.notes).toBeNull();
  });

  it("a new object for the open paper does not reset the draft or its baseline", async () => {
    const fixture = IMPORTS[0][1]();
    await openFixture(fixture);
    setField("Notes", "In progress");

    // A refetch hands the dialog a fresh object for the same paper.
    act(() => openPaper({ ...fixture.listed, drive_url: "https://drive.example/refetched", notes: "Refetched" }));

    expect(field("Notes")).toHaveValue("In progress");
    expect(field("Cloud Storage URL")).toHaveValue("");
    save();
    await closed();
    expect(patches()).toEqual([{ notes: "In progress" }]);
  });

  it("a Save that settles after its session closed does not close the newer session", async () => {
    const a = IMPORTS[0][1]();
    const b = IMPORTS[2][1]();
    store.seed(b.stored);
    await openFixture(a, [a.listed, b.listed]);
    store.holdUpdates(true);

    setField("Notes", "Slow save");
    save();
    await waitFor(() => expect(store.updates()).toHaveLength(1));

    // The user leaves (Escape) and opens another paper while the write is in flight.
    act(() => openPaper(null));
    act(() => openPaper(b.listed));
    await screen.findByDisplayValue(b.listed.title);

    await act(async () => {
      store.releaseUpdates();
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(onOpenChangeSpy).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(field("Title")).toHaveValue(b.listed.title);
    expect(store.paper(a.stored.id)!.notes).toBe("Slow save");
  });

  it("an AI analysis that settles after its session closed does not write into the newer session's draft", async () => {
    const a = IMPORTS[0][1]();
    const b = IMPORTS[2][1]();
    store.seed(b.stored);
    await openFixture(a, [a.listed, b.listed]);

    fireEvent.click(screen.getByRole("button", { name: /AI Analyze/ }));
    await waitFor(() => expect(store.requests.some((r) => r.kind === "invoke")).toBe(true));

    act(() => openPaper(null));
    act(() => openPaper(b.listed));
    await abstractLoaded();

    await act(async () => {
      store.resolveInvoke({ data: { studyType: "Cohort", statisticalMethods: "ANOVA", tldr: "From A" }, error: null });
    });
    await waitFor(() => expect(screen.getByRole("button", { name: /AI Analyze/ })).toBeEnabled());

    expect(field("Study Type")).toHaveValue("");
    expect(field("TL;DR")).toHaveValue("");
    expect(field("Statistical Methods")).toHaveValue("");
    save();
    await waitFor(() => expect(onOpenChangeSpy).toHaveBeenLastCalledWith(false));
    expect(store.updates()).toEqual([]);
  });

  it("the Create & select interlock still holds Save, and the Save then writes only the new assignment", async () => {
    mockSuggest.mockResolvedValue({
      existingProjects: [],
      existingTags: [],
      newProjects: [{ name: "Resistance Training", description: null, reason: "Recurring theme." }],
      newTags: [],
    } satisfies OrganizationSuggestions);
    let release: (project: Project | null) => void = () => {};
    createProject.mockReturnValue(new Promise<Project | null>((resolve) => (release = resolve)));
    const fixture = IMPORTS[2][1]();
    await openFixture(fixture);

    fireEvent.click(screen.getByRole("button", { name: /Suggest Projects & Tags/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: 'Create project "Resistance Training" and select it for this paper' }),
    );
    await waitFor(() => expect(saveButton()).toBeDisabled());
    save();
    // Let anything a click could have started settle before asserting nothing was written.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(store.rpcs()).toEqual([]);
    expect(store.updates()).toEqual([]);

    await act(async () => {
      release({ ...PROJECT_B, id: "proj-new", name: "Resistance Training" });
    });
    await screen.findByRole("button", { name: /2 projects selected/ });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    save();
    await closed();

    expect(store.rpcs().map((r) => [r.name, r.args])).toEqual([
      ["set_paper_projects", { p_paper_id: fixture.stored.id, p_project_ids: [PROJECT_A.id, "proj-new"] }],
    ]);
    expect(store.updates()).toEqual([]);
  });
});
