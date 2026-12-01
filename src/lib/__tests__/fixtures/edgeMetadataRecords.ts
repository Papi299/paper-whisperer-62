/**
 * `fetch-paper-metadata` results built from the committed Edge code, for the
 * acquisition-representation tests (Q3-PR2).
 *
 * `index.ts` cannot run under Vitest (Deno runtime, `esm.sh` imports), so these
 * builders assemble a result as it does: the shared extractors it imports
 * (title, abstract, authors, DOI, publication types, Crossref authors and
 * abstract), the DOI lookup it delegates to, and, for the statements it writes
 * inline (keywords, MeSH terms, substances, journal, year), the same patterns
 * and the same decoder. `INDEX_STATEMENTS` lists those inline statements; the
 * Edge-side suite asserts each still appears in `index.ts`, so the copies here
 * cannot drift from the handler unnoticed.
 *
 * Synthetic XML and JSON only: no provider is contacted.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createFetchByDoi } from "../../../../supabase/functions/fetch-paper-metadata/doiLookup";
import {
  crossrefAbstract,
  pubmedAbstract,
  pubmedArticleTitle,
} from "../../../../supabase/functions/fetch-paper-metadata/metadataText";
import { extractCrossrefAuthors } from "../../../../supabase/functions/_shared/crossrefAuthors";
import { decodeHTMLEntities } from "../../../../supabase/functions/_shared/htmlEntities";
import { canonicalDoiUrl } from "../../../../supabase/functions/_shared/identifierDetection";
import { extractPubMedArticleDoi } from "../../../../supabase/functions/_shared/pubmedArticleIdentifiers";
import { extractPubMedAuthors } from "../../../../supabase/functions/_shared/pubmedAuthors";
import {
  extractPublicationTypes,
  joinPublicationTypes,
} from "../../../../supabase/functions/_shared/publicationTypes";
import {
  articleId,
  efetchDocument,
  pubmedArticle,
} from "../../../../supabase/functions/_shared/__tests__/fixtures/pubmedEfetchXml";
import type { PaperMetadata } from "@/types/database";

/** `index.ts`, read from the repository root (jsdom rewrites `import.meta.url`). */
export function readEdgeIndexSource(): string {
  return readFileSync(resolve(process.cwd(), "supabase/functions/fetch-paper-metadata/index.ts"), "utf8");
}

/** Whitespace-insensitive form used to compare source statements. */
export const squash = (source: string): string => source.replace(/\s+/g, " ").trim();

/**
 * The inline statements of `index.ts` this module reproduces, exactly as
 * written there (compared after `squash`).
 */
export const INDEX_STATEMENTS = {
  decoderImport: 'import { decodeHTMLEntities } from "../_shared/htmlEntities.ts";',
  keywords:
    "const keywordMatches = xml.matchAll( /<Keyword[^>]*>([^<]+)<\\/Keyword>/g ); " +
    "const keywords: string[] = []; for (const match of keywordMatches) keywords.push(decodeHTMLEntities(match[1]));",
  mesh:
    "const meshMatches = xml.matchAll( /<DescriptorName[^>]*>([^<]+)<\\/DescriptorName>/g ); " +
    "const meshTerms: string[] = []; for (const match of meshMatches) meshTerms.push(match[1]);",
  substances:
    "const substanceMatches = xml.matchAll( /<NameOfSubstance[^>]*>([^<]+)<\\/NameOfSubstance>/g ); " +
    "const substances: string[] = []; for (const match of substanceMatches) substances.push(match[1]);",
  journal: "const journal = xml.match(/<Title>([^<]+)<\\/Title>/)?.[1];",
  year: "const year = xml.match( /<PubDate>[\\s\\S]*?<Year>(\\d{4})<\\/Year>/ )?.[1];",
  pubmedSource: 'journal_url: canonicalDoiUrl(doi), source: "pubmed", };',
  crossrefKeywords: "keywords: [], // Crossref lacks structured keywords; rely on pool scanning",
  crossrefSource: 'journal_url: canonicalDoiUrl(doi), source: "crossref", };',
} as const;

/** The keyword values `index.ts` returns for an EFetch document. */
export function edgeKeywords(xml: string): string[] {
  const keywords: string[] = [];
  for (const match of xml.matchAll(/<Keyword[^>]*>([^<]+)<\/Keyword>/g)) keywords.push(decodeHTMLEntities(match[1]));
  return keywords;
}

export interface PubMedRecordParts {
  pmid?: string;
  /** `ArticleTitle` content, XML-escaped by the caller. */
  title?: string;
  abstract?: string;
  /** `<Keyword>` contents, XML-escaped by the caller. */
  keywords?: string[];
  /** `<Author>` element bodies, XML-escaped by the caller. */
  authors?: string[];
  mesh?: string[];
  substances?: string[];
  /** The article's own DOI as written in its `ArticleId`. */
  doi?: string;
}

