/**
 * Structured library search — the versioned contract
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001B).
 *
 * One definition for every side: a future Edge Function imports it as
 * `../_shared/librarySearch/contract.ts`, and the browser reaches the same file
 * through `src/lib/librarySearch`. It therefore has no imports at all — no Deno
 * API, no browser API, no package.
 *
 * ## Two shapes, never one
 *
 *  * {@link SearchEdit} is what a model, or a person typing, may propose:
 *    words, relations between words, and a few fixed vocabularies. It has no
 *    field that could hold a database id, a Project or Tag name, a stored
 *    keyword or any text taken from a paper.
 *  * {@link LibrarySearchRequest} is what the database executes. Only trusted
 *    application code builds one (`toSearchRequest` in `state.ts`), from a
 *    validated state plus values the user picked in PaperLume itself.
 *
 * Every value is data. Neither shape carries SQL, a column name, a query
 * operator or a pattern: the database builds its own patterns from letters and
 * digits only.
 *
 * ## Who enforces what
 *
 * `public.search_library_structured` validates every request again and is the
 * authority. The bounds below are repeated in that function on purpose;
 * `contract.sql.test.ts` fails when the two copies differ.
 */

export const LIBRARY_SEARCH_VERSION = 1 as const;

/**
 * Bounds on one search. Six concepts, twelve alternatives, six limits and 100
 * rows a page come from the 001A assessment. `maxAlternativesTotal`,
 * `maxCharactersTotal` and `maxDifferentCharacters` are added here: the work of a
 * search grows with the number of its terms, with their length and with the
 * variety of their characters, so these three are what actually bounds it
 * (docs/ask-paperlume-search.md).
 */
export const LIBRARY_SEARCH_LIMITS = Object.freeze({
  maxConcepts: 6,
  maxAlternatives: 12,
  maxAlternativesTotal: 40,
  /** Characters (code points) in one term, after trimming. */
  maxTermLength: 80,
  /** Runs of letters or digits in one term: "GLP-1RA" has three. */
  maxTermParts: 10,
  /** Characters in all terms and names of a search together. */
  maxCharactersTotal: 1_000,
  /** Different ones among them, as {@link countCharacters} tells them apart. */
  maxDifferentCharacters: 100,
  maxLimits: 6,
  /** Papers in an explicit selection. */
  maxSelectedPapers: 500,
  /** Entries in one Project, Tag, keyword or study-type list. */
  maxListValues: 100,
  /** Characters in one stored keyword or study type. */
  maxListValueLength: 300,
  maxNames: 6,
  maxPageSize: 100,
  maxPageOffset: 10_000,
  /** Ordered paper ids returned for a hand-over to the paper list. */
  maxOrderedIds: 500,
  minYear: 1000,
  maxYear: 2100,
  maxRequestBytes: 65_536,
  maxEditBytes: 16_384,
  maxOperations: 12,
  maxNotApplied: 6,
  maxQuestions: 3,
  /** Characters in the user's own words quoted by a question or a criterion. */
  maxWordsLength: 200,
});

// ── Vocabularies ───────────────────────────────────────────────────────────

/**
 * How a term is compared with stored text.
 *
 *  * `words` ignores letter case, the hyphen, slash, quotation mark or blank
 *    between parts, and a regular final plural: "GLP-1", "GLP 1" and "GLP1" are
 *    the same term. Capitals tell a plural (SSRIs) from an abbreviation that ends
 *    in S (AIDS).
 *  * `acronym` keeps letter case, so "AN" never matches the word "an". It needs
 *    two capitals or digits, a capital among them: "Hb" and "p53" are `words`.
 */
export const TERM_MATCHES = Object.freeze(["words", "acronym"] as const);
export type TermMatch = (typeof TERM_MATCHES)[number];

/**
 * How a term relates to what the user asked for. Stated by whoever proposes the
 * term and shown as such; nothing here checks that a synonym is one. `related`
 * covers broader or merely associated terms and ranks below the other three.
 */
export const TERM_RELATIONS = Object.freeze(["literal", "synonym", "narrower", "related"] as const);
export type TermRelation = (typeof TERM_RELATIONS)[number];

export const CONCEPT_ROLES = Object.freeze(["require", "exclude"] as const);
export type ConceptRole = (typeof CONCEPT_ROLES)[number];

