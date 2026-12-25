-- AI-MODEL-CATALOG-REFRESH-001 suite 028: the three replacement models.
--
-- Owns the database half of Phase A (20260930203613), which staged Claude
-- Sonnet 5.5, Claude Opus 5.5 and GPT-6.1 Sol in `public.ai_model_catalog` as
-- ENABLED but NOT SELECTABLE and NOT open to manual reasoning — and, since
-- Phase D (20261001092335) opened all three, what those rows durably ARE.
-- AI-MODEL-CATALOG-REFRESH-002D (20261220215316) later retired GPT-6.1 Sol in
-- favour of GPT-6.2 Sol, so for that row this suite now asserts its absence and
-- that its telemetry history still attributes to it; suite 035 owns the
-- retirement itself. ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) then retired
-- both Claude 5.5 rows IN PLACE in favour of Claude Sonnet 5.6 and Claude Opus
-- 5.6. Those rows are kept, so for them this suite now asserts the retired
-- state — identity, vocabulary and Automatic policy unchanged, all three flags
-- false, at 150 and 160; suite 037 owns that retirement.
-- GEMINI-MODEL-UPGRADE-001A staged Gemini Helium and Gemini Hydrogen
-- (20261224230609). GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model
-- cutover, which never ran anywhere persistent, under the same version,
-- 20261224231518: the cutover opens only Gemini Hydrogen, at 10, and retires
-- the four Gemini Flash rows in place at 110-140 and Gemini Helium at 170.
-- Neither migration wrote any of the three rows, so only the whole-catalog
-- assertions below follow them — the row counts, the closed rows, the offered
-- list, the Flash rows and the order — and suite 039 owns that cutover.
--
-- ## Where the boundary with the older suites is
--
-- Every database suite runs against the FINAL migration state, so the catalog
-- suites were rescoped rather than softened each time the list moved:
--
--   * 012 still owns the catalog as a LIST — now eleven rows, in final order;
--   * 016 still owns the reasoning VOCABULARY constraints and the setters;
--   * 018 owns what Claude Sonnet 5 and GPT-5.6 Terra WERE, and their
--     retirement;
--   * 019 still owns manual-reasoning activation — now on the four open rows;
--   * 029 owns the Phase-D cutover: the final list, the two retirements, the
--     preference mapping, and the setters' and resolver's final behaviour;
--   * 034 owns what GPT-6.2 Sol IS, and 035 the 002D cutover that opened it and
--     retired GPT-6.1 Sol;
--   * 036 owns the two Claude 5.6 rows 20261223191923 staged, and 037 the
--     cutover that opened them and retired both Claude 5.5 rows in place;
--   * the copy of 038 frozen at 20261224230609 (catalog_checkpoints/, run by
--     the Gemini staging lane in scripts/e2e-local.mjs) owns the two Gemini
--     rows that migration staged, and 039 the cutover that opened Gemini
--     Hydrogen and retired the four Gemini Flash rows and Gemini Helium in
--     place;
--   * 028 — this suite — owns what the three replacement rows ARE: their
--     identity, their reasoning vocabulary and Automatic policy, the
--     constraints that keep that vocabulary honest, and the fact that staging
--     them wrote nobody's preference and no telemetry.
--
-- ## The property this suite exists to defend
--
-- Phase A had to change NOTHING a user could see or do while making a Phase-C
-- canary really reach each staged model. Phase C then passed on all three, and
-- Phase D opened them — so the two STAGING gates below are now historical, and
-- 029 owns the activated behaviour end to end. The Claude 5.6 cutover has since
-- retired both surviving rows, so this suite asserts all three flags in their
-- retired form:
--
--   * `enabled = true` — a saved preference naming the model resolved to it, so
--     a canary was not silently served by the system default. Unchanged by
--     Phase D; now FALSE: the row is retired;
--   * `selectable = false` → TRUE at Phase D, which opened the model to users →
--     FALSE again at the retirement;
--   * `reasoning_selectable = false` → TRUE at Phase D, which opened manual
--     reasoning on it → FALSE again at the retirement.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011/012/016/018: run a statement as a given role with a given
-- JWT claim set, and report only the SQLSTATE or a single scalar.
CREATE FUNCTION pg_temp.errcode_as(p_role text, p_claims text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_state text;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
  EXECUTE 'SET LOCAL ROLE ' || quote_ident(p_role);
  BEGIN
    EXECUTE p_sql;
    v_state := '00000';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_state;
END;
$hlp$;

CREATE FUNCTION pg_temp.scalar_as(p_role text, p_claims text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
  EXECUTE 'SET LOCAL ROLE ' || quote_ident(p_role);
  EXECUTE p_sql INTO v_result;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_result;
END;
$hlp$;

CREATE FUNCTION pg_temp.claims(p_uid text) RETURNS text LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT '{"sub":"' || p_uid || '","role":"authenticated"}';
$hlp$;

SELECT plan(27);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The three replacement rows, exactly
-- ════════════════════════════════════════════════════════════════════════════
--
-- Asserted BEFORE any fixture row is inserted, so these describe the migrated
-- catalog and nothing this suite manufactured. This refresh ended at seven rows;
-- 002D then replaced GPT-6.1 Sol with GPT-6.2 Sol (suites 034 and 035), and
-- ANTHROPIC-MODEL-UPGRADE-001B staged Claude Sonnet 5.6 and Claude Opus 5.6
-- (suite 036), which the Claude 5.6 cutover then opened (suite 037).
-- GEMINI-MODEL-UPGRADE-001A then staged Gemini Helium and Gemini Hydrogen
-- (20261224230609), and the cutover (20261224231518) opened Hydrogen alone and
-- retired the four Gemini Flash rows and Helium in place (suite 039). Those
-- five rows are set aside by their exact ids, so the six rows of this refresh
-- that survive — both Claude 5.5 rows and all four Flash rows, each retired but
-- kept — are counted exactly and any OTHER row still fails here.

SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id NOT IN ('openai/gpt-6.2-sol',
                             'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6',
                             'google/gemini-helium','google/gemini-4-hydrogen')), 6,
  'the catalog holds exactly the six rows of this refresh that survive the 002D cutover');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog WHERE enabled AND selectable), 4,
  'all four live rows are offered to users');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE NOT selectable
      AND id NOT IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
                     'google/gemini-3.5-flash','google/gemini-3.6-flash',
                     'google/gemini-3.7-flash','google/gemini-3.8-flash',
                     'google/gemini-helium')),
  0, 'no row but the two retired Claude 5.5 rows, the four retired Gemini Flash rows and the retired Gemini Helium is non-selectable: GPT-6.2 Sol, both Claude 5.6 rows and Gemini Hydrogen are open');

