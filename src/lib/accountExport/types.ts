import type { Database } from "@/integrations/supabase/types";

/**
 * PFA-C02 — full account data export (audit Option A, complete data portability).
 *
 * This module is the **single central definition** of the export contract:
 * which categories exist, where each one lands inside the archive, which
 * columns are read, and which columns are deliberately never read. Everything
 * else (the fetch layer, the manifest builder, the archive builder, the tests)
 * derives from the constants here, so a future refactor cannot silently drop a
 * category — the completeness test compares the produced archive against
 * `ACCOUNT_EXPORT_CATEGORIES`.
 *
 * Scope boundary: this is the signed-in user's own **content, organization,
 * attachments, and non-secret profile data**. Commercial/infrastructure tables
 * are intentionally out of scope — see `ACCOUNT_EXPORT_EXCLUDED_TABLES`.
 */

type Tables = Database["public"]["Tables"];

/** Archive format identifier written into `manifest.json`. */
export const ACCOUNT_EXPORT_FORMAT = "paperlume-account-export" as const;

/**
 * Archive format version. Bump when the archive layout or the meaning of an
 * existing file changes in a way a reader must notice. Adding a new category
 * file is additive; removing or reshaping one is not.
 */
/**
 * Bumped 1 → 2 for structured authorship provenance.
 *
 * `data/papers.json` gains a persisted `author_provenance` field on every paper
 * object. That is a change to the shape of an existing archive file, which the
 * contract above says a reader must be able to notice — a v1 reader parsing a
 * v2 archive would silently discard it. Adding a whole new category file would
 * have been additive; reshaping `papers` is not.
 *
 * DELIBERATELY STILL 2 FOR AUTHOR-IDENTITY-RESOLUTION-001C.
 *
 * 001C adds four whole new category files — `data/author-identities`,
 * `-aliases`, `-links` and `-merges`, at their registry paths — and reshapes
 * nothing. No existing file gains, loses or redefines a field: `papers.json` is
 * byte-for-byte what a v2 reader already expects, and the four new files are
 * additions a v2 reader will simply not look for.
 *
 * That is precisely the case the rule two paragraphs above resolves — "adding a
 * new category file is additive; removing or reshaping one is not" — and the
 * 1 → 2 rationale states the same boundary from the other side, in as many
 * words: *"Adding a whole new category file would have been additive; reshaping
 * `papers` is not."* A bump here would therefore contradict the contract it was
 * meant to honour, and would falsely tell every existing reader that something
 * it already parses has changed meaning.
 *
 * `manifest.json` does gain four entries under `categories`, because the
 * manifest enumerates whatever categories exist. That is inherent to adding a
 * category at all, so it cannot be the thing that makes an addition
 * non-additive without making the rule self-contradictory; `categories` is a
 * map keyed by category name, and a reader indexing the keys it knows is
 * unaffected by new ones.
 *
 * DELIBERATELY STILL 2 FOR AI-MODEL-SELECTION-001A.
 *
 * Same case, one file smaller: `data/user_ai_preferences.json` is a whole new
 * category, and no existing file gains, loses or redefines a field. A v2 reader
 * parsing a v2-plus-one-category archive finds everything it already expects,
 * byte-for-byte, and simply does not look for the new file. `manifest.json`
 * gains one entry under `categories`, which — per the 001C reasoning above — is
 * inherent to adding a category at all and therefore cannot be what makes an
 * addition non-additive.
 *
 * BUMPED 2 -> 3 FOR AI-MULTI-PROVIDER-001C.
 *
 * This one IS a reshape, and the rule above decides it in one line:
 * `data/user_ai_preferences.json` gains a `preferred_reasoning_level` field on
 * the preference object. No new category file, no new directory — an EXISTING
 * archive file changes shape, which is exactly what "removing or reshaping one
 * is not [additive]" names.
 *
 * It matters here for a reason the 1 -> 2 bump shares: a v2 reader parsing a v3
 * archive would silently discard the field, and the field is a setting the user
 * chose. Worse, the omission is indistinguishable from its most common value —
 * `null` means Automatic, so an archive that dropped the key and an archive
 * from a user on Automatic would read identically. A reader has to be able to
 * tell "this export predates reasoning" from "this user is on Automatic", and
 * the version is the only thing that can tell it.
 *
 * DELIBERATELY STILL 3 FOR EVIDENCE-RECORDS-001A1.
 *
 * The study-record foundation adds eight whole new category files — the
 * `data/evidence_*.json` collections — and reshapes nothing: no existing file
 * gains, loses or redefines a field. That is the additive case the rule above
 * decides, exactly as it was for 001C's four identity files; `manifest.json`
 * gains eight `categories` entries, which is inherent to adding a category.
 *
 * The next bump belongs to the next change that alters an existing file.
 */
