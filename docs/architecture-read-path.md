# Read-Path Architecture

## Overview

The dashboard loads a paginated, server-filtered, server-sorted list of papers. Heavy columns (`abstract`, `search_vector`) are excluded from the list query and loaded on demand. Keyword filtering, keyword options, and full-text search are handled by Postgres RPCs.

## Papers list query

**Hook:** `usePapers()` → `useInfiniteQuery` with PAGE_SIZE=100.

**SELECT columns:** `id, user_id, title, authors, year, journal, pmid, doi, has_abstract, study_type, raw_study_type, statistical_methods, keywords, raw_keywords, mesh_terms, substances, pubmed_url, journal_url, drive_url, tldr, notes, insert_order, created_at, updated_at, paper_attachments(...)`.

**Excluded:** `abstract` (loaded on demand), `search_vector` (never sent to client).

**`has_abstract`** is a `GENERATED ALWAYS AS (abstract IS NOT NULL) STORED` boolean column. It lets the UI show an "abstract available" indicator without fetching the text.

### Pagination

- `useInfiniteQuery` with `getNextPageParam` based on page length.
- `IntersectionObserver` sentinel at the bottom of the table triggers `fetchNextPage()` with 200px margin.
- Virtualizer manages row heights (52px base, 220px expanded).

### Server-side sorting

Sort column and direction are query params. Changing sort only invalidates the papers list + junction queries (tags, projects). It does **not** re-fetch keyword options, filtered count, or filtered IDs — these are keyed separately.

**Query key structure:**
```
["papers", "list",    { ...filterParams, ...sortParams }]  // papers list
["papers", "count",   { ...filterParams }]                  // filtered count
["papers", "allIds",  { ...filterParams }]                  // select-all IDs
["papers", "keywordOptions", { ...filterParams }]           // keyword dropdown
```

## Server-side filtering

### Filter model

`ServerFilterParams` contains:
- `filterPaperIds` — pre-resolved IDs from keyword filter / tag filter / project filter / search
- `yearFrom`, `yearTo` — year range
- `studyTypes` — study type array
- `notesPresence` — tri-state notes filter (`"all"` / `"has"` / `"none"`)

`filterPaperIds` semantics:
- `undefined` = filter still loading (show placeholder)
- `null` = no active ID filter
- `[]` = filter active but no matches
- `[...ids]` = filter active, these IDs match