-- ── Each replacement row as a whole row ───────────────────────────────────
-- One assertion per model, so a failure names the model that drifted. Both
-- Claude rows are asserted as their retirement left them.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-sonnet-5-5','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',
           false,false,150,ARRAY['low','medium','high','xhigh','max'],'low','medium',false)),
  1, 'Claude Sonnet 5.5 carries exactly its approved identity and metadata, retired in place at 150');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-opus-5-5','anthropic','claude-opus-5-5','Claude Opus 5.5',
           false,false,160,ARRAY['low','medium','high','xhigh','max'],'low','medium',false)),
  1, 'Claude Opus 5.5 carries exactly its approved identity and metadata, retired in place at 160');
-- GPT-6.1 Sol carried exactly that identity and metadata until 002D retired it
-- by deletion, after moving every saved preference onto GPT-6.2 Sol. It is gone
-- by id, by wire model and by label, so no row can route the retired model.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id = 'openai/gpt-6.1-sol'
       OR (provider, provider_model) = ('openai','gpt-6.1-sol')
       OR display_name = 'GPT-6.1 Sol'),
  0, 'GPT-6.1 Sol is gone — 20261220215316 retired it (suite 035)');

-- ── The three flags, each stated on its own ────────────────────────────────
-- `enabled` is what made the Phase-C canaries reach both rows; the Claude 5.6
-- cutover turned it off when it retired them.
SELECT ok((SELECT bool_and(NOT enabled) FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')),
  'neither surviving replacement is enabled: the Claude 5.6 cutover retired both in place');
-- Both flags INVERTED at Phase D — the staging gates are what that cutover
-- removed, and 029 owns the activated form end to end — then turned off again
-- by the retirement.
SELECT ok((SELECT bool_and(NOT selectable) FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')),
  'neither surviving replacement is selectable: the Claude 5.6 cutover retired both in place');
SELECT ok((SELECT bool_and(NOT reasoning_selectable) FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')),
  'neither surviving replacement is open to manual reasoning: the Claude 5.6 cutover retired both in place');

-- ── The reasoning vocabulary, exactly and in order ─────────────────────────
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')
      AND reasoning_levels = ARRAY['low','medium','high','xhigh','max']),
  2, 'each surviving replacement exposes exactly low, medium, high, xhigh, max — in that order');
-- Each is a provider 400 the moment it is sent: `off` is thinking-disabled,
-- which both Claude 5.5 models reject. (Sol rejects `none` and `minimal`; suite
-- 034 holds GPT-6.2 Sol to that.)
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')
      AND reasoning_levels && ARRAY['off','none','minimal']),
  0, 'no surviving replacement exposes off, none or minimal');
