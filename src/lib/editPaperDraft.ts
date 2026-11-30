import type { Paper, PaperWithTags } from "@/types/database";

/**
 * Edit Paper's draft baseline and the changes a Save may write
 * (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B).
 *
 * Saving used to send every field the form shows, rebuilt from the text in the
 * inputs. The form turns each list into one comma-separated string, and the old
 * Save split that string again at every comma. So an author stored as
 * "Müller, Jan" came back as two authors, "Müller" and "Jan". That happened on
 * every Save, even one that changed only Notes: the author array then differed
 * from the stored one, so the update replaced the structured author provenance
 * (ORCIDs included) and the database cleared the paper's author-identity links.
 * The same full-snapshot write also sent the abstract when it had not loaded,
 * and every column and Tag/Project set as they were when the dialog opened.
 *
 * The rule now: a Save writes only what the user changed in this editing
 * session. Each field has a baseline, the text the form showed when the
 * session began. A field is sent only when the value the old Save would write
 * from the draft differs from the value it would write from that baseline:
 *
 *   - untouched fields are omitted, so the stored value is never rebuilt from
 *     the form's text. This is what keeps commas inside names, Unicode,
 *     entity-looking text and order exactly as stored;
 *   - a field edited and then restored is omitted too, and so is an edit that
 *     does not change what would be written (a trailing space in a list);
 *   - a genuine edit is converted exactly as before, so validation and
 *     conversion are unchanged: lists split at commas, empty text becomes
 *     `null`, Year goes through `parseInt`;
 *   - a deliberately emptied list or Tag/Project set is sent as `[]`, and a
 *     deliberately cleared nullable field as `null`.
 *
 * A Save can fail after part of it was stored: `updatePaper` makes up to three
 * separate writes (the `papers` UPDATE, then the Tag and Project setters), and
 * after a failure the client rolls back its cache, not the database. So the
 * fields a failed Save tried to write are "unconfirmed": the next Save writes
 * them again from what the form shows, even where that equals the baseline,
 * rather than trust a baseline the database may no longer hold. That also
 * covers a session opened on the optimistic row of a Save still in flight.
 * An unconfirmed list the user did not edit (or restored to its opening text)
 * is written back as the array it was stored as, never re-split from the text
 * (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C):
 *   - authors: `updatePaper` first reads the authors the paper has stored. If
 *     they already are that array, nothing is written, so their provenance and
 *     identity links stay. Otherwise the array is written with rebuilt
 *     provenance, as for any author edit; the provenance and links the failed
 *     attempt replaced are not recovered. If the read fails, nothing is written
 *     and the Save fails;
 *   - keywords: written exactly as stored. Dashboard's synonym pass applies to
 *     an edited list only, so it cannot turn a restoration into another list.
 *
 * The comma-separated editor itself is unchanged and stays ambiguous: a
 * GENUINE edit of the authors or keywords text is still split at every comma,
 * so editing a list that holds "Last, First" names still splits those names.
 */

/** The text each editable paper column shows in the form. */
export interface EditPaperFormFields {
  title: string;
  authors: string;
  year: string;
  journal: string;
  pmid: string;
  doi: string;
  studyType: string;
  statisticalMethods: string;
  keywords: string;
  driveUrl: string;
  pubmedUrl: string;
  tldr: string;
  notes: string;
}

/** Everything the form edits except the abstract, which loads separately. */
export interface EditPaperSnapshot {
  fields: EditPaperFormFields;
  tagIds: readonly string[];
  projectIds: readonly string[];
}

/** A session's baseline: the snapshot it opened with, plus the lists as stored. */
export interface EditPaperBaseline extends EditPaperSnapshot {
  /**
   * The arrays exactly as the paper held them. The form's comma-joined text
   * cannot reproduce them, so an unconfirmed list the user did not edit is
   * written back from these, never re-split from the text.
   */
  stored: { authors: readonly string[]; keywords: readonly string[] };
}

/**
 * Whether this session knows the paper's saved abstract.
 *
 * The paper list does not carry the abstract, so it is read on demand and is
 * unknown until that read succeeds. An unknown abstract is never written: its
 * field cannot be edited, and Save omits it.
 */
export type EditAbstractBaseline =
  | { readonly known: false }
  | { readonly known: true; readonly value: string | null };

/** The columns Edit Paper may write, plus the two assignment sets: what `updatePaper` receives. */
export type EditPaperWrite = Partial<
  Pick<
    Paper,
    | "title"
    | "authors"
    | "year"
    | "journal"
    | "pmid"
    | "doi"
    | "abstract"
    | "study_type"
    | "statistical_methods"
    | "keywords"
    | "drive_url"
    | "pubmed_url"
    | "tldr"
    | "notes"
  >
> & {
  tagIds?: string[];
  projectIds?: string[];
};

