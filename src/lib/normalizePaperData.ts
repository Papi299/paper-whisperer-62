/**
 * Centralized Paper Data Normalization Pipeline
 * 
 * Single source of truth for processing paper data before DB writes.
 * Both API fetches and manual entries MUST pass through this pipeline.
 */

import type { AuthorProvenance } from "./authorProvenance";
import {
  interpretAcquiredAuthors,
  interpretAcquiredKeywords,
  type AcquisitionContext,
} from "./acquisitionRepresentation";
import { decodeHTMLEntities } from "./decodeHTMLEntities";
import { evaluateStudyType, StudyTypePoolEntry } from "./evaluateStudyType";
import { escapeRegExp, NEGATION_TRIGGERS, normalizeText, extractContextualKeywords } from "./textUtils";

// ── Evidence Pyramid: Winner Takes All study type detection ──
// Delegated to the standalone evaluateStudyType utility.

type PoolStudyTypeEntry = StudyTypePoolEntry;

// ── Keyword normalization via synonym lookup ──

function normalizeKeywords(
  keywords: string[],
  synonymLookup: Record<string, string>
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const kw of keywords) {
    const canonical = synonymLookup[kw.toLowerCase()] || kw;
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(canonical);
    }
  }

  return result;
}

// ── Filter manually entered keywords against abstract negation rules ──

function filterKeywordsByAbstractContext(
  keywords: string[],
  abstract: string | null,
  poolKeywords: string[]
): string[] {
  if (!abstract || poolKeywords.length === 0) return keywords;

  const allPoolMatches = new Set(
    extractContextualKeywords(abstract, poolKeywords).map(k => k.toLowerCase())
  );

  return keywords.filter(kw => {
    const isInPool = poolKeywords.some(pk => pk.toLowerCase() === kw.toLowerCase());
    if (!isInPool) return true;
    return allPoolMatches.has(kw.toLowerCase());
  });
}

// ── Synonym-based keyword extraction with negation awareness ──

function extractSynonymKeywords(
  title: string,
  abstract: string | null,
  synonymGroups: SynonymGroupEntry[]
): string[] {
  const textToSearch = normalizeText([title, abstract || ""].join(" "));
  const matched = new Set<string>();

  for (const group of synonymGroups) {
    for (const syn of group.synonyms) {
      const pattern = new RegExp(`\\b${escapeRegExp(syn.toLowerCase())}\\b`, "gi");
      let match: RegExpExecArray | null;

      while ((match = pattern.exec(textToSearch)) !== null) {
        const precedingText = textToSearch.slice(0, match.index).trimEnd();
        const precedingWords = precedingText.split(/\s+/).slice(-4).join(" ");

        const isNegated = NEGATION_TRIGGERS.some(trigger => {
          const triggerPattern = new RegExp(`\\b${escapeRegExp(trigger)}\\b`, "i");
          return triggerPattern.test(precedingWords);
        });

        if (!isNegated) {
          matched.add(group.canonical_term);
          break;
        }
      }

      if (matched.has(group.canonical_term)) break; // already matched this group
    }
  }

  return Array.from(matched);
}

// ── Deduplicate keywords (case-insensitive) ──

export function deduplicateKeywords(keywords: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const kw of keywords) {
    const key = kw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(kw);
    }
  }
  return result;
}

// ── Main Pipeline ──

export interface SynonymGroupEntry {
  canonical_term: string;
  synonyms: string[];
}

export interface NormalizationConfig {
  synonymLookup: Record<string, string>;
  poolStudyTypes: PoolStudyTypeEntry[];
  poolKeywords: string[];
  synonymGroups: SynonymGroupEntry[];
}

