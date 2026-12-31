/**
 * Structured library search — what `public.search_library_structured` answers
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B). Pure and dependency-free.
 *
 * Every count is exact for the scope that was searched, whatever page was asked
 * for. A refusal (an unauthorized caller, a malformed request) is a database
 * error and never one of these answers.
 */
import {
  CONCEPT_ROLES,
  deepFreeze,
  isRef,
  isUuid,
  LIBRARY_SEARCH_LIMITS,
  LIBRARY_SEARCH_VERSION,
  LOCAL_LIMIT_KINDS,
  OPEN_LIMIT_KINDS,
  type AgeRule,
  type LocalLimitKind,
  type OpenLimitKind,
  type SelectionLimit,
} from "./contract.ts";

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
export const DESIGN_EVIDENCE = Object.freeze(["recorded_match", "recorded_other", "unconfirmed", "not_recorded"] as const);
export type DesignEvidence = (typeof DESIGN_EVIDENCE)[number];

/** Which MeSH age headings the paper has. The last two say nothing about the participants. */
export const AGE_INDEXING = Object.freeze(["child_only", "child_and_adult", "adult_only", "no_age_heading", "no_headings"] as const);
export type AgeIndexing = (typeof AGE_INDEXING)[number];

/** The classes whose papers each age rule finds. */
export const AGE_RULE_FINDS = deepFreeze({
  exclude_child_only: ["child_and_adult", "adult_only", "no_age_heading", "no_headings"],
  exclude_any_child: ["adult_only", "no_age_heading", "no_headings"],
  require_adult: ["child_and_adult", "adult_only"],
  require_adult_only: ["adult_only"],
  require_child: ["child_only", "child_and_adult"],
} satisfies Record<AgeRule, AgeIndexing[]>);
/** The same for the design limit, without and with unconfirmed papers. */
export const DESIGN_LIMIT_FINDS = deepFreeze([["recorded_match"], ["recorded_match", "unconfirmed"]] satisfies DesignEvidence[][]);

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
  /** Null unless the search limits the study design. Then a paper found is a `recorded_match` or, where the limit admits it, `unconfirmed`. */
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
  /** Of the papers found (`of`), how many lack each of these. `study_design`: no recorded type says anything about the design. */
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

/** Terms with nothing to search for, such as "of the", or with a number that cannot be compared. Nothing was searched. */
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

// ── Reading an answer ──────────────────────────────────────────────────────

type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
/** A number of papers or of values: whole, not negative, and exact in JavaScript. */
const count: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const text = (most: number): Check => (value) => typeof value === "string" && value.length <= most * 2 && Array.from(value).length <= most;
const orNull = (check: Check): Check => (value) => value === null || check(value);
const oneOf = (allowed: readonly unknown[]): Check => (value) => allowed.includes(value);
/** A list within bounds. With `key`, no two entries may share one. */
const list = (check: Check, least: number, most: number, key?: (entry: never) => unknown): Check => (value) =>
  Array.isArray(value) && value.length >= least && value.length <= most && Array.from(value).every(check) && (!key || new Set((value as never[]).map(key)).size === value.length);
/** An object with every field of `T`, each as it should be. A further field is no fault, so the function may add one without a new version. */
const shape = <T>(fields: { readonly [K in keyof T]-?: Check }): Check => (value) => isObject(value) && Object.entries<Check>(fields).every(([name, check]) => check(value[name]));
/** An object with none but these keys, each of them in order. */
const record = (key: Check, check: Check, least = 0): Check => (value) => isObject(value) && Object.keys(value).length >= least && Object.entries(value).every(([name, entry]) => key(name) && check(entry));

const itself = (entry: unknown) => entry;
const L = LIBRARY_SEARCH_LIMITS;
/** Ids as the database writes them. In capitals they could not be sent back to it. */
const paperId: Check = (value) => isUuid(value) && value === value.toLowerCase();
const conceptRef: Check = (value) => isRef(value, "c");
const termRefs = (most: number) => list((value) => isRef(value, "a"), 1, most, itself);
const orderedIds = shape<NonNullable<FoundPapers["ordered_ids"]>>({ ids: list(paperId, 0, L.maxOrderedIds, itself), omitted: count });

const FACET_VALUES = 10;
const facet = (value: Check, key: (entry: never) => unknown) => shape<Facet<unknown>>({ values: list(value, 0, FACET_VALUES, key), omitted: count });
const taxonomy = facet(shape<{ id: string; name: string; papers: number }>({ id: paperId, name: text(200), papers: count }), ({ id }: { id: string }) => id);