/** One Save's changes, as the dialog hands them to `onSave`. */
export type EditPaperChanges = EditPaperWrite & {
  /**
   * `keywords` is the list as it was stored, written back after a failed Save
   * (the user did not edit it). It is written exactly as it is: no synonym
   * mapping, no merging of spellings. Never sent to the database:
   * `prepareEditPaperUpdate` removes it.
   */
  keywordsAsStored?: true;
};

/** The form's list parsing, unchanged: split at every comma, trim, drop empties. */
export function parseCommaList(text: string): string[] {
  return text.split(",").map((item) => item.trim()).filter(Boolean);
}

/** The text the form shows for `paper` when an editing session begins. */
export function editFormFieldsFromPaper(paper: PaperWithTags): EditPaperFormFields {
  return {
    title: paper.title,
    authors: paper.authors.join(", "),
    year: paper.year?.toString() || "",
    journal: paper.journal || "",
    pmid: paper.pmid || "",
    doi: paper.doi || "",
    studyType: paper.study_type || "",
    statisticalMethods: paper.statistical_methods || "",
    keywords: paper.keywords.join(", "),
    driveUrl: paper.drive_url || "",
    pubmedUrl: paper.pubmed_url || "",
    tldr: paper.tldr || "",
    notes: paper.notes || "",
  };
}

/** The whole baseline for one editing session, abstract excepted. */
export function editBaselineFromPaper(paper: PaperWithTags): EditPaperBaseline {
  return {
    fields: editFormFieldsFromPaper(paper),
    tagIds: paper.tags.map((tag) => tag.id),
    projectIds: paper.projects.map((project) => project.id),
    stored: { authors: [...paper.authors], keywords: [...paper.keywords] },
  };
}

/**
 * The abstract the paper object itself reliably carries, if any.
 *
 * List rows do not carry `abstract` at all (`undefined`). A row the client has
 * just written does: the optimistic update copies the saved value onto it. That
 * value is used only when it agrees with `has_abstract` (`abstract IS NOT NULL`,
 * a stored generated column). A `null` next to `has_abstract: true` is not
 * proof the paper has no abstract, so the dialog waits for the read instead.
 */
export function abstractCarriedByPaper(
  paper: Pick<PaperWithTags, "abstract" | "has_abstract">,
): { value: string | null } | null {
  if (paper.abstract === undefined) return null;
  if (typeof paper.has_abstract === "boolean" && (paper.abstract !== null) !== paper.has_abstract) {
    return null;
  }
  return { value: paper.abstract };
}

/** The parts of a `useAbstract` result this module reads. Absent flags read as false. */
export interface AbstractQueryView {
  data: string | null | undefined;
  isLoading?: boolean;
  isError?: boolean;
  isFetching?: boolean;
  /** A read that is waiting to run: offline, or a retry held while the tab is hidden. */
  isPaused?: boolean;
  isStale?: boolean;
  /**
   * TanStack's "a read has landed since this observer started observing this
   * key". The dialog's observer moves to a paper's key when an editing session
   * opens on it (the key is `null` while closed), so this means: read during
   * this session. Counted in updates, not taken from a clock.
   */
  isFetchedAfterMount?: boolean;
}

export type EditAbstractLoad =
  /** Not known yet. `refetch` asks the caller to re-read a cached value that contradicts the paper. */
  | { readonly kind: "pending"; readonly refetch: boolean }
  /** Not loaded, and no read is running or waiting: it failed, or cannot run (no user). */
  | { readonly kind: "failed" }
  /** Known. `null` means the paper has no abstract. */
  | { readonly kind: "loaded"; readonly value: string | null };

/**
 * Decide what the on-demand abstract read means for this editing session.
 *
 * The read is cached with `staleTime: Infinity`, so a cached value can predate
 * a change made elsewhere — a duplicate merge, for one, can fill the abstract
 * of a paper whose cached value is still `null`. Hence:
 *
 *   - "a read is running" includes one that is paused (offline, or a retry held
 *     while the tab is hidden): it will run, so it is waited for, never
 *     replaced by another read;
 *   - nothing cached: pending while a read runs, otherwise failed (the read
 *     failed, or cannot run without a user);
 *   - a cached value that was invalidated, or whose last re-read failed: it is
 *     known to be out of date, so it is never used. Pending while a read runs,
 *     failed otherwise;
 *   - a cached value that contradicts the paper's `has_abstract`, read before
 *     this session began: pending, and the caller re-reads it once;
 *   - otherwise: loaded. A value read during this session is used even if the
 *     list's `has_abstract` disagrees: it is the newer of the two.
 */
export function resolveEditAbstract(query: AbstractQueryView, hasAbstract: boolean | undefined): EditAbstractLoad {
  const { data } = query;
  const reading = query.isLoading === true || query.isFetching === true || query.isPaused === true;
  if (data === undefined || query.isStale || query.isError) {
    return reading ? { kind: "pending", refetch: false } : { kind: "failed" };
  }

  const readThisSession = query.isFetchedAfterMount === true;
  const contradictsPaper = typeof hasAbstract === "boolean" && (data !== null) !== hasAbstract;
  if (contradictsPaper && !readThisSession) {
    return { kind: "pending", refetch: !reading };
  }
  return { kind: "loaded", value: data };
}

function listsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

/** Tag and Project assignments are sets: order and repetition carry no meaning. */
export function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

const orNull = (text: string): string | null => text || null;
const toYear = (text: string): number | null => (text ? parseInt(text) : null);

/** Each scalar column: its form field and the conversion the old Save applied. */
const SCALAR_COLUMNS = [
  ["title", "title", (text: string) => text],
  ["year", "year", toYear],
  ["journal", "journal", orNull],
  ["pmid", "pmid", orNull],
  ["doi", "doi", orNull],
  ["study_type", "studyType", orNull],
  ["statistical_methods", "statisticalMethods", orNull],
  ["drive_url", "driveUrl", orNull],
  ["pubmed_url", "pubmedUrl", orNull],
  ["tldr", "tldr", orNull],
  ["notes", "notes", orNull],
] as const satisfies ReadonlyArray<
  readonly [keyof EditPaperChanges, keyof EditPaperFormFields, (text: string) => unknown]
>;

const LIST_COLUMNS = [
  ["authors", "authors"],
  ["keywords", "keywords"],
] as const satisfies ReadonlyArray<readonly [keyof EditPaperChanges, keyof EditPaperFormFields]>;

/**
 * The changes one Save should write: what differs from the session's baseline,
 * plus every unconfirmed field. Returns `{}` when there is nothing to write.
 *
 * @param abstract the session's abstract baseline and the abstract field's
 *   text. An unknown baseline is never written, whatever the text says.
 * @param unconfirmed what earlier failed Saves tried to write. Each of those
 *   fields is written again from the form; a list the user did not edit, from
 *   its stored array. See the module comment for what happens to each list.
 */
export function buildEditPaperChanges(
  baseline: EditPaperBaseline,
  draft: EditPaperSnapshot,
  abstract: { baseline: EditAbstractBaseline; draft: string },
  unconfirmed: EditPaperChanges = {},
): EditPaperChanges {
  const changes: Record<string, unknown> = {};

  for (const [column, field, convert] of SCALAR_COLUMNS) {
    const next = convert(draft.fields[field]);
    if (column in unconfirmed || !Object.is(next, convert(baseline.fields[field]))) changes[column] = next;
  }

  for (const [column, field] of LIST_COLUMNS) {
    const next = parseCommaList(draft.fields[field]);
    if (!listsEqual(next, parseCommaList(baseline.fields[field]))) {
      changes[column] = next;
      continue;
    }
    if (!(column in unconfirmed)) continue;
    changes[column] = [...baseline.stored[column]];
    if (column === "keywords") changes.keywordsAsStored = true;
  }

  if (abstract.baseline.known) {
    const next = orNull(abstract.draft);
    if ("abstract" in unconfirmed || next !== orNull(abstract.baseline.value ?? "")) changes.abstract = next;
  }

  if ("tagIds" in unconfirmed || !sameIdSet(draft.tagIds, baseline.tagIds)) changes.tagIds = [...draft.tagIds];
  if ("projectIds" in unconfirmed || !sameIdSet(draft.projectIds, baseline.projectIds)) {
    changes.projectIds = [...draft.projectIds];
  }

  return changes as EditPaperChanges;
}

/** True when `changes` would write anything at all. */
export function hasEditPaperChanges(changes: EditPaperChanges): boolean {
  return Object.keys(changes).length > 0;
}

/**
 * Dashboard's keyword canonicalization for an edited keyword list, unchanged:
 * map each keyword through the synonym pool, then drop case-insensitive
 * repeats, keeping the first.
 */
export function applyKeywordSynonyms(
  keywords: readonly string[],
  synonymLookup: Readonly<Record<string, string>>,
): string[] {
  const seen = new Set<string>();
  return keywords
    .map((keyword) => synonymLookup[keyword.toLowerCase()] || keyword)
    .filter((keyword) => {
      const lower = keyword.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
}

/**
 * What Dashboard hands `updatePaper` for an Edit Paper Save. Only a keyword
 * list the user actually edited is canonicalized. An untouched list is absent,
 * so it is neither rebuilt nor rewritten, and a stored list written back after
 * a failed Save (`keywordsAsStored`) is written exactly as it was stored.
 */
export function prepareEditPaperUpdate(
  changes: EditPaperChanges,
  synonymLookup: Readonly<Record<string, string>>,
): EditPaperWrite {
  if (changes.keywordsAsStored) {
    const write: EditPaperChanges = { ...changes };
    delete write.keywordsAsStored;
    return write;
  }
  if (changes.keywords === undefined) return changes;
  return { ...changes, keywords: applyKeywordSynonyms(changes.keywords, synonymLookup) };
}
