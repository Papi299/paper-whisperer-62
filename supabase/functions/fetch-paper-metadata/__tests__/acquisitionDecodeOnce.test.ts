// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { normalizePaperData, type RawPaperData } from "../../../../src/lib/normalizePaperData";
import { edgeMetadataAcquisition, type AcquisitionContext } from "../../../../src/lib/acquisitionRepresentation";
import type { PaperMetadata } from "../../../../src/types/database";
import {
  INDEX_STATEMENTS,
  crossrefWork,
  edgeCrossrefRecord,
  lookUpDoi,
  pubmedRecord,
  readEdgeIndexSource,
  squash,
} from "../../../../src/lib/__tests__/fixtures/edgeMetadataRecords";

/**
 * Keywords and PubMed collective names are decoded once, at the Edge
 * (PAPERLUME-CODEQL-Q3-ACQUISITION-DECODE-ONCE-002A; Q3 findings F04, F05).
 *
 * Each case runs the committed Edge extraction (see the fixtures module) and
 * the real `normalizePaperData`, with the acquisition context `bulkImportPapers`
 * gives every Edge result. The hook-level suite
 * (`useBulkMutations-acquisition-representation.test.ts`) runs the same Edge
 * output through `bulkImportPapers` to the RPC payload.
 *
 * The expected text is the XML character data, written by hand: what an XML
 * parser reads from the source spelling, which is what the Edge returns for
 * these fields and what the title and abstract of the same record store.
 */

const C = (...codePoints: number[]) => String.fromCodePoint(...codePoints);
const CONFIG = { synonymLookup: {}, poolStudyTypes: [], poolKeywords: [], synonymGroups: [] };

/**
 * `normalizePaperData` on a record shaped as `bulkImportPapers` shapes it.
 * `acquisition: null` leaves the context out altogether.
 */
function normalizeEdge(meta: PaperMetadata, acquisition: AcquisitionContext | null = edgeMetadataAcquisition(meta.source)) {
  const raw: RawPaperData = {
    title: meta.title!,
    authors: meta.authors || [],
    year: meta.year ?? null,
    journal: meta.journal ?? null,
    pmid: meta.pmid ?? null,
    doi: meta.doi ?? null,
    abstract: meta.abstract ?? null,
    keywords: meta.keywords || [],
    mesh_terms: meta.mesh_terms || [],
    substances: meta.substances || [],
    study_type: meta.study_type || null,
    author_provenance: meta.author_provenance,
    publication_types: meta.publication_types,
    acquisition: acquisition ?? undefined,
    pubmed_url: meta.pubmed_url ?? null,
    journal_url: meta.journal_url ?? null,
    drive_url: null,
  };
  return normalizePaperData(raw, CONFIG);
}

describe("the Edge statements the fixtures reproduce are the committed ones", () => {
  const index = squash(readEdgeIndexSource());

  it.each(Object.entries(INDEX_STATEMENTS))("index.ts: %s", (_name, statement) => {
    expect(index).toContain(squash(statement));
  });

  it("doiLookup.ts gives an enriched Crossref result PubMed's keywords as they are", () => {
    const doiLookup = squash(readFileSync(resolve(process.cwd(), "supabase/functions/fetch-paper-metadata/doiLookup.ts"), "utf8"));
    expect(doiLookup).toContain("crossrefResult.keywords = pubmedData.keywords || [];");
  });
});

/** [id, XML spelling, XML character data]. */
const VECTORS: [string, string, string][] = [
  ["V01 a doubly escaped <", "A &amp;lt; B", "A &lt; B"],
  ["V02 a doubly escaped &", "&amp;amp;", "&amp;"],
  ["V03 an escaped decimal reference", "&amp;#65;", "&#65;"],
  ["V04 an escaped hexadecimal reference", "&amp;#x41;", "&#x41;"],
  ["V05 an escaped reference to NUL", "&amp;#0;", "&#0;"],
  ["V06 an escaped reference to a surrogate", "&amp;#xD800;", "&#xD800;"],
  ["V07 an escaped reference above U+10FFFF", "&amp;#x110000;", "&#x110000;"],
  ["V08 an escaped named reference", "&amp;nbsp;", "&nbsp;"],
  ["V09 an ordinary escaped &", "AT&amp;T", "AT&T"],
  ["V10 a comma inside one keyword", "Neoplasms, Experimental", "Neoplasms, Experimental"],
  ["V11 an accented letter by reference", "P&#xe9;rez Marc", `P${C(0xe9)}rez Marc`],
  ["V12 scientific operators", "p &lt; 0.05 &amp; HR &#x2265; 1.2", `p < 0.05 & HR ${C(0x2265)} 1.2`],
  ["V13 Unicode and an escaped &", "Grupo Espa&#xf1;ol &amp; CONSORT", `Grupo Espa${C(0xf1)}ol & CONSORT`],
  ["V14 escaped markup", "Use &amp;lt;b&amp;gt; tags", "Use &lt;b&gt; tags"],
  ["V15 an escaped reference that names another", "&amp;#38;lt;", "&#38;lt;"],
  ["V16 astral characters by reference", "&#x1D400; and &#120121; bold", `${C(0x1d400)} and ${C(0x1d539)} bold`],
  ["V17 a semicolon inside one keyword", "A; B &amp; C", "A; B & C"],
  ["V18 literal Unicode", `M${C(0xfc)}ller ${C(0x3a9)} ${C(0x1f600)}`, `M${C(0xfc)}ller ${C(0x3a9)} ${C(0x1f600)}`],
];