export const ACCOUNT_EXPORT_VERSION = 3 as const;

/** Root-relative path of the manifest inside the archive. */
export const MANIFEST_PATH = "manifest.json";

/** Directory holding every JSON category file. */
export const DATA_DIR = "data";

/** Directory holding attachment binaries. */
export const ATTACHMENTS_DIR = "attachments";

/** Private Storage bucket holding attachment binaries. */
export const ATTACHMENTS_BUCKET = "attachments";

/**
 * Collection categories — each is a JSON array at `data/<key>.json`, present
 * even when the collection is empty (`[]`).
 *
 * `papers` carries per-paper **notes** in its `notes` column; notes are not a
 * separate table in the current schema and therefore not a separate file.
 */
export const ACCOUNT_EXPORT_COLLECTIONS = [
  "papers",
  "projects",
  "paper_projects",
  "tags",
  "paper_tags",
  "filter_presets",
  "keyword_pool",
  "synonym_pool",
  "study_type_pool",
  "keyword_exclusion_pool",
  "study_type_exclusion_pool",
  "paper_attachments",
  // AUTHOR-IDENTITY-RESOLUTION-001C. Four durable datasets, each its own file.
  //
  // These are decisions the user made by hand — which mentions are the same
  // person, what that person is called, which names also belong to them, which
  // identities are one cluster — and they are not reconstructible from anything
  // else in the archive. `papers.authors` records what a source wrote; nothing
  // in it says that two spellings are one researcher. Leaving them out would
  // make the "full account export" lossy in exactly the way it exists to
  // prevent, so all four travel, including the merge edges whose absence would
  // silently un-merge every cluster.
  "author_identities",
  "author_identity_aliases",
  "author_identity_links",
  "author_identity_merges",
  // EVIDENCE-RECORDS-001A1. Study records: the user's own structured reading of
  // their papers — studies, which papers report them, saved copies of the
  // abstracts they quoted, groups, outcomes, recorded values and missing-value
  // states, the sources each value cites or was checked against, and the
  // history of every change. None of it is reconstructible from anything else
  // in the archive, so all eight travel from the moment a row can exist —
  // including the copies (a superseded copy is still the text a quote points
  // at) and the history (001 Q6).
  "evidence_studies",
  "evidence_study_reports",
  "evidence_source_snapshots",
  "evidence_arms",
  "evidence_outcomes",
  "evidence_field_values",
  "evidence_field_anchors",
  "evidence_events",
] as const;

/**
 * Singleton categories — each is a single JSON value at `data/<key>.json`.
 * `profile` is an object when the row exists and `null` when it does not; the
 * file is always present.
 *
 * `user_ai_preferences` (AI-MODEL-SELECTION-001A) is a singleton rather than a
 * collection because `user_id` is that table's PRIMARY KEY: at most one row per
 * user is a schema property, not a convention. Its value is the preference
 * object when the user has saved a choice and `null` when they have not — and
 * `null` is meaningful rather than empty, since no preference is exactly what
 * "use Paperlume's system default" looks like.
 */
export const ACCOUNT_EXPORT_SINGLETONS = ["profile", "user_ai_preferences"] as const;

export type AccountExportCollectionKey = (typeof ACCOUNT_EXPORT_COLLECTIONS)[number];
export type AccountExportSingletonKey = (typeof ACCOUNT_EXPORT_SINGLETONS)[number];
export type AccountExportCategoryKey =
  | AccountExportCollectionKey
  | AccountExportSingletonKey;

/** Every category key, in a stable documented order. */
export const ACCOUNT_EXPORT_CATEGORIES: readonly AccountExportCategoryKey[] = [
  ...ACCOUNT_EXPORT_SINGLETONS,
  ...ACCOUNT_EXPORT_COLLECTIONS,
];

/** Archive path of a category's JSON file. Deterministic, one rule for all. */
export function categoryArchivePath(key: AccountExportCategoryKey): string {
  return `${DATA_DIR}/${key}.json`;
}

/** Every JSON path the archive must contain, manifest included. */
export const EXPECTED_ARCHIVE_JSON_PATHS: readonly string[] = [
  MANIFEST_PATH,
  ...ACCOUNT_EXPORT_CATEGORIES.map(categoryArchivePath),
];

