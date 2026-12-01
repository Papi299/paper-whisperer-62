// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  MANUAL_ACQUISITION,
  PARSED_FILE_ACQUISITION,
  edgeMetadataAcquisition,
  interpretAcquiredAuthors,
  interpretAcquiredKeywords,
  keywordsAreProviderDecoded,
  providerDecodedAuthorIndexes,
  type AcquisitionContext,
} from "../acquisitionRepresentation";
import { makeAuthorProvenance, type AuthorProvenance } from "../authorProvenance";
import {
  computeEnrichedKeywords,
  normalizePaperData,
  withoutEnrichment,
  type NormalizationConfig,
  type RawPaperData,
} from "../normalizePaperData";
import { parseNBIB } from "../importParsers";

/**
 * The acquisition representation contract (Q3-PR2): which values
 * `normalizePaperData` keeps as received, and the canonical pre-enrichment
 * keywords it returns. Edge-produced records are covered with the committed
 * Edge code in `acquisitionDecodeOnce.test.ts`; this suite pins the rules.
 */

const PUBMED = edgeMetadataAcquisition("pubmed");

const personal = (name: string): AuthorProvenance =>
  makeAuthorProvenance({ source: "pubmed_api", source_field: "Author", kind: "personal", source_name: name });
const collective = (name: string): AuthorProvenance =>
  makeAuthorProvenance({ source: "pubmed_api", source_field: "CollectiveName", kind: "collective", source_name: name, collective_name: name });

function raw(overrides: Partial<RawPaperData> = {}): RawPaperData {
  return {
    title: "T",
    authors: [],
    year: 2024,
    journal: null,
    pmid: null,
    doi: null,
    abstract: null,
    keywords: [],
    mesh_terms: [],
    substances: [],
    study_type: null,
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
    ...overrides,
  };
}

describe("which keywords are provider-decoded", () => {
  it.each<[string, AcquisitionContext | undefined, boolean]>([
    ["an Edge result labelled pubmed", PUBMED, true],
    ["an Edge result labelled crossref (PubMed's keywords or none)", edgeMetadataAcquisition("crossref"), true],
    ["an Edge result with no label", edgeMetadataAcquisition(undefined), false],
    ["an Edge result with a label that is not a string", edgeMetadataAcquisition(42), false],
    ["an Edge result with an unknown label", edgeMetadataAcquisition("openalex"), false],
    ["a differently cased label", edgeMetadataAcquisition("PubMed"), false],
    ["a parsed file", PARSED_FILE_ACQUISITION, false],
    ["manual entry", MANUAL_ACQUISITION, false],
    ["no context", undefined, false],
  ])("%s → %s", (_name, context, expected) => {
    expect(keywordsAreProviderDecoded(context)).toBe(expected);
  });
});