/**
 * References that name no character are not well-formed XML. The Edge keeps
 * them as written (the Q2 contract), and so does every client decoding.
 */
const MALFORMED: [string, string][] = [
  ["a reference above U+10FFFF", "bad &#x110000; ref"],
  ["a reference to NUL", "NUL &#0; here"],
  ["a reference to a lone surrogate", "half &#xD800; here"],
];

describe("PubMed keywords, collective names and personal names, vector by vector", () => {
  it.each(VECTORS)("%s", (_id, xml, text) => {
    const meta = pubmedRecord({
      pmid: "91000001",
      keywords: [`Kw ${xml}`],
      authors: [`<LastName>Last ${xml}</LastName><ForeName>Fore</ForeName><Initials>F</Initials>`, `<CollectiveName>Coll ${xml}</CollectiveName>`],
    });
    // The Edge decoded the keyword and the collective name once; the personal
    // name left it escaped.
    expect(meta.keywords).toEqual([`Kw ${text}`]);
    expect(meta.authors![1]).toBe(`Coll ${text}`);
    const provenance = JSON.stringify(meta.author_provenance);

    const paper = normalizeEdge(meta);
    expect(paper.keywords).toEqual([`Kw ${text}`]);
    expect(paper.raw_keywords).toEqual([`Kw ${text}`]);
    expect(paper.authors).toEqual([`Fore Last ${text}`, `Coll ${text}`]);
    expect(paper.authors[1]).toBe(meta.author_provenance![1].collective_name);
    expect(JSON.stringify(paper.author_provenance)).toBe(provenance);
  });

  it.each(MALFORMED)("%s stays as written", (_name, text) => {
    const meta = pubmedRecord({
      pmid: "91000002",
      keywords: [text],
      authors: [`<LastName>${text}</LastName><ForeName>Fore</ForeName>`, `<CollectiveName>${text}</CollectiveName>`],
    });
    const paper = normalizeEdge(meta);
    expect([meta.keywords, paper.keywords, paper.raw_keywords]).toEqual([[text], [text], [text]]);
    expect(paper.authors).toEqual([`Fore ${text}`, text]);
  });

  it("the title and abstract of the same record store the same text (one decoding, unchanged)", () => {
    const meta = pubmedRecord({ pmid: "91000003", title: "T A &amp;lt; B", abstract: "Ab &amp;nbsp; AT&amp;T", keywords: ["A &amp;lt; B"] });
    const paper = normalizeEdge(meta);
    expect([paper.title, paper.abstract, paper.keywords[0]]).toEqual(["T A &lt; B", "Ab &nbsp; AT&T", "A &lt; B"]);
  });
});

describe("mixed author arrays", () => {
  const meta = pubmedRecord({
    pmid: "91000004",
    authors: [
      '<LastName>Ng &amp;lt;3&amp;gt;</LastName><ForeName>Li</ForeName><Identifier Source="ORCID">0000-0002-1825-0097</Identifier>' +
        "<AffiliationInfo><Affiliation>Lab &amp;amp; Unit</Affiliation></AffiliationInfo>",
      "<CollectiveName>Alpha &amp;amp; Beta Group</CollectiveName>",
      "<LastName>M&#252;ller</LastName><ForeName>J&#xF6;rg</ForeName>",
      "<CollectiveName>Gamma &amp;lt;2&amp;gt; Consortium</CollectiveName>",
    ],
  });

  it("decodes each personal name once and keeps each collective name as the Edge decoded it", () => {
    expect(normalizeEdge(meta).authors).toEqual([
      "Li Ng &lt;3&gt;",
      "Alpha &amp; Beta Group",
      `J${C(0xf6)}rg M${C(0xfc)}ller`,
      "Gamma &lt;2&gt; Consortium",
    ]);
  });

  it("leaves every provenance entry, its order, ORCID and affiliations untouched", () => {
    const before = JSON.stringify(meta.author_provenance);
    const paper = normalizeEdge(meta);
    expect(JSON.stringify(paper.author_provenance)).toBe(before);
    expect(paper.author_provenance!.map((e) => [e.kind, e.source_field])).toEqual([
      ["personal", "Author"],
      ["collective", "CollectiveName"],
      ["personal", "Author"],
      ["collective", "CollectiveName"],
    ]);
    expect(paper.author_provenance![0].orcid).toBe("0000-0002-1825-0097");
    expect(paper.author_provenance![0].affiliations).toEqual(["Lab &amp; Unit"]);
  });

  it("a collective-only record", () => {
    const only = pubmedRecord({ pmid: "91000005", authors: ["<CollectiveName>Solo &amp;amp; Co</CollectiveName>"] });
    expect(normalizeEdge(only).authors).toEqual(["Solo &amp; Co"]);
  });
});