const card = shape<PaperCard>({
  id: paperId,
  title: text(500),
  year: orNull(Number.isSafeInteger),
  journal: orNull(text(200)),
  authors: shape<PaperCard["authors"]>({ names: list(text(120), 0, 3), total: count }),
  assigned_study_type: orNull(text(120)),
  recorded_types: list(text(300), 0, 20),
  study_design: orNull(oneOf(DESIGN_EVIDENCE)),
  indexed_age: orNull(oneOf(AGE_INDEXING)),
  matches: record(conceptRef, record(oneOf(["title", "abstract", "keywords", "mesh_terms", "substances"] satisfies (keyof ConceptMatches)[]), termRefs(3), 1)),
});

const LIMIT_KINDS: readonly unknown[] = [...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS.filter((kind) => kind !== "selection")];
const counts = { alone: count, without: count, unrecorded: count };
const constraint: Check = (value) =>
  isObject(value) && value.kind === "concept"
    ? shape<ConstraintCounts>({ kind: itself as Check, ref: conceptRef, role: oneOf(CONCEPT_ROLES), ...counts })(value)
    : shape<ConstraintCounts>({ kind: oneOf(LIMIT_KINDS), ref: (ref) => ref === undefined, role: (role) => role === undefined, ...counts })(value);

const foundPapers = shape<Omit<FoundPapers, "version" | "status">>({
  scope: shape<FoundPapers["scope"]>({ kind: oneOf(["library", "selection"]), papers: count }),
  total: count,
  constraints: list(constraint, 0, L.maxConcepts + L.maxLimits, ({ kind, ref }: ConstraintCounts) => ref ?? kind),
  study_design: orNull(shape<NonNullable<FoundPapers["study_design"]>>({ of: count, recorded_match: count, recorded_other: count, unconfirmed: count, not_recorded: count })),
  indexed_age: orNull(shape<NonNullable<FoundPapers["indexed_age"]>>({ of: count, child_only: count, child_and_adult: count, adult_only: count, no_age_heading: count, no_headings: count })),
  missing: shape<FoundPapers["missing"]>({ of: count, year: count, abstract: count, headings: count, study_design: count }),
  page: shape<FoundPapers["page"]>({ limit: count, offset: count, returned: count }),
  papers: list(card, 0, L.maxPageSize, ({ id }: PaperCard) => id),
  ordered_ids: orNull(orderedIds),
  facets: orNull(shape<NonNullable<FoundPapers["facets"]>>({
    projects: taxonomy,
    tags: taxonomy,
    keywords: facet(shape<{ value: string; papers: number }>({ value: text(L.maxListValueLength), papers: count }), ({ value }: { value: string }) => value),
  })),
});

/**
 * Whether the parts of a well-formed answer fit each other. The totals are what a
 * user is told, so the page, the ids, the classes and the counts may not contradict
 * them. It is no proof that an answer is right: a count of papers without a year,
 * say, is only held against the total.
 */
