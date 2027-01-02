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
 * operator or a pattern. The database builds its own patterns from the letters and
 * digits of a term and the signs that make another number of one. In them, no
 * character of a term has a special meaning.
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
 *
 * Both take a number literally. 2.5 mg, 2-5 mg and 2:5 mg are three terms, as are
 * > 7%, < 7% and 7%, and "5 mg" is not found in "2.5 mg". Nothing is computed. A
 * term compares text: "HbA1c > 7%" finds papers that write this, and says nothing
 * about the values or the participants of a study.
 *
 * Both keep a plus or a minus at the end of a name: "ER+", "ER-" and "ER" are three
 * terms. The last one also finds the texts of the other two.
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

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
/** A reference to a concept (`c3`), to one of its terms (`a4`) or to a criterion that is not applied (`n7`). */
export const isRef = (value: unknown, prefix: "c" | "a" | "n"): value is string => typeof value === "string" && REF.test(value) && value.startsWith(prefix);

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
 * The kinds of signs in a term, each written as it stands inside the brackets of a
 * regular expression. The database function has the same constants.
 */
export const TERM_SIGNS = Object.freeze({
  /**
   * Second forms of a sign, and in `to` the sign each of them is read as. They are
   * replaced before Unicode's normal form, which would make the letters TM of a
   * trademark sign and a blank of an accent typed as an apostrophe. U+02B9 and
   * U+02BC are letters to Unicode and stand for a prime and an apostrophe. U+2206 and
   * U+25B3 are none, and people type them for a delta.
   */
  from: "\u2122\u2120\u00b4\u02b9\u02bc\u2044\u2215\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u207b\u208b\u2e3a\u2e3b\ufe58\u05be\u058a\u1400\u1806\u2053\u2e17\u2e1a\u2e40\u2e5d\u3030\u30a0\ufe31\ufe32\u00b7\u22c5\u2219\u2236\u2267\u2a7e\u2266\u2a7d\u223c\u2248\u301c\u00ba\u02da\u2217\u204e\u2213[]\u02c2\u02c3\u3008\u3009\u02dc\u02d7\u02d6\u2218\u2206\u27f6\u2794\u279c\u279d\u279e\u2b95\u2329\u232a\u25e6\u25b3",
  to: "\u00ae\u00ae'''//-------------------------...:\u2265\u2265\u2264\u2264~~~\u00b0\u00b0**\u00b1()<><>~-+\u00b0\u0394\u2192\u2192\u2192\u2192\u2192\u2192<>\u00b0\u0394",
  dash: "\\u2010\\u2011\\u02d7\\u058a\\u05be\\u1400\\u1806\\u2012-\\u2015\\u2053\\u207b\\u208b\\u2212\\u2e17\\u2e1a\\u2e3a\\u2e3b\\u2e40\\u2e5d\\u3030\\u30a0\\ufe31\\ufe32\\ufe58\\ufe63\\uff0d",
  slash: "/\\u2044\\u2215\\uff0f",
  quote: "'\\uff07\\u02bc`\\u00b4\"\\uff02\\u00ab\\u00bb\\u2018-\\u201f\\u2039\\u203a\\u02b9\\u2032-\\u2037\\u2057\\u05f3\\u05f4",
  /** Marks that cannot be seen: a soft hyphen, zero-width signs, the writing direction. */
  unseen: "\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff",
  /**
   * Signs that compare have to be in the text wherever they stand, and so do arrows, \u2640, \u2642 and nearly every sign of
   * mathematics that is not read as a hyphen, a slash, a star, a point, a colon or a bracket. Texts hold the wide and the
   * small forms and marks that only look like one, a term no more. In a term, three in a circle stand for a sign behind a name:
   * \u2295 for a plus, \u2296 for a minus if the name has a number, and \u229d if it has none. The two in a square stand for -/- and +/+.
   */
  compare: "<\uff1c\ufe64\u02c2\u3008\u2329>\uff1e\ufe65\u02c3\u3009\u232a=\uff1d\ufe66\u207c\u208c~\uff5e\u301c\u02dc\u00b1\u00f7\u2640\u2642\\u2190-\\u2211\\u2213\\u2214\\u2216\\u221a-\\u2235\\u2237-\\u22c4\\u22c6-\\u22ff\\u2794-\\u27c4\\u27c7-\\u27e5\\u27f0-\\u27ff\\u2900-\\u2982\\u2999-\\u2bff",
  /** These are read as a word beside a number, and so are the last ones. There they have to be in the text as well. */
  plus: "+\u207a\u208a\uff0b\ufe62\u02d6",
  percent: "%\uff05\ufe6a\u2030\u2031\u00b0\u02da\u2218\u25e6",
  times: "\u00d7",
  money: "$\\u00a2-\\u00a5\\u058f\\u060b\\u07fe\\u07ff\\u09f2\\u09f3\\u09fb\\u0af1\\u0bf9\\u0e3f\\u17db\\u20a0-\\u20cf\\ua838\\ufe69\\uff04\\uffe0\\uffe1\\uffe5\\uffe6",
});