describe("Crossref, and Crossref with PubMed enrichment", () => {
  const DOI = "10.5555/q3pr2.mixed";
  const pubmed = pubmedRecord({
    pmid: "91000006",
    doi: DOI,
    keywords: ["A &amp;lt; B", "&amp;nbsp;", "R&amp;D"],
    authors: ["<CollectiveName>PubMed &amp;amp; Group</CollectiveName>"],
  });
  const crossref = edgeCrossrefRecord(
    crossrefWork({ doi: DOI, title: "Crossref &amp; title", authors: [{ given: "Ana &amp; Co", family: "Ruiz" }] }),
    DOI,
  );

  it("a pure Crossref result: no keywords, and its names decoded once, as before", () => {
    const paper = normalizeEdge(crossref);
    expect(crossref.keywords).toEqual([]);
    expect([paper.keywords, paper.raw_keywords]).toEqual([[], []]);
    expect(paper.title).toBe("Crossref & title");
    expect(paper.authors).toEqual(["Ana & Co Ruiz"]);
    expect(paper.author_provenance![0].source).toBe("crossref_api");
  });

  it("a Crossref result that PubMed enriched keeps PubMed's keywords as the Edge decoded them", async () => {
    const result = await lookUpDoi(DOI, { pubmed, crossref, pubmedFoundBy: "enrichment" });
    expect(result!.source).toBe("crossref");
    expect(result!.keywords).toEqual(["A &lt; B", "&nbsp;", "R&D"]);
    const paper = normalizeEdge(result!);
    expect(paper.keywords).toEqual(["A &lt; B", "&nbsp;", "R&D"]);
    // The authors are still Crossref's, decoded once.
    expect(paper.authors).toEqual(["Ana & Co Ruiz"]);
  });

  it("a DOI that PubMed answers returns the PubMed record, decoded as above", async () => {
    const result = await lookUpDoi(DOI, { pubmed, crossref });
    expect(result!.source).toBe("pubmed");
    const paper = normalizeEdge(result!);
    expect(paper.keywords).toEqual(["A &lt; B", "&nbsp;", "R&D"]);
    expect(paper.authors).toEqual(["PubMed &amp; Group"]);
  });

  it("a DOI that only Crossref answers returns Crossref's record without keywords", async () => {
    const result = await lookUpDoi(DOI, { crossref });
    expect(result!.source).toBe("crossref");
    expect(normalizeEdge(result!).keywords).toEqual([]);
  });

  it("Crossref provenance never marks a name provider-decoded, even under a PubMed label", () => {
    const relabelled = { ...crossref, source: "pubmed" as const, authors: ["Ana &amp; Co Ruiz"] };
    expect(normalizeEdge(relabelled).authors).toEqual(["Ana & Co Ruiz"]);
  });
});

describe("when the record cannot be shown to be an Edge result of a known shape", () => {
  // The conservative policy: the earlier double decoding is kept rather than
  // risking an escaped value that is never decoded.
  const meta = pubmedRecord({ pmid: "91000007", keywords: ["A &amp;lt; B"], authors: ["<CollectiveName>C &amp;amp; D</CollectiveName>"] });

  it.each<[string, Parameters<typeof normalizeEdge>[1]]>([
    ["no source label", edgeMetadataAcquisition(undefined)],
    ["an unknown source label", edgeMetadataAcquisition("openalex")],
    ["no acquisition context at all", null],
  ])("%s: keywords and collective names are decoded again, as before", (_name, acquisition) => {
    const paper = normalizeEdge(meta, acquisition);
    expect(paper.keywords).toEqual(["A < B"]);
    expect(paper.raw_keywords).toEqual(["A < B"]);
    expect(paper.authors).toEqual(["C & D"]);
  });

  it("a Crossref label keeps keywords as received but never a PubMed collective name", () => {
    const paper = normalizeEdge(meta, edgeMetadataAcquisition("crossref"));
    expect(paper.keywords).toEqual(["A &lt; B"]);
    expect(paper.authors).toEqual(["C & D"]);
  });
});