export interface RawPaperData {
  title: string;
  authors: string[];
  year: number | null;
  journal: string | null;
  pmid: string | null;
  doi: string | null;
  abstract: string | null;
  keywords: string[];
  mesh_terms?: string[];
  substances?: string[];
  study_type: string | null;
  /**
   * Publication types with their original boundaries intact, for sources that
   * supply them as discrete values (a native NBIB file's repeated `PT` fields,
   * the PubMed API's discrete `<PublicationType>` elements). Preferred over
   * splitting `study_type`, because an official PubMed publication type may
   * contain a comma ("Clinical Trial, Phase II").
   *
   * Source provenance, not a normalization result: deliberately absent from
   * `NormalizedPaperData`, because normalization derives the winning
   * `study_type` from it rather than transforming it. Import payloads persist
   * it into `papers.raw_publication_types` straight from the source object, so
   * a later study-type pool re-evaluation still has the boundaries. Sources
   * without it keep their existing `study_type`-only behavior.
   */
  publication_types?: string[];
  /**
   * Structured authorship provenance from the source, aligned one-to-one with
   * `authors`. Absent for a source that stated none.
   *
   * Unlike `publication_types`, this one DOES continue into
   * `NormalizedPaperData`: normalization does not derive anything from it, it
   * simply must not lose it, and every insert path builds its payload from the
   * normalized object. Carrying it through is what keeps the worker path and
   * the direct path from disagreeing.
   */
  author_provenance?: AuthorProvenance[] | null;
  /**
   * Which importer produced this record, stamped by that importer: the only
   * evidence `./acquisitionRepresentation.ts` accepts that a value is already
   * provider-decoded. Absent means none, so every value is decoded once.
   *
   * Plain data, so it crosses the normalization Worker's structured clone.
   * Never persisted, and never part of `NormalizedPaperData`.
   */
  acquisition?: AcquisitionContext;
  pubmed_url: string | null;
  journal_url: string | null;
  drive_url: string | null;
}

export interface NormalizedPaperData {
  title: string;
  authors: string[];
  /**
   * Source provenance, passed through untouched and still index-aligned with
   * `authors`. Normalization only HTML-decodes author strings — it never
   * reorders, adds or drops one — so the alignment established by the parser
   * survives unchanged.
   */
  author_provenance?: AuthorProvenance[] | null;
  year: number | null;
  journal: string | null;
  pmid: string | null;
  doi: string | null;
  abstract: string | null;
  keywords: string[];
  /**
   * The canonical pre-enrichment keywords: exactly the array enrichment
   * received, each element as semantic text, in source order, with its
   * boundaries, spelling and repeats (`interpretAcquiredKeywords`). Every
   * importer persists it as `papers.raw_keywords`, so a later
   * `reevaluateKeywords` starts from the input the import used. Not the
   * acquired values, and not the enriched `keywords`.
   */
  raw_keywords: string[];
  mesh_terms: string[];
  substances: string[];
  study_type: string | null;
  pubmed_url: string | null;
  journal_url: string | null;
  drive_url: string | null;
}

/**
 * Compute the fully enriched keyword set from raw keywords + text + config.
 * Used by both import-time normalization and keyword reevaluation.
 *
 * Steps:
 * 1. Normalize raw keywords through synonym lookup
 * 2. Filter out pool keywords that are negated in the abstract
 * 3. Extract synonym-group canonical terms from title+abstract
 * 4. Extract pool keywords from title+abstract (negation-aware)
 * 5. Merge + deduplicate
 */
export function computeEnrichedKeywords(
  rawKeywords: string[],
  title: string,
  abstract: string | null,
  config: NormalizationConfig,
): string[] {
  // Step 1: Normalize raw keywords through synonym lookup
  const normalized = normalizeKeywords(rawKeywords, config.synonymLookup);
  // Step 2: Remove pool keywords that are negated in the abstract
  const filtered = filterKeywordsByAbstractContext(normalized, abstract, config.poolKeywords);
  // Step 3: Synonym-group extraction from title+abstract
  const synonymExtracted = extractSynonymKeywords(title, abstract, config.synonymGroups);
  // Step 4: Pool-keyword extraction from title+abstract (negation-aware)
  const text = [title, abstract || ""].join(" ");
  const poolExtracted = extractContextualKeywords(text, config.poolKeywords);
  const poolNormalized = poolExtracted.map(kw => config.synonymLookup[kw.toLowerCase()] || kw);
  // Merge + deduplicate
  return deduplicateKeywords([...filtered, ...synonymExtracted, ...poolNormalized]);
}

