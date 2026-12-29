/**
 * Structured library search — what `public.search_library_structured` answers
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B). Pure and dependency-free.
 *
 * Every count is exact for the scope that was searched, whatever page was asked
 * for. A refusal (an unauthorized caller, a malformed request) is a database
 * error and never one of these answers.
 */
import { deepFreeze, LIBRARY_SEARCH_LIMITS, LIBRARY_SEARCH_VERSION, type LocalLimitKind, type OpenLimitKind, type SelectionLimit } from "./contract.ts";

/** Which places of a paper hold a concept, and through which of its terms (at most three each). */
export type ConceptMatches = Readonly<Partial<Record<"title" | "abstract" | "keywords" | "mesh_terms" | "substances", readonly string[]>>>;

/**
 * What the record says about the designs asked for.
 *
 *  * `recorded_match` — PubMed's publication types state one of them.
 *  * `recorded_other` — they state something else, which rules out every one.
 *  * `unconfirmed` — they leave at least one open, and the title, the abstract,
 *    the type PaperLume assigned or the type text an import left mentions that
 *    one. A mention is not a confirmation.
 *  * `not_recorded` — they leave at least one open, and nothing mentions it.
 *
 * "Clinical Trial, Phase III" leaves open whether a trial was randomized.
 */
export type DesignEvidence = "recorded_match" | "recorded_other" | "unconfirmed" | "not_recorded";

/** Which MeSH age headings the paper has. The last two say nothing about the participants. */
export type AgeIndexing = "child_only" | "child_and_adult" | "adult_only" | "no_age_heading" | "no_headings";

/**
 * One paper, with what a list needs. Long values are cut without a sign: a title
 * at 500 characters, a journal at 200, an author or the assigned type at 120, a
 * recorded type at 300.
 */
export interface PaperCard {
  readonly id: string;
  readonly title: string;
  readonly year: number | null;
  readonly journal: string | null;
  readonly authors: { readonly names: readonly string[]; readonly total: number };
  /** The type PaperLume assigned, by its own rules. */
  readonly assigned_study_type: string | null;
  /** The publication types PubMed stated, at most twenty. Older imports stored them as one joined text. */
  readonly recorded_types: readonly string[];
  /** Null unless the search limits the study design. */
  readonly study_design: DesignEvidence | null;
  /** Null unless the search limits the indexed age. */
  readonly indexed_age: AgeIndexing | null;
  readonly matches: Readonly<Record<string, ConceptMatches>>;
}

/** One part of the search, and what it does to the result. */
export interface ConstraintCounts {
  readonly kind: "concept" | OpenLimitKind | Exclude<LocalLimitKind, "selection">;
  /** Present for a concept. */
  readonly ref?: string;
  readonly role?: "require" | "exclude";
  /** Papers in scope that satisfy this part, whatever the others say. */
  readonly alone: number;
  /** Papers that would be found without this part. */
  readonly without: number;
  /** Of those, the papers whose record lacks what this part reads: the abstract, the year, the headings… Always 0 for notes, Projects and Tags. */
  readonly unrecorded: number;
}

export interface Facet<Value> {
  readonly values: readonly Value[];
  /** Further values that are not listed. */
  readonly omitted: number;
}

export interface FoundPapers {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly status: "ok";
  readonly scope: { readonly kind: "library" | "selection"; readonly papers: number };
  readonly total: number;
  readonly constraints: readonly ConstraintCounts[];
  /** The papers that satisfy everything but the design limit (`of`), split without overlap. */
  readonly study_design: (Readonly<Record<DesignEvidence, number>> & { readonly of: number }) | null;
  /** The same for the age limit. */
  readonly indexed_age: (Readonly<Record<AgeIndexing, number>> & { readonly of: number }) | null;
  /** Of the papers found (`of`), how many lack each of these. `study_design`: no recorded type names one. */
  readonly missing: { readonly of: number; readonly year: number; readonly abstract: number; readonly headings: number; readonly study_design: number };
  readonly page: { readonly limit: number; readonly offset: number; readonly returned: number };
  readonly papers: readonly PaperCard[];
  readonly ordered_ids: { readonly ids: readonly string[]; readonly omitted: number } | null;
  readonly facets: {
    readonly projects: Facet<{ readonly id: string; readonly name: string; readonly papers: number }>;
    readonly tags: Facet<{ readonly id: string; readonly name: string; readonly papers: number }>;
    readonly keywords: Facet<{ readonly value: string; readonly papers: number }>;
  } | null;
}

/** Terms with nothing to search for, such as "of the". Nothing was searched. */
export interface UnsearchableTerms {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly status: "unsearchable_terms";
  readonly terms: readonly string[];
}

/** Ids that name nothing in the caller's library, for whatever reason. Nothing was searched. */
export interface UnavailableReference {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly status: "unavailable_reference";
  readonly unavailable: { readonly projects?: readonly string[]; readonly tags?: readonly string[]; readonly papers?: readonly string[] };
}

export type LibrarySearchAnswer = FoundPapers | UnsearchableTerms | UnavailableReference;

const STATUSES: readonly unknown[] = ["ok", "unsearchable_terms", "unavailable_reference"] satisfies LibrarySearchAnswer["status"][];

/** Accept an answer of the version this code was written for, and nothing else. */
export function readSearchAnswer(value: unknown): LibrarySearchAnswer | null {
  if (typeof value !== "object" || value === null) return null;
  const { version, status } = value as { version?: unknown; status?: unknown };
  return version === LIBRARY_SEARCH_VERSION && STATUSES.includes(status) ? deepFreeze(value as LibrarySearchAnswer) : null;
}

/**
 * The papers found, as a selection to search within. Null when the ids were not
 * asked for. A list that leaves papers out is marked incomplete, and
 * `setLocalLimit` refuses it: adding a constraint to the search itself covers
 * every match and needs no list.
 */
export function selectionFrom(answer: FoundPapers): SelectionLimit | null {
  if (answer.ordered_ids === null) return null;
  const { ids, omitted } = answer.ordered_ids;
  return deepFreeze({ kind: "selection", paper_ids: ids, complete: omitted === 0 && ids.length === answer.total && ids.length <= LIBRARY_SEARCH_LIMITS.maxSelectedPapers });
}