/**
 * Designs PubMed records as a publication type. A design it only indexes as a
 * heading (cohort, cross-sectional, case-control) is not here: search for it as
 * a concept.
 */
export const STUDY_DESIGNS = Object.freeze([
  "randomized_controlled_trial",
  "clinical_trial",
  "observational_study",
  "systematic_review",
  "meta_analysis",
  "review",
  "case_report",
  "practice_guideline",
] as const);
export type StudyDesign = (typeof STUDY_DESIGNS)[number];

/**
 * Rules over the official MeSH age headings. The two `exclude_` rules keep
 * papers with no age heading, because a missing heading says nothing about the
 * participants. The three `require_` rules drop them, because they ask for a
 * heading that is there.
 */
export const AGE_RULES = Object.freeze([
  "exclude_child_only",
  "exclude_any_child",
  "require_adult",
  "require_adult_only",
  "require_child",
] as const);
export type AgeRule = (typeof AGE_RULES)[number];

/** Limits a plan may state itself. */
export const OPEN_LIMIT_KINDS = Object.freeze([
  "years",
  "study_design",
  "indexed_age",
  "notes",
  "authors",
  "journals",
] as const);
export type OpenLimitKind = (typeof OPEN_LIMIT_KINDS)[number];

/** Limits that hold library values and are only ever set inside PaperLume. */
export const LOCAL_LIMIT_KINDS = Object.freeze([
  "projects",
  "tags",
  "keywords",
  "assigned_study_types",
  "selection",
] as const);
export type LocalLimitKind = (typeof LOCAL_LIMIT_KINDS)[number];

/** Things a user may ask for that no stored field can answer. */
export const UNSUPPORTED_KINDS = Object.freeze([
  "participant_condition",
  "sample_size",
  "study_duration",
  "finding_or_effect",
  "evidence_summary",
  "date_precision",
  "full_text",
  "other",
] as const);
export type UnsupportedKind = (typeof UNSUPPORTED_KINDS)[number];

/** What a proposer may ask back instead of guessing. */
export const QUESTION_KINDS = Object.freeze([...LOCAL_LIMIT_KINDS, "meaning", "dates"] as const);
export type QuestionKind = (typeof QUESTION_KINDS)[number];

// ── The plan side ──────────────────────────────────────────────────────────

export interface ProposedTerm {
  readonly text: string;
  readonly match: TermMatch;
  readonly relation: TermRelation;
}

export interface ProposedConcept {
  readonly role: ConceptRole;
  readonly alternatives: readonly ProposedTerm[];
}

/** Both ends are inclusive; `null` leaves that end open. */
export interface YearsLimit {
  readonly kind: "years";
  readonly from: number | null;
  readonly to: number | null;
}

/** Several designs are an "or": the search finds what any of them alone would find. */
export interface StudyDesignLimit {
  readonly kind: "study_design";
  readonly designs: readonly StudyDesign[];
  /** Also keep papers whose record leaves the design open and whose text, assigned type or imported type text mentions it. */
  readonly include_unconfirmed: boolean;
}

export interface IndexedAgeLimit {
  readonly kind: "indexed_age";
  readonly rule: AgeRule;
}

/** Whether the paper has a private note. The note itself is never searched. */
export interface NotesLimit {
  readonly kind: "notes";
  readonly present: boolean;
}

/**
 * Names typed by the user, compared with the stored author list or journal only.
 * Several names are alternatives. Each has the bounds of a term, so a longer
 * stored name has to be shortened.
 */
export interface NamesLimit {
  readonly kind: "authors" | "journals";
  readonly names: readonly string[];
}

export type OpenLimit = YearsLimit | StudyDesignLimit | IndexedAgeLimit | NotesLimit | NamesLimit;

export type SearchOperation =
  | { readonly op: "reset" }
  | { readonly op: "add_concept"; readonly concept: ProposedConcept }
  | { readonly op: "replace_concept"; readonly ref: string; readonly concept: ProposedConcept }
  | { readonly op: "remove_concept"; readonly ref: string }
  | { readonly op: "add_alternatives"; readonly ref: string; readonly alternatives: readonly ProposedTerm[] }
  | { readonly op: "remove_alternatives"; readonly ref: string; readonly alternatives: readonly string[] }
  | { readonly op: "add_limit"; readonly limit: OpenLimit }
  | { readonly op: "replace_limit"; readonly limit: OpenLimit }
  | { readonly op: "remove_limit"; readonly kind: OpenLimitKind | LocalLimitKind }
  | { readonly op: "dismiss_not_applied"; readonly ref: string };