function agrees({ scope, total, constraints, study_design, indexed_age, missing, page, papers, ordered_ids, facets }: FoundPapers): boolean {
  const sum = (numbers: readonly number[]) => numbers.reduce((all, n) => all + n, 0);
  const limit = (kind: ConstraintCounts["kind"]) => constraints.find((part) => part.kind === kind);
  /**
   * A split is there if and only if the search has that limit. It covers what would be found without the limit, each
   * paper once. The papers found are those of the classes that the limit lets through. The answer does not say how it
   * was set, so `ways` lists them for each way. The page shows (`shown`) no other class, and none more often than counted.
   * The papers whose record leaves it `open` are the limit's `unrecorded` ones.
   */
  const splits = <Class extends string>(
    kind: OpenLimitKind,
    counted: Readonly<Record<Class | "of", number>> | null,
    classes: readonly Class[],
    open: readonly Class[],
    ways: readonly (readonly Class[])[],
    shown: readonly (Class | null)[],
  ) => {
    if (counted === null) return limit(kind) === undefined && shown.every((name) => name === null);
    const papersIn = (names: readonly Class[]) => sum(names.map((name) => counted[name]));
    return (
      limit(kind)?.without === counted.of &&
      papersIn(classes) === counted.of &&
      papersIn(open) === limit(kind)?.unrecorded &&
      classes.every((name) => shown.filter((other) => other === name).length <= counted[name]) &&
      ways.some((names) => papersIn(names) === total && shown.every((name) => name !== null && names.includes(name)))
    );
  };
  const required = constraints.flatMap(({ ref, role }) => (role === "require" ? [ref] : []));
  // A paper that is not found fails one part `only`, or `several`. Of the latter, `also` fail this part too.
  const parts = constraints.map(({ alone, without }) => ({ only: without - total, also: scope.papers - alone - (without - total) }));
  const several = scope.papers - total - sum(parts.map(({ only }) => only));
  return (
    // There is a library with these counts if and only if each of the `several` can fail two parts or more. Without any part, every paper is found.
    several >= 0 &&
    parts.every(({ only, also }) => only >= 0 && also >= 0 && also <= several) &&
    sum(parts.map(({ also }) => also)) >= 2 * several &&
    constraints.every(({ without, unrecorded }) => unrecorded <= without) &&
    (scope.kind === "library" || scope.papers <= L.maxSelectedPapers) &&
    splits("study_design", study_design, DESIGN_EVIDENCE, ["unconfirmed", "not_recorded"], DESIGN_LIMIT_FINDS, papers.map((paper) => paper.study_design)) &&
    splits("indexed_age", indexed_age, AGE_INDEXING, ["no_age_heading", "no_headings"], Object.values(AGE_RULE_FINDS), papers.map((paper) => paper.indexed_age)) &&
    missing.of === total &&
    Math.max(missing.year, missing.abstract, missing.headings, missing.study_design) <= total &&
    page.limit >= 1 && page.limit <= L.maxPageSize && page.offset <= L.maxPageOffset &&
    page.returned === papers.length &&
    page.returned === Math.min(page.limit, Math.max(total - page.offset, 0)) &&
    papers.every(
      ({ id, authors, matches }, index) =>
        authors.names.length === Math.min(authors.total, 3) &&
        Object.keys(matches).every((ref) => required.includes(ref)) &&
        // The page and the list have one order.
        (ordered_ids === null || ordered_ids.ids.indexOf(id) === (page.offset + index < ordered_ids.ids.length ? page.offset + index : -1)),
    ) &&
    (ordered_ids === null || ordered_ids.ids.length + ordered_ids.omitted === total) &&
    (facets === null ||
      [facets.projects, facets.tags, facets.keywords].every(({ values, omitted }: Facet<{ readonly papers: number }>) => values.every(({ papers: n }) => n >= 1 && n <= total) && (omitted === 0 || values.length === FACET_VALUES)))
  );
}

const unavailableIds = (most: number): Check => (value) => value === undefined || list(paperId, 1, most, itself)(value);
const READERS: Readonly<Record<LibrarySearchAnswer["status"], Check>> = {
  ok: (value) => foundPapers(value) && agrees(value as FoundPapers),
  unsearchable_terms: shape<Pick<UnsearchableTerms, "terms">>({ terms: termRefs(L.maxAlternativesTotal) }),
  unavailable_reference: shape<Pick<UnavailableReference, "unavailable">>({
    unavailable: (value) =>
      record(oneOf(["projects", "tags", "papers"]), () => true, 1)(value) &&
      // Included and excluded values are looked up together.
      shape<UnavailableReference["unavailable"]>({ projects: unavailableIds(2 * L.maxListValues), tags: unavailableIds(2 * L.maxListValues), papers: unavailableIds(L.maxSelectedPapers) })(value),
  }),
};

/**
 * Accept a whole and consistent answer of the version this code was written for,
 * and nothing else. Null says only that it is none: the answer may hold private
 * text, so no part of it is named.
 */
export function readSearchAnswer(value: unknown): LibrarySearchAnswer | null {
  if (!isObject(value) || value.version !== LIBRARY_SEARCH_VERSION) return null;
  const { status } = value;
  if (status !== "ok" && status !== "unsearchable_terms" && status !== "unavailable_reference") return null;
  if (!READERS[status](value)) return null;
  try {
    return deepFreeze(value as unknown as LibrarySearchAnswer);
  } catch {
    return null; // A field that is not known is nested too deeply to walk through. No answer of the function is.
  }
}

/**
 * The papers found, as a selection to search within. Null when there is no such
 * list: nothing was searched, the ids were not asked for, or they are no ids. A
 * list is complete only when nothing was left out and it has as many entries as
 * papers were found. `setLocalLimit` refuses any other: adding a constraint to the
 * search itself covers every match and needs no list. No papers found is a complete
 * list of none.
 */
export function selectionFrom(answer: LibrarySearchAnswer | null): SelectionLimit | null {
  if (answer?.status !== "ok" || !orderedIds(answer.ordered_ids)) return null;
  const { ids, omitted } = answer.ordered_ids as NonNullable<FoundPapers["ordered_ids"]>;
  return deepFreeze({ kind: "selection", paper_ids: ids, complete: omitted === 0 && ids.length === answer.total && ids.length <= L.maxSelectedPapers });
}