-- `between_tools` and `adaptive` are Anthropic THINKING MODES, not effort
-- levels. The canonical-vocabulary CHECK is what keeps either from ever
-- becoming a catalog level — proved by trying.
SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog
        SET reasoning_levels = ARRAY['between_tools','low','medium','high','xhigh','max']
      WHERE id = 'anthropic/claude-sonnet-5-5'$q$,
  '23514', NULL,
  '`between_tools` cannot become a catalog reasoning level');
SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog
        SET reasoning_levels = ARRAY['adaptive','low','medium','high','xhigh','max']
      WHERE id = 'anthropic/claude-opus-5-5'$q$,
  '23514', NULL,
  '`adaptive` cannot become a catalog reasoning level');

-- ── PaperLume's own Automatic policy ───────────────────────────────────────
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')
      AND auto_analyze_reasoning_level = 'low'),
  2, 'Automatic Analyze is low on each surviving replacement');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')
      AND auto_suggest_reasoning_level = 'medium'),
  2, 'Automatic Suggest is medium on each surviving replacement');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The six rows Phase A found, as later migrations left them
-- ════════════════════════════════════════════════════════════════════════════

-- Phase A left the four Gemini rows fully live, and so did Phase D. The Gemini
-- cutover (20261224231518) then retired all four in place: `enabled`,
-- `selectable` and `reasoning_selectable` false, at 110 to 140, with identity
-- and reasoning metadata unchanged. They are asserted in that form.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-3.5-flash','google','gemini-3.5-flash','Gemini 3.5 Flash',false,false,110,
       ARRAY['minimal','low','medium','high'],'minimal','medium',false),
      ('google/gemini-3.6-flash','google','gemini-3.6-flash','Gemini 3.6 Flash',false,false,120,
       ARRAY['minimal','low','medium','high'],'minimal','medium',false),
      ('google/gemini-3.7-flash','google','gemini-3.7-flash','Gemini 3.7 Flash',false,false,130,
       ARRAY['low','medium','high'],'low','medium',false),
      ('google/gemini-3.8-flash','google','gemini-3.8-flash','Gemini 3.8 Flash',false,false,140,
       ARRAY['low','medium','high'],'low','medium',false))),
  4, 'the four Gemini Flash rows keep their identity and reasoning metadata, as whole rows, retired in place at 110 to 140');