export interface UnsupportedRequest {
  readonly kind: UnsupportedKind;
  readonly words: string;
}

export interface SearchQuestion {
  readonly kind: QuestionKind;
  readonly words: string;
}

/**
 * One proposed change to a search. `base_revision` names the revision it was
 * written against; anything else is stale.
 */
export interface SearchEdit {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly base_revision: number;
  readonly operations: readonly SearchOperation[];
  readonly unsupported: readonly UnsupportedRequest[];
  readonly questions: readonly SearchQuestion[];
}

// ── The local side ─────────────────────────────────────────────────────────

/** Projects or Tags, by id. `match` applies to `include` only. */
export interface TaxonomyLimit {
  readonly kind: "projects" | "tags";
  readonly include: readonly string[];
  readonly match: "any" | "all";
  readonly exclude: readonly string[];
}

/** Stored keywords, compared exactly as the dashboard's keyword filter does. */
export interface KeywordsLimit {
  readonly kind: "keywords";
  readonly include: readonly string[];
  readonly match: "any" | "all";
  readonly exclude: readonly string[];
}

/** The dashboard's study-type filter: PaperLume's assigned type, by group. */
export interface AssignedStudyTypesLimit {
  readonly kind: "assigned_study_types";
  readonly group: string;
  readonly values: readonly string[];
}

/**
 * An explicit set of papers. `complete` must be true: a first page or a capped
 * list is not the set the user meant.
 */
export interface SelectionLimit {
  readonly kind: "selection";
  readonly paper_ids: readonly string[];
  readonly complete: boolean;
}

export type LocalLimit = TaxonomyLimit | KeywordsLimit | AssignedStudyTypesLimit | SelectionLimit;

// ── The request the database executes ──────────────────────────────────────

export interface SearchTerm extends ProposedTerm {
  readonly ref: string;
}

export interface SearchConcept {
  readonly ref: string;
  readonly role: ConceptRole;
  readonly alternatives: readonly SearchTerm[];
}

export type SearchScope =
  | { readonly kind: "library" }
  | { readonly kind: "selection"; readonly paper_ids: readonly string[] };

export interface LibrarySearchRequest {
  readonly version: typeof LIBRARY_SEARCH_VERSION;
  readonly scope: SearchScope;
  readonly concepts: readonly SearchConcept[];
  readonly limits: {
    readonly years?: Omit<YearsLimit, "kind">;
    readonly study_design?: Omit<StudyDesignLimit, "kind">;
    readonly indexed_age?: Omit<IndexedAgeLimit, "kind">;
    readonly notes?: Omit<NotesLimit, "kind">;
    readonly authors?: Omit<NamesLimit, "kind">;
    readonly journals?: Omit<NamesLimit, "kind">;
    readonly projects?: Omit<TaxonomyLimit, "kind">;
    readonly tags?: Omit<TaxonomyLimit, "kind">;
    readonly keywords?: Omit<KeywordsLimit, "kind">;
    readonly assigned_study_types?: { readonly values: readonly string[] };
  };
  readonly page: { readonly limit: number; readonly offset: number };
  /** Facet counts, and how many ordered paper ids to return (0 for none). */
  readonly include: { readonly facets: boolean; readonly ordered_ids: number };
}

// ── Validation ─────────────────────────────────────────────────────────────

export type SearchIssueCode =
  | "not_an_object"
  | "not_a_list"
  | "missing_field"
  | "unknown_field"
  | "invalid_value"
  | "too_many"
  | "too_few"
  | "too_long"
  | "too_large"
  | "invalid_year"
  | "unsearchable_term"
  | "duplicate_value"
  | "unsupported_version"
  // Reported when an edit is applied to a state (`state.ts`).
  | "stale_revision"
  | "unknown_reference"
  | "conflicting_edit"
  | "already_set"
  | "incomplete_selection";

/** Where the input is wrong, and how. Never quotes the value. */
export interface SearchIssue {
  readonly path: string;
  readonly code: SearchIssueCode;
}

