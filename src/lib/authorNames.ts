import { decodeHTMLEntities } from "./decodeHTMLEntities";

/**
 * Author-mention canonicalization — the single authoritative answer to "are
 * these two author strings the same *mention*, written differently?".
 *
 * The distinction this module is built around, and refuses to blur:
 *
 *  • A **mention** is one author string as some source wrote it. Two mentions
 *    are equivalent when they differ only in presentation — casing, spacing,
 *    HTML encoding, Unicode composition, quote/dash typography, or the period
 *    on a standalone initial.
 *  • A **person** is not modelled here at all. `S M Phillips`, `Stuart M
 *    Phillips` and `Stuart Phillips` may well be one researcher; nothing in the
 *    stored string proves it, so they stay three mentions. Resolving them needs
 *    provenance and identity data this phase does not have.
 *
 * So `authorMentionKey` is a *textual* grouping key, never a person ID. It
 * exists to stop `Stuart M. Phillips` and `Stuart M Phillips` from occupying
 * two rows of the Analytics author list; it is not evidence about a human.
 *
 * Read-time only. `papers.authors` keeps the source spelling — the stored value
 * carries provenance and is what the UI displays, and rewriting it would
 * destroy information to save a comparison. Nothing here is used by the import
 * or storage pipeline.
 *
 * Deliberately independent of `lexicalTerms.ts`. Keyword matching answers a
 * different question (does a term *occur inside* a text, as a token) with
 * different rules, and the two must be free to evolve apart.
 *
 * THREE REPRESENTATIONS, AND ONE READING BETWEEN THEM
 * ─────────────────────────────────────────────────────────────────────────────
 * An author name exists here in three forms, and HTML character references are
 * read exactly once on the way from the first to the second:
 *
 *   * **stored text** — `papers.authors[i]` exactly as kept. The identity
 *     layer's expected-author guards compare it byte for byte, and nothing in
 *     this module rewrites it. Older rows may still carry a source's escaping.
 *   * **display text** — `normalizeAuthorDisplay(stored)`: references read once,
 *     then NFC, whitespace collapse and trim. Already interpreted: a `&lt;` left
 *     in display text is treated as the four characters it is.
 *   * **comparison key** — folded from display text WITHOUT reading it again.
 *     `authorDisplayKey` keys text that is already display text;
 *     `authorMentionKey` keys stored text, and equals
 *     `authorDisplayKey(normalizeAuthorDisplay(stored))`.
 *
 * A second reading is the defect this contract rules out: `A &amp;lt; B`
 * displays as `A &lt; B`, and keying that display text through
 * `authorMentionKey` would read it again into `a < b` — the key of `A < B`, a
 * name the source wrote differently. `interpretAuthorText` returns display text
 * and key from one reading, so a caller that needs both cannot mix them up.
 *
 * A search query is the user's own text, in a representation nobody can know;
 * `authorQueryKeys` states how it is read.
 */

/**
 * Typographic apostrophe glyphs folded to `'`.
 *
 * The same written apostrophe reaches us as U+0027 from one source and U+2019
 * from another, so the glyph carries no information. Its *presence* still does:
 * `OConnor` never folds into `O'Connor`. U+02BB (Hawaiian okina) and U+02BC are
 * left alone — they are letters in their own orthographies, not punctuation.
 */
const APOSTROPHES = new Set(["‘", "’", "′"]);

/**
 * Dash glyphs folded to `-`: hyphen, non-breaking hyphen, figure dash, en dash,
 * em dash, horizontal bar. Again the glyph is typography and the presence is
 * not — `Jean-Pierre` never folds into `Jean Pierre`, because a hyphen joins
 * name components and a space separates them.
 */
const DASHES = new Set([
  "‐",
  "‑",
  "‒",
  "–",
  "—",
  "―",
]);

