/**
 * suggest-paper-organization — the shared contract: every bound, every type,
 * and the two user-facing constants the handler is allowed to say out loud.
 *
 * AI-PROJECT-TAG-SUGGESTIONS-001A.
 *
 * Everything here is a plain value or a type. No Deno API, no remote import, no
 * I/O — so Vitest imports this module directly and the numbers the shipped code
 * enforces are the numbers the tests assert.
 *
 * ## Why the bounds are explicit constants
 *
 * The provider is not the validator. Gemini's own token ceiling is a property of
 * the model of the day, not a contract this endpoint can rely on: a model swap
 * would silently move it. Each limit below is therefore a decision this function
 * owns, is enforced *before* a quota unit is spent, and is covered by a test.
 *
 * ## Input bounds, and why these numbers
 *
 * The counts are a product decision (AI-ORGANIZATION-LIMITS-001A): up to 500
 * Projects and 2,000 Tags, compared in full or not at all. A representative
 * library at both maxima (academic Tag names averaging ~29 characters, ordinary
 * one-sentence Project descriptions, a ~2,000-character abstract) serializes to
 * about 244,000 characters, so the total bound below is sized for that rather
 * than for the 100/200 library the first version assumed. The per-entity limits
 * exist so a single pathological row (a 40 KB "description" pasted into a
 * Project) cannot dominate the request; the total limit exists so a
 * merely-large-everything account still cannot.
 *
 * Neither `projects.name` nor `tags.name` has a length constraint in the
 * database, so a name *can* exceed `MAX_PROJECT_NAME_LENGTH`. That case fails
 * honestly (§10 of the task: never silently truncate) rather than being trimmed,
 * because a truncated name is a name the model may fail to match and then
 * propose again as "new".
 */

// ── Input bounds: the paper draft ─────────────────────────────────────────

export const MAX_TITLE_LENGTH = 1_000;
export const MAX_ABSTRACT_LENGTH = 20_000;
export const MAX_KEYWORDS = 60;
export const MAX_KEYWORD_LENGTH = 200;
export const MAX_STUDY_TYPE_LENGTH = 200;

// ── Input bounds: the caller's taxonomy ───────────────────────────────────

export const MAX_PROJECTS = 500;
export const MAX_PROJECT_NAME_LENGTH = 200;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 500;
export const MAX_TAGS = 2_000;
export const MAX_TAG_NAME_LENGTH = 200;

/**
 * Advisory "already selected" references from the request. Bounded by the same
 * numbers as the taxonomy itself — a caller cannot claim more current
 * assignments than they could possibly own.
 */
export const MAX_CURRENT_PROJECT_IDS = MAX_PROJECTS;
export const MAX_CURRENT_TAG_IDS = MAX_TAGS;

/**
 * Hard ceiling on the serialized provider payload. Checked on the exact string
 * that would be sent, after every per-field bound has already passed, so no
 * combination of individually-legal fields can exceed it.
 *
 * The unit is the JavaScript string length of `JSON.stringify(input)` — UTF-16
 * code units — exactly as before. It is a size bound, NOT a token count, and it
 * is deliberately not converted into one: every provider tokenizes differently
 * and documents only rough averages (Google and OpenAI ~4 characters per token
 * for English; Anthropic ~2.5 for its current tokenizer).
 *
 * Why 300,000 (AI-ORGANIZATION-LIMITS-001A; it was 60,000):
 *
 *   * It is what the approved counts need in practice. The representative
 *     500-Project / 2,000-Tag academic library measures ~244,000; the same
 *     library with every Project described ~262,000. 60,000 could not hold
 *     2,000 Tags even with one-character names (the JSON framing alone is ~46
 *     characters per Tag).
 *   * It fits every catalog model even on a deliberately pessimistic token
 *     bound. One UTF-16 unit serializes to at most 3 UTF-8 bytes, and a
 *     byte-level tokenizer spends at most one token per byte, so 300,000 units
 *     cannot exceed ~900,000 tokens, plus the ~3,600 ASCII characters of
 *     instruction and schema. That is an engineering bound — no provider
 *     documents its tokenizer — and it is under the smallest documented INPUT
 *     limit in the catalog (922,000 tokens for gpt-6.1-sol; 1,048,576 for the
 *     Gemini Flash models; a 1M context for both Claude 5.5 models). Realistic
 *     academic text is far below it: at the providers' published averages the
 *     representative library is an estimated ~60,000–100,000 tokens.
 *   * A request a provider still refuses as too long fails like any other
 *     provider error: one refunded unit and the neutral message. Nothing is
 *     truncated on the way.
 *
 * It is not a promise that every combination of maximum-length fields fits:
 * 500 Projects with 500-character descriptions plus 2,000 Tags exceed it, and
 * are refused with `input_too_large` before any unit is spent.
 */