export type Validated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly SearchIssue[] };

const REF = /^[can][1-9][0-9]{0,4}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Control characters, and halves of a surrogate pair, which no JSON column can hold.
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const NOT_TEXT = /[\u0000-\u001f\u007f-\u009f\p{Cs}]/u;

const L = LIBRARY_SEARCH_LIMITS;

/** Freeze a value and everything in it. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const codePoints = (text: string) => Array.from(text).length;

/** UTF-8 bytes of the value as JSON, or Infinity when it has no JSON form. */
export function jsonBytes(value: unknown, indent = 0): number {
  try {
    const text = JSON.stringify(value, null, indent);
    return text === undefined ? Infinity : new TextEncoder().encode(text).length;
  } catch {
    return Infinity;
  }
}

/**
 * A term as the database reads it. NFKC would make the letters TM of a trademark
 * sign, and a blank of an accent typed as an apostrophe. U+02B9 and U+02BC are
 * letters to Unicode and stand for a prime and an apostrophe.
 */
const plainTerm = (text: string) =>
  text.replace(/[\u2122\u2120]/g, "\u00ae").replace(/[\u00b4\u02b9\u02bc]/g, "'").replace(/[\u2044\u2215]/g, "/").normalize("NFKC");

/**
 * The runs of letters and of digits in a term, as the database splits it. The two
 * may know different versions of Unicode: a letter that is new to the database
 * passes here, and there it is a sign. The rest of the term is then searched. With
 * too little left, the database names the term, or refuses the request for a name.
 */
export function termParts(text: string): string[] {
  return plainTerm(text).match(/\p{L}+|\p{Nd}+/gu) ?? [];
}

/**
 * Whether a term holds enough to search for: at least two letters or digits in
 * at most ten parts and, for an acronym, at least two capitals or digits with a
 * capital among them. One character can stand for several, so the length counts
 * once more here. The database also refuses a term made only of common English
 * words, or of letters that make one when written together ("SAM-e"), which it
 * alone can decide.
 */
export function isSearchableTerm(text: string, match: TermMatch): boolean {
  const parts = termParts(text);
  const joined = parts.join("");
  if (parts.length > L.maxTermParts || codePoints(joined) < 2 || codePoints(plainTerm(text)) > L.maxTermLength) return false;
  if (match === "words") return true;
  return /\p{Lu}/u.test(joined) && (joined.match(/\p{Lu}|\p{Nd}/gu) ?? []).length >= 2;
}

/** The signs that may be exchanged between two parts of a term: `c_soft` in the database function. */
export const SOFT_SIGNS =
  "-\\p{White_Space}\\u2010-\\u2015\\u2212\\u207b\\u208b\\u2e3a\\u2e3b\\ufe58\\ufe63\\uff0d\\u05be/\\u2044\\u2215\\uff0f'\\uff07\\u02bc`\\u00b4\"\\uff02" +
  "\\u00ab\\u00bb\\u2018-\\u201f\\u2039\\u203a\\u02b9\\u2032-\\u2034\\u05f3\\u05f4" +
  // Marks that cannot be seen: a soft hyphen, zero-width signs, the writing direction.
  "\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff";
const SOFT_ONLY = new RegExp(`^[${SOFT_SIGNS}]*$`, "u");

/** A letter in every case, where the database ignores the case. It leaves alone what has no single counterpart. */
const everyCase = (letter: string) => {
  const irregular = ["σςΣ", "ßẞ"].find((letters) => letters.includes(letter));
  const [lower, upper] = [letter.toLowerCase(), letter.toUpperCase()];
  return irregular ?? (lower !== upper && codePoints(lower) === 1 && codePoints(upper) === 1 ? lower + upper : letter);
};

/**
 * Two terms with the same key find the same papers. What stands between two
 * parts belongs to the key as far as it matters to the database: "Diabetes
 * Mellitus, Type 2" needs its comma, and "meta-analysis" also finds
 * "metaanalysis", which "meta analysis" does not. Brackets are blanks in a term
 * with letters and digits, and where letters meet digits they open the text to
 * brackets behind a blank, as two parts that stand together do: "PNPLA3 I148M"
 * finds "PNPLA3 (I148M)". Behind a single letter they do so only after a blank,
 * so "T2D" does not. Between two parts, the multiplication sign U+00D7 is a part
 * of its own, and people type an x for it. The case of a final s matters: a
 * capital one is no plural ("AIDS", "MetS"), a small one after a capital or on a
 * number is ("SSRIs", "GLP-1s", "SGLT2is"), and "aids" can be either.
 */
