/**
 * The acquisition representation contract: which acquired text is decoded
 * once by `normalizePaperData`, and which the provider already decoded
 * (PAPERLUME-CODEQL-Q3-ACQUISITION-DECODE-ONCE-002A; Q3 findings F03, F04, F05).
 *
 * Text reaches normalization in one of four representations:
 *
 *  - **Provider-escaped character data.** What `fetch-paper-metadata` returns
 *    for the PubMed title, abstract, journal, MeSH terms, substances and
 *    publication types, for a PubMed personal name, and for the Crossref
 *    abstract. One decoding yields the text.
 *  - **Provider-decoded semantic text.** What the Edge Function already decoded
 *    once: every PubMed `<Keyword>` value (`index.ts`, `decodeHTMLEntities`) and
 *    every `<CollectiveName>` (`_shared/pubmedAuthors.ts`, `plainText`). A
 *    Crossref result carries no keywords of its own; when PubMed holds the same
 *    DOI, it carries PubMed's, already decoded (`doiLookup.ts`). Decoding this
 *    text again changes it: `A &lt; B`, the text of the XML `A &amp;lt; B`,
 *    became `A < B`.
 *  - **Format-parser output** (file imports) and **literal text** (manual
 *    entry). Decoded once, exactly as before: their policies are not changed
 *    here.
 *
 * Nothing here inspects the text. A string holding `&` or reference-like syntax
 * is no evidence either way, so the decision is made only from where the record
 * came from (`AcquisitionContext`, stamped by the importer) and, for an author
 * name, from the source's own structured provenance. When that evidence is
 * missing, malformed or contradictory, the value is decoded once, as before this
 * contract existed: the earlier double decoding is kept rather than risking an
 * escaped value that is never decoded.
 *
 * The context is plain data, so it survives the normalization Worker's
 * structured clone. It is never persisted: no column, RPC field or payload key
 * carries it.
 *
 * The canonical pre-enrichment keywords (`NormalizedPaperData.raw_keywords`)
 * are `interpretAcquiredKeywords`'s result: the semantic elements in source
 * order, with their boundaries, spelling and repeats, before any synonym,
 * negation, extraction or de-duplication step. Enrichment receives exactly that
 * array, and the importers persist exactly that array as `raw_keywords`, so a
 * later re-evaluation starts from the same input the import used.
 */

import { AUTHOR_PROVENANCE_SOURCES } from "./authorProvenance";
import { decodeHTMLEntities } from "./decodeHTMLEntities";

/**
 * Which importer produced a `RawPaperData` record. Each importer stamps its own
 * value, so a record cannot carry another path's declaration into it.
 *
 * `provider` is the Edge result's own `source` label, as received: data from
 * the network, checked here, never trusted to describe every field.
 */
export type AcquisitionContext =
  | { readonly adapter: "edge-metadata"; readonly provider: string | null }
  | { readonly adapter: "parsed-file" }
  | { readonly adapter: "manual" };

/** A parsed file's records: format-parser output. */
export const PARSED_FILE_ACQUISITION: AcquisitionContext = Object.freeze({ adapter: "parsed-file" });

/** A manually entered paper: literal text. */
export const MANUAL_ACQUISITION: AcquisitionContext = Object.freeze({ adapter: "manual" });

/** The context of one `fetch-paper-metadata` result, carrying its `source` label. */
export function edgeMetadataAcquisition(provider: unknown): AcquisitionContext {
  return { adapter: "edge-metadata", provider: typeof provider === "string" ? provider : null };
}

/** The decoding every value got before this contract: once, keeping the input if that yields nothing. */
function decodeOnce(value: string): string {
  return decodeHTMLEntities(value) || value;
}

/**
 * Whether a record's keywords are provider-decoded semantic text.
 *
 * True only for a `fetch-paper-metadata` result of one of the two shapes the
 * accepted Edge contract (v27) returns, `pubmed` and `crossref`. Both carry
 * PubMed's decoded keywords or none, so the label only identifies a known shape;
 * it is not what establishes the keywords' representation. A missing or unknown
 * label keeps the earlier decoding.
 */
export function keywordsAreProviderDecoded(context: AcquisitionContext | undefined): boolean {
  return (
    context?.adapter === "edge-metadata" &&
    (context.provider === "pubmed" || context.provider === "crossref")
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The indexes of `authors` that hold a PubMed collective name the Edge already
 * decoded. Empty unless every condition below holds:
 *
 *  1. the record is a `fetch-paper-metadata` result labelled `pubmed`. A
 *     Crossref result's authors are Crossref's, even when PubMed supplied its
 *     keywords;
 *  2. `provenance` is an array exactly as long as `authors`. Equal length is
 *     necessary but proves nothing by itself, so:
 *  3. every entry is an object from `pubmed_api` whose `source_name` is the
 *     string stored at the same index, which is how the Edge extractor writes
 *     each pair (`authors[i]` and `source_name` are one value). One entry that
 *     fails makes the whole array unproven, and every name is decoded once.
 *
 * Within such an array, entry `i` is provider-decoded only when it is
 * `kind: "collective"` from `source_field: "CollectiveName"` and its
 * `collective_name` is `authors[i]`. `kind: "collective"` alone is not enough:
 * a native NBIB `CN` name is collective too, and it arrives undecoded. A
 * personal name (`Author`) still needs the client's decoding.
 */
export function providerDecodedAuthorIndexes(
  context: AcquisitionContext | undefined,
  authors: readonly string[],
  provenance: unknown,
): ReadonlySet<number> {
  const none: ReadonlySet<number> = new Set();
  if (context?.adapter !== "edge-metadata" || context.provider !== "pubmed") return none;
  if (!Array.isArray(provenance) || provenance.length === 0 || provenance.length !== authors.length) return none;

  const decoded = new Set<number>();
  for (let index = 0; index < authors.length; index += 1) {
    const entry: unknown = provenance[index];
    if (
      !isObject(entry) ||
      entry.source !== AUTHOR_PROVENANCE_SOURCES.pubmedApi ||
      typeof authors[index] !== "string" ||
      entry.source_name !== authors[index]
    ) {
      return none;
    }
    if (
      entry.kind === "collective" &&
      entry.source_field === "CollectiveName" &&
      entry.collective_name === authors[index]
    ) {
      decoded.add(index);
    }
  }
  return decoded;
}

/** The fields of a record this contract reads. */
export interface AcquiredText {
  keywords: readonly string[];
  authors: readonly string[];
  author_provenance?: unknown;
  acquisition?: AcquisitionContext;
}

/**
 * The canonical pre-enrichment keywords: each element as semantic text, in
 * source order, none dropped, merged, split or re-cased.
 */
export function interpretAcquiredKeywords(raw: Pick<AcquiredText, "keywords" | "acquisition">): string[] {
  return keywordsAreProviderDecoded(raw.acquisition) ? [...raw.keywords] : raw.keywords.map(decodeOnce);
}

/**
 * The compatibility author strings as semantic text, index for index. Only the
 * provider-decoded collective names are kept as received; every other name is
 * decoded once. Provenance itself is never read for text and never changed.
 */
export function interpretAcquiredAuthors(raw: AcquiredText): string[] {
  const providerDecoded = providerDecodedAuthorIndexes(raw.acquisition, raw.authors, raw.author_provenance);
  return raw.authors.map((name, index) => (providerDecoded.has(index) ? name : decodeOnce(name)));
}
