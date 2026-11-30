import { describe, it, expect } from "vitest";
import type { PaperWithTags, Project, Tag } from "@/types/database";
import {
  abstractCarriedByPaper,
  applyKeywordSynonyms,
  buildEditPaperChanges,
  editBaselineFromPaper,
  editFormFieldsFromPaper,
  hasEditPaperChanges,
  parseCommaList,
  prepareEditPaperUpdate,
  resolveEditAbstract,
  sameIdSet,
  type EditAbstractBaseline,
  type EditPaperChanges,
  type EditPaperSnapshot,
} from "../editPaperDraft";

/**
 * The pure half of PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B: what an
 * Edit Paper Save is allowed to write. The component and the real mutation
 * path are covered in `EditPaperDialog.changedFieldsSave.test.tsx` and
 * `EditPaperDialog.abstractState.test.tsx`; this file pins the rule itself.
 */

const tag = (id: string): Tag => ({ id, user_id: "u1", name: id, color: "#000000", created_at: "2026-01-01T00:00:00Z" });
const project = (id: string): Project => ({
  id,
  user_id: "u1",
  name: id,
  description: null,
  color: "#000000",
  created_at: "2026-01-01T00:00:00Z",
});

function makePaper(over: Partial<PaperWithTags> = {}): PaperWithTags {
  return {
    id: "paper-1",
    user_id: "u1",
    title: "A title",
    authors: ["Müller, Jan", "O'Brien, Kate"],
    year: 2021,
    journal: "J Test",
    pmid: "123",
    doi: "10.1000/x",
    has_abstract: true,
    study_type: "RCT",
    raw_study_type: null,
    statistical_methods: null,
    keywords: ["Neoplasms, Experimental", "Clinical Trial, Phase II"],
    raw_keywords: null,
    mesh_terms: [],
    substances: [],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    tldr: null,
    notes: null,
    insert_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    tags: [tag("t1"), tag("t2")],
    projects: [project("p1")],
    ...over,
  } as PaperWithTags;
}

const UNKNOWN: EditAbstractBaseline = { known: false };

/** A draft equal to the baseline, with `over` applied to its form fields. */
function draftOf(baseline: EditPaperSnapshot, over: Partial<EditPaperSnapshot["fields"]> = {}): EditPaperSnapshot {
  return { fields: { ...baseline.fields, ...over }, tagIds: [...baseline.tagIds], projectIds: [...baseline.projectIds] };
}

describe("the form's text, unchanged", () => {
  it("shows each column exactly as the dialog always seeded it", () => {
    expect(editFormFieldsFromPaper(makePaper())).toEqual({
      title: "A title",
      authors: "Müller, Jan, O'Brien, Kate",
      year: "2021",
      journal: "J Test",
      pmid: "123",
      doi: "10.1000/x",
      studyType: "RCT",
      statisticalMethods: "",
      keywords: "Neoplasms, Experimental, Clinical Trial, Phase II",
      driveUrl: "",
      pubmedUrl: "",
      tldr: "",
      notes: "",
    });
  });

  it("is ambiguous for a list whose items hold commas — why the text must never be re-split unedited", () => {
    const fields = editFormFieldsFromPaper(makePaper());
    expect(parseCommaList(fields.authors)).toEqual(["Müller", "Jan", "O'Brien", "Kate"]);
    expect(parseCommaList(fields.keywords)).toEqual(["Neoplasms", "Experimental", "Clinical Trial", "Phase II"]);
  });

  it("takes the Tag and Project baseline from the paper's assignments, and keeps the lists as stored", () => {
    const baseline = editBaselineFromPaper(makePaper());
    expect(baseline.tagIds).toEqual(["t1", "t2"]);
    expect(baseline.projectIds).toEqual(["p1"]);
    expect(baseline.stored).toEqual({
      authors: ["Müller, Jan", "O'Brien, Kate"],
      keywords: ["Neoplasms, Experimental", "Clinical Trial, Phase II"],
    });
  });
});