export function termKey(term: ProposedTerm): string {
  const text = plainTerm(term.text);
  const mixed = /[\p{L}\u00d7]/u.test(text) && /\p{Nd}/u.test(text);
  const inner = text.replace(/^[^\p{L}\p{Nd}]+|[^\p{L}\p{Nd}]+$/gu, "");
  const parts = Array.from(inner.matchAll(/([^\p{L}\p{Nd}\u00d7]*)(\p{L}+|\p{Nd}+|\u00d7)/gu), ([, signs, part]) => ({ signs, part, digits: /^\p{Nd}/u.test(part) }));
  const times = (i: number) => i > 0 && i < parts.length - 1 && /^[x\u00d7]$/i.test(parts[i].part);
  let key = "";
  parts.forEach(({ signs, part, digits }, i) => {
    const before = parts[i - 1];
    if (before) {
      const next = parts[i + 1];
      const gap = mixed ? signs.replace(/[()[\]]/g, "") : signs;
      // More than three signs in a row are accepted only for a term that has them, not counting brackets in front.
      if (!SOFT_ONLY.test(gap) || (gap !== "" && digits && before.digits)) key += ",".repeat(Math.max(1, codePoints(signs.replace(/^[()[\]]+/, "")) - 2));
      else if (digits !== before.digits) {
        const plural = i + 2 === parts.length && next.signs + next.part === "s";
        const together = next && !/\p{White_Space}/u.test(next.signs) && !plural && (!/^\p{L}$/u.test(before.part) || /\p{White_Space}/u.test(signs));
        key += /[()[\]]/.test(signs) || together ? "(" : "-";
      } else key += /[^\p{White_Space}/]/u.test(gap) || times(i) || times(i - 1) ? "-" : " ";
    }
    const written = part === "\u00d7" ? "x" : part;
    key += term.match === "words" ? Array.from(written, everyCase).join("") : written;
  });
  const last = parts.at(-1);
  const end = last ? last.signs + last.part : "";
  const finalS = /^[AaIi]?s$/.test(end) ? "attached" : (/[A-Z]s$|S$/.exec(end)?.[0].slice(-1) ?? "");
  return `${term.match}:${key}:${finalS}`;
}

/**
 * How many characters the database would have to look for, and how many different
 * ones it would have to tell apart: a letter once for both its cases, and once
 * more if an acronym has it, because the case matters there.
 */
export function countCharacters(terms: readonly { readonly text: string; readonly match?: TermMatch }[]): { readonly total: number; readonly different: number } {
  let total = 0;
  const different = new Set<string>();
  for (const { text, match } of terms) {
    for (const character of plainTerm(text)) {
      const lower = character.toLowerCase();
      total += 1;
      different.add(lower);
      if (match === "acronym" && lower !== character.toUpperCase()) different.add(`${lower} in an acronym`);
    }
  }
  return { total, different: different.size };
}

/** Collects issues while reading untrusted JSON. A reader returns `null` after reporting. */
class Reader {
  readonly issues: SearchIssue[] = [];

  fail(path: string, code: SearchIssueCode): null {
    this.issues.push({ path, code });
    return null;
  }