export const MAX_PROVIDER_INPUT_CHARS = 300_000;

// ── Taxonomy retrieval ────────────────────────────────────────────────────

/**
 * Rows requested per taxonomy page: 1,000, Supabase's default for the Data
 * API's `max_rows`. That default is Supabase's, not PostgREST's (PostgREST's own
 * `db-max-rows` is unlimited unless configured). Locally it applies because
 * `supabase/config.toml` has no `[api]` block; a hosted project sets it in its
 * dashboard API settings, which this repository does not record.
 *
 * The loader never relies on it. PostgREST silently caps any response at
 * `max_rows`, so a page shorter than requested proves nothing — the read ends
 * only on an EMPTY page or once one row past the supported maximum has been
 * seen. A lower server ceiling therefore costs extra pages (and, past the page
 * budget below, a fail-closed error), never a silently partial library.
 */
export const TAXONOMY_PAGE_SIZE = 1_000;

/**
 * The most requests one taxonomy read may make before it fails closed.
 *
 * A complete read of up to `max` rows at full pages takes at most
 * `ceil(max / TAXONOMY_PAGE_SIZE)` non-empty pages plus the empty page that
 * proves the end, and detecting row `max + 1` takes at most
 * `ceil((max + 1) / TAXONOMY_PAGE_SIZE)`. `ceil((max + 1) / size) + 1` covers
 * both: 4 requests for Tags and 2 for Projects at the current bounds.
 */
export function taxonomyPageBudget(max: number): number {
  return Math.ceil((max + 1) / TAXONOMY_PAGE_SIZE) + 1;
}

// ── Output bounds: what may come back ─────────────────────────────────────

/**
 * How many suggestions one generation may return, per category: 28 in all.
 * Maxima, not targets: an empty or short list is a valid answer, and the prompt
 * says so. Raised from 3/5/2/3 by owner decision
 * (AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A), so that one generation can
 * carry every genuinely relevant entry. This is output capacity, separate from
 * the taxonomy capacity above (`MAX_PROJECTS`, `MAX_TAGS`).
 */
export const MAX_EXISTING_PROJECT_SUGGESTIONS = 5;
export const MAX_EXISTING_TAG_SUGGESTIONS = 15;
export const MAX_NEW_PROJECT_SUGGESTIONS = 3;
export const MAX_NEW_TAG_SUGGESTIONS = 5;

export const MAX_REASON_LENGTH = 400;
export const MAX_NEW_PROJECT_NAME_LENGTH = 100;
export const MAX_NEW_PROJECT_DESCRIPTION_LENGTH = 300;
export const MAX_NEW_TAG_NAME_LENGTH = 60;

/**
 * Absurd-length ceiling applied to each provider array *before* any per-item
 * work. Above this the response is not "slightly over the cap", it is evidence
 * the model ignored the contract, and the whole response is rejected rather
 * than trimmed. Between the category cap and this ceiling, the array is capped
 * deterministically (see `parse.ts`).
 */
export const MAX_PROVIDER_ARRAY_ITEMS = 25;

// ── Request shape ─────────────────────────────────────────────────────────

/**
 * The bounded slice of Edit Paper's *current draft* the endpoint accepts. These
 * are the only paper fields the feature needs; nothing else is read from the
 * body, and the persisted paper is never used as a source of provider input.
 *
 * The draft is deliberately not compared against the stored row: the future UX
 * asks for suggestions about what the user is typing right now, which may not
 * be saved yet. `paperId` establishes *ownership*; `draft` supplies *content*.
 */
export interface PaperDraft {
  title: string;
  abstract?: string | null;
  keywords?: string[];
  studyType?: string | null;
}

export interface SuggestOrganizationRequest {
  paperId: string;
  draft: PaperDraft;
  currentProjectIds?: string[];
  currentTagIds?: string[];
}

// ── Taxonomy ──────────────────────────────────────────────────────────────

/** A caller-owned Project, as read from the database. `id` never leaves the server. */
export interface OwnedProject {
  id: string;
  name: string;
  description: string | null;
}