`notesPresence` semantics (mirrors the list row sticky-note indicator's `paper.notes?.trim()` rule — NULL and whitespace-only both count as "no notes"):
- `"all"` = no notes predicate applied (default)
- `"has"` = only papers where `notes IS NOT NULL` AND contains at least one non-whitespace character
- `"none"` = only papers where `notes IS NULL` OR contains only whitespace

Predicate implementation lives in `applyFilterPredicates` in `src/lib/buildPapersQuery.ts` via PostgREST `match` against POSIX regex `[^[:space:]]` / `^[[:space:]]*$`.

### Keyword filter

**RPC:** `filter_papers_by_keywords(p_user_id, p_keywords)`

**Algorithm:** CTE builds a `synonym_map` by expanding `keywords`, `mesh_terms`, and `substances` jsonb arrays via `jsonb_array_elements_text` for all user papers. Then uses `NOT EXISTS` double-negation for AND semantics: a paper matches only if it contains ALL requested keywords across any of the three columns.

**Query plan:** Index scan on `idx_papers_user_created` → LATERAL jsonb expansion → Nested Loop Anti Join. Cost is O(n × k) where n = papers and k = avg keywords per paper.

### Keyword options

**RPC:** `get_keyword_options(p_user_id, p_paper_ids, p_year_from, p_year_to, p_study_types)`

**Algorithm:** CROSS JOIN LATERAL on `keywords || mesh_terms || substances` jsonb arrays → `DISTINCT lower()` → sorted. Optional filters narrow the paper set first. Same O(n × k) cost as keyword filter.

**Caching:** `staleTime: 30_000` (30 seconds). Keyed by filter params only (not sort).

### Search (four mutually-exclusive modes)

The main search box routes to one of four mutually-exclusive paths based on the shape of the debounced (300 ms) query. Mode classification happens in `src/hooks/useFilterState.ts`; each mode fires at most one server-side query via `useQuery`.

| User input | Mode | RPC | Server semantics |
|---|---|---|---|
| Empty / whitespace | None | (no query fires) | Read path runs without a search ID filter |
| Unquoted, 1–2 chars | **Short ILIKE** | `search_papers_short(p_user_id, p_query)` | Per-field `ILIKE '%query%'` on title / abstract / journal / notes + `EXISTS` over `authors::jsonb` and `keywords::jsonb` arrays |
| Unquoted, ≥3 chars | **Prefix-aware FTS** | `search_papers(p_user_id, p_query, p_limit, p_offset)` | `search_vector @@ to_tsquery('english', …)` — see prefix-tokenization rule below |
| Quoted `"…"` non-empty | **Literal phrase** | `search_papers_short(p_user_id, <inner phrase>)` | Reuses the short-search RPC with the inner phrase. No stemming, no tokenizer, Unicode-safe, punctuation-preserving (e.g. `"COX-2"` works). |

Phrase mode takes priority over FTS and short modes. Unterminated quotes, a single `"`, or `""` all fall back to unquoted routing. Mode classification is bit-identical to the README "Current search behavior" section.

**Prefix-aware FTS tokenization** (`search_papers`, ≥3 chars). The RPC does **not** call `websearch_to_tsquery`. It strips the ten tsquery operator / control characters `& | ! ( ) : * < > ' " \` from the input, whitespace-splits, appends `:*` to each non-empty token, `&`-joins the tokens, and feeds the result to `to_tsquery('english', …)`. So `guideli` matches `guideline` and result counts narrow monotonically as the user types. Unicode codepoints (Latin diacritics, Cyrillic, Hebrew, Arabic, CJK, etc.) are preserved — the operator blacklist is byte-safe by codepoint. Ranking is `ts_rank(search_vector, tsquery)` desc. Explicit `OR` and `-` exclusion are intentionally unsupported. (Migration: `20260417030000_prefix_search.sql`.)

**Fields searched.** All three non-empty modes search the same **six** fields:

- **title**
- **abstract**
- **authors**
- **journal**
- **notes**
- **keywords**

The FTS path consults the generated `papers.search_vector` tsvector; the short / phrase paths run per-field ILIKE / `EXISTS` over `jsonb_array_elements_text`. (Migrations: `20260417020000_add_notes_to_search.sql` added `notes`; `20260420010000_keywords_in_search_with_attribution.sql` added `keywords`.)

**`search_vector` weight ladder.** The generated column concatenates per-field weighted tsvectors:

- **A** = `title`
- **B** = `abstract`
- **C** = `journal`, `authors::text`, `keywords::text`
- **D** = `notes`

Title remains the dominant rank signal. GIN index `idx_papers_search_vector` is recreated on the rebuilt column.

### Matched-field attribution

Both `search_papers` and `search_papers_short` return six per-field booleans alongside the matching row:

```
matched_title, matched_abstract, matched_authors,
matched_journal, matched_notes, matched_keywords
```

**FTS path — contributing-field attribution (C58).** *Status: live in Production since 2026-09-30. Migration `20260930161651` was applied that day in a migration-only rollout ([deployment.md](deployment.md) §6.19), and the live `search_papers` body is `1a72d57a…`. Before it, a flag was true only when that one field satisfied the entire query.* Row membership and rank are unchanged: a row is returned only when the combined six-field `search_vector` contains **every** effective query term, and those terms may be spread across different fields. Each flag tests the field's own `to_tsvector('english', coalesce(field, ''))` against the `|`-joined twin of the `WHERE` clause's `&`-joined tsquery. The twin is built once per call from the same sanitized tokens, with the same `:*` prefixes, and parsed with the same `to_tsquery('english', …)`. So **a flag is true iff that field contains at least one effective query term**, and "Matched in:" lists every field that contributed a term.

What a flag does not mean, and the edge cases:
- It does **not** mean the listed field satisfies the whole query on its own. `metformin smith` against a paper with keyword "metformin" and author "Smith" returns the paper with **Authors, Keywords**. A field that holds the whole query is flagged together with every other field holding one of its terms.
- English stopwords drop out of both queries alike, so they never flag a field.
- A single-letter token is an ordinary prefix term: in `smith j`, `j:*` also flags a journal whose name starts with "J".
- A single-term query flags exactly the fields it always did.
- The migration (`20260930161651_fix_search_match_cross_field_attribution.sql`) proves in-transaction that the membership and rank text is unchanged. Suite `027` proves the rows and ranks against the previous body.

**Known limitation.** Punctuation inside one whitespace token (`a,b`, `a;b`, `a+b`, `covid-19`) makes PostgreSQL parse a phrase (`'a' <-> 'b'`). Because `search_vector` concatenates the fields with shifted positions, the last word of one field is adjacent to the first word of the next, so such a phrase can match across that seam. The row is returned, but no single field holds the phrase. When every term of the query is such a phrase, the row can therefore have no true flag and render no "Matched in:" line. Suite `027` characterizes one case. Changing it would change sanitizer or membership semantics, which C58 deliberately does not do.

**Short / phrase paths.** Each flag is the corresponding `ILIKE` / `EXISTS … ILIKE`, the same expressions whose OR is the `WHERE` clause, so every returned row has at least one true flag.

**Rendering.** `useFilterState.ts` assembles a `Map<paper_id, MatchFlags>` (type defined in `src/hooks/papers/types.ts`) and threads it to `PaperList`. `PaperList` renders an authoritative "Matched in: …" sub-line, in fixed UI order (**Title → Abstract → Authors → Journal → Notes → Keywords**), on every matching row that has at least one true flag. Attribution is **server-driven**: the client must not re-tokenize the query or re-derive the flags. (Migrations: `20260420010000_keywords_in_search_with_attribution.sql` introduced the flags, and `20260930161651_fix_search_match_cross_field_attribution.sql` (C58) made FTS attribution contributing-field.)

## Security mode of the read RPCs

The five read RPCs on this path — `search_papers`, `search_papers_short`, `filter_papers_by_keywords`, `get_keyword_options` and `get_duplicate_papers` (Find Duplicates) — are **SECURITY INVOKER**, in the repository schema and in Production, under decision C49 / migration `20260926152414_harden_read_rpcs_security_invoker.sql`. That migration was applied to Production on 2026-09-26 in a migration-only rollout ([deployment.md](deployment.md) §6.10); before it, Production ran all five as SECURITY DEFINER, with identical results for the caller's own data.

As INVOKER they run as the calling `authenticated` role, exactly like the list query above:

- **Primary boundary:** `authenticated`'s table-level `SELECT` on `papers` (and `synonym_pool`, which `filter_papers_by_keywords` reads for synonym expansion), filtered by the caller-owned RLS SELECT policies `USING (auth.uid() = user_id)`.
- **Defense-in-depth, unchanged:** the four functions that take `p_user_id` still refuse a NULL id, a missing `auth.uid()` or a mismatch with `Unauthorized: user mismatch`. `get_duplicate_papers` still derives the caller from `auth.uid()`.
- **Nothing client-visible changes.** Signatures, return shapes, ranking, tokenization, attribution flags and the `EXECUTE` grant (`authenticated` only) are identical, and so are the generated types.

`search_papers`' stored body carried a historical inline comment saying SECURITY DEFINER bypasses RLS. It predated C49 and no longer described the function. C58 (`20260930161651`, applied to Production on 2026-09-30) legitimately recreated that body and replaced the comment with one that describes SECURITY INVOKER, so the live body no longer carries the old comment.

## Abstract on-demand loading

**Hook:** `useAbstract(paperId | null)` — enabled only when paperId is truthy.

**Behavior:**
- `staleTime: Infinity` — abstract text never goes stale during a session
- `gcTime: 30 * 60 * 1000` — cached for 30 minutes after last use
- First expand of a paper row → 1 fetch. Second expand → 0 fetches (cache hit).
- The key (`queryKeys.papers.abstract(paperId)`) sits outside `papers.all(userId)`, so list invalidations never reach it. Writes that can change an abstract invalidate that exact key: `updatePaper` when it writes `abstract`, whether the whole update succeeds or a later write fails after the UPDATE committed or may have, and a successful duplicate merge for the kept paper, whose missing abstract the merge can fill. Edit Paper treats a cached value that contradicts the row's `has_abstract` as unknown and re-reads it; see [Edit Paper write integrity](dependency-security.md#edit-paper-write-integrity-codeql-q3-part-1).

**Batch fetch:** `fetchAbstractsBatch(paperIds, queryClient)` checks individual cache entries, fetches only uncached IDs in one `.in("id", uncached)` query, then warms individual cache entries.

**Usage contexts:**
- `PaperList` row expand → `useAbstract(isExpanded ? paper.id : null)`
- `EditPaperDialog` → `useAbstract(open && paper ? paper.id : null)`
- `handleAnalyzePaper` → `fetchAbstract()` imperative
- `handleBulkAnalyze` → `fetchAbstractsBatch()` for selected papers

## Select-all semantics

**Mechanism:** A separate `allFilteredIds` query fetches ALL matching paper IDs (no pagination limit). This runs alongside the paginated display query but with its own cache key (filter-only, no sort).

- Checkbox is disabled until `allFilteredIds` resolves (`isSelectAllReady`).
- Toggle applies to the full filtered set, not just the visible page.
- Bulk operations (delete, tag, project-assign) use the selected ID set.

## Export and analytics

**Export:** `useExportPapers()` bypasses the paginated query entirely. Fetches ALL matching papers in one request (including `abstract`), generates CSV/RIS/BibTeX. `staleTime: 0` — always fresh.

**Analytics:** `useAnalyticsData()` similarly fetches the full filtered set, but only when the analytics panel is open (conditional query).

Both are independent of the paginated list cache and do not affect list performance.

## Multi-paper comparison (EVIDENCE-MATRIX-001A read model, 001B interface)

**Status:** the read model and hook (001A) are in Production. The Compare action and dialog (001B, described under *Compare interface* at the end of this section) are implemented but **not yet accepted in Production**; until that acceptance is recorded, treat them as unreleased.

**Selected-ID read path:** `buildComparisonRequest()` (`src/lib/paperComparison/request.ts`) freezes the current selection into an owner-bound request: ids are trimmed, lowercased, deduplicated and sorted; 2–10 distinct ids are accepted, anything else is refused (never truncated); ids that are not canonical UUIDs stay in the selection count but are never queried; every request gets a new session id. `usePaperComparison(request, currentUserId)` then reads the papers by id, so papers on unloaded pages or hidden by filters are included and nothing is taken from the list cache.

**One bounded read:** `buildComparisonQuery()` issues a single `papers` SELECT per attempt — one HTTP GET, one SQL statement — with `.in("id", queryIds)` (≤ 10 primary keys), `.eq("user_id", owner)` and an abort signal. The projection is the comparison's stored fields plus three embeds: `paper_attachments(id, paper_id, user_id, file_type)`, `paper_projects(paper_id, project:projects(id, user_id, name, color))` and the matching `paper_tags`/`tags` pair. It never selects `search_vector`, the free-text `pubmed_url`/`journal_url`/`drive_url`, `author_provenance`, or any attachment path, name or size, and it never touches Storage, so no signed URL is created and no attachment content is read.

**User and RLS boundaries:**
- `papers` RLS returns only `auth.uid() = user_id` rows; the junction SELECT policies return an assignment only when the caller owns both the paper and the Project/Tag; the attachment SELECT policy requires the caller to own both the row and its paper. The explicit `user_id` predicate is the S2 defense-in-depth on top.
- Every nested record carries its `paper_id` and owner. `buildComparisonResult()` rejects the whole response — nothing is shown — if a row was not requested, appears twice, or a row or nested record belongs to another paper or user.
- Verified against a local Data API with synthetic users: cross-owner assignments and attachments planted by a superuser were hidden from both users, and a request whose explicit owner predicate named another user returned no rows.

**Cache isolation:** the key `["paperComparison", owner, sessionId, queryIds]` sits outside `["papers", userId]`, so the library's cache operations on that prefix (invalidate, cancel, remove, set) never reach it. `staleTime: "static"` exempts it from every invalidation and refetch, including focus and reconnect, so an open comparison is a stable snapshot; `gcTime: 0` drops it on close, and the per-open session id makes reopening a fresh read. Unmounting aborts an in-flight read. Nothing is returned when the signed-in user is not the request's owner. Only a transient failure (network, 408, 429, 5xx) is retried automatically, once; an integrity failure is never retried automatically. The hook's `retry` (the error state's "Try again") does nothing unless the read failed, so a loaded comparison is never re-read.

**Missing versus unavailable:** a selected id that produced no row — deleted, nonexistent, not the caller's, or malformed — is *unavailable*: the result counts it without a reason. Fewer than two available papers is *insufficient* and carries no rows, so a one-paper "comparison" cannot be rendered. Within a row, each value is `present` (exactly as stored), `not_recorded` (NULL, blank or empty — never evidence that the paper did not report it), `unreadable` (an unexpected stored shape, never repaired) or `stored_placeholder` (the literal "Not specified").

**Stored metadata, not verified evidence:** every value carries a provenance category (`src/lib/paperComparison/types.ts`). Import-recorded publication types come only from `raw_publication_types` and are never derived by splitting `raw_study_type`; `study_type` is PaperLume's recorded classification, with unrecorded lineage, and is not compared against anything; the abstract is the stored text; TL;DR and statistical methods are AI-generated or user-edited, with the origin unrecorded; links are built only from a validated PMID or DOI. The model has no agreement, correctness, PICO, effect-size or risk-of-bias field.

**No AI and no writes:** the path calls no Edge Function, AI provider, RPC or Storage API, consumes no AI quota and writes nothing — not to the database, browser storage or the URL. `src/test/paperComparisonReadOnlyBoundary.test.ts` enforces this structurally.

**Compare interface (001B):**
- **Workflow.** Selecting papers shows the bulk toolbar; its Compare action is available for 2–10 selected papers and stays focusable but unavailable otherwise, with its reason shown beside it (never a hover-only tooltip). A selection outside 2–10 is refused, never truncated. Nothing is read when papers are merely selected: pressing Compare builds the frozen request from the selection at that moment (`usePaperComparisonSession`), and the dialog's `usePaperComparison` read is the only data access. Later selection, filter or sort changes never reach an open comparison, and closing returns to the library with the selection unchanged. Every open is a new session and a fresh read; nothing is kept in browser storage or the URL; an owner change closes the comparison in the same render.
- **Layout.** `PaperComparisonDialog` is mounted by the Dashboard beside its other dialogs, not inside the toolbar, so an emptied selection cannot unmount an open comparison. The fields come in four groups (Bibliographic; Study metadata; Stored research content; Library organization) defined once in `src/components/papers/comparison/comparisonFields.ts`. From `md` up they render as a matrix (one row per paper, keyed by paper id, sticky paper column and header row, scrolling only inside its labelled tab panel); below `md` as one card per paper with the same fields in the same order. Sorting (year newest/oldest, title A–Z) uses `sortComparisonRows()` locally and reads nothing. Long text is clamped by CSS only and expands in place; long lists say "Showing N of M".
- **Provenance.** Each of the nine provenance categories has its own caveat, shown with every value (in the matrix's column headers; in every phone card); the classification's caveat adds that it may have been set by a pool match, the publication-type fallback, AI analysis, a manual edit or a merge, and which one is not recorded. The prescribed labels are "PaperLume study-type classification" (caveat: "Source and scientific accuracy not independently verified."), "Import-recorded publication types (PubMed/NBIB)" (recorded during import, not freshly checked against PubMed), "Abstract as stored in your library" (not verbatim publisher text, not the full paper), "Stored TL;DR / AI or user annotation" and "Stored statistical methods / AI or user annotation". Missing values read "Not recorded in library", "Stored value cannot be displayed" or "Stored placeholder: Not specified", and the dialog says that a missing value does not mean the paper failed to report it. Stored text is rendered as text, never as HTML; links come only from the read model's derived PubMed/doi.org links, and only when the app's URL allowlist leaves them unchanged.
- **States.** Loading, ready, unavailable count (a number, never which papers), insufficient (no matrix), transport error (Try again uses the hook's `retry`) and integrity error (fails closed, generic copy, no retry) are each distinct; nothing from a failed or foreign read is shown, and no paper id reaches the page.
- **What it is not.** No AI generation, provider call or quota use; no inferred, extracted or verified findings (no PICO, sample size, effect size, significance, evidence quality, risk of bias, GRADE, synthesis or recommendation); no cross-paper agreement. No schema, RLS, Edge Function or provider change. `src/test/paperComparisonUiBoundary.test.ts` is a review-time tripwire over the UI modules' source: it fails on a module reference outside a short allow-list (relative paths resolved), on network, browser-storage, cookie, history or location access, on HTML injection, and on a link whose address is not the allowlisted read-model link. RLS and the grants remain the enforcement.