/**
 * Tables deliberately **out of PFA-C02 scope**. Listed explicitly (not merely
 * omitted) so the boundary is reviewable, and asserted by test so a future
 * "export everything with a user_id" refactor fails loudly.
 *
 * Exclusion here has exactly two admissible reasons, and neither is "not yet":
 *
 * 1. **Not user-authored account content.** Commercial entitlement internals,
 *    server-only accounting and authorization metadata. Exporting these would
 *    leak implementation and security internals rather than improve
 *    portability.
 * 2. **Not account data at all.** Global product metadata that is identical for
 *    every user and belongs to nobody.
 *
 * A table holding data the user authored belongs in the archive from the moment
 * it can hold a row — not from the moment a UI makes it convenient to create
 * one. "There is no screen for it yet" is not an exclusion reason: an
 * authenticated write surface is an authenticated write surface, and an export
 * that silently omits what one of them wrote is exactly the failure this
 * contract exists to prevent.
 */
export const ACCOUNT_EXPORT_EXCLUDED_TABLES = [
  // (1) Commercial / accounting / authorization internals.
  "internal_user_access",
  // PAPERLUME-AI-RESEARCH-ASSISTANT-001B (C65). `assistant_pilot_members` is
  // authorization metadata of the same kind: an operator's note that this
  // account may use an internal pilot, and when it was added. The user authors
  // nothing in it and can only read their own row. It cascades with the account
  // (pinned by suite 008) and appears in the privacy inventory.
  "assistant_pilot_members",
  "subscriptions",
  "subscription_events",
  "usage_counters",
  "usage_credits",
  "user_entitlements",
  "user_storage_usage",
  // ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001. `attachment_cleanup_queue` holds
  // Storage object keys whose metadata has ALREADY been deleted — the durable
  // record that a binary the user removed should not still exist. It is
  // server-maintained in exactly the sense `user_storage_usage` above is: no
  // client may INSERT or UPDATE it (there is no policy and no grant), every row
  // is written by a SECURITY DEFINER RPC as a consequence of a deletion, and a
  // row's whole content is a path plus why it is queued.
  //
  // It is therefore excluded under reason (1), not deferred. Exporting it would
  // hand the user internal cleanup bookkeeping about files they deleted, and
  // would describe attachments the archive itself — correctly — does not
  // contain. Note the second admissible reason does NOT apply: this IS the
  // user's own account state, it is user-scoped, and it cascades on account
  // deletion like every other owned table (pinned by suite 008). Exclusion from
  // the portability archive is not exclusion from deletion or privacy
  // accounting.
  "attachment_cleanup_queue",
  // ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001-CORRECTION-02.
  // `attachment_cleanup_tombstone` is the same kind of state and a step further
  // from the user: it records that one uploaded Storage object was finalized as
  // garbage, and it is kept AFTER the cleanup queue row for it has been
  // acknowledged, so a duplicated upload finalization cannot create metadata for
  // a binary that is already gone. No client role holds any privilege on it and
  // it has no policy of any kind — it exists purely to constrain what the server
  // will do next.
  //
  // Excluded under reason (1). Exporting it would hand the user a list of upload
  // attempts that failed, described only by an internal Storage key, about files
  // the archive correctly does not contain. As above, this is NOT an exclusion
  // from deletion or privacy accounting: it is user-scoped, it appears in the
  // privacy inventory, and it cascades with the account (pinned by suite 008).
  "attachment_cleanup_tombstone",
  // AI-MULTI-PROVIDER-001D. `ai_provider_usage_events` is server-written
  // operational accounting — which provider and model served an AI request, how
  // many provider attempts it took, the token counts the provider reported and a
  // list-price cost estimate — excluded under reason (1), like `usage_counters`.
  // It holds no content the user authored and nothing a browser can read: no
  // client role has any privilege on it, so the export (which reads through the
  // user's own session) could not include it without a new read path. It IS
  // user-associated data, so this is not an exclusion from deletion (it cascades
  // with the account, pinned by suite 008) nor from privacy accounting (it is in
  // the privacy inventory). Whether a subject-access request must include it is
  // an owner/legal question recorded in the privacy audit, not settled here.
  "ai_provider_usage_events",
  // PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66). `assistant_requests` is what lets
  // the server run a paid request of Ask PaperLume once and not twice: an id the
  // browser made up, one the server made up for the attempt to answer it, a keyed
  // hash of the request, how it ended, whether its unit of the AI quota went back,
  // and when. Excluded under reason (1): it is an
  // operational record, it holds no words of the user, the hash cannot be turned
  // back into them, and a row expires after 24 hours. No role has any privilege
  // on it, so the export (which reads through the user's own session) could not
  // include it. It IS user-associated data, so this is not an exclusion from
  // deletion (it cascades with the account, pinned by suite 008) nor from privacy
  // accounting.
  "assistant_requests",

  // (2) AI-MODEL-SELECTION-001A. The approved-model catalog is global product
  // metadata with no `user_id` — the same rows for every account, authored by
  // Paperlume and changed only by migration. It is not this user's data in any
  // sense, so it is permanently out of scope. The user's own choice *among*
  // those models is a different thing entirely, and it IS exported: see the
  // `user_ai_preferences` singleton above.
  "ai_model_catalog",
] as const;