  /** An object with every field of `fields` and no other. */
  object(value: unknown, path: string, fields: readonly string[]): Record<string, unknown> | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return this.fail(path, "not_an_object");
    const keys = Object.keys(value);
    // The unknown key may be hostile text, so only its parent is named.
    if (keys.some((key) => !fields.includes(key))) return this.fail(path, "unknown_field");
    const missing = fields.filter((field) => !keys.includes(field));
    for (const field of missing) this.fail(`${path}.${field}`, "missing_field");
    return missing.length === 0 ? (value as Record<string, unknown>) : null;
  }

  list<T>(value: unknown, path: string, min: number, max: number, read: (item: unknown, path: string) => T | null): T[] | null {
    if (!Array.isArray(value)) return this.fail(path, "not_a_list");
    // Checked before any item is read, so an oversized list costs nothing.
    if (value.length > max) return this.fail(path, "too_many");
    if (value.length < min) return this.fail(path, "too_few");
    const items: T[] = [];
    let sound = true;
    // By index, so that a hole in the array is read, and refused, as well.
    for (let index = 0; index < value.length; index++) {
      const item = read(value[index], `${path}[${index}]`);
      if (item === null) sound = false;
      else items.push(item);
    }
    return sound ? items : null;
  }

  /** Like `list`, and no value may repeat under `key`. */
  uniqueList(value: unknown, path: string, min: number, max: number, read: (item: unknown, path: string) => string | null): string[] | null {
    const items = this.list(value, path, min, max, read);
    if (items && new Set(items).size !== items.length) return this.fail(path, "duplicate_value");
    return items;
  }

  /** Text that says something, without the blanks around it. A stored value is returned as it is: its blanks belong to it. */
  text(value: unknown, path: string, max: number, stored = false): string | null {
    if (typeof value !== "string" || NOT_TEXT.test(value) || value.trim() === "") return this.fail(path, "invalid_value");
    const text = stored ? value : value.trim();
    // `length` first: it is never smaller than the code-point count.
    if (text.length > max * 2 || codePoints(text) > max) return this.fail(path, "too_long");
    return text;
  }

  oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T | null {
    return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : this.fail(path, "invalid_value");
  }

  boolean(value: unknown, path: string): boolean | null {
    return typeof value === "boolean" ? value : this.fail(path, "invalid_value");
  }

  integer(value: unknown, path: string, min: number, max: number): number | null {
    return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : this.fail(path, "invalid_value");
  }

  uuid(value: unknown, path: string): string | null {
    return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : this.fail(path, "invalid_value");
  }

  ref(value: unknown, path: string, prefix: "c" | "a" | "n"): string | null {
    return typeof value === "string" && REF.test(value) && value.startsWith(prefix) ? value : this.fail(path, "invalid_value");
  }

  version(value: unknown, path: string): boolean {
    if (value === LIBRARY_SEARCH_VERSION) return true;
    this.fail(path, "unsupported_version");
    return false;
  }

  done<T>(value: T | null): Validated<T> {
    if (value === null || this.issues.length > 0) return { ok: false, issues: deepFreeze([...this.issues]) };
    return { ok: true, value: deepFreeze(value) };
  }
}

function readTerm(r: Reader, value: unknown, path: string): ProposedTerm | null {
  const o = r.object(value, path, ["text", "match", "relation"]);
  if (!o) return null;
  const text = r.text(o.text, `${path}.text`, L.maxTermLength);
  const match = r.oneOf(o.match, `${path}.match`, TERM_MATCHES);
  const relation = r.oneOf(o.relation, `${path}.relation`, TERM_RELATIONS);
  if (text === null || match === null || relation === null) return null;
  if (!isSearchableTerm(text, match)) return r.fail(`${path}.text`, "unsearchable_term");
  return { text, match, relation };
}

function readConcept(r: Reader, value: unknown, path: string): ProposedConcept | null {
  const o = r.object(value, path, ["role", "alternatives"]);
  if (!o) return null;
  const role = r.oneOf(o.role, `${path}.role`, CONCEPT_ROLES);
  const alternatives = r.list(o.alternatives, `${path}.alternatives`, 1, L.maxAlternatives, (item, at) => readTerm(r, item, at));
  return role === null || alternatives === null ? null : { role, alternatives };
}

function readYear(r: Reader, value: unknown, path: string): number | null | undefined {
  if (value === null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= L.minYear && value <= L.maxYear) return value;
  r.fail(path, "invalid_year");
  return undefined;
}