/**
 * Central normalization pipeline. Both API and manual entry paths
 * MUST call this before writing to the database.
 */
export function normalizePaperData(
  raw: RawPaperData,
  config: NormalizationConfig
): NormalizedPaperData {
  // Decode HTML entities in all human-readable text fields, once. Keywords and
  // collective names the Edge Function already decoded are kept as received
  // (`./acquisitionRepresentation.ts`); everything else is decoded here.
  const decodedTitleRaw = decodeHTMLEntities(raw.title) || raw.title;
  const decodedTitle = decodedTitleRaw.replace(/\.\s*$/, '').trim();
  const decodedAbstract = decodeHTMLEntities(raw.abstract) || null;
  const decodedKeywords = interpretAcquiredKeywords(raw);
  const decodedAuthors = interpretAcquiredAuthors(raw);
  const decodedJournal = raw.journal ? (decodeHTMLEntities(raw.journal) || raw.journal) : null;
  const decodedMeshTerms = (raw.mesh_terms || []).map(m => decodeHTMLEntities(m) || m);
  const decodedSubstances = (raw.substances || []).map(s => decodeHTMLEntities(s) || s);
  const decodedStudyType = raw.study_type ? (decodeHTMLEntities(raw.study_type) || raw.study_type) : null;
  const decodedPublicationTypes = raw.publication_types?.map(t => decodeHTMLEntities(t) || t);

  // Compute enriched keywords from raw keywords + title + abstract + config
  const enrichedKeywords = computeEnrichedKeywords(decodedKeywords, decodedTitle, decodedAbstract, config);

  // Winner Takes All study type (hierarchy_rank ASC, then length DESC)
  const winnerStudyType = evaluateStudyType(
    decodedTitle,
    decodedAbstract,
    decodedStudyType,
    config.poolStudyTypes,
    decodedPublicationTypes
  );

  return {
    title: decodedTitle,
    authors: decodedAuthors,
    // Structured provenance is passed through byte-for-byte. It is emphatically
    // NOT run through author canonicalization, entity decoding, initial
    // expansion, reordering or accent stripping: it records what the source
    // stated, and rewriting it would replace that record with Paperlume's
    // opinion of it. `decodedAuthors` is a per-element map, so index alignment
    // with the array below is preserved.
    author_provenance: raw.author_provenance,
    year: raw.year,
    journal: decodedJournal,
    pmid: raw.pmid,
    doi: raw.doi
      ? raw.doi.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)/i, "").trim().toLowerCase()
      : null,
    abstract: decodedAbstract,
    keywords: enrichedKeywords,
    raw_keywords: decodedKeywords,
    mesh_terms: decodedMeshTerms,
    substances: decodedSubstances,
    study_type: winnerStudyType || null,
    pubmed_url: raw.pubmed_url,
    journal_url: raw.journal_url,
    drive_url: raw.drive_url,
  };
}

/**
 * What an importer stores when it has no `NormalizationConfig`: the record as
 * acquired, as before, except its keywords.
 *
 * The keywords get the same representation step as `normalizePaperData` and
 * nothing more, so `raw_keywords` holds the same semantic array whether or not
 * a configuration existed, and `keywords` holds that array unenriched. Nothing
 * else changes from the importers' earlier fallback: no other field is decoded,
 * no title period or DOI prefix is removed, no study type is evaluated, and the
 * keywords are not de-duplicated.
 */
export function withoutEnrichment(raw: RawPaperData): NormalizedPaperData {
  const keywords = interpretAcquiredKeywords(raw);
  return {
    title: raw.title,
    authors: raw.authors,
    author_provenance: raw.author_provenance,
    year: raw.year,
    journal: raw.journal,
    pmid: raw.pmid,
    doi: raw.doi,
    abstract: raw.abstract,
    keywords,
    raw_keywords: [...keywords],
    mesh_terms: raw.mesh_terms || [],
    substances: raw.substances || [],
    study_type: raw.study_type,
    pubmed_url: raw.pubmed_url,
    journal_url: raw.journal_url,
    drive_url: raw.drive_url,
  };
}