/* -------------------------------------------------------------------------
 * profiles — explicit safe-field whitelist
 * ---------------------------------------------------------------------- */

/**
 * The **only** `profiles` columns the export query selects.
 *
 * `pubmed_api_key` is a user-supplied credential. It is excluded at the
 * **query** level, not at serialization time, so the secret never enters
 * application memory on the export path at all. Never replace this with
 * `select("*")`.
 */
export const SAFE_PROFILE_COLUMNS = [
  "id",
  "user_id",
  "email",
  "display_name",
  "created_at",
  "updated_at",
] as const;

/** Deliberately never selected from `profiles`. */
export const EXCLUDED_PROFILE_COLUMNS = ["pubmed_api_key"] as const;

export type SafeProfileColumn = (typeof SAFE_PROFILE_COLUMNS)[number];

/** The exported profile shape — a whitelist projection, never a Supabase `User`. */
export type SafeExportProfile = Pick<Tables["profiles"]["Row"], SafeProfileColumn>;

/**
 * Compile-time exhaustiveness guard: every `profiles` column is either
 * whitelisted or explicitly excluded. Adding a column to the table without
 * classifying it here fails `npm run typecheck`, forcing a deliberate
 * safe/secret decision instead of a silent omission or a silent leak.
 */
export type ProfileColumnsAreClassified = Exclude<
  keyof Tables["profiles"]["Row"],
  SafeProfileColumn | (typeof EXCLUDED_PROFILE_COLUMNS)[number]
> extends never
  ? true
  : never;

/* -------------------------------------------------------------------------
 * papers — explicit column list
 * ---------------------------------------------------------------------- */

/**
 * Columns selected for `papers`. Listed explicitly rather than `select("*")`
 * so the export contract is stable and reviewable, and so a future column
 * carrying a secret cannot join the export by default.
 *
 * Every stored value is exported verbatim — nulls, arrays, JSONB objects,
 * timestamps, identifiers, structured publication provenance
 * (`raw_publication_types`), AI-analysis fields (`tldr`, `study_type`,
 * `statistical_methods`), `notes`, and the `insert_order` ordering field. The
 * export does **not** apply the CSV/RIS/BibTeX serializers' lossy coercions.
 */
export const PAPER_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "title",
  "authors",
  // Structured authorship provenance. User-associated bibliographic data, so it
  // belongs in a portability contract; exported verbatim, including SQL NULL
  // for the papers that never had any.
  "author_provenance",
  "year",
  "journal",
  "pmid",
  "doi",
  "abstract",
  "has_abstract",
  "study_type",
  "raw_study_type",
  "raw_publication_types",
  "statistical_methods",
  "keywords",
  "raw_keywords",
  "mesh_terms",
  "substances",
  "pubmed_url",
  "journal_url",
  "drive_url",
  "tldr",
  "notes",
  "insert_order",
  "created_at",
  "updated_at",
] as const;

/**
 * `papers` columns deliberately not exported.
 *
 * `search_vector` is a derived Postgres full-text index artifact maintained by
 * a trigger from the columns above — not user data, not restorable input, and
 * meaningless outside this database. Excluding it is a documented decision,
 * not an oversight.
 */
export const EXCLUDED_PAPER_COLUMNS = ["search_vector"] as const;

export type PaperExportColumn = (typeof PAPER_EXPORT_COLUMNS)[number];

export type ExportedPaper = Pick<Tables["papers"]["Row"], PaperExportColumn>;

/** Compile-time exhaustiveness guard — see `ProfileColumnsAreClassified`. */
export type PaperColumnsAreClassified = Exclude<
  keyof Tables["papers"]["Row"],
  PaperExportColumn | (typeof EXCLUDED_PAPER_COLUMNS)[number]
> extends never
  ? true
  : never;

/* -------------------------------------------------------------------------
 * author identity resolution (001C) — explicit column lists
 * ---------------------------------------------------------------------- */