function readOpenLimit(r: Reader, value: unknown, path: string): OpenLimit | null {
  const kind = typeof value === "object" && value !== null ? (value as { kind?: unknown }).kind : undefined;
  switch (kind) {
    case "years": {
      const o = r.object(value, path, ["kind", "from", "to"]);
      if (!o) return null;
      const from = readYear(r, o.from, `${path}.from`);
      const to = readYear(r, o.to, `${path}.to`);
      if (from === undefined || to === undefined) return null;
      if ((from === null && to === null) || (from !== null && to !== null && from > to)) return r.fail(path, "invalid_year");
      return { kind, from, to };
    }
    case "study_design": {
      const o = r.object(value, path, ["kind", "designs", "include_unconfirmed"]);
      if (!o) return null;
      const designs = r.uniqueList(o.designs, `${path}.designs`, 1, STUDY_DESIGNS.length, (item, at) => r.oneOf(item, at, STUDY_DESIGNS));
      const include = r.boolean(o.include_unconfirmed, `${path}.include_unconfirmed`);
      return designs === null || include === null ? null : { kind, designs: designs as StudyDesign[], include_unconfirmed: include };
    }
    case "indexed_age": {
      const o = r.object(value, path, ["kind", "rule"]);
      const rule = o && r.oneOf(o.rule, `${path}.rule`, AGE_RULES);
      return rule ? { kind, rule } : null;
    }
    case "notes": {
      const o = r.object(value, path, ["kind", "present"]);
      const present = o && r.boolean(o.present, `${path}.present`);
      return present === null ? null : { kind, present };
    }
    case "authors":
    case "journals": {
      const o = r.object(value, path, ["kind", "names"]);
      if (!o) return null;
      const names = r.uniqueList(o.names, `${path}.names`, 1, L.maxNames, (item, at) => {
        const name = r.text(item, at, L.maxTermLength);
        return name !== null && !isSearchableTerm(name, "words") ? r.fail(at, "unsearchable_term") : name;
      });
      return names === null ? null : { kind, names };
    }
    default:
      return r.fail(`${path}.kind`, "invalid_value");
  }
}

function readOperation(r: Reader, value: unknown, path: string): SearchOperation | null {
  const op = typeof value === "object" && value !== null ? (value as { op?: unknown }).op : undefined;
  switch (op) {
    case "reset":
      return r.object(value, path, ["op"]) ? { op } : null;
    case "add_concept": {
      const o = r.object(value, path, ["op", "concept"]);
      const concept = o && readConcept(r, o.concept, `${path}.concept`);
      return concept ? { op, concept } : null;
    }
    case "replace_concept": {
      const o = r.object(value, path, ["op", "ref", "concept"]);
      if (!o) return null;
      const ref = r.ref(o.ref, `${path}.ref`, "c");
      const concept = readConcept(r, o.concept, `${path}.concept`);
      return ref === null || concept === null ? null : { op, ref, concept };
    }
    case "remove_concept": {
      const o = r.object(value, path, ["op", "ref"]);
      const ref = o && r.ref(o.ref, `${path}.ref`, "c");
      return ref ? { op, ref } : null;
    }
    case "add_alternatives": {
      const o = r.object(value, path, ["op", "ref", "alternatives"]);
      if (!o) return null;
      const ref = r.ref(o.ref, `${path}.ref`, "c");
      const alternatives = r.list(o.alternatives, `${path}.alternatives`, 1, L.maxAlternatives, (item, at) => readTerm(r, item, at));
      return ref === null || alternatives === null ? null : { op, ref, alternatives };
    }
    case "remove_alternatives": {
      const o = r.object(value, path, ["op", "ref", "alternatives"]);
      if (!o) return null;
      const ref = r.ref(o.ref, `${path}.ref`, "c");
      const alternatives = r.uniqueList(o.alternatives, `${path}.alternatives`, 1, L.maxAlternatives, (item, at) => r.ref(item, at, "a"));
      return ref === null || alternatives === null ? null : { op, ref, alternatives };
    }
    case "add_limit":
    case "replace_limit": {
      const o = r.object(value, path, ["op", "limit"]);
      const limit = o && readOpenLimit(r, o.limit, `${path}.limit`);
      return limit ? { op, limit } : null;
    }
    case "remove_limit": {
      const o = r.object(value, path, ["op", "kind"]);
      const kind = o && r.oneOf(o.kind, `${path}.kind`, [...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS]);
      return kind ? { op, kind } : null;
    }
    case "dismiss_not_applied": {
      const o = r.object(value, path, ["op", "ref"]);
      const ref = o && r.ref(o.ref, `${path}.ref`, "n");
      return ref ? { op, ref } : null;
    }
    default:
      return r.fail(`${path}.op`, "invalid_value");
  }
}