describe("which author names are provider-decoded", () => {
  const authors = ["Li Ng &amp; Co", "Alpha &amp; Beta Group", "Fore Last"];
  const provenance = [personal(authors[0]), collective(authors[1]), personal(authors[2])];

  it("a mixed PubMed array: only the collective name", () => {
    expect([...providerDecodedAuthorIndexes(PUBMED, authors, provenance)]).toEqual([1]);
    expect(interpretAcquiredAuthors({ authors, author_provenance: provenance, acquisition: PUBMED, keywords: [] })).toEqual([
      "Li Ng & Co",
      "Alpha &amp; Beta Group",
      "Fore Last",
    ]);
  });

  it("a collective-only array", () => {
    expect([...providerDecodedAuthorIndexes(PUBMED, ["A &amp; B"], [collective("A &amp; B")])]).toEqual([0]);
  });

  it.each<[string, unknown]>([
    ["missing provenance", undefined],
    ["null provenance", null],
    ["an empty array", []],
    ["a shorter array", provenance.slice(0, 2)],
    ["a longer array", [...provenance, personal("Extra")]],
    ["not an array", { 0: collective(authors[1]) }],
  ])("%s: none, so every name is decoded once", (_name, given) => {
    expect(providerDecodedAuthorIndexes(PUBMED, authors, given).size).toBe(0);
    expect(interpretAcquiredAuthors({ authors, author_provenance: given, acquisition: PUBMED, keywords: [] })[1]).toBe("Alpha & Beta Group");
  });

  describe("contradictory evidence", () => {
    const swap = (index: number, entry: unknown) => provenance.map((e, i) => (i === index ? entry : e));

    it.each<[string, unknown[]]>([
      ["an entry from another source (a native NBIB collective)", swap(1, { ...collective(authors[1]), source: "nbib", source_field: "CN" })],
      ["a personal entry from another source", swap(0, { ...personal(authors[0]), source: "crossref_api" })],
      ["an entry describing another name (a shifted array)", [provenance[1], provenance[0], provenance[2]]],
      ["an entry that is not an object", swap(0, "Li Ng &amp; Co")],
      ["a null entry", swap(2, null)],
    ])("%s: no name is trusted", (_name, given) => {
      expect(providerDecodedAuthorIndexes(PUBMED, authors, given).size).toBe(0);
    });

    it.each<[string, unknown]>([
      ["kind collective from the Author field", { ...collective(authors[1]), source_field: "Author" }],
      ["a collective_name that is not this name", { ...collective(authors[1]), collective_name: "Alpha & Beta Group" }],
      ["no collective_name", { ...collective(authors[1]), collective_name: null }],
      ["CollectiveName with kind unknown", { ...collective(authors[1]), kind: "unknown" }],
    ])("%s: that name is decoded once", (_name, entry) => {
      expect(providerDecodedAuthorIndexes(PUBMED, authors, swap(1, entry)).has(1)).toBe(false);
    });
  });

  it.each<[string, AcquisitionContext | undefined]>([
    ["a Crossref result (its authors are Crossref's)", edgeMetadataAcquisition("crossref")],
    ["an Edge result with no label", edgeMetadataAcquisition(null)],
    ["a parsed file", PARSED_FILE_ACQUISITION],
    ["manual entry", MANUAL_ACQUISITION],
    ["no context", undefined],
  ])("%s: none, even with PubMed-shaped provenance", (_name, context) => {
    expect(providerDecodedAuthorIndexes(context, authors, provenance).size).toBe(0);
  });

  it("a native NBIB CN collective name is decoded once, as before", () => {
    const [paper] = parseNBIB("PMID- 1\nTI  - T\nCN  - Grupo &amp; Co\n").papers;
    expect(paper.author_provenance![0]).toMatchObject({ source: "nbib", kind: "collective" });
    const normalized = normalizePaperData({ ...paper, acquisition: PARSED_FILE_ACQUISITION }, EMPTY);
    expect(normalized.authors).toEqual(["Grupo & Co"]);
  });
});

const EMPTY: NormalizationConfig = { synonymLookup: {}, poolStudyTypes: [], poolKeywords: [], synonymGroups: [] };
const CONFIG: NormalizationConfig = {
  synonymLookup: { "heart attack": "Myocardial Infarction", "mi": "Myocardial Infarction" },
  poolStudyTypes: [],
  poolKeywords: ["Exercise", "Sleep"],
  synonymGroups: [{ canonical_term: "Diabetes Mellitus", synonyms: ["diabetes", "T2DM"] }],
};

/** Elements exercising every property the pre-enrichment array must keep. */
const KEYWORDS = [
  "Heart Attack", // a synonym spelling
  "heart attack", // its case variant
  "Sleep", // a pool keyword the abstract negates
  "Heart Attack", // a repeat
  "Neoplasms, Experimental", // a comma inside one element
  "A; B", // a semicolon inside one element
  "Pérez \u{1D400}", // Unicode
  "&alpha;-synuclein", // reference-like text no decoder reads
  "R&amp;D", // an escaped ampersand
];