describe("buildEditPaperChanges — only what changed", () => {
  const baseline = editBaselineFromPaper(makePaper());

  it("writes nothing for an untouched form", () => {
    const changes = buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: "Text" }, draft: "Text" });
    expect(changes).toEqual({});
    expect(hasEditPaperChanges(changes)).toBe(false);
  });

  it("writes only Notes for a Notes-only edit: no authors, keywords, abstract, Tags or Projects", () => {
    const changes = buildEditPaperChanges(baseline, draftOf(baseline, { notes: "Read later" }), {
      baseline: { known: true, value: "Text" },
      draft: "Text",
    });
    expect(changes).toEqual({ notes: "Read later" });
  });

  it.each([
    ["title", { title: "New title" }, { title: "New title" }],
    ["year", { year: "1999" }, { year: 1999 }],
    ["a cleared year", { year: "" }, { year: null }],
    ["journal", { journal: "Other" }, { journal: "Other" }],
    ["a cleared journal", { journal: "" }, { journal: null }],
    ["pmid", { pmid: "456" }, { pmid: "456" }],
    ["doi", { doi: "10.1000/y" }, { doi: "10.1000/y" }],
    ["study type", { studyType: "Cohort" }, { study_type: "Cohort" }],
    ["statistical methods", { statisticalMethods: "ANOVA" }, { statistical_methods: "ANOVA" }],
    ["drive URL", { driveUrl: "https://drive.example/x" }, { drive_url: "https://drive.example/x" }],
    ["PubMed URL", { pubmedUrl: "https://pubmed.ncbi.nlm.nih.gov/1/" }, { pubmed_url: "https://pubmed.ncbi.nlm.nih.gov/1/" }],
    ["TL;DR", { tldr: "Short" }, { tldr: "Short" }],
    ["notes", { notes: "N" }, { notes: "N" }],
  ] as const)("converts a genuine %s edit exactly as before", (_label, over, expected) => {
    expect(buildEditPaperChanges(baseline, draftOf(baseline, over), { baseline: UNKNOWN, draft: "" })).toEqual(expected);
  });

  it("keeps the existing conversions: Year through parseInt, an untrimmed title", () => {
    expect(buildEditPaperChanges(baseline, draftOf(baseline, { year: "2020.9" }), { baseline: UNKNOWN, draft: "" })).toEqual({ year: 2020 });
    expect(buildEditPaperChanges(baseline, draftOf(baseline, { title: " A title " }), { baseline: UNKNOWN, draft: "" })).toEqual({
      title: " A title ",
    });
  });

  it("omits an edit that would not change what is written (Year 2021 → '2021.0')", () => {
    expect(buildEditPaperChanges(baseline, draftOf(baseline, { year: "2021.0" }), { baseline: UNKNOWN, draft: "" })).toEqual({});
  });

  it("splits a GENUINELY edited list at every comma, as before — the editor stays ambiguous", () => {
    const changes = buildEditPaperChanges(baseline, draftOf(baseline, { authors: "Müller, Jan, O'Brien, Kate, Smith A" }), {
      baseline: UNKNOWN,
      draft: "",
    });
    expect(changes).toEqual({ authors: ["Müller", "Jan", "O'Brien", "Kate", "Smith A"] });
  });

  it("sends an emptied list as []", () => {
    expect(buildEditPaperChanges(baseline, draftOf(baseline, { keywords: " , " }), { baseline: UNKNOWN, draft: "" })).toEqual({ keywords: [] });
  });

  it("omits a list edit that parses to what the untouched text parses to (a trailing space)", () => {
    const changes = buildEditPaperChanges(baseline, draftOf(baseline, { authors: `${baseline.fields.authors} ` }), {
      baseline: UNKNOWN,
      draft: "",
    });
    expect(changes).toEqual({});
  });

  it("omits a field edited and then restored", () => {
    const restored = draftOf(baseline, { title: baseline.fields.title, keywords: baseline.fields.keywords });
    expect(buildEditPaperChanges(baseline, restored, { baseline: UNKNOWN, draft: "" })).toEqual({});
  });

  describe("the abstract", () => {
    it("is never written while unknown, whatever the field holds", () => {
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: UNKNOWN, draft: "" })).toEqual({});
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: UNKNOWN, draft: "typed" })).toEqual({});
    });

    it("is omitted when loaded and unchanged, including a loaded null", () => {
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: "Saved" }, draft: "Saved" })).toEqual({});
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: null }, draft: "" })).toEqual({});
    });

    it("is written when edited, added to a paper that has none, or deliberately cleared", () => {
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: "Saved" }, draft: "Edited" })).toEqual({
        abstract: "Edited",
      });
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: null }, draft: "New" })).toEqual({
        abstract: "New",
      });
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: "Saved" }, draft: "" })).toEqual({
        abstract: null,
      });
    });

    it("treats a stored empty string like the old Save did: untouched, it is not rewritten", () => {
      expect(buildEditPaperChanges(baseline, draftOf(baseline), { baseline: { known: true, value: "" }, draft: "" })).toEqual({});
    });
  });

  describe("Tag and Project assignments are sets", () => {
    it("omits a reordered or edited-then-restored selection", () => {
      const draft: EditPaperSnapshot = { ...draftOf(baseline), tagIds: ["t2", "t1"], projectIds: ["p1", "p1"] };
      expect(buildEditPaperChanges(baseline, draft, { baseline: UNKNOWN, draft: "" })).toEqual({});
    });

    it("sends only the set that changed", () => {
      expect(buildEditPaperChanges(baseline, { ...draftOf(baseline), tagIds: ["t1"] }, { baseline: UNKNOWN, draft: "" })).toEqual({
        tagIds: ["t1"],
      });
      expect(buildEditPaperChanges(baseline, { ...draftOf(baseline), projectIds: ["p1", "p2"] }, { baseline: UNKNOWN, draft: "" })).toEqual({
        projectIds: ["p1", "p2"],
      });
    });

    it("sends a deliberately emptied set as []", () => {
      expect(
        buildEditPaperChanges(baseline, { ...draftOf(baseline), tagIds: [], projectIds: [] }, { baseline: UNKNOWN, draft: "" }),
      ).toEqual({ tagIds: [], projectIds: [] });
    });

    it("compares sets, not sequences", () => {
      expect(sameIdSet(["a", "b"], ["b", "a"])).toBe(true);
      expect(sameIdSet(["a", "a"], ["a"])).toBe(true);
      expect(sameIdSet(["a"], ["a", "b"])).toBe(false);
      expect(sameIdSet([], [])).toBe(true);
    });
  });
});