/**
 * Greek final sigma, folded to medial sigma for comparison.
 *
 * `String.prototype.toLowerCase` maps U+03A3 to final sigma at the end of a
 * word and to medial sigma elsewhere, so `"ΟΣ".toLowerCase()` and
 * `"ΟΣΑ".toLowerCase()` disagree about the same letter. Folding per code point
 * removes that context sensitivity and collapsing the sigma family on top makes
 * Σ, σ and ς compare equal, which is what Unicode simple case folding does.
 * Final_Sigma is the only language-independent context-sensitive lowercase
 * mapping in ECMAScript, so nothing else needs this treatment.
 */
const FINAL_SIGMA = "ς";
const MEDIAL_SIGMA = "σ";

/** Runs of any Unicode whitespace, including NBSP and the thin spaces PubMed emits. */
const WHITESPACE_RUN = /\s+/gu;

/**
 * A token that is exactly one Unicode letter followed by a period — `M.`, `J.`,
 * `Ю.`. Only these lose the period. `St.` keeps it (two letters is an
 * abbreviation, not an initial), and so does `J.R.R.` (a cluster, not a
 * standalone initial); expanding either would need a name parser this phase
 * deliberately does not have. `\p{L}` rather than `[A-Za-z]` so Cyrillic and
 * Greek initials are treated like Latin ones.
 *
 * This is tested against the DISPLAY token — see `keyFromDisplay` for why the
 * test cannot survive being moved after comparison folding.
 */
const STANDALONE_INITIAL = /^(\p{L})\.$/u;

/**
 * Canonical composition (NFC), whitespace-run collapse and trim — the part of
 * display normalization that reads nothing. Idempotent, so applying it to text
 * that is already display text changes nothing.
 */
function normalizeFormatting(text: string): string {
  return text.normalize("NFC").replace(WHITESPACE_RUN, " ").trim();
}

/**
 * The presentation form of an author mention: safe to show, safe to compare
 * against, and still recognisably what the source wrote.
 *
 * Reads HTML character references ONCE (`decodeHTMLEntities` — single pass, so
 * `&amp;lt;` becomes the text `&lt;` and stays that), then applies canonical
 * composition (NFC), collapses whitespace runs and trims. Notably it does NOT
 * title-case, expand initials, reorder components, strip accents or
 * transliterate — every one of those would make the label a claim about the
 * name rather than a rendering of it.
 *
 * Takes STORED text. Its result is display text, which must never be passed
 * back in: that would be a second reading. Key display text with
 * `authorDisplayKey`.
 *
 * NFC is composition, not accent removal: `Jose` + combining acute and the
 * precomposed `José` become the same string; `Jose Garcia` stays a different
 * name.
 *
 * Returns `""` when the mention carries no usable content, which is how callers
 * recognise an empty author slot.
 */
export function normalizeAuthorDisplay(raw: string | null | undefined): string {
  if (!raw) return "";
  const decoded = decodeHTMLEntities(raw) ?? raw;
  return normalizeFormatting(decoded);
}

/**
 * Folds one code point into its comparison form: case, then the typographic
 * quote/dash equivalences and the sigma family.
 *
 * Lowercasing can expand one code point into several (U+0130 → `i` + combining
 * dot above), so this returns a string. It is applied after NFC, so canonically
 * equivalent inputs have already converged on the same code points.
 */
function foldCharacter(character: string): string {
  const lowered = character.toLowerCase();
  if (APOSTROPHES.has(lowered)) return "'";
  if (DASHES.has(lowered)) return "-";
  if (lowered === FINAL_SIGMA) return MEDIAL_SIGMA;
  return lowered;
}

/** Folds a whole token into its comparison form, code point by code point. */
function foldForComparison(token: string): string {
  let folded = "";
  // `for…of` iterates code points, so surrogate pairs survive intact.
  for (const character of token) folded += foldCharacter(character);
  return folded;
}