describe("the canonical pre-enrichment keywords", () => {
  it("provider-decoded: every element exactly as received, in a new array", () => {
    const keywords = [...KEYWORDS];
    const interpreted = interpretAcquiredKeywords({ keywords, acquisition: PUBMED });
    expect(interpreted).toEqual(KEYWORDS);
    expect(interpreted).not.toBe(keywords);
  });

  it("otherwise: each element decoded once, none dropped, merged or split", () => {
    expect(interpretAcquiredKeywords({ keywords: KEYWORDS, acquisition: PARSED_FILE_ACQUISITION })).toEqual([
      ...KEYWORDS.slice(0, 8),
      "R&D",
    ]);
  });

  it.each<[string, AcquisitionContext]>([
    ["an Edge result", PUBMED],
    ["a parsed file", PARSED_FILE_ACQUISITION],
    ["manual entry", MANUAL_ACQUISITION],
  ])("%s: raw_keywords is exactly the array enrichment received", (_name, acquisition) => {
    const record = raw({
      title: "Effects in T2DM.",
      abstract: "We did not measure sleep. Exercise improved outcomes.",
      keywords: KEYWORDS,
      acquisition,
    });
    const normalized = normalizePaperData(record, CONFIG);
    const expected = interpretAcquiredKeywords(record);
    expect(normalized.raw_keywords).toEqual(expected);
    expect(normalized.keywords).toEqual(computeEnrichedKeywords(expected, normalized.title, normalized.abstract, CONFIG));
    // Enrichment canonicalized, merged and filtered; the pre-enrichment array did not.
    expect(normalized.keywords).toContain("Myocardial Infarction");
    expect(normalized.keywords).not.toContain("Sleep");
    expect(normalized.keywords).toContain("Diabetes Mellitus");
    expect(normalized.raw_keywords).toHaveLength(KEYWORDS.length);
    expect(normalized.raw_keywords.filter((k) => k === "Heart Attack")).toHaveLength(2);
  });

  it("the acquisition context never reaches the normalized record", () => {
    expect(Object.keys(normalizePaperData(raw({ acquisition: PUBMED }), EMPTY))).not.toContain("acquisition");
    expect(Object.keys(withoutEnrichment(raw({ acquisition: PUBMED })))).not.toContain("acquisition");
  });
});

describe("without a normalization configuration", () => {
  const record = raw({
    title: "Escaped &amp; title.",
    abstract: "A &amp; B",
    authors: ["Ng &amp; Co"],
    journal: "J &amp; J",
    doi: "https://doi.org/10.1000/ABC",
    study_type: "Case Reports &amp; Series",
    mesh_terms: undefined,
    substances: undefined,
    keywords: ["R&amp;D", "R&amp;D", "Heart Attack"],
  });

  it("keywords get the same representation step as with one, and are not enriched or de-duplicated", () => {
    const fromFile = withoutEnrichment({ ...record, acquisition: PARSED_FILE_ACQUISITION });
    expect(fromFile.raw_keywords).toEqual(["R&D", "R&D", "Heart Attack"]);
    expect(fromFile.keywords).toEqual(fromFile.raw_keywords);
    expect(fromFile.raw_keywords).toEqual(normalizePaperData({ ...record, acquisition: PARSED_FILE_ACQUISITION }, CONFIG).raw_keywords);

    const fromEdge = withoutEnrichment({ ...record, keywords: ["A &lt; B"], acquisition: PUBMED });
    expect([fromEdge.keywords, fromEdge.raw_keywords]).toEqual([["A &lt; B"], ["A &lt; B"]]);
  });

  it("every other field is stored as acquired, exactly as the importers' earlier fallback stored it", () => {
    const stored = withoutEnrichment({ ...record, acquisition: MANUAL_ACQUISITION });
    expect(stored).toEqual({
      title: "Escaped &amp; title.",
      authors: ["Ng &amp; Co"],
      author_provenance: undefined,
      year: 2024,
      journal: "J &amp; J",
      pmid: null,
      doi: "https://doi.org/10.1000/ABC",
      abstract: "A &amp; B",
      keywords: ["R&D", "R&D", "Heart Attack"],
      raw_keywords: ["R&D", "R&D", "Heart Attack"],
      mesh_terms: [],
      substances: [],
      study_type: "Case Reports &amp; Series",
      pubmed_url: null,
      journal_url: null,
      drive_url: null,
    });
    expect(stored.keywords).not.toBe(stored.raw_keywords);
  });
});