-- Phase A left both 001E rows fully live; Phase D retired them by deletion
-- after migrating their preferences. Suite 018 owns that retirement.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('anthropic/claude-sonnet-5','openai/gpt-5.6-terra')),
  0, 'Claude Sonnet 5 and GPT-5.6 Terra are gone — Phase D retired them');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE enabled AND selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6',
        'openai/gpt-6.2-sol'],
  'the offered list is the four final models, in final order');
-- Phase A appended at 70 / 80 / 90 so nobody was renumbered while a row was
-- merely staged. Phase D then normalized the three to 50 / 60 / 70, closing the
-- gap the two deletions left — and still did not move a Google row. The Gemini
-- cutover since moved the four retired Flash rows to 110 to 140 and the retired
-- Gemini Helium to 170, after every live paid row, so the comparison takes the
-- live Google rows: Gemini Hydrogen alone, at 10.
SELECT ok((SELECT min(sort_order) FROM public.ai_model_catalog WHERE provider <> 'google')
          > (SELECT max(sort_order) FROM public.ai_model_catalog
              WHERE provider = 'google' AND enabled AND selectable),
  'every replacement still sorts after every live Google row');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The migration wrote no preference, entitlement, counter or telemetry row
-- ════════════════════════════════════════════════════════════════════════════
--
-- On a fresh replay these tables start empty, so an empty table is exactly
-- "nothing was written". The migration also fingerprints all five tables before
-- and after its INSERT in the same statement, which is what makes the property
-- hold against a POPULATED database.

SELECT is((SELECT count(*)::int FROM public.user_ai_preferences), 0,
  'the migration created no user preference row');
-- On a fresh replay there is nothing to migrate, so this says that neither the
-- Phase-A staging, the Phase-D cutover, the 002D cutover nor the Claude 5.6
-- cutover INVENTS a preference. All three cutovers do migrate real preferences
-- when some exist; the populated cases are proved by `runCatalogCutoverLane`,
-- `runGpt62CutoverLane` and `runClaude56CutoverLane` in
-- `scripts/e2e-local.mjs`.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_model_id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
                                         'openai/gpt-6.1-sol','openai/gpt-6.2-sol',
                                         'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')),
  0, 'no preference was invented for a replacement model on an empty replay');
SELECT is((SELECT count(*)::int FROM public.ai_provider_usage_events), 0,
  'the migration wrote no telemetry row');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Fixtures — and where the staging-gate assertions went
-- ════════════════════════════════════════════════════════════════════════════
--
-- Until Phase D this suite owned three blocks of staging-gate coverage: that
-- `set_current_user_ai_model` refused every staged model with
-- `model_not_selectable` for an ENTITLED caller, that an operator-written
-- preference nevertheless ROUTED to each staged row, and that no staged row
-- appeared in a signed-in user's options.
--
-- All three described gates the cutover deliberately removed, so they are not
-- inverted here — they would become a second copy of what suite 029 now
-- asserts in its activated form:
--
--   * the setter accepting all four final models, and refusing both retired
--     ids as `unknown_model`                              → 029 §9
--   * a saved preference resolving to each model's wire model, including the
--     shapes the preference migration produces              → 029 §12
--   * the offered list read through RLS, and the catalog still unwritable by
--     any client                                           → 029 §13
--   * the entitlement gate, unchanged by activation         → 029 §11
--
-- The staged history is not lost either: 20260930203613 carries its own
-- fail-closed verify block proving it inserted all three rows NOT selectable
-- and NOT open to manual reasoning, and that block replays on every reset.
--
-- What remains here is the fixture the telemetry section below needs, and the
-- durable subject of this suite: what the three rows ARE, and the constraints
-- that keep their vocabulary honest.

INSERT INTO auth.users (id, email) VALUES
  ('e2800000-0000-0000-0000-000000000001','suite028-entitled@paperlume.test');

UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id = 'e2800000-0000-0000-0000-000000000001';