describe("buildEditPaperChanges — what a failed Save left unconfirmed is written again", () => {
  const baseline = editBaselineFromPaper(makePaper({ notes: "Original" }));
  const known: EditAbstractBaseline = { known: true, value: "Saved" };
  const build = (
    draft: EditPaperSnapshot,
    unconfirmed: EditPaperChanges,
    abstract: { baseline: EditAbstractBaseline; draft: string } = { baseline: known, draft: "Saved" },
  ) => buildEditPaperChanges(baseline, draft, abstract, unconfirmed);

  it("writes an unconfirmed scalar back from the form even when it equals the baseline", () => {
    expect(build(draftOf(baseline), { notes: "Partial" })).toEqual({ notes: "Original" });
    expect(build(draftOf(baseline), { year: 1999, journal: null })).toEqual({ year: 2021, journal: "J Test" });
  });

  it("writes an unconfirmed keyword list the user did not edit from its stored array — never re-split, marked as stored", () => {
    expect(build(draftOf(baseline), { keywords: ["Something else"] })).toEqual({
      keywords: ["Neoplasms, Experimental", "Clinical Trial, Phase II"],
      keywordsAsStored: true,
    });
  });

  it("writes an unconfirmed author list the user did not edit from its stored array, whatever the failed attempt sent (001C)", () => {
    // Reopened on the optimistic row of a failed Save: the stored list IS the attempt.
    expect(build(draftOf(baseline), { authors: ["Müller, Jan", "O'Brien, Kate"] })).toEqual({
      authors: ["Müller, Jan", "O'Brien, Kate"],
    });
    // Restored to its opening text after a failed attempt that sent another list: the opening
    // array is written back exactly, never re-split. Whether that changes anything is decided
    // against the stored row by `updatePaper`; the 001B rule left it out here.
    expect(build(draftOf(baseline), { authors: ["Müller", "Jan"] })).toEqual({
      authors: ["Müller, Jan", "O'Brien, Kate"],
    });
    // A genuine edit is not a restoration, so it carries no marker and is split as typed.
    expect(build(draftOf(baseline, { authors: "Lee K" }), { authors: ["Müller", "Jan"] })).toEqual({ authors: ["Lee K"] });
  });

  it("lets a genuine edit of an unconfirmed field win over the resend", () => {
    expect(build(draftOf(baseline, { notes: "Newer" }), { notes: "Partial" })).toEqual({ notes: "Newer" });
    expect(build(draftOf(baseline, { keywords: "sleep" }), { keywords: ["x"] })).toEqual({ keywords: ["sleep"] });
  });

  it("writes an unconfirmed abstract only while the session knows it", () => {
    expect(build(draftOf(baseline), { abstract: "Tried" })).toEqual({ abstract: "Saved" });
    expect(build(draftOf(baseline), { abstract: "Tried" }, { baseline: UNKNOWN, draft: "" })).toEqual({});
  });

  it("writes unconfirmed Tag and Project sets as the form holds them", () => {
    expect(build(draftOf(baseline), { tagIds: [], projectIds: ["p9"] })).toEqual({ tagIds: ["t1", "t2"], projectIds: ["p1"] });
  });
});