/**
 * Comparison key for an already display-normalized mention.
 *
 * Order matters, and this is the order:
 *
 *   1. the display form has already been decoded, NFC-composed, whitespace-
 *      collapsed and trimmed;
 *   2. split into tokens — whitespace runs are already single spaces, so this
 *      is exact;
 *   3. classify and strip the standalone initial's period, **on the display
 *      token**;
 *   4. only then fold for comparison;
 *   5. rejoin.
 *
 * Steps 3 and 4 cannot be swapped. Case folding may expand one letter into
 * several code points — `İ` (U+0130) lowercases to `i` + COMBINING DOT ABOVE —
 * so a token that *is* exactly one letter plus a period stops looking like one
 * the moment it is folded, and `İ. Yılmaz` would split away from `İ Yılmaz`.
 * The rule is about the letter the source wrote, not about how many code points
 * it happens to fold into, and stating it in that order keeps it correct for
 * any other letter that gains a multi-code-point mapping later.
 *
 * The same argument is why NFC belongs in the display form (step 1): a
 * decomposed `É.` is two code points plus a period until it is composed.
 *
 * Folding per token rather than over the whole string changes nothing else —
 * no fold produces or consumes a space, and case folding is already per code
 * point, so the sigma family stays context-independent.
 */
function keyFromDisplay(display: string): string {
  if (!display) return "";

  return display
    .split(" ")
    .map((token) => foldForComparison(token.replace(STANDALONE_INITIAL, "$1")))
    .join(" ");
}

/**
 * The canonical comparison key for one author mention, from its STORED text.
 *
 * Two mentions share a key exactly when they are formatting-equivalent. They do
 * NOT share a key when one abbreviates, omits or reorders name components — see
 * the module header for why that is the point rather than a limitation.
 *
 * Reads the stored text once, like `normalizeAuthorDisplay`. Never pass it
 * display text — use `authorDisplayKey` for that.
 *
 * `""` means "no usable author mention" (empty, whitespace-only, or absent) and
 * such mentions are excluded from grouping and counting entirely.
 */
export function authorMentionKey(raw: string | null | undefined): string {
  return keyFromDisplay(normalizeAuthorDisplay(raw));
}

/**
 * The comparison key for text that is ALREADY display text — a label shown on
 * screen, an alias or linked spelling as displayed, a query read literally.
 *
 * Applies the same formatting normalization and fold as `authorMentionKey`, and
 * never reads character references: the text has had its one reading, so a
 * `&lt;` in it is compared as the four characters it is. For any stored text
 * `s`, `authorDisplayKey(normalizeAuthorDisplay(s)) === authorMentionKey(s)`.
 */
export function authorDisplayKey(display: string | null | undefined): string {
  if (!display) return "";
  return keyFromDisplay(normalizeFormatting(display));
}

/** Stored author text after its one reading: what to show, and how to compare it. */
export interface InterpretedAuthorText {
  /** Display text, as `normalizeAuthorDisplay` returns it. `""` for a blank slot. */
  display: string;
  /** Comparison key of `display`, folded without a second reading. */
  key: string;
}

/**
 * Reads stored author text once and returns both representations derived from
 * that reading. For callers that keep both, so the key can never be derived
 * from the display text by reading it again.
 */
export function interpretAuthorText(raw: string | null | undefined): InterpretedAuthorText {
  const display = normalizeAuthorDisplay(raw);
  return { display, key: keyFromDisplay(display) };
}

/** One canonical author mention, with the source spelling chosen to represent it. */
export interface AuthorMentionEntry {
  /** Canonical comparison key. Internal — never shown to the user. */
  key: string;
  /** Display-normalized first source spelling encountered for this key. */
  label: string;
  /** Documents containing at least one mention with this key. */
  documentCount: number;
}

/**
 * Groups author mentions across documents into one entry per canonical key.
 *
 * The representative label is the first non-empty mention encountered in the
 * caller's document order, display-normalized — a real source spelling, with
 * its casing, initials, periods, punctuation and accents intact. Which of two
 * equivalent spellings wins is therefore stable for a given input and does not
 * depend on any judgement about which spelling is "better".
 *
 * `documentCount` counts documents, not mentions: a paper whose author array
 * happens to contain two equivalent spellings still counts once.
 *
 * Linear in the total number of mentions — one key per mention, `Map`/`Set`
 * lookups, no pairwise comparison.
 */
