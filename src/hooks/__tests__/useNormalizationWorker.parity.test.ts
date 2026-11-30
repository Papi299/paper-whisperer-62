import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";

import { useNormalizationWorker } from "../useNormalizationWorker";
import {
  MANUAL_ACQUISITION,
  PARSED_FILE_ACQUISITION,
  edgeMetadataAcquisition,
} from "@/lib/acquisitionRepresentation";
import { makeAuthorProvenance } from "@/lib/authorProvenance";
import { normalizePaperData, type NormalizationConfig, type RawPaperData } from "@/lib/normalizePaperData";
import { installNormalizationWorkerBridge, type NormalizationWorkerBridge } from "./fixtures/normalizationWorkerBridge";
import { vi } from "vitest";

/**
 * Main-thread and Worker normalization agree, and the acquisition context
 * crosses the Worker boundary (Q3-PR2). The real hook and the real Worker
 * module run on both sides of a `structuredClone` boundary.
 */

const CONFIG: NormalizationConfig = {
  synonymLookup: { "heart attack": "Myocardial Infarction" },
  poolStudyTypes: [{ study_type: "Randomized Controlled Trial", specificity_weight: 1, hierarchy_rank: 1 }],
  poolKeywords: ["Exercise"],
  synonymGroups: [{ canonical_term: "Diabetes Mellitus", synonyms: ["T2DM"] }],
};

function base(index: number): RawPaperData {
  return {
    title: `Title ${index} &amp;lt;b&amp;gt; in T2DM.`,
    authors: [],
    year: 2024,
    journal: "J &amp; J",
    pmid: String(91000100 + index),
    doi: `https://doi.org/10.5555/Q3PR2.${index}`,
    abstract: "Exercise &amp; sleep.",
    keywords: [],
    mesh_terms: ["Neoplasms &amp; Tumors"],
    substances: [],
    study_type: "Randomized Controlled Trial",
    publication_types: ["Randomized Controlled Trial"],
    pubmed_url: null,
    journal_url: null,
    drive_url: null,
  };
}

/** Four kinds of record, so a batch mixes every acquisition context. */
function record(index: number): RawPaperData {
  const kind = index % 4;
  if (kind === 0) {
    const authors = ["Li Ng &amp;lt;3&amp;gt;", "Alpha &amp; Beta Group"];
    return {
      ...base(index),
      authors,
      author_provenance: [
        makeAuthorProvenance({ source: "pubmed_api", source_field: "Author", kind: "personal", source_name: authors[0], identifiers: [{ scheme: "ORCID", value: "0000-0002-1825-0097" }] }),
        makeAuthorProvenance({ source: "pubmed_api", source_field: "CollectiveName", kind: "collective", source_name: authors[1], collective_name: authors[1] }),
      ],
      keywords: ["A &lt; B", "&nbsp;", "Heart Attack", "Heart Attack"],
      acquisition: edgeMetadataAcquisition("pubmed"),
    };
  }
  if (kind === 1) return { ...base(index), keywords: ["R&amp;D", "heart attack"], acquisition: edgeMetadataAcquisition("crossref") };
  if (kind === 2) return { ...base(index), authors: ["Grupo &amp; Co"], keywords: ["R&amp;D", "A; B", "Neoplasms, Experimental"], acquisition: PARSED_FILE_ACQUISITION };
  return { ...base(index), authors: ["Ng &amp; Co"], keywords: ["&amp;lt;tag&amp;gt;"], acquisition: MANUAL_ACQUISITION };
}

const batch = (size: number) => Array.from({ length: size }, (_, i) => record(i));

let bridge: NormalizationWorkerBridge;
beforeAll(async () => {
  bridge = await installNormalizationWorkerBridge();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("main thread and Worker normalization agree", () => {
  it.each<[string, number, boolean]>([
    ["1 record (main thread)", 1, false],
    ["10 records (main thread)", 10, false],
    ["11 records (Worker)", 11, true],
    ["37 mixed records (Worker)", 37, true],
  ])("%s", async (_name, size, viaWorker) => {
    const { result } = renderHook(() => useNormalizationWorker());
    const papers = batch(size);
    const before = bridge.requests.length;

    const normalized = await result.current.normalize(papers, CONFIG);

    expect(bridge.requests.length - before).toBe(viaWorker ? 1 : 0);
    expect(normalized).toEqual(papers.map((paper) => normalizePaperData(paper, CONFIG)));
  });

  it("the acquisition context reaches the Worker, and the representation results come back", async () => {
    const { result } = renderHook(() => useNormalizationWorker());
    const papers = batch(11);
    const normalized = await result.current.normalize(papers, CONFIG);

    const request = bridge.requests.at(-1) as { papers: RawPaperData[] };
    expect(request.papers.map((paper) => paper.acquisition)).toEqual(papers.map((paper) => paper.acquisition));

    // An Edge keyword and collective name kept as received; a file keyword
    // decoded once; the pre-enrichment arrays and the provenance intact.
    expect(normalized[0].raw_keywords).toEqual(["A &lt; B", "&nbsp;", "Heart Attack", "Heart Attack"]);
    expect(normalized[0].authors).toEqual(["Li Ng &lt;3&gt;", "Alpha &amp; Beta Group"]);
    expect(normalized[0].author_provenance).toEqual(papers[0].author_provenance);
    expect(normalized[1].raw_keywords).toEqual(["R&amp;D", "heart attack"]);
    expect(normalized[2].raw_keywords).toEqual(["R&D", "A; B", "Neoplasms, Experimental"]);
    expect(normalized[2].authors).toEqual(["Grupo & Co"]);
    expect(normalized[3].raw_keywords).toEqual(["&lt;tag&gt;"]);
    expect(normalized.every((paper) => !("acquisition" in paper))).toBe(true);
  });
});
