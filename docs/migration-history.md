# Migration History

Chronological record of the read-path performance track (March–April 2026).

## PR #56 — Server-side short search

**Commit:** `38ed394`, `cf5c941`
**What:** Created `search_papers_short` RPC using ILIKE for queries under 3 characters. Previously these were client-side filtered after fetching all papers.
**Why:** Short queries couldn't use the `search_vector` GIN index (tsquery needs meaningful tokens). ILIKE on the server avoids sending the full dataset to the client.
**Migration:** `20260401010000_add_search_papers_short.sql`

## PR #57 — Full-screen spinner fix

**Commit:** `896398c`
**What:** Prevented full-screen loading spinner flash during search/filter transitions.
**Why:** When switching filters, React Query's loading state briefly flashed a full-screen spinner before showing cached data. Fixed with `placeholderData: (prev) => prev`.

## PR #58 — Keyword enrichment and reevaluation

**Commit:** `38ff6b8`
**What:** Added `raw_keywords` column as source-of-truth for original PubMed keywords. Added bulk reevaluation mechanism for study types.
**Why:** The AI analysis was overwriting PubMed-sourced keywords. `raw_keywords` preserves the original data while allowing enrichment.
**Migration:** `20260401020000_add_raw_keywords_column.sql`

## PR #59 — Server-side keyword filter

**Commit:** `1d9d75a`
**What:** Created `filter_papers_by_keywords` RPC. Searches across `keywords`, `mesh_terms`, and `substances` jsonb columns with case-insensitive matching and AND semantics.
**Why:** Client-side keyword filtering required all papers loaded in memory. Server-side filtering returns only matching IDs.
**Migration:** `20260403010000_add_filter_keywords_rpc.sql`

## PR #60 — Lazy loading / infinite scroll

**Commit:** `9d5c1ad`
**What:** Replaced eager-load-all with `useInfiniteQuery` (PAGE_SIZE=100) and `IntersectionObserver` sentinel. Added `get_keyword_options` RPC.
**Why:** The app was fetching ALL papers into memory on dashboard load. At 400 papers with abstracts, this was ~1.2MB per load. Pagination reduced initial payload to ~100 papers.
**Migrations:** `20260405010000_add_keyword_options_rpc.sql`

## PR #61 — Lazy loading fixes

**Commit:** `4400779`
**What:** Fixed sidebar counts (tags, projects) to use server data instead of client-side counting. Stabilized select-all to use `allFilteredIds` query. Added E2E tests for the new architecture.
**Why:** After removing eager-load-all, sidebar counts and select-all broke because they depended on having all papers in memory.

## PR #62 — Query timing + sort/filter split

**Commit:** `9d63165`
**What:** Split React Query cache keys so sort changes only invalidate the papers list (not keyword options, count, or IDs). Added timing instrumentation.
**Why:** Changing sort column was triggering 7 queries (including keyword options and count). After the split, sort changes trigger only 3 queries (list + paper_tags + paper_projects).

## PR #63 — search_vector removal from list

**Commit:** `0edd21e`
**What:** Excluded `search_vector` tsvector column from the papers list SELECT.
**Why:** `search_vector` is ~1–3KB per row and never used client-side. Removing it cut list payload by ~44% and reduced median load time from ~350ms to ~270ms (DB execution).

## PR #64 — Short search bug fix

**Commit:** `5ae2236`
**What:** Recreated `search_papers_short` RPC with correct jsonb handling.
**Why:** The original RPC had a type mismatch when comparing jsonb array elements.
**Migration:** `20260405020000_recreate_search_papers_short.sql`

## PR #65 — Abstract on-demand loading

**Commit:** `8d08513`
**What:** Added `has_abstract` generated column. Removed `abstract` from list SELECT. Created `useAbstract` hook with `staleTime: Infinity` and batch fetching. Updated all abstract consumers (PaperList expand, EditPaperDialog, analyze, bulk analyze).
**Why:** Abstracts are ~500 bytes each. At 400 papers, they add ~200KB to the list payload but are only needed when a user expands a row or runs analysis. On-demand loading eliminated this from the initial load.
**Migration:** `20260406020000_add_has_abstract_column.sql`

## Edge function logging hardening (no PR — security hardening only)

**Date:** April 2026
**What:** Redacted or removed all sensitive data from `console.log`/`console.warn`/`console.error` statements in both Supabase edge functions (`analyze-paper/index.ts` and `fetch-paper-metadata/index.ts`).
**Why:** Audit found that logs were leaking auth token fragments, user IDs, paper titles/identifiers, raw Gemini API responses containing paper analysis content, and full error objects with stack traces. All of this was visible in Supabase dashboard logs.
**Files changed:**
- `supabase/functions/analyze-paper/index.ts` — 14 log statements redacted/cleaned
- `supabase/functions/fetch-paper-metadata/index.ts` — 8 log statements redacted/cleaned
**What was removed/redacted:**
- Auth header substring (was logging first 20 chars of JWT)
- User IDs (was logging `user.id`)
- Paper titles, identifiers, and abstract content
- Gemini API key length
- Raw Gemini response text (on success and error paths)
- Full Gemini error response bodies
- Full error objects (replaced with `err.message` extraction)
- DOI values in fallback log messages
**What was preserved:**
- All flow step markers (numbered 1–7 in analyze-paper)
- Retry attempt counts and HTTP status codes
- Generic auth success/failure indicators
- Abstract length (non-identifying metadata)
- Gemini response text length (non-identifying)
- Identifier type and progress counter (e.g., "3/10 (type: doi)")
**Behavior change:** None. Auth flow, retry logic, request/response payloads, error responses to clients, and all business logic are unchanged. Only log verbosity was reduced. One minor detail: in `analyze-paper`, the Gemini error-path previously consumed the response body via `await geminiRes.text()` and appended it to the thrown Error message; now neither happens. The client-facing response is unchanged (hardcoded `"Analysis failed. Please try again later."`).
**Verification:** Build passes, all 147 unit tests pass. No existing Playwright tests exercise the edge functions directly (existing E2E tests cover only dialog UI mechanics). Verification that sensitive data no longer appears in logs was done by code inspection only — runtime log output was not directly inspected (would require deploying functions or running `supabase functions serve`).
**No migration file:** This change does not affect the database.

## PubMed API key migration to server-side storage

**Date:** April 2026
**What:** Moved PubMed API key storage from browser `localStorage` to the `profiles` table in Supabase. The edge function now reads the key server-side after authenticating the request, eliminating client-side key handling entirely.
**Why:** Storing API keys in `localStorage` is a security concern — the key was visible in browser dev tools, persisted across sessions without auth, and was sent in the request body to the edge function. Server-side storage keeps the key within the authenticated backend.
**Migration:** `20260411010000_add_pubmed_api_key_to_profiles.sql`
- Adds `pubmed_api_key TEXT DEFAULT NULL` column to `profiles`
- Also recreates the `profiles` table idempotently (it was missing from the remote DB despite its creation migration being marked as applied)
- Recreates RLS policies, triggers, and the `handle_new_user` function
**Files changed:**
- `supabase/migrations/20260411010000_add_pubmed_api_key_to_profiles.sql` — new migration
- `supabase/functions/fetch-paper-metadata/index.ts` — reads API key from `profiles` table after auth instead of from request body
- `src/integrations/supabase/types.ts` — added `pubmed_api_key` to profiles type
- `src/hooks/useSettings.ts` — complete rewrite: localStorage → Supabase `profiles` table via PostgREST
- `src/components/settings/SettingsDialog.tsx` — updated for async save/remove with loading states
- `src/lib/fetchPaperMetadataEdge.ts` — removed API key from request body; edge function reads it server-side
**Behavior change:** The API key is no longer stored in or read from `localStorage`. Existing keys in `localStorage` are orphaned (harmless). Users must re-enter their API key in the Settings dialog after this migration. The Settings dialog now shows a loading spinner while fetching the key from the server.
**Verification:** Build passes, all 147 unit tests pass. Edge function deployed. Migration applied to remote DB.

## Manual-add dialog UX fix

**Date:** April 2026
**What:** Fixed bug where Add Paper dialog closed on manual-add failure, losing user input.
**Root cause:** `addPaperManually` returned `void` (never threw); `handleManualSubmit` unconditionally called `resetAndClose()`.
**Fix:** `addPaperManually` now returns `Promise<boolean>` — `false` on all failure paths (no userId, invalid year, invalid PMID, duplicate, DB error), `true` on success. Dialog's `handleManualSubmit` only calls `resetAndClose()` when result is `true`.
**Files changed:**
- `src/hooks/papers/usePaperMutations.ts` — `addPaperManually` returns `boolean`
- `src/components/papers/AddPaperDialog.tsx` — `onSubmitManual` prop type updated, conditional close
- `src/hooks/papers/__tests__/usePaperMutations.test.ts` — 7 tests covering all return-value paths
**No migration needed.** No DB changes.

## Bulk import assignment-failure visibility

**Date:** April 2026
**What:** Made project/tag assignment failures after bulk import visible to the user.
**Root cause:** Both `bulkImportPapers` and `bulkImportFromParsedData` called `bulk_set_paper_projects` and `bulk_set_paper_tags` RPCs without checking the error return. If assignment failed, papers were imported successfully but ended up without the requested project/tag assignments — with no user-visible feedback.
**Fix:** Both functions now capture the `error` return from assignment RPCs. On failure, a warning toast is shown with `variant: "destructive"` that says which assignment(s) failed, while preserving the accurate paper import counts. Successfully inserted papers are never rolled back.
**Files changed:**
- `src/hooks/papers/useBulkMutations.ts` — error handling for `bulk_set_paper_projects` / `bulk_set_paper_tags` in both `bulkImportPapers` and `bulkImportFromParsedData`
- `src/hooks/papers/__tests__/useBulkMutations-assignment.test.ts` — 8 tests covering assignment success, project-only failure, tag-only failure, both-failure, and cache invalidation behavior
**No migration needed.** No DB changes. No rollback of inserted papers.

## Fix cross-user uniqueness bug in pool/exclusion tables

**Date:** April 2026
**What:** Fixed a bug where two different users could not add the same keyword or study type to their own independent pools.
**Root cause:** All four pool tables had global `UNIQUE` constraints (`*_term_key`) that enforced uniqueness on `keyword` or `study_type` across ALL users, not per-user. These constraints were likely created by the Supabase dashboard and overrode the per-user `UNIQUE(user_id, keyword)` constraints defined in the original migrations.
**Affected tables:**
- `keyword_pool` — had `UNIQUE(keyword)` via `keyword_pool_term_key`
- `keyword_exclusion_pool` — had `UNIQUE(keyword)` via `keyword_exclusion_pool_term_key`
- `study_type_pool` — had `UNIQUE(study_type)` via `study_type_pool_term_key`
- `study_type_exclusion_pool` — had `UNIQUE(study_type)` via `study_type_exclusion_pool_term_key`
**Fix:** Dropped all four global `*_term_key` constraints and created per-user unique indexes using `lower()` for case-insensitive dedup:
- `idx_keyword_pool_user_keyword` on `(user_id, lower(keyword))`
- `idx_keyword_exclusion_pool_user_keyword` on `(user_id, lower(keyword))`
- `idx_study_type_pool_user_study_type` on `(user_id, lower(study_type))`
- `idx_study_type_exclusion_pool_user_study_type` on `(user_id, lower(study_type))`
**Migration:** `20260412010000_fix_pool_global_unique_constraints.sql`
**Files changed:** Migration only. No frontend code changes needed — hooks already query per-user and handle `23505` errors correctly.
**Verification:** Migration applied to remote DB. Constraints verified via direct SQL query — all global `*_term_key` constraints removed, all per-user indexes created.
**Precedent:** Same bug class as the earlier `papers_pmid_key` / `papers_doi_key` fix (migration `20260327000000`).

## Fix global uniqueness on projects/tags + restore RLS on 9 tables

**Date:** April 2026
**What:** Two critical schema-drift fixes found during a comprehensive remote-DB audit.

**Fix A — Global uniqueness on `projects.name` and `tags.name`:**
Same bug class as the pool/exclusion and papers fixes. Global `UNIQUE(name)` constraints (`projects_name_key`, `tags_name_key`) prevented different users from creating projects or tags with the same name.
- Dropped `projects_name_key` and `tags_name_key`
- Created `idx_projects_user_name` on `(user_id, lower(name))` and `idx_tags_user_name` on `(user_id, lower(name))`
**Migration:** `20260412020000_fix_projects_tags_global_unique.sql`

**Fix B — Overly permissive RLS ("Allow all access") on 9 tables:**
These tables had dashboard-created "Allow all access" policies (qual=true, with_check=true) that let any authenticated user read/write any other user's data: `projects`, `tags`, `keyword_pool`, `keyword_exclusion_pool`, `study_type_pool`, `study_type_exclusion_pool`, `synonym_pool`, `paper_projects`, `paper_tags`.
- Dropped "Allow all access" policy on each table
- Recreated correct per-user policies from canonical migration definitions
- Enabled + forced RLS on all 9 tables
- `SECURITY DEFINER` RPCs (set_paper_tags, bulk_set_paper_projects, safe_bulk_insert_papers, etc.) are unaffected — they bypass RLS by design
**Migration:** `20260412030000_fix_rls_all_tables.sql`

**Files changed:** Two migration files only. No frontend code changes.
**Verification:** Both migrations applied to remote DB. Post-migration SQL queries confirmed:
- No global unique constraints on projects/tags
- Per-user unique indexes exist
- No "Allow all access" policies remain on any table
- All 9 tables have correct named per-user policies (31 total)
- All 9 tables have `relrowsecurity=true` and `relforcerowsecurity=true`

**Audited and confirmed correct:**
- `user_id` nullability — all tables already have `NOT NULL` at the DB level
- `paper_attachments` UPDATE RLS policy — no UPDATE code path exists in the app; non-issue

## Fix pool tables FK — add ON DELETE CASCADE

**Date:** April 2026
**What:** The 5 pool tables (`keyword_pool`, `keyword_exclusion_pool`, `study_type_pool`, `study_type_exclusion_pool`, `synonym_pool`) had FK constraints to `auth.users(id)` with `NO ACTION` delete rule. Replaced with `ON DELETE CASCADE` so that deleting a user automatically cleans up their pool entries.

**Root cause:** Original migrations created these tables without any FK on `user_id`. The Supabase dashboard later auto-created FK constraints, but with `NO ACTION` instead of the intended `CASCADE`.

**Pre-migration audit:**
- All user_ids in pool tables map to existing auth.users (0 orphan rows)
- 3 auth.users exist; 2 distinct user_ids appear across pool tables
- Existing FKs confirmed via `information_schema` query — all 5 had `NO ACTION`

**Migration:** `20260412040000_add_pool_tables_fk_cascade.sql`
- Drops existing `*_user_id_fkey` constraints on all 5 pool tables
- Recreates with `REFERENCES auth.users(id) ON DELETE CASCADE`

**Post-migration verification:**
- All 5 pool tables now show `CASCADE` delete rule
- `paper_attachments` was already correct (`CASCADE`)
- All data intact (row counts unchanged)
- TypeScript check passes, all 180 tests pass

**Files changed:** One migration file only. No frontend code changes.

## Fix papers/projects/tags FK — add ON DELETE CASCADE

**Date:** April 2026
**What:** `papers`, `projects`, `tags` had FK constraints to `auth.users(id)` with `NO ACTION` despite original migrations defining `ON DELETE CASCADE`. Same dashboard-drift root cause as the pool tables.

**Pre-migration audit:**
- 0 orphan rows across all 3 tables (689 papers, 34 projects, 82 tags)
- 2 distinct user_ids, all mapping to existing auth.users

**Migration:** `20260412060000_fix_papers_projects_tags_fk_cascade.sql`
- Drops existing NO ACTION constraints, recreates with ON DELETE CASCADE
- Also cleans up leftover `tmp_verify_fk()` audit function

**Post-migration verification:**
- All 10 user_id FK constraints across the entire schema now show CASCADE
- paper_attachments and profiles were already correct — not touched
- All data intact, TypeScript passes, 180 tests pass
- App-level: dashboard loads, projects/tags management works

**Files changed:** One migration file only. No frontend code changes.

**FK cascade status — complete:**
All user-scoped tables now have correct `ON DELETE CASCADE` to `auth.users(id)`. No further FK work needed.

## Evidence gathering (no PR — investigation only)

**Date:** April 2026
**What:** Ran EXPLAIN ANALYZE on all key queries via temporary PL/pgSQL wrapper. Generated synthetic data at 500/2K/5K/10K paper tiers. Measured DB execution times at each scale.
**Finding:** At current scale (389 papers), all queries execute in <40ms. Network RTT (~200ms) dominates. Keyword RPCs scale O(n×k) and reach ~225–275ms at 10K papers. Phase C optimization deferred — see [decisions-and-triggers.md](decisions-and-triggers.md).

## Notes + search wave (PRs #84–#88)

**Date:** April 2026
**What:** Two related capability waves shipped back-to-back.

**Notes feature (PRs #84–#87):**
- PR #84 — Added `notes text` column on `papers` (nullable, no default) and a Notes `<Textarea>` in the Edit Paper dialog. Loaded with the existing list query, persisted via the existing `updatePaper` mutation. No new RPCs, indexes, or RLS.
- PR #85 — Sticky-note icon in the list action cell opens a popover preview of the notes text. Shown only for papers with non-whitespace notes. No extra fetch.
- PR #86 — Tri-state "Has Notes" filter (`all | has | none`) in the filter bar. Implemented as a PostgREST predicate in `buildPapersQuery.ts` using POSIX regex (`[^[:space:]]` / `^[[:space:]]*$`) so NULL and whitespace-only notes both count as "no notes" — matches the list-indicator semantics.
- PR #87 — Migration `20260417020000_add_notes_to_search.sql` regenerates `papers.search_vector` to include `notes` at weight D, and adds `OR p.notes ILIKE …` to `search_papers_short`. Ranking hierarchy: A = title, B = abstract, C = journal + authors, D = notes. Migration applied to live Supabase.

**Search behavior (PR #88):**
- Migration `20260417030000_prefix_search.sql` replaces the body of the `search_papers` RPC. Old behavior used `websearch_to_tsquery`, which tokenizes and stems user input into complete lexemes — so `guideli` (lexeme `guideli`) did not match the stored lexeme `guidelin` from "guideline" until the full word was typed. New behavior splits the input on whitespace, strips only the ten tsquery operator/control characters (`& | ! ( ) : * < > ' " \`), appends `:*` to each non-empty token, `&`-joins them, and feeds the result to `to_tsquery('english', …)`. Unicode letters are preserved (Postgres regex character classes match per codepoint), so non-English content (Latin diacritics, Cyrillic, Hebrew, Arabic, CJK) continues to be searchable. Empty / all-blacklisted / whitespace-only input is guarded — `to_tsquery('')` is never called.
- Unchanged: `search_vector` column, `idx_papers_search_vector` GIN index, `search_papers_short` ILIKE path, length-1-2 routing, frontend code, query keys, types, debounce.
- Deliberately removed: `websearch_to_tsquery` sugar (quoted phrase, explicit `OR`, `-` exclusion). None were surfaced in the UI.
- Migration applied to live Supabase. Manual verification confirmed partial-input matching (e.g., `Ast` → `Asth` → `Asthma` all return the "Asthma" paper) and monotonic narrowing across multi-syllable terms.

**Files changed (cumulative):** `papers.notes` column add; `papers.search_vector` regenerated twice (notes inclusion, then unchanged across PR #88 since only the RPC body changed); two new RPC bodies (`search_papers`, `search_papers_short`); one new column-presence predicate in `buildPapersQuery.ts`; new UI surfaces for editing/viewing/filtering notes. No existing migration was modified — all changes are additive.

## Search wave — keywords in search + server-side attribution + quoted phrases (PRs #91–#93)

**Date:** April 2026
**What:** Three back-to-back PRs extending search end-to-end. All merged and live.

**Keywords in search_vector + per-field attribution (PR #91):**
- Migration `20260420010000_keywords_in_search_with_attribution.sql` drops + rebuilds `papers.search_vector` so `keywords::text` is included at weight C, alongside `authors::text` and `journal`. Title stays A, abstract B, notes D.
- Recreates `idx_papers_search_vector` GIN index on the rebuilt column.
- `DROP FUNCTION IF EXISTS search_papers(...)` then recreates it with return columns `(paper_id UUID, rank REAL, matched_title BOOLEAN, matched_abstract BOOLEAN, matched_authors BOOLEAN, matched_journal BOOLEAN, matched_notes BOOLEAN, matched_keywords BOOLEAN)`. Per-field flags computed by testing each field's own `to_tsvector('english', coalesce(field, ''))` against the same prefix-aware tsquery used in the WHERE clause. Sanitization rule unchanged from `20260417030000_prefix_search.sql` (whitespace split + tsquery-operator blacklist + `:*` per token + `&`-join, Unicode preserved).
- `DROP FUNCTION IF EXISTS search_papers_short(...)` then recreates it with the same eight-column return shape. Flags computed via direct ILIKE for scalar fields and `EXISTS (SELECT 1 FROM jsonb_array_elements_text(...) WHERE elem ILIKE …)` for `authors` and `keywords`.
- `GRANT EXECUTE ... TO authenticated` on both.
- Client: `src/hooks/papers/types.ts` gains a `MatchFlags` interface mirroring the SQL return columns 1:1 (snake_case). `src/hooks/useFilterState.ts` replaces `serverSearchIds: Set<string>` and `shortSearchIds: Set<string>` with `Map<string, MatchFlags>` and exports a memoized `searchMatchFlags`. `src/components/papers/PaperList.tsx` adds a `MATCH_FIELD_ORDER` constant (Title, Abstract, Authors, Journal, Notes, Keywords) and renders a read-only "Matched in: …" sub-line of outline `<Badge>`s on each matching row after the project-chips line. The sub-line is hidden when search is empty or only non-search filters are active. `src/pages/Dashboard.tsx` threads `searchMatchFlags` from the hook into `<PaperList />`.

**Quoted phrase search (PR #92):**
- No migration. `src/hooks/useFilterState.ts` detects a `"…"` wrapper on the debounced query and, when present with a non-empty inner string of ≥1 character, routes to a new phrase-search mode that reuses the existing `search_papers_short` RPC with the inner string wrapped in `%…%` for per-field ILIKE + `EXISTS` over jsonb arrays. Phrase mode takes priority over FTS (≥3 chars) and short-query (1–2 chars) modes via mutually-exclusive `!usePhraseSearch` guards; unquoted behavior is bit-identical to PR #91.
- Literal match — no stemming, no tokenization, Unicode-safe, punctuation-preserving (e.g. `"COX-2"`, `"研究"`).
- A single quote character, an unterminated quote, or `""` all fall back to the regular FTS/short path.
- The same six `matched_*` columns flow through, so the "Matched in: …" sub-line works identically for phrase queries.

**Placeholder-based discoverability hint (PR #93):**
- No migration. Single-line change in `src/components/papers/SearchFilters.tsx`: placeholder updated to `Search titles, authors, notes, keywords... Use "..." for exact phrase` (JSX expression form because the literal contains double quotes).
- An initial helper-line prototype was implemented in a first commit and then reverted in a follow-up commit on the same branch per user direction — the final net diff vs main is the one-line placeholder change only.

**Files changed (cumulative across PRs #91–#93):**
- New migration: `supabase/migrations/20260420010000_keywords_in_search_with_attribution.sql`
- `src/hooks/papers/types.ts` (new `MatchFlags` interface)
- `src/hooks/useFilterState.ts` (three-mode routing, `searchMatchFlags` map export)
- `src/components/papers/PaperList.tsx` (`MATCH_FIELD_ORDER`, "Matched in: …" sub-line)
- `src/pages/Dashboard.tsx` (thread `searchMatchFlags` prop)
- `src/components/papers/SearchFilters.tsx` (placeholder text)

**Verification:**
- Migration `20260420010000_keywords_in_search_with_attribution.sql` applied to live Supabase via SQL Editor. Post-deploy SQL confirmed both RPCs return the six `matched_*` boolean columns in correct order.
- Manual end-to-end check: keyword-only matches surface `Matched in: Keywords`; multi-field matches render chips in fixed order; phrase queries on multi-word substrings (`"muscle protein synthesis"`) return literal matches with no stemmer surprise; clearing the search box removes all sub-lines; non-search filters alone render no sub-line.
- `npx tsc --noEmit`, `npx vitest run`, `npm run build` all clean after each PR.

## Docs normalization for the search wave (PR #94)

**Date:** April 2026
**What:** Docs-only normalization so future planning sessions accurately reflect the completed search wave (PRs #91–#93). No code, schema, or behavior change.
**Files changed:**
- `docs/start-here.md` — corrected the stale "quoted phrases deliberately removed" claim (true for PR #88, superseded by PR #92), added a section covering PRs #91–#93, extended the "Key files" table with `useFilterState.ts`, `papers/types.ts`, `SearchFilters.tsx`, and the two search-related migrations, updated "Current recommendation" through PR #93.
- `README.md` — added phase 6 to "Current status (April 2026)".
- `docs/migration-history.md` — appended the "Search wave — keywords in search + server-side attribution + quoted phrases (PRs #91–#93)" section above.
**No migration.** No DB change.

## Saved Searches / Filter Presets — MVP (PR #96)

**Date:** April 2026
**What:** First user-facing capability beyond the search wave. Users can snapshot the current filter/search configuration under a name, list saved presets alphabetically, load one (full replacement of saved state), and delete with a confirmation.

**Migration (applied to live Supabase):** `supabase/migrations/20260421010000_add_filter_presets.sql`
- New table `public.filter_presets` (`id uuid pk`, `user_id uuid → auth.users(id) on delete cascade`, `name text`, `payload jsonb`, `created_at timestamptz`, `updated_at timestamptz`, all `NOT NULL`).
- Case-insensitive unique index `idx_filter_presets_user_name` on `(user_id, lower(name))` enforces per-user name uniqueness; duplicate INSERTs surface Postgres error `23505`, which the client renders as a "Name already taken" toast.
- Lookup index `idx_filter_presets_user_id` on `(user_id)`.
- `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on the table.
- Four RLS policies, one per CRUD verb, all `USING (auth.uid() = user_id)` / `WITH CHECK (auth.uid() = user_id)`.
- `update_updated_at_column()` trigger reused for `BEFORE UPDATE`.

**Why JSONB instead of individual columns:** the payload is round-tripped as a whole; nothing queries its internal keys. JSONB means adding/removing a filter field later is a zero-schema-change operation. Type safety is recovered client-side via a Zod `safeParse` at the read boundary; rows that fail validation are dropped from the menu with a `console.warn` so one corrupt row never breaks the dropdown.

**Saved payload (Zod schema in `useFilterPresets.ts`):** `version: 1` sentinel + 8 user-state fields — `searchQuery: string` (saved **raw, verbatim** including surrounding quotes so phrase searches like `"muscle protein synthesis"` round-trip exactly), `yearFrom: string`, `yearTo: string`, `studyType: string`, `notesPresence: "all" | "has" | "none"`, `selectedKeywords: string[]`, `selectedProjectId: string | null`, `selectedTagId: string | null`. Sort state is intentionally **not** in the payload — it is a view concern. No other field is in the schema.

**Load semantics — full replacement.** `applyPreset` invokes each of the 8 setters exactly once with the saved value. There is no merge, no diff, no partial overlay. The preset name uniquely determines the resulting filter state. Stale-ID guard: if the saved `selectedProjectId` or `selectedTagId` no longer exists in the user's current `projects`/`tags` lists, the field is set to `null` and a gentle toast surfaces ("The project/tag saved in this preset no longer exists — skipped"). The preset still loads.

**Files changed (new + modified):**
- `supabase/migrations/20260421010000_add_filter_presets.sql` — new table + RLS + indexes + trigger.
- `src/integrations/supabase/types.ts` — `Row`/`Insert`/`Update` rows for `filter_presets`.
- `src/lib/queryKeys.ts` — `filterPresets.all(userId)` key.
- `src/hooks/useFilterPresets.ts` — new hook: `useQuery` list (alphabetical, case-insensitive, `staleTime: 60_000`), create + delete `useMutation`s with 23505-aware error toast, pure `applyPreset` and `parsePresetPayload`/`validatePresetName`/`buildPresetPayload` helpers.
- `src/hooks/useFilterState.ts` — exposed `setSelectedKeywords` (the existing return surface only had `handleKeywordToggle`; preset restore needs the direct array setter).
- `src/components/papers/FilterPresetsMenu.tsx` — new component: shadcn `DropdownMenu` (Save row + Saved-searches list with delete trash), Save `Dialog` (autofocused `Input`, `maxLength=80`, Enter submits), Delete `AlertDialog` confirmation. Empty state reads "No saved searches yet".
- `src/components/papers/SearchFilters.tsx` — mounts `<FilterPresetsMenu />` in the actions row before the Clear button; threads 7 new props.
- `src/pages/Dashboard.tsx` — wires `useFilterPresets({ userId })`, `getCurrentPresetPayload` (calls `buildPresetPayload`), and `handleLoadPreset` (calls `applyPreset` and toasts on `droppedProjectId`/`droppedTagId`).
- `src/hooks/__tests__/useFilterPresets.test.ts` — 18 unit tests covering `applyPreset` (default / fully-populated / stale-project / stale-tag / both-stale), `parsePresetPayload` (valid + multiple invalid shapes including future-version and bad enum), `validatePresetName` (empty / whitespace / overlength / at-limit), `buildPresetPayload` (version sentinel attach).

**Verification:**
- `npx tsc --noEmit`, `npx vitest run` (203/203 pass), `npm run build`, `npm run lint` — all clean (no new lint issues vs main).
- Migration applied to live Supabase via SQL Editor.
- Post-deploy SQL spot-checks confirmed: 6 columns all `NOT NULL` with correct types; both `relrowsecurity` and `relforcerowsecurity` are `true`; four RLS policies (one each for SELECT/INSERT/UPDATE/DELETE); the case-insensitive unique index on `(user_id, lower(name))` is present alongside the user-id lookup index.
- **Cross-user RLS isolation — empirically verified (post-merge).** The earlier handoff noted this check as owed. It has since been performed: the user signed in as two separate accounts (one real, one test) and confirmed each account cannot see the other's rows in `filter_presets`. Treat the empirical end-to-end check as **done**; do not re-flag it as open.

**Explicit MVP exclusions (do not re-propose as if they exist):** rename a preset, overwrite-on-duplicate-name, sharing / public presets / collaboration, import/export of presets, dedicated preset management page or sidebar surface, sort-state persistence in the payload, version history / audit trail for preset edits, auto-run / scheduled presets / saved-search alerts / smart folders / search-within-the-preset-list / drag-reorder / preset folders or tags, any change to existing search routing, `Matched in:` attribution, or `onClearFilters` behavior.

## Saved Searches / Filter Presets — update-existing-loaded-preset (PR #98)

**Date:** April 2026
**What:** First follow-up on the presets MVP. Adds a fifth user-visible action to the Presets dropdown — *Update "<name>"* — so a user can load a preset, tweak the current filters/search, and overwrite that same preset's stored payload **without** deleting and re-saving. No schema change, no search-behavior change, no payload-shape change.

**UX.** After a successful Load — or after a successful Save — the target preset becomes the **currently loaded preset**. When a preset is loaded, the Presets dropdown shows an extra item directly under *Save current search…*: `Update "<loaded preset name>"`. Clicking it opens an AlertDialog with the copy *"<name> will be overwritten with the current filters and search. The preset name stays the same. This cannot be undone."* On confirm, the preset's `payload` is overwritten with the current dashboard state. The preset name is preserved. The item is hidden when no preset is loaded. The loaded-preset pointer is cleared on Clear Filters and on Deleting the loaded preset — so the *Update* action cannot target a stale row.

**Targeting rule — id, not name.** The UPDATE mutation targets the preset by `id`, never by name lookup. This means a rename or duplicate-name scenario (neither exists in the MVP, but reserved for future) cannot silently overwrite the wrong row. The existing case-insensitive unique index on `(user_id, lower(name))` is unaffected because the mutation deliberately does not touch the `name` column. The existing `update_updated_at_column()` trigger refreshes `updated_at` as normal.

**No schema / migration change.** The `filter_presets` table, RLS policies, unique index, `updated_at` trigger, and the Zod payload schema (`version: 1` + 8 fields) are all unchanged. Nothing in this PR required SQL work.

**Files changed:**
- `src/hooks/useFilterPresets.ts` — added `updatePresetMutation` (id-targeted `UPDATE { payload }`), added `updatePreset` callback, extended the hook's return with `isUpdating` and `updatePreset`. Changed `savePreset` to resolve to the created `FilterPreset | null` (was `boolean`) so the caller can set the just-created row as "currently loaded" without a re-fetch round-trip.
- `src/pages/Dashboard.tsx` — added `loadedPresetId: string | null` state + `loadedPreset` memo. Wired `handleSavePreset`, `handleLoadPreset`, `handleDeletePreset`, `handleClearFilters`, and new `handleUpdateLoadedPreset` — set / clear the loaded-preset pointer at the correct points so *Update* can never target a stale or already-deleted row.
- `src/components/papers/FilterPresetsMenu.tsx` — new `loadedPreset` / `isUpdating` / `onUpdateLoaded` props; conditional `Update "<name>"` DropdownMenuItem; AlertDialog confirmation that keeps itself open on mutation failure so the user can retry.
- `src/components/papers/SearchFilters.tsx` — threaded the three new props through.

**Verification:**
- `npx tsc --noEmit`, `npx vitest run`, `npm run build`, `npm run lint` — all clean.
- Manual flow confirmed live: load a preset → tweak filters → reopen dropdown → *Update "<name>"* appears as the second item → confirm → preset row reflects the new payload; label of the action correctly updates when a different preset is loaded; Clear Filters and deleting the loaded preset both hide the *Update* item.

**Explicit non-goals (do not re-propose as if they exist):** rename a preset, rename via the update flow, a per-row edit pencil icon, any form-based payload editor, version history of past payloads, bulk-update across presets. The MVP-exclusions list from PR #96 remains in force — PR #98 adds exactly one new action and does not reopen any earlier exclusion.

## Saved Searches / Filter Presets — dropdown count label (PR #99)

**Date:** April 2026
**What:** One-line UI polish on top of the presets capability. The *Saved searches* label inside the Presets dropdown now appends the total preset count, rendered as `Saved searches · N`. Users see the total at a glance and know to scroll when the visible rows are fewer than the total (the list is clipped at `max-h-[320px]`).

**Why a count label and not a visible scrollbar.** A first attempt added an always-visible thin scrollbar via `::-webkit-scrollbar` + `scrollbar-width: thin`. On macOS Chromium (Chrome, Safari, and Electron builds) the OS-level overlay-scrollbar mode overrode those styles even with `-webkit-appearance: none` — `offsetWidth − clientWidth` stayed at `0` in live verification. The count label is OS-agnostic, adds zero visual chrome, and is strictly more informative than a scrollbar (it communicates the total as well as "there is more").

**No schema / behavior change.** Single literal edit in the JSX template of `FilterPresetsMenu.tsx`. No new state, no new props, no changes to hooks, payload schema, RPCs, or search behavior.

**Files changed:**
- `src/components/papers/FilterPresetsMenu.tsx` — the `DropdownMenuLabel` text now reads `` `Saved searches${presets.length > 0 ? ` · ${presets.length}` : ""}` `` so the count is omitted when there are zero presets (empty-state copy still renders below).

**Verification:** `npx tsc --noEmit` clean; verified live in the preview — label rendered `Saved searches · 11` for an account with 11 saved presets.

## Saved Searches / Filter Presets — loaded-preset dirty-state indicator (PR #101)

**Date:** April 2026
**What:** Adds a visual unsaved-changes signal for the currently loaded preset. When a preset is loaded and the current dashboard filter/search state diverges from its stored `payload`, the Presets trigger button shows a small accent dot (top-right, `bg-primary` with a `ring-2 ring-background`) and the trigger's `aria-label` flips from `Presets` to `Presets — unsaved changes`. Inside the dropdown, the existing `Update "<name>"` item is **enabled when dirty** and **disabled when clean** (shadcn's standard muted + `cursor-not-allowed` styling). When no preset is loaded, neither the dot nor the Update item is shown — unchanged from prior behavior.

**Derivation — pure, no schema, no migration.** A new exported helper `arePresetPayloadsEqual(a, b)` in `src/hooks/useFilterPresets.ts` compares the 8 payload fields. Scalars (`version`, `searchQuery`, `yearFrom`, `yearTo`, `studyType`, `notesPresence`, `selectedProjectId`, `selectedTagId`) compare with strict `===`; `selectedKeywords` is compared **order-insensitively** as a set (same length + same members) so toggling a keyword off and back on does not register as dirty. `applyPreset` still restores keyword order on load — only the dirty comparator is order-insensitive. A `version` mismatch reads as dirty (defensive / future-proof). In `Dashboard.tsx`, `isLoadedPresetDirty` is a `useMemo` over `loadedPreset` and the existing `getCurrentPresetPayload` callback. No new state, no effects, no DB column, no mutation changes.

**No tooltip / `title` on the disabled Update item.** Disabled Radix `DropdownMenuItem`s are not a reliable hover/focus target across browsers — the `title` attribute may not appear consistently. The signal is the **trigger dot's presence/absence** before the menu opens, reinforced by the muted/disabled item once the menu is open. This decision is final; do not re-propose adding a tooltip.

**Rename interaction (forward reference).** Rename (added in PR #102, below) only touches `name`, never `payload`. Because the dirty comparator looks at payload fields only, **rename is never affected by — and never affects — the dirty-state signal**.

**Files changed:**
- `src/hooks/useFilterPresets.ts` — added exported pure helper `arePresetPayloadsEqual`. No change to hook return surface, no new mutations, no schema or Zod changes.
- `src/pages/Dashboard.tsx` — imported `arePresetPayloadsEqual`, added `isLoadedPresetDirty` `useMemo` colocated with the existing `loadedPreset` memo, threaded `isLoadedPresetDirty` into `<SearchFilters />`.
- `src/components/papers/SearchFilters.tsx` — one new prop `isLoadedPresetDirty: boolean`, passed straight through to `<FilterPresetsMenu />`.
- `src/components/papers/FilterPresetsMenu.tsx` — accepts `isLoadedPresetDirty`. Adds the trigger-button dot conditionally on `loadedPreset && isLoadedPresetDirty`. Trigger gains `relative` class + state-aware `aria-label`. Update item's `disabled` becomes `!isLoadedPresetDirty || isUpdating`; no `title` is set.
- `src/hooks/__tests__/useFilterPresets.test.ts` — 12 unit tests for `arePresetPayloadsEqual` covering identical payloads, each of the 8 fields differing in isolation (`it.each`), order-insensitive keyword equality, length-mismatch keywords, `null` vs `""` distinction on `selectedProjectId`, version mismatch, and whitespace/case differences in `searchQuery`.

**No schema, RLS, payload, or migration change.** Purely derived UI state.

**Verification:**
- `npx tsc --noEmit`, `npx vitest run` (220/220 pass — 208 prior + 12 new), `npm run build`, `npm run lint` — all clean (no new lint issues vs main).
- Manual flow confirmed live: load a preset → no dot, Update disabled → tweak any tracked field → dot appears, Update enables → revert the tweak → dot clears, Update disables → toggle a keyword off and back on → state stays clean → click Update → dot clears after the mutation resolves.

**Explicit non-goals (do not re-propose):** an explanatory tooltip on the disabled Update item, a per-row `• modified` suffix, a persistent banner / toast about unsaved changes, state-aware copy on the Update item (`Save changes` / `No changes`), a full diff view of current vs saved payload, autosave, "Revert to saved" action, navigate-away confirm dialog.

## Saved Searches / Filter Presets — rename action (PR #102)

**Date:** April 2026
**What:** Users can now rename an existing preset without deleting and re-saving. Each preset row in the Presets dropdown gains a per-row pencil icon between the name button and the existing trash button. Clicking the pencil closes the menu and opens a small dedicated Rename dialog with the current name prefilled and selected. Submitting writes the new name to the targeted row by `id`; payload, `created_at`, and `id` are untouched.

**Targeting rule — id, not name.** The UPDATE mutation does `update({ name }).eq("id", id)` — it can never accidentally rename a different row by name lookup. The existing case-insensitive unique index `idx_filter_presets_user_name` on `(user_id, lower(name))` enforces uniqueness; conflicts surface as Postgres `23505` and the client renders the existing `Name already taken` toast (same idiom as the create flow). The existing `update_filter_presets_updated_at` trigger refreshes `updated_at` as normal.

**Validation — reused verbatim.** `validatePresetName` is the source of truth: trim → reject if empty → reject if > `PRESET_NAME_MAX_LENGTH` (80). The Rename dialog's `<Input>` carries `maxLength={PRESET_NAME_MAX_LENGTH}` to mirror the Save dialog.

**No-op rename — guarded.** A new pure helper `prepareRename(preset, newName)` in `useFilterPresets.ts` returns one of three outcomes: `invalid` (validation failed), `noop` (trimmed new name byte-identical to current name), or `ok` (real rename). The hook's `renamePreset` callback maps these to side effects — for `noop`, **no Supabase call, no list query invalidation, no `updated_at` bump, no success toast** — the dialog just closes. The Save button in the Rename dialog is disabled when (a) validation would fail, (b) the trimmed draft equals the current name, or (c) a rename mutation is in flight; the form's `onSubmit` is gated on the same memoized condition so Enter doesn't bypass it. Both the dialog's submit handler and the hook's `renamePreset` re-check defensively in case the disable is bypassed (e.g. by a browser extension).

**Case-only rename is allowed.** `"My Preset"` → `"my preset"` (or `"My preset"`) is treated as a real rename — the strings differ after trim, so the mutation runs. Postgres permits the UPDATE because a row never conflicts with itself even when the unique-index expression `lower(name)` collapses to the same key. This preserves the user's ability to fix capitalization.

**Loaded-preset interaction.** If the renamed preset is currently loaded, `loadedPresetId` is unchanged. After the list refetch, the derived `loadedPreset` memo re-resolves the same id to the updated row; `loadedPreset.name` becomes the new name; the `Update "<name>"` label updates automatically. Because rename only touches `name` (never `payload`), the **dirty-state dot from PR #101 is unaffected** — `arePresetPayloadsEqual` compares payload fields only.

**No schema / migration / RLS change.** `filter_presets.name` is already plain `TEXT NOT NULL` with the per-user case-insensitive unique index; the existing UPDATE RLS policy already covers writes. Nothing in this PR required SQL work.

**Files changed:**
- `src/hooks/useFilterPresets.ts` — added pure helper `prepareRename`, added `renamePresetMutation` (id-targeted `UPDATE { name }` with the canonical 23505 → "Name already taken" branch), added `renamePreset` callback that handles validation toast / no-op short-circuit / mutation invocation. Hook return surface gains `renamePreset` and `isRenaming`.
- `src/pages/Dashboard.tsx` — destructured `renamePreset` and `isRenaming` from `useFilterPresets({...})`; threaded them into `<SearchFilters />` as `onRenamePreset` and `presetsRenaming`. No changes to `loadedPresetId` or any preset handler.
- `src/components/papers/SearchFilters.tsx` — added two passthrough props (`onRenamePreset`, `presetsRenaming`) and threaded them into `<FilterPresetsMenu />`.
- `src/components/papers/FilterPresetsMenu.tsx` — per-row Pencil button between the name and trash buttons; new `Rename saved search` Dialog mirroring the Save dialog's structure with autofocus + select-all on the prefilled input; `presetToRename` / `renameDraft` state; memoized `renameSubmitEnabled` (validation + no-op guard + `!isRenaming`); defensive submit handler that re-checks both conditions before delegating to `onRename`.
- `src/hooks/__tests__/useFilterPresets.test.ts` — 8 new unit tests for `prepareRename` covering: real rename with trimming, no-op (exact-equal and trim-equal), case-only difference (real rename, both `"my preset"` and `"My preset"` cases), invalid (empty, whitespace, over-length), and exact-max-length pass-through.

**Verification:**
- `npx tsc --noEmit`, `npx vitest run` (228/228 pass — 220 prior + 8 new), `npm run build`, `npm run lint` — all clean (no new lint issues vs main).
- Manual flow confirmed live: per-row pencil renames a non-loaded preset (toast + new name in list); per-row pencil renames the loaded preset (label of `Update "<name>"` updates automatically, dirty state unaffected); duplicate name surfaces "Name already taken"; whitespace-only name is locally rejected; no-op rename (unchanged trimmed name) closes the dialog with **no network request and no toast** (verified via DevTools Network tab); case-only rename runs as a real rename.

**Explicit non-goals (do not re-propose as if they exist):** autosave or inline / click-on-name rename, bulk rename or rename-via-search-and-replace, version history of past names, "recently renamed" indicator, rename-only docs in this same PR (docs follow-up is its own normalization PR), any change to `payload` / `arePresetPayloadsEqual` / the dirty-dot logic from PR #101, any change to the Save / Update / Delete flows or copy.

**Explicit non-goals (do not re-propose):** a distinct "N of total" indicator when the list is partially scrolled, a custom-styled scrollbar (see "Why a count label" above), a chevron / fade / scroll-hint element, or any other overflow affordance. The count label is the chosen indicator for the current scale.

## Saved Searches / Filter Presets — E2E coverage (PR #104)

**Date:** April 2026
**What:** Added the first focused Playwright spec for the Saved Searches / Filter Presets workflow at `e2e/filter-presets.spec.ts`. The spec exercises the entire user flow through the real UI: save preset, reload page, load preset back, quoted phrase query (`"…"`) round-trip via `searchQuery`, dirty-state dot + `Update "<name>"` enabled-when-dirty / disabled-when-clean semantics, update-overwrites-payload, rename via the per-row pencil (no-op guard verified, case-only rename verified, dirty state unaffected), delete via the trash + `AlertDialog` confirmation, count label `Saved searches · N`, and the empty-state `No saved searches yet` reading. Test isolation uses an `E2E-` name prefix so a `beforeEach` cleanup hook reliably removes leftovers from prior failed runs without touching the user's real presets.

**Cross-user RLS isolation deliberately not covered.** The existing E2E auth harness (`e2e/global-setup.ts`) signs in a single `storageState` account; adding a second account would require multi-user auth plumbing that exceeded the scope of a testing-only PR. The empirical two-account RLS verification documented for PR #96 (Saved Searches MVP) already covers cross-user isolation for `filter_presets`.

**Files changed:**
- `e2e/filter-presets.spec.ts` (new)

**Verification:**
- `npx playwright test e2e/filter-presets.spec.ts` and full `npx playwright test` both passed locally on the PR branch.
- No application code, schema, RPC, RLS, or UI behavior changed.

## Playwright flake stabilization (PR #105)

**Date:** April 2026
**What:** Stabilized the two Playwright flakes observed after PR #104. Testing-side hardening plus one narrow accessibility-only product change.

**Flake 1 — `e2e/mutations.spec.ts:215` (cleanup step).** The cleanup-side selector `dialog.locator("span, div").filter({ hasText: TEST_TAG })` matched every ancestor that contained the tag-name text and could resolve to a disabled shadcn `Button` (the Popover trigger) instead of the actual icon-only X/remove button. The icon-only `<button>` had no accessible name, so a role-based selector was not yet usable.
- **Fix (product, a11y-only):** added `aria-label="Remove project \"<name>\""` and `aria-label="Remove tag \"<name>\""` plus explicit `type="button"` to both icon-only remove buttons in `src/components/papers/EditPaperDialog.tsx`. This is a genuine WCAG improvement for icon-only buttons.
- **Fix (test):** rewrote the cleanup selectors in `e2e/mutations.spec.ts` to use `dialog.getByRole("button", { name: 'Remove project "<name>"' })` (and the tag equivalent), which resolves unambiguously to the X button.

**Flake 2 — `e2e/filter-presets.spec.ts` count-label test (full-suite race).** Under full-suite load, a `Preset saved` / `Preset deleted` / `Preset updated` / `Preset renamed` shadcn toast from the previous mutation could still be animating out (~5s auto-dismiss) when the next click on the Presets trigger fired, intercepting the click and producing inconsistent menu state.
- **Fix (test only):** added `waitForToastDetached(page, title)` (waits for `getByText(title, { exact: true })` to reach `state: "detached"` with a 15s tolerance) and called it at every mutation boundary in the spec's helpers (save, delete, update, rename). Also added `dismissStaleOverlays(page)` called in `beforeEach` — hammers Escape twice and asserts no `dialog` / `alertdialog` / `menu` remains.

**Files changed:**
- `src/components/papers/EditPaperDialog.tsx` — `aria-label` + `type="button"` on the two icon-only remove buttons (a11y-only, no behavior change).
- `e2e/mutations.spec.ts` — role/name selectors for the project/tag X buttons.
- `e2e/filter-presets.spec.ts` — `waitForToastDetached` at mutation boundaries; `dismissStaleOverlays` in `beforeEach`.

**Verification:**
- Focused specs passed.
- Two consecutive full Playwright suite runs at **60/60** each.
- No schema/migration changed; no docs changed in this PR.

## Notes — E2E coverage (PR #106)

**Date:** April 2026
**What:** Added focused Playwright coverage for the Paper Notes workflow at `e2e/notes.spec.ts`, locking in the user-visible behavior shipped in PRs #84–#87 and the search-attribution work from PRs #91–#93. The spec covers five cases:

1. **Add note** via the Edit dialog → row `StickyNote` indicator appears → popover preview shows the note text verbatim (newline + Unicode round-tripped).
2. **Edit existing note** — the Edit dialog's `<Textarea>` round-trips the saved value, and a replacement persists across reopen.
3. **Clear note** — emptying the textarea and saving removes the row indicator (matches the `paper.notes?.trim()` product predicate).
4. **`Has notes` / `No notes` filter** correctly partitions a paper with a note; reset to `All Papers` restores the full list.
5. **Search + `Matched in: Notes` attribution** — typing a unique alphanumeric marker that was planted in `notes` returns the paper, and the row's attribution sub-line shows a `Notes` badge.

**Strategy.** UI-driven only (no direct DB writes). The spec picks two papers from the first ~30 visible rows that currently have no notes indicator and uses them for the run. Each test is self-contained: it seeds the notes state it needs, asserts, and restores the paper to "no notes" before finishing. An `afterAll` hook performs a second defensive clear if a test aborts mid-way. Unique `E2E-NOTES-<timestamp>` tokens make search assertions immune to collisions with the user's real notes content. The search-attribution test uses a deliberately FTS-friendly alphanumeric marker (e.g. `zzqnote<base36-timestamp>`) — a short pure-numeric segment was tried first and silently dropped by the FTS tokenizer, so that path is now ruled out.

**Files changed:**
- `e2e/notes.spec.ts` (new)

**Verification:**
- `npx playwright test e2e/notes.spec.ts` passed.
- Full suite: `npx playwright test` → **65/65** pass.
- `npx vitest run` → **228/228** pass.
- `npx tsc --noEmit`, `npm run build`, `npm run lint` — all clean (no new lint issues vs main).
- No application code, schema, RPC, RLS, or UI behavior changed.

## `raw_keywords` nullable type alignment (PR #107)

**Date:** April 2026
**What:** Closed a small type drift between hand-written and generated Supabase types. The generated types in `src/integrations/supabase/types.ts` declare `papers.raw_keywords` as `string[] | null`, but the hand-written `Paper` interface in `src/types/database.ts` had it as a non-nullable `string[]`. A local inline shape in `useBulkMutations.reevaluateKeywords` (the row type returned by `fetchAllPages`) had the same drift. Both were widened to `string[] | null` so TypeScript reflects what the database can actually return.

**Audit (do not re-audit).** Every `raw_keywords` usage in `src/` was reviewed:
- 4 insert payloads (`usePaperMutations.ts:89`, `useBulkMutations.ts:102`, `useBulkMutations.ts:225`, `useBulkMutations.ts:378`) — all already produce a non-null array via `|| []`. No change.
- 1 column-list reference (`usePapers.ts:72`) — string in a SELECT, no value access. No change.
- 1 property-access read (`useBulkMutations.ts:677`) — already null-safe via `paper.raw_keywords || []`. No change.

No new null guards were required. No behavior change. No new tests were added — the only code-level change is a TypeScript type widening; the single read site was already null-safe.

**Files changed:**
- `src/types/database.ts` — `raw_keywords: string[]` → `string[] | null`.
- `src/hooks/papers/useBulkMutations.ts` — local inline row type for `reevaluateKeywords` updated to match.

**Verification:**
- `npx tsc --noEmit` — clean.
- `npx vitest run` — 228/228 pass.
- `npm run build` — clean.
- `npm run lint` — no new issues vs main.

**Explicit non-goals.** No schema or migration changed. No regenerated Supabase types. No search/import/UI behavior change. No docs change in that PR (this entry is the docs follow-up).

## `Matched in:` search-attribution — E2E coverage (PR #109)

**Date:** April 2026
**What:** Added a focused Playwright spec at `e2e/search-attribution.spec.ts` that locks in the server-driven `Matched in:` UI shipped in PRs #91–#93. The spec covers all six supported attribution sources — **Title, Abstract, Authors, Journal, Notes, Keywords** — with one test per source. Each test asserts that searching a token planted in only that field surfaces the seeded paper's row with the correct `Matched in: <Field>` badge, scoped to the parent of the `Matched in:` `<span>`.

**Strategy.** UI-driven seeding through the existing Edit Paper dialog (no service-role helpers exist in this repo, and the dialog already exposes all six searchable fields). `beforeAll` opens the first paper, captures every searchable field's current value (waiting for the `useAbstract` hook to finish so the abstract read is the real DB value), and **appends** a per-field unique alphanumeric token (`e2eattr<field><base36-timestamp>`) to all six fields in a single Save. Each token appears in exactly one field, so a search for any one token exercises that field's `matched_*` flag in isolation. `afterAll` restores the captured originals through the same dialog → no persistent test pollution.

**Row scope.** Every test locates the seeded row by the **title token**, because the title cell is the only cell guaranteed to render seeded text in the collapsed virtual table — abstract is fetched on demand for expanded rows, notes live in a popover, and keywords live in a separately-toggled column. This was a real bug in the first iteration of the spec (filtering rows by the abstract token returned no rows even when the search match was correct) and is now the documented row-scope rule.

**Files changed:**
- `e2e/search-attribution.spec.ts` (new)

**Verification:**
- `npx playwright test e2e/search-attribution.spec.ts` — 7/7 pass (6 new + setup).
- Full suite: `npx playwright test` → **71/71** pass.
- `npx vitest run` → 228/228 pass.
- `npx tsc --noEmit`, `npm run build`, `npm run lint` — all clean (no new lint issues vs main).

**Explicit non-goals.** Testing-only. No application behavior, search behavior, RPC, SQL, schema, or migration changed. No docs change in that PR (this entry is the docs follow-up). `Matched in:` remains server-driven — the client still does not re-tokenize the query.

## Internal `PresetNameForm` extraction (PR #111)

**Date:** April 2026
**What:** Refactored `src/components/papers/FilterPresetsMenu.tsx` to extract a small **internal** `PresetNameForm` component (in the same file — no new file). The component renders the shared `<form>` + `<Input>` + `<DialogFooter>` with Cancel + Save buttons that the Save Preset and Rename Preset dialogs both used. The parent retains the `<Dialog>` / `<DialogContent>` / `<DialogHeader>` / `<DialogTitle>` / `<DialogDescription>` JSX verbatim, all state (`saveOpen`, `nameDraft`, `presetToRename`, `renameDraft`), both refs (`inputRef`, `renameInputRef`), the two autofocus useEffects (Save: focus only; Rename: focus + select-all), both submit handlers (`handleSaveSubmit`, `handleRenameSubmit`) including all validation, the no-op rename short-circuit, the case-only rename allowance, the `23505` → "Name already taken" handling, the `renameSubmitEnabled` memo, and the Rename `<Dialog>`'s `onOpenChange` `!isRenaming` guard.

**Defensive form-onSubmit guard for Save** — intentional. The shared form's `<form>` `onSubmit` defensively gates on `submitDisabled` before invoking the parent's handler. The Save dialog previously had **no** such guard at the form level (only the button itself was disabled); the Rename dialog already had one (introduced in PR #102). Lifting the guard into `PresetNameForm` aligns Save's Enter-key path with Rename's existing defensive idiom. Observably equivalent in normal use because the Save button is already disabled in the same condition and `handleSaveSubmit` re-validates via `validatePresetName`. Called out explicitly in the PR body so reviewers do not misread it as a new product behavior.

**Files changed:** `src/components/papers/FilterPresetsMenu.tsx` only (+93 / −59).

**Verification:** `npx tsc --noEmit`, `npx vitest run` (228/228), `npx playwright test e2e/filter-presets.spec.ts` (6/6), full `npx playwright test` (71/71), `npm run build`, `npm run lint` — all clean (no new lint issues vs main).

**Explicit non-goals.** No new file. No copy / accessibility / dialog title / button text / toast text changes. No E2E selector changes. No schema / migration / RPC / RLS / search behavior / presets behavior changes. No extraction of the Update or Delete `<AlertDialog>`s. Refactor-only.

## Group `SearchFilters` preset props into one `filterPresets` prop (PR #112)

**Date:** April 2026
**What:** `SearchFilters` previously took **13 individual preset-related props** and forwarded each one (with five rename mappings — `presetsLoading`/`isLoading`, `getCurrentPresetPayload`/`getCurrentPayload`, `onSavePreset`/`onSave`, `onLoadPreset`/`onLoad`, `onUpdateLoadedPreset`/`onUpdateLoaded`, `onRenamePreset`/`onRename`) into `<FilterPresetsMenu />` without using any of them locally. PR #112 collapses those 13 props into a single `filterPresets: FilterPresetsMenuProps` prop, typed against the menu's existing interface. Three changes:

- `src/components/papers/FilterPresetsMenu.tsx` — one word: `export` added to the existing `FilterPresetsMenuProps` interface declaration so it can be imported as a type.
- `src/components/papers/SearchFilters.tsx` — removed the 13 preset fields from `SearchFiltersProps`; added one `filterPresets: FilterPresetsMenuProps` field; replaced the 13-line `<FilterPresetsMenu ... />` JSX with `<FilterPresetsMenu {...filterPresets} />`.
- `src/pages/Dashboard.tsx` — declared `const filterPresets: FilterPresetsMenuProps = { /* 13 fields */ };` immediately above the `return (` JSX block (locked-in decision: not inline in JSX, easier to scan and to grep). Replaced the 13 preset prop lines on `<SearchFilters />` with `filterPresets={filterPresets}`. Added `import type { FilterPresetsMenuProps }`.

**Memoization:** the bundle is a plain `const`, **not** wrapped in `useMemo` (locked-in decision). React compares the spread props individually, all 13 inner values are already `useCallback` / `useMemo` / primitive, the wrapper isn't used in any dep array, so memoization would add cost without benefit. If a future change ever puts `filterPresets` into a dep array, `useMemo` should be added at that point — not pre-emptively.

**Net diff:** −32 lines across 3 files. **Zero behavior change** — values flowing through to `FilterPresetsMenu` are bit-identical to before.

**Verification:** `npx tsc --noEmit` (primary gate, since the typed object literal must satisfy `FilterPresetsMenuProps`), `npx vitest run` (228/228), `npx playwright test e2e/filter-presets.spec.ts` (6/6), full `npx playwright test` (71/71), `npm run build`, `npm run lint` — all clean (one pre-existing `Dashboard.tsx` `react-hooks/exhaustive-deps` warning was unrelated and was fixed separately in PR #113).

**Explicit non-goals.** No new file. No new hook (no `usePresetOrchestration`). No changes to `useFilterPresets.ts`. No `FilterPresetsMenu` internals change beyond the one-word `export`. No copy / accessibility / E2E selector / toast text changes. No schema / migration / RPC / RLS / search / filter / presets-behavior changes. No grouping for export or project/tag props (separate, justified PRs if/when they ever happen).

## Fix `Dashboard.tsx` `react-hooks/exhaustive-deps` warning (PR #113)

**Date:** April 2026
**What:** Resolved the pre-existing `react-hooks/exhaustive-deps` warning at `src/pages/Dashboard.tsx:574` by adding `queryClient` to the dependency array of the `handleBulkAnalyze` `useCallback`. The closure references `queryClient` inside its body (passed to `fetchAbstractsBatch` to prime / read the per-paper abstract cache, line 528) but did not declare it as a dependency. The sister callback `handleAnalyzePaper` (line 510, the single-paper version of the same flow) already included `queryClient` in its dep array — this PR aligns the two.

**One-token diff:**

```ts
// before
}, [papers, selectedPaperIds, updatePaper, toast]);
// after
}, [papers, selectedPaperIds, updatePaper, queryClient, toast]);
```

**Why safe:** `useQueryClient()` returns a referentially-stable singleton for the lifetime of the surrounding `QueryClientProvider`. Adding a stable value to a dep array does not cause additional callback recreations — `handleBulkAnalyze`'s identity cadence is unchanged. The bulk-analysis flow (Gemini per-paper call, 3-second cooldown, success/fail counters, progress reporting, toast routing) runs identically. No stale-closure risk was ever present (closure can't go stale on a stable value); the warning was a true-positive on the rule, not on a runtime hazard.

**Files changed:** `src/pages/Dashboard.tsx` only (+1 / −1).

**Verification:** `npx tsc --noEmit`, `npx vitest run` (228/228), `npm run build`, `npm run lint` — all clean (the warning at `src/pages/Dashboard.tsx:574` is gone). Playwright was deliberately not run: the bulk-analysis code path is not covered by E2E (it requires real Gemini API calls), and the change is a dep-array adjustment that does not alter runtime behavior.

**Explicit non-goals.** No reorganisation of `handleBulkAnalyze`'s body, no extracted helper, no custom hook. No `eslint-disable` comment. No changes to any other `useCallback` / `useMemo` / `useEffect`. No type / schema / migration / RPC / RLS / search / filter / presets / UI / docs / test changes.

## Collapse `SearchFilters` export callbacks into one `onExport(format)` (PR #115)

**Date:** April 2026
**What:** `SearchFilters` previously took **three named callback props** — `onExportCSV`, `onExportRIS`, `onExportBibTeX` — and `Dashboard` wrapped the `useExportPapers` hook's `exportPapers(format)` with three trivial one-line lambdas (`handleExportCSV`, `handleExportRIS`, `handleExportBibTeX`) to feed each named callback. PR #115 collapses the indirection layer so the same single hook call (`exportPapers("csv" | "ris" | "bibtex")`) is invoked directly from `SearchFilters`'s export `<DropdownMenu>` items. Three files changed:

- `src/hooks/useExportPapers.ts` — promoted the inline parameter type union to a module-level `export type ExportFormat = "csv" | "ris" | "bibtex";` (single source of truth) and updated `exportPapers`'s signature to consume it. **Type-promotion only** — hook body and download behavior untouched.
- `src/components/papers/SearchFilters.tsx` — replaced the three named callback props on `SearchFiltersProps` with one `onExport: (format: ExportFormat) => void`. Imports `ExportFormat` from `@/hooks/useExportPapers` (**no duplicate union declared in this file**). Each `<DropdownMenuItem onClick=>` now calls `onExport("csv" | "ris" | "bibtex")` directly.
- `src/pages/Dashboard.tsx` — deleted the three wrapper lambdas (`handleExportCSV` / `handleExportRIS` / `handleExportBibTeX`). Now passes `onExport={exportPapers}` directly (the hook's signature already matches the new prop's signature; no inline `(format) => exportPapers(format)` lambda needed).

**Net diff:** **+15 / −16 across 3 files**.

**Behavior preservation.** Same hook call, same arguments, same downstream behavior. The Export button still reads `Export` when ready / `Exporting…` (with spinner) while a download is in flight. The dropdown still surfaces three menu items in the same order — CSV → RIS → BibTeX — with the same `<FileSpreadsheet>` / `<FileText>` / `<BookOpen>` icons and the same labels (`Export as CSV` / `Export as RIS` / `Export as BibTeX`). The `exportDisabled = !isExportReady || isExporting` gating is unchanged. `isExporting` and `isExportReady` remain individual primitive flags on `SearchFiltersProps` (deliberately not bundled). `src/lib/exportUtils.ts` is untouched.

**Files changed:**
- `src/hooks/useExportPapers.ts` — type-promotion only.
- `src/components/papers/SearchFilters.tsx` — 3 callback props → 1; 3 `onClick` handlers updated.
- `src/pages/Dashboard.tsx` — 3 wrapper lambdas deleted; 3 prop assignments → 1.

**Verification:**
- `npx tsc --noEmit` — clean (the `ExportFormat` union is enforced across the boundary).
- `npm run lint` — no new issues vs `main`.
- `npx vitest run` — 228/228 pass.
- `npx playwright test e2e/filter-presets.spec.ts` — 6/6 pass (focused gate; mounts the dashboard with the export button visible).
- `npm run build` — clean.
- **Full Playwright suite NOT run** — justified because the change is structural (same hook call, same downstream behavior) and the focused presets spec is the spec that exercises the dashboard with the export button rendered.

**Explicit non-goals.** No new file, no new hook (no `useDashboardExportActions`). No duplicate `ExportFormat` declaration in `SearchFilters.tsx` or `Dashboard.tsx` — the union lives in exactly one place: `src/hooks/useExportPapers.ts`. No grouping of `isExporting` / `isExportReady` into a bundle (they remain individual primitive flags). No changes to `src/lib/exportUtils.ts`, `BulkActionsToolbar.tsx`, or any other file. No copy / accessibility / icon / styling / E2E selector / toast text changes. No schema / migration / RPC / RLS / search-behavior / filter-behavior / presets-behavior / export-behavior / export-format changes. No test additions, no docs change in that PR (this entry is the docs follow-up).

## AI-analysis pre-refactor safety net — pure helpers + 22 Vitest unit tests (PR #117)

**Date:** April 2026
**What:** First deterministic safety net for the AI-analysis block in `src/pages/Dashboard.tsx`. Pure-helper extraction + Vitest unit tests; **no behavior change, no UI change, no hook extraction, no new test infrastructure**. The pure-helper layer is the prerequisite for the eventual `usePaperAnalysisActions` hook extraction (which does NOT exist yet and is explicitly out of scope here).

**New file: `src/lib/studyTypeUtils.ts`** — exports three pure helpers + one type:

- `isGenericStudyType(type: string | null | undefined): boolean` — null/undefined/empty/whitespace-only and the case-insensitive PubMed catch-all `"journal article"` return `true`. Lifted **verbatim** from inline definitions previously duplicated in `Dashboard.tsx:457` AND `EditPaperDialog.tsx:150`.
- `resolveStudyTypeAfterAnalysis(existing, aiSuggested)` — the smart-merge ternary. Preserves the exact `??` (nullish-coalescing) operator from the original `Dashboard.tsx` code; only falls back to the existing value if the AI omitted `studyType`.
- `buildAnalysisUpdates(paper, aiData)` — returns `{ updates: AnalysisUpdates, keptStudyType: boolean }`. `updates` is typed narrowly as `Pick<Paper, "tldr" | "study_type" | "statistical_methods">` (NOT `Record<string, unknown>`). `keptStudyType` is a strict `boolean` derived from the exact `Dashboard.tsx:491` predicate `Boolean(!isGenericStudyType(existing) && aiData.studyType && aiData.studyType !== existing)`. Operator semantics preserved verbatim: `??` for `study_type`, `||` for `tldr` and `statistical_methods` (truthy fallback, including on empty string).
- `type AnalysisUpdates = Pick<Paper, "tldr" | "study_type" | "statistical_methods">`.

**`Dashboard.tsx` change:** deleted the inline `isGenericStudyType`, the smart-merge ternaries (in both `handleAnalyzePaper` and `handleBulkAnalyze`), the inline payload literals, and the inline `keptStudyType` derivation. Both AI flows now call `buildAnalysisUpdates(paper, aiData)` and consume `{ updates, keptStudyType }`. The async orchestration (state, toasts, `supabase.functions.invoke("analyze-paper", …)`, `fetchAbstract` / `fetchAbstractsBatch`, `updatePaper`, 3-second cooldown) is **untouched**.

**`EditPaperDialog.tsx` change — strict import-swap only.** The duplicate inline `isGenericStudyType` (was lines 150–151) was deleted and replaced with `import { isGenericStudyType } from "@/lib/studyTypeUtils";`. **No other line of `handleAnalyze` was touched.** In particular, `EditPaperDialog`'s existing `"Not specified"` filtering remains verbatim:

```ts
if (data.studyType && data.studyType !== "Not specified") {
  setStudyType(data.studyType);
}
if (data.statisticalMethods && data.statisticalMethods !== "Not specified") {
  setStatisticalMethods(data.statisticalMethods);
}
if (data.tldr) setTldr(data.tldr);
```

**Intentional asymmetry preserved (current behavior):**
- **`Dashboard.tsx` does NOT filter `"Not specified"`.** If existing `study_type` is generic / null and the AI returns `"Not specified"` as `studyType`, `updates.study_type === "Not specified"` and is persisted as such.
- **`EditPaperDialog.tsx` DOES filter `"Not specified"`.**

The unit tests document this asymmetry as **"current behavior, not a contract"** in the test header. If the team ever decides Dashboard should also filter the sentinel, that must be a separate behavior-change PR with its own tests.

**New file: `src/lib/__tests__/studyTypeUtils.test.ts`** — 22 Vitest unit tests:

- `isGenericStudyType` (4 cases): null/undefined; empty/whitespace; `"Journal Article"` case + whitespace tolerance; specific types (`"RCT"`, `"Cohort Study"`, etc.).
- `resolveStudyTypeAfterAnalysis` (5 cases): kept-when-specific; adopted-when-null; adopted-when-generic-`"journal article"` (case-insensitive); `??` fallback when AI omits; `??` does NOT fall back on empty string.
- `buildAnalysisUpdates` happy paths (2 cases): all AI fields × generic existing → all adopted; all AI fields × specific existing → AI tldr + AI methods adopted, existing `study_type` kept.
- `buildAnalysisUpdates` `||` fallback (3 cases): empty AI tldr → existing kept; empty AI methods → existing kept; AI omits tldr entirely → existing kept.
- `buildAnalysisUpdates` `"Not specified"` pass-through (2 cases): passes through to `study_type` and `statistical_methods` when truthy (current Dashboard behavior, intentionally documented).
- `buildAnalysisUpdates.keptStudyType` truth table (6 cases): true when specific × different AI; false when identical AI; false when AI omits; false when generic existing × any AI; false when generic `"journal article"` literal × any AI; false when AI returns empty string.

**Files changed:**
- `src/lib/studyTypeUtils.ts` (new)
- `src/lib/__tests__/studyTypeUtils.test.ts` (new — 22 tests)
- `src/pages/Dashboard.tsx` (delete inline `isGenericStudyType` + both smart-merge ternaries + both payload literals + inline `keptStudyType` derivation; both AI flows now call `buildAnalysisUpdates`)
- `src/components/papers/EditPaperDialog.tsx` (delete inline `isGenericStudyType`; import from `@/lib/studyTypeUtils`; no other line touched)

**Verification:**
- `npx tsc --noEmit` — clean.
- `npx vitest run` — **250/250** pass (228 prior + 22 new).
- `npm run lint` — no new issues vs main.
- `npm run build` — clean.
- `npx playwright test e2e/filter-presets.spec.ts` — **6/6** pass (focused smoke that the dashboard still mounts and the AI handlers wire through unchanged).
- **Full Playwright suite NOT run** — pure helper extraction has no plausible E2E regression surface, and AI analysis is intentionally not E2E-covered (Gemini-dependent, non-deterministic, rate-limited).

**Explicit non-goals (reflect in future planning):**
- **No `usePaperAnalysisActions` hook extraction yet** — sequenced as the next AI-analysis PR. The pure helpers are the prerequisite.
- **No tests for `handleAnalyzePaper` / `handleBulkAnalyze` themselves** (the async, toast, mutation, cooldown layers).
- **No `vi.useFakeTimers()` introduction**, **no `vi.mock("@/integrations/supabase/client")` introduction**, **no `renderHook` for any AI handler**, **no QueryClient test wrapper** — none of these test infrastructures exist in the repo today.
- **No real Gemini / Edge Function E2E**. The Sparkles AI button and bulk-analyze toolbar are intentionally not E2E-covered.
- No changes to the `analyze-paper` Edge Function, `useAbstract.ts`, `<PaperList>` / `<BulkActionsToolbar>` JSX or props, toast text, button labels, or any UI surface.
- **No filtering of `"Not specified"` in `buildAnalysisUpdates`** (would be a behavior change — out of scope here).
- **No merge of `studyTypeUtils.ts` into `evaluateStudyType.ts`** (the two files own different domains: study-type-vs-pool evaluation vs. AI-merge helpers).
- No docs change in that PR (this entry is the docs follow-up).

## AI-analysis hook extraction — `usePaperAnalysisActions` + 7 mocked-async tests (PR #119)

**Date:** April 2026
**What:** Extracted the async AI-analysis orchestration from `Dashboard.tsx` into a dedicated hook `src/hooks/usePaperAnalysisActions.ts`, paired with 7 focused mocked-async Vitest tests in `src/hooks/__tests__/usePaperAnalysisActions.test.ts`. Structural refactor only — **no behavior change, no UI change, no schema change**. PR #117's pure-helper safety net was the prerequisite (the hook imports `buildAnalysisUpdates` from `@/lib/studyTypeUtils` as-is).

**What moved out of `Dashboard.tsx`:** state (`analyzingPaperId`, `bulkAnalyzing`, `bulkAnalyzeProgress`) and callbacks (`handleAnalyzePaper`, `handleBulkAnalyze`). `Dashboard.tsx` now calls `usePaperAnalysisActions({ papers, selectedPaperIds, updatePaper })` and threads the 5 returned values unchanged into `<PaperList>` and `<BulkActionsToolbar>` props. **No JSX / UI / props changed in those components.**

**Behavior preservation — verbatim:**
- Toast titles / descriptions, `try / catch / finally` boundaries, bulk processing order, `selectedPaperIds`-derived selection, `buildAnalysisUpdates` (PR #117), `"Not specified"` Dashboard-vs-EditPaperDialog asymmetry, missing-abstract behavior, progress reset behavior — all unchanged.
- The hardcoded `await new Promise(resolve => setTimeout(resolve, 3000))` cooldown is now `await sleep(3000)`, where `sleep` defaults to a real `setTimeout`-backed wait in production. Tests inject a no-op `sleep`. Production behavior is bit-equivalent.

**Bulk cooldown truth table (intentionally preserved):** ✅ success → cooldown; ✅ caught per-paper failure → cooldown; ❌ missing abstract → NO cooldown (the `if (!abstract) { failCount++; continue; }` `continue` jumps to the next iteration before the `await sleep(3000)` line).

**New test infrastructure introduced (first time in the repo):**
- `vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mockInvoke } } }))` — first repo-wide mock for `supabase.functions.invoke`.
- Injected `sleep` instead of `vi.useFakeTimers()` — tests pass `sleep: vi.fn().mockResolvedValue(undefined)` and assert call count + `3000` arg.
- `vi.mock("@/hooks/useAbstract")` for `fetchAbstract` / `fetchAbstractsBatch`.
- Standard `vi.mock("@/hooks/use-toast")` and `vi.mock("@tanstack/react-query")` overriding only `useQueryClient` (matches `usePaperMutations.test.ts` precedent).
- **No `renderHook` QueryClient wrapper** — bare `renderHook()` with module-level `useQueryClient` mock.

**The 7 tests.** Single-paper (4): skips papers without abstracts; analyzes one paper successfully; shows `"No abstract"` toast when fetch returns null; handles invoke error and clears `analyzingPaperId`. Bulk (3): exits early when selected papers have no abstracts; analyzes 2 papers successfully and reports `2 succeeded, 0 failed`; **mixed scenario** — paper1 success + paper2 missing abstract + paper3 caught invoke failure → `updatePaper` called once (paper1), per-paper failure toast for paper3, `sleep` called **exactly 2 times** (not 3), final toast `"1 succeeded, 2 failed out of 3 papers."`. The mixed scenario is the locked-in regression check for the missing-abstract-skip-cooldown rule.

**Files changed:**
- `src/hooks/usePaperAnalysisActions.ts` (new).
- `src/hooks/__tests__/usePaperAnalysisActions.test.ts` (new — 7 tests).
- `src/pages/Dashboard.tsx` — deleted 3 useState + both useCallback bodies + replaced with one hook call. Also dropped now-unused imports (`supabase`, `fetchAbstract`, `fetchAbstractsBatch`, `buildAnalysisUpdates`).
- `src/pages/Dashboard.tsx` follow-up commit `d368fb9` (same PR): removed unused `useQueryClient` import + `const queryClient = useQueryClient()` (the value is now owned inside the hook).

**Verification:**
- `npx tsc --noEmit` — clean.
- `npx vitest run` — **257/257** pass (250 prior + 7 new).
- `npm run lint` — no new issues vs main.
- `npm run build` — clean.
- `npx playwright test e2e/filter-presets.spec.ts` — 6/6 pass (focused dashboard-mount smoke).
- **Full Playwright suite NOT run** — same justification as PR #117 (AI flow is intentionally not E2E-covered; hook extraction has no plausible E2E regression surface).

**Explicit non-goals.** No real Gemini / Supabase Edge Function calls in tests. No real Gemini / AI Playwright E2E. No changes to `studyTypeUtils.ts`, `useAbstract.ts`, the `analyze-paper` Edge Function, the `fetch-paper-metadata` Edge Function, `<PaperList>`, `<BulkActionsToolbar>`, UI / copy / layout, schema / migration / RPC / RLS, or search / filter / presets / export behavior. No docs change in that PR (this entry is the docs follow-up).

## `fetch-paper-metadata` Edge Function — CPU hardening for large PubMed XML (PR #120)

**Date:** April 2026
**What:** Importing PMID `41912805` (a 2025+ assignment, paper authored as the consortium "GBD 2023 IHD & Dietary Risk Factors Collaborators") was killing the `fetch-paper-metadata` Edge Function with browser status `546` and Supabase logs:

```
User authenticated
Processing identifier 1/1 (type: pmid)
CPU Time exceeded
shutdown
```

The failure was **inside the Edge Function** — after auth and identifier-type detection succeeded — and was **NOT related to PR #119** (the import codepath does not pass through the AI-analysis hook). PR #120 made four small Edge-Function-only changes in `supabase/functions/fetch-paper-metadata/index.ts`:

1. **Bounded PubMed author parsing.** Replaced the previous single regex (three lazy `[\s\S]*?` quantifiers, capable of backtracking across `<Author>` boundaries when an author lacked `<ForeName>`) with a bounded two-pass extraction: first match each `<Author>...</Author>` block (FIRST `</Author>` always closes — never spans siblings), then per-block extract `<LastName>` and `<ForeName>` independently. Personal-author behavior preserved: emit only when both fields exist; format `${foreName} ${lastName}`.
2. **Reduced PubMed retry budget from 3 → 1.** PubMed call sites (`fetchFromPubMed`, `searchPubMedByDoi`, `searchPubMedByTitle`) now pass `fetchWithRetry(url, {}, 1)`. Crossref retry behavior is **unchanged** (different code path, not implicated).
3. **Added `MAX_PUBMED_XML_BYTES = 2 * 1024 * 1024`.** Hard size guard immediately after `await response.text()`. Oversized XML logs `pubmed-parse pmid=… bytes=… skipped=oversize` and returns `null`, surfacing as the existing per-identifier `"Could not find paper metadata"` error rather than killing the function.
4. **Added a concise structured log line per successful PMID:** `pubmed-parse pmid=… bytes=… fetch_ms=… parse_ms=… t_authors=… t_abstract=… t_mesh=… t_subs=…`. Sizes / timings only — no titles, abstracts, author names, API keys, or user data (per the logging-redaction policy from PRs #81 / #82).

**Files changed:** `supabase/functions/fetch-paper-metadata/index.ts` only (+67 / −8).

**Behavior preservation:** auth requirement, CORS behavior, request shape (`{ identifiers: string[] }`), response shape (`{ results: PaperMetadata[] }`), per-identifier error envelope, PubMed-first / Crossref-fallback semantics, server-side-only PubMed API key, `MAX_IDENTIFIERS` validation, per-item sanitization, and the client-side wrapper in `src/lib/fetchPaperMetadataEdge.ts` — all unchanged.

**Verification:** `npx tsc --noEmit` clean, `npx vitest run` 257/257, `npm run lint` no new issues, `npm run build` clean. **Manual post-deploy reproduction with PMID `41912805` is the gate** (the Deno Edge Function is not in the Vitest harness; same pattern as PRs #81 / #82). After Supabase Edge Function deploy, the function no longer killed CPU on `41912805`.

**Edge Function deploy is separate from frontend / Vercel deploy.** Required after merge:

```bash
supabase functions deploy fetch-paper-metadata --project-ref lioxtgiputfniqbktcsz
```

**Explicit non-goals.** No client changes (`fetchPaperMetadataEdge.ts` untouched). No PR #119 / `usePaperAnalysisActions` / Dashboard / `analyze-paper` / schema / migration / RLS / RPC / UI changes. The browser-console 406s observed in the same incident are incidental (PostgREST `.single()` returning 0 rows — likely the `profiles.pubmed_api_key` lookup) and are not part of this hotfix.

## PubMed `<CollectiveName>` author support (PR #121)

**Date:** April 2026
**What:** After PR #120 was deployed, PMID `41912805` imported successfully — but with an empty `authors` array. PubMed represents that paper's sole author as a `<CollectiveName>` element rather than a personal `<LastName>` + `<ForeName>` pair, and the bounded extractor from PR #120 only emitted personal authors. PR #121 added `<CollectiveName>` support inside the existing per-`<Author>`-block loop, before the personal-author extraction:

```ts
const collectiveName = body
  .match(/<CollectiveName[^>]*>([\s\S]*?)<\/CollectiveName>/)?.[1]
  ?.replace(/<[^>]+>/g, "")
  .trim();
if (collectiveName) {
  authors.push(decodeHTMLEntities(collectiveName));
  continue;
}
// then the existing <LastName> + <ForeName> personal-author branch runs unchanged
```

The `decodeHTMLEntities` call decodes `&amp;` → `&` so the imported author reads `"GBD 2023 IHD & Dietary Risk Factors Collaborators"`. Personal-author papers are unaffected.

**Files changed:** `supabase/functions/fetch-paper-metadata/index.ts` only (+21 / −5).

**Behavior preservation:** all PR #120 invariants intact (bounded `<Author>...</Author>` parsing, no cross-author backtracking, `MAX_PUBMED_XML_BYTES`, PubMed retry budget = 1, concise `pubmed-parse` timing log including `t_authors`). Request / response shape, auth, CORS, PubMed-first / Crossref-fallback semantics, per-identifier failure behavior, client wrapper — all unchanged.

**Verification:** `npx tsc --noEmit` clean, `npx vitest run` 257/257, `npm run lint` no new issues, `npm run build` clean. Manual post-deploy reproduction: import PMID `41912805` → expect `authors: ["GBD 2023 IHD & Dietary Risk Factors Collaborators"]`, no `546`, `pubmed-parse pmid=41912805 …` log line still appears.

**Edge Function deploy required:** `supabase functions deploy fetch-paper-metadata --project-ref lioxtgiputfniqbktcsz`.

**Explicit non-goals.** No client changes. No PR #119 / Dashboard / `analyze-paper` / schema / migration / RLS / RPC / UI changes. No tests added (Deno Edge Function is not in the Vitest harness).

## Edit Paper dialog stays open on save failure

**Date:** May 2026
**What:** Fixed a bug where the Edit Paper dialog closed even when the underlying update failed — losing the user's edited form values and giving the impression the save had succeeded. The dialog now stays open and preserves every edited field on any handled failure path, and closes only after the update actually succeeds. Symmetric with the prior "Manual-add dialog UX fix" pattern.
**Root cause:** `usePaperMutations.updatePaper(...)` resolved to `void`. On any handled failure (papers row UPDATE, `set_paper_tags` RPC, or `set_paper_projects` RPC) it rolled back the optimistic cache snapshot, fired a destructive toast, and returned silently. `EditPaperDialog.handleSave()` did `await onSave(...); onOpenChange(false);` with no way to distinguish success from failure, so the dialog always closed.
**Fix:**
- `usePaperMutations.updatePaper` now returns `Promise<boolean>`: `false` for missing `userId` and each handled failure path (UPDATE / tag RPC / project RPC), `true` after every requested write has succeeded. **Rollback behavior, destructive-toast behavior, optimistic-update behavior, abstract cache invalidation on `'abstract' in paperUpdates`, and junction cache invalidation on `tagIds`/`projectIds` change are all preserved verbatim.**
- `EditPaperDialogProps.onSave` is now `Promise<boolean>`. `handleSave()` reads the boolean and only calls `onOpenChange(false)` when it is `true`; on `false` the dialog stays open with every edited form field intact, and the user can correct the issue and retry.
- `Dashboard.handleSavePaper` now forwards the boolean from `updatePaper`. Returns `false` defensively when `editingPaper` is `null` (a state the menu UX should never reach).
- `usePaperAnalysisActions.UsePaperAnalysisActionsArgs.updatePaper` type widened from `Promise<void>` to `Promise<boolean>` so the real mutation drops in without a cast. The hook itself **does not** branch on the returned boolean — its error surface is unchanged (the mutation's own destructive toast still fires on failure during AI flows). This satisfies the rule that callers that do not need the boolean may ignore it.
**Files changed:**
- `src/hooks/papers/usePaperMutations.ts` — `updatePaper` returns `boolean`; new JSDoc explains the contract.
- `src/components/papers/EditPaperDialog.tsx` — `onSave` prop type widened; `handleSave` gates `onOpenChange(false)` on success.
- `src/pages/Dashboard.tsx` — `handleSavePaper` returns `Promise<boolean>` and forwards `updatePaper`'s result.
- `src/hooks/usePaperAnalysisActions.ts` — args-type alignment, no runtime / behavior change.
- `src/hooks/papers/__tests__/usePaperMutations.test.ts` — **6 new tests** covering: `userId` undefined → `false`, field-only update success → `true`, papers row UPDATE failure → `false` + rollback + destructive toast + no subsequent RPCs + no success toast, `set_paper_tags` failure → `false` + rollback + no `set_paper_projects` call + no success toast, `set_paper_projects` failure → `false` + rollback + no success toast, tag-only + project-only update with no paper-row changes → `true` + no row UPDATE call.
- `src/hooks/__tests__/usePaperAnalysisActions.test.ts` — 7 `mockResolvedValue(undefined)` lines for `updatePaper` updated to `mockResolvedValue(true)` so the runtime contract matches the widened type. Behavior unchanged (the AI hook does not consume the return).
**Test counts:** Vitest **263/263** (257 prior + 6 new). Playwright unchanged at **71/71** and intentionally not re-run for this fix — `e2e/mutations.spec.ts` already covers the happy-path "edit → save → dialog closes" mechanic; the new failure-path branch is defensively unit-tested at the hook level rather than via a synthetic Supabase failure injection at the Playwright layer. No new E2E spec was added.
**Verification:** `npx tsc --noEmit` clean, `npx vitest run` 263/263, `npx eslint` on touched files reports only the pre-existing `addPaperManually` `exhaustive-deps` warning that exists on `main` (unrelated to this fix).
**No migration needed.** No DB changes, no RPC changes, no Edge Function changes, no RLS changes.
**Explicit non-goals.** No change to `addPaperManually`, `deletePaper`, `bulkImportPapers`, `bulkImportFromParsedData`, `bulkDeletePapers`, `bulkSetProjects`, `bulkSetTags`, `reevaluateStudyTypes`, `reevaluateKeywords`, AI single / bulk analysis flow, attachments, Quick-Add Drive URL, search, filters, presets, notes UI, or any commercial / billing planning doc.

## Manual add — assignment-failure visibility

**Date:** May 2026
**What:** Closed a silent-failure risk in `usePaperMutations.addPaperManually`. When a manually added paper inserted successfully but the follow-up `set_paper_projects` or `set_paper_tags` RPC failed, the user saw a plain `"Paper added manually"` success toast even though their selected project/tag never got attached — the paper appeared in the library without chips and the user had no way to know an assignment had failed. The fix mirrors the **already-shipped bulk-import warning pattern** (see "Bulk import assignment-failure visibility" entry above).
**Root cause:** `addPaperManually` ignored the `{ error }` returns from the per-paper assignment RPCs:
```ts
if (options?.targetProjectIds && options.targetProjectIds.length > 0) {
  await supabase.rpc("set_paper_projects", { p_paper_id: paperId, p_project_ids: options.targetProjectIds });
}
if (options?.targetTagIds && options.targetTagIds.length > 0) {
  await supabase.rpc("set_paper_tags", { p_paper_id: paperId, p_tag_ids: options.targetTagIds });
}
invalidateAndRefetch();
toast({ title: "Paper added manually" });
return true;
```
The `bulkImportPapers` and `bulkImportFromParsedData` paths in `useBulkMutations.ts` had already adopted an `assignmentWarnings: string[]` accumulator + single destructive toast pattern; the single-paper manual-add path had been left behind.
**Fix:** Capture `{ error: projError }` / `{ error: tagError }` from each RPC, push a short human-readable label (`"project assignment failed"` / `"tag assignment failed"`) into a local `assignmentWarnings: string[]`, and surface **one** destructive toast at the end naming the specific failure(s):
- Full success → existing `"Paper added manually"` toast (unchanged).
- Partial success (any assignment failed) → `"Paper added with warnings"` with `variant: "destructive"` and description `"The paper was added, but <failed assignment(s)> — you may need to assign the project/tag manually."`. The static `"project/tag manually"` suffix is intentional user-guidance; the *variable* failure-label phrasing is what tells the user which specific assignment(s) failed.
- Hard insert failure (`papers` table insert error) → unchanged: destructive `"Error adding paper"` / `"Duplicate paper"` toast and `return false`.
**Return contract:** `addPaperManually` continues to return `Promise<boolean>`. On partial-success it returns `true` because the paper IS created and the dialog should close — the destructive toast plus the missing chips in the row are the user-visible signal that manual reassignment is needed. Hard insert failure still returns `false`. **The return-type contract is unchanged from PR #76; only the toast-fidelity changed.**
**Files changed:**
- `src/hooks/papers/usePaperMutations.ts` — `addPaperManually` captures both RPC errors into `assignmentWarnings`; chooses success-vs-warning toast at the end; new code comment documents the partial-success rationale and points at the bulk-import precedent.
- `src/hooks/papers/__tests__/usePaperMutations.test.ts` — **5 new tests** in a new `describe("usePaperMutations – addPaperManually assignment-failure visibility", …)` block: (1) both assignments succeed → `true` + normal `"Paper added manually"` toast + RPCs called with correct args + invalidate fired + no warning toast; (2) only project assignment fails → `true` + warning toast (variant `"destructive"`, description contains `"project assignment failed"`, **does not** contain `"tag assignment failed"` — the static suffix `"project/tag manually"` is allowed) + no normal success toast; (3) only tag assignment fails → symmetric to (2); (4) both fail → `true` + single warning toast whose description names **both** failures; (5) no assignments requested → `true` + normal success toast + RPCs **not** called.
**Test counts:** Vitest **268/268** (263 prior + 5 new). Playwright unchanged at **71/71** and not re-run for this fix — the failure paths require deterministic Supabase RPC failure injection that isn't available in the current single-real-account harness, and the assertions are stronger at the hook unit level. Same rationale and same precedent as PR #125.
**Verification:** `npx tsc --noEmit` clean, `npx vitest run` 268/268, `npx eslint` on touched files reports only the pre-existing `addPaperManually` `react-hooks/exhaustive-deps` warning that already exists on `main` (untouched by this fix; identical on `main` and on the branch).
**No migration needed.** No DB changes, no RPC changes, no RLS changes, no Edge Function changes.
**Explicit non-goals.** No change to `updatePaper`, `deletePaper`, `bulkImportPapers`, `bulkImportFromParsedData`, `bulkDeletePapers`, `bulkSetProjects`, `bulkSetTags`, `reevaluateStudyTypes`, `reevaluateKeywords`, AI single / bulk analysis flow, attachments, Quick-Add Drive URL, search, filters, presets, notes UI, `AddPaperDialog`'s close-on-true behavior (the partial-success path returns `true` and the dialog still closes by design — symmetric with bulk import), or any commercial / billing planning doc.

## Manual add — server-side duplicate preflight + title-blocking removal

**Date:** May 2026
**What:** Closed two issues in `usePaperMutations.addPaperManually` in one focused fix.
  1. **Data-integrity gap:** the previous duplicate check was a client-side `papers.some(...)` scan against the **currently loaded** (paginated / filtered) papers array. A duplicate that lived outside the current page or filter was missed at preflight; the user could submit a manual add for a paper they already owned and only discover the collision via the post-insert `23505` toast.
  2. **Standing-decision violation:** the same code path additionally did **exact-title hard-blocking** (`existing.title.toLowerCase() === manualTitle.toLowerCase()`), which directly contradicted the **PMID/DOI-only duplicate detection** product decision recorded in `docs/start-here.md` ("Standing product decisions — do not re-propose"). Title-based blocking is now removed from the manual-add path.

**Root cause:**
```ts
const isDuplicate = papers.some((existing) => {
  if (manualPmid && existing.pmid && manualPmid === existing.pmid) return true;
  if (manualDoi && existing.doi && manualDoi.toLowerCase() === existing.doi.toLowerCase()) return true;
  if (manualTitle && existing.title && manualTitle.toLowerCase() === existing.title.toLowerCase()) return true; // ← violates PMID/DOI-only policy
  return false;
});
if (isDuplicate) { toast(...); return false; }
```
`papers` is the React-Query–hydrated paginated/filtered list — never the full library. Even when correct (PMID/DOI rows), the check was scoped to the visible page, not the user's library.

**Fix:** Two sequential narrow server-side preflight queries scoped to the current user via RLS + an explicit `.eq("user_id", userId)`:
```ts
if (manualPmid) {
  const { data: pmidHit, error: pmidErr } = await supabase
    .from("papers").select("id")
    .eq("user_id", userId).eq("pmid", manualPmid)
    .limit(1).maybeSingle();
  if (pmidErr) { /* "Could not check for duplicates" + return false */ }
  if (pmidHit) { /* "Duplicate paper" + return false */ }
}
if (normalizedDoi) {
  const { data: doiHit, error: doiErr } = await supabase
    .from("papers").select("id")
    .eq("user_id", userId).eq("doi", normalizedDoi)
    .limit(1).maybeSingle();
  if (doiErr) { /* "Could not check for duplicates" + return false */ }
  if (doiHit) { /* "Duplicate paper" + return false */ }
}
```
- **Sequential PMID-then-DOI** (not parallel): bail on first hit, keeps mocks simple, avoids PostgREST `.or()` value-escaping edge cases on DOIs containing reserved chars.
- **`.maybeSingle()`**: null is non-error, deterministic given the per-user partial unique indexes (`idx_papers_user_pmid_unique`, `idx_papers_user_doi_unique` on `(user_id, lower(doi))`).
- **DOI normalization** mirrors `src/lib/normalizePaperData.ts:226-227`: strip `https://(dx.)?doi.org/` / `doi:` prefix, lowercase. Matches the form stored behind the per-user partial unique index. Kept inline (one regex line) rather than imported to keep `addPaperManually`'s scope tight; if the two ever drift, the per-user unique index on `lower(doi)` is the backstop.
- **Title-based blocking removed entirely.** A regression test (`does NOT block on title-only match — PMID/DOI-only dedup policy`) explicitly seeds an existing paper with the SAME title but different PMID + DOI and asserts the manual add proceeds. This brings the manual-add path into compliance with the standing PMID/DOI-only policy.

**Backstop unchanged.** The post-insert `23505` branch still fires, with the existing `"Duplicate paper (duplicate PMID or DOI)"` toast and `return false`, covering races between the preflight and the insert (two tabs, network re-order, etc.). The preflight is a UX improvement layered on top of the DB constraint — not a replacement for it.

**Preflight-failure handling.** If the preflight query itself returns an error (network outage, RLS misconfiguration, etc.), `addPaperManually` returns `false` and surfaces a destructive `"Could not check for duplicates"` toast. The function does NOT proceed to insert when the duplicate check could not be performed. This is symmetric with the PR #125 design principle ("server-side checks are the truth").

**`useCallback` deps cleanup.** Because the closure no longer reads the loaded `papers` array, `papers` was removed from the `addPaperManually` deps array. `projects` / `tags` / `queryClient` remain (pre-existing unused deps flagged by `react-hooks/exhaustive-deps`); they are deliberately untouched here to keep this PR strictly focused on the duplicate-detection bug. The lint warning correspondingly drops from 4 unnecessary deps to 3.

**Carried-forward audit finding (NOT fixed in this PR).** `useBulkMutations.ts:49-59` has an isomorphic title-blocking + loaded-array scan in the identifier-based bulk-import path. Same product-decision violation, same loaded-array limitation. The bulk path's per-paper insert + downstream `safe_bulk_insert_papers` RPC still catches true PMID/DOI duplicates at the DB layer, so **data integrity is intact**; only UX consistency is at stake. Not fixed here per the task's bulk-import scope guard.

**Files changed:**
- `src/hooks/papers/usePaperMutations.ts` — replaced the inline `papers.some(...)` block (lines 56–66 on `main`) with the two server-side preflight queries + DOI-normalization helper + `preflightFailureToast` / `duplicateToast` closures; removed `papers` from the `useCallback` deps array; new code comments document the change rationale and the backstop relationship.
- `src/hooks/papers/__tests__/usePaperMutations.test.ts` — **8 new tests** in a new `describe(\"usePaperMutations – addPaperManually server-side duplicate preflight\", …)` block (PMID hit even when loaded array empty; DOI hit when PMID misses; DOI normalization lowercases + strips URL prefix; no preflight when both identifiers absent; insert when preflight misses; preflight failure on PMID surfaces destructive "Could not check for duplicates"; same on DOI; **title-only match does NOT block** — PMID/DOI-only policy regression test). Plus **rewrote** the existing `returns false for duplicate paper (matching PMID)` test to use the server-side preflight mechanism instead of the removed loaded-array scan; renamed to `... — via server-side preflight`. Extended the hoisted Supabase mock with a `from("papers").select("id").eq().eq().limit(1).maybeSingle()` chain (`mockPreflightTopSelect` / `mockPreflightFirstEq` / `mockPreflightSecondEq` / `mockPreflightLimit` / `mockPreflightMaybeSingle`).
**Test counts:** Vitest **268/268 → 276/276** (+8 new; +0 net for the rewritten test). Playwright unchanged at **71/71** and not re-run for this fix — the preflight branches require deterministic Supabase RPC failure injection that isn't available in the single-real-account E2E harness, and the assertions are stronger at the hook unit level. Same rationale and same precedent as PRs #125 / #126.
**Verification:** `npx tsc --noEmit` clean. `npx vitest run` 276/276. `npx eslint` on touched files reports only the same pre-existing `addPaperManually` `react-hooks/exhaustive-deps` warning — now listing `'projects', 'queryClient', and 'tags'` instead of `'papers', 'projects', 'queryClient', and 'tags'` (partial improvement, the `papers` dep cleanup was needed for correctness).
**No migration needed.** No DB changes, no RPC changes, no RLS changes, no Edge Function changes. The existing partial unique indexes (`idx_papers_user_pmid_unique`, `idx_papers_user_doi_unique` on `(user_id, lower(doi))`) and the existing post-insert `23505` handling are both leveraged unchanged.
**Explicit non-goals.** No change to `updatePaper`, `deletePaper`, `bulkImportPapers`, `bulkImportFromParsedData`, `bulkDeletePapers`, `bulkSetProjects`, `bulkSetTags`, `reevaluateStudyTypes`, `reevaluateKeywords`, AI flows, attachments, Quick-Add Drive URL, search, filters, presets, notes UI, `AddPaperDialog`, `Dashboard`, or any commercial / billing planning doc. The `addPaperManually` return-type contract (`Promise<boolean>`) is unchanged from PR #76 / PR #126. The assignment-warning behavior from PR #126 is preserved verbatim.

## Bulk-import duplicate/title-blocking audit — dead-code removal

**Date:** May 2026
**What:** Closed out the PR #127 follow-up finding (recorded in the prior "Manual add — server-side duplicate preflight + title-blocking removal" entry above) that flagged `useBulkMutations.ts:49-59` for an isomorphic title-blocking + loaded-array dedup violation. A focused audit of the bulk-import paths found that **the live paths were already compliant** and the offending code lived inside a **dead function**. This PR removes the dead code outright; no live behavior changes.
**Root cause:** `useBulkMutations.ts` contained three bulk functions but only two were live:
- `bulkImportPapers` (lines 138–328 on `main`) — wired to `Dashboard.onBulkImport` via `AddPaperDialog`. Uses `safe_bulk_insert_papers` RPC in chunks of 50. **No client-side dedup prefilter, no title-blocking.**
- `bulkImportFromParsedData` (lines 330–476 on `main`) — wired to `Dashboard.onFileImport`. Same architecture as `bulkImportPapers`. **No client-side dedup prefilter, no title-blocking.**
- `addPapers` (lines 32–135 on `main`) — the legacy function that PR #127's follow-up note flagged. Client-side `papers.some(...)` scan against the paginated/filtered loaded array, with exact-title hard-blocking (after `.replace(/\.\s*$/, \"\").trim().toLowerCase()`), then per-paper `INSERT` via PostgREST with a `23505` catch. Returned from `useBulkMutations` and re-exported from `usePapers()`, **but never destructured by any UI component or test.** Repo-wide `grep -rn '\baddPapers\b'` showed exactly four references: the declaration, the `useBulkMutations` return-object entry, the `usePapers` destructure, and the `usePapers` return-object entry. Zero call sites.
**Fix:** Delete the dead `addPapers` function rather than refactor it. The function violated the standing PMID/DOI-only product decision (see `docs/start-here.md` "Standing product decisions"), had no consumer, had no tests, and would have required a `bulkImportPapers`-parity refactor (chunked RPC, server-side dedup, etc.) to even be safe to ship. Deletion is strictly safer than refactor for unused code.
**Files changed:**
- `src/hooks/papers/useBulkMutations.ts` — deleted the `addPapers` `useCallback` block (lines 32–136); removed `addPapers` from the returned object (line 709 on `main`). No other identifiers became unused — every import (`fetchPaperMetadata`, `getErrorMessage`, `useCallback`, `Paper`, `PaperWithTags`, etc.) is still referenced by `bulkImportPapers` / `bulkImportFromParsedData` / `bulkDeletePapers` / `reevaluateStudyTypes` / `reevaluateKeywords`. The `papers: PaperWithTags[]` constructor parameter remains — it is still used elsewhere in the file (e.g., by re-evaluation paths).
- `src/hooks/usePapers.ts` — removed `addPapers` from the `useBulkMutations(...)` destructure (line 290 on `main`) and from the object returned by `usePapers()` (line 358 on `main`). All other returned values are untouched.
**Data integrity unchanged.** `safe_bulk_insert_papers`, `idx_papers_user_pmid_unique`, and `idx_papers_user_doi_unique (user_id, lower(doi))` are all leveraged by the live paths exactly as before. No DB path was at risk of inserting a true duplicate before this PR, and none is after.
**Test counts:** Vitest **276/276 → 276/276** (unchanged — no test referenced `addPapers`). Playwright unchanged at **71/71** and not re-run for this dead-code removal — no live UI behavior changed.
**Verification:** `npx tsc --noEmit` clean. `npx vitest run` 276/276. `npx eslint` on the two touched source files: **0 errors, 2 warnings** — the 2 are the pre-existing `bulkImportPapers` / `bulkImportFromParsedData` `react-hooks/exhaustive-deps` warnings (`'projects', 'queryClient', and 'tags'` on each), untouched. **Pre-PR baseline was 3 warnings**; the `addPapers`-specific warning at the old line 135 is now gone with the function. Net **−1 lint warning, zero new warnings**.
**No migration needed.** No DB changes, no RPC changes, no RLS changes, no Edge Function changes.
**Explicit non-goals.** No change to `bulkImportPapers`, `bulkImportFromParsedData`, `safe_bulk_insert_papers`, `bulkDeletePapers`, `bulkSetProjects`, `bulkSetTags`, `reevaluateStudyTypes`, `reevaluateKeywords`, `addPaperManually`, `updatePaper`, `deletePaper`, AI flows, attachments, search, filters, presets, notes UI, `AddPaperDialog`, `Dashboard`, commercial / billing / mobile / store-readiness docs, or any architecture decision in `docs/decisions-and-triggers.md` (the existing PMID/DOI-only product decision is honored, not redefined). No fuzzy matching introduced; no title-based duplicate blocking re-introduced in any path.

## Docs realignment — `architecture-read-path.md` post-PR #87/#88/#91/#92

**Date:** May 2026
**What:** Docs-only realignment of `docs/architecture-read-path.md` with the current search / read-path implementation. Closes out the search-doc consistency audit. No code, SQL, RPC, migration, Edge Function, schema, or behavior change. Same precedent as PR #94 ("Docs normalization for the search wave").
**Why:** The "Full-text search" subsection still described an older path — `search_vector @@ websearch_to_tsquery('english', term)` as a direct query — that was superseded by:
- **PR #87** (`20260417020000_add_notes_to_search.sql`) — added `notes` to `search_vector` at weight D and to the short-search ILIKE path.
- **PR #88** (`20260417030000_prefix_search.sql`) — replaced `websearch_to_tsquery` with a prefix-aware tokenization in the `search_papers` RPC (strip 10 tsquery operators, whitespace-split, append `:*`, `&`-join, `to_tsquery('english', …)`). Unicode preserved. Explicit `OR` / `-` exclusion intentionally dropped.
- **PR #91** (`20260420010000_keywords_in_search_with_attribution.sql`) — added `keywords::text` to `search_vector` at weight C; rebuilt both `search_papers` and `search_papers_short` to return six per-field `matched_*` booleans (server-driven "Matched in: …" attribution).
- **PR #92** — added quoted phrase mode (`useFilterState.ts` routes `"…"` to `search_papers_short` with the inner phrase wrapped in `%…%`), no new SQL.

The README "Current search behavior" and `docs/start-here.md` "Current search behavior — at a glance" sections were already accurate (added in the PR #94 normalization pass); only `architecture-read-path.md` had not been refreshed since the older `websearch_to_tsquery` path. This entry closes that gap.

**Files changed:**
- `docs/architecture-read-path.md` — (a) added `notes` to the papers list `SELECT columns` line; (b) added `notesPresence` to the `ServerFilterParams` field list with its tri-state `"all"` / `"has"` / `"none"` semantics and a one-line note on `applyFilterPredicates`' POSIX-regex `match` predicates; (c) replaced the "Full-text search" subsection with a 4-mode search table (empty / short ILIKE / prefix-aware FTS / quoted phrase) plus a concise prefix-tokenization paragraph that explicitly states `websearch_to_tsquery` is NOT used; (d) documented the six searched fields and the `search_vector` weight ladder (A=title, B=abstract, C=journal+authors+keywords, D=notes); (e) added a new "Matched-field attribution" subsection covering the six `matched_*` flags, the `MatchFlags` Map, the fixed UI order (Title → Abstract → Authors → Journal → Notes → Keywords), and the server-driven rule. References migrations `20260417020000` / `20260417030000` / `20260420010000` inline where useful.

**Test counts:** Vitest unchanged at **276/276**. Playwright unchanged at **71/71**. Neither was re-run for this docs-only change.

**Verification:** `git diff --stat` shows changes only under `docs/`. No source / SQL / config / dependency files touched. No markdown lint tool exists in the repo (`package.json` declares only `"lint": "eslint ."`); skipped accordingly.

**No migration.** No DB / RPC / RLS / Edge Function changes.

**Explicit non-goals.** `README.md` was not updated — it already carried the accurate "Current search behavior" copy and Vitest count is unchanged. `docs/start-here.md` was not updated — the "Current search behavior — at a glance" section there is already aligned; no handoff note added to keep the change strictly narrow. `docs/decisions-and-triggers.md` was not updated — no new architecture decision. No commercial / billing / mobile / store-readiness doc was touched. No code, no SQL, no migration, no Edge Function, no test, no dependency change in this PR.

## Local migration replay — schema-drift + immutability fix wave

**Date:** May 2026
**What:** Made the full migration chain replayable from scratch via `supabase start` / `supabase db reset`. Five distinct issues blocked a clean replay; each is addressed here without changing production behavior. The work landed before any further DB migration (notably PR #130's `auth.uid()` RPC ownership hardening, which sits at `20260518010000`) so future migrations can be validated locally before deploy.
**Why:** Until this wave, `supabase db reset` failed three times in a row at three different migrations. Local validation of every migration since `20260305020000` had been impossible without ad-hoc patches. The root causes accumulated over time as production schema diverged from the migration files via Supabase/Lovable dashboard edits.

### Issue 1: `to_tsvector` immutability rejection on `search_vector` generated column

**Where:** the `GENERATED ALWAYS AS (...) STORED` clause in `20260305020000_add_full_text_search.sql`, plus the two later rebuilds in `20260417020000_add_notes_to_search.sql` and `20260420010000_keywords_in_search_with_attribution.sql`.
**Root cause:** PostgreSQL requires generated-column expressions to be IMMUTABLE. The two-argument `to_tsvector(text, text)` overload is STABLE (the first argument requires a `text → regconfig` resolution at call time), and `'english'::regconfig` alone was not sufficient on newer Postgres versions. Additionally, `jsonb_out` / `array_out` (used implicitly when casting jsonb or text[] to text) is STABLE, so `coalesce(authors::text, '')` is STABLE end-to-end even with the regconfig cast.
**Fix:** introduce two explicitly-IMMUTABLE wrapper functions in `20260305020000_add_full_text_search.sql`:
- `immutable_english_tsvector_text(text)` — for scalar text columns (title, abstract, journal, notes).
- `immutable_english_tsvector_jsonb(jsonb)` — for jsonb columns (authors, keywords, mesh_terms, substances).
- `immutable_english_tsvector_textarr(text[])` — companion wrapper kept for the pre-conversion path (see Issue 4 below); `20260305020000`'s generated column uses it because columns are still `text[]` at that point in history.

The wrapper bodies still call the underlying STABLE functions; the IMMUTABLE declaration is the standard documented Postgres workaround for this exact problem. Tsvector contents produced are byte-identical to the prior form — search ranking, GIN index contents, and `matched_*` attribution are unchanged.

### Issue 2: `setval(seq, 0)` rejected on empty `papers` table

**Where:** `20260326000000_add_insert_order_column.sql` line 25.
**Root cause:** The migration's final statement `SELECT setval('papers_insert_order_seq', COALESCE((SELECT MAX(insert_order) FROM papers), 0))` falls back to `0` on an empty table. PostgreSQL sequences have a minimum value of `1`, so `setval(seq, 0)` raises `value 0 is out of bounds`. Production hit `MAX(insert_order) ≥ 1` at migration time (the table had data), so the latent bug was never exercised there.
**Fix:** switch to the 3-arg form `setval(seq, COALESCE(MAX, 1), EXISTS(SELECT 1 FROM papers))`. When rows exist the behavior is bit-identical to the original (next `nextval()` returns `MAX+1`). When the table is empty, `setval(seq, 1, false)` means the next `nextval()` returns `1`.

### Issue 3: `authors`/`keywords`/`mesh_terms`/`substances` schema drift (text[] → jsonb)

**Where:** column-type mismatches across the late-March / April 2026 migrations.
**Root cause:** Production altered all four columns from `text[]` to `jsonb` via the Supabase/Lovable dashboard between the March RPC wave (which used `unnest(text[])`) and the April RPC wave (which uses `jsonb_array_elements_text(jsonb)` and `COALESCE(col, '[]'::jsonb)`). No migration captured the conversion. The drift was hinted at in code comments — `20260330010000_add_raw_keywords_column.sql` literally states "The keywords column is jsonb in the live database (altered from text[] by Supabase/Lovable)" — but never fixed in the repo. Fresh local replays diverged from production schema, breaking the April-onwards migrations.
**Fix:** new migration **`20260331010000_convert_columns_to_jsonb.sql`**, placed between the March and April waves. It:
1. Drops `search_vector` (depends on `authors`).
2. Conditionally converts the four columns from `text[]` to `jsonb` via an `information_schema.columns` probe — runs only when the column is still `text[]` (fresh local replay). On production (columns already `jsonb`) the `DO` block is a no-op.
3. Re-sets jsonb defaults (`'[]'::jsonb`).
4. Re-adds `search_vector` using the `immutable_english_tsvector_jsonb` wrapper.
5. Recreates the GIN index.

The two later search_vector rebuilds (`20260417020000_add_notes_to_search.sql` and `20260420010000_keywords_in_search_with_attribution.sql`) were updated to use the `_jsonb` wrapper for `authors` (and for `keywords` in 20260420) since the columns are jsonb from `20260331010000` forward.

### Issue 4: `raw_keywords = keywords` assignment-cast type mismatch

**Where:** `20260330010000_add_raw_keywords_column.sql` line 14.
**Root cause:** the UPDATE assigns `text[]` to a `jsonb` column on local fresh replay. PostgreSQL assignment-casts do not implicitly convert `text[]` to `jsonb`, and direct `text[]::jsonb` is rejected ("cannot cast type text[] to jsonb").
**Fix:** wrap the RHS in `to_jsonb(keywords)`. `to_jsonb` accepts any input type — for `text[]` it returns the equivalent jsonb array; for jsonb it is identity. Works under both local (pre-conversion) and production (post-conversion) shapes.

### Issue 5: leftover Supabase CLI local-state directory

**Where:** `supabase/.branches/` created by `supabase start`.
**Fix:** added to `.gitignore` alongside the existing `supabase/.temp/` entry. Local-only state; should never be committed.

### Files changed

- `supabase/migrations/20260305020000_add_full_text_search.sql` — added the three wrapper functions; generated column now uses `_textarr(authors)` (text[] at this point).
- `supabase/migrations/20260326000000_add_insert_order_column.sql` — switched `setval` to the 3-arg form; added clarifying comment.
- `supabase/migrations/20260330010000_add_raw_keywords_column.sql` — `keywords` → `to_jsonb(keywords)` in the backfill UPDATE; added clarifying comment.
- `supabase/migrations/20260331010000_convert_columns_to_jsonb.sql` — **new** migration capturing the schema drift; idempotent via `information_schema` probe.
- `supabase/migrations/20260417020000_add_notes_to_search.sql` — generated column switched to `_jsonb(authors)`.
- `supabase/migrations/20260420010000_keywords_in_search_with_attribution.sql` — generated column switched to `_jsonb(authors)` and `_jsonb(keywords)`. Additionally, the **six `matched_*` per-field attribution expressions** inside the `search_papers` RPC body (which run inside a `SELECT` and were not subject to the IMMUTABLE check) were also updated from bare `to_tsvector('english', …)` to `to_tsvector('english'::regconfig, …)`. These six lines were operationally fine before the edit (STABLE is acceptable inside `SELECT`) — the change is for consistency so every `to_tsvector(...)` call in the three migrations uses `::regconfig` (either directly in the RPC body or via the IMMUTABLE wrapper for generated columns). Tsvector outputs are byte-identical; ranking and `matched_*` attribution behavior unchanged.
- `.gitignore` — added `supabase/.branches/`.

### Production impact

**For each modified historical migration**, the edit either:
- Adds new objects via `CREATE OR REPLACE FUNCTION` (the three immutability wrappers) — production gets the wrappers when the new conversion migration runs.
- Changes only the syntactic form of an expression that is bit-equivalent at runtime (the wrapper-call rewrites of `to_tsvector('english', x)`; the `setval` 3-arg form when rows exist; the `to_jsonb(keywords)` form when `keywords` is already jsonb). Production's existing applied state is unaffected — Supabase tracks already-applied migrations by version and doesn't re-run them.

**The new conversion migration `20260331010000`** will be applied to production once via `supabase db push`. The DO-block conditional means it is a structural no-op for the four columns (they're already jsonb on production). The migration's net effect on production is: drop+recreate `search_vector` using the wrapper functions, and recreate the GIN index. Same tsvector contents, same search behavior — only the underlying parse-tree expression changes (and the wrappers are added).

**`search_vector` is briefly absent during the transaction** for both production and local replay. Supabase migrations run inside a transaction so the window is one transaction long (sub-second at current row count). For a single-user app this is effectively no downtime. Same risk profile as PR #91 (`20260420010000`) which also dropped+recreated `search_vector` with no incident.

### Verification

- **`supabase start` ran clean.** All 56 migration files applied successfully end-to-end. The migration ledger contains every version from `20260203072053` through `20260421010000`, including the new `20260331010000`.
- **Schema check (via `docker exec ... psql`):** `papers.authors / keywords / mesh_terms / substances` are all `jsonb` post-replay. `search_vector` exists as `tsvector`. `has_abstract`, `insert_order`, `notes`, `raw_keywords`, `tldr` all present.
- **Function inventory check:** 16 expected functions exist, including the three new `immutable_english_tsvector_*` wrappers and every RPC the application needs (`search_papers`, `search_papers_short`, `filter_papers_by_keywords`, `get_keyword_options`, `safe_bulk_insert_papers`, `set_paper_tags`, `set_paper_projects`, `bulk_set_paper_tags`, `bulk_set_paper_projects`, `bulk_update_keywords`, `bulk_update_study_types`, `get_duplicate_papers`, `merge_exact_duplicates`).
- **`npx tsc --noEmit`** clean (no source code changed; only migrations).
- **`npx vitest run`** 276/276 (unchanged).
- **Playwright** not re-run from this branch — no client-side behavior change. Suite stands at 71/71 on `main`.

### Deploy-safety audit (required reading before applying to production)

**Q1: Will `supabase db push` apply `20260331010000` cleanly to the linked remote even though later migrations (e.g. `20260420010000`, `20260421010000`) are already applied?**

**Yes, but only with the `--include-all` flag** (or equivalent). `supabase db push --help` documents the flag as: *"Include all migrations not found on remote history table."* The default behavior of `db push` is to apply migrations whose version is **newer than the latest version already in the remote `supabase_migrations.schema_migrations` ledger**. A new migration with a timestamp earlier than the latest applied version is treated as "out of order" and is skipped without the flag.

`20260331010000` has a timestamp earlier than `20260417010000` / `20260420010000` / `20260421010000`, which are already on production. The flag is required.

**Q2: Does Supabase CLI allow applying a newly-added migration whose timestamp is earlier than already-applied remote migrations?**

**Yes, via `--include-all`.** Supabase's migration ledger is content-addressed by `version` (the timestamp prefix), not by sequential ordering. Once `20260331010000` is applied, the ledger contains it alongside the later versions; subsequent `db push` runs see it as already applied and won't try to re-run it.

**Q3: Does this require `supabase migration repair`, additional commands, or any special sequence?**

**No `repair` is needed.** `supabase migration repair` is the tool for marking migrations as applied / reverted in the ledger **without running their SQL** — it's used when SQL was applied manually outside the migration system, or when an applied migration needs to be marked as reverted. **Neither situation applies here.** We genuinely want the SQL of `20260331010000` to be executed against production (to create the IMMUTABLE wrappers and to drop + re-add `search_vector` with the wrapper-based generated expression). The single `--include-all` flag is sufficient.

**Q4: If you cannot verify this safely without applying changes, the safest deployment sequence is:**

The CLI session that produced this audit was not linked to the remote Supabase project (no `supabase link` had been run, and the auth credentials necessary to link are not in this environment). The recommended deployment sequence — to be executed by the project owner with appropriate credentials, **in this exact order** — is:

1. **Link the project (one-time, if not already linked):**
   ```sh
   supabase link --project-ref <project-ref>
   ```

2. **Dry-run the push first — observe what would change without applying:**
   ```sh
   supabase db push --dry-run --include-all
   ```
   Expected output: the CLI lists `20260331010000_convert_columns_to_jsonb.sql` as the only pending migration. If it lists anything else (e.g. one of the patched historical migrations re-appearing as pending), **stop and investigate** — Supabase tracks already-applied migrations by version, not by content, so the historical edits should not produce pending entries.

3. **Apply for real:**
   ```sh
   supabase db push --include-all
   ```

4. **Verify post-apply:**
   ```sh
   supabase migration list --linked
   ```
   Expected: `20260331010000` is now in the remote ledger.

5. **Smoke-test:** in the dashboard or via the running app, run a normal search query. Confirm results render and `Matched in: …` chips display. The tsvector contents are byte-identical to pre-migration, so behavior should be indistinguishable.

**Rollback note.** If the migration fails partway, Supabase migrations run inside a transaction — the entire migration is rolled back atomically. The remote state would revert to "before `20260331010000`", with the original `search_vector` column still in place. No partial-state risk.

**Q5: Non-destructive command run.** `supabase migration list` was attempted in this session; it failed with `Cannot find project ref. Have you run supabase link?`, confirming the session is not linked. The flag inventory (`supabase db push --help`) was inspected and is the basis of the answers above. The user should run `supabase migration list --linked` and `supabase db push --dry-run --include-all` against their actual linked project before the real push.

### Self-contained migration: wrappers re-declared in `20260331010000`

A critical deploy-safety issue surfaced during this audit and was fixed in the migration file:

The original draft of `20260331010000` relied on the three `immutable_english_tsvector_*` wrapper functions being defined by `20260305020000_add_full_text_search.sql`. That works for fresh local replays (where `20260305020000` runs with the wrapper-augmented content). But **production already applied `20260305020000` with its original, pre-wrapper content** — and Supabase's migration ledger tracks it as applied, so the wrappers will not exist on production when `20260331010000` runs there.

**Fix:** `20260331010000` now re-declares all three wrappers at the top of its body via `CREATE OR REPLACE FUNCTION`. On a fresh local replay the re-declaration is a no-op (the functions exist with identical bodies); on production it is the first definition. The migration is fully self-contained — it can stand alone on any database that has the `papers` table.

### How to verify remote column types

Run this query in Supabase Studio's SQL editor (or via any psql client against the linked project) to confirm `papers.authors`, `papers.keywords`, `papers.mesh_terms`, and `papers.substances` are all `jsonb` (as expected per the schema-drift assumption that this migration captures):

```sql
SELECT column_name, data_type, udt_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'papers'
  AND column_name IN ('authors', 'keywords', 'mesh_terms', 'substances')
ORDER BY column_name;
```

**Expected on production (current):**

```
 column_name | data_type | udt_name
-------------|-----------|---------
 authors     | jsonb     | jsonb
 keywords    | jsonb     | jsonb
 mesh_terms  | jsonb     | jsonb
 substances  | jsonb     | jsonb
```

If any of the four rows shows `data_type = 'ARRAY'` instead of `jsonb`, **the schema-drift assumption is wrong for that environment** and the production state does not match what was assumed. In that case, the conditional `DO` block in `20260331010000` will detect the array type and run the conversion. Either way the migration is safe (the conditional handles both states) — but the audit assumption (production is already `jsonb`) should be re-verified before the push.

### Future-migration testing now works

After this migration applies in production, future migrations (PR #130's `20260518010000_rpc_auth_uid_ownership_check.sql` is the first beneficiary) can be validated locally via `supabase db reset` before being applied to production. This is the first time since the late-March / April 2026 schema drift that local migration replay has been viable.

### Non-goals

- **No source code changed.** Frontend, hooks, components, tests untouched.
- **No commercial / billing / mobile / store-readiness changes.** Commercial planning docs untouched.
- **No RLS policy changes.** The existing FORCE-RLS posture on `papers` and downstream tables is unchanged.
- **No Edge Function changes.** `analyze-paper` and `fetch-paper-metadata` untouched.
- **No change to PR #130's pending migration.** PR #130 sits on its own branch and is unaffected by this work; once both PRs land, PR #130 will also replay cleanly locally.
- **No fuzzy matching introduced; no title-based duplicate blocking re-introduced.**
- **No changes to `search_papers` / `search_papers_short` / `filter_papers_by_keywords` / `get_keyword_options` function bodies beyond what was strictly required for the schema drift.** Per-field `matched_*` attribution, prefix-aware tokenization, AND-semantics keyword filter, and ORDER BY behavior are all bit-identical to pre-PR.

## `20260331010000` made production-safe after remote ledger-drift reconciliation

**Date:** May 2026 (immediately follows PR #131).
**What:** Urgent follow-up correction to `supabase/migrations/20260331010000_convert_columns_to_jsonb.sql`. The version merged in PR #131 had a **latent production regression risk** that surfaced during the post-merge remote reconciliation audit. This patch makes the entire schema-mutation portion of the migration conditional on the columns still being `text[]`, so production (where columns are already `jsonb`) is left strictly alone except for the addition of three IMMUTABLE wrapper functions.

**Why:** A post-merge `supabase migration list --linked` revealed that the remote `supabase_migrations.schema_migrations` ledger is missing entries for **five April 2026 migrations** whose SQL effects are nevertheless present in the production schema:

| Version | File | Effect verified present on remote |
|---|---|---|
| `20260417010000` | `add_notes_column.sql` | `papers.notes text NULL` exists |
| `20260417020000` | `add_notes_to_search.sql` | `search_vector` references `notes` (weight D) |
| `20260417030000` | `prefix_search.sql` | `search_papers` RPC uses prefix-aware tokenization |
| `20260420010000` | `keywords_in_search_with_attribution.sql` | `search_vector` references `keywords` (weight C); `search_papers` / `search_papers_short` return six `matched_*` booleans |
| `20260421010000` | `add_filter_presets.sql` | `filter_presets` table exists with 6 columns |

This is the same Supabase/Lovable-dashboard schema-drift pattern that produced the `text[] → jsonb` divergence captured by PR #131 in the first place. The conclusion of the audit was unambiguous: **production schema is fully up-to-date with the application code; only the ledger has drifted.**

**The latent bug:** the version of `20260331010000` merged in PR #131 unconditionally dropped `search_vector` and re-added it with **only four fields** (title / abstract / journal / authors — no `notes`, no `keywords`). On local fresh replay this is fine because later migrations (`20260417020000`, `20260420010000`) rebuild `search_vector` to the final six-field shape. But the production deploy plan uses `supabase migration repair --status applied <version>` to record the five April migrations as applied **without re-running their SQL** — meaning those later migrations would NOT rebuild `search_vector` on production. The unconditional DROP/ADD would therefore have **permanently lost `notes` and `keywords` from production's FTS**.

**The fix:** wrap the `DROP COLUMN search_vector`, the `ALTER COLUMN ... TYPE jsonb USING to_jsonb(...)` block, the `ADD COLUMN search_vector ... GENERATED ALWAYS AS (...)` clause, and the `CREATE INDEX idx_papers_search_vector` inside the existing `IF v_data_type = 'ARRAY'` conditional. The wrappers stay unconditional at the top of the file (they're CREATE OR REPLACE so they're idempotent on local and additive on production).

**Net behavior after the fix:**

| Path | What runs | What changes |
|---|---|---|
| Fresh local replay (`data_type = 'ARRAY'`) | Wrappers created; DROP search_vector; convert 4 columns to jsonb; re-ADD search_vector with 4-field shape (authors via `_jsonb` wrapper); recreate GIN index | Local schema converges to jsonb. Later migrations `20260417020000` and `20260420010000` rebuild `search_vector` to its final 6-field shape. |
| Production (`data_type = 'jsonb'`) | Wrappers created. Entire conditional block skipped. | Three new helper functions in `public` schema. **`search_vector` and its GIN index are untouched** — production's existing 6-field generated column (`to_tsvector('english'::regconfig, …)` over title / abstract / journal / authors / keywords / notes) stays exactly as-is. |

**Files changed (in this follow-up):**

- `supabase/migrations/20260331010000_convert_columns_to_jsonb.sql` — restructured. The wrapper-function declarations and the `DO $$ … END $$` block are the only top-level statements. All schema mutation (DROP / ALTER TYPE / ADD / CREATE INDEX) is inside the `IF v_data_type = 'ARRAY'` branch.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — handoff note updated so future sessions follow the corrected deployment plan instead of PR #131's original plan.

**Verification (local):**

- `supabase stop --no-backup; supabase start` — exit 0. All 56 migration files applied end-to-end.
- Migration ledger count: **56** (matches `ls supabase/migrations/*.sql | wc -l`).
- Final `papers` column types: `authors`, `keywords`, `mesh_terms`, `substances` all `jsonb`; `search_vector` is `tsvector`.
- Final `search_vector` generation expression: **all six fields present** (title / abstract / journal / authors / keywords / notes), via the wrapper functions, with weights A / B / C / C / C / D.
- All three wrapper functions present: `immutable_english_tsvector_text`, `immutable_english_tsvector_textarr`, `immutable_english_tsvector_jsonb`.
- `npx tsc --noEmit` clean.
- `npx vitest run` 276/276 unchanged.

### Corrected remote deployment plan

> ⚠️ **Replace the original PR #131 plan with this one.** The PR #131 plan said "`supabase db push --include-all`" applies only `20260331010000`. That is now incorrect on two counts: (a) the dry-run showed `db push --include-all` would also try to re-apply the five April migrations whose SQL is already applied; (b) `20260331010000`'s previous unconditional `search_vector` rebuild would have regressed production FTS.

**The safe deploy sequence, in this exact order:**

```sh
# Phase 1 — Reconcile the ledger drift.
# `supabase migration repair --status applied <version>` writes the version into
# `supabase_migrations.schema_migrations` WITHOUT running the migration's SQL.
# This is the documented Supabase mechanism for recording out-of-band schema
# changes that were applied via the dashboard.
supabase migration repair --status applied 20260417010000
supabase migration repair --status applied 20260417020000
supabase migration repair --status applied 20260417030000
supabase migration repair --status applied 20260420010000
supabase migration repair --status applied 20260421010000

# Phase 2 — Verify reconciliation.
supabase migration list --linked
#   Expected: the five April versions now have populated Remote columns.
#   Only 20260331010000 should remain in the Local-only state.

# Phase 3 — Dry-run the remaining push.
supabase db push --dry-run --include-all
#   Expected: lists exactly one pending migration:
#     supabase/migrations/20260331010000_convert_columns_to_jsonb.sql
#   If anything else is listed, STOP and investigate.

# Phase 4 — Apply 20260331010000.
supabase db push --include-all

# Phase 5 — Verify on production.
supabase migration list --linked
#   Expected: 20260331010000 now in the remote ledger; all 56 versions present.
```

**Phase 5 — schema verification queries** (run in Supabase Studio SQL editor against the linked production project):

```sql
-- (A) Confirm the three wrapper functions now exist on production.
SELECT proname
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN (
    'immutable_english_tsvector_text',
    'immutable_english_tsvector_textarr',
    'immutable_english_tsvector_jsonb'
  )
ORDER BY proname;
-- Expected: 3 rows.

-- (B) Confirm search_vector is STILL the six-field form (unchanged by 20260331010000).
SELECT pg_get_expr(adbin, adrelid) AS search_vector_expr
FROM pg_attrdef ad
JOIN pg_attribute a ON a.attrelid = ad.adrelid AND a.attnum = ad.adnum
WHERE a.attname = 'search_vector'
  AND a.attrelid = 'public.papers'::regclass;
-- Expected: byte-identical to the pre-deploy form — contains references to
-- title, abstract, journal, (authors)::text, (keywords)::text, AND notes.
-- The expression should NOT use the wrapper functions on production (production
-- created search_vector inline before the wrappers existed; the wrappers are
-- now defined but unused on production).

-- (C) Smoke-test (in the running app):
--   • Run a normal search query — confirm results render.
--   • Confirm "Matched in: …" chips display for matching rows.
--   • Confirm filter presets save / load.
-- All should be indistinguishable from pre-deploy.
```

**If any of the Phase 5 queries returns unexpected output, STOP and report — do not attempt to fix forward without a new audit.**

**Rollback safety:** the migration runs inside a transaction; if `20260331010000` fails partway through, the whole migration is atomically rolled back and the wrappers are not added. Production state reverts to "before `20260331010000`" with the six-field `search_vector` intact. The five repair entries in the ledger remain (they were written by separate `migration repair` calls and do not roll back with the failed `db push`), so subsequent `migration list --linked` would still show the five April versions as applied. That's still the desired end-state.

**Non-goals carried over from PR #131** (all still apply): no frontend code, no Edge Functions, no RLS, no commercial / billing / mobile / store changes, no RPC return-shape changes, no PR #130 migration changes. The only delta from PR #131 is the structural fix inside `20260331010000` and the corrected deployment plan above.

## SECURITY DEFINER RPC ownership enforcement (server-side defense-in-depth)

**Date:** May 2026
**What:** Server-side hardening migration `20260518010000_rpc_auth_uid_ownership_check.sql` recreates four `SECURITY DEFINER` RPCs to enforce that the client-supplied `p_user_id` matches `auth.uid()`. Closes a confirmed defense-in-depth gap surfaced by the Production-Hardening audit.
**Functions hardened:**
- `search_papers(UUID, TEXT, INTEGER, INTEGER)`
- `search_papers_short(UUID, TEXT)`
- `filter_papers_by_keywords(UUID, TEXT[])`
- `get_keyword_options(UUID, UUID[], INT, INT, TEXT[])`
**Why:** Each function is `SECURITY DEFINER` (bypasses table-level RLS) and used `p_user_id` to scope its queries (`WHERE p.user_id = p_user_id`) **without verifying the caller owns that UUID**. An authenticated user who knew another user's UUID could call these RPCs and receive paper IDs / match flags / ranking / keyword options for that user's library. Paper *content* stayed protected by RLS on the `papers` table itself, so the leak was bounded to paper IDs, paper-existence-for-a-given-search-term, ts_rank, and `matched_*` per-field booleans — but defense-in-depth on top of RLS is required.
**Fix:** Each function body now opens with the same guard pattern used by `safe_bulk_insert_papers`:
```sql
IF p_user_id IS NULL OR p_user_id <> auth.uid() THEN
  RAISE EXCEPTION 'Unauthorized: user mismatch';
END IF;
```
A `NULL` `p_user_id` also raises, so the function never returns rows when the caller's identity cannot be verified. The error surfaces to the client via `supabase.rpc(...).error` and is caught by the existing `if (error) throw error` paths in `useFilterState.ts` and `usePapers.ts`. **For the normal-flow user (where `p_user_id === auth.uid()`), behavior is unchanged.**

**Language change for two of the four.** `search_papers_short` and `get_keyword_options` were previously `LANGUAGE sql` (no support for `IF`/`RAISE`). They are recreated as `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public` with `RETURN QUERY <original-SELECT>` wrapping the original body. Return shape, predicates, ORDER BY, per-field flag expressions, the CROSS JOIN LATERAL over the three jsonb arrays in `get_keyword_options`, the optional `p_paper_ids` / year-range / study-types filters, the prefix-aware FTS tokenization in `search_papers`, the synonym-map + NOT EXISTS double-negation AND semantics in `filter_papers_by_keywords` are all byte-identical to the prior definitions. `STABLE`, `SECURITY DEFINER`, and `SET search_path = public` are preserved.

**Signatures preserved bit-for-bit** — no client code change required, no generated Supabase types regeneration needed. The four call sites in `useFilterState.ts` (`search_papers`, `search_papers_short` for both short-search and phrase-search paths, `filter_papers_by_keywords`) and the one in `usePapers.ts` (`get_keyword_options`) already pass `p_user_id: userId!` where `userId` comes from `useAuth().user.id`. **In all five client call sites, `p_user_id` is the authenticated user's ID** — there is no legitimate cross-user RPC scenario, so the guard is a pure security improvement with no normal-path behavior change.

**Files changed:**
- `supabase/migrations/20260518010000_rpc_auth_uid_ownership_check.sql` — new migration (4× DROP + CREATE + GRANT EXECUTE).
- `docs/start-here.md` — handoff entry.
- `docs/decisions-and-triggers.md` — new architecture decision: SECURITY DEFINER RPCs that accept user identifiers must validate `p_user_id = auth.uid()` (or derive identity from `auth.uid()` internally).
- `docs/migration-history.md` — this entry.

**Test counts:** Vitest unchanged at **276/276** (no source / test files touched). Playwright unchanged at **71/71** and not re-run from this branch — no live UI behavior changes for the normal-flow user; the new failure path is a deliberate server-side rejection that does not occur for legitimate clients. The repo's existing `e2e/search-attribution.spec.ts` and the read-path / mutation specs continue to exercise the post-migration RPCs without modification.

**Verification:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 276/276.
- Structural sanity on the migration: 4 `DROP FUNCTION`, 4 `CREATE FUNCTION`, 4 `GRANT EXECUTE`, 4 `BEGIN` / 4 `END;` / 4 `$$;` — balanced.
- **Local Supabase migration replay validated post-rebase** against the now-replayable migration chain delivered by PR #131 + PR #132 (see the two entries above). `supabase stop --no-backup; supabase start` applied **all 57 migrations** end-to-end, including this PR's `20260518010000_rpc_auth_uid_ownership_check.sql` as the final entry. The four hardened functions were verified post-replay to (a) exist on the local database, (b) carry the `Unauthorized: user mismatch` guard in their bodies, and (c) preserve their pre-rebase signatures and return shapes. The earlier note in this section saying local validation "could not be run" reflected the pre-rebase state when the migration chain was not yet locally replayable; it no longer applies.

**Manual verification once deployed:**
1. Same-user call succeeds for each RPC: confirm normal search (1-2 chars, 3+ chars, quoted phrase), keyword filter, and keyword dropdown all continue to return results in the user's own library.
2. Cross-user attempt with another UUID fails with the `Unauthorized: user mismatch` Postgres error: e.g. from a second authenticated user, call `supabase.rpc('search_papers', { p_user_id: '<otherUUID>', p_query: 'test' })` and confirm the response carries `error.message === 'Unauthorized: user mismatch'`.
3. Search-attribution Playwright spec (`e2e/search-attribution.spec.ts`) continues to pass against the migrated database.

**Deploy:** standard Supabase migration apply (`supabase db push` against the live project). After PR #131 + PR #132 were merged and their reconciliation deploy was completed (the five April migrations were repair-marked applied; `20260331010000` was pushed via `--include-all`), the remote ledger's latest entry is `20260331010000`. This migration's `20260518010000_rpc_auth_uid_ownership_check.sql` has a strictly later timestamp, so **a plain `supabase db push` will pick it up — no `--include-all` flag is required**, and no `migration repair` step is needed for this migration. Run `supabase db push --dry-run` first to confirm `20260518010000` is the sole pending migration before applying. No Edge Function deploy required (no Edge Functions changed). **This migration is independent of the frontend / Vercel deploy.**

**No frontend, RLS, Edge Function, schema, or commercial-doc changes.** No unrelated RPCs touched. No client code changed (signatures bit-identical). No generated `src/integrations/supabase/types.ts` regeneration required.

**Rollback:** re-run the prior controlling migrations:
- `20260420010000_keywords_in_search_with_attribution.sql` (restores prior `search_papers` + `search_papers_short`).
- `20260403010000_add_filter_keywords_rpc.sql` (restores prior `filter_papers_by_keywords`).
- `20260405010000_add_keyword_options_rpc.sql` (restores prior `get_keyword_options`).
Rollback would re-open the defense-in-depth gap; only roll back if a normal-flow regression is observed (none expected — signatures and behavior for `p_user_id === auth.uid()` are unchanged).

**Explicit non-goals.** No RLS policy change. No Edge Function change. No frontend code change. No tests added (the failure path requires cross-account RPC injection which the single-account E2E harness can't deterministically perform; documented manual smoke above mirrors the precedent for cross-user verification used in PR #96). No commercial / billing / mobile / store-readiness changes. No change to other RPCs (`safe_bulk_insert_papers`, `set_paper_tags`, `set_paper_projects`, `bulk_set_paper_tags`, `bulk_set_paper_projects`, `bulk_update_study_types`, `bulk_update_keywords`, `get_duplicate_papers`, `merge_exact_duplicates`) — these already enforce `auth.uid()` ownership internally and were not part of the audit finding. **Rebase note:** PR #130 was rebased on `main` after PR #131 + PR #132 were merged. The rebase touched only conflict-region docs (this file's entries above + `docs/start-here.md`'s entries above). The migration file `20260518010000_rpc_auth_uid_ownership_check.sql` and the four hardened RPC bodies were unaffected.

## Client-side explicit `user_id` scoping — first hardening wave

**Date:** May 2026 (immediately follows PR #130's deploy).
**What:** Added explicit `.eq("user_id", userId)` predicates to six client-side mutation sites across three hooks. Defense-in-depth on top of the existing RLS policies. **No schema, no RPC, no migration, no Edge Function, no commercial-doc changes.** Purely a hardening of how the React client constructs PostgREST queries for user-owned tables.

**Why:** The Production-Hardening audit conducted before PR #130 identified ~13 client-side mutation sites that update or delete rows on user-owned tables by row ID only (`.eq("id", rowId)`), trusting RLS as the sole ownership boundary. RLS remains correct and is the primary security layer, but the audit recommended a layered defense — making ownership intent visible at every call site so an accidental RLS regression (e.g. during a future migration that temporarily disables a policy) cannot result in a cross-user write. PR #130 closed the equivalent server-side gap on SECURITY DEFINER RPCs; this PR begins the client-side version of the same hardening.

**Scope: 6 sites in 3 hooks.** Smallest coherent first wave; deliberately excludes junction-table flows (`paper_tags`, `paper_projects` — no direct `user_id`), pool/exclusion hooks (already carry the filter per pre-existing convention), and `projects` / `tags` (deferred to a follow-up small PR).

### Sites hardened

| File | Function | Change |
|---|---|---|
| `src/hooks/papers/usePaperMutations.ts` | `updatePaper` | `update(paperUpdates).eq("id", paperId)` → `update(paperUpdates).eq("id", paperId).eq("user_id", userId)`. The `!userId` guard at the top of the function (already present from PR #125) makes `userId` non-undefined at this line. |
| `src/hooks/papers/usePaperMutations.ts` | `deletePaper` | `delete().eq("id", paperId)` → `delete().eq("id", paperId).eq("user_id", userId)`. The `!userId` guard at the top of the function (line 327) makes `userId` non-undefined at this line. |
| `src/hooks/useFilterPresets.ts` | `deletePresetMutation` | `delete().eq("id", id)` → `delete().eq("id", id).eq("user_id", userId)`. New `if (!userId) throw new Error("Not signed in")` guard added before the supabase call (matching the existing `createPresetMutation` guard pattern at line 265). |
| `src/hooks/useFilterPresets.ts` | `updatePresetMutation` | `update({ payload }).eq("id", id)` → `update({ payload }).eq("id", id).eq("user_id", userId)`. Same `!userId` guard added. |
| `src/hooks/useFilterPresets.ts` | `renamePresetMutation` | `update({ name }).eq("id", id)` → `update({ name }).eq("id", id).eq("user_id", userId)`. Same `!userId` guard added. |
| `src/hooks/useAttachments.ts` | `deleteAttachment` | `delete().eq("id", attachment.id)` → `delete().eq("id", attachment.id).eq("user_id", userId)`. The `!userId` guard at the top of the function (line 165) makes `userId` non-undefined at this line. |

### What's NOT in this wave

- **Junction tables** (`paper_tags`, `paper_projects`) — no direct `user_id` column. Ownership flows through the parent row's RLS, which is correct as-is. Adding a synthetic filter would require either a join (changes query semantics) or an RPC change (out of scope).
- **`projects` / `tags` mutations** in `useProjectMutations.ts` / `useTagMutations.ts` (`update().eq("id", projectId)` / `delete().eq("id", tagId)`) — same shape as the sites hardened here. Deferred to a small follow-up PR to keep this wave focused.
- **Pool / exclusion hooks** (`useKeywordPool`, `useStudyTypePool`, `useSynonymPool`, `useExclusionPools`) — already carry `.eq("user_id", userId)` on every read/write per pre-existing convention. Audited; no change needed.
- **`profiles` / `settings`** (`useSettings.ts`) — already filter by `.eq("user_id", user.id)` everywhere. No change needed.
- **`useAbstract.ts`'s batch-fetch** — its query is `from("papers").select(...).in("id", ids)` with no `user_id` filter; adding one would require a non-trivial signature change (the function doesn't currently receive `userId`). Deferred to a separate careful-design PR per the PR scope spec.
- **Read paths on `papers`** — `buildPapersQuery` and `usePapers` list/count/all-ids/keyword-options already carry `.eq("user_id", userId)`. No change needed.
- **Insert paths** — already include `user_id: userId` in the row payload; no `.eq` filter needed.

### Files changed

- `src/hooks/papers/usePaperMutations.ts` — 2 sites hardened (`updatePaper`, `deletePaper`).
- `src/hooks/useFilterPresets.ts` — 3 sites hardened (`deletePresetMutation`, `updatePresetMutation`, `renamePresetMutation`), each with a new `!userId` guard.
- `src/hooks/useAttachments.ts` — 1 site hardened (`deleteAttachment`).
- `src/hooks/papers/__tests__/usePaperMutations.test.ts` — mock chain extended so `.update(x).eq().eq()` resolves; **1 new test** asserting `mockUpdateEq` is called with both `("id", paperId)` and `("user_id", userId)` (and that the `.eq` chain is exactly 2 calls). All existing tests still pass with no assertion changes.
- `docs/decisions-and-triggers.md` — added decision **S2. Client-side queries on user-owned tables should carry explicit `user_id` filters where safe** under the existing "Security decisions" section. Records the rule, the required predicate shape, the current inventory of compliant / hardened / deferred sites, and a re-evaluation trigger.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry pointing at the new S2 decision and this migration-history entry.

### Test counts

Vitest: **276/276 → 277/277** (+1 new test). Playwright unchanged at **71/71** and not re-run from this branch — no live UI behavior change for legitimate users; the new filter is purely additive (it's redundant with RLS today). Same precedent and same scope discipline as the PR #130 client-side hardening.

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 277/277.
- `npx eslint` on the four touched files — 0 errors, 1 warning (the pre-existing `addPaperManually` `react-hooks/exhaustive-deps` warning at `usePaperMutations.ts:235`, unchanged from `main`).

### Behavior on legitimate users

**No change.** Every legitimate call already passes the row's `user_id` equal to the caller's `auth.uid()` (RLS enforces this server-side and the client uses `useAuth().user.id` everywhere). The new `.eq("user_id", userId)` predicate is therefore a redundant filter that always returns the same row set RLS would have returned anyway. Toast text, optimistic updates, rollback paths, return contracts, and error messages are all unchanged.

### Risk

**Very low.** The only failure mode this introduces is: if a client somehow passed a wrong `userId` (e.g. a stale closure capturing a previous session's UUID after a sign-out + sign-in race), the mutation would fail silently (zero rows affected). RLS would already have produced the same outcome. The new predicate makes the failure faster (PostgREST short-circuits before RLS evaluates) but doesn't introduce a new failure path.

### Non-goals

- No frontend behavior changes for legitimate users.
- No RLS, RPC, schema, migration, Edge Function, or generated-types changes.
- No commercial / billing / mobile / store-readiness changes.
- No README change (Vitest count delta is +1; not a high-level shipping-status change).
- No bulk refactor of the remaining ~7 client-side sites that could carry the same pattern (`useProjectMutations`, `useTagMutations`, etc.) — those are explicitly deferred to follow-up PRs to keep this wave reviewable.

## Client-side explicit `user_id` scoping — second wave (projects + tags)

**Date:** May 2026 (immediately follows the PR #133 first wave).
**What:** Added explicit `.eq("user_id", userId)` predicates to four client-side mutation sites across two hooks: `useProjectMutations` (update + delete) and `useTagMutations` (update + delete). Pure defense-in-depth on top of the existing RLS policies on `projects` and `tags`. **No schema, no RPC, no migration, no Edge Function, no commercial-doc changes.** Direct application of the S2 decision (see [decisions-and-triggers.md](decisions-and-triggers.md)) that PR #133 introduced.

**Why:** Closes out one of two follow-ups PR #133 explicitly deferred. The deferred set was `useProjectMutations` / `useTagMutations` (this PR) and `useAbstract` batch-fetch (still deferred — requires a signature change and remains a separate careful-design PR).

### Sites hardened

| File | Function | Change |
|---|---|---|
| `src/hooks/papers/useProjectMutations.ts` | `updateProject` | `update(dbUpdates).eq("id", projectId)` → `…eq("id", projectId).eq("user_id", userId)`. The `!userId` guard already at the top of the function makes `userId` non-undefined at this line. |
| `src/hooks/papers/useProjectMutations.ts` | `deleteProject` | `delete().eq("id", projectId)` → `…eq("id", projectId).eq("user_id", userId)`. Same `!userId` guard already present. |
| `src/hooks/papers/useTagMutations.ts` | `updateTag` | `update(updates).eq("id", tagId)` → `…eq("id", tagId).eq("user_id", userId)`. Same `!userId` guard already present. |
| `src/hooks/papers/useTagMutations.ts` | `deleteTag` | `delete().eq("id", tagId)` → `…eq("id", tagId).eq("user_id", userId)`. Same `!userId` guard already present. |

No new `!userId` guards were added — every site already short-circuits with `if (!userId) return;` at the top of its function body, matching the existing `useProjectMutations` / `useTagMutations` style.

### What's NOT in this wave

- **`createProject` / `createTag`** — insert paths. The `.eq` predicate doesn't apply to inserts; ownership is set in the row payload (`{ user_id: userId, name }`) which both functions already do. Audited; no change needed.
- **Junction table operations** (`paper_projects`, `paper_tags`) — handled via RPCs (`set_paper_projects`, `set_paper_tags`, `bulk_set_paper_projects`, `bulk_set_paper_tags`) which already enforce ownership server-side per the SECURITY DEFINER pattern from S1. Out of scope.
- **`useAbstract` batch fetch** — still deferred to a separate careful-design PR (it requires threading `userId` through a public function signature change). Not in this wave.

### Files changed

- `src/hooks/papers/useProjectMutations.ts` — 2 sites hardened.
- `src/hooks/papers/useTagMutations.ts` — 2 sites hardened.
- `docs/decisions-and-triggers.md` — updated the S2 inventory: `useProjectMutations` and `useTagMutations` moved from "Not yet hardened in this wave" to compliant. Inventory now reflects the full set of compliant sites across both hardening waves.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry pointing at this wave and the updated S2 inventory.

### Test counts

Vitest: **277/277 → 277/277 (unchanged)**. No new tests added; rationale below.

### Why no new tests

These four mutation sites are mechanical siblings of the well-tested `usePaperMutations` patterns from PR #133 (the new test there asserts `mockUpdateEq` is called with both `("id", x)` and `("user_id", y)` exactly twice). The `useProjectMutations` / `useTagMutations` hooks have **no existing test files** in the repo; adding mutation-chain tests for them here would require building the same hoisted-mock infrastructure used in `usePaperMutations.test.ts` (mockable supabase client, hoisted `mockUpdate` / `mockUpdateEq` / `mockUpdateResolve` chain, mockable `usePaperCacheHelpers`, plus a renderHook harness). That's exactly the scope-creep PR #133 explicitly avoided for `useFilterPresets` and `useAttachments`, and the same precedent applies here.

TypeScript catches signature errors at compile time. The full Vitest suite passes (277/277). Manual smoke in the live app after merge will exercise the four sites through the Sidebar's Manage Projects / Manage Tags modals.

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 277/277 (unchanged from main).
- `npx eslint src/hooks/papers/useProjectMutations.ts src/hooks/papers/useTagMutations.ts` — 0 errors, 0 warnings. (Note: ESLint emitted no output on these two specific files, in contrast to the pre-existing `useCallback` deps warning on `usePaperMutations.ts:235` that has been carried since before this hardening wave; that warning is on a different file and is not touched here.)

### Behavior on legitimate users

**No change.** Every legitimate `updateProject` / `deleteProject` / `updateTag` / `deleteTag` call already passes a row whose `user_id` equals the caller's `auth.uid()` — RLS enforces this server-side; the client always sources `userId` from `useAuth().user.id`. The new `.eq("user_id", userId)` predicate is therefore redundant with RLS for normal calls and returns the same row set. Toast text, optimistic updates, cache rollback, return contracts, and error messages: all bit-identical.

### Risk

**Very low.** Same risk profile as PR #133's first wave. The only new failure mode is silent zero-rows-affected if the client somehow passes a wrong `userId` (e.g., stale closure after sign-out / sign-in race) — RLS would already produce the same outcome; the new predicate just makes the failure faster at the PostgREST layer.

### Non-goals

- No frontend behavior changes for legitimate users.
- No RLS, RPC, schema, migration, Edge Function, or generated-types changes.
- No commercial / billing / mobile / store-readiness changes.
- No README change (Vitest count unchanged at 277; not a high-level shipping-status change).
- No tests added (rationale above).
- No change to `createProject` / `createTag` (insert paths already correct).
- No change to junction-table RPC flows.
- No change to `useAbstract` batch fetch (deferred).

## Client-side explicit `user_id` scoping — third wave (abstract fetch)

**Date:** May 2026 (immediately follows the PR #134 second wave).
**What:** Added explicit `.eq("user_id", userId)` predicates to the abstract-fetch read path — three functions in `src/hooks/useAbstract.ts` (`useAbstract`, `fetchAbstract`, `fetchAbstractsBatch`) — by threading `userId: string` (or `string | null | undefined` for the hook) through their public signatures and through every call site. Pure defense-in-depth on top of the existing RLS policy on `papers`. **No schema, no RPC, no migration, no Edge Function, no commercial-doc, no generated-types changes.** Direct application of the S2 decision (see [decisions-and-triggers.md](decisions-and-triggers.md)) introduced by PR #133.

**Why:** Closes out the last remaining deferred S2 follow-up from PR #133 / #134. The deferred set was originally `useProjectMutations` + `useTagMutations` (closed by PR #134) and the `useAbstract` read path (closed by this PR). With this wave the S2 client-side inventory is fully covered for read and write paths against `user_id`-bearing tables; the only remaining S2-adjacent item — making the abstract query key user-scoped — is intentionally out of scope and tracked separately (see "What's NOT in this wave").

### Sites hardened

| File | Function | Change |
|---|---|---|
| `src/hooks/useAbstract.ts` | `useAbstract(paperId, userId)` | Hook signature gains `userId: string \| null \| undefined`. Query gains `.eq("user_id", userId!)`. `enabled` predicate gains `&& !!userId` so the query stays disabled until both ids are present (matches the existing `!!paperId` guard). |
| `src/hooks/useAbstract.ts` | `fetchAbstract(paperId, userId, queryClient)` | Imperative helper signature gains `userId: string` as the second arg (queryClient moves to third). Query gains `.eq("user_id", userId)`. |
| `src/hooks/useAbstract.ts` | `fetchAbstractsBatch(paperIds, userId, queryClient)` | Same shape: `userId` becomes the second arg, queryClient third. The batch supabase call gains `.eq("user_id", userId)` alongside `.in("id", uncached)`. Cache-warming path (`queryClient.setQueryData(queryKeys.papers.abstract(row.id), …)`) unchanged. |
| `src/hooks/usePaperAnalysisActions.ts` | `usePaperAnalysisActions(args)` | `UsePaperAnalysisActionsArgs` gains `userId: string`. Hook destructures `userId` and threads it into both `fetchAbstract(paper.id, userId, queryClient)` (single-paper) and `fetchAbstractsBatch(papersToAnalyze.map(p => p.id), userId, queryClient)` (bulk). `userId` added to both `useCallback` dep arrays. |
| `src/pages/Dashboard.tsx` | `usePaperAnalysisActions({...})` call | Adds `userId: user.id`. |
| `src/pages/Dashboard.tsx` | `<PaperList ... />` JSX | Adds `userId={user.id}` so the row-expand path can call `useAbstract` with the scoped id. |
| `src/components/papers/PaperList.tsx` | `PaperListProps` / `PaperRowProps` / function destructures | Both interfaces gain `userId: string \| null \| undefined`. The `PaperRow` instantiation threads the prop through. The `useAbstract(isExpanded ? paper.id : null, userId)` call passes it; when `isExpanded` is false the query stays disabled as before. |
| `src/components/papers/EditPaperDialog.tsx` | `useAbstract(open && paper ? paper.id : null, userId)` call | The component already had a `userId` prop from prior wiring; this PR just passes it into the `useAbstract` call. No JSX or prop changes. |

### Why threading rather than reading from a hook

The two imperative helpers (`fetchAbstract`, `fetchAbstractsBatch`) execute outside React render (called from event handlers in `usePaperAnalysisActions`), so they cannot read auth context through `useAuth()`. Threading `userId` as an argument is the natural shape: it matches the `usePaperMutations` PR #133 pattern (the mutation functions take `userId` explicitly even though `useAuth()` is available, because the helper is a pure async function), keeps the helpers side-effect-free, and makes the ownership intent visible at every call site.

For the hook variant (`useAbstract`), the signature accepts `string | null | undefined` so callers can pass `useAuth().user?.id` directly without an extra non-null check. The `enabled: !!paperId && !!userId` predicate keeps the query inert until both ids are present, mirroring the existing pre-PR pattern of `enabled: !!paperId`.

### What's NOT in this wave

- **Cache-key user-scoping.** The query key `queryKeys.papers.abstract(paperId)` is intentionally **not** changed to include `userId`. The defense-in-depth value lives in the query *predicate* (which is what RLS-loosening or migration-temporary-disable would actually bypass); cache-key correctness for a hypothetical multi-tenant future is a separate, smaller fix that's better done in isolation. In the current single-user MVP, sign-out garbage-collects the cache via TanStack Query's `gcTime`, so there is no practical leakage risk today. This is explicitly documented in the `useAbstract.ts` JSDoc and in the updated S2 inventory.
- **No new RLS / RPC / migration / Edge Function.** All ownership enforcement on `papers` already lives in RLS; this PR only adds redundant client-side filters on top.
- **No commercial / billing / mobile / store-readiness changes.**

### Files changed

- `src/hooks/useAbstract.ts` — 3 functions hardened (the entire public API of the module).
- `src/hooks/usePaperAnalysisActions.ts` — `userId` threaded into args + both `useCallback` closures.
- `src/pages/Dashboard.tsx` — 2 sites updated (hook call + `PaperList` JSX).
- `src/components/papers/PaperList.tsx` — 2 interfaces gain `userId`, both destructures updated, hook call updated, `<PaperRow>` JSX threads the prop.
- `src/components/papers/EditPaperDialog.tsx` — `useAbstract` call gains the existing `userId` prop as a second argument.
- `src/hooks/__tests__/usePaperAnalysisActions.test.ts` — all 7 `renderHook(() => usePaperAnalysisActions({...}))` invocations gain `userId: "user-1"`; the two `mockFetch*` `toHaveBeenCalledWith` assertions gain `"user-1"` as the new second argument.
- `docs/decisions-and-triggers.md` — S2 inventory extended to record the abstract-fetch read path as compliant, plus an explicit note that cache-key user-scoping is intentionally out of scope. Adds a "Status" line noting the S2 client-side hardening inventory is now closed.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry pointing at this wave and noting the S2 client-side inventory is fully closed (cache-key correctness tracked separately).

### Test counts

Vitest: **277/277 → 277/277 (unchanged)**. The existing 7 tests in `usePaperAnalysisActions.test.ts` continue to pass after the prop-and-assertion updates — they were already the regression check for the bulk cooldown control flow and the missing-abstract behavior, and the userId threading is mechanical relative to that behavior. Playwright unchanged at **71/71** and not re-run from this branch — no live UI behavior change for legitimate users; the new predicate is purely additive (it's redundant with RLS today).

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 277/277.
- `npx vitest run src/hooks/__tests__/usePaperAnalysisActions.test.ts` — 7/7.
- `npx eslint` on the six touched source files plus the one test file — 0 errors, 1 warning. The single warning (`react-hooks/exhaustive-deps` on `PaperList.tsx:302` for `isVisible`) is pre-existing and unrelated to this PR — it's on the `useMemo` for `visiblePapers`, not on any hook touched by the userId threading.

### Behavior on legitimate users

**No change.** Every legitimate caller already had `useAuth().user.id` in scope (or passed it through props) and the row's `user_id` always equals the caller's `auth.uid()` — RLS enforces this server-side. The new `.eq("user_id", userId)` predicate is therefore redundant with RLS for normal calls and returns the same row set. The `useAbstract` hook's `enabled` flag now requires `userId` to be non-falsy in addition to `paperId`; this is a no-op for the authenticated single-user app where every render that supplies a `paperId` also has a current `userId`. The hook stays disabled (no fetch, no error) if `userId` is missing — which mirrors the existing pre-PR behavior of staying disabled if `paperId` is null.

### Risk

**Very low.** Same risk profile as the PR #133 / #134 client-side hardening waves:
1. RLS remains the primary security boundary and is unchanged.
2. The new predicate is redundant for legitimate calls (`auth.uid()` already matches the row's `user_id`).
3. The only new failure mode is silent zero-rows-returned if the client somehow passes a wrong `userId` (e.g., a stale closure after sign-out / sign-in race) — RLS would already produce the same outcome; the new predicate just makes the failure faster at the PostgREST layer.
4. No public-API removals — every function gains an *additional* required argument, which TypeScript catches at compile time at every call site. The 7 call sites in this PR are exhaustive (`grep -rn "useAbstract\|fetchAbstract\|fetchAbstractsBatch" src/` is the audit).

### Non-goals

- No frontend behavior changes for legitimate users.
- No RLS, RPC, schema, migration, Edge Function, or generated-types changes.
- No commercial / billing / mobile / store-readiness changes.
- No README change (Vitest count unchanged at 277; not a high-level shipping-status change).
- No new tests added — the 7 existing `usePaperAnalysisActions` tests are extended (assertion updates only), and no new fail modes are introduced that aren't already covered by the existing tests + `tsc`.
- **No change to the abstract query key** — `queryKeys.papers.abstract(paperId)` stays as-is. Cache-key correctness for hypothetical multi-tenant scenarios is a separate, smaller follow-up tracked outside this PR.
- No broader abstract / cache refactor.

## Hotfix — Dashboard null-user crash after abstract userId threading (PR #135 follow-up)

**Date:** May 2026 (urgent hotfix for the merged PR #135 / S2 third wave).
**What:** Repairs the `Cannot read properties of null (reading 'id')` crash on Dashboard entry introduced by PR #135's two direct `user.id` reads inside `DashboardContent`. Replaces those reads with a nullable-safe `userId = user?.id` alias, widens the `usePaperAnalysisActions` `userId` arg to `string | null | undefined`, and adds short-circuit guards to both analysis handlers so they never call `fetchAbstract`, `fetchAbstractsBatch`, or the `analyze-paper` Edge Function with a missing user id. Also tightens the deduplication-dialog mount condition.

### Root cause

`DashboardContent` calls `useAuth()` and reads `user`. `useAuth()` returns `user: User | null`. The outer `Dashboard` component already short-circuits with `if (!user) return null;` before mounting `DashboardContent`, but `useAuth()` can still yield `user === null` on an intermediate render during a sign-out / sign-in transition (the parent re-render that would unmount the child has not yet committed). Pre-PR-#135 code was robust to that case because every read inside `DashboardContent` went through `user?.id`. PR #135 added two new reads in `DashboardContent` that bypassed the `?.`:

- `src/pages/Dashboard.tsx` line 456 (pre-hotfix): `usePaperAnalysisActions({ ..., userId: user.id, ... })`
- `src/pages/Dashboard.tsx` line 607 (pre-hotfix): `<PaperList ... userId={user.id} />`

Either read throws `TypeError: Cannot read properties of null (reading 'id')` when `user` is null at hook-call / render time, taking the whole Dashboard down before any error boundary can render a recovery UI.

A third unsafe read predated PR #135 but is in the same component: `<DeduplicationDialog userId={user!.id}/>` (line 692 pre-hotfix). It was practically guarded by `{dedupOpen && (…)}`, but the non-null assertion (`user!`) was a latent bug — same auth-transition window could fire it if `dedupOpen` was true. The hotfix tightens the gate to `{dedupOpen && userId && (…)}` and uses the local `userId` alias.

The outer `Dashboard` component's `<PoolsProvider userId={user.id}>` (line 67) is left untouched — it sits below the parent's `if (!user) return null;` guard in the SAME component, so `user` is provably non-null at that line. The hotfix scope is `DashboardContent` and downstream, not the parent.

### Sites changed

| File | Change |
|---|---|
| `src/pages/Dashboard.tsx` | Inside `DashboardContent`: introduce `const userId = user?.id;` right after `const { user } = useAuth();`, with a JSDoc explaining the auth-transition window. Replace `userId: user.id` → `userId,` in the `usePaperAnalysisActions({...})` call, `userId={user.id}` → `userId={userId}` on `<PaperList>`, and the `DeduplicationDialog` mount → `{dedupOpen && userId && (<DeduplicationDialog ... userId={userId}/>)}`. The other pre-existing `user?.id` reads (line 150, 186, 190, 210, 378, 670) were already nullable-safe and are left alone to keep the hotfix diff minimal. |
| `src/hooks/usePaperAnalysisActions.ts` | `UsePaperAnalysisActionsArgs.userId` widened from `string` to `string \| null \| undefined`. JSDoc updated to record the auth-transition rationale. `handleAnalyzePaper` gains `if (!userId) return;` immediately after the `has_abstract` guard. `handleBulkAnalyze` gains an early `if (!userId) { toast({ title: "Not signed in", … variant: "destructive" }); return; }` BEFORE the abstract batch-fetch. `userId` was already in both `useCallback` dep arrays from PR #135; unchanged. |
| `src/hooks/__tests__/usePaperAnalysisActions.test.ts` | Added a new `describe("usePaperAnalysisActions — null/undefined userId (auth-transition hotfix)")` block with 3 focused regression tests: (a) `handleAnalyzePaper` with `userId: null` is a silent no-op (no `mockFetchAbstract`, no `mockInvoke`, no `updatePaper`, no `mockToast`); (b) same for `userId: undefined`; (c) `handleBulkAnalyze` with `userId: null` surfaces the "Not signed in" destructive toast and skips batch-fetch / invoke / sleep entirely. Existing 7 tests continue to pass with their existing `userId: "user-1"` from PR #135. |

### What stays from PR #135 — unchanged

- `useAbstract`, `fetchAbstract`, `fetchAbstractsBatch` signatures and `.eq("user_id", userId)` predicates: **unchanged**. The S2 third-wave hardening is fully preserved.
- `useAbstract`'s `enabled: !!paperId && !!userId` predicate: **unchanged** — it was already nullable-safe.
- `queryKeys.papers.abstract(paperId)` cache key: **unchanged** — the hotfix does not touch cache keys.
- `PaperList`'s `userId: string | null | undefined` prop type: **unchanged** (was already widened in PR #135).
- `EditPaperDialog`'s existing `userId?: string | null` prop: **unchanged**.

### What's NOT in this hotfix

- **No revert of PR #135.** The defense-in-depth `.eq("user_id", userId)` predicate on the abstract read path remains.
- No migration, no RPC, no RLS, no Edge Function, no generated Supabase types touched.
- No commercial / billing / mobile / store-readiness doc updates.
- No cache-key change (intentionally tracked separately per the S2 inventory note).
- No broad auth refactor — the hotfix is local to `DashboardContent` and the one hook PR #135 touched.
- No new dashboard render/auth test harness — the repo has none for this surface, and standing one up is well beyond an urgent hotfix's scope. Coverage is provided by the 3 new focused hook tests plus the post-merge production smoke.

### Files changed

- `src/pages/Dashboard.tsx`
- `src/hooks/usePaperAnalysisActions.ts`
- `src/hooks/__tests__/usePaperAnalysisActions.test.ts`
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry above PR #135's third-wave entry.
- `docs/decisions-and-triggers.md` — small note in the S2 inventory clarifying that threaded `userId` at auth-boundary call sites must remain nullable-safe.

### Test counts

Vitest: **277/277 → 280/280** (+3 new tests in the null/undefined-userId describe block). Playwright unchanged at **71/71** and not re-run from this branch — no Playwright fixture covers the sign-out / sign-in transition window, and the hotfix's behavior is fully captured by the new hook tests.

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run src/hooks/__tests__/usePaperAnalysisActions.test.ts` — 10/10 (was 7/7).
- `npx vitest run` — 280/280 (was 277/277).
- `npx eslint` on the three touched source / test files plus the four PR-#135-touched files for safety — 0 errors, 1 pre-existing warning (`PaperList.tsx:302` `react-hooks/exhaustive-deps` on the `visiblePapers` `useMemo`; unrelated to this hotfix, present on `main`).
- **Playwright not run.** No fixture covers the auth-transition crash window; running the existing 71-test suite would not exercise the hotfix and would burn ~3 minutes for no signal.
- **No Supabase migration validation.** This hotfix adds no migration; `supabase db push --dry-run` is unnecessary.

### Behavior on legitimate users

**Identical to PR #135** for any render where `user` is non-null (i.e. the normal authenticated case). The new guards only fire during the narrow auth-transition window where `useAuth()` momentarily yields `user === null` — and in that window the page previously crashed; now it stays mounted, the analyze button is a no-op until the next render lands `user`, and a bulk-analyze click surfaces a "Not signed in" toast that goes away on the next click. No legitimate analyze / abstract-fetch / paper-list flow is altered.

### Risk

**Very low.** The hotfix only adds early-return / falsy-guard branches; the happy path is bit-identical to PR #135. The only behavior change visible to a legitimate user is the bulk-analyze "Not signed in" toast in the auth-transition window — explicitly the right user-facing outcome for that state. TypeScript catches all call sites at compile time. The 3 new tests are exhaustive over the null/undefined branches.

## Client-side explicit `user_id` scoping — bulk paper delete

**Date:** May 2026 (small post-checkpoint S2 follow-up to PRs #133 / #134 / #135 / #136).
**What:** Adds an explicit `.eq("user_id", userId)` predicate to the single bulk-delete SQL chain in `src/hooks/papers/useBulkMutations.ts` — the only S2 client-side gap surfaced by the post-PR-#136 checkpoint audit. Pure defense-in-depth on top of the existing RLS policy on `papers`. **No schema, no RPC, no migration, no Edge Function, no commercial-doc, no generated-types changes.** Direct application of the S2 decision (see [decisions-and-triggers.md](decisions-and-triggers.md)) introduced by PR #133.

**Why:** PR #133 hardened single-row `deletePaper` in `usePaperMutations.ts` but did not touch the bulk variant in `useBulkMutations.ts`. The checkpoint audit after PR #136 (see `docs/start-here.md`) identified `useBulkMutations.bulkDeletePapers` as the last S2 client-side site without an explicit user-scoping predicate. With this change the S2 client-side hardening is fully closed for read and write paths against `user_id`-bearing tables.

### Site hardened

| File | Function | Change |
|---|---|---|
| `src/hooks/papers/useBulkMutations.ts` | `bulkDeletePapers` | `supabase.from("papers").delete().in("id", paperIds)` → `supabase.from("papers").delete().in("id", paperIds).eq("user_id", userId)`. The pre-existing `if (!userId \|\| paperIds.length === 0) return;` guard at the top of the callback (already present from prior code) makes `userId` provably non-null at the DELETE site — no new guard needed. `userId` is already in the `useCallback` deps array. |

No other sites were touched. The `useDeduplication`, junction-table RPC, settings, project / tag / filter-preset / attachment, and abstract-fetch paths are unchanged.

### What's NOT in this PR

- No change to `usePaperMutations.deletePaper` (single-row delete; already hardened by PR #133).
- No change to junction-table operations (RPC-driven, `auth.uid()`-enforced per S1).
- No change to bulk-import / file-import / RPC paths.
- No migration, no RPC, no RLS, no Edge Function, no generated Supabase types.
- No commercial / billing / mobile / store-readiness docs.
- No cache-key change (`queryKeys.papers.abstract` correctness remains intentionally deferred per the S2 inventory).

### Files changed

- `src/hooks/papers/useBulkMutations.ts` — 1 site hardened (one SQL chain extended by one `.eq` call, plus a 6-line in-source comment explaining the S2 rationale and the existing `!userId` guard).
- `src/hooks/papers/__tests__/useBulkMutations-assignment.test.ts` — hoisted mock chain extended so `from("papers").delete().in(...)` returns an inspectable `{ eq: mockDeleteInEq }`; `from("paper_attachments").select(...).in(...)` is also routed (the attachments pre-delete read returns `{ data: [], error: null }` so the storage-cleanup branch is skipped); **1 new test** in a new describe block asserts `mockDeleteIn` is called with `("id", paperIds)` exactly once and `mockDeleteInEq` is called with `("user_id", userId)` exactly once, plus a non-destructive success toast. The existing 8 tests (assignment-failure-visibility for `bulkImportPapers` and `bulkImportFromParsedData`) continue to pass with no assertion changes.
- `docs/decisions-and-triggers.md` — S2 inventory extended to add `useBulkMutations.bulkDeletePapers` to the compliant list, including a note that the existing `!userId` guard makes the new predicate safe.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry above the PR #136 hotfix entry noting this closes the bulk-delete S2 parity gap.

### Test counts

Vitest: **280/280 → 281/281** (+1 new test). Playwright unchanged at **71/71** and not re-run from this branch — the bulk-delete path is exercised by the existing UI flow and the new predicate is purely additive (it's redundant with RLS today).

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run src/hooks/papers/__tests__/useBulkMutations-assignment.test.ts` — 9/9 (was 8/8).
- `npx vitest run` — 281/281 (was 280/280).
- `npx eslint` on the two touched files — 0 errors, 2 pre-existing warnings (`react-hooks/exhaustive-deps` on `useBulkMutations.ts:217 / 366`, both on `bulkImportPapers` / `bulkImportFromParsedData` callbacks — present on `main`, unrelated to this PR).
- **Playwright not run.** No focused bulk-delete spec exists and the new predicate is purely additive at the SQL layer.
- **No Supabase migration validation.** This PR adds no migration.

### Behavior on legitimate users

**No change.** Every legitimate `bulkDeletePapers` call already passes a row set whose `user_id` equals the caller's `auth.uid()` (RLS enforces this server-side; the client always sources `userId` from `useAuth().user.id`). The new `.eq("user_id", userId)` predicate is therefore redundant with RLS and returns the same row set DELETE would have removed anyway. Toast text, optimistic updates, cache rollback, storage cleanup, and selection clearing: all bit-identical.

### Risk

**Very low.** Same risk profile as PR #133's first wave. The only new failure mode is silent zero-rows-affected if the client somehow passes a wrong `userId` (e.g., stale closure after sign-out / sign-in race) — RLS would already produce the same outcome; the new predicate just makes the failure faster at the PostgREST layer.

### Non-goals

- No frontend behavior changes for legitimate users.
- No RLS, RPC, schema, migration, Edge Function, or generated-types changes.
- No commercial / billing / mobile / store-readiness changes.
- No README change (Vitest count +1 is not a high-level shipping-status change; matches the precedent set by PRs #133 / #134 / #135).
- No new tests added beyond the 1-test regression check (single-line chain change; the new test is the focused regression for the change being made).
- No abstract / cache-key refactor (cache-key user-scoping remains deferred per S2 inventory).

## Client env fail-fast validation + local-dev env docs

**Date:** May 2026 (post-checkpoint hardening; first PR in the production-readiness phase that follows the S1/S2 ownership-hardening sequence PRs #130–#137).
**What:** Adds a tiny client-side env validator (`src/lib/clientEnv.ts`) used by `src/integrations/supabase/client.ts` to fail fast with an actionable, project-specific error when either of the two required Vite-client env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) is missing or empty. Updates `README.md` with a new "Environment setup" subsection in Local development. Updates `.env.test.example` with an optional `BASE_URL` documentation comment. **No schema, no RPC, no migration, no Edge Function, no commercial-doc, no generated-types changes.** No new dependencies.

**Why:** The post-PR-#137 production-hardening env audit (see `docs/start-here.md`) identified the biggest deployment risk as the opaque failure mode of the Supabase client when env vars are missing. A fresh contributor running `npm run dev` after `npm install` previously got `Error: supabaseUrl is required.` from `@supabase/supabase-js` at module load — no hint about `.env.example` → `.env.local`. On Vercel, a misconfigured project env would surface the same opaque error in the deployed bundle. The new helper replaces that with `Missing required environment variable: VITE_SUPABASE_URL. Copy .env.example to .env.local and set VITE_SUPABASE_URL. See README.md → Local development.` The README addition documents the previously-undocumented `.env.local` setup step. The stale "276 tests" line in the README is normalized to the actual post-PR count.

### Sites changed

| File | Change |
|---|---|
| `src/lib/clientEnv.ts` *(new)* | Two exports. `requireClientEnvValue(name, value)` is the pure value-checker (throws actionable error on `undefined` / non-string / empty / whitespace-only); exported solely so the test file can exercise it without touching `import.meta.env`. `requireClientEnv(name)` is the production entry point — reads `import.meta.env[name]` once and routes through `requireClientEnvValue`. JSDoc explains the scope (client only; not used by Edge Functions which read `Deno.env.get` and have their own pattern). |
| `src/integrations/supabase/client.ts` | `const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;` (and `VITE_SUPABASE_PUBLISHABLE_KEY`) → `const SUPABASE_URL = requireClientEnv('VITE_SUPABASE_URL');`. New `import { requireClientEnv } from '@/lib/clientEnv';`. Auto-generated file banner preserved; `createClient` options preserved; export shape preserved. No env variable renamed; no support for `VITE_SUPABASE_ANON_KEY` / `VITE_SUPABASE_PROJECT_ID` added (those legacy vars remain unused). |
| `src/lib/__tests__/clientEnv.test.ts` *(new)* | 4 focused tests on `requireClientEnvValue`: (1) returns the value when a non-empty string is provided; (2) throws actionable error when value is `undefined`, with full message-contract assertion covering all four required pieces (variable name, `.env.example`, `.env.local`, `Local development`); (3) throws on empty string; (4) throws on whitespace-only string. |
| `README.md` | New "Environment setup" subsection inside "Local development" (placed between `npm install` and `npm run dev`): `cp .env.example .env.local` step, the two required `VITE_*` variables and how to find their values, `.env.local`-not-committed reminder, the new fail-fast behavior, and a guardrail note that `VITE_*` is for public anon-key style values only. Stale test count updated from `276` to `285`. |
| `.env.test.example` | New trailing 3-line comment documenting the optional `BASE_URL` env var that `playwright.config.ts:44` reads (defaults to `http://localhost:8080`). |

### What's NOT in this PR

- **No Edge Function env validation.** The `Deno.env.get("SUPABASE_URL") ?? ""` / `?? ""` fallback in `supabase/functions/analyze-paper/index.ts` and `supabase/functions/fetch-paper-metadata/index.ts` is left as-is. These are auto-injected by the Supabase Edge runtime, so the fallback is theoretical-only; tightening it is tracked as a separate small PR (would require a deploy ceremony, so kept out of this client-only PR per the audit's PR-phasing recommendation).
- **No `GEMINI_API_KEY` docs change.** The existing in-source throw in `analyze-paper/index.ts` is already actionable; a README/docs mention is deferred to the Edge env PR.
- **No deployment checklist doc.** The audit recommended this as a longer-term `docs/deployment.md` consolidating Vercel + Supabase secrets + Edge Function deploy + post-deploy smoke. Out of scope here.
- **No new dependencies.** No `zod`-based env schema; no `env-var`-style library. The helper is ~15 lines of pure TypeScript.
- **No `.env.local` / `.env.test` modification.** Local secrets were never read or written by this PR.
- **No `decisions-and-triggers.md` update.** No new architecture decision was introduced — this PR implements an audit recommendation that fits within existing patterns (defense-in-depth + actionable fail-fast); no durable design rule needed.
- **No Vercel project settings change.** Deployment env configuration in Vercel is out of scope for code PRs.
- **No `vite.config.ts` change** (no `envPrefix` override, no new plugin).
- **No commercial / billing / mobile / store-readiness doc changes.**

### Files changed

- `src/lib/clientEnv.ts` *(new, 42 lines incl. JSDoc)*.
- `src/lib/__tests__/clientEnv.test.ts` *(new, 50 lines)*.
- `src/integrations/supabase/client.ts` — 3-line change (import + two `requireClientEnv` substitutions) + 4-line comment.
- `README.md` — new "Environment setup" subsection; test count `276` → `285`.
- `.env.test.example` — 3-line trailing comment documenting optional `BASE_URL`.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry above the PR #137 bulk-delete entry.

### Test counts

Vitest: **281/281 → 285/285** (+4 new tests in the new `clientEnv.test.ts` file). Playwright unchanged at **71/71** and not re-run from this branch — the change is build-time/module-load behavior, not runtime UI; Playwright sessions all start with valid env vars and hit the success path, which is bit-identical to pre-PR behavior.

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run src/lib/__tests__/clientEnv.test.ts` — 4/4.
- `npx vitest run` — 285/285 (was 281/281).
- `npx eslint` on the three touched source / test files (`clientEnv.ts`, `clientEnv.test.ts`, `client.ts`) — 0 errors, 0 warnings.
- **Playwright not run.** No fixture exercises a missing-env-var path; the change is invisible to a configured environment.
- **No Supabase migration validation.** This PR adds no migration.
- **No Edge Function deploy.** This PR does not touch `supabase/functions/`.

### Behavior on legitimate users

**Identical.** With both env vars correctly set (as is the case for every developer, CI runner, Playwright session, and production Vercel build today), `requireClientEnv` returns the value and the Supabase client is constructed exactly as before. The only observable change is the **failure-mode** error message — and only when one of the vars is missing or empty, which currently never happens in any working deploy.

### Risk

**Very low.** The helper is one if-statement and one throw. The Supabase client change is mechanical and exercised by every existing unit and E2E test (they all import the module). The README addition is documentation only. The `.env.test.example` addition is a commented-out optional override (no semantic change to required values). No new dependencies, no schema changes, no migration, no deploy ceremony.

### Non-goals

- No README change beyond Environment setup and the stale test count normalization.
- No `decisions-and-triggers.md` change.
- No commercial / billing / mobile / store-readiness changes.
- No Edge Function changes, no `Deno.env.get` changes, no Edge Function deploy.
- No real env values printed, logged, or committed.
- No dependencies added.
- No support for legacy unused vars (`VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PROJECT_ID`).
- No URL-format validation (deliberately out of scope — would expand the helper and require a richer test surface; the audit explicitly recommended avoiding this in PR 1).

## Edge Function env fail-fast validation + Gemini secret docs

**Date:** May 2026 (second PR in the production-readiness phase that follows the S1/S2 ownership-hardening sequence PRs #130–#137; direct follow-up to PR #138).
**What:** Adds a Deno-side env validator (`supabase/functions/_shared/env.ts`) used by both Edge Functions to fail fast with an actionable, project-specific error when any required Edge env var (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) is missing or empty. Removes the `Deno.env.get(...) ?? ""` empty-string fallbacks at all four call sites (two per function). Updates README's "Supabase Edge Functions" section to document `GEMINI_API_KEY` setup via `supabase secrets set` and to list the two-function deploy commands explicitly. **No schema, no RPC, no migration, no RLS, no generated-types changes. No commercial-doc changes. No new dependencies.**

**Why:** The post-PR-#137 production-hardening env audit (see `docs/start-here.md`) identified the `Deno.env.get(...) ?? ""` pattern as a minor / theoretical fail-fast gap — the Supabase Edge runtime auto-injects both vars in production, so the fallback path is in practice unreachable, but a runtime-broken or unusually-configured environment would have produced an opaque downstream `auth.getUser()` failure instead of a clear "missing env var X" error. The audit also noted `GEMINI_API_KEY` was not documented in any repo doc: maintainers had to read the Edge Function source to know it was required. Both gaps are now closed.

### Sites changed

| File | Change |
|---|---|
| `supabase/functions/_shared/env.ts` *(new, sibling of the client-side `src/lib/clientEnv.ts` introduced in PR #138)* | `requireEdgeEnv(name): string` — reads `Deno.env.get(name)`, throws on `undefined` / non-string / empty / whitespace-only with the message `Missing required Edge Function environment variable: ${name}. Set it in Supabase secrets or confirm it is auto-injected by the Supabase Edge runtime.` JSDoc explains the inventory (which vars each function needs) and the deliberate decision to NOT route `GEMINI_API_KEY` through the helper — its existing bespoke message (`GEMINI_API_KEY not configured in Supabase secrets`) is sharper for that single-cause case than the helper's dual-cause phrasing. |
| `supabase/functions/analyze-paper/index.ts` | New `import { requireEdgeEnv } from "../_shared/env.ts";`. Two `Deno.env.get(...) ?? ""` reads (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) → `requireEdgeEnv(...)`. `GEMINI_API_KEY` validation block left untouched. Auth header handling, `createClient` options, CORS behavior, Gemini analysis behavior, error response shapes, and existing logging — all preserved. |
| `supabase/functions/fetch-paper-metadata/index.ts` | Same shape: new import + two reads converted. PubMed API key behavior (per-user, read from `profiles.pubmed_api_key`), metadata fetch behavior, CORS, error responses — all preserved. |
| `README.md` | "Supabase Edge Functions" section: deploy commands expanded from a single placeholder to two concrete `supabase functions deploy <name> --project-ref <project-ref>` lines (one per function); new "Required Edge Function secrets" table listing the three vars with their sources (auto-injected vs. manually-set); a single `supabase secrets set GEMINI_API_KEY=<your-gemini-api-key> --project-ref <project-ref>` example with placeholder only (no real key); explicit note that the functions now fail fast on missing Edge env vars; explicit note that `SUPABASE_SERVICE_ROLE_KEY` is NOT needed; preserves the existing `verify_jwt = false` explanation. |

### Deployment requirement after merge

Edge Function code changed — a merge does **not** push the new helper / validation to the live functions. After this PR lands, deploy both affected functions:

```sh
supabase functions deploy analyze-paper --project-ref <project-ref>
supabase functions deploy fetch-paper-metadata --project-ref <project-ref>
```

`supabase db push` is **not** needed — no migration was added. The `GEMINI_API_KEY` secret must already exist in Supabase project secrets for `analyze-paper` to operate (it was required before this PR too; this PR only documents it).

### What's NOT in this PR

- **No client env changes from PR #138.** `src/lib/clientEnv.ts` and `src/integrations/supabase/client.ts` are untouched.
- **No deployment checklist doc.** A consolidated `docs/deployment.md` (Vercel env + Supabase secrets + Edge Function deploy + post-deploy smoke) remains deferred per the audit's longer-term recommendation. This PR adds the minimum necessary deploy doc in README only.
- **No `GEMINI_API_KEY` helper conversion.** The existing in-source `throw new Error("GEMINI_API_KEY not configured in Supabase secrets")` is deliberately preserved — its single-cause wording is sharper than the generic helper's dual-cause phrasing.
- **No new dependencies.** Pure Deno + TS.
- **No migration / RPC / RLS / schema / generated-types changes.**
- **No service-role / admin / JWT-secret introduction.**
- **No commercial / billing / mobile / store-readiness doc changes.**
- **No deploy command run from this PR.** The deploy ceremony is the operator's responsibility post-merge.
- **No real secret values printed, logged, or committed.** README uses `<placeholder>` syntax only.

### Files changed

- `supabase/functions/_shared/env.ts` *(new)*.
- `supabase/functions/analyze-paper/index.ts` — 1 new import line + 2-line read substitution + 5-line comment.
- `supabase/functions/fetch-paper-metadata/index.ts` — 1 new import line + 2-line read substitution + 4-line comment.
- `README.md` — "Supabase Edge Functions" section expansion.
- `docs/migration-history.md` — this entry.
- `docs/start-here.md` — short handoff entry above the PR #138 entry.

### Tests / verification

- `npx tsc --noEmit` — clean. **Note:** `tsconfig.app.json` only `include`s `src`, and `tsconfig.node.json` only `include`s `vite.config.ts`. Edge Functions under `supabase/functions/` are **NOT** covered by `npx tsc --noEmit` because they target the Deno runtime with HTTPS imports (`https://esm.sh/...`) and a `Deno.env` global, neither of which the project's TS config supports. Static checking for Edge Function code is normally the Supabase CLI's Deno linter — Deno was not installed in this environment (`which deno` → not found), so the formal Deno check is **deferred to the post-merge deploy step**, where `supabase functions deploy <name>` runs the Deno bundler and surfaces any compile error before publishing. Manual review confirmed: import path (`../_shared/env.ts`) is correct relative to each Edge Function index, the `Deno.env.get` call site signature is unchanged, and the helper is invoked with string-literal args.
- `npx vitest run` — 285/285 (unchanged from PR #138; the Edge Function code is not exercised by Vitest because Vitest runs in Node/jsdom, not Deno).
- `npx eslint` on the three touched Edge Function files — exit 0, no errors. (ESLint covers `**/*.{ts,tsx}` per `eslint.config.js`; the `Deno` global is not declared as a known global so ESLint may silently treat it as undefined — same behavior as on `main` for the pre-existing `Deno.env.get` calls.)
- **No Playwright run.** Edge Function code is not exercised by the local Playwright suite — `analyze-paper` invocations require a deployed live function with `GEMINI_API_KEY` set, which the test environment doesn't currently exercise.
- **No Supabase migration validation.** This PR adds no migration.
- **No `supabase functions deploy` from this PR.** Deferred to the operator.

### Behavior on legitimate runtime

**Identical.** With both Edge env vars correctly auto-injected (as is the case for every working Supabase Edge runtime today), `requireEdgeEnv` returns the value and `createClient` is constructed exactly as before. The only observable change is the **failure-mode** error message — and only when one of the vars is missing or empty, which currently never happens in any working deploy. The runtime path inside the request handler (auth check → caller-token client → in-function `getUser()` → business logic) is bit-identical.

### Risk

**Very low.** The helper is one if-statement and one throw. The two call-site swaps are mechanical. README documentation is additive. The only new failure mode is "throw with actionable message instead of empty-string-into-broken-client downstream failure" — strictly better diagnostics, no new way for the function to fail in steady state. No new dependencies; no new deploy artifacts beyond the existing two functions.

### Non-goals

- No client env helper changes from PR #138.
- No conversion of `GEMINI_API_KEY` validation to the helper (preserves the sharper bespoke message).
- No README change beyond the "Supabase Edge Functions" section expansion.
- No `decisions-and-triggers.md` update (no new architecture decision — same defense-in-depth pattern as PR #138).
- No `architecture-read-path.md` update.
- No commercial / billing / mobile / store-readiness changes.
- No deployment checklist doc.

## Deployment checklist / release runbook (docs-only)

**Date:** May 2026 (closing entry of the production-hardening sequence PRs #130–#139; docs-only consolidation, no code).
**What:** New file [`docs/deployment.md`](deployment.md). Operator-facing checklist consolidating the deployment steps that previously lived across the README ("Local development", "Supabase Edge Functions", "Testing"), `start-here.md` (deploy callouts inline with PR entries), and individual `migration-history.md` entries (PR #131 / #132 reconciliation pattern, PRs #120 / #121 Edge Function deploy reminders, PR #138 / #139 env-validation behavior). Adds two pointer links from `README.md` (one in the docs table, one immediately after the Edge Functions deploy commands). Adds a handoff entry in `start-here.md` above the PR #139 entry.

**Why:** PR #139 closed the env-validation work; the post-merge audit recommendation was to follow up with a central deployment runbook so future contributors / operators don't have to reconstruct the deploy sequence from PR history. With ten production-hardening PRs landed in two weeks and a non-trivial mix of client / migration / Edge Function deploy ceremonies, the lack of a single source of truth was the biggest remaining operational risk.

### What's in `docs/deployment.md`

- §1 Purpose — operator-runbook scoping.
- §2 Deployment types table — PR scope → required deploy action mapping.
- §3 Required environment variables — split into client / Vercel, Edge Function secrets (manually set), and auto-injected by the Edge runtime.
- §4 Pre-merge checklist — CI green, scope match, docs updated, migration-specific and Edge-specific extras.
- §5 Pre-deploy local checks — the standard four commands (`tsc`, `vitest`, `eslint`, `supabase migration list --linked`) with notes on tsc/Edge-Function coverage.
- §6 Supabase migration deployment — standard six-step sequence plus a warnings subsection codifying the PR #131 / #132 lessons (don't blindly use `--include-all`; don't repair without audit; current ledger is aligned through `20260518010000`).
- §7 Edge Function deployment — per-function commands; rule that touching `_shared/*` requires redeploying every consumer.
- §8 Frontend deployment / Vercel — `vercel.json` is SPA-rewrite only; env vars live in Vercel project settings; explicit "operator-decides" callouts for branch protection / preview / rollback that this repo doesn't codify.
- §9 Post-deploy smoke checklist — by area: general / search / metadata import (PMID `41912805`) / AI analysis / paper ops / projects-tags / attachments.
- §10 Troubleshooting — six common failure modes with symptoms + fixes, all keyed to specific PRs (#136 null-user crash, #138 client env, #139 Edge env, `GEMINI_API_KEY` rotation, #131/#132 migration drift, blank-screen Vercel).
- §11 What not to do — guard-rails: no service-role in client; no committed secrets; no `db push` for docs-only; no `--include-all` outside reconciliation; no assumption Vercel deploys Edge Functions; correct deploy ordering (migration → Edge Function → frontend).
- §12 Quick links to the other operator-relevant docs.

### Sites changed

| File | Change |
|---|---|
| `docs/deployment.md` *(new)* | The runbook. ~360 lines. Markdown only; no code blocks executed; no real secret values; all commands use placeholder syntax (`<project-ref>`, `<your-gemini-api-key>`). |
| `README.md` | Two pointer links added: one row in the Documentation table; one sentence after the Edge Function smoke-case line. No other README change. |
| `docs/start-here.md` | One handoff entry placed above the PR #139 entry, summarizing the new doc's contents and explicitly noting "no runtime behavior changed". |
| `docs/migration-history.md` | This entry. |

### Files NOT touched

- No source code changed (zero `src/`, `supabase/functions/`, `e2e/`, or `tests/` files in the diff).
- No migration added — `ls supabase/migrations/` unchanged.
- No Edge Function changed.
- No env file changed — `.env.example` and `.env.test.example` are unchanged.
- `docs/decisions-and-triggers.md` — not updated (no new architecture decision; this is operational documentation, not a durable policy rule).
- `docs/architecture-read-path.md` — not updated (no read-path change).
- `docs/commercial-architecture.md`, `docs/quotas-and-pricing.md`, `docs/store-launch-checklist.md` — not updated. The runbook deliberately points operators at the existing commercial planning docs via the Quick Links section but does not modify them; commercial scope remains separate.
- `package.json`, `vite.config.ts`, `vercel.json`, `supabase/config.toml`, generated Supabase types — all unchanged.

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 285/285 (unchanged; docs-only PR cannot affect tests).
- Markdown lint — not configured in this repo (`package.json` has no `lint:md` script; no `.markdownlint*` file). Visual review of the new file performed; relative links validated by inspection (`../README.md` resolves; `start-here.md`, `migration-history.md`, `decisions-and-triggers.md`, `documentation-policy.md`, `../src/lib/clientEnv.ts`, `../supabase/functions/_shared/env.ts`, `../vercel.json` all referenced and exist in the tree).
- No Supabase migration validation needed (no migration added).
- No Edge Function deploy needed (no Edge Function code changed).
- No `supabase db push` run.

### Non-goals

- No runtime / behavior change for legitimate users.
- No new architecture decision (no `decisions-and-triggers.md` entry).
- No automation added (Vercel auto-deploy, CI status checks, etc. remain owner-configured in the hosting / CI dashboards, not in this repo).
- No commercial / billing / mobile / store-readiness scope.
- No README rewrite — only the two pointer additions described above.
- No reformatting / re-flow of existing doc content (existing entries in `start-here.md` and `migration-history.md` are left bit-identical above and below the new entries).

## Commercial strategy pivot — web-first PLG + Stripe-first (docs-only)

**Date:** 2026-05-21 (post-PR #140 Pre-Commercial Readiness Audit follow-up).
**What:** Docs-only PR that records the owner-approved commercial pivot from a B2C-only / single-user / Core+AI / 7-day-trial framing to a **web-first Product-Led Growth (PLG)** model with **Stripe-first** web billing, a **Free forever** entry tier, **Pro / Researcher** as the primary self-serve paid SKU at a $15 / month MVP baseline, and **Labs / Teams** as a future B2B "Coming Soon / Contact Sales" tier. **No application code, schema, RPC, RLS, Edge Function, migration, env file, dependency, or deploy. No legal text shipped as final.**

**Why:** The post-PR-#140 Pre-Commercial Readiness Audit established that the engineering foundation is strong but the commercial-product layer is unbuilt, and recommended a small docs-only pivot PR before any schema or billing implementation begins. The owner approved the pivot's strategic direction; this PR captures it as durable documentation so future implementation PRs use the correct commercial direction.

### Sites changed

| File | Change |
|---|---|
| `docs/commercial-architecture.md` | Substantial rewrite. New "MVP product model" (web-first / Stripe-first / Freemium PLG / Free / Pro / Labs-Teams roadmap / English-only). New "Commercial tiers (MVP baselines)" section with three-tier table. New "Launch blockers" section (10 items required before paid beta). New "Recommended future implementation order" (10-step sequence). "Architecture principles" (§2.1–§2.4), "Proposed tables" (§4 — `user_entitlements` / `subscriptions` / `usage_counters` / `subscription_events` / new `usage_credits` placeholder), and "Why commercial state is not added to profiles" (§9) preserved with light adaptations. New "Legal pages location" (§11) records the external-marketing-site decision. |
| `docs/quotas-and-pricing.md` | Replaced trial / Core / AI framing with the Free / Pro / Labs-Teams tier table and explicit "MVP baseline vs final pricing" + "Instrumentation required" sections. Added "Add-on credit packs (future, not MVP)" section. Updated "Inputs that must drive the final numbers" and "Open questions" to match the pivot. |
| `docs/store-launch-checklist.md` | Banner clarifies this is now the **mobile-phase checklist** post-web-launch. Section 1 product-readiness bullets updated to Free / Pro tier language. App Store Connect §6 SKU bullet updated to "Pro monthly / annual, no Trial, no Labs/Teams". Play Console §7 SKU bullet matched. New §8a "Attachments / PDF storage readiness (shared with web launch)" lists the bucket-tightening + quota-trigger items as shared with the web blockers. |
| `docs/decisions-and-triggers.md` | New dated section "Commercial strategy pivot (2026-05-21)" with **C7–C16**. C1 clarified inline (still accurate for shippable MVP; Labs/Teams is roadmap only). C2 marked **superseded by C8**. C3 marked **refined by C8 / C10**. C4 / C5 / C6 unchanged (still valid principles). |
| `docs/owner-decisions.md` *(new)* | Compact ledger: §1 resolved decisions C7–C16 with implementation unlocks; §2 still-pending / needs-validation items grouped by gating phase (before Stripe, before paid pilot, before Labs/Teams becomes sellable, non-gating); §3 next-implementation-PR table matching `commercial-architecture.md §7`. |
| `docs/start-here.md` | New handoff entry above the PR #140 entry summarizing the pivot. |
| `docs/migration-history.md` | This entry. |

### Decisions recorded (in `decisions-and-triggers.md`)

| ID | Decision (one-liner) |
|---|---|
| **C7** | Web-first launch; Apple App Store / Google Play deferred. |
| **C8** | Stripe-first for web billing. Stripe implementation blocked until entitlement schema + AI quota enforcement exist. |
| **C9** | Freemium PLG replaces 7-day time-based trial. No `trialing` state in MVP. |
| **C10** | No paid AI-free "Core" tier in MVP. Two-tier MVP: Free → Pro. |
| **C11** | Free + Pro MVP baselines. Numeric values are MVP baselines with mandatory instrumentation — not permanent. |
| **C12** | Labs / Teams is "Coming Soon / Contact Sales" only. Not sellable until shared-libraries + seat-management architecture exists. |
| **C13** | Add-on AI credit packs — future feature; architecture must support from day one. |
| **C14** | Attachments in launch scope; privacy hardening + storage-quota enforcement are launch blockers. |
| **C15** | Hebrew / RTL out of scope for MVP. |
| **C16** | Legal pages on external marketing site. Repo links to HTTPS URLs. |

### What's NOT in this PR

- No application code changes — no `src/`, no `e2e/`, no `package.json`.
- No migrations — no `supabase/migrations/`.
- No Edge Function changes — no `supabase/functions/`.
- No Stripe SDK / billing dependency added.
- No entitlement / quota schema (next PR).
- No quota enforcement code.
- No storage bucket policy change.
- No env file changes.
- No final legal text — drafts not yet authored; reference is to a future external marketing site.
- No deploy. No `supabase db push`. No `supabase functions deploy`.

### Test counts

Vitest **285/285** (unchanged — docs-only). Playwright unchanged at the previously documented count; not re-run (docs change cannot affect E2E behavior).

### Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 285/285.
- Markdown lint — **not run.** The repo has no markdown linter configured (`package.json` has no `lint:md` script; no `.markdownlint*` file). Visual review performed.
- No Supabase migration validation (no migration added).
- No Edge Function deploy (no Edge Function changed).
- No `supabase db push`.

### Behavior on legitimate users

**No change.** Docs-only PR. The running app's runtime behavior is bit-identical to `main` immediately before this PR.

### Risk

**Very low.** Documentation accuracy is the only failure mode (e.g., a future contributor reading a stale decision). Mitigated by the inline supersession notes on C1 / C2 / C3 and by `owner-decisions.md` §1 acting as the index of the latest position.

### Non-goals

- No implementation. The implementation phases (entitlement schema → AI quota → attachments privacy + quota → Stripe → UI paywall → privacy/account-deletion/AI disclosure → closed beta → paid pilot → open beta) are documented in `commercial-architecture.md §7` and `owner-decisions.md §3` but not executed here.
- No legal text drafted as final.
- No commitment of any specific final price beyond the documented MVP baselines.
- No commitment to a marketing site provider, monitoring provider, support channel, or staging timing — all listed as pending in `owner-decisions.md §2.1`.

## Commercial foundation — entitlement and usage schema

**Date:** 2026-05-21 (first implementation PR after the PR #141 commercial strategy pivot).
**What:** New migration `20260521010000_add_entitlement_usage_schema.sql`. Creates five tables — `user_entitlements`, `subscriptions`, `usage_counters`, `subscription_events`, `usage_credits` — that constitute the internal commercial read model and the foundation for the future AI quota enforcement RPCs and Stripe webhook ingestion. Extends the canonical `public.handle_new_user()` trigger to also seed the default Free entitlement and the lifetime AI counter on every new signup. Backfills existing `auth.users` rows. **No application code, no Edge Function, no Stripe SDK, no UI changes, no generated-types update, no env file changes.** Migration is prepared in the repo but **not deployed** — the user runs `supabase db push` after merge per the standard sequence in `docs/deployment.md`.

**Why:** PR #141 (2026-05-21) approved the web-first PLG strategy and explicitly named "entitlement + usage schema" as the next implementation PR (per [commercial-architecture.md §7](commercial-architecture.md) item 2 and [owner-decisions.md §3](owner-decisions.md) item 2). This PR is the single bottleneck unblocking three downstream phases: server-side AI quota enforcement (which reads from these tables), storage-quota enforcement (which reads `user_entitlements.storage_quota_bytes`), and Stripe webhook ingestion (which writes to `subscriptions` and recomputes `user_entitlements`). Stripe implementation is **explicitly blocked** by C8 until this schema exists; the unblock lands with this PR's merge + remote deploy.

### Tables created

| Table | Purpose | Client access | Writes |
|---|---|---|---|
| `user_entitlements` | Hot-path read model: plan, status, paper/storage/AI quotas, premium-taxonomy flag, period bounds. One row per user. | **SELECT-own only** (`auth.uid() = user_id`). | Server-only (future Stripe webhook / admin RPC). |
| `subscriptions` | Provider-normalized billing state. Provider-neutral schema supporting `stripe` (MVP), `apple` / `google` / `revenuecat` / `manual` (future). | **No client policy** — the UI reads `user_entitlements`, not raw subscription rows. | Server-only. |
| `usage_counters` | Per-user, per-feature, per-period (lifetime / monthly) usage counters. `feature='ai_analysis'` for now. Uses `'epoch'::timestamptz` sentinel for lifetime `period_start` so uniqueness works without NULL handling. | **No client policy** — future `consume_ai_quota` RPC reads on the user's behalf via SECURITY DEFINER. | Server-only. |
| `subscription_events` | Append-only audit log of provider webhook / S2S events. Provider + `provider_event_id` uniqueness gives idempotency. | **No client policy** — operator / support reads via service-role only. | Server-only. |
| `usage_credits` | Placeholder for future add-on AI credit packs (C13). Schema shape exists from day one so the future `consume_ai_quota` RPC can fall through to credits after the quota wall. NOT consumed in MVP. | **SELECT-own** (anticipating Settings → Credits view). | Server-only. |

### Important columns and constraints

- `user_entitlements.plan` ∈ `{free, pro, labs_team}` — `labs_team` reserved per C12; not sellable in MVP.
- `user_entitlements.plan_status` ∈ `{active, trialing, past_due, canceled, incomplete, paused}` — `trialing` retained for **provider-state compatibility** (Stripe may emit it if an SKU later attaches an introductory offer), with an inline comment noting MVP doesn't generate trialing rows on the application-write path (C9 — no time-based trial).
- `subscriptions.status` covers the full Stripe-compatible set: `{active, trialing, past_due, canceled, incomplete, incomplete_expired, paused, unpaid}`.
- `subscriptions.provider` and `subscription_events.provider` constrained to `{stripe, apple, google, revenuecat, manual}` (matches `commercial-architecture.md §8`).
- All quota / limit columns are non-negative (`CHECK (quota >= 0)`).
- `usage_credits.quantity_remaining <= quantity_granted` (CHECK) and `quantity_granted > 0`.
- Unique `(provider, provider_subscription_id)` on `subscriptions` and `(provider, provider_event_id)` on `subscription_events` for idempotent webhook ingestion.

### Free-tier seed defaults (column defaults on `user_entitlements`)

| Column | Value |
|---|---|
| `plan` | `free` |
| `plan_status` | `active` |
| `paper_limit` | 1500 |
| `storage_quota_bytes` | 524288000 (500 MB) |
| `ai_lifetime_quota` | 15 |
| `ai_monthly_quota` | 0 |
| `premium_taxonomy_enabled` | `false` |
| `labs_team_enabled` | `false` |

These match the C11 MVP baselines in [quotas-and-pricing.md §2](quotas-and-pricing.md). Numeric values are explicitly **MVP baselines with instrumentation** — not permanent — per C11.

### Indexes

- `user_entitlements`: unique `(user_id)`; `(plan)`; partial `(billing_provider, billing_customer_id)`; partial `(billing_provider, billing_subscription_id)`.
- `subscriptions`: unique partial `(provider, provider_subscription_id)`; `(user_id)`; partial `(provider, provider_customer_id)`; `(status)`.
- `usage_counters`: unique `(user_id, feature, period_type, period_start)`; `(user_id, feature, period_type)`.
- `subscription_events`: unique `(provider, provider_event_id)`; `(user_id)`; `(subscription_id)`; `(event_type)`; `(created_at DESC)`.
- `usage_credits`: `(user_id, feature)`; partial `(expires_at)` WHERE NOT NULL; partial unique `(provider, provider_reference_id)` WHERE both NOT NULL.

### RLS posture

`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on all five tables (canonical posture from `20260412030000_fix_rls_all_tables.sql`). Two SELECT-own policies (`user_entitlements`, `usage_credits`). **No INSERT / UPDATE / DELETE policy on any of the five tables.** All commercial state is server-write-only. Future Stripe webhook ingestion runs as service-role inside an Edge Function and bypasses RLS by design.

### Signup trigger behavior

`public.handle_new_user()` (the canonical signup trigger, last reset by `20260411010000`) is rewritten in this migration to do three idempotent INSERTs per new `auth.users` row:

1. `INSERT INTO public.profiles (user_id, email)` — unchanged from prior migration.
2. `INSERT INTO public.user_entitlements (user_id)` — column defaults supply the Free baseline.
3. `INSERT INTO public.usage_counters (user_id, feature, period_type, period_start) VALUES (NEW.id, 'ai_analysis', 'lifetime', 'epoch'::timestamptz)` — lifetime counter at zero.

Every INSERT has `ON CONFLICT … DO NOTHING` so the trigger is safe to re-run / re-apply against a partially-populated state. `SECURITY DEFINER SET search_path = public` preserved from the prior version. The trigger attachment (`on_auth_user_created`) is dropped and recreated to ensure the new function body takes effect.

### Backfill behavior

Migration end runs two idempotent backfill INSERTs:

- One `user_entitlements` row per existing `auth.users` user (`ON CONFLICT (user_id) DO NOTHING`).
- One lifetime `ai_analysis` `usage_counters` row per existing user (`ON CONFLICT (user_id, feature, period_type, period_start) DO NOTHING`).

Re-running the migration on a partially-populated remote (e.g., the trigger has already created rows for users who signed up between phases) is a safe no-op for existing rows.

### What is intentionally NOT included

- No `consume_ai_quota` / `refund_ai_quota` SECURITY DEFINER RPCs (next PR).
- No change to `analyze-paper` Edge Function. Quota is **not enforced yet** by this PR.
- No `BEFORE INSERT` trigger on `paper_attachments` for storage quota (separate PR).
- No change to the `attachments` Storage bucket SELECT policy (separate PR; C14 launch blocker).
- No Stripe Checkout, no `stripe-webhook` Edge Function, no Stripe dependency.
- No UI / Settings surface, no paywall, no upgrade nudge.
- No generated-types update in `src/integrations/supabase/types.ts` — the new tables are not yet read by any client hook, so the type drift is harmless until a future PR adds a hook against `user_entitlements`. Per the task brief: when uncertain about generated-types convention, avoid them in this PR.
- No env file changes; no `package.json` changes; no new dependency.

### Verification

- `supabase stop --no-backup` — clean.
- `supabase start` (from this worktree) — all 58 migrations replay successfully end-to-end. Container set up clean.
- Schema verification (via `docker exec supabase_db_lioxtgiputfniqbktcsz psql …`):
  - All 5 new tables present in `public`.
  - `pg_class.relrowsecurity = t` AND `relforcerowsecurity = t` on all 5.
  - `pg_policies` shows exactly two `SELECT` policies (`user_entitlements`, `usage_credits`), both `(auth.uid() = user_id)`; zero INSERT/UPDATE/DELETE policies on any of the five tables.
  - Trigger smoke: inserted one row into `auth.users`; `handle_new_user` fired and created a row in `profiles` + `user_entitlements` + `usage_counters` with exactly the documented Free defaults (`plan=free, plan_status=active, paper_limit=1500, storage_quota_bytes=524288000, ai_lifetime_quota=15, ai_monthly_quota=0, premium_taxonomy_enabled=f, labs_team_enabled=f`; counter `feature=ai_analysis, period_type=lifetime, period_start=1970-01-01 00:00:00+00, used=0, reserved=0`). Deleting the `auth.users` row cascaded out the derived rows correctly.
  - Backfill on empty `auth.users` produced zero rows in the derived tables, as expected.
- `npx tsc --noEmit` — clean (no source changes).
- `npx vitest run` — 285/285 (unchanged; no test code touched).
- `supabase migration list --linked` (run from the linked main worktree) — Local = Remote through `20260518010000`; the new `20260521010000` is **not yet on remote**, as intended.
- **`supabase db push` was NOT run.** Remote deployment is the operator's next step per the standard sequence in `docs/deployment.md`.

### Deployment note

Standard sequence per `docs/deployment.md §6.1`:

```sh
supabase migration list --linked       # confirm Local = Remote through 20260518010000
supabase db push --dry-run             # should list ONLY 20260521010000_add_entitlement_usage_schema.sql
supabase db push                       # apply
supabase migration list --linked       # confirm new row aligned
```

Post-deploy spot-check SQL (Supabase Studio):

```sql
SELECT count(*) FROM public.user_entitlements;   -- == count(*) FROM auth.users
SELECT count(*) FROM public.usage_counters
  WHERE feature='ai_analysis' AND period_type='lifetime';   -- == count(*) FROM auth.users
SELECT plan, plan_status, paper_limit, storage_quota_bytes,
       ai_lifetime_quota, ai_monthly_quota, premium_taxonomy_enabled
  FROM public.user_entitlements
  WHERE user_id = '<owner-uid>';                  -- should show the Free defaults
```

No Edge Function deploy needed (no `supabase/functions/` change).

### Risk

**Very low.** Migration adds new tables only — no schema mutation on existing tables. The single existing-object change is `CREATE OR REPLACE FUNCTION public.handle_new_user()`, which extends the prior signup behavior with two additional idempotent INSERTs and an `ON CONFLICT DO NOTHING` on the existing `profiles` INSERT (slightly more defensive than the prior version). Backfill statements are idempotent.

### Non-goals

- No AI quota enforcement.
- No Stripe integration.
- No storage-quota enforcement (separate launch-blocker PR per C14).
- No attachments bucket privacy change (separate launch-blocker PR per C14).
- No UI surface for plan / quota / billing.
- No new architecture decision in `decisions-and-triggers.md` — this PR implements C7–C16 from PR #141 without introducing a new durable rule.
- No README test-count change (Vitest stays at 285/285).

## Commercial foundation — AI quota enforcement

**Date:** 2026-05-21 (second implementation PR after the PR #141 commercial strategy pivot; direct follow-up to PR #142's schema landing).
**What:** New migration `20260521020000_add_ai_quota_rpcs.sql` adding two SECURITY DEFINER RPCs (`consume_ai_quota`, `refund_ai_quota`) plus the integration into `supabase/functions/analyze-paper/index.ts` so AI quota is now enforced server-side **before** Gemini is called. Closes the AI cost-exposure gap that PR #142 left in place. **No Stripe, no UI changes, no client hook changes, no storage-quota trigger, no attachments bucket policy change, no generated-types update, no env file change, no dependency.** Edge Function code changed; deploy required post-merge.

**Why:** PR #142 created the schema but did not enforce quotas. Any authenticated user could call `analyze-paper` repeatedly with no server-side cap on Gemini cost — the 3-second client cooldown is UX-only and trivially bypassable. C8 in `decisions-and-triggers.md` explicitly blocked Stripe integration until server-side AI quota enforcement exists, so this PR is the gating step before Stripe.

### Sites changed

| File | Change |
|---|---|
| `supabase/migrations/20260521020000_add_ai_quota_rpcs.sql` *(new)* | Creates `public.consume_ai_quota(p_user_id UUID)` and `public.refund_ai_quota(p_user_id UUID)`. Both SECURITY DEFINER + `SET search_path = public` + `#variable_conflict use_column` (resolves the OUT-parameter-vs-table-column ambiguity that breaks `ON CONFLICT (..., period_type, ...)` otherwise). Both gated by the S1 ownership pattern from PR #130 (`IF p_user_id IS NULL OR auth.uid() IS NULL OR p_user_id <> auth.uid() THEN RAISE EXCEPTION 'Unauthorized: user mismatch'`). Grant pattern matches PR #130 (`REVOKE … FROM PUBLIC; GRANT EXECUTE … TO authenticated`; the runtime `auth.uid() IS NULL` check blocks any residual anon EXECUTE grant from Supabase's default privileges). |
| `supabase/functions/analyze-paper/index.ts` | Inserts a quota consume between auth+input-parse and the Gemini call; wraps the Gemini-and-parse block in an inner try/catch that issues a best-effort refund on failure. New `safeRefundAiQuota(supabase, userId)` helper at the top of the file (structural `RpcClient` type, no `any`). Auth, CORS, request validation, Gemini prompt / body, JSON-clean / parsing, success response shape, and the outer 500 generic-error catch-all are bit-identical to the pre-quota version. |

### RPC return shapes

`consume_ai_quota` returns `TABLE (allowed boolean, reason text, plan text, period_type text, used integer, quota integer, remaining integer, reset_at timestamptz)`. Reasons used: `'ok'`, `'quota_exceeded'`, `'missing_entitlement'`, `'inactive_entitlement'`. On `allowed=false` no counter increment happens; on `allowed=true` exactly one increment happens.

`refund_ai_quota` returns `TABLE (refunded boolean, period_type text, used integer)`. Best-effort: returns `(false, NULL, 0)` when there's no entitlement or no counter, never raises. Decrement is `GREATEST(used - 1, 0)` so duplicate refunds are not destructive.

### Quota selection rule

The RPCs choose the quota bucket the same way:

- **`ai_monthly_quota > 0`** → monthly bucket. `period_start = date_trunc('month', timezone('UTC', now())) AT TIME ZONE 'UTC'`; `period_end = period_start + INTERVAL '1 month'`.
- **Else if `ai_lifetime_quota > 0`** → lifetime bucket. `period_start = 'epoch'::TIMESTAMPTZ`; `period_end = NULL`.
- **Else (both zero)** → `quota_exceeded`.

This matches the C11 baselines: Free has `ai_lifetime_quota=15, ai_monthly_quota=0` and hits the lifetime branch; Pro will have `ai_monthly_quota=350, ai_lifetime_quota=0` and hit the monthly branch.

### Concurrency / atomicity

The consume function takes a row-level `SELECT … FOR UPDATE` lock on `user_entitlements` to serialize per-user quota consumption against any concurrent webhook-driven entitlement mutation (a Pro recompute landing while the user is analyzing). The increment itself is `UPDATE … WHERE used < quota RETURNING used`, which is race-safe across two concurrent analyzes: even if both sessions read the same `used` value, only one passes the WHERE predicate on the actual UPDATE (Postgres row-level locking around the UPDATE serializes the matched row). Two simultaneous `consume_ai_quota` calls cannot both succeed and double-spend a quota unit.

### Edge Function flow

```
CORS preflight        → unchanged
Auth header check     → unchanged
auth.getUser()        → unchanged (401 on failure)
Parse body            → unchanged (400 on invalid abstract)
consume_ai_quota RPC  → NEW
  • RPC error         → 500 generic (no quota consumed)
  • allowed=false     → 402 with structured { error, message, details: { plan, period_type, used, quota, remaining, reset_at } }
  • allowed=true      → proceed (quota incremented by 1)
GEMINI_API_KEY check  → on missing: refund + throw (outer catch → 500)
Inner try:
  fetchWithRetry      → unchanged
  parse JSON          → unchanged
  return 200 with     → unchanged (tldr, studyType, statisticalMethods)
Inner catch:
  refund_ai_quota     → best-effort, errors swallowed
  rethrow             → outer catch returns 500 generic
```

### Behavior on quota exhaustion

When `consume_ai_quota` returns `allowed=false`, the Edge Function returns HTTP **402 Payment Required** with this body:

```json
{
  "error": "quota_exceeded",
  "message": "AI analysis quota exceeded.",
  "details": {
    "plan": "free",
    "period_type": "lifetime",
    "used": 15,
    "quota": 15,
    "remaining": 0,
    "reset_at": null
  }
}
```

Gemini is **not called**. No cost incurred. The current client treats non-2xx as generic — UI quota-state work lands in a later PR; the structured `details` block is ready for that UI without an Edge Function change.

### What is intentionally NOT included

- ❌ No Stripe Checkout / webhook ingestion (separate PR per C8).
- ❌ No client UI for quota state, paywall, upgrade nudge (separate PR).
- ❌ No `BEFORE INSERT` storage quota trigger on `paper_attachments` (separate launch-blocker PR per C14).
- ❌ No `attachments` bucket SELECT policy change (separate launch-blocker PR per C14).
- ❌ No `usage_credits` consumption (future per C13; not MVP).
- ❌ No `src/integrations/supabase/types.ts` regeneration — the new RPCs are not yet called from client code; the Edge Function uses `supabase.rpc()` which is untyped at the call site.
- ❌ No new dependency, no env file change, no `package.json` change.
- ❌ No deploy commands run from this PR.

### Verification

- **Local replay (`supabase stop --no-backup` + `supabase start`)**: clean across all 60 migrations (57 prior + PR #142 + this PR's RPCs).
- **Function definitions exist**: `pg_proc` shows both `consume_ai_quota` and `refund_ai_quota` with `prosecdef=t` (SECURITY DEFINER) and `proconfig={search_path=public}`.
- **Functional test (8 cases via copied `/tmp/quota_test.sql`)**:
  1. ✅ Trigger creates entitlement (Free defaults) + lifetime counter at `used=0` on new signup.
  2. ✅ Anon (no JWT context) → `Unauthorized: user mismatch` raised.
  3. ✅ Authenticated consume → `(allowed=t, reason=ok, plan=free, period_type=lifetime, used=1, quota=15, remaining=14, reset_at=NULL)`; refund → `used=0`; double-refund → `used=0` (floored at zero, not negative).
  4. ✅ Exhaustion (used=15) → `(allowed=f, reason=quota_exceeded, used=15, quota=15, remaining=0)`; `used` stays 15 (no over-increment).
  5. ✅ Pro monthly path (UPDATE entitlement to `ai_monthly_quota=350, ai_lifetime_quota=0`) → consume creates a new `usage_counters` row with `period_type=monthly`, `period_start = 2026-05-01 UTC`, `period_end = 2026-06-01 UTC`; returns `(allowed=t, reason=ok, plan=pro, period_type=monthly, used=1, quota=350, remaining=349, reset_at=2026-06-01 00:00:00+00)`.
  6. ✅ Auth-mismatch (caller sub ≠ p_user_id, both non-null) → `Unauthorized: user mismatch` raised.
  7. ✅ Missing entitlement (entitlement row deleted, then consume) → `(allowed=f, reason=missing_entitlement)`.
  8. ✅ Cleanup via `DELETE FROM auth.users` → cascades out entitlement + counter rows.
- **`npx tsc --noEmit`**: clean. The Edge Function file is **not** covered by `tsc` (Edge Functions target Deno; tsconfig only includes `src`). Static check for Edge Function code happens at `supabase functions deploy` time via Deno bundling.
- **`npx vitest run`**: 285/285 (unchanged; no test code touched).
- **`npx eslint supabase/functions/analyze-paper/index.ts`**: clean (0 errors, 0 warnings). Initial `// deno-lint-ignore no-explicit-any` workaround was replaced with a proper structural `RpcClient` type.
- **`deno check`**: not run; Deno is not installed in this environment. The `supabase functions deploy` step at remote-deploy time runs the canonical Deno bundler and surfaces any compile error before publishing.
- **`supabase migration list --linked`**: Local = Remote through `20260521010000` (PR #142 deployed); the new `20260521020000` is not yet on remote.
- **`supabase db push`**: not run.
- **`supabase functions deploy`**: not run.

### Deployment instructions (post-merge)

This PR is a **mixed PR** — both a migration and an Edge Function change. Per `docs/deployment.md §2` deployment-types table, the order is migration first, then Edge Function:

```sh
# 1. Migration
supabase migration list --linked       # confirm Local = Remote through 20260521010000
supabase db push --dry-run             # expected: ONLY 20260521020000_add_ai_quota_rpcs.sql
supabase db push                       # apply
supabase migration list --linked       # confirm 20260521020000 row aligned

# 2. Edge Function
supabase functions deploy analyze-paper --project-ref <project-ref>
```

Post-deploy spot-check SQL (Supabase Studio):

```sql
-- Functions exist
SELECT proname FROM pg_proc WHERE proname IN ('consume_ai_quota','refund_ai_quota');

-- Run one AI Analyze in the live app, then:
SELECT used FROM public.usage_counters
WHERE user_id = '<owner-uid>'
  AND feature = 'ai_analysis'
  AND period_type = 'lifetime';   -- should now be 1 (was 0 before the Analyze)
```

Post-deploy smoke (browser):
- Sign in → Dashboard → click Analyze on a paper with an abstract → expected: normal success, `tldr` / `studyType` / `statisticalMethods` populate; `usage_counters.used` increments by 1.
- (Optional, requires DB access) `UPDATE user_entitlements SET ai_lifetime_quota = 1 WHERE user_id = '<owner-uid>'` temporarily, run two Analyzes, expect the second to return 402 `quota_exceeded` with `Gemini NOT called` confirmed in Supabase logs. Restore the quota afterward.

### Behavior on legitimate users

Identical to the pre-quota version **as long as the user is within their quota**. The first 15 analyses on Free (or first 350/month on Pro) succeed exactly as before — same response shape, same UI flow. The behavior change is **only when the quota wall is reached**: instead of unlimited Gemini calls, the Edge Function returns 402 with a structured body and Gemini is not called. The 402 will be invisible to the current UI (which surfaces a generic "AI Analysis failed" toast for any non-2xx) until the next PR adds a quota-aware error handler — that's intentional; this PR establishes the contract, the UI consumes it.

### Risk

**Low.** RPCs use the S1 pattern from PR #130 (extensively tested via the search-RPC sequence). The increment is race-safe via `UPDATE … WHERE used < quota`. Refund is best-effort and floored at zero. The Edge Function happy path is bit-identical pre/post change. Only-new-behavior failure mode: a `consume_ai_quota` RPC outage would return 500 instead of 402, which the UI already handles. A spurious 402 cannot leak any data because the RPC's S1 guard requires `auth.uid() = p_user_id`.

### Non-goals

- No client UI changes (the structured 402 body is unused until a later PR).
- No quota numbers changed; the C11 MVP baselines from PR #141 / PR #142 are unchanged.
- No new architecture decision in `decisions-and-triggers.md` — this PR implements the existing C7–C16 (specifically C8 unblock + C11 enforcement).
- No README test-count change (Vitest stays at 285/285).

## Retro-doc — `20260327100000_private_attachments_bucket.sql` (attachments bucket privacy)

**Date discovered:** 2026-05-21 during PR #144 implementation.
**Status of the migration itself:** already in `supabase/migrations/`, already applied to remote (`supabase migration list --linked` confirms `20260327100000 | 20260327100000`).

**What this retro-doc records:** the migration `20260327100000_private_attachments_bucket.sql` made the `attachments` Supabase Storage bucket private (`public = false`) and replaced the broad `attachments_public_read` SELECT policy (introduced by `20260318020000`) with an owner-scoped `attachments_owner_read` SELECT policy keyed on the existing path prefix (`{userId}/{paperId}/{filename}`, first folder must equal `auth.uid()::text`). That migration was added to the repo and applied to production around 27 March 2026 but never surfaced in `migration-history.md` or `start-here.md` — likely because it was authored through the Supabase / Lovable dashboard workflow before the active documentation-policy from C6.

**Why it matters now:** the post-PR-#140 production-readiness audit and the resulting C14 launch-blocker entry in PR #141 / `owner-decisions.md` §3 both believed the `attachments_public_read` policy was still outstanding. It wasn't. The local schema and remote schema both already had `bucket.public = false` and the owner-scoped SELECT policy in place. The "attachments privacy hardening" half of C14 was closed by `20260327100000`; only the storage-quota-enforcement half remained, and that is what PR #144 (this entry's adjacent commit) implements.

**Retro-doc rather than new migration:** because the schema state is already correct, this is a documentation-only entry. No new migration was created to "redo" the privacy work. The C14 audit gap was a doc/awareness miss, not a code gap.


## Commercial foundation — attachments storage quota enforcement

**Date:** 2026-05-21 (fourth implementation PR after the PR #141 commercial strategy pivot; closes the storage-quota half of the C14 launch blocker. The privacy half was already closed by `20260327100000_private_attachments_bucket.sql` — see retro-doc above).
**What:** New migration `20260521030000_harden_attachment_privacy_and_storage_quota.sql`. Adds a dedicated `user_storage_usage` table (`bigint used_bytes`), BEFORE INSERT and AFTER DELETE triggers on `paper_attachments` for atomic quota enforcement, and a backfill that records existing per-user usage. **No application code, no Edge Function, no Stripe, no UI, no generated-types update, no env file change, no dependency.** Migration-only PR; remote deploy via `supabase db push` is the operator's next step.

**Why:** PR #142 added `user_entitlements.storage_quota_bytes` (Free 500 MB, Pro 2 GB, Labs/Teams future 10 GB) but enforced nothing. Any authenticated user could insert `paper_attachments` rows for arbitrary file sizes; the only cap was the 20 MB per-file limit on the bucket. Closing this is a C14 launch blocker and the last remaining server-side enforcement gap before Stripe per `commercial-architecture.md §6`.

### Scope correction during implementation

Inspection of the migration history revealed that the public-read policy on the `attachments` bucket — the half of C14 that the audit thought was outstanding — was **already** removed by `20260327100000_private_attachments_bucket.sql` (repo-tracked, already applied to remote). The bucket has been `public = false` with an owner-scoped `attachments_owner_read` SELECT policy since March 2026. That earlier migration was undocumented in `migration-history.md` (see the retro-doc entry above). This PR therefore **does NOT modify any storage.objects policies** — creating a redundant `attachments_owner_select` policy would be noise. The migration body addresses only the storage-quota half.

### Sites changed

| File | Change |
|---|---|
| `supabase/migrations/20260521030000_harden_attachment_privacy_and_storage_quota.sql` *(new)* | New `public.user_storage_usage` table (PK on `user_id`, `used_bytes BIGINT`, non-negative CHECK, FORCE RLS, SELECT-own client policy, `updated_at` trigger). Two SECURITY DEFINER trigger functions: `check_and_consume_storage_quota` (BEFORE INSERT — atomic check-and-increment) and `refund_storage_quota` (AFTER DELETE — decrement floored at zero). Two triggers attached to `public.paper_attachments`. Backfill computes real `used_bytes` per existing user from existing attachments. |

### Atomicity / race-safety

The BEFORE INSERT trigger does the check AND the increment in a single atomic UPDATE gated on the quota predicate:

```sql
UPDATE public.user_storage_usage
SET used_bytes = used_bytes + NEW.size_bytes,
    updated_at = now()
WHERE user_id = NEW.user_id
  AND used_bytes + NEW.size_bytes <= v_quota
RETURNING used_bytes INTO v_new_used;

IF v_new_used IS NULL THEN
  RAISE EXCEPTION 'Storage quota exceeded ...';
END IF;
```

If the UPDATE matches a row → trigger returns NEW → `paper_attachments` INSERT proceeds → row inserted. If it matches zero rows (over-quota OR missing entitlement) → `v_new_used` stays NULL → trigger raises → metadata insert fails. Two concurrent INSERTs serialize on the `user_storage_usage` row lock; the second one sees the incremented value and may correctly fail. Because the BEFORE trigger has already incremented, there is NO AFTER INSERT trigger — if the surrounding transaction rolls back, the increment rolls back too (same transaction).

### Backfill behavior

```sql
INSERT INTO public.user_storage_usage (user_id, used_bytes)
SELECT u.id, COALESCE(SUM(pa.size_bytes)::BIGINT, 0)
FROM auth.users u
LEFT JOIN public.paper_attachments pa ON pa.user_id = u.id
GROUP BY u.id
ON CONFLICT (user_id) DO NOTHING;
```

One row per existing `auth.users` user. Idempotent. Users with zero attachments get a zero row so the trigger UPSERT sees an existing row on first upload.

### Why a dedicated `user_storage_usage` table (not `usage_counters`)

`usage_counters.used` is `integer`, capped at ~2.1 GB. Free fits (500 MB), Pro is tight (2 GB), Labs/Teams (10 GB) would overflow silently. Migrating `usage_counters.used` to `bigint` would touch the AI quota RPCs landed in PR #143; the blast radius is larger than a dedicated `bigint`-typed table. The two tables also have semantically different shapes (AI is per-period with `period_start`; storage is a single per-user running total).

### Existing-orphan / existing-overage handling

- **Orphan on metadata reject:** `useAttachments.uploadAttachments` (in `src/hooks/useAttachments.ts`) uploads to Storage FIRST, then inserts metadata. On metadata insert failure it already calls `storage.from('attachments').remove([filePath])` to clean up the orphan. The over-quota error path goes through the same code; no client change needed.
- **Existing overage:** if any existing user is over their Free 500 MB cap when this migration deploys, the backfill records the real `used_bytes`. New uploads are blocked until the user deletes attachments to drop below quota OR until their entitlement is upgraded. No data is destroyed; existing files remain readable via signed URLs.

### Security posture

- New `user_storage_usage` table: `ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY`. Single SELECT-own policy (anticipates future Settings → Storage UI). No INSERT / UPDATE / DELETE policy — writes are server-only via the SECURITY DEFINER triggers.
- Trigger functions: `SECURITY DEFINER SET search_path = public`. They read from `user_entitlements` and write to `user_storage_usage` (both have FORCE RLS and no client write policies). They trust `NEW.user_id` because the existing `paper_attachments` RLS INSERT policy (`auth.uid() = user_id`) already constrains it to the caller's own id — no separate `auth.uid()` guard in the trigger.
- Storage bucket privacy: already private since `20260327100000`. This migration does not modify it.

### Verification

- **Local replay (`supabase stop --no-backup` + `supabase start`)**: clean across all 61 migrations (60 prior + this PR).
- **Schema state**:
  - Storage policies: `attachments_owner_delete` / `attachments_owner_insert` / `attachments_owner_read` / `attachments_owner_update` — all owner-scoped, zero public-read policies.
  - Bucket: `public = false`.
  - New table + columns: `user_storage_usage(user_id uuid PK, used_bytes bigint, created_at timestamptz, updated_at timestamptz)`; RLS enabled + forced.
  - Triggers on `paper_attachments`: `trg_paper_attachments_check_storage_quota` (BEFORE INSERT), `trg_paper_attachments_refund_storage_quota` (AFTER DELETE).
  - Trigger functions: `check_and_consume_storage_quota` and `refund_storage_quota`, both `prosecdef=t` with `proconfig={search_path=public}`.
- **Functional test (9 cases via copied `/tmp/storage_test.sql`)**:
  1. ✅ Fresh user has Free 500 MB entitlement; no `user_storage_usage` row yet (created on first upload via trigger UPSERT).
  2. ✅ 10 MB insert succeeds; `used_bytes = 10,485,760`.
  3. ✅ 200 MB insert succeeds; `used_bytes = 220,200,960`.
  4. ✅ 350 MB insert (would total 560 MB > 500 MB cap) → **raises** `Storage quota exceeded (quota 524288000, attempted +367001600 bytes)`; `used_bytes` stays 220 MB (no partial state).
  5. ✅ Delete 200 MB attachment → `used_bytes` decrements to 10,485,760.
  6. ✅ Negative `size_bytes` → **raises** `paper_attachments.size_bytes must be non-negative (got -100)`.
  7. ✅ Missing entitlement (entitlement row deleted) → **raises** `Missing entitlement: cannot upload attachment for user ...`.
  8. ✅ Pro promotion (2 GB cap) → 200 MB insert succeeds; `used_bytes = 220 MB`.
  9. ✅ `DELETE FROM auth.users` → CASCADE removes `user_storage_usage` row; 0 rows remain.
- **`npx tsc --noEmit`**: clean (no source changes).
- **`npx vitest run`**: 285/285 (unchanged; no test code touched).
- **`npx eslint`**: not run on touched files (migration is SQL; no `.ts` / `.tsx` files changed).
- **Playwright (`e2e/attachments.spec.ts`)**: **not run.** The dev server's `.env` points at the **remote** Supabase project, which doesn't yet have this migration applied. Running Playwright now would exercise the pre-migration behavior (no trigger), which provides no signal for the new triggers. The 9-case SQL functional test exercises every trigger code path more thoroughly than Playwright could (Playwright can't easily push past 500 MB). Post-merge smoke (under the standard `e2e/attachments.spec.ts` upload cases of small PNGs) is the natural validation point.
- **`supabase migration list --linked`**: Local = Remote through `20260521020000` (PRs #142 + #143 deployed); this PR's `20260521030000` not yet on remote.
- **`supabase db push`**: not run.
- **`supabase functions deploy`**: not run (no Edge Function change).

### Deployment instructions (post-merge)

Migration-only PR. Per `docs/deployment.md §2`:

```sh
supabase migration list --linked       # confirm Local = Remote through 20260521020000
supabase db push --dry-run             # expected: ONLY 20260521030000_…
supabase db push                       # apply
supabase migration list --linked       # confirm 20260521030000 aligned
```

Post-deploy spot-check SQL (Supabase Studio):

```sql
-- Schema state
SELECT count(*) FROM public.user_storage_usage;   -- should equal count(*) FROM auth.users
SELECT used_bytes FROM public.user_storage_usage WHERE user_id = '<owner-uid>';

-- Trigger inventory
SELECT tgname FROM pg_trigger
WHERE tgrelid = 'public.paper_attachments'::regclass AND NOT tgisinternal
ORDER BY tgname;
-- Expected:
--   trg_paper_attachments_check_storage_quota
--   trg_paper_attachments_refund_storage_quota

-- Storage privacy (should be unchanged from the existing 20260327100000 state)
SELECT id, public FROM storage.buckets WHERE id = 'attachments';   -- public = f
SELECT policyname FROM pg_policies
WHERE schemaname='storage' AND tablename='objects' AND policyname ILIKE '%attachments%'
ORDER BY policyname;
-- Expected (no public-read; only owner-scoped):
--   attachments_owner_delete / _insert / _read / _update
```

Post-deploy smoke (browser, optional but recommended):

- [ ] Sign in → upload a small PDF → succeeds; `user_storage_usage.used_bytes` increments by the file size.
- [ ] Delete the same attachment → succeeds; `user_storage_usage.used_bytes` decrements back.
- [ ] (Optional, requires DB access) `UPDATE user_entitlements SET storage_quota_bytes = <current_usage>` to set a very tight cap; attempt to upload a 1 KB file → expect a generic "Failed to save" toast; the `paper_attachments` metadata insert returns the `Storage quota exceeded` error from the trigger and `useAttachments` cleans up the orphan storage object. Restore the cap afterward.

### Limitations / non-goals

- **Client trusts `file.size` for the metadata insert.** A client could in theory spoof a smaller `size_bytes` than the actual uploaded file. The bucket-level `file_size_limit = 20971520` (20 MB) caps the upstream object regardless, so the worst-case spoof is N × 20 MB on a Free 500 MB cap — bounded. Future hardening: verify against `storage.objects.metadata.size` in the trigger or in a deferred reconciliation job. Not in MVP scope.
- **No client UI for storage usage / quota state.** The Edge Function returns generic Postgres errors as toasts; the client surfaces "Failed to save" today. A future client-quota-state PR will read `user_storage_usage` (the SELECT-own policy supports this) and surface a "Storage quota exceeded — upgrade to Pro" toast / Settings gauge.
- **No protection against `paper_attachments` UPDATE corrupting usage.** Today `paper_attachments` has no UPDATE RLS policy, so client UPDATE is blocked. If a future migration adds an UPDATE policy + changes `size_bytes` or `user_id` mid-life, the usage will silently drift. Comment in the migration documents this contract.
- **No new architecture decision in `decisions-and-triggers.md`** — implements existing C14 (storage half) without introducing a new durable rule.

### Risk

**Low.** The new triggers fire on every `paper_attachments` INSERT / DELETE. The happy path under quota is bit-identical to the pre-trigger version (the INSERT succeeds, the row appears in the table). The only new failure mode is "over-quota INSERT fails with Postgres exception" — which the client already handles cleanly (cleans up the orphan storage object, shows generic toast). Race-safe via the atomic check-and-increment UPDATE. Backfill is idempotent.

### Non-goals (recap)

- No Stripe integration.
- No client paywall / quota-state UI.
- No `analyze-paper` / AI quota changes.
- No bucket privacy work (already done by `20260327100000`).
- No `handle_new_user` extension (the trigger UPSERT covers on-demand row creation; extending the signup pipeline is unnecessary surface area).
- No generated-types regeneration (no client hook reads `user_storage_usage` yet).
- No new dependency, no env file, no Edge Function change, no deploy.

## Commercial architecture pivot — Stripe-first superseded by Merchant of Record (MoR)-first (docs-only)

**Date:** 2026-05-21 (same-day pivot — C17 supersedes C8 the day C8 was authored).
**What:** Docs-only PR recording the owner / CMO decision to replace the previously planned Stripe-first web billing direction with a Merchant of Record (MoR)-first direction. Current MoR candidate set: **Paddle** and **Lemon Squeezy**. Final provider selection is pending a separate short provider-selection audit. **No code, no migration, no Edge Function, no Stripe / Paddle / Lemon Squeezy SDK, no dependency, no env file change, no deploy.** Numeric MVP baselines unchanged.

**Why:**

- Stripe does not officially support direct account registration for Israel-based businesses. Creating a US LLC via Stripe Atlas (or equivalent) only to use Stripe is excessive overhead for an independent operator validating MVP — annual US-entity filings, CPA fees, tax-treaty work, and ongoing entity-maintenance cost the project does not need until product-market fit is real.
- MoR providers act as the seller of record for payment collection, invoicing, and international tax / VAT / sales-tax operations (subject to provider terms), which **reduces** operational and compliance overhead for the MVP. This is a "lower compliance overhead in exchange for a higher per-transaction fee" trade — the right one for a single operator at pre-PMF stage.
- The internal entitlement / subscriptions / event-log architecture was already provider-neutral by design (C4), so the pivot affects **only the identity of the chosen web billing provider** — no schema or enforcement code changes.

### What changed

| File | Change |
|---|---|
| `docs/decisions-and-triggers.md` | New **C17** dated 2026-05-21: "Merchant of Record (MoR)-first replaces Stripe-first for web billing". Marks C8 as "**SUPERSEDED by C17**" with a banner pointing readers at C17. C8's text retained verbatim for historical accuracy. |
| `docs/commercial-architecture.md` | New banner paragraph at the top explicitly recording the C17 pivot. §1 billing-provider bullet rewritten in MoR-neutral language. §2.1 narrative updated to "single-provider MVP" instead of "Stripe-first". §3 column descriptions for `subscriptions` updated to record `paddle` / `lemon_squeezy` as candidate values (`stripe` retained as future). §6 launch-blocker #5 rewritten as "MoR provider-selection audit + provider integration". §7 implementation sequence renumbered (5 → audit, 6 → MoR integration, 7 → UI, 8 → privacy/account/AI, 9 → technical beta, 10 → paid pilot, 11 → open beta). §8 heading updated to "MoR-first, multi-provider-ready". §10 non-goals references to Stripe defaults / Stripe annual cost made MoR-neutral. |
| `docs/quotas-and-pricing.md` | New banner paragraph below the strategy-pivot banner recording the C17 pivot. Inline references to "Stripe configuration cost" / "Stripe webhook" / "Stripe fees" / "Stripe defaults" / "Stripe annual SKU" / "Stripe one-time charge" / "Stripe in MVP" replaced with MoR-neutral language. Numeric MVP baseline values unchanged. |
| `docs/owner-decisions.md` | §1 resolved decisions: C8 row marked superseded; new C17 row added. C10 / C12 inline references to Stripe SKUs / configuration scope made MoR-neutral. §2.1 retitled "Required before MoR provider integration begins" with a new top-row recording the provider-selection audit as the next task. New §2.1a "Resolved (no longer pending)" subsection records C17, US LLC / Stripe Atlas rejection, attachment bucket privacy, storage-quota enforcement, and AI quota enforcement as all closed. §2.2 / §2.3 inline Stripe references made MoR-neutral. §3 implementation-unlocks table renumbered: row #5 changed from "Stripe Checkout + webhook" to "MoR provider-selection audit" (next task); new row #6 is "MoR integration"; rows #7–#11 shifted down. Cross-references updated to mention C1–C17. |
| `docs/store-launch-checklist.md` | Top banner updated to record the C17 pivot. "Billing-provider direction" paragraph updated. The single "billing provider chosen" checkbox in §4 reframed as the **mobile-phase** choice (Apple IAP / Google Play / RevenueCat) with a note that the **web-phase** choice is the MoR per C17. |
| `docs/start-here.md` | New handoff entry above the PR #144 entry recording the C17 pivot, what stays unchanged, what is now pending (provider-selection audit), file inventory, and the recommended next task. |
| `docs/migration-history.md` | This entry. |
| `docs/deployment.md`, `docs/architecture-read-path.md`, `docs/documentation-policy.md`, `README.md` | **Not changed.** None of these mention Stripe or the previously planned web-billing direction. Confirmed via `grep -n "Stripe\|stripe" docs/deployment.md README.md` returning zero matches. |

### What is now pending (was previously "Stripe Checkout + webhook")

- **MoR provider-selection audit: Paddle vs Lemon Squeezy.** Short docs/audit task. Output: a dated owner decision (C18 or later) recording the choice and the rationale. Scope: account approval / onboarding requirements for an Israel-based operator; product / price / variant configuration model; webhook event surface and signature verification; customer portal capabilities; sandbox / test-mode flow; payout / fee schedule against the $15 / month Pro baseline; refund / dispute handling; tax / invoicing behavior; geographic coverage for the target market.
- After the audit resolves: provider-specific MoR integration PR.

### What stays unchanged

- **All MVP baseline numbers.** Free $0 / 1,500 papers / 500 MB / 15 lifetime AI; Pro $15 / month / 10,000 papers / 2 GB / 350 AI per month; Labs / Teams future $99–$149 / month range and 10 GB cap. `quotas-and-pricing.md` explicit "MVP baselines with instrumentation" framing preserved.
- **Internal commercial schema.** `user_entitlements`, `subscriptions`, `subscription_events`, `usage_counters`, `usage_credits` (PR #142) and `user_storage_usage` (PR #144) all unchanged. Provider-neutral by design.
- **Server-side enforcement.** `consume_ai_quota` / `refund_ai_quota` (PR #143) and `check_and_consume_storage_quota` / `refund_storage_quota` (PR #144) all unchanged. The MoR pivot does not re-block enforcement work.
- **Launch blockers other than billing-provider integration.** Privacy / terms / support / account-deletion / AI disclosure / monitoring still required before paid beta. **MoR adoption does not remove these requirements.**
- **Provider-neutral architecture rule** (C4). The application code does not branch on which billing provider produced a subscription.

### Verification

- `git status --short` — only the seven docs files in the diff before commit.
- `npx tsc --noEmit` — clean. (Docs change, no source files touched.)
- `npx vitest run` — 285/285 (unchanged; docs-only PR cannot affect tests).
- `npx eslint` — not run (no `.ts` / `.tsx` files touched).
- Markdown lint — not configured in this repo (no `lint:md` script in `package.json`, no `.markdownlint*` file). Visual review performed; relative links checked by inspection.
- `supabase migration list --linked` — Local = Remote through `20260521030000` (PR #144 deployed). **No migration added in this PR.**
- `supabase db push` — **not run.**
- `supabase functions deploy` — **not run.**
- Stripe / Paddle / Lemon Squeezy API calls — **not made.**

### Wording constraints honored

- This entry does **not** assert that Paddle or Lemon Squeezy has been selected. Selection remains pending.
- This entry does **not** claim that MoR adoption removes all tax or legal obligations. It records that MoR providers act as the seller of record for payment / tax operations **subject to provider terms** and that this reduces operational burden.
- This entry does **not** offer legal or tax advice.
- This entry does **not** claim the product is ready for paid beta solely because the billing-provider direction changed. The launch blockers in `commercial-architecture.md §6` remain in force.

### Non-goals

- No application / source code changes.
- No migration.
- No Edge Function (`mor-webhook`, `create-payment-session`, `create-customer-portal-session`, etc. are not implemented — they will come in a separate PR **after** the provider-selection audit).
- No billing-provider SDK / dependency.
- No env file changes (`.env.example`, `.env.test.example` untouched).
- No `package.json` change.
- No generated Supabase types regeneration.
- No legal text drafted as final.
- No README change (zero Stripe mentions; nothing to update).
- No `docs/deployment.md` change (zero Stripe mentions; standard deploy sequence applies for the future MoR Edge Function PR).
- No `docs/architecture-read-path.md` change (no read-path impact).

## Commercial provider selection — Paddle selected as MoR provider (C18)

**Date:** 2026-05-21 (same-day follow-up to C17 / PR #145 — the MoR provider-selection audit ran immediately after the MoR pivot landed).
**What:** Docs-only PR recording the owner-approved provider-selection decision following the Paddle vs Lemon Squeezy audit. **Paddle is selected as the Merchant of Record provider for the web MVP.** Lemon Squeezy is retained as a fallback only. **No application code, no migration, no Edge Function, no Stripe / Paddle / Lemon Squeezy SDK, no dependency, no env file change, no deploy. No accounts / products / prices / variants / webhooks / customer-portal configurations were created on any provider.**

**Decision (C18, see `decisions-and-triggers.md`):**

- **Paddle is selected as the MoR provider** for the web MVP under the C17 MoR-first architecture.
- **Lemon Squeezy is retained as a fallback only** — to be reconsidered if Paddle rejects or materially delays the Israeli operator during KYB / verification, materially changes its pricing or policy posture before launch, or proves insufficient during the implementation spike.
- **C17 (MoR-first) remains the parent architectural decision.** C18 is the provider selection under it. C8 (Stripe-first) is still superseded.
- **The internal commercial architecture stays provider-neutral.** `subscriptions.provider` will record `'paddle'` rows in MVP; the column type and the existing enum-extension pattern accommodate `apple` / `google` / `revenuecat` / future MoR providers without rework.
- **MVP baselines are unchanged.** Free 1,500 papers / 500 MB / 15 lifetime AI; Pro $15 / month / 10,000 papers / 2 GB / 350 AI per month; Labs / Teams Coming Soon / Contact Sales only with $99–$149 / month future baseline range.
- **Paddle reduces payment / tax operational burden subject to Paddle's terms.** It does **not** remove all tax / legal obligations.
- **Paddle approval is not guaranteed by this decision.** If KYB fails, the Lemon Squeezy fallback is re-opened.

**Rationale (full audit attached as the prior turn's report):**

1. **C17 alignment.** Lemon Squeezy was acquired by Stripe (July 2024) and is migrating into Stripe Managed Payments (public preview Feb 2026). Choosing Lemon Squeezy today binds the project to a platform whose end-state inherits Stripe's underlying country-support model — recreating the original Israel-onboarding constraint that C17 was created to avoid. Paddle is an independent MoR with no announced platform transition.
2. **Israel onboarding fit.** Paddle's stated policy is "software businesses anywhere in the world except the unsupported countries listed below"; Israel is **not** on the unsupported list and is listed in the Asia section of `supportedcountries.com/paddle/`. Standard KYB / domain / identity verification applies.
3. **Engineering / Deno-Supabase fit.** A public Deno library (`atomica-software/deno_paddle_verify`) for `Paddle-Signature` HMAC-SHA256 verification exists, plus a public Supabase Edge Function integration tutorial. The internal `subscriptions` / `subscription_events` schema from PR #142 is provider-neutral and supports Paddle without structural changes.
4. **Pricing fit at the $15 / month baseline.** Paddle's all-in 5% + $0.50 per transaction is structurally simpler than Lemon Squeezy's base + 0.5% subscription + 1.5% international + 1.5% PayPal surcharge stack. Pro Net per $15 is approximately equal-or-better in every realistic scenario.
5. **Provider stability.** Paddle is independent with broad SaaS adoption.

### What changed

| File | Change |
|---|---|
| `docs/decisions-and-triggers.md` | New **C18** dated 2026-05-21 with full decision text, rationale, constraints, re-evaluation triggers. C17 stays in force as the parent architectural decision (unchanged). C8 stays superseded. |
| `docs/commercial-architecture.md` | New banner-section line below the existing C17 banner explicitly noting C18 / Paddle selection. §1 billing-provider bullet updated from "Final MoR provider selection ... is pending" to "Provider selected: Paddle (C18); Lemon Squeezy retained as fallback only". §3 column descriptions for `subscriptions.provider` / `billing_customer_id` / `billing_subscription_id` updated to record Paddle as MVP value (with `lemon_squeezy` added to the reserved-for-later list). §6 launch-blocker #5 rewritten as Paddle integration with the full Edge Function / RPC / migration scope. §7 implementation sequence renumbered: row #5 marked completed (C18 — Paddle selected), new row #6 records the owner-side Paddle setup gate, new row #7 records the Paddle integration PR, rows shifted to land on row #12 (Open beta). §8 provider list updated: Paddle listed as the MVP-MoR provider; Lemon Squeezy listed as fallback only. §10 non-goals references made Paddle-specific (annual SKU configuration cost, coupons beyond Paddle defaults, per-region pricing beyond Paddle defaults). |
| `docs/quotas-and-pricing.md` | Banner updated from MoR-neutral candidate language to Paddle-selected language. Inline references (Pro tier note, AI quota note, instrumentation note, annual SKU note, staging-environment note, fee-input note) made Paddle-specific. **Numeric baselines unchanged.** |
| `docs/owner-decisions.md` | C17 row simplified (now points at C18 for the provider choice). New C18 row added. §2.1 retitled "Required before Paddle integration begins"; top row replaced from "MoR provider selection" to "Owner-side Paddle Sandbox setup" with the full 10-step owner action list. §2.1a "Resolved" subsection extended with the MoR-provider-selection row. §3 implementation-unlocks table: row #5 marked done (C18 — Paddle selected); new row #6 is the owner-side Paddle setup gate (marked as the next required task, NOT engineering work); new row #7 is the Paddle integration PR (blocked on row #6); rows shifted to land on row #12 (Open beta). Cross-references updated to C1–C18. |
| `docs/store-launch-checklist.md` | Banner updated to reflect C18 / Paddle selected. Billing-direction paragraph updated. The mobile-phase items (Apple IAP / Google Play) are unchanged — those remain the mobile-phase ingestion paths under C4 provider-neutrality. |
| `docs/start-here.md` | New handoff entry above the PR #145 entry recording C18 / Paddle selected, what stays unchanged, what is now the next required owner action, what the future Paddle integration PR's scope looks like, and explicit "no Paddle code in this PR" markers. |
| `docs/migration-history.md` | This entry. |

### Files not changed

- `docs/deployment.md` — zero Stripe / Paddle / Lemon / MoR references (`grep` confirmed). Standard mixed-PR deploy sequence in §2 / §6.1 / §7 still applies for the future Paddle integration PR (one migration via `db push` + three Edge Function deploys). No update needed.
- `README.md` — zero Stripe / Paddle / Lemon / MoR / billing-provider references (`grep` confirmed). No high-level shipping-status change. No update needed.
- `docs/architecture-read-path.md` — no read-path change.
- `docs/documentation-policy.md` — no documentation-policy change.

### Wording constraints honored

- ✅ "**Paddle is selected as the MoR provider for the web MVP.**"
- ✅ "**Implementation remains blocked until owner-side Paddle onboarding and sandbox setup are complete.**"
- ✅ "**Paddle reduces payment / tax operational burden subject to Paddle's terms.**"
- ❌ Does NOT say "Paddle removes all tax / legal obligations."
- ❌ Does NOT say "Paddle approval is guaranteed."
- ❌ Does NOT say "The product is ready for paid beta."
- ❌ Does NOT say "Lemon Squeezy is bad." Says it is not recommended for this MVP because its Stripe-transition reintroduces strategic uncertainty.
- ❌ Does NOT say "The app is now Paddle-only forever." The provider-neutral internal architecture stays in force.

### Verification

- `git status --short` — only the seven docs files in the diff before commit.
- `npx tsc --noEmit` — clean. (Docs change, no source files touched.)
- `npx vitest run` — 285/285 (unchanged; docs-only PR cannot affect tests).
- `npx eslint` — not run (no `.ts` / `.tsx` files touched).
- Markdown lint — not configured in this repo (no `lint:md` script in `package.json`, no `.markdownlint*` file). Visual review of all seven files performed; relative links checked by inspection.
- `supabase migration list --linked` — Local = Remote through `20260521030000` (PR #144 deployed). **No migration added in this PR.**
- `supabase db push` — **not run.**
- `supabase functions deploy` — **not run.**
- Paddle / Lemon Squeezy / Stripe API calls — **not made.**
- No Paddle / Lemon Squeezy accounts were created. No products / prices / variants / webhooks / customer portals were configured.

### Non-goals

- No application / source code changes.
- No migration. (The future Paddle integration PR will include a small CHECK-constraint migration; not in this PR.)
- No Edge Function (`paddle-webhook`, `create-payment-session`, `create-customer-portal-session` will come in the Paddle integration PR, **after** owner-side Paddle setup completes).
- No billing-provider SDK / dependency added.
- No env file changes (`.env.example`, `.env.test.example` untouched; no `PADDLE_*` keys added).
- No `package.json` change.
- No generated Supabase types regeneration.
- No legal text drafted as final.
- No `README.md` change (no billing-provider mention to update).
- No `docs/deployment.md` change (no Stripe / MoR / Paddle-specific content present today; future Paddle integration PR will add a single line under §7).
- No `docs/architecture-read-path.md` change (no read-path impact).

## Commercial operations — Paperlume working brand and `paperlume.app` domain secured (C19)

**Date:** 2026-05-21 (same-day follow-up to C18 / PR #146 — the commercial-foundation triplet of decisions C17 / C18 / C19 all landed on the same day).
**What:** Docs-only PR recording the brand / domain decision. **`Paperlume`** is selected as the current working commercial brand; **`paperlume.app`** is the primary working domain (secured via **Cloudflare Registrar**, which is also the DNS control plane). **No application code, no migration, no Edge Function, no DNS records, no provider connections, no env file change, no dependency, no deploy. No Cloudflare / Vercel / Google Workspace / Resend / Paddle API calls. No accounts created on any provider. No WHOIS / RDAP personal data committed.**

**Decision (C19, see `decisions-and-triggers.md`):**

- Working commercial brand: **Paperlume**.
- Primary working domain: **`paperlume.app`**.
- Registrar / DNS: **Cloudflare**.
- **Not a registered trademark.** Israeli trademark filing was explored and deferred due to cost (~1,900 ILS for Class 42 alone). Revisited closer to paid public launch / serious B2B outreach.
- **No rename in this PR.** Repository name, npm package, app routes, UI labels, Supabase project, Edge Functions, database tables, environment variables — **all unchanged**.
- **No runtime behavior changes.**
- C17 (MoR-first) and C18 (Paddle as MoR) **remain in force**.

**Rationale (summary; full text in C19 of `decisions-and-triggers.md`):**

1. Knockout checks (Israeli trademark database; App Store; Google Play; basic web / social) returned no direct `Paperlume` / close-variant conflicts. **Not a substitute for legal trademark clearance** — a low-cost validation step only. A small art / drawing YouTube channel named "Paperlume" was found and assessed as unrelated to the SaaS / research category.
2. `paperlume.app` was available at low cost via Cloudflare Registrar (at-cost pricing; free WHOIS privacy).
3. Domain ownership unblocks downstream commercial setup: Paddle KYB / domain verification (C18), Google Workspace business email, Resend transactional-email sending subdomain, Supabase Auth Custom SMTP, marketing-site landing pages required by C14 / C16, B2B outreach.
4. `.app` is appropriate for a SaaS / web app (HTTPS-required).
5. Trademark registration was deferred — the appropriate timing is closer to paid public launch / B2B outreach, not pre-PMF.

### What changed

| File | Change |
|---|---|
| `docs/decisions-and-triggers.md` | New **C19** dated 2026-05-21 with full decision text, rationale, scope, constraints (no rename, not legally cleared, no DNS, no provider setup, no WHOIS in repo), and re-evaluation triggers (trademark conflict, `.com` becomes available, Paddle / KYB issue, better brand option appears, approaching paid launch, meaningful beta traction, international expansion, legal counsel advice). C17 / C18 / C8 unchanged. |
| `docs/deployment.md` | New **§8a** "Production domain, DNS, and email architecture" inserted between §8 (Vercel) and §9 (Post-deploy smoke). Covers: brand + domain identity; target URL layout table (`paperlume.app` / `www.paperlume.app` / `app.paperlume.app` / `auth.paperlume.app` / optional `notifications.paperlume.app`); Vercel hosting with DNS-only Cloudflare records initially; marketing-site requirements; Google Workspace business email plan; Resend + Supabase Auth Custom SMTP plan on `auth.paperlume.app` with SPF / DKIM / DMARC requirement; Paddle relationship with `paperlume.app` for KYB / domain verification; full pre-paid-beta checklist with ~17 items spanning domain hygiene → marketing site → Vercel custom domain → Supabase Auth URLs → business email → transactional email → Paddle setup → APP_URL Supabase secret. |
| `docs/commercial-architecture.md` | New C19 banner line below the existing C17 / C18 banners. New launch-blocker item #11 in §6 covering the production-domain / email / hosting setup with a pointer to `deployment.md §8a`. |
| `docs/owner-decisions.md` | New **C19** row in §1. Two new pending rows in §2.1: (a) Cloudflare domain hygiene (auto-renew + transfer-lock + receipt/RDAP saved privately) marked as recommended within first few days of purchase; (b) DNS / hosting / email setup on `paperlume.app` pointing at `deployment.md §8a`. New §2.1a resolved row recording brand+domain as resolved by C19. Cross-references updated to C1–C19. |
| `docs/store-launch-checklist.md` | Banner updated to record C19 — adds "Working commercial brand: Paperlume; primary working domain: `paperlume.app` (Cloudflare Registrar); not a registered trademark; trademark registration deferred" alongside the existing C17 / C18 banner text. |
| `docs/start-here.md` | New handoff entry above the PR #146 (C18) entry. |
| `docs/migration-history.md` | This entry. |

### Files not changed

- `docs/quotas-and-pricing.md` — does not reference `Paper Whisperer` brand or any domain by name. Free / Pro / Labs-Teams numeric baselines unchanged (per the PR brief: "Do not change pricing numbers"). Not updated.
- `README.md` — does not reference a billing provider, a marketing domain, a trademark, or a commercial brand by name. Repository name and npm package name unchanged per the no-rename rule. Not updated.
- `docs/architecture-read-path.md` — no read-path change.
- `docs/documentation-policy.md` — no documentation-policy change.
- `.env.example`, `.env.test.example`, `supabase/config.toml`, `package.json`, generated Supabase types, `src/integrations/supabase/client.ts`, and every other source / config file — all unchanged.

### Wording constraints honored

- ✅ "Working commercial brand" / "current working brand" — used throughout.
- ✅ "Primary working domain" / "domain secured" — used throughout.
- ✅ "Trademark registration deferred" — used; **not** "trademark unnecessary".
- ✅ "Cloudflare registrar/DNS" — used.
- ✅ "Future setup" / "no runtime change" — used throughout.
- ❌ Does NOT say "registered trademark", "legally cleared", "final legal brand", "guaranteed trademark safe", or "domain proves ownership of trademark".
- ❌ Does NOT say "Resend guarantees deliverability" — says "improves operational control and deliverability posture".
- ❌ Does NOT say "Google Workspace guarantees Paddle approval" — says "adds operational credibility for Paddle KYB; does not guarantee approval".
- ❌ Does NOT say "Cloudflare eliminates all lock-in" — says "reduces hosting lock-in but does not eliminate all operational lock-in".
- ❌ Does NOT say "DNS configured", "Vercel connected", "Paddle ready", or "paid beta ready".
- ❌ No `®` is used anywhere in this PR. `™` is reserved for future owner-approved marketing usage.

### Verification

- `git status --short` — only the seven docs files in the diff before commit.
- `npx tsc --noEmit` — clean. (Docs change, no source files touched.)
- `npx vitest run` — 285/285 (unchanged; docs-only PR cannot affect tests).
- `npx eslint` — not run (no `.ts` / `.tsx` files touched).
- Markdown lint — not configured in this repo (no `lint:md` script in `package.json`, no `.markdownlint*` file). Visual review of all seven files performed; relative links checked by inspection.
- `supabase migration list --linked` — Local = Remote through `20260521030000` (PR #144 deployed). **No migration added in this PR.**
- `supabase db push` — **not run.**
- `supabase functions deploy` — **not run.**
- Cloudflare API / CLI — **not called.**
- Vercel API / CLI — **not called.** Vercel custom domain not connected; Vercel project unchanged.
- Google Workspace setup — **not performed.**
- Resend setup — **not performed.**
- Supabase Auth Custom SMTP — **not configured.** Supabase Auth `Site URL` and `Redirect URLs` unchanged.
- Paddle setup — **not performed** (still blocked on owner-side gate per C18).
- No accounts were created on any provider.
- No WHOIS / RDAP personal data was committed or referenced.

### Non-goals

- No application / source code changes.
- No migration.
- No Edge Function changes.
- No env file changes (`.env.example`, `.env.test.example` untouched; no `PADDLE_*` / `RESEND_*` / `WORKSPACE_*` / `MOR_*` keys added).
- No `package.json` change.
- No generated Supabase types regeneration.
- No legal text drafted as final.
- No Cloudflare DNS records created or modified.
- No Vercel custom domain connection.
- No Google Workspace account creation.
- No Resend account creation.
- No Supabase Auth Custom SMTP configuration change.
- No Paddle Sandbox / Live setup (still owner action per C18).
- No `README.md` change (no billing-provider / brand / domain mention to update).
- No `docs/architecture-read-path.md` change (no read-path impact).
- No `docs/quotas-and-pricing.md` change (no brand / domain references in current text; numeric baselines unchanged).

## Operational setup — Paperlume app domain and Auth email delivery configured

**Date:** 2026-05-22 (next-day follow-up to PR #147 / C19, which had captured the brand + domain decision and the target architecture).
**What:** Docs-only PR recording that the owner completed the **app-domain + transactional-auth-email half** of the C19 pre-paid-beta checklist in `deployment.md §8a`. **No application code, no migration, no Edge Function, no DNS modifications by Claude, no env file change, no dependency, no deploy. No Cloudflare / Vercel / Resend / Supabase / Paddle API calls from Claude. No secrets, SMTP credentials, Resend API keys, DKIM private values, DNS record values, account IDs, WHOIS / RDAP details, message headers, reset-link URLs, screenshots, or other provider artifacts committed to the repo.**

This is **execution of C19, not a new decision** — no new C-numbered decision was created. Per `documentation-policy.md`'s convention, operational-completion notes go under the existing decision (a single paragraph appended to C19 in `decisions-and-triggers.md`) rather than as a separate C20.

**Completed (owner setup, smoke-tested 2026-05-22):**

| Item | Status |
|---|---|
| Cloudflare domain hygiene on `paperlume.app` (auto-renew, transfer-lock, receipt + RDAP info saved privately) | ✅ Completed |
| Vercel custom domain `app.paperlume.app` connected | ✅ Live. Initial DNS connection used DNS-only Cloudflare records per the §8.1 safety recommendation. The existing Vercel default URL also continues to serve the app during the cutover window. |
| Supabase Auth Site URL updated to `https://app.paperlume.app` | ✅ Completed |
| Supabase Auth Redirect URLs updated to cover `https://app.paperlume.app/**` | ✅ Completed. Old Vercel default URL pattern retained during the cutover window per the §1.4 safety note; will be removed after ~1–2 weeks of stability. |
| Resend account configured with `auth.paperlume.app` sending subdomain | ✅ Completed |
| SPF / DKIM / DMARC records active on `auth.paperlume.app` and verified in Resend | ✅ Completed. DMARC at `p=none` per the C19 / §8a guidance — do not escalate for at least 2–4 weeks of stable pass rates. |
| Supabase Auth Custom SMTP configured to route through Resend | ✅ Completed. The production Auth email path no longer relies on Supabase default SMTP. |
| Paperlume-branded Supabase Auth email templates configured (Reset Password, Confirm Signup, Magic Link as applicable) | ✅ Completed. Templates moved from the minimal default Supabase templates to branded templates with header, expiry note, "if this wasn't you" guidance, support contact at `support@paperlume.app`, and plain-text fallback URL — a measurable improvement over the default templates that look like phishing kits. |
| Multi-mailbox auth-email smoke test | ✅ Passed. Reset / signup emails arrive in the regular inbox (not spam) across multiple tested mailboxes. |
| App import smoke test on `app.paperlume.app` | ✅ Passed. Existing identifier and file imports continue to work; no regression from the domain change. |

**Still pending (does not block this PR; required before the closed paid pilot):**

- Google Workspace business email on `paperlume.app` — required before broader beta because the customized Auth templates reference `support@paperlume.app`; that address must resolve to a real inbox / group / alias before users start replying to support emails. Independent of Auth email delivery (Resend handles that) and independent of Paddle integration.
- Marketing site live at root `paperlume.app` with privacy / terms / AI disclosure / support URLs (C14 / C16).
- `www.paperlume.app` routing decision (optional marketing-site alias).
- Paddle Sandbox / KYB / Product / $15/mo Price / API key / webhook signing secret / customer-portal config per C18.
- `APP_URL` Supabase secret on the Edge Function project set to `https://app.paperlume.app` — set when the Paddle integration PR ships; no Edge Function reads `APP_URL` today.

**Trademark status unchanged.** Paperlume remains a working commercial brand per C19; trademark registration still deferred; not legally cleared.

**Wording constraints honored:**

- ✅ Documents that the setup was **completed and tested by the owner**.
- ✅ Says "branded templates + Resend + authenticated sending domain **improved deliverability** in owner tests".
- ✅ Says "ongoing deliverability still depends on domain reputation, low bounce rate, correct authentication, and gradual sending behavior".
- ❌ Does NOT claim deliverability is guaranteed.
- ❌ Does NOT claim Paperlume is a registered trademark.
- ❌ Does NOT include DNS record values, SMTP credentials, Resend API keys, account IDs, WHOIS / RDAP details, screenshots, reset links, message headers, or SPF / DKIM selector values.
- ❌ Does NOT include private email addresses beyond the intended public addresses (`support@paperlume.app`) referenced in user-facing copy.

### What changed

| File | Change |
|---|---|
| `docs/deployment.md` | §8a Status banner updated with the 2026-05-22 completion line. Google Workspace subsection updated (still pending; explicit note about `support@paperlume.app` needing a real inbox before broader beta). Resend / SMTP subsection updated from "planned" / "Not configured" language to "configured" / "verified" language with the owner smoke-test result and the deliverability-caveat language. Pre-paid-beta checklist updated: 13 items marked ✅ completed; 6 items marked still pending; new "Ongoing (post-completion monitoring)" subsection added. New "Operational notes (Do / Don't)" subsection added at the bottom of §8a covering: no DNS values in repo; no screenshots; deliverability-debug-via-headers-and-Resend-dashboard guidance. |
| `docs/owner-decisions.md` | §2.1 Cloudflare-hygiene row marked ✅ completed. Previous "DNS / hosting / email setup" row split into (a) ✅ completed "App-domain + transactional-auth-email setup" row and (b) two new pending rows for Google Workspace and marketing-site. §2.1a Resolved subsection extended with the operational-setup completion entry. |
| `docs/commercial-architecture.md` | §6 launch-blocker item #11 updated to reflect partial completion: app-domain + auth-email work is ✅ done; marketing site + Google Workspace + `APP_URL` Supabase secret remain pending. |
| `docs/store-launch-checklist.md` | Banner extended with the operational-setup progress line summarizing what's now live vs. still pending. |
| `docs/decisions-and-triggers.md` | Single-paragraph operational note appended at the bottom of the C19 entry — **not a new C-numbered decision.** Records the 2026-05-22 completion, explicitly notes "this is execution of C19, not a new decision", and reiterates that trademark status is unchanged. |
| `docs/start-here.md` | New handoff entry above the PR #147 / C19 entry — full summary of what's live, what's still pending, the ongoing-deliverability caveat, what's NOT in this PR, and the recommended next owner-side task. |
| `docs/migration-history.md` | This entry. |

### Files not changed

- `docs/quotas-and-pricing.md` — no brand / domain / email references that need updating. Numeric MVP baselines unchanged.
- `docs/architecture-read-path.md` — no read-path change.
- `docs/documentation-policy.md` — no documentation-policy change.
- `README.md` — no billing-provider / brand / domain mention to update. Repo / npm package name unchanged per the C19 no-rename rule.
- All source / migration / Edge Function / env / config / generated-types files — unchanged.

### Verification

- `git status --short` — only the seven docs files in the diff before commit.
- `npx tsc --noEmit` — clean. (Docs change, no source files touched.)
- `npx vitest run` — 285/285 (unchanged; docs-only PR cannot affect tests).
- `npx eslint` — not run (no `.ts` / `.tsx` files touched).
- Markdown lint — not configured in this repo (no `lint:md` script in `package.json`, no `.markdownlint*` file). Visual review of all seven files performed; relative links checked by inspection.
- `supabase migration list --linked` — Local = Remote through `20260521030000` (PR #144 deployed). **No migration added in this PR.**
- `supabase db push` — **not run.**
- `supabase functions deploy` — **not run.**
- Cloudflare / Vercel / Resend / Supabase / Paddle API calls — **not made.** No DNS records were modified by Claude; no SMTP test was performed by Claude; no provider dashboard was accessed via API.
- No accounts created. No products / prices / variants / webhooks / customer portals configured by Claude.
- No secrets, SMTP credentials, Resend API keys, DKIM private values, DNS record values, account IDs, WHOIS / RDAP details, message headers, reset-link URLs, screenshots, or other provider artifacts committed.

### Recommended next task

**Owner-side: Google Workspace business email on `paperlume.app`.** This is the smaller of the two remaining owner-action gates and is required before broader beta because the customized Auth email templates reference `support@paperlume.app` — that address must resolve to a real inbox / group / alias.

After that: the **Paddle Sandbox / KYB / Product / $15/mo Price / API key / webhook signing secret / customer-portal config** per C18 owner setup gate. That is the larger remaining owner-action gate; it unblocks the Paddle integration engineering PR.

Marketing-site provider + legal URLs (C14 / C16) can land in parallel with either of the above.

### Non-goals

- No application / source code changes.
- No migration.
- No Edge Function changes.
- No env file changes.
- No `package.json` change.
- No generated Supabase types regeneration.
- No legal text drafted as final.
- No Cloudflare DNS records created or modified by Claude.
- No Vercel custom domain manipulation by Claude.
- No Google Workspace account creation.
- No Resend account / domain / API key creation by Claude.
- No Supabase Auth Custom SMTP configuration change by Claude.
- No Paddle setup.
- No `README.md` change.
- No `docs/architecture-read-path.md` change.
- No `docs/quotas-and-pricing.md` change.
- No `docs/documentation-policy.md` change.

## 2026-07-18 — RECON-JUNCTIONS-001: junction tables reconciled to composite primary keys

**Migration:** `20260718063657_reconcile_junction_tables.sql` (decision C22; roadmap in [schema-reconciliation.md](schema-reconciliation.md)).

Converges `paper_tags` / `paper_projects` from the two known starting states to one canonical shape via a **two-phase design**: Phase A classifies and fully validates **both** tables (exact live-column sets; `uuid NOT NULL` plain-column checks on every pair column; exact PK shape *and* name; pair-`UNIQUE` inventory counts; catalog-level FK validation — single-column, target `id`, `ON DELETE CASCADE` / `ON UPDATE NO ACTION`, validated, non-deferrable, exactly two FKs total; row soundness; **exact constraint-inventory enforcement** — the identified canonical constraint OIDs (PK + 2 FKs, plus the single pair `UNIQUE` in the surrogate state) must account for every `pg_constraint` row, so CHECK/exclusion/extra constraints of any type fail; index-inventory validation that rejects conflicting same-name definitions, equivalent indexes under other names, and any unexpected index — with the pair `UNIQUE`'s backing index **bound by `conindid` OID** so a standalone pair-equivalent unique index under any other name fails; and dependency inspection over `id`/`created_at` covering external FKs, view/rule, policy, trigger, and other-column-default dependencies plus non-PK constraints) **before any DDL runs against either table**. Any unclassifiable state fails in Phase A. Phase B performs only the classified conversion — on clean local replay it drops the surrogate `id` PK, `id`, and `created_at` (restrictive, no `CASCADE`; PostgreSQL's restrictive drop remains the backstop for dependency classes outside the enumerated checks) and installs the composite PKs; against production (already composite-keyed) the conversion no-ops. Phase C then asserts the exact canonical end state (columns; PK name/order; exactly three constraints total — one PK, two FKs, zero of any other type; index inventory) and fails on any residue. Adversarially tested: six unsupported-state cases (nullable pair column, extra FK, conflicting legacy-index definition, second-table failure with the first in surrogate state, standalone pair-equivalent unique index, additional CHECK constraint) each fail in Phase A with no persistent mutation. Junction behavior, cascade FKs, RLS enablement/FORCE, and all six policies preserved (catalog-proven). The redundant pair `UNIQUE` and `idx_*_paper_id` are removed; canonical reverse indexes ensured (production gains `idx_paper_tags_tag_id` on deploy). The four assignment RPCs are re-declared in production's exact text form — semantics unchanged. Client side: `PaperTag` / `PaperProject` reduced to pair columns; `usePapers.ts` junction reads use explicit pair projections.

**Deployment:** per C24 this migration **must be applied to the linked project after merge** (`supabase db push` per [deployment.md](deployment.md) §6) even though most of it no-ops there — the remote application records the ledger row and creates `idx_paper_tags_tag_id`. Not yet applied remotely at merge time. Generated Supabase types remain deferred under C25 until all type-affecting drift is reconciled.

## 2026-07-18 — RECON-STATISTICAL-METHODS-001: statistical_methods reconciled to canonical JSON-string storage

**Migration:** `20260718114444_reconcile_statistical_methods.sql` (decision C20; roadmap in [schema-reconciliation.md](schema-reconciliation.md)).

Converges `papers.statistical_methods` from the two known starting states to the canonical C20 shape (`jsonb NULL`, values restricted to SQL `NULL` or a top-level JSON string) via the same **two-phase design** as the junction reconciliation. Phase A classifies the column as exactly the clean-replay `text` state or the production `jsonb DEFAULT '[]'::jsonb` state and fully validates it (live/nullable/non-generated/non-identity; exact default per state, with the column's **own `pg_attrdef` object captured by OID**; zero existing constraints or indexes involving the column; **exact dependency enumeration** — every `pg_depend` entry on the column fails Phase A except the column's own default object matched by that exact OID, and only in the JSONB state, so another generated column's stored expression, another default/expression object, views/rules, policies, trigger expressions, constraints, and expression indexes are all rejected, with restrictive non-`CASCADE` DDL as the terminal backstop for anything not proactively enumerated; zero rows holding unsupported top-level JSON **object/number/boolean** values — any such row aborts before mutation; aggregate category counts recorded for postcondition reconciliation; and both RPCs verified — for each of `safe_bulk_insert_papers` and `merge_exact_duplicates`: single overload, exact identity arguments/return type/`prokind`/language, `SECURITY DEFINER`, exact volatility, configuration exactly `{search_path=public}` (equality, not containment), owner and ACL captured; strictness, leakproof and parallel-safety are pinned exactly for `safe_bulk_insert_papers` **only** (in both Phase A and Phase C) — `merge_exact_duplicates` is not checked for those three properties, its invariance resting on the body fingerprint plus the checks above — and the **pre-migration body md5 fingerprint required to equal the approved body** (`safe_bulk_insert_papers` as created by `20260330010100`, verified byte-identical in production) so an unexpected production-side body or config change is never silently overwritten) **before any DDL or data mutation**. Phase B converts the text state with `to_jsonb(...)` (text is *never* parsed as JSON — `'["ANOVA"]'`, `'null'` stay literal strings), normalizes transitional categories (JSON `null` → SQL `NULL`; JSON array → one JSON string, elements joined in order with `", "` via `#>> '{}'` text extraction, JSON `null` elements omitted by `string_agg`, empty array → `""`), drops the noncanonical array default with no replacement, and adds the validated CHECK constraint `papers_statistical_methods_json_string_check` (`statistical_methods IS NULL OR jsonb_typeof(statistical_methods) = 'string'`). `safe_bulk_insert_papers` is re-declared with the identical metadata/body except one addition: per-row input normalization to the same invariant (missing key / JSON `null` → SQL `NULL`; string kept; array joined by the same rules; object/number/boolean raise inside the existing per-paper exception boundary, so that row returns `status = 'error'` while valid sibling rows still insert). Phase C asserts the exact end state (type/nullability/no default; exactly one constraint involving the column — the canonical validated CHECK with the exact deparsed definition; zero rows in any non-string JSON category; row count unchanged; category counts reconcile — post NULL = pre SQL NULL + pre JSON null, post string = pre string + pre array; `safe_bulk_insert_papers` verified by **exact md5 fingerprint of the complete canonical new body** — any inserted or removed statement fails the check — plus every metadata property, exact configuration equality, and **owner/ACL proven unchanged from Phase A** (no `GRANT`/`REVOKE`/`ALTER OWNER` is ever executed); `merge_exact_duplicates` proven completely unchanged — body md5, signature, metadata, configuration, owner, and ACL). Adversarially tested (all failing in Phase A with zero persistent mutation): a top-level object row; **a stored generated column depending on `statistical_methods`** (its `pg_attrdef` expression is rejected because it is not the column's own default OID); **an unexpected `safe_bulk_insert_papers` body** with identical signature/metadata (refused by the old-body fingerprint, and never overwritten); and **an extra function-level configuration setting** (refused by exact-configuration equality). The approved transformation is **deliberately lossy**: the JSON-`null`-versus-SQL-`NULL` distinction is dropped and array boundaries/element types are flattened into one comma-joined string and cannot be reconstructed. Client side: new pure boundary mapper `src/lib/statisticalMethods.ts` (`normalizeStatisticalMethodsForDomain`) applies the migration's normalization at the read boundary in `usePapers.ts` — so the app reads the current mixed production values safely during the merge → Vercel deploy → `db push` interval — and throws `TypeError` on unsupported top-level categories instead of rendering misleading text; its output is exactly equal to the SQL path for null, strings, empty arrays, string arrays, and tested scalar JSON elements, while nested composite array elements are serialized deterministically via `JSON.stringify` (no claim of universal byte identity with PostgreSQL's JSONB text rendering; production evidence shows all transitional arrays are empty). `PaperList.tsx` drops its transitional array fallback and consumes `string | null`. Domain type stays `string | null`.

**Deployment:** per C24 this migration **must be applied to the linked project after merge** (`supabase db push` per [deployment.md](deployment.md) §6) — remotely it normalizes the mixed categories (measured pre-merge by aggregate-only inspection: JSON `null`s and empty arrays; strings untouched), drops the array default, adds the constraint, and replaces the RPC. Not yet applied remotely at merge time. Generated Supabase types remain deferred under C25 until all type-affecting drift is reconciled.

## 2026-07-19 — RECON-INTEGRITY-001: ownership and pool integrity constraints enforced

**Migration:** `20260718205847_reconcile_integrity_not_null.sql` (decision C23 as amended 2026-07-19; roadmap in [schema-reconciliation.md](schema-reconciliation.md)).

Enforces NOT NULL on the twelve C23 targets — `user_id` on the eight owner-scoped tables (`papers`, `projects`, `tags`, `keyword_pool`, `keyword_exclusion_pool`, `study_type_pool`, `study_type_exclusion_pool`, `synonym_pool`) plus `synonym_pool.canonical_term`, `synonym_pool.synonyms`, `study_type_pool.hierarchy_rank`, `study_type_pool.specificity_weight` — and (per the 2026-07-19 C23 amendment) restores the canonical `DEFAULT '{}'::text[]` on `synonym_pool.synonyms`, which production lacks (discovered by this task's read-only preflight; the clean-replay schema has carried the default since `20260203133100`). Same three-phase reconciliation structure as the junction and statistical-methods migrations: a single twelve-target manifest (self-checked: 12 targets / 12 distinct pairs / 8 tables) records the expected type and **state-specific** expected defaults (S1 `'{}'::text[]` vs. S2 absent for `synonyms`; `99`/`1` for the study-type rank fields in both states; none elsewhere). Phase A classifies the global state as exactly S1 (clean replay: all twelve already NOT NULL, canonical defaults) or exactly S2 (audited production: all twelve nullable, zero NULL values, no `synonyms` default), validates ordinary-table/live/plain (non-generated, non-identity) columns and exact types, and runs a **zero-NULL gate on every target** — any NULL aborts before mutation; the migration contains no DML of any kind and never backfills, deletes or invents data. Mixed nullability, an unexpected default in either state (including "all NOT NULL but the `synonyms` default missing" and "all nullable but a `synonyms` default present"), a missing/wrong-type/generated/identity target — all fail in Phase A. Phase A also fingerprints, per table, the policy/constraint (incl. FK)/index/non-internal-trigger inventories, RLS + FORCE RLS, owner, ACL, and every **non-target** column's name/nullability/type/default. In S2, Phase B acquires ACCESS EXCLUSIVE locks on all eight tables in one deterministic alphabetical order (taking the mode `SET NOT NULL` requires anyway directly avoids a lock-upgrade deadlock window while write-blocking the race between preflight and DDL), **repeats all twelve NULL counts and the `synonyms`-default check under lock**, then runs only the bounded DDL: one `SET DEFAULT '{}'::text[]` plus exactly twelve schema-qualified `SET NOT NULL` operations grouped per table. In S1 no DDL runs (structural no-op after full validation). Phase C proves the exact canonical end state — 12/12 NOT NULL, unchanged types and attnums, exact final defaults, zero NULLs, unchanged row counts, and byte-identical Phase A fingerprints for RLS/policies/constraints/FKs/indexes/triggers/owner/ACL/non-target columns — and any failure aborts the whole transaction. Adversarially tested locally, every case in a rolled-back transaction with a canonical-state postcondition: production-like S2 succeeds with per-table data fingerprints byte-identical and omitted-column defaults flowing through; four mixed states rejected in Phase A (one-of-twelve NOT NULL; S2 with the canonical default present; S2 with an unexpected `ARRAY['x']` default; all-NOT-NULL with the default missing); a **twelve-case NULL matrix** (one disposable NULL per target) each rejected in Phase A naming the exact target, with zero persistent mutation; wrong-type (`bigint`) and generated-column metadata cases rejected; and final constraint behavior proven — omitted `synonyms` → `{}`, omitted ranks → `99`/`1`, `canonical_term` and every `user_id` required, 25/25 `not_null_violation`s across the INSERT/UPDATE-to-NULL matrix, valid inserts and updates unaffected. The application write-path audit confirmed every active insert path supplies a non-null `user_id` (client payloads under S2 guards, or the S1-guarded `safe_bulk_insert_papers`), synonym writes always supply `canonical_term`/`synonyms`, and study-type writes deliberately use the `99`/`1` defaults — no application-source change required.

**Deployment:** per C24 this migration **must be applied to the linked project after merge** (`supabase db push` per [deployment.md](deployment.md) §6), repeating the twelve aggregate zero-NULL checks immediately before pushing. Not yet applied remotely at merge time. Generated Supabase types remain deferred under C25; once deployed, the `synonyms` default restoration also converges the generated Insert-optionality of `synonym_pool.synonyms` between environments.

## 2026-07-19 — RECON-LEGACY-COLUMNS-001: empty production-only legacy columns removed

**Migration:** `20260719060025_reconcile_legacy_columns.sql` (decision C21; roadmap in [schema-reconciliation.md](schema-reconciliation.md)). **Local-only at the time of this entry — not yet applied remotely; C24 requires a separate post-merge `supabase db push` deployment task with the emptiness matrix repeated immediately before deployment.**

Drops exactly the three C21 legacy columns that exist only in production: `papers.urls`, `synonym_pool.primary_term`, `synonym_pool.variants`. The 2026-07-19 read-only re-audit of the linked project pinned their exact live metadata — `urls` **jsonb** `DEFAULT '[]'::jsonb`, `primary_term` **text** with no default, `variants` **jsonb** `DEFAULT '[]'::jsonb`; all three nullable, plain (non-generated, non-identity), storage `x`, no custom statistics/ACL/comment — and re-proved the approved emptiness: all 730 `papers` rows hold a top-level empty JSON array in `urls`, all 65 `synonym_pool` rows are SQL `NULL` in `primary_term` and empty JSON array in `variants` (full jsonb category matrices: zero SQL NULLs, JSON nulls, nonempty arrays, objects, scalars; zero total elements). The repository consumer audit (explicit projections, `select("*")` whole-row consumers, insert/update payloads, import/export pipelines, hand-written and committed generated types, RPCs, policies, triggers, both Edge Functions, Playwright helpers, Git history) and the catalog dependency inventory (`pg_depend`, constraints, indexes incl. expression/partial, extended statistics, views/rules, RLS policies, trigger definitions, other defaults/generation expressions, publication column lists, row-type-returning functions, plus a whole-word source scan of every non-catalog function/procedure body — which PostgreSQL does not dependency-track) both concluded zero consumers; the only catalog objects referencing the targets are their own two default objects. Same three-phase structure as the prior reconciliation migrations: a single three-target manifest (self-checked 3 targets / 3 distinct / 2 tables) hard-codes the audited S2 metadata; Phase A classifies exactly S1 (clean replay: all three live columns absent → structural no-op) or exactly S2 (all three present, exact metadata, full emptiness matrix, zero dependencies) and fails on any partial (1–2 present), metadata, content or dependency deviation before any DDL; Phase B (S2 only) takes ACCESS EXCLUSIVE locks on `papers` then `synonym_pool` (the mode `DROP COLUMN` requires anyway, taken directly to close the validation→DDL window — this does not make deadlocks with arbitrary concurrent transactions impossible), **repeats every classification, metadata, emptiness, dependency and function-source check under lock**, captures deterministic per-row aggregate fingerprints of all remaining data (papers excluding only `urls`; synonym_pool excluding only `primary_term`/`variants`; PK-ordered, hashes only), then runs exactly three schema-qualified **restrictive** drops — no `CASCADE`, no `IF EXISTS`, no DML of any kind, no production row updated or deleted. Phase C proves the canonical end state: all three targets gone as live columns, the live column set otherwise exactly unchanged (no fourth column removed), row counts and remaining-data fingerprints byte-identical, and policies/constraints/FKs/indexes/triggers/RLS+FORCE/owner/ACL/remaining-column definitions/public-function inventory unchanged (dropped-column tombstones and physical attnums are intentionally out of scope — canonical parity is live schema). **The drop is structurally irreversible: the columns can only ever be re-created as new columns; approved because the repeated aggregate checks prove no meaningful value exists.** Verified locally: clean replay applies all 64 migrations with an S1 no-op; a production-like S2 rollback-transaction test drops all three with byte-identical remaining-data fingerprints; and a 27-case adversarial matrix all failed safely in Phase A with zero persistent mutation — four mixed/partial states (each named in the error), fourteen content violations (nonempty/NULL/JSON-null/object/string/number-boolean per jsonb target; non-NULL and empty-string `primary_term`), four metadata violations (wrong type, unexpected default, NOT NULL, generated column), four dependency probes (view, CHECK constraint, generated-column expression, and the mandatory PL/pgSQL-function-body case caught only by the source scan), plus a restrictive-drop backstop proving a raw non-`CASCADE` `DROP COLUMN` aborts (`2BP01`) rather than removing a dependent object. Generated Supabase types remain deferred under C25; once deployed, the three linked-only generated-type fields (`urls`, `primary_term`, `variants`) disappear from the linked snapshot.

**Hardening (RECON-LEGACY-COLUMNS-001A, same migration file, still local-only/unapplied):** the migration was strengthened to close whole-row, publication and exact-metadata gaps. The S2 metadata manifest now pins and verifies each target's exact live **attnum** (`urls` 11, `primary_term` 2, `variants` 3), exact **type OID** (jsonb 3802 / text 25) and **typmod** (−1) alongside the rendered type, and asserts **zero security labels** (`pg_seclabel`, all providers) per target. A new **exact approved routine-inventory gate** runs in every state and pass: it pins the 23 public routines by a behavioral fingerprint (schema, name, identity args, result, kind, language, security-definer, volatility, strictness, leakproof, parallel, config, body MD5) that is byte-identical between a clean local replay and the linked project (`c0c14ef5…`), plus an owner/ACL fingerprint that must match one of the two audited baselines (clean-replay `1f658861…` or production `c0b444c8…`), so a whole-row consumer added, removed or changed without ever naming a target column aborts before any DDL. Explicit **whole-row idiom scans** reject any routine that mentions a target table and uses `%ROWTYPE`, `SELECT *`, a `to_jsonb`/`row_to_json`/`json(b)_agg` of a whole-row variable, or a row-type result; a companion scan rejects `SELECT *` views/matviews and any object depending on the tables' composite row type (`deptype='n'`). The **publication guard** now fails on any `FOR ALL TABLES` publication and on either target table being a member of any publication (with or without a column list), in addition to the column-list-pin check. The **preservation inventory** (captured pre-drop and re-proved byte-identical in Phase C) was expanded to include extended-statistics definitions, publication memberships, relation and column security labels, table and column comments, and every remaining column's full definition (type OID, typmod, nullability, default, generated/identity, collation, storage, compression, statistics target, ACL, comment and security labels). The adversarial suite was rebuilt on exact production geometry — the targets recreated at attnums 11/2/3 by renaming the migrated tables aside, because local `ALTER…ADD COLUMN` cannot reproduce those attnums — and re-run in full: clean replay applies all 64 migrations as an S1 no-op; the production-like S2 success drops all three with byte-identical remaining-data fingerprints while an unrelated extended-statistics object, a column comment and a CHECK constraint are all preserved; and a **34-case rejection matrix** all fails before Phase B with the database returning to canonical S1 (`CANONICAL-S1-RESTORED`) — four mixed states, fourteen content violations, six metadata violations (now including wrong attnum → "at attnum 4 (expected 11)", wrong type OID → "type OID 1009 (expected 3802)", and a **real pgsodium column security label** → "carries 1 security label(s)"), four dependency probes, three whole-row consumers (a PL/pgSQL `to_jsonb(p)` and an SQL `SELECT *` function caught by the routine-inventory gate; a `SELECT *` view caught by the per-column dependency scan), two publication probes (explicit membership and `FOR ALL TABLES`), and the restrictive-drop backstop (`2BP01`). Application validation was re-run in full: lint 0 errors, Vitest 300 passed, node typecheck passes, application typecheck unchanged at the pre-C25 baseline (48 diagnostics), build passes, Playwright 9/9, zero residual E2E artifacts. A read-only linked re-audit re-confirmed every pinned fact (attnums 11/2/3, type OIDs 3802/25/3802, typmod −1, defaults, zero security labels, no `FOR ALL TABLES` publication, neither table a publication member, 730/730 empty `urls`, 0/65 non-NULL `primary_term`, 65/65 empty `variants`, routine fingerprints `c0c14ef5…`/`c0b444c8…`) with the 63-migration ledger still Local = Remote and `20260719060025` still local-only.

## 2026-07-19 — RECON-METADATA-PARITY-001: remaining metadata and index parity (final reconciliation step)

**Migration:** `20260719162013_reconcile_metadata_parity.sql` (decision C26; roadmap item 5 in [schema-reconciliation.md](schema-reconciliation.md)). **Local-only at the time of this entry — not yet applied remotely; C24 requires a separate post-merge `supabase db push` deployment task.**

The fifth and final schema-reconciliation migration. An independent 2026-07-19 read-only re-audit (direct catalog queries on both a clean local replay and the linked project, plus generated-type comparison, effective-privilege comparison, and a full application/RPC/Edge-Function/test consumer audit) reduced the residual public-schema drift to a fully classified inventory and corrected two stale premises in the original audit: `tags.color` clean-replay default is `'#8b5cf6'` (not "absent"), and `createTag` inserts `{user_id, name}` only, so the DB default **is** used; and `study_type_pool.created_at` (NOT NULL in production, nullable locally) and the seven single-column indexes were not in the original inventory. The migration converges both a clean local replay (**S1**) and current production (**S2**) to one canonical end state (C26): drop `projects.updated_at` and its `update_projects_updated_at` trigger (no consumer reads/writes the column; the hand-written `Project` domain type is corrected in the same PR); drop the redundant `papers` `update_papers_updated_at` trigger while retaining `trg_papers_updated_at` (`set_updated_at()`, production's proven behavior — both functions set `NEW.updated_at = now()`); set the eight drifted `created_at` defaults (`keyword_exclusion_pool`, `keyword_pool`, `papers`, `projects`, `study_type_exclusion_pool`, `study_type_pool`, `synonym_pool`, `tags`) to `now()`; enforce `study_type_pool.created_at` NOT NULL; set `tags.color` default to `'#e2e8f0'`; and drop seven redundant single-column btree indexes (`idx_papers_doi`, `idx_papers_pmid`, `idx_papers_user_id`, `idx_papers_year`, `idx_projects_user_id`, `idx_synonym_pool_user_id`, `idx_tags_user_id`) superseded by production's covering composite/unique indexes and the app's user-scoped query patterns. Two items are **deliberately not changed**, evidence-backed: `papers.search_vector` — the local immutable-wrapper generation expression and production's inline `to_tsvector` form produce byte-identical `tsvector`s across a 10-row NULL/empty/punctuation/case/unicode/stopword/number/nested-jsonb corpus, so it is an approved benign textual difference (no table rewrite); and the SEC-4 default table grants — effective privileges were re-compared local-vs-linked and are consistent with the RLS-forced security model, so the diff-tool output is classified an artifact and no grant is added (`anon`/`authenticated` access is never widened to silence a diff).

Same rigor as the prior reconciliation migrations. A global state is classified via the `projects.updated_at` bellwether, and every other item is **cross-validated against that state** so any mixed or third state fails closed before any DDL. All of Phase A runs twice — pre-lock, then again under **ACCESS EXCLUSIVE** locks taken on all eight tables in one deterministic alphabetical order (the mode the DDL needs anyway, taken directly to close the validation→DDL race) — including the `study_type_pool.created_at` zero-NULL gate. Per-item guards pin exact column shape/type/default, exact trigger definitions **and enabled state** (`pg_get_triggerdef` does not encode ENABLE/DISABLE, so `tgenabled` is checked explicitly), and exact index definitions (rejecting a same-name/wrong-definition index and never dropping a unique/constraint-backed index). Phase A also captures, per table, a preservation image — RLS/FORCE/owner/ACL, policies, non-not-null constraints, indexes **minus** the seven intended drops, triggers **minus** the two intended drops, every column **minus** the intentionally-changed ones, plus row counts, order-independent remaining-data fingerprints (projects excluding the dropped `updated_at`), and the full public-function inventory. Phase B runs only the bounded convergence DDL (schema-qualified; no `CASCADE`, no `IF EXISTS`, no DML, no grants): on S1 it drops the trigger+column, the duplicate trigger, the seven indexes, sets `tags.color` canonical and `study_type_pool.created_at` NOT NULL; the `created_at` → `now()` step runs wherever the default is still `timezone('utc', now())` (S2's only non-canonical item — so production's C24 apply changes only the eight defaults, altering no stored row). Phase C proves the exact canonical end state and byte-identical preservation image, unchanged row counts and remaining-data fingerprints, and an unchanged function inventory; any failure rolls back the whole transaction.

Verified locally, every case in a rolled-back transaction with a canonical-state postcondition (`CANONICAL-LOCAL-STATE-RESTORED`, confirmed pristine after the run). Both success paths converge to byte-identical schema **and byte-identical generated types**: the clean-replay (S1) canonical types and a production-fixture→migration (S2) canonical types are identical, and both equal the linked (production) generated types except the linked-only `__InternalSupabase` client-version header — i.e. the two former type-affecting differences (`projects.updated_at`, `study_type_pool.created_at` nullability) are resolved. A 16-case adversarial suite passed: three success cases (S1 clean replay; S2 production fixture; a rows-present case proving existing `tags.color`/project values are byte-identical after convergence) and thirteen must-fail cases each rejected and rolled back — `projects.updated_at` without its trigger, wrong nullability, and an active dependent view; papers zero/three triggers, a wrong-body duplicate, and a disabled canonical trigger; an unexpected third `created_at` default and a `created_at` type mismatch; a `study_type_pool.created_at` NULL row; a wrong-definition and a wrong-predicate index; and a mixed S1/S2 state. Application validation: `npm run lint` 0 errors, Vitest **300 passed**, `npx tsc -p tsconfig.node.json` passes, `npx tsc -p tsconfig.app.json` unchanged at the pre-C25 baseline (48 diagnostics — a before/after diff shows **zero** new errors from the `Project` type correction), `npm run build` passes, Playwright **9/9** against production with clean cleanup and zero residual E2E artifacts. Post-migration `supabase db diff --linked` is explained entirely by the pending migration (eight `created_at` defaults, applied to production under C24), the approved `search_vector` textual equivalence, and the SEC-4 grant artifact — **zero unexplained statements, no unexplained type-affecting difference.**

**Deployment:** per C24 this migration **must be applied to the linked project after merge** (`supabase db push` per [deployment.md](deployment.md) §6). Not yet applied remotely at merge time. Generated Supabase types remain deferred under C25; once this migration is applied remotely and exact parity is verified, generated types become authoritative and the `TYPESCRIPT-BASELINE-001` / CI work resumes.

**Hardening (RECON-METADATA-PARITY-001A, same migration file, still local-only/unapplied):** the migration was strengthened after independent review to complete the exact-metadata guards, dependency safety, preservation inventory and routine gate. Every targeted column now carries a **complete state-specific metadata manifest** (10 columns) pinning exact type OID, typmod, rendered type, generated/identity state, collation, storage, compression, statistics target, column ACL, comment and security labels, with the only per-state differences being the audited attnum (production predates the migrations, so its physical column order — e.g. `papers.created_at` at attnum 14 vs. 16 locally, `tags.color` at 3 vs. 4 — differs and is pinned per state), the `created_at` default (`now()` vs. `timezone('utc'::text, now())`), the `study_type_pool.created_at` nullability, and the `tags.color` default. `projects.updated_at` now passes a **proactive Phase-A dependency inventory** before any DDL — `pg_depend` beyond its own default, non-not-null constraints, key/expression/predicate indexes, extended statistics, views/rules, RLS policies, other-column defaults/generation expressions, functions that consume `projects.updated_at` or the projects whole row (a precise scan that excludes the generic `set_updated_at`/`update_updated_at_column` trigger functions), composite-row-type consumers, publication column-lists, whole-table publication membership and `FOR ALL TABLES` — with the approved `update_projects_updated_at` trigger handled explicitly rather than counted as drift. The **routine-inventory gate** now pins the 23 public routines by a complete fingerprint (schema, name, identity args, result, kind, language, security-definer, volatility, strictness, leakproof, parallel, config, body md5) — behavioral `c0c14ef5…` (environment-independent) plus a full owner/ACL fingerprint matching one of the two audited baselines (clean-replay `1f658861…` / production `c0b444c8…`) — so a routine whose body is unchanged but whose volatility, security-definer flag, config, owner or ACL changed is rejected; it is captured under lock (as late as possible before Phase B) and re-proved in Phase C. The **preservation inventory** was expanded to table kind/owner/ACL/RLS/FORCE/replica-identity, policies (with roles and permissive/restrictive mode), non-not-null constraints, retained indexes (definition + unique/valid/ready/clustered/replident), retained triggers (definition + enabled + deferrability), extended statistics, publication memberships/column-lists, relation and column security labels, table and column comments, owned sequences, and every retained column's full definition — masking only the exact intentionally-changed attribute (a `created_at` default; `study_type_pool.created_at` NOT NULL; `tags.color` default) and excluding only the fully-removed `projects.updated_at`. Verified: clean replay applies all 65 migrations as an S1 no-op → canonical; the **S2 path was validated read-only against the live linked project** — all 17 Phase-A guard predicates (exact production attnums, types, defaults, nullability, trigger states, index absence, zero-NULL, routine count + behavioral + `full_s2` fingerprints) pass, proving the C24 deploy passes Phase A and that Phase B converts the eight `timezone('utc',now())` defaults to `now()`; and a **31-case adversarial matrix** all resolve correctly (13 exact-metadata violations incl. altered attnum/type-OID/typmod/generated/collation/storage/statistics-target/column-ACL/column-comment/nullability/default; 8 `projects.updated_at` dependency probes incl. view, routine body, routine returning `projects`, `%ROWTYPE`, generated-column expression, publication column-list, whole-table publication, extended statistics; 5 routine metadata-only drifts incl. volatility/secdef/config/owner/ACL with unchanged bodies; 4 preservation successes proving an unrelated extended-statistics object, a publication, and table/column comments all survive) with the database returning to canonical S1 (`CANONICAL-LOCAL-STATE-RESTORED`). Application validation re-run in full: lint 0 errors, Vitest 300 passed, node typecheck passes, application typecheck unchanged at the pre-C25 baseline (48 diagnostics, 0 new), build passes, Playwright 9/9, zero residual E2E artifacts. Index absence is backed by reproducible production evidence (`pg_stat_user_indexes`: `idx_papers_user_created` 1385 scans / `idx_papers_user_insert_order` 858 / `idx_synonym_pool_user_canonical` 117 vs. the seven bare indexes absent and unmissed; `EXPLAIN` on the doi/pmid/year contracts uses `idx_papers_user_insert_order` with the bare column as a Filter; the `*_user_id` indexes are covered by the user_id-leading unique composites via left-prefix). The stale hard-coded ledger snapshot in `deployment.md` was replaced with durable "always check `supabase migration list --linked`" guidance.

**Final review gaps closed (RECON-METADATA-PARITY-001B, same migration file, still local-only/unapplied):** three residual review items were resolved without changing any canonical decision. (1) The `projects.updated_at` **whole-row routine-consumer scan** was completed: beyond a qualified `projects.updated_at` reference or `updated_at` used against the projects table, it now rejects any routine that binds a **complete projects row** to an alias (`FROM public.projects p`), a record/`%ROWTYPE`/`SELECT * INTO` variable, a `FOR … IN SELECT * FROM public.projects` loop record, or the bare table name, and then projects, serializes or aggregates that whole row — `to_jsonb`/`to_json`/`row_to_json`/`json_agg`/`jsonb_agg`/`array_agg`, a bare `SELECT <row>` (incl. `RETURN QUERY SELECT <row>`), or `RETURN <row>` — even when `updated_at` is never named. Alias correlation keeps it precise: a routine that merely mentions projects, uses `paper_projects`, or serializes an unrelated scalar (e.g. `merge_exact_duplicates`, which uses `paper_projects` and `array_agg` over scalar subqueries) is **not** matched. (2) The full owner/ACL routine fingerprint is now enforced **state-specifically** — S1 must equal `1f658861…` and S2 must equal `c0b444c8…` (the alternate environment's image is rejected), superseding the earlier "matches one of the two baselines" acceptance; behavioral `c0c14ef5…` remains common to both states and Phase C re-proves the state-specific full fingerprint. (3) The PR description was consolidated into a single authoritative report (removing the superseded 16-case suite and synthetic-S2-fixture claims). Verified: clean replay applies all 65 migrations as an S1 no-op → canonical; S2 re-validated read-only against the live linked project (state S2, routine count 23, behavioral `c0c14ef5…`, full equals **only** `c0b444c8…`, seven bare indexes absent, no duplicate triggers, zero-NULL `study_type_pool.created_at`, all 10 manifest predicates pass, no mutation); the existing 31-case adversarial matrix still all-correct plus **14 new end-to-end cases** (8 whole-row consumers failing in Phase A before any DDL, 4 whole-row negative controls the detector does not flag, 2 cross-state fingerprint rejections) and two direct rollback-safe harnesses (a whole-row detector isolation proof — 9 positive idioms matched, 5 negative controls incl. `merge_exact_duplicates` not matched — and a cross-state predicate proof rejecting the alternate-environment fingerprint in both directions), with the database returning to canonical S1 (`CANONICAL-LOCAL-STATE-RESTORED`). Application validation re-run in full: lint 0 errors, Vitest 300 passed, node typecheck passes, application typecheck unchanged at the pre-C25 baseline (48 diagnostics, 0 new), build passes, Playwright 9/9, zero residual E2E artifacts.

## 2026-07-20 — RECON-METADATA-PARITY-001C: final reconciliation migration deployed; reconciliation complete

**Deployment of `20260719162013_reconcile_metadata_parity.sql`** (PR #156, decision C24/C26). PR #156 was merged into `main` with a regular merge commit **`4f26c85d6efb69f7a9163585e256c8a70bca50be`** (parents `6dcbd2c…` old main, `ba09509…` approved head), which auto-deployed to Vercel production (`app.paperlume.app`). The migration was then applied to the linked project exactly once via `supabase db push` — classified **S2** (production), so Phase B converged only the **eight `created_at` defaults** from `timezone('utc', now())` to `now()` (all other items already canonical in production) and Phase C confirmed the canonical end state. The aligned migration ledger is now **65** rows, all Local = Remote, last `20260719162013`. Pre/post read-only fingerprinting proved **zero object diffs and zero data diffs** across all eight touched tables (row counts unchanged: papers 730, projects 46, tags 107, keyword_pool 623, synonym_pool 65, keyword_exclusion_pool 105, study_type_pool 23, study_type_exclusion_pool 13). The post-deploy `supabase db diff --linked` residual is entirely the two approved exclusions — the benign `papers.search_vector` textual-expression difference and the SEC-4 default-grant shadow-database artifact — with zero unexplained statements. Production-backed Playwright 9/9 passed with clean cleanup and zero residual `_e2e_` artifacts. **Schema reconciliation is complete** (all five RECON tasks merged, applied remotely, and verified).

## 2026-07-21 — TYPESCRIPT-BASELINE-001: authoritative Supabase types committed; TypeScript baseline restored (completed end-to-end, PR #157 merged)

**Completed end-to-end and merged.** PR #157 was merged into `main` as a **regular merge commit `2161ba6e831bccbd0c37050f39ceb931cd1400a2`** (2026-07-21T06:27:06Z; parents `4f26c85d…` old main and approved feature head `9abd989e4d71c38e8d75ca7b67de8ab2f7553861`) — no squash or rebase, all **five** feature commits preserved and individually addressable (`4064eb2`, `f58c224`, `347b323`, `7454bde`, `9abd989`). Cumulative scope 30 files, +1608/−230; the authoritative generated-types blob on merged `main` is `97534296d6f32bc6df45abdeba76bd76afd97b5b`. No migration, no remote database mutation, no CI workflow, and no branch-protection change. With reconciliation complete, the committed `src/integrations/supabase/types.ts` was regenerated from the reconciled schema. Freshly generated **local** and **linked** `public`-schema types are semantically identical (only the linked-only `__InternalSupabase` client-version header differs), and the committed file now equals the linked output — replacing a stale partial snapshot that had omitted seven real tables (`paper_attachments`, `subscriptions`, `subscription_events`, `usage_counters`, `usage_credits`, `user_entitlements`, `user_storage_usage`), several RPC functions, and papers columns, and had modelled the jsonb array columns as `string[]`. The regeneration confirms the reconciliation results in the types: `projects` has no `updated_at`; `study_type_pool.created_at` is non-nullable; junction tables use the composite-key model; `papers.statistical_methods` is `Json`. The former application TypeScript baseline (~48 diagnostics under `tsc -p tsconfig.app.json`) was then eliminated to **0** without weakening type safety — 11 diagnostics resolved directly by the authoritative types (previously-missing RPC/table shapes) and the remainder by root-cause source fixes (typed PostgREST query-builder boundaries, a runtime-validating `parseDuplicateGroups` RPC parser, threading filter/sort params into the project/tag mutation hooks to fix optimistic-cache targeting, correcting the `PoolsContext` async signatures and the `DuplicateGroup.match_type` domain union, and stale test fixtures). Added the truthful `typecheck` / `typecheck:app` / `typecheck:node` npm scripts; `npm run typecheck` passes with 0 diagnostics for both projects (Node diagnostics were and remain 0).

Two reviewed **remediation commits within the same PR #157** (not separate PRs) then hardened the runtime type boundaries: **TYPESCRIPT-BASELINE-001A** (`7454bde`) made the duplicate-scan RPC JSON runtime-validated, enforced an **at-least-two `DuplicatePaperSet` type invariant** on duplicate groups (raw `"both"` rejected, malformed/under-two groups discarded), added **mandatory Playwright project/tag persistence assertions** (replacing an informational check that could never fail), and added focused tests proving the **project/tag active-cache-key correction** (the mutation hooks now derive the papers-list cache key from the supplied filter/sort params); **TYPESCRIPT-BASELINE-001B** (`9abd989`) replaced the first-match merge with a **connected-component-safe (union-find) duplicate consolidation** so transitive bridges collapse into one group with every paper ID globally unique, plus a fail-closed uniqueness guard at the merge mutation boundary. Final validation on the approved head: **lint 0 errors**; `npm run typecheck` **0** (application + Node); **Vitest 339 passed across 25 files**; **build success**; **Playwright mutations 9/9** against production. The exact merge commit `2161ba6e` **auto-deployed to Vercel Production** (`app.paperlume.app`) as an automatic Git deployment and reached READY; a production frontend smoke returned HTTP 200 with the app shell, and the post-deployment mutation suite again passed 9/9 with clean `_e2e_` cleanup. The `baseline/typescript` feature branch was deleted locally and remotely after the deployment reached READY. At that point `CI-BASELINE-001` was the next task and had not started; no CI workflow or branch protection existed yet — see the following `CI-BASELINE-001` entry.

## 2026-07-21 — CI-BASELINE-001: required GitHub Actions Validate workflow and main branch protection

The repository's first deterministic CI baseline. A single **`Validate`** workflow (`.github/workflows/validate.yml`; workflow name `Validate`, job and check name `validate`) runs on pull requests to `main`, pushes to `main`, and manual dispatch. On `ubuntu-24.04` with Node 22 (resolved `v22.23.1`) via `actions/setup-node` — npm download cache keyed on `package-lock.json` — it runs, as separate non-suppressed steps: `npm ci`, a tool-version report, `npm run lint`, `npm run typecheck` (application + Node projects), `npm test` (Vitest) and `npm run build`. The production build receives inert public placeholders for the two required `VITE_` variables (`https://example.supabase.co` / `ci-placeholder-publishable-key`); the client env validator only needs non-empty build-time values, so no real project is contacted. Security posture: read-only workflow token (`permissions: contents: read`), no repository secret referenced, no `pull_request_target`, no shell interpolation of untrusted PR text, official actions only pinned to full commit SHAs (`actions/checkout` v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/setup-node` v7.0.0 `820762786026740c76f36085b0efc47a31fe5020`); the workflow cannot deploy or mutate GitHub or Supabase state. **Playwright is deliberately excluded** — the E2E suite is production-backed and no isolated staging project exists, so it must not run in CI and is not a required check. The initial run surfaced one genuine CI-portability issue — `npx tsc --version` before `npm ci` fetched an unrelated package on a clean runner — fixed by reporting tool versions after install so `npx tsc` resolves the project's TypeScript.

`main` is protected (classic branch protection) to require the exact **`validate`** check, bound to the GitHub Actions app, with strict/up-to-date checking. Administrators are included; pull requests are required with **zero** human approvals (no code-owner review, no last-push approval, no signed-commit or linear-history requirement); conversation resolution is required; force pushes and branch deletion are disabled. **Regular merge commits remain allowed** and **Vercel is not a required check**. Because the check is required under strict mode, a PR is not mergeable while its `validate` check is pending or failing on the current head and becomes eligible only after that exact check succeeds on the latest pushed commit — with no human approval or administrator bypass involved.

The first real workflow run (event `pull_request`) passed every step: `npm ci` from the lockfile (508 packages; npm cache populated then saved), lint 0 errors (pre-existing warnings only), `npm run typecheck` 0 diagnostics (both projects), **Vitest 339 passed across 25 files**, and a successful production build. No migration, no database mutation, no Supabase command, no Edge Function deployment, and no manual Vercel deployment occurred; the authoritative generated-types blob is unchanged (`97534296d6f32bc6df45abdeba76bd76afd97b5b`). This fulfils decision C25's CI → branch-protection tail.

## 2026-07-24 — PRODUCT-DIRECTION-RESET-001: launch work paused; feature development becomes the active priority (documentation only)

A documentation-only product-direction change recording owner decision **C27**: public-launch and commercial-launch **implementation** are paused and are no longer on the active critical path, and the active engineering priority returns to product feature and workflow development (new features, completing incomplete user workflows, improving existing functionality). Owner-side Paddle Sandbox setup is no longer described as the immediate next task in any authoritative current-state document. Commercialization is **paused, not cancelled**: the already-implemented entitlement, quota, subscription, usage and storage infrastructure and its security controls are **preserved**, and C17/C18 (Paddle as the future Merchant-of-Record provider) remain the approved future billing direction. The updated Markdown documents are `README.md`, `docs/start-here.md`, `docs/owner-decisions.md` (new C27 row + paused §2/§3 framing), `docs/decisions-and-triggers.md` (new C27), `docs/commercial-architecture.md`, `docs/quotas-and-pricing.md`, `docs/store-launch-checklist.md`, and this entry. No application code, test, package, TypeScript configuration, database, migration, CI configuration, branch-protection, or deployment configuration changed. No manual Vercel action (deploy, promotion, rollback, or redeploy) and no Production mutation occurred; the PR's automatic Vercel Preview was the normal repository integration behavior and represents no product or Production change. The generated-types blob is unchanged (`97534296d6f32bc6df45abdeba76bd76afd97b5b`). The next task is a focused product-feature and incomplete-workflow audit (planning only; no feature selected or implemented in this change).

## 2026-07-24 — PROJECT-TAG-SELECTOR-UX-001: dashboard Project/Tag filters become searchable multi-select; long-name overflow fixed (application only)

The Papers dashboard **Project** and **Tag** filters were converted from single-value Radix `Select` controls into **searchable multi-select** controls (new reusable `SearchableEntityMultiFilter`, built on the existing Popover + cmdk `Command` primitives). Each category now accepts zero, one or many selections with an in-dropdown case-insensitive substring search, per-item toggle, visible selected state, clear-all, keyboard accessibility, and a bounded trigger that shows `All Projects`/`All Tags` (zero), the single name truncated with a full-name `title`/`aria-label` (one), or a compact `N Projects`/`N Tags` count (many) — long names no longer wrap or overflow the fixed-width trigger. **Filtering semantics:** selections **OR within** each category (a paper matches if it belongs to at least one selected Project / has at least one selected Tag), resolved by a single bounded `.in(...)` junction query per category with deduplicated paper IDs; categories continue to **AND across** each other and with keyword/search/year filters, preserving the existing four-state (`null`/`undefined`/`[]`/resolved) intersection contract. Dashboard filter state changed from `selectedProjectId`/`selectedTagId` scalars to `selectedProjectIds`/`selectedTagIds` arrays; React Query junction keys are canonicalized (deduped + sorted) so selection order never spawns redundant cache entries.

Saved filter-presets were upgraded from payload **version 1** (scalar `selectedProjectId`/`selectedTagId`) to **version 2** (`selectedProjectIds`/`selectedTagIds` arrays). Existing version-1 presets still load: `parsePresetPayload` reads them via a retained v1 schema and normalizes them to v2 **in memory** (`null` → `[]`, `"id"` → `["id"]`); a legacy preset is persisted as v2 only when the user explicitly re-saves or updates it. Stale references are dropped **partially** (each missing Project/Tag ID is removed individually; valid siblings are kept) with an accurately-pluralized skip toast, and preset dirty-state comparison treats the Project/Tag arrays as order-insensitive sets. **No database migration and no remote Supabase mutation** were required — `filter_presets.payload` is JSONB, so the payload-version change is schema-transparent; no automatic background DB rewrite occurs. The generated-types blob is unchanged (`97534296d6f32bc6df45abdeba76bd76afd97b5b`). The separate Import-continuation bug (Import Results Summary hiding the assignment controls) is **intentionally out of scope** and remains the next remediation task, `IMPORT-CONTINUATION-WORKFLOW-001`.

## 2026-07-24 — PROJECT-TAG-MATCH-MODE-001: independent Any/All match modes for the dashboard Project and Tag filters (application only)

Each of the dashboard **Project** and **Tag** searchable multi-select filters (from PROJECT-TAG-SELECTOR-UX-001) gained an **independent Any/All match mode**, surfaced as an accessible in-dropdown segmented control (single-mode Radix `ToggleGroup`, `role="radio"` per option, category-specific `aria-label` descriptions) that appears only once two or more items are selected. The closed trigger shows the active mode exactly once for multi-selections (`2 Projects · Any`, `3 Tags · All`); zero- and one-selection triggers are unchanged (Any/All is a logical no-op below two items). The two modes are fully independent — changing one never affects the other — and there is **no** global cross-category OR: Projects and Tags remain ANDed with each other and with keyword/search/year/study-type/notes filters.

**Filtering semantics.** State gained `projectMatchMode`/`tagMatchMode` (`"any" | "all"`, default `"any"`), with guarded setters, in `useFilterState`. `"any"` is the OR-union shipped previously; `"all"` requires membership in **every** selected member. Each category runs exactly **one deterministic paginated junction-query pipeline per active category, never one query per selected Project or Tag** — selecting the entity ID column too (`paper_id, project_id` / `paper_id, tag_id`). The pipeline pages through PostgREST via `src/lib/fetchAllPages.ts` under a **stable composite ordering** (`.order("paper_id").order("project_id")` / `.order("tag_id")`, both ascending) so offset/range pages are contractually stable — rows cannot shift, duplicate, or drop across page boundaries; no arbitrary total-row ceiling is imposed. All raw pages are **concatenated before** the pure helper `resolveJunctionPaperIds(rows, selectedIds, mode)` in `src/lib/filterSets.ts` runs **once** on the complete set: Any unions matching papers (deduped); All groups rows by paper and includes a paper only when its count of **unique** matched selected entities equals the number of unique selected IDs, so duplicate junction rows cannot inflate the count, unselected rows are ignored defensively, and a cross-page membership is resolved correctly. React Query keys include the mode (`junctionQueryKey`), so Any and All never share a cache entry while order-insensitive selections still reuse one; the four-state (`null`/`undefined`/`[]`/resolved) contract is preserved and a page-fetch failure surfaces as the query's error state rather than a partial success. Emptying a category (clear or deselecting the last member, or a global Clear) resets that category's mode to `"any"`, upholding the "no selection ⇒ Any" invariant. **No RPC was added, and no migration, schema change, or remote Supabase action occurred.**

Saved filter-presets were upgraded from payload **version 2** to **version 3**, adding `projectMatchMode`/`tagMatchMode` (parsed with a strict enum — corrupted mode values fail the schema and the row is dropped). Backward compatibility is read-only: a retained **version-2** schema and the existing **version-1** schema both normalize forward to v3 **in memory** with both modes defaulting to `"any"` (the exact semantics those presets had when saved); a legacy preset is persisted as v3 only when the user explicitly re-saves or updates it. On load, each category's saved mode is restored when at least one valid selected ID remains after the stale-reference guard, and normalized to `"any"` when every selected ID in that category was stale (independently per category). Preset dirty-state compares the two modes exactly (scalars), so an Any↔All change reads as dirty while ID reordering does not. **No database migration and no remote Supabase mutation** were required — `filter_presets.payload` is JSONB, so the payload-version change is schema-transparent; no automatic background DB rewrite occurs. The generated-types blob is unchanged (`97534296d6f32bc6df45abdeba76bd76afd97b5b`). The separate Import-continuation bug remains the next remediation task, `IMPORT-CONTINUATION-WORKFLOW-001`.

## 2026-07-24 — IMPORT-CONTINUATION-WORKFLOW-001: Add Papers no longer dead-ends after an import; continuous multi-batch importing (application only)

The Add Papers dialog (`src/components/papers/AddPaperDialog.tsx`) previously hid the Project/Tag **Assign on Import** controls once an import completed and left the completed identifier input and its Import action in place, so the only way to start another batch was to close and reopen the dialog. Both the **identifier-import** and **file-import** flows now transition into an explicit continuation state instead of dead-ending.

- **Identifier-import result summary no longer dead-ends the workflow.** In the completed state the `Import Results Summary` is shown together with the Project/Tag assignment controls; the source textarea and its `Import N Papers` action are hidden, and a primary **Import More** action replaces them.
- **File-import result summary no longer dead-ends the workflow.** In the completed state `File Import Results` is shown together with the assignment controls and a primary **Import Another File** action; the previously parsed file's Import action is not rendered.
- **Project/Tag assignment controls remain available for the next import.** The shared selector is rendered in both states by one in-component `renderAssignSection(context)` (no duplicated Project/Tag selector implementation); after completion it uses the heading **"Assignments for next import"** with the helper text "These selections apply to the next batch, not the completed import."
- **Completed-run and next-run semantics are explicitly distinguished.** Assignments captured when an import starts apply to that run (unchanged `useBulkMutations` behavior); post-completion selections configure only the next run. Changing selections while a summary is shown invokes no import or database call, and there is no "apply to imported papers" action — inserted paper IDs are never returned to the dialog.
- **`Import More` resets identifier-run state only** (`bulkInput`, `bulkRunning`, `bulkProgress`, `bulkResults`) and returns focus to the textarea; **`Import Another File` resets file-run state only** (`parsedFile`, `fileName`, `fileImportRunning`, `fileImportComplete`, `fileImportProgress`, file drag state) and returns focus to the dropzone. Neither closes the dialog, invokes an import callback, or issues a database request.
- **Assignment selections persist across continuation and tab changes**; only a full dialog **close still resets everything** (input, results, parsed file, manual form, Project/Tag selections, active tab back to Import IDs).
- **Accidental re-import of the completed identifier batch is prevented**: the Import action is rendered only in the ready/runnable state, and `handleBulkImport` has a defensive guard that no-ops in the completed state until `Import More` returns to the ready state. A file import that throws no longer marks a partial run complete (completion is set only after the callback resolves), so the parsed file and selections survive a failed run.
- Bounded accessibility corrections on the touched controls: the icon-only badge remove buttons gained category-specific labels (`Remove project <name>` / `Remove tag <name>`), and the continuation actions carry meaningful labels.

A new focused Vitest suite (`src/components/papers/__tests__/AddPaperDialog.test.tsx`, 16 cases) covers both continuation workflows, preserved selections, second-run options, the full close reset, running-state safety, and that post-completion selection changes invoke no callback. **No callback-contract change** (the public `onBulkImport`/`onFileImport`/`onSubmitManual` signatures are unchanged and still never return inserted IDs), **no `useBulkMutations` or RPC semantic change, no schema migration, no remote Supabase action, no generated-type change** (blob remains `97534296d6f32bc6df45abdeba76bd76afd97b5b`), and **no CI or branch-protection change**. `Dashboard.tsx` and `useBulkMutations.ts` were not modified. The product-feature audit, `PRODUCT-FEATURE-AUDIT-001`, remains the next task.

## 2026-07-24 — PFA-C01-AI-QUOTA-UX-001: read-only AI quota status RPC (owner-selected feature)

**Migration:** `supabase/migrations/20260724120000_add_ai_quota_status_rpc.sql` — additive, one new function, no table/policy/quota changes.

- **Function:** `public.get_ai_quota_status(p_user_id uuid)` — `RETURNS TABLE(allowed, reason, plan, plan_status, period_type, used, quota, remaining, reset_at)`.
- **Read-only:** `LANGUAGE plpgsql STABLE SECURITY DEFINER`. Performs **no** INSERT/UPDATE/DELETE/lock/consume/refund and **does not create a missing counter row** (a missing counter is treated as `used = 0`, `remaining` clamped to ≥ 0). It is the read-side companion to the write-side `consume_ai_quota`/`refund_ai_quota` RPCs (`20260521020000`) and mirrors their bucket selection (monthly when `ai_monthly_quota > 0`, else lifetime, else unavailable).
- **S1 ownership guard:** raises `Unauthorized: user mismatch` unless `p_user_id` is non-null, `auth.uid()` is non-null, and `p_user_id = auth.uid()`.
- **Grants:** `EXECUTE` revoked from `PUBLIC` and `anon`; granted only to `authenticated`.
- **No client SELECT on `usage_counters`:** this migration does **not** add any policy to `usage_counters` and does not weaken its `FORCE ROW LEVEL SECURITY`. Quota usage is exposed **only** through this SECURITY DEFINER RPC — honoring the decision recorded in `20260521010000_add_entitlement_usage_schema.sql`. The client never reads `usage_counters` directly.
- **Enforcement boundary unchanged:** the server (`analyze-paper` + `consume_ai_quota`) remains authoritative; this function is advisory display only and can be momentarily stale.

**Local verification (no remote DB):** the migration was replayed into a **local** Supabase stack (`supabase db reset`, aligned ledger of 66 migrations) and validated with a bounded local SQL procedure (13 assertions): own-user lifetime/monthly reads and UTC reset boundary; cross-user rejection (S1); `anon` execute denied; null-`auth.uid()` rejected; read-only + idempotent across repeated calls; missing-counter → `used 0` with no row created; exhausted → `remaining` clamped to 0; inactive and missing entitlements return explicit non-success; and a positive check that a direct client `SELECT` on `usage_counters` is denied. No permanent DB-test framework was added.

**Frontend (companion, same task):** `src/hooks/useAiQuota.ts` (read-only status hook), `src/lib/analyzeError.ts` (pure structured-`402` parser + non-commercial message formatter), `src/components/papers/AiQuotaIndicator.tsx` (header indicator; fails soft), `src/hooks/usePaperAnalysisActions.ts` (single-paper specific quota message + no update on `402`; bulk stops after the first authoritative `402` and reports unattempted papers), `src/lib/queryKeys.ts` (quota query key), and `src/pages/Dashboard.tsx` (wiring). Quota-query synchronization: the single-paper path invalidates only when the Edge Function was actually invoked (a pre-invoke failure such as an abstract-fetch rejection does not); the bulk path invalidates once after the whole run completes. **Quota transparency only — no checkout/paywall/upgrade path; C27 unchanged.**

**Generated types:** `src/integrations/supabase/types.ts` regenerated locally (`supabase gen types typescript --local --schema public`) to add `get_ai_quota_status`; blob `97534296d6f32bc6df45abdeba76bd76afd97b5b` → `43eb1a939070b288d547bdb58e1e393c768814f3`. Not hand-edited (only a trailing blank line normalized to satisfy `git diff --check`).

**Deployment status:** the migration is **committed but NOT applied remotely** while the PR is under independent review. Because the frontend depends on the new RPC, the deploy sequence must **apply this additive migration before** the frontend merge auto-deploys (`supabase db push` per `deployment.md`). No remote Supabase action, no Edge Function change/deploy, and no Gemini/Production access occurred in this task.

## 2026-07-25 — PFA-C01-AI-QUOTA-UX-001A: correct AI quota workflow edge cases (application + docs only; same PR #166)

Frontend-only correction commit on `feat/pfa-c01-ai-quota-ux`. The approved read-only RPC migration `20260724120000` is **unchanged** (signature, S1 guard, `SECURITY DEFINER`, fixed `search_path`, read-only behavior, grants/revokes, bucket selection, and absence of client `usage_counters` access all preserved). No remote DB action, no Edge Function change/deploy, no Gemini/Production access.

- **Single-analysis failure boundary restored.** `handleAnalyzePaper` now wraps the whole operation (`fetchAbstract` → `invoke` → merge → `updatePaper`) in one `catch`. A `fetchAbstract` rejection no longer leaks a rejected promise: it shows one generic destructive `AI Analysis failed` toast (original message preserved), never invokes `analyze-paper`, never updates, and always clears `analyzingPaperId`. Quota is invalidated **only** when the Edge Function was actually invoked.
- **Exactly one bulk quota notification.** The prior double-toast (one inside the loop + one summary) is replaced by a single post-run notification combining the authoritative parsed-`402` allowance/reset detail with the run accounting. No billing/upgrade language.
- **Complete bulk accounting.** The quota-denied paper is counted as **failed**; papers after it are **not attempted**. Invariant `successCount + failCount + unattempted === total` holds (e.g. 1 analyzed / 1 failed / 1 not attempted for a 3-paper run whose 2nd paper hits the wall).
- **Strict `402` validation.** `parseAnalyzeError` returns `quota_exceeded` only when `details` is an object with finite non-negative `used`/`quota`/`remaining`, `period_type ∈ {monthly, lifetime, null}`, and string-or-null `reset_at`/`plan`. Malformed or incomplete payloads fall back to the generic message — a missing/malformed `details` is **never** treated as an authoritative zero-quota response.
- **UTC reset dates.** New shared `formatResetDate` renders `reset_at` as its UTC calendar date (so `2026-08-01T00:00:00Z` is Aug 1, not a timezone-shifted Jul 31) and fails soft on invalid input; reused by `formatQuotaExceededMessage` and `AiQuotaIndicator`.
- **Neutral unavailable wording.** When `period_type` is null (no active AI bucket), the quota message says "AI analysis is currently unavailable." instead of describing a nonexistent "lifetime" allowance.

**Tests:** `analyzeError` 12 → 25 (strict-validation fallbacks, valid lifetime/monthly/zero, UTC `formatResetDate`, neutral wording), `usePaperAnalysisActions` 15 → 17 (single fetch-rejection boundary, first-paper `402`; the mid-run `402` test now asserts exactly one quota toast and the full count invariant). Full suite green; lint/typecheck/build clean.

**Generated types:** unchanged in this correction (the migration did not change, so no regeneration was required). Investigation of the earlier `__InternalSupabase.PostgrestVersion` drop: local Supabase CLI is **2.108.0**; `supabase gen types typescript --local` with this version omits that non-functional PostgREST-version hint that `main` carried (`"14.4"`), while still emitting the harmless `Omit<Database, "__InternalSupabase">`. This is a generator-version/source artifact, not a schema change; `typecheck`/`build` pass without it. Per task constraints the linked/Production project was **not** used for generation and generated types were **not** hand-edited, so the honest local output stands.

## 2026-07-25 — PFA-C01-FINAL-RECONCILIATION-001: PFA-C01 deployed to Production + migration-history label repair (deploy + docs only)

Finalizing entry for PFA-C01. This makes the chronology explicit; the prior `20260724120000` and `20260724120000A` entries above are unchanged.

- **Production project:** `lioxtgiputfniqbktcsz` (academic-papers-index).
- **Migration applied:** the approved additive migration `20260724120000_add_ai_quota_status_rpc.sql` was applied to Production on **2026-07-25**. Schema result verified by read-only inspection: `public.get_ai_quota_status(uuid)` is deployed — `SECURITY DEFINER`, `STABLE`, `search_path = public`, S1 `auth.uid()` guard, `EXECUTE` granted only to `authenticated` (revoked from `PUBLIC`/`anon`); `usage_counters` still `FORCE ROW LEVEL SECURITY` with **no** client SELECT policy; `consume_ai_quota` / `refund_ai_quota` unchanged.
- **PR #166 merge commit:** `fb876c8b6020de83d23ce2877effa0881ed5c4e4` (regular merge commit; second parent = approved head `adaa1d2b3d62de2f34e9b24c6f325704e61be48e`).
- **Merged-main CI:** the `push`-triggered `Validate / validate` run for the merge commit succeeded (Lint / Typecheck / Unit & integration tests / Production build).
- **Vercel:** the automatic Git-integrated **Production** deployment for the merge commit is Ready on `app.paperlume.app` (no manual deploy/promote/rollback).
- **Migration-history label repair.** The migration was originally applied via the Supabase MCP `apply_migration` tool during the deploy step, which recorded an auto-generated history version `20260725054400` (current-timestamp) instead of the canonical file version `20260724120000`. This was reconciled with the linked Supabase CLI:
  - `supabase migration repair --status applied 20260724120000` → `Repaired migration history: [20260724120000] => applied`
  - `supabase migration repair --status reverted 20260725054400` → `Repaired migration history: [20260725054400] => reverted`
  - After repair, `supabase migration list --linked` shows **Local = Remote** through `20260724120000` (66 aligned rows); `20260725054400` no longer appears on either side.
- **Scope of the repair:** migration-history **metadata only**. No migration SQL was re-executed, no `supabase db push`, no function drop/recreate, no manual edit of `supabase_migrations.schema_migrations`. **No Edge Function, quota value, table, policy, RLS object, or user/application data changed.**

## 2026-07-25 — OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001: internal owner/manager access + AI quota exemption (LOCAL-ONLY — under review)

**Migration:** `supabase/migrations/20260725090000_add_internal_access_and_ai_quota_exemption.sql` — one additive migration (two sections). Timestamp strictly later than the aligned baseline `20260724120000`.

**Status: LOCAL-ONLY — NOT applied remotely.** Created and verified on a clean local replay (`supabase db reset --local` → 67 migrations) as part of the implementation PR `feat: add owner access and Gemini quota monitoring`. **No `supabase db push`, no MCP apply, no remote Supabase mutation, no migration-history change on the linked project.** Remote application is a later, separately-authorized deployment step (see deployment ordering below and `deployment.md`).

- **Part A — internal access:**
  - **`public.internal_user_access`** — server-only role model: `user_id` PK → `auth.users`, `role text` CHECK (`owner`|`manager`), `ai_quota_exempt boolean NOT NULL DEFAULT false`, `created_by`, `created_at`/`updated_at` (canonical `update_updated_at_column` trigger). **ENABLE + FORCE RLS with NO client policy** (server-only, same posture as `usage_counters`); no email / credential / secret / billing column.
  - **`public.get_current_user_access()`** — `STABLE SECURITY DEFINER`, fixed `search_path = public`, **no parameter** (derives the caller from `auth.uid()`; rejects null auth; cannot inspect another user). Returns `role`/`is_internal`/`can_view_provider_quota`/`ai_quota_exempt`/`plan`/`plan_status`/`premium_taxonomy_enabled`/`labs_team_enabled`. Ordinary users (no row) default to role `user`. `EXECUTE` revoked from `PUBLIC`/`anon`, granted to `authenticated`.
- **Part B — AI quota exemption:**
  - **`consume_ai_quota`** (signature unchanged) — an `ai_quota_exempt` user is always allowed (`reason = 'quota_exempt'`), never blocked at the cap, still atomically increments the correct bucket (race-safe; S1 guard unchanged).
  - **`refund_ai_quota`** (signature unchanged) — mirrors the exempt bucket selection (incl. lifetime fallback) so exempt usage is reversed from the same bucket; still floored at 0.
  - **`get_ai_quota_status`** — **additive `is_exempt boolean`** column (DROP+CREATE for the return-type change); exempt users get `allowed=true`/`reason='quota_exempt'` with usage still visible. Non-exempt output is bit-compatible except for the additive column. Grants re-affirmed.
  - Internal role is separate from the commercial plan; runtime authorization is UUID/role-based, never email-based (decision **C28**).
- **Owner bootstrap row is NOT in this migration.** The Production owner grant (`internal_user_access` row + Pro-baseline entitlement for the resolved UUID of the owner account) is a separate, bounded, explicitly-authorized deployment-time transaction — see `deployment.md`. This keeps an environment-specific email out of a migration that runs in every environment.

**Edge Functions (repo-only; NOT deployed):** new `get-gemini-provider-quota` (owner/manager-gated via `get_current_user_access`; server-side Google Cloud Monitoring `monitoring.read`; fails soft; never leaks credentials/tokens/raw Google bodies) with a `supabase/config.toml` entry (`verify_jwt = false`); `analyze-paper` centralizes the model string (Part D) and adds structured provider-error classification with neutral user wording (Part F) — no prompt/schema/retry/timeout/generation change, best-effort refund preserved, provider limits never converted to a Paperlume 402. Pure normalization/classification/model helpers live in `supabase/functions/_shared/` and are Vitest-covered without a Deno runtime.

**Local DB verification:** `supabase/tests/owner_access_and_quota_verification.sql` — one bounded, self-rolling-back transaction asserting all 17 required role + quota cases (role resolution, no direct table read/insert/update by clients, anon/null-auth rejection, Free 15-lifetime + Pro monthly caps unchanged, exempt allowed-beyond-cap + increment + same-bucket refund, missing/inactive safety, `is_exempt` reported, no negative usage, no email-based role check). Passes on a clean local replay. No pgTAP framework added.

**Generated types:** `src/integrations/supabase/types.ts` regenerated from the **local** DB (`supabase gen types typescript --local --schema public`); adds `internal_user_access` + `get_current_user_access` and the additive `is_exempt` on `get_ai_quota_status`. Blob `43eb1a939070b288d547bdb58e1e393c768814f3` → `30f0137ab42c7af8fa97d6c26cff0de71610c07a`. Not hand-edited (only the generator's trailing blank line normalized for `git diff --check`); the linked/Production schema was not used for generation.

**Deployment ordering (later, each Production mutation separately authorized):** approve exact PR head → owner configures/enables Google Monitoring + narrowly-privileged service account (`roles/monitoring.viewer`) + credential → `supabase db push` (this migration) → bounded owner UUID/role/entitlement bootstrap → set Google Edge secrets → deploy `get-gemini-provider-quota` (and `analyze-paper` since it changed) → verify role security + provider data → merge exact head → verify merged-main CI + Vercel Production → owner-account smoke test.

### 2026-07-25 — OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001A: provider-monitoring + runtime-UX corrections (same PR #168)

A single correction commit `fix: correct Gemini quota monitoring edge cases` on the same branch. **The migration `20260725090000` is UNCHANGED** (no DB defect surfaced) — approved internal-role architecture, RLS posture, quota-exemption RPCs, `is_exempt`, C28, and the bootstrap design are all preserved. Still local-only; no remote migration, no owner grant, no secret, no Edge deploy, no Google/Gemini call. Generated types unchanged (blob `30f0137ab42c7af8fa97d6c26cff0de71610c07a`). Corrections (all in Edge helpers / Edge functions / client, with expanded Node-Vitest coverage):

- **One metric type per Monitoring request** — the request plan now issues a single-metric `timeSeries.list` per type (Monitoring rejects OR-ed types), page-followed, results combined after parsing. Extracted into a pure/DI request-plan module.
- **Correct minute aggregation** — minute usage is the newest **complete 60-second bucket** (60s DELTA alignment over a short lookback), never a multi-minute sum; null when no complete bucket; daily still sums over the Pacific day.
- **DST-safe Pacific boundary** — a pure helper resolves midnight America/Los_Angeles via a wall-time→UTC fixpoint (correct through spring-forward/fall-back), not by subtracting wall-clock elapsed time.
- **Structured provider-500 client parsing** — `parseAnalyzeError` recognizes the `analysis_unavailable` body (`provider_rate_limit`/`provider_unavailable`/`malformed_response`/`unknown`); single analysis shows the neutral message, bulk counts it as a non-terminal failure; a provider 429/403/5xx is never a Paperlume 402.
- **Authoritative exempt indicator** — "Unlimited" only when `isExempt && allowed && reason === "quota_exempt"`; role-neutral wording; inactive/missing entitlement renders unavailable even if `isExempt` is set. `useCurrentUserAccess` also clamps `aiQuotaExempt` behind `isInternal`.
- **No fabricated blocked attempts** — the card renders `—` for a null `exceededAttempts` (never `0`).
- **Credential-cache consistency** — the OAuth token cache is keyed by a non-sensitive credential identity (email + project + private-key SHA-256 fingerprint); the response cache by project + model. A rotated credential is used on the next invocation (no stale reuse); the raw key is never a cache key. `deployment.md §13.6/§13.7` updated to match.

### 2026-07-25 — OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001B: Monitoring alignment + cache-identity corrections (same PR #168)

A single correction commit `fix: correct Gemini Monitoring alignment` on the same branch (sixth commit). **The migration `20260725090000` is UNCHANGED** (no DB defect surfaced) — the internal-role architecture, RLS posture, quota-exemption RPCs, `is_exempt`, C28, and the bootstrap design are all preserved. Still local-only; no remote migration, no owner grant, no secret, no Edge deploy, no Google/Gemini call. Generated types unchanged (blob `30f0137ab42c7af8fa97d6c26cff0de71610c07a`). Corrections (all in Edge helpers / Edge function / tests, with expanded Node-Vitest coverage):

- **Correct Monitoring aligner** — minute-window DELTA usage/exceeded now use `perSeriesAligner = ALIGN_SUM` (`alignmentPeriod = 60s`) to total a count within a bucket; `ALIGN_DELTA` is never requested for any metric; GAUGE `/limit` metrics are fetched unaligned and their newest point is selected. The chosen aligner is explicit in the pure request contract (`TimeSeriesRequest.perSeriesAligner`), serialized verbatim by a pure query-parameter builder that Vitest asserts.
- **Synchronized minute buckets** — usage/exceeded values combine only across the newest `interval.endTime` bucket that **every** contributing series shares; values from different minutes are never cross-summed and an absent/forming series is never treated as zero. When no common complete bucket exists, the value is null; a single-series dimension reduces to its own newest complete bucket.
- **Credential-aware response cache** — the response-cache identity now includes the full credential (project + configured model + service-account email + private-key SHA-256 fingerprint); the fingerprint is computed before the cache lookup, so a rotated key / changed service account misses the cache and is exercised on the next invocation. The raw key is never an identity or cache key.
- **Pagination integrity** — page-following now throws when a `nextPageToken` still remains at the safety bound (converted to the bounded `unavailable` result upstream), so partial data is never presented as complete; a large valid `pageSize` reduces unnecessary pagination.
- **Incidental fix** — removed stray NUL bytes that had been embedded (as identity separators) in `providerCache.ts`; the separators are now plain spaces. Behavior is equivalent (identities remained distinct) but the source is now clean text.
- `deployment.md §13.6/§13.7` updated to match (ALIGN_SUM, synchronized buckets, full-credential response-cache identity, pagination-overflow fail-soft). New test totals: `npm test` 635 passed / 41 files.

### 2026-07-26 — Staged Production deployment of OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001 (through migration + owner bootstrap)

Under individually-authorized steps, the following were executed against Production project `lioxtgiputfniqbktcsz` / the Gemini Google Cloud project:

- **Google Cloud:** enabled `monitoring.googleapis.com` and `iam.googleapis.com` (Google auto-enabled the `telemetry`/`iamcredentials` dependencies); created a narrowly-privileged Monitoring service account; granted it **only** `roles/monitoring.viewer` (unconditional); created one JSON key.
- **Supabase Edge secrets:** set `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_MONITORING_CLIENT_EMAIL`, `GOOGLE_MONITORING_PRIVATE_KEY` from that key (local key copy securely deleted). `GEMINI_MODEL` intentionally left unset. Setting secrets re-provisioned existing functions (secret propagation only): `fetch-paper-metadata` v9→**v10**, `analyze-paper` v13→**v14**, **code bundles unchanged** (pre-PR code still deployed).
- **Migration `20260725090000` applied to Production** (`supabase db push --linked`); ledger aligned; live schema exposes `internal_user_access`, `get_current_user_access`, and the additive `is_exempt` on `get_ai_quota_status`. Generated types in the repo are unchanged (privilege/DDL matched the local blob).
- **Owner bootstrap completed and verified** (bounded serializable transaction): owner internal role (`ai_quota_exempt = true`, `created_by = NULL`) + Pro-baseline entitlement; usage history preserved; no subscription/billing identity; the read-only RPCs return the expected owner projection.

**Not deployed:** `get-gemini-provider-quota` and the PR version of `analyze-paper` remain undeployed; PR #168 is unmerged.

### 2026-07-26 — OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001L: internal-access grant hardening (same PR #168, local-only)

Additive **privilege-only** migration `20260726120000_harden_internal_user_access_grants.sql` — **local-only, not yet applied to Production; awaiting independent approval.** The already-applied migration `20260725090000` is **unchanged** (blob `7f5a3222d0c5a60d004e943c4e4af5c65ffaa73e`).

`public.internal_user_access` was already default-deny (ENABLE + FORCE RLS, zero policies) — no roster exposure was demonstrated — but it still carried Supabase's default client table grants at the object-permission layer (identical to `usage_counters`). This migration, as **defense in depth**, `REVOKE`s all direct privileges from `PUBLIC`, `anon`, and `authenticated`, and re-affirms `service_role` CRUD. No schema shape, function body, RLS policy, owner row, entitlement, default-privilege, or `usage_counters` change; `get_current_user_access()` keeps its `authenticated` `EXECUTE` grant. Local `supabase db reset` replays cleanly and the SQL verification suite now covers **18** cases (added case 18: direct client table/column privileges revoked for PUBLIC/anon/authenticated, `service_role` CRUD retained, RPC EXECUTE boundary intact). Generated types unchanged (privileges do not affect type shape). Deployment order: apply `20260726120000` (`supabase db push`) alongside the remaining function deploys — see `deployment.md §13`.

### 2026-07-26 — Current Production state + OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001Y provider-quota deferral (C29, repository-only)

Chronological update superseding the "Not deployed / awaiting approval" notes in the two entries immediately above. As of 2026-07-26:

- **Both additive migrations are applied in Production** (`lioxtgiputfniqbktcsz`): `20260725090000` and the grant-hardening `20260726120000`. The ledger is aligned through `20260726120000` — **68 rows**, Local = Remote. No schema change was made by 001Y.
- **Edge Functions deployed:** `fetch-paper-metadata` **v10**, `analyze-paper` **v15**, `get-gemini-provider-quota` **v3**. The owner bootstrap is complete and verified.
- **001Y is a repository-only change (decision C29):** the manager-facing Gemini provider-quota **dashboard is deferred** during the Gemini Free Tier development phase (Google Cloud billing intentionally disabled). The frontend provider-quota card, fetch hook, client library, their frontend-only tests, and the orphaned `geminiProviderQuota` query key were removed; the deployed v3 function and shared backend monitoring modules are **retained as deferred infrastructure** (unchanged blobs). **No migration was added, changed, or applied by 001Y; no remote database, secret, Edge deploy/invocation, or Google/billing/IAM mutation occurred.** Generated types unchanged. See decision **C29** in [decisions-and-triggers.md](decisions-and-triggers.md) and the current-state callout in [deployment.md §13](deployment.md).

### 2026-07-28 — OWNER-MANAGER-ACCESS-AND-GEMINI-QUOTA-001ZZ: PR #168 merged (regular exact-head merge commit)

PR #168 was merged into `main` via a **regular merge commit** (task 001ZZ; the merge was the only mutation, performed at the independently approved head `e1b6ea3b32258e8a3b93710a40d7e509ea2378bd`).

- **Merge commit:** `a1fc2cea53e33c8b34c557c7087236a939bb783c` — a true two-parent merge (first parent `9d4e791f59e4e05903e3355fd0f32b9532fcb5eb`, second parent the approved head `e1b6ea3b…`). Merged 2026-07-28T11:59:48Z. All 11 branch commits and 36 changed files are preserved; the three review threads are resolved.
- **Merged-main CI:** `Validate` run **30357049945** (branch `main`, event `push`, head `a1fc2cea…`) completed **success**.
- **Vercel Production:** deployment **`dpl_Bx1GyYog6KCDUjHtcHTFVWqySwoV`** (target `production`, state **READY**) built from `a1fc2cea…` on `main`; the alias **`app.paperlume.app`** points to that exact deployment.
- **Supabase postflight — unchanged:** 68 aligned migrations through `20260726120000` (Local = Remote); functions `fetch-paper-metadata` v10, `analyze-paper` v15, `get-gemini-provider-quota` v3 (IDs/hashes/ACTIVE/`verify_jwt=false` unchanged); required secret names present, `GEMINI_MODEL` absent.
- **The GitHub merge applied no migration and deployed no Edge Function** — Supabase migrations and Edge Functions are operated separately and did not change during the merge.
- **Provider-dashboard state:** deferred under **C29**; `get-gemini-provider-quota` v3 remains deployed but intentionally unused. **Google Cloud billing remains disabled.** C27/C28/C29 unchanged.

### 2026-07-31 — PFA-C03A1-L-GRANT-PARITY-001: reconcile Data API object grants (`20260731162729`)

Adds **one** additive migration, `20260731162729_reconcile_data_api_grants.sql`, that makes the Data API's table/sequence GRANTs **reproducible on a fresh replay**. **Merged to `main` and applied to Production on 2026-07-31** — see the *Merge and Production deployment* sub-events at the end of this entry. (Originally developed and opened as a PR for independent review; the development-time findings below are preserved as history.)

- **Discovered cause.** The tracked migration chain enables/forces RLS and defines per-user policies but never granted the underlying table privileges to the API roles. Production works because it was provisioned under Supabase's *old* auto-grant default (raw ACL `arwdDxtm` for `anon`/`authenticated`/`service_role` on every `public` table). Supabase is moving to **opt-in Data API exposure**, so a fresh local `supabase db reset` grants the API roles **no** DML — `authenticated` hits `42501 permission denied`, the dashboard cannot read `papers`/`profiles`/etc., and the app is non-functional on a clean replay. Reproduced independently before the fix (all API roles: 0 table DML grants).
- **Least-privilege grant scope (explicit; no `PUBLIC`, no blanket client `GRANT ALL`, no `ALTER DEFAULT PRIVILEGES`).** `authenticated` receives, per table, exactly the operations that table's RLS policy already exposes: full SELECT/INSERT/UPDATE/DELETE on `papers`, `projects`, `tags`, `filter_presets`, `study_type_pool`, `synonym_pool`; SELECT/INSERT/UPDATE on `profiles`; SELECT/INSERT/DELETE on `paper_tags`, `paper_projects`, `paper_attachments`, `keyword_pool`, `keyword_exclusion_pool`, `study_type_exclusion_pool`; SELECT-only on `user_entitlements`, `usage_credits`, `user_storage_usage`; plus `USAGE` on `papers_insert_order_seq` (direct manual-add insert). `anon` gets **no** table DML (every policy predicate is `auth.uid() = user_id`). The server-only tables `usage_counters`, `subscriptions`, `subscription_events`, and `internal_user_access` receive **no** client grant. `service_role` (server-only, RLS-bypassing, never client-exposed) receives an explicit SELECT/INSERT/UPDATE/DELETE object grant on the current application tables (all except `internal_user_access`, already granted by `20260726120000`) plus sequence `USAGE`, matching Production's established server boundary.
- **Local replay + isolation results.** Applies cleanly on a fresh reset and **reproducibly** on a second reset (16 authenticated client tables, 0 server-only leakage to clients, 0 `anon` DML, sequence USAGE present). Functional proof via authenticated clients: own-user reads/writes and `safe_bulk_insert_papers`/`get_ai_quota_status` RPCs succeed; **cross-user SELECT/UPDATE/DELETE are RLS-blocked**; server-only tables return `42501` to clients; `service_role` server paths succeed; signup-trigger profile/entitlement/counter rows exist.
- **Production not modified at development time.** During development, read-only ledger comparison (remote `supabase_migrations.schema_migrations` = 68 rows, latest `20260726120000`) vs. local showed exactly **one** pending migration (`20260731162729`) and no remote-only migration; the CLI `--linked` dry-run was then environment-blocked at the link step, so equivalence was established from the read-only ledger and no Production DDL/DML was executed. Grants are a strict **subset** of Production's existing ACLs, so applying the migration would not broaden client access. *(The linked dry-run and the application were completed later — see the Merge and Production deployment sub-events below.)*
- **No other change.** No table/column/type/policy/trigger/function/owner/data change; RLS unchanged and authoritative; generated types byte-identical; no package/lockfile/workflow change. Standard gates on the PR head: lint 0 errors, typecheck 0, Vitest 39 files/662 tests, build OK.
- **Merge and Production deployment (2026-07-31).**
  - **Merged:** PR #171 → `main` via a regular exact-head two-parent merge commit `1f00800e5c2f1e1c2d405aa0061ecc38c8738004` (first parent `2be1acef7bd6aaae0f648228b856633431a6323a`, second parent the approved head `49ac5b3ea21d09a2d65ddc8daf6df7be24ff162d`), merged 2026-07-31T21:12:52Z. Merged-main `Validate` run **30665760591** (branch `main`, event `push`, head `1f00800e…`) completed **success**; Vercel **Production** deployment **`dpl_3DgKjyw5z94K3W2kMEbLG7ZjQVjh`** (target `production`, state **READY**, source commit `1f00800e…`) is live on **`app.paperlume.app`**.
  - **Mandatory linked dry-run — obtained:** `supabase db push --dry-run --linked` succeeded and proposed **exactly** `20260731162729_reconcile_data_api_grants.sql` (resolving the earlier environment-blocked link step).
  - **Applied:** `supabase db push --linked --yes` applied **only** that migration to Production (`lioxtgiputfniqbktcsz`), 2026-07-31T21:45:47Z–21:45:53Z. Ledger advanced **68 → 69** (latest `20260731162729`); **Local = Remote (69/69, 0 local-only, 0 remote-only)**.
  - **Effective ACL no-op:** the pre/post effective grant fingerprint was **identical** (Production already held the broader legacy ACLs); **no privilege was revoked and no `anon`/`PUBLIC` grant was added**. No table/column/type/constraint/index/RLS/policy/function/trigger/owner/data change; Edge Functions unchanged (`fetch-paper-metadata` v10, `analyze-paper` v15, `get-gemini-provider-quota` v3); no new Vercel deployment from the database-only apply; no Auth/Storage/Google/Gemini/Resend/billing action.
- **Unblocks but does not complete `PFA-C03A1-L`.** With the grant-parity prerequisite now merged, applied, and verified, **C03A1-L is unblocked and is the next implementation task to resume**; its local-stack foundation work stays uncommitted and preserved in its own workspace and **remains incomplete**. **C03A2-L not begun; PFA-C03 not complete; C27–C29 unchanged.**

## 2026-08-09 — PUBMED-API-PUBLICATION-TYPE-STRUCTURE-001: structured publication-type provenance (`20260809051802`) + `fetch-paper-metadata` v12

**PR #194**, merged into `main` via a regular exact-head two-parent merge commit `7c4f3686a0d298dd940c941b584fb08a46a520ec` (second parent, the approved head, `ee0c4827f5194b2db5966739012960af8145e093`). Migration and Edge deployment were separately authorized steps taken after the merge.

- **Why.** PubMed states publication types as discrete `<PublicationType>` elements, and an official type may itself contain a comma (`Clinical Trial, Phase II`, `Research Support, N.I.H., Extramural`). The Edge function flattened them into one comma-joined `study_type` and later code recovered individual values by splitting that string, so a single official type re-read as two false, less specific ones and matched the wrong entry in the user's study-type pool. Once joined, the boundaries are unrecoverable — splitting is ambiguous, not merely lossy.
- **Repository implementation (PR #194).** Structured values flow through `fetch-paper-metadata` (an additive `publication_types: string[]` alongside the unchanged joined `study_type`, on every PubMed path and transferred as a pair when a Crossref record is enriched from PubMed), the client `PaperMetadata` transport, `RawPaperData` → `normalizePaperData()` → `evaluateStudyType()` (the route native NBIB already used since PR #192), persistence, and `reevaluateStudyTypes()`. `evaluateStudyType()`'s ranking is unchanged; `raw_study_type` is preserved as the legacy representation.
- **Migration `20260809051802_add_structured_publication_type_provenance`.** Adds `papers.raw_publication_types jsonb` (**nullable, no default**) plus a validated CHECK admitting only `NULL` or a non-empty JSON array of strings; updates `safe_bulk_insert_papers(uuid, jsonb)` to canonicalize a missing key / JSON `null` / empty array to `NULL` and return a per-row `error` for any other malformed shape; and updates `merge_exact_duplicates(uuid, uuid[])` to take `raw_study_type` and `raw_publication_types` as a coherent pair from one source row rather than unioning arrays across duplicates. Both RPCs keep their signature, `SECURITY DEFINER`, `search_path=public`, owner, and least-privilege EXECUTE ACLs. **No historical backfill** — a stored joined string is genuinely ambiguous, so reconstructing it would fabricate provenance; every pre-existing row remains `NULL` and behaves exactly as before.
- **Production rollout (2026-08-09).** Ledger advanced **71 → 72** (latest `20260809051802`, Local = Remote) via `supabase db push --linked`; `fetch-paper-metadata` was then deployed from the merge commit and is **v12 ACTIVE**, `ezbr_sha256 a7f05833a66bfacf8ec2dfe71ad4d9af2d093c7e558f329b05109704d33d404d`, with **`verify_jwt = false` intentionally preserved** (the function authenticates in-body via `auth.getUser()`). The live bundle's four files were read back and verified byte-identical to the merged source. `analyze-paper` v15 and `get-gemini-provider-quota` v3 unchanged; no data, Auth, Storage, secret, or Vercel mutation.
- **Outcome.** The runtime rollout is complete: PubMed-derived publication-type boundaries now survive the API → import → persistence → re-evaluation path instead of being inferred later from an ambiguous joined string.

## 2026-08-09 — IMPORT-DOI-URL-DETECTION-001: DOI resolver URL detection deployed to metadata Edge path (`fetch-paper-metadata` v13)

**PR #196**, merged into `main` via a regular exact-head two-parent merge commit `b9d65337d8393de1956ebd145521adbeaa25a690` (first parent `d48ee1fbc2f9d66890cd226e0a2688e28b09b627`, second parent the approved head `08312bb65301c59854c86ee7904214cda855713b`). **Edge Function source, test, and import-dialog copy only — no migration.**

- **Why.** The identifier-import path accepted DOIs written directly (`10.1000/example`, `doi:10.1000/example`) but classified `https://doi.org/10.1000/example` — the resolver form the DOI Foundation and Crossref both document as canonical — as a *title*, so the most reliable identifier a reader can copy out of a reference list went to free-text search instead of DOI lookup.
- **Repository implementation (PR #196).** Recognition is **structural**, on the boundary already used for PubMed record URLs: the WHATWG `URL` parser decides from `protocol` + `hostname` + `pathname` only, restricted to http(s), with the hostname compared **exactly** against `doi.org` and the backward-compatible `dx.doi.org`. The DOI is read from the **path** — whole, suffix slashes preserved, percent-decoded exactly once so the provider layer's own encoding cannot double-escape it — so a query string or fragment can never supply it, and near-hosts, suffix-hosts, the `…@evil.example` user-info form, foreign URLs carrying a DOI URL, and scheme-less values all **fail closed** to the existing title path with no scheme guessed. `detectIdentifier()` now returns `{ type: "doi"; doi }` and the provider dispatch consumes `detected.doi`, so the raw resolver URL no longer reaches a provider that expects a DOI *name*; the former local `cleanDoi()` was removed so DOI normalization has a single authority. Bare PMID, PubMed record URLs, direct DOI forms, title fallback, provider precedence, structured publication types, and bulk ordering/accounting are unchanged.
- **Merged-main CI.** `Validate / validate`, `DB Tests / db-tests`, and `E2E (local) / e2e-local` all completed **success** on the merge commit, and the automatic **Vercel Production** deployment built from `b9d65337…` completed **success**.
- **Production rollout (2026-08-09).** `fetch-paper-metadata` was deployed from the merged source: **v12 → v13**, status **ACTIVE**, `verify_jwt = false` **preserved**, bundle `caaee84b2488c31c0fc780538d2d0988903aba2340d5b4a625574511a25cd02a`. The v13 bundle contains exactly `fetch-paper-metadata/index.ts` plus `_shared/env.ts`, `_shared/identifierDetection.ts`, and `_shared/publicationTypes.ts`. `analyze-paper` **v15** and `get-gemini-provider-quota` **v3** are unchanged.
- **Scope.** **No migration; no schema/RPC/RLS/table/policy/trigger change; no dependency or lockfile change; no Auth, Storage, or secrets mutation; no workflow change.** The ledger remains **72 rows** (latest `20260809051802`, Local = Remote). The function's in-body `supabase.auth.getUser()` remains the authoritative check.

## 2026-08-09 — DOI-RESOLVER-LINK-ENCODING-001: canonical DOI resolver-link encoding (`fetch-paper-metadata` v14)

**PR #198**, merged into `main` via a regular exact-head two-parent merge commit `ca2f0542c7fcd8c7ec43f8425ac2f188a15c2d56` (first parent `bcfb539b43bcf720ebacf663a56ce0a680d40e79`, second parent the approved head `f9555a347cd8c63ec8f39369389b3dd9fa6168d7`). **Application source, Edge Function source, and tests only — no migration.**

- **Why.** Resolver links were built by raw interpolation (`` `https://doi.org/${doi}` ``), so URL-significant characters that are legal DOI-name data became URL *syntax* rather than data. `10.1000/456#789` produced a link a browser truncates at the `#`, and the paper never resolves; it has to be `https://doi.org/10.1000/456%23789`. The defect is a conflated representation: a DOI **name** and its resolver **URL** are not the same string.
- **Repository implementation (PR #198).** A shared canonical builder converts a DOI name into its resolver URL: prefix and suffix are percent-encoded **separately** and rejoined with the single structural `/`, so a suffix-internal `/` becomes `%2F` while the prefix/suffix separator stays literal; a literal `%` becomes `%25` and an apparent `%xx` is never assumed to be already encoded; comma, `#`, `?`, spaces, quotes and Unicode are encoded per **UTF-8 byte**. The builder deliberately performs **no trimming or normalization** of DOI-name code points — whitespace is legal DOI data, so `10.1000/example ` yields `…/example%20` (this whitespace-preservation correction came out of independent review and is the behaviour that shipped). The representation boundary is explicit in both directions: **identifier** fields keep raw DOI names (CSV `DOI`, RIS `DO`, BibTeX `doi`) and only **resolver-URL** fields are encoded — CSV URL / RIS `UR` / BibTeX `url` on the export side, and the PubMed metadata, Crossref metadata, and `fetchByDoi` fallback paths in `fetch-paper-metadata`. **Provider-API encoding is untouched and stays separate**: `api.crossref.org/works/<encodeURIComponent(doi)>` and the PubMed `<encodeURIComponent(doi)>[doi]` search term. Merged delta: 9 files, +1107 / -7.
- **Merged-main CI.** `Validate / validate`, `DB Tests / db-tests`, and `E2E (local) / e2e-local` all completed **success** on the merge commit, and the automatic **Vercel Production** deployment built from `ca2f0542…` is **READY** on `app.paperlume.app`.
- **Production rollout (2026-08-09).** `fetch-paper-metadata` was deployed from the merged source: **v13 → v14**, status **ACTIVE**, `verify_jwt = false` **preserved** (the function authenticates in-body via `auth.getUser()`), bundle `ezbr_sha256 6fed85c0b888ee22263a6c344dcb7a4860e808cc979615f25b3fac24819c1744`. Deployment provenance was pinned by deploying from an isolated worktree proven byte-identical to the merge commit, and the deployed bundle was read back and compared against the pre-deployment v13 read-back: `_shared/env.ts` and `_shared/publicationTypes.ts` unchanged, `index.ts` changed only at the import and the three resolver-link sites, `identifierDetection.ts` purely additive. `analyze-paper` **v15** and `get-gemini-provider-quota` **v3** are unchanged.
- **Scope.** **No migration; no schema/RPC/RLS/table/policy/trigger change; no dependency or lockfile change; no Auth, Storage, secrets, Google Cloud, or workflow change.** The ledger remains **72 rows** (latest `20260809051802`, Local = Remote).
- **No historical backfill.** Stored `journal_url` values were **not** rewritten or reinterpreted. `journal_url` is a generic external-link field that may legitimately hold a publisher URL rather than a DOI resolver link, so a global rewrite would corrupt legitimate data; existing rows keep exactly their previous values and change only when normal application activity re-fetches metadata.

## 2026-08-10 — PFA-C08-SECURITY-HARDENING-001: bounded `search_path` on the four remaining advisor functions (`20260810152125`) — **applied to Production**

> **Later clarification (2026-09-27, C51).** This record is preserved as written. Its hardening outcome remains valid, and its function/operator reasoning is correct: the temporary schema is never searched for function or operator names. Its broader statement that the casts and the `'english'::regconfig` lookup "all resolve in `pg_catalog`" was incomplete for **data-type names**: an implicit, unlisted temporary schema may precede `pg_catalog` for type lookup. C51 (`20260927001229`) is the forward refinement for the helpers whose bodies contain type-name references. When this note was first written, C51 was prepared in the repository and not yet live in Production. It was subsequently applied to Production on 2026-09-27 (ledger 90 → 91). See the 2026-09-27 entry below and [decisions-and-triggers.md](decisions-and-triggers.md) C51.

**Merged first, deployed second.** This migration landed as a **repository-only** change (PR #200, regular two-parent merge `7c61ba397e775fa580479139baef48a2d3330a8e`) and sat committed-but-unapplied while the ledger stayed at **72 rows** (latest `20260809051802`). It was then deployed to Production **the same day under a separate, explicit owner authorization** (`PFA-C08-SECURITY-HARDENING-001P`), taking the ledger to **73 rows**. No Supabase Auth setting was changed at either step. The rollout evidence is recorded at the end of this entry.

- **Why.** A fresh read-only Security Advisor run against `lioxtgiputfniqbktcsz` still reported `function_search_path_mutable` for four functions that the C03B1 RPC hardening (`20260802025704`) did not cover, because none of them is an RPC: `public.set_updated_at()` (plpgsql `BEFORE UPDATE` trigger function) and the three `SECURITY INVOKER` SQL helpers behind the generated `papers.search_vector` — `immutable_english_tsvector_text(text)`, `immutable_english_tsvector_textarr(text[])`, `immutable_english_tsvector_jsonb(jsonb)`.
- **Migration `20260810152125_harden_remaining_function_search_paths`.** Four `ALTER FUNCTION … SET search_path = pg_catalog` statements and nothing else. `ALTER FUNCTION … SET` writes only `pg_proc.proconfig`, so body, language, volatility, parallel-safety, `SECURITY INVOKER` status, owner, and EXECUTE ACL are preserved by construction rather than by re-assertion — which is why this is an `ALTER` and not a `CREATE OR REPLACE`.
- **Why `pg_catalog` and not `public`.** None of the four references an application relation or an unqualified non-built-in function; their entire external surface is `now()`, `to_tsvector()`, `COALESCE`, the `::text` casts, and the `'english'::regconfig` lookup, all of which resolve in `pg_catalog`. The `search_path=public` convention used by the SECURITY DEFINER RPCs is correct for RPCs that genuinely read public tables, and would be wider than these four need.
- **Why `papers.search_vector` is unaffected.** *(The mechanism stated next is wrong; see the correction at the end of this bullet and C54.)* PostgreSQL inlines simple SQL functions when it stores a generated-column expression. Read-only inspection of the linked project confirms Production's `search_vector` holds the **inlined** `to_tsvector('english'::regconfig, COALESCE(…, ''))` form and all three wrappers report **zero** dependent catalog objects. A non-NULL `proconfig` makes a SQL function ineligible for inlining, but only for expressions parsed *after* the change — an expression already stored is not re-derived. So no generated column is recomputed, no GIN index is rebuilt, and no stored `tsvector` value changes. On a clean local replay the same column stores the **wrapper calls** instead (the long-standing `papers.search_vector` benign/artifact difference recorded in [schema-reconciliation.md](schema-reconciliation.md)); there the wrappers are simply called rather than inlined, which is semantically identical. *(Correction, 2026-09-27 — `DB-SEARCH-VECTOR-EXPRESSION-PARITY-001`, C54: the conclusion here was right — no column was recomputed, no index rebuilt and no stored value changed — but the stated mechanism was not. PostgreSQL never inlines a function into a stored generated-column expression; inlining is a planner step at execution time. Production's column holds direct `to_tsvector` calls because it was created by the original text of `20260420010000`, which called the built-ins directly; the replay's wrapper calls come from the later rewrite of that file (commit `e4c5931`). The applied migration file is not edited.)*
- **Behavior-preservation evidence.** Two clean local replays — one with the migration held out, one with it applied — produced a 72-line catalog/behavior snapshot whose **only** difference was `proconfig=(null)` → `proconfig=search_path=pg_catalog` on the four functions. Function bodies (md5), language, volatility, parallel-safety, `prosecdef`, owner, ACL, both `papers` generated-column expressions, all `papers` index definitions, the trigger definition, 29 wrapper outputs over a NULL/empty/prose/punctuation/unicode/`text[]`/`jsonb` corpus, and the end-to-end generated `search_vector`, its A/B/C/D weighting and `set_updated_at` firing were byte-identical.
- **Regression coverage.** New pgTAP suite `supabase/tests/database/007_function_search_path_hardening.test.sql` (**55 assertions**) pins the pinned path, pins that the hardening stayed execution-environment-only (still `SECURITY INVOKER`, same volatility/parallel-safety/language/return type, no second GUC in `proconfig`), proves `pg_catalog` is *sufficient* by re-checking each wrapper against the raw built-in form it wraps, and proves the generated `search_vector` and the `set_updated_at` trigger still behave. `npm run test:db:local` runs **8 pgTAP files / 595 assertions** with a clean 73-migration replay, negative control, sensitivity probe, concurrency probe, and residue check.
- **Not in scope.** The 17 `authenticated_security_definer_function_executable` warnings are the intended, already-hardened application RPC surface and were **not** changed; the four `rls_enabled_no_policy` INFO entries are the intentional server-only deny-all tables and were **not** given policies. **Auth leaked-password protection was not enabled** — it requires the Supabase **Pro Plan** and the organization is on **Free**; the owner has since resolved this as **C30** (stay on Free during development; defer the control to commercialization), see [owner-decisions.md](owner-decisions.md) §1.5.

### Production rollout (2026-08-10, `PFA-C08-SECURITY-HARDENING-001P`)

Deployed from a worktree at the PR #200 merge commit `7c61ba397e775fa580479139baef48a2d3330a8e`, whose merged-main `Validate`, `DB Tests`, and `E2E (local)` checks were all green before any Production mutation.

- **Dry run first.** `supabase db push --dry-run` (CLI 2.111.0, linked project `lioxtgiputfniqbktcsz`) proposed **exactly one** migration — `20260810152125_harden_remaining_function_search_paths.sql` — with no seeds and no roles. The pre-deploy ledger was the expected **72 aligned rows plus this one local-only row**, with zero misaligned and zero remote-only rows.
- **Applied with the plain command.** `supabase db push`, exit 0, applying only `20260810152125`. **No `--include-all`, no `migration repair`, no ad-hoc DDL, and no other migration.** Ledger **72 → 73**, all 73 rows Local = Remote, latest `20260810152125`.
- **Catalog verification.** All four functions now report exactly `proconfig = search_path=pg_catalog` with `cardinality(proconfig) = 1` (no second GUC). Against the pre-deploy snapshot, `proconfig` is the **only** field that changed: body md5 and length, language, `prosecdef` (all still `SECURITY INVOKER`), volatility, parallel-safety, leakproof, strictness, return type, owner, and the EXECUTE ACL are byte-identical for all four.
- **Nothing else moved.** `papers.search_vector` still holds the same **direct built-in** *(originally recorded as "inlined"; see the correction above)* `setweight(to_tsvector('english'::regconfig, COALESCE(…)), …)` expression with unchanged A/B/C/D weighting; the `has_abstract` generated column, all six `papers` indexes (including the `idx_papers_search_vector` GIN index), and `trg_papers_updated_at` are unchanged; wrapper dependent-object counts stayed 0/0/0 and `set_updated_at`'s stayed 1. No table rewrite, no index rebuild, no recomputed `tsvector`.
- **Literal-only semantic smoke test.** Eleven synthetic values (NULL, empty, English prose, punctuation, unicode, `text[]`, `jsonb`) run through the three wrappers all matched `to_tsvector('english'::regconfig, COALESCE(…))` exactly, confirming `pg_catalog` resolves the built-ins; weighting and `ts_rank` still separate `A` (0.607927) from `D` (0.0607927). **No paper or user rows were read, and no write-based smoke test was performed** — the pre-merge pgTAP suite already covers behavior.
- **Advisor after.** The four `function_search_path_mutable` warnings are **gone** (26 → 22 findings). What remains is unchanged and intentional: **17** `authenticated_security_definer_function_executable` WARNs (same functions as before), **4** `rls_enabled_no_policy` INFOs on the server-only deny-all tables, and **1** `auth_leaked_password_protection` WARN deferred under C30. **No new finding appeared.**
- **No unrelated Production mutation.** Exactly one ledger row was added. Auth configuration, the organization plan (still **Free**), billing, users, user data, Storage, Edge Functions, secrets, Google Cloud, Vercel configuration, and branch protection were all untouched. PR #200 required no Edge Function deploy and no manual Vercel action.

## 2026-08-17 — AUTHOR-IDENTITY-PROVENANCE-001B: structured authorship provenance (`20260817120000`) — **implemented; Production migration and Edge deploy NOT yet authorized**

> **Status superseded.** This record is preserved exactly as written on 2026-08-17, when the migration and Edge deploy were genuinely unauthorized. The rollout completed on 2026-08-18 — see the record at the end of this file.

Branch `feat/author-identity-provenance-001b`, cut from `main` at `39f9c61e9a8ff8f361770d8b9953150f3f4c9d61`. **Status: reviewed-ready implementation only.** No Production migration, no Edge Function deployment, and no merge have been performed under this task.

- **Why.** `papers.authors` stores one author *mention* as a source wrote it. What the source actually stated about that mention — personal vs collective authorship, the given/family split, initials, suffix, affiliations, author-associated identifiers, an ORCID — is destroyed the moment it is flattened to a display string, and no later parse can recover it. Splitting `Ricardo Soto-Rifo` into components would fabricate provenance, not restore it. PubMed, Crossref and native NBIB all state that structure discretely and it was being discarded at the door.
- **What this is not.** It is **not** an identity model. Provenance records what a source stated; it does not assert that two mentions are the same researcher, and a matching ORCID across two rows does not assert it either. There is deliberately no author/person/alias/link table and no global uniqueness on any identifier — pgTAP asserts the *absence* of both, so the identity design stays open for a later task. Analytics grouping is untouched: it still uses the AUTHOR-NAME-CANONICALIZATION-001A textual mention key, so `S M Phillips` and `Stuart M Phillips` remain separate mentions even when both rows carry the same ORCID.
- **Repository implementation.** One authoritative TypeScript contract (`src/lib/authorProvenance.ts`) plus a deterministic ORCID normalizer (`src/lib/orcid.ts`, ISO/IEC 7064 MOD 11-2, offline, no registry lookup). Structured extraction is added to the PubMed and Crossref Edge paths (`_shared/pubmedAuthors.ts`, `_shared/crossrefAuthors.ts`) and to the NBIB file parser; BibTeX, RIS, EndNote, CSV and manual entry emit honest `kind: "unknown"` entries with nothing guessed. Every `authors` projection is byte-for-byte unchanged. Two DTD/format facts drove the extraction and are worth keeping: PubMed's `Identifier` element occurs **both** under `Author` and nested inside `AffiliationInfo`, so affiliation blocks are stripped before author identifiers are read (an institution's GRID/ISNI must never become author identity evidence); and MEDLINE's `AUID`/`AD` carry no author index, so the NBIB parser walks the record in original field order rather than zipping `allFieldValues()` arrays, which would shift every later ORCID onto the wrong person.
- **Migration `20260817120000_add_structured_author_provenance`.** Adds `papers.author_provenance jsonb` (**nullable, no default**) plus a validated CHECK; updates `safe_bulk_insert_papers(uuid, jsonb)` to canonicalize a missing key / JSON `null` / empty array to `NULL` and fail the row for anything else; updates `merge_exact_duplicates(uuid, uuid[])` so `authors` and `author_provenance` are always taken from **one** source row under the pre-existing authors rule — never unioned, and a winning row with `NULL` provenance never borrows a discard's. Both RPCs keep their signature, `SECURITY DEFINER`, `search_path=public`, owner, and least-privilege EXECUTE ACLs; the effective post-replay definitions were diffed against the `20260809051802` baseline and the only substantive changes are the provenance ones. **No historical backfill** — every pre-existing row stays `NULL`, which is the truthful state, and every read path already treats `authors` as sufficient.
- **Review remediation 1 of 2 — `kind` is required, not merely constrained (migration repaired in place).** Independent review flagged the CHECK's `kind` predicate as the one required field written as a bare value comparison instead of the `exists() + type()` guard `source` and `source_name` use. It was a real hole, though not the reported one: a **missing** `kind` key was already rejected, because against an absent key the comparison yields false rather than unknown and the negation catches it. What actually leaked was every shape where the comparison *cannot* return false — a number, boolean or object compares **unknown** against `"personal"` and a SQL/JSON filter selects an item only when its predicate is TRUE, so the violation probe found nothing; and lax mode auto-unwraps arrays before comparing, so `{"kind": ["personal"]}` and even `{"kind": ["personal","editor"]}` compared TRUE and stored as though they were the scalar. All five shapes persisted an entry whose `kind` could not be read as one of the three known values. Repaired to `exists(@.kind) && @.kind.type() == "string" && (one of the three)`; `.type()` applies to the item itself and does not unwrap, so it rejects the array outright. Proved table-level against the real constraint text read back from `pg_constraint` with only this clause reverted. Because the migration had **never been applied to Production**, it was repaired in place rather than followed by a corrective migration, and no older migration was touched. Suite `009` plan **75 → 88**; seven of the added assertions fail against the reviewed constraint and pass against the repaired one. Nothing outside the CHECK changed.
- **Review remediation 2 of 2 — optional scalar members hardened against the same lax-mode coercion.** The first remediation fixed `kind` but left the rest of the CHECK in the form that caused it, so a second review correctly found the defect was not confined to one field. Any probe written as `$[*].field ? (@.type() != …)` selects the member and *then* filters it, and lax mode unwraps an array operand before the filter evaluates — so the array was tested as its own element and admitted. A focused re-audit of every predicate in the constraint found **eleven** affected: the six optional strings (`source_field`, `given_name`, `family_name`, `initials`, `suffix`, `collective_name`), `orcid` (where `["0000-0002-1825-0097"]` passed as canonical), `orcid_authenticated` (where `[true]` passed as `true`), and — beyond the reported scope — a nested-array **affiliation**, a nested-array **identifier**, and a whole array-wrapped provenance **entry**, which slipped past the rule that types entries as objects. All eleven now evaluate type from a parent that is never unwrapped: members through `@.field.type()` filtered at the provenance object, and array elements through `.type()` called *before* the filter (`$[*].affiliations[*].type() ? (@ != "string")`), so the filter operand is a type string with nothing left to unwrap. The required-field predicates, `scheme`/`value`, and the `affiliations`/`identifiers` container-type rules were probed and confirmed already sound, and were left unchanged. Suite `009` plan **88 → 111**; sixteen of the added assertions fail against the previous constraint and pass against the repaired one. Again no TypeScript, parser, RPC-signature or frontend change was required.
- **The alignment invariant.** When non-null, the array is the same length as `authors` and element `i` describes `authors[i]`. The CHECK enforces the length equality, so a partial array can never be stored: once the indexes stop lining up every entry describes the wrong mention, and an ORCID on the wrong name is a false claim about a person. Writers degrade to `NULL` rather than persist a misaligned array.
- **Manual-edit safety.** Editing a paper's authors atomically replaces its provenance with `manual`/`unknown` entries in the same `papers` UPDATE, so a previous source's ORCID can never remain attached to text the user rewrote. Provenance is preserved when the authors array is unchanged — including the Edit dialog's normal case of resubmitting the same array while editing an unrelated field.
- **Account export.** `ACCOUNT_EXPORT_VERSION` **1 → 2**: `data/papers.json` gains a persisted field, which reshapes an existing archive file rather than adding a new one, and a v1 reader would silently drop it.
- **Required Production rollout order (hard dependency, not a preference).** The migration **must** be applied before the frontend ships. Three frontend paths select or write the new column directly — the full account export's explicit column list, `addPaperManually`'s direct insert, and `updatePaper` when the authors array changed — and PostgREST resolves a select/insert list before permissions, so against a pre-migration schema each fails with `42703` rather than degrading. (`safe_bulk_insert_papers` is unaffected: the pre-migration function body ignores an unrecognized payload key, exactly as it did for `raw_publication_types`.) The authorized order is therefore: **1.** apply the migration, **2.** verify schema/RPC state, **3.** deploy the reviewed `fetch-paper-metadata`, **4.** verify, **5.** merge the PR, **6.** allow the automatic Vercel Production deploy, **7.** post-deploy verification. Merging before step 1 would break paper creation and account export in Production. Standing authorization to merge ready PRs does not authorize steps 1–3.

## 2026-08-18 — AUTHOR-IDENTITY-PROVENANCE-001B: Production rollout and PR #229 merge — complete

Closes the chronology opened by the 2026-08-17 record above: that entry described a reviewed-ready implementation, this one records it migrated, deployed, merged and validated in Production. Implementation detail is not repeated here — only the durable operational facts.

- **Migration applied.** `20260817120000_add_structured_author_provenance.sql` was applied to Production project `lioxtgiputfniqbktcsz` via `supabase db push --linked`. A dry run immediately beforehand proved the pending set was **exactly** that one migration (no seeds, no roles, no unrelated migration); the ledger advanced **73 → 74** and `20260817120000` is now the latest applied version.
- **Column and CHECK.** `papers.author_provenance` exists as **nullable `jsonb` with no default**, and `papers_author_provenance_shape_check` exists and is **validated**. The Production constraint text was read back and carries the hardened predicates from both review remediations — required `kind`, and the optional scalars, ORCID, authenticated flag, affiliation elements, identifier elements and provenance entries all typed from a parent that lax mode cannot unwrap. No pre-remediation path/filter form survives.
- **No historical backfill.** Immediately after the migration Production held **783 papers with 0 non-null `author_provenance`**, and no `UPDATE` was run. Rows that predate the rollout keep `NULL`, which is the truthful state: the semantics were never persisted for them, and deriving provenance from an author string would invent it.
- **RPC verification.** `safe_bulk_insert_papers(uuid, jsonb)` and `merge_exact_duplicates(uuid, uuid[])` kept their signature, `SECURITY DEFINER`, owner `postgres`, `search_path=public`, single overload, and unwidened EXECUTE ACL (`postgres=X/postgres | authenticated=X/postgres`). Verified by byte-level parity rather than inspection: the Production `pg_get_functiondef` and `pg_get_constraintdef` md5s matched a from-scratch local replay of the same migration on the same engine (PG 17.6) exactly — constraint `7d6ecbcf…` (3138 B), `safe_bulk_insert_papers` `dffa5295…` (5742 B), `merge_exact_duplicates` `418ad2bb…` (12200 B). The reviewed pgTAP suite therefore describes Production's actual behaviour.
- **Security invariants unchanged.** `papers` RLS remained enabled **and forced** with the same four own-rows policies, no `anon`/`PUBLIC` grant was added, and the public schema gained no table, no identity/person/alias/link table and no ORCID uniqueness rule.
- **Edge deployment.** `fetch-paper-metadata` deployed from the exact reviewed commit `9a5f775eeea86fef0cb6a562b2c69f421c15d9ff` against a clean tree: version **15 → 16**, `ACTIVE`, bundle `ezbr_sha256 155ba78bc31317f4d77b90557112c52d0717430079857b421fcaecb72189fe1d`. **`verify_jwt: false` was preserved** (the established posture for this function) — confirmed both by configuration and by an unauthenticated request returning the function's own `Missing Authorization header` rather than a gateway rejection.
- **Deployed-source reconciliation.** Not inferred from a version bump: the deployed bundle's source was retrieved and all **9 files compared byte-for-byte against the reviewed commit — 9 identical, 0 differing**, covering `index.ts` and the `_shared` graph (`authorProvenance.ts`, `orcid.ts`, `pubmedAuthors.ts`, `crossrefAuthors.ts`, `htmlEntities.ts`, `env.ts`, `identifierDetection.ts`, `publicationTypes.ts`).
- **No sibling Edge deployment.** `analyze-paper` (v16), `get-gemini-provider-quota` (v4) and `delete-account` (v1) were byte-identical in version, hash and `updated_at` before and after.
- **Merge.** PR #229 merged **2026-08-18T14:45:45Z** as a **regular two-parent GitHub merge commit**, pinned to the approved head with `--match-head-commit`. Merge SHA **`c8196357a1b8cb652a614a2868770fbbf8ec59ed`** (GitHub-verified); parent 1 `39f9c61e9a8ff8f361770d8b9953150f3f4c9d61` (base), parent 2 `9a5f775eeea86fef0cb6a562b2c69f421c15d9ff` (reviewed head). No squash, rebase, force-push or admin bypass; `main` advanced exactly to the merge SHA.
- **Merged scope.** **34 files, +5632/−79**, and the merge commit's tree is identical to the reviewed head's tree, so no intervening commit contributed content. Exactly one migration; zero changes to workflows, dependency manifests, Vercel configuration or `supabase/config.toml`; the only Edge function touched is `fetch-paper-metadata` and the `_shared` modules it imports.
- **Post-merge CI on the merge SHA.** Validate `32150324743`, DB Tests `32150324800`, E2E (local) `32150324732` — all **completed / success** on `main`.
- **Vercel Production.** The merge triggered the normal automatic deployment `dpl_8twQQ3RTZ2mqtVMCGVBXUj8Y738r`, `target: production`, `READY`, `meta.githubCommitSha = c8196357a1b8cb652a614a2868770fbbf8ec59ed`, no alias error. `app.paperlume.app` is bound to it and serves the application (HTTP 200). No manual Production deployment and no Vercel configuration change.
- **Post-deploy schema compatibility.** The rollout dependency that made ordering load-bearing is resolved, verified in both directions with controls. Read path: the account export's explicit column list including `author_provenance` returns **200**, while an unknown column still returns **`42703`**. Write path: a PATCH payload carrying `author_provenance` resolves (**204**, matching no row), while an unknown column returns **`PGRST204` — not found in the schema cache**. The former `42703` failure mode cannot occur. No write test was performed against real rows and no Production RPC was invoked as a smoke test.
- **Branch preserved.** `feat/author-identity-provenance-001b` remains at `9a5f775eeea86fef0cb6a562b2c69f421c15d9ff` and was not deleted.
- **No unrelated Production mutation.** Only the authorized migration, the authorized `fetch-paper-metadata` deployment, and the automatic Vercel Production deployment that followed the merge. No backfill, no test-paper creation, no other DML, no other Edge deploy, no secret, Google Cloud, Vercel-config, dependency, workflow or branch-protection change.
- **001B was complete; 001C was not, at this date.** As of this rollout `AUTHOR-IDENTITY-RESOLUTION-001C` was unimplemented: no person, author, alias or identity-link table, no auto-linking, no author-merge UI. It has since been implemented — see the 2026-08-21 entry below. What did **not** change is the boundary: a matching ORCID across two rows is still **provenance a source stated, not a claim that the mentions are the same person**, and only an explicit user action resolves them.

---

## 2026-08-21 — AUTHOR-IDENTITY-RESOLUTION-001C: user-scoped author identity (`20260818120000`) — **implemented; Production migration NOT yet authorized**

> **Status superseded.** This record is preserved exactly as written earlier on 2026-08-21, when the Production migration was genuinely unauthorized. The owner authorized it later the same day and the rollout completed — see the record at the end of this file.

Completes the three-layer author model. 001A compares author *strings*, 001B records what a *source* stated, and 001C records what *this user decided* — the first layer permitted to create a person, and only from an explicit action.

- **Migration `20260818120000_add_user_scoped_author_identity_resolution.sql`.** Additive: four tables (`author_identities`, `author_identity_aliases`, `author_identity_links`, `author_identity_merges`), **nine** functions (six client RPCs, two internal helpers, one trigger function — the count the migration's own verify block enumerates), one trigger on `papers`, and one new UNIQUE constraint `papers (user_id, id)`. Nothing existing is altered or dropped, and no historical migration is touched. **Not applied to Production** — it requires explicit owner authorization. The one lock worth planning around is `ALTER TABLE public.papers ADD CONSTRAINT papers_user_id_id_key UNIQUE (user_id, id)`, which takes ACCESS EXCLUSIVE on `papers` and builds an index under it; `CREATE UNIQUE INDEX CONCURRENTLY` cannot run inside a migration transaction, so apply it off peak and expect the pause to scale with the row count.
- **No backfill, by construction.** The migration creates no identity row, and its fail-closed verify block asserts a total row count of zero across all four tables. Two historical papers carrying the same valid ORCID stay unresolved: identity records begin only from user action after rollout.
- **User-scoped, enforced structurally — on both endpoints of every edge.** All five relationships are **composite on `(user_id, …)`**: alias → identity, link → identity, link → **paper**, and both merge endpoints. The paper endpoint is why the migration adds `papers (user_id, id)`: with `paper_id` referencing `papers (id)` alone, a privileged or direct write could store `user_id = A`, `identity_id = A's identity`, `paper_id = B's paper` — rejected by every RPC and hidden by RLS, but *storable*, which is weaker than the claim this section makes. Pointing the edge at `papers (user_id, id)` makes it a foreign-key violation before any policy is consulted. `papers.id` remains the primary key; the new constraint forbids nothing that was previously legal. Suite 010 proves it with a **direct privileged INSERT** as `postgres` (BYPASSRLS, no RPC) expecting SQLSTATE `23503`, alongside a positive control on the caller's own paper, and a generic assertion that every foreign key leaving the four tables carries `user_id`. No global uniqueness on a preferred name or an ORCID — two users may reach different conclusions about the same person, and two people may share a name.
- **Merges are reversible edges, not reassignments.** `source_identity_id → target_identity_id` means "resolve the source through the target"; nothing is copied, moved or deleted, so undo is one row removed rather than a state reconstruction, and unmerging A from `A → B → C` leaves `B → C` standing. `source_identity_id` is the **primary key**, which enforces at most one outgoing edge per identity with no trigger and no race. `merge_author_identities` resolves the target's root, rejects cycles, and serializes per account with a transaction-scoped advisory lock.
- **Stale-link invalidation.** A link is bound to `paper_id + author_index + author text`. `papers_clear_author_identity_links_on_authors_change` — `AFTER UPDATE OF authors … WHEN (NEW.authors IS DISTINCT FROM OLD.authors)` — deletes that paper's links in the same transaction as the change. An insertion or reorder would otherwise silently re-point an identity at a different human. Editing notes, year, title or `author_provenance` alone changes nothing, and `merge_exact_duplicates` keeps a winning paper's links because it re-assigns the same value.
- **Grants are REVOKE-then-GRANT, and that is load-bearing.** The Supabase database template grants ALL on new tables to `anon`, `authenticated` and `service_role` by default; a first attempt using additive grants alone failed the migration's own verify block with *"anon holds a privilege on public.author_identities"*. The final surface: `authenticated` gets SELECT on all four, INSERT/DELETE on aliases, and UPDATE on **`preferred_name` alone**; `anon`, `service_role` and PUBLIC get nothing. No INSERT or DELETE on `author_identities`, so `delete_empty_author_identity`'s emptiness rule cannot be bypassed by a cascade.
- **Account deletion needs no Edge change.** `delete-account` removes Storage objects and the Auth user and enumerates no tables, so identity data disappears through the `auth.users` FK cascade alone — asserted directly in suite 010. **No Edge Function was modified or deployed for 001C.**
- **Suggestions never assert.** Candidates come only from an exact valid ORCID or an exact 001A mention key against a cluster's preferred name, manual aliases and already-linked spellings. A mention whose ORCID contradicts a cluster's ORCID evidence gets no name candidate, and the same suppression applies to duplicate review. No initials expansion, edit distance, phonetics, transliteration, accent folding, affiliation, coauthor, topic or AI matching, and no registry lookup — 001C makes no network call.
- **…and suggestions are advice, not authorization.** Every unresolved mention can be linked to any owned person through a searchable chooser (`resolution_basis = manual`), and any two owned people can be merged from the People tab — neither path depends on the algorithm having proposed it. This matters most exactly where the automatic path is silent: contradicting ORCIDs suppress the suggestion, and the user may still know that one of those iDs is wrong. Contradictions are surfaced before a two-step confirmation, both values are stated, **neither is called wrong**, and no provenance is altered. Automatic suppression is unchanged; cancelling writes nothing.
- **Choices between people are told apart by evidence, never by a UUID.** Preferred names are deliberately not unique, so **every** surface where a user chooses or acts on a person annotates it with their own data — ORCIDs, aliases, linked spellings, linked-mention counts, a recognisable paper title — in the accessible name as well as on screen: the manual link chooser, the manual merge chooser, the Duplicates tab's two directional buttons (which now name **both** ends, since direction is the whole decision and DOM order conveys nothing to a screen reader), the undo controls, and each People card's own name/alias/merge/delete controls. `A → B → C` renders "Undo merge of A into B" and "Undo merge of B into C" rather than two identical controls.
  Where two people are genuinely indistinguishable by their own evidence — same name, no ORCIDs, no aliases, nothing linked, which is exactly what creating two people and resolving neither produces — the last resort is **creation order** ("created 1st", "created 2nd"), read from the order the data layer already fetches identities in. It is true, it is the user's own data, and a person can reason about it; the identity's UUID is unique but answers the question with a different question.
- **Stale links are reported, not obeyed — and can be repaired.** A link is used only when its paper is present, its index still exists, and the author text is byte-for-byte its `author_name_snapshot` — the read-side twin of the invalidation trigger. A row failing that check contributes no grouping and no ORCID/name evidence, and is listed with the name it was saved under, its paper and the person it points at.
  Detection is read-only; nothing is cleaned up automatically, because a background effect deleting rows the frontend disliked would be Paperlume editing identity history on a hunch. Repair is always an explicit click, and there are two of them. Where the author position still exists the mention is re-offered as unresolved and **both** Link and Create can take it — `create_author_identity_from_mention` gained `p_replace_stale_existing`, which displaces only a row the SERVER re-proves stale from data it reads inside the locked transaction; a link whose snapshot still matches the current text is refused however the caller asks, so this can never overwrite a real decision. Where the position is gone, nothing can render a mention for it, so an explicit **Remove stale saved link** uses the existing `unlink_author_mention_identity` (which needs no author text and is scoped to the caller). Neither path touches `papers.authors`, `author_provenance`, aliases or merge edges.
- **Analytics.** Counts one entity per resolved identity root and one per unresolved 001A mention key; a paper is credited once per entity.
- **Identity evidence is user-wide, never the current Analytics filter.** What a person *is* — their linked spellings, the ORCIDs their linked papers state, whether they hold anything at all — is durable account state, so it is built from a separate minimal read of the papers the identity graph actually links to (`id, title, authors, author_provenance, year, journal`; no abstract, chunked and paginated, skipped entirely when nothing is linked). Deriving it from the filtered collection let a dropdown redefine the graph: narrowing the view removed the paper carrying a person's ORCID, so the exact-ORCID candidate that person exists to produce was never offered, their linked spellings stopped being searchable, duplicate pairs dissolved, and an identity with links elsewhere rendered as empty — offering a Delete the database then correctly refused. The current filter still decides which mentions are *examined*; it no longer decides what exists.
- **Selections reconcile on read, and are never written back.** `lib/authorSelection` separates the stored key, the effective entity key and the label. A selected identity follows a merge to its root; a selected mention follows a link to the person it became; a spelling the user resolved two different ways expands to **every** descendant rather than this layer picking one, because picking would be an assertion the feature refuses to make. Undo needs no bookkeeping precisely because nothing is rewritten — the same stored key simply resolves elsewhere once the edge is gone. Internal keys (`identity:<uuid>`, `mention:<001A key>`) are how a selection is addressed and never how it is described: a selection with no readable label is dropped rather than rendered.
- **A failed identity read fails closed, and never impersonates the compatibility case.** `useAuthorIdentities` now reports one of five states — `loading`, `unavailable` (the 001C schema is genuinely absent), `ready`, `failed` (a real read error with no usable dataset: permission, RLS, network, malformed query, or the linked-paper evidence read), and `stale` (a failed refetch over a dataset that had loaded). The distinction that matters is `unavailable` versus `failed`: both leave a consumer without identity data, and collapsing them would silently regroup a user's resolved people back into separate 001A mentions and tell them nothing — a screen that looks correct and is wrong. A real error is classified **before** the schema-absence sentinel, because TanStack keeps the last successful `data` beside a failed refetch. `failed` shows "Author identities could not be loaded" with a retry and no editable controls; `stale` keeps the known-good graph on screen, labels it last-known, and disables every write. Mutations are gated in the hook itself, not only in the UI, so a stale render cannot get a decision through against a graph nobody could read. Analytics keeps its keyword, year and study-type charts either way and warns above the author selector rather than quietly reverting to name grouping. No raw Postgres/PostgREST text reaches the interface.
- **Compatibility with a database that predates the migration.** Reads distinguish "not installed here" (`null`) from "installed, nothing decided" (empty). The detector requires **both** a missing-object code (`42P01`/`42883`/`42704`/`PGRST205`/`PGRST202`) **and** a 001C object name, so a permission failure or an unrelated missing table still surfaces as the real error. A Preview built against pre-migration Production falls back to 001A grouping and reports the manager unavailable.
- **Account export.** Four additive category files (`data/author_identities.json`, `_aliases`, `_links`, `_merges`), every column exported, with compile-time exhaustiveness guards. **`ACCOUNT_EXPORT_VERSION` stays 2**: the contract bumps only when an existing file changes shape, and 001C reshapes none — the 1 → 2 rationale states the same boundary explicitly.
- **Export survives the rollout window, all-or-none.** Unconditional identity reads would fail a full export on any environment that predates the migration — including this branch's own Preview. `author_identities` is the probe: if *it* reports a missing object, all four categories export as present-but-empty; if it answers, the other three must succeed on their own terms, so a **partial** installation fails closed rather than silently dropping decisions the user made. Permission denials, RLS refusals, network failures, malformed queries, missing *unrelated* tables and ownership-integrity violations all still fail the export — the classifier is the same narrow one the UI uses, demanding both a missing-object code and a 001C object name.
- **Test-suite ownership updated, not weakened.** Suite 009's blanket "no identity table exists" assertion stopped being a statement about 001B the day 001C shipped, so it was narrowed to the designs 001C did **not** choose (a flat `authors`, a global `people`/`person`, a user-independent `author_aliases`) and paired with a stronger permanent invariant asserted against the ORCID-bearing fixtures: **nothing 001B stores ever creates an identity row**. Suite 003's SECURITY DEFINER inventory went 20 → 29 with all nine new functions classified.
- **Two real defects found by the E2E flows, both fixed.** `ANALYTICS_SELECT` omitted `author_provenance`, so ORCID candidates and collective detection silently could not work; and no paper mutation invalidated the identity query, so after an authors edit the client kept showing links the database had already deleted. Paper update, paper delete and duplicate merge now all invalidate the identity dataset.
- **The one invariant a constraint cannot enforce, tested under real concurrency.** A link race is decided by the unique `(paper_id, author_index)`, and a second outgoing merge edge is unstorable because `source_identity_id` is the primary key — but the merge **cycle** rule depends on root resolution reading rows a concurrent transaction has not committed. Without the per-user `pg_advisory_xact_lock`, two tabs merging A into B and B into A would each pass their own cycle check and both commit, leaving a cluster in which no identity has a root. A second true-concurrency probe in the db-tests lifecycle releases both merges from a shared barrier and requires exactly one commit and one refusal **whose message is the cycle rejection** — a weaker assertion would pass even if the two calls never actually raced.
- **Local verification.** Full migration replay from empty; 959 pgTAP assertions across 11 suites (134 in suite 010) plus the framework-free verification, both concurrency probes and the catalog-fingerprint residue checks; 2676 unit tests across 102 files; 162 local E2E tests including eleven identity acceptance flows and a seed-time cross-user isolation probe over the real Data API; lint at its 0-error baseline; typecheck and build clean.

---

## 2026-08-21 — AUTHOR-IDENTITY-RESOLUTION-001C: Production rollout and PR #231 merge — complete

Closes the chronology opened by the record above: that entry described a reviewed-ready implementation whose migration was deliberately unapplied, this one records it migrated, merged and deployed in Production. Implementation detail is not repeated here — only the durable operational facts.

- **Owner authorization.** The owner explicitly authorized applying migration `20260818120000` to Production and merging PR #231. The authorization covered **the migration and the merge only** — not Production DML, not unrelated DDL, not an Edge Function deployment, not a secrets or configuration change.
- **Migration applied.** `20260818120000_add_user_scoped_author_identity_resolution.sql` was applied to Production project `lioxtgiputfniqbktcsz` through the normal linked Supabase CLI path (`supabase db push --linked`), **2026-08-21T12:14:57Z → 12:15:19Z**, so the ledger records the exact reviewed version rather than a regenerated one. A dry run immediately beforehand proved the pending set was **exactly** that one migration (no seeds, no roles, no unrelated migration); the ledger advanced **74 → 75** and `20260818120000` is now the latest applied version. No other migration was applied.
- **Four identity tables installed, and empty.** `author_identities`, `author_identity_aliases`, `author_identity_links` and `author_identity_merges` exist and held **0 rows** immediately after the migration and again after the frontend deployment. **No historical identity backfill occurred** — and structurally could not have: the migration creates no identity row and its own verify block asserts the zero total. Against **783** existing papers that is the visible form of the product rule — two papers sharing a valid ORCID remain two unresolved mentions until a user resolves them.
- **Existing paper data unchanged.** A content fingerprint over `papers (id, authors, author_provenance, updated_at)` was captured **before** the migration and re-checked after it and again after deployment: `7231abc3d90e9df439ea4e15105c111e` at every probe. `papers.id` remains the primary key.
- **User scoping is structural, on both endpoints of every edge.** All five composite `(user_id, …)` foreign keys are live — alias → identity, link → identity, link → **paper**, and both merge endpoints — which is why the migration adds **`papers_user_id_id_key UNIQUE (user_id, id)`**, verified present alongside the unchanged `papers_pkey`. A cross-user edge cannot be stored, not merely cannot be reached.
- **FORCE RLS and least privilege, verified against the catalog rather than `information_schema`.** RLS is **enabled and forced** on all four tables under the seven reviewed policies. `information_schema.role_table_grants` silently filters by the querying role and returns nothing useful here, so the grants were read from `aclexplode()` over `pg_class.relacl` and `pg_attribute.attacl`: **zero** privileges are held by `anon`, `service_role` or `PUBLIC`, and `authenticated` holds only `SELECT` plus column-level `UPDATE (preferred_name)` on identities, `SELECT, INSERT, DELETE` on aliases, and `SELECT` on links and merges. The REVOKE-then-GRANT block therefore held against Supabase's default grants in Production, as it did locally. Confirmed live at the API layer too: an unauthenticated Data API read of `author_identities` returns **`42501` permission denied** — not `PGRST205` — which simultaneously proves PostgREST reloaded its schema cache.
- **Nine functions, hardened, carrying the final reviewed signature.** All nine 001C functions are installed, each `SECURITY DEFINER`, owner `postgres`, `search_path=public`; the Remediation 002 signature is the live one, `create_author_identity_from_mention(uuid, integer, text, text, boolean)`. The trigger `papers_clear_author_identity_links_on_authors_change` is installed.
- **Production equals a clean replay of the reviewed migration.** Not inferred from a successful push: a from-scratch local replay on the same engine and Production were fingerprinted over the same **144 catalog items** — columns, constraints, indexes, policies, RLS flags, table grants, column grants, function definitions (`md5(pg_get_functiondef())`), EXECUTE grants and trigger definitions — producing the identical digest `ca066c8a174a6614780b9820eccdfdbf` on both sides. No temporary Production object was created to obtain it. Treat this as rollout verification evidence, not an API contract: recompute it, never cite it as a fixed value.
- **No Edge Function deployment.** 001C required none, and none occurred. `fetch-paper-metadata` (v16), `analyze-paper` (v16), `get-gemini-provider-quota` (v4) and `delete-account` (v1) were byte-identical in version, bundle hash and `updated_at` before and after. Identity data still disappears on account deletion through the `auth.users` FK cascade alone, with no function change.
- **Merge.** PR #231 merged **2026-08-21T14:12:33Z** as a **regular two-parent GitHub merge commit**, pinned to the approved head with `--match-head-commit`. Merge SHA **`bab7e9d17fec10ca117dc22d89069d7dbce9ac18`** (GitHub-verified); parent 1 `14c59a88d52fe0c51f918484b758eb62fc429533` (base), parent 2 `6e29922eb111a2fab32be095ddde2d41d847e273` (reviewed head). No squash, rebase, force-push or admin bypass; `main` advanced exactly to the merge SHA.
- **Merged scope.** **41 files, +12564/−160**, and the merge commit's tree is **identical to the reviewed head's tree**, so no intervening commit contributed content. Exactly one migration; zero changes to `supabase/functions/`, workflows, dependency manifests, Vercel configuration or `supabase/config.toml`.
- **Post-merge CI on the merge SHA.** Validate `32490896499`, DB Tests `32490896147`, E2E (local) `32490896139` — all **completed / success** on `main`.
- **Vercel Production.** The merge triggered the normal automatic deployment `dpl_3FjbUfYrkPccaajUWzTijgoLRbUZ` — Git-triggered, `target: production`, `READY`, `meta.githubCommitSha = bab7e9d17fec10ca117dc22d89069d7dbce9ac18`, no alias error. `app.paperlume.app` is bound to it and serves the application (HTTP 200). No manual Production deployment or promotion, and no Vercel configuration change.
- **No Production test data, and no unrelated Production mutation.** Only the authorized migration, the regular merge, and the automatic Vercel Production deployment that followed it. **No identity, alias, link or merge row was created to demonstrate behaviour** — the zero-row result above is the real state, not a cleaned-up one. No other DML, no Edge deploy, no secret, Google Cloud, Vercel-config, dependency, workflow or branch-protection change.
- **Branch preserved.** `feat/author-identity-resolution-001c` remains at `6e29922eb111a2fab32be095ddde2d41d847e273` and was not deleted.
- **001C is complete and live — and the boundary it inherited is unchanged.** The three layers stay distinct: 001A compares author *strings*, 001B records what a *source* stated, 001C records what *this user decided*. A matching ORCID across two rows is still **provenance a source stated, not a claim that the mentions are the same person**; person-level identity arises only from an explicit user action, and no automatic, fuzzy, affiliation, coauthor or AI matching was introduced by this rollout. The schema being live does not mean any historical author was resolved.

---

## 2026-08-23 — PUBMED-IN-APP-SEARCH-001: in-app PubMed discovery + `search-pubmed` Edge rollout — live in Production

- **No database change.** This rollout applied **no migration** and made no schema, RPC, RLS, grant or generated-type change. It is recorded here because it added and deployed a **new Edge Function**, which is an operational change to the Production runtime. The Local = Remote migration ledger is unaffected.
- **Edge deployment came before the frontend merge.** Under separate owner authorization, `search-pubmed` was deployed from the independently approved exact head `324f6ae70887bdb6b0e424501574acf1c1d9683f` with `supabase functions deploy search-pubmed --project-ref lioxtgiputfniqbktcsz`, completing **2026-08-23T08:14:59Z**. Production runtime: slug `search-pubmed`, id `583d859f-b4d8-409d-9818-2ef2be98c51b`, initial version **1**, `ACTIVE`, bundle `2d8dacaca2e280c139e9b4915278c03435025fff0aeb67ce7bd4220560dd3af4`. Only that function was added — `fetch-paper-metadata`, `analyze-paper`, `get-gemini-provider-quota` and `delete-account` were **not** redeployed and kept their versions and bundle hashes. **No new secret**, and no Production DML.
- **Non-destructive verification.** Against the Production endpoint: `OPTIONS` → **200** with the committed CORS headers; `GET` → **405 `method_not_allowed`**; unauthenticated `POST` → **401 `unauthenticated`**; and, from an already-existing signed-in Production session, `{"query":""}` → **400 `{"error":"invalid_request","message":"query is required."}`**. That last case is the informative one: it proves the worker boots, builds the caller-scoped client and validates the JWT through `auth.getUser()`, then stops at request validation **before** the `profiles.pubmed_api_key` lookup and before ESearch/ESummary. **No upstream PubMed request was made by these checks**, and no user data was touched.
- **Merge.** PR **#237** merged **2026-08-23T09:02:42Z** as a regular two-parent merge commit **`63b7d6a9ba775f8befa62f6128f34aaeb0468a9f`** — parent 1 the prior `main` `923934f09a69c506bbb2b192aaded85726a036ba`, parent 2 the approved head `324f6ae70887bdb6b0e424501574acf1c1d9683f`. The merge commit's tree is identical to the reviewed head's tree, so no intervening commit contributed content.
- **Post-merge CI on the merge SHA.** Validate `32629906561`, DB Tests `32629906550`, E2E (local) `32629906554` — all **completed / success** on `main`.
- **Vercel Production.** The merge triggered the normal automatic deployment `dpl_7a7Zxy2Trebs72WJbNPXYEsLtFWT` — Git-triggered, `target: production`, `READY`, `meta.githubCommitSha = 63b7d6a9ba775f8befa62f6128f34aaeb0468a9f` on `main`, no alias error, `app.paperlume.app` bound and serving (HTTP 200). No manual Production deployment or promotion, and no Vercel configuration change.
- **Owner acceptance.** The owner performed signed-in Production acceptance: Add Papers → PubMed Search returned real results against the live endpoint for the query `resistance training hypertrophy` (PubMed reported **2,509** matches — an observed 2026-08-23 acceptance-time count, not a stable invariant), and a real-iPhone pass reported the experience as correct.
- **Architecture boundary (C31).** PubMed discovery returns **transient search summaries**; the selected **PMIDs alone** enter the pre-existing canonical importer (`bulkImportPapers` → `fetch-paper-metadata` → normalization → `safe_bulk_insert_papers`). No ESummary field is persisted, and a result carrying a DOI still imports by PMID.
- **Immediate display-only follow-up.** Acceptance surfaced one gap — discovery cards rendered raw PubMed publication types the user had already hidden in their Study Type Exclusion Pool. PR **#238** (merged **2026-08-23T11:48:50Z** as `0751607224074e63164ebe2aa93843d467136461`) filtered those badges at render time. It changed frontend files and tests only: **no** schema, RPC, RLS, Edge Function, classifier, normalization or importer change, and **no** Edge deployment — so it has no separate entry here. Its behaviour is current state, documented in [start-here.md](start-here.md).

---

## 2026-08-23 — AI-PROJECT-TAG-SUGGESTIONS-001A: `suggest-paper-organization` Edge rollout — backend live in Production

- **No database change.** This rollout applied **no migration** and made no schema, RPC, RLS, grant or generated-type change. It is recorded here because it added and deployed a **new Edge Function**, which is an operational change to the Production runtime. The Local = Remote migration ledger is unaffected — it stayed at 75 entries, latest `20260818120000_add_user_scoped_author_identity_resolution` — and **no new secret** was added: the function reuses the existing `GEMINI_API_KEY` and the optional `GEMINI_MODEL`.
- **Merge preceded deployment here, unlike `search-pubmed`.** The ordering rule is that the endpoint must not lag the UI that calls it; `001A` ships **no UI at all**, so merging first exposed nothing. PR **#240** merged **2026-08-23T19:04:42Z** as a regular two-parent merge commit **`57c17d7056edfcbf49551fe77061acb0404e8ab0`** — parent 1 the prior `main` `86b59b0c5f784d1465ff9505bd50d6512ef7893f`, parent 2 the approved head `3e783548bb8fa668804babee748d5a314bdc2bf9`. The merge commit's tree is identical to the reviewed head's tree, so no intervening commit contributed content.
- **Post-merge CI on the merge SHA.** Validate, DB Tests and E2E (local) all **completed / success** on `main`.
- **Edge deployment.** Under separate owner authorization, `suggest-paper-organization` was deployed from a worktree byte-identical to the merged commit `57c17d7056edfcbf49551fe77061acb0404e8ab0` with `supabase functions deploy suggest-paper-organization --project-ref lioxtgiputfniqbktcsz`. Production runtime **as observed at rollout — a dated snapshot, not a durable invariant** (query `supabase functions list --project-ref <project-ref>` for live state): slug `suggest-paper-organization`, id `7c17c669-e15a-44d2-aba0-6254b1da3cbf`, initial version **1**, `ACTIVE`, `verify_jwt = false`, bundle `d57d807cd4c233cf332e37969afbefeae1810b9545368791d1703bbde3899104`. Only that function was added — `fetch-paper-metadata`, `analyze-paper`, `get-gemini-provider-quota`, `delete-account` and `search-pubmed` were **not** redeployed and kept their versions and bundle hashes.
- **Non-destructive verification.** Against the Production endpoint: `OPTIONS` → **200** with the committed CORS headers; `GET` → **405 `method_not_allowed`**; unauthenticated `POST` → **401 `unauthenticated`**; authenticated `{}` → **400 `invalid_request` / `invalid_paper_id`**; authenticated title-only draft → **400 `invalid_request` / `insufficient_evidence`**; and an otherwise-valid request naming a paper owned by another user → **404 `paper_not_found`** with no disclosure that the row exists. **Those last two prove different things**: the title-only case stops at request validation, which runs *before* the ownership query, so it proves boot/auth/validation and **not** ownership; the foreign-paper case is the ownership proof, and only because its draft was otherwise valid and therefore reached the ownership check. None of the six consumed a quota unit — the counter's `used` and `updated_at` were both unchanged afterwards, so not even a consume/refund round trip occurred.
- **One authorized real generation.** A single live request returned **200** with exactly `existingProjects`, `existingTags`, `newProjects`, `newTags`, all arrays, no ephemeral `P#`/`T#` ref anywhere in the payload, and bounded reasons. It consumed **exactly one** `ai_analysis` unit and was not refunded. Deterministic before/after fingerprints over the account's Projects, Tags, `paper_projects`, `paper_tags`, every paper row and the specific paper sent were **byte-identical**, so the advisory/non-mutating contract held in Production, not only in tests.
- **The retry budget absorbed a real provider failure.** That one generation hit an upstream `503` on its first attempt, retried after 2 s and succeeded. The user-visible result was a normal 200 and no refund was issued, because a valid result was delivered — the first Production evidence of the bounded retry policy working on a genuine upstream fault rather than a simulated one.
- **Logging.** The rollout emitted only bounded operational lines — outcome labels, taxonomy counts, a provider status and class. An aggregate scan of the window found no bearer token, no API key, no JWT-like string, no UUID, no provider response body, and no line over 300 characters.
- **Vercel.** No Vercel action was taken. Production remained on the automatic deployment created by the #240 merge (`target: production`, `READY`, `meta.githubCommitSha = 57c17d7056edfcbf49551fe77061acb0404e8ab0`, `app.paperlume.app` bound). An Edge deployment does not touch Vercel, and a Vercel Preview can never be evidence about this endpoint.
- **Architecture boundary (C32).** The endpoint is **advisory**: it creates, assigns and persists nothing, and its only writes are the pre-existing `consume_ai_quota` / `refund_ai_quota` RPCs against the existing `ai_analysis` counter. No database identifier reaches Gemini — Projects/Tags cross as request-local `P#`/`T#` refs, and existing-entity suggestions resolve through that ref map alone.
- **Backend live is not feature shipped — at this date.** `AI-PROJECT-TAG-SUGGESTIONS-001B` — the Edit Paper suggestion UX — had **not** started. No frontend called this endpoint, so users had no suggestion feature; what the rollout bought is that the endpoint-before-UI gate is satisfied and `001B` could be built against a live, verified contract. It has since shipped and been accepted in Production — see the 2026-08-24 entry below.

---

## 2026-08-24 — AI-PROJECT-TAG-SUGGESTIONS-001B: Edit Paper AI organization surface — PR #242 merged; Production-accepted

- **No database change and no Edge change.** This rollout applied **no migration** and made no schema, RPC, RLS, grant or generated-type change, added **no new secret**, and changed **no file under `supabase/`** — so no Edge Function was deployed or redeployed. It is recorded here because it is the material rollout that made the AI organization feature reachable by users: `001A` shipped the endpoint with no caller, and `001B` shipped the caller. The Local = Remote migration ledger is unaffected — it stayed at 75 entries, latest `20260818120000_add_user_scoped_author_identity_resolution`.
- **Merge.** PR **#242** ("feat: add AI Project and Tag suggestions to Edit Paper") merged **2026-08-24T15:23:06Z** as a regular two-parent merge commit **`8159d353f3cdb76b332d6a0266f00c4d4772c566`** — parent 1 the prior `main` `558fc902b79cde847b0393889b720e94c06a333a`, parent 2 the approved head `aa8c3ce999bf09b0eab68a0ac8e4adefc45688d2`. The merge commit's tree is identical to the reviewed head's tree, so no intervening commit contributed content. The diff touches `README.md`, `docs/`, `e2e/`, `scripts/` and `src/` only — **zero** `supabase/` paths, which is the frontend-only claim as a checkable fact rather than an assertion.
- **What shipped.** A compact **AI organization** section in Edit Paper, above the Projects selector, with an explicit **Suggest Projects & Tags** action. Generation happens **only** on that click — never on dialog open, on abstract load, on keystroke, on Save or on opening a selector — and the request is built from the **unsaved draft** (title, abstract, parsed keywords, study type) plus the current local selection, because the user is asking about what they are editing rather than about the stored row. Suggested **existing** Projects/Tags become local dialog selections only; a proposed **new** Project/Tag requires its own explicit **Create & select** click, which creates the entity immediately through the existing `createProject` / `createTag` mutations. In both cases the **paper assignment persists only through the ordinary Save Changes path**, so cancelling assigns nothing. Because suggestions and paper analysis spend the one `ai_analysis` counter, the visible allowance is named **"AI requests"** — display copy only; no RPC, column or hook was renamed.
- **Deployment shape: frontend-only relative to `001A`.** No migration, no schema change, no new secret, no Edge source change, no Edge redeploy. The already-deployed `suggest-paper-organization` remained the backend contract throughout — the artifact the `001A` rollout deployed and verified on 2026-08-23, observed as version **1** at acceptance time (a dated observation, not a durable invariant; query `supabase functions list --project-ref <project-ref>` for live state). The frontend rolled out through the normal Vercel Git integration on the merge to `main`; no manual deployment or promotion was performed. The endpoint-before-UI rule was therefore satisfied *before* `001B` was built, which is the ordering the rule exists to produce — see [deployment.md](deployment.md) §7c.
- **Production acceptance — complete.** The owner completed full manual acceptance in the real Production application on **2026-08-24**. A real generation against the unchanged deployed function returned **HTTP 200** (`suggest-paper-organization` v1, POST event `1b0bc17d-2c51-4040-b716-612c834bcd50`, `2026-08-24T17:28:28.968Z`, 7,984 ms) and the UI rendered real Project and Tag suggestions with their reasons. Both persistence paths passed end to end:
  - **existing taxonomy** — Suggest → select a suggested existing Project/Tag → the selection enters ordinary Edit Paper state → **Save Changes** → reopen the paper → the assignment is still there;
  - **new taxonomy** — Suggest → **Create & select** on a genuinely new proposal → the taxonomy entity is created and the returned entity enters the Edit Paper selection → **Save Changes** → reopen the paper → the new entity and the intended assignment are both present.
- **Successful generation itself mutated nothing.** Acceptance confirmed the advisory contract in Production: nothing was automatically selected, nothing was automatically created, and a successful generation on its own persisted no paper or taxonomy assignment. Creation still requires the second explicit **Create & select** action, and assignment still requires Save. The successful generation consumed **one** unit of the shared `ai_analysis` allowance and was **not** refunded, which is the correct behaviour for a delivered result.
- **A temporary upstream provider degradation preceded acceptance.** The first manual acceptance attempts were blocked by degradation of the upstream Gemini Developer API (high latency and repeated HTTP 503s), affecting both `suggest-paper-organization` and the pre-existing `analyze-paper` in the same window. Read-only diagnosis — no code, deployment, secret, model or Google Cloud change — found **no** PaperLume code, key, model or quota defect, and **zero** Google 429 / quota-exceeded events; no timeout change was justified and none was made. The unchanged deployed functions later recovered and returned 200, and acceptance then completed successfully.

---

## 2026-09-02 — AI-MODEL-SELECTION-001A: entitlement, model catalog and per-user AI preference (`20260902120000`) — **implemented; Production migration NOT authorized**

- **One additive migration:** `20260902120000_add_ai_model_selection_foundation.sql`. It adds `public.user_entitlements.ai_model_selection_enabled` (BOOLEAN NOT NULL DEFAULT false, backfilled `true` for existing `pro` / `labs_team` rows in `active` or `trialing` status), the server-controlled `public.ai_model_catalog` seeded with exactly two rows (`google/gemini-3.5-flash`, `google/gemini-3.6-flash`), `public.user_ai_preferences` (one row per user, `ON DELETE CASCADE` from `auth.users`, FK to the catalog), the additive fail-closed `can_select_ai_model` column on `get_current_user_access()`, and two new SECURITY DEFINER RPCs — `set_current_user_ai_model(text)` and `clear_current_user_ai_model()`. It changes no plan name, quota, paper limit, storage limit, premium-taxonomy flag, Labs/Teams flag, billing identifier or usage counter. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C33**.
- **Security posture.** Both new tables carry `ENABLE` + `FORCE ROW LEVEL SECURITY`. Grants are stated REVOKE-first (the Supabase template grants ALL on a new table to `anon` / `authenticated` / `service_role` by default, so additive GRANTs alone would have described a surface the database did not have): `authenticated` holds **SELECT only** on both, and `anon` / `service_role` hold **nothing**. `ai_model_catalog` has a read-all SELECT policy for `authenticated`; `user_ai_preferences` has a SELECT-**own** policy and no write policy at all. Both new RPCs derive the caller from `auth.uid()`, take **no user-id parameter**, pin `search_path = public`, and hold EXECUTE for `authenticated` alone (revoked from PUBLIC, `anon` and `service_role`). The migration ends with a fail-closed `DO $verify$` block asserting the column shape, the exact backfill population, RLS enable+force, the grant matrix, the exact seed, the empty preference table, and the RPC posture — so a replay that produced a weaker schema fails at replay rather than shipping.
- **Runtime routing is deliberately unchanged.** `analyze-paper` and `suggest-paper-organization` still resolve the model solely through the global `GEMINI_MODEL` configuration and `supabase/functions/_shared/geminiModel.ts`, which is **byte-identical** to its prior blob (`9fde45a29c964aa1644b4bd455a7688ca03cc272`). Neither function reads `user_ai_preferences`, `ai_model_catalog` or `can_select_ai_model`, and **no file under `supabase/functions/` changed**. The current 90-second / zero-retry Gemini transport (PR #265) and the Production `gemini-3.6-flash` selection are untouched, as are prompts, request bodies, parsing and quota behaviour. There is **no per-model API key**: both seeded models are served by the same existing server-side `GEMINI_API_KEY`, and no secret was added, rotated or referenced.
- **No preference row was created for anyone.** Absence of a row means "use the system default", so backfilling would have converted "no opinion" into a choice the user never made. `handle_new_user()` was **not** extended.
- **Generated types:** `src/integrations/supabase/types.ts` regenerated from the **local** database (`supabase gen types typescript --local --schema public`); the diff is purely additive (+87 lines, 0 deletions) — the two new tables, `ai_model_selection_enabled` on `user_entitlements`, `can_select_ai_model` on `get_current_user_access`, and the two new RPC signatures. Not hand-edited (only the generator's trailing blank line normalized for `git diff --check`); the linked/Production schema was not used for generation.
- **Tests.** New pgTAP suite `011_ai_model_selection_foundation.test.sql` (**96 assertions**) covers the catalog allowlist and its constraints, the read/write posture, the fail-closed `can_select_ai_model` matrix (including the case that matters most — plan text `'pro'` with the flag `false` is **denied**), every setter rejection direction, upsert-stays-one-row, cross-user read and write isolation between two *entitled* users, the reset RPC, and the dormant-preference downgrade rules. `003_rpc_caller_scope_and_grants` moved from 29 to **31** SECURITY DEFINER functions and 23 to 25 directly-callable RPCs (plan 203 → 213); `008_account_deletion_cascade` proves `user_ai_preferences` cascades with the account while the shared catalog row survives (plan 79 → 84). `useCurrentUserAccess` gained `canSelectAiModel` with strict `=== true` comparison rather than truthiness coercion — `!!"false"` is `true`, which would hand a paid capability to a malformed row.
- **Not deployed.** No Production migration, no Production SQL, no Edge Function deploy, no secret or auth mutation, no Vercel action, and no provider request of any kind. The Local = Remote migration ledger is **unchanged** in Production; locally the chain is now 76 files, latest `20260902120000_add_ai_model_selection_foundation`.
- **The saved preference is in the full account export from day one** (`AI-MODEL-SELECTION-001A-CORRECTION-01`). `user_ai_preferences` ships as the singleton category `data/user_ai_preferences.json` carrying `user_id`, `preferred_model_id`, `created_at`, `updated_at`, with JSON `null` when the user has no explicit choice. The first draft of this work excluded it as "deferred to 001C, unreachable until a UI exists"; that reasoning was wrong, because `set_current_user_ai_model` is granted to `authenticated` and a real row can exist the moment the migration is applied. The read is S2-scoped (`.eq("user_id", …)`), singleton (`maybeSingle()`), ownership-verified, and never touches `ai_model_catalog` — the catalog stays out of the archive as global product metadata. A new narrow classifier (`isAiModelPreferenceSchemaMissing`) tolerates exactly one condition, a missing-object error naming `user_ai_preferences` during the schema-before-code rollout window; permission, RLS, auth, network, timeout, malformed and generic failures all still abort the whole export. `ACCOUNT_EXPORT_VERSION` stays **2** under the documented additive-category rule. The shared code/text matching behind both this and the 001C classifier moved to `src/lib/missingDatabaseObject.ts`; the 001C detector's own 19 tests pass unchanged, which is the evidence that extraction changed no behaviour.
- **Foundation is not feature.** There is **no Settings control** and **no AI operation consults the preference**. Runtime routing is `AI-MODEL-SELECTION-001B`; the visible Settings control is `AI-MODEL-SELECTION-001C`, which owns **no** export work.

---

## 2026-09-02 — AI-MODEL-SELECTION-001B: server-enforced per-user Gemini runtime routing — **implemented; NO migration; Production migration and Edge deploy NOT authorized**

- **No database change, and none was needed.** This work adds **no migration**, no schema, RPC, RLS, grant, seed or generated-type change; `src/integrations/supabase/types.ts` is untouched. It is recorded here because it changes the Production *runtime contract* of two Edge Functions, which is the same reason the `search-pubmed` and `suggest-paper-organization` rollouts appear above. The Local = Remote ledger is unaffected in both directions: Production still stands at 75 applied migrations (`20260902120000` is **not** applied there), and the local chain is unchanged at 76 files. The 001A schema, RPCs and posture are byte-identical — the whole task deliberately consumes the existing `get_current_user_access()`, SELECT-own preference and authenticated catalog SELECT surfaces rather than adding a resolver RPC for convenience. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C33**.
- **One shared implementation.** `supabase/functions/_shared/aiModelSelection.ts` (new) is the single runtime model-selection decision, used by **both** `analyze-paper` and `suggest-paper-organization`, so their authorization and fallback behaviour cannot drift. It is a pure module — no Deno APIs, no remote imports — so Vitest exercises the exact shipped code with a fake caller-scoped client.
- **Entitlement is re-checked on every AI operation.** Each function calls `get_current_user_access()` through the caller-authenticated (anon key + caller bearer token) client and honours a saved preference only on `can_select_ai_model === true`. Neither Edge Function compares `plan === 'pro'`, checks an email, or reads an internal role — the database access projection is the authority, and a dormant preference held by a downgraded user is **not even read**.
- **The catalog is the allowlist.** The preference is read from `user_ai_preferences` with an explicit `.eq("user_id", <authoritative auth.getUser() id>)` as defence in depth on top of the SELECT-own policy, then resolved against `ai_model_catalog` on an exact id filter. The returned row's `id` must match the requested id, `enabled` must be `true`, `provider` must be `google`, and `provider_model` must be non-empty and already trimmed. **No TypeScript list of model strings was created** — a second allowlist could disagree with the first, so the two seeded ids appear only as test fixtures.
- **`enabled` vs `selectable`, deliberately different at runtime.** A saved preference requires `enabled` only. `selectable = false` closes a model to *new* choices while the users who already chose it keep working; `enabled = false` retires it and falls back. Requiring **both** stays the setter's job — `set_current_user_ai_model` is unchanged.
- **Fail closed on the capability, open on the feature.** An access RPC error, a malformed access row, a preference read error, a malformed preference, a catalog read error, a missing/disabled/malformed catalog row and an unsupported provider **all** resolve to `resolveGeminiModel(GEMINI_MODEL)`. None becomes a PaperLume 402, none refunds a unit, and none fails the request: an unproven entitlement never routes, but nobody loses Analyze because a metadata read hiccuped. Selection happens after request validation and **before** the quota unit is spent, so it can cost nothing.
- **Only the model component of the provider URL changes.** Prompts, request bodies, `responseMimeType`, response parsing, extraction schemas, the Projects/Tags suggestion contract, quota consumption, refund semantics and provider-error classification are all untouched, and `_shared/geminiTransport.ts` is **byte-identical** — the 90-second / zero-retry policy (PR #265), a bounded Production diagnostic at this date and permanent Gemini policy since 2026-09-19 (C46), is unchanged in both direction and value. Both models are served by the **same existing `GEMINI_API_KEY`**, sent the same way (`x-goog-api-key`); no key was added, rotated, split per model or per user, and `GEMINI_MODEL` was not changed. The Gemini URL is now assembled in exactly one place, from a resolver-produced object rather than a bare string, so "send this user's request to an arbitrary model" has no expressible form.
- **`get-gemini-provider-quota` behaviour is unchanged.** It keeps resolving and reporting the configured **system default** and was edited only to say so accurately. It is manager-only observational monitoring of the shared Google project, not a per-user routing report, so it and the two generation functions may now legitimately name different models for the same request. No multi-model Monitoring call was added; **C29 remains deferred**.
- **Bounded diagnostics only.** One routing line per provider-bound request (`model_routing source=… provider=google model=…`) and one bounded reason on an unexpected fallback (`access_lookup_failed`, `invalid_access_row`, `preference_lookup_failed`, `invalid_preference`, `catalog_lookup_failed`, `model_missing`, `model_disabled`, `invalid_catalog_row`, `unsupported_provider`). No user id, email, bearer token, API key, raw database error body or request content. The two ordinary states — not entitled, no preference — emit **no** warning, so the common path stays quiet.
- **Tests.** New `_shared/__tests__/aiModelSelection.test.ts` (**75 tests**) covers every fallback direction, both honoured models, the `enabled` / `selectable` asymmetry, unsupported providers, blank/untrimmed values, user-id scoping, per-request re-checking, the bounded-log shape and the absence of a hard-coded allowlist. New `analyze-paper/__tests__/modelRouting.test.ts` (**27 tests**) executes the shipped decision for each required routing case and reads the committed source for the wiring the Deno shell cannot execute. `suggest-paper-organization/__tests__/handler.test.ts` grew 90 → **113 tests**, exercising the real handler end to end with a fake `fetch` and asserting the exact URL POSTed for each case plus unchanged ownership, taxonomy, payload, quota and refund behaviour. Repository totals: 139 → **141** test files and 4,333 → **4,458** tests, all passing, with `lint`, `typecheck`, `build` and `build:extension` green and no new warnings. Because `npm run typecheck` does not cover `supabase/functions/**`, the three Edge entrypoints were additionally checked with real Deno (`deno check`): `suggest-paper-organization` and `get-gemini-provider-quota` clean, and `analyze-paper` carrying **only** the two pre-existing `RpcClient` structural diagnostics that are identical on `main`.
- **No caller-supplied model and no caller-supplied identity.** Verified mechanically over the changed code: the only model sources are the trusted `GEMINI_MODEL` environment default and the catalog after entitlement verification. Neither request contract has a model field, neither function reads a query parameter or any header but `Authorization`, and the shared resolver reads no request input at all.
- **Not deployed, and no UI.** No Production migration, no Production SQL of any kind, no Edge Function deploy, no secret or auth mutation, no `GEMINI_MODEL` change, no Vercel or Chrome Web Store action, and **no provider request**. No Settings control was added — that is `AI-MODEL-SELECTION-001C` — so with no UI an ordinary user does not newly encounter this capability; only an already-existing server-side preference would affect AI execution. When these two functions are eventually deployed, note that `_shared/aiModelSelection.ts` joins the bundle closure of **both** of them.

---

## 2026-09-02 — AI-MODEL-SELECTION-001C: the Settings model-selection control — **implemented; NO migration; no Edge change; not deployed**

- **No database change, and none was needed.** This work adds **no migration** and no schema, RPC, RLS, policy, grant, seed or generated-type change; `src/integrations/supabase/types.ts` is untouched and `supabase/migrations/` is unchanged. It is recorded here for the same reason the 001B entry above is: it completes a feature whose contract this ledger tracks. The local chain stays at 76 files, latest `20260902120000_add_ai_model_selection_foundation`, and nothing was applied anywhere. Durable decisions: [decisions-and-triggers.md](decisions-and-triggers.md) **C33** and **C34**.
- **No Edge Function change either.** Nothing under `supabase/functions/` was modified. `_shared/aiModelSelection.ts`, `_shared/geminiModel.ts`, `_shared/geminiTransport.ts`, both generation entrypoints and `get-gemini-provider-quota` are byte-identical to their 001B state, so the runtime contract this ledger records is unchanged in both direction and value. `supabase/config.toml` is unchanged.
- **It consumes the 001A surfaces rather than adding new ones.** The Settings section reads `ai_model_catalog` (`id, provider, display_name, enabled, selectable, sort_order`, ordered `sort_order` then `id`) and the caller's own `user_ai_preferences` row (singleton, with an explicit `.eq("user_id", …)` over the SELECT-own policy), and writes **only** through `set_current_user_ai_model(p_model_id)` and `clear_current_user_ai_model()`. There is no direct `INSERT` / `UPDATE` / `UPSERT` / `DELETE` against either table anywhere in the frontend — which the grant matrix recorded in the 001A entry would deny regardless, since `authenticated` holds SELECT only. Opening Settings creates no preference row.
- **The gate is the server capability alone.** The control renders enabled only on `useCurrentUserAccess().access.canSelectAiModel === true`. No plan-name comparison, email, user-id allowlist, internal-role check or browser-storage flag exists in the surface, and the setter re-checks the same entitlement server-side regardless. Access loading renders no enabled control at all; an access-lookup error, a catalog read failure and a preference read failure each remove the control and offer a bounded retry, so a failed read is never displayed as "no preference".
- **The default stays server-side.** "Paperlume default" is a UI-only sentinel (`__paperlume_default__`) meaning *no saved row*; it calls the clear RPC, is never passed to the setter, and deliberately embeds no provider model — so a future `GEMINI_MODEL` change remains an environment change rather than a frontend-deploy dependency (**C34**). An explicit Gemini 3.5 pin and "no preference" are distinct states even though they currently route identically.
- **Lifecycle states are reported, not corrected.** `enabled = true, selectable = false` shows as the current, still-honoured choice but disabled for new selection — matching the runtime asymmetry the 001B entry records. A disabled or catalog-missing saved model reports that Paperlume is using the default, exactly as the runtime behaves, and is never silently rewritten. A downgraded user holding a dormant preference can clear it but not change it.
- **Tests.** New `src/hooks/__tests__/useAiModelSettings.test.ts` (**31 tests**) covers the approved catalog projection, deterministic ordering, the explicit `user_id` predicate, no-row-versus-failure, both RPC call shapes (including that the setter receives **only** `p_model_id` and the clear RPC receives **no argument at all**), every structured rejection class and its targeted refresh, and — read from the committed source — that no write verb and no third RPC appear in the module. New `src/components/settings/__tests__/AiModelSettingsSection.test.tsx` (**27 tests**) covers every rendered state and asserts statically that the component contains no plan/email/role gate, no hard-coded model id and no `GEMINI_MODEL` authority. New `src/components/settings/__tests__/SettingsDialog.aiModel.test.tsx` (**10 tests**) drives the composed dialog against a mocked Supabase client and proves opening Settings performs no preference write, saving does not close the dialog, and no direct table write is ever issued. Repository totals: 141 → **144** test files and 4,458 → **4,526** tests (+68: 31 + 27 + 10), all passing, with `lint` (18 pre-existing warnings, unchanged), `typecheck`, `build` and `build:extension` green.
- **E2E.** New `e2e/ai-model-settings.spec.ts` proves the non-entitled seeded user gets no selector and that Settings stays reachable at 390×640 (through the navigation drawer, with real geometry and `elementFromPoint` checks rather than `toBeVisible` alone), and — as a **disposable per-run entitled account** — that a saved model and a reset both survive Settings close/reopen. Entitlement for that account is granted the way Production would grant it: one server-side write to `user_entitlements.ai_model_selection_enabled`, with the plan left `free`, so the spec demonstrates that the **flag** and not the plan name is the gate. The deterministic seed users are unchanged and never acquire a preference row. The lifecycle then proves the privileged half the browser cannot see — that the final reset really removed the row — by reading it through the account's **own** authenticated SELECT-own path, because `service_role` is deliberately revoked on `user_ai_preferences` (001A) and must stay that way. No Edge Function is served and **no Gemini request is made**.
- **Not deployed.** No Production migration, no Production SQL, no Production database write, no Edge Function deploy, no secret or auth mutation, no `GEMINI_MODEL` change, no Vercel or Chrome Web Store action, and **no provider request of any kind**.

---

## 2026-09-03 — AI-MODEL-SELECTION-001D: Gemini 3.7 and 3.8 join the selectable catalog (`20260903120000`) — **implemented; Production migration NOT authorized**

- **One additive migration:** `20260903120000_add_gemini_37_38_catalog_models.sql`. It inserts exactly two rows into `public.ai_model_catalog` — `google/gemini-3.7-flash` (provider `google`, provider model `gemini-3.7-flash`, display name **Gemini 3.7 Flash**, `enabled`, `selectable`, `sort_order` 30) and `google/gemini-3.8-flash` (provider model `gemini-3.8-flash`, **Gemini 3.8 Flash**, `enabled`, `selectable`, `sort_order` 40) — bringing the catalog to four rows in order 3.5 / 3.6 / 3.7 / 3.8. It creates no table, column, index, constraint, policy, grant, function or trigger, and changes no plan, quota, paper limit, storage limit, entitlement flag, billing identifier or usage counter. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C35**.
- **The 001A migration is untouched and its history stands.** `20260902120000_add_ai_model_selection_foundation.sql` is byte-identical, and its own entry above continues to say — accurately — that it initially seeded exactly Gemini 3.5 Flash and Gemini 3.6 Flash. That was true when it ran; this later migration expands the catalog to four. Historical entries are not rewritten to match a later state.
- **A plain INSERT with no `ON CONFLICT`, deliberately.** The primary key and the `(provider, provider_model)` UNIQUE constraint are the drift detector: if either id or provider model already existed in a state nobody reviewed, replay must fail visibly rather than reconcile a row into the shape this file expects. `ON CONFLICT DO UPDATE` would overwrite exactly the evidence worth seeing, and `DO NOTHING` would accept conflicting metadata in silence. `sort_order` continues the sparse 10/20 spacing, so nothing was renumbered.
- **A fail-closed self-check proves what it did *not* touch.** The closing `DO $verify$` block asserts the catalog holds exactly the four approved rows as whole-row tuples in exactly that order, and then — by timestamp rather than by trust, since every row this transaction wrote carries `updated_at = now()` and every row it did not predates that — that **no pre-existing catalog row was modified**, **no `user_ai_preferences` row was written**, and **no `user_entitlements` row was written**. It separately asserts that no preference points at a model this migration created, that the catalog gained no credential-bearing column, and that the 001A grant posture (`anon` nothing, `service_role` nothing, `authenticated` SELECT-only) is intact. A replay that produced a weaker or wider result fails at replay rather than shipping.
- **The saved-preference invariant is the one that mattered most.** Production holds one preference row, `google/gemini-3.6-flash` — the owner's explicit selection from the C34 canary. Adding catalog rows is additive product metadata: it is not rewritten, not cleared, not moved to 3.7 or 3.8, and not converted to "Paperlume default". The verify block refuses to commit if it were.
- **No runtime and no frontend production code changed, and none needed to.** Nothing under `supabase/functions/` was modified — `_shared/aiModelSelection.ts`, `_shared/geminiModel.ts`, `_shared/geminiTransport.ts`, both generation entrypoints and `get-gemini-provider-quota` are byte-identical to their 001B/001C state — and nothing under `src/components/settings/` or `src/hooks/` was modified either. That is the architectural claim 001B and 001C were built for: **the database catalog is the allowlist**, so the resolver reads the row's trimmed `provider_model` into the Gemini URL and the Settings control renders whatever `enabled AND selectable` rows a supported provider offers. Concrete 3.7/3.8 ids appear only in tests, fixtures and documentation. `src/integrations/supabase/types.ts` is unchanged: this migration adds data, not schema.
- **The request contract and the system default are unchanged.** `GEMINI_MODEL` is not touched and the system default stays **`gemini-3.5-flash`** (**C34**) — a catalog row makes a model selectable, never default. Prompts, request bodies, the JSON `responseMimeType` structured-output contract, the absence of sampling overrides, parsing, quota consumption, refunds, the 90-second timeout and the zero-retry policy are all unchanged. All four models are served by the **same existing server-side `GEMINI_API_KEY`**; no key was added, split per model or rotated.
- **Provider acceptance (Google first-party documentation, re-read 2026-09-03).** `gemini-3.7-flash` — **stable**, released **2026-08-13**, structured outputs supported, 1,048,576 in / 65,536 out, **no shutdown date announced**. `gemini-3.8-flash` — **stable** and Google's newest Flash model, released **2026-09-02**, structured outputs supported, same token limits, thinking levels low/medium/high, stable endpoint `gemini-3.8-flash`, **no shutdown date announced**. Neither is preview-only and neither documents a contract change Paperlume's existing `generateContent` call would fail.
- **Tests.** New database suite `supabase/tests/database/012_ai_model_catalog_expansion.test.sql` (**50 assertions**) owns the catalog as a list: exactly four rows, the exact ordered ids / provider models / display names / providers / sort orders, all four enabled and selectable, whole-row metadata identity, the unchanged column set and credential-free posture, RLS still enabled *and* forced with exactly one SELECT-only policy, `anon` still refused, `authenticated` still unable to INSERT/UPDATE/DELETE, `service_role` still holding nothing on either table, the setter accepting 3.7 and 3.8 for an entitled caller while still refusing unknown ids, a bare provider model string, an unapproved sibling and the floating `-latest` alias, a Free user still refused, and a saved 3.6 preference surviving the expansion. Suite `011` keeps every 001A authorization claim — the exhaustive catalog-contents assertions moved to 012 rather than being softened there, since all database suites run against the final migration state. Runtime and UI suites grew by fixtures only: `_shared/__tests__/aiModelSelection.test.ts` 75 → **83**, `analyze-paper/__tests__/modelRouting.test.ts` 27 → **29**, `suggest-paper-organization/__tests__/handler.test.ts` 113 → **115**, `useAiModelSettings.test.ts` 31 → **36**, `AiModelSettingsSection.test.tsx` 27 → **29**, `SettingsDialog.aiModel.test.tsx` 10 → **12**.
- **E2E.** `e2e/ai-model-settings.spec.ts` now asserts the entitled disposable account's dropdown contains exactly **Paperlume default, Gemini 3.5 Flash, Gemini 3.6 Flash, Gemini 3.7 Flash, Gemini 3.8 Flash**, in that order, read out of the live local database after a full migration replay — and persists one 001D model (3.8) through the real setter RPC and the migrated catalog FK before continuing to the pre-existing 3.6 → 3.5 → default path. No Edge Function is served and **no Gemini request is made**.
- **Not deployed.** No Production migration, no Production SQL, no Production database write, no Edge Function deploy, no secret or auth mutation, no `GEMINI_MODEL` change, no quota/pricing/billing change, no Vercel or Chrome Web Store action, and **no provider request of any kind**. The Local = Remote ledger is unchanged in Production; locally the chain is now 77 files, latest `20260903120000_add_gemini_37_38_catalog_models`. **Neither Gemini 3.7 nor Gemini 3.8 has been provider-verified anywhere** — that canary is a separately authorized post-rollout step.

---

## 2026-09-03 (later the same day) — AI-MODEL-SELECTION-001D rollout closure: merged, migrated to Production, canaried — **catalog live; 3.7/3.8 provider generation still unverified**

*This entry follows the 001D implementation entry above and records what happened after it. That entry stays as written: at the time it describes, the migration genuinely was repository-only and Production migration was not authorized. Nothing below rewrites it.*

- **Merged.** PR #269 merged into `main` as the regular two-parent merge commit `7f981f445773e70cb61bbdc4e052037c2de40d9e` (parents `0ad72f6f4bb2a8cbb40ad1f7290f77b8c004de39` and `2c7c71ab5968bab0dfa14beb7448308bca28c202`), 18 files, +1033 / −53. Merged-main `Validate`, `DB Tests` and `Extension (package + real browser)` all passed on the merge SHA, and Vercel deployed Production automatically from it. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C35**.
- **Migrated to Production — database only.** `20260903120000_add_gemini_37_38_catalog_models.sql` was applied through the normal `supabase db push --linked` path against project `lioxtgiputfniqbktcsz`, after a dry run confirmed it was the **only** pending migration (no seeds, no roles). The Production ledger now records `20260903120000 add_gemini_37_38_catalog_models` and Local = Remote parity is restored at **77 / 77**, zero pending, zero orphans.
- **The live catalog is now exactly four rows:** `google/gemini-3.5-flash` (10), `google/gemini-3.6-flash` (20), `google/gemini-3.7-flash` (30), `google/gemini-3.8-flash` (40) — all `enabled`, `selectable`, `provider = google`. No fifth row, no floating `-latest` alias, no preview model, no non-Google provider.
- **The additive claim was verified, not assumed.** The 3.5 and 3.6 rows had their persisted field values and timestamps unchanged before and after (`created_at` = `updated_at` = 2026-09-02 13:13:54.380516+00 on both), confirmed by identical pre/post row fingerprints. Preference state, entitlement state (6 rows, 1 model-selection-enabled), RLS enable+force, the single SELECT-only policy, the grant matrix (`authenticated` SELECT only; `anon` and `service_role` nothing) and the nine-column credential-free schema were all unchanged. The migration's own fail-closed `DO $verify$` block passed inside the same transaction.
- **No deployment accompanied the rollout, and none was needed.** No Edge Function was deployed, no secret changed, `GEMINI_MODEL` and `GEMINI_API_KEY` were untouched, and no frontend deploy was required for the two new model names — the live `AI-MODEL-SELECTION-001C` Settings control reads `ai_model_catalog` dynamically. Database migrations are **not** shipped by a Vercel deploy; this was a separate, separately authorized step.
- **Live UI acceptance.** After the migration the owner refreshed the app and Settings → AI Model listed exactly **Paperlume default, Gemini 3.5 Flash, Gemini 3.6 Flash, Gemini 3.7 Flash, Gemini 3.8 Flash**, in that order, with the previously saved Gemini 3.6 preference still selected — so the catalog expansion neither required a frontend allowlist nor rewrote an existing choice. This is manual live acceptance of model-list discovery and preference preservation, not a browser regression suite.
- **Production canaries — routing verified, generation not.** The owner selected 3.7, then 3.8, through the live UI; both selections persisted. Three Suggest Projects & Tags runs followed, all on `suggest-paper-organization` **v10**, each logging `source=user_preference` with the exact provider model and then failing with Google **HTTP 503**:

  | Model | Attempt | Execution id | Request id | Outcome |
  |---|---|---|---|---|
  | `gemini-3.7-flash` | 1 of 1 | `1c9b20eb-51de-4773-a272-477cfdb3adae` | `01a0668b-759d-72f1-936c-d4b8552ae4a8` | `provider_failure class=provider_unavailable detail=http_503 provider_attempts=1 refund=attempted` |
  | `gemini-3.8-flash` | 1 of 2 | `28f26561-1c4b-4476-9074-5bfec19fca06` | `01a06692-85af-7c55-83d9-40187fe37ec3` | same |
  | `gemini-3.8-flash` | 2 of 2 | `0e0994bc-c97c-4eac-86ba-4e56c0e4e0ea` | `01a06692-ae29-750d-bd0a-5a61fcacc72b` | same |

  Provider counters moved 3.7 `0 → 1` and 3.8 `0 → 2` — one provider request per user action, consistent with the unchanged zero-retry policy. **No Analyze Paper canary was run on either model**; the only Analyze routing line in the window belongs to the earlier 3.6 canary.
- **Interpretation, stated precisely.** The rollout and the routing integration are confirmed; **successful generation on 3.7 and 3.8 is not**. The routing logs argue **against** a Paperlume model-selection/routing defect as the cause — each request resolved the saved preference and carried the exact intended provider model before the provider returned 503 — so nothing here indicates a repair to `_shared/aiModelSelection.ts`, the catalog, the setter or the Settings control. That is a statement about these requests, not a proof that the resolver is defect-free in every respect. Equally, nothing here establishes an officially confirmed Google outage or a global failure of either model; it is provider-availability evidence for these requests. `refund=attempted` records that the refund path ran and is **not** proof that a refund succeeded. The system default remains `gemini-3.5-flash` (**C34**), no automatic failover exists, and no model was disabled or removed.

---

## 2026-09-03 — CHROME-EXTENSION-IMPORT-001D: deterministic import duplicate resolution and additive assignment (`20260903180000`) — **implemented; Production migration NOT authorized**

- **One migration:** `20260903180000_add_deterministic_import_duplicate_resolution.sql`. It replaces the body of `public.safe_bulk_insert_papers(uuid, jsonb)` and adds two new RPCs, `public.bulk_add_paper_projects(uuid[], uuid[])` and `public.bulk_add_paper_tags(uuid[], uuid[])`. It creates no table, column, index, constraint, policy or trigger; it writes, backfills and repairs no row; it changes no RLS policy and loosens no existing grant. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C36**.
- **The gap it closes.** `safe_bulk_insert_papers` answered a `unique_violation` with `{ status: "duplicate" }` and no paper id, so the canonical importer recorded the identifier as skipped and its assignment phase ran only over newly inserted ids. `/extension-import` therefore told the user, truthfully, that their selected Projects and Tags were **not** applied to the paper already in their library. That was fail-closed by design until deterministic duplicate identity existed. This migration supplies it.
- **Resolution mirrors the unique indexes, and nothing else.** On `unique_violation` the function reads only the attempted row's own `pmid` and `doi` and queries only `public.papers` scoped to `user_id = p_user_id`, comparing `pmid` as stored and `doi` through `lower()` — the exact semantics `idx_papers_user_pmid_unique` and `idx_papers_user_doi_unique` enforce, including their "only when non-null" restriction. **No title, fuzzy, trigram, author, year, journal, abstract, URL or metadata comparison participates, and no provider is called.** Candidates are collected as `array_agg(DISTINCT id)`, so one row matched by both of its identifiers is one candidate rather than an ambiguity.
- **Exactly one distinct candidate returns an id; anything else returns none.** Zero candidates (a `unique_violation` from some other constraint) and two-or-more candidates (a PMID naming paper A and a DOI naming paper B) both keep `status = "duplicate"` with **no `id`**. The two-row case is the one that mattered: both indexes are violated by different rows, and every available tie-break — constraint evaluation order, id order, creation order, closest title — is an accident rather than an answer, so the function refuses rather than filing someone's taxonomy against a paper they did not pick.
- **Everything else about the function is byte-for-byte the prior behaviour.** Same signature, same `SECURITY DEFINER`, same `search_path=public`, same `p_user_id = auth.uid()` guard with explicit NULL-auth rejection, same statistical-method canonicalization, same structured publication-type and author-provenance handling, same column list, same per-row exception isolation, same `inserted` and `error` results, same result ordering and `index` alignment. Cross-user leakage is structurally impossible: the candidate query is scoped to the already-validated caller, and uniqueness is per-user, so another account holding the same PMID is not a collision and not a candidate.
- **The additive RPCs contain no `DELETE`, and that is checked rather than asserted.** `bulk_set_paper_projects` / `bulk_set_paper_tags` are replace-all setters — correct for a row created moments ago that owns nothing, and exactly wrong for a paper that has existed for months, where they would delete every Project and Tag it was already filed under. The new pair validates that **every** referenced paper and **every** referenced Project/Tag belongs to `auth.uid()` *before* any write (so one foreign or unknown id rejects the whole call rather than producing a partial mutation), rejects a NULL array element as malformed input, treats an empty or absent selection as a no-op, and inserts with `SELECT DISTINCT … ON CONFLICT DO NOTHING` so repeated ids and already-present memberships are idempotent rather than errors. Both are `SECURITY DEFINER` with `search_path=public`, and follow the repository's REVOKE-first posture from `20260802025704`: `PUBLIC`, `anon` and `service_role` hold nothing; `authenticated` holds EXECUTE. The migration's closing `DO $verify$` block fails the migration if either new function contains a `delete`/`truncate`, if either existing setter has *stopped* containing one, if any of the three functions loses `SECURITY DEFINER` or its pinned `search_path`, if any grant is wrong, or if either per-user unique index is missing.
- **Application: opt-in, and only one caller opts in.** `bulkImportPapers` gains `applyAssignmentsToResolvedDuplicates` (default `false`). Without it the duplicate id is not even read, so Add Papers, PubMed Search and `bulkImportFromParsedData` behave exactly as before — parsed-file import does not accept the option at all, so passing it there is a type error rather than a silent no-op. The importer also now returns a **terminal result** (`BulkImportOutcome`) reported *after* the assignment phase: per-identifier `inserted` / `duplicate-resolved` / `duplicate-unresolved` / `failed`, plus per-category `not-requested` / `applied` / `failed` evidence for the inserted group and the resolved-duplicate group separately. `/extension-import` opts in and speaks only from that result; it re-resolves nothing itself and issues no lookup of its own. Newly inserted rows keep the existing `bulk_set_*` path and its existing warning semantics unchanged. Counters keep their meaning: a resolved duplicate is still **skipped**, never **added**. Cache invalidation follows the *attempt*, so a partial success still becomes visible.
- **Deployment ordering — web first is safe, by construction and by test.** Before the migration is applied, the deployed `safe_bulk_insert_papers` returns duplicates with no id; the client treats that as unresolved, calls neither new RPC (so it cannot call a function that does not exist), and reports the selection as not applied. After the migration, the same already-deployed client activates the additive path with **no second frontend deploy**. See [deployment.md](deployment.md) §6.3.
- **Tests.** New database suite `supabase/tests/database/013_import_duplicate_resolution.test.sql` (**77 assertions**): the full resolution matrix (new insert, PMID duplicate, case-folded DOI duplicate, both-identifiers-one-row, the split two-row ambiguity asserted in both directions, three-user isolation including that a third account importing both shared identifiers simply inserts), title equality proving nothing (twice — a duplicate title is not a duplicate, and a PMID collision follows the identifier rather than a matching title), the unchanged null-auth / mismatched-caller / `anon` guards, preserved provenance and canonicalization, per-row isolation in a mixed batch, and the additive RPCs' additivity, idempotency, multi-paper behaviour, all six fail-closed reference cases with a state assertion proving no partial mutation, authorization, and no-op-on-empty. Suite `003` extends its **exhaustive** inventory from 31 to 33 SECURITY DEFINER functions and its EXECUTE matrix from 25 to 27 directly-callable RPCs (213 → **223** assertions). `src/hooks/papers/__tests__/useBulkMutations-assignment.test.ts` grows 10 → **23** tests covering the setter-versus-additive split, the opt-in gate in both directions, both single-category paths, the both-selected path, the no-selection path, per-category failure, partial truthfulness, cache invalidation, unchanged progress-callback semantics, and that parsed-file import ignores a resolved duplicate id. Repository totals: 144 test files, 4,526 → **4,561** tests.
- **E2E.** `e2e/extension-import.spec.ts` replaces the now-obsolete "does not assign the selection to the existing paper" case with five: the PMID duplicate adding the selection while the two memberships it already had survive (asserted at the wire — `bulk_add_*` called, `bulk_set_*` not — and against the persisted row); a duplicate with no selection issuing no assignment RPC at all; a partial failure where `bulk_add_paper_tags` is failed at the HTTP boundary and the page reports the Project applied and the Tag not, with the pre-existing Tag intact and still exactly one row; a DOI duplicate resolved twice, the second time through a differently-cased DOI, which lands on the existing paper and creates no second row (stated precisely: canonical normalization lowercases DOI before the insert, so that case is an **end-to-end** result about the whole pipeline and is deliberately *not* cited as isolated proof of the SQL resolver's case branch — that proof is suite `013`, which persists mixed-case DOI data and calls the RPC directly); and the pre-migration compatibility case, which forwards the real RPC call and deletes `id` from the real duplicate response (asserting the strip actually fired, so the test cannot pass vacuously) and then requires that **no** additive RPC was called and the page says the selection was not applied. 19 tests, all green against a full local migration replay. No Edge Function is served and no PubMed/Crossref egress occurs.
- **Not deployed.** No Production migration, no Production SQL, no Production database write, no Edge Function source change or deploy, no secret or auth mutation, no provider request of any kind, no Vercel action, and **no Chrome Web Store action** — `extension/**` is byte-identical and the packaged artefact, permissions, listing, privacy answers and submission state are all untouched. Locally the chain is 78 files, latest `20260903180000_add_deterministic_import_duplicate_resolution`; Production remains at 77 with this migration local-only.
- **Forward pointer.** The status above is the state **at the time this entry was authored** and is kept as written. `20260903180000` was subsequently applied to Production — when, the ledger cannot say — and on **2026-09-11** it was verified live and its database/RPC semantics passed a bounded Production acceptance; see the 2026-09-11 closure entry at the end of this file.

---

## 2026-09-04 — ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001: durable, recoverable attachment cleanup (`20260904120000`) — **implemented; Production migration NOT authorized**

- **Two migrations, applied with an operator checkpoint between them.** `20260904110000_prepare_merge_lock_order.sql` (phase 1) replaces `merge_exact_duplicates` with a body that takes `LOCK TABLE public.papers IN ROW EXCLUSIVE MODE` before it re-parents `paper_attachments`, and does nothing else — no table, policy, grant, trigger or index, and no reference to the cleanup queue, tombstone, RPCs, drain or Storage fence, none of which exist at that point in the ledger. It exists because the merge as deployed in Production is the one writer that goes child-before-parent, which is the single order phase 2's barrier cannot tolerate; the two deadlock, with the migration as the victim. No barrier reordering fixes it, because a stale bundle's direct paper deletion goes parent-before-child, so one of the two always cycles. And it cannot be fixed inside phase 2, because `CREATE OR REPLACE FUNCTION` does not drain in-flight executions (measured on PostgreSQL 17.6: the replacement returned in 32 ms and the running call still completed with the old body). So phase 1 must commit, every transaction predating it must end — verified, not waited out, with the query in [deployment.md](deployment.md) §6.4 — and only then may phase 2 run. Phase 2 asserts both conditions itself, fail-closed, before taking a lock. Phase 1 is semantically inert and safe to leave in place indefinitely if phase 2 is delayed.
- **Phase 2:** `20260904120000_add_recoverable_attachment_cleanup_queue.sql`. It creates two tables (`public.attachment_cleanup_queue`, `public.attachment_cleanup_tombstone`), two indexes, two RLS policies, four `SECURITY DEFINER` functions executable by `authenticated` (`delete_attachment_with_cleanup(uuid)`, `delete_papers_with_attachment_cleanup(uuid[])`, `finalize_attachment_upload(uuid, text, text, text, integer)` and the Storage-policy predicate `attachment_object_has_live_metadata(text)`), one `SECURITY DEFINER` trigger function plus its BEFORE INSERT trigger on `paper_attachments` (`reject_attachment_over_cleanup_intent()` / `trg_paper_attachments_block_cleanup_intent`) and one `SECURITY INVOKER` internal helper (`attachment_cleanup_path_is_safe(uuid, text, uuid)`). It replaces exactly one existing object — the `attachments_owner_delete` Storage policy, which keeps its name and its owner-prefix condition and gains one more (see below) — and narrows exactly two existing grants: `INSERT`, `UPDATE`, `DELETE` and `TRUNCATE` on `public.paper_attachments`, and `DELETE` and `TRUNCATE` on `public.papers`, are revoked from `authenticated`, `anon` and `PUBLIC` — leaving `SELECT` on the former and `SELECT`/`INSERT`/`UPDATE` on the latter (see below). Otherwise it alters no existing table, column, trigger or policy, backfills and repairs no row, and touches no Storage *object*. The whole file runs inside an explicit `BEGIN … COMMIT`. It opens with the phase gate (which takes no lock, so a refusal costs nothing), then `LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE`, then `LOCK TABLE public.papers IN SHARE MODE`, then `LOCK TABLE public.paper_attachments IN ACCESS EXCLUSIVE MODE`. Durable decision: [decisions-and-triggers.md](decisions-and-triggers.md) **C37**.
- **The gap it closes, stated as it actually was.** The 2026-era entries in this ledger describing attachment cleanup as best-effort were **accurate for their time and are not rewritten**. Until this migration, `deletePaper` / `bulkDeletePapers` read the attachment paths, deleted the papers (metadata cascading, quota refunding), and then made one `storage.remove()` whose failure was caught and logged as non-critical. After the delete, those paths existed nowhere but a local variable in one browser tab: a refresh, a crash or a closed laptop destroyed the only remaining knowledge of an object that still existed, and the orphan survived until account deletion swept the namespace. `deleteAttachment` had the mirror problem — Storage first, metadata second — where a failed metadata delete left a row and its quota charge pointing at a file that was already gone. Upload compensation had the same weakness in miniature: one un-inspected `remove()` with no durable record if it failed.
- **What replaced it: enqueue in the same transaction as the logical delete.** Both deletion RPCs write the Storage key into `attachment_cleanup_queue` and remove the metadata that named it in **one** Postgres transaction, so the key cannot stop being reachable without the database still holding it. `delete_papers_with_attachment_cleanup` additionally validates **every** paper id against `auth.uid()` before mutating anything (one foreign or unknown id rejects the whole call), normalises duplicate ids, rejects a NULL element, and refuses the entire call if any collected path fails namespace validation. The single-paper client calls the same function with a one-element array — one implementation, so the ordering cannot drift between the two paths.
- **The queue is closed to clients by both grant and policy.** RLS is enabled *and* forced; `authenticated` holds `SELECT` and `DELETE` on its own rows and **no INSERT and no UPDATE**, with the corresponding policies simply absent. A queue row is an instruction to delete a Storage object, so a client able to write one could schedule the destruction of its own valid attachments. `anon`, `PUBLIC` and `service_role` hold nothing. `(user_id, file_path)` is UNIQUE, so repeated intent is one job; `reason` is confined by CHECK to `attachment_delete` / `paper_delete` / `upload_compensation`; `user_id` cascades from `auth.users`; and there is deliberately **no FK to `papers` or `paper_attachments`**, because an intent that cascaded away with its paper would be destroyed by the statement it exists to outlive.
- **Upload is the subtle half, and a sequential existence check is not enough for it.** The failure to avoid is the mirror of the orphan: a metadata write whose HTTP response is lost *may still have committed*, so a browser that treats its own observed error as proof and deletes the object destroys a valid, quota-charged attachment. Asking the server "does a metadata row exist for this path?" in a second transaction does not fix that — it cannot see a transaction still in flight, and it answers "no" for exactly the write that is about to commit. So the metadata INSERT is not a client operation at all on this schema. `finalize_attachment_upload` takes a transaction-scoped advisory lock on `(auth.uid(), file_path)` **before it reads anything**, which makes two attempts at one object strictly ordered instead of concurrent; each then observes whatever the earlier one committed and returns `metadata_committed`, `metadata_present` (queueing nothing) or `cleanup_queued` (writing no metadata). Because the fresh-snapshot half of that argument is an isolation property rather than a lock property, the function asserts `READ COMMITTED` and refuses to run otherwise rather than silently reopening the window.
- **The metadata rejection path keeps the intent and drops the quota.** The INSERT runs inside a PL/pgSQL block with an `EXCEPTION` handler, so a rejection — a quota refusal, a constraint, anything — rolls back both the row and the storage quota the BEFORE INSERT trigger consumed for it, while the enclosing transaction survives to commit the `upload_compensation` queue row. Quota is charged exactly once on success and not at all on rejection.
- **A tombstone makes the exclusion a property of the table.** `trg_paper_attachments_block_cleanup_intent` refuses any `paper_attachments` INSERT whose `(user_id, file_path)` has a pending cleanup intent or a permanent cleanup tombstone. The trigger is where the exclusion stops depending on who is calling: it applies to the `SECURITY DEFINER` lifecycle writer as much as to anything else, so the rule belongs to the table rather than to one function's callers. (When this trigger was written, `authenticated` still held INSERT here and the trigger was the only thing standing between a stale bundle and a resurrected path; that grant is now revoked as well — see the lifecycle boundary below — so the two guards are independent rather than redundant.) It is named to sort before `trg_paper_attachments_check_storage_quota`, so a refusal costs no quota accounting.
- **The decision outlives the work, which is what makes idempotency durable.** A queue row is deleted the moment the drain confirms the object is gone. If that were the only record, a duplicated or delayed finalization arriving afterwards would find no metadata and no intent and would create metadata for a binary that no longer exists — and the ambiguous-response contract is precisely what asks clients to retry. `public.attachment_cleanup_tombstone` (`user_id`, `file_path`, `created_at`; PK on the pair) keeps that decision permanently. It has **no policy of any kind** and no privilege for any client role: it is read and written only by `SECURITY DEFINER` code, because a row a user could delete would be a row a user could delete in order to resurrect a removed object. Deletion-sourced cleanup is deliberately not tombstoned — only finalization creates metadata, so tombstoning those paths would grow a permanent record of every attachment ever deleted for no invariant.
- **Paper deletion and finalization are serialized on the paper.** `delete_papers_with_attachment_cleanup` snapshots the attachment paths it will queue and then deletes the papers; between those two steps an upload could commit an attachment the snapshot never saw, and the cascade would then destroy the only record of its Storage object. The FK does not help — it makes the cascade happen, it does not make the snapshot current. Both writers now take the same per-paper advisory lock (class `20260905`): deletion before its snapshot, in sorted id order; finalization before its first read, after the per-path lock. That ordering is what makes the protocol deadlock-free — finalization takes exactly one paper lock and deletion takes no path lock, so no cycle can form. When deletion wins, finalization finds no paper and declares the object garbage rather than raising, because raising would abort without recording anything and leave the binary as an orphan. A paper that exists but belongs to someone else is still refused outright: papers never change owner, so that is a bad request rather than a race.
- **The Storage delete policy gained a condition, and that is the stale-client answer.** After the migration a browser tab still running the pre-migration bundle can still attempt both historical destructive orderings, and no new client code reaches it. So `attachments_owner_delete` now also requires `NOT public.attachment_object_has_live_metadata(name)` — the owner may not delete an object a live `paper_attachments` row still names. Every legitimate path already removes or never had the metadata first, so all of them still work; both stale orderings fail safely instead. The fence exists **only after this migration commits** — it, the queue, the tombstone, the lifecycle RPCs and the drain are all created by it, together — so there is no pre-migration state in which the fence is active and none should be described. Against the **pre-migration** database there is no fence at all, and a stale tab's direct `DELETE FROM papers` behaves as it always has. Against the **post-migration** database that path is gone, because `DELETE` on `papers` is revoked: the stale tab is refused with `42501` at the `DELETE` itself and never reaches its Storage call. It fails early and strands nothing, which is the intent — but it is a refusal, not a path that keeps working. The predicate is `SECURITY DEFINER` so the fence sees all metadata rather than what the caller's RLS exposes, takes no user id and derives the caller from `auth.uid()`. `idx_paper_attachments_user_file_path` was added to serve it. Account deletion is unaffected: it sweeps with the elevated role, which bypasses RLS, and must — it exists to find objects no metadata row describes.
- **The lifecycle boundary: browsers stopped writing this table.** Every argument above is about which of two systems to trust when a browser and the database disagree, and that question only arises because the browser may write attachment metadata directly. It may not, after this migration: `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.paper_attachments FROM PUBLIC, anon, authenticated`, with `GRANT SELECT ... TO authenticated` restated so the read path cannot be taken along by accident. Metadata is thereafter created and destroyed only by the three `SECURITY DEFINER` RPCs, the cascade they initiate, and account deletion — which makes *"Postgres never removes ordinary user attachment metadata without recording the Storage cleanup intent in the same transaction"* a database-enforced Product invariant rather than a convention of the current bundle. `TRUNCATE` is included because it removes every row without firing a row trigger or consulting RLS: it is the one statement that could refund no quota and record no intent. `UPDATE` was already unreachable (this table has no UPDATE policy and never has), but Production carries the old platform-default ACL that granted the API roles everything, so the privilege is revoked rather than left standing on a technicality. This is a deliberate, feature-specific narrowing of `20260731162729_reconcile_data_api_grants` — every other grant in that migration stands. `service_role` is untouched: nothing writes this table with it today, but the account-deletion cascade and any future privileged repair are exactly what a server role is for. The now-dead `owner insert` / `owner delete` RLS policies are kept as defense in depth. `REFERENCES`, `TRIGGER` and `MAINTAIN` remain, as they do on every table by platform default; none can create or remove a row, and `TRIGGER` is inert besides — neither client role holds `CREATE` on schema `public`, so neither can define the function a trigger would need.
- **The cutover barrier, because a revoke waits for nobody.** `REVOKE` locks catalog rows, not the table. Without a barrier a direct metadata `INSERT` permission-checked *before* the cutover commits after it, and the Storage fence — asked whether live metadata names the object — gets "no" from a row that has not committed yet, permits the delete, and the row then commits: metadata present, quota charged, binary gone, with every guard in place and none of them able to see it. The migration therefore opens with a three-table barrier — `SHARE ROW EXCLUSIVE` on `auth.users`, then `SHARE` on `public.papers`, then `ACCESS EXCLUSIVE` on `public.paper_attachments` — and holds all three to commit. `ACCESS EXCLUSIVE` conflicts with `ROW EXCLUSIVE`, so acquiring it waits out every open writer; it conflicts with everything, so nothing new begins between the barrier and the revoke; and a table lock is released exactly at commit, when the new privileges become visible — a statement queued behind it processes the relation's invalidation as it takes its own lock and is planned against them, so it gets `42501` rather than a successful write. The two parents come first, in that order, because the migration's own foreign keys need `SHARE ROW EXCLUSIVE` on `auth.users` and acquiring that *after* the downstream barriers is a lock-order inversion that deadlocks against an ordinary account deletion; the modes and the ordering are derived in full in [decisions-and-triggers.md](decisions-and-triggers.md) **C37**. The explicit `BEGIN … COMMIT` is required for two independent reasons: `supabase db reset` runs a migration file statement-at-a-time in autocommit, where `LOCK TABLE` raises `25P01`; and the Storage fence and the revoke must become visible in the same instant, since a live fence with writable metadata can be walked past by an uncommitted INSERT, while a revoke landing first leaves a window in which a stale tab can still delete the binary of a row that committed moments earlier. It also makes the closing `DO $verify$` block's own promise true — nothing lands unless everything verifies. There is deliberately **no `lock_timeout`**: a timeout turns a correctness barrier into a race the migration sometimes loses. Operationally the migration blocks all writes to `auth.users` (signup, account deletion and Auth user mutation — reads and foreign-key reference checks continue), all access to `paper_attachments` (reads included), and all writes to `papers`, for its catalog-only, millisecond duration; and it waits beforehand for the longest open Auth, paper or attachment transaction. Apply it as any DDL, not during a bulk operation, accepting that a signup or sign-in arriving in the window waits rather than fails.
- **The parent boundary: the cascade is the other door.** `paper_attachments.paper_id` is `ON DELETE CASCADE` from `papers`, so deleting the parent removes attachment metadata without any statement naming the child — and the pre-migration bundle deletes papers with a raw `DELETE FROM papers`, reads the attachment paths beforehand, and only afterwards asks Storage to remove the binaries. Revoking direct DML on `paper_attachments` alone would therefore have left the invariant true only for callers who happened to name that table. `REVOKE DELETE, TRUNCATE ON public.papers FROM PUBLIC, anon, authenticated`, with `GRANT SELECT, INSERT, UPDATE` restated so ordinary paper authoring cannot be taken along by accident. `TRUNCATE` is included because it empties the table without firing a row trigger or consulting RLS, and the local platform default grants it to `anon` here (`anon=Dxtm` on `papers`). Exactly two functions still delete papers, and suite `003` pins that count and their names: the lifecycle RPC, and `merge_exact_duplicates`, which re-parents attachment rows onto the kept paper before removing the discards so nothing cascades and no object is stranded. Account deletion is the third path and is unaffected — it deletes the auth user and sweeps Storage itself.
- **The two-table cutover order is derived, and one existing function was re-declared to make it provable.** The lock on `papers` has to conflict with `ROW EXCLUSIVE` (or it drains no paper writers) and must not conflict with `ROW SHARE`/`ACCESS SHARE` (or it blocks the foreign-key check of an in-flight `paper_attachments` INSERT while that transaction holds the child the migration is waiting for) — which leaves `SHARE`. The order is forced too: child-first would put an in-flight `DELETE FROM papers`, holding the parent and needing the child for its cascade, on the other side of a cycle that cannot be repaired because that transaction is a browser's raw statement. Parent-first inverts the cycle onto this repository's own code, so `delete_papers_with_attachment_cleanup` (section 4) and `merge_exact_duplicates` (section 4b) each now take `LOCK TABLE public.papers IN ROW EXCLUSIVE MODE` before touching `paper_attachments`. That is the ONLY line that differs in `merge_exact_duplicates`; it is otherwise byte-identical to `20260817120000`, `ROW EXCLUSIVE` is self-compatible and is the lock its own DELETE takes moments later, so no ordinary concurrency changes. The resulting proof is one sentence: while the migration holds `SHARE` on `papers` and waits for `paper_attachments`, every session that can hold a `paper_attachments` lock needs at most `ACCESS SHARE` or `ROW SHARE` on `papers`, and `SHARE` grants both.
- **What a stale bundle can and cannot do after the cutover.** It can no longer create a valid metadata row, so the half-state that made both historical orderings dangerous is unreachable: its upload fails visibly at `42501` instead of quietly producing a damaged attachment, its Storage-first deletion is refused by the fence, and its lost-response compensation is refused too. Its **paper deletion** now fails at `42501` as well — and because that path reads the paths, deletes the papers and only then calls Storage, a refusal at step two means step three never runs, so it cannot strip binaries off papers it did not delete. What it does **not** gain is durable cleanup — it cannot call functionality it does not know exists, so it writes no queue row and no tombstone. If its refused upload's own immediate Storage cleanup also fails, that binary remains as an untracked orphan in the owner's private namespace until the account-deletion Storage sweep finds it. That residual is bounded by how long stale tabs live after the deploy and is documented rather than described as retry.
- **The ordering is proved with real concurrent connections, because a sequential suite cannot see it.** `runAttachmentFinalizationProbe` in `scripts/e2e-local.mjs` joins the two existing bounded, fail-closed probes: it refuses a non-`READ COMMITTED` transaction; it releases two barrier-synchronised workers onto the same path and requires exactly one `metadata_committed` + one `metadata_present` with one row, no cleanup row and the bytes charged once; it forces a deterministic quota rejection and requires one cleanup row, no metadata and no quota charge, then requires the retry to refuse to create metadata even with quota restored; and — the case the design exists for — it holds one finalization open, shows that the superseded existence check reads the stale absence that would have destroyed the file, and requires the corrected RPC to block on the serialization lock and return `metadata_present` instead. The mirror ordering (cleanup committed first) is required to refuse metadata too. `runMigrationCutoverProbe` proves the deployment-time half on the same terms: it restores the pre-cutover grant, opens a real direct `INSERT` and holds it, requires the `ACCESS EXCLUSIVE` barrier to queue behind it (read from `pg_locks`, not inferred), starts a second writer that must not overtake the pending barrier, then releases the first and requires the barrier to acquire, revoke and commit — after which the queued writer must be refused with `permission denied` rather than committed. It then checks the resulting posture end to end (direct INSERT/UPDATE/DELETE/TRUNCATE all refused, `SELECT` preserved, all three lifecycle RPCs still working with no client table grant) and repeats the whole race on the PARENT table — P-CUT-1, an in-flight `DELETE FROM papers` the barrier must queue behind on `papers` itself; P-CUT-2, a second paper deletion that must not overtake the pending barrier and must be refused with `permission denied` once it runs; P-CUT-3/4, direct `DELETE` and `TRUNCATE` refused afterwards while `SELECT`/`INSERT`/`UPDATE` still work; and P-CUT-5, the lifecycle RPC still deleting. It restores the hardened ACL for both tables in a `finally`, which the lane's catalog fingerprint independently confirms.
- **Path validation is one function, and the second segment is deliberately unconstrained on the delete paths.** `attachment_cleanup_path_is_safe` requires exactly `<user>/<paper>/<name>`, no empty / `.` / `..` segment, no backslash, no control character, bounded length, and a first segment exactly equal to the caller — the same boundary `storage.foldername(name)[1]` enforces in Storage RLS. It compares the second segment to a given paper id only where the caller's contract names one (upload finalization). It must not do so on the deletion paths: `merge_exact_duplicates` re-parents attachment rows onto the kept paper and leaves `file_path` untouched by design, so a valid merged attachment legitimately carries a different paper id in its path than in its row, and requiring them to match would make merged attachments undeletable.
- **Storage is never touched from SQL, and that is checked rather than reviewed.** The migration's closing `DO $verify$` block fails the migration if any of the three RPCs loses `SECURITY DEFINER` or its pinned `search_path=public`, if any grant is wrong, if `PUBLIC`/`anon`/`service_role` can execute one, if the queue's RLS/force/policy-set/grant posture drifts, if the auth cascade or the (user_id, file_path) uniqueness is missing, if a FK to `papers`/`paper_attachments` appears, if the helper stops being internal or invoker, if the helper accepts a foreign or traversal path or rejects the canonical one, if either storage-quota trigger on `paper_attachments` has gone, if the four `attachments` Storage owner policies are not all present, if the bucket has become public — or if any cleanup function's body references the `storage` schema at all. It additionally fails if the tombstone trigger or its function is missing or mis-postured, if that trigger's name stops sorting before the quota trigger's, if `finalize_attachment_upload` takes no transaction advisory lock, if it reads `paper_attachments` **before** it takes that lock (an ordering a single-connection test cannot see), or if a `queue_untracked_attachment_cleanup` function exists at all — the superseded compensation RPC whose sequential existence check made the race reachable. It finally asserts the post-cutover authority model from inside the barrier: that BOTH locks are still held at the moment the check runs — `ACCESS EXCLUSIVE` on `paper_attachments` and `SHARE` (specifically, not something stronger) on `papers` — so the posture is verified on tables nobody else can touch; that `authenticated` keeps `SELECT` on `paper_attachments` and holds none of `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE`; that it keeps `SELECT`/`INSERT`/`UPDATE` on `papers` and holds neither `DELETE` nor `TRUNCATE`; that `anon` holds nothing on either and `PUBLIC` nothing at all; that the table owner can still write both tables (or the RPCs would be broken by the revokes); that all three lifecycle RPCs are still `SECURITY DEFINER` and `authenticated`-executable; that both cross-table writers take their `papers` lock before they reach `paper_attachments`; and that an owner `SELECT` policy survives so the attachment list still reads.
- **Quota semantics are unchanged.** The BEFORE INSERT consume and AFTER DELETE refund triggers from `20260521030000` are untouched and still fire from the metadata DELETE inside the RPC's transaction. A queued-but-not-yet-removed object is therefore already refunded while physically present; making quota include pending bytes is a separate Product/accounting decision and was not taken.
- **Application: durable path plus a narrow pre-migration fallback.** New `src/lib/attachmentCleanup.ts` drains the caller's own queue — paginated, oldest-first with an `id` tie-break, bounded to 20 pages, `remove()` batched at 100, every path re-validated in the browser before the destructive call, both thrown and returned Storage failures treated as failures, acknowledgement only after Storage confirms, and no path/file name/paper id/user id ever logged. The bound is also honest about itself: the walk reports `completed` only when it actually observed the END of the queue (a short or empty window). If the last permitted window comes back FULL, more rows may exist that this pass will never see, so the result is `pending` with `pending: null` — an unknown remainder rather than a fabricated zero — even when every job it fetched was removed and acknowledged. The bound is not raised to avoid that state; the next authenticated session takes the following windows. And it holds no offset, because two tabs really do drain the same queue: offset paging is stable only if nothing shifts underneath it — read page 0, let another tab acknowledge twenty rows out of the front, read page 1, and twenty rows have slid into page 0's range where this pass will never look again, after which a short page 1 reads as "the queue is empty". The walk therefore repeatedly reads the HEAD and advances by DELETING what it finishes, which is the only thing that moves it forward.
- **Upload in the browser is now three lines of policy.** `useAttachments` uploads the binary, calls `finalize_attachment_upload`, and branches only on what the server said. It never INSERTs metadata on this schema and never decides that an object is garbage. On an ambiguous transport failure — thrown or returned — it repeats the same idempotent call once (`FINALIZE_MAX_ATTEMPTS = 2`, no timer, no backoff, no scheduled retry); if the database still does not answer, the object is left in place, no cleanup is claimed, and the user is told the upload could not be confirmed. Deleting on a guess is not reachable from any branch. `src/hooks/useAttachmentCleanupRecovery.ts` runs exactly one bounded pass per signed-in user, mounted once in the Dashboard shell, with no timer, no polling and no toast. `src/lib/attachmentCleanupAvailability.ts` recognises only the four cleanup object names under a missing-object code, and refuses even that once any cleanup object has answered in the session — so a partially installed schema fails visibly rather than silently downgrading every user to the old path. `src/hooks/papers/deletePapersCompat.ts` holds the pre-migration deletion sequence, with the one genuine fix that a returned `{ error }` from `remove()` now counts as a cleanup failure instead of being invisible.
- **Deployment ordering — web first is required, by construction and by test.** Before the migration is applied the deployed client sees `PGRST202`/`42883` naming a cleanup object, falls back, and behaves exactly as it did before this change (with the Storage-error observation fixed). After the migration the same already-deployed client activates the durable path with **no second frontend deploy**. Database-first is non-destructive but **not feature-functional**: until the new bundle reaches a tab, that tab cannot upload (its direct INSERT is refused) or delete (its Storage call is refused) an attachment. See [deployment.md](deployment.md) §6.4 and the four-combination table in §6.4a.
- **Generated types:** `src/integrations/supabase/types.ts` regenerated from the **local** database (`supabase gen types typescript --local --schema public`); the diff against `main` is purely additive (+81 lines, 0 deletions) — the two tables and the four function signatures. Not hand-edited (only the generator's trailing blank line normalized for `git diff --check`); the linked/Production schema was not used for generation.
- **Tests.** New database suite `supabase/tests/database/014_attachment_cleanup_recovery.test.sql` (**167 assertions**): the queue's shape, forced RLS, exactly-SELECT+DELETE policy set, grant matrix, uniqueness, reason domain, auth cascade and absent paper FK; cross-account read and acknowledgement isolation; the full matrix for all three RPCs including anonymous/foreign/unknown/NULL rejection with state assertions proving no partial mutation, the quota refund still firing, idempotent repeated intent and fail-closed unsafe paths; the whole upload state machine — metadata committed with the submitted values and the quota charged once, the repeated call reporting the committed row (and returning its id) while creating no second row, charging no second quota and scheduling nothing, the quota-rejected insert committing exactly one `upload_compensation` row with its quota rolled back, the retry refusing to create metadata even with quota to spare, the direct client INSERT over a queued path refused by the tombstone, and metadata and cleanup intent never coexisting for one path; the helper's posture and a 16-case accept/reject matrix; and that no cleanup function references the `storage` schema. The suite states in its own header what it CANNOT prove — the ordering, which every statement in a pgTAP transaction already serializes away — and names the concurrency probe that does. Suite `003` extends its exhaustive inventory from 33 to **38** SECURITY DEFINER functions (31 directly callable, 5 trigger-only, 2 internal) and gains a table-privilege inventory for the attachment lifecycle boundary — per privilege and per role on `paper_attachments`, plus the queue's read-and-acknowledge-only grant the tombstone's total absence of one, the parent table's own privilege matrix, and an exact inventory of the two functions that delete papers with the lock-order conformance both must satisfy — 223 → **281** assertions. Suite `007` gains the internal path helper as a fifth pinned non-RPC function (55 → **59**). Suite `008` proves both cleanup tables cascade with the account and have no paper FK, and that a neighbour's rows survive (84 → **94**). Suites `000`, `002` and `004` keep every ownership-trigger and quota-trigger assertion they had, but issue them as the table OWNER rather than as `authenticated`: after the revoke a direct client write is refused at the ACL before any trigger runs, so leaving them as they were would have made them pass while testing nothing. The writer that remains is the role the lifecycle RPCs execute as, which is exactly who those triggers now guard. `002` additionally re-proves cross-user deletion isolation through `delete_attachment_with_cleanup`, since the grant boundary now refuses everyone equally and that is a weaker statement than the one the suite exists to make (26 → **29**), and `004` pins the ACL boundary beside its existing `user_storage_usage` equivalents (25 → **28**). Suite `001` does the same for the parent: its cross-user paper-delete isolation moves to `delete_papers_with_attachment_cleanup`, with the raw `DELETE` and `TRUNCATE` refusals pinned alongside it (40 → **43**); and suite `010` routes its author-identity cascade case through the lifecycle RPC, which is the call the product now makes. The db-tests residue check now counts `attachment_cleanup_queue` **and** `attachment_cleanup_tombstone`. New application suites: `attachmentCleanup.test.ts` (41, including the five that pin the bounded drain's honesty — completion earned by a short final page, refused by a full one, the unknown remainder, no 21st page, and a truthful count when the walk did finish), `attachmentCleanupAvailability.test.ts` (17), `useAttachments.test.ts` (16), `useAttachmentCleanupRecovery.test.ts` (6), `usePaperMutations-attachmentCleanup.test.ts` (8), `useBulkMutations-attachmentCleanup.test.ts` (7), `deletePapersCompat.test.ts` (7). Repository totals: 144 → **151** test files, 4,561 → **4,669** tests; local pgTAP 1,326 → **1,455** assertions across 15 suites.
- **E2E.** `e2e/attachments.spec.ts` keeps all five existing cases and adds four, deterministic only at the HTTP boundary and never faking an outcome the server should decide: a forced Storage-delete failure on a direct attachment delete, proving the metadata row is gone, the queue row exists with `reason=attachment_delete`, the binary is still present and the UI says cleanup is pending — then, with the interception removed, that a reload's session-recovery pass removes the binary and clears the queue; the same for a **server-side** metadata rejection, produced by rewriting the finalization request's `p_file_name` to `null` so the database's own INSERT refuses it and commits the `upload_compensation` intent itself; the same for a paper deletion with `reason=paper_delete`, additionally asserting the paper row is **not** restored; and a genuine lost-response case — the first finalization request is DELIVERED with `route.fetch()` (so the transaction commits) and then its response destroyed with `route.abort()`, after which the browser's idempotent retry must produce exactly one metadata row, an empty queue and a binary that is still present. That last case is the correction's headline claim reproduced at the real HTTP boundary with no timing in it. Bulk deletion is pinned by unit and database tests rather than a browser case — it calls the identical RPC with a longer array — which is stated here rather than implied. Two further cases pin the lifecycle boundary at the browser: the pre-migration upload sequence replayed byte for byte against the post-migration schema — PUT the object, then a direct `.from("paper_attachments").insert(...)` — which must fail with `42501`, create no row, leave the binary in place, and then be cleanable by the old bundle's own `remove()` because no metadata names it (with the queue asserted **empty**, since a stale bundle gains no durable intent); and a live attachment whose metadata must survive a direct `.update()` and a direct `.delete()`, both `42501`, before the authoritative RPC removes both halves. A third pins the parent boundary at the browser: the old bundle's single and bulk `from("papers").delete()` calls must both fail with `42501`, and the paper, its attachment metadata, its binary and an empty cleanup queue must all survive. `e2e/attachments.spec.ts` therefore holds **15** cases.
- **Not deployed.** No Production migration, no Production SQL, no Production database write, no Production Storage read/write/delete, no Edge Function source change or deploy, no secret or auth mutation, no provider request of any kind, no Vercel action, and no Chrome Web Store action — `extension/**` and `supabase/functions/**` are byte-identical. Locally the chain is 79 files, latest `20260904120000_add_recoverable_attachment_cleanup_queue`; Production remains at 78 with this migration local-only.

## 2026-09-10 — ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001 rollout closure: merged, migrated to Production, wet-accepted — **live and technically closed**

*This entry follows the 2026-09-04 implementation entry above and records what happened after it. That entry stays as written: at the time it describes, the work genuinely was repository-only and the Production migration was not authorized.*

- **Merged in two PRs.** `#272` (`feat/attachment-orphan-cleanup-hardening-001`) merged as `a3d9a2e85919fedbc8fb56150d09ef9cb1af7207`, and the follow-up `#273` (`fix/attachment-phase2-production-acl-parity-001`) merged as `daefd093b70b6c9780cab98f8dff924ec694b1c7` — the ACL-parity correction that makes both revokes name the **role** rather than the privileges, so the cutover converges hosted Production's legacy ACL as well as a clean replay. At the time this closure record was authored, `main` was `daefd093` with tree `a51d6880`.
- **Migrated to Production in the two authorized phases.** `20260904110000_prepare_merge_lock_order.sql`, then a verified drain of the legacy `merge_exact_duplicates` body, then `20260904120000_add_recoverable_attachment_cleanup_queue.sql` behind its three-table barrier. The corrected frontend was already deployed, which is the ordering [deployment.md](deployment.md) §6.4 requires. **The exact application date is not recoverable** — `supabase_migrations.schema_migrations` carries no applied-at column — but it falls between the `#273` merge (2026-09-05) and the acceptance below.
- **Measured Production outcome.** Ledger **79 → 80**, latest `20260904120000`, each phase present exactly once. Ordinary `public` tables **26 → 28** (the queue and the tombstone). Tables carrying a direct `anon` ACL **19 → 17** — the two reconciled tables dropped out, and *only* those two. Phase 1's `merge_exact_duplicates` definition MD5 stayed `0eadb7e71b8515fee7a5f364fa32a2a3` across phase 2, proving the cutover did not disturb it. The lifecycle RPCs and helpers, both indexes, `trg_paper_attachments_block_cleanup_intent` and the `attachment_object_has_live_metadata` fence on `attachments_owner_delete` are all live, and the target ACLs hold: `authenticated` = `SELECT` only on `paper_attachments`, `SELECT`/`INSERT`/`UPDATE` on `papers`, `anon` nothing on either.
- **Bounded wet acceptance passed (2026-09-10).** Run against the real Production application and Supabase project on a **dedicated, empty Production account**, under an explicit budget of two disposable papers and six uploads (five used), every artifact carrying a unique run marker. Cases A–E all passed: normal upload → persistence across a reload → normal deletion; a forced Storage `503` leaving a durable `attachment_delete` queue row with the binary intact and the metadata gone; a **real** first `finalize_attachment_upload` whose response was destroyed at the browser boundary, reconciled by one idempotent retry into exactly one metadata row with no queue row and **no tombstone**; the stale destructive doors all refused (a `storage.remove()` of a live attachment deleting **zero** objects, and `42501` for direct `paper_attachments` UPDATE/DELETE and for a raw `DELETE FROM papers`); and a corrected paper deletion under a forced `503` producing a durable `paper_delete` row without resurrecting the paper. In both failure cases the next authenticated session drained the queue by itself — queue read, Storage `DELETE`, then acknowledgement — with no manual queue write and no admin Storage deletion.
- **Zero residue.** The acceptance account returned to zero papers, zero attachments, zero queue rows, zero tombstones and zero Storage objects; no marker artifact remains anywhere in Production; Production-wide attachment metadata and attachment Storage objects both returned to **10**, and the queue and tombstone tables are both empty globally. One zero-valued `user_storage_usage` row persists for that account — ordinary quota accounting created by the first upload, not an orphan. The acceptance account itself remains present by design.
- **Deliberately not done.** No `upload_compensation` tombstone was manufactured in Production; that permanent-rejection branch stays proven by the migration's own `DO $verify$`, pgTAP `014_attachment_cleanup_recovery.test.sql` and deterministic local E2E. No historical orphan hunt was performed, and none is claimed. No service-role or admin mutation, no SQL DML, no Auth or Storage admin action, no Edge deploy, no Vercel action, no secret or provider change, and no Chrome Web Store action.
- **Still open, and separate.** The repository-wide legacy Data API ACL item is untouched: **17 of Production's 28** ordinary `public` tables still carry a direct `anon` grant inherited from Supabase's old platform default. This initiative reconciled exactly two tables as a consequence of its own invariant; it is not a global ACL remediation and must not be read as one.

## 2026-09-10 — DATA-API-ACL-RECONCILIATION-001: the complete Data API client-role relation/sequence ACL matrix (`20260910212202`) — **implemented; Production migration NOT authorized**

- **What it is.** `20260910212202_reconcile_data_api_acls.sql` converges `PUBLIC`, `anon` and `authenticated` on all 28 ordinary `public` tables and the one sequence, and hardens the default privileges `postgres` hands to future tables and sequences in `public`. It is the completion of the work `20260731162729_reconcile_data_api_grants.sql` started; that migration was deliberately additive (GRANT only, no REVOKE) and **is not rewritten** — it remains an accurate record of what it did and why.
- **What it converges.** Three groups. **G1** — the 17 tables still carrying the platform's original blanket ACL (`anon` holding all eight privileges): revoked by role, then `authenticated` re-granted its exact surface, with `usage_counters` / `subscriptions` / `subscription_events` getting no re-grant at all because they have no client policy of any kind. **G2** — `papers` and `paper_attachments`, whose DML `20260904120000` already converged but whose `REFERENCES`/`TRIGGER`/`MAINTAIN` for `authenticated` it did not name; the DML sets are restated exactly as that migration left them. **G3** — the nine already-narrow tables, swept for `PUBLIC`/`anon` only: `authenticated` is deliberately not re-issued there, because `REVOKE ALL … FROM authenticated` would also drop the column-level `author_identities.preferred_name` grant, which a table-level re-GRANT cannot restore.
- **The sequence.** `papers_insert_order_seq` keeps `USAGE` for `authenticated` — the minimum a direct `papers` INSERT needs to evaluate its `nextval()` default — and loses `SELECT` and `UPDATE`, the latter being what permits `setval()`. `service_role` is absent from the sequence's `REVOKE`/`GRANT`, so its posture (`rwU` on Production, `wU` on a clean replay) is preserved as-is.
- **Future objects (D1a).** `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES/SEQUENCES FROM PUBLIC, anon, authenticated`. A new table whose author forgets its ACLs is now unreachable rather than exposed. This does **not** replace the per-object REVOKE-first rule; see [decisions-and-triggers.md](decisions-and-triggers.md) C38.
- **Explicitly not touched:** `service_role` (relation privileges, sequence privileges and default privileges), function EXECUTE and function default privileges, `supabase_admin` defaults, RLS/policies/FORCE-RLS flags, and the `paper_tags`/`paper_projects` SELECT/INSERT/DELETE contract. The migration references `service_role` in its preconditions and verification but names it in no privilege-mutating `GRANT`, `REVOKE` or `ALTER DEFAULT PRIVILEGES` statement; its exact observed posture is preserved, and the migration refuses to commit if that posture moved.
- **Two supported starting histories.** Hosted Production (`anon` holds everything on the 17; broad `postgres` defaults) and a clean replay under the current CLI (non-DML residue only). The preconditions accept exactly those two and refuse anything else — including a table or sequence added since the audit, whose intended surface nobody has reviewed. `postgres`'s `public` table and sequence default entry is judged **whole**: `anon` and `authenticated` must each match the same history, no direct `PUBLIC` default and no grantee outside `postgres`/`anon`/`authenticated`/`service_role` may exist, and `service_role` must be a recognised platform shape. An unexplained state stops the migration before it changes anything, rather than being normalized or silently preserved. Supabase's own 2026-10-30 move of existing projects to opt-in defaults produces the second shape, so it does not break the migration in either order.
- **Transactional and fail-closed.** The file is wrapped in explicit `BEGIN … COMMIT` — the second migration to do so, for the reason `20260904120000` documents: `supabase db reset` runs statements in autocommit, where a closing verification block would abort with earlier statements already committed (here: `authenticated` revoked and not yet re-granted). Its `DO $verify$` asserts direct **and** effective privileges for `PUBLIC`, `anon` and `authenticated`; an allowlist over every other grantee (on relations and the sequence only the owner, `authenticated` and `service_role`; in `postgres`'s `public` table/sequence defaults only the owner and `service_role`); the single column grant; the sequence; and `service_role` equality against a snapshot taken before the mutation — and it creates a throwaway table, view and sequence to prove what a *new* object actually inherits, dropping them again before commit.
- **Tests.** New suite `supabase/tests/database/015_data_api_acl_matrix.test.sql` (**88 assertions**): catalog-driven, exact-match, failing on over-grant as well as under-grant, and checking allowlists as well as named roles so a grantee nobody named fails it. It enumerates every Data-API-reachable relation kind (ordinary, partitioned, view, materialized view, foreign) so an unclassified future relation fails CI; asserts direct and effective privileges separately, using `grantee = 0` for PUBLIC rather than the `pg_get_userbyid(0)` idiom that silently matches nothing; pins the one column grant and proves no other `author_identities` column is updatable; pins `service_role` to the posture this initiative preserved rather than to a narrower target; proves the future-object defaults on real probe objects; runs Supabase's own documented revoke and proves it restores nothing; and adds a fail-closed SECURITY INVOKER routine inventory so a new invoker function cannot inherit PUBLIC EXECUTE unnoticed.
- **Hosted-parity replay lane.** `scripts/e2e-local.mjs` gains `runHostedAclParityLane`, run inside `npm run test:db:local` only. It resets to baseline `20260904120000`, proves suite 015 **fails** there, proves the migration **refuses** a default-privilege entry outside the audited histories before any change (an unexplained `authenticated` shape, NC6a; an unreviewed `authenticator` grantee, NC6b — each absent from the ledger afterwards, every ACL untouched, the lane restored byte-for-byte), seeds hosted Production's ACL state from `scripts/acl-parity/hosted-baseline-20260904120000.sql`, proves the seed reproduced Production **exactly** against the committed read-only reference (relations, routines and default privileges), proves suite 015 still fails, applies the pending migration through `supabase migration up --local` — the real file, never a transcription — then proves suite 015 passes, that `service_role` is byte-identical across the migration, that a new table with no ACL statements is both unreachable by every client role and rejected by CI, and that a third-party grantee added after the migration fails CI through the allowlist assertions (NC6c).
- **Review fix before merge (2026-09-11).** Independent review found the first version's default-privilege precondition checked `anon` alone. Because D1a revokes by name, that let an unexplained `authenticated` default be silently normalized and let a grantee nobody named (for example `authenticator`) survive the migration — both reproduced locally against that version, which committed in each case. The precondition now validates the whole entry and the final verification is an allowlist; the corrected file refuses both states before any change. The `authenticated` matrix, the sequence target, D1a, D2 and the `service_role` boundary are unchanged.
- **Repository state.** Local chain is 81 files, latest `20260910212202_reconcile_data_api_acls`. **Production remains at 80 with this migration local-only.** No Production migration, SQL, DML, DDL, GRANT/REVOKE or default-privilege change was performed; no Storage, Auth, Edge Function, Vercel, secret or Chrome Web Store action occurred. `src/**`, `extension/**` and `supabase/functions/**` are byte-identical, and `src/integrations/supabase/types.ts` is untouched — object privileges are not part of the generated types.
- **Forward pointer.** The status above is the state **at the time this entry was authored** and is kept as written. The migration was subsequently applied to Production on **2026-09-11**; see the closure entry below.

## 2026-09-11 — DATA-API-ACL-RECONCILIATION-001: Production closure (`20260910212202` applied) — **live in Production**

- **Merged.** PR #275 (`security/data-api-acl-reconciliation-001`) merged into `main` as the regular two-parent merge commit `9ca298ba14c32459200ea84db4fa16bd75e20057` — parents `8661c476f7121beffa5c3f2097e8c9a368b5ee25` (base) and `296eb43aa974c08e21c6db80f1318838b5a36908` (approved head) — with merge tree `b5632accc62708d832a07f898141429d38a8c51d`, identical to the approved head tree. `Validate`, `DB Tests` and `Extension` were green on the merge commit, and the automatic Vercel Production deployment reached `READY`.
- **Applied to Production exactly once.** `20260910212202_reconcile_data_api_acls.sql` was applied to `lioxtgiputfniqbktcsz` during a bounded operator rollout on **2026-09-11**, in **one** successful `supabase db push` that reached `Applying migration …` and exited `0`. No retry was needed, no `--include-all`, no migration repair, and no hand-copied SQL — the CLI applied the tracked file. **The exact application date is operator-log evidence, not ledger metadata**: `supabase_migrations.schema_migrations` carries no applied-at column, so the ledger can only prove the row exists, never when it landed.
- **Ledger.** **80 → 81**, latest migration `20260904120000` → **`20260910212202`**, present exactly once. `supabase migration list --linked` then showed full alignment at **81/81** — no local-only, no remote-only, no mismatch.
- **Measured outcome — the client-role surface.** Ordinary `public` tables carrying a direct `anon` grant: **17 → 0**. `PUBLIC` (grantee `0`) and `anon` now hold **no** direct entry and **no** effective privilege on any of the 28 ordinary tables or the one sequence. `authenticated` matches the reviewed matrix on **28 of 28** tables, direct and effective, with zero mismatches and no `TRUNCATE`, `REFERENCES`, `TRIGGER` or `MAINTAIN` surviving anywhere. No grantee outside `postgres`, `authenticated` and `service_role` holds anything on a `public` relation or sequence. Relation inventory is unchanged: 28 ordinary tables and one sequence, all owned by `postgres`, and no other Data API relation kind.
- **The sequence and the column grant.** `papers_insert_order_seq` is now `{postgres=rwU, authenticated=U, service_role=rwU}` — `authenticated` holds `USAGE` only (effective `USAGE`, no `SELECT`, no `UPDATE`), `anon` and `PUBLIC` nothing. `author_identities.preferred_name → authenticated UPDATE` remains the **sole** explicit column-level ACL in `public`, unchanged.
- **Future objects (D1a) hardened in Production.** `postgres`'s default privileges in `public` now name only the owner and `service_role`: TABLES `{postgres=arwdDxtm, service_role=arwdDxtm}`, SEQUENCES `{postgres=rwU, service_role=rwU}`. `PUBLIC`, `anon` and `authenticated` are absent from both, and there is still no global (schema-less) TABLE or SEQUENCE default entry. D1a does **not** replace the per-object rule: D2 still requires every migration creating an API-reachable object to `REVOKE` by role and `GRANT` its exact surface.
- **`service_role` preserved, not narrowed.** Its relation-privilege digest (`e8010e80…`, 163 entries across 20 tables plus the sequence), its sequence privileges (`SELECT, UPDATE, USAGE`) and all three of its default-privilege entries (tables `ALL`, sequences `SELECT, UPDATE, USAGE`, functions `EXECUTE`) are **byte-identical** to the pre-migration snapshot. It was compared only against its own preflight state, never against a narrower target.
- **Out of scope and verified unchanged.** Function privileges (44 routines in `public`) and function default privileges — **not hardened by this initiative**; `supabase_admin`'s default privileges; every default-privilege entry outside the migration's scope; RLS and FORCE-RLS flags (28 enabled, 26 forced, of 28 tables) and all 59 `public` policies. The migration's in-transaction probe objects left no residue.
- **Severity, stated correctly.** No anonymous Data API row exposure had been proven, and none is claimed: every policy requires `auth.uid() = user_id`, and PostgREST exposes neither a TRUNCATE verb nor DDL. This closed a **least-privilege / defense-in-depth** defect with a latent destructive capability behind it (RLS never governed `TRUNCATE`, `TRIGGER` or `MAINTAIN`) plus a **replay/regression** problem. It must **not** be described as a Production data-exposure incident.
- **Nothing else was mutated.** No application-table DML, no ad-hoc DDL, no manual `GRANT`/`REVOKE`, no manual `ALTER DEFAULT PRIVILEGES`, no migration repair, no Auth or Storage mutation, no Edge Function deployment, no secret or provider change, no manual Vercel deployment, and no Chrome Web Store action. Runtime observation was limited to non-mutating signed-out `GET`s of `/` and `/auth` (both `200`); no Playwright ran against Production.
- **Still open, and separate.** `service_role` least-privilege narrowing; function `EXECUTE` and function default-`EXECUTE` hardening; `supabase_admin` default hardening; FORCE-RLS harmonization; and any junction-table narrowing beyond today's contract. None of those is a regression introduced here — each is separate future security work.

## 2026-09-11 — CHROME-EXTENSION-IMPORT-001D Production closure: `20260903180000` verified live, database/RPC acceptance passed — **live in Production**

*This entry follows the 2026-09-03 implementation entry above and records what is true now. That entry stays as written: when it was authored, the migration genuinely was local-only and its Production application was not authorized.*

- **Historical implementation.** PR #271 (`feat/chrome-extension-import-001d-duplicate-resolution`) merged into `main` as `ef199d0bc1f2994db4736ae0c1184c499e78b9fc` on 2026-09-03 (21:25 UTC). It was built web-first on purpose: a database that predates `20260903180000` answers every duplicate with no `id`, and the client treats that as unresolved and calls neither additive RPC, so the web half was correct before, during and after the migration window ([deployment.md](deployment.md) §6.3).
- **Application date — not recoverable, and not asserted.** `supabase_migrations.schema_migrations` carries no applied-at column, so Production cannot say when the row landed. The earliest repository record that describes `20260903180000` as applied is the 2026-09-04 attachment-cleanup addendum in [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §27 (commit `8e91ce9`), which names it as Production's latest applied migration at that time. This entry asserts only what was verified: **live in Production as of 2026-09-11**.
- **Live Production verification (2026-09-11, read-only).** Queried as `postgres` inside transactions that reported `transaction_read_only = on`, before and after the acceptance. Ledger **81** rows, latest `20260910212202`, with `20260903180000` (`add_deterministic_import_duplicate_resolution`) present **exactly once**. Both identity indexes are exactly `(user_id, pmid) WHERE (pmid IS NOT NULL)` and `(user_id, lower(doi)) WHERE (doi IS NOT NULL)`. The live `prosrc` of `safe_bulk_insert_papers`, `bulk_add_paper_projects` and `bulk_add_paper_tags` is **byte-identical** (MD5) to this migration's definitions — and so are the replace-all `bulk_set_paper_projects` / `bulk_set_paper_tags`, which still delete and then insert, unchanged since `20260802025704`, and the `delete_papers_with_attachment_cleanup` used for cleanup. Each of the six is `SECURITY DEFINER` with `search_path=public`, has exactly one overload, and carries ACL `{postgres=X/postgres,authenticated=X/postgres}`: `authenticated` executes it; `anon`, `PUBLIC` and `service_role` do not.
- **Bounded wet acceptance (2026-09-11) — the database/RPC layer.** Every mutation went through an ordinary authenticated `supabase-js` session signed in as the **dedicated Production acceptance account** (`f896de5d-ffd5-49ff-a6a7-f06b44f4dc41`, created 2026-09-10 for acceptance and holding no user content) and called the same RPCs the importer calls — no service role, no SQL write, no impersonation. The data was synthetic: every title and name carried the run marker `_prod_extdup_accept_20260911T143748Z_881674`, PMIDs were nine digits and DOIs used the reserved `10.5555` prefix, and no PubMed or Crossref request was made.
  - **A — PMID.** The first insert returned `inserted`; the same PMID again returned `duplicate` **with the first row's id**, and exactly one row carries that PMID.
  - **B — DOI case.** Stored `10.5555/PaperLume-ExtDup-881674-CaseB`, then sent `10.5555/PAPERLUME-EXTDUP-881674-CASEB` straight to the RPC: `duplicate` with the existing id, still one row, stored DOI unchanged. This is the live proof of the resolver's `lower(doi)` rule, not of application-side normalization.
  - **C — ambiguity.** One row owning a PMID and another owning a DOI; an attempt carrying both returned `duplicate` with **no `id` key**, both rows were byte-identical afterwards, and no third row existed.
  - **D — Projects.** Project A was set through `bulk_set_paper_projects`, then `bulk_add_paper_projects` with Project B left exactly {A, B}; repeating the add changed nothing.
  - **E — Tags.** The same through `bulk_set_paper_tags` / `bulk_add_paper_tags`: exactly {A, B}, idempotent on repeat.
- **Zero residue.** Cleanup used the ordinary authenticated paths: `delete_papers_with_attachment_cleanup` for the four papers (`deleted_count 4`, `queued_count 0`), then owner deletes of the two Projects and two Tags. A read-only audit afterwards found zero marker papers, Projects or Tags anywhere in Production, zero junction rows for any run id, and — for the account — zero attachment metadata, cleanup-queue rows, tombstones and Storage objects; its pre-existing zero-byte `user_storage_usage` row is unchanged. The postflight matched the preflight exactly in ledger, function bodies and ACLs, indexes, and the aggregate papers/Projects/Tags/junction fingerprint of every other account.
- **The application boundary — current source and local regression, not Production.** `/extension-import` is the only shipping caller passing `applyAssignmentsToResolvedDuplicates: true`; `bulkImportPapers` acts on a duplicate id only when that option is `=== true`, and `bulkImportFromParsedData` does not accept it. Against this tree: `useBulkMutations-assignment.test.ts` 24/24 (23 when 001D merged; the 24th came with the attachment-cleanup work), `npm run test:db:local` PASS — 16 pgTAP suites, 1,543 assertions, including suite `013` — and `e2e/extension-import.spec.ts` 18/18 plus its auth setup.
- **Not wet-tested in Production.** The `/extension-import` browser flow itself rests on current source plus the deterministic local E2E. Add Papers, PubMed Search and file import were not exercised in Production; their default-off behaviour is proven from source and unit tests.
- **Nothing else was changed beyond ordinary sign-in bookkeeping.** No schema, migration, DDL, `GRANT`/`REVOKE`, default-privilege or policy change. No Auth account was created or deleted, and no administrative or product Auth change was performed: the acceptance used one ordinary password sign-in, which caused normal GoTrue authentication/session bookkeeping on the acceptance account (including the usual sign-in metadata), followed by a local-scope sign-out that revoked that acceptance session. No attachment, Storage, Edge Function, secret, provider, manual Vercel or Chrome Web Store action. Chrome Web Store publication and review are separate from this initiative.

## 2026-09-12 — AI-MULTI-PROVIDER-001A: provider-neutral AI runtime foundation — **implemented; NO migration; no second provider; NOT deployed**

- **Repository-only architectural refactor.** No migration, no regenerated types, no catalog row, no seed change, no secret, no Edge deploy, no Production SQL, no provider request of any kind. Nothing under `supabase/migrations/`, `supabase/tests/database/`, `src/` or `extension/` changed. Decision: **C39**.
- **What the seam is.** Model selection decides *which* model, a **provider adapter** decides *how* to speak to that provider, and a **runtime registry** decides which provider protocols PaperLume can speak at all. New: `_shared/aiProvider.ts` (contract), `_shared/aiProviderRegistry.ts` (registry + `resolveSystemDefaultAiModel`), `_shared/googleAiProvider.ts` (the Google adapter), `analyze-paper/prompt.ts` (the analysis prompt, moved verbatim so the request is executable in a test).
- **Registered providers: `google` only.** No Anthropic entry, no OpenAI entry, no placeholder that throws "not implemented", no endpoint, no credential accessor. `ai_model_catalog` remains the **model** allowlist; the registry is the **provider-protocol** allowlist and names no model string, so the two cannot become duplicates of each other. A hypothetical enabled `anthropic` / `openai` row still resolves to the system default with `unsupported_provider`, proven through the real handler on the wire.
- **`_shared/aiModelSelection.ts` is now provider-neutral.** It takes the system default as `{ provider, providerModel }`, returns the provider it was given or one a catalog row named and the registry accepted, builds no URL and contains no provider literal (asserted against its own source). `buildGeminiGenerateContentUrl` and `SUPPORTED_AI_PROVIDER` moved out; the resolver's provider type is narrowed to a *registered* provider, so the adapter lookup has no failure branch to mishandle after a quota unit is spent.
- **Both operations refactored; their provider requests and user-visible behaviour are unchanged** (the one log-only difference is below). `analyze-paper/index.ts` and `suggest-paper-organization/handler.ts` build a provider-neutral request (system instruction, one user-content string, `responseFormat: "json"`), call the resolved adapter, receive normalized text and run their **existing** parsers. `suggest-paper-organization/prompt.ts`'s `buildGeminiRequestBody` became `buildSuggestGenerationRequest`; `parse.ts`'s `extractProviderText` moved into the adapter. Prompts, suggestion caps (3/5/2/3, 400-char reason), the 60,000-character input bound, quota consume/refund, provider-error classification, status codes and user-facing wording are untouched.
- **Transport untouched.** `_shared/geminiTransport.ts` is byte-identical: the `AI-PROVIDER-90S-PROD-DIAGNOSTIC-001A` policy (90 s per attempt, zero retries) — at this date still a bounded Production diagnostic — is neither resolved nor generalised, and 001A explicitly does **not** assert it is right for any future provider. *(Those same two constants were later adopted as PaperLume's permanent Gemini policy on 2026-09-19; see C46 in [decisions-and-triggers.md](decisions-and-triggers.md).)*
- **Golden equivalence, mechanically.** The pre- and post-refactor implementations of **both** operations were executed side by side across 24 scenarios each, comparing status, response body, response headers, the exact provider URL / method / headers / request-body SHA-256, the RPC sequence, the table reads and every emitted log line. 47 of 48 comparisons are identical including logs; the differences that appear and disappear between runs are the transport's own `elapsed_ms` wall-clock jitter. Byte-for-byte golden request pins were also added for both operations (analyze body SHA-256 `3285186f…`, 1,973 bytes; suggest body SHA-256 `667b4e29…`, 3,530 bytes; the analysis system instruction SHA-256 `636b4ff6…` is unchanged from `main`).
- **The one deliberate difference, stated rather than hidden.** In `analyze-paper` only, a 2xx whose body is not JSON is now logged as the bounded `gemini_unreadable_response` instead of the JSON parse error's own message, which quotes a fragment of the provider's body. Status, response body, `provider_unavailable` classification and the refund are unchanged; this is required by the adapter contract (no provider error body may cross the boundary) and narrows what can be logged. Two pre-existing facts are recorded and preserved rather than fixed: the two functions have always classified that case differently (`provider_unavailable` vs `malformed_response`), and consolidating the two envelope readers onto the stricter one changes `analyze-paper` only for envelopes Google's proto3 JSON cannot emit (a non-string `text`, or `candidates`/`parts` as objects instead of arrays).
- **Tests.** New `_shared/__tests__/aiProviderRegistry.test.ts` (39), `_shared/__tests__/googleAiProvider.test.ts` (46) and `_shared/__tests__/aiProviderTypeBoundary.test.ts` (5), new `analyze-paper/__tests__/geminiRequestGolden.test.ts` (10), plus new cases in the suggest handler and prompt suites and updated wiring assertions in the two `analyze-paper` suites. The type-boundary suite pins the adapter/provider binding tightened in review — an adapter's `generate` accepts only its own provider's models and the registry lookup preserves the provider, so pairing the Google adapter with another provider's model is a compile error; its `@ts-expect-error` assertions are enforced by a direct strict typecheck of the Edge modules, and each was shown to fire when the binding it guards is reverted. That review fix changed types, comments and docs only: the emitted JavaScript of every changed runtime module is byte-identical. Full local suite **4,776 tests / 155 files green**; lint clean (18 pre-existing warnings, 0 errors); typecheck and build green; the Edge modules and the `analyze-paper` entrypoint were additionally type-checked directly, which CI does not do.
- **Deployment state.** **Not deployed.** Production runs the pre-001A artifacts. The Edge bundle closure of **both** generation functions now includes the three new `_shared` modules (and `analyze-paper/prompt.ts` for Analyze), so a future authorized deploy must cover both functions together — see [deployment.md](deployment.md) §7c. `GEMINI_API_KEY` remains the only AI provider credential.

## 2026-09-12 — AI-MULTI-PROVIDER-001B: Anthropic + OpenAI provider adapters — **implemented; deliberately UNREGISTERED; NO migration; NOT deployed**

- **Repository-only.** No migration, no regenerated types, no catalog row, no seed change, no secret, no Edge deploy, no Production SQL, and no provider request of any kind: no Gemini, Anthropic or OpenAI call was made, and every test uses an injected fake `fetch`. No package, lockfile, workflow, extension or Chrome Web Store change. Decision: **C40**.
- **Adapters implemented: `google`, `anthropic`, `openai`. Registered providers: `google` only.** New `_shared/anthropicAiProvider.ts` implements the Claude Messages API: `POST https://api.anthropic.com/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`, top-level `model`/`system`/`messages`/`max_tokens`, and structured output via `output_config.format` (`json_schema`) with no beta header. New `_shared/openAiProvider.ts` implements the OpenAI Responses API: `POST https://api.openai.com/v1/responses`, `Authorization: Bearer`, `model`/`instructions`/`input`/`max_output_tokens`, `text.format` (`json_schema`, `strict: true`), and **`store: false` on every request**. Both use native `fetch`, with no SDK. `aiProviderRegistry.ts`, `aiModelSelection.ts` and `src/hooks/useAiModelSettings.ts` (`SUPPORTED_PROVIDERS = ["google"]`) are byte-identical to `main`, so a hypothetical `anthropic`/`openai` catalog row still falls back with `unsupported_provider`. No shipping Edge Function imports either new module, so neither is in any deployment closure.
- **Why unregistered.** Per the official provider documentation reviewed 2026-09-12, Claude Sonnet 5 runs adaptive thinking by default at effort `high`, and GPT-5.6 Terra reasons at effort `medium` by default. Neither adapter sends any reasoning or thinking configuration. The per-operation policy, and a real output budget replacing each adapter's provisional 4,096-token ceiling, belong to `AI-MULTI-PROVIDER-001C`.
- **Provider-neutral contract.** `AiGenerationRequest` gained a required `jsonSchema: { name, schema }`, owned by each operation. `ANALYZE_JSON_SCHEMA` in `analyze-paper/prompt.ts` is exactly `tldr`/`studyType`/`statisticalMethods`, all strings. `SUGGEST_JSON_SCHEMA` in `suggest-paper-organization/prompt.ts` is the four suggestion arrays, with the current 3/5/2/3 caps and the 400-character reason bound unchanged. Neither provider dialect supports `maxItems`/`maxLength`, so the caps, the length bounds and the request-local ref rule stay enforced by the existing parsers. `AiProviderFailureKind` gained `incomplete_response` for a provider-reported unfinished generation (Anthropic `stop_reason` other than `end_turn`; OpenAI `status` other than `completed`), because `empty` would misdescribe a truncated answer. Both operations classify it explicitly as `malformed_response`, with a refund. Google cannot produce it.
- **Response extraction.** Anthropic: every `content` block is walked, and only `type: "text"` blocks are concatenated, in order; `thinking`, `redacted_thinking`, `tool_use` and unknown blocks are ignored. OpenAI: every `output` item is walked, and only `output_text` blocks inside `message` items are concatenated; `reasoning` items, `refusal` blocks and unknown items are ignored, and the SDK-only top-level `output_text` field is never read. The terminal state is checked before any text is read, so a truncated answer is never returned as a success.
- **Transport.** Each adapter makes one attempt under its own 60-second ceiling, with no retry and no backoff. Neither calls or generalises `geminiTransport.ts`, whose 90 s / zero-retry policy — a bounded Production diagnostic at this date, permanent Gemini policy since 2026-09-19 (C46) — is untouched. Failures cross as `http` (status only; the body is never read), `network`, `timeout`, `unreadable_response`, `empty` or `incomplete_response`. No body, header, request id, URL or key crosses.
- **Google non-regression.** `googleAiProvider.ts`, `geminiTransport.ts` and `analyze-paper/__tests__/geminiRequestGolden.test.ts` are byte-identical to `main`, and the golden pins still pass: URL, method, both headers, body SHA-256 `3285186f…` (1,973 bytes), system-instruction SHA-256 `636b4ff6…`, and `responseMimeType: "application/json"`. The Google adapter ignores `jsonSchema`: a schema sentinel never reaches the wire, and the bytes are identical with or without a schema.
- **Tests.** New `_shared/__tests__/anthropicAiProvider.test.ts` (78), `openAiProvider.test.ts` (86) and `aiOutputSchemas.test.ts` (74), plus new registration-gate, type-boundary, Google-ignores-schema, Settings provider-filter and operation-classification cases. Full local suite **5,034 tests / 158 files green**; lint clean (18 pre-existing warnings, 0 errors); root typecheck and build green. A direct strict typecheck of the Edge provider modules, both operations (including both `index.ts` entrypoints) and their suites reports only diagnostics identical to `origin/main`'s. Five type-level negative controls were each caught by the checker: `jsonSchema` made optional, each new adapter widened to any provider, `generate` turned back into a bivariant method, and the new failure kind removed.
- **Deployment state.** **Not deployed.** Production runs the pre-001A Google-only artifacts. The closure of **both** generation functions changes again (see [deployment.md](deployment.md) §7c), and the two new adapter modules are in neither closure. No secret was added: `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are documented as intended future names only.

## 2026-09-12 — AI-MULTI-PROVIDER-001C: model-aware reasoning policy and provider activation foundation (`20260912120000`) — **COMPLETE (repository/application); schema + frontend LIVE; generation Edge NOT deployed; reasoning activation and paid providers deferred**

- **Additive migration, applied to Production ahead of the merge.** One new additive migration, `20260912120000_add_model_aware_ai_reasoning_policy.sql`, replayed locally from zero before any Production step. Developing and validating the PR made no Production SQL, secret, Edge deploy or live Gemini/Anthropic/OpenAI request, and every test uses an injected fake `fetch`. No package, SDK, lockfile, workflow, extension or Chrome Web Store change. Decision: **C41**. The 001C PR had to stay unmerged until this migration was separately authorized, applied to Production and verified while the old application was still live ([deployment.md](deployment.md) §6.6). That gate was satisfied on 2026-09-12, and the PR merged on 2026-09-13 — see *Production schema phase*, *Application merge* and *Closure* below.
- **Provider contracts re-verified against first-party documentation (2026-09-12).** Every one matches the owner-approved matrix, so there was no BLOCKED condition.
  - **Gemini:** `generationConfig.thinkingConfig.thinkingLevel` takes lowercase `minimal|low|medium|high`. 3.5/3.6 accept all four; 3.7/3.8 reject `minimal`. The default is `medium`. `max_output_tokens` includes thought tokens. `thinkingBudget` is legacy, and there is no documented incompatibility with JSON response mode.
  - **Claude Sonnet 5:** thinking is "adaptive only" and on by default. `"enabled"` returns 400 and `"disabled"` is accepted. `output_config.effort` takes `low|medium|high|xhigh|max`, defaults to `high`, applies with or without thinking, and sits as a sibling of `output_config.format`. `max_tokens` bounds thinking plus text.
  - **GPT-5.6 Terra:** `reasoning.effort` takes `none|low|medium|high|xhigh|max`, defaults to `medium`, and has no `minimal`. Reasoning tokens count against `max_output_tokens`.
- **Schema.**
  - `ai_model_catalog` gains `reasoning_levels TEXT[] NOT NULL DEFAULT '{}'`, `auto_analyze_reasoning_level`, `auto_suggest_reasoning_level` and `reasoning_selectable BOOLEAN NOT NULL DEFAULT false`, with five CHECK constraints: canonical vocabulary with no NULL element, no duplicates, canonical Automatic levels, Automatic levels supported by their own model, and a selectable control that is usable.
  - The four Gemini rows carry the C41 matrix: 3.5/3.6 `{minimal,low,medium,high}` with analyze `minimal`, 3.7/3.8 `{low,medium,high}` with analyze `low`, suggest `medium` on all four, and **`reasoning_selectable = false` on all four**.
  - `user_ai_preferences.preferred_reasoning_level` is added as `TEXT NULL`, where NULL means Automatic and `'automatic'` is refused.
  - `set_current_user_ai_model` is re-created with an additive `reasoning_reset` result. It locks the caller's preference row (`FOR UPDATE`), then re-validates the saved level against the new model and writes the pair under that lock, preserving a supported level and nulling an unsupported one. `clear_current_user_ai_model` keeps its body; only its comment changed.
  - New `set_current_user_ai_reasoning(text)` is **revoked from PUBLIC, anon, authenticated and service_role and granted to no one (staged)**. New `clear_current_user_ai_reasoning()` is granted to authenticated only.
  - **Both setters serialize on the caller's preference row** (review fix 01, made before any Production application). `set_current_user_ai_reasoning` locks the row before reading the model it names. The model setter's no-row path is a bounded lock-or-insert loop (three passes, then `40001`). A final write that lands on no row raises `XX000` rather than reporting `saved = true`. The `db-tests` preference-lock probe proves both orders of each race with real concurrent sessions.
  - The migration's self-check asserts every one of these facts, including the ungranted setter.
  - No Sonnet/Terra row, credential column, grant change on either table, entitlement, quota or pricing change. Generated types were regenerated locally (`supabase gen types typescript --local --schema public`), purely additive (+33 lines), and not hand-edited apart from the trailing newline.
- **Runtime.**
  - New `_shared/aiReasoningPolicy.ts` is the single shared policy for both operations. It reads the effective model's catalog row by `(provider, provider_model)` and resolves `manual`, `automatic` or `provider_default_fallback`, each with bounded reasons.
  - New `_shared/aiProviderCredentials.ts` maps `google→GEMINI_API_KEY`, `anthropic→ANTHROPIC_API_KEY` and `openai→OPENAI_API_KEY`.
  - `AiProviderAdapter<Provider, Level>` now takes a typed `AiCallPolicy<Level>` (a reasoning directive plus `maxOutputTokens`), and each adapter declares its own level union and `supportsReasoningLevel` guard.
  - The registry registers **google, anthropic and openai** and adds `generateWithRegisteredAiProvider`, one exhaustive dispatch that narrows each request's policy.
  - `aiModelSelection.ts` reads `preferred_reasoning_level` and carries it **only** on an honoured preference. Every fallback nulls it.
  - Both operations resolve reasoning before the quota unit and read only the selected provider's credential. `analyze-paper` still refunds a missing key after the unit. `suggest-paper-organization` still fails it before the unit, and its credential check moved from before model selection to after it.
- **Wire changes.**
  - **Google** gains exactly `generationConfig.thinkingConfig.thinkingLevel`. The new golden body is SHA-256 `e26b9bca…` (2,018 bytes) for analyze `minimal`, and deleting that one field yields the pre-001C golden `3285186f…` (1,973 bytes). The `provider_default` path emits `3285186f…` exactly, and no Gemini output ceiling is sent.
  - **Anthropic:** `off` → `thinking.type: "disabled"` + `effort: "low"`; `low…max` → `adaptive` + that effort. `format` is preserved beside `effort`, and `max_tokens` is 4096 for Analyze or 8192 for Suggest.
  - **OpenAI:** `reasoning.effort` verbatim, `store: false`, and a `max_output_tokens` of 4096 or 8192.
  - The provisional 001B `*_PROVISIONAL_*` ceilings are removed, and transports are unchanged.
- **Frontend.** `SUPPORTED_PROVIDERS` is `["google","anthropic","openai"]`, which adds no option today because no such catalog row exists. The catalog projection adds the four reasoning columns, and the preference read adds `preferred_reasoning_level`. New `saveReasoning`/`clearReasoning` guard on an active named model and `reasoningSelectable`. The model and reasoning rejection classifiers are separate, because `model_disabled` means different things to the two setters. A `reasoning_reset` toast is added. The Settings **Reasoning level** control shows Automatic (Recommended) plus exactly the model's own levels; it is disabled on PaperLume default and while staged, and it explains the exact Automatic policy from catalog metadata in visible text wired by `aria-labelledby`/`aria-describedby`. New presentation-only `src/lib/aiReasoning.ts` holds the labels and descriptions and fails closed on unknown values.
- **Account export v3.** `USER_AI_PREFERENCE_EXPORT_COLUMNS` gains `preferred_reasoning_level`, and `ACCOUNT_EXPORT_VERSION` goes 2 → 3 because an existing file changed shape.
- **Tests.**
  - **Vitest:** 5,206 tests in 160 files, all green. New suites are `_shared/__tests__/aiReasoningPolicy.test.ts` (37) and `aiProviderCredentials.test.ts`. The adapter, registry, type-boundary, model-selection, golden, routing, handler, hook, component and export suites were extended.
  - **Database:** new pgTAP suite `016_ai_reasoning_policy.test.sql` (104 assertions, including grantee ALLOWLISTS that judge every role that can execute the staged setter, not just the named ones). Suites 003, 011 and 012 were updated deliberately (classification lists and pinned column/result sets), not loosened. A clean local replay from zero ran 17 suites and 1,655 assertions, **all green**, plus the framework-free 18/18 and the concurrency probes.
  - **Lint:** 0 errors, the 18 pre-existing warnings. Root typecheck and build are green.
  - **E2E (local):** the full lane ran **254 passed**. `ai-model-settings.spec.ts` now proves the staged Reasoning level end to end against the migrated local catalog: Automatic and disabled on PaperLume default, the exact "Analyze: Low · Organization suggestions: Medium" (3.8) and "Analyze: Minimal · …" (3.5) policy text read from catalog rows, no manual choice while staged, and an explanation wired by `aria-describedby`. `account-export.spec.ts` pins version 3. Manual save/reset is deliberately not driven from the browser, because that would require granting the staged setter locally. It is covered by suite 016 (owner context) and the unit tests. The run needed the documented temporary dev-server port move off 8080, which another project's `limactl` holds. It was reverted before commit and is not part of this change.
  - **Direct Edge typecheck:** zero new diagnostics. Everything reported is a pre-existing class shared with `origin/main`: Deno globals, remote imports, `index.ts` handler params, the three golden-test tuple lines and the identifierDetection suite.
- **Production schema phase — applied 2026-09-12.** A separately authorized rollout applied `20260912120000` exactly as reviewed at PR head `8001fce8182859a7cfd1d597573112df502ef3fd` (migration blob `9ea674c6…`), with `supabase db push --linked` after a dry run proposed only that file. There was no migration repair, no `--include-all` and no hand-run SQL.
  - **Ledger 81 → 82**, Local = Remote, latest `20260912120000`, present exactly once.
  - **Existing data preserved.** Preference rows (model assignments and timestamps) and entitlement rows are fingerprint-identical before and after. Every `preferred_reasoning_level` is NULL. The catalog's base columns are unchanged; its `updated_at` moved only because the migration's own metadata `UPDATE`s fire the table's timestamp trigger.
  - **Still staged off.** `reasoning_selectable = false` on all four rows, `set_current_user_ai_reasoning` is executable by its owner only, and no Sonnet/Terra or other non-Google row exists. No provider secret was installed.
  - **The old application stayed compatible**, verified read-only: the old frontend bundle kept serving, and its exact catalog and saved-preference reads succeeded as `authenticated`. Saving a model, Analyze, Suggest and export were not exercised, because the rollout authorized no preference write and no AI quota use.
  - The Supabase security advisor gained only the expected `authenticated`-executable SECURITY DEFINER notice for the granted `clear_current_user_ai_reasoning`.
- **Application merge — 2026-09-13.** PR #280 merged at its independently approved head `d62994ef67ff8f27763a442bd9f63f4d7f7b54f5` as the regular two-parent merge `1c4c9b5882628cbe6ab7bead60e7f4eac0bed0b4` (parents `d5c0201…` and `d62994e…`; tree identical to the approved head). Merged-main Validate, DB Tests and Extension passed, and the automatic Vercel Production deployment of the merge commit reached READY, so the 001C frontend (Reasoning level control, account export v3) is live. The merge changed no Production data: the migration is still present once, `reasoning_selectable` is false on all four rows, no manual level exists and the setter is still ungranted.
- **Deployment state.** **Generation Edge not deployed.** Production still runs the pre-001A `analyze-paper` v26 and `suggest-paper-organization` v10, unchanged in version and bundle hash across both the migration and the merge, so Gemini requests do not yet carry the 001C thinking level. Once authorized, the deploy must cover both generation functions together (§6.6a). No Anthropic/OpenAI secret is installed, no catalog row names either provider, and no live Anthropic/OpenAI request has been made.
- **Closure (2026-09-13).** 001C repository/application work: **complete**. Production schema: **live**. Production frontend: **live**. Production generation Edge runtime: **still pre-001A**. Manual reasoning activation: **deferred**. Paid-provider rollout: **deferred**. The multi-provider rollout as a whole is not complete; Phase 3, `AI-MULTI-PROVIDER-001D`, is next ([deployment.md](deployment.md) §6.6a).

## 2026-09-13 — AI-MULTI-PROVIDER-001D: provider usage, token and cost-estimate telemetry foundation (`20260913120000`) — **merged; schema LIVE (2026-09-13); Privacy Policy disclosure LIVE (effective 2026-09-17); generation Edge NOT deployed; telemetry collection NOT live**

Decision C42. The implementation itself made no Production mutation of any kind. The migration's application and the Privacy Policy publication recorded below were separate, authorized steps.

- **Schema.** `20260913120000_add_ai_provider_usage_telemetry.sql` adds `public.ai_provider_usage_events`: one content-free row per AI operation that reached a provider. RLS enabled and forced, **no policy**; `PUBLIC`/`anon`/`authenticated` hold nothing and `service_role` holds `INSERT` only (REVOKE by role first, then the grant, with an allowlist verify block). `user_id` cascades from `auth.users`. Two indexes: `(occurred_at)` and `(user_id, occurred_at)`. CHECK constraints enforce the vocabulary, identifier-shaped provider/model strings, unknown-is-not-zero, disjoint input subsets, reasoning ⊆ output, the estimate/record/rate consistency, a price record that names the row's own model, and an exact `numeric` re-proof of the amount from the row's tokens and rates. No function, sequence, trigger, catalog row or backfill.
- **Runtime.**
  - New `_shared/aiUsage.ts`: the provider-neutral usage vocabulary (reported / unreported / not applicable per dimension; `not_returned` / `invalid` per report) and the shared nesting finalizer.
  - `AiProviderResult` gains a required `usage`. The Google, Anthropic and OpenAI adapters read their own usage objects; usage survives `empty` and `incomplete_response`, and every no-body outcome carries none. Request bytes are unchanged (Google golden `e26b9bca…`).
  - New `_shared/aiPriceBook.ts` (append-only, effective-dated list prices for the four Gemini models, verified 2026-09-13) and `_shared/aiCostEstimate.ts` (pure, exact integer arithmetic, five cost statuses).
  - New `_shared/aiUsageTelemetry.ts`: row builder, never-throwing recorder with bounded logs, and the lazily built insert-only client from the platform secret key. `selectEdgeSecretKey` moved to `_shared/edgeSecretKey.ts` and is re-exported by `accountDeletion.ts`, so `delete-account` is unchanged.
  - `analyze-paper` and `suggest-paper-organization` record exactly one event per provider call after the outcome is decided; quota, refunds, prompts, parsers, response bodies and the Gemini 90 s / zero-retry transport policy are unchanged.
- **Scripts.** `scripts/e2e-local.mjs`: the residue check counts telemetry rows, and the hosted-parity lane's NC4 `service_role` snapshot is scoped to relations present at its baseline, because `migration up` also applies later migrations that create their own relations.
- **Suite 015 robustness.** The first relation added to the ACL matrix after the parity lane's `20260904120000` baseline exposed a latent abort: the per-table assertions cast each classified name with `::regclass`, which raises for a table that does not exist yet at that baseline, so NC1 aborted instead of failing on its expected assertions. Those assertions now resolve names with `to_regclass`, and both privilege helpers report a missing relation as `<missing relation>`, so it fails ACL-C1/C2/F1 by name. ACL-A1's inventory check is unchanged, so nothing can pass vacuously.
- **Client.** `src/integrations/supabase/types.ts` regenerated (`--local --schema public`, +99 lines, the new table only). The account-export registry excludes the table (server-written accounting, unreadable by the client).
- **Tests.** New Vitest suites `aiUsage`-reader/adapter (`aiProviderUsage.test.ts`), `aiCostEstimate`, `aiPriceBook`, `aiUsageTelemetry`, and `analyze-paper/__tests__/usageTelemetry.test.ts`; the suggest handler suite gains telemetry, failure-isolation, pre-provider and privacy cases; adapter suites now pin `usage` on every result. New pgTAP suite `017_ai_provider_usage_telemetry` (grants, forgery and read attempts per role, constraints); suites `008` (cascade + blast radius) and `015` (matrix row) extended. A clean local replay from zero passed every suite, including the hosted-parity lane.
- **Deployment state at implementation (2026-09-13).** The Production ledger was 82 rows (latest `20260912120000`), and Production generation Edge was pre-001A. Applying `20260913120000` had to precede the generation Edge deploy, and the public Privacy Policy needed owner review before telemetry could be live ([deployment.md](deployment.md) §6.7).
- **Application merge — 2026-09-13.** PR #282 merged at 20:33:47Z as `96777816a74fe59e1bc72d6fc7ed84cc1220bb1a`.
- **Production schema phase — applied 2026-09-13.** One `supabase db push --linked` ran from that `main` commit, with no repair, no `--include-all` and no hand-run SQL. The operator record shows:
  - a read-only preflight at 21:23:22Z that found the ledger at 82 rows with `20260913120000` absent;
  - one push from 21:23:22Z to 21:23:35Z that exited 0.

  `supabase_migrations.schema_migrations` stores no applied-at time, and `track_commit_timestamp` is off. The application window therefore comes from that operator record, not from the database.
- **Independent read-only re-verification — 2026-09-17, 03:17:59Z** (`SET TRANSACTION READ ONLY`, `transaction_read_only = on` at both ends):
  - **Ledger 83 rows**, latest `20260913120000` (previous `20260912120000`), present **exactly once**, name `add_ai_provider_usage_telemetry`, 20 statements.
  - `public.ai_provider_usage_events` is an ordinary table owned by `postgres`.
    - RLS is enabled and forced, with **0 policies**.
    - `relacl` is `{postgres=arwdDxtm/postgres,service_role=a/postgres}`, with no column-level ACL.
    - `anon` and `authenticated` hold none of `SELECT`/`INSERT`/`UPDATE`/`DELETE`/`TRUNCATE`, and `service_role` holds `INSERT` only.
    - `user_id` → `auth.users(id)` is `ON DELETE CASCADE`.
    - The table holds **0 rows** (`n_tup_ins` 0).
  - **Unchanged:**
    - The catalog is still four `google` rows (Gemini 3.5–3.8 Flash), with no non-Google row and `reasoning_selectable = true` on none. Its latest `updated_at` is still 001C's `2026-09-12T21:50:09.898Z`.
    - `set_current_user_ai_reasoning` is `{postgres=X/postgres}` and not executable by `authenticated`.
    - No preference row holds a manual reasoning level.
    - Edge is still `analyze-paper` v26 and `suggest-paper-organization` v10, last updated 2026-09-02.
- **Privacy Policy publication — effective September 17, 2026.**
  - **Merge:** PR #283 carries the owner-approved amendment: AI usage records (§2), purpose (§5), account-lifetime retention (§13), and export exclusion with access on request "Subject to applicable law" (§15). It merged on 2026-09-16 at 22:47:20Z (01:47 on September 17 in Israel) as the regular two-parent merge `24591dfde411a2904ea462813b74d907c6fe3383`, with parents `96777816…` and `c92924ba…` and a tree identical to the approved head. Merged-main Validate, DB Tests and Extension passed.
  - **Deployment:** the automatic Vercel Production deployment of that commit (`dpl_EQEajqH4FYf1N1HgLoPgp7YYWjNJ`) reached READY, and `app.paperlume.app` points to it.
  - **Live check:** signed out, `/privacy` rendered the new effective date, the approved §2/§5/§13/§15 wording, all twenty sections, and §4 exactly as approved. A second read-only check on 2026-09-17 matched.
  - **Effect on data:** the publication changed no Production data.
- **Closure (2026-09-17).**
  - Repository implementation: **complete**.
  - Production telemetry schema: **live**.
  - Privacy Policy disclosure: **live**.
  - Production generation Edge: **still pre-001A**, so **telemetry collection is not live** and the table holds no events.
  - Paid providers and manual reasoning: **staged off**.
  - Telemetry UI: **none**.
  - **Next:** deploy both generation functions together, followed by a bounded Production telemetry canary ([deployment.md](deployment.md) §6.6a).

## 2026-09-17 — AI-MULTI-PROVIDER-001D Phase 6: both generation Edge Functions deployed; bounded Gemini telemetry canary passed — **generation runtime LIVE; telemetry collection LIVE**

The §6.6a Phase 6 deploy and the Google part of Phase 7, run as one separately authorized operation. It deployed the 001A–001D generation runtime already merged in `main`. No application merge, migration or catalog change accompanied it, and no secret was set. Two evidence classes are used below. **Verified** facts were read back from Production afterwards (read-only SQL, the function list, source read-back). **Operator record** facts come from the rollout session itself: CLI output, request timings, pre-deploy checks and Edge logs, which Supabase retains only briefly.

- **Source (verified).** `main` `f962b44d2694e0e4fbd57bfcf37bb94633d7336b`, tree `bca40dde227b9b6fb2d2b931948db2d79b80b8f2`, with merged-main Validate, DB Tests and Extension green.
  - Deployed from a clean, detached worktree at that commit.
  - Each function's closure was discovered recursively from its entrypoint: 19 files for `analyze-paper` and 23 for `suggest-paper-organization`, including all three provider adapters and the five 001D modules.
  - Every file was byte-identical to the commit.
- **Preflight (operator record, read-only).**
  - Ledger 83 (latest `20260913120000`, present once).
  - Telemetry table: RLS forced, no policy, `service_role` `INSERT` only, **0 rows**.
  - Catalog: four Google rows, none `reasoning_selectable`.
  - Reasoning: the setter is not executable by `authenticated`, and no manual preference exists.
  - Secrets: `GEMINI_API_KEY` and `GEMINI_MODEL` present; no Anthropic, OpenAI or generic AI secret.
  - `verify_jwt = false` on both functions.
  - A final gate re-ran these checks immediately before the deploy.
- **Rollback readiness (operator record).** Before the deploy, the live `analyze-paper` v26 and `suggest-paper-organization` v10 sources were captured with `supabase functions download --use-api` into scratch directories outside the repository. They were byte-identical to `c106c84812a02d1679f329305b6287b05c795397`, the `main` commit of their 2026-09-02 deploy (6 and 11 files), and self-contained, so a restore would have been a redeploy of those closures. No rollback was needed.
- **Deployment (operator record; outcome verified).** `supabase functions deploy analyze-paper --project-ref lioxtgiputfniqbktcsz --no-verify-jwt`, then the same for `suggest-paper-organization` (CLI 2.111.0), one attempt each, 07:59:03–07:59:18Z:

  | Function | Before | After |
  |---|---|---|
  | `analyze-paper` | v26 `0a8f62208c4746b471c4169cdfb762d3084e5a12ffc64f98f514a23b121fc045` | **v27** `50ef85df0d142fea7063bbce724d7da42ba3989cec282d6ba4522cfa0386965e`, ACTIVE |
  | `suggest-paper-organization` | v10 `26dd30ae8d1eaa9a02d9a0f2e0c27ac36c66c2f0925c3029ad4c45a0688313ab` | **v11** `2aaaf87d114bdcdef0bd442335dc26b1cd3ebbaf43857f92d2f35a89fffdc097`, ACTIVE |

  Both kept `verify_jwt = false`. Downloaded again after the deploy, both live artifacts were byte-identical to the `f962b44d` closures. The Gemini transport remains 90 s / zero retries — still a bounded Production diagnostic at this date, and adopted as the permanent Gemini policy on 2026-09-19 (C46) without either constant moving.
- **Unaffected functions (verified).** Each kept its version, bundle hash, `updated_at` and entrypoint: `delete-account` v5 (`796f579b0212c6b372be498cd7d9409e4383e82ea3a8cbee96a381fbc2cd0113`), `fetch-paper-metadata` v20 (`155ba78bc31317f4d77b90557112c52d0717430079857b421fcaecb72189fe1d`), `get-gemini-provider-quota` v8 (`a4f5d8e5a356682f7872ac8d7b83b79452496bef2297db4bd67919e3c604063a`) and `search-pubmed` v5 (`2d8dacaca2e280c139e9b4915278c03435025fff0aeb67ce7bd4220560dd3af4`). A read-only source comparison during the docs closure compared each with `main`:
  - `fetch-paper-metadata` and `search-pubmed` are byte-identical.
  - `get-gemini-provider-quota` differs only by comments added by `AI-MODEL-SELECTION-001B`.
  - `delete-account` differs only by 001D's extraction of `selectEdgeSecretKey` into `_shared/edgeSecretKey.ts`, re-exported unchanged.

  Neither difference changes behaviour.
- **Canary account and fixture.**
  - **Account.** Every authenticated step used the dedicated Production acceptance account (identifiers withheld here).
  - **Auth.** The steps used ordinary password sign-ins, each ended with a local-scope sign-out, which caused normal Auth session bookkeeping. No Auth account was created or deleted, and no administrative Auth change was made.
  - **Fixture.** The account held 0 papers, so exactly **one synthetic, non-sensitive paper** ("PaperLume Phase 6 Canary — Synthetic Sleep and Memory Study") was created at 07:56:41Z. It was written through the account's own authenticated Data API session, under RLS, with the same `papers` insert contract as Add Papers' manual entry.
  - **Verified.** It has no Project, Tag or assignment. The insert caused no secondary write: `papers` has no INSERT trigger, and a read-only before/after comparison showed the account's quota counter, entitlement and telemetry, and the aggregate data of every other account, unchanged.
  - It is **retained deliberately** for future bounded Analyze/Suggest canaries ([deployment.md](deployment.md) §6.7).
- **Pre-provider smokes (operator record).**
  - Analyze: `OPTIONS` 200 with CORS, `POST` without Authorization 401, authenticated `POST` without an abstract 400.
  - Suggest: `OPTIONS` 200, unauthenticated `POST` 401, and an authenticated title-only draft for the canary paper 400 `insufficient_evidence`.
  - Quota and telemetry were unchanged, and no routing, reasoning, quota or provider log line appeared.
- **Canary A — Analyze.** HTTP 200 in 5.4 s, one provider attempt, the full `tldr` / `studyType` / `statisticalMethods` contract, nothing persisted.
  - **Event (verified):** `google` / `gemini-3.5-flash`, `system_default`, `automatic` → `minimal`, `completed`, `succeeded`, usage `reported`.
  - **Tokens:** input 520, cached 0, cache-write NULL, output 68, reasoning 0, provider total 588.
  - **Cost:** `estimated` at `$0.001392000000000` under `google/gemini-3.5-flash@2026-09-13`, matched by an independent integer recomputation.
- **Canary B — Suggest, with the one permitted retry.**
  - **First request:** Google **HTTP 503** after 5.8 s on its single attempt. The user-facing answer was the neutral 500 `suggestions_unavailable` / `provider_unavailable`, and the quota unit was refunded.
  - **Failure event (verified):** `http_error`, status 503, 1 attempt, `failed`, usage `absent`, every token field NULL, `usage_unavailable`, no estimate and no price record — unknown, not zero.
  - That provider-side transient exercised the failure, refund and telemetry path and qualified for the single authorized retry.
  - **Retry:** HTTP 200 in 11.0 s — `existingProjects` 0, `existingTags` 0, `newProjects` 2, `newTags` 3. None was accepted or persisted.
  - **Retry event (verified):** `automatic` → `medium`, `completed`, 1 attempt, `succeeded`, usage `reported`.
  - **Tokens:** input 755, cached 0, cache-write NULL, output 1,102 (835 reasoning), provider total 1,857.
  - **Cost:** `estimated` at `$0.011050500000000`, recomputed exactly.
- **Non-mutation.** Across both Suggest requests, the canary paper row, Projects, Tags, `paper_projects` and `paper_tags` were identical before and after. This was checked through the account's RLS client and through read-only SQL.
- **Totals.**
  - Provider-call sequences: **3**, all Google; no Anthropic or OpenAI request.
  - Telemetry: **0 → 3**, all from the acceptance account.
  - AI quota: the account's lifetime counter went **0 → 2** of 15 (three consumes, one refund).
  - Edge logs (operator record): exactly three `usage_telemetry recorded=1` lines, no `recorded=0` and no refund failure. Checked line by line, they held no title, abstract, keywords, generated text, provider body, user or paper id, email, token or key.
- **Excluded from the operation.**
  - No migration: the ledger stayed at 83.
  - No catalog change: four Google rows, none `reasoning_selectable`.
  - No manual reasoning: the setter is still ungranted, and no manual preference exists.
  - No secret was set. The seven platform-injected `SUPABASE_*` entries show an `updated_at` at the deploy time, as after earlier deploys; the five manually managed secrets kept theirs.
  - No Vercel action.
- **Closure re-verification (2026-09-17, 08:32Z, read-only).**
  - Ledger 83.
  - Telemetry: 3 rows, matching the three events above field for field.
  - Catalog, setter ACL and manual-preference count unchanged.
  - All six functions at the versions and hashes above.
  - The acceptance account holds exactly the one synthetic paper, with no Project, Tag or assignment.
- **State after Phase 6.**
  - Generation runtime: **live**.
  - Telemetry collection: **live**.
  - Google is the only reachable provider; paid providers and manual reasoning remain staged off, and no telemetry UI exists.
  - The remaining rollout phases — paid-provider staging, credentials and canaries, then user enablement — each need separate authorization ([deployment.md](deployment.md) §6.6a).

## 2026-09-17 — AI-MULTI-PROVIDER-001E: paid-provider catalog staging (`20260917201856`) — **implemented; migration NOT applied to Production; no credential; no paid provider reachable**

- **Migration `20260917201856_add_paid_provider_catalog_models.sql`.** Inserts exactly two rows into `public.ai_model_catalog`:
  - `anthropic/claude-sonnet-5` — provider `anthropic`, provider model `claude-sonnet-5`, "Claude Sonnet 5", `enabled = true`, **`selectable = false`**, `sort_order = 50`, reasoning levels `{off,low,medium,high,xhigh,max}`, Analyze `off`, Suggest `medium`, `reasoning_selectable = false`.
  - `openai/gpt-5.6-terra` — provider `openai`, provider model `gpt-5.6-terra`, "GPT-5.6 Terra", `enabled = true`, **`selectable = false`**, `sort_order = 60`, reasoning levels `{none,low,medium,high,xhigh,max}`, Analyze `none`, Suggest `medium`, `reasoning_selectable = false`.
- **Additive and fail-closed.** A plain `INSERT` with **no** `ON CONFLICT`, so a pre-existing row in an unreviewed state fails the migration visibly instead of being silently reconciled. The in-transaction verify block asserts: exactly six catalog rows; both new rows as whole rows; neither paid row `selectable`; **no** row `reasoning_selectable`; all four Google rows unchanged as whole rows; the six-model order; no catalog row modified except the two inserted; no `user_ai_preferences` row written, none pointing at a paid model, and none carrying a manual reasoning level; no entitlement written; `set_current_user_ai_reasoning` still ungranted to `authenticated`; no credential-shaped column; and the 001A client-role grant posture intact.
- **What it does NOT do.** Does not set `selectable = true`; does not set `reasoning_selectable = true`; does not grant the reasoning setter; does not touch a Google row, a preference, an entitlement, a quota or the system default; adds no column, credential, grant, policy, function, trigger or index.
- **Database tests.** New suite `018_paid_provider_catalog_staging.test.sql` (45 assertions). Suites `012` and `016` were updated — not softened — for the six-row catalog: `012` still asserts the whole list and now scopes its selectability claim to Google while asserting the paid rows are **not** selectable; `016` keeps its manual-reasoning lock and now asserts no non-Google row beyond the two approved ones.
- **Price book.** `_shared/aiPriceBook.ts` gains `anthropic/claude-sonnet-5@2026-09-17` and `openai/gpt-5.6-terra@2026-09-17`, verified from first-party pricing pages that day (C44).
- **Deployment state.** **Migration NOT applied to Production.** Production's catalog still holds the four Google rows. No `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is installed. The deployed generation runtime (`analyze-paper` v27, `suggest-paper-organization` v11, Phase 6) already **contains** both adapters, so no redeploy is required to add a provider protocol — but a redeploy from the accepted merge **is** required for the new price records to reach the estimator. **No request has been sent to Anthropic or OpenAI.**
- **Privacy.** Amended `src/pages/Privacy.tsx` §6 is a **draft pending owner approval**; the amendment must be published before the first paid request. Audit: [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §30. Decisions: **C43**, **C44**.

---

## 2026-09-18 — AI-MULTI-PROVIDER-001E Phase 7 executed, Edge-log hardening deployed, and Phase 8 prepared (`20260918210017`) — **staging migration APPLIED; paid canaries PASSED; activation migration NOT applied**

This entry brings the log's current state up to date. The 2026-09-17 entry above is the record of that day and is deliberately not rewritten; several of its "not yet" statements were superseded the following day.

- **Staging migration applied.** `20260917201856` was applied to Production on 2026-09-18, taking the ledger 83 → **84**. The catalog holds six rows; both paid rows landed `enabled = true`, **`selectable = false`**, `reasoning_selectable = false`.
- **Privacy Policy published**, effective September 18, 2026 (PR #287, merge `ef8ad768`), before any paid request was sent.
- **Both credentials installed.** `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` were set in one operation (12 → 14 secrets), each digest verified equal to `sha256` of the intended value, with no other secret changed.
- **Both generation functions redeployed** from `ef8ad768`: `analyze-paper` v29, `suggest-paper-organization` v13, so the bundles carry the reviewed paid-provider price records.
- **Phase 7 canaries PASSED** — four provider calls, one attempt each, on the dedicated acceptance account's synthetic paper: Claude Analyze (`automatic` → `off`, 1,105/102 tokens, $0.003230), Claude Suggest (`medium`, 1,863/200, $0.005726), Terra Analyze (`none`, 555/67, $0.001914), Terra Suggest (`medium`, 887/125, $0.003274). Total $0.014144. Telemetry 3 → 7 content-free events, all `estimated` against the reviewed price records; quota 2 → 6; no library mutation; both bounded log windows clean. Detail in [deployment.md](deployment.md) §14.1a.
- **A canary prerequisite was discovered and corrected.** `resolveEffectiveAiModel` checks entitlement *before* it reads a saved preference, so a preference-only canary on the free acceptance account would have fallen back to Gemini silently (`not_entitled` is a quiet reason). The bounded fix — a temporary, immediately-restored `ai_model_selection_enabled` on that one account, per provider block — is documented in [deployment.md](deployment.md) §14.2 and as a dated correction inside C43.
- **Edge-log privacy hardening merged and deployed** (EDGE-LOG-PRIVACY-HARDENING-001 + 001A, PR #288, merge `a3c7d910`): `analyze-paper` v29 → **v30**, `fetch-paper-metadata` v21 → **v22**, both read back byte-identical to the merge. No arbitrary throwable message can reach a log from either function. **No migration** was involved. Audit: [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §10.1.
- **Phase 8 prepared, NOT applied.** `20260918210017_activate_paid_provider_model_selection.sql` sets `selectable = true` on exactly `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra` and nothing else. It is fail-closed at both ends: a preflight block asserts the six-row catalog, the two target rows in their exact staged state field by field, the four Google rows unchanged and manual reasoning off everywhere, then updates and requires exactly two affected rows; a verify block re-asserts the whole post-state, that no other catalog row was written, that no preference or entitlement row was written, and that `set_current_user_ai_reasoning` is still ungranted.
- **Deployment state.** **The activation migration is NOT applied.** Production's two paid rows remain `selectable = false`, so the setter still refuses them and Settings still does not list them; manual reasoning remains disabled catalog-wide and the reasoning setter remains granted to nobody. Applying it is a separate, separately authorized step.

---

## 2026-09-19 — AI-MULTI-PROVIDER-001E Phase 8: paid-provider user activation (`20260918210017`) — **APPLIED; Claude Sonnet 5 and GPT-5.6 Terra are user-selectable; 001E CLOSED**

The closure of the rollout recorded in the two entries above. Those entries are dated history and are deliberately not rewritten: the 2026-09-18 entry's "the activation migration is NOT applied" was true when written, and this entry is what supersedes it.

- **PR #289 merged** as the two-parent commit `38b22c209591a5f5ac2d80498bb55d082dde6d22` (parents `a3c7d910` + `459ac2f`, tree `ad3e4220` = the approved head's tree; branch kept). Required merged-main CI passed (Validate, DB Tests; Extension also ran and passed).
- **Migration `20260918210017_activate_paid_provider_model_selection.sql` applied 2026-09-19**, 05:40:28–05:40:38Z, by one `supabase db push --linked --yes` — one attempt, exit 0, no seeds, no roles. `migration list` and a dry run had each shown **exactly one** pending migration first, and a final read-only gate re-confirmed both rows were still `selectable = false`. Ledger **84 → 85**, latest `20260918210017`, present once.
- **Exactly two rows changed, one flag each**: `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra`, `selectable` **false → true**. Every other column on both rows — provider, provider model, display name, `enabled`, `sort_order`, `reasoning_levels`, both Automatic levels, `reasoning_selectable` — is unchanged. Catalog md5 `49e844e5…` → `7b5530da…`.
- **Google rows unchanged**, proven positively: their whole-row md5 is still `09cb913f…`, and the migration's verify block asserted them field by field.
- **Manual reasoning untouched**: `reasoning_selectable` is false on all six rows and `set_current_user_ai_reasoning` is still granted to nobody (`{postgres=X/postgres}`).
- **System default unchanged** — still the Google model resolved from `GEMINI_MODEL` (C34), which is environment configuration, not a catalog row.
- **No entitlement, preference or backfill mutation.** The migration's verify block asserted that no preference and no entitlement row was written, and the entitlements md5 was unchanged across the push. Nobody was moved onto a paid model; entitlement is still the authority for *who* may select one.
- **No Edge deployment and no secret change.** All six functions are byte-identical across the activation (`analyze-paper` v30, `suggest-paper-organization` v13, `fetch-paper-metadata` v22, `delete-account` v6, `get-gemini-provider-quota` v9, `search-pubmed` v5+). No secret digest moved.
- **No provider call or canary during activation.** Phase 7 (2026-09-18) had already exercised Analyze and Suggest against both providers live; telemetry was unmoved by this task.
- **Discovery verified read-only.** The exact query the Settings hook runs, executed as an authenticated caller, returns all six models in render order — four Gemini, Claude Sonnet 5, GPT-5.6 Terra — and an authenticated but **non-entitled** caller still reports `can_select_ai_model = false`.

Cross-references rather than repetition: the Phase-7 canary evidence is in the 2026-09-18 entry and [deployment.md](deployment.md) §14.1a; the Edge-log hardening is in the same entry and [privacy-data-flow-audit.md](privacy-data-flow-audit.md) §10.1; the activation runbook is now an executed operator record in [deployment.md](deployment.md) §14.4.

---

## 2026-09-19 — AI-MANUAL-REASONING-001: manual reasoning user activation (`20260919075655`) — **implemented; migration NOT applied to Production; Production remains Automatic-only**

The release of the two staging locks `AI-MULTI-PROVIDER-001C` put on manual reasoning on 2026-09-12 (C41), prepared for all six currently selectable models at once (C45). **Draft only: nothing here is applied, deployed or canaried.**

- **Migration `20260919075655_activate_manual_ai_reasoning_selection.sql` — prepared, NOT applied.** It makes two changes and no others: `reasoning_selectable` **false → true** on exactly the six approved ids (`google/gemini-3.5-flash`, `google/gemini-3.6-flash`, `google/gemini-3.7-flash`, `google/gemini-3.8-flash`, `anthropic/claude-sonnet-5`, `openai/gpt-5.6-terra`), and `GRANT EXECUTE ON FUNCTION public.set_current_user_ai_reasoning(text) TO authenticated`. It also rewrites two catalog COMMENTs that would otherwise still describe the staged state.
- **Fail-closed before it touches anything.** One atomic `DO` block holds the preconditions, the `UPDATE` and the `GRANT`, so `supabase db reset` — which runs a file statement-at-a-time — cannot leave the flag set without the grant. It requires exactly six catalog rows, exactly the six approved ids, each matching its reviewed tuple field for field (flags, `sort_order`, `reasoning_levels` in order, both Automatic columns), `reasoning_selectable` false everywhere, the setter still executable by its owner **only** (an allowlist over every grantee, so PUBLIC at grantee 0 fails it too), the setter still SECURITY DEFINER with a pinned `search_path` and its reviewed argument list, its body still byte-identical to 001C's by `md5(prosrc)` = `2f3db664…`, and the other three preference RPCs still owner + `authenticated` only. The `UPDATE` requires exactly 6 affected rows.
- **Self-check after.** Six rows still, each matching its full post-activation tuple; exactly six `reasoning_selectable`; Gemini 3.7/3.8 still without `minimal`; the column DEFAULT still `false`; `authenticated` can execute the setter and **no other role can**, with no `WITH GRANT OPTION`; the body digest unchanged; no preference row written (so no backfill), no entitlement row written; clients still hold no direct write on either table.
- **Sixteen negative controls, run locally.** Each precondition and each verify assertion was re-run against a deliberately perturbed state inside a rolled-back transaction — already activated, drifted vocabulary, drifted Automatic level, a seventh row, one row pre-opened, the setter pre-granted to `anon`/PUBLIC/`authenticated`, an altered `search_path`, the clear RPC revoked, the model setter widened, and (post-mutation) an extra grant, a grant option, a written preference, a flipped DEFAULT and a replaced body. All sixteen aborted with the intended message; the positive control passed; the database fingerprint was unchanged afterwards.
- **No application code changed.** The Settings control renders whatever `reasoning_levels` a row lists, the deployed Edge runtime already reads `preferred_reasoning_level` and applies it to **both** operations, and all three adapters already express every level. The repository change is the migration, tests, comments and docs. **No Edge Function was deployed and no provider was called.**
- **Tests.** New pgTAP suite `019_manual_reasoning_activation` (79 assertions) owns the activated state and drives the setter as `authenticated` — 48 setter calls covering every canonical level against every model, accepting each model's own list and refusing everything else (Gemini 3.7/3.8 refuse `minimal`; Claude refuses `none`; Terra refuses `off`), plus the entitlement, `model_required`, disabled-model and closed-model refusals, the cross-provider model-switch resets, and a future row proving activation opened six rows rather than the column. Suites 003, 016 and 018 were moved to the final state rather than softened: the setter moved out of 003's "staged" class into the client-RPC matrix (291 assertions), and 016's owner-context calls became `authenticated` calls. The lock probe in `scripts/e2e-local.mjs` now calls the reasoning setter as `authenticated` too. A new Edge chain test composes selection → policy → adapter → telemetry for all six rows.
- **Production state at preparation time, verified read-only (2026-09-19):** ledger **85**, latest `20260918210017`; six catalog rows, all `enabled` and `selectable`, all `reasoning_selectable = false`; `set_current_user_ai_reasoning` ACL `{postgres=X/postgres}`, not executable by `authenticated`, `anon` or `service_role`; `clear_current_user_ai_reasoning` granted to `authenticated`; **zero** preference rows carry a manual reasoning level. The three reasoning RPC bodies are byte-identical to the repository's. No Production mutation was made.
- **Deployment state.** **The activation migration is NOT applied.** Production keeps `reasoning_selectable = false` on all six rows and the setter granted to nobody, so the Settings reasoning control stays disabled for every account and every user stays on Automatic. Applying it is a separately authorized rollout step ([deployment.md](deployment.md) §15).

---

## 2026-09-19 — AI-MANUAL-REASONING-001 closure: manual reasoning APPLIED and Production-accepted (`20260919075655`) — **APPLIED; manual reasoning is live for entitled users; C45 CLOSED**

The closure of the rollout prepared in the entry above. That entry is dated history and is deliberately not rewritten: its "the activation migration is NOT applied" was true when written, earlier the same day, and this entry is what supersedes it.

- **PR #291 merged** as the two-parent commit `96cca6fbe46651790aeffd6a278c65b653cc510b`. Required merged-main CI passed.
- **Migration `20260919075655_activate_manual_ai_reasoning_selection.sql` applied 2026-09-19**, by one `supabase db push --linked` — one attempt, no repair, no `--include-all`, no manual SQL. A read-only preflight and a dry run had each shown **exactly one** pending migration first. Ledger **85 → 86**, latest `20260919075655`, present once.
- **Exactly the two staged locks released, together.** `reasoning_selectable` **false → true** on exactly the six approved ids (`google/gemini-3.5-flash`, `google/gemini-3.6-flash`, `google/gemini-3.7-flash`, `google/gemini-3.8-flash`, `anthropic/claude-sonnet-5`, `openai/gpt-5.6-terra`), and `EXECUTE ON FUNCTION public.set_current_user_ai_reasoning(text)` granted to **`authenticated` only**, without `WITH GRANT OPTION`. Verified read-only afterwards: the setter's ACL is `{postgres=X/postgres,authenticated=X/postgres}`; `anon`, `service_role` and PUBLIC cannot execute it; the body is still `md5(prosrc) = 2f3db664…`, byte-identical to 001C's.
- **Every other catalog field unchanged**, proven field by field by the migration's own verify block and re-verified read-only: provider, provider model, display name, `enabled`, `selectable`, `sort_order`, `reasoning_levels` in order, and both Automatic columns. The Automatic matrix did not move — Analyze `minimal` (3.5/3.6), `low` (3.7/3.8), `off` (Claude Sonnet 5), `none` (GPT-5.6 Terra); organization suggestions `medium` everywhere.
- **No backfill and no entitlement change.** No preference row was written and no manual level was backfilled, so every user stayed on Automatic until they chose otherwise; no entitlement row was written, and the capability is still the same `can_select_ai_model`. The column DEFAULT stays `false`, so a future catalog row still starts closed.
- **No Edge deployment and no secret change.** All six functions were byte-identical across the activation (`analyze-paper` v30, `suggest-paper-organization` v13, `fetch-paper-metadata` v22, `delete-account` v6, `get-gemini-provider-quota` v9, `search-pubmed` v6), and no secret's value or timestamp moved. The system default is still the Google model resolved from `GEMINI_MODEL` (C34).
- **Bounded Production acceptance — PASSED 2026-09-19.** Six intentional provider operations on the dedicated acceptance account's retained synthetic canary paper, one attempt each, no retry: Gemini 3.5 Flash at `minimal` (Analyze), Gemini 3.8 Flash at `high` (Analyze), Claude Sonnet 5 at `low` (Analyze + Suggest), GPT-5.6 Terra at `low` (Analyze + Suggest). **All six resolved `model_selection_source = user_preference`, `reasoning_source = manual` and the exact saved level**, each recording one content-free telemetry event. Claude and Terra are the load-bearing cases: one saved level overrode **both** halves of each Automatic split (`off`/`medium` and `none`/`medium`).
- **Gemini 3.8 Flash returned HTTP 503 — a provider-availability exception, not a manual-reasoning routing failure.** Its telemetry event records `google/gemini-3.8-flash` at `manual`/`high` with `provider_attempts = 1`, so the intended model and manual level reached the provider boundary; Gemini 3.8 did **not** generate a response. The quota unit consumed for it was refunded, per the existing refund semantics.
- **Quota.** Five successes consumed one PaperLume quota unit each and the 503 was consumed then refunded, so the acceptance's net delta was **+5**. Reasoning effort introduced no weighted quota accounting: one successful AI operation is one unit at every level.
- **Acceptance account restored.** The temporary `ai_model_selection_enabled = true` was returned to its prior `false`; the original state was the **absence** of a preference row and that absence was restored (not merely reset to Automatic); the substantive entitlement fields matched the captured baseline afterwards, with `updated_at` moved by its ordinary trigger; the durable synthetic canary paper remained; and no non-acceptance account was intentionally changed.

Cross-references rather than repetition: the executed runbook and the full acceptance record are in [deployment.md](deployment.md) §15, §15.1 and §15.2; the decision and its rollout posture are C45 in [decisions-and-triggers.md](decisions-and-triggers.md); the privacy position — no new data category, no Privacy Policy amendment — is the 2026-09-19 addendum in [privacy-data-flow-audit.md](privacy-data-flow-audit.md).

---

## 2026-09-24 — SEC-AI-QUOTA-REFUND-AUTHORITY-001: server-only AI-quota refund (`20260924193915`) — **APPLIED to Production and both generation functions DEPLOYED, 2026-09-25**

Closes an authorization defect in the AI quota (C47). **Live in Production since the 2026-09-25 migration-first rollout** (last bullet). No canary was run.

- **The defect.** `refund_ai_quota(uuid)` was executable by `authenticated` and checked only `p_user_id = auth.uid()` before decrementing the counter. Nothing tied a refund to a consumption, so a signed-in browser could consume, refund itself and consume again without limit. Re-proven on a disposable local PG 17.6 replay whose function body is byte-identical to Production (prosrc md5 `36d1bdb04fc5d163a04cc32afce0ee66`): a Free user consumed 15, refunded 15 directly and consumed 15 more. Never reproduced against Production.
- **Migration `20260924193915_make_ai_quota_refund_server_only.sql` — applied to Production 2026-09-25.** Explicitly transactional. It refuses to run unless it sees exactly the reviewed pre-state: run as `postgres`; exactly one `refund_ai_quota` overload; owner `postgres`, SECURITY DEFINER, plpgsql, `search_path=public`, the `TABLE(refunded, period_type, used)` signature; the reviewed body by digest and by content (the exempt bucket and the caller guard); EXECUTE held by owner + `authenticated` and nobody else; `service_role` present and executing **no** SECURITY DEFINER function in `public`; `consume_ai_quota` and `get_ai_quota_status` at their reviewed digests and grants. Then it revokes every non-owner grantee, replaces the body (the `auth.uid()` comparison removed, every bucket rule preserved, NULL refused), rewrites the COMMENT, and grants EXECUTE to `service_role` — in that order, so the server-style body is never executable by `authenticated` even inside the transaction. It changes authority only (ACL and function body) and is not meant to write any quota or entitlement row. A closing self-check asserts:
  - the exact final matrix: owner + `service_role`; no `authenticated`, `anon` or PUBLIC; no grant option;
  - the new body digest `4224750ddbff3651e7e0aaa2576f4de4`;
  - that `service_role` now executes exactly this one SECURITY DEFINER function;
  - that consume and status are untouched;
  - that **this transaction** inserted, updated or deleted no `usage_counters` or `user_entitlements` row.

  The last check reads the backend's own per-transaction table statistics (`pg_stat_get_xact_tuples_*`) against a baseline taken at the start of the transaction. Other sessions' writes never appear there, so legitimate AI traffic during the migration cannot fail it, and no traffic pause is needed. It requires `track_counts` (on in Production, read-only verified 2026-09-24) and refuses to run without it. An earlier draft of this file, never applied anywhere, compared rows' `updated_at` with `now()`, and a concurrent `consume_ai_quota` could fail that check. It was replaced before review completed (correction `4e18b35`), so the applied file is the concurrency-safe one.
- **Nine negative controls, run locally.** Each on a disposable clone of a hosted-parity lane at the pre-migration state: `service_role`, `anon` or PUBLIC pre-granted; `authenticated` missing; an extra overload; a drifted refund body; a drifted `consume_ai_quota` body; `service_role` granted on another SECURITY DEFINER function; and the wrong executing role. Every one was refused with its named precondition, and every public function's ACL and body fingerprint was byte-identical afterwards.
- **No-write self-check, proven locally on PG 17.6.**
  - **Concurrent traffic.** With the file paused just before the check, a second session ran a real `consume_ai_quota` as `authenticated` plus an entitlement update, and committed them. The earlier `updated_at` draft aborted on that traffic; the current file committed, and the other session was not blocked.
  - **Same-connection writes.** Counter and entitlement writes committed on the same connection moments earlier do not fail the check. A zero-baseline variant of the file does fail on them, which is why the check compares against a baseline.
  - **Writes the check must catch.** It catches an UPDATE, a DELETE, a backdated INSERT, an entitlement UPDATE that leaves `updated_at` alone, and a call to `refund_ai_quota` from inside the migration; each was rolled back. The old timestamp check missed the DELETE and the backdated INSERT.
  - **Fail-closed guards.** Stripping `BEGIN`/`COMMIT` trips the missing-baseline guard, and `track_counts = off` is refused before anything changes.
- **Edge (both generation functions).** New `_shared/aiQuotaRefund.ts`: a server-only client from the platform-injected key (same `selectEdgeSecretKey` rule), no caller Authorization header, no session, a 5 s bound, typed to exactly `rpc("refund_ai_quota", { p_user_id })`, plus a never-throwing best-effort `refundAiQuotaUnit`. `analyze-paper` (both refund sites) and `suggest-paper-organization` (its one refund site) now refund through it with the `auth.getUser()` id; consumption stays on the caller's client. `suggest-paper-organization`'s caller-client type now names only `consume_ai_quota` and `get_current_user_access`. The telemetry writer is unchanged and stays insert-only.
- **Tests.** pgTAP `003` gains a server-only RPC classification (298 assertions), `004` gains the regression proof and the preserved accounting rules (41), `000` pins the new posture (139, unchanged count); the framework-free verification's cases 13/16 now refund as `service_role` and case 13 also proves the owner's own JWT is refused (18/18). All 20 suites pass on a fresh replay (**1,862** assertions) and the key suites on a simulated hosted-parity lane. New executed Edge suite `analyze-paper/__tests__/quotaRefundAuthority.test.ts` runs the real `Deno.serve` shell under Vitest with the remote import mocked; new `_shared/__tests__/aiQuotaRefund.test.ts`; the suggest handler suite gains a refund-authority block. Six source mutations reintroducing the defect were each caught.
- **Generated types unchanged.** Types generated with postgres-meta 0.99.0 before and after the migration on a local replay are byte-identical, and the `refund_ai_quota` entry matches the committed `src/integrations/supabase/types.ts`.
- **Production state before the rollout (historical), verified read-only (2026-09-24):** ledger **86**, latest `20260919075655`; `refund_ai_quota` ACL `{postgres=X/postgres,authenticated=X/postgres}`, body digest as above; `analyze-paper` v32 and `suggest-paper-organization` v15, both byte-identical to `main` `f06107b6` and refunding through the caller-scoped client.
- **Production rollout (2026-09-25) — migration first, then both functions from the same merge commit** ([deployment.md](deployment.md) §6.8):
  - **Merge.** PR #299 merged as the two-parent commit `dca8a0be3daa61f45d1f18e2aa526e8a444a320e` (parents `f06107b6` and the approved head `4e18b352`); merged-`main` Validate, DB Tests and Extension passed on it.
  - **Migration.** `20260924193915` applied under its repository version (statements in the Production Postgres log at 04:37:16–04:37:17Z). Ledger **86 → 87**, latest `20260924193915`.
  - **Edge.** `analyze-paper` **v32 → v33** (04:38:04Z, `ezbr_sha256` `7562f5a8bb954368e2a0cddb28a446faed879f72e7e461193048bdbfed107271`) and `suggest-paper-organization` **v15 → v16** (04:38:11Z, `ezbr_sha256` `fa7f5ebcdaa71946d6eed733d769d8bbb9913b3c51f3f53af52350e521997127`). `fetch-paper-metadata` v22, `get-gemini-provider-quota` v9, `delete-account` v6 and `search-pubmed` v6 were not redeployed.
  - **Final Production verification (read-only):** `refund_ai_quota(uuid)` has ACL `{postgres=X/postgres,service_role=X/postgres}` and body digest `4224750ddbff3651e7e0aaa2576f4de4`. EXECUTE is **false** for `authenticated`, `anon` and PUBLIC and **true** for `service_role`. The set of `public` SECURITY DEFINER functions `service_role` can execute is exactly `{refund_ai_quota(uuid)}`. `consume_ai_quota` (`8b3f8c3b…`) and `get_ai_quota_status` (`212b9a3e…`) are unchanged and still `authenticated`-only. The independent Production verification read back the deployed v33 and v16 bundles: both contain the reviewed server-only refund path.
  - **Not done, by design.** No AI-provider request, no quota consume or refund canary and no application-data write. The closure rests on the live ACL and body plus the deployed bundles. The refund remains best-effort.
  - **Rollback** is a security rollback that re-opens the defect; see [deployment.md](deployment.md) §6.8. None has been performed.

## 2026-09-25 — DB-JUNCTION-DML-GRANT-HARDENING-001: assignment junctions become SELECT-only for the browser (`20260925134526`) — **APPLIED to Production, 2026-09-25**

Follow-up to C38; decision **C48**. **Live in Production since the 2026-09-25 migration-only rollout** ([deployment.md](deployment.md) §6.9; last bullet). No canary was run.

| `authenticated` | `paper_projects` / `paper_tags` | `projects` / `tags` |
|---|---|---|
| **Before** (read-only, 2026-09-25; ledger **87**, latest `20260924193915`) | `SELECT, INSERT, DELETE` (`authenticated=ard/postgres`) | `SELECT, INSERT, UPDATE, DELETE` (`authenticated=arwd/postgres`) |
| **After** (ledger **88**, latest `20260925134526`) | `SELECT` only (`authenticated=r/postgres`) | `SELECT, INSERT, UPDATE, DELETE` — **unchanged** |

- **What changes.** One statement: `REVOKE INSERT, DELETE ON TABLE public.paper_projects, public.paper_tags FROM authenticated;`. Not `REVOKE ALL` — `SELECT` is still used by the dashboard list, Project/Tag filtering, CSV/BibTeX export and the account export.
- **Projects/Tags entity permissions are unchanged, and AI-assisted creation remains supported.** AI "Create & select" inserts the new Project/Tag into `projects` / `tags` (the same `createProject` / `createTag` mutation the management UI uses) and only stages its id; the paper assignment is written by `set_paper_projects` / `set_paper_tags` on Save. No junction write is involved at any step.
- **Why the assignment paths keep working.** Every junction write goes through `set_paper_*`, `bulk_set_paper_*`, `bulk_add_paper_*` or `merge_exact_duplicates`. All seven are SECURITY DEFINER, owned by `postgres` (which owns both junctions and holds `arwdDxtm` on them), `search_path=public`, and executable by owner + `authenticated` only — verified read-only in Production on 2026-09-25, with body digests `8104be4a…` / `8b0537b3…` / `a348cebf…` / `e3b6bcfe…` / `1d1c9125…` / `01da7404…` / `b43400b3…`. Their junction writes are checked against the owner, not the caller. FK cascades from deleting a Project, Tag or paper also run as the junction's owner.
- **Audit result.** A repository-wide call-graph audit found no direct junction INSERT / UPSERT / UPDATE / DELETE in the web app, the Chrome extension or any Edge Function; every direct junction access is a read (`usePapers`, `useFilterState`, `useExportPapers`, `fetchAccountExportData`).
- **Fail-closed preconditions.** Runs as `postgres` with `track_counts` on; all four tables exist once as ordinary `postgres`-owned tables with RLS enabled and forced; the junctions' `authenticated` grant is exactly `SELECT, INSERT, DELETE` direct **and** effective with no grant option; `projects` / `tags` exactly `SELECT, INSERT, UPDATE, DELETE`; no `anon`, PUBLIC or unknown grantee; no browser-role column grant (a column-level INSERT would survive a table REVOKE); exactly six junction policies — SELECT/INSERT/DELETE per table, permissive, both-owner — pinned by digest `04b973b09f1aadcd8a5389b8899818b7` (identical in Production and on a clean PG 17.6 replay); and all seven RPCs pinned by overload count, owner, SECURITY DEFINER, language, `search_path`, result type, argument names, body digest and EXECUTE ACL. It then snapshots the junctions' non-`authenticated` ACL entries, `service_role`'s direct and effective junction privileges, the entity tables' whole ACLs, RLS flags, every policy on all four tables and the seven RPCs.
- **Fail-closed verification before COMMIT.** Junctions `SELECT`-only for `authenticated` (each of the eight privileges checked by name, direct and effective, no grant option); the owner still holds `SELECT`, `INSERT` and `DELETE` on both; every snapshot equal (so `service_role`, `projects` / `tags`, RLS, policies and RPCs are proven unchanged); no browser-role column grant; and — from this transaction's own `pg_stat_get_xact_tuples_*` counters against a baseline taken at its start — no row inserted, updated or deleted in `papers`, `projects`, `tags` or either junction. No timestamp heuristic is used.
- **Controls run locally (PG 17.6).** On the reviewed pre-state the file applied cleanly (positive control). 10 precondition controls (column INSERT grant, dropped junction policy, weakened junction policy, drifted RPC body, RPC EXECUTE widened to `anon`, `merge_exact_duplicates` EXECUTE widened to `service_role`, extra junction UPDATE, `projects` INSERT already missing, `anon` grant, FORCE RLS off) were each refused with their named message; 11 verification controls (`REVOKE ALL`, INSERT-only revoke, `projects` or `tags` also narrowed, `service_role` changed, a row written, policy dropped, RPC EXECUTE changed, column grant added, FORCE RLS dropped, grant option added) were each caught before COMMIT.
- **Tests.** pgTAP `015` now expects `paper_projects` / `paper_tags` = `SELECT` and adds section I (entity tables stay `DELETE,INSERT,SELECT,UPDATE` as literals; junctions `SELECT / SELECT`; no junction column grant; the RPC write authority intact). `002` proves the junctions in two layers — the real browser boundary (reads work, every direct write is an ACL refusal, Projects/Tags are still created directly and assigned by RPC, cascades still clean up), and the dormant both-owner policies under a test-only, rolled-back re-grant, with every refusal required to be an RLS refusal. `000` replaces its positive direct-INSERT cases with ACL denials and adds a section proving all four setters' INSERT and DELETE halves still write with the direct grant gone. `003`, `005` and `013` are unchanged and pass. New Vitest suites: `src/test/junctionWriteBoundary.test.ts` (TypeScript-AST guard over the web app, extension and Edge Functions: direct `.from()` junction mutations on the chain or through a same-file builder alias, failing closed on unresolved mutated tables and on bare junction builders that leave local view; not cross-file data flow or hand-built REST requests) and `EditPaperDialog.aiCreateAssignBoundary.test.tsx` (the real AI Create & select → Save path against a client that refuses junction writes).
- **Generated types unchanged** — a grant is not part of the schema shape; `src/integrations/supabase/types.ts` is untouched.
- **History — not the cross-owner fix.** Before `20260802025704` the junction policies checked paper ownership only, and cross-owner junction insertion was a confirmed defect, reproduced on a replay of that schema (PFA-C03B1); whether a real account ever exercised it is not established. `20260802025704` remediated it with both-owner RLS and setter ownership validation. C48 is the later least-privilege cleanup that removed the redundant direct browser `INSERT` / `DELETE` authority (decision C48).
- **Production rollout (2026-09-25) — migration only** ([deployment.md](deployment.md) §6.9):
  - **Merge.** PR #301 merged as the two-parent commit `043efee0b9477537cf125fffc32434a89d0c5bb5` (parents `69f51a66` and the approved head `285ea61b`). Merged-`main` Validate, DB Tests and Extension passed on it; `E2E (local)` does not run on a push to `main`, and its evidence is the pull-request run `36193186293` on the exact approved head `285ea61b`, which passed.
  - **Migration.** `20260925134526` applied under its repository version, present exactly once. Ledger **87 → 88**, latest `20260925134526`. No Edge Function, secret, Auth or Storage change accompanied it. The merge had already triggered the normal automatic Vercel Production deployment for `043efee` (`dpl_FYqqhWU5TBJqbZHGypApzhcrMPrk`, READY); it required no manual Vercel action and carried no C48 application-behavior change.
  - **Final Production verification (read-only):** `paper_projects` / `paper_tags` grant `authenticated` `SELECT` only (every other privilege false; normalized direct ACL `postgres=arwdDxtm`, `service_role=arwdDxtm`, `authenticated=r`). Verified unchanged: RLS and FORCE RLS on all four tables; the six junction policies (digest `04b973b0…`), still present as dormant defense-in-depth; the seven assignment/merge RPCs (owner `postgres`, SECURITY DEFINER, `search_path=public`, the body digests above, EXECUTE owner + `authenticated` only); `service_role`'s junction privileges; the `projects` / `tags` ACL (`authenticated=arwd/postgres`); and the deployed Edge Function versions.
  - **Not done, by design.** No AI suggestion, no Project/Tag creation and no paper-assignment canary, and no application-data write. The rollout is established by the live ACL/catalog state and the tracked migration; the product paths under the hardened schema are proven by the CI suites above.
  - **Rollback** would be a least-privilege regression; see [deployment.md](deployment.md) §6.9. None has been performed.

## 2026-09-26 — DB-INVOKER-EXECUTE-HARDENING-001A: the five caller-scoped read RPCs become SECURITY INVOKER (`20260926152414`) — **APPLIED to Production, 2026-09-26**

First bounded result of the `DB-INVOKER-EXECUTE-HARDENING-001` design audit; decision **C49**. **Live in Production since the 2026-09-26 migration-only rollout** ([deployment.md](deployment.md) §6.10; last bullet). No canary was run.

| | Five read RPCs | `public` SECURITY DEFINER | … executable by `authenticated` (advisor lint 0029) |
|---|---|---|---|
| **Before** (read-only, 2026-09-26; ledger **88**, latest `20260925134526`) | SECURITY DEFINER | 40 | **32** |
| **After** (Production, read-only after the 2026-09-26 apply; ledger **89**, latest `20260926152414`) | SECURITY INVOKER | 35 | **27** |

- **What changes.** Five `ALTER FUNCTION … SECURITY INVOKER` statements — `search_papers(uuid,text,integer,integer)`, `search_papers_short(uuid,text)`, `filter_papers_by_keywords(uuid,text[])`, `get_keyword_options(uuid,uuid[],integer,integer,text[])`, `get_duplicate_papers()` — and nothing else. Only `prosecdef` changes: the bodies (md5 `d4a5f3af…` / `ce353564…` / `b2f5a8e5…` / `531010c1…` / `3c914811…`), signatures, return types, argument defaults, volatility, parallel mode, owner, `search_path=public` and EXECUTE ACL `{postgres=X/postgres,authenticated=X/postgres}` are all unchanged. No `CREATE OR REPLACE`.
- **Why it is safe.** Each function reads only the caller's rows of `papers` (and `synonym_pool` for `filter_papers_by_keywords`). `authenticated` already holds table-level `SELECT` on both, the caller-owned PERMISSIVE SELECT policies (`USING (auth.uid() = user_id)`) admit exactly those rows, and `authenticated` is neither SUPERUSER nor BYPASSRLS. Before this change the owner `postgres` (BYPASSRLS) ran them, so each body's `auth.uid()` predicate was the only boundary. After it, RLS is the primary boundary and the unchanged predicates are defense-in-depth.
- **`search_papers`' historical inline comment** ("SECURITY DEFINER bypasses table-level RLS …", from `20260518010000`) is left in the stored body on purpose, because recreating the body only to edit a comment would widen the change. The migration states above its `ALTER` that it supersedes that comment. C49 and [architecture-read-path.md](architecture-read-path.md) describe the current mode. The comment may be dropped the next time the body is legitimately recreated.
- **Fail-closed preconditions.** Runs as `postgres` with `track_counts` on. `authenticated` is not SUPERUSER/BYPASSRLS and holds USAGE on `public` / `auth` and EXECUTE on `auth.uid()`. Each of the five is pinned on: exactly one overload, owner, SECURITY DEFINER, `plpgsql`, volatility (`v` / `s` / `s` / `s` / `v`), parallel `u`, strictness, leakproofness, set-returning, exact result type, exact argument list with defaults, `search_path=public`, body md5, the literal ACL, and effective EXECUTE (`postgres` / `authenticated` true; `anon` / `service_role` / PUBLIC false). `papers` / `synonym_pool` are pinned on: owner `postgres`, RLS **and** FORCE RLS, `authenticated` exactly `INSERT,SELECT,UPDATE` / `DELETE,INSERT,SELECT,UPDATE` direct and effective, no `anon` / PUBLIC / unknown grantee, and no column-level grant. All eight policies are pinned by name, command, permissive, roles, USING and WITH CHECK, and by digest `07603cbe4e78a4d6097e7ec33bd1e6c8` (identical in Production and on a clean PG 17.6 replay). The inventory is pinned at 40 definer functions, 32 of them `authenticated`-executable. Before the change it snapshots: each of the five's whole `pg_proc` row minus `prosecdef` (oid included), every other `public` function's whole row, the 27 retained authenticated definer functions, the existing authenticated INVOKER set, and both relations' owner / RLS / ACL.
- **Fail-closed verification before COMMIT.** All five are `prosecdef = false`, with the ACL and effective posture unchanged. Their rows minus `prosecdef` are identical, and the body digests are restated literally. No other `public` function changed. The definer count is 35 and the authenticated definer set is exactly the 27 retained. The authenticated INVOKER set grew by exactly the five. Relations, grants, policies (digest) and `authenticated`'s role attributes are unchanged. The transaction wrote no `papers` / `synonym_pool` row (its own `pg_stat_get_xact_tuples_*` counters).
  - *Checker note (2026-10-02, `DB-MIGRATION-SIGNATURE-PARSING-AUDIT-001`).* The "grew by exactly the five" check stores the pre-change authenticated INVOKER set as comma-joined signatures and splits it again with `string_to_array(…, ',')`, the same fragile round-trip as C52's §1g. It did not manifest: that set held only zero- and one-argument signatures (the three `immutable_english_tsvector_*` wrappers, `set_updated_at()` and `update_updated_at_column()`), because the one multi-argument INVOKER function, `attachment_cleanup_path_is_safe(uuid,text,uuid)`, was owner-only. Suite `015`'s pre-C49 INVOKER inventory pins this on the replay; for Production it follows from the recorded counts (40 definers here, 46 functions before C55, none created or dropped in between). Unlike §1g, the pieces are never resolved or filtered. They are re-sorted and compared as one exact string with the post-change catalog, so a split signature could have caused a false refusal but not a silent skip. The applied file is not edited.
- **Migration controls run locally (PG 17.6).** Each was run inside a rolled-back transaction on the reviewed pre-state (the five reverted to DEFINER):
  - *Positive control:* the clean pre-state converted all five.
  - *Refused, each with its named message:* SELECT policy broadened; extra RESTRICTIVE policy; `synonym_pool` SELECT policy dropped; `papers` SELECT revoked; `synonym_pool` SELECT revoked; `search_papers` body drift; `anon` EXECUTE granted; an extra authenticated definer function (count 41); running as `service_role`; and re-running on the already-converted state.
  - *Not constructible:* the BYPASSRLS drift. Supabase reserves `authenticated` ("only superusers can modify it"), so the platform itself blocks it; the precondition stays as a guard.
- **Tests.**
  - `003` (309 assertions): 35 definer functions (27 directly callable + 1 server-only + 5 trigger-only + 2 internal). The five are removed from the definer classification, so a revert is an unclassified definer and fails. A new `invoker_rpcs()` classification pins NOT `prosecdef`, the byte-identical ACL, and anon / PUBLIC / service_role refused, authenticated and owner allowed. The authenticated definer set is asserted to equal the 27. The null / mismatch / valid caller tests are unchanged and pass.
  - `015` (103): ACL-H1 inventory 6 → 11 (ordered under `COLLATE "C"`). New section J pins each of the five (owner, INVOKER, `search_path`, body digest, ACL, "exec authenticated") plus the authenticated-only INVOKER set. Relation expectations are unchanged.
  - New `020_read_rpc_security_invoker` (67): posture; boundary (both tables' grants, RLS/FORCE, all eight policies by value and digest, a non-BYPASSRLS `authenticated`); anon refused; own-user results (FTS, attribution, short search, keyword filter incl. own-synonym expansion, keyword options incl. id narrowing, duplicate groups); the unchanged cross-user / null-auth / NULL-id contract; foreign ids, keywords, text and synonyms yielding nothing; the identity logic still present; **RLS is live** (a rolled-back RESTRICTIVE deny policy empties all five, and on `synonym_pool` removes only the synonym expansion); and **the grant is live** (a rolled-back SELECT revoke makes exactly the dependent functions fail with "permission denied for table").
  - `000`: comment only.
  - Full local `npm run test:db:local`: **21 suites, 1,998 assertions, PASS**, plus the harness's own negative control, concurrency probes and the hosted-Production ACL parity lane, which applied this migration from Production's legacy ACL shape and kept `015` green.
- **Negative controls (tests must fail).** Each was injected into a rolled-back copy of the suite. `020` caught every one:
  - each of the five left SECURITY DEFINER, one at a time (posture + RLS-live + grant-live);
  - authenticated EXECUTE revoked;
  - anon EXECUTE granted;
  - service_role EXECUTE granted;
  - a body change;
  - a `search_path` change;
  - `papers` SELECT policy broadened, and dropped;
  - `synonym_pool` SELECT policy broadened, and dropped;
  - `papers` SELECT revoked;
  - `synonym_pool` SELECT revoked;
  - a cross-user leak: `search_papers_short` with its guard removed and owner authority restored, which really returned the victim's row to another user.

  `003` and `015` catch the posture subset. The same guard removal while staying INVOKER returned **0** rows, because RLS alone stopped it — the point of C49 — and is still caught by the guard and posture assertions.
- **Product regression.** `npm test` 173 files / 5,658 tests; lint, typecheck, `build` and `build:extension` pass. Local E2E through the repository harness passed **69/69** across `search-attribution`, `notes`, `filters`, `eager-load`, `pools` and `scrollarea-reachability`. A PostgREST-level probe (owner / other user / anon over `/rest/v1/rpc`) passed 15/15. No application or Edge Function source changed.
- **Generated types unchanged.** `supabase gen types typescript --local --schema public` produces byte-identical output with the five as DEFINER or INVOKER, and `src/integrations/supabase/types.ts` is untouched.
- **Advisor.** Before the rollout Production reported **32** `authenticated_security_definer_function_executable` warnings; after it, **27** — 24 intentional functions plus the three later INVOKER candidates (`bulk_update_keywords`, `bulk_update_study_types`, `safe_bulk_insert_papers`). The CLI's bundled local advisor does not implement lint 0029, so the pre-rollout local figure was that lint's catalog predicate (definer ∧ `authenticated` EXECUTE in `public`) = **27**, which suite `003` pins as a set, and the Production advisor now agrees with it.
- **Deliberately separate follow-ups (not in this change):**
  - `pg_temp` placement in the retained definer functions' `search_path`;
  - an explicit posture/behaviour test for `attachment_object_has_live_metadata` (which must stay SECURITY DEFINER);
  - the `bulk_update_*` INVOKER group;
  - the `safe_bulk_insert_papers` INVOKER group;
  - `DB-SEARCH-VECTOR-EXPRESSION-PARITY-001`;
  - C30 (leaked-password protection) — unchanged.
- **Production rollout (2026-09-26) — migration only** ([deployment.md](deployment.md) §6.10):
  - **Merge.** PR #303 merged as the two-parent commit `77b7a4ba0470eb3645d53217e6155cd17c65c15b` (parents `a4ca8238` and the approved head `a68fdaad`). Merged-`main` Validate, DB Tests and Extension passed on it; `E2E (local)` does not run on a push to `main`, and its evidence is the pull-request run `36254210375` on the exact approved head `a68fdaad`, which passed.
  - **Migration.** The linked migration comparison showed exactly one pending migration, and `supabase db push --dry-run` listed exactly `20260926152414_harden_read_rpcs_security_invoker.sql`. The normal linked `supabase db push` applied exactly that file under its repository version (the five `ALTER FUNCTION … SECURITY INVOKER` statements are in the Production Postgres log at 17:21:31–17:21:32Z). Ledger **88 → 89**, latest `20260925134526` → `20260926152414`, present exactly once. No Edge Function deployment, secret, Auth, Storage, AI/provider or quota change accompanied it, and no manual Vercel action was part of it.
  - **Final Production verification (read-only):** all five are SECURITY INVOKER (`prosecdef = false`); owner `postgres`, `search_path=public`, stored ACL `{postgres=X/postgres,authenticated=X/postgres}` (EXECUTE for `authenticated` only — `anon`, `service_role` and PUBLIC refused) and body digests `d4a5f3af…` / `ce353564…` / `b2f5a8e5…` / `531010c1…` / `3c914811…`, all unchanged. `public` SECURITY DEFINER **40 → 35**, `authenticated`-callable SECURITY DEFINER **32 → 27**, and the advisor's `authenticated_security_definer_function_executable` **32 → 27** — exactly these five left the finding. Verified unchanged: `papers` / `synonym_pool` owner, grants (`INSERT, SELECT, UPDATE` / `DELETE, INSERT, SELECT, UPDATE` for `authenticated`), RLS and FORCE RLS, and all eight PERMISSIVE ownership policies (digest `07603cbe…`). The same state was re-verified independently, read-only, on 2026-09-26 when this record was reconciled.
  - **Not done, by design.** No search, filter, keyword-option or Find Duplicates canary, and no application-data write. The rollout is established by the live catalog state and the tracked migration; the behaviour under INVOKER is proven by the CI suites above.
  - **Rollback** would re-add owner authority to all five; see [deployment.md](deployment.md) §6.10. None has been performed.

## 2026-09-26 — DB-SECURITY-DEFINER-PG-TEMP-LAST-001: retained SECURITY DEFINER functions place `pg_temp` last (`20260926202754`) — **APPLIED to Production, 2026-09-26**

Implementation of the read-only audit `DB-SECURITY-DEFINER-SEARCH-PATH-AUDIT-001`; decision **C50**. **Live in Production since the 2026-09-26 migration-only rollout** ([deployment.md](deployment.md) §6.11; last bullet). 32 functions are hardened and the 3 audited exceptions are unchanged. No canary was run.

| | Hardened 32 | Audited exceptions (3) | `public` SECURITY DEFINER | … executable by `authenticated` |
|---|---|---|---|---|
| **Before** (Production, read-only, 2026-09-26; ledger **89**, latest `20260926152414`) | `{search_path=public}` | `{search_path=public}` | 35 | 27 |
| **After** (Production, read-only after the 2026-09-26 apply; ledger **90**, latest `20260926202754`) | `{"search_path=public, pg_temp"}` | `{search_path=public}` — unchanged | 35 | 27 |

- **What changes.** 32 exact-signature `ALTER FUNCTION … SET search_path = public, pg_temp` statements, and nothing else. Only `proconfig` changes on those 32. Body, OID, signature, argument defaults, result, language, volatility, parallel mode, strictness, leakproofness, SETOF, owner, SECURITY DEFINER, ACL and effective EXECUTE are unchanged. There is no `CREATE OR REPLACE`, GRANT, REVOKE, owner change, mode change or row write.
- **Why.** Under PostgreSQL 17, a temp schema that is not listed in `search_path` is searched **first** for relation and type names. So an unqualified relation or type in a SECURITY DEFINER body could resolve to a caller-created temp object and be used with the owner's authority. Listing `pg_temp` last is the documented safe arrangement ([CREATE FUNCTION — Writing SECURITY DEFINER Functions Safely](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY)). This is **defense in depth**. The audit found no function confirmed exploitable and no route by which an ordinary caller can run the necessary arbitrary SQL. It is not incident remediation.
- **The 3 exceptions, not normalised.** `clear_author_identity_links_on_authors_change()` (`a14c92db…`), `refund_storage_quota()` (`3e20f43b…`) and `reject_attachment_over_cleanup_intent()` (`494f7297…`) are trigger functions whose audited bodies reference only schema-qualified relations and built-in functions. They were classified SAFE UNDER CURRENT PRIVILEGES and stay at `search_path=public`. The exemption is **body-specific**: the migration refuses to run on any other digest, and suite `021` pins path and digest together, so a future body edit forces a re-audit.
- **Fail-closed preconditions.** The migration runs as `postgres` with `track_counts` on.
  - The two reviewed lists are exactly 32 + 3, disjoint, and all resolve.
  - Exactly 35 `public` SECURITY DEFINER functions exist, and they are exactly those; an unaudited one is refused by count and by name.
  - The exception digests are checked on their own first, with a STOP / re-audit message.
  - All 35 are pinned field by field on one readable line each: one overload, owner, mode, kind, language, volatility, parallel, strictness, leakproofness, SETOF, result, arguments with defaults, `{search_path=public}`, literal ACL, effective EXECUTE class across PUBLIC / `anon` / `authenticated` / `service_role`, and body md5.
  - The matrix is 27 `authenticated`-callable, no `anon` or PUBLIC, and `service_role` on `refund_ai_quota` only.
  - The five trigger bindings and the `attachments_owner_delete` Storage-policy dependency are pinned in a search_path-independent rendering.
  - Snapshots are taken for §3.
- **Fail-closed verification before COMMIT.**
  - The 32 are at exactly `{"search_path=public, pg_temp"}` and the 3 at exactly `{search_path=public}`; the distribution over the inventory is 32 + 3.
  - The targets' whole `pg_proc` rows **minus `proconfig`** are unchanged, and the exceptions' whole rows **including `proconfig`** are unchanged. The body digests are restated literally.
  - No other `public` function changed. The inventory, the 27, `anon` / PUBLIC and C47's `refund_ai_quota` contract are unchanged.
  - Trigger bindings, `pg_depend` dependents and the Storage policy are unchanged, with their OIDs.
  - No row was written to any `public` / `auth` / `storage` table, per this transaction's own `pg_stat_get_xact_tuples_*` counters.
- **Migration controls, run locally** (PG 17.6), each inside a rolled-back transaction with the named message:
  - *Positive control:* the clean pre-state applied all 32 and passed §3.
  - *Refused before any ALTER:* an exception body edited (STOP, re-audit); a new SECURITY DEFINER function (count 36); a new definer swapped in for a demoted one (count still 35, refused by name); a reviewed function missing; a target already hardened; `anon` EXECUTE granted; `service_role` EXECUTE granted; a trigger disabled.
  - *Refused at verification:* an exception altered too; a target given an extra schema; `pg_temp` moved first; `COST` changed; `authenticated` EXECUTE revoked; a function outside the 35 changed; the Storage policy changed; an application row written.
- **Tests.**
  - New `021_security_definer_search_path` (101 assertions):
    - the 32 at exactly `public, pg_temp`;
    - every `public` SECURITY DEFINER function classified into exactly one of the two groups;
    - the rule stated generally (`public` first, `pg_temp` last, nothing else);
    - the 32 / 3 distribution;
    - rolled-back sensitivity probes: path reverted, reset, `pg_temp` first, an extra schema, `pg_temp` not last, an exception body edited, an exception re-pathed;
    - each exception's path **and** body digest, plus its owner, mode, ACL and trigger binding;
    - each of the 32 still SECURITY DEFINER, owned by `postgres`, with its literal ACL and EXECUTE class;
    - the **behavioural temp-shadow proof** on `set_paper_tags` with its **old-posture negative control**;
    - the five trigger bindings and the Storage-policy binding.
  - Run against the pre-C50 posture, `021` fails 40 of 101 assertions, including all four hardened behavioural ones.
  - Stale exact-path pins were moved to the new value, never loosened: `005` ×1, `006` ×2, `009` ×2, `013` ×2 (containment `@>` tightened to equality) and `016` ×1 (likewise).
  - `000`, `003`, `007`, `015` and `020` pin C49 or helper functions and are unchanged and green.
- **Behavioural proof (local, rolled back; not a Production exploit).** An `authenticated` caller creates a temp `papers` table holding a forged ownership row for another account's paper.
  - As hardened, `set_paper_tags` reads `public.papers`: the caller's own paper updates, and the forged foreign paper is refused.
  - With only that function transaction-locally back at `search_path=public`, the same shadow wins: the caller's own real paper is refused, and the forged row lets the call replace the other account's tag links.
  - Restoring `public, pg_temp` refuses it again.
- **Preservation cross-check.** A digest over the whole 35-function surface **excluding only `proconfig`** is identical between Production (pre-C50, read-only) and the post-C50 local replay: `78c7e589e774f0d537715f40d4f86509`. It covers signature, language, modes, SECURITY DEFINER, ACL, body, EXECUTE matrix, arguments, result, owner, kind, cost/rows, argument modes and names.
- **Full local lifecycle.** `npm run test:db:local` from a fresh stack (Supabase CLI 2.111.0, PostgreSQL 17.6) passed: replay of all 90 tracked migrations, the catalog-fingerprint sensitivity probe, the papers-RLS negative control, **22 suites / 2,099 pgTAP assertions**, the 18-case framework-free verification, every concurrency and cutover probe, the hosted-Production ACL parity lane, the residue check and the authoritative teardown.
- **Product regression.** No application or Edge Function source changed. Lint reports 0 errors. `npm test` passes 173 files / 5,658 tests with Validate's placeholder env.
- **Generated types unchanged.** `supabase gen types typescript --local --schema public` is byte-identical with the 32 at `public` and at `public, pg_temp`. Its content equals the committed `src/integrations/supabase/types.ts`, apart from the CLI's trailing blank line.
- **Advisor.** `authenticated_security_definer_function_executable` was **27** before the rollout and is **27** after it, listing the same functions, since no mode or grant changed.
- **Out of scope:** C49's INVOKER read RPCs; the `pg_catalog` helper path review; the `bulk_update_*` / `safe_bulk_insert_papers` INVOKER groups; the attachment-fence regression task; database `TEMP` (not revoked); default function EXECUTE hardening; service-role least privilege; search-vector parity; C30.
- **Production rollout (2026-09-26) — migration only** ([deployment.md](deployment.md) §6.11):
  - **Merge.** PR #305 merged as the two-parent commit `b765145e1970c8378f528acac85ad3eb9782c346` (parents `fb6f2778` and the approved head `dfc9d368`). Merged-`main` Validate (`36272601913`), DB Tests (`36272601840`) and Extension (`36272600988`) passed on it. `E2E (local)` does not run on a push to `main`; its evidence is the pull-request run `36271097526` on the exact approved head `dfc9d368`, which passed.
  - **Preflight.** A fresh read-only preflight matched the reviewed pre-state: ledger **89**, C50 absent, 35 / 27, all 35 at `{search_path=public}`, the three exception digests, advisor 27, and `surface_with_oids` `1e6cfb8bb03375d61583426b1f0ae4bc`. The migration's own §0/§1 preconditions also passed inside a read-only, rolled-back transaction.
  - **Migration.** The linked migration comparison showed exactly one pending migration, and `supabase db push --dry-run` listed exactly `20260926202754_harden_security_definer_pg_temp_last.sql`. The normal linked `supabase db push --linked --yes` applied exactly that file under its repository version. Ledger **89 → 90**, latest `20260926152414` → `20260926202754`, present exactly once. No Edge Function deployment, secret, Auth, Storage, AI/provider or quota change accompanied it, and no manual Vercel action was part of it.
  - **Final Production verification (read-only).**
    - 35 `public` SECURITY DEFINER functions, 27 `authenticated`-callable, none for `anon` or PUBLIC, and `service_role` only `refund_ai_quota(uuid)`.
    - Exactly the 32 are at `{"search_path=public, pg_temp"}`, each moved only from `{search_path=public}`. Exactly the 3 exceptions are at `{search_path=public}`, with body digests `a14c92db…` / `3e20f43b…` / `494f7297…`, their OIDs, owner, mode and owner-only ACL all unchanged.
    - `surface_with_oids` is identical before and after, so no OID, signature, body, ACL, mode or owner changed. The migration's own §3 comparison of whole `pg_proc` rows (minus `proconfig` for the 32, in full for the exceptions and every other `public` function) passed before COMMIT.
    - Trigger and Storage-policy bindings are unchanged, with their OIDs.
    - Advisor `authenticated_security_definer_function_executable` is unchanged at **27**, and no new finding appeared.
    - The same state was re-verified independently, read-only, on 2026-09-26 when this record was reconciled.
  - **Not done, by design.** No temp-shadow probe, product canary or application-data write in Production. The rollout is established by the live catalog state and the tracked migration; the behaviour is proven by suite `021` and the CI suites above.
  - **Rollback** would remove a defense-in-depth layer (it opens no boundary); see [deployment.md](deployment.md) §6.11. None has been performed.

## 2026-09-27 — DB-PG-CATALOG-HELPER-PG-TEMP-LAST-001: the `pg_catalog` helpers that name built-in data types place `pg_temp` last (`20260927001229`) — **APPLIED to Production, 2026-09-27**

Decision **C51**. **Live in Production since the 2026-09-27 migration-only rollout** ([deployment.md](deployment.md) §6.12; last bullet). The four helpers are hardened, and `set_updated_at()` is unchanged. No canary was run.

| | Hardened 4 | `set_updated_at()` |
|---|---|---|
| **Before** (Production and clean replay, read-only, 2026-09-27; ledger **90**, latest `20260926202754`) | `{search_path=pg_catalog}` | `{search_path=pg_catalog}` |
| **After** (Production, read-only after the 2026-09-27 apply, and clean local replay; ledger **91**, latest `20260927001229`) | `{"search_path=pg_catalog, pg_temp"}` | `{search_path=pg_catalog}` — unchanged |

- **What changes.** Four exact-signature `ALTER FUNCTION … SET search_path = pg_catalog, pg_temp` statements, on `attachment_cleanup_path_is_safe(uuid,text,uuid)` and the three `immutable_english_tsvector_*` wrappers, and nothing else. Only `proconfig` changes on those four. Body, OID, owner, language, volatility, parallel mode, strictness, leakproofness, return type, arguments, SECURITY INVOKER, ACL and effective callers are unchanged. There is no `CREATE OR REPLACE`, GRANT, REVOKE, owner change, mode change or row write, and `set_updated_at()` has no statement.
- **Why.** An unlisted temporary schema is searched before `pg_catalog` for data-type names (never for functions or operators). All four bodies name built-in data types, so listing `pg_temp` last makes their type-name resolution deterministic. For the attachment helper, which is evaluated inside the three SECURITY DEFINER attachment lifecycle RPCs, this is **security-boundary hardening**. For the wrappers it is **semantic-integrity / defense-in-depth hardening**. There is no evidence of exploitation, and no ordinary PaperLume route to the arbitrary SQL/DDL prerequisite has been identified. It is not an incident.
- **PFA-C08 clarified.** The 2026-08-10 entry above now carries a note: its outcome and its function/operator reasoning stand; its statement about type lookup was incomplete. C51 is the forward refinement. The historical migration file is unchanged.
- **Fail-closed preconditions.** The migration runs as `postgres` with `track_counts` on, under a transaction-local `search_path = pg_catalog, pg_temp`, so every rendering it compares is runner-independent.
  - The five body digests are checked on their own first, with a STOP / re-review message.
  - All five are pinned field by field on one readable line each: one overload, owner, SECURITY INVOKER, kind, language, volatility, parallel, strictness, leakproofness, SETOF, result, arguments, `{search_path=pg_catalog}`, effective EXECUTE class and body md5. No other `public` function may be `pg_catalog`-pinned.
  - ACLs: the attachment helper is exactly `{postgres=X/postgres}`. The wrappers and `set_updated_at()` are either the clean-replay `NULL` or the hosted explicit default form, all four the same one. Any third or mixed shape is refused.
  - Exactly `delete_attachment_with_cleanup`, `delete_papers_with_attachment_cleanup` and `finalize_attachment_upload` call the helper, schema-qualified, each in its reviewed SECURITY DEFINER shape (C50 path, owner + `authenticated` ACL, body digest).
  - `papers.search_vector` is the stored generated `tsvector` in one of the two reviewed shapes: clean replay `dd69f099…` on the text + jsonb wrappers, or hosted `8ddd960b…` on no function. `idx_papers_search_vector` is valid, ready and unchanged in definition. Nothing else depends on the four.
  - `set_updated_at()` is bound exactly by `papers.trg_papers_updated_at` (enabled, BEFORE UPDATE FOR EACH ROW) and nothing else depends on it.
- **Fail-closed verification before COMMIT.**
  - The four are at exactly `{"search_path=pg_catalog, pg_temp"}` and `set_updated_at()` at exactly `{search_path=pg_catalog}`; the `pg_catalog` distribution over `public` is 4 + 1.
  - The targets' whole `pg_proc` rows **minus `proconfig`** are unchanged, OID included. The body digests, SECURITY INVOKER and each literal ACL are restated.
  - Effective callers are unchanged: nobody but the owner for the helper; `anon` / `authenticated` / `service_role` through PUBLIC for the wrappers.
  - `set_updated_at()`'s whole row and every other `public` function (the three callers included) are unchanged.
  - The `search_vector` attribute and default, the index (with its relfilenode), `papers`' relfilenode, the trigger and every `pg_depend` edge into the five are unchanged, with their OIDs.
  - No row was written to any `public` / `auth` / `storage` table.
- **Migration controls, run locally** (PG 17.6), each on a rolled-back copy of the real file, each leaving the database byte-identical (42/42):
  - *Positive controls:* the clean-replay shape; the hosted ACL shape; the hosted direct built-in `search_vector` shape (recorded then as "inlined"; C54 corrects the mechanism); both hosted shapes together.
  - *Refused before any ALTER (27):* a wrapper, helper or `set_updated_at()` body changed; a target given an extra schema, already hardened, given a second GUC, or made SECURITY DEFINER; `set_updated_at()` re-pathed or made SECURITY DEFINER; an unreviewed wrapper ACL, a hosted ACL plus an extra grantee, or mixed representations; an extra grantee on the helper, or `authenticated` EXECUTE on it; the updated-at trigger disabled, or a second trigger on `set_updated_at()`; a third or mixed `search_vector` shape; the GIN index missing; a caller's path or grant drifted; an unreviewed caller of the helper; a sixth `pg_catalog`-pinned function; an unreviewed dependent on a wrapper; not running as `postgres`; the rendering path not pinned.
  - *Refused at verification (11):* `set_updated_at()` moved too; `pg_temp` first; an extra schema; `COST` changed; a mode changed; the helper granted; an ACL normalised to the hosted form; a caller changed; `search_vector` changed; the updated-at trigger changed; an application row written.
- **Tests.**
  - `007_function_search_path_hardening` is refactored from 59 to **71** assertions:
    - the four at exactly `pg_catalog, pg_temp`, with no second GUC, and the list parsed as `pg_catalog` then `pg_temp`;
    - `set_updated_at()` at exactly `pg_catalog`, with its body digest;
    - every `pg_catalog`-pinned `public` function classified as 4 + 1;
    - all five still SECURITY INVOKER with their volatility, parallel mode, language and return type;
    - the helper's owner-only ACL, and the wrappers' / `set_updated_at()`'s ACL in a reviewed representation;
    - an ordinary own attachment path still accepted and another account's namespace still refused.

    All existing wrapper-equivalence, generated `search_vector` and updated-at trigger assertions are kept. Run against the pre-C51 posture, `007` fails 9 of 71: every hardened path and classification assertion. Its ACL assertion passes on the hosted explicit shape and fails on a third shape.
  - `014` (167), `015` (103) and `021` (101) are unchanged and green.
- **Full local lifecycle.** `npm run test:db:local` from a fresh stack (Supabase CLI 2.111.0, PostgreSQL 17.6) passed:
  - replay of all 91 tracked migrations;
  - the catalog-fingerprint sensitivity probe and the papers-RLS negative control;
  - **22 suites / 2,111 pgTAP assertions**;
  - the 18-case framework-free verification, and every concurrency and cutover probe;
  - the residue check and the authoritative teardown;
  - the hosted-Production ACL parity lane, which applied this migration from Production's **explicit** wrapper ACL shape and kept `015` green.
- **Preservation cross-check.** A digest over the five helpers and the three attachment callers, excluding only `proconfig` (OIDs, bodies, ACLs, modes and owners), is identical before and after C51 on a local replay. In Production the same digest, `helpers_minus_config`, read `f2c68ed1852d00f9e0a1369ea11a172e` both immediately before and after the 2026-09-27 apply ([deployment.md](deployment.md) §6.12).
- **Product regression.** No application or Edge Function source changed. Lint reports 0 errors. Typecheck passes. `npm test` passes 173 files / 5,658 tests with Validate's placeholder env. `build` and `build:extension` pass.
- **Generated types unchanged.** `supabase gen types typescript --local --schema public` is byte-identical before and after C51. It equals the committed `src/integrations/supabase/types.ts`, apart from the CLI's trailing blank line.
- **Out of scope:** C50's SECURITY DEFINER inventory; `update_updated_at_column()`; default function EXECUTE hardening; database `TEMPORARY`; `DB-SEARCH-VECTOR-EXPRESSION-PARITY-001`; C30.
- **Production rollout (2026-09-27) — migration only** ([deployment.md](deployment.md) §6.12):
  - **Merge.** PR #307 merged as the two-parent commit `bc8278b38a6d82a15c82e5ccd478347eb00a7811` (parents `35de3020` and the approved head `2bdc6e0c92b4efe14a2a16e7b03f090b8995ce8a`). Merged-`main` Validate (`36296417102`), DB Tests (`36296417141`) and Extension (`36296417122`) passed on it. `E2E (local)` does not run on a push to `main`; its evidence is the pull-request run `36292037273` on the exact approved head `2bdc6e0c`, which passed.
  - **Preflight.** A fresh read-only preflight matched the reviewed pre-state:
    - ledger **90**, C51 absent;
    - all five helpers at `{search_path=pg_catalog}`, SECURITY INVOKER, with their reviewed OIDs, body digests and literal ACLs;
    - the three attachment callers in their reviewed shape;
    - `search_vector` expression `8ddd960b…`, and the updated-at trigger binding;
    - `helpers_minus_config` `f2c68ed1852d00f9e0a1369ea11a172e`.

    The migration's own §0/§1 preconditions also passed inside a read-only, rolled-back transaction.
  - **Migration.** The linked migration comparison showed exactly one pending migration, and `supabase db push --dry-run` listed exactly `20260927001229_harden_pg_catalog_helper_pg_temp_last.sql`. The normal linked `supabase db push --linked --yes` (CLI 2.111.0) applied exactly that file under its repository version, between 05:23:28Z and 05:23:59Z UTC. It exited 0, with no seeds and no roles. Ledger **90 → 91**, latest `20260926202754` → `20260927001229`, present exactly once. No Edge Function deployment, secret, Auth, Storage, AI/provider or quota change accompanied it, and no manual Vercel action was part of it.
  - **Final Production verification (read-only).**
    - Exactly the four targets are at `{"search_path=pg_catalog, pg_temp"}`, each moved only from `{search_path=pg_catalog}`. `set_updated_at()` is still at exactly `{search_path=pg_catalog}`, its whole row unchanged. The `pg_catalog` distribution over `public` is 4 + 1.
    - All five keep their OIDs (`109298`, `66407`, `66408`, `66409`, `33584`), SECURITY INVOKER, owner `postgres`, body digests, literal ACLs and effective callers.
    - The three attachment callers (`109299`, `109300`, `109304`) are byte-identical rows: SECURITY DEFINER, `{"search_path=public, pg_temp"}`, `{postgres=X/postgres,authenticated=X/postgres}`.
    - `helpers_minus_config` is identical before and after. The migration's own §3 comparison of whole `pg_proc` rows (minus `proconfig` for the four, in full for `set_updated_at()` and every other `public` function) passed before COMMIT.
    - `papers.search_vector` (`8ddd960b…`), `idx_papers_search_vector` and `trg_papers_updated_at` (OID `33585` → `set_updated_at()`) are unchanged.
    - Advisor: no `function_search_path_mutable` finding and none naming the five helpers; `authenticated_security_definer_function_executable` still **27**. The C30 leaked-password warning and the six `rls_enabled_no_policy` notices are unrelated.
    - The same state was re-verified independently, read-only, on 2026-09-27 when this record was reconciled.
  - **Not done, by design.** No temporary-object probe, product canary or application-data write in Production. The rollout is established by the live catalog state and the tracked migration; the behaviour is proven by suite `007` and the CI suites above.
  - **Rollback** would remove a hardening layer (it opens no grant); see [deployment.md](deployment.md) §6.12. None has been performed.

## 2026-09-27 — DB-BULK-METADATA-WRITE-INVOKER-001: the two caller-owned bulk metadata writes run as SECURITY INVOKER (`20260927071803`) — **APPLIED to Production, 2026-09-27**

Decision **C52**. **Live in Production since the 2026-09-27 migration-only rollout** ([deployment.md](deployment.md) §6.13; last bullet). Both functions run as SECURITY INVOKER, and nothing else about them changed. `safe_bulk_insert_papers` was still SECURITY DEFINER at this rollout; C53 converted it later the same day (next entry). No canary was run.

| | `bulk_update_keywords(jsonb)` | `bulk_update_study_types(jsonb)` |
|---|---|---|
| **Before** (Production pre-C52, and clean replay; read-only, 2026-09-27; ledger **91**, latest `20260927001229`) | SECURITY DEFINER, `{"search_path=public, pg_temp"}`, body `c002702d…`, Production OID `46223` | SECURITY DEFINER, `{"search_path=public, pg_temp"}`, body `6086d69c…`, Production OID `19998` |
| **After** (Production, read-only after the 2026-09-27 apply, and clean local replay; ledger **92**, latest `20260927071803`) | SECURITY INVOKER; OID `46223`, body, owner, path and ACL unchanged | SECURITY INVOKER; OID `19998`, body, owner, path and ACL unchanged |

- **What changes.** Two exact-signature `ALTER FUNCTION … SECURITY INVOKER` statements, and nothing else. Only `prosecdef` changes. OID, body, owner, language, volatility, parallel mode, cost, strictness, result, argument, `search_path` (C50's `public, pg_temp`) and the `authenticated`-only EXECUTE ACL are unchanged. There is no `CREATE OR REPLACE`, GRANT, REVOKE, owner change, path change or row write. `safe_bulk_insert_papers` is untouched.
- **Why.** The read-only audit `DB-BULK-METADATA-WRITE-INVOKER-AUDIT-001` classified both **SAFE TO CONVERT**. Each body is one UPDATE of the caller's own `papers` rows, which `authenticated` may already write through its table SELECT/UPDATE grants and the caller-owned SELECT/UPDATE policies. As SECURITY DEFINER, the body's `papers.user_id = auth.uid()` was the only database boundary between accounts. As SECURITY INVOKER, the caller's grants and RLS are the primary boundary, and the predicate stays as defense-in-depth.
- **Fail-closed preconditions.** The migration runs as `postgres` with `track_counts` on, under a transaction-local `search_path = pg_catalog, pg_temp`.
  - `authenticated` is neither SUPERUSER nor BYPASSRLS, and holds USAGE on `public` / `auth` and EXECUTE on `auth.uid()`.
  - The two body digests are checked on their own first, with a STOP / re-audit message. Then each function is pinned field by field on one readable line: one overload, owner, SECURITY DEFINER, kind, language, volatility, parallel, strictness, leakproofness, SETOF, cost, result, argument, `{"search_path=public, pg_temp"}`, literal ACL, effective EXECUTE class and body md5.
  - `papers` is an ordinary `postgres`-owned table with RLS enabled **and** forced. `authenticated` holds exactly `INSERT, SELECT, UPDATE`, direct and effective. `anon`, PUBLIC and every unknown grantee hold nothing, and there is no column grant. These are checked by privilege, not by the literal ACL text, because the hosted-parity replay reaches this ACL from Production's legacy one.
  - No RESTRICTIVE policy exists. The four `papers` policies match by value and by digest `83aefa941c0457380be04b51c131ed5d`.
  - All twelve `papers` triggers are pinned: the two named ones by enabled state, type, function, column list and definition digest, and the ten internal foreign-key triggers by kind, function and the relation at the other end. Both trigger functions are pinned by mode, owner, path and body, and the author-link one by its owner-only ACL. Neither target body mentions `authors`.
  - `papers.search_vector` is the stored generated `tsvector` in one of the two reviewed shapes: clean replay `dd69f099…` (dependencies and called functions: the text + jsonb wrappers, `setweight`, `tsvector_concat`) or hosted `8ddd960b…` (no dependency; `to_tsvector`, `setweight`, `tsvector_concat`). Every function it calls, and every function a `papers` CHECK constraint or index expression calls, must be executable by `authenticated`. `idx_papers_search_vector` is valid, ready and unchanged in definition.
    - *Checker defect, found 2026-09-27 while building C53 (recorded, not fixed).* §1g joins the `search_vector` callee signatures with commas and splits them again with `string_to_array(v_expr_fns, ',')`. Multi-argument signatures such as `setweight(tsvector,"char")` break into fragments that do not resolve, and those are skipped rather than checked. On hosted Production every callee takes two arguments, so that EXECUTE check proved nothing there; on a replay it checked only the two one-argument wrappers. §1g's exact pin of the callee list and the CHECK / index EXECUTE check, which works on OIDs, are unaffected. The intended fact holds: Production confirms `authenticated` can EXECUTE `setweight(tsvector,"char")`, `to_tsvector(regconfig,text)` and `tsvector_concat(tsvector,tsvector)`, and suite `022` checks by function OID that `authenticated` can EXECUTE every function the expression calls. C52's ALTERs were correct; the applied file is not edited, and no rollback or fix migration is implied. *Follow-up completed 2026-10-02:* the read-only audit `DB-MIGRATION-SIGNATURE-PARSING-AUDIT-001` found no current pgTAP suite, script or reusable helper that splits serialized signatures and then resolves or checks the pieces. Where later migrations and the current suites check function signatures, they keep OIDs or resolve one complete signature per row, so an entry that stops resolving is caught rather than skipped (C53's §1k; suite `024`'s `direct_calls()`). No hardening PR, migration or test change was needed. §1g itself stays as applied, unfixed. The audit also found an earlier, non-manifesting instance in C49 (see that entry).
  - There are exactly 35 `public` SECURITY DEFINER functions, 27 of them `authenticated`-callable.
- **Fail-closed verification before COMMIT.**
  - Both are SECURITY INVOKER with the same literal ACL and effective callers, and with owner, path, language, volatility and parallel mode restated literally.
  - Each target's whole `pg_proc` row **minus `prosecdef`**, OID included, is unchanged, and the body digests are restated.
  - Every other `public` function's whole row is unchanged, and `safe_bulk_insert_papers` is still SECURITY DEFINER.
  - The inventory is 33 / 25: the retained definer set is exactly the pre-change set minus these two, and the INVOKER set grew by exactly these two.
  - `papers`' owner, RLS flags, stored ACL, relfilenode, column grants, every policy row, every trigger row, the `search_vector` attribute, default and index are unchanged, with their OIDs. `authenticated` keeps SELECT and UPDATE and is still not BYPASSRLS.
  - No row was written to any `public` / `auth` / `storage` table.
- **Migration controls, run locally** (PG 17.6, pre-C52 replay), each on a rolled-back copy of the real file, each leaving a whole-catalog fingerprint byte-identical (28/28):
  - *Positive control:* the unmodified file passes its preconditions, both ALTERs and its verification.
  - *Refused before any ALTER (21):* a target body changed; a target already SECURITY INVOKER; a target's path changed; a target granted to `service_role`; a target's owner changed; `papers` UPDATE revoked; `papers` SELECT revoked; RLS disabled; FORCE RLS disabled; the UPDATE policy's WITH CHECK widened; an extra RESTRICTIVE policy; the author-link trigger widened to every UPDATE; the updated-at trigger disabled; an extra BEFORE UPDATE trigger; a third `search_vector` shape; EXECUTE revoked on the jsonb wrapper; a CHECK constraint or an index expression calling a function the caller cannot execute (two probes); a 36th SECURITY DEFINER function; a column grant on `papers`; a PUBLIC grant on `papers`.
  - *Refused at verification (5):* a target's path moved after the change; a target granted to `anon` after the change; `safe_bulk_insert_papers` converted too; a `papers` policy changed; an application row written in the migration's transaction.
  - *Production, read-only, before the rollout:* the migration's own §0/§1 blocks, run verbatim inside `BEGIN TRANSACTION READ ONLY … ROLLBACK` on 2026-09-27, passed (`transaction_read_only = on`), with OIDs `46223` / `19998` and whole-row-minus-`prosecdef` digests `5fad9ff5…` / `2da2205f…`. They passed at preparation and again immediately before the apply.
- **Tests.**
  - New suite **`022_bulk_metadata_write_invoker`**, **91** assertions. It covers:
    - posture and boundary;
    - `anon` and `service_role` refused at the ACL;
    - own row — the target column, `updated_at = now()`, every other column untouched, and `search_vector` recomputed from the new keywords;
    - foreign, mixed, unknown-id, empty, SQL `NULL` and no-claims payloads as silent no-ops;
    - malformed input — `22023` / `22P02`, nothing applied;
    - duplicate ids, where only "one of the supplied values" is asserted and a foreign row is never written;
    - the body's predicate and `updated_at = now()` retained;
    - RLS live under a RESTRICTIVE deny probe;
    - RLS as the primary boundary — predicate-free INVOKER copies are blocked, each policy alone still blocks, both opened lets the write through (negative control), and the same copy as SECURITY DEFINER writes despite RLS;
    - the grants live — UPDATE or SELECT revoked refuses both, with a DEFINER contrast;
    - the `search_vector` EXECUTE dependency — the jsonb wrapper revoked refuses both calls and a plain browser UPDATE alike *(on the clean-replay wrapper form; since C54 suite `022` shows the wrappers are no longer a dependency and proves the generated-column dependency with a probe column)*;
    - the author-link trigger not firing, with a positive control.
  - `003` **309 → 313**: 33 / 25 inventory; the two move from `client_rpcs()` to `invoker_rpcs()` (−5 each, +7 each). Its §6 own-row / cross-user behaviour assertions are kept unchanged.
  - `015` **103 → 105**: ACL-H1 lists thirteen INVOKER routines, ACL-J1 gains the two rows at `search_path=public, pg_temp`, and ACL-J2 lists seven.
  - `021` **101 → 99**: the hardened group is 30 (−2 in §1, −2 in §4), plus a new §1b pinning that both left the definer group with C50's path intact (+2). C50's remaining guarantees are unchanged.
  - `000`: comment only; its EXECUTE matrix is mode-agnostic and unchanged at 156.
  - Before editing, the unmodified suites against a C52 replay failed exactly the 8 inventory pins the audit predicted (`003` 1, 3; `015` ACL-H1, ACL-J2; `021` 33, 35, 59, 60). Reverting both functions to SECURITY DEFINER in scratch copies fails 19 assertions across `003` (5), `015` (4), `021` (4) and `022` (6). Moving one back to `search_path=public` fails one each in `015`, `021` and `022`.
- **Full local lifecycle.** `npm run test:db:local` from a fresh stack (Supabase CLI 2.111.0, PostgreSQL 17.6) passed:
  - replay of all 92 tracked migrations;
  - the catalog-fingerprint sensitivity probe and the papers-RLS negative control;
  - **23 suites / 2,206 pgTAP assertions** (from 22 / 2,111);
  - the 18-case framework-free verification, and every concurrency and cutover probe;
  - the residue check and the authoritative teardown;
  - the hosted-Production ACL parity lane, which seeded Production's legacy ACL, applied every later migration including this one, and kept `015` green.
- **Product regression.** No application or Edge Function source changed. Lint reports 0 errors (the 18 pre-existing warnings, none in a changed file). Typecheck passes. `npm test` passes 173 files / 5,658 tests with Validate's placeholder env. `build` and `build:extension` pass.
- **Local E2E lane.** `npm run test:e2e:local` passed **257** Playwright tests (13.6 min). No spec in it calls either function directly, so this is a whole-app regression run.
- **Real PostgREST path (local stack only).** A signed-in `supabase-js` client, as one of two disposable `.test` users created and deleted for the check, called both functions through PostgREST (10/10):
  - own-row updates succeeded and read back;
  - foreign and mixed payloads returned no error and left the other user's row byte-identical;
  - a non-array payload returned `22023`;
  - `anon` and `service_role` were refused with `42501 permission denied for function`.
- **Generated types unchanged.** `supabase gen types typescript --local --schema public` on the C52 replay equals the committed `src/integrations/supabase/types.ts`, apart from the CLI's trailing blank line.
- **Out of scope:** `safe_bulk_insert_papers(uuid,jsonb)`, which remained unaudited for SECURITY INVOKER and was the next distinct candidate *(since audited and converted by C53; next entry)*; C49's five read RPCs; C50's 30 remaining definers and 3 exceptions; C51's helpers; `DB-SEARCH-VECTOR-EXPRESSION-PARITY-001`; the redundant `updated_at = now()`; C30.
- **Production rollout (2026-09-27) — migration only** ([deployment.md](deployment.md) §6.13):
  - **Merge.** PR #309 merged as the two-parent commit `72469931591468bfebba2e8cfe9d7c7e85b7c658`, with parents `f0931090` and the approved head `eaa3904c4c73b476e778b9ff83979abca4e4b646`.
    - Merged-`main` Validate (`36307235008`), DB Tests (`36307235030`) and Extension (`36307235024`) passed on it.
    - `E2E (local)` does not run on a push to `main`. Its evidence is the pull-request run `36304602176` on the exact approved head `eaa3904c`, which passed.
  - **Preflight.** A fresh read-only preflight matched the reviewed pre-state:
    - PostgreSQL 17.6, ledger **91**, latest `20260927001229`, C52 absent;
    - both functions SECURITY DEFINER, with OIDs `46223` / `19998`, their body digests, `{"search_path=public, pg_temp"}`, ACL `{postgres=X/postgres,authenticated=X/postgres}` and whole-row-minus-`prosecdef` digests `5fad9ff5…` / `2da2205f…`;
    - 35 / 27, and advisor 27 with both listed;
    - `papers` grants, RLS / FORCE RLS, policy digest `83aefa94…`, all twelve triggers, `search_vector` `8ddd960b…` and the index in their reviewed shape;
    - `safe_bulk_insert_papers` SECURITY DEFINER.

    The migration's own §0/§1 preconditions also passed inside a read-only, rolled-back transaction.
  - **Migration.**
    - The linked migration comparison showed exactly one pending migration. `supabase db push --dry-run` listed exactly `20260927071803_convert_bulk_metadata_writes_security_invoker.sql`, with no seeds and no roles.
    - The normal linked `supabase db push --linked --yes` (CLI 2.111.0) applied exactly that file under its repository version, between 09:07:33Z and 09:07:45Z UTC. It exited 0, with no seeds and no roles.
    - Ledger **91 → 92**, latest `20260927001229` → `20260927071803`, present exactly once.
    - No Edge Function deployment, secret, Auth, Storage, AI/provider or quota change accompanied it, and no manual Vercel action was part of it.
  - **Final Production verification (read-only).**
    - Both functions are SECURITY INVOKER. Their whole rows minus `prosecdef` are identical to the preflight, so OIDs, bodies, owner, language, volatility, parallel mode, path and ACL are unchanged.
    - `public` SECURITY DEFINER went **35 → 33** (30 at `public, pg_temp`, 3 exceptions at `public`), and `authenticated`-callable **27 → 25**. Exactly these two left and none joined.
    - Every other `public` function is unchanged, `safe_bulk_insert_papers` included: still SECURITY DEFINER at this rollout, OID `29057` (C53 converted it later the same day).
    - `papers`' grants, RLS and FORCE RLS, policies (`83aefa94…`), all twelve triggers, `search_vector` (`8ddd960b…`) and `idx_papers_search_vector` (OID `61100`, valid, ready) are unchanged.
    - Row counts of all 29 `public` tables were identical immediately before and after the apply, and the migration's own §3 proved its transaction wrote no row.
    - Advisor: `authenticated_security_definer_function_executable` went **27 → 25**, because the two are no longer `authenticated`-callable SECURITY DEFINER functions. Neither is listed and no finding was added. The C30 leaked-password warning and the six `rls_enabled_no_policy` notices are unrelated.
    - Edge Function versions and bundle hashes are unchanged.
    - The same state was re-verified independently, read-only, on 2026-09-27 when this record was reconciled.
  - **Not done, by design.** No product canary, disposable user or paper, temporary object or application-data write in Production. The rollout is established by the live catalog state and the tracked migration; the behaviour is proven by suite `022` and the CI suites above.
- **Rollback** would re-add owner authority and make each body predicate the only database boundary again; see [deployment.md](deployment.md) §6.13. None has been performed.

## 2026-09-27 — DB-SAFE-BULK-INSERT-INVOKER-001: the caller-owned bulk import runs as SECURITY INVOKER (`20260927123856`) — **APPLIED to Production, 2026-09-27**

Decision **C53**. **Live in Production since the 2026-09-27 migration-only rollout** ([deployment.md](deployment.md) §6.14; last bullet). The function runs as SECURITY INVOKER, and nothing else about it changed. No canary was run.

| | `safe_bulk_insert_papers(uuid,jsonb)` |
|---|---|
| **Before** (Production pre-C53, and clean replay; read-only, 2026-09-27; ledger **92**, latest `20260927071803`) | SECURITY DEFINER, `{"search_path=public, pg_temp"}`, body `119925245a5c3c8529ada3d2e10fba96` (7,628 characters), ACL `{postgres=X/postgres,authenticated=X/postgres}`, Production OID `29057`, whole row minus `prosecdef` `0a0cb0878fbafd75b4f5d8f366904d81` |
| **After** (Production, read-only after the 2026-09-27 apply, and clean local replay; ledger **93**, latest `20260927123856`) | SECURITY INVOKER; OID `29057`, body, owner, comment, path and ACL unchanged; whole row minus `prosecdef` still `0a0cb0878fbafd75b4f5d8f366904d81` |

- **What changes.** One exact-signature `ALTER FUNCTION … SECURITY INVOKER` statement, and nothing else. Only `prosecdef` changes. OID, body (the per-row `WHEN OTHERS` handler included), owner, comment, language, volatility, parallel mode, cost, strictness, result, arguments and their (absent) defaults, `search_path` (C50's `public, pg_temp`) and the `authenticated`-only EXECUTE ACL are unchanged. There is no `CREATE OR REPLACE`, GRANT, REVOKE, owner change, path change or row write.
- **Why.** The read-only audit `DB-SAFE-BULK-INSERT-INVOKER-AUDIT-001` classified it **SAFE TO CONVERT**. It found 71 legitimate scenarios identical in both modes, no need for owner authority, INSERT and SELECT RLS each independently reinforcing the `p_user_id = auth.uid()` guard, duplicate resolution and row isolation preserved, and the broad `WHEN OTHERS` handler not a prerequisite blocker. As SECURITY DEFINER, the guard was the only database boundary between accounts. As SECURITY INVOKER, the caller's grants and RLS are the primary boundary, and the guard stays as defense-in-depth. It is the last of the eight candidates C49 identified.
- **Fail-closed preconditions.** The migration runs as `postgres` with `track_counts` on, under a transaction-local `search_path = pg_catalog, pg_temp`.
  - `authenticated` is neither SUPERUSER nor BYPASSRLS, and holds USAGE on `public` / `auth` and EXECUTE on `auth.uid()`.
  - The body digest is checked on its own first, with a STOP / re-audit message. Then the function is pinned field by field on one readable line: one overload, owner, SECURITY DEFINER, kind, language, volatility, parallel, strictness, leakproofness, SETOF, cost, result, arguments, argument defaults, `{"search_path=public, pg_temp"}`, literal ACL, effective EXECUTE class and body md5.
  - `papers` is an ordinary `postgres`-owned table with RLS enabled **and** forced. `authenticated` holds exactly `INSERT, SELECT, UPDATE`, direct and effective; `anon`, PUBLIC and every unknown grantee hold nothing, and there is no column grant (checked by privilege, because the hosted-parity replay reaches this ACL from Production's legacy one).
  - No RESTRICTIVE policy exists, and the four `papers` policies match by value and by digest `83aefa941c0457380be04b51c131ed5d`.
  - `papers_insert_order_seq` is `postgres`-owned, with `authenticated` holding exactly USAGE and `anon` nothing.
  - Every column default and generated expression is pinned by column name and digest, and `search_vector` is in one of the two reviewed shapes: clean replay `dd69f099…` or hosted `8ddd960b…`.
  - All six constraints (three CHECKs, the primary key, `UNIQUE (user_id, id)`, the `auth.users` foreign key) and all seven indexes are pinned by name, kind, validity/readiness and definition digest. The PMID and folded-DOI unique indexes are also pinned as text.
  - All twelve `papers` triggers are pinned. No user-defined trigger fires on INSERT, and the only INSERT-time trigger is `papers_user_id_fkey`'s check.
  - Every function an INSERT of `papers` evaluates must be executable by `authenticated`. These are read as OIDs from every default, generated expression, CHECK constraint, index expression and predicate, and RLS policy expression. So must every function and operator on a reviewed 24-entry list of what the body calls, one signature per row, each required to resolve.
  - The inventory is exactly 33 `public` SECURITY DEFINER functions, 25 `authenticated`-callable, distributed 30 at `public, pg_temp` and 3 at `public`.
- **Fail-closed verification before COMMIT.**
  - SECURITY INVOKER with the same literal ACL and effective callers; owner, path, language, volatility, parallel mode and strictness restated literally.
  - The whole `pg_proc` row **minus `prosecdef`**, OID included, and the comment are unchanged; the body digest is restated.
  - Every other `public` function's whole row is unchanged, `prosecdef` included.
  - The inventory is 32 / 24 with the distribution 29 + 3. The retained definer set is exactly the pre-change set minus the target, and the INVOKER set grew by exactly the target. Both sets are compared as newline-joined whole signatures.
  - `papers`' owner, RLS flags, stored ACL, relfilenode, every column row, default, constraint, index, policy and trigger, and the sequence's owner, ACL and parameters, are unchanged. `authenticated` keeps INSERT, SELECT and sequence USAGE and is still not BYPASSRLS.
  - No row was written to any `public` / `auth` / `storage` table.
- **Signature handling.** Every caller-EXECUTE check works on OIDs or on one reviewed signature per row; nothing is joined and split on commas. (C52's already-applied §1g joined the `search_vector` callee list with `,` and split it again, so multi-argument signatures such as `setweight(tsvector,"char")` failed to resolve and were skipped rather than checked; see the checker-defect note in the C52 entry above. The precondition itself held, as C53's OID-based check confirms on both shapes; C52's file is applied history and is not changed.)
- **Migration controls, run locally** (PG 17.6, pre-C53 replay), each on a rolled-back copy of the real file, each leaving a whole-catalog fingerprint byte-identical (48/48):
  - *Positive control:* the unmodified file passes its preconditions, its ALTER and its verification.
  - *Refused before the ALTER (35):*
    - the function: body changed; already SECURITY INVOKER; owner changed; ACL widened; path changed; an extra overload; an argument renamed;
    - `papers` grants, RLS and policies: INSERT revoked; SELECT revoked; a column grant; RLS disabled; FORCE RLS disabled; the INSERT policy widened; the SELECT policy widened; an extra RESTRICTIVE policy; an extra PERMISSIVE policy;
    - sequence USAGE revoked;
    - uniqueness: the DOI unique index unfolded; the PMID unique index dropped; the PMID unique index marked invalid;
    - `authenticated` made BYPASSRLS;
    - triggers and constraints: an INSERT trigger added; the foreign key changed; a CHECK constraint added; a default changed;
    - a third `search_vector` shape;
    - EXECUTE revoked on a generated-column function, a CHECK function, a policy function (`uuid_eq`), a body function, a body operator's function, and `auth.uid()`;
    - inventory: a 34th SECURITY DEFINER function; a changed path distribution; an `authenticated`-callable count of 24.
  - *Refused at verification (12):* body changed; ACL widened; path changed; OID changed (dropped and recreated identically); comment changed; another function's security mode changed; a `papers` grant added; a policy added; the sequence ACL changed; the generated expression changed; RLS disabled; an application row written.
  - *Production, read-only, before the rollout:* the migration's own §0/§1 blocks, run verbatim inside `BEGIN TRANSACTION READ ONLY … ROLLBACK` on 2026-09-27, passed (`transaction_read_only = on`). At preparation they reported OID `29057`, whole-row-minus-`prosecdef` `0a0cb0878fbafd75b4f5d8f366904d81`, 24 retained definers and 12 existing `authenticated`-executable INVOKER routines. They passed again immediately before the apply.
- **Tests.**
  - New suite **`023_safe_bulk_insert_invoker`**, **73** assertions. It covers:
    - posture and boundary: `anon`, `service_role` and PUBLIC refused; `papers` grants, policies, sequence grant, the one INSERT-time trigger, no privilege on `auth.users`, and the identifier indexes;
    - legitimate behavior: minimal row with defaults and generated columns, full metadata, explicit NULLs, a multi-row batch in payload order, a mixed batch keeping index values, and an empty payload;
    - the identity guard: foreign, NULL, no-claims and both-missing identities give `P0001` before per-row handling, and write nothing;
    - duplicate resolution: owned PMID, owned DOI, DOI case folding, PMID + DOI naming one row, PMID + DOI naming two rows, another account's identifiers, an intra-batch duplicate, and the zero-candidate `unique_violation` branch via a transaction-local unique index;
    - RLS as the primary boundary, on a guard-free INVOKER copy:
      - G1 no foreign write;
      - G2 no foreign id;
      - each policy blocks alone;
      - G5 only the new-row checks opened still hides foreign rows from the lookup, with a control proving the checks were open;
      - G6 negative control, with both policies opened;
      - a DEFINER contrast;
    - caller privilege drift: INSERT, SELECT, sequence USAGE, generated-column EXECUTE and CHECK-function EXECUTE each give per-row `error` and write nothing, with a DEFINER contrast; drift inside the duplicate handler gives an RPC-level `42501` that rolls the whole call back.
  - `003` **313 → 315**: 32 / 24 inventory; the function moves from `client_rpcs()` to `invoker_rpcs()` (−5, +7). Its null-auth, mismatch and valid-caller assertions are unchanged.
  - `006` stays **69**: the one mode assertion now requires SECURITY INVOKER; overload, signature, return type, path, owner, EXECUTE, anon, null-auth and cross-user assertions are unchanged.
  - `009` stays **112**: the combined posture assertion now requires SECURITY INVOKER with the same path, owner, result and arguments; the EXECUTE, null-auth and cross-user assertions are unchanged.
  - `015` **105 → 106**: ACL-H1 lists fourteen INVOKER routines, ACL-J1 gains the function at `search_path=public, pg_temp` with body `11992524…`, and ACL-J2 lists eight.
  - `021` **99 → 98**: the hardened group is 29 (−1 in §1, −1 in §4), and §1b now pins all three functions that left the definer group with C50's path intact (+1). C50's remaining guarantees are unchanged.
  - `000`: comment only, unchanged at 156. `013`: unchanged at 77; its duplicate matrix passes under INVOKER as it is.
  - Reverting the function to SECURITY DEFINER in scratch copies fails 14 assertions across `003` (4), `006` (1), `009` (1), `015` (3), `021` (3) and `023` (2, one behavioral).
- **Frontend regression (tests only; no application code changed).**
  - `src/lib/__tests__/chunkedInsert.test.ts`: a failed chunk (RPC error) and a successful chunk of per-row `error`s give identical per-item results, and the following chunk still runs. Only the internal `lastError` differs.
  - `useBulkMutations-assignment.test.ts`: with the real `processChunkedInsert`, `bulkImportPapers` and `bulkImportFromParsedData` report the same per-identifier statuses, counts, toast and assignments for both shapes.
  - A negative control that mis-accounted a failed chunk failed all three new tests.
- **Full local lifecycle.** `npm run test:db:local` from a fresh stack (Supabase CLI 2.111.0, PostgreSQL 17.6) passed:
  - replay of all 93 tracked migrations;
  - the catalog-fingerprint sensitivity probe and the papers-RLS negative control;
  - **24 suites / 2,281 pgTAP assertions** (from 23 / 2,206);
  - the 18-case framework-free verification, and every concurrency and cutover probe;
  - the residue check and the authoritative teardown;
  - the hosted-Production ACL parity lane, which seeded Production's legacy ACL, applied every later migration including this one, and kept `015` green.
- **Product regression.** No application or Edge Function source changed. Lint reports 0 errors (the 18 pre-existing warnings, none in a changed file). Typecheck passes. `npm test` passes 173 files / 5,662 tests with Validate's placeholder env. `build` and `build:extension` pass.
- **Local E2E lane.** `npm run test:e2e:local` passed **257** Playwright tests (14.1 min). Its `extension-import`, `import-order` and `pubmed-search` specs import through the real `safe_bulk_insert_papers` on the local database, so they exercised it as SECURITY INVOKER.
- **Real PostgREST path (local stack only).** Two disposable `.test` users per mode called the function through PostgREST. The same six client scenarios returned identical HTTP status and bodies as SECURITY INVOKER and, for comparison, as a temporarily restored SECURITY DEFINER:
  - valid insert `200`;
  - own duplicate `200` with the existing id;
  - a malformed row beside a valid one `200`;
  - identity mismatch `400 P0001`;
  - `anon` `401 42501`;
  - another account's PMID `200` inserted with a new id, and no leak.

  Under INVOKER, revoked INSERT returned `200` with per-row `error`s and wrote nothing, and handler drift returned `403 42501` and wrote nothing. The `papers` ACL and the function's `pg_proc` row were byte-identical afterwards.
- **Generated types unchanged.** `supabase gen types typescript --local --schema public` on the C53 replay equals the committed `src/integrations/supabase/types.ts`, apart from the CLI's trailing blank line.
- **Out of scope:** narrowing the `WHEN OTHERS` handler; `DB-SEARCH-VECTOR-EXPRESSION-PARITY-001`; C49's five read RPCs; C52's two writes; the 24 retained definers and C50's 3 exceptions; C51's helpers; C30.
- **Production rollout (2026-09-27) — migration only** ([deployment.md](deployment.md) §6.14):
  - **Merge.** PR #311 merged as the two-parent commit `fa01fe1862d41f9c376eff3f53f2dd8aa0bee185`, with parents `1de56587` and the approved head `660b2a5fa6533055044c2bf0e73592a6d2fe1ed3`.
    - Merged-`main` Validate (`36324018877`), DB Tests (`36324018874`) and Extension (`36324018829`) passed on it.
    - `E2E (local)` does not run on a push to `main`. Its evidence is the pull-request run `36322283497` on the exact approved head `660b2a5f`, which passed.
  - **Preflight.** A fresh read-only preflight matched the reviewed pre-state:
    - PostgreSQL 17.6, ledger **92**, latest `20260927071803`, C53 absent;
    - the function SECURITY DEFINER, with OID `29057`, body `11992524…` (7,628 characters), `{"search_path=public, pg_temp"}`, ACL `{postgres=X/postgres,authenticated=X/postgres}` and whole-row-minus-`prosecdef` `0a0cb087…`;
    - 33 / 25, distributed 30 + 3, and advisor 25 with it listed;
    - `papers` grants (`INSERT, SELECT, UPDATE`, no column grant), RLS / FORCE RLS, policy digest `83aefa94…` with no RESTRICTIVE policy, sequence `USAGE`, six constraints, seven indexes, all twelve triggers, `search_vector` `8ddd960b…` (EXECUTE on all three callees, by OID) and the index in their reviewed shape.

    The migration's own §0/§1 preconditions also passed inside a read-only, rolled-back transaction.
  - **Migration.**
    - The linked migration comparison showed exactly one pending migration. `supabase db push --dry-run` listed exactly `20260927123856_convert_safe_bulk_insert_security_invoker.sql`, with no seeds and no roles.
    - The normal linked `supabase db push --linked --yes` (CLI 2.111.0) applied exactly that file under its repository version, between 14:14:00Z and 14:14:10Z UTC. It exited 0, with no seeds and no roles.
    - Ledger **92 → 93**, latest `20260927071803` → `20260927123856`, present exactly once (name `convert_safe_bulk_insert_security_invoker`).
    - No Edge Function deployment, secret, Auth, Storage, AI/provider or quota change accompanied it, and no manual Vercel action was part of it.
  - **Final Production verification (read-only).**
    - The function is SECURITY INVOKER (`prosecdef = false`). Its whole row minus `prosecdef` and its comment are identical to the preflight, so OID, body, owner, language, volatility, parallel mode, strictness, arguments, result, path and ACL are unchanged.
    - `public` SECURITY DEFINER went **33 → 32** (29 at `public, pg_temp`, 3 exceptions at `public`), and `authenticated`-callable **25 → 24**. Exactly this function left and none joined.
    - Every other `public` function is unchanged.
    - `papers`' grants and column grants, RLS and FORCE RLS, policies (`83aefa94…`), the sequence ACL, the six constraints and the `auth.users` foreign key, the seven indexes, all twelve triggers, every default and generated column, `search_vector` (`8ddd960b…`) and `idx_papers_search_vector` (OID `61100`, valid, ready) are unchanged.
    - `papers`' row count and latest timestamps were identical immediately before and after the apply, and the migration's own verification proved its transaction wrote no row.
    - Advisor: `authenticated_security_definer_function_executable` went **25 → 24**, because the function is no longer an `authenticated`-callable SECURITY DEFINER function. It is no longer listed and no finding was added. The C30 leaked-password warning and the six `rls_enabled_no_policy` notices are unrelated.
    - All six Edge Functions' versions and last-update times predate the rollout.
    - The same state was re-verified independently, read-only, on 2026-09-27 when this record was reconciled.
  - **Not done, by design.** No call to the function, product canary, disposable user or paper, temporary object or application-data write in Production. The rollout is established by the live catalog state and the tracked migration; the behaviour is proven by suite `023` and the CI suites above.
- **Rollback** would re-add owner authority and make the identity guard the only database boundary again; see [deployment.md](deployment.md) §6.14. None has been performed.

## 2026-09-27 — DB-SEARCH-VECTOR-EXPRESSION-PARITY-001: one canonical `papers.search_vector` expression, the direct built-in form (`20260927161343`) — **APPLIED to Production, 2026-09-27** (no-op branch; ledger row only)

Decision **C54**. Implements the verdict of the read-only audit `DB-SEARCH-VECTOR-EXPRESSION-PARITY-AUDIT-001`: converge on the representation hosted Production already stored. PR #313 merged as `05ca045476f67ef9ccee5e23936b1b47acee6adb` (approved head `e10eaba6c309eaea4014e87c40a9f056a03fb80f`). **Live in Production since the 2026-09-27 migration-only rollout** ([deployment.md](deployment.md) §6.15; the **Rollout** bullet below). **C54 aligned migration history and the clean-replay schema representation; it did not rewrite Production.** Production already stored the direct form and took the migration's verified no-op branch. Its only durable change was the C54 ledger row. No canary was run.

| | `papers.search_vector` generation expression |
|---|---|
| **Production before** (read-only, 2026-09-27, at preparation and immediately before the apply; PostgreSQL 17.6; ledger **93**, latest `20260927123856`; C54 absent) | Direct built-in `8ddd960b4f4b11dd7afd35485d01fd25`: `setweight`, `to_tsvector(regconfig,text)`, `tsvector_concat`; attnum 29, attrdef OID `59954`; `papers` OID `17492`, relfilenode `59955`; TOAST `59958`; `idx_papers_search_vector` OID and relfilenode `61100`; wrappers `66407`–`66409` with zero dependents |
| **Clean replay before** (through `20260927123856`) | Wrapper form `dd69f099a274a9cdc0f174ae0883ddb6`: `immutable_english_tsvector_text` / `_jsonb`, `setweight`, `tsvector_concat` |
| **Clean replay after** (through `20260927161343`) | Direct built-in `8ddd960b…`, the same attnum; no function dependency; the wrappers unreferenced but unchanged |
| **Production after** (read-only, immediately after the 2026-09-27 apply and again for the documentation reconciliation; PostgreSQL 17.6; ledger **94**, latest `20260927161343`, present exactly once) | Unchanged, via the no-op branch: the same `8ddd960b…`, attnum 29 and attrdef `59954` (same xmin and dependency rows); `papers` `17492` / `59955`; TOAST `59958`; all seven index OIDs and relfilenodes, `idx_papers_search_vector` `61100` valid, ready and live; the wrappers unchanged with zero dependents. No ALTER TABLE, rewrite, index rebuild, ANALYZE or row write; the ledger row is the only durable change |

- **Root cause, corrected.** Different migration SQL text was executed. Production's column came from the original April text of `20260420010000` (commit `c6434de`, direct `to_tsvector` calls). On 2026-05-18 (commit `e4c5931`) that file, `20260305020000` and `20260417020000` were rewritten to call wrappers so a fresh replay would pass, and the April versions were recorded in Production by `migration repair`, so their ledger rows store text that never ran there. PostgreSQL never "inlined" a wrapper into a stored expression; SQL-function inlining happens at plan time. The contrary wording in `20260719162013`, `20260810152125` and `20260927001229` (C51), and `20260305020000`'s claims that a `to_tsvector(text,text)` overload exists and that `jsonb_out` is STABLE, are wrong. **Applied files are not edited**; the new migration's header, C54 and the correction notes in this file (the `20260810152125` entry above, the C51 and C52 entries), [deployment.md](deployment.md) §6.12–6.14 and [schema-reconciliation.md](schema-reconciliation.md) record the correction. C26's equivalence finding stands; C54 supersedes only its retained dual representation.
- **Migration `20260927161343_canonicalize_papers_search_vector_expression`**, created with `supabase migration new`, explicitly transactional, run as `postgres` under transaction-local `search_path = pg_catalog, pg_temp`, `lock_timeout = 5s` and `row_security = off`:
  - **§0** context: owner role, BYPASSRLS, the three settings in effect (so it is one transaction), `track_counts`, and the per-transaction write baseline.
  - **§1** classification by digest, before any table lock. Direct `8ddd960b…` → the no-op branch, with no lock requested. Wrapper `dd69f099…` → the rewrite branch, which takes ACCESS EXCLUSIVE here so every check in §2 runs under it. Anything else is refused.
  - **§2** preconditions:
    - the lock posture of each branch;
    - `authenticated` exists and is not SUPERUSER or BYPASSRLS;
    - the four built-ins (`to_tsvector(regconfig,text)`, `setweight`, `tsvector_concat`, `jsonb_out`) resolve one signature per row, as IMMUTABLE non-definer `pg_catalog` functions `authenticated` can EXECUTE, and no `to_tsvector(text,text)` exists;
    - the three wrappers exactly reviewed (owner, language, volatility, parallel mode, security, strictness, result, arguments, path, body digest), with the ACL in one of the two reviewed forms, shared by all three;
    - the expression's digest, **complete** `pg_depend` set and called-function OIDs all matching ONE reviewed representation, the one §1 chose;
    - the column (stored generated nullable `tsvector`), and its dependents: exactly its default and the index;
    - `papers`: owner, RLS/FORCE, no rule, inheritance or partitioning; the sorted column-shape digest `ec0b8b91…` (identical in Production and on a replay); `authenticated` exactly INSERT/SELECT/UPDATE and no other grantee; the other defaults, six constraints, seven indexes, named triggers and policy digest;
    - the **semantic precondition**: every stored vector equals the canonical expression over its row, as `tsvector` and via `tsvectorsend`;
    - snapshots — logical state, physical identity, and (rewrite branch only) row data.
  - **§3** (rewrite branch only) one `SET EXPRESSION` and `ANALYZE public.papers (search_vector)`.
  - **§4** verification before COMMIT:
    - the canonical digest, dependency set and call set, with `authenticated` able to EXECUTE every callee and no `papers` default depending on a wrapper;
    - the same attnum and column shape, the same dependents, and the search index valid, ready, live and GIN;
    - identical logical state;
    - no-op branch: identical physical identity, and no lock stronger than ACCESS SHARE;
    - rewrite branch: identical rows, data and stored vectors, and fresh statistics;
    - every stored value reproduced by the canonical expression;
    - no row written.
- **Tests.**
  - New suite **`024_search_vector_expression_parity`**, **87** assertions: the single-representation shape; field weights and one exact `tsvector`; recomputation on INSERT and on each input's UPDATE; a 33-case corpus with direct = wrapper as `tsvector` and bytes, plus an identical over-limit failure; `search_papers` identical over 32 queries before and after an in-transaction rewrite to the wrapper form, with field-isolated ranks and flags; detection of noncanonical forms; GIN use.
  - `022` **91 → 95**: §13's wrapper-revocation test is replaced. It now pins the three built-in callees by OID, shows that revoking both wrappers affects neither INVOKER write nor a direct UPDATE (the recomputed vector is canonical), and proves the generated-column dependency with a probe column.
  - `023` **73 → 76**: the same for INSERT — the import and a direct INSERT work with the wrappers revoked, and a probe generated column's revoked function fails the import per row and a direct INSERT with `42501`.
  - `015`: the three wrapper allowlist labels corrected (still 106). `007` unchanged: it keeps pinning the wrappers.
  - **Inversion:** the old final replay (migration absent) fails 17 assertions (`024` 9, `022` 5, `023` 3). A deliberately altered direct expression fails 18 (`'simple'` title) and 17 (notes weighted C).
- **Migration controls, run locally** (PG 17.6), each on a copy of the real file, each leaving a whole-catalog and data fingerprint byte-identical:
  - wrapper state: positive control plus **39** refusals (32 before any change, 7 after the rewrite);
  - direct, Production-shaped state: positive control plus **20** refusals (13 preconditions, 7 no-op postconditions — an identical `SET EXPRESSION`, REINDEX, explicit ACCESS EXCLUSIVE, ANALYZE, a row write, a write to another table, a table comment);
  - lock contention through the real CLI and through psql: `55P03` after the 5 s `lock_timeout`, with no ledger row and no change. On the direct state the no-op branch completed in about 0.2 s beside ACCESS SHARE and ROW EXCLUSIVE holders.
  - Positive CLI runs:
    - wrapper → direct on 89 fixture rows: logical state, data and 40 `search_papers` results identical;
    - direct state: one line changed out of 116 physical and catalog lines — the ledger.
- **Production, read-only, at preparation.** The real file ran in `BEGIN TRANSACTION READ ONLY … ROLLBACK`: branch `noop`, every check passed, ACCESS SHARE only, no transaction ID assigned.
- **Full local lifecycle.** `npm run test:db:local` passed:
  - replay of all 94 migrations;
  - the sensitivity probe and the negative control;
  - **25 suites / 2,375 pgTAP assertions** (from 24 / 2,281);
  - every concurrency and cutover probe, and the residue check;
  - the hosted-Production ACL parity lane, which applied this migration's rewrite branch from Production's legacy ACL shape;
  - a clean teardown.
- **Generated types** unchanged (local regeneration byte-identical). No application, Edge Function, Auth, Storage or quota change.
- **Versions.** PostgreSQL 17.6 in Production and locally; Production stayed on 17.6 throughout the rollout. Supabase's 17.11 (available from 2026-09-28, started by the owner) hardens `tsvector` limits identically for both forms. No 17.11 image was available for an exact-version reproduction. C54 was applied on 17.6, so the planned re-run of the read-only dry run after an earlier upgrade never arose.
- **Out of scope:** retiring the wrappers (they remain, unreferenced by `search_vector`, and a separate decision — *superseded 2026-09-28: C55 retired them; see the next entry*); `DB-MIGRATION-SIGNATURE-PARSING-AUDIT-001`; `matched_*` attribution; C30.
- **Rollout — applied 2026-09-27, migration only** ([deployment.md](deployment.md) §6.15).
  - **Gates.** `supabase migration list --linked` showed exactly this one local-only migration, and the dry run listed exactly this file, with no seeds and no roles. Immediately before the apply, the exact merged file ran against Production read-only once more: `noop`, every check passed, ACCESS SHARE only, no transaction ID.
  - **Apply.** `supabase db push --linked --yes` (Supabase CLI 2.111.0, 19:51:53Z–19:52:27Z UTC) exited 0 and applied exactly this file, with no seeds and no roles. The ledger went **93 → 94**, latest `20260927161343`, present once. Its ten recorded statements each appear verbatim in the file.
  - **No-op proof.** A 165-value catalog snapshot before and after differed only in the six ledger fields. Identical before and after:
    - the heap and TOAST files;
    - every index OID, relfilenode and xmin;
    - the attrdef row and its dependency rows;
    - the wrappers;
    - every `papers` and `public`-wide logical digest.
  - **No ANALYZE.** Manual `analyze_count` stayed 0, and `pg_statistic` and the last autoanalyze were unchanged.
  - No Edge Function deploy, no canary and no application write. No rollback has been performed.

## 2026-09-28 — DB-IMMUTABLE-TSVECTOR-WRAPPER-RETIREMENT-001: retire the three obsolete `immutable_english_tsvector_*` wrappers (`20260927214838`) — **APPLIED to Production, 2026-09-28**

Decision **C55**. It implements the verdict of the read-only audit `DB-IMMUTABLE-TSVECTOR-WRAPPER-RETIREMENT-AUDIT-001`, **SAFE TO RETIRE ALL THREE**. PR #315 merged as `6d17f68c62d8531ef10ef831453da7f09208b0c2` (approved head `12ce5fdba034c3bf1dd3714601877e6149a4a032`). **Live in Production since the 2026-09-28 migration-only rollout** ([deployment.md](deployment.md) §6.16; the **Rollout** bullet below). **C55 removed three obsolete function/API objects and aligned the live Data API and type surface with the post-C55 replay; it did not rewrite tables, indexes or application data.** The only durable database changes were the migration-ledger entry and the removal of the three target function objects. No canary was run. It follows C54, which made the wrappers obsolete, and does not change C54. C51's hardening of the wrappers was correct while they were in the search boundary (C51, C55).

| | The three wrappers | `public` functions / PUBLIC-executable |
|---|---|---|
| **Production before** (read-only, 2026-09-28, at preparation and immediately before the apply; PostgreSQL 17.6; ledger **94**, latest `20260927161343`; C55 absent) | Present: OIDs `66407`/`66408`/`66409`, bodies `26edc211…`/`19261084…`/`30c015cd…`, `pg_catalog, pg_temp`, the explicit hosted ACL, 0 dependents, 0 routine-body references; `search_vector` F1 `8ddd960b…`; `idx_papers_search_vector` `61100`, valid, ready and live | 46 / 5 |
| **Clean replay before** (through `20260927161343`) | Present, the same contract, `proacl` NULL | 46 / 5 |
| **Clean replay after** (through `20260927214838`) | Absent; no function of those names in any schema | 43 / 2 (`set_updated_at()`, `update_updated_at_column()`) |
| **Production after** (read-only, immediately after the 2026-09-28 apply and again for the documentation reconciliation; PostgreSQL 17.6; ledger **95**, latest `20260927214838`, present exactly once) | Absent: no function of those names in any schema, and OIDs `66407`–`66409` gone. Unchanged: `search_vector` F1 `8ddd960b…` (attrdef `59954`), `papers` `17492` / `59955`, TOAST `59958`, all seven index OIDs and relfilenodes (`idx_papers_search_vector` `61100` / `61100`, valid, ready, live). No table or index rewrite and no row write | 43 / 2 (`set_updated_at()`, `update_updated_at_column()`) |

- **Why.** The wrappers are SECURITY INVOKER, table-independent and side-effect-free; this is not a vulnerability fix. Nothing depends on or calls them, and they were never a documented API. PUBLIC EXECUTE nevertheless exposed them to `anon` as the only three RPCs in its OpenAPI document (on a clean replay), and they were in the generated types.
- **Migration `20260927214838_retire_immutable_english_tsvector_wrappers`.** It was created with `supabase migration new`, is explicitly transactional, and runs as `postgres` under transaction-local `search_path = pg_catalog, pg_temp` and `lock_timeout = 5s`:
  - **§0** context: the owner role, both settings in effect (so it is one transaction), `track_counts`, and the per-transaction write baseline.
  - **§1** fail-closed preconditions:
    - each target's exact contract (signature resolved one per row; owner, language, kind, security mode, volatility, parallel mode, strictness, leakproofness, result, argument names, `proconfig`, body digest, cost, rows, support function and comment);
    - no same-named function in any schema;
    - one of the two reviewed ACL forms (NULL or the explicit hosted literal), shared by all three;
    - no `pg_depend` dependent;
    - no call node on a target OID in any stored expression tree (defaults, CHECKs, index expressions and predicates, rules, policies, trigger WHEN clauses, statistics, publication filters, SQL-standard bodies);
    - no function-OID catalog reference (triggers, event triggers, casts, operators, aggregates, types, ranges, languages, transforms, support functions, operator-class support);
    - no routine body or `pg_cron` job naming a target;
    - `search_vector` at C54's canonical F1, dependency set and call set;
    - `idx_papers_search_vector` GIN, valid, ready and live;
    - 46 `public` functions with exactly the reviewed five PUBLIC-executable;
    - a 16-category snapshot of everything that must not change.
  - **§2** `DROP FUNCTION … RESTRICT` on the three exact signatures, in a fixed order. There is no `CASCADE` and no `IF EXISTS`.
  - **§3** verification before COMMIT:
    - the targets are absent by signature, OID and name;
    - the snapshot is identical: every other `public` function row, every function database-wide by OID, relations (with ACLs), columns (with ACLs), defaults, constraints, indexes, policies, triggers, rules, types, default privileges, the `public` schema, event triggers, the search column and the search index;
    - 43 functions, with exactly the two trigger functions PUBLIC-executable;
    - the search column and index still canonical and usable;
    - no lock of any mode on any `public` relation;
    - no application row written.
- **Migration controls, run locally** (PG 17.6), each on the real file with its `COMMIT` replaced, each leaving a whole-catalog, dependency, ledger and `papers`-data fingerprint byte-identical:
  - **24 precondition refusals**, none reaching the first DROP. They cover a missing target, drift in body, owner, security mode, volatility, `proconfig` or strictness, mixed and uniform unreviewed ACLs, an overload and a same-named function in another schema, and a dependent view and CHECK. They also cover a view whose `pg_depend` edge was deleted (caught by the node-tree scan alone), PL/pgSQL and dynamic-SQL body references, the wrapper-form `search_vector`, a wrong-configuration built-in form, an invalid and a not-ready index, a 47th function, an extra PUBLIC-executable function, the wrong role, and running outside a transaction.
  - **9 postcondition refusals**: another public function, a function elsewhere, a relation ACL, default privileges, a policy, a column ACL, a lock on `papers`, an application row and a rewritten `search_vector`.
  - **Positive runs:**
    - the NULL ACL and the hosted explicit ACL both pass, and their final catalog fingerprints are identical;
    - a committed run on 25 fixture papers changed only the wrapper count. Heap, TOAST and index OIDs and relfilenodes, catalog xmins, `pg_statistic` and every row's ctid, xmin, content and vector are unchanged;
    - locks: ACCESS EXCLUSIVE on the three `pg_proc` objects, ACCESS SHARE on catalogs, and nothing on any relation in `public`.
  - **Real CLI and Data API.** Through `supabase migration up --local`, `anon`'s OpenAPI RPCs went 3 → 0, `service_role`'s 4 → 1 (`refund_ai_quota`), and each wrapper RPC went from 200 to 404 `PGRST202`, with the schema cache reloaded by the drop event trigger.
  - **Negative `RESTRICT` control.** With the wrapper-form `search_vector` re-induced in a rolled-back transaction, dropping `text` and `jsonb` fails with `2BP01`, naming `column search_vector of table public.papers`. `textarr` drops: on a replay it was in the stored expression only transiently, in `20260305020000` before `20260331010000` rebuilt the column, and Production's column never used it.
- **Production, read-only, at preparation.** The real file's §0 and §1 ran in `BEGIN TRANSACTION READ ONLY … ROLLBACK`, with no DDL sent. Every precondition passed. It resolved the targets to `{66407,66408,66409}`, held only ACCESS SHARE on catalogs and nothing on any `public` relation, and was never assigned a transaction ID. A per-surface dependency survey found zero dependents and references. The 33 golden corpus digests (below) are identical in Production.
- **Tests.**
  - `007` **71 → 30**: the wrapper rows, bodies, `proconfig`, posture, ACL and 24 equivalence assertions are removed. `attachment_cleanup_path_is_safe` and `set_updated_at()` keep every pin, and one new assertion requires that no function of the three names exists in any schema. That is the audit's 29 plus that one.
  - `015` still **106**: the three allowlist rows are removed, and ACL-H1 now lists eleven SECURITY INVOKER routines instead of fourteen.
  - `022` still **95** and `023` still **76**: the wrapper REVOKE/GRANT simulation is removed, and the same assertions now show the INVOKER writes, the import and direct writes succeeding with the wrappers gone.
  - `024` **87 → 90**. It adopts a golden oracle: each of the 33 corpus rows pins its lexeme count and `md5(tsvectorsend(…))`, identical on a clean replay and in Production.

    Its three new assertions are a golden-coverage guard, a no-row check after the over-limit case (now a real browser INSERT through the generated column, `54000`), and proof that `DROP FUNCTION … RESTRICT` refuses a function the column depends on and names it. The function-wrapped rewrite and detection use a transaction-local `public.zz_024_probe_tsvector(text)`, never a retired name, and an explicit absence assertion replaces the wrapper-dependency count. Negative controls: an altered expression fails every row with keyword content; one swapped golden value fails exactly that row.
  - **Inversion:** with the wrappers re-created after C55, `007` (2), `015` (ACL-H1, H2 and H3) and `024` (1) fail.
- **Generated types:** exactly the three RPC entries removed (−6 lines, no additions), from `supabase gen types typescript --local --schema public`. No handwritten code referenced them. No runtime source, Edge Function, extension or hook changed.
- **Security Advisor:** unchanged. It showed 6 `rls_enabled_no_policy` locally both before and after. Production, read-only, showed 31 findings (24 × 0029, 6 × `rls_enabled_no_policy`, 1 leaked-password), none naming a wrapper.
- **Full local lifecycle.** `npm run test:db:local` passed:
  - replay of all 95 migrations;
  - the sensitivity probe and the negative control;
  - **25 suites / 2,337 pgTAP assertions**, from 25 / 2,375. The audit's scratch run predicted 2,333; the extra 4 are `007`'s absence assertion and `024`'s three additions;
  - every concurrency and cutover probe, and the residue check;
  - the hosted-Production ACL parity lane: it re-verified the frozen 2026-09-04 seed against its reference, applied every later migration through C55 with `migration up` from Production's explicit ACL shape, and kept `015` green;
  - a clean teardown.
- **Application gates:** lint, `npm run typecheck` (app, node and extension), Vitest (173 files / 5,662 tests), the web and extension production builds, and the local E2E lane (257 Playwright tests) passed.
- **Historical migrations and fixtures are untouched.** No applied file was edited and no `migration repair` was run. The hosted-ACL parity seed and reference (`scripts/acl-parity/hosted-baseline-20260904120000.*`) stay frozen as the 2026-09-04 baseline.
- **Out of scope:**
  - `set_updated_at()` and `update_updated_at_column()`;
  - default function-EXECUTE hardening and `ALTER DEFAULT PRIVILEGES`;
  - `DB-MIGRATION-SIGNATURE-PARSING-AUDIT-001`;
  - database `TEMP`;
  - service-role least privilege.
- **Rollout — applied 2026-09-28, migration only** ([deployment.md](deployment.md) §6.16).
  - **Gates.** `supabase migration list --linked` showed exactly this one local-only migration, and the dry run listed exactly this file, with no seeds and no roles. Immediately before the apply, the merged file's §0–§1 ran against Production read-only once more: every precondition passed, the targets resolved to `{66407,66408,66409}`, nothing was held on any `public` relation, and no transaction ID was assigned.
  - **Apply.** `npx supabase db push --linked --yes` (Supabase CLI 2.111.0, between 06:22:05Z and 06:23:01Z UTC) exited 0 and applied exactly this file, with no seeds and no roles. The ledger went **94 → 95**, latest `20260927214838`, present once. Its ten recorded statements each appear verbatim in the file.
  - **Retirement and preservation proof.** A fingerprint before and after differed only in the ledger and the three targets: the signatures no longer resolve, the OIDs are gone, and `public` went **46 → 43** functions and **5 → 2** PUBLIC-executable. Identical before and after:
    - the migration's 16-category snapshot;
    - the xmins of every non-target function and every `public` catalog row;
    - `search_vector`'s F1, attrdef and dependency rows;
    - the heap and TOAST files, and every index OID, relfilenode and xmin;
    - `pg_statistic`, and every `public` table's write counters.
  - **Data API and types.** PostgREST refreshed its schema cache automatically; no manual `NOTIFY pgrst` was needed. A bounded anonymous call to the text wrapper's RPC answered 200 before and 404 `PGRST202` after, the intended response for a retired RPC. Linked type generation has no wrapper entry and is semantically identical to the committed types. The only differences are formatting: an `__InternalSupabase` PostgREST-version block and optional helper-generic parentheses.
  - **Security Advisor** unchanged after the apply: 24 × 0029, 6 × `rls_enabled_no_policy`, 1 leaked-password, none naming a wrapper, as expected for SECURITY INVOKER functions.
  - No Edge Function deploy, no canary and no application write. No rollback has been performed.

## 2026-09-28 — DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-001A: owner-only updated_at trigger functions and default-deny function EXECUTE (`20260928133918`) — **APPLIED to Production, 2026-09-28**

Decision **C56**. It implements the read-only audit `DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-AUDIT-001`, which classified both functions **SAFE TO REVOKE DIRECT CLIENT/PUBLIC EXECUTE** and the future default posture **HARDEN DEFAULTS**. **Applied 2026-09-28** after merging as `f5bb0c3d` (PR #317), in a migration-only rollout (`DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-001B`; [deployment.md](deployment.md) §6.17): ledger **95 → 96**. This is least-privilege/default-deny hardening, not a response to any exposure.

| | `set_updated_at()` / `update_updated_at_column()` ACL | `postgres` function defaults (global / `public`) | `public` PUBLIC-executable |
|---|---|---|---|
| **Production before** (read-only, 2026-09-28; ledger **95**) | explicit `{=X,postgres=X,anon=X,authenticated=X,service_role=X}` (OIDs `33584` / `53609`) | none / `{postgres,anon,authenticated,service_role=X}` | 2 |
| **Clean replay before** (through `20260927214838`) | `NULL` (owner + PUBLIC) | none / `{postgres=X}` | 2 |
| **Clean replay after** (through `20260928133918`) | `{postgres=X/postgres}` | `{postgres=X}` / `{postgres=X}` | 0 |
| **Production after — observed** (read-only, 2026-09-28; ledger **96**) | `{postgres=X/postgres}` (same OIDs) | `{postgres=X}` / `{postgres=X,service_role=X}` (`service_role` preserved) | 0 |

- **Why.**
  - Trigger firing does not check the caller's EXECUTE; only `CREATE TRIGGER` does. That was proven for all twelve triggers on PostgreSQL 17.6, and Production's five owner-only trigger functions already rely on it.
  - The grant conferred only a direct call that fails (`0A000`) and the ability to attach `set_updated_at()` to a client's own TEMP table. PostgREST excludes trigger functions (`404 PGRST202` in Production).
  - For future functions, a forgotten ACL is fail-open today. A migration revoking only PUBLIC and `anon` leaves `authenticated` executing the function in Production but not on a clean replay.
  - PUBLIC comes from the built-in *global* default, which a per-schema REVOKE cannot remove. That includes Supabase's documented per-schema idiom, which was verified to be a no-op for PUBLIC.
- **Migration `20260928133918_harden_default_function_execute`.** Created with `supabase migration new`. It is explicitly transactional and runs as `postgres` under transaction-local `search_path = pg_catalog, pg_temp` and `lock_timeout = 5s`.
  - **§0** context: the role, the settings, `track_counts`, the role in force (for the probe to return to), and the write baseline.
  - **§1** preconditions:
    - the two functions' exact contracts, body digests, `search_path`s and one reviewed ACL form;
    - the reviewed twelve triggers, and no other dependent;
    - no `public` overload;
    - 43 functions with exactly two PUBLIC-executable;
    - no global `postgres` default;
    - the `public` function entry is exactly the hosted or owner-only literal;
    - a 12-category snapshot.
  - **§2** the four privilege statements.
  - **§3** verification:
    - owner-only, directly and effectively;
    - no PUBLIC-executable function;
    - exactly `f={postgres=X/postgres}` global;
    - the `public` entry lost only `anon` and `authenticated`;
    - real-object default probes;
    - an in-transaction trigger-firing probe as `authenticated`, with direct-call denial;
    - the snapshot unchanged;
    - no `public` lock and no application row.
- **Controls on the real file, run locally.** **39 / 39**, each leaving a byte-identical fingerprint:
  - **19 precondition refusals**;
  - **15 postcondition refusals** (spliced statements after §2, among them `service_role`'s default narrowed and Supabase's per-schema idiom substituted for the global revoke);
  - **5 positive runs** from all four ACL × default starting combinations and from a login role that `SET ROLE`s to `postgres`. All five converge on the same state, and the other 41 function ACLs equal Production's digest.
- **Production, read-only, at preparation.** The real file's §0 and §1 ran in `BEGIN TRANSACTION READ ONLY … ROLLBACK`, with no DDL sent. Every precondition passed: the targets resolved to `{33584,53609}`, the hosted `public` entry was recognised, and no transaction ID was assigned.
- **Tests.**
  - `015` **106 → 119**: section K (no PUBLIC EXECUTE anywhere in `public`; both functions owner-only, directly and effectively; the global entry; the `public` entry named and as an allowlist; `service_role`'s accepted platform shapes; real-object probes in `public` and a fresh schema), and its SECURITY INVOKER PUBLIC-EXECUTE allowlist emptied.
  - `007` stays **30**: `set_updated_at()`'s ACL is pinned exactly owner-only.
  - New `025` (**33**): the twelve triggers fire for a no-EXECUTE role, the real `authenticated` and `service_role` writers, a disabled-trigger sensitivity control, an RLS negative control, direct-call denial, and a DEFAULT-expression contrast.
- **Hosted-ACL parity lane.** It applies C56 from Production's explicit function ACL and default shape and keeps `015` green. NC4 proves `service_role` unmoved. The new **NC7** proves a forgotten-ACL function reaches only `service_role`, by its preserved hosted default, and fails `015` on ACL-H1 alone.
- **Full local lifecycle.** `npm run test:db:local` passed: the replay of all 96 migrations, **26 suites / 2,383 pgTAP assertions** (from 25 / 2,337), every concurrency and cutover probe, the residue check and the complete hosted-ACL parity lane, NC7 included.
- **Application gates.** Lint (0 errors; the 18 pre-existing warnings, none in a touched file), `npm run typecheck` (app, node, extension), Vitest (173 files / 5,662 tests), the web and extension production builds, and the local E2E lane (257 Playwright tests) passed.
- **A consequence found in the harness.** The lifecycle's true-concurrency merge-cycle probe created `pg_temp.try_merge` as `postgres` and called it as `authenticated`, relying on inherited PUBLIC EXECUTE. Under C56 that is refused, exactly as intended. The probe now grants EXECUTE explicitly.
- **Historical migrations are untouched.** `20260910212202`'s imprecise header is corrected by a dated note in C38. The hosted-ACL parity seed and reference stay frozen as the 2026-09-04 baseline.
- **Out of scope:**
  - `service_role` least privilege, its default included;
  - database `TEMPORARY`;
  - the 24 retained `authenticated` SECURITY DEFINER contracts;
  - C30.
- **Rollout — applied 2026-09-28, migration only** ([deployment.md](deployment.md) §6.17).
  - **Merge and CI.** PR #317 merged as the two-parent commit `f5bb0c3d` (parents `2659c0e9` and the approved head `82620e6e`; identical tree).
    - Merged-`main` Validate and Extension passed.
    - DB Tests passed on attempt 2 of the same SHA. Attempt 1 failed inside `supabase start`, before any migration replay or test: the documented ephemeral-stack bring-up transient.
    - `E2E (local)`'s evidence is the pull-request run on the approved head (257 passed).
  - **Gates.**
    - A fresh read-only preflight matched the reviewed state exactly, including the other 41 ACLs' digest `54a18e87…`.
    - The merged file's §0–§1 ran against Production read-only and passed every precondition, resolving the targets to `{33584,53609}` with no transaction ID assigned.
    - `supabase migration list --linked` showed exactly this one local-only migration, and the dry run listed exactly this file, with no seeds and no roles.
  - **Apply.** `npx supabase db push --linked --yes` (Supabase CLI 2.111.0, between 16:16:26Z and 16:17:01Z UTC) exited 0 and applied exactly this file, with no seeds and no roles. The ledger went **95 → 96**, latest `20260928133918`, present once. Its 13 recorded statements each appear verbatim in the file.
  - **Outcome, verified read-only.** A snapshot before and after differed only in:
    - the ledger;
    - the two targets' ACLs, each now `{postgres=X/postgres}`, with no effective EXECUTE for any API role;
    - the PUBLIC-executable set (**2 → 0**);
    - `postgres`'s function defaults: global `f={postgres=X/postgres}` added, and `public` down to `{postgres=X/postgres,service_role=X/postgres}`.

    Identical before and after:
    - the targets' whole `pg_proc` rows apart from the ACL;
    - the twelve triggers;
    - the other 41 function ACLs and rows;
    - every other function ACL in the database;
    - every other default entry;
    - every schema.

    No probe object remains.
  - **Data API and types.** Anonymous `rpc/set_updated_at` and `rpc/update_updated_at_column` still answer 404 `PGRST202`. Linked type generation is semantically identical to the committed types.
  - **Security Advisor** unchanged: 24 × 0029, 6 × `rls_enabled_no_policy`, 1 leaked-password.
  - No Edge Function deploy (all six versions unchanged), no canary and no application write. No rollback has been performed.

## 2026-09-28 — CROSSREF-OPERATIONAL-IDENTITY-001A: PaperLume's Crossref operational identity in `fetch-paper-metadata` — **DEPLOYED to Production, 2026-09-28 (v23)**

Edge Function source only. There is no migration, frontend or `_shared` change. **Deployed 2026-09-28:** PR #319 merged as `58970383`, and `fetch-paper-metadata` went **v22 → v23** in a single-function rollout (`CROSSREF-OPERATIONAL-IDENTITY-001B`; [deployment.md](deployment.md) §7d).

- **Why.** Every Crossref request identified the client as `PaperIndex/1.0 (mailto:support@paperindex.app)`: the retired product name and an address never shown to reach anyone ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §9.3).
- **Crossref guidance.** Its first-party guidance ("Access and authentication", updated 2025-10-16) asks clients to give an email in the `mailto` parameter or the agent header, strongly recommends `mailto` on every request, and needs no registration or API key.
- **Change.** A new `fetch-paper-metadata/crossrefRequest.ts` defines the identity once:
  - `User-Agent: PaperLume/1.0 (mailto:mutrisport@gmail.com)`;
  - `mailto=mutrisport@gmail.com` on both request kinds, the DOI lookup `/works/{DOI}` and the title search `/works?query.title=…&rows=1`.

  `index.ts` builds both requests from it. The contact is PaperLume's already-published address and is **temporary**; `support@paperlume.app` is not used while it is inactive.
- **Unchanged.**
  - the DOI's single encoding as one path segment;
  - the title's `encodeURIComponent` encoding and `rows=1`;
  - the transport and its retry budget;
  - the bounded logging: no URL, DOI, title or contact is logged.
- **Tests.**
  - New `crossrefRequest.test.ts` (17): the canonical identity, both URL shapes, hostile DOIs and titles, and every retried attempt through the shipped transport carrying the identity. It also checks that a URL-bearing failure logs none of the DOI, the title or the contact, and that no shipped Edge code carries `PaperIndex`.
  - `upstreamFetchPrivacy.test.ts`: its Crossref fixture is now the real URL, contact included. The old identity pin is replaced by a wiring guard.
  - `metadataDoiLinks.test.ts`: the DOI-segment check is now behavioural.
  - **11 negative controls** each made the suite fail.
- **Validation.** Lint (0 errors), `npm run typecheck`, Vitest (174 files / 5,679 tests), both production builds, and a scripted strict typecheck of the function's full closure (0 diagnostics, before and after) passed.
- **Merge and CI.** PR #319 (approved head `ab3e06dc`) merged as the two-parent commit `589703838ae5cbc10e16098ddc757fe2f6750d05` (parents `3f0ccaae` and `ab3e06dc`, identical tree). Merged-`main` Validate `36465888100`, DB Tests `36465888137` and Extension `36465888026` passed on the first attempt.
- **Rollout — deployed 2026-09-28, one function only.**
  - **Before.**
    - `fetch-paper-metadata` was v22, `ezbr_sha256` `c334e87d80b1f9c0081c06baf1f5481326912e2f579c2764994e94b42ccc9c20`, updated 2026-09-18T20:19:26Z.
    - Its source was captured through `supabase functions download --use-api` as the rollback artifact: 11 files, byte-identical to `a3c7d910`, which re-established byte fidelity for that mechanism.
  - **Provenance.** Deployed from a clean worktree at `58970383`. The recursively determined 12-file closure was byte-identical to that commit.
  - **Deploy.** `supabase functions deploy fetch-paper-metadata --project-ref <project-ref>` (Supabase CLI 2.111.0, Docker bundling) ran between 18:39:02Z and 18:39:26Z and exited 0.
  - **After.**
    - `fetch-paper-metadata` is **v23**, `ezbr_sha256` `1e74d51d50b31260670d90fea7df710ec93875e42f03b1af26d6e8c9599d3296`, updated 2026-09-28T18:39:13.518Z. Its id and `verify_jwt = false` are unchanged.
    - Its `--use-api` read-back is 12/12 files byte-identical to `58970383`, and the deployed `crossrefRequest.ts` yields the new `User-Agent` and `mailto` on both request kinds.
    - No deployed code contains the retired identity.
  - **Isolation.**
    - `analyze-paper` v33, `suggest-paper-organization` v16, `get-gemini-provider-quota` v9, `delete-account` v6 and `search-pubmed` v6 are unchanged in version, update time and `ezbr_sha256`.
    - All 7 manually managed secrets are unchanged. The 7 platform `SUPABASE_*` rows kept their digests and were only restamped to the deploy instant, as on every deploy.
    - A read-only database fingerprint is identical before and after (ledger 96).
    - No migration was run, and no Auth, Storage or Vercel setting changed.
  - **Acceptance.** An unauthenticated boot probe got the function's own 401. The authenticated Crossref-fallback call was **skipped**, because no safe existing acceptance credential was available in the session and none was created. The deployed-source read-back is the identity proof.
  - No rollback has been performed.

## 2026-09-29 — SERVICE-ROLE-LEAST-PRIVILEGE-HARDENING-001: `service_role` keeps only the telemetry INSERT and the refund EXECUTE (`20260929084252`) — **DEPLOYED / LIVE IN PRODUCTION, 2026-09-29**

Decision **C57**. It implements the read-only audit `SERVICE-ROLE-LEAST-PRIVILEGE-AUDIT-001` (verdict **HARDENING_RECOMMENDED**). **Applied 2026-09-29** after merging as `3a3e0957` (PR #322, approved head `f5c81c12`), in a migration-only rollout (`SERVICE-ROLE-LEAST-PRIVILEGE-HARDENING-001B`; [deployment.md](deployment.md) §6.18): ledger **96 → 97**, from starting shape **H**. This removes historical, unused authority; it is not an incident response.

| | 20 tables | `papers_insert_order_seq` | `postgres`/`public` defaults (TABLES / SEQUENCES / FUNCTIONS) | `ai_provider_usage_events` | `refund_ai_quota(uuid)` |
|---|---|---|---|---|---|
| **Production before rollout** (read-only, 2026-09-29; ledger **96**; shape H) | `arwdDxtm` | `rwU` | `arwdDxtm` / `rwU` / `X` | INSERT | EXECUTE |
| **Clean replay before** (through `20260928133918`; shape R) | `arwdDxtm` | `wU` | `Dxtm` / `w` / none | INSERT | EXECUTE |
| **After, every starting shape** (local proof: R, H and P) | nothing | nothing | nothing / nothing / nothing | INSERT | EXECUTE |
| **Production now — observed** (read-only, 2026-09-29; ledger **97**) | nothing | nothing | nothing / nothing / nothing | INSERT | EXECUTE |

- **What stays, and why.**
  - Telemetry INSERT is used by `analyze-paper` and `suggest-paper-organization` (C42).
  - Refund EXECUTE is used by the same two functions (C47).
  - `public` USAGE is the platform's.
  - `delete-account` needs no `public` grant: Storage runs on the platform `storage` schema, Auth Admin deletes as `supabase_auth_admin`, and the cascade runs as each table's owner with SECURITY DEFINER AFTER triggers.
  - Owner/manager administration is SQL as `postgres` (§13.3).
  - The future billing writer (C27) will get its own explicit grant.
- **Migration `20260929084252_harden_service_role_least_privilege`.** Created with `supabase migration new`. It is explicitly transactional and runs as `postgres` under transaction-local `search_path = pg_catalog, pg_temp` and `lock_timeout = 5s`.
  - **§0** context: the role, the settings, `track_counts`, the role in force and the write baseline.
  - **§1** preconditions:
    - the exact 30-relation inventory and owner;
    - the whole anon/authenticated/PUBLIC/`service_role` matrix, with no other grantee;
    - grantor `postgres` and no grant option;
    - the single column grant;
    - 43 functions, with `service_role` executing exactly the pinned refund;
    - no PUBLIC- or anon-executable function;
    - the starting shape H, R or P, judged whole;
    - C56's global entry;
    - no role membership, and USAGE without CREATE;
    - an 18-category snapshot.
  - **§2** the five privilege statements.
  - **§3** verification:
    - stored and effective target;
    - no column reach;
    - exactly the refund;
    - owner-only `public` default entries;
    - new-object probes refused as `service_role`;
    - the snapshot unchanged;
    - no `public` lock and no row written.
- **Tests.**
  - New `026` (42).
  - `015` stays 119, now pinning the target.
  - `025` stays 33, with `service_role`'s UPDATEs now refused.
  - Framework-free case 18: `service_role` holds nothing on `internal_user_access`.
  - `003`, `011`, `012`, `017`, `020`–`023` re-reviewed and unchanged: they already pin the refund and telemetry posture, or only assert what `service_role` lacks.
- **Lanes.**
  - The hosted-parity lane's NC4 now proves that the full chain, from the 2026-09-04 hosted history, leaves `service_role` nothing. NC7 proves a forgotten-ACL function reaches nobody.
  - A new starting-shape lane resets to `20260928133918` three times (R, H against a new frozen reference, and P as H plus Supabase's two statements verbatim). In each it proves `026` fails before and `026`/`015` pass after, runs six refusal controls on R, and requires one canonical privilege state across the three.
- **Fixtures.** The E2E seed, entitled-model and account-deletion fixtures write and verify rows as the local database owner, through the lifecycle's existing `docker exec … psql` path with an identity check. The local secret key is kept for Auth administration and Storage only.
- **Historical migrations are untouched.**
- **Rollout — complete, 2026-09-29** ([deployment.md](deployment.md) §6.18).
  - **Merge and CI.** PR #322 merged as the two-parent `3a3e0957` (parents `4e8bc485` and `f5c81c12`; tree identical to the approved head's). Merged-`main` Validate, Extension and DB Tests passed on attempt 1.
  - **Preflight.** The merged file's §0–§1 ran read-only against Production, and every precondition passed with starting shape **H**. The migration list showed exactly one local-only migration, and the dry run listed exactly this file.
  - **Apply.** `npx supabase db push --linked --yes` (CLI 2.111.0), 12:25:46Z–12:26:07Z UTC, exit 0, applied exactly `20260929084252_harden_service_role_least_privilege.sql`, with no seeds and no roles. Ledger **96 → 97**, latest `20260929084252`, present once.
  - **Durable outcome** (verified read-only after the apply and again the same day):
    - `service_role` holds exactly `INSERT` on `ai_provider_usage_events` and `EXECUTE` on `refund_ai_quota(uuid)`, plus the platform's `USAGE` without `CREATE` on `public`;
    - nothing on the other 28 tables or on `papers_insert_order_seq`, and no column grant;
    - the refund's owner, SECURITY DEFINER mode, `search_path`, body `4224750d…` and ACL are unchanged;
    - `postgres`'s `public` defaults are owner-only: `S={postgres=rwU/postgres} f={postgres=X/postgres} r={postgres=arwdDxtm/postgres}`;
    - the global C56 entry is unchanged;
    - no `zz_c57_probe_*` object remains.
  - **Nothing else moved.** The migration's own whole-state snapshot was byte-identical before and after. That covers the client-role matrix, platform schemas, definitions, function rows, roles and memberships. Every row count was identical, and the migration's own §3i check proved, before COMMIT, that it wrote no row in `public`, `auth` or `storage`, so there was no application row mutation.
  - **No runtime change.** No Edge Function was deployed (all six keep their versions and `ezbr_sha256`), and no secret, Auth or Storage setting changed. The Security Advisor's 31 findings are unchanged. Vercel's automatic Production deployment for the merge commit needed no manual action.
  - **Rollback.** None performed; any correction would be a new forward migration.

## 2026-09-30 — SEARCH-MATCH-ATTRIBUTION-CROSS-FIELD-001: `search_papers` flags every field that contributed a query term (`20260930161651`) — **APPLIED / PRODUCTION-VERIFIED — 2026-09-30**

Decision **C58**, **contributing-field attribution**. It implements the owner-approved Option B of the read-only audit `SEARCH-MATCH-ATTRIBUTION-CROSS-FIELD-AUDIT-001` (2026-09-30, classification **UX_ATTRIBUTION_DEFECT**). **Applied 2026-09-30** after merging as `8a2a880c` (PR #325, approved head `1b496fed`), in a migration-only rollout ([deployment.md](deployment.md) §6.19).

- **The defect.** FTS returned a paper when its combined `search_vector` held every query term, which may be spread over several fields. But each `matched_*` flag tested one field against the whole AND-query. `metformin smith` against keyword "metformin" + author "Smith" returned the paper, correctly, with all six flags false, and `PaperList` rendered no "Matched in:" line. The short and phrase paths could not do this, and the result set was always right.
- **Migration `20260930161651_fix_search_match_cross_field_attribution`.** Created with `supabase migration new`. It is explicitly transactional and runs as `postgres` under transaction-local `search_path = pg_catalog, pg_temp` and `lock_timeout = 5s`.
  - **§0** context: role, settings, `track_counts` and the write baseline.
  - **§1** preconditions:
    - `search_papers` exactly as reviewed: one overload, owner, `plpgsql`, INVOKER, VOLATILE, PARALLEL UNSAFE, cost/rows, result, arguments/defaults, `search_path=public`, no comment, no dependents, ACL and effective EXECUTE, and body `d4a5f3af…`;
    - `search_vector` at C54's `8ddd960b…`, with `idx_papers_search_vector` a valid GIN index on it;
    - `papers` RLS/FORCE and the policy digest `07603cbe…`;
    - snapshots for §3.
  - **§2** one `CREATE OR REPLACE`. The same tokens are also `|`-joined into `v_ts_any`, once per call, and the six flags test it. Every attribute is restated. The two stale comments (SECURITY DEFINER, "at least one … will be true") are corrected.
  - **§3** verification:
    - same OID and whole `pg_proc` row except `prosrc`;
    - new body `1a72d57a…`;
    - the guard, sanitizer, `&`-join, empty return, membership query, rank and `WHERE`/`ORDER`/`LIMIT` occur verbatim once in both bodies;
    - all six flags on `v_ts_any`;
    - no other function, `papers` definition or index, policy or row moved.
  - Fifteen local refusal probes each stopped the file with a named message: nine precondition drifts, the no-transaction case and five postcondition drifts. The positive control passed, and the catalog was byte-identical afterwards.
- **Membership and ranking are unchanged**, and so are `search_papers_short`, the RPC shape and the generated types. No frontend runtime change: `PaperList` already renders every true flag. The `MatchFlags` doc comment was corrected.
- **Known limitation, characterized, not changed.** A punctuation-joined token (`a,b`) parses to a phrase that can match across the seam between two fields. That row is still returned, and can have no flag.
- **Tests.**
  - New `027` (105) compares against the previous body, created verbatim in `pg_temp`:
    - posture and body structure;
    - cases A–G;
    - query semantics;
    - a deterministic 240-paper × 110-query property check: rows, ranks, monotonic flags, single-term equality, every row flagged, and LIMIT/OFFSET;
    - the limitation;
    - security, including RLS live inside the new body.
  - Run against the previous body, `027` fails 24 assertions and passes the rest.
  - `015` and `020` re-pin `search_papers`' body digest only.
  - `024`, `000`, `003` and the ACL-parity references were re-reviewed and are unchanged.
- **E2E.** `e2e/search-attribution.spec.ts` gains one cross-field case whose query needs terms from two fields of the seeded paper and expects exactly those two badges.
- **Historical migrations are untouched.**
- **Rollout — complete, 2026-09-30** ([deployment.md](deployment.md) §6.19 holds the full record).
  - **Merge and CI.** PR #325 merged as the two-parent `8a2a880c68e5263c57a3e4a7c541a8d68f1c88ac` (parents `0ae11d0e` and `1b496fed`; tree identical to the approved head's). Merged-`main` Validate, DB Tests and Extension passed on attempt 1.
  - **Preflight.** Read-only against Production: ledger 97, latest `20260929084252`, this migration absent, and `search_papers` at body `d4a5f3af…` with the reviewed posture. The merged file's §0–§1 passed read-only. The migration list showed exactly one local-only migration, and the dry run listed exactly this file.
  - **Apply.** One linked `npx supabase db push --linked --yes` (CLI 2.111.0), first attempt, exit 0. It applied exactly `20260930161651_fix_search_match_cross_field_attribution.sql`, with no seeds and no roles. Ledger **97 → 98**, latest `20260930161651`, present once, and no other migration was applied.
  - **Durable outcome** (verified read-only after the apply):
    - `search_papers` body `d4a5f3af…` → `1a72d57a…`;
    - its OID, signature, owner, SECURITY INVOKER mode, volatility, parallel mode, `search_path` and authenticated-only ACL are unchanged;
    - `search_vector`, `idx_papers_search_vector`, `papers` RLS and policies, and every other function are unchanged;
    - no application row was written.
  - **Evidence boundary.** No Production search was run and no real user content was read or used as a fixture. Behaviour rests on the deployed body, suite `027` and the local E2E case. No Edge Function, secret, Auth, Storage or manual Vercel action was involved; Vercel's automatic Production deployment of the merge commit (`dpl_3etF1C2pEFnveK4hhPLq6931GaLj`, READY) needed no manual action and was not what activated C58; the migration was.
  - **Rollback.** None performed; any correction would be a new forward migration.

## 2026-09-30 — AI-MODEL-CATALOG-REFRESH-001A: stage Claude Sonnet 5.5, Claude Opus 5.5 and GPT-6.1 Sol (`20260930203613`) — **PREPARED in the repository; NOT applied**

Decision **C59**, Phase A of four. Production is unchanged: ledger 98, six catalog rows. The rollout runbook is [deployment.md](deployment.md) §16.

- **Migration `20260930203613_stage_ai_model_catalog_refresh`.** Created with `supabase migration new`. One `DO` statement holds the preconditions, the INSERT and the in-statement proof, so it stays atomic under both `db push` and `db reset`.
  - **Preconditions:** the six current rows exactly as `20260919075655` left them, field by field; no row for any replacement, by id or by provider model; and `reasoning_selectable` still defaulting to false.
  - **The write:** a plain INSERT, no `ON CONFLICT`, of three rows. Each is `enabled`, not `selectable` and not `reasoning_selectable`, with sort 70/80/90, levels `low … max`, and Automatic `low` / `medium`.
  - **In-statement proof:** exactly three rows inserted; only they carry the statement's timestamp; whole-table digests of `user_ai_preferences`, `user_entitlements`, `usage_counters`, `usage_credits` and `ai_provider_usage_events` are unchanged.
  - **Verify block:** nine rows; every row exact; the offered list and the manual-reasoning list are both exactly the six current models; no staged row lists `off`, `none` or `minimal`; the catalog is still read-only to clients and credential-free.
- **Local evidence.**
  - Replay against a populated pre-staging database (a Sonnet 5 / `xhigh` preference, a Terra / `none` preference, entitlements, a counter, a credit and a telemetry row) left every fingerprint identical.
  - Five refusal probes each stopped the file with its named message: a drifted Sonnet 5 row, a pre-existing Sol row, and injected writes to a preference, to a current catalog row and to telemetry.
- **Edge source.** `_shared/aiPriceBook.ts` gains three `…@2026-09-30` records. The Terra-specific 272K constant becomes the provider-generic `OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS`, same value. No adapter, request builder, registry, ceiling or credential changed. Not deployed.
- **Tests.**
  - New pgTAP `028`; `011`, `012`, `016`, `018` and `019` re-scoped to the nine-row catalog without weakening what they pinned.
  - New Vitest `aiModelCatalogRefreshStaging.test.ts`, an end-to-end resolver → policy → adapter → telemetry chain.
  - Extended price-book, cost-estimate, adapter, reasoning-policy and Settings-hook suites.
- **Historical migrations are untouched.**

## 2026-10-01 — AI-MODEL-CATALOG-REFRESH-001: Phase B APPLIED, Phase C PASSED, and the Phase-D cutover (`20261001092335`) — **APPLIED / PRODUCTION-VERIFIED**

Decision **C59**. This entry **supersedes the 2026-09-30 entry above**, which recorded Phase A as prepared and not applied. Phase A's migration is now live; the entry above is left as written, as the record of what was reviewed at that point. The rollout runbook is [deployment.md](deployment.md) §16.

**Phase B — APPLIED to Production, 2026-10-01.**

- Merge `1e281b9b`; merged-`main` Validate, DB Tests and Extension CI all passed.
- One bare `supabase db push --linked --yes` applied `20260930203613`. Ledger **98 → 99**.
- The catalog went to **nine** rows; the original six are byte-unchanged; the offered list and the manual-reasoning list both stayed exactly the six.
- Both generation functions were deployed from the merge commit so the new price records shipped: `analyze-paper` v33 → **v34** (`23edb1e633b7c59bdc1c930594ae099bba7ce4c0024e59a0bbbb7770b503cdc8`), `suggest-paper-organization` v16 → **v17** (`c1230563980fb9d76553945d4a0f3bd0b0929b9e7f607d4a185d81e6ba2e7ee6`). Both bundles read back byte-identical to the commit.
- Preferences, entitlements, usage counters, usage credits and telemetry were all unwritten.

**Phase C — PASSED, 2026-10-01 (9 / 9).**

- Nine provider calls on the dedicated acceptance account, one attempt each, no retries, no failures, no refunds. Total list-price estimate **$0.105908**; telemetry 68 → 77.
- Per model — Claude Sonnet 5.5, Claude Opus 5.5, GPT-6.1 Sol — Analyze at **Automatic → `low`**, Suggest at **Automatic → `medium`**, Analyze at **manual → `max`**.
- Every event: `model_selection_source = user_preference`, `provider_attempts = 1`, `provider_outcome = completed`, `operation_outcome = succeeded`, `usage_status = reported`, `cost_status = estimated`, and its own model's exact `…@2026-09-30` price record. **No Google fallback; nothing `unpriced`.**
- The unchanged 4,096 Analyze ceiling was not reached at manual `max` (2,583 / 1,214 / 1,126 output tokens). Suggest persisted no library data. The bounded Edge-log scan found no email, UUID, JWT, key prefix, title or abstract in either function's console or invocation logs.
- Quota: a temporary `ai_lifetime_quota` **15 → 20** on that account only, restored to **15** afterwards with the consumed usage deliberately kept. The account ends at **quota 15 / used 20 / remaining 0** — operational context, not a product invariant.

**Phase D — migration `20261001092335_cutover_ai_model_catalog_refresh`, APPLIED / PRODUCTION-VERIFIED 2026-10-01.**

- **Rollout.** PR #328 merged as **`63a590a798326a55fa8a333599d1384ad469e415`** — a normal two-parent merge of the approved head `5156ec27`, merge tree identical to that head's. Merged-`main` Validate `36893886837`, DB Tests `36893886822` and Extension `36893886894` all succeeded on attempt 1 (`E2E (local)` has no `push` trigger by design and had already passed on the head). Exactly one pending migration was proven by `migration list --linked` and by `db push --linked --dry-run`; one `supabase db push --linked --yes` then applied it in one attempt, with no seeds and no roles. **Ledger 99 → 100**, latest `20261001092335`.
- **Result.** Exactly **seven** catalog rows, all `enabled` / `selectable` / `reasoning_selectable`, at sorts 10–70: Gemini 3.5/3.6/3.7/3.8 Flash, Claude Sonnet 5.5, Claude Opus 5.5, GPT-6.1 Sol. The `anthropic/claude-sonnet-5` and `openai/gpt-5.6-terra` rows were **deleted** — absent by id and by wire pair, not hidden. The one saved preference migrated as designed: `anthropic/claude-sonnet-5` / `xhigh` → `anthropic/claude-sonnet-5-5` / `xhigh`, row count unchanged, zero preferences left on either retired id. *(That one-row population was the state at rollout, not a property of the migration, which is set-based and unconditional on count.)*
- **Unrelated state provably unchanged** by digest and count: `user_entitlements`, `usage_counters`, `usage_credits`, all 77 `ai_provider_usage_events` rows, the Phase-C 9-event evidence, the retired models' historical telemetry, the Google catalog rows and the previous 99 ledger versions. **No Edge deployment and no provider call** — `analyze-paper` v34 and `suggest-paper-organization` v17 unchanged at their exact bundle hashes. The merge's automatic Vercel Production deployment (`dpl_2GYkNn3HyyfKHFmCgYbjcJaMqAqs`, Ready) was incidental and did not perform the cutover.
- Detailed executed evidence, including the preflight and post-state checks, is [deployment.md](deployment.md) §16.3; it is not duplicated here.

**What the migration does, as designed and applied.**

- Created with `supabase migration new`. One `DO` statement holds the locks, the preconditions, all three mutations and the postconditions, so it stays atomic under both `db push` and `db reset`. The **file** is not literally one statement — a trailing `COMMENT ON COLUMN` follows the block — but that statement is metadata only and needs no part of that atomicity.
  - **Locks first:** `public.user_ai_preferences` then `public.ai_model_catalog`, both `IN EXCLUSIVE MODE`. The four preference writers do not lock alike: `set_current_user_ai_model` reads the catalog with a plain SELECT and *then* takes `SELECT … FOR UPDATE` on the caller's row before writing it (UPDATE, or `INSERT … ON CONFLICT DO NOTHING`); `set_current_user_ai_reasoning` takes that `FOR UPDATE` first and reads the catalog after it; both clear paths take no `FOR UPDATE` and conflict through ROW EXCLUSIVE alone. EXCLUSIVE is the weakest standard mode conflicting with both ROW SHARE and ROW EXCLUSIVE, so it blocks all four from committing — SHARE and SHARE ROW EXCLUSIVE would block the writes but not the `FOR UPDATE`. On the catalog it is a migration/admin mutation boundary (`authenticated` has SELECT only), and it still lets ACCESS SHARE readers through. Preferences first, because every conflicting lock the four take is preferences-first, catalog-second, so the two cannot deadlock.
  - **What the locks do not promise:** not being blocked is not snapshot consistency. `resolveEffectiveAiModel` reads the access RPC, the preference row and the catalog row as three separate statements, so under READ COMMITTED one request can read an old preference just before the COMMIT and the new catalog just after it. The resolver already classifies the missing id as `model_missing` and falls back to the system default on Automatic — one request on the default model instead of the pinned one, with the saved row already rewritten to the successor. Eliminating it would mean a single-snapshot resolver, which is an architecture change and out of scope.
  - **Preconditions:** exactly nine rows; the four Google rows field by field; both retiring rows field by field and still fully live; the three replacements field by field and still staged closed; and the offered list still exactly the six.
  - **Refusal before any write:** a preference on a retiring row carrying a level that row never listed aborts the file with a named message rather than getting an invented mapping. The table's CHECK permits the whole canonical vocabulary, so such a row is storable and this check is not theoretical.
  - **The preference migration:** set-based and unconditional on count, so it is correct for zero, one or many rows, and no observed population is encoded. `anthropic/claude-sonnet-5` → `anthropic/claude-sonnet-5-5` and `openai/gpt-5.6-terra` → `openai/gpt-6.1-sol`; `low`/`medium`/`high`/`xhigh`/`max` preserved; `off` and `none` → `NULL` (Automatic), because those are exactly the two values the successors reject.
  - **Then, and only then, the deletion:** exactly two rows, gated on zero remaining references. The FK's `NO ACTION` is the fail-closed backstop, not a substitute for the gate.
  - **Activation:** `selectable` and `reasoning_selectable` true, sort 50 / 60 / 70 — provider, provider model, display name and all reasoning metadata deliberately absent from the SET list.
  - **Postconditions:** exactly seven rows; both retired ids gone by id and by wire model; the seven as whole rows in final order; all three flags true on all seven; no row offering `off` or `none`; Google rows byte-identical; entitlements, counters, credits and telemetry unwritten; retired-model telemetry count unmoved; the catalog still credential-free and client-unwritable.
- **The FK's design comment is corrected** in the same file: it said to retire a model with `enabled = false` "rather than deleting a row users have chosen". The property it protected still holds, by a stronger route — `NO ACTION` means a deletion can never orphan a saved choice, so a retirement *must* migrate preferences first and the DELETE fails closed if it did not. That is the rule now stated.
- **No runtime change.** The resolver, the reasoning policy, both setters and the Settings control are all data-driven from the catalog, so **no Edge deployment was required, and none was performed**. The adapters keep their `off` / `none` compatibility paths as a harmless unreachable superset — after the cutover no catalog row offers either value. All five paid price records are kept, including the two retired models', because historical telemetry still names them and telemetry has no FK to the catalog.
- **Local evidence.**
  - A populated migration replay (`runCatalogCutoverLane` in `scripts/e2e-local.mjs`) seeds a saved preference at **every** level each retiring row offered — 7 Claude, 7 Terra — plus two unrelated Gemini preferences and one account with none, applies the real file through the real CLI, and checks all 16 mappings exactly. The Gemini rows come out byte-identical, `updated_at` included; the account with no preference still has none.
  - **Seven refusal controls**, each on a fresh staged baseline: drift on each of the three staged rows, a missing old Sonnet row, an old Terra row already closed, an unmappable saved level, and an unexpected tenth catalog row. Each must fail with its own named precondition, stay out of the ledger, and leave catalog and preferences untouched.
  - New pgTAP `029`; `011`, `012`, `016`, `018`, `019` and `028` reconciled to the seven-row state without weakening what they pinned. `018`'s two subjects are retired, so it now owns their absence; `028`'s staging-gate assertions moved to `029` rather than becoming a second copy of them.
- **Historical migrations are untouched.**

## 2026-10-03 — CONSENSUS-SEARCH-MVP-001A: owner-only Consensus discovery + `search-consensus` Edge Function — **PREPARED in the repository; NOT deployed**

> **Superseded on 2026-10-09 by the entry below.** `search-consensus` was deployed and `CONSENSUS_API_KEY` installed on 2026-10-03, after this entry was written, and PR #336 merged on 2026-10-09. This entry is kept as written: it records the state reviewed at PR time.

Decision **C60**. Production is unchanged: `search-consensus` is not deployed, `CONSENSUS_API_KEY` is not installed, `fetch-paper-metadata` stays v25, no migration. The rollout runbook — secret, then Edge deploy, then verification, then merge — is [deployment.md](deployment.md) §7e.

- **Edge source (new).**
  - `search-consensus/index.ts` (Deno shell) and `handler.ts`: CORS before auth, POST only, `getUser()`, then `get_current_user_access()` as the caller with role exactly `owner`.
  - Only after that: the closed `{ query }` contract (1–500 characters), the `CONSENSUS_API_KEY` read, and one never-retried `GET /v1/search?page_size=20` with a 15 s timeout and `redirect: "error"`.
  - Bounded error mapping, and one log line with no query text.
  - `_shared/consensusSearch.ts` holds the contract, the DOI and link boundaries and the parser. `config.toml` sets `[functions.search-consensus] verify_jwt = false`.
  - No pre-existing Edge file changed.
- **Frontend.** The first Add Papers mode is renamed **PubMed Search → Search**. The owner-only **PubMed | Consensus** source selector defaults to PubMed and resets to it on close. The Dashboard gates it on `useCurrentUserAccess`, failing closed.
  - New `searchConsensusEdge.ts`: one refresh-and-retry, on a PaperLume Edge 401 only.
  - New `useConsensusSearch` and `ConsensusSearchPanel`.
  - Only validated DOI strings reach `onBulkImport`.
- **Endpoint contract.** `/v1/search`, which Consensus documents as the supported endpoint. `/v1/quick_search` is deprecated (removal 2027-02-07), and the official README calls `/v1/search` the same contract. V1 is query-only. No Consensus request was made by this task.
- **Tests.**
  - New Vitest: the parser/contract suite, the handler suite, the client and hook suites, an Edge↔browser boundary parity suite, a cross-boundary "one Search = at most one Consensus call" suite and the UI suite.
  - New Playwright `e2e/consensus-search.spec.ts`, added to the local lane.
  - The renamed tab is updated in the PubMed unit and E2E suites.
- **Review-driven fixes (second commit, same PR).**
  - **Import attribution.** `bulkImportPapers` now reports every fetched record under the identifier that was requested (`src/lib/metadataAttribution.ts`). It matches by label, then DOI equivalence, then PMID; it never uses position, and no change is made to what is imported. `fetch-paper-metadata` labels a record found on PubMed's path with its PMID, so before this a PubMed-resolved DOI was:
    - summarised under that PMID;
    - left selected after a Consensus import;
    - reported `failed` in `BulkImportOutcome.items` although it was inserted.

    The last is the status `/extension-import` acts on. That defect predates this PR and is live in Production for any DOI handoff PubMed indexes; this client-side change fixes it without an Edge deploy. A title import resolved on PubMed still reports its PMID, as before.
  - **`useConsensusSearch`.** A synchronous in-flight guard stops two same-tick submissions from starting two Consensus requests. A successful same-query re-run keeps only the selected DOIs its page still shows.
  - **Focus restoration.** It now treats focus parked on the dialog shell or the Search tab panel as lost, which is where Radix leaves it.

## 2026-10-09 — CONSENSUS-SEARCH-MVP-001A: `search-consensus` deployed and the owner-only Consensus source live — **DEPLOYED / LIVE IN PRODUCTION; owner acceptance PASSED**

Decision **C60**. This entry **supersedes the 2026-10-03 entry above**, which recorded the feature as prepared and not deployed; that entry is left as written, as the record of what was reviewed at that point. This is release history, not a database change: **no migration** and no new database object. The runbook and the full rollout record are in [deployment.md](deployment.md) §7e.

- **Edge — 2026-10-03.** `CONSENSUS_API_KEY` was installed as a server-side Edge secret and verified by name only. `search-consensus` **v1** was deployed from the approved head `712ed465`: id `9c81f006-b455-476a-b8a5-198ac7589246`, ACTIVE, `verify_jwt = false`, `ezbr_sha256` `937acf159df647dce0a050509e0346630551563acec0a10c41f8b383b8ca6cf6`. Read back with `functions download --use-api`, it was exactly the five-file closure, byte-identical to the head. Zero-cost smoke: `OPTIONS` 200, `GET` 405, unauthenticated `POST` 401.
- **Version counters, not deployments.** Installing the secret advanced the other six functions' counters by one with no redeploy: `fetch-paper-metadata` 25 → 26, `analyze-paper` 34 → 35, `get-gemini-provider-quota` 9 → 10, `delete-account` 6 → 7, `search-pubmed` 6 → 7, `suggest-paper-organization` 17 → 18. Their `ezbr_sha256` and `updated_at` were unchanged. `fetch-paper-metadata` v26 therefore still runs the PR #335 source deployed as v25. Read back on 2026-10-09, it was 14 of 14 files byte-identical to `main`, with `updated_at` 2026-10-03T06:39:17Z.
- **Merge — 2026-10-09.** PR #336 merged at the approved head `712ed465735ddd0024ad4cc11e07d58072ab5ee3` as the two-parent `0da8e9c7c1b2a2c16c8cb59398b6490d6507578f`: parents `7f4b2407` and `712ed465`, tree `a786dbc6`, identical to the head's. Merged-`main` Validate (`37936074413`), DB Tests (`37936074486`) and Extension (`37936074435`) passed on the first attempt. Before and after the merge, `search-consensus` was still v1 with the same bundle, and its read-back still matched.
- **Frontend.** The automatic Vercel Production deployment of `0da8e9c7` (`dpl_F1x7tQncDf3LqASpbPAk6nVdzGiB`, source git, ref `main`) is aliased to `app.paperlume.app`, so the owner-only **PubMed | Consensus** selector is live. The client gate is advisory; the function's server-side owner check is authoritative. Only a validated DOI crosses into the canonical importer, and no Consensus title, author list, abstract, takeaway or link is persisted.
- **Import attribution.** The correction from the same PR (`src/lib/metadataAttribution.ts`) ships in the Production frontend built from `0da8e9c7`. The defect the 2026-10-03 entry describes as live in Production — a PubMed-resolved DOI reported as `failed` on `/extension-import` — is therefore fixed by that deployment. The owner acceptance below observed it for the Consensus import path: the added DOI was reported under the requested DOI, not the resolved PMID. `/extension-import` itself was not re-exercised.
- **Owner acceptance — PASSED, 2026-10-09 (search and import).** The rollout itself made no Consensus request. After the merge, Production acceptance completed through the owner's UI.
  - One explicit owner Consensus search returned 20 importable results from one Consensus request (log: `outcome=ok upstream_status=200 returned=20 importable=20 dropped=0 retry=0`).
  - One selected DOI was added through PaperLume's canonical PubMed/Crossref importer (**Added (1)**), and it left the selection.
  - The new row carries PubMed-backed canonical metadata.
  - The import required no additional Consensus search.

## 2026-10-10 — CONSENSUS-ADVANCED-FILTERS-001A: deployed, merged and Production-accepted — **`search-consensus` v3 LIVE; filter UI LIVE; accepted at API level**

Decision **C60**, its 2026-10-10 filter extension. This entry is **release history, not a database migration**: no migration, no new database object, and no change to secrets, RLS, roles or `verify_jwt`. The runbook and the full rollout record are in [deployment.md](deployment.md) §7f. The 2026-10-09 entry above, the Consensus MVP's, stands as written.

1. **v2 deployed — 04:11 UTC.** On owner authorization, `search-consensus` **v2** replaced v1 before any filter UI merged. It was deployed from PR #338's head `700319c8001b845137498055344aedcabcbbc3cf`: same id `9c81f006-b455-476a-b8a5-198ac7589246`, ACTIVE, `verify_jwt = false`, `ezbr_sha256` `0d255baf732975629a2688e0845fefe63ec0873c5bf91e29e3362324df0f6a73`. The live v1 closure was downloaded first for rollback. v2's `--use-api` read-back was the five-file closure, byte-identical to `700319c8`. Zero-cost smoke: `OPTIONS` 200, `GET` 405, unauthenticated `POST` 401.
2. **Comma-joined study designs refused — HTTP 422, twice.** v2 sent several designs as one comma-joined `study_types` value. Through the PR's Preview, the owner's first filtered search (years 2020–2026, `rct` + `meta-analysis`, human only, no preprints; 04:46 UTC) and a follow-up with the same years and designs alone (04:53 UTC) each drew **422**. Their log lines read `outcome=filters_rejected`, `upstream_status=422`, `retry=0`. A third search, years 2010–2026 with `meta-analysis` alone, drew **200** (20 results, `year_outside=0`). Nothing was retried or imported.
3. **The correction follows the typed OpenAPI schema.** Consensus's OpenAPI 3.1.0 document types `study_types` as an array and sets no `style` or `explode`, so the specification's defaults apply: one parameter per item. The owner accepted that reading. `CONSENSUS-ADVANCED-FILTERS-001C` (`e7303abd3434119860d2a451fcafca06817e18a9`) then sent repeated `study_types` parameters, built with `URLSearchParams.append`, and still named `study_types` once in the log.
4. **v3 deployed and its source verified — 06:18 UTC.** On a separate owner authorization, only `search-consensus` was deployed, from a worktree at `e7303abd`: version **3**, the same id, ACTIVE, `verify_jwt = false`, `ezbr_sha256` `a09deb09dea75efce55ee5c115b1fdd3ccd49daec5a8dbf3f2da2bfb0236f3b2`. The v2 closure was captured first, for rollback. The `--use-api` read-back was the five-file closure, byte-identical to `e7303abd`, and the other six functions were unchanged. The zero-cost smoke matched v2's.
5. **All four categories accepted at API level.** Three separately authorized owner canaries ran through the Preview. Each was one Search and one Consensus request, with `retry=0` and no import:
   - 06:25 UTC, years 2020–2026 with `rct` + `meta-analysis`: `outcome=ok filters=year_min,year_max,study_types upstream_status=200 returned=20 importable=20 year_outside=0`;
   - 07:19 UTC, human studies only: `outcome=ok filters=human upstream_status=200 returned=20 importable=20`;
   - 07:22 UTC, no preprints: `outcome=ok filters=exclude_preprints upstream_status=200 returned=20 importable=20 preprints=0`.

   The result is `ALL_FOUR_FILTER_CATEGORIES_ACCEPTED_AT_API_LEVEL`, **not** `ALL_FILTER_SEMANTICS_VERIFIED`:
   - the four categories have not been sent together since the fix;
   - three or four designs, and the two designs whose values contain a space, have not been sent;
   - no result's human-study or study-design classification was independently checked.
6. **Merge — 14:15 UTC.** PR #338's third commit, `df1ead5c8c3a9c1cecf0e2797ea0335fdc815bbd`, reconciled the documentation and corrected one source comment. Its exact-head Validate (`38036172306`), DB Tests (`38036172267`) and E2E (local) (`38036172287`) runs passed on the first attempt. On the owner's explicit authorization, PR #338 merged at exactly that head, behind a head-SHA guard, as the normal two-parent commit `8548d33d2cce58268cca010077814a1dad6e2a93`. Its parents are `f20442acd826f5a2b632cf4d34a9ec901280c471` and `df1ead5c`, and its tree, `cd37dfda232638acc30e8364d6e98d48baaebb1e`, is identical to the head's.
7. **Merged-`main` CI passed.** Validate `38058876938`, DB Tests `38058876913` and Extension `38058876954` passed on `8548d33d`, each on the first attempt.
8. **Vercel Production.** The automatic deployment `dpl_498eREuMfDWAeyvsiqqwzhsHvmJt` (source git, ref `main`, SHA `8548d33d`, target production) was READY at 14:17 UTC and is aliased to `app.paperlume.app`. Nothing was deployed or promoted by hand. Three of its four JavaScript/CSS assets are byte-identical to a local build of `8548d33d`; the fourth differs only by the `VITE_VERCEL_*` build values that Vercel injects. The previous Production deployment (`dpl_8mCLafxCfCRhHy8ipCXskCYfk4iA`, from `f20442ac`) stays in Vercel's history.
9. **Owner UI acceptance — bounded, passed (reported 14:25 UTC).** On `app.paperlume.app`, the owner found the filter controls present, **Reset filters** working and the PubMed source still available, all without pressing Search. This was not a live non-owner test: the non-owner view rests on the server-side owner check, code review and the deterministic suites.
10. **No Consensus call during the merge verification.** The Production logs for 14:10–14:38 UTC hold no `search-consensus` line and no Edge Function invocation. The rollout's six Consensus requests were all made before the merge: three through v2 (422, 422, 200) and three through v3 (200 each). How Consensus billed the two 422s is unknown, and no remaining-allowance figure is recorded.
11. **Supabase unchanged by the merge.** All seven Edge Functions kept their version, `ezbr_sha256` and update time. `search-consensus` is still v3 (`a09deb09…`), ACTIVE, with `verify_jwt = false`, and the operator secrets are unchanged.
12. **The comment-only source difference is expected, so there was no redeploy.** `main`'s `_shared/consensusSearch.ts` (blob `e1179b74…`) differs from v3's (blob `1952eea8…`, as in `e7303abd`) only in the JSDoc comment above `consensusFilterParams`, which no longer says the repeated form is unproven live. Before the merge, the parser-guided token stream (2,212 tokens), the AST (1,823 nodes), the comment-free printer output, `transpileModule`'s output and the esbuild bundle were all shown identical, so the comment carries no executable change. A post-merge `--use-api` read-back found the other four closure files byte-identical to `main`. Redeploying would only re-bundle identical runtime code under a new version, so v3 stays ([deployment.md](deployment.md) §7f).

No rollback has been performed. This record holds no research question, result, DOI or account identity.

## 2026-10-16 — EVIDENCE-RECORDS-001A1: study-record database foundation (`20261012031537`) — **APPLIED / PRODUCTION-VERIFIED**

*Recorded on 2026-10-18 by EVIDENCE-RECORDS-001A3-DOCS-RECONCILIATION-001, which closed this file's gap for 001A1, 001A2 and 001B. Sources: GitHub's PR records, the migration files, and the gated push transcripts and read-only verification records kept from each rollout.*

- **Merge.** PR #343 merged on 2026-10-16 at 07:21:54Z as the two-parent `47c7affaa6cb7c0f9ce53bd83b559b7a25cea921` (head `d6e94bcb`).
- **Migration `20261012031537_add_evidence_records_foundation`.** The eight owner-scoped study-record tables: `evidence_studies`, `evidence_study_reports` (links to papers), `evidence_source_snapshots` (saved abstract copies), `evidence_arms`, `evidence_outcomes`, `evidence_field_values`, `evidence_field_anchors` and `evidence_events`. Each is RLS-forced, owned by `postgres`, SELECT-only for `authenticated` and closed to `anon` and `service_role`, with one owner SELECT policy. Every foreign key carries `user_id`. Three NO ACTION keys protect what a study relies on: a link's paper, and a reference's link and copy. No function, trigger or write path.
- **Applied — 2026-10-16, 09:36:43–09:36:58 UTC.** One gated `supabase db push`; ledger **100 → 101**; the new row holds 70 statements.
- **Verified read-only.** The `$verify$` checks passed, except its assertion that the transaction holds SHARE ROW EXCLUSIVE on `auth.users` and `papers`, which only the applying transaction can satisfy; each table carries the ACL, RLS and single policy above and holds no row; 22 foreign keys (19 CASCADE, 3 NO ACTION, none deferrable); every non-evidence catalog fingerprint unchanged. An anonymous request to each of the eight tables was refused (401 / `42501`), so PostgREST had loaded them.

## 2026-10-16 — EVIDENCE-RECORDS-001A2: study-record lifecycle RPCs and the owner-only pilot gate (`20261016104232`) — **APPLIED / PRODUCTION-VERIFIED**

*Recorded on 2026-10-18 with the 001A1 entry above, from the same kinds of source.* The client contract is [evidence-records-lifecycle.md](evidence-records-lifecycle.md).

- **Merge.** PR #344 merged on 2026-10-16 at 16:07:33Z as the two-parent `26b7a141cb812c1d42db1457bdf22c4173f0fbd0` (head `e44c831d`).
- **Migration `20261016104232_add_evidence_records_lifecycle_rpcs`.** Four SECURITY DEFINER RPCs — `evidence_create_study_from_paper`, `evidence_update_study`, `evidence_set_link`, `evidence_delete_study` — executable by `authenticated` only, and two owner-only SECURITY INVOKER helpers: `evidence_records_assert_writable`, the owner-only pilot gate that create, update and set_link call first, and `evidence_normalize_v1`. Delete is not gated: a study's owner can always delete it. No table, policy or table privilege changed.
- **Applied — 2026-10-16, 22:17:41–22:17:48 UTC.** One gated `supabase db push`; ledger **101 → 102**; the new row holds 29 statements.
- **Verified read-only.** The migration's `$verify$` block passed verbatim; the 36 normalization vectors passed through the installed `evidence_normalize_v1`; bodies and comments are byte-identical to the file; only the ledger and function digests moved, and the 43 pre-existing functions are unchanged. The Security Advisor's warnings for SECURITY DEFINER functions callable by signed-in users went from 24 to 28, the four RPCs; the evidence tables still held no row. PostgREST visibility was **not** verified (no request to it was authorized); a new PostgREST connection started right after the commit.

## 2026-10-17 — EVIDENCE-RECORDS-001B: study-record TypeScript domain library — **MERGED; no database change**

*Recorded on 2026-10-18 with the 001A1 entry above.* Release history, not a migration: the ledger stayed at 102. The library is described in [evidence-domain-library.md](evidence-domain-library.md).

- **Merge.** PR #345 merged on 2026-10-17 at 15:00:21Z as the two-parent `aa608890c64fb6d9acf7184d56c675f6fae7d964` (head `1aa2de2b`). No migration, no Edge Function.
- **What it adds.** `src/lib/evidence/`: the field dictionary and validation contracts, the value and review state rules, match normalization v1 in TypeScript with a parity test against the installed `evidence_normalize_v1` on one shared fixture (pgTAP 032 and Vitest), an advisory quote matcher, and a typed client for the PR-A2 RPCs (PR-A3 later added its three).
- **Not used by the application.** No application module imports the library, and the bundle deployed from the merge contains none of it.
- **Decisions.** The Product Owner's decisions 1–5 for PR-A3 were recorded at this merge ([evidence-domain-library.md](evidence-domain-library.md) §11).

## 2026-10-17 — EVIDENCE-RECORDS-001A3: authoritative field, review and rebase RPCs (`20261017155445`) — **PREPARED in the repository; NOT applied**

> **Superseded on 2026-10-18 by the entry below**, which records the migration applied to Production and its acceptance. This entry is kept as written: it records the state reviewed at PR time. The chronology gap its last bullet names is closed by the 001A1, 001A2 and 001B entries above.

The write path inside a study record. Production is unchanged; applying the migration needs its own authorization ([evidence-records-field-operations.md](evidence-records-field-operations.md) §13).

- **Migration `20261017155445_add_evidence_records_field_review_rebase_rpcs`.** One explicit transaction: `$pre$` refuses anything but the reviewed PR-A1 + PR-A2 state (PR-A2's six function bodies pinned by `md5(prosrc)`, PR-A1's constraint digest, the `pg_c_utf8` collation); then three client RPCs — `evidence_save_changes`, `evidence_review_fields`, `evidence_rebase_source`, SECURITY DEFINER, EXECUTE for `authenticated` only — and three owner-only INVOKER helpers, `evidence_locate_quote`, `evidence_state_reference_problems`, `evidence_value_digest`; `$verify$` fails closed on any weaker result. No table, column, constraint, index, policy, trigger, view or row is created or altered, and `evidence_normalize_v1` is reused unchanged.
- **Contract.** FK-PROOF-001 §J and the current-copy rule on every reference; server-side quote matching with 0-based half-open code point offsets of the v1-normalized copy; one value per Confirm, with PR-B's block codes; strict re-review on every rebase; the Product Owner's decisions 1–5 of 2026-10-17; proposed limits, each needing explicit acceptance at the Production rollout: the earlier Q11 proposal (Requirements-001 L10), plus two PR-A3 additions that are not Product Owner decisions, 10 assessments per value and 100 enumerated occurrences per quote.
- **Local evidence.** New pgTAP suite 033; suite 032 runs the shared fixture through `evidence_locate_quote`; inventory suites 003, 007, 015, 021, 030 and 031 updated; a new two-session race probe in the db-tests lifecycle; negative controls of three locks and three rules, each caught and restored.
- **Chronology gap, not reconciled here.** This file has no record of `20261012031537` (PR-A1) or `20261016104232` (PR-A2), both applied to Production on 2026-10-16, nor of EVIDENCE-RECORDS-001B. Reconciling them is a separate docs-only task.

## 2026-10-18 — EVIDENCE-RECORDS-001A3: field, review and rebase RPCs (`20261017155445`) — **APPLIED / PRODUCTION-VERIFIED**

This entry **supersedes the 2026-10-17 entry above**, which recorded the migration as prepared and not applied. The client contract and the rollout record are [evidence-records-field-operations.md](evidence-records-field-operations.md) §10 and §13.

- **Merge.** PR #346 merged on 2026-10-18 at 06:28:01Z as the two-parent `420beaa6bd60a678718cdadd46b474c2a1851006` (head `91bf71a5`, tree `bdf541ab`). Merged-`main` Validate (`39104130876`), DB Tests (`39104130851`) and Extension (`39104130889`) passed. The automatic Vercel Production deployment `dpl_GaTB4cUQX7mTRCaaTjdJQGJhoX3r` serves `app.paperlume.app`, and its bundle contains no evidence RPC name or library string.
- **Authorization.** EVIDENCE-RECORDS-001A3-PROD-APPLY-001: one controlled attempt, with the Product Owner's explicit acceptance of the eight resource limits — 20 groups, 50 outcomes and 400 values per study, 20 copies per link, 200 changes and 65,536 bytes per save, 10 assessments per value, 100 enumerated occurrences per quote — and of the operational risks.
- **Preflight — read-only, 08:29–08:34 UTC.** Ledger 102, the latest `20261016104232`; the pending set computed from it was exactly `20261017155445`; the file's `$ctx$` and `$pre$` blocks passed verbatim; the catalog fingerprint was unchanged since the earlier preflight; no lock, open transaction or maintenance.
- **Applied — 08:34:38–08:34:47 UTC.** One gated `supabase db push`, no retry. Ledger **102 → 103**; the new row holds 28 statements, each equal to the CLI's split of the approved file (`md5(statements::text)` `baa336d39fd73ba1f95fe71bb2e5bf90`). The functions committed in the file's own transaction and the ledger row in the CLI's insert that follows it, with no interruption. The ACCESS SHARE locks the migration takes on three empty evidence tables (field-operations §13) caused no observed contention.
- **Verified read-only.**
  - Twelve evidence functions with exactly the reviewed attributes: three SECURITY DEFINER RPCs (`evidence_save_changes`, `evidence_review_fields`, `evidence_rebase_source`) executable by `authenticated` only, and three owner-only SECURITY INVOKER helpers (`evidence_locate_quote`, `evidence_state_reference_problems`, `evidence_value_digest`). `anon`, `service_role` and PUBLIC execute no evidence function.
  - The six new bodies and comments are byte-identical to the file, and the migration's `$verify$` block passed verbatim. The shared fixture's 51 matching vectors pass through the installed `evidence_locate_quote`.
  - Only the ledger and function digests moved: the 49 pre-existing functions are unchanged, and so are every table, column, policy, trigger, index, constraint and relation privilege. The eight evidence tables still hold no row.
  - The Security Advisor's warnings for SECURITY DEFINER functions callable by signed-in users went from 28 to 31, the three new RPCs; no other advisor finding changed.
  - PostgREST's logs show a schema-cache reload right after the commit, loading six more functions than before.
  - Expected side effects only: the CLI's temporary `cli_login_postgres` credential was refreshed; network bans were zero before and after; GitHub `main` and the Vercel alias were unchanged.
- **Not verified.** No authenticated or HTTP call has exercised the new RPCs in Production, and no study record has been written there. The application does not call them, and there is no Study Record interface; PR-C1 is the next planned phase.

## 2026-10-23 — EVIDENCE-RECORDS-001C1: the Study Record interface — **MERGED / DEPLOYED / PRODUCTION-ACCEPTED WITH QUALIFICATIONS**

Release history, not a migration. PR-C1 introduced no migration, and Production stayed at **103** applied migrations (latest `20261017155445`). The interface and its acceptance record are [evidence-records-study-record-ui.md](evidence-records-study-record-ui.md) (§13). The 2026-10-18 entry's "Not verified" bullet stands as written for the state then. This entry records the first authenticated calls: one each of `evidence_create_study_from_paper`, `evidence_save_changes` and `evidence_delete_study`.

- **Merge.** PR #348 merged on 2026-10-23 at 10:20:18Z as the two-parent `ec4bdbde57b470d9dc59b022976d852f6a0cdb33`. Its parents are `f69f4f2a` and the head `8d97c294`, and its tree is `1be90a93`. Merged-`main` Validate (`39938381951`), DB Tests (`39938381945`) and Extension (`39938382025`) passed on the first attempt. The head's E2E (local) run `39927475954` failed its first attempt and passed its second: in attempt 1 the account-deletion spec timed out three times and the job hit its 30-minute cap.
- **Deployment.** The automatic Vercel Production deployment `dpl_4YyReWiYhe1FG6eMw8HHH4ywNxUm` (`main` at `ec4bdbde`) serves `app.paperlume.app`. Its entry chunk matched a local build of tree `1be90a93` token for token, apart from the 19 build values Vercel injects. The previous deployment, `dpl_3gWkd9uidPBYUvc6ZZuwejHfJaqe` (`f69f4f2a`), stays READY without aliases. No Edge Function, secret or Supabase setting changed.
- **Production functional acceptance — EVIDENCE-RECORDS-001C1-PROD-ACCEPTANCE-EXEC-001, 2026-10-23.** The report's verdict is `EVIDENCE_RECORDS_001C1_PROD_ACCEPTANCE_PASSED`, with four disclosed qualifications; the documentation classifies the result as `EVIDENCE_RECORDS_001C1_PROD_ACCEPTANCE_PASSED_WITH_QUALIFICATIONS`. The Product Owner performed every action in their own browser through the normal interface, on a synthetic canary paper. The audits were read-only: SQL inside read-only transactions, and content-free log counts. No test automation, service-role browser access or direct database write was used.
  - **Attempt 1 — stopped at paper creation.** The canary was created with a 32-character MD5 check value as its abstract: a test-instruction error, not an application defect. No study-record write happened. The paper was deleted through the interface, and a read-only audit found no residue.
  - **Attempt 2 — passed, under a separate Product Owner authorization.** Its steps:
    - one paper added by hand;
    - one create: one study at version 1, one `user_confirmed` link, one abstract copy and four events;
    - one save: version 2, and one Reported study-level value, `unreviewed`, with one supporting abstract anchor that the server matched at normalized offsets `[215,274)`; six events in all;
    - persistence after a reload, and the interface's refusal to delete the linked paper;
    - one study delete and one paper delete;
    - in the API logs, exactly one request for each of these writes, and no Edge Function call.
  - **The thin space was not exercised.** Attempt 2's paper stored U+0020 where the fixture had U+2009 THIN SPACE. The Product Owner authorized continuing with that amended fixture, which was re-verified against the installed matcher. U+2265 `≥` and U+00B2 `²` were exercised. No application-level cause has been established, and the substitution is not recorded as a defect.
  - **The server-side paper key was not exercised.** The refusal came from the interface's precheck: no paper-delete RPC was sent while the link existed. `evidence_study_reports_paper_fkey` (NO ACTION) and the race after the check rest on the installed definition and the disposable local E2E.
  - **The audit connector dropped** between source capture and Save. The run paused, and after reconnection a read-only check found no change.
- **Cleanup — audited read-only.** No evidence row and no `SR-C1-CANARY-%` paper remain. The final snapshot equals the pre-run baseline in all of these:
  - the ledger, the function bodies, table privileges and RLS, the paper key and the Security Advisor findings;
  - the owner's 669 papers and their latest update;
  - Project and Tag assignments, attachments, the cleanup queue, storage bytes and AI usage.
- **Not exercised in Production.** Unknown create and save outcomes and their recovery, the reload limit, a multi-step save, version-conflict recovery, full-text references, several studies on one paper, link and header edits, the selection and duplicate-merge safeguards, and review and rebase (PR-C2, not started).

This record holds no research data, no paper content beyond the canary's title prefix, and no account identity.

## 2026-10-24 — EVIDENCE-RECORDS-001C2A: Review — **MERGED / DEPLOYED / PRODUCTION-ACCEPTED WITH QUALIFICATIONS**

This is release history, not a migration. C2A introduced no migration, and Production stayed at **103** applied migrations (latest `20261017155445`). The interface and its acceptance record are in [evidence-records-study-record-ui.md](evidence-records-study-record-ui.md) (§14 and §15). The 2026-10-23 entry stands as written for the state then. This entry records the first authenticated calls of `evidence_review_fields`.

- **Merge.**
  - PR #355 merged on 2026-10-24 at 13:15:27Z as the two-parent `0ba43a1798815e8853daa49c211d6379197c96a0`. Its parents are `8a0d3f4e` and the head `26e48b04`. Its tree, `7ea4430d`, equals the reviewed head's.
  - Merged-`main` Validate (`40097356586`), DB Tests (`40097356579`), Extension (`40097356584`) and CodeQL (`40097356518`) passed on the first attempt.
  - The head's E2E (local) run `40094536600` passed both jobs on its first attempt: `e2e-local` ran 293 tests, and `e2e-evidence` ran 21 (1 setup, 11 C1, 9 review).
- **Deployment.**
  - The automatic Vercel Production deployment `dpl_5Rx1S5rNhW1uXPr2tsrVXiFRmJmX` serves `app.paperlume.app`. It is `main` at `0ba43a17` and was READY at 13:16:00Z.
  - Its public entry bundle contains Review's wording, which is absent from the previous `main`'s source.
  - The previous deployment, `dpl_BWZbQiUAHw8NUudusnZ4YPy3RsZq` (`8a0d3f4e`), stays READY.
  - No Edge Function, secret or Supabase setting changed.
- **Decisions before the merge.** The Product Owner accepted three things:
  - the Review wording: the Confirm-block messages and `reviewCopy.ts`;
  - the phone layout: no Source tab inside Review, and each card shows its saved sources and **Show the saved abstract**;
  - a bounded owner-only Production acceptance right after the merge.
- **Production functional acceptance — EVIDENCE-RECORDS-001C2A-PRODUCTION-ACCEPTANCE-001, 2026-10-24.** The verdict is `EVIDENCE_RECORDS_001C2A_PROD_ACCEPTANCE_PASSED_WITH_QUALIFICATIONS`.
  - **Method.** The Product Owner performed every action in their own browser, through the normal interface: on a computer, and on their own phone for the phone check. They used one synthetic canary paper, with title prefix `SR-C2A-CANARY-` and a fictional plain-ASCII abstract. The audits were read-only: SQL inside read-only transactions, and content-free log counts. No test automation, service-role browser access or direct database write was used.
  - **Steps.**
    - One paper was added by hand. Its abstract was byte-identical to the fixture.
    - One create gave version 1, with one `user_confirmed` link, one abstract copy and four events.
    - One save of two Reported study-level values gave version 2: **Who took part**, with one supporting quote the server matched at normalized offsets `[115,185)`, and **Setting**, with no source.
    - Review opened without sending anything. Setting's held Confirm showed its reason and sent nothing.
    - Confirm of Who took part gave version 3: `user_reviewed`, with `reviewed_version` 1. It was still recorded after a reload.
    - Flag of Setting gave version 4, and a changed note gave version 5. A too-short note and an unchanged note sent nothing.
    - An unsaved edit of Who took part left its card on the saved value and held its actions.
    - Saving that edit gave version 6. It reset the review (`value_version` 2, `unreviewed`) and kept the quote and the saved copy.
    - Confirm of the new version, on a phone, gave version 7, with `reviewed_version` 2.
    - The study and then the paper were deleted.
  - **Database and logs.** The study had 17 events, with one request id per request. The API logs show one request for each deliberate write: one paper insert, two saves, four reviews, one study delete and one paper delete. There was no Edge Function call.
  - **One log row is missing.** The API log has no row for the create RPC's POST, only its CORS preflight. The database holds exactly one create request.
  - **The phone check is observational.** It rests on the Product Owner's report, one screenshot and the API log.
  - **One check was interface-only.** Reviewing another field during an unsaved edit was checked in the interface only, so as not to record a redundant review event. The disposable local E2E covers it.
- **Cleanup — audited read-only.** No evidence row and no `SR-C2A-CANARY-%` paper remain, checked by exact identifiers. The final snapshot equals the pre-run baseline in every compared field:
  - the ledger, the function bodies, table privileges and RLS, the paper key and the Security Advisor findings;
  - the owner's 669 papers and their latest update;
  - Project and Tag assignments, attachments, author links, the cleanup queue, storage bytes and objects, and AI usage;
  - the account count.
- **Not exercised in Production.** An unknown review outcome and Try again, version-conflict refusals, the server's own Confirm refusal, Confirm of a flagged value, full-text references, Needs re-review, history (C2B, not started) and rebase (C2C, not started).

This record holds no research data, no paper content beyond the canary's title prefix, and no account identity.

## 2026-10-30 — EVIDENCE-RECORDS-001C2B: History — **MERGED / DEPLOYED / PRODUCTION-ACCEPTED WITH QUALIFICATIONS**

This is release history, not a migration. C2B introduced no migration, RPC, secret or Edge Function, and Production stayed at **103** applied migrations (latest `20261017155445`). The interface and its acceptance record are in [evidence-records-study-record-ui.md](evidence-records-study-record-ui.md) (§16 and §17). The 2026-10-24 entry stands as written for the state then. This entry records the interface's first Production reads of `evidence_events`.

- **Merge.**
  - PR #358 merged on 2026-10-30 at 00:10:36Z as the two-parent `fe6d2b0fd2f20f4e251d9b6dc65d7601e5db99c3`. Its parents are `b79c2af2` and the head `98c7d188`. Its tree, `124d6981`, equals the reviewed head's.
  - Merged-`main` Validate (`40978012645`), DB Tests (`40978012472`), Extension (`40978012613`) and CodeQL (`40978012713`) passed on the first attempt. A Dependabot update job on the same commit (`40978026797`, `postcss-selector-parser`) failed with `security_update_not_possible`, as on the two `main` commits before it; it is not one of the repository's workflows.
  - The head's E2E (local) run `40973163449` passed both jobs on its first attempt: `e2e-local` ran 293 tests, and `e2e-evidence` 33.
- **Deployment.**
  - The automatic Vercel Production deployment `dpl_2MdMPQcek3izv2bife5ENVpxvi1H` serves `app.paperlume.app`. It is `main` at `fe6d2b0f` and was READY at 00:11:03Z.
  - Its public entry bundle contains History's wording, which is absent from the previous `main`'s source.
  - The previous deployment, `dpl_AxGu6ZgswKCsyDiKnJLjtkfU2Uys` (`b79c2af2`), stays READY.
  - No Edge Function, secret or Supabase setting changed.
- **Production functional acceptance — EVIDENCE-RECORDS-001C2B-PRODUCTION-ACCEPTANCE-001, 2026-10-30.** The verdict is `EVIDENCE_RECORDS_001C2B_PROD_ACCEPTANCE_PASSED_WITH_QUALIFICATIONS`.
  - **Method.** The Product Owner performed every action in their own browser, through the normal interface: on a computer, and on their own phone (iPhone, Chrome) for the phone check. They used one synthetic canary paper, with title prefix `SR-C2B-CANARY-` and a fictional plain-ASCII abstract. The audits were read-only: SQL inside read-only transactions, and content-free log counts. No test automation, service-role browser access or direct database write was used.
  - **Steps.**
    - One paper was added by hand. Its abstract was byte-identical to the fixture.
    - One create gave version 1, with one `user_confirmed` link, one abstract copy and four events.
    - One save of two Reported study-level values gave version 2: **Who took part**, with one supporting quote the server matched at normalized offsets `[115,185)`, and **Setting**, with no source.
    - History then showed both operations, newest first, with their record versions, local times and changes, above the line "This is the beginning of this study record's history."
    - Confirm of Who took part gave version 3, with `reviewed_version` 1. Flag of Setting gave version 4, and a changed note gave version 5; an unchanged note sent nothing.
    - With an unsaved edit of Who took part, History still showed version 5 as the newest. The edit survived the switch, and saving it gave version 6: `value_version` 2, review back to `unreviewed` inside `value_saved`, the quote unchanged.
    - Confirm of the new version gave version 7, with `reviewed_version` 2.
    - History showed all seven operations with their own changes, before and after **Refresh** and a reload, across mode switches, and on the phone.
    - The study and then the paper were deleted.
  - **History and the database.** The study had 17 events in 7 requests, each with one header and gapless ordinals under one request id, and History showed each operation's own changes in ordinal order. No value, note, quote or abstract text appeared in History; the events hold those only as digests, each equal to the SHA-256 of the fictional text entered.
  - **Read-only proof.** A fingerprint of every canary row was equal before and after the first History check, and before and after the full one. In those intervals the API log shows History's `GET /rest/v1/evidence_events` reads, no Evidence RPC, no table write, no Edge Function or Storage call, and, besides the app's STABLE read RPCs on page loads, one Auth token request for the owner's session.
  - **Writes.** The API logs show one request for each deliberate write: one paper insert, one create, two saves, four reviews, one study delete and one paper delete. Postgres logged no error or warning.
  - **The phone check is observational.** It rests on the Product Owner's report and the API log; there is no phone screenshot.
  - **The audit connector dropped twice.** The test paused each time; the closing fingerprint covers the whole interval.
  - **One baseline value changed, not through this test.** The validity of the Supabase CLI's login role, `cli_login_postgres`, moved to 08:15 UTC that day, consistent with a CLI command run against the linked project at about 08:10. The test ran no CLI command, Postgres logged nothing from that role during the run, and no other compared value changed.
- **Cleanup — audited read-only.** No evidence row and no `SR-C2B-CANARY-%` paper remain, checked by exact identifiers. The final snapshot equals the pre-run baseline in these fields:
  - the ledger, the function bodies, table privileges, RLS and policies, the paper key and the Security Advisor findings;
  - the owner's 703 papers and their latest update;
  - Project and Tag assignments, attachments, author links, the cleanup queue and tombstones, storage bytes and objects, and AI usage;
  - the account count.
- **Not exercised in Production.** **Load older entries** and **Show more changes** (seven operations, at most three changes each), an operation committed elsewhere while History is open, a failed read and Try again, the consistency-check refusal, the "no longer exists" state, a former owner's History and another user's isolation, the study-details, link, group, outcome and rebase entries, and rebase (C2C, not started).

This record holds no research data, no paper content beyond the canary's title prefix, and no account identity.

## 2026-10-30 — EVIDENCE-RECORDS-001C2C-A: source comparison and earlier saved copies — **MERGED / DEPLOYED; NOT YET PRODUCTION-ACCEPTED**

This is release history, not a migration. C2C-A introduced no migration, RPC, grant, secret or Edge Function. It is read-only: the Source pane shows when a record's saved abstract differs from the library's, compares the two and opens earlier copies, and writes nothing. The interface, its limits and its acceptance status are in [evidence-records-study-record-ui.md](evidence-records-study-record-ui.md) §18.

- **Merge.**
  - PR #360 merged on 2026-10-30 at 14:58:54Z as the two-parent `d41413dbd574358b80ca3195eb3cc7746eb90a88`. Its parents are `97558b18` and the reviewed head `bb18ab1d`. Its tree, `41d72793`, equals the head's.
  - On the head, Validate (`41065127138`), DB Tests (`41065126982`), E2E (local) (`41065126980`: `e2e-local` 293 tests, `e2e-evidence` 42) and CodeQL (`41065122023`) passed on the first attempt.
  - Merged-`main` Validate (`41076463972`), DB Tests (`41076463957`), Extension (`41076464222`) and CodeQL (`41076463507`) passed on the first attempt. The Dependabot `postcss-selector-parser` update job failed with `security_update_not_possible`, as on earlier `main` commits; it is not one of the repository's workflows.
- **Deployment.**
  - The automatic Vercel Production deployment `dpl_HEAjLZV1NutXjjkaVQkoTDKfRDA7` is `main` at `d41413db`. It was READY at 14:59:22Z and serves `app.paperlume.app`.
  - The previous deployment, `dpl_GkrvxtaA15f5jqNdJMJyZ64on14e` (`97558b18`), stays READY.
  - Of the public files, only the entry script and the stylesheet changed. The script's settings differ from the previous build only in Vercel's four per-build values, and it carries C2C-A's interface text, which is absent from the previous `main`'s source.
  - The release deployed only the frontend: its diff touches no Edge Function, migration, secret or Supabase setting.
- **Database checkpoint.** An independent read-only check after the merge (`transaction_read_only = on`) found 103 applied migrations, the latest `20261017155445`. It found `evidence_rebase_source` unchanged (md5 `910685085611df3faf4eb31072f57f3e`), and no rows in `evidence_studies`, `evidence_source_snapshots` or `evidence_events`. That is the state it observed; it does not prove that nothing was written and removed before it.
- **Production functional acceptance: not yet.** No signed-in user has used C2C-A in Production. The recommended checkpoint is one authenticated acceptance of C2C-A and C2C-B together, once C2C-B is implemented, subject to separate Product Owner authorization.

## 2026-10-31 — EVIDENCE-RECORDS-001C2C-B: Use current abstract, and the combined C2C-A/C2C-B Production acceptance — **MERGED / DEPLOYED / PRODUCTION-ACCEPTED WITH LIMITATIONS**

This is release and acceptance history, not a migration. C2C-B introduced no migration, RPC, grant, policy, secret or Edge Function, and Production stayed at **103** applied migrations (latest `20261017155445`). The interface is in [evidence-records-study-record-ui.md](evidence-records-study-record-ui.md) §19, and the acceptance record in §20. The 2026-10-30 C2C-A entry stands as written for the state then; this entry records C2C-B's release and the first Production acceptance of both.

- **Merge.**
  - PR #362 merged on 2026-10-31 at 05:52:36Z as the two-parent `63f5ed609872a540a232d093889e10e386f83a93`. Its parents are `de0fba16` and the reviewed head `03b6d7fa`. Its tree, `9617cbee`, equals the head's.
  - On the head, Validate (`41133368709`), DB Tests (`41133368674`), E2E (local) (`41133368506`: `e2e-local` 293 tests, `e2e-evidence` 51) and CodeQL (`41133363889`) passed on the first attempt.
  - Merged-`main` Validate (`41174311819`), DB Tests (`41174311842`), Extension (`41174311799`) and CodeQL (`41174311634`) passed on the first attempt, as did the scheduled E2E (local) run on that commit (`41184675531`).
- **Deployment.**
  - The automatic Vercel Production deployment `dpl_DesyA2knVC8ifKKvyYJqy8nqrnnW` is `main` at `63f5ed60`. It was READY at 05:53:56Z and serves `app.paperlume.app`.
  - The previous deployment, `dpl_GMizzeWEszWHUcV6dbZ8uV1fDoou` (`de0fba16`), stays READY.
  - Of the public files, only the entry script and the stylesheet changed. The script's settings differ from the previous build only in Vercel's four per-build values, and it carries C2C-B's interface text, which is absent from the previous `main`'s source.
  - The release deployed only the frontend: its diff touches no Edge Function, migration, secret or Supabase setting.
- **Production functional acceptance — EVIDENCE-RECORDS-001C2C-AB-PRODUCTION-ACCEPTANCE-EXEC-001, 2026-10-31.** The verdict is `C2C_AB_PRODUCTION_ACCEPTED_WITH_LIMITATIONS`.
  - **Authorization and method.** The Product Owner authorized run `20261031T0822Z-ffdn`, with fixture C2CAB-F1 (plan version `1793431245-3153`): 15 writes and 4 cleanup deletes on their own owner account, and no optional write. They gave a separate go-ahead for the first rebase after a read-only gate. They performed every action in their own desktop Chrome, through the normal interface, on two synthetic canary papers (title prefix `SR-C2CAB-CANARY-`, fictional abstracts). The audits were read-only: SQL inside read-only transactions, and content-free log counts. No test automation, service-role browser access or direct database write was used.
  - **Gates, before the first write.** The release identity — `main`, tree, deployment, aliases and served files — passed 11/11. Production's database matched the repository: 103 migrations (latest `20261017155445`); 14 function bodies, `evidence_rebase_source` among them (md5 `910685085611df3faf4eb31072f57f3e`, SECURITY DEFINER, executable by `authenticated` only); FORCE RLS with one policy on each of the eight Evidence tables, and no client write privilege; no Evidence row; one owner. The owner's library baseline was taken at 08:29:20Z.
  - **Writes.** 2 paper creations, 3 Edit Paper abstract changes (each also sent the dialog's empty Tag and Project assignments), 2 study creations, 2 saves, 4 reviews and 2 rebases. After each paper edit, the paper's other columns were unchanged, apart from its update time and those derived from the abstract.
  - **First rebase** (Record A, 10:49:31Z, after the go-ahead). Version 5 → 6. Copy 2 became current, holding exactly the library abstract whose SHA-256 the browser sent, and copy 1 stayed byte-identical. Three quotes were rechecked: one found once and moved to copy 2; one not found and one found more than once, both kept on copy 1. The two reviewed or flagged values went to Needs re-review with the Flag note kept, the not-reviewed value stayed so, and the value with only a full-text reference kept its review. The eight events came in the planned order.
  - **First capture** (Record B, 11:20:07Z). Version 3 → 4: copy 1 with no previous copy, no quote to recheck, and the "couldn't check" value sent to Needs re-review. History named it a first copy, not a replacement. On the first attempt the Product Owner did not find the action, which sits behind **Show the library abstract**; nothing was written, and the second attempt saved it.
  - **Integrity.** Record A had 23 events in 6 requests and Record B 11 events in 4 requests, one header each, under ten distinct request ids. History showed both operations without abstract, quote, value or note text. Fingerprints of every canary row were equal before and after each no-write stage. The API log for 08:29–12:18Z holds exactly the authorized requests, all 2xx, and no Edge Function call.
- **Cleanup — audited read-only.** Both studies, then both papers, were deleted through the interface (`evidence_delete_study` twice, then `delete_papers_with_attachment_cleanup` twice); no SQL mutation was used. At 12:18Z no canary paper, study, copy, value, reference, event or request receipt remained, checked by recorded identifiers and by title prefix, and the cleanup queue was empty. The owner baseline equalled the pre-run values in all 19 fields — among them 703 papers, 684 with an abstract, 41 Projects, 189 Tags, 32 attachments, 68 author links and 66 AI usage events — and the database contract equalled the gate's. The independent reviewer's later read-only audit found the same: 103 migrations, the rebase body unchanged, the eight Evidence tables empty, no canary identifier or title-prefix match, an empty cleanup queue and the same owner counts. That is the state observed after the run; it does not replay the intermediate actions. Platform request logs and database backups keep their own retention; deleting the rows did not erase them.
- **Limitations.**
  - Two planned views, G1 and H2, were skipped at the Product Owner's request.
  - Not captured as screenshots: the changed-source banner, Compare's navigation labels, the return from an earlier copy, and the first capture's confirmation and outcome.
  - No non-owner, former owner or role change.
  - No failure path: `source_changed_again`, an unknown outcome and an identical-request retry, a version conflict, permission loss, a read-back failure, concurrency, the limits.
  - Desktop Chrome only, with keyboard use and a window narrowed to about 650 CSS px; no physical phone, phone-width layout or screen reader.
  - The read-only connector dropped twice; the run paused and re-verified each time.
  - The first-capture action was hard to find on the first attempt: an observed discoverability concern, for later prioritization, not a demonstrated functional defect.

This record holds no research data, no paper content beyond the canary title prefix, and no account identity.

## 2026-11-28 — CodeQL Q2 Edge metadata text extraction (`PAPERLUME-CODEQL-EDGE-TEXT-EXTRACTION-001`) — **MERGED; frontend and `fetch-paper-metadata` v27 DEPLOYED; hosted acceptance PASSED**

Release history, not a database change: **no migration** was involved. The defect, the fix, the reviews and the evidence are in [dependency-security.md](dependency-security.md#edge-metadata-text-extraction-codeql-q2); the operational deployment record is [deployment.md](deployment.md) §7g.

- **Change.** `fetch-paper-metadata` now removes markup from PubMed titles and abstracts, Crossref abstracts, and PubMed authors' collective names, affiliations and identifiers with a bounded XML lexer, instead of single-pass tag removal; titles and abstracts still leave the Edge escaped, for the client to decode. Its shared decoder, used for keywords, those author fields and the DOI, now decodes each character reference once instead of in a chain. A narrow correction to the browser's entity decoder, `src/lib/decodeHTMLEntities.ts`, also decodes each reference once. This is the source-level remediation of CodeQL alerts 2–6 and 8, which closed on `main` the same day. Group Q4 (alerts 1, 16, 17 and 18) and the rest of Q3 remain open.
- **Merge and frontend.** PR #377 merged as `d5074ee9e86bb2127e58c76d53e7ddc401715e9e`, and its automatic Vercel Production deployment released the corrected decoder. The merge deployed no Edge Function.
- **Edge, separately authorized.** Only `fetch-paper-metadata` was deployed: v26 → **v27**, `ezbr_sha256` `628957d5a3e9bdb6fd713af0ce1c50652201a0b512c81311edd6a9900e3c2860`. No other Edge Function was deployed.
- **Hosted acceptance — passed.** Bounded authentication, request-contract and public-record checks ran against v26 and then v27, signed in as the dedicated acceptance account where a request needed it. No paper was stored, and no rollback was needed.

## 2026-12-06 — AI-ORGANIZATION-LIMITS-001A/001B: AI organization suggestions support 500 Projects and 2,000 Tags — **MERGED; frontend and `suggest-paper-organization` v19 DEPLOYED; owner check PASSED**

Decision **C32** (its 2026-12-06 addendum). Release history, not a database change: **no migration** was involved, and the hosted ledger still held 103 rows, as many as `supabase/migrations`. The operational record is [deployment.md](deployment.md) §7h.

- **Change.** The supported library rose from 100 Projects and 200 Tags to 500 Projects and 2,000 Tags. `suggest-paper-organization` now reads each taxonomy table to completion in bounded keyset pages, failing closed rather than truncating, and its serialized-input budget rose from 60,000 to 300,000 characters. The frontend reads every Project and Tag past the Data API's 1,000-row page. The request and response contract and the one-unit quota rule stay as they were.
- **Hosted `max_rows`.** Read through the Supabase Management API before the merge and again after the deploy: 1,000. The frontend's paged reads are complete only while it is at least 1,000.
- **Merge and frontend.** PR #386 merged as `9a634be2597bd1540870079bd6797e8d85c60394`, and its automatic Vercel Production deployment, `dpl_D5omLWLLAQYdb87H69H3yavEx7eP`, released the paged reads. The merge deployed no Edge Function.
- **Edge, separately authorized.** Only `suggest-paper-organization` was deployed: v18 → **v19**, `ezbr_sha256` `85ec05094e6a504112728aae7630e6362da8738ba2a5a75eaac6803b81312125`. Its source, read back, was the merge's 24-file closure, byte-identical; that establishes the deployed source, not the bundle. No other Edge Function was deployed. The unauthenticated endpoint checks passed before and after the deploy.
- **Owner check — passed.** One real generation by the owner from Edit Paper returned suggestions with no over-limit message. It verified the deployed path on one ordinary library, not quality or latency at the maximum size. No rollback was needed.

## 2026-12-11 — AI-ORGANIZATION-SUGGESTION-OUTPUT-LIMITS-001A/001B: up to 28 AI organization suggestions per generation — **MERGED; frontend and `suggest-paper-organization` v20 DEPLOYED; owner functional check PASSED**

Decision **C32** (its 2026-12-11 addendum). Release history, not a database change: **no database migration** was involved, and the PR added no file under `supabase/migrations/`. The operational record is [deployment.md](deployment.md) §7i.

- **Change.** One generation may now return at most 5 existing Projects, 15 existing Tags, 3 new Projects and 5 new Tags, 28 in all, up from 3/5/2/3. These are maxima, not targets: the system instruction asks for each materially relevant existing entry up to its list's limit, ordered from most to least relevant, and for a new entity only when no existing one fits. The taxonomy bound, the input budget, the quota and refund rules and the output-token policy stay as they were.
- **Merge and frontend.** PR #389 merged as `a6907b2ca8fe2efa7395b5eb1a572961757eaeff`, and its automatic Vercel Production deployment, `dpl_5PsaBj71Ddw6XCFQFmTDwE1dhx7a`, went live with the served app unchanged apart from deployment metadata. The merge deployed no Edge Function.
- **Edge, separately authorized.** Only `suggest-paper-organization` was deployed: v19 → **v20**, `ezbr_sha256` `6f03ecb62f4783411a7d81a9dea1ef743f7825645c0af1777a1369a0c0da84a1`. Its source, read back, was the merge's 24-file closure, byte-identical, and differs from v19's only in `contract.ts` and `prompt.ts`; that establishes the deployed source, not the bundle. The other six functions were unchanged, and the unauthenticated endpoint checks passed before and after the deploy.
- **Owner check — passed.** One real generation by the owner from Edit Paper on v20 displayed more existing Projects than v19's cap of 3 and more existing Tags than its cap of 5, so the new caps are active. Relevance, latency and behaviour at the full 28 were not measured, and the signed-in §9.3c checks were not run. No rollback was needed.

## 2026-12-16 — AI-MODEL-CATALOG-REFRESH-002A: stage GPT-6.2 Sol — **APPLIED 2026-12-17 (002B); both generation functions DEPLOYED; canary PASSED 2026-12-20 (002C)**

Decision **C59** and **C44** (their 2026-12-16 addenda). The operational record and runbook are [deployment.md](deployment.md) §6.22 and §17.

- **Migration `20261216221906_stage_gpt_6_2_sol_catalog_model.sql`.** Inserts `openai/gpt-6.2-sol` as `enabled`, not `selectable`, not `reasoning_selectable`, at sort 80, with GPT-6.1 Sol's reasoning metadata. It refuses to run unless the catalog is exactly the seven reviewed rows and no GPT-6.2 Sol row exists under any id or wire model. It writes no other row, which it proves by fingerprinting the catalog, preferences, entitlements, counters, credits and telemetry inside its transaction, and it checks the client grants afterwards.
- **Release (002B, 2026-12-17).** PR #402 merged as `35a3e9d9bafc9b3b1e00d66b2ae51f8d2578f22f`. One `supabase db push` applied the migration at 06:49Z (ledger **103 → 104**), and `analyze-paper` v37 and `suggest-paper-organization` v22 were deployed from the merge with the new price records. Production deployment `dpl_9CfVNeyHi9oTU3mp4d2wqj4t5iPY`.
- **Canary (002C, 2026-12-20).** Analyze at Automatic `low`, Suggest at Automatic `medium` and Analyze at manual `max` each completed in one provider attempt on the acceptance account, priced under `openai/gpt-6.2-sol@2026-12-16`; the list-price estimate was $0.013544 in all. `high` and `xhigh` were not called. The account was restored, with its consumed usage kept. Details in [deployment.md](deployment.md) §17.2.
- **Price book.** Appends `openai/gpt-6.2-sol@2026-12-16` and the two Claude Sonnet 5.5 records for Anthropic's 2026-10-07 cache-read cut, and ends the original Sonnet 5.5 record at `2026-10-06T10:00:00Z` without changing its rates.
- **Tests.** New pgTAP suite `034` and a populated replay lane in `scripts/e2e-local.mjs` (`runCatalogStagingLane`) with eight refusal controls. The catalog suites `011`, `012`, `016`, `018`, `019`, `028` and `029` now name the staged row by its exact id instead of assuming the 001 cutover left the last catalog state.

## 2026-12-20 — AI-MODEL-CATALOG-REFRESH-002D: GPT-6.2 Sol replaces GPT-6.1 Sol — **APPLIED 2026-12-21 (002E)**

Decision **C59** (its 2026-12-20 and 2026-12-21 addenda). The operational record is [deployment.md](deployment.md) §6.23 and §17.3.

- **Migration `20261220215316_cutover_gpt_6_2_sol_catalog_model.sql`.** One `DO` block locks `user_ai_preferences` and then `ai_model_catalog` `IN EXCLUSIVE MODE`, under a 5-second lock timeout and a 15-second statement timeout. It asserts the exact eight-row catalog and the two tables' definitions, constraints, triggers, policies and grants. It refuses any GPT-6.1 Sol preference whose level GPT-6.2 Sol does not list. It then moves every GPT-6.1 Sol preference to GPT-6.2 Sol with its level unchanged, deletes the GPT-6.1 Sol row once nothing names it, and opens GPT-6.2 Sol at sort 70. Postconditions check the seven-row result, byte-identical unrelated rows, and the transaction's own write counters. Any failure rolls the whole migration back, and none is retried automatically. Historical GPT-6.1 Sol telemetry keeps its own price record, which stays in the book, because telemetry has no foreign key to the catalog. Applying it needed no Edge or frontend deployment.
- **Release (002E, 2026-12-21).** PR #403 merged as `f2de7d9b874739dbe1fa7846913d861f7c594b9c`, and Vercel built Production deployment `dpl_DvtofBf6kzrHjzgwyVtcDW3w957y` from it automatically. One `supabase db push --linked --yes` applied the migration once, at 08:59:57–09:00:07Z (ledger **104 → 105**). It left seven fully open rows, with GPT-6.2 Sol at sort 70; the GPT-6.1 Sol row was deleted once no preference named it, and its telemetry and price record remain. No Edge Function was deployed. Details in [deployment.md](deployment.md) §17.3.
- **Tests.** New pgTAP suite `035` checks the cut-over catalog on every fresh replay. A new populated replay lane, `runGpt62CutoverLane`, runs 21 refusal controls, including two lock-contention controls and a second run. It applies the real file while concurrent setters wait on its locks, and compares the whole state field by field. The 001 and 002A lanes now replay only up to their own migrations (`supabase migration up --workdir`) and run frozen, hash-pinned copies of their suites from `supabase/tests/catalog_checkpoints/`. The suites that describe the final catalog — `011`, `012`, `016`, `018`, `019`, `028`, `029` and `034` — and `e2e/ai-model-settings.spec.ts` now expect the seven rows the cutover leaves, and the Settings hook suite gains a post-cutover case.

## 2026-12-23 — ANTHROPIC-MODEL-UPGRADE-001B: stage Claude Sonnet 5.6 and Claude Opus 5.6 — **APPLIED 2026-12-23 (001C); both generation functions DEPLOYED; canary PASSED 2026-12-24 (001C)**

Decision **C59** and **C42** (their 2026-12-23 addenda). PR 1 of a two-PR campaign; PR 2 (`ANTHROPIC-MODEL-UPGRADE-001D`), the cutover, is prepared as a draft, not merged and not applied (next entry). The operational record and runbook are [deployment.md](deployment.md) §6.24 and §18.

- **Migration `20261223191923_stage_claude_5_6_catalog_models.sql`.** Inserts `anthropic/claude-sonnet-5-6` (sort 80) and `anthropic/claude-opus-5-6` (sort 90) as `enabled`, not `selectable`, not `reasoning_selectable`, with the 5.5 rows' levels `low … max` and Automatic Analyze `low` / Suggest `medium`. It refuses to run unless the catalog is exactly the seven reviewed rows and no 5.6 row exists under any id or wire model, and unless `reasoning_selectable` still defaults to `false`. It writes no other row, which it proves by fingerprinting the catalog, preferences, entitlements, counters, credits, internal access and telemetry, and it checks the client grants afterwards.
- **Release (001C, 2026-12-23).** PR #409 merged at 22:00:21Z as `60eeb63ca396d8cb95c155bd56d934f99899bf26`, and Vercel built Production deployment `dpl_Anfdr4eXXV8huESHQ4N4ey1BTETJ` from it automatically; merged-`main` CI passed at attempt 1. One `supabase db push --linked --yes` applied the migration once, at 23:01:00–23:01:11Z (ledger **105 → 106**); its transaction wrote 2 catalog rows and 1 ledger row. `analyze-paper` v37 → **v38** (`ezbr_sha256` `71cacb84ff6d895a5bbe664c10a82a0d134a208d5dd7c74230c3c1ba2cf63107`) and `suggest-paper-organization` v22 → **v23** (`0e90a3b7d21260d5309ca7a2adbd50d018f4e6d23a9f8ed4461bcc792f46bdad`) were then deployed from the merge with the adapter change and the new price records, and their deployed files read back byte-identical to it (22 and 24 files). Details in [deployment.md](deployment.md) §18.1.
- **Canary (001C, 2026-12-24).** Eleven calls on the acceptance account, 04:14:16Z–04:29:24Z, through an operator-written preference and with synthetic input only. On each 5.6 model they ran Analyze at Automatic `low` (once more on a benign biomedical abstract) and at manual `max`, and Suggest at Automatic `medium` and at manual `xhigh`; Opus 5.6 also ran Suggest at manual `high`. Every call completed in one provider attempt on the exact model and level and passed all 26 of its checks, priced `estimated` under its `…@2026-12-23` record, with no refusal, no incomplete response and no spare call; the list-price estimate was $0.13884 in all ($0.152724 at the US-only bound). The largest Analyze output was 2,134 tokens, 52.1% of the 4,096 ceiling (Sonnet 5.6 at `max`). Sonnet 5.6 `high` was not called, each cell had one short synthetic sample, and the Anthropic organization's retention mode and the workspace's default inference location were not read. The account was restored and signed out, with its consumed usage kept. No preference was migrated: the only saved preference across all users was the internal owner's Claude Opus 5.5 at `high`. Details in [deployment.md](deployment.md) §18.2.
- **Runtime (deployed 2026-12-23 in v38 / v23).** The Anthropic adapter reads the last text block for 5.6 and later models and keeps the joined reading for Sonnet 5, Sonnet 5.5 and Opus 5.5. An incomplete response logs a bounded stop reason and, for a refusal, a bounded category. An Anthropic estimate is a lower bound whenever a non-global inference location is reported. No retry, fallback, ceiling, timeout or API-version change.
- **Price book.** Appends `anthropic/claude-sonnet-5-6@2026-12-23` and `anthropic/claude-opus-5-6@2026-12-23`; no record is edited.
- **Privacy Policy.** The amendment for Claude Opus 5.6 as an Anthropic Covered Model was approved by the owner and published with PR #409's merge, at 22:00:21Z on 2026-12-23 UTC, which was already December 24, 2026 in Asia/Jerusalem, the time zone the 001C merge guard checked. Its effective date is December 24, 2026, so no date correction was needed, and the signed-out check of the live app at 22:03:26Z passed 21 of 21 ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §38).
- **Tests.** New pgTAP suite `036` and a populated replay lane in `scripts/e2e-local.mjs` (`runClaude56StagingLane`) with ten refusal controls. The 002D lane now runs hash-pinned copies of suites `029`, `034` and `035` frozen at `20261220215316`. The catalog suites `011`, `012`, `016`, `018`, `019`, `028`, `029`, `034` and `035` name the two staged rows by their exact ids. New Vitest suite `claude56Staging.test.ts`, plus adapter, pricing, Settings-hook and Privacy tests.

## 2026-12-24 — ANTHROPIC-MODEL-UPGRADE-001D: Claude Sonnet 5.6 and Claude Opus 5.6 replace the 5.5 rows — **APPLIED 2026-12-24 (001E); both generation functions DEPLOYED; rollback readiness VERIFIED, not run**

Decision **C59** and **C41** (their 2026-12-24 addenda), and the new **C62**. PR 2 of the two-PR campaign. The runbook is [deployment.md](deployment.md) §6.25 and §18.4–§18.5, and the executed record is §18.4's.

- **Release (001E, 2026-12-24).** PR #410 merged at 19:20:43Z as `67c43e14a0dfe3b33473cb5a74529a5a59f839e8`, a merge commit whose tree equals the approved head's. Merged-`main` CI passed at attempt 1, and Vercel built `dpl_GDo1KZKomuhQGaakyUQczkwP3c16` from it. `analyze-paper` v38 → **v39** and `suggest-paper-organization` v23 → **v24** were deployed from the merge and checked byte-identical to it. Canaries A and B, one Analyze call each at manual `max` on the acceptance account, passed 27 of 27 checks each, for an estimated $0.142604 at list price. One `supabase db push --linked --yes`, 20:19:23–20:19:32Z, applied the migration once (ledger **106 → 107**). The post-cutover checks passed 22 of 22: both 5.6 rows open at 50 and 60, both 5.5 rows retired at 150 and 160, the guard as reviewed, and the only saved preference, the internal owner's, on Claude Opus 5.6 at `high`. Rollback readiness passed 7 of 7, and the rollback was not run. By `001E`'s decision 10 these records were reconciled in the Gemini upgrade's pull request rather than a third one.

*As `001D` left it:* PR 2 was a draft pull request, not merged, not applied, not deployed. Applying it was Phase D, for a later task (`ANTHROPIC-MODEL-UPGRADE-001E`) under its own authorization. A read-only check on 2026-12-24 found the ledger at 106 rows (latest `20261223191923`), both 5.6 rows staged and no guard function.

- **Migration `20261224120807_cutover_claude_5_6_catalog_models.sql`.** One `DO` block, so one transaction, under a 5-second lock timeout and a 15-second statement timeout that the file sets, requires and resets. It locks `user_ai_preferences` and then `ai_model_catalog` `IN EXCLUSIVE MODE`, as `20261220215316` did. In order, it installs the preference guard (next bullet); opens both 5.6 rows at sort 50 and 60, with all three flags true; moves every preference naming a 5.5 model onto the same family's 5.6 model with its level unchanged (Automatic stays Automatic); proves that no preference names a 5.5 model; and retires both 5.5 rows **in place** at 150 and 160, with all three flags false. That leaves nine rows, seven of them fully open: Gemini 3.5/3.6/3.7/3.8 Flash, Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol at sorts 10–70. Before any write it refuses session settings, catalog rows, columns, the foreign key, triggers, RLS, policies or grants that differ from the reviewed state, an existing guard function, and any 5.5 preference whose level the 5.6 row does not list, which it never normalizes. Postconditions check every moved preference (owner, level and `created_at` unchanged), the final rows in order, the guard's exact shape, the five other rows unwritten, and the transaction's own write counters. It deletes no row, keeps every price record and usage event, and does not change the system default. Any failure rolls back everything, the guard included, and leaves the migration unrecorded; none is retried automatically.
- **The preference guard (C62).** The same transaction creates `public.user_ai_preferences_require_selectable_model()` and attaches it to `user_ai_preferences` as a row trigger of the same name, `BEFORE INSERT OR UPDATE OF preferred_model_id`. A write with an end-user identity (`auth.uid()` set, as in `set_current_user_ai_model`) must name a row that is `enabled` and `selectable` when it is written, or it fails with `check_violation` (23514) and the RPC call fails as a whole. A write with no end-user identity (a migration, the reverse artifact, an operator-written canary preference) is not checked; the foreign key still applies. The function is `VOLATILE`, `SECURITY INVOKER`, pinned to `search_path = public, pg_temp` and executable by its owner only. It replaces a backstop that retirement in place removes: `20261220215316` deleted its retired row, so a setter that had validated that model before the commit and was waiting for the lock failed on the foreign key; a row retired in place still exists, so without the guard the same setter would save a disabled model after the commit.
- **Reverse cutover `supabase/rollbacks/20261224120807_reverse_claude_5_6_catalog_cutover.sql` — not a migration.** It lives outside `supabase/migrations/` and `supabase/tests/database/`, so no migration command and no pgTAP run applies it (only the DB lane `runClaude56CutoverLane` runs it, against the disposable local stack); an operator applies it only on a separate decision, as a reviewed transaction whose text is proven equal to the file. Under the same timeouts and locks it re-opens both 5.5 rows at 50 and 60, moves every 5.6 preference, including any saved after the cutover, back to its 5.5 counterpart with its level unchanged, proves that none names a 5.6 model, and returns both 5.6 rows to staged at 80 and 90, the state `20261223191923` left. It refuses unless the ledger records `20261224120807` and the catalog and guard are exactly as the cutover left them. It keeps the guard, that ledger row and every row, and needs no Edge deployment. After a reversal the ledger would still list `20261224120807` while a fresh replay of `supabase/migrations/` ends cut over, and cutting over again would need a new reviewed migration. This departs, deliberately, from the convention that a rollback is a forward migration.
- **Analyze ceiling (D6) — Edge code, not a migration.** In `_shared/aiReasoningPolicy.ts`, Claude Sonnet 5.6 and Claude Opus 5.6 Analyze at the resolved level `max` get an 8,192-token output ceiling; their other levels, Automatic (`low`) included, keep 4,096, and no other model and no Suggest ceiling changes. The 60-second Anthropic provider timeout is unchanged. It reaches Production only when both generation functions are deployed from the merge ([deployment.md](deployment.md) §18.4 step 4).
- **Settings — frontend, not a migration.** `src/hooks/useAiModelSettings.ts` re-reads the catalog each time Settings opens (`staleTime` 60 s → 0), and after every successful model or reasoning save, every answered clear, and every save that fails with an error, it re-reads both the catalog and the saved preference, so Settings no longer pairs a freshly read preference with a catalog cached from before the cutover. It names no model, so it is correct before and after the cutover; it reaches Production with the merge's Vercel deployment ([deployment.md](deployment.md) §18.4 step 2), ahead of the cutover.
- **Tests.** New pgTAP suite `037` (plan 56) checks the final nine rows and their order, Automatic and every level for both families, the unrelated rows, the guard's shape and ACL, and untouched history and pricing. Suites `012`, `015` (whose ACL matrix now lists the guard), `018`, `019`, `028`, `029`, `034`, `035` and `036` now expect the post-cutover head, and the 001B staging lane runs SHA-256-pinned copies of `029`, `034`, `035` and `036`, frozen as they stood at `60eeb63c`, at the `20261223191923` checkpoint. A new DB lane, `runClaude56CutoverLane`, resets once to `20261223191923`, the state Production is in, and seeds every preference shape. It runs 21 refusal and rollback controls, applies the real file through the real CLI while 8 concurrent callers race it, runs the reverse artifact as an operator would after 11 reverse controls and with 5 callers racing it, and checks the reversed state with `supabase/tests/rollback_checks/20261224120807_claude_5_6_cutover_reversed.test.sql` (plan 25). It ends with a guard-off / guard-on demonstration on a fixture row: without the guard, a setter that validated before a retire-in-place commit saves the retired row; with it, the write fails with `check_violation`. New Vitest suites `claude56Cutover.test.ts` and `claude56MaxCeiling.test.ts` and the extended reasoning-policy matrix cover D6 and the routing before and after the move; the Settings-hook suite gains an "after the Claude 5.6 cutover" case, and `e2e/ai-model-settings.spec.ts` now expects the 5.6 rows selectable and both 5.5 ids refused as `model_disabled`.

## 2026-12-24 — GEMINI-MODEL-UPGRADE-001A: Gemini Helium and Gemini Hydrogen replace the four Gemini Flash rows — **staging APPLIED and three functions DEPLOYED 2026-12-25 (001B); the two-model cutover NEVER APPLIED, replaced by the entry below**

Decision **C63**, with addenda to **C34**, **C35**, **C41** and **C46**; its two-model plan was replaced by **C64** (the entry below). The runbook is [deployment.md](deployment.md) §6.26, §6.27 and §19.

- **Release (001B, 2026-12-25).** PR #411 merged at 08:01:23Z as `ccf36b3a673a08994fd7f74bff44ee1fc342c348`, a merge commit whose tree equals the approved head's. Merged-`main` CI passed at attempt 1, and Vercel built `dpl_AYwssZntj8nMnDmww5xNrFXCK2qG` from it. The staging alone was pushed, from a push tree built from the merge through `20261224230609`: the dry run at 08:24:55Z listed only that file, and one push applied it at 08:25:12Z (ledger **107 → 108**; catalog 9 → 11 rows, with Helium staged at 80 and Hydrogen at 90; checks 21 of 21). `analyze-paper` v40, `suggest-paper-organization` v25 and `get-gemini-provider-quota` v12 were deployed from the merge at 08:29–08:31Z, and their downloaded sources equal the merge's, so the runtime below is live. `GEMINI_MODEL` stayed `gemini-3.5-flash`. The canary stopped at G2, a Gemini Helium Suggest timeout at Automatic `medium`, and `001C`'s six Suggest calls found Helium unreliable at `medium` and `low` ([deployment.md](deployment.md) §19.7). The cutover was never applied anywhere persistent; on 2026-12-25 the Hydrogen-only file replaced it under the same version (the entry below).

*As `001A` left it:* one draft pull request carried both migrations, a reverse artifact, the runtime change and the push-tree tool. It was not merged, not applied and not deployed. A read-only check at 22:10Z on 2026-12-24 found the ledger at 107 rows (latest `20261224120807`), the nine catalog rows with the four Flash rows open, `GEMINI_MODEL` = `gemini-3.5-flash`, and no saved preference on a Google model.

- **Migration `20261224230609_stage_gemini_helium_hydrogen_catalog_models.sql`.** Two `DO` blocks: the first holds the preconditions, the insert and its digest proofs in one statement; the second is a fail-closed self-check of the result and the client grants, which shares the file's transaction under `db push`. It inserts `google/gemini-helium` (Gemini Helium, sort 80; levels `minimal … xhigh`; Automatic Analyze `minimal`, Suggest `medium`) and `google/gemini-4-hydrogen` (Gemini Hydrogen, sort 90; `low … xhigh`; `low` / `medium`), both `enabled`, not `selectable`, not `reasoning_selectable`. It refuses any existing row for either model under any id or wire model, `gemini-4-helium` included, and any catalog other than the exact nine rows `20261224120807` left. It proves by digests that no preference, entitlement, counter, credit, internal-access or telemetry row changed, and it checks the client grants afterwards. It takes no lock.
- **Migration `20261224231518_cutover_gemini_helium_hydrogen_catalog_models.sql` — never applied; replaced on 2026-12-25, under the same version, by the Hydrogen-only file (the entry below).** One `DO` block under a 5-second lock timeout and a 15-second statement timeout, which the file sets, requires and resets. It locks `user_ai_preferences` and then `ai_model_catalog` `IN EXCLUSIVE MODE`, in the order of `20261224120807`. It refuses to run while any saved preference names a Flash model, and it moves none. It opens Helium and Hydrogen at 10 and 20 and retires the four Flash rows **in place** at 110–140, with all three flags false. The result is eleven rows, five of them open. It asserts the C62 guard (body md5 pinned) unchanged before and after its writes. It refuses a second run once the ledger records it. From its own write counters it proves that nothing else was written.
- **Not to be pushed together.** `supabase db push` has no flag to stop at a version. So the staging is pushed from a tree built by the new `scripts/build-migration-push-tree.mjs` (`scripts/lib/migration-push-tree.mjs`, tested by `scripts/lib/__tests__/migration-push-tree.test.mjs`), which holds `supabase/config.toml` and the migrations up to the staging only. The cutover follows days later, pushed from a second tree built through `20261224231518` from the merge commit, whose dry run must list only the cutover ([deployment.md](deployment.md) §19.3–§19.4).
- **Reverse cutover `supabase/rollbacks/20261224231518_reverse_gemini_helium_hydrogen_catalog_cutover.sql` — not a migration; replaced with its cutover (the entry below).** It sits outside `supabase/migrations/` and `supabase/tests/database/`. Under the same timeouts and locks, it re-opens the Flash rows at 10–40. It moves Helium preferences to Gemini 3.6 Flash and Hydrogen preferences to Gemini 3.8 Flash, keeping the level, and refuses `xhigh`, which neither lists. It returns both rows to staged at 80 and 90. It keeps the guard and the cutover's ledger row, and deletes nothing. It checks the ledger before the catalog, so on a database that was never cut over it names that, not "already reversed".
- **Runtime — Edge code, not a migration.** The Gemini 4 protocol applies to exactly `gemini-helium` and `gemini-4-hydrogen`:
  - `maxOutputTokens` of 32,768 at `minimal`, `low` and `medium` and 65,536 at `high`, `xhigh` and the provider default, for Analyze and Suggest alike;
  - `cacheControl` `OFF`;
  - the answer read only on `finishReason` `STOP`, from the non-thought parts; any other finish reason, a missing one or a blocked prompt is an `incomplete_response`, and no candidate or no answer text is `empty`, both refunded and not retried;
  - `xhigh` added to the Google vocabulary, with per-model narrowing so that Hydrogen is never sent `minimal`.

  The `GEMINI_MODEL` fallback becomes `gemini-helium`; the entry below changes it to `gemini-4-hydrogen`. The Flash requests, the Anthropic and OpenAI requests and every timeout are unchanged. It reaches Production only when `analyze-paper`, `suggest-paper-organization` and `get-gemini-provider-quota` are deployed from the merge ([deployment.md](deployment.md) §19.2).
- **Price book.** It appends `google/gemini-helium@2026-12-24` and `google/gemini-4-hydrogen@2026-12-24` ($1.50 / $0.075 / $7.50 per million input / cached input / output tokens) and edits no record. An outcome Google does not bill as reported is stored unpriced.
- **Tests.**
  - pgTAP suite `039` (plan 58) checks the eleven-row head. Suite `038` (plan 66) checks the staged state and exists only as a checkpoint copy under `supabase/tests/catalog_checkpoints/20261224230609/`. A reversed-state suite under `supabase/tests/rollback_checks/` has plan 30.
  - The catalog suites `011`, `012`, `016`, `018`, `019`, `028`, `029`, `034`, `035`, `036` and `037` now expect the eleven-row head. Suite `037` as it stood at `67c43e14` is frozen under `supabase/tests/catalog_checkpoints/20261224120807/`, and `runClaude56CutoverLane` runs that copy.
  - Two new DB lanes in `scripts/e2e-local.mjs` (§6.26 and §6.27 list what each covers):
    - `runGeminiStagingLane`: 12 refusal controls; the push tree through the real CLI onto a populated database; the plain push refused while Flash preferences exist.
    - `runGeminiCutoverLane`: 32 forward and 18 reversal controls, one of them the reversal refused on the staged state because the ledger does not record the cutover; the cutover raced by 8 callers through `supabase db push`, and the reversal by 6.
  - New Vitest suites for the Gemini 4 adapter, the request golden, the reasoning policy, pricing, the quota monitor and the Analyze handler, plus Settings tests and the local E2E spec for the five-model list.

  *Since the entry below, suite `039`, the reversed-state suite and `runGeminiCutoverLane` check the Hydrogen-only cutover instead, and the E2E spec expects four open models.*

## 2026-12-25 — GEMINI-HYDROGEN-ONLY-001D: Gemini Hydrogen alone replaces the four Gemini Flash rows; Gemini Helium retired in place — **PREPARED; NOT APPLIED, NOT DEPLOYED (planned)**

Decision **C64**, with 2026-12-25 addenda to **C34**, **C35**, **C41**, **C46**, **C59**, **C62** and **C63**. After the canaries above, the owner chose Gemini Hydrogen alone and abandoned Gemini Helium. Nothing here is merged, applied or deployed: on 2026-12-25 the ledger was at 108 rows (latest `20261224230609`) and `GEMINI_MODEL` was `gemini-3.5-flash`. The runbook is [deployment.md](deployment.md) §6.27 and §19.4, where every step is planned.

- **Migration `20261224231518_cutover_gemini_hydrogen_only_catalog_models.sql`, replacing `001A`'s cutover under the same version.** The old file was never applied in Production or on any Supabase branch, so the version is reused; a local database that applied the old file must be rebuilt with `supabase db reset`. One `DO` block, with `001A`'s timeouts and lock order. It opens Gemini Hydrogen at sort 10 (all three flags true; `low … xhigh`; Automatic Analyze `low`, Suggest `medium`) and retires the four Flash rows in place at 110–140 and Gemini Helium at 170, with all three flags false. That leaves eleven rows, four open: Gemini Hydrogen, Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol. It moves no preference, and it refuses to run while any saved preference names a Flash model or Helium, reporting them by model and level. It asserts the C62 guard unchanged before and after its writes.
- **Reverse cutover `supabase/rollbacks/20261224231518_reverse_gemini_hydrogen_only_catalog_cutover.sql` — not a migration** (SHA-256 `d60b462698a2195c2ca62118b1043c8bcf051f8063f5cec97a01f320ede251df`). It re-opens the four Flash rows at 10–40, moves every Hydrogen preference to Gemini 3.8 Flash with its level kept, and returns Hydrogen to staged at 90. Helium stays retired at 170. It refuses a Helium preference, a Hydrogen preference at `xhigh`, which 3.8 Flash does not list, a catalog not exactly as the cutover left it, and a ledger without `20261224231518`. It keeps the guard, the ledger row and every row.
- **Runtime — Edge code, not a migration.** `DEFAULT_GEMINI_MODEL` in `_shared/geminiModel.ts` becomes `gemini-4-hydrogen`, so an unset, empty or whitespace-only `GEMINI_MODEL` resolves to Gemini Hydrogen; an explicit value is used as written. It reaches Production with the planned redeploy of the three functions, before `GEMINI_MODEL` moves to `gemini-4-hydrogen` and before the cutover ([deployment.md](deployment.md) §19.4 steps 2, 4 and 6). Until then v40, v25 and v12 fall back to `gemini-helium`.
- **Tests.** Suite `039`, renamed `039_gemini_hydrogen_only_catalog_cutover.test.sql`, and the reversed-state check `supabase/tests/rollback_checks/20261224231518_gemini_cutover_reversed.test.sql` pin the Hydrogen-only head and its reversal. `runGeminiCutoverLane` resets to `20261224230609` and runs the new file and its reverse, with refusals for Flash and Helium preferences and for the abandoned two-model state, and with callers racing both. The catalog suites and the local E2E spec expect four open models, with Helium retired at 170.

## 2026-12-28 — PAPERLUME-AI-RESEARCH-ASSISTANT-001B: structured library search and the assistant's tester table — **PREPARED; NOT APPLIED**

> **Applied on 2026-12-31: see the entry below.** This entry is kept as written.

Decision **C65**. The contract is [ask-paperlume-search.md](ask-paperlume-search.md) and the runbook [deployment.md](deployment.md) §6.28. A read-only check on 2026-12-28 found the Production ledger at 109 rows with `20261224231518` recorded, so this is the only file a push would apply.

- **Migration `20261228162447_add_structured_library_search.sql`.** Additive, in one transaction. It creates `assistant_pilot_members` (empty; row-level security forced; an account reads its own row and no client writes), `can_use_assistant_pilot()` and `search_library_structured(jsonb)`, both `SECURITY INVOKER` and executable by `authenticated` only. It changes no existing object or row. Its last block refuses to commit if the table, its policy, its grants or the two functions are not the reviewed ones.
- **Corrected in place on 2026-12-30 (`001B1`).** The file is still a draft: an independent read-only check on 2026-12-29 found the Production ledger at 109 rows without it. Of its objects, only `search_library_structured` changed. A number in a term is now found only whole and with its own signs ([ask-paperlume-search.md](ask-paperlume-search.md) §4); before, "2.5 mg" also found "2–5 mg", and "5 mg" found "2.5 mg". A JSON null in a stored author list no longer counts as an author on a card.
- **Corrected in place once more on 2026-12-30 (`001B2`).** A second independent read-only check that day found the ledger unchanged, at 109 rows ending with `20261224231518`. Again only `search_library_structured` changed. A plus or a minus right behind a name such as ER, HIV or 5-HT now counts; before, "ER+" also found "ER-", and "5-HT-" found "5-HT+".
- **Tests.** New pgTAP suites `040_assistant_pilot_access` (plan 41) and `041_structured_library_search` (plan 572). Suites `003`, `008` and `015` list the new table and functions.
- **Migration lanes.** `runGeminiStagingLane` and `runGeminiCutoverLane` assumed that the Hydrogen-only cutover is the newest file. Where they read the whole repository folder, they now read a tree that ends at it, with every exact check kept. The new `runLibrarySearchUpgradeLane` upgrades a populated database from `20261224231518` and compares the result with a clean replay.
- **Generated types.** `src/integrations/supabase/types.ts` gains the table and the two functions.

## 2026-12-31 — PAPERLUME-AI-RESEARCH-ASSISTANT-001B4/001B5: structured library search (`20261228162447`) — **APPLIED / CHECKED IN PRODUCTION**

Decision **C65**. What the migration adds is in [the entry of 2026-12-28](#2026-12-28--paperlume-ai-research-assistant-001b-structured-library-search-and-the-assistants-tester-table--prepared-not-applied), and the full record in [deployment.md](deployment.md) §6.28. All times are UTC.

- **Applied once (`001B4`).** From a clean export of the merge of PR #415 (`742fb3ac4f429f31364fa4fa6ee2f6eb91d950a7`), Supabase CLI 2.111.0 listed exactly this file in a dry run and applied it between 06:04:51 and 06:05:09: ledger **109 → 110**. The schema was the reviewed one at 06:06:15, and nothing was pending afterwards.
- **Locks.** Creating the policy locks the sign-in tables until the migration commits. That took about 10 ms on the local stack. For Production, about 5 s is a rough estimate; the real time and its effect on sign-ins were not measured.
- **Checked with two real sessions (`001B5`).** One search for 2020 to 2024 each: the owner's total equals the dashboard's count, and an account that is neither owner nor tester is refused with `42501 assistant_pilot_not_enabled`.
- **Where this leaves the pilot.** No tester is enrolled, and no assistant service or interface has shipped. The open points are in [ask-paperlume-search.md](ask-paperlume-search.md) §15.

## 2026-12-31 — PAPERLUME-AI-RESEARCH-ASSISTANT-001C: the conversation service of Ask PaperLume — **PREPARED; NOT APPLIED, NOT DEPLOYED**

> **Its migration was applied on 2027-01-02: see the entry below.** This entry is kept as written.

Decision **C66**. The contract is [ask-paperlume-service.md](ask-paperlume-service.md), and the runbook [deployment.md](deployment.md) §6.29 and §7j.

- **Migration `20261231193500_add_assistant_requests.sql`.** One transaction. It creates `assistant_requests` (empty; row-level security forced, no policy, no grant), `claim_assistant_request(uuid, uuid, text)` and `start_assistant_request(uuid, uuid)` for `authenticated`, and `settle_assistant_request(uuid, uuid, uuid, text, text)` for `service_role`, all `SECURITY DEFINER` with a pinned `search_path`. The checks of `ai_provider_usage_events` accept `ask` as an operation and `request` as a source of the model. It changes no row.
- **Revised by `001C1` on 2027-01-01,** before the merge and before it was applied anywhere but on local databases and in CI. The first version had two functions: the claim took the unit, and a request was ended by its account and id alone. Now each attempt of the server has an id, the unit is taken by `start_assistant_request()`, and only the attempt that holds a request can end it.
- **Edge Function `ask-paperlume`.** New. It needs both assistant migrations and no new secret. `_shared/aiReasoningPolicy.ts` and `_shared/aiModelSelection.ts` gain the third operation, without a change for Analyze and Suggest.
- **Tests.** pgTAP suite `042_assistant_requests`; the inventories of suites `003`, `008`, `015`, `017`, `021` and `026`; an upgrade lane from `20261228162447`; and a lane that runs the service against the migrated database, with several processes at once and with calls that are lost or arrive late.
- **Generated types.** `src/integrations/supabase/types.ts` gains the table and the three functions.

## 2027-01-02 — PAPERLUME-AI-RESEARCH-ASSISTANT-001C3/001C4: the requests of the conversation service (`20261231193500`) — **APPLIED; the Edge Function is NOT DEPLOYED**

Decision **C66**. What the migration adds is in [the entry of 2026-12-31](#2026-12-31--paperlume-ai-research-assistant-001c-the-conversation-service-of-ask-paperlume--prepared-not-applied-not-deployed), and the full record in [deployment.md](deployment.md) §6.29. All times are UTC.

- **Merged (`001C3`).** PR #418 merged at 00:20:50 as `30d2e0257aba348ee60bafc5922cc5a6832b92ec`.
- **Applied once (`001C4`).** From a clean export of that merge, Supabase CLI 2.111.0 listed exactly this file in a dry run and applied it between 04:25:41 and 04:25:55: ledger **110 → 111**, with the older rows unchanged. The schema was the reviewed one at 04:27:18, and a dry run that ended at 04:29:56 found nothing pending.
- **Locks.** The push took 14 seconds as a whole. How long it locked the sign-in table and the usage log, and whether anybody waited, was not measured.
- **Where this leaves the service.** Production has an empty table and three functions that nothing deployed calls, and none of them was called as a test. Neither the service nor a real model has run there, and nothing was billed or measured. Each next step needs its own authorization ([ask-paperlume-service.md](ask-paperlume-service.md) §15).