/** A caller-owned Tag, as read from the database. `id` never leaves the server. */
export interface OwnedTag {
  id: string;
  name: string;
}

// ── Provider-visible data ─────────────────────────────────────────────────

/**
 * A Project as the model sees it: a request-local ref, the semantic fields, and
 * whether it is already on the paper. No `id` field exists on this type at all,
 * which is why a UUID cannot reach the prompt by accident.
 */
export interface ProviderProject {
  ref: string;
  name: string;
  description?: string;
  alreadySelected: boolean;
}

export interface ProviderTag {
  ref: string;
  name: string;
  alreadySelected: boolean;
}

export interface ProviderPaper {
  title: string;
  abstract?: string;
  keywords?: string[];
  studyType?: string;
}

export interface ProviderInput {
  paper: ProviderPaper;
  existingProjects: ProviderProject[];
  existingTags: ProviderTag[];
}

/**
 * Server-side map from a request-local ref back to the real row. Built in the
 * same pass that builds `ProviderInput`, and the *only* way a ref becomes an
 * id: there is no name-based fallback and no fuzzy matching for resolving a
 * `P#`/`T#`, so an invented ref resolves to nothing.
 *
 * Name comparison does exist in `parse.ts`, but for a different question — is a
 * proposal the model called *new* already in the taxonomy? — and it never
 * rescues a bad ref. See `normalizeName` below and `CollisionIndex` there.
 */
export interface TaxonomyRefMap {
  projects: Map<string, OwnedProject>;
  tags: Map<string, OwnedTag>;
}

// ── Response shape ────────────────────────────────────────────────────────

export interface ExistingProjectSuggestion {
  id: string;
  name: string;
  reason: string;
}

export interface ExistingTagSuggestion {
  id: string;
  name: string;
  reason: string;
}

export interface NewProjectSuggestion {
  name: string;
  description: string | null;
  reason: string;
}

export interface NewTagSuggestion {
  name: string;
  reason: string;
}

export interface OrganizationSuggestions {
  existingProjects: ExistingProjectSuggestion[];
  existingTags: ExistingTagSuggestion[];
  newProjects: NewProjectSuggestion[];
  newTags: NewTagSuggestion[];
}

// ── User-facing strings ───────────────────────────────────────────────────

/**
 * The single message shown for every provider-side failure class, mirroring
 * `_shared/providerError.ts`'s reason for having one: the machine-readable
 * class is for logs and the manager panel, and the user never sees Google
 * operational detail. Worded for this feature rather than for analysis.
 */
export const NEUTRAL_SUGGESTIONS_UNAVAILABLE_MESSAGE =
  "Suggestions are temporarily unavailable. Please try again later.";

/** Non-disclosing message for a paper that is missing *or* owned by someone else. */
export const PAPER_NOT_FOUND_MESSAGE = "That paper could not be found.";

// ── Helpers shared by validation and prompt construction ──────────────────

/** RFC 4122 shape check. Cheap, and it keeps a non-UUID out of a database filter. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Normalize a name for **application-level** collision comparison.
 *
 * This is NOT the database's identity key, and the difference matters. The
 * per-user unique indexes are `(user_id, lower(name))` — lower-casing only, with
 * **no trim**. This function additionally trims, so it is deliberately *broader*
 * than the database key:
 *
 *   "Diabetes"    → DB key "diabetes"    → this key "diabetes"
 *   " Diabetes "  → DB key " diabetes "  → this key "diabetes"
 *
 * Those are two rows the database will happily hold for one user, and they
 * collapse to a single key here. The breadth is intentional — it catches
 * near-duplicates the database would accept — but it means **one normalized key
 * may correspond to several existing rows**. Any caller using this for identity
 * must therefore handle the multi-candidate case explicitly rather than assuming
 * a match is unique; see `CollisionIndex` in `parse.ts`.
 */
export function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Strip C0/C1 control characters (except the tab/newline a legitimate abstract
 * may contain) and collapse runs of whitespace. Applied to every untrusted
 * string on its way into the provider payload: it removes the invisible
 * characters that make prompt text read differently than it looks, without
 * altering any word the model needs for classification.
 */
export function sanitizeForProvider(value: string): string {
  return value
    // The rule exists to catch control characters typed by accident; here they
    // are exactly what must be removed, and they are written as escapes.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/[^\S\n]*\n[^\S\n]*/g, "\n")
    .trim();
}