-- ════════════════════════════════════════════════════════════════════════════
-- 7. Telemetry records a staged model exactly, priced by its own record
-- ════════════════════════════════════════════════════════════════════════════
--
-- The telemetry table holds no model allowlist, so a staged model's event
-- must fit it unchanged — and its record-matches-model CHECK must refuse to
-- attach one model's price record to another, including the model it replaces.
-- The GPT-6.1 Sol event is kept although 002D retired that model: telemetry has
-- no foreign key to the catalog, so history recorded under a retired model stays
-- storable and attributed to its own price record.
-- Rows mirror what `buildAiProviderUsageEvent` produces for 1,000 input and 200
-- output tokens against the shipped 2026-09-30 records.

INSERT INTO public.ai_provider_usage_events
  (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
   model_selection_source, reasoning_source, resolved_reasoning_level,
   provider_outcome, provider_http_status, provider_attempts, operation_outcome,
   usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
   output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
   cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
   cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
VALUES
  ('2026-10-01T12:00:00Z','e2800000-0000-0000-0000-000000000001',1,'analyze','anthropic','claude-sonnet-5-5',
   'user_preference','automatic','low','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,NULL,false,
   'estimated',0.004000000000000,'anthropic/claude-sonnet-5-5@2026-09-30',2.00,0.20,NULL,10.00),
  ('2026-10-01T12:00:00Z','e2800000-0000-0000-0000-000000000001',1,'suggest','anthropic','claude-opus-5-5',
   'user_preference','automatic','medium','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,NULL,false,
   'estimated',0.008000000000000,'anthropic/claude-opus-5-5@2026-09-30',4.00,0.20,NULL,20.00),
  ('2026-10-01T12:00:00Z','e2800000-0000-0000-0000-000000000001',1,'analyze','openai','gpt-6.1-sol',
   'user_preference','manual','xhigh','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,1200,false,
   'estimated',0.004000000000000,'openai/gpt-6.1-sol@2026-09-30',2.00,0.10,2.50,10.00);

SELECT is(
  (SELECT array_agg(provider || '/' || provider_model || '=' || price_record_id ORDER BY price_record_id)
     FROM public.ai_provider_usage_events),
  ARRAY['anthropic/claude-opus-5-5=anthropic/claude-opus-5-5@2026-09-30',
        'anthropic/claude-sonnet-5-5=anthropic/claude-sonnet-5-5@2026-09-30',
        'openai/gpt-6.1-sol=openai/gpt-6.1-sol@2026-09-30'],
  'each staged model''s event is accepted with its exact provider model and its own price record');

SELECT throws_ok(
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_http_status, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
        cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
        cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-10-01T12:00:00Z','e2800000-0000-0000-0000-000000000001',1,'analyze','anthropic','claude-sonnet-5',
        'user_preference','automatic','off','completed',NULL,1,'succeeded',
        'reported',1000,0,0,200,0,NULL,false,
        'estimated',0.004000000000000,'anthropic/claude-sonnet-5-5@2026-09-30',2.00,0.20,NULL,10.00)$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a Claude Sonnet 5 event cannot carry the Sonnet 5.5 price record, despite identical rates');
SELECT throws_ok(
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_http_status, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
        cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
        cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-10-01T12:00:00Z','e2800000-0000-0000-0000-000000000001',1,'analyze','openai','gpt-6.1-sol',
        'user_preference','automatic','low','completed',NULL,1,'succeeded',
        'reported',1000,0,0,200,0,1200,false,
        'estimated',0.004400000000000,'openai/gpt-5.6-terra@2026-09-17',2.00,0.20,2.50,12.00)$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a Sol event cannot carry GPT-5.6 Terra''s price record');

-- ════════════════════════════════════════════════════════════════════════════
-- 8. The catalog is still credential-free
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ai_model_catalog'
      AND column_name ~* '(key|secret|token|credential|password)'),
  0, 'the catalog has no column that could hold credential material');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id || provider || provider_model || display_name)
          ~* '(api[_-]?key|secret|token|credential|password|sk-|sk_)'),
  0, 'no catalog row names a secret or credential in its metadata');

SELECT * FROM finish();
ROLLBACK;