describe("abstractCarriedByPaper — when the row itself is reliable", () => {
  it("is nothing for a list row, which never carries the abstract", () => {
    expect(abstractCarriedByPaper({ abstract: undefined, has_abstract: true })).toBeNull();
  });

  it("is the row's value when it agrees with has_abstract", () => {
    expect(abstractCarriedByPaper({ abstract: "Text", has_abstract: true })).toEqual({ value: "Text" });
    expect(abstractCarriedByPaper({ abstract: null, has_abstract: false })).toEqual({ value: null });
    expect(abstractCarriedByPaper({ abstract: "", has_abstract: true })).toEqual({ value: "" });
  });

  it("is nothing when the row contradicts has_abstract — a null is not proof of no abstract", () => {
    expect(abstractCarriedByPaper({ abstract: null, has_abstract: true })).toBeNull();
    expect(abstractCarriedByPaper({ abstract: "Text", has_abstract: false })).toBeNull();
  });
});

describe("resolveEditAbstract — what the on-demand read means", () => {
  it("is pending while the first read runs", () => {
    expect(resolveEditAbstract({ data: undefined, isLoading: true, isFetching: true }, true)).toEqual({ kind: "pending", refetch: false });
  });

  it("is failed when nothing loaded and no read runs (failed, disabled or offline)", () => {
    expect(resolveEditAbstract({ data: undefined, isError: true }, true)).toEqual({ kind: "failed" });
    expect(resolveEditAbstract({ data: undefined }, true)).toEqual({ kind: "failed" });
  });

  it("is pending again while a retry runs", () => {
    expect(resolveEditAbstract({ data: undefined, isError: true, isFetching: true }, true)).toEqual({ kind: "pending", refetch: false });
  });

  it("is loaded for a consistent cached value, null included", () => {
    expect(resolveEditAbstract({ data: "Text" }, true)).toEqual({ kind: "loaded", value: "Text" });
    expect(resolveEditAbstract({ data: null }, false)).toEqual({ kind: "loaded", value: null });
    expect(resolveEditAbstract({ data: null }, undefined)).toEqual({ kind: "loaded", value: null });
  });

  it("re-reads a cached null that contradicts has_abstract instead of trusting it", () => {
    expect(resolveEditAbstract({ data: null }, true)).toEqual({ kind: "pending", refetch: true });
    expect(resolveEditAbstract({ data: null, isFetching: true }, true)).toEqual({ kind: "pending", refetch: false });
    expect(resolveEditAbstract({ data: "Text" }, false)).toEqual({ kind: "pending", refetch: true });
  });

  it("accepts a value read during this session even if the list's has_abstract disagrees", () => {
    expect(resolveEditAbstract({ data: null, isFetchedAfterMount: true }, true)).toEqual({ kind: "loaded", value: null });
  });

  it("is pending while an invalidated value is re-read, and failed if that re-read fails", () => {
    expect(resolveEditAbstract({ data: null, isStale: true, isFetching: true }, false)).toEqual({ kind: "pending", refetch: false });
    expect(resolveEditAbstract({ data: null, isError: true }, false)).toEqual({ kind: "failed" });
    expect(resolveEditAbstract({ data: null, isError: true, isFetching: true }, false)).toEqual({ kind: "pending", refetch: false });
  });

  it("never uses an invalidated value, even when it agrees with has_abstract", () => {
    expect(resolveEditAbstract({ data: null, isStale: true }, false)).toEqual({ kind: "failed" });
    expect(resolveEditAbstract({ data: "Old text", isStale: true }, true)).toEqual({ kind: "failed" });
  });

  it("counts a paused read (offline, or a retry held in a hidden tab) as running", () => {
    expect(resolveEditAbstract({ data: undefined, isPaused: true }, true)).toEqual({ kind: "pending", refetch: false });
    expect(resolveEditAbstract({ data: null, isStale: true, isPaused: true }, false)).toEqual({ kind: "pending", refetch: false });
    // A paused re-read of a contradicting value is waited for, never fired again.
    expect(resolveEditAbstract({ data: null, isPaused: true }, true)).toEqual({ kind: "pending", refetch: false });
  });
});