export function indexAuthorMentions(
  documents: ReadonlyArray<readonly string[] | null | undefined>,
): AuthorMentionEntry[] {
  const entries = new Map<string, AuthorMentionEntry>();

  for (const mentions of documents) {
    if (!mentions) continue;
    const seenInDocument = new Set<string>();

    for (const mention of mentions) {
      const { display: label, key } = interpretAuthorText(mention);
      if (!label) continue;

      let entry = entries.get(key);
      if (!entry) {
        entry = { key, label, documentCount: 0 };
        entries.set(key, entry);
      }
      if (!seenInDocument.has(key)) {
        seenInDocument.add(key);
        entry.documentCount += 1;
      }
    }
  }

  return Array.from(entries.values());
}

/**
 * The comparison keys one search query is read as. Compute it once per query.
 *
 * A query is the user's own text, and whether they typed what the screen shows
 * or a stored, escaped spelling cannot be known — `A &lt; B` may be the literal
 * text of a label or the escaped form of `A < B`. So a query is read in exactly
 * two ways:
 *
 *   1. **literally**, as display text with no reading (`authorDisplayKey`):
 *      typing a label exactly as shown always finds it;
 *   2. **once**, as stored text is read (`authorMentionKey`): pasting a stored
 *      or escaped spelling such as `Garc&#xED;a` still finds `García`.
 *
 * Never more than once, and never repeatedly until the text stops changing.
 * The second key is omitted when both readings agree, which is the case for
 * any query without a character reference.
 *
 * A blank reading — an empty or whitespace-only query, or one whose single
 * reading is only whitespace, such as `&nbsp;` — yields the empty key, which
 * every key contains. An untouched search box therefore matches everything, as
 * it always has.
 *
 * Search only narrows a list. Reading a query two ways can show an extra option
 * (typing `A &lt; B` lists the option displayed as `A &lt; B` and also the one
 * displayed as `A < B`); it never changes grouping, counts, candidates or what a
 * selection means.
 */
export function authorQueryKeys(search: string | null | undefined): string[] {
  const literal = authorDisplayKey(search);
  const interpreted = authorMentionKey(search);
  return literal === interpreted ? [literal] : [literal, interpreted];
}

/**
 * Whether a comparison key contains any reading of a query — substring
 * semantics, so a fragment still narrows the list. `queryKeys` comes from
 * `authorQueryKeys`; `key` is compared as it is and never read.
 */
export function authorKeyMatchesQuery(key: string, queryKeys: readonly string[]): boolean {
  return queryKeys.some((needle) => key.includes(needle));
}

/**
 * Search matcher for a selector whose search terms are comparison KEYS, not
 * text — Analytics' Target Authors, which supplies each option's keys. The keys
 * were derived once, from the right representation, when the option was built;
 * only the query is read here.
 */
export function authorKeySearchMatches(key: string, search: string): boolean {
  return authorKeyMatchesQuery(key, authorQueryKeys(search));
}

/**
 * Whether an author label matches a search query, comparing canonical forms.
 *
 * `label` is DISPLAY text — what the user sees — and is keyed with
 * `authorDisplayKey`, never read again; the query is read as `authorQueryKeys`
 * describes. Substring semantics, so a fragment still narrows the list, and a
 * user who types `Stuart M. Phillips` finds the option displayed as `Stuart M
 * Phillips`, and vice versa: a grouped option must be reachable by any spelling
 * that groups into it, or grouping would hide authors from search.
 *
 * A blank query matches everything, which is what an untouched search box means.
 */
export function authorSearchMatches(label: string, search: string): boolean {
  return authorKeyMatchesQuery(authorDisplayKey(label), authorQueryKeys(search));
}