const SPACE = `[\\p{White_Space}${TERM_SIGNS.unseen}]`;
const OR_EQUAL = `${SPACE}*(?:(?:[oO][rR]|/)${SPACE}*)?=`;
const AT_LEAST = new RegExp(`>${OR_EQUAL}`, "gu");
const AT_MOST = new RegExp(`<${OR_EQUAL}`, "gu");
const IN_ANGLES = new RegExp(`^${SPACE}*<([^<>]*)>${SPACE}*$`, "u");

/** The number of a name, right behind a word. A lone x is no word: 5x10(6). */
const NUMBERED = "(?:(?![xX\\u05d0-\\u05ea])|[\\p{L})](?![\\u05d0-\\u05ea]))[\\p{L})]-?(?:\\p{Nd}+[-.,/:])*\\p{Nd}+";
/**
 * A minus says something of the name before it if that ends in a number, or in one with letters right behind it, and no
 * letter, digit, bracket or second hyphen follows: HER2-, CD45RA- T cells. Where the minus ends the term, a blank may
 * stand before that number: "CD 5-". But in "5- and 10-year" the hyphen is one that waits for its word.
 */
const STATUS = new RegExp(`(${NUMBERED}\\p{L}*(?:\\p{White_Space}*\\()?)-(?![-\\p{L}\\p{Nd}(])|(\\p{Nd}\\p{L}*(?:\\p{White_Space}*\\()?)-(?=[\\p{White_Space})${TERM_SIGNS.quote}]*$)`, "gu");

/** A dash right behind a word is no minus of an amount: US-$500. Of two, the second may be one: "\u2212$8 million\u2013\u2212$2 million". */
const JOINED_TO_MONEY = new RegExp(`(\\p{L})-(?=[${TERM_SIGNS.money}])`, "gu");

/** A plus or a minus behind a caret says something of the name before it, as in CD4^-, unless a number follows directly, or a letter follows the minus. */
const MARKED_BY_CARET = new RegExp(`(${NUMBERED}\\p{L}*)\\^(?=\\(?(?:\\+|-(?![\\p{L}(]))(?![0-9]))`, "gu");

/** Before a number that ends a name or goes on, as in IL-10(5) and CTLA-4(+49). Older browsers cannot look behind within a pattern. */
const NAME_GOES_ON = /(?:(?![xX\u05d0-\u05ea])\p{L}-?|\p{Nd})$/u;

/**
 * A term as the database reads it, with every sign in its first form. 10\u2076 is not
 * 106, so a power gets the sign it has on a keyboard. Older abstracts write it as
 * 10(6), 36\u207a\u2076 as 36(+6), an arrow as -> or --> and CYP2C19*2 as CYP2C19(*)2. The x in
 * 5xFAD is a multiplication sign, and a bracket before \u00b1 says nothing. Of -/- and
 * +/+, and of a minus or a plus behind a name such as HER2 or CD45RA, one sign is
 * made that counts like a comparison: CD45RA- is neither CD45RA+ nor CD45RA.
 */