describe("Dashboard's keyword handling for a Save", () => {
  const SYNONYMS = { cancer: "Neoplasms", tumour: "Neoplasms", neoplasms: "Neoplasms" };

  it("canonicalizes an edited list through the synonym pool and drops case-insensitive repeats", () => {
    expect(applyKeywordSynonyms(["cancer", "Tumour", "sleep", "SLEEP"], SYNONYMS)).toEqual(["Neoplasms", "sleep"]);
  });

  it("leaves a Save without keywords untouched — an unedited list is never rewritten", () => {
    const changes = { notes: "N" };
    expect(prepareEditPaperUpdate(changes, SYNONYMS)).toBe(changes);
  });

  it("canonicalizes the keywords a Save does carry, and nothing else", () => {
    expect(prepareEditPaperUpdate({ keywords: ["cancer", "Neoplasms"], tagIds: [] }, SYNONYMS)).toEqual({
      keywords: ["Neoplasms"],
      tagIds: [],
    });
  });

  it("writes a stored list written back after a failure exactly as stored, and drops the marker (001C)", () => {
    const restored: EditPaperChanges = {
      keywords: ["Cancer", "cancer", "Tumour", "Neoplasms, Experimental"],
      keywordsAsStored: true,
      notes: "N",
    };
    const write = prepareEditPaperUpdate(restored, SYNONYMS);
    // No synonym mapping, no merging of spellings, no re-split: the array as it was stored.
    expect(write).toEqual({ keywords: ["Cancer", "cancer", "Tumour", "Neoplasms, Experimental"], notes: "N" });
    expect("keywordsAsStored" in write).toBe(false);
    // The caller's object is not changed.
    expect(restored.keywordsAsStored).toBe(true);
  });
});