/**
 * The four 001C tables are listed column-by-column rather than read with
 * `select("*")`, for the same reason `papers` is: the export contract should be
 * reviewable in one place, and a column added to one of these tables later must
 * not join the archive — or be dropped from it — without someone deciding.
 *
 * Every column of all four is exported. None of them holds a secret, a derived
 * artifact or an internal comparison key: these tables store only the user's own
 * decisions and the ids that connect them. The exhaustiveness guards below turn
 * a future column into a `npm run typecheck` failure, so "export everything"
 * stays true by construction instead of by memory.
 */
export const AUTHOR_IDENTITY_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "preferred_name",
  "created_at",
  "updated_at",
] as const;

export const AUTHOR_IDENTITY_ALIAS_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "identity_id",
  "alias",
  "created_at",
] as const;

/**
 * `paper_id` and `identity_id` are exported as the raw UUIDs they are. A link is
 * only meaningful as a pair of references — rewriting either into a name would
 * turn a precise decision into a guess, and `author_index` would then point at
 * nothing.
 */
export const AUTHOR_IDENTITY_LINK_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "identity_id",
  "paper_id",
  "author_index",
  "author_name_snapshot",
  "resolution_basis",
  "created_at",
] as const;

/**
 * The merge graph, exported as edges. `source_identity_id` is the table's
 * primary key, so one row per merged identity — reading them back reproduces
 * exactly the clustering the user had, with no flattening and no loss.
 */
export const AUTHOR_IDENTITY_MERGE_EXPORT_COLUMNS = [
  "user_id",
  "source_identity_id",
  "target_identity_id",
  "created_at",
] as const;

export type ExportedAuthorIdentity = Pick<
  Tables["author_identities"]["Row"],
  (typeof AUTHOR_IDENTITY_EXPORT_COLUMNS)[number]
>;
export type ExportedAuthorIdentityAlias = Pick<
  Tables["author_identity_aliases"]["Row"],
  (typeof AUTHOR_IDENTITY_ALIAS_EXPORT_COLUMNS)[number]
>;
export type ExportedAuthorIdentityLink = Pick<
  Tables["author_identity_links"]["Row"],
  (typeof AUTHOR_IDENTITY_LINK_EXPORT_COLUMNS)[number]
>;
export type ExportedAuthorIdentityMerge = Pick<
  Tables["author_identity_merges"]["Row"],
  (typeof AUTHOR_IDENTITY_MERGE_EXPORT_COLUMNS)[number]
>;

/**
 * Compile-time exhaustiveness guards — see `ProfileColumnsAreClassified`. Every
 * column of each 001C table must appear in its export list; there is no
 * "deliberately excluded" counterpart because nothing in these tables is a
 * secret or a derived value.
 */
export type AuthorIdentityColumnsAreExported = Exclude<
  keyof Tables["author_identities"]["Row"],
  (typeof AUTHOR_IDENTITY_EXPORT_COLUMNS)[number]
> extends never
  ? true
  : never;

export type AuthorIdentityAliasColumnsAreExported = Exclude<
  keyof Tables["author_identity_aliases"]["Row"],
  (typeof AUTHOR_IDENTITY_ALIAS_EXPORT_COLUMNS)[number]
> extends never
  ? true
  : never;

export type AuthorIdentityLinkColumnsAreExported = Exclude<
  keyof Tables["author_identity_links"]["Row"],
  (typeof AUTHOR_IDENTITY_LINK_EXPORT_COLUMNS)[number]
> extends never
  ? true
  : never;

export type AuthorIdentityMergeColumnsAreExported = Exclude<
  keyof Tables["author_identity_merges"]["Row"],
  (typeof AUTHOR_IDENTITY_MERGE_EXPORT_COLUMNS)[number]
> extends never
  ? true
  : never;

/* -------------------------------------------------------------------------
 * study records (EVIDENCE-RECORDS-001A1) — explicit column lists
 * ---------------------------------------------------------------------- */

/**
 * The eight study-record tables are listed column by column for the same reason
 * `papers` and the 001C tables are: the contract stays reviewable in one place,
 * and a column added later must be classified rather than silently joining the
 * archive or silently vanishing from it.
 *
 * Every column of all eight is exported. None holds a secret. The fingerprints
 * (`exact_sha256`, `normalized_sha256`, `payload_sha256`) are derived, but they
 * are provenance the user may need to prove what a saved copy or a request
 * contained, so they travel too; `bytea` values arrive as PostgREST's `\x`
 * hex text and are exported verbatim. Ids stay the raw UUIDs they are: a
 * reference is only meaningful as a precise pointer to its value, report and
 * copy.
 */
