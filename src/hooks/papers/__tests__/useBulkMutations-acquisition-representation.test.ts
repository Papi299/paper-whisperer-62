import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

/**
 * Acquisition representation through the real importers (Q3-PR2; F03, F04, F05).
 *
 * `bulkImportPapers`, `bulkImportFromParsedData` and `reevaluateKeywords` run
 * for real, with the real `useNormalizationWorker` (main thread up to ten
 * records, the committed Worker module behind a `structuredClone` boundary
 * above), the real `normalizePaperData` and the real chunked insert. Only the
 * transport is replaced: the metadata Edge call (answered with records built by
 * the committed Edge code), the Supabase RPCs, and the paged read
 * `reevaluateKeywords` makes. `safe_bulk_insert_papers` stores its payload as
 * sent, so the captured payload, after a JSON round trip, is the stored row.
 */

const { mockRpc, mockFetchPaperMetadata, mockFetchAllPages } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockFetchPaperMetadata: vi.fn(),
  mockFetchAllPages: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mockRpc, from: vi.fn() } }));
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
    invalidateJunctionCaches: vi.fn(),
  }),
}));
vi.mock("@/lib/fetchPaperMetadataEdge", () => ({
  fetchPaperMetadata: (...args: unknown[]) => mockFetchPaperMetadata(...args),
}));
vi.mock("@/lib/fetchAllPages", () => ({
  fetchAllPages: (...args: unknown[]) => mockFetchAllPages(...args),
}));

import { useBulkMutations } from "../useBulkMutations";
import { edgeMetadataAcquisition } from "@/lib/acquisitionRepresentation";
import { decodeHTMLEntities } from "@/lib/decodeHTMLEntities";
import { parseBibTeX, parseCSV, parseEndNoteTagged, parseNBIB, parseRIS } from "@/lib/importParsers";
import { computeEnrichedKeywords, type NormalizationConfig, type RawPaperData } from "@/lib/normalizePaperData";
import type { PaperMetadata } from "@/types/database";
import type { ServerFilterParams, ServerSortParams } from "../types";
import { crossrefWork, edgeCrossrefRecord, lookUpDoi, pubmedRecord } from "@/lib/__tests__/fixtures/edgeMetadataRecords";
import { installNormalizationWorkerBridge, type NormalizationWorkerBridge } from "@/hooks/__tests__/fixtures/normalizationWorkerBridge";

type Row = Record<string, unknown> & {
  title: string;
  abstract: string | null;
  authors: string[];
  keywords: string[];
  raw_keywords: string[];
};

const C = (...codePoints: number[]) => String.fromCodePoint(...codePoints);
const FILTERS: ServerFilterParams = { filterPaperIds: null, yearFrom: null, yearTo: null, studyTypes: null, notesPresence: "all" };
const SORT: ServerSortParams = { sortColumn: null, sortAscending: null };

const CONFIG: NormalizationConfig = {
  synonymLookup: { "heart attack": "Myocardial Infarction", "r&d": "Research and Development" },
  poolStudyTypes: [],
  poolKeywords: ["Exercise", "Sleep"],
  synonymGroups: [{ canonical_term: "Diabetes Mellitus", synonyms: ["T2DM", "diabetes"] }],
};
/** The same configuration after the user adds a pool keyword and a synonym. */
const CHANGED: NormalizationConfig = {
  ...CONFIG,
  synonymLookup: { ...CONFIG.synonymLookup, "at&t": "AT and T" },
  poolKeywords: [...CONFIG.poolKeywords, "Diet"],
};

/** Every key an import payload row carries; anything else would reach the RPC. */
const PAYLOAD_KEYS = [
  "abstract", "author_provenance", "authors", "doi", "drive_url", "journal", "journal_url", "keywords",
  "mesh_terms", "pmid", "pubmed_url", "raw_keywords", "raw_publication_types", "raw_study_type",
  "statistical_methods", "study_type", "substances", "title", "year",
];

const sent: Record<string, unknown>[][] = [];
const stored: Row[][] = [];
const keywordUpdates: { id: string; keywords: string[] }[][] = [];
let nextId = 0;