const plainTerm = (text: string) =>
  Array.from(text.replace(/([0-9])(\u207b?[\u2070\u00b9\u00b2\u00b3\u2074-\u2079])/g, "$1^$2"), (sign) => TERM_SIGNS.to[TERM_SIGNS.from.indexOf(sign)] ?? sign)
    .join("")
    .normalize("NFKC")
    .replace(IN_ANGLES, "$1")
    .replace(AT_LEAST, "\u2265")
    .replace(AT_MOST, "\u2264")
    .replace(/10\^?\((-?[0-9]+(?:\.[0-9]+)?)\)(?![0-9])/g, (found, power, at, whole) => (NAME_GOES_ON.test(whole.slice(0, at)) ? found : `10^${power}`))
    .replace(/([0-9]+)\p{White_Space}*\((\+[0-9]+)\)(?![0-9])/gu, (found, number, more, at, whole) => (NAME_GOES_ON.test(whole.slice(0, at)) ? found : `${number}${more}`))
    .replace(/([0-9])[xX](?=\p{Lu})/gu, "$1\u00d7")
    .replace(MARKED_BY_CARET, "$1")
    .replace(JOINED_TO_MONEY, "$1 ")
    .replace(/--?>/g, "\u2192")
    .replace(/!=/g, "\u2260")
    .replace(/\(\*\)/g, "*")
    .replace(/\+\/-|-\/\+/g, "\u00b1")
    .replace(/\(\u00b1/g, "\u00b1")
    .replace(/-\/-/g, "\u229f")
    .replace(/\+\/\+/g, "\u229e")
    .replace(STATUS, "$1$2\u2296")
    .replace(/(\p{Nd}\p{L}+\p{White_Space}*\(?)\+/gu, "$1\u2295");

/** Between any other name, such as ER or Rh(D), and its sign: a bracket that closes, a caret, or a bracket that opens. */
const BEFORE_SIGN = "\\)?\\^?(?:\\p{White_Space}*\\(";
const WORD = "[\\p{L}\\p{Nd}]";
const GAP = `[\\p{White_Space}${TERM_SIGNS.unseen}]`;
const AND = "(?:[aA][nN][dD](?:/[oO][rR])?|[oO][rR]|[tT][oO]|[vV][sS]\\.?|[vV][eE][rR][sS][uU][sS]|[aA][sS]|[bB][uU][tT]|[nN][oO][rR]|[rR][aA][tT][hH][eE][rR]|[tT][hH][aA][nN]|&)";
/** Words up to the next sign, with their brackets and the numbers of names: "hepatitis C virus", "receptor (PR)", "GLP-1". */
const RUN = `(?:[()\\p{L}\\p{Nd}\\p{White_Space}${TERM_SIGNS.unseen}]|-[0-9])*(?:[)\\p{L}\\p{Nd}]|-[0-9])`;
const LISTED = `(?:[,/]${RUN}-)*`;
/** Here a word ends, and it has no sign of its own, as PD-L1+ has one. */
const UNSIGNED = `(?!-?${WORD}|\\)?\\^?(?:${GAP}*\\()?(?:[+\u2295\u2296\u229e\u229f]|-(?![(\\p{L}\\p{Nd}])))`;
/**
 * A minus right behind such a name counts as well: ER- tumours, HIV-, 5-HT-, ER (-), and T-(N)-, where the bracket holds a name
 * with a sign of its own. A hyphen that joins is no minus, as in ER-positive, D(-)-lactate and "omega- 3", nor is one that waits
 * for its word. That is so where a word with a hyphen follows in the list, "short-, mid- and long-term", "HIV- and hepatitis C
 * virus-infected", and behind a small letter or a single one before any word without a sign of its own: "pre- and postoperative",
 * "T- and B lymphocytes", but not "ER- and healthy". A Hebrew letter before a hyphen is a prefix.
 */
export const LABEL_MINUS = new RegExp(
  `((?:${WORD}\\(?\\p{Lu}|\\p{L}\\)?\\^)${BEFORE_SIGN})?|(?![\\u05d0-\\u05ea])\\p{L}${BEFORE_SIGN})?(?=-(?!${LISTED}(?:,?${GAP}+${AND}${GAP}+|${GAP}*/${GAP}*)\\(?${WORD}+(?:-${WORD}+)*\\)?${UNSIGNED})))` +
    `-(?!-|\\((?!\\p{L}+\\)?[-+](?!${WORD}))|${WORD}|\\)-${WORD}|[^\\p{L}\\p{Nd}\\p{White_Space}${TERM_SIGNS.unseen}),]*\\p{Nd}|${GAP}+(?:[0-9]|(?:[pP]osi|[nN]ega)tiv)|${LISTED}(?:,?${GAP}+${AND}${GAP}|/)${RUN}-\\p{L}${WORD}*(?:-${WORD}+)*${UNSIGNED})`,
  "gu",
);
/**
 * So does a plus: ER+ tumours, HIV (+), and both of ER+PR+. A plus between two words only separates them, as in TDF+FTC and
 * "fat + sugar", and so does one in a compound, because Na+/K+-ATPase is also printed as Na/K-ATPase, and Ca++-ATPase as
 * Ca-ATPase. Before a number a plus counts anyway.
 */
export const LABEL_PLUS = new RegExp(
  `((?![\\u05d0-\\u05ea])\\p{L}${BEFORE_SIGN}\\p{White_Space}*)?)\\+(?![^\\p{L}\\p{Nd}]*\\p{Nd}|\\)?(?:[/,+\\p{White_Space}]*\\p{L}+\\p{Nd}*\\^?\\(?\\+\\)?)*\\+*\\)?-\\p{L})` +
    `(?=\\)?(?:${WORD}+\\^?\\(?[-+\u2295\u2296\u229d]\\)?)*(?![\\p{L}\\p{Nd}]))|((?![\\u05d0-\\u05ea])\\p{L}\\)?\\p{White_Space}+)\\+(?=[\\p{White_Space})${TERM_SIGNS.quote}]*$|[),/])`,
  "gu",
);
/**
 * A term with these signs. The name of an author or a journal does not get them. The conversation service reads what a user typed
 * with it, so that a sign means the same to both.
 */
export const markedTerm = (text: string) => plainTerm(text).replace(LABEL_MINUS, "$1\u229d").replace(LABEL_PLUS, "$1$2\u2295");

/**
 * Notations that cannot be compared: \u00bd, which Unicode's normal form writes with
 * the slash U+2044, so that 1\u00bd would become 11/2, 5e-8, whose sign would be a
 * hyphen, and points before a number, as that form also writes the "\u2026" of 5\u202610.
 * And a term that begins with "- 5", ends with "HER2 -" or "ER -", or holds "( - )": with a
 * blank on both sides, or between it and its number or name, a minus is not told from a dash.
 * Nor is it from a hyphen in "ER- 5-year" and "HIV- 1": a capital, the sign, a blank and a number.
 * In "HIV+ve" the sign is half of a word.
 */
const COUNTED = TERM_SIGNS.compare + TERM_SIGNS.plus + TERM_SIGNS.percent + TERM_SIGNS.times + TERM_SIGNS.money;
export const NOT_COMPARABLE = new RegExp(`\\u2044|[0-9][eE]-[0-9]|\\.\\.[-\\s.,(\\[${COUNTED}]*[0-9]|^[\\s(${TERM_SIGNS.quote}]*-\\s+[.,${TERM_SIGNS.money}]*[0-9]|\\S\\s+-[\\s)${TERM_SIGNS.quote}]*$|\\(\\s+-\\s*\\)|(?:[A-Z]\\)?|[A-Za-z]\\)?\\^)-\\s+[0-9]|[-+]ve(?![A-Za-z])`);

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
 * Whether a term can be searched for: at least two letters or digits in at most
 * ten parts, no number that cannot be compared and, for an acronym, at least two
 * capitals or digits with a capital among them. One character can stand for
 * several, so the length counts once more here. The database also refuses a term
 * made only of common English words, or of letters that make one when written
 * together ("SAM-e"), which it alone can decide.
 */
export function isSearchableTerm(text: string, match: TermMatch): boolean {
  const plain = plainTerm(text);
  const parts = termParts(text);
  const joined = parts.join("");
  // JavaScript counts U+FEFF among the blanks, PostgreSQL does not.
  if (parts.length > L.maxTermParts || codePoints(joined) < 2 || codePoints(plain) > L.maxTermLength || NOT_COMPARABLE.test(plain.replace(/\ufeff/g, "\u200b"))) return false;
  if (match === "words") return true;
  return /\p{Lu}/u.test(joined) && (joined.match(/\p{Lu}|\p{Nd}/gu) ?? []).length >= 2;
}

/** The signs that may be exchanged between two parts of a term: `c_soft` in the database function. */
const SOFT_ONLY = new RegExp(`^[-\\p{White_Space}${TERM_SIGNS.dash}${TERM_SIGNS.slash}${TERM_SIGNS.quote}${TERM_SIGNS.unseen}]*$`, "u");
const QUOTES = new RegExp(`[${TERM_SIGNS.quote}]+`, "gu");
const SPACES = new RegExp(`${SPACE}+`, "gu");
const NOT_COMPARING = new RegExp(`[^${TERM_SIGNS.compare}]`, "gu");
/** The minus of -$5 stands before the currency. */
const NOT_COUNTED = new RegExp(`(?!-[${TERM_SIGNS.money}])[^${COUNTED}]`, "gu");
/** A dash behind a comparison belongs to the number, as in "<= - 2.5", and so does a point, a comma or a dash right before it: "a change of -5", but not GLP-1, kg(-1), [3H]-5-HT or "20%,30 min". */
const MINUS = new RegExp(`[${TERM_SIGNS.compare}][(\\p{White_Space}${TERM_SIGNS.unseen}]*-${SPACE}*$`, "u");
const OF_THE_NUMBER = new RegExp(`(?:.\\.|[^-+\u2296\u229d\u2295\u229f\u229e${TERM_SIGNS.percent}${TERM_SIGNS.quote}],|[^-(+${TERM_SIGNS.unseen}]-|.[(+]-)$`, "su");
/** So does a comparison. In "K+, 5 mM" the sign belongs to what stands before it. */
const COMPARED = new RegExp(`[${TERM_SIGNS.compare}][(\\p{White_Space}${TERM_SIGNS.unseen}]*$`, "u");

/**
 * What stands between two numbers, in one spelling. Blanks count only at a point or a comma: "2 - 5" is "2-5", but
 * "2, 5" is not "2,5". A bracket says nothing behind another sign, as in 2-[(18)F] for 2-[18F], nor right at a comma:
 * 4,[5],12:i:-. Behind a point, or behind a comma and a blank, it counts.
 */
const betweenNumbers = (signs: string) =>
  signs.replace(QUOTES, "'").replace(/[()]*,[()]*/g, ",").replace(SPACES, " ").replace(/ ?([^., ]) ?/gu, "$1").replace(/([^., ()])[()]+/gu, "$1");
const NAMED = new RegExp(`${NUMBERED}$`, "u");
/** The number of a name in brackets, as in SpO(2) and vitamin D(3). */
const NAMED_IN_BRACKETS = new RegExp(`${NUMBERED.replace("-?(?:", "\\((?:")}$`, "u");
/** What separates that number from the next one as it would separate a word. */
const SEPARATED = new RegExp(`[\\p{White_Space}()${TERM_SIGNS.compare}]`, "u");
/** The number behind such a point or slash belongs to a name as well: BA.4, B.1.1.7, C57BL/6. */
const DOTTED = /(?:\p{L}\.|(?:^|[^\p{L}])\p{Lu}{1,4}\/)(?:\p{Nd}+\.)*$/u;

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
 *
 * Signs that make another number of one, or that compare, are part of the key
 * themselves, in braces: 2.5 mg, 2-5 mg and 2:5 mg have three keys.
 */
export function termKey(term: ProposedTerm): string {
  const text = markedTerm(term.text);
  const mixed = /[\p{L}\u00d7]/u.test(text) && /\p{Nd}/u.test(text);
  const head = /^[^\p{L}\p{Nd}]*/u.exec(text)?.[0] ?? "";
  const tail = /[^\p{L}\p{Nd}]*$/u.exec(text)?.[0] ?? "";
  const inner = text.slice(head.length, text.length - tail.length);
  const parts = Array.from(inner.matchAll(/([^\p{L}\p{Nd}\u00d7]*)(\p{L}+|\p{Nd}+|\u00d7)/gu), ({ 1: signs, 2: part, index }) => {
    const digits = /^\p{Nd}/u.test(part);
    // Behind the number of a name, a blank, a bracket or a comparison separates as it does behind a word, except in a power: GLP-1 (7-36) and GLP-1-(7-36), I2=75%.
    const written = inner.slice(0, index);
    return { signs, part, digits, apart: digits && SEPARATED.test(signs) && !/\^[(\p{White_Space}]*[-+]?$/u.test(signs) && (NAMED.test(written) || (signs.startsWith(")") && NAMED_IN_BRACKETS.test(written))) };
  });
  const times = (i: number) => i > 0 && i < parts.length - 1 && /^[x\u00d7]$/i.test(parts[i].part);
  const counting = (signs: string, atNumber: boolean) => signs.replace(atNumber ? NOT_COUNTED : NOT_COMPARING, "");
  let key = "";
  parts.forEach(({ signs, part, digits, apart }, i) => {
    const before = parts[i - 1];
    const next = parts[i + 1];
    const own = before ? signs : head;
    const atNumber = digits || before?.digits === true;
    const ofTheNumber = !digits ? "" : MINUS.test(own) ? "-" : !/\)[-.,]$/.test(own) && (!before || OF_THE_NUMBER.test(own) || (own === "(-" && codePoints(part) > 1)) ? (/-?[.,]$|-$/.exec(own)?.[0] ?? "") : "";
    const needed = counting(own, atNumber) + ofTheNumber + (digits && own.endsWith("*") ? "*" : "");
    // More than three other signs in a row are accepted only for a term that has them, not counting brackets in front unless a sign has to be there.
    const most = Math.max(3, codePoints(needed ? own : own.replace(/^[()]+/, "")) - codePoints(needed));
    const gap = mixed ? signs.replace(/[()]/g, "") : signs;
    if (digits && before?.digits && !apart) key += `{${betweenNumbers(own)}}`;
    else if (needed) {
      // Behind such a sign, up to two others or as many as the term has, but none between a number and the sign that belongs to it.
      const others = digits && (ofTheNumber || COMPARED.test(own)) ? 0 : Math.max(2, codePoints(own.slice(own.lastIndexOf(needed.slice(-1)) + 1)));
      key += `{${needed}${most},${others}}`;
    }
    else if (before && !SOFT_ONLY.test(gap)) key += ",".repeat(most - 2);
    else if (apart) key += " ";
    else if (before && digits !== before.digits) {
      const plural = i + 2 === parts.length && next.signs + next.part === "s";
      const together = next && (!/\p{White_Space}/u.test(next.signs) || counting(next.signs, true) !== "") && !plural && (!/^\p{L}$/u.test(before.part) || /\p{White_Space}/u.test(signs));
      key += /[()]/.test(signs) || together ? "(" : "-";
    } else if (before) key += /[^\p{White_Space}/]/u.test(gap) || times(i) || times(i - 1) ? "-" : " ";
    // Two dashes behind a word may be a dash and a minus: "drug--5 mg" is also found in "drug-\u22125 mg", and "drug-5 mg" is not.
    if (digits && !ofTheNumber && own.endsWith("--") && !(before?.digits && !apart)) key += "-";
    // A capital X behind a digit is the multiplication sign too, and elsewhere a letter: 5XFAD is 5xFAD, and AXB is not A\u00d7B.
    const written = part === "\u00d7" || (before?.digits && part === "X") ? "x" : part;
    key += term.match === "words" ? Array.from(written, everyCase).join("") : written;
  });
  const last = parts.at(-1);
  const end = last ? last.signs + last.part : "";
  const attached = parts.at(-2)?.digits ? /^[AaIi]?s$/ : /^s$/;
  const finalS = attached.test(end) ? "attached" : (/[A-Z]s$|S$/.exec(end)?.[0].slice(-1) ?? "");
  const behind = counting(tail, last?.digits === true);
  // What may follow a number at the end: BA.4 is found in BA.4/5, and "IL 10" not in IL-10(-1082), whose brackets could be a power of 10.
  const open = !last?.digits ? "" : DOTTED.test(inner.slice(0, -last.part.length)) ? "name" : last.part === "10" && !NAMED.test(inner) ? "10" : "";
  return `${term.match}:${key}${behind && `{${behind}${Math.max(3, codePoints(tail) - codePoints(behind))}}`}:${finalS}${open}`;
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
    for (const character of match ? markedTerm(text) : plainTerm(text)) {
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
    return isUuid(value) ? value.toLowerCase() : this.fail(path, "invalid_value");
  }

  ref(value: unknown, path: string, prefix: "c" | "a" | "n"): string | null {
    return isRef(value, prefix) ? value : this.fail(path, "invalid_value");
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