export const EVIDENCE_STUDY_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "label",
  "design_profile",
  "notes",
  "row_version",
  "created_at",
  "updated_at",
] as const;

export const EVIDENCE_STUDY_REPORT_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "paper_id",
  "link_status",
  "link_basis",
  "created_at",
  "updated_at",
] as const;

export const EVIDENCE_SOURCE_SNAPSHOT_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "paper_id",
  "seq",
  "source_kind",
  "exact_text",
  "exact_sha256",
  "normalized_sha256",
  "normalization_version",
  "char_count",
  "captured_at",
] as const;

export const EVIDENCE_ARM_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "arm_role",
  "display_label",
  "position",
  "created_at",
  "updated_at",
] as const;

export const EVIDENCE_OUTCOME_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "display_label",
  "position",
  "created_at",
  "updated_at",
] as const;

export const EVIDENCE_FIELD_VALUE_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "arm_id",
  "outcome_id",
  "field_key",
  "value_state",
  "state_reason",
  "value_text",
  "value_code",
  "value_int",
  "value_list",
  "note",
  "extraction_method",
  "review_status",
  "review_reason",
  "review_note",
  "reviewed_at",
  "reviewed_version",
  "value_version",
  "created_at",
  "updated_at",
] as const;

export const EVIDENCE_FIELD_ANCHOR_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "value_id",
  "paper_id",
  "snapshot_id",
  "purpose",
  "source_kind",
  "position",
  "quote_text",
  "match_start",
  "match_end",
  "match_occurrence",
  "match_count",
  "normalization_version",
  "matched_at",
  "locator_kind",
  "locator_text",
  "created_at",
] as const;

export const EVIDENCE_EVENT_EXPORT_COLUMNS = [
  "id",
  "user_id",
  "study_id",
  "study_version",
  "ordinal",
  "event_type",
  "request_id",
  "op",
  "payload_sha256",
  "result",
  "target_id",
  "field_key",
  "before",
  "after",
  "note",
  "occurred_at",
] as const;