/** One PubMed EFetch document holding a single article. */
export function pubmedXml(parts: PubMedRecordParts = {}): string {
  const authorList = parts.authors?.length
    ? `<AuthorList CompleteYN="Y">${parts.authors.map((body) => `<Author ValidYN="Y">${body}</Author>`).join("")}</AuthorList>`
    : undefined;
  const citationExtras = [
    parts.substances?.length
      ? `<ChemicalList>${parts.substances.map((s) => `<Chemical><RegistryNumber>0</RegistryNumber><NameOfSubstance UI="D0">${s}</NameOfSubstance></Chemical>`).join("")}</ChemicalList>`
      : "",
    parts.mesh?.length
      ? `<MeshHeadingList>${parts.mesh.map((m) => `<MeshHeading><DescriptorName UI="D0" MajorTopicYN="N">${m}</DescriptorName></MeshHeading>`).join("")}</MeshHeadingList>`
      : "",
    parts.keywords?.length
      ? `<KeywordList Owner="NOTNLM">${parts.keywords.map((k) => `<Keyword MajorTopicYN="N">${k}</Keyword>`).join("")}</KeywordList>`
      : "",
  ].join("");
  return efetchDocument(
    pubmedArticle({
      pmid: parts.pmid,
      title: parts.title,
      abstract: parts.abstract,
      articleExtras: authorList,
      citationExtras: citationExtras || undefined,
      ownIds: parts.doi ? [articleId("doi", parts.doi)] : undefined,
    }),
  );
}

/** What `fetchFromPubMed` in `index.ts` returns for one EFetch document. */
export function edgePubMedRecord(xml: string, pmid: string): PaperMetadata {
  const title = pubmedArticleTitle(xml);
  const { authors, author_provenance } = extractPubMedAuthors(xml);
  const year = xml.match(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/)?.[1];
  const journal = xml.match(/<Title>([^<]+)<\/Title>/)?.[1];
  const doi = extractPubMedArticleDoi(xml);
  const meshTerms = [...xml.matchAll(/<DescriptorName[^>]*>([^<]+)<\/DescriptorName>/g)].map((m) => m[1]);
  const substances = [...xml.matchAll(/<NameOfSubstance[^>]*>([^<]+)<\/NameOfSubstance>/g)].map((m) => m[1]);
  const publicationTypes = extractPublicationTypes(xml);
  if (!title) throw new Error("fixture has no title");
  return {
    identifier: pmid,
    title,
    authors,
    author_provenance,
    year: year ? parseInt(year) : null,
    journal,
    pmid,
    doi,
    abstract: pubmedAbstract(xml),
    keywords: edgeKeywords(xml),
    mesh_terms: meshTerms,
    substances,
    study_type: joinPublicationTypes(publicationTypes),
    publication_types: publicationTypes,
    pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    journal_url: canonicalDoiUrl(doi),
    source: "pubmed",
  };
}

/** A PubMed result for the given parts. */
export function pubmedRecord(parts: PubMedRecordParts & { pmid: string }): PaperMetadata {
  return edgePubMedRecord(pubmedXml(parts), parts.pmid);
}

/** What `mapCrossrefToSchema` in `index.ts` returns for one Crossref work. */
export function edgeCrossrefRecord(work: Record<string, unknown>, identifier: string): PaperMetadata {
  const title = (work.title as string[])?.[0] || null;
  if (!title) throw new Error("fixture has no title");
  const { authors, author_provenance } = extractCrossrefAuthors(work);
  const parts = (work.published as { "date-parts"?: number[][] } | undefined)?.["date-parts"];
  const doi = (work.DOI as string) || null;
  const type = (work.type as string) || null;
  return {
    identifier,
    title,
    authors,
    author_provenance,
    year: parts?.[0]?.[0] ?? null,
    journal: (work["container-title"] as string[])?.[0] || null,
    pmid: null,
    doi,
    abstract: crossrefAbstract((work.abstract as string) || ""),
    keywords: [],
    mesh_terms: [],
    substances: [],
    study_type: type ? type.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : null,
    pubmed_url: null,
    journal_url: canonicalDoiUrl(doi),
    source: "crossref",
  };
}

/** A Crossref work with personal contributors. */
export function crossrefWork(fields: {
  doi: string;
  title: string;
  abstract?: string;
  authors?: { given: string; family: string; affiliation?: string }[];
}): Record<string, unknown> {
  return {
    DOI: fields.doi,
    title: [fields.title],
    "container-title": ["Journal of Crossref Fixtures"],
    type: "journal-article",
    published: { "date-parts": [[2024, 1, 2]] },
    ...(fields.abstract ? { abstract: fields.abstract } : {}),
    author: (fields.authors ?? []).map((a) => ({
      given: a.given,
      family: a.family,
      sequence: "first",
      affiliation: a.affiliation ? [{ name: a.affiliation }] : [],
    })),
  };
}

/**
 * A DOI request through the committed `createFetchByDoi`, with the providers
 * injected: PubMed answers with `pubmed` and Crossref with `crossref`.
 *
 * `pubmedFoundBy` says which PubMed searches find the PMID. `"enrichment"`
 * models the case that yields a Crossref result carrying PubMed's keywords: the
 * search for the requested DOI misses, Crossref answers, and the search for
 * Crossref's DOI finds the record.
 */
export async function lookUpDoi(
  doi: string,
  providers: {
    pubmed?: PaperMetadata | null;
    crossref?: PaperMetadata | null;
    pubmedFoundBy?: "every-search" | "enrichment";
  },
): Promise<PaperMetadata | null> {
  let searches = 0;
  const fetchByDoi = createFetchByDoi<PaperMetadata>({
    searchPubMedByDoi: async () => {
      searches += 1;
      if (providers.pubmedFoundBy === "enrichment" && searches === 1) return null;
      return providers.pubmed?.pmid ?? null;
    },
    fetchFromPubMed: async () => (providers.pubmed ? structuredClone(providers.pubmed) : null),
    fetchFromCrossrefByDoi: async () => (providers.crossref ? structuredClone(providers.crossref) : null),
    logger: { log: () => undefined, warn: () => undefined },
  });
  return fetchByDoi(doi);
}