/** Validate one proposed change. Strict: an unknown field anywhere refuses the whole edit. */
export function parseSearchEdit(value: unknown): Validated<SearchEdit> {
  const r = new Reader();
  if (jsonBytes(value) > L.maxEditBytes) return r.done<SearchEdit>(r.fail("edit", "too_large"));
  const o = r.object(value, "edit", ["version", "base_revision", "operations", "unsupported", "questions"]);
  if (!o || !r.version(o.version, "edit.version")) return r.done<SearchEdit>(null);
  const base = r.integer(o.base_revision, "edit.base_revision", 0, Number.MAX_SAFE_INTEGER);
  const operations = r.list(o.operations, "edit.operations", 0, L.maxOperations, (item, at) => readOperation(r, item, at));
  const quoted = <K extends string>(kinds: readonly K[]) => (item: unknown, at: string) => {
    const q = r.object(item, at, ["kind", "words"]);
    if (!q) return null;
    const kind = r.oneOf(q.kind, `${at}.kind`, kinds);
    const words = r.text(q.words, `${at}.words`, L.maxWordsLength);
    return kind === null || words === null ? null : { kind, words };
  };
  const unsupported = r.list(o.unsupported, "edit.unsupported", 0, L.maxNotApplied, quoted(UNSUPPORTED_KINDS));
  const questions = r.list(o.questions, "edit.questions", 0, L.maxQuestions, quoted(QUESTION_KINDS));
  if (base === null || operations === null || unsupported === null || questions === null) return r.done<SearchEdit>(null);
  if (operations.length + unsupported.length + questions.length === 0) return r.done<SearchEdit>(r.fail("edit.operations", "too_few"));
  return r.done<SearchEdit>({ version: LIBRARY_SEARCH_VERSION, base_revision: base, operations, unsupported, questions });
}

/** Validate a limit PaperLume sets from its own lists. */
export function parseLocalLimit(value: unknown): Validated<LocalLimit> {
  const r = new Reader();
  const kind = typeof value === "object" && value !== null ? (value as { kind?: unknown }).kind : undefined;
  const stored = (item: unknown, at: string) => r.text(item, at, L.maxListValueLength, true);
  switch (kind) {
    case "projects":
    case "tags":
    case "keywords": {
      const o = r.object(value, "limit", ["kind", "include", "match", "exclude"]);
      if (!o) return r.done<LocalLimit>(null);
      const read = kind === "keywords" ? stored : (item: unknown, at: string) => r.uuid(item, at);
      const include = r.uniqueList(o.include, "limit.include", 0, L.maxListValues, read);
      const exclude = r.uniqueList(o.exclude, "limit.exclude", 0, L.maxListValues, read);
      const match = r.oneOf(o.match, "limit.match", ["any", "all"] as const);
      if (include === null || exclude === null || match === null) return r.done<LocalLimit>(null);
      // An empty choice is not "no filter": the caller removes the limit instead.
      if (include.length + exclude.length === 0) return r.done<LocalLimit>(r.fail("limit.include", "too_few"));
      // The database and the dashboard compare keywords without letter case.
      const same = (item: string) => (kind === "keywords" ? item.toLowerCase() : item);
      if (include.some((item) => exclude.map(same).includes(same(item)))) return r.done<LocalLimit>(r.fail("limit.exclude", "duplicate_value"));
      return r.done<LocalLimit>({ kind, include, match, exclude });
    }
    case "assigned_study_types": {
      const o = r.object(value, "limit", ["kind", "group", "values"]);
      if (!o) return r.done<LocalLimit>(null);
      const group = stored(o.group, "limit.group");
      const values = r.uniqueList(o.values, "limit.values", 1, L.maxListValues, stored);
      return r.done<LocalLimit>(group === null || values === null ? null : { kind, group, values });
    }
    case "selection": {
      const o = r.object(value, "limit", ["kind", "paper_ids", "complete"]);
      if (!o) return r.done<LocalLimit>(null);
      const ids = r.uniqueList(o.paper_ids, "limit.paper_ids", 0, L.maxSelectedPapers, (item, at) => r.uuid(item, at));
      const complete = r.boolean(o.complete, "limit.complete");
      return r.done<LocalLimit>(ids === null || complete === null ? null : { kind, paper_ids: ids, complete });
    }
    default:
      return r.done<LocalLimit>(r.fail("limit.kind", "invalid_value"));
  }
}