export type ExportedEvidenceStudy = Pick<
  Tables["evidence_studies"]["Row"],
  (typeof EVIDENCE_STUDY_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceStudyReport = Pick<
  Tables["evidence_study_reports"]["Row"],
  (typeof EVIDENCE_STUDY_REPORT_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceSourceSnapshot = Pick<
  Tables["evidence_source_snapshots"]["Row"],
  (typeof EVIDENCE_SOURCE_SNAPSHOT_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceArm = Pick<
  Tables["evidence_arms"]["Row"],
  (typeof EVIDENCE_ARM_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceOutcome = Pick<
  Tables["evidence_outcomes"]["Row"],
  (typeof EVIDENCE_OUTCOME_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceFieldValue = Pick<
  Tables["evidence_field_values"]["Row"],
  (typeof EVIDENCE_FIELD_VALUE_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceFieldAnchor = Pick<
  Tables["evidence_field_anchors"]["Row"],
  (typeof EVIDENCE_FIELD_ANCHOR_EXPORT_COLUMNS)[number]
>;
export type ExportedEvidenceEvent = Pick<
  Tables["evidence_events"]["Row"],
  (typeof EVIDENCE_EVENT_EXPORT_COLUMNS)[number]
>;

/** `true` while every column of table `T` is in its export list `C`; `never` otherwise. */
type ExportsEveryColumn<T extends keyof Tables, C extends readonly string[]> = Exclude<
  keyof Tables[T]["Row"],
  C[number]
> extends never
  ? true
  : never;

/**
 * Compile-time exhaustiveness guards — see `ProfileColumnsAreClassified`. There
 * is no "deliberately excluded" counterpart because nothing in these tables is
 * a secret; if that ever changes, add the excluded list rather than dropping
 * the guard.
 */
export type EvidenceStudyColumnsAreExported = ExportsEveryColumn<
  "evidence_studies",
  typeof EVIDENCE_STUDY_EXPORT_COLUMNS
>;
export type EvidenceStudyReportColumnsAreExported = ExportsEveryColumn<
  "evidence_study_reports",
  typeof EVIDENCE_STUDY_REPORT_EXPORT_COLUMNS
>;
export type EvidenceSourceSnapshotColumnsAreExported = ExportsEveryColumn<
  "evidence_source_snapshots",
  typeof EVIDENCE_SOURCE_SNAPSHOT_EXPORT_COLUMNS
>;
export type EvidenceArmColumnsAreExported = ExportsEveryColumn<
  "evidence_arms",
  typeof EVIDENCE_ARM_EXPORT_COLUMNS
>;
export type EvidenceOutcomeColumnsAreExported = ExportsEveryColumn<
  "evidence_outcomes",
  typeof EVIDENCE_OUTCOME_EXPORT_COLUMNS
>;
export type EvidenceFieldValueColumnsAreExported = ExportsEveryColumn<
  "evidence_field_values",
  typeof EVIDENCE_FIELD_VALUE_EXPORT_COLUMNS
>;
export type EvidenceFieldAnchorColumnsAreExported = ExportsEveryColumn<
  "evidence_field_anchors",
  typeof EVIDENCE_FIELD_ANCHOR_EXPORT_COLUMNS
>;
export type EvidenceEventColumnsAreExported = ExportsEveryColumn<
  "evidence_events",
  typeof EVIDENCE_EVENT_EXPORT_COLUMNS
>;

/* -------------------------------------------------------------------------
 * AI model preference (AI-MODEL-SELECTION-001A) — explicit column list
 * ---------------------------------------------------------------------- */

/**
 * The columns exported from `user_ai_preferences`.
 *
 * Every column of the table is here, because none of them is a secret or a
 * derived artifact: the row records which approved model this user chose and
 * when. `preferred_model_id` is the stable, provider-qualified catalog id
 * (`google/gemini-3.5-flash`), which is the whole of the user's decision — it is
 * sufficient to restore the choice and it names a model, not a mechanism.
 *
 * `preferred_reasoning_level` (AI-MULTI-PROVIDER-001C, C41) joins it for the
 * same reason and on the same terms. It is a setting the user chose, it is
 * theirs, and it is a bounded product word — `minimal`, `low`, `medium`,
 * `high` — not a provider parameter: nothing in it names Google's
 * `thinkingLevel`, Anthropic's `output_config.effort` or OpenAI's
 * `reasoning.effort`, and the mapping between them stays server-side where it
 * belongs. `null` is exported as JSON `null` and MEANS Automatic; it is the
 * value most rows will carry, and it is a real answer rather than a missing
 * one.
 *
 * What deliberately does NOT travel with it: the `ai_model_catalog` row it
 * references (global product metadata — see `ACCOUNT_EXPORT_EXCLUDED_TABLES`),
 * that row's reasoning capability metadata, the provider model string, any API
 * key or secret name, and every entitlement or commercial field. Joining the
 * catalog in to "helpfully" resolve the id or list which levels the model
 * supports would put Paperlume's product metadata into a user's personal
 * archive and would make the exported preference go stale the moment the
 * catalog changed.
 */
export const USER_AI_PREFERENCE_EXPORT_COLUMNS = [
  "user_id",
  "preferred_model_id",
  "preferred_reasoning_level",
  "created_at",
  "updated_at",
] as const;

export type UserAiPreferenceExportColumn =
  (typeof USER_AI_PREFERENCE_EXPORT_COLUMNS)[number];

export type ExportedUserAiPreference = Pick<
  Tables["user_ai_preferences"]["Row"],
  UserAiPreferenceExportColumn
>;

/**
 * Compile-time exhaustiveness guard — see `ProfileColumnsAreClassified`. A
 * column added to `user_ai_preferences` later must be classified deliberately
 * rather than silently entering the archive or silently vanishing from it.
 * There is no "deliberately excluded" counterpart because nothing in this table
 * is a secret or a generated value; if that ever changes, add the excluded list
 * here rather than dropping the guard.
 */
export type UserAiPreferenceColumnsAreExported = Exclude<
  keyof Tables["user_ai_preferences"]["Row"],
  UserAiPreferenceExportColumn
> extends never
  ? true
  : never;

/* -------------------------------------------------------------------------
 * Row shapes
 * ---------------------------------------------------------------------- */

export type ExportedProject = Tables["projects"]["Row"];
export type ExportedTag = Tables["tags"]["Row"];
export type ExportedFilterPreset = Tables["filter_presets"]["Row"];
export type ExportedKeywordPool = Tables["keyword_pool"]["Row"];
export type ExportedSynonymPool = Tables["synonym_pool"]["Row"];
export type ExportedStudyTypePool = Tables["study_type_pool"]["Row"];
export type ExportedKeywordExclusion = Tables["keyword_exclusion_pool"]["Row"];
export type ExportedStudyTypeExclusion = Tables["study_type_exclusion_pool"]["Row"];
export type ExportedPaperProject = Tables["paper_projects"]["Row"];
export type ExportedPaperTag = Tables["paper_tags"]["Row"];

/** Stored attachment metadata, plus the archive path its binary is written to. */
export type ExportedAttachment = Tables["paper_attachments"]["Row"] & {
  /**
   * Where this attachment's binary lives inside the archive. The original
   * `file_name` is preserved untouched above; this sanitized, ID-prefixed path
   * exists for safe transport only.
   */
  archive_path: string;
};

/** The complete in-memory dataset for one account export. */
export interface AccountExportData {
  profile: SafeExportProfile | null;
  papers: ExportedPaper[];
  projects: ExportedProject[];
  paper_projects: ExportedPaperProject[];
  tags: ExportedTag[];
  paper_tags: ExportedPaperTag[];
  filter_presets: ExportedFilterPreset[];
  keyword_pool: ExportedKeywordPool[];
  synonym_pool: ExportedSynonymPool[];
  study_type_pool: ExportedStudyTypePool[];
  keyword_exclusion_pool: ExportedKeywordExclusion[];
  study_type_exclusion_pool: ExportedStudyTypeExclusion[];
  paper_attachments: ExportedAttachment[];
  author_identities: ExportedAuthorIdentity[];
  author_identity_aliases: ExportedAuthorIdentityAlias[];
  author_identity_links: ExportedAuthorIdentityLink[];
  author_identity_merges: ExportedAuthorIdentityMerge[];
  /**
   * Study records (EVIDENCE-RECORDS-001A1). Present but empty when the account
   * has none — and, during the rollout window, when this environment predates
   * the migration that creates them.
   */
  evidence_studies: ExportedEvidenceStudy[];
  evidence_study_reports: ExportedEvidenceStudyReport[];
  evidence_source_snapshots: ExportedEvidenceSourceSnapshot[];
  evidence_arms: ExportedEvidenceArm[];
  evidence_outcomes: ExportedEvidenceOutcome[];
  evidence_field_values: ExportedEvidenceFieldValue[];
  evidence_field_anchors: ExportedEvidenceFieldAnchor[];
  evidence_events: ExportedEvidenceEvent[];
  /**
   * The user's saved AI-model choice, or `null` when they have none.
   *
   * `null` carries meaning here: it is what "no explicit preference — Paperlume
   * uses its system default" looks like, and it is also the value produced in
   * the narrow rollout window where this environment predates the migration
   * that creates the table. Both serialize identically, and neither is an
   * error.
   */
  user_ai_preferences: ExportedUserAiPreference | null;
}

/**
 * Compile-time guard that `AccountExportData` covers exactly the registry.
 * A new category key with no field (or a field with no key) fails typecheck.
 */
export type AccountExportDataMatchesRegistry = Exclude<
  keyof AccountExportData,
  AccountExportCategoryKey
> extends never
  ? Exclude<AccountExportCategoryKey, keyof AccountExportData> extends never
    ? true
    : never
  : never;

/* -------------------------------------------------------------------------
 * Manifest
 * ---------------------------------------------------------------------- */

export interface AccountExportManifest {
  format: typeof ACCOUNT_EXPORT_FORMAT;
  version: typeof ACCOUNT_EXPORT_VERSION;
  /** ISO-8601 UTC instant the export was generated. */
  generated_at: string;
  /** The account the archive belongs to. Never an email or a session object. */
  user_id: string;
  /** Row count and archive path per category, for every category. */
  categories: Record<
    AccountExportCategoryKey,
    { count: number; path: string }
  >;
  attachments: {
    /** Number of attachment binaries actually written into the archive. */
    count: number;
    /** Total bytes of those binaries as archived. */
    total_bytes: number;
  };
}

/* -------------------------------------------------------------------------
 * Progress + failure reporting
 * ---------------------------------------------------------------------- */

export type AccountExportStage = "collecting" | "attachments" | "archiving";

export interface AccountExportProgress {
  stage: AccountExportStage;
  /** Attachments completed so far (`attachments` stage only). */
  current?: number;
  /** Total attachments expected (`attachments` stage only). */
  total?: number;
}

export type AccountExportProgressHandler = (progress: AccountExportProgress) => void;

/**
 * A user-safe export failure.
 *
 * `message` is deliberately high-level and safe to render. The underlying
 * cause is kept on `cause` for debugging but is never surfaced to the user, so
 * raw Postgres/Storage/session details cannot leak into the UI.
 */
export class AccountExportError extends Error {
  readonly stage: AccountExportStage;
  /** The underlying failure. Never rendered — the compile target predates the
   *  standard `cause` option, so it is attached explicitly. */
  readonly cause?: unknown;

  constructor(stage: AccountExportStage, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = "AccountExportError";
    this.stage = stage;
    this.cause = options?.cause;
  }
}