beforeEach(() => {
  mockRpc.mockReset();
  mockFetchPaperMetadata.mockReset();
  mockFetchAllPages.mockReset();
  mockRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "safe_bulk_insert_papers") {
      const chunk = args.p_papers as Record<string, unknown>[];
      sent.push(chunk);
      stored.push(JSON.parse(JSON.stringify(chunk)));
      return { data: chunk.map((_, index) => ({ index, id: `paper-${nextId++}`, status: "inserted" })), error: null };
    }
    if (name === "bulk_update_keywords") {
      keywordUpdates.push(JSON.parse(JSON.stringify(args.updates)));
      return { data: null, error: null };
    }
    throw new Error(`unexpected RPC ${name}`);
  });
});

let bridge: NormalizationWorkerBridge;
beforeAll(async () => {
  bridge = await installNormalizationWorkerBridge();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

function renderBulk(config: NormalizationConfig | undefined) {
  return renderHook(() => useBulkMutations("user-1", [], [], [], config, FILTERS, SORT)).result;
}

/** `null` renders the importers without a normalization configuration. */
type Config = NormalizationConfig | null;

/** Import Edge results through `bulkImportPapers`; the stored rows, in request order. */
async function importEdge(records: PaperMetadata[], config: Config = CONFIG): Promise<Row[]> {
  const result = renderBulk(config ?? undefined);
  mockFetchPaperMetadata.mockResolvedValueOnce(structuredClone(records));
  const start = stored.length;
  await act(async () => {
    await result.current.bulkImportPapers(records.map((record) => record.identifier));
  });
  return stored.slice(start).flat();
}

/** Import parsed records through `bulkImportFromParsedData`; the stored rows. */
async function importFile(papers: RawPaperData[], config: Config = CONFIG): Promise<Row[]> {
  const result = renderBulk(config ?? undefined);
  const start = stored.length;
  await act(async () => {
    await result.current.bulkImportFromParsedData(structuredClone(papers));
  });
  return stored.slice(start).flat();
}

/** Run `reevaluateKeywords` over stored rows; the `bulk_update_keywords` entries it sent. */
async function reevaluate(rows: (Row & { id: string })[], config: NormalizationConfig) {
  mockFetchAllPages.mockResolvedValueOnce(
    rows.map((row) => ({ id: row.id, raw_keywords: row.raw_keywords, title: row.title, abstract: row.abstract, keywords: row.keywords })),
  );
  const result = renderBulk(config);
  const start = keywordUpdates.length;
  await act(async () => {
    await result.current.reevaluateKeywords(config);
  });
  return keywordUpdates.slice(start).flat();
}

const withIds = (rows: Row[], prefix: string) => rows.map((row, index) => ({ ...row, id: `${prefix}-${index}` }));

// ── Edge results built from the committed Edge code ──────────────────────────

const KEYWORDS_XML = [
  "A &amp;lt; B", "&amp;amp;", "&amp;#65;", "&amp;#x110000;", "&amp;nbsp;", "AT&amp;T", "Neoplasms, Experimental",
  "Use &amp;lt;b&amp;gt; tags", "Heart Attack", "heart attack", "Heart Attack", "A; B", "P&#xe9;rez &#x1D400;",
];
const KEYWORDS_TEXT = [
  "A &lt; B", "&amp;", "&#65;", "&#x110000;", "&nbsp;", "AT&T", "Neoplasms, Experimental",
  "Use &lt;b&gt; tags", "Heart Attack", "heart attack", "Heart Attack", "A; B", `P${C(0xe9)}rez ${C(0x1d400)}`,
];

const pubmedA = pubmedRecord({
  pmid: "91000201",
  doi: "10.5555/Q3PR2.A",
  title: "Effects of &amp;lt;b&amp;gt; in T2DM.",
  abstract: "Exercise &amp; diet improved outcomes; we did not measure sleep.",
  keywords: KEYWORDS_XML,
  authors: [
    '<LastName>Ng &amp;lt;3&amp;gt;</LastName><ForeName>Li</ForeName><Identifier Source="ORCID">0000-0002-1825-0097</Identifier>' +
      "<AffiliationInfo><Affiliation>Lab &amp;amp; Unit</Affiliation></AffiliationInfo>",
    "<CollectiveName>Alpha &amp;amp; Beta Group</CollectiveName>",
  ],
  mesh: ["Neoplasms &amp; Tumors"],
  substances: ["Ca &amp; Mg"],
});

const DOI_C = "10.5555/q3pr2.c";
const crossrefC = edgeCrossrefRecord(
  crossrefWork({ doi: DOI_C, title: "Crossref &amp; title", abstract: "<jats:p>Exercise &amp; T2DM</jats:p>", authors: [{ given: "Ana &amp; Co", family: "Ruiz" }] }),
  DOI_C,
);
const pubmedForC = pubmedRecord({ pmid: "91000203", doi: DOI_C, keywords: ["R&amp;D", "&amp;nbsp;"], authors: ["<CollectiveName>PubMed &amp;amp; Group</CollectiveName>"] });

async function edgeResults(): Promise<PaperMetadata[]> {
  const enriched = await lookUpDoi(DOI_C, { pubmed: pubmedForC, crossref: crossrefC, pubmedFoundBy: "enrichment" });
  const direct = await lookUpDoi("10.5555/q3pr2.d", {
    pubmed: pubmedRecord({ pmid: "91000204", doi: "10.5555/q3pr2.d", keywords: ["Diet &amp;amp; Nutrition"] }),
    crossref: null,
  });
  const crossrefOnly = await lookUpDoi("10.5555/q3pr2.b", {
    crossref: edgeCrossrefRecord(crossrefWork({ doi: "10.5555/q3pr2.b", title: "Only Crossref" }), "10.5555/q3pr2.b"),
  });
  return [pubmedA, enriched!, direct!, crossrefOnly!];
}

// ── Assertions shared by every stored row ────────────────────────────────────

function expectPayloadShape(rows: Row[], config: Config) {
  for (const row of rows) {
    expect(Object.keys(row).sort()).toEqual(PAYLOAD_KEYS);
    if (config) {
      expect(row.keywords).toEqual(computeEnrichedKeywords(row.raw_keywords, row.title, row.abstract, config));
    } else {
      expect(row.keywords).toEqual(row.raw_keywords);
    }
  }
}

describe("provider imports (F04, F05, F03)", () => {
  it("store each Edge keyword and collective name once decoded, and raw_keywords as enrichment's exact input", async () => {
    const records = await edgeResults();
    const rows = await importEdge(records);
    expect(rows).toHaveLength(4);
    expectPayloadShape(rows, CONFIG);
    for (const chunk of sent.slice(-1)) for (const row of chunk) expect(row).not.toHaveProperty("acquisition");

    const [a, enriched, direct, crossrefOnly] = rows;
    expect(a.raw_keywords).toEqual(KEYWORDS_TEXT);
    expect(a.authors).toEqual(["Li Ng &lt;3&gt;", "Alpha &amp; Beta Group"]);
    expect(a.title).toBe("Effects of &lt;b&gt; in T2DM");
    expect(a.abstract).toBe("Exercise & diet improved outcomes; we did not measure sleep.");
    // Enrichment canonicalized, merged and filtered; raw_keywords did not.
    expect(a.keywords).toEqual(expect.arrayContaining(["Myocardial Infarction", "Diabetes Mellitus", "Exercise", "A &lt; B", "&nbsp;"]));
    expect(a.keywords).not.toContain("Sleep");

    expect(enriched.raw_keywords).toEqual(["R&D", "&nbsp;"]);
    expect(enriched.authors).toEqual(["Ana & Co Ruiz"]);
    expect(direct.raw_keywords).toEqual(["Diet &amp; Nutrition"]);
    expect(crossrefOnly.raw_keywords).toEqual([]);
  });

  it("keep provenance, identifiers, publication types and the other metadata as before", async () => {
    const records = await edgeResults();
    const rows = await importEdge(records);
    rows.forEach((row, index) => {
      const meta = records[index];
      expect(row.author_provenance).toEqual(meta.author_provenance ?? null);
      expect(row.raw_study_type).toBe(meta.study_type || null);
      expect(row.raw_publication_types).toEqual(meta.publication_types ?? null);
      expect([row.pmid, row.pubmed_url, row.journal_url]).toEqual([meta.pmid ?? null, meta.pubmed_url ?? null, meta.journal_url ?? null]);
    });
    const [a] = rows;
    expect(a.doi).toBe("10.5555/q3pr2.a");
    expect([a.mesh_terms, a.substances]).toEqual([["Neoplasms & Tumors"], ["Ca & Mg"]]);
    expect((a.author_provenance as { orcid: string | null; affiliations: string[] }[])[0]).toMatchObject({
      orcid: "0000-0002-1825-0097",
      affiliations: ["Lab &amp; Unit"],
    });
    expect((a.author_provenance as { collective_name: string | null }[])[1].collective_name).toBe(a.authors[1]);
  });

  it("an Edge result without provenance still imports, and its collective name keeps the earlier decoding", async () => {
    const legacy = { ...pubmedRecord({ pmid: "91000205", authors: ["<CollectiveName>Old &amp;amp; Edge</CollectiveName>"], keywords: ["A &amp;lt; B"] }) };
    delete legacy.author_provenance;
    const [row] = await importEdge([legacy]);
    expect(row.author_provenance).toBeNull();
    expect(row.authors).toEqual(["Old & Edge"]);
    expect(row.raw_keywords).toEqual(["A &lt; B"]);
  });

  it("an Edge result with an unknown source label: raw_keywords is still exactly what enrichment received", async () => {
    const unknown = { ...pubmedRecord({ pmid: "91000206", keywords: ["A &amp;lt; B", "R&amp;amp;D"] }), source: "openalex" as unknown as "pubmed" };
    const [row] = await importEdge([unknown]);
    // The conservative policy decodes again; raw_keywords follows enrichment's input, not the Edge values.
    expect(unknown.keywords).toEqual(["A &lt; B", "R&amp;D"]);
    expect(row.raw_keywords).toEqual(["A < B", "R&D"]);
  });
});

// ── Parsed files and their pre-enrichment input ──────────────────────────────

const RIS = [
  "TY  - JOUR", "TI  - RIS &amp; title", "AU  - Müller, Jan", "AB  - We did not measure sleep. Exercise &amp; T2DM.",
  "KW  - R&amp;D", "KW  - Heart Attack", "KW  - heart attack", "KW  - Heart Attack", "KW  - Neoplasms, Experimental",
  "KW  - A; B", "KW  - &alpha;-synuclein", "KW  - P&#xe9;rez", "DO  - 10.5555/q3pr2.ris", "ER  - ", "",
].join("\n");
const RIS_KEYWORDS = ["R&D", "Heart Attack", "heart attack", "Heart Attack", "Neoplasms, Experimental", "A; B", "&alpha;-synuclein", `P${C(0xe9)}rez`];
const NBIB = "PMID- 91000301\nTI  - NBIB title\nCN  - Grupo &amp; Co\nOT  - R&amp;D\nOT  - Diet &amp; Nutrition\nAB  - Abstract &amp; text.\n";
const BIBTEX = "@article{k1,\n  title = {BibTeX title},\n  author = {Smith, Anna},\n  keywords = {R&amp;D, Heart Attack, heart attack},\n  doi = {10.5555/q3pr2.bib}\n}\n";
const ENDNOTE = "%0 Journal Article\n%T EndNote title\n%A Smith, Anna\n%K R&amp;D\n%K Heart Attack\n";
const CSV = 'title,authors,keywords,doi\n"CSV title","Smith, Anna","R&amp;D; Heart Attack; heart attack",10.5555/q3pr2.csv\n';

const decodeOnce = (values: string[]) => values.map((value) => decodeHTMLEntities(value) || value);

describe("file imports (F03)", () => {
  it.each<[string, () => RawPaperData[], string[] | null]>([
    ["RIS", () => parseRIS(RIS).papers, RIS_KEYWORDS],
    ["NBIB", () => parseNBIB(NBIB).papers, ["R&D", "Diet & Nutrition"]],
    ["BibTeX", () => parseBibTeX(BIBTEX).papers, null],
    ["EndNote", () => parseEndNoteTagged(ENDNOTE).papers, ["R&D", "Heart Attack"]],
    ["CSV (split at ; before decoding, F06, unchanged)", () => parseCSV(CSV).papers, ["R&amp", "D", "Heart Attack", "heart attack"]],
  ])("%s: raw_keywords is the parser's output decoded once, element for element", async (_format, parse, expected) => {
    const papers = parse();
    const rows = await importFile(papers);
    expectPayloadShape(rows, CONFIG);
    expect(rows[0].raw_keywords).toEqual(decodeOnce(papers[0].keywords));
    if (expected) expect(rows[0].raw_keywords).toEqual(expected);
    // Before Q3-PR2 the parser's values were stored as read.
    if (papers[0].keywords.some((value) => value.includes("&amp;"))) {
      expect(rows[0].raw_keywords).not.toEqual(papers[0].keywords);
    }
  });

  it("a native NBIB collective name (CN) is decoded once: only PubMed's Edge provenance is trusted", async () => {
    const [row] = await importFile(parseNBIB(NBIB).papers);
    expect(row.authors).toEqual(["Grupo & Co"]);
  });

  it("a file record cannot carry an Edge declaration into the file importer", async () => {
    const [paper] = parseRIS(RIS).papers;
    const [row] = await importFile([{ ...paper, acquisition: edgeMetadataAcquisition("pubmed") }]);
    expect(row.raw_keywords).toEqual(RIS_KEYWORDS);
    expect(row.title).toBe("RIS & title");
  });
});

// ── Re-evaluation from what was stored ───────────────────────────────────────

describe("re-evaluation of newly imported rows (F03)", () => {
  async function importedRows() {
    const edge = await importEdge(await edgeResults());
    const files = [
      ...(await importFile(parseRIS(RIS).papers)),
      ...(await importFile(parseNBIB(NBIB).papers)),
      ...(await importFile(parseBibTeX(BIBTEX).papers)),
      ...(await importFile(parseEndNoteTagged(ENDNOTE).papers)),
      ...(await importFile(parseCSV(CSV).papers)),
    ];
    return withIds([...edge, ...files], "new");
  }

  it("with the configuration used at import, reproduces every stored keyword list and writes nothing", async () => {
    const rows = await importedRows();
    for (const row of rows) {
      expect(computeEnrichedKeywords(row.raw_keywords, row.title, row.abstract, CONFIG)).toEqual(row.keywords);
    }
    expect(await reevaluate(rows, CONFIG)).toEqual([]);
    expect(mockRpc.mock.calls.some(([name]) => name === "bulk_update_keywords")).toBe(false);
  });

  it("after a configuration change, updates only the keywords that change, never raw_keywords", async () => {
    const rows = await importedRows();
    const updates = await reevaluate(rows, CHANGED);
    const expected = rows
      .map((row) => ({ id: row.id, keywords: computeEnrichedKeywords(row.raw_keywords, row.title, row.abstract, CHANGED), before: row.keywords }))
      .filter(({ keywords, before }) => keywords.length !== before.length || keywords.some((k, i) => k.toLowerCase() !== before[i]?.toLowerCase()))
      .map(({ id, keywords }) => ({ id, keywords }));
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.length).toBeLessThan(rows.length);
    expect(updates).toEqual(expected);
    for (const update of updates) expect(Object.keys(update).sort()).toEqual(["id", "keywords"]);
    const a = updates.find((update) => update.id === "new-0")!;
    expect(a.keywords).toEqual(expect.arrayContaining(["AT and T", "Diet", "A &lt; B"]));
  });
});

describe("historical raw_keywords (F03 is forward-looking only)", () => {
  // Rows stored before Q3-PR2. Their raw_keywords carry no representation
  // marker: `R&amp;D` from an old RIS import is escaped text, while `A &lt; B`
  // from an old PubMed import is the literal semantic text.
  const legacy = [
    { id: "old-ris", title: "Old RIS", abstract: null, raw_keywords: ["R&amp;D", "&alpha;-synuclein", "Diet &amp; Nutrition"], keywords: ["R&D", "&alpha;-synuclein", "Diet & Nutrition"] },
    { id: "old-pubmed", title: "Old PubMed", abstract: null, raw_keywords: ["A &lt; B", "Use &lt;b&gt; tags"], keywords: ["A < B", "Use <b> tags"] },
    { id: "old-backfill", title: "Old backfill", abstract: null, raw_keywords: ["Myocardial Infarction"], keywords: ["Myocardial Infarction"] },
  ] as (Row & { id: string })[];

  it("re-evaluation reads them as stored: nothing is decoded, and nothing but keywords is written", async () => {
    const updates = await reevaluate(legacy, CONFIG);
    expect(updates).toEqual([
      // Decoded, `R&amp;D` would have met the `r&d` synonym; it did not.
      { id: "old-ris", keywords: ["R&amp;D", "&alpha;-synuclein", "Diet &amp; Nutrition"] },
      { id: "old-pubmed", keywords: ["A &lt; B", "Use &lt;b&gt; tags"] },
    ]);
    expect(mockRpc.mock.calls.map(([name]) => name)).toEqual(["bulk_update_keywords"]);
  });
});

// ── Worker parity through the importers ──────────────────────────────────────

describe("the Worker path stores what the main thread stores", () => {
  it("11 and 25 Edge results imported together equal each imported alone", async () => {
    const base = await edgeResults();
    const many = (size: number) =>
      Array.from({ length: size }, (_, i) => ({ ...structuredClone(base[i % base.length]), identifier: `9100${1000 + i}`, pmid: `9100${1000 + i}` }));
    for (const size of [11, 25]) {
      const records = many(size);
      const requestsBefore = bridge.requests.length;
      const together = await importEdge(records);
      expect(bridge.requests.length - requestsBefore).toBe(1);
      const request = bridge.requests.at(-1) as { papers: RawPaperData[] };
      expect(request.papers.map((paper) => paper.acquisition)).toEqual(records.map((record) => edgeMetadataAcquisition(record.source)));
      const alone: Row[] = [];
      for (const record of records) alone.push(...(await importEdge([record])));
      expect(together).toEqual(alone);
    }
  });

  it("12 parsed records imported together equal each imported alone", async () => {
    const papers = Array.from({ length: 12 }, (_, i) => ({ ...parseRIS(RIS).papers[0], doi: `10.5555/q3pr2.ris${i}` }));
    const requestsBefore = bridge.requests.length;
    const together = await importFile(papers);
    expect(bridge.requests.length - requestsBefore).toBe(1);
    const alone: Row[] = [];
    for (const paper of papers) alone.push(...(await importFile([paper])));
    expect(together).toEqual(alone);
    expect(together[11].raw_keywords).toEqual(RIS_KEYWORDS);
  });
});

// ── Without a normalization configuration ────────────────────────────────────

describe("without a normalization configuration", () => {
  it("both importers store the same raw_keywords as with one, and keywords unenriched", async () => {
    const records = await edgeResults();
    const withConfig = await importEdge(records);
    const without = await importEdge(records, null);
    expectPayloadShape(without, null);
    expect(without.map((row) => row.raw_keywords)).toEqual(withConfig.map((row) => row.raw_keywords));

    const parsed = parseRIS(RIS).papers;
    const [fileWith] = await importFile(parsed);
    const [fileWithout] = await importFile(parsed, null);
    expectPayloadShape([fileWithout], null);
    expect(fileWithout.raw_keywords).toEqual(fileWith.raw_keywords);
    expect(fileWithout.keywords).toEqual(RIS_KEYWORDS);
  });

  it("every other field is stored as acquired, as before", async () => {
    const [row] = await importEdge([pubmedA], null);
    expect(row.title).toBe(pubmedA.title);
    expect(row.abstract).toBe(pubmedA.abstract);
    expect(row.authors).toEqual(pubmedA.authors);
    expect(row.doi).toBe(pubmedA.doi);
    expect([row.mesh_terms, row.substances, row.study_type]).toEqual([pubmedA.mesh_terms, pubmedA.substances, pubmedA.study_type]);

    const [paper] = parseRIS(RIS).papers;
    const [fileRow] = await importFile([paper], null);
    expect([fileRow.title, fileRow.authors, fileRow.abstract, fileRow.doi]).toEqual([paper.title, paper.authors, paper.abstract, paper.doi]);
  });
});
